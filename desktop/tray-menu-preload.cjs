const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cinnaTray', {
  state: () => ipcRenderer.invoke('fan:tray-state'),
  layout: (value) => ipcRenderer.send('fan:tray', 'layout', value),
  dismiss: (reason) => ipcRenderer.send('fan:tray', 'dismiss', reason),
  command: (id) => ipcRenderer.send('fan:tray', 'command', id),
  onRender: (callback) => ipcRenderer.on('fan:tray-render', (_event, value) => callback(value)),
  onFocus: (callback) => ipcRenderer.on('fan:tray-focus', () => callback()),
});
