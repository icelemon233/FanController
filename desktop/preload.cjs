const { contextBridge, ipcRenderer } = require('electron');

const startup = ipcRenderer.sendSync('fan:startup');
contextBridge.exposeInMainWorld('fanController', {
  preferences: startup.preferences ?? {},
  qaOverrides: startup.qaOverrides ?? {},
  loginItem(enabled) {
    if (enabled !== undefined && typeof enabled !== 'boolean') throw new Error('启动选项无效。');
    return ipcRenderer.invoke('fan:login-item', enabled);
  },
  postMessage(message) {
    ipcRenderer.send('fan:command', message);
  },
  subscribe(listener) {
    if (typeof listener !== 'function') throw new Error('A message listener is required.');
    const receive = (_event, data) => listener({ data });
    ipcRenderer.on('fan:message', receive);
    return () => {
      ipcRenderer.off('fan:message', receive);
    };
  },
});
if (startup.qa) {
  contextBridge.exposeInMainWorld('__fanControllerUiQa', { page: startup.page ?? 'home' });
}
window.addEventListener('fancontroller-exit-approved', () => ipcRenderer.send('fan:exit-approved'));
window.addEventListener('DOMContentLoaded', () => ipcRenderer.send('fan:renderer-loaded'));
