const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const packagedExecutable = process.env.PROPDF_PACKAGED_EXE ? path.resolve(process.env.PROPDF_PACKAGED_EXE) : null;
const electron = packagedExecutable || require('electron');

const PORT = 9229;
const ROOT = path.resolve(__dirname);
const STARTUP_TIMEOUT_MS = 45000;

async function waitForPage(child) {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  let lastError = 'DevTools endpoint not ready';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Electron exited before renderer startup (exit ' + child.exitCode + ').');
    try {
      const response = await fetch('http://127.0.0.1:' + PORT + '/json/list');
      if (response.ok) {
        const pages = await response.json();
        const page = pages.find(item => item.type === 'page' && item.webSocketDebuggerUrl);
        if (page) return page;
      }
      lastError = 'DevTools returned HTTP ' + response.status;
    } catch (error) {
      lastError = String(error.message || error);
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error('Electron renderer did not start within ' + STARTUP_TIMEOUT_MS + ' ms: ' + lastError);
}

async function evaluateInPage(url, expression) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out connecting to Electron renderer.')), 10000);
    socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Could not connect to Electron renderer DevTools.')); }, { once: true });
  });
  try {
    return await new Promise((resolve, reject) => {
      const id = 1;
      const timeout = setTimeout(() => reject(new Error('Timed out evaluating renderer startup state.')), 10000);
      const onMessage = event => {
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (message.id !== id) return;
        clearTimeout(timeout);
        socket.removeEventListener('message', onMessage);
        if (message.error) reject(new Error(message.error.message));
        else if (message.result?.exceptionDetails) reject(new Error(message.result.exceptionDetails.text || 'Renderer evaluation failed.'));
        else resolve(message.result?.result?.value);
      };
      socket.addEventListener('message', onMessage);
      socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
    });
  } finally {
    socket.close();
  }
}

test('Electron renderer starts and mounts the ProPDF React application', async t => {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'propdf-electron-startup-'));
  if (packagedExecutable) await fs.access(packagedExecutable);
  const child = spawn(electron, [
    ...(packagedExecutable ? [] : [ROOT]),
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--remote-debugging-port=' + PORT,
    '--remote-allow-origins=*',
    '--user-data-dir=' + userData
  ], {
    cwd: packagedExecutable ? path.dirname(packagedExecutable) : ROOT,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
  });
  let output = '';
  child.stdout.on('data', chunk => { output = (output + chunk.toString()).slice(-8000); });
  child.stderr.on('data', chunk => { output = (output + chunk.toString()).slice(-8000); });
  t.after(async () => {
    if (process.platform === 'win32' && child.pid) {
      try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
    } else if (child.exitCode === null) {
      child.kill('SIGTERM');
    }

    // Windows may keep Chromium's DIPS database locked briefly after taskkill.
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise(resolve => {
        const finish = () => { clearTimeout(timeout); child.removeListener('close', finish); resolve(); };
        const timeout = setTimeout(finish, 5000);
        child.once('close', finish);
      });
    }
    for (let attempt = 0; attempt < 12; attempt++) {
      try {
        await fs.rm(userData, { recursive: true, force: true, maxRetries: 3, retryDelay: 250 });
        return;
      } catch (error) {
        if (!['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error.code) || attempt === 11) {
          if (['EBUSY', 'EPERM', 'ENOTEMPTY'].includes(error.code)) {
            console.warn('Temporary Electron profile remained locked; hosted runner will clean it up.');
            return;
          }
          throw error;
        }
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }
  });

  let page;
  try {
    page = await waitForPage(child);
  } catch (error) {
    throw new Error(error.message + '\nElectron output:\n' + output);
  }

  const expression = '({title:document.title,readyState:document.readyState,rootChildren:document.querySelector("#root")?.children.length??0,bodyText:document.body?.innerText?.trim()??"",appOrigin:location.origin})';
  const deadline = Date.now() + 20000;
  let state;
  let lastEvaluationError;
  while (Date.now() < deadline) {
    try {
      state = await evaluateInPage(page.webSocketDebuggerUrl, expression);
      if (state.rootChildren > 0 && state.bodyText.length > 0) break;
    } catch (error) {
      lastEvaluationError = String(error.message || error);
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.ok(state, 'Could not read Electron renderer state: ' + (lastEvaluationError || 'no renderer response'));
  assert.equal(state.title, 'ProPDF Studio');
  assert.ok(!state.bodyText.includes('Offline Edition'), 'Legacy edition label must not appear.');
  assert.ok(!state.bodyText.includes('Large PDF workspace'), 'Legacy workspace button must not appear.');
  assert.equal(state.readyState, 'complete');
  assert.ok(state.rootChildren > 0, 'React did not mount content into #root after waiting 20 seconds.');
  assert.ok(state.bodyText.length > 0, 'The renderer mounted an empty application shell.');
  assert.equal(state.appOrigin, 'app://renderer');
  const runtime = await evaluateInPage(page.webSocketDebuggerUrl, '(async()=>{const info=await window.proPdfDesktop.getSystemInfo();const response=await fetch(new URL("./tesseract/worker.min.js",location.href));return {platform:info.platform,arch:info.arch,version:info.appVersion,workerOk:response.ok,workerBytes:(await response.arrayBuffer()).byteLength};})()');
  assert.equal(runtime.platform, process.platform);
  assert.ok(runtime.version);
  assert.ok(runtime.workerOk && runtime.workerBytes > 10000, 'Local OCR worker could not be loaded from the running application.');
  const brand = await evaluateInPage(page.webSocketDebuggerUrl, '(async()=>{const img=document.querySelector(".studio-home-brand-image");if(img)await img.decode();return {logoWidth:img?.naturalWidth??0,logoHeight:img?.naturalHeight??0,settings:!!Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="Settings"),printApi:typeof window.proPdfDesktop.openPrintPreview,protectApi:typeof window.proPdfDesktop.protectPdf,nativeProtectApi:typeof window.proPdfDesktop.protectNativePdf,cloud:!!Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="Sign in")};})()');
  assert.ok(brand.logoWidth>0 && brand.logoHeight>0, 'Selected logo must load locally.');
  assert.ok(brand.settings, 'Professional settings navigation must mount.');
  assert.equal(brand.printApi,'function');
  assert.equal(brand.protectApi,'function');
  assert.equal(brand.nativeProtectApi,'function');
  assert.equal(brand.cloud,false,'Offline application must not show cloud sign-in.');
  if (packagedExecutable) {
    console.log('Packaged executable launched; React, preload IPC and bundled OCR worker loaded.');
    await require('./large-open-regression.cjs')(page.webSocketDebuggerUrl, userData, evaluateInPage);
  }
});
