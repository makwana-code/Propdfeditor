const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { randomUUID } = require('node:crypto');

const MAX_RANGE_BYTES = 8 * 1024 * 1024;
const openDocuments = new Map();
let mainWindow;

function assertTrustedSender(event) {
  const url = event.senderFrame?.url || '';
  const trusted = url.startsWith('file://') || url.startsWith('http://localhost:') || url.startsWith('http://127.0.0.1:');
  if (!trusted) throw new Error('Blocked request from an untrusted application page.');
}

function getDocument(event, documentId) {
  assertTrustedSender(event);
  if (typeof documentId !== 'string' || !openDocuments.has(documentId)) {
    throw new Error('The local PDF session is no longer available. Please reopen the file.');
  }
  return openDocuments.get(documentId);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: '#f5f7fb',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  const devUrl = process.env.PROPDF_DEV_SERVER_URL;
  if (devUrl) mainWindow.loadURL(devUrl);
  else mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

ipcMain.handle('desktop:get-system-info', async () => ({
  appVersion: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  release: os.release(),
  totalMemoryBytes: os.totalmem(),
  freeMemoryBytes: os.freemem(),
  cpuCores: os.cpus().length,
  appDataPath: app.getPath('userData'),
  tempPath: app.getPath('temp')
}));

ipcMain.handle('desktop:open-pdf', async (event) => {
  assertTrustedSender(event);
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: 'Open PDF',
    properties: ['openFile'],
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePaths[0]) return null;

  const filePath = selection.filePaths[0];
  const handle = await fs.open(filePath, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('The selected path is not a file.');
    const id = randomUUID();
    openDocuments.set(id, { handle, path: filePath, sizeBytes: stat.size, modifiedMs: stat.mtimeMs });
    return {
      documentId: id,
      name: path.basename(filePath),
      sizeBytes: stat.size,
      modifiedMs: stat.mtimeMs
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
});

ipcMain.handle('desktop:read-pdf-range', async (event, documentId, offset, length) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(offset) || offset < 0 ||
      !Number.isSafeInteger(length) || length < 1 || length > MAX_RANGE_BYTES ||
      offset + length > document.sizeBytes) {
    throw new Error('Invalid PDF byte-range request.');
  }
  const buffer = Buffer.allocUnsafe(length);
  const { bytesRead } = await document.handle.read(buffer, 0, length, offset);
  return { offset, bytesRead, data: buffer.subarray(0, bytesRead).toString('base64') };
});

ipcMain.handle('desktop:close-pdf', async (event, documentId) => {
  const document = getDocument(event, documentId);
  openDocuments.delete(documentId);
  await document.handle.close();
  return true;
});

ipcMain.handle('desktop:check-path', async (event, selectedPath) => {
  assertTrustedSender(event);
  if (typeof selectedPath !== 'string' || selectedPath.length > 32768) throw new Error('Invalid file path.');
  const stat = await fs.stat(selectedPath);
  return { sizeBytes: stat.size, isFile: stat.isFile(), isDirectory: stat.isDirectory() };
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  for (const document of openDocuments.values()) document.handle.close().catch(() => {});
  openDocuments.clear();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
