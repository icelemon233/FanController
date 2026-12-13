const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  Tray,
  nativeImage,
  nativeTheme,
  dialog,
  session,
  screen,
  powerMonitor,
} = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { NativeClient } = require('./native-client.cjs');
const { createControlSession, trayAvailability } = require('./control-session.cjs');
const controlSession = createControlSession();
const { createControlEvents } = require('./control-events.cjs');
let controlEvents = createControlEvents();
let eventWriteFailed = false;
const {
  validateCommand,
  trustedSender,
  workerActions,
  developmentServer,
} = require('./protocol.cjs');
const { importLegacyPreferences } = require('./preferences.cjs');
const { startMaintenance } = require('./maintenance.cjs');
const { TrayMenu } = require('./tray-menu.cjs');
const contract = require('../src/design/window-shell.json');
const version = require('../version.json').version;
const runFile = promisify(execFile);

function argument(name) {
  const inline = process.argv.find((value) => value.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const smokeIndex = process.argv.indexOf('--smoke');
const smoke =
  smokeIndex >= 0
    ? { report: process.argv[smokeIndex + 1], image: process.argv[smokeIndex + 2] }
    : null;
const selfTest = argument('--self-test');
const qa =
  process.argv.includes('--ui-qa') || process.argv.includes('--demo') || !!smoke || !!selfTest;
const hidden = process.argv.includes('--ui-qa-hidden') || !!smoke || !!selfTest;
const profile = argument('--qa-profile') ?? `session-${process.pid}`;
if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile))
  throw new Error('QA profile name is invalid.');
const explicitData = argument('--user-data-dir') ?? argument('--qa-data');
if (
  explicitData &&
  (!qa ||
    !path.isAbsolute(explicitData) ||
    !/[\\/]\.runtime[\\/]/i.test(path.resolve(explicitData)))
)
  throw new Error('QA data must use an absolute isolated .runtime directory.');
const dataDirectory = qa
  ? (explicitData ??
    path.join(
      smoke ? path.dirname(path.resolve(smoke.report)) : app.getPath('temp'),
      '.runtime',
      'FanController',
      profile,
    ))
  : path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'cinna-fanCon');
const electronDirectory = path.join(dataDirectory, 'electron');
const restoreMode = argument('--restore-window') ?? 'normal';
if (!['normal', 'tray', 'minimized', 'maximized'].includes(restoreMode))
  throw new Error('Unknown window restore state.');
const devServer = developmentServer(process.env.CINNA_DEV_SERVER_URL, app.isPackaged);
app.setName('FanController');
app.setPath('userData', electronDirectory);
app.setAppUserModelId(qa ? 'FanController.UiQa' : 'FanController');

let window;
let client;
let nativeDirectory;
let tray;
let trayMenu;
let cleanupMaintenance;
let preferences = {};
const qaOverrides = {};
let closeBehavior = 'tray';
let rendererLoaded = false;
let rendererReady = false;
let quitting = false;
let exiting = false;
let requestInFlight = false;
let connecting;
let firstConnection = true;
let maintenancePending = false;
let writeQueue = Promise.resolve();
let closePromise;
let trayNoticeShown = false;

function post(message) {
  if (!rendererLoaded || !window || window.isDestroyed() || window.webContents.isCrashed()) return;
  window.webContents.send('fan:message', message);
}

function notice(error) {
  post({
    Type: 'notice',
    Message: error instanceof Error ? error.message : String(error),
    Success: false,
  });
}

function trackEvents(message) {
  const changes = controlEvents.update(message);
  if (changes && !eventWriteFailed)
    void persist('control-events.json', JSON.stringify(changes)).catch(() => {
      eventWriteFailed = true;
      notice('调节记录暂时无法保存。');
    });
}

function openClient() {
  const connection = new NativeClient(nativeDirectory, dataDirectory, qa);
  connection.on('message', (message) => {
    if (client !== connection) return;
    trackEvents(message);
    if (message.Type === 'snapshot') {
      controlSession.observe(message.Snapshot, message.RecoveryPending);
      updateTray(message.Snapshot, message.RecoveryPending);
    }
    trayMenu?.refreshAvailability();
    post(message);
  });
  connection.on('offline', (error) => {
    if (client === connection && !quitting) {
      const message = { Type: 'service-error', Message: error.message };
      trackEvents(message);
      trayMenu?.refreshAvailability();
      post(message);
    }
  });
  return connection;
}

function restore() {
  if (!window || window.isDestroyed()) return;
  trayMenu?.hide(false);
  if (window.isMinimized()) window.restore();
  if (!hidden) {
    window.show();
    window.focus();
  }
}

function windowState() {
  // On Windows a minimized window also reports isVisible() === false.
  if (window.isMinimized()) return 'minimized';
  if (!window.isVisible()) return 'tray';
  return window.isMaximized() ? 'maximized' : 'normal';
}

function reportWindowState() {
  if (!rendererLoaded || window.isDestroyed()) return;
  const state = windowState();
  post({
    Type: 'window-state',
    Message: window.isMaximized() ? 'maximized' : 'normal',
    // Headless QA still exercises the live view.
    Visible: hidden || state === 'normal' || state === 'maximized',
  });
}

function watchRenderer(win, page) {
  const contents = win.webContents;
  let lastReload = 0;
  let needsReload = false;
  let unresponsive = false;
  let promptOpen = false;
  let hangTimer;
  const available = () => !quitting && !exiting && !win.isDestroyed();
  const reload = () => {
    lastReload = Date.now();
    needsReload = false;
    void win.loadURL(page.href).catch((error) => {
      if (error.code === 'ERR_ABORTED' || !available()) return;
      needsReload = true;
      void offerReload();
    });
  };
  const offerReload = async () => {
    if (!available() || hidden || !win.isVisible() || win.isMinimized() || promptOpen) return;
    promptOpen = true;
    try {
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        title: 'FanController',
        message: unresponsive ? '界面暂时没有响应' : '界面未能恢复',
        detail: unresponsive ? '重新加载会丢弃尚未应用的编辑。' : '可以单独重新加载界面。',
        buttons: ['重新加载界面', '稍后'],
        defaultId: unresponsive ? 1 : 0,
        cancelId: 1,
      });
      if (response === 0 && available() && (unresponsive || needsReload)) reload();
    } finally {
      promptOpen = false;
    }
  };
  const repaint = () => {
    if (!available() || !win.isVisible() || win.isMinimized()) return;
    if (needsReload || unresponsive) void offerReload();
    else contents.invalidate();
  };
  contents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) {
      rendererLoaded = false;
      rendererReady = false;
    }
  });
  contents.on('render-process-gone', (_event, details) => {
    rendererLoaded = false;
    rendererReady = false;
    unresponsive = false;
    clearTimeout(hangTimer);
    if (!available()) return;
    void persist(
      'last-renderer-failure.json',
      JSON.stringify({
        time: new Date().toISOString(),
        reason: details.reason,
        exitCode: details.exitCode,
      }),
    ).catch(() => {});
    needsReload = true;
    if (Date.now() - lastReload >= 60000) reload();
    else void offerReload();
  });
  win.on('unresponsive', () => {
    unresponsive = true;
    clearTimeout(hangTimer);
    hangTimer = setTimeout(() => {
      if (unresponsive) void offerReload();
    }, 10000);
  });
  win.on('responsive', () => {
    unresponsive = false;
    clearTimeout(hangTimer);
    repaint();
  });
  win.on('show', repaint);
  win.on('restore', repaint);
  win.on('focus', repaint);
  powerMonitor.on('resume', repaint);
  powerMonitor.on('unlock-screen', repaint);
  win.once('closed', () => {
    clearTimeout(hangTimer);
    powerMonitor.off('resume', repaint);
    powerMonitor.off('unlock-screen', repaint);
  });
}

function persist(name, value) {
  const operation = writeQueue.then(async () => {
    await fs.mkdir(dataDirectory, { recursive: true });
    const file = path.join(dataDirectory, name);
    const temporary = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temporary, value);
    await fs.rename(temporary, file);
  });
  // Callers receive each save error. Shutdown and later saves await completion.
  writeQueue = operation.catch(() => {});
  return operation;
}

async function observe() {
  const result =
    window && !window.isDestroyed() && rendererReady
      ? await window.webContents.executeJavaScript(`({
        unsaved: !window.dispatchEvent(new Event('cinna-maintenance-query', {cancelable:true})),
        busy: !!document.querySelector('.ant-btn-loading,[aria-busy=true],.ant-modal-wrap:not([style*="display: none"])'),
        matching: document.documentElement.dataset.appVersion === ${JSON.stringify(version)}
      })`)
      : { unsaved: true, busy: true, matching: false };
  return {
    windowState: windowState(),
    busy: result.busy || requestInFlight || quitting,
    unsaved: result.unsaved,
    healthy: result.matching && !!client?.healthy,
  };
}

async function requestExit() {
  if (exiting) return true;
  if (closePromise) return closePromise;
  closePromise = (async () => {
    if (requestInFlight) {
      restore();
      notice('风扇服务正在连接或设置，请完成当前操作后再退出。');
      return false;
    }
    if (rendererReady && !window.isDestroyed()) {
      const allowed = await window.webContents.executeJavaScript(
        "window.dispatchEvent(new Event('fancontroller-before-exit', {cancelable:true}))",
      );
      if (!allowed) {
        restore();
        return false;
      }
    }
    quitting = true;
    try {
      await client?.close();
      await writeQueue;
      await cleanupMaintenance?.();
      trayMenu?.dispose();
      tray?.destroy();
      exiting = true;
      app.quit();
      return true;
    } catch (error) {
      quitting = false;
      maintenancePending = false;
      restore();
      notice(error);
      return false;
    }
  })();
  try {
    return await closePromise;
  } finally {
    closePromise = null;
  }
}

function hideToTray() {
  if (!tray || tray.isDestroyed()) {
    restore();
    notice('托盘不可用，窗口已保留。可在设置中选择退出应用。');
    return;
  }
  window.hide();
  if (!trayNoticeShown && !qa) {
    trayNoticeShown = true;
    void fs
      .readFile(path.join(dataDirectory, 'tray-notice.shown'))
      .catch(async (error) => {
        if (error.code !== 'ENOENT') return;
        tray.displayBalloon({
          title: 'FanController',
          content: '窗口已进入托盘，风扇继续调节。单击图标可打开，在设置中可更改关闭行为。',
        });
        await persist('tray-notice.shown', 'shown');
      })
      .catch(notice);
  }
}

const trayModes = [
  { id: 'quiet', mode: '静音', label: '安静', icon: 'leaf' },
  { id: 'auto', mode: '均衡', label: '自动', icon: 'activity' },
  { id: 'cool', mode: '强冷', label: '冷却', icon: 'snowflake' },
];
let lastTrayText;
function updateTray(frame, waiting = false) {
  if (!tray || tray.isDestroyed()) return;
  const current = trayModes.find((m) => m.mode === frame.CoolingMode)?.label;
  const owned = frame.Channels.filter((channel) => channel.Owned).length;
  const problem = frame.Channels.find((c) => c.Error || c.Status?.includes('保护'));
  const label = problem
    ? problem.Status
    : waiting
      ? '等待设备就绪'
      : owned
        ? current || '自定义'
        : '原设置';
  const text = `FanController · ${label}`;
  if (lastTrayText !== text) {
    tray.setToolTip(text);
    lastTrayText = text;
  }
}

async function resumeControl(startup) {
  if (!client.healthy) return;
  const action = controlSession.resumeAction(client.latest, startup);
  if (!action) return;
  try {
    const resumed = await client.request({
      Type: 'command',
      Id: `restore-${Date.now()}`,
      Action: action,
    });
    if ((!resumed.Success && !client.latest?.RecoveryPending) || resumed.PersistenceError)
      notice(resumed.Message);
  } catch (error) {
    notice(error);
  }
}

async function connect(request) {
  if (client.offlineError) {
    await client.assertStopped();
    client = openClient();
  }
  const reply = await client.request(request);
  if (reply.Success) {
    const startup = firstConnection ? request : undefined;
    firstConnection = false;
    await resumeControl(startup);
  }
  return reply;
}

function trayState() {
  return trayAvailability(client, requestInFlight || quitting || maintenancePending);
}

function watchBackgroundConnection() {
  // Chromium throttles hidden renderer timers. The main process keeps recovery alive
  // when the window is in the tray or the renderer has been reloaded.
  let nextCheck = 0;
  let failures = 0;
  const tick = () => {
    trayMenu?.refreshAvailability();
    if (client.healthy) {
      failures = 0;
      nextCheck = Date.now() + 10000;
      return;
    }
    if (
      quitting ||
      maintenancePending ||
      requestInFlight ||
      firstConnection ||
      Date.now() < nextCheck
    )
      return;
    if (rendererReady && window.isVisible() && !window.isMinimized()) return;
    if (tray && !tray.isDestroyed() && lastTrayText !== '离线') {
      tray.setToolTip('FanController · 正在恢复连接');
      lastTrayText = '离线';
    }
    nextCheck = Date.now() + Math.min(60000, 5000 * 2 ** Math.min(failures++, 4));
    void command({ Type: 'command', Id: `background-${Date.now()}`, Action: 'reconnect' }).catch(
      notice,
    );
  };
  const monitor = setInterval(tick, 3000);
  powerMonitor.on('resume', tick);
  window.once('closed', () => {
    clearInterval(monitor);
    powerMonitor.off('resume', tick);
  });
}

async function command(value) {
  const request = validateCommand(value);
  if (workerActions.has(request.Action)) {
    if (quitting || maintenancePending) throw new Error('正在准备升级或退出，请等待当前操作完成。');
    const handshake = ['ready', 'reconnect'].includes(request.Action);
    if (handshake) {
      // The gateway subscribes before sending its handshake, including after a renderer reload.
      rendererLoaded = true;
      rendererReady = true;
      reportWindowState();
      if (connecting) {
        const reply = await connecting;
        if (client.latest) post(client.latest);
        post({ ...reply, Id: request.Id });
        return;
      }
      if (request.Action === 'ready' && !firstConnection && client.healthy) {
        post(client.latest);
        post({ Type: 'reply', Id: request.Id, Success: true, Message: '风扇服务已连接。' });
        return;
      }
    }
    if (requestInFlight) throw new Error('正在连接或设置风扇服务，请稍后重试。');
    if (request.Action === 'release') controlSession.clear();
    requestInFlight = true;
    trayMenu?.refreshAvailability();
    try {
      if (handshake) connecting = connect(request);
      const route =
        request.Action === 'resumeSaved' && client.latest?.Snapshot.HasLastPlan
          ? { ...request, Action: 'resumeLast' }
          : request;
      const reply = await (handshake ? connecting : client.request(route));
      if (handshake && client.latest) post(client.latest);
      if (request.Action === 'enableMotherboard') await resumeControl();
      post(reply);
      if (request.Id.startsWith('tray-') && (!reply.Success || reply.PersistenceError))
        throw new Error(reply.Message);
    } finally {
      connecting = undefined;
      requestInFlight = false;
      trayMenu?.refreshAvailability();
    }
    return;
  }
  if (request.Action === 'minimize') window.minimize();
  else if (request.Action === 'maximize')
    window.isMaximized() ? window.unmaximize() : window.maximize();
  else if (request.Action === 'close') window.close();
  else if (request.Action === 'exit') await requestExit();
  else if (request.Action === 'theme') {
    nativeTheme.themeSource = request.Mode;
    await persist('theme.preference', request.Mode);
    window.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#101926' : '#f6f9fd');
  } else if (request.Action === 'closeBehavior') {
    closeBehavior = request.Message;
    await persist('close.preference', closeBehavior);
  }
}

async function initialize() {
  const root = app.getAppPath();
  nativeDirectory = app.isPackaged
    ? path.join(path.dirname(process.execPath), 'native')
    : path.join(root, 'native/publish');
  if (selfTest) {
    await runFile(
      path.join(nativeDirectory, 'FanController.Bridge.exe'),
      ['--self-test', path.resolve(selfTest)],
      { windowsHide: true },
    );
    exiting = true;
    app.quit();
    return;
  }
  await fs.mkdir(electronDirectory, { recursive: true });
  if (
    qa &&
    (await fs.realpath(dataDirectory)).toLowerCase() !== path.resolve(dataDirectory).toLowerCase()
  )
    throw new Error('QA data must use an owned directory without links.');
  try {
    const history = path.join(dataDirectory, 'control-events.json');
    if ((await fs.stat(history)).size <= 64000)
      controlEvents = createControlEvents(JSON.parse(await fs.readFile(history, 'utf8')));
  } catch {
    // A missing or damaged diagnostic history must never prevent hardware restoration.
  }
  client = openClient();
  await client.ready;
  let preferenceError;
  try {
    preferences = await importLegacyPreferences(dataDirectory, electronDirectory);
  } catch (error) {
    preferenceError = new Error(`旧显示偏好暂时无法导入，原数据已保留。${error.message}`);
  }
  for (const [flag, key, choices] of [
    ['--qa-theme', 'cinna-fancon-theme', ['system', 'light', 'dark']],
    ['--qa-pinned', 'cinna-fancon-navigation', ['true', 'false']],
  ]) {
    const choice = argument(flag);
    if (qa && choice !== undefined) {
      if (!choices.includes(choice)) throw new Error(`Invalid ${flag}.`);
      preferences[key] =
        flag === '--qa-pinned' ? (choice === 'true' ? 'expanded' : 'collapsed') : choice;
      qaOverrides[key] = preferences[key];
    }
  }
  closeBehavior = preferences['cinna-fancon-close'] ?? 'tray';
  nativeTheme.themeSource = preferences['cinna-fancon-theme'] ?? 'system';
  const area = screen.getPrimaryDisplay().workAreaSize;
  const width =
    qa && argument('--qa-width') ? Number(argument('--qa-width')) : Math.min(1280, area.width - 32);
  const height =
    qa && argument('--qa-height')
      ? Number(argument('--qa-height'))
      : Math.min(860, area.height - 32);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < Math.min(920, area.width - 32) ||
    width > 2560 ||
    height < Math.min(660, area.height - 32) ||
    height > 1800
  )
    throw new Error('QA window dimensions are outside the supported range.');
  window = new BrowserWindow({
    width,
    height,
    minWidth: Math.min(920, area.width - 16),
    minHeight: Math.min(660, area.height - 16),
    show: false,
    title: qa ? 'FanController · UI 验证（演示）' : 'FanController',
    icon: path.join(root, 'assets/app.ico'),
    frame: true,
    thickFrame: true,
    roundedCorners: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#101926' : '#f6f9fd',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
    },
  });
  require('./win32/window-frame.node').attach(
    window.getNativeWindowHandle(),
    contract.titlebar.height,
    contract.titlebar.captionButtonWidth,
  );
  window.hookWindowMessage(0x8443, (value) => {
    const hovered = value.readUInt32LE(0) & 255;
    post({
      Type: 'caption-hover',
      Message: { 8: 'minimize', 9: 'maximize', 20: 'close' }[hovered] ?? 'none',
    });
  });
  window.hookWindowMessage(0x8444, (value) => {
    if (value.readUInt32LE(0) === 1) void requestExit().catch(notice);
    else restore();
  });
  for (const event of ['show', 'hide', 'minimize', 'restore', 'maximize', 'unmaximize'])
    window.on(event, reportWindowState);
  window.on('close', (event) => {
    if (exiting) return;
    event.preventDefault();
    if (closeBehavior === 'tray' && !quitting) hideToTray();
    else void requestExit().catch(notice);
  });
  const page = new URL(devServer ?? pathToFileURL(path.join(root, 'dist/index.html')).href);
  watchRenderer(window, page);
  window.webContents.on('will-navigate', (event, value) => {
    const target = new URL(value);
    if (
      target.protocol !== page.protocol ||
      target.host !== page.host ||
      target.pathname !== page.pathname ||
      target.search !== page.search
    )
      event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false),
  );
  Menu.setApplicationMenu(null);
  ipcMain.handle('fan:login-item', async (event, enabled) => {
    if (!trustedSender(event, window) || (enabled !== undefined && typeof enabled !== 'boolean'))
      throw new Error('启动选项无效。');
    if (qa) {
      if (enabled !== undefined) await persist('qa-login.preference', String(enabled));
      return (
        (await fs
          .readFile(path.join(dataDirectory, 'qa-login.preference'), 'utf8')
          .catch((error) => {
            if (error.code !== 'ENOENT') throw error;
            return 'false';
          })) === 'true'
      );
    }
    if (!app.isPackaged) {
      if (enabled === undefined) return false;
      throw new Error('请在安装版中设置登录启动。');
    }
    const target = { path: process.execPath, args: ['--restore-window=tray'] };
    if (enabled !== undefined)
      app.setLoginItemSettings({ ...target, name: 'FanController', openAtLogin: enabled });
    const settings = app.getLoginItemSettings(target);
    return settings.openAtLogin && settings.executableWillLaunchAtLogin;
  });
  ipcMain.on('fan:startup', (event) => {
    event.returnValue = trustedSender(event, window)
      ? { preferences, qaOverrides, qa, page: argument('--qa-page') }
      : {};
  });
  ipcMain.on('fan:renderer-loaded', (event) => {
    if (trustedSender(event, window)) rendererLoaded = true;
  });
  ipcMain.on('fan:command', (event, value) => {
    if (!trustedSender(event, window)) return;
    void command(value).catch((error) => {
      if (value?.Id) post({ Type: 'reply', Id: value.Id, Message: error.message, Success: false });
      else notice(error);
    });
  });
  ipcMain.on('fan:exit-approved', (event) => {
    if (trustedSender(event, window)) void requestExit().catch(notice);
  });
  if (!hidden) {
    try {
      tray = new Tray(nativeImage.createFromPath(path.join(root, 'src/assets/tray.png')));
      tray.setToolTip(qa ? 'FanController · UI 验证（演示）' : 'FanController');
      trayMenu = new TrayMenu({
        items: [
          { id: 'open', label: '打开 FanController', icon: 'app-window', click: restore },
          {},
          ...trayModes.map(({ id, mode, icon, label }) => ({
            id,
            label,
            icon,
            checked: () => client.healthy && client.latest?.Snapshot.CoolingMode === mode,
            disabled: () => !trayState().preset,
            click: () => {
              if (!client.healthy) throw new Error('风扇服务正在恢复，请稍后重试。');
              return command({
                Type: 'command',
                Id: `tray-${id}-${Date.now()}`,
                Action: 'smart',
                Mode: mode,
              });
            },
          })),
          {},
          {
            id: 'release',
            label: '恢复所有风扇原设置',
            disabled: () => !trayState().release,
            icon: 'rotate-ccw',
            click: () =>
              command({ Type: 'command', Id: `tray-release-${Date.now()}`, Action: 'release' }),
          },
          {},
          { id: 'exit', label: '恢复原设置并退出', icon: 'power', click: requestExit },
        ],
        restoreFocus: () => {
          if (window.isVisible() && !window.isMinimized()) window.focus();
        },
        reportError: (error) => {
          notice(error);
          if (!qa && !window.isVisible() && tray && !tray.isDestroyed())
            tray.displayBalloon({
              title: 'FanController',
              content: error.message || '调节未完成，请检查风扇状态。',
            });
        },
      });
      tray.on('click', restore);
      tray.on('double-click', restore);
      tray.on('right-click', (_event, bounds) => void trayMenu.popup(bounds).catch(notice));
    } catch (error) {
      tray?.destroy();
      tray = null;
      preferenceError = error;
    }
  }
  require('./cinna-icon-theme.cjs').bindAppearance(
    window,
    () => tray,
    nativeTheme,
    nativeImage,
    path.join(root, 'assets/app.ico'),
  );
  await (devServer
    ? window.loadURL(devServer)
    : window.loadFile(path.join(root, 'dist/index.html')));
  if (!hidden) {
    if (restoreMode === 'maximized') window.maximize();
    if (restoreMode === 'tray' && tray) window.hide();
    else {
      window.show();
      if (restoreMode === 'minimized') window.minimize();
    }
  }
  if (preferenceError) notice(preferenceError);
  watchBackgroundConnection();
  cleanupMaintenance = startMaintenance({
    directory: dataDirectory,
    version,
    observe,
    setPending: (value) => {
      maintenancePending = value;
    },
    exit: requestExit,
  });
  if (qa) {
    const record = async () => {
      if (window.isDestroyed()) return;
      const state = await observe().catch(() => ({ healthy: false }));
      await fs.writeFile(
        path.join(dataDirectory, 'qa-window-metrics.json'),
        JSON.stringify({ version, rendererReady, bounds: window.getBounds(), ...state }),
      );
    };
    const timer = setInterval(() => void record().catch(() => {}), 1000);
    window.once('closed', () => clearInterval(timer));
    if (smoke) {
      await require('./qa.cjs').run({
        window,
        client,
        report: smoke.report,
        image: smoke.image,
        requestExit,
        dataDirectory,
        version,
      });
    }
  }
}

if (!selfTest && !app.requestSingleInstanceLock()) {
  exiting = true;
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (argv.includes('--request-exit')) void requestExit().catch(notice);
    else restore();
  });
  app.on('before-quit', (event) => {
    if (exiting) return;
    event.preventDefault();
    void requestExit().catch(notice);
  });
  app.on('window-all-closed', () => {
    if (exiting) app.quit();
  });
  app
    .whenReady()
    .then(async () => {
      if (process.argv.includes('--request-exit')) {
        exiting = true;
        app.quit();
        return;
      }
      await initialize();
    })
    .catch(async (error) => {
      if (smoke || selfTest)
        await fs.writeFile(`${smoke?.report ?? selfTest}.error.txt`, error.stack ?? error.message);
      else if (error.code !== 'ALREADY_RUNNING' && !hidden)
        dialog.showErrorBox('FanController · 启动失败', error.message);
      try {
        await client?.close();
      } catch {}
      exiting = true;
      app.exit(error.code === 'ALREADY_RUNNING' ? 0 : 1);
    });
}
