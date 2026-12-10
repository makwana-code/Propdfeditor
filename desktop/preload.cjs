const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('proPdfDesktop', Object.freeze({
  getSystemInfo: () => ipcRenderer.invoke('desktop:get-system-info'),
  openPdf: () => ipcRenderer.invoke('desktop:open-pdf'),
  readPdfRange: (documentId, offset, length) =>
    ipcRenderer.invoke('desktop:read-pdf-range', documentId, offset, length),
  closePdf: (documentId) => ipcRenderer.invoke('desktop:close-pdf', documentId),
  checkPath: (filePath) => ipcRenderer.invoke('desktop:check-path', filePath)
}));
