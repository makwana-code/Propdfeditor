const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('proPdfDesktop', Object.freeze({
  openPrintPreview: bytes => ipcRenderer.invoke('desktop:open-print-preview', bytes),
  protectPdf: (bytes, options) => ipcRenderer.invoke('desktop:protect-pdf', bytes, options),
  protectNativePdf: (documentId, options) => ipcRenderer.invoke('desktop:protect-native-pdf', documentId, options),
  getSystemInfo: () => ipcRenderer.invoke('desktop:get-system-info'),
  openPdf: () => ipcRenderer.invoke('desktop:open-pdf'),
  routeLocalPdf: async (file, forceNative = false) => {
    const localPath = webUtils.getPathForFile(file);
    // Documents created in memory (blank, merged, etc.) have no path.
    if (!localPath) return null;
    return ipcRenderer.invoke('desktop:route-local-pdf', localPath, file.size, forceNative);
  },
  savePdfCopy: (documentId, printPreview = false) => ipcRenderer.invoke('desktop:save-pdf-copy', documentId, printPreview),
  addText: (documentId, pageIndex, x, y, fontSize, text, style) =>
    ipcRenderer.invoke('desktop:add-text', documentId, pageIndex, x, y, fontSize, text, style),
  addOcrText: (documentId, pageIndex, x, y, fontSize, text) => ipcRenderer.invoke('desktop:add-ocr-text', documentId, pageIndex, x, y, fontSize, text),
  addPositionedOcr: (documentId, pageIndex, words) => ipcRenderer.invoke('desktop:add-positioned-ocr', documentId, pageIndex, words),
  exportPositionedOcrRange: (documentId,pages)=>ipcRenderer.invoke('desktop:export-positioned-ocr-range',documentId,pages),
  inspectTextStyle: (documentId,pageIndex,original) => ipcRenderer.invoke('desktop:inspect-text-style',documentId,pageIndex,original),
  graphicObjectBytes: (bytes,pageIndex,action) => ipcRenderer.invoke('desktop:graphic-object-bytes',bytes,pageIndex,action),
  removeUniqueTextBytes: (bytes,pageIndex,original) => ipcRenderer.invoke('desktop:remove-unique-text-bytes',bytes,pageIndex,original),
  replaceTextBytes: (bytes,pageIndex,original,text) => ipcRenderer.invoke('desktop:replace-text-bytes',bytes,pageIndex,original,text),
  replaceTextObject: (documentId, pageIndex, original, text) => ipcRenderer.invoke('desktop:replace-text-object', documentId, pageIndex, original, text),
  secureRedactRect: (documentId, pageIndex, x, y, width, height) => ipcRenderer.invoke('desktop:secure-redact-rect', documentId, pageIndex, x, y, width, height),
  insertImage: (documentId, pageIndex, x, y, width, height) =>
    ipcRenderer.invoke('desktop:insert-image', documentId, pageIndex, x, y, width, height),
  drawLine: (documentId, pageIndex, x1, y1, x2, y2, width, red, green, blue) =>
    ipcRenderer.invoke('desktop:draw-line', documentId, pageIndex, x1, y1, x2, y2, width, red, green, blue),
  undo: (documentId) => ipcRenderer.invoke('desktop:undo', documentId),
  redo: (documentId) => ipcRenderer.invoke('desktop:redo', documentId),
  drawFreehand: (documentId, pageIndex, points, strokeWidth, red, green, blue) =>
    ipcRenderer.invoke('desktop:draw-freehand', documentId, pageIndex, points, strokeWidth, red, green, blue),
  drawShape: (documentId, pageIndex, shape, x, y, width, height, strokeWidth, red, green, blue) =>
    ipcRenderer.invoke('desktop:draw-shape', documentId, pageIndex, shape, x, y, width, height, strokeWidth, red, green, blue),
  whiteoutRect: (documentId, pageIndex, x, y, width, height) =>
    ipcRenderer.invoke('desktop:whiteout-rect', documentId, pageIndex, x, y, width, height),
  rotatePage: (documentId, pageIndex, quarterTurns) =>
    ipcRenderer.invoke('desktop:rotate-page', documentId, pageIndex, quarterTurns),
  mergePdfs: () => ipcRenderer.invoke('desktop:merge-pdfs'),
  insertPdf: (documentId,index) => ipcRenderer.invoke('desktop:insert-pdf',documentId,index),
  insertDroppedPdf: (documentId,index,file) => {const localPath=webUtils.getPathForFile(file);if(!localPath)throw new Error('Drop a local PDF from Windows Explorer.');return ipcRenderer.invoke('desktop:insert-pdf',documentId,index,localPath);},
  splitPages: (documentId, firstPage, lastPage) => ipcRenderer.invoke('desktop:split-pages', documentId, firstPage, lastPage),
  deletePage: (documentId, pageIndex) =>
    ipcRenderer.invoke('desktop:delete-page', documentId, pageIndex),
  reorderPages: (documentId, pageOrder) =>
    ipcRenderer.invoke('desktop:reorder-pages', documentId, pageOrder),
  readPdfRange: (documentId, offset, length) =>
    ipcRenderer.invoke('desktop:read-pdf-range', documentId, offset, length),
  closePdf: (documentId) => ipcRenderer.invoke('desktop:close-pdf', documentId),
  getPdfInfo: (documentId) => ipcRenderer.invoke('desktop:get-pdf-info', documentId),
  renderPreviewBytes: (bytes,index) => ipcRenderer.invoke('desktop:preview-bytes',bytes,index),
  batchCleanup: (id,cmd,token,a,b) => ipcRenderer.invoke('desktop:batch-cleanup',id,cmd,token,a,b),
  previewPage: (id,index) => ipcRenderer.invoke('desktop:preview-page',id,index),
  exportPages: (id,groups,bytes) => ipcRenderer.invoke('desktop:export-pages',id,groups,bytes),
  editablePage: (id,index) => ipcRenderer.invoke('desktop:editable-page',id,index),
  applyEditedPage: (id,token,bytes) => ipcRenderer.invoke('desktop:apply-edited-page',id,token,bytes),
  renderPdfPage: (documentId, pageIndex, dpi) => ipcRenderer.invoke('desktop:render-pdf-page', documentId, pageIndex, dpi),
  extractPdfPageText: (documentId, pageIndex) => ipcRenderer.invoke('desktop:extract-pdf-page-text', documentId, pageIndex),
  checkPath: (filePath) => ipcRenderer.invoke('desktop:check-path', filePath)
}));
