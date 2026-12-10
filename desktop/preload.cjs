const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('proPdfDesktop', Object.freeze({
  getSystemInfo: () => ipcRenderer.invoke('desktop:get-system-info'),
  checkPath: (filePath) => ipcRenderer.invoke('desktop:check-path', filePath)
}));
