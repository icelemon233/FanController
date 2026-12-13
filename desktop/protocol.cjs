const workerActions = new Set([
  'ready',
  'reconnect',
  'enableMotherboard',
  'smart',
  'plan',
  'resumeSaved',
  'release',
  'apply',
  'rescan',
]);
const windowActions = new Set([
  'minimize',
  'maximize',
  'close',
  'exit',
  'drag',
  'theme',
  'closeBehavior',
]);

function validateCommand(command) {
  if (
    !command ||
    typeof command !== 'object' ||
    Array.isArray(command) ||
    command.Type !== 'command' ||
    (command.Id !== undefined && typeof command.Id !== 'string') ||
    (typeof command.Id === 'string' && command.Id.length > 160) ||
    typeof command.Action !== 'string' ||
    (!workerActions.has(command.Action) && !windowActions.has(command.Action)) ||
    Buffer.byteLength(JSON.stringify(command), 'utf8') > 262144
  )
    throw new Error('无效的桌面请求。');
  if (workerActions.has(command.Action) && !command.Id) throw new Error('风扇请求缺少操作标识。');
  if (
    command.ResumeOnStartup !== undefined &&
    (!['ready', 'reconnect'].includes(command.Action) || command.ResumeOnStartup !== true)
  )
    throw new Error('启动方案选项无效。');
  if (
    command.LastPlanOnly !== undefined &&
    (command.LastPlanOnly !== true || command.ResumeOnStartup !== true)
  )
    throw new Error('启动方案选项无效。');
  if (command.Action === 'smart' && !['静音', '均衡', '强冷'].includes(command.Mode))
    throw new Error('风扇模式无效。');
  if (command.Action === 'theme' && !['system', 'light', 'dark'].includes(command.Mode))
    throw new Error('主题选项无效。');
  if (command.Action === 'closeBehavior' && !['tray', 'exit'].includes(command.Message))
    throw new Error('关闭选项无效。');
  return command;
}

function trustedSender(event, window) {
  return (
    window &&
    !window.isDestroyed() &&
    event.sender === window.webContents &&
    event.senderFrame === window.webContents.mainFrame
  );
}

function developmentServer(value, packaged) {
  if (!value || packaged) return undefined;
  const url = new URL(value);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw new Error('Untrusted development server.');
  return url.origin;
}

module.exports = { validateCommand, trustedSender, workerActions, developmentServer };
