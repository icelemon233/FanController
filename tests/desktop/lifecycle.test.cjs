const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createRequire } = require('node:module');

async function host({ writeFault, renameFault, closeFault, headless = true } = {}) {
  const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'FanController-lifecycle-'));
  const directory = path.join(fixture, '.runtime', 'profile');
  await fs.mkdir(directory, { recursive: true });
  const filename = path.resolve(__dirname, '../../desktop/main.cjs');
  const original = await fs.readFile(filename, 'utf8');
  const startup = original.lastIndexOf('if (!selfTest && !app.requestSingleInstanceLock())');
  assert.ok(startup > 0);
  const counters = { quit: 0, close: 0, notices: [] };
  const forbidden = () => {
    throw new Error('GUI and child-process startup are forbidden in this test.');
  };
  const realRequire = createRequire(filename);
  const fileSystem = {
    ...fs,
    async writeFile(file, value, ...options) {
      if (path.basename(file).startsWith('theme.preference')) await writeFault?.(file, value);
      return fs.writeFile(file, value, ...options);
    },
    async rename(source, destination) {
      if (path.basename(destination) === 'theme.preference')
        await renameFault?.(source, destination);
      return fs.rename(source, destination);
    },
  };
  const context = vm.createContext({
    require(specifier) {
      if (specifier === 'electron')
        return {
          app: {
            isPackaged: true,
            getPath: () => fixture,
            setName() {},
            setPath() {},
            setAppUserModelId() {},
            quit: () => {
              counters.quit++;
            },
            whenReady: forbidden,
            requestSingleInstanceLock: forbidden,
          },
          BrowserWindow: forbidden,
          Tray: forbidden,
          nativeTheme: { themeSource: 'system', shouldUseDarkColors: false },
        };
      if (specifier === './native-client.cjs') return { NativeClient: forbidden };
      if (specifier === './tray-menu.cjs') return { TrayMenu: forbidden };
      if (specifier === 'node:child_process') return { execFile: forbidden, spawn: forbidden };
      if (specifier === 'node:fs/promises') return fileSystem;
      if (specifier.endsWith('.node')) return forbidden();
      return realRequire(specifier);
    },
    process: {
      argv: [
        'app.exe',
        '--ui-qa',
        ...(headless ? ['--ui-qa-hidden'] : []),
        `--user-data-dir=${directory}`,
      ],
      env: {},
      pid: 54001,
    },
    __dirname: path.dirname(filename),
    Buffer,
    URL,
    setTimeout,
    clearTimeout,
    setImmediate,
    console,
  });
  vm.runInContext(
    original.slice(0, startup) +
      `
    globalThis.lifecycle = {
      command, requestExit, observe, reportWindowState,
      setWindow(value) { window = value; rendererReady = true; rendererLoaded = true; },
      setClient(value) { client = value; }
    };`,
    context,
    { filename },
  );
  context.lifecycle.setWindow({
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    isMaximized: () => false,
    setBackgroundColor() {},
    webContents: {
      isCrashed: () => false,
      executeJavaScript: async () => true,
      send: (_channel, message) => counters.notices.push(message),
    },
  });
  context.lifecycle.setClient({
    close: async () => {
      counters.close++;
      await closeFault?.();
    },
  });
  return {
    ...context.lifecycle,
    counters,
    directory,
    async cleanup() {
      await fs.rm(fixture, { recursive: true, force: true });
    },
  };
}

const theme = (mode) => ({ Type: 'command', Action: 'theme', Mode: mode });
const denied = () =>
  Object.assign(new Error('Synthetic EACCES while saving the theme.'), { code: 'EACCES' });

test('minimized windows remain distinct from tray windows and both suspend live painting', async () => {
  const app = await host({ headless: false });
  try {
    for (const state of ['minimized', 'normal', 'tray', 'maximized']) {
      const visible = state === 'normal' || state === 'maximized';
      app.setWindow({
        isDestroyed: () => false,
        isVisible: () => visible,
        isMinimized: () => state === 'minimized',
        isMaximized: () => state === 'maximized',
        webContents: {
          isCrashed: () => false,
          executeJavaScript: async () => ({ busy: false, unsaved: false, matching: true }),
          send: (_, message) => app.counters.notices.push(message),
        },
      });
      app.reportWindowState();
      const message = app.counters.notices.at(-1);
      assert.equal(message.Type, 'window-state');
      assert.equal(message.Visible, visible);
      assert.equal(message.Message, state === 'maximized' ? 'maximized' : 'normal');
      assert.equal((await app.observe()).windowState, state);
    }
  } finally {
    await app.cleanup();
  }
});

test('only an opted-in cold start resumes saved fans, including when two renderers attach', async () => {
  for (const optIn of [false, true]) {
    const app = await host();
    const actions = [];
    const frame = {
      Type: 'snapshot',
      Profiles: [{ Mode: 2 }],
      Snapshot: { Channels: [{ Owned: false }] },
    };
    app.setClient({
      latest: frame,
      healthy: true,
      async request(request) {
        actions.push(request.Action);
        return { Type: 'reply', Id: request.Id, Success: true, Message: '已完成' };
      },
    });
    const ready = (id) => ({
      Type: 'command',
      Id: id,
      Action: 'ready',
      ...(optIn ? { ResumeOnStartup: true } : {}),
    });
    try {
      await Promise.all([app.command(ready('first')), app.command(ready('reload'))]);
      await app.command({ Type: 'command', Id: 'user-release', Action: 'release' });
      await app.command(ready('later-renderer'));
      await app.command({ ...ready('later-connection'), Action: 'reconnect' });
      assert.deepEqual(
        actions,
        optIn
          ? ['ready', 'resumeSaved', 'release', 'reconnect']
          : ['ready', 'release', 'reconnect'],
      );
      assert.ok(app.counters.notices.some((event) => event.Id === 'reload' && event.Success));
    } finally {
      await app.cleanup();
    }
  }
});

test('a failed preference save preserves the old file and permits an idempotent safe exit', async () => {
  const app = await host({
    writeFault: async () => {
      throw denied();
    },
  });
  try {
    const file = path.join(app.directory, 'theme.preference');
    await fs.writeFile(file, 'light');
    await assert.rejects(app.command(theme('dark')), { code: 'EACCES' });
    assert.equal(await fs.readFile(file, 'utf8'), 'light');
    assert.equal(await app.requestExit(), true);
    assert.equal(await app.requestExit(), true);
    assert.equal(app.counters.close, 1);
    assert.equal(app.counters.quit, 1);
  } finally {
    await app.cleanup();
  }
});

test('later preference writes retry after partial writes and failed atomic replacement', async () => {
  let failure = 'write';
  const app = await host({
    writeFault: async (file) => {
      if (failure === 'write') {
        await fs.writeFile(file, 'partial');
        throw denied();
      }
    },
    renameFault: async () => {
      if (failure === 'rename') throw denied();
    },
  });
  try {
    const file = path.join(app.directory, 'theme.preference');
    await fs.writeFile(file, 'light');
    await assert.rejects(app.command(theme('dark')), { code: 'EACCES' });
    assert.equal(await fs.readFile(file, 'utf8'), 'light');
    failure = 'rename';
    await assert.rejects(app.command(theme('dark')), { code: 'EACCES' });
    assert.equal(await fs.readFile(file, 'utf8'), 'light');
    failure = null;
    await app.command(theme('dark'));
    assert.equal(await fs.readFile(file, 'utf8'), 'dark');
    assert.equal(await app.requestExit(), true);
    assert.equal(app.counters.quit, 1);
  } finally {
    await app.cleanup();
  }
});

test('exit waits for an in-flight preference operation and survives its later failure', async () => {
  let release;
  let started;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  const writing = new Promise((resolve) => {
    started = resolve;
  });
  const app = await host({
    writeFault: async () => {
      started();
      await blocked;
      throw denied();
    },
  });
  try {
    const saving = app.command(theme('dark'));
    const rejected = assert.rejects(saving, { code: 'EACCES' });
    await writing;
    const exiting = app.requestExit();
    await new Promise(setImmediate);
    assert.equal(app.counters.close, 1);
    assert.equal(app.counters.quit, 0);
    release();
    await rejected;
    assert.equal(await exiting, true);
    assert.equal(app.counters.quit, 1);
  } finally {
    release();
    await app.cleanup();
  }
});

test('preference errors retain the hardware restoration exit guard and permit a later retry', async () => {
  let restorationFailed = true;
  const app = await host({
    writeFault: async () => {
      throw denied();
    },
    closeFault: async () => {
      if (restorationFailed) throw new Error('Synthetic hardware restoration has not finished.');
    },
  });
  try {
    await assert.rejects(app.command(theme('dark')), { code: 'EACCES' });
    assert.equal(await app.requestExit(), false);
    assert.equal(await app.requestExit(), false);
    assert.equal(app.counters.quit, 0);
    assert.equal(app.counters.close, 2);
    assert.ok(
      app.counters.notices.some((value) => /restoration has not finished/.test(value.Message)),
    );
    restorationFailed = false;
    assert.equal(await app.requestExit(), true);
    assert.equal(app.counters.quit, 1);
  } finally {
    await app.cleanup();
  }
});
