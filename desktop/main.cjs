const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');

let mainWindow;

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
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'frontend', 'dist', 'index.html'));
  }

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
  cpuCores: os.cpus().length
}));

ipcMain.handle('desktop:check-path', async (_event, selectedPath) => {
  if (typeof selectedPath !== 'string' || selectedPath.length > 32768) {
    throw new Error('Invalid file path.');
  }
  const stat = await fs.stat(selectedPath);
  return { sizeBytes: stat.size, isFile: stat.isFile(), isDirectory: stat.isDirectory() };
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
