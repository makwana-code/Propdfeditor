const { app, BrowserWindow, dialog, ipcMain, shell, protocol, net, safeStorage } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const syncFs = require('node:fs');
const { getSessionJournalPath, persistDocumentSession, recoverDocumentSession } = require('./session-journal.cjs');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
const execFileAsync = promisify(execFile);
const { createNativeWorkQueue } = require('./native-work-queue.cjs');
const { encryptPdfFile, validateOptions } = require('./local-encryption.cjs');
const {exportTextOverlay,runBoundedQpdf,assertOpenFileIdentity}=require('./native-overlay-export.cjs');
// One native process at a time: two individually capped 12 GiB editors
// could otherwise exceed a 16 GiB machine's aggregate memory budget.
const enqueueNativeWork = createNativeWorkQueue(1, 32);

// A standard, secure app:// origin allows bundled workers, WASM and OCR language
// assets to load locally without enabling remote access or disabling web security.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

const MAX_RANGE_BYTES = 8 * 1024 * 1024;

// Deterministic native-IPC integration tests only. This is disabled in packaged
// builds and requires an explicit opt-in environment flag in an unpackaged app.
if (!app.isPackaged && process.env.PROPDF_E2E === '1') {
  const testOpenPath = process.env.PROPDF_E2E_OPEN_PATH ? path.resolve(process.env.PROPDF_E2E_OPEN_PATH) : null;
  let testOpenPaths = [];
  try {
    const parsed = JSON.parse(process.env.PROPDF_E2E_OPEN_PATHS || '[]');
    if (Array.isArray(parsed)) testOpenPaths = parsed.filter(value => typeof value === 'string' && value.length > 0).map(value => path.resolve(value));
  } catch {
    throw new Error('PROPDF_E2E_OPEN_PATHS must be a JSON array of file paths.');
  }
  let testSavePaths = [];
  try {
    const parsed = JSON.parse(process.env.PROPDF_E2E_SAVE_PATHS || '[]');
    if (Array.isArray(parsed)) testSavePaths = parsed.filter(value => typeof value === 'string' && value.length > 0).map(value => path.resolve(value));
  } catch {
    throw new Error('PROPDF_E2E_SAVE_PATHS must be a JSON array of file paths.');
  }
  shell.openPath = async filePath => { await fs.access(filePath); console.log('[PROPDF_E2E] local PDF viewer handoff: ' + filePath); return ''; };
  dialog.showOpenDialog = async () => {
    const filePath = testOpenPaths.length ? testOpenPaths.shift() : testOpenPath;
    if (!filePath) throw new Error('PROPDF_E2E_OPEN_DIALOG_QUEUE_EXHAUSTED');
    console.log('[PROPDF_E2E] open dialog selected ' + filePath + '; queued paths remaining: ' + testOpenPaths.length);
    return { canceled: false, filePaths: [filePath] };
  };
  dialog.showSaveDialog = async () => {
    const filePath = testSavePaths.shift();
    if (!filePath) throw new Error('PROPDF_E2E_SAVE_DIALOG_QUEUE_EXHAUSTED');
    console.log('[PROPDF_E2E] save dialog selected ' + filePath + '; queued paths remaining: ' + testSavePaths.length);
    return { canceled: false, filePath };
  };
}
const openDocuments = new Map();
const closingDocuments = new Map();
let mainWindow;

function assertTrustedSender(event) {
  const url = event.senderFrame?.url || '';
  const trusted = url.startsWith('app://renderer/') || url.startsWith('file://') || url.startsWith('http://localhost:') || url.startsWith('http://127.0.0.1:');
  if (!trusted) throw new Error('Blocked request from an untrusted application page.');
}

function assertSafeExportDestination(document, destination) {
  const candidate = path.resolve(destination).toLowerCase();
  const protectedPaths = [
    document.originalPath,
    document.path,
    ...(document.undoStack || []),
    ...(document.redoStack || [])
  ].filter(Boolean);
  if (protectedPaths.some(value => path.resolve(value).toLowerCase() === candidate)) {
    throw new Error('Choose a new destination. The original PDF and existing undo/redo versions are protected from overwrite.');
  }
}

function getDocument(event, documentId) {
  assertTrustedSender(event);
  if (typeof documentId !== 'string' || !openDocuments.has(documentId)) {
    throw new Error('The local PDF session is no longer available. Please reopen the file.');
  }
  return openDocuments.get(documentId);
}

async function switchDocumentVersion(document, targetPath) {
  const nextHandle = await fs.open(targetPath, 'r');
  try {
    const stat = await nextHandle.stat();
    if (!stat.isFile() || stat.size < 1) throw new Error('The selected session version is not a valid PDF file.');
    const info = JSON.parse(await runNativeEngine(['info', targetPath]));
    if (!Number.isSafeInteger(info.pageCount) || info.pageCount < 1) throw new Error('The selected session version has invalid PDF page metadata.');
    const previousHandle = document.handle;
    // Discard cached text from previous versions, including pre-redaction text.
    clearPersistentPages();
    pageTextCache.clear();
    document.handle = nextHandle;
    document.path = targetPath;
    document.sizeBytes = stat.size;
    document.modifiedMs = stat.mtimeMs;
    await previousHandle.close();
    return { name: path.basename(targetPath), sizeBytes: stat.size, pageCount: info.pageCount };
  } catch (error) {
    await nextHandle.close().catch(() => {});
    throw error;
  }
}

async function adoptExportedPdf(document, destination) {
  document.undoStack ||= [];
  document.redoStack ||= [];
  const previousPath = document.path;
  await switchDocumentVersion(document, destination);
  document.undoStack.push(previousPath);
  if (document.undoStack.length > 50) document.undoStack.shift();
  document.redoStack.length = 0;
  await persistDocumentSession(document);
  return { name: path.basename(destination), sizeBytes: document.sizeBytes };
}

function nativeEnginePath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked', 'native', 'bin', 'propdf-native.exe')
    : path.join(__dirname, 'native', 'bin', 'propdf-native.exe');
}

// Read-only operations remain bounded to two minutes. Full-file exports
// may legitimately take several minutes for dense multi-GiB documents.
const nativeReadCommands = new Set(['info','text','render','rotation','inspect-text-style','page-geometry']);
async function runNativeEngine(args) {
  const executable = nativeEnginePath();
  try {
    // Keep substantial RAM available to Windows and Electron. The cap is
    // enforced by the native process, not by delayed JS memory polling.
    const readOnly = nativeReadCommands.has(args[0]);
    const env = {...process.env};
    delete env.PROPDF_NATIVE_MEMORY_LIMIT_BYTES;
    if (process.platform === 'win32') {
      const budget = Math.floor(Math.min(12 * 1024 ** 3, os.totalmem() * 0.75));
      env.PROPDF_NATIVE_MEMORY_LIMIT_BYTES = String(budget);
    }
    const { stdout } = await enqueueNativeWork(() => execFileAsync(executable, args, {
      windowsHide: true,
      timeout: readOnly ? 120000 : 20 * 60 * 1000,
      maxBuffer: 4 * 1024 * 1024,
      env
    }));
    return stdout.trim();
  } catch (error) {
    const detail = String(error.stderr || error.message || 'Unknown native engine error').trim();
    if(detail.includes('GRAPHIC_REOPEN_AUDIT_FAILED'))throw new Error('GRAPHIC_REOPEN_AUDIT_FAILED: regenerated graphic objects did not match the expected page object audit. No edited copy was accepted. Original unchanged.');
    throw new Error(`Native PDF engine failed: ${detail.slice(0, 500)}${nativeReadCommands.has(args[0]) ? '' : ' Editing is subject to the native memory budget; large exports may exceed it. The source PDF is not changed by a failed export.'}`);
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: '#f5f7fb',
    title: 'ProPDF Studio',
    icon: app.isPackaged ? path.join(process.resourcesPath, 'app-icon.png') : path.join(__dirname, 'build', 'icon.png'),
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
  else mainWindow.loadURL('app://renderer/index.html');

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

// The desktop renderer cannot open browser popups. Export a user-selected
// local printable copy and open it in the Windows default PDF viewer.
ipcMain.handle('desktop:open-print-preview', async (event, bytes) => {
  assertTrustedSender(event);
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 100 || bytes.byteLength > 100 * 1024 * 1024) {
    throw new Error('Print preview supports PDFs up to 100 MiB. Save larger PDFs and print them from your PDF viewer.');
  }
  const data = Buffer.from(bytes);
  if (data.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('Invalid PDF print preview.');
  const selection = await dialog.showSaveDialog(mainWindow, {title:'Save printable PDF copy',defaultPath:'print-preview.pdf',filters:[{name:'PDF document',extensions:['pdf']}]});
  if (selection.canceled || !selection.filePath) return false;
  const target = selection.filePath;
  if (path.extname(target).toLowerCase() !== '.pdf') throw new Error('Choose a PDF filename.');
  // Do not overwrite an existing source file or a previously saved copy.
  await fs.writeFile(target, data, {flag:'wx'});
  const error = await shell.openPath(target);
  if (error) throw new Error('Printable copy saved, but Windows could not open the PDF viewer.');
  return true;
});

ipcMain.handle('desktop:protect-pdf', async (event, bytes, options) => {
  assertTrustedSender(event);
  validateOptions(options);
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 100 || bytes.byteLength > 100*1024*1024) throw new Error('Local encryption supports PDFs up to 100 MiB.');
  if(Buffer.from(bytes.subarray(0,5)).toString('ascii')!=='%PDF-') throw new Error('Invalid PDF.');
  const selection=await dialog.showSaveDialog(mainWindow,{title:'Save password-protected PDF',defaultPath:'protected.pdf',filters:[{name:'PDF document',extensions:['pdf']}]});
  if(selection.canceled||!selection.filePath)return false;
  const folder=await fs.mkdtemp(path.join(app.getPath('temp'),'propdf-protect-'));
  const input=path.join(folder,'input.pdf');
  try {
    await fs.writeFile(input,bytes,{flag:'wx',mode:0o600});
    const executable=path.join(path.dirname(nativeEnginePath()),'qpdf','bin','qpdf.exe');
    return await encryptPdfFile(executable,input,selection.filePath,options);
  } finally {await fs.rm(folder,{recursive:true,force:true}).catch(()=>{});}
});

ipcMain.handle('desktop:protect-native-pdf', async (event, documentId, options) => {
  const document=getDocument(event,documentId);
  validateOptions(options);
  const source=await document.handle.stat();
  if(source.size!==document.sizeBytes||source.mtimeMs!==document.modifiedMs) throw new Error('The source PDF changed; close and reopen it before protecting.');
  if(source.size>100*1024*1024) throw new Error('Local encryption currently supports PDFs up to 100 MiB.');
  const selection=await dialog.showSaveDialog(mainWindow,{title:'Save password-protected PDF',defaultPath:path.join(path.dirname(document.path),path.basename(document.path,'.pdf')+' - Protected.pdf'),filters:[{name:'PDF document',extensions:['pdf']}]});
  if(selection.canceled||!selection.filePath)return false;
  assertSafeExportDestination(document,selection.filePath);
  return await encryptPdfFile(path.join(path.dirname(nativeEnginePath()),'qpdf','bin','qpdf.exe'),document.path,selection.filePath,options);
});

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

  return openLocalDocument(selection.filePaths[0]);
});

// The path comes from Electron's webUtils for an actual user-selected File.
// Ask PDFium for the page count before copying any document bytes into React.
ipcMain.handle('desktop:route-local-pdf', async (event, filePath, expectedBytes, forceNative) => {
  assertTrustedSender(event);
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) ||
      path.extname(filePath).toLowerCase() !== '.pdf' || typeof forceNative !== 'boolean') {
    throw new Error('Choose a local PDF file.');
  }
  return openLocalDocument(filePath, { expectedBytes, forceNative });
});

async function openLocalDocument(filePath, route = null) {
  let handle = await fs.open(filePath, 'r');
  try {
    const originalStat = await handle.stat();
    if (!originalStat.isFile()) throw new Error('The selected path is not a file.');
    let pageCount;
    if (route) {
      if (!Number.isSafeInteger(route.expectedBytes) || originalStat.size !== route.expectedBytes) {
        throw new Error('The selected PDF changed. Please select it again.');
      }
      // Compare open handles only. stat(path) and fstat(handle) can report
      // different volume identifiers on Windows for the very same PDF.
      const baseline = await handle.stat({ bigint: true });
      pageCount = await nativePageCount(filePath);
      if (!route.forceNative && originalStat.size < 192 * 1024 ** 2 && pageCount <= 5000) {
        await handle.close();
        return null;
      }
      await assertOpenFileIdentity(handle, filePath, baseline);
    }
    const sessionJournalPath = getSessionJournalPath(app.getPath('userData'), filePath);
    const recovery = await recoverDocumentSession({
      journalPath: sessionJournalPath,
      originalPath: filePath,
      originalStat,
      validatePdf: async candidate => JSON.parse(await runNativeEngine(['info', candidate]))
    });
    const currentPath = recovery.currentPath;
    const undoStack = recovery.undoStack;
    const redoStack = recovery.redoStack;
    const recoveredSession = recovery.recoveredSession;
    if (recoveredSession) {
      await handle.close();
      handle = await fs.open(currentPath, 'r');
    }
    const stat = await handle.stat();
    const id = randomUUID();
    const document = {
      handle,
      path: currentPath,
      sizeBytes: stat.size,
      modifiedMs: stat.mtimeMs,
      originalPath: filePath,
      originalSizeBytes: originalStat.size,
      originalModifiedMs: originalStat.mtimeMs,
      sessionJournalPath,
      undoStack,
      redoStack
    };
    // Recovery can point to a different revision with a different page count.
    if (route && recoveredSession) pageCount = await nativePageCount(currentPath);
    openDocuments.set(id, document);
    return {
      ...(route ? { pageCount } : {}),
      documentId: id,
      name: path.basename(currentPath),
      sizeBytes: stat.size,
      modifiedMs: stat.mtimeMs,
      recoveredSession,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0
    };
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
}

ipcMain.handle('desktop:save-pdf-copy', async (event, documentId, printPreview = false) => {
  const document = getDocument(event, documentId);
  if (typeof printPreview !== 'boolean') throw new Error('Invalid print preview option.');
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: printPreview ? 'Save Printable PDF Copy' : 'Save a Copy of PDF',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + (printPreview ? ' - Print.pdf' : ' - Copy.pdf')),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);

  const temporaryPath = path.join(path.dirname(destination), `.propdf-${randomUUID()}.tmp`);
  try {
    const [sourceBefore, destinationFs] = await Promise.all([
      document.handle.stat(),
      fs.statfs(path.dirname(destination))
    ]);
    if (sourceBefore.size !== document.sizeBytes || sourceBefore.mtimeMs !== document.modifiedMs) {
      throw new Error('The original PDF changed after it was opened. Close and reopen it before saving a copy.');
    }
    const availableBytes = Number(destinationFs.bavail) * Number(destinationFs.bsize);
    if (!Number.isFinite(availableBytes) || availableBytes < document.sizeBytes + 64 * 1024 * 1024) {
      throw new Error('Not enough free disk space to save a safe PDF copy. Keep at least the PDF size plus 64 MB free.');
    }

    await fs.copyFile(document.path, temporaryPath);
    const [copied, sourceAfter, currentPath] = await Promise.all([
      fs.stat(temporaryPath),
      document.handle.stat(),
      fs.stat(document.path)
    ]);
    if (copied.size !== document.sizeBytes ||
        sourceAfter.size !== sourceBefore.size ||
        sourceAfter.mtimeMs !== sourceBefore.mtimeMs ||
        currentPath.size !== sourceBefore.size ||
        currentPath.mtimeMs !== sourceBefore.mtimeMs) {
      throw new Error('The source PDF changed during copying or the copy is incomplete. The destination was not published.');
    }
    await fs.rename(temporaryPath, destination);
    let printOpened = false;
    if (printPreview) {
      try { printOpened = !(await shell.openPath(destination)); } catch { /* The saved copy is still available. */ }
    }
    return { name: path.basename(destination), sizeBytes: copied.size, printOpened };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error(`Could not save the PDF copy: ${String(error.message || error).slice(0, 400)}`);
  }
});

ipcMain.handle('desktop:whiteout-rect', async (event, documentId, pageIndex, x, y, width, height) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  const values = [x, y, width, height];
  if (values.some(value => typeof value !== 'number' || !Number.isFinite(value)) || Math.abs(x) > 100000 || Math.abs(y) > 100000 || width <= 0 || height <= 0 || width > 100000 || height > 100000) throw new Error('Invalid whiteout rectangle coordinates or dimensions.');
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with Visual Whiteout',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Visual Whiteout.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-whiteout-' + randomUUID() + '.tmp.pdf');
  try {
    const before = await document.handle.stat();
    if (before.size !== document.sizeBytes || before.mtimeMs !== document.modifiedMs) throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (pageIndex >= info.pageCount) throw new Error('Page number is outside this PDF.');
    await runNativeEngine(['whiteout-rect', document.path, temporaryPath, String(pageIndex), String(x), String(y), String(width), String(height)]);
    const exported = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exported.pageCount !== info.pageCount) throw new Error('Whiteout export changed the page count.');
    const after = await document.handle.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('The source PDF changed during export.');
    const stat = await fs.stat(temporaryPath);
    if (!stat.isFile() || stat.size < 1) throw new Error('Whiteout export is empty.');
    await fs.rename(temporaryPath, destination);
    await adoptExportedPdf(document, destination);
    return { name: path.basename(destination), sizeBytes: stat.size, pageCount: exported.pageCount, visualOnly: true };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not export visual whiteout: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:secure-redact-rect', async (event, documentId, pageIndex, x, y, width, height) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  const values = [x, y, width, height];
  if (values.some(value => typeof value !== 'number' || !Number.isFinite(value)) || x < 0 || y < 0 || width <= 0 || height <= 0 || width > 100000 || height > 100000) throw new Error('Invalid secure-redaction rectangle.');
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with Rasterized Secure Redaction',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Redacted.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-redact-' + randomUUID() + '.tmp.pdf');
  try {
    const before = await document.handle.stat();
    if (before.size !== document.sizeBytes || before.mtimeMs !== document.modifiedMs) throw new Error('The source PDF changed after it was opened. Reopen it before redacting.');
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (pageIndex >= info.pageCount) throw new Error('Page number is outside this PDF.');
    const audit = JSON.parse(await runNativeEngine(['redact-raster', document.path, temporaryPath, String(pageIndex), String(x), String(y), String(width), String(height)]));
    if (audit.saved !== true || audit.structureAuditPassed !== true || audit.pageIndex !== pageIndex || audit.pageCount !== info.pageCount || audit.dpi !== 144) {
      throw new Error('Redaction validation failed: native structure audit did not confirm this export.');
    }
    const exported = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exported.pageCount !== info.pageCount) throw new Error('Redaction export changed the page count.');
    const remainingText = await runNativeEngine(['text', temporaryPath, String(pageIndex)]);
    if (remainingText.trim().length !== 0) throw new Error('Redaction validation failed: searchable source text remains on the redacted page.');
    const after = await document.handle.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('The source PDF changed during redaction.');
    const stat = await fs.stat(temporaryPath);
    if (!stat.isFile() || stat.size < 1) throw new Error('Redaction export is empty.');
    await fs.rename(temporaryPath, destination);
    await adoptExportedPdf(document, destination);
    return { name: path.basename(destination), sizeBytes: stat.size, pageCount: exported.pageCount, redactedPageIndex: pageIndex, dpi: 144, pageRasterized: true };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not securely redact PDF page: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:insert-image', async (event, documentId, pageIndex, x, y, width, height) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  const values = [x, y, width, height];
  if (values.some(value => typeof value !== 'number' || !Number.isFinite(value)) ||
      Math.abs(x) > 100000 || Math.abs(y) > 100000 || width <= 0 || height <= 0 || width > 100000 || height > 100000) {
    throw new Error('Invalid image position or dimensions.');
  }
  const imageSelection = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose a JPEG image to insert',
    properties: ['openFile'],
    filters: [{ name: 'JPEG images', extensions: ['jpg', 'jpeg'] }]
  });
  if (imageSelection.canceled || !imageSelection.filePaths?.[0]) return null;
  const imagePath = imageSelection.filePaths[0];
  const imageStat = await fs.stat(imagePath);
  if (!imageStat.isFile() || imageStat.size < 4 || imageStat.size > 100 * 1024 * 1024) throw new Error('Choose a JPEG image smaller than 100 MB.');
  const signature = Buffer.alloc(2);
  const imageHandle = await fs.open(imagePath, 'r');
  try { await imageHandle.read(signature, 0, 2, 0); } finally { await imageHandle.close(); }
  if (signature[0] !== 0xff || signature[1] !== 0xd8) throw new Error('The selected file is not a valid JPEG image.');
  if (process.env.PROPDF_E2E === '1') console.log('[PROPDF_E2E] insert-image: JPEG validated (' + imageStat.size + ' bytes).');
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with Embedded Image',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Image.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-image-' + randomUUID() + '.tmp.pdf');
  try {
    const before = await document.handle.stat();
    if (before.size !== document.sizeBytes || before.mtimeMs !== document.modifiedMs) throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    if (process.env.PROPDF_E2E === '1') console.log('[PROPDF_E2E] insert-image: reading source PDF metadata.');
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (process.env.PROPDF_E2E === '1') console.log('[PROPDF_E2E] insert-image: source metadata returned; pages=' + info.pageCount + '.');
    if (pageIndex >= info.pageCount) throw new Error('Page number is outside this PDF.');
    if (process.env.PROPDF_E2E === '1') console.log('[PROPDF_E2E] insert-image: invoking native JPEG insertion.');
    await runNativeEngine(['insert-jpeg', document.path, temporaryPath, String(pageIndex), imagePath, String(x), String(y), String(width), String(height)]);
    if (process.env.PROPDF_E2E === '1') console.log('[PROPDF_E2E] insert-image: native JPEG insertion completed.');
    const exported = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (process.env.PROPDF_E2E === '1') console.log('[PROPDF_E2E] insert-image: output metadata validated; pages=' + exported.pageCount + '.');
    if (exported.pageCount !== info.pageCount) throw new Error('Image insertion changed the page count.');
    const after = await document.handle.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('The source PDF changed during image insertion.');
    const stat = await fs.stat(temporaryPath);
    if (!stat.isFile() || stat.size < 1) throw new Error('Image export is empty.');
    if (process.env.PROPDF_E2E === '1') console.log('[PROPDF_E2E] insert-image: renaming validated temporary PDF.');
    await fs.rename(temporaryPath, destination);
    if (process.env.PROPDF_E2E === '1') console.log('[PROPDF_E2E] insert-image: destination rename completed; adopting exported session.');
    await adoptExportedPdf(document, destination);
    if (process.env.PROPDF_E2E === '1') console.log('[PROPDF_E2E] insert-image: exported session adopted; returning IPC result.');
    return { name: path.basename(destination), sizeBytes: stat.size, pageCount: exported.pageCount, imageEmbedded: true };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not embed image in PDF: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:draw-line', async (event, documentId, pageIndex, x1, y1, x2, y2, width, red, green, blue) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  const values = [x1, y1, x2, y2, width];
  if (values.some(value => typeof value !== 'number' || !Number.isFinite(value))) throw new Error('Line coordinates and width must be finite numbers.');
  if (width < 0.1 || width > 100 || values.slice(0, 4).some(value => Math.abs(value) > 100000)) throw new Error('Line coordinates or width are outside the supported range.');
  for (const [name, value] of [['red', red], ['green', green], ['blue', blue]]) {
    if (!Number.isInteger(value) || value < 0 || value > 255) throw new Error('Invalid ' + name + ' colour component.');
  }
  if (x1 === x2 && y1 === y2) throw new Error('A line must have two different endpoints.');
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with Drawing',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Drawing.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-draw-' + randomUUID() + '.tmp.pdf');
  try {
    const before = await document.handle.stat();
    if (before.size !== document.sizeBytes || before.mtimeMs !== document.modifiedMs) throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (pageIndex >= info.pageCount) throw new Error('Page number is outside this PDF.');
    await runNativeEngine(['draw-line', document.path, temporaryPath, String(pageIndex), String(x1), String(y1), String(x2), String(y2), String(width), String(red), String(green), String(blue)]);
    const exported = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exported.pageCount !== info.pageCount) throw new Error('Drawing export changed the page count.');
    const after = await document.handle.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('The source PDF changed during drawing.');
    const stat = await fs.stat(temporaryPath);
    if (!stat.isFile() || stat.size < 1) throw new Error('Drawing export is empty.');
    await fs.rename(temporaryPath, destination);
    await adoptExportedPdf(document, destination);
    return { name: path.basename(destination), sizeBytes: stat.size, pageCount: exported.pageCount };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not export drawing: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:draw-freehand', async (event, documentId, pageIndex, points, strokeWidth, red, green, blue) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  if (!Array.isArray(points) || points.length < 2 || points.length > 500) throw new Error('Freehand drawing requires 2–500 points.');
  if (points.some(point => !point || typeof point.x !== 'number' || typeof point.y !== 'number' ||
      !Number.isFinite(point.x) || !Number.isFinite(point.y) || Math.abs(point.x) > 100000 || Math.abs(point.y) > 100000)) {
    throw new Error('Freehand points must contain finite X/Y coordinates.');
  }
  if (typeof strokeWidth !== 'number' || !Number.isFinite(strokeWidth) || strokeWidth < 0.1 || strokeWidth > 100) {
    throw new Error('Stroke width must be between 0.1 and 100 points.');
  }
  for (const [name, value] of [['red', red], ['green', green], ['blue', blue]]) {
    if (!Number.isInteger(value) || value < 0 || value > 255) throw new Error('Invalid ' + name + ' colour component.');
  }
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with Freehand Drawing',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Freehand.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-freehand-' + randomUUID() + '.tmp.pdf');
  try {
    const before = await document.handle.stat();
    if (before.size !== document.sizeBytes || before.mtimeMs !== document.modifiedMs) throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (pageIndex >= info.pageCount) throw new Error('Page number is outside this PDF.');
    const args = ['draw-freehand', document.path, temporaryPath, String(pageIndex), String(strokeWidth), String(red), String(green), String(blue)];
    for (const point of points) args.push(String(point.x), String(point.y));
    await runNativeEngine(args);
    const exported = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exported.pageCount !== info.pageCount) throw new Error('Freehand export changed the page count.');
    const after = await document.handle.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('The source PDF changed during freehand drawing.');
    const stat = await fs.stat(temporaryPath);
    if (!stat.isFile() || stat.size < 1) throw new Error('Freehand export is empty.');
    await fs.rename(temporaryPath, destination);
    await adoptExportedPdf(document, destination);
    return { name: path.basename(destination), sizeBytes: stat.size, pageCount: exported.pageCount, points: points.length };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not export freehand drawing: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:draw-shape', async (event, documentId, pageIndex, shape, x, y, width, height, strokeWidth, red, green, blue) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  if (shape !== 'rectangle' && shape !== 'ellipse') throw new Error('Unsupported drawing shape.');
  const values = [x, y, width, height, strokeWidth];
  if (values.some(value => typeof value !== 'number' || !Number.isFinite(value))) throw new Error('Shape coordinates and stroke width must be finite numbers.');
  if (width <= 0 || height <= 0 || width > 100000 || height > 100000 || Math.abs(x) > 100000 || Math.abs(y) > 100000 || strokeWidth < 0.1 || strokeWidth > 100) throw new Error('Shape dimensions or stroke width are outside the supported range.');
  for (const [name, value] of [['red', red], ['green', green], ['blue', blue]]) {
    if (!Number.isInteger(value) || value < 0 || value > 255) throw new Error('Invalid ' + name + ' colour component.');
  }
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with ' + (shape === 'rectangle' ? 'Rectangle' : 'Ellipse'),
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - ' + (shape === 'rectangle' ? 'Rectangle' : 'Ellipse') + '.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-shape-' + randomUUID() + '.tmp.pdf');
  try {
    const before = await document.handle.stat();
    if (before.size !== document.sizeBytes || before.mtimeMs !== document.modifiedMs) throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (pageIndex >= info.pageCount) throw new Error('Page number is outside this PDF.');
    const nativeCommand = shape === 'rectangle' ? 'draw-rect' : 'draw-ellipse';
    await runNativeEngine([nativeCommand, document.path, temporaryPath, String(pageIndex), String(x), String(y), String(width), String(height), String(strokeWidth), String(red), String(green), String(blue)]);
    const exported = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exported.pageCount !== info.pageCount) throw new Error('Shape export changed the page count.');
    const after = await document.handle.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('The source PDF changed during shape drawing.');
    const stat = await fs.stat(temporaryPath);
    if (!stat.isFile() || stat.size < 1) throw new Error('Shape export is empty.');
    await fs.rename(temporaryPath, destination);
    await adoptExportedPdf(document, destination);
    return { name: path.basename(destination), sizeBytes: stat.size, pageCount: exported.pageCount };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not export shape: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:add-text', async (event, documentId, pageIndex, x, y, fontSize, text, style) => {
  const standardFonts = new Set(["Helvetica","Helvetica-Bold","Helvetica-Oblique","Helvetica-BoldOblique","Times-Roman","Times-Bold","Times-Italic","Times-BoldItalic","Courier","Courier-Bold","Courier-Oblique","Courier-BoldOblique"]);
  if(style !== undefined && (!style || typeof style !== 'object' || !standardFonts.has(style.font) || typeof style.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(style.color))) throw new Error('Invalid native text font or color.');
  if(style?.boundedOverlay!==undefined&&typeof style.boundedOverlay!=='boolean')throw new Error('Invalid overlay mode.');
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  for (const [name, value] of [['X', x], ['Y', y], ['font size', fontSize]]) {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid ' + name + '.');
  }
  if (fontSize < 1 || fontSize > 300) throw new Error('Font size must be between 1 and 300 points.');
  if (typeof text !== 'string' || !text.trim() || text.length > 1000 || /[^\x20-\x7E]/.test(text)) {
    throw new Error('For this first version, enter 1–1000 printable English characters.');
  }
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with Added Text',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Edited.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-edit-' + randomUUID() + '.tmp.pdf');
  try {
    const sourceBefore = await document.handle.stat();
    if (sourceBefore.size !== document.sizeBytes || sourceBefore.mtimeMs !== document.modifiedMs) {
      throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    }
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (pageIndex >= info.pageCount) throw new Error('Page number is outside this PDF.');
    if(style?.boundedOverlay===true){
      // User-selected beta additive-text route. Never silently fall back to
      // a memory-intensive full save when geometry or safety checks fail.
      const sourcePath=document.path,sourceHandle=document.handle;
      const identity=await assertOpenFileIdentity(sourceHandle,sourcePath);
      const checkedSource=await sourceHandle.stat();
      if(checkedSource.size!==sourceBefore.size||checkedSource.mtimeMs!==sourceBefore.mtimeMs)throw new Error('Open PDF changed before overlay export.');
      const geometry=JSON.parse(await runNativeEngine(['page-geometry',sourcePath,String(pageIndex)]));
      const budget=Math.floor(Math.min(12*1024**3,os.totalmem()*.75));
      const ensureCurrent=async()=>{
        if(openDocuments.get(documentId)!==document||document.path!==sourcePath||document.handle!==sourceHandle)throw new Error('PDF session changed during overlay export.');
        await assertOpenFileIdentity(sourceHandle,sourcePath,identity);
      };
      await ensureCurrent();
      // Service output is staged under a fresh name, so a concurrent session
      // change can abort before the requested destination becomes visible.
      const result=await exportTextOverlay({nativeExe:nativeEnginePath(),source:sourcePath,destination:temporaryPath,pageIndex,geometry,pageCount:info.pageCount,text,x,y,fontSize,font:style.font,color:style.color,budget,readNative:runNativeEngine,run:(exe,args,opts)=>enqueueNativeWork(()=>runBoundedQpdf(exe,args,opts))});
      await ensureCurrent();
      await fs.link(temporaryPath,destination);
      await fs.unlink(temporaryPath);
      await adoptExportedPdf(document,destination);
      return {name:path.basename(destination),sizeBytes:result.sizeBytes,pageCount:result.pageCount,saveMode:'bounded-overlay-beta'};
    }
    await runNativeEngine([style?'add-text-styled':'add-text', document.path, temporaryPath, String(pageIndex), String(x), String(y), String(fontSize), text, ...(style?[style.font,style.color.slice(1)]:[])]);
    const exportedInfo = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exportedInfo.pageCount !== info.pageCount) throw new Error('Export validation failed: page count changed.');
    const exportedText = await runNativeEngine(['text', temporaryPath, String(pageIndex)]);
    if (!exportedText.includes(text)) throw new Error('Export validation failed: inserted text could not be found after reopening.');
    const sourceAfter = await document.handle.stat();
    if (sourceAfter.size !== sourceBefore.size || sourceAfter.mtimeMs !== sourceBefore.mtimeMs) {
      throw new Error('The source PDF changed during editing. Export was cancelled.');
    }
    const resultStat = await fs.stat(temporaryPath);
    if (!resultStat.isFile() || resultStat.size < 1) throw new Error('Export validation failed: output file is empty.');
    await fs.rename(temporaryPath, destination);
    await adoptExportedPdf(document, destination);
    return { name: path.basename(destination), sizeBytes: resultStat.size, pageCount: exportedInfo.pageCount };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not export edited PDF: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:add-ocr-text', async (event, documentId, pageIndex, x, y, fontSize, text) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  for (const [name, value] of [['X', x], ['Y', y], ['font size', fontSize]]) {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid ' + name + '.');
  }
  if (fontSize < 1 || fontSize > 300) throw new Error('Font size must be between 1 and 300 points.');
  if (typeof text !== 'string' || !text.trim() || text.length > 1000 || /[^\x20-\x7E]/.test(text)) {
    throw new Error('For this first version, enter 1–1000 printable English characters.');
  }
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with Searchable OCR Text',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Searchable.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-edit-' + randomUUID() + '.tmp.pdf');
  try {
    const sourceBefore = await document.handle.stat();
    if (sourceBefore.size !== document.sizeBytes || sourceBefore.mtimeMs !== document.modifiedMs) {
      throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    }
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (pageIndex >= info.pageCount) throw new Error('Page number is outside this PDF.');
    await runNativeEngine(['add-invisible-text', document.path, temporaryPath, String(pageIndex), String(x), String(y), String(fontSize), text]);
    const exportedInfo = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exportedInfo.pageCount !== info.pageCount) throw new Error('Export validation failed: page count changed.');
    const exportedText = await runNativeEngine(['text', temporaryPath, String(pageIndex)]);
    if (!exportedText.includes(text)) throw new Error('Export validation failed: OCR text could not be found after reopening.');
    const sourceAfter = await document.handle.stat();
    if (sourceAfter.size !== sourceBefore.size || sourceAfter.mtimeMs !== sourceBefore.mtimeMs) {
      throw new Error('The source PDF changed during editing. Export was cancelled.');
    }
    const resultStat = await fs.stat(temporaryPath);
    if (!resultStat.isFile() || resultStat.size < 1) throw new Error('Export validation failed: output file is empty.');
    await fs.rename(temporaryPath, destination);
    await adoptExportedPdf(document, destination);
    return { name: path.basename(destination), sizeBytes: resultStat.size, pageCount: exportedInfo.pageCount };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not export searchable PDF: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:add-positioned-ocr', async (event, documentId, pageIndex, words) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  if (!Array.isArray(words) || words.length < 1 || words.length > 150) throw new Error('Positioned OCR supports 1–150 words per page.');
  const args = [];
  for (const word of words) {
    if (!word || typeof word.text !== 'string' || !/^[\x21-\x7e]{1,100}$/.test(word.text)) throw new Error('Positioned OCR currently supports printable English words only.');
    const box = [word.x0, word.y0, word.x1, word.y1];
    if (box.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0||v>1) || box[2]<=box[0] || box[3]<=box[1]) throw new Error('Invalid OCR word position.');
    args.push(...box.map(v=>v.toFixed(6)),word.text);
  }
  if (args.reduce((sum,arg)=>sum+arg.length*2+4,0)>22000) throw new Error('OCR batch exceeds the safe Windows command length.');
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with Searchable OCR Text',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Searchable.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-edit-' + randomUUID() + '.tmp.pdf');
  try {
    const sourceBefore = await document.handle.stat();
    if (sourceBefore.size !== document.sizeBytes || sourceBefore.mtimeMs !== document.modifiedMs) {
      throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    }
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (pageIndex >= info.pageCount) throw new Error('Page number is outside this PDF.');
    const report = JSON.parse(await runNativeEngine(['add-positioned-ocr', document.path, temporaryPath, String(pageIndex), ...args]));
    if (!report.saved || report.wordCount !== words.length || report.geometryAuditPassed !== true || report.page !== pageIndex) throw new Error('Native OCR geometry audit or word count validation failed.');
    const exportedInfo = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exportedInfo.pageCount !== info.pageCount) throw new Error('Export validation failed: page count changed.');
    const exportedText = await runNativeEngine(['text', temporaryPath, String(pageIndex)]);
    if (words.some(word=>!exportedText.includes(word.text))) throw new Error('Export validation failed: positioned OCR word missing after reopening.');
    const sourceAfter = await document.handle.stat();
    if (sourceAfter.size !== sourceBefore.size || sourceAfter.mtimeMs !== sourceBefore.mtimeMs) {
      throw new Error('The source PDF changed during editing. Export was cancelled.');
    }
    const resultStat = await fs.stat(temporaryPath);
    if (!resultStat.isFile() || resultStat.size < 1) throw new Error('Export validation failed: output file is empty.');
    await fs.rename(temporaryPath, destination);
    await adoptExportedPdf(document, destination);
    return { name: path.basename(destination), sizeBytes: resultStat.size, pageCount: exportedInfo.pageCount };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not export searchable PDF: ' + String(error.message || error).slice(0, 400));
  }
});

// Bounded batch OCR export. Each stage is a complete validated PDF, and only
// the final stage is published. This is not the large-file optimized path.
ipcMain.handle('desktop:export-positioned-ocr-range',async(event,documentId,pages)=>{
  const document=getDocument(event,documentId);
  if(!Array.isArray(pages)||pages.length<1||pages.length>10)throw new Error('Batch searchable export supports 1–10 recognized pages at a time.');
  const originalPath=document.path,originalHandle=document.handle;
  const sourceBefore=await originalHandle.stat();
  if(sourceBefore.size!==document.sizeBytes||sourceBefore.mtimeMs!==document.modifiedMs||sourceBefore.size>100*1024*1024)throw new Error('Batch searchable export requires an unchanged PDF up to 100 MiB.');
  const info=JSON.parse(await runNativeEngine(['info',originalPath]));
  const seen=new Set();
  const validated=pages.map(entry=>{
    const index=entry?.pageIndex,words=entry?.words;
    if(!Number.isSafeInteger(index)||index<0||index>=info.pageCount||seen.has(index)||!Array.isArray(words)||words.length<1||words.length>150)throw new Error('Invalid or duplicate OCR page; each page must have 1–150 recognized words.');
    seen.add(index);
    const args=[];
    for(const w of words){
      if(!w||typeof w.text!=='string'||!/^[\x21-\x7e]{1,100}$/.test(w.text))throw new Error('Batch searchable export currently supports printable English words only.');
      const box=[w.x0,w.y0,w.x1,w.y1];
      if(box.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0||v>1)||box[2]<=box[0]||box[3]<=box[1])throw new Error('Invalid OCR word position.');
      args.push(...box.map(v=>v.toFixed(6)),w.text);
    }
    if(args.reduce((sum,arg)=>sum+arg.length*2+4,0)>22000)throw new Error('OCR page exceeds safe Windows command length.');
    return {index,words,args};
  });
  const selection=await dialog.showSaveDialog(mainWindow,{title:'Export Searchable OCR Range',defaultPath:path.join(path.dirname(originalPath),path.basename(originalPath,path.extname(originalPath))+' - Searchable Range.pdf'),filters:[{name:'PDF documents',extensions:['pdf']}]});
  if(selection.canceled||!selection.filePath)return null;
  const destination=selection.filePath.toLowerCase().endsWith('.pdf')?selection.filePath:selection.filePath+'.pdf';
  assertSafeExportDestination(document,destination);
  const folder=await fs.mkdtemp(path.join(path.dirname(destination),'.propdf-ocr-range-'));
  try{
    let current=originalPath;
    for(let i=0;i<validated.length;i++){
      const {index,words,args}=validated[i],next=path.join(folder,'stage-'+i+'.pdf');
      const report=JSON.parse(await runNativeEngine(['add-positioned-ocr',current,next,String(index),...args]));
      if(!report.saved||report.wordCount!==words.length||report.geometryAuditPassed!==true||report.page!==index)throw new Error('Positioned OCR audit failed on page '+(index+1));
      const result=JSON.parse(await runNativeEngine(['info',next]));
      if(result.pageCount!==info.pageCount)throw new Error('Page count changed during OCR export.');
      if(current!==originalPath)await fs.unlink(current);
      current=next;
    }
    for(const {index,words} of validated){
      const text=await runNativeEngine(['text',current,String(index)]);
      if(words.some(w=>!text.includes(w.text)))throw new Error('OCR text missing on final page '+(index+1));
    }
    const after=await originalHandle.stat(),currentSource=await fs.stat(originalPath);
    if(document.path!==originalPath||document.handle!==originalHandle||after.size!==sourceBefore.size||after.mtimeMs!==sourceBefore.mtimeMs||currentSource.ino!==sourceBefore.ino||currentSource.size!==sourceBefore.size||currentSource.mtimeMs!==sourceBefore.mtimeMs)throw new Error('Source changed during OCR export.');
    const stat=await fs.stat(current);
    if(!stat.isFile()||stat.size<1)throw new Error('Empty OCR export.');
    const output=await fs.open(current,'r+');
    try{await output.sync();}finally{await output.close();}
    // Refuse overwriting existing files, including aliases, at publication.
    await fs.link(current,destination);
    await adoptExportedPdf(document,destination);
    return {name:path.basename(destination),sizeBytes:stat.size,pageCount:info.pageCount,recognizedPages:validated.length};
  }finally{await fs.rm(folder,{recursive:true,force:true}).catch(()=>{});}
});

ipcMain.handle('desktop:inspect-text-style', async (event,documentId,pageIndex,original) => {
  const document=getDocument(event,documentId);
  if(!Number.isSafeInteger(pageIndex)||pageIndex<0||typeof original!=='string'||!original.trim()||original.length>1000||/[^\x20-\x7E]/.test(original))throw new Error('Enter one exact printable English text object.');
  const before=await document.handle.stat();
  if(before.size!==document.sizeBytes||before.mtimeMs!==document.modifiedMs)throw new Error('Source PDF changed. Reopen before inspecting.');
  const style=JSON.parse(await runNativeEngine(['inspect-text-style',document.path,String(pageIndex),original]));
  const after=await document.handle.stat();
  if(after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw new Error('Source PDF changed during inspection.');
  return style;
});
// Full Editor has an in-memory source rather than a native open-document
// session. Restrict this bridge to one unique, ordinary printable text object.
ipcMain.handle('desktop:replace-text-bytes', async (event,bytes,pageIndex,original,text) => {
  assertTrustedSender(event);
  const limit=100*1024*1024;
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<100||bytes.byteLength>limit||Buffer.from(bytes.subarray(0,5)).toString('ascii')!=='%PDF-')throw Error('Native Full Editor replacement requires a PDF up to 100 MiB.');
  if(!Number.isSafeInteger(pageIndex)||pageIndex<0)throw Error('Invalid page index.');
  for(const value of [original,text])if(typeof value!=='string'||!value.trim()||value.length>1000||/[^\x20-\x7E]/.test(value))throw Error('Native Full Editor replacement requires printable English text.');
  if(original===text)throw Error('Replacement must differ from original.');
  const folder=await fs.mkdtemp(path.join(app.getPath('temp'),'propdf-replace-'));
  const input=path.join(folder,'input.pdf'),output=path.join(folder,'output.pdf');
  try{
    await fs.writeFile(input,bytes,{flag:'wx',mode:0o600});
    const info=JSON.parse(await runNativeEngine(['info',input]));
    if(pageIndex>=info.pageCount)throw Error('Page index outside PDF.');
    // Reject unsupported style or ambiguous objects instead of silently
    // changing another object. Native engine verifies output after reopening.
    await runNativeEngine(['inspect-text-style',input,String(pageIndex),original]);
    const result=JSON.parse(await runNativeEngine(['replace-text-object',input,output,String(pageIndex),original,text]));
    if(!result.saved||!result.styleAuditPassed||!result.reopenAuditPassed)throw Error('Native replacement audit failed.');
    const stat=await fs.stat(output);
    if(!stat.isFile()||stat.size<100||stat.size>limit)throw Error('Native replacement output exceeds safe transfer limits.');
    const out=await fs.readFile(output);
    if(out.subarray(0,5).toString('ascii')!=='%PDF-')throw Error('Invalid native output.');
    return new Uint8Array(out);
  }finally{await fs.rm(folder,{recursive:true,force:true}).catch(()=>{});}
});

// Remove one exact, uniquely decoded top-level object from an isolated copy.
// No general redaction guarantee: hidden images and other PDF objects remain.
ipcMain.handle('desktop:graphic-object-bytes',async(event,bytes,pageIndex,action)=>{
  assertTrustedSender(event);
  const limit=100*1024*1024;
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<100||bytes.byteLength>limit||Buffer.from(bytes.subarray(0,5)).toString('ascii')!=='%PDF-')throw Error('Object editing requires a PDF up to 100 MiB.');
  if(!Number.isSafeInteger(pageIndex)||pageIndex<0)throw Error('Invalid page index.');
  const folder=await fs.mkdtemp(path.join(app.getPath('temp'),'propdf-object-'));
  const input=path.join(folder,'input.pdf'),output=path.join(folder,'output.pdf');
  try{
    await fs.writeFile(input,bytes,{flag:'wx',mode:0o600});
    if(action===null)return JSON.parse(await runNativeEngine(['list-graphic-objects',input,String(pageIndex)]));
    if(!action||!['move','delete','resize'].includes(action.op)||!Number.isSafeInteger(action.index)||action.index<0||
       ![action.dx,action.dy].every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=100000))throw Error('Invalid graphic selection.');
    const scales=action.op==='resize'?[action.sx,action.sy]:[];
    if(!scales.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=.02&&v<=50))throw Error('Invalid object scale.');
    const audit=JSON.parse(await runNativeEngine(['edit-graphic-object',input,output,String(pageIndex),String(action.index),action.op,String(action.dx),String(action.dy),...scales.map(String)]));
    if(!audit.saved||!audit.reopenAuditPassed)throw Error('Graphic edit audit failed.');
    const stat=await fs.stat(output);if(!stat.isFile()||stat.size<100||stat.size>limit)throw Error('Invalid graphic edit output size.');
    const out=await fs.readFile(output);if(out.subarray(0,5).toString('ascii')!=='%PDF-')throw Error('Invalid PDF output.');
    return new Uint8Array(out);
  }finally{await fs.rm(folder,{recursive:true,force:true}).catch(()=>{});}
});

ipcMain.handle('desktop:remove-unique-text-bytes', async(event,bytes,pageIndex,original)=>{
  assertTrustedSender(event);
  const limit=100*1024*1024;
  if(!(bytes instanceof Uint8Array)||bytes.byteLength<100||bytes.byteLength>limit||Buffer.from(bytes.subarray(0,5)).toString('ascii')!=='%PDF-')throw Error('Native removal requires a PDF up to 100 MiB.');
  if(!Number.isSafeInteger(pageIndex)||pageIndex<0)throw Error('Invalid page index.');
  if(typeof original!=='string'||!original.trim()||original.length>1000||/[\p{Cc}\p{Cs}]/u.test(original))throw Error('Invalid original Unicode text.');
  const folder=await fs.mkdtemp(path.join(app.getPath('temp'),'propdf-remove-'));
  const input=path.join(folder,'input.pdf'),output=path.join(folder,'output.pdf');
  try{
    await fs.writeFile(input,bytes,{flag:'wx',mode:0o600});
    const info=JSON.parse(await runNativeEngine(['info',input]));
    if(pageIndex>=info.pageCount)throw Error('Page index outside PDF.');
    const audit=JSON.parse(await runNativeEngine(['remove-unique-text-object',input,output,String(pageIndex),original]));
    if(!audit.saved||!audit.uniqueObjectRemoved||!audit.reopenAuditPassed)throw Error('Native object removal audit failed.');
    const stat=await fs.stat(output);
    if(!stat.isFile()||stat.size<100||stat.size>limit)throw Error('Native removal output exceeds transfer limits.');
    const out=await fs.readFile(output);
    if(out.subarray(0,5).toString('ascii')!=='%PDF-')throw Error('Invalid native removal output.');
    return new Uint8Array(out);
  }finally{await fs.rm(folder,{recursive:true,force:true}).catch(()=>{});}
});

ipcMain.handle('desktop:replace-text-object', async (event, documentId, pageIndex, original, text) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  for (const value of [original, text]) {
    if (typeof value !== 'string' || !value.trim() || value.length > 1000 || /[^\x20-\x7E]/.test(value)) throw new Error('Enter 1–1000 printable English characters.');
  }
  if (original === text) throw new Error('Replacement must differ from original text.');
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with Replaced Text',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Edited.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-edit-' + randomUUID() + '.tmp.pdf');
  try {
    const sourceBefore = await document.handle.stat();
    if (sourceBefore.size !== document.sizeBytes || sourceBefore.mtimeMs !== document.modifiedMs) {
      throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    }
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (pageIndex >= info.pageCount) throw new Error('Page number is outside this PDF.');
    await runNativeEngine(['replace-text-object', document.path, temporaryPath, String(pageIndex), original, text]);
    const exportedInfo = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exportedInfo.pageCount !== info.pageCount) throw new Error('Export validation failed: page count changed.');
    const exportedText = await runNativeEngine(['text', temporaryPath, String(pageIndex)]);
    if (!exportedText.includes(text)) throw new Error('Export validation failed: replacement text could not be found after reopening.');
    const sourceAfter = await document.handle.stat();
    if (sourceAfter.size !== sourceBefore.size || sourceAfter.mtimeMs !== sourceBefore.mtimeMs) {
      throw new Error('The source PDF changed during editing. Export was cancelled.');
    }
    const resultStat = await fs.stat(temporaryPath);
    if (!resultStat.isFile() || resultStat.size < 1) throw new Error('Export validation failed: output file is empty.');
    await fs.rename(temporaryPath, destination);
    await adoptExportedPdf(document, destination);
    return { name: path.basename(destination), sizeBytes: resultStat.size, pageCount: exportedInfo.pageCount };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not export edited PDF: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:rotate-page', async (event, documentId, pageIndex, quarterTurns) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  if (!Number.isSafeInteger(quarterTurns) || quarterTurns < 1 || quarterTurns > 3) {
    throw new Error('Rotation must be 90, 180, or 270 degrees clockwise.');
  }
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with Rotated Page',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Rotated.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-rotate-' + randomUUID() + '.tmp.pdf');
  try {
    const sourceBefore = await document.handle.stat();
    if (sourceBefore.size !== document.sizeBytes || sourceBefore.mtimeMs !== document.modifiedMs) {
      throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    }
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (pageIndex >= info.pageCount) throw new Error('Page number is outside this PDF.');
    await runNativeEngine(['rotate', document.path, temporaryPath, String(pageIndex), String(quarterTurns)]);
    const rotation = JSON.parse(await runNativeEngine(['rotation', temporaryPath, String(pageIndex)]));
    if (rotation.rotation !== quarterTurns) throw new Error('Export validation failed: page rotation was not preserved.');
    const exportedInfo = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exportedInfo.pageCount !== info.pageCount) throw new Error('Export validation failed: page count changed.');
    const sourceAfter = await document.handle.stat();
    if (sourceAfter.size !== sourceBefore.size || sourceAfter.mtimeMs !== sourceBefore.mtimeMs) {
      throw new Error('The source PDF changed during rotation. Export was cancelled.');
    }
    const resultStat = await fs.stat(temporaryPath);
    if (!resultStat.isFile() || resultStat.size < 1) throw new Error('Export validation failed: output file is empty.');
    await fs.rename(temporaryPath, destination);
    await adoptExportedPdf(document, destination);
    return { name: path.basename(destination), sizeBytes: resultStat.size, pageCount: exportedInfo.pageCount, rotation: quarterTurns };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not export rotated PDF: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:reorder-pages', async (event, documentId, pageOrder) => {
  const document = getDocument(event, documentId);
  if (!Array.isArray(pageOrder) || pageOrder.length < 1 || pageOrder.length > 150000 || pageOrder.some(n => !Number.isSafeInteger(n))) {
    throw new Error('Page order must be a list of page numbers.');
  }
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with Reordered Pages',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Reordered.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-reorder-' + randomUUID() + '.tmp.pdf');
  try {
    const sourceBefore = await document.handle.stat();
    if (sourceBefore.size !== document.sizeBytes || sourceBefore.mtimeMs !== document.modifiedMs) {
      throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    }
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (pageOrder.length !== info.pageCount || pageOrder.some(n => n < 1 || n > info.pageCount) || new Set(pageOrder).size !== info.pageCount) {
      throw new Error('Enter every page number exactly once, from 1 to ' + info.pageCount + '.');
    }
    const orderFolder = await fs.mkdtemp(path.join(app.getPath('temp'), 'propdf-order-'));
    try {
      const orderFile = path.join(orderFolder, 'page-order.txt');
      await fs.writeFile(orderFile, pageOrder.join(','), {flag:'wx',mode:0o600});
      await runNativeEngine(['reorder-pages-file', document.path, temporaryPath, orderFile]);
    } finally { await fs.rm(orderFolder,{recursive:true,force:true}).catch(()=>{}); }
    const exportedInfo = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exportedInfo.pageCount !== info.pageCount) throw new Error('Export validation failed: page count changed.');
    const sourceAfter = await document.handle.stat();
    if (sourceAfter.size !== sourceBefore.size || sourceAfter.mtimeMs !== sourceBefore.mtimeMs) {
      throw new Error('The source PDF changed during reordering. Export was cancelled.');
    }
    const resultStat = await fs.stat(temporaryPath);
    if (!resultStat.isFile() || resultStat.size < 1) throw new Error('Export validation failed: output file is empty.');
    await fs.rename(temporaryPath, destination);
    await adoptExportedPdf(document, destination);
    return { name: path.basename(destination), sizeBytes: resultStat.size, pageCount: exportedInfo.pageCount };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not export reordered PDF: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:insert-pdf', async (event, documentId, index, droppedPath) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(index) || index < 0) throw new Error('Invalid insertion position.');
  if (droppedPath !== undefined && (typeof droppedPath !== 'string' || !path.isAbsolute(droppedPath))) throw new Error('Choose a local PDF.');
  let source = droppedPath;
  if (!source) {
    const pick = await dialog.showOpenDialog(mainWindow,{title:'Select PDF to insert',properties:['openFile'],filters:[{name:'PDF documents',extensions:['pdf']}]});
    if (pick.canceled || !pick.filePaths.length) return null;
    source=pick.filePaths[0];
  }
  if (path.extname(source).toLowerCase()!=='.pdf') throw new Error('Select a PDF file.');
  const [baseBefore, sourceBefore] = await Promise.all([document.handle.stat(),fs.stat(source)]);
  if (!sourceBefore.isFile() || sourceBefore.size<1 || baseBefore.size!==document.sizeBytes || baseBefore.mtimeMs!==document.modifiedMs) throw new Error('The source PDF is invalid or changed. Reopen it before editing.');
  if (baseBefore.size+sourceBefore.size>30*1024**3) throw new Error('Combined source size exceeds 30 GiB.');
  const baseInfo = JSON.parse(await runNativeEngine(['info',document.path]));
  const sourceInfo = JSON.parse(await runNativeEngine(['info',source]));
  const expected = baseInfo.pageCount+sourceInfo.pageCount;
  if (!Number.isSafeInteger(expected)||expected>150000||sourceInfo.pageCount<1||index>baseInfo.pageCount) throw new Error('Insertion exceeds the supported page range (150,000 pages).');
  const pick = await dialog.showSaveDialog(mainWindow,{title:'Save PDF with inserted pages',defaultPath:path.join(path.dirname(document.path),path.basename(document.path,path.extname(document.path))+' - Inserted.pdf'),filters:[{name:'PDF documents',extensions:['pdf']}]});
  if (pick.canceled||!pick.filePath) return null;
  const destination=pick.filePath.toLowerCase().endsWith('.pdf')?pick.filePath:pick.filePath+'.pdf';
  assertSafeExportDestination(document,destination);
  const temporary=path.join(path.dirname(destination),'.propdf-insert-'+randomUUID()+'.pdf');
  try {
    const disk=await fs.statfs(path.dirname(destination));
    if(Number(disk.bavail)*Number(disk.bsize)<baseBefore.size+sourceBefore.size+64*1024*1024) throw new Error('Insufficient disk space for the inserted PDF.');
    await runNativeEngine(['insert-pdf',document.path,temporary,source,String(index)]);
    const info=JSON.parse(await runNativeEngine(['info',temporary]));
    if(info.pageCount!==expected) throw new Error('Inserted PDF page count mismatch.');
    const [baseAfter,sourceAfter,output]=await Promise.all([document.handle.stat(),fs.stat(source),fs.stat(temporary)]);
    if(baseAfter.size!==baseBefore.size||baseAfter.mtimeMs!==baseBefore.mtimeMs||sourceAfter.size!==sourceBefore.size||sourceAfter.mtimeMs!==sourceBefore.mtimeMs||sourceAfter.ino!==sourceBefore.ino||!output.isFile()||output.size<1) throw new Error('Source changed or output is invalid; insertion not published.');
    const handle=await fs.open(temporary,'r+');
    try{await handle.sync();}finally{await handle.close();}
    // Publish without overwriting existing source files, aliases, or other destinations.
    await fs.link(temporary,destination);
    await adoptExportedPdf(document,destination);
    return {name:path.basename(destination),sizeBytes:output.size,pageCount:info.pageCount,insertedPages:sourceInfo.pageCount};
  } finally {await fs.unlink(temporary).catch(()=>{});}
});

ipcMain.handle('desktop:merge-pdfs', async (event) => {
  assertTrustedSender(event);
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: 'Select PDFs to Merge (in selected order)',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || selection.filePaths.length < 2) return null;
  const sources = selection.filePaths;
  const statsBefore = await Promise.all(sources.map(filePath => fs.stat(filePath)));
  if (statsBefore.some(stat => !stat.isFile() || stat.size < 1)) throw new Error('Every selected source must be a non-empty PDF file.');
  const save = await dialog.showSaveDialog(mainWindow, {
    title: 'Save Merged PDF',
    defaultPath: path.join(path.dirname(sources[0]), 'Merged PDF.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (save.canceled || !save.filePath) return null;
  const destination = save.filePath.toLowerCase().endsWith('.pdf') ? save.filePath : save.filePath + '.pdf';
  if (sources.some(source => path.resolve(source).toLowerCase() === path.resolve(destination).toLowerCase())) {
    throw new Error('Choose a new output file; source PDFs must remain unchanged.');
  }
  const temporaryPath = path.join(path.dirname(destination), '.propdf-merge-' + randomUUID() + '.tmp.pdf');
  try {
    // Do not open all source PDFs concurrently during merge preflight.
    let expectedPages = 0;
    for (const source of sources) {
      const info = JSON.parse(await runNativeEngine(['info', source]));
      if (!Number.isSafeInteger(info.pageCount) || info.pageCount < 1) throw new Error('A source PDF has invalid page metadata.');
      expectedPages += info.pageCount;
      if (!Number.isSafeInteger(expectedPages)) throw new Error('Merged page count exceeds the supported range.');
    }
    if (expectedPages < 1) throw new Error('Selected PDFs contain no pages.');
    await runNativeEngine(['merge-pdfs', temporaryPath, ...sources]);
    const exported = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exported.pageCount !== expectedPages) throw new Error('Merge validation failed: expected ' + expectedPages + ' pages but found ' + exported.pageCount + '.');
    const statsAfter = await Promise.all(sources.map(source => fs.stat(source)));
    if (statsAfter.some((stat, index) => stat.size !== statsBefore[index].size || stat.mtimeMs !== statsBefore[index].mtimeMs)) {
      throw new Error('A source PDF changed during merging. Export cancelled.');
    }
    const outputStat = await fs.stat(temporaryPath);
    if (!outputStat.isFile() || outputStat.size < 1) throw new Error('Merge validation failed: output file is empty.');
    await fs.rename(temporaryPath, destination);
    return { name: path.basename(destination), sizeBytes: outputStat.size, pageCount: exported.pageCount };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not merge PDFs: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:split-pages', async (event, documentId, firstPage, lastPage) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(firstPage) || !Number.isSafeInteger(lastPage) || firstPage < 1 || lastPage < firstPage) {
    throw new Error('Enter a valid 1-based page range.');
  }
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Selected PDF Pages',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Pages ' + firstPage + '-' + lastPage + '.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-split-' + randomUUID() + '.tmp.pdf');
  try {
    const before = await document.handle.stat();
    if (before.size !== document.sizeBytes || before.mtimeMs !== document.modifiedMs) throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (lastPage > info.pageCount) throw new Error('Page range exceeds the document page count (' + info.pageCount + ').');
    await runNativeEngine(['split-pages', document.path, temporaryPath, String(firstPage), String(lastPage)]);
    const exported = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exported.pageCount !== lastPage - firstPage + 1) throw new Error('Export validation failed: selected page count does not match.');
    const after = await document.handle.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('The source PDF changed during splitting.');
    const stat = await fs.stat(temporaryPath);
    if (!stat.isFile() || stat.size < 1) throw new Error('Export validation failed: output file is empty.');
    await fs.rename(temporaryPath, destination);
    return { name: path.basename(destination), sizeBytes: stat.size, pageCount: exported.pageCount };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not split PDF pages: ' + String(error.message || error).slice(0, 400));
  }
});

ipcMain.handle('desktop:delete-page', async (event, documentId, pageIndex) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  const selection = await dialog.showSaveDialog(mainWindow, {
    title: 'Export PDF with Page Deleted',
    defaultPath: path.join(path.dirname(document.path), path.basename(document.path, path.extname(document.path)) + ' - Page Deleted.pdf'),
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }]
  });
  if (selection.canceled || !selection.filePath) return null;
  const destination = selection.filePath.toLowerCase().endsWith('.pdf') ? selection.filePath : selection.filePath + '.pdf';
  assertSafeExportDestination(document, destination);
  const temporaryPath = path.join(path.dirname(destination), '.propdf-delete-' + randomUUID() + '.tmp.pdf');
  try {
    const sourceBefore = await document.handle.stat();
    if (sourceBefore.size !== document.sizeBytes || sourceBefore.mtimeMs !== document.modifiedMs) {
      throw new Error('The original PDF changed after it was opened. Reopen it before editing.');
    }
    const info = JSON.parse(await runNativeEngine(['info', document.path]));
    if (info.pageCount <= 1) throw new Error('The last remaining page cannot be deleted.');
    if (pageIndex >= info.pageCount) throw new Error('Page number is outside this PDF.');
    await runNativeEngine(['delete-page', document.path, temporaryPath, String(pageIndex)]);
    const exportedInfo = JSON.parse(await runNativeEngine(['info', temporaryPath]));
    if (exportedInfo.pageCount !== info.pageCount - 1) throw new Error('Export validation failed: expected exactly one fewer page.');
    const sourceAfter = await document.handle.stat();
    if (sourceAfter.size !== sourceBefore.size || sourceAfter.mtimeMs !== sourceBefore.mtimeMs) {
      throw new Error('The source PDF changed during page deletion. Export was cancelled.');
    }
    const resultStat = await fs.stat(temporaryPath);
    if (!resultStat.isFile() || resultStat.size < 1) throw new Error('Export validation failed: output file is empty.');
    await fs.rename(temporaryPath, destination);
    await adoptExportedPdf(document, destination);
    return { name: path.basename(destination), sizeBytes: resultStat.size, pageCount: exportedInfo.pageCount };
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw new Error('Could not export PDF with page deleted: ' + String(error.message || error).slice(0, 400));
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
  return { offset, bytesRead, data: new Uint8Array(buffer.subarray(0, bytesRead)) };
});

ipcMain.handle('desktop:undo', async (event, documentId) => {
  const document = getDocument(event, documentId);
  document.undoStack ||= [];
  document.redoStack ||= [];
  if (!document.undoStack.length) return null;
  const targetPath = document.undoStack[document.undoStack.length - 1];
  const currentPath = document.path;
  const result = await switchDocumentVersion(document, targetPath);
  document.undoStack.pop();
  document.redoStack.push(currentPath);
  await persistDocumentSession(document);
  return { ...result, canUndo: document.undoStack.length > 0, canRedo: true };
});

ipcMain.handle('desktop:redo', async (event, documentId) => {
  const document = getDocument(event, documentId);
  document.undoStack ||= [];
  document.redoStack ||= [];
  if (!document.redoStack.length) return null;
  const targetPath = document.redoStack[document.redoStack.length - 1];
  const currentPath = document.path;
  const result = await switchDocumentVersion(document, targetPath);
  document.redoStack.pop();
  document.undoStack.push(currentPath);
  await persistDocumentSession(document);
  return { ...result, canUndo: true, canRedo: document.redoStack.length > 0 };
});

ipcMain.handle('desktop:close-pdf', async (event, documentId) => {
  assertTrustedSender(event);
  if (typeof documentId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(documentId)) throw new Error('Invalid local PDF session ID.');
  // A document switch and React effect cleanup can close the same session.
  // Claim it synchronously and share the pending close with duplicate calls.
  if (closingDocuments.has(documentId)) return closingDocuments.get(documentId);
  const document = openDocuments.get(documentId);
  if (!document) return true;
  openDocuments.delete(documentId);
  const closing = (async () => {
    try {
      await persistDocumentSession(document);
    } finally {
      for (const key of pageTextCache.keys()) {
        if (JSON.parse(key)[0] === documentId) pageTextCache.delete(key);
      }
      await document.cleanup?.dispose().catch(()=>{});
      await document.handle.close();
    }
    return true;
  })();
  closingDocuments.set(documentId, closing);
  try { return await closing; }
  finally { closingDocuments.delete(documentId); }
});


async function nativePageCount(filePath) {
  const output = await runNativeEngine(['info', filePath]);
  let info;
  try { info = JSON.parse(output); } catch { throw new Error('Native PDF engine returned invalid metadata.'); }
  if (!Number.isSafeInteger(info.pageCount) || info.pageCount < 1) throw new Error('PDF page count is invalid.');
  return info.pageCount;
}

ipcMain.handle('desktop:get-pdf-info', async (event, documentId) => {
  const document = getDocument(event, documentId);
  return { pageCount: await nativePageCount(document.path) };
});

const pageTextCache = new Map();
// Experimental opt-in encrypted persistent page cache. Not a full-document index.
const persistentCacheLimit = 32 * 1024 * 1024;
function persistentCachePath() {
  return path.join(app.getPath('userData'), 'page-text-cache-v1');
}
function persistentCacheEnabled() {
  return process.platform === 'win32' && process.env.PROPDF_PERSIST_SEARCH === '1' && safeStorage.isEncryptionAvailable();
}
function persistentPageKey(sourcePath, stat, pageIndex) {
  return createHash('sha256').update(JSON.stringify([sourcePath, String(stat.size), String(stat.mtimeNs), String(stat.ctimeNs), pageIndex])).digest('hex');
}
function readPersistentPage(key) {
  try {
    if (!persistentCacheEnabled()) return undefined;
    const file = path.join(persistentCachePath(), key);
    if (syncFs.statSync(file).size > 3 * 1024 * 1024) return undefined;
    const value = safeStorage.decryptString(syncFs.readFileSync(file));
    return Buffer.byteLength(value, 'utf8') <= 2 * 1024 * 1024 ? value : undefined;
  } catch { return undefined; }
}
function writePersistentPage(key, value) {
  let temporary;
  try {
    if (!persistentCacheEnabled()) return;
    const directory = persistentCachePath();
    syncFs.mkdirSync(directory, { recursive: true });
    const encrypted = safeStorage.encryptString(value);
    if (encrypted.length > 3 * 1024 * 1024) return;
    const entries = syncFs.readdirSync(directory).filter(name => /^[a-f0-9]{64}$/.test(name)).map(name => {
      const file = path.join(directory, name);
      const stat = syncFs.statSync(file);
      return { file, size: stat.size, time: stat.mtimeMs };
    }).sort((a,b) => a.time-b.time);
    let total = entries.reduce((sum, entry) => sum + entry.size, 0);
    while (entries.length && (total + encrypted.length > persistentCacheLimit || entries.length >= 256)) {
      const entry = entries.shift();
      syncFs.unlinkSync(entry.file);
      total -= entry.size;
    }
    temporary = path.join(directory, randomUUID()+'.tmp');
    syncFs.writeFileSync(temporary, encrypted, { flag: 'wx' });
    syncFs.renameSync(temporary, path.join(directory, key));
  } catch { /* Cache failures must not prevent PDF text extraction. */ }
  finally { if (temporary) { try { syncFs.unlinkSync(temporary); } catch {} } }
}
function clearPersistentPages() {
  // Clear even when opt-in is disabled, since older versions may contain sensitive text.
  syncFs.rmSync(persistentCachePath(), { recursive: true, force: true });
}

ipcMain.handle('desktop:extract-pdf-page-text', async (event, documentId, pageIndex) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  // Memory by default; encrypted disk caching requires explicit experimental opt-in.
  // Version identity prevents reuse after edits, undo, redo or external changes.
  const sourcePath = document.path;
  const before = await fs.stat(sourcePath, { bigint: true });
  const key = JSON.stringify([documentId, sourcePath, String(before.size), String(before.mtimeNs), String(before.ctimeNs), pageIndex]);
  const cached = pageTextCache.get(key);
  if (cached !== undefined) {
    if (openDocuments.get(documentId) !== document || document.path !== sourcePath) {
      throw new Error('PDF session changed during search. Please retry.');
    }
    pageTextCache.delete(key);
    pageTextCache.set(key, cached);
    return cached;
  }
  const diskKey = persistentPageKey(sourcePath, before, pageIndex);
  const diskText = readPersistentPage(diskKey);
  const output = diskText === undefined ? await pageAccess.readPage(await pageRequest(documentId, document, pageIndex), 'text') : diskText;
  if (Buffer.byteLength(output, 'utf8') > 2 * 1024 * 1024) {
    throw new Error('Extracted page text exceeds the 2 MB transfer limit.');
  }
  const after = await fs.stat(sourcePath, { bigint: true });
  if (openDocuments.get(documentId) !== document || document.path !== sourcePath || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
    throw new Error('PDF changed during text extraction. Please retry.');
  }
  if (before.size === after.size && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs) {
    if (diskText === undefined) writePersistentPage(diskKey, output);
    pageTextCache.set(key, output);
    // At most 16 pages, each limited to 2 MB UTF-8.
    while (pageTextCache.size > 16) pageTextCache.delete(pageTextCache.keys().next().value);
  }
  return output;
});

const pageAccess = require('./native-page-access.cjs');
async function pageRequest(documentId, document, index) {
  if (!Number.isSafeInteger(index) || index < 0) throw Error('Invalid page number.');
  const {handle, path: source} = document;
  const baseline = await handle.stat({bigint:true});
  const budget = Math.floor(Math.min(12 * 1024 ** 3, os.totalmem() * 0.75));
  return {
    source, index, native: runNativeEngine, root: app.getPath('temp'),
    qpdf: (args, timeout = 120000) => enqueueNativeWork(() =>
      runBoundedQpdf(nativeEnginePath(), args, {budget, timeout})),
    async verify() {
      if (openDocuments.get(documentId) !== document || document.handle !== handle || document.path !== source)
        throw Error('PDF session changed. Please retry.');
      await assertOpenFileIdentity(handle, source, baseline);
    }
  };
}

ipcMain.handle('desktop:export-pages', async (event, id, groups, bytes) => {
  assertTrustedSender(event);
  const doc = id===null ? null : getDocument(event,id);
  if(!doc && (!(bytes instanceof Uint8Array) || bytes.length<100 || bytes.length>256*1024**2 ||
      Buffer.from(bytes.subarray(0,5)).toString('ascii')!=='%PDF-')) throw Error('The edited PDF is invalid or exceeds 256 MiB.');
  const request = doc ? await pageRequest(id,doc,0) : null;
  const many = groups?.length>1;
  const selected=await dialog.showSaveDialog(mainWindow,{
    title:many?'Save first part · remaining parts will be numbered':'Save selected pages',
    defaultPath:many?'Split.pdf':'Extracted pages.pdf',
    filters:[{name:'PDF documents',extensions:['pdf']}]
  });
  if(selected.canceled||!selected.filePath)return null;
  const dest=/\.pdf$/i.test(selected.filePath)?selected.filePath:selected.filePath+'.pdf';
  if(doc)assertSafeExportDestination(doc,dest);
  const {exportPages}=require('./page-export.cjs');
  if(request)return exportPages(request,groups,dest);
  const dir=await fs.mkdtemp(path.join(app.getPath('temp'),'propdf-selection-'));
  try{
    const source=path.join(dir,'edited.pdf');
    await fs.writeFile(source,bytes,{flag:'wx'});
    const budget=Math.floor(Math.min(12*1024**3,os.totalmem()*0.75));
    return await exportPages({source,native:runNativeEngine,verify:async()=>{},
      qpdf:(args,timeout)=>enqueueNativeWork(()=>runBoundedQpdf(nativeEnginePath(),args,{budget,timeout}))
    },groups,dest);
  }finally{await fs.rm(dir,{recursive:true,force:true,maxRetries:3});}
});

// A preview must never replace an outstanding single-page edit token.
ipcMain.handle('desktop:preview-bytes',async(event,bytes,index)=>{
  assertTrustedSender(event);
  if(!(bytes instanceof Uint8Array)||bytes.length>192*1024**2||!Number.isSafeInteger(index)||index<0||
      !Buffer.from(bytes.subarray(0,1024)).includes('%PDF-'))throw Error('Invalid preview request.');
  const dir=await fs.mkdtemp(path.join(app.getPath('temp'),'propdf-view-'));
  try{
    const source=path.join(dir,'view.pdf'),output=path.join(dir,'view.ppm');
    await fs.writeFile(source,bytes,{flag:'wx'});
    const metadata=JSON.parse(await runNativeEngine(['render',source,String(index),output,'120']));
    if(metadata.page!==index||(await fs.stat(output)).size>32*1024**2)throw Error('Invalid preview.');
    return {metadata,data:new Uint8Array(await fs.readFile(output))};
  }finally{await fs.rm(dir,{recursive:true,force:true,maxRetries:3});}
});

ipcMain.handle('desktop:preview-page',async (event,id,index)=>{
  const request=await pageRequest(id,getDocument(event,id),index);
  const bytes=await pageAccess.editablePage({...request,preview:true});
  await request.verify();
  return bytes;
});

ipcMain.handle('desktop:batch-cleanup',async(event,id,cmd,token,a,b)=>{
  const doc=getDocument(event,id);
  if(doc.cleanupBusy)throw Error('Wait for the current cleanup operation.');
  doc.cleanupBusy=true;
  try{
    if(cmd==='begin'){
      await doc.cleanup?.dispose();
      const job=await pageAccess.beginCleanup(await pageRequest(id,doc,0));
      doc.cleanup=job;
      return {token:job.token,count:job.count};
    }
    const job=doc.cleanup;
    if(!job||token!==job.token)throw Error('Reopen cleanup to start a new preview.');
    if(cmd==='extract')return await job.extract(a,b);
    if(cmd==='stage')return await job.stage(a);
    if(cmd==='preview')return await job.preview(a);
    if(cmd==='discard'){await job.dispose();delete doc.cleanup;return;}
    if(cmd!=='save')throw Error('Invalid cleanup request.');
    const result=await dialog.showSaveDialog(mainWindow,{title:'Save complete cleaned PDF to a new file',
      defaultPath:path.basename(doc.path,path.extname(doc.path))+'-clean.pdf',filters:[{name:'PDF documents',extensions:['pdf']}]});
    if(result.canceled||!result.filePath)return null;
    assertSafeExportDestination(doc,result.filePath);
    const saved=await job.save(result.filePath);
    await job.dispose().catch(()=>{});delete doc.cleanup;
    return saved;
  }finally{doc.cleanupBusy=false;}
});

ipcMain.handle('desktop:editable-page', async (event, id, index) => {
  const doc = getDocument(event, id);
  const request = await pageRequest(id, doc, index);
  const bytes = await pageAccess.editablePage(request);
  await request.verify();
  const token = randomUUID();
  doc.pageEdit = {token, request, index};
  return {bytes, token};
});

ipcMain.handle('desktop:apply-edited-page', async (event, id, token, bytes) => {
  const doc = getDocument(event, id);
  const edit = doc.pageEdit;
  if (!edit || edit.token !== token || edit.saving) throw Error('Reopen the page before saving.');
  edit.saving = true;
  try {
    await edit.request.verify();
    const selected = await dialog.showSaveDialog(mainWindow, {
      title: 'Save the complete PDF with this page edited',
      defaultPath: path.basename(doc.path, path.extname(doc.path)) + '-edited.pdf',
      filters:[{name:'PDF documents',extensions:['pdf']}]
    });
    if (selected.canceled || !selected.filePath) return null;
    assertSafeExportDestination(doc, selected.filePath);
    const pageCount = await pageAccess.replacePage(edit.request, bytes, selected.filePath);
    await edit.request.verify();
    const saved = await adoptExportedPdf(doc, selected.filePath);
    delete doc.pageEdit;
    return {...saved, pageCount};
  } finally {
    edit.saving = false;
  }
});

ipcMain.handle('desktop:render-pdf-page', async (event, documentId, pageIndex, dpi) => {
  const document = getDocument(event, documentId);
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new Error('Invalid page number.');
  if (dpi !== undefined && (!Number.isSafeInteger(dpi) || dpi < 72 || dpi > 300)) throw new Error('Invalid render DPI.');
  const outputPath = path.join(app.getPath('temp'), `propdf-${randomUUID()}.ppm`);
  try {
    const request = await pageRequest(documentId, document, pageIndex);
    const metadata = await pageAccess.readPage(request, 'render', [outputPath, ...(dpi === undefined ? [] : [String(dpi)])]);
    const stat = await fs.stat(outputPath);
    if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw new Error('Rendered page exceeds the 32 MB safe transfer limit.');
    const data = await fs.readFile(outputPath);
    return { metadata, data: new Uint8Array(data), mimeType: 'image/x-portable-pixmap' };
  } finally {
    await fs.unlink(outputPath).catch(() => {});
  }
});

ipcMain.handle('desktop:check-path', async (event, selectedPath) => {
  assertTrustedSender(event);
  if (typeof selectedPath !== 'string' || selectedPath.length > 32768) throw new Error('Invalid file path.');
  const stat = await fs.stat(selectedPath);
  return { sizeBytes: stat.size, isFile: stat.isFile(), isDirectory: stat.isDirectory() };
});

app.whenReady().then(async () => {
  app.setAppUserModelId('com.propdfstudio.offline');
  const rendererRoot = path.resolve(__dirname, 'renderer');
  await protocol.handle('app', (request) => {
    const requestUrl = new URL(request.url);
    if (requestUrl.hostname !== 'renderer') return new Response('Not found', { status: 404 });
    const relativePath = decodeURIComponent(requestUrl.pathname).replace(/^\/+/, '') || 'index.html';
    const targetPath = path.resolve(rendererRoot, relativePath);
    if (targetPath !== rendererRoot && !targetPath.startsWith(rendererRoot + path.sep)) {
      return new Response('Not found', { status: 404 });
    }
    return net.fetch(pathToFileURL(targetPath).toString());
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

let isQuitting = false;
app.on('before-quit', (event) => {
  if (isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  Promise.allSettled([
    ...closingDocuments.values(),
    ...[...openDocuments.values()].map(async document => {
      await persistDocumentSession(document).catch(() => {});
      await document.cleanup?.dispose().catch(()=>{});
      await document.handle.close().catch(() => {});
    })
  ]).finally(() => {
    openDocuments.clear();
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
