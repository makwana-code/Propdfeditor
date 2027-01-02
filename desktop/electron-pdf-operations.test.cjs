const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const electron = require('electron');

const ROOT = path.resolve(__dirname);
const PORT = 9230;
const TIMEOUT_MS = 45000;

test('object pixel audit allows only limited rendering rounding and rejects genuine changes',()=>{
  execFileSync(process.execPath,[path.join(ROOT,'object-pixel-audit.test.mjs')],{stdio:'inherit'});
});

test('gray header graphite cleanup preserves printed strokes and panel color',()=>{
  execFileSync(process.execPath,[path.join(ROOT,'gray-panel-cleanup.test.mjs')],{stdio:'inherit'});
});

// Quantitative recognition accuracy on known synthetic ground truth. NFC and
// whitespace normalization only; code-point CER and whitespace-token WER.
function ocrQuality(reference,observed,language){
  const normalize=s=>String(s).normalize('NFC').replace(/\s+/gu,' ').trim();
  const expected=normalize(reference),actual=normalize(observed);
  const chars=s=>Array.from(s);
  const words=s=>s?s.split(' '):[];
  const distance=(a,b)=>{
    let prev=Array.from({length:b.length+1},(_,i)=>i);
    for(let i=1;i<=a.length;i++){
      const row=[i];
      for(let j=1;j<=b.length;j++)row[j]=Math.min(prev[j]+1,row[j-1]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));
      prev=row;
    }
    return prev[b.length];
  };
  const ec=chars(expected),ac=chars(actual),ew=words(expected),aw=words(actual);
  if(!ec.length||!ew.length)throw Error('OCR reference cannot be empty');
  const characterErrors=distance(ec,ac),wordErrors=distance(ew,aw);
  return {language,referenceCharacters:ec.length,referenceWords:ew.length,characterErrors,wordErrors,cer:characterErrors/ec.length,wer:wordErrors/ew.length};
}


function makeTwoPagePdf(filePath, graphic=false) {
  const clipped=graphic==='clipped'||graphic==='clipped-baseline';
  const header='BT /F1 18 Tf 30 100 Td (PAGE ONE) Tj ET\n';
  const rule='0 G 0.8 w 20 62 m 240 62 l S\n';
  const streams = [
    clipped?(graphic==='clipped'?'q 110 70 70 65 re W n 110 0 0 80 80 65 cm /Mark Do Q\n':'')+header+rule:header+(graphic?'q /GS gs 0.5 0 0 0.5 10 10 cm 140 0 0 100 280 40 cm /Mark Do Q\n':''),
    'BT /F1 18 Tf 30 100 Td (PAGE TWO) Tj ET\n'
  ];
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> '+(graphic?'/XObject << /Mark 8 0 R >> /ExtGState << /GS << /Type /ExtGState /ca 1 /CA 1 >> >> ':'')+'>> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    ...streams.map((stream, index) => (index + 6) + ' 0 obj\n<< /Length ' + Buffer.byteLength(stream, 'ascii') + ' >>\nstream\n' + stream + 'endstream\nendobj\n')
  ];
  if(graphic){const data='1144CCEE44221144CCEE4422>\n';objects.push('8 0 obj\n<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length '+Buffer.byteLength(data,'ascii')+' >>\nstream\n'+data+'endstream\nendobj\n');}
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(body, 'ascii'));
    body += object;
  }
  const xref = Buffer.byteLength(body, 'ascii');
  body += 'xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) body += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  body += 'trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  require('node:fs').writeFileSync(filePath, body, 'ascii');
}


// Build an image-only PDF from a native P6 raster, with no text objects.
function makeScannedPdf(ppm,output) {
  const images=Array.isArray(ppm)?ppm:[ppm];
  assert.ok(images.length>=1&&images.length<=10);
  const ascii=value=>Buffer.from(value,'ascii');
  const content='q 300 0 0 200 0 0 cm /Scan Do Q\n';
  const objects=[
    ascii('<< /Type /Catalog /Pages 2 0 R >>'),
    ascii('<< /Type /Pages /Count '+images.length+' /Kids ['+images.map((_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>')
  ];
  for(const [i,raster] of images.entries()){
    const header=/^P6\n(\d+) (\d+)\n255\n/.exec(raster.subarray(0,100).toString('ascii'));
    if(!header)throw new Error('Unexpected PPM header');
    const width=Number(header[1]),height=Number(header[2]),pixels=raster.subarray(header[0].length);
    assert.equal(pixels.length,width*height*3);
    const page=3+i*3;
    objects.push(
      ascii('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /XObject << /Scan '+(page+1)+' 0 R >> >> /Contents '+(page+2)+' 0 R >>'),
      Buffer.concat([ascii('<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length '+pixels.length+' >>\nstream\n'),pixels,ascii('\nendstream')]),
      ascii('<< /Length '+content.length+' >>\nstream\n'+content+'endstream')
    );
  }
  const chunks=[ascii('%PDF-1.4\n')],offsets=[];
  let position=chunks[0].length;
  for(let i=0;i<objects.length;i++){
    offsets.push(position);
    const chunk=Buffer.concat([ascii((i+1)+' 0 obj\n'),objects[i],ascii('\nendobj\n')]);
    chunks.push(chunk);position+=chunk.length;
  }
  const size=objects.length+1;
  chunks.push(ascii('xref\n0 '+size+'\n0000000000 65535 f \n'+offsets.map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+size+' /Root 1 0 R >>\nstartxref\n'+position+'\n%%EOF\n'));
  require('node:fs').writeFileSync(output,Buffer.concat(chunks));
}

function makeLargePagePdf(filePath, pageCount) {
  const content = 'q 1 1 1 rg 0 0 300 200 re f Q\n';
  const fd = require('node:fs').openSync(filePath, 'w');
  const offsets = [0];
  let position = 0;
  const write = value => {
    const buffer = Buffer.from(value, 'ascii');
    require('node:fs').writeSync(fd, buffer, 0, buffer.length, position);
    position += buffer.length;
  };
  try {
    write('%PDF-1.4\n');
    offsets.push(position);
    write('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offsets.push(position);
    write('2 0 obj\n<< /Type /Pages /Kids [');
    for (let i = 0; i < pageCount; i++) write((i + 3) + ' 0 R ');
    write('] /Count ' + pageCount + ' >>\nendobj\n');
    for (let i = 0; i < pageCount; i++) {
      offsets.push(position);
      write((i + 3) + ' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << >> /Contents ' + (pageCount + 3) + ' 0 R >>\nendobj\n');
    }
    offsets.push(position);
    write((pageCount + 3) + ' 0 obj\n<< /Length ' + Buffer.byteLength(content, 'ascii') + ' >>\nstream\n' + content + 'endstream\nendobj\n');
    const xref = position;
    write('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
    for (let i = 1; i < offsets.length; i++) write(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
    write('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  } finally {
    require('node:fs').closeSync(fd);
  }
}

function launchElectron(userData, fixture, savePaths, openPaths = [fixture]) {
  const child = spawn(electron, [
    ROOT,
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--remote-debugging-port=' + PORT,
    '--remote-allow-origins=*',
    '--user-data-dir=' + userData
  ], {
    cwd: ROOT,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
      PROPDF_E2E: '1',
      PROPDF_E2E_OPEN_PATH: fixture,
      PROPDF_E2E_OPEN_PATHS: JSON.stringify(openPaths),
      PROPDF_E2E_SAVE_PATHS: JSON.stringify(savePaths)
    }
  });
  child.stdout?.on('data', chunk => process.stdout.write('[electron stdout] ' + chunk.toString()));
  child.stderr?.on('data', chunk => process.stderr.write('[electron stderr] ' + chunk.toString()));
  return child;
}

async function waitForPage(child) {
  const deadline = Date.now() + TIMEOUT_MS;
  let lastError = 'DevTools endpoint not ready';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Electron exited before renderer startup (exit ' + child.exitCode + ').');
    try {
      const response = await fetch('http://127.0.0.1:' + PORT + '/json/list');
      if (response.ok) {
        const pages = await response.json();
        // DevTools exposes about:blank before navigation commits. Do not
        // start any mutating IPC until the trusted app origin and React are ready.
        const page = pages.find(item => item.type === 'page' && item.webSocketDebuggerUrl && item.url?.startsWith('app://renderer/'));
        if (page) {
          const ready = await evaluate(page.webSocketDebuggerUrl, 'location.origin === "app://renderer" && document.readyState === "complete" && !!document.querySelector("#root")?.children.length && typeof window.proPdfDesktop?.openPdf === "function"', 3000);
          if (ready === true) return page;
          lastError = 'Trusted renderer is still mounting';
        } else lastError = 'Waiting for committed app://renderer navigation';
      } else lastError = 'DevTools returned HTTP ' + response.status;
    } catch (error) {
      lastError = String(error.message || error);
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Electron renderer did not start: ' + lastError);
}

async function evaluate(url, expression, timeoutMs = 20000) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out connecting to renderer.')), 10000);
    socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Could not connect to renderer DevTools.')); }, { once: true });
  });
  try {
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out evaluating renderer after ' + timeoutMs + ' ms. Expression: ' + expression.slice(0, 500))), timeoutMs);
      const onMessage = event => {
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (message.id !== 1) return;
        clearTimeout(timeout);
        socket.removeEventListener('message', onMessage);
        if (message.error) reject(new Error(message.error.message));
        else if (message.result?.exceptionDetails) reject(new Error(message.result.exceptionDetails.exception?.description || message.result.exceptionDetails.text || 'Renderer operation failed.'));
        else resolve(message.result?.result?.value);
      };
      socket.addEventListener('message', onMessage);
      socket.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true, awaitPromise: true }
      }));
    });
  } finally {
    socket.close();
  }
}

// Set a real browser file input through the DevTools protocol. The file stays
// on disk, avoiding a large base64 PDF in the renderer evaluation command.
async function setBrowserFile(url,selector,file) {
  const socket=new WebSocket(url);
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(new Error('File-input DevTools connection timeout')),10000);
    socket.addEventListener('open',()=>{clearTimeout(timeout);resolve();},{once:true});
    socket.addEventListener('error',()=>{clearTimeout(timeout);reject(new Error('File-input DevTools connection failed'));},{once:true});
  });
  let id=0;
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    const request=++id;
    const timer=setTimeout(()=>{socket.removeEventListener('message',receive);reject(new Error(method+' timed out'));},15000);
    function receive(event){
      let message;try{message=JSON.parse(event.data);}catch{return;}
      if(message.id!==request)return;
      clearTimeout(timer);socket.removeEventListener('message',receive);
      if(message.error)reject(new Error(message.error.message));else resolve(message.result);
    }
    socket.addEventListener('message',receive);
    socket.send(JSON.stringify({id:request,method,params}));
  });
  try{
    const result=await call('Runtime.evaluate',{expression:'document.querySelector('+JSON.stringify(selector)+')'});
    const objectId=result.result?.objectId;
    if(!objectId)throw new Error('Full editor PDF input missing');
    await call('DOM.setFileInputFiles',{objectId,files:[file]});
  }finally{socket.close();}
}

async function dispatchMouseSequence(url, events) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out connecting for pointer input.')), 10000);
    socket.addEventListener('open', () => { clearTimeout(timeout); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Could not connect for pointer input.')); }, { once: true });
  });
  try {
    let nextId = 2;
    for (const event of events) {
      const id = nextId++;
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Timed out dispatching pointer input.')), 10000);
        const onMessage = messageEvent => {
          let message;
          try { message = JSON.parse(messageEvent.data); } catch { return; }
          if (message.id !== id) return;
          clearTimeout(timeout);
          socket.removeEventListener('message', onMessage);
          if (message.error) reject(new Error(message.error.message));
          else resolve();
        };
        socket.addEventListener('message', onMessage);
        socket.send(JSON.stringify({
          id,
          method: 'Input.dispatchMouseEvent',
          params: {
            type: event.type,
            x: event.x,
            y: event.y,
            button: event.button || (event.type === 'mouseMoved' ? 'none' : 'left'),
            buttons: Number.isInteger(event.buttons)
              ? event.buttons
              : event.type === 'mousePressed' ? 1 : event.type === 'mouseReleased' ? 0 : 0,
            clickCount: 1
          }
        }));
      });
    }
  } finally {
    socket.close();
  }
}

// Deliver a real local file through Chromium's drag data rather than mocking the
// renderer bridge or constructing a JavaScript File without a disk path.
async function dispatchLocalFileDrop(url, point, file, verifyIndicator) {
  const socket = new WebSocket(url);
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(new Error('Timed out connecting for file drag.')),10000);
    socket.addEventListener('open',()=>{clearTimeout(timeout);resolve();},{once:true});
    socket.addEventListener('error',()=>{clearTimeout(timeout);reject(new Error('File drag connection failed.'));},{once:true});
  });
  let nextId=1;
  const data={items:[],files:[file],dragOperationsMask:1};
  const send=type=>new Promise((resolve,reject)=>{
    const id=nextId++;
    const timeout=setTimeout(()=>{socket.removeEventListener('message',onMessage);reject(new Error('Timed out dispatching '+type));},10000);
    const onMessage=event=>{
      let response;try{response=JSON.parse(event.data);}catch{return;}
      if(response.id!==id)return;
      clearTimeout(timeout);socket.removeEventListener('message',onMessage);
      if(response.error)reject(new Error(type+': '+response.error.message));else resolve();
    };
    socket.addEventListener('message',onMessage);
    socket.send(JSON.stringify({id,method:'Input.dispatchDragEvent',params:{type,x:point.x,y:point.y,data}}));
  });
  try{
    await send('dragEnter');await send('dragOver');
    await verifyIndicator();
    await send('drop');
  }finally{socket.close();}
}

async function killTree(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32' && child.pid) {
    try { execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  } else {
    child.kill('SIGKILL');
  }
  await new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const timeout = setTimeout(resolve, 7000);
    child.once('close', () => { clearTimeout(timeout); resolve(); });
  });
}

test('Electron IPC edits, page operations, undo/redo and crash recovery round-trip', async t => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'propdf-ipc-e2e-'));
  const userData = path.join(temp, 'user-data');
  await fs.mkdir(userData);
  const fixture = path.join(temp, 'two-page-fixture.pdf');
  makeTwoPagePdf(fixture);
  const save = name => path.join(temp, name);
  const jpegPath = path.join(temp, 'one-pixel.jpg');
  await fs.writeFile(jpegPath, Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAAB//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EB//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EB//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EB//2Q==', 'base64'));
  const largePdf = path.join(temp, '150k-pages.pdf');
  makeLargePagePdf(largePdf, 150000);
  const scanPdf=save('scanned-image-only.pdf');
  const scanPpm=save('scanned-source.ppm');
  const scanEngine=path.join(ROOT,'native','bin','propdf-native.exe');
  execFileSync(scanEngine,['render',fixture,'0',scanPpm,'300']);
  makeScannedPdf(await fs.readFile(scanPpm),scanPdf);
  assert.equal(execFileSync(scanEngine,['text',scanPdf,'0'],{encoding:'utf8'}).trim(),'','Scanned test fixture must contain no selectable text');
  const batchScan=save('two-page-image-only.pdf');
  const secondPpm=save('scanned-second.ppm');
  execFileSync(scanEngine,['render',fixture,'1',secondPpm,'300']);
  makeScannedPdf([await fs.readFile(scanPpm),await fs.readFile(secondPpm)],batchScan);
  const batchSourceBefore=await fs.readFile(batchScan);
  for(const index of [0,1])assert.equal(execFileSync(scanEngine,['text',batchScan,String(index)],{encoding:'utf8'}).trim(),'','Batch scan must contain no preexisting selectable text');
  const savePaths = ['edited.pdf', 'replaced.pdf', 'copy.pdf', 'print-copy.pdf', 'native-protected.pdf', 'ocr-ipc.pdf', 'image.pdf', 'rotated.pdf', 'reordered.pdf', 'deleted.pdf', 'shape.pdf', 'whiteout.pdf', 'redacted.pdf', 'insert-above.pdf', 'insert-below.pdf', 'drop-above.pdf', 'drop-below.pdf', 'scan-searchable.pdf', 'batch-searchable.pdf', 'bounded-overlay-ipc.pdf'].map(save);
  let child = launchElectron(userData, fixture, savePaths);
  t.after(async () => {
    await killTree(child);
    await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  });

  let page = await waitForPage(child);
  // Catch route and handle-identity failures before starting Windows packaging.
  await require('./large-open-regression.cjs')(page.webSocketDebuggerUrl, userData, evaluate);
  const first = await evaluate(page.webSocketDebuggerUrl, '(async () => { const opened = await window.proPdfDesktop.openPdf(); const info = await window.proPdfDesktop.getPdfInfo(opened.documentId); const edit = await window.proPdfDesktop.addText(opened.documentId, 0, 35, 65, 14, "E2E INSERTED TEXT"); const text = await window.proPdfDesktop.extractPdfPageText(opened.documentId, 0); return { opened, info, edit, text }; })()');
  assert.equal(first.info.pageCount, 2);
  assert.equal(first.edit.pageCount, 2);
  assert.match(first.text, /E2E INSERTED TEXT/);
  assert.equal(first.opened.recoveredSession, false);
  // Exercise repeated extraction on the same session before changing versions.
  const cachedText = await evaluate(page.webSocketDebuggerUrl, 'window.proPdfDesktop.extractPdfPageText('+JSON.stringify(first.opened.documentId)+', 0)');
  assert.equal(cachedText, first.text);


  const replacement = await evaluate(page.webSocketDebuggerUrl, '(async () => { const id = '+JSON.stringify(first.opened.documentId)+'; const edit = await window.proPdfDesktop.replaceTextObject(id, 0, "E2E INSERTED TEXT", "E2E REPLACED TEXT"); const text = await window.proPdfDesktop.extractPdfPageText(id, 0); return { edit, text }; })()');
  assert.equal(replacement.edit.pageCount, 2);
  assert.match(replacement.text, /E2E REPLACED TEXT/);
  assert.doesNotMatch(replacement.text, /E2E INSERTED TEXT/);
  const cachedReplacement = await evaluate(page.webSocketDebuggerUrl, 'window.proPdfDesktop.extractPdfPageText('+JSON.stringify(first.opened.documentId)+', 0)');
  assert.equal(cachedReplacement, replacement.text);
  assert.doesNotMatch(cachedReplacement, /E2E INSERTED TEXT/);


  // Rasterize actual Indic script glyphs using the Windows renderer's
  // shaping/font stack. Store only RGB pixels in the PDF; no text objects.
  // These clean synthetic fixtures test recognition, not general OCR accuracy.
  const scriptScans=[];
  for(const [language,phrase,expected] of [
    ['hin','भारत सरकार','भारत'],
    ['guj','ગુજરાત સરકાર','ગુજરાત']
  ]){
    const raw=await evaluate(page.webSocketDebuggerUrl,'('+async function(phrase){
      await document.fonts.ready;
      const canvas=document.createElement('canvas');canvas.width=900;canvas.height=600;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.fillStyle='#ffffff';ctx.fillRect(0,0,900,600);
      ctx.fillStyle='#000000';ctx.font='60px "Nirmala UI", "Mangal", "Shruti", sans-serif';
      ctx.textBaseline='alphabetic';
      for(const y of [135,255,375,495])ctx.fillText(phrase,45,y);
      const rgba=ctx.getImageData(0,0,900,600).data;
      const rgb=new Uint8Array(900*600*3);
      for(let a=0,b=0;a<rgba.length;a+=4){rgb[b++]=rgba[a];rgb[b++]=rgba[a+1];rgb[b++]=rgba[a+2];}
      let binary='';
      for(let i=0;i<rgb.length;i+=16384)binary+=String.fromCharCode(...rgb.subarray(i,i+16384));
      return btoa(binary);
    }.toString()+')('+JSON.stringify(phrase)+')',30000);
    const raster=Buffer.concat([Buffer.from('P6\n900 600\n255\n','ascii'),Buffer.from(raw,'base64')]);
    const scanned=save(language+'-image-only.pdf');
    makeScannedPdf(raster,scanned);
    assert.equal(execFileSync(scanEngine,['text',scanned,'0'],{encoding:'utf8'}).trim(),'','Indic scan must not have selectable text');
    scriptScans.push({language,expected,scanned,reference:Array(4).fill(phrase).join('\n')});
  }

  // Deliberately terminate Electron without the graceful before-quit path.
  await killTree(child);
  child = launchElectron(userData, fixture, savePaths.slice(2), [fixture, fixture, jpegPath, save('redacted.pdf'), fixture, fixture, largePdf, scanPdf, batchScan, ...scriptScans.map(item=>item.scanned), fixture]);
  page = await waitForPage(child);

  const recovered = await evaluate(page.webSocketDebuggerUrl, '(async () => { const opened = await window.proPdfDesktop.openPdf(); const info = await window.proPdfDesktop.getPdfInfo(opened.documentId); const text = await window.proPdfDesktop.extractPdfPageText(opened.documentId, 0); return { opened, info, text }; })()');
  assert.equal(recovered.opened.recoveredSession, true);
  assert.equal(recovered.info.pageCount, 2);
  assert.match(recovered.text, /E2E REPLACED TEXT/);

  const id = JSON.stringify(recovered.opened.documentId);

  // Switch from the default editor into the native page-at-a-time workspace.
  // The regular editor's file picker is a browser input; the native workspace
  // uses the deterministic Electron dialog that this test controls.
  await evaluate(page.webSocketDebuggerUrl, '(async () => { const tools = [...document.querySelectorAll(".studio-tab")].find(item => item.textContent.trim() === "Tools"); if (!tools) throw new Error("Tools tab missing"); tools.click(); let button; for (let i = 0; i < 100; i++) { button = [...document.querySelectorAll("button")].find(item => item.textContent.trim() === "Open large PDF" && !item.disabled); if (button) break; await new Promise(r => setTimeout(r, 50)); } if (!button) throw new Error("Large PDF workspace entry was not available or enabled. " + document.body.innerText.slice(-1000)); button.click(); for (let i = 0; i < 30; i++) { if ([...document.querySelectorAll("button")].some(item => item.textContent.trim() === "Choose PDF")) return true; await new Promise(r => setTimeout(r, 50)); } throw new Error("Native workspace did not mount."); })()');

  // All native ribbon categories must be reachable and show their own tools.
  const categories = await evaluate(page.webSocketDebuggerUrl, '(async()=>{const tabs=[...document.querySelectorAll("[aria-label=\\\"Native editor categories\\\"] button")];const result=[];for(const tab of tabs){tab.click();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const visible=[...document.querySelectorAll(".native-ribbon-group")].filter(group=>!group.hidden);result.push({name:tab.textContent.trim(),visible:visible.map(g=>g.getAttribute("aria-label"))});}tabs.find(t=>t.textContent.trim()==="Edit").click();return result;})()');
  assert.deepEqual(categories.map(c=>c.name),['Home','Edit','Annotate','Convert','OCR','Pages','Protect','Tools']);
  for(const category of categories) assert.deepEqual(category.visible,[category.name+' tools']);
  // Open the PDF through the native workspace UI so React owns the document
  // state and renders its interactive preview.
  await evaluate(page.webSocketDebuggerUrl, '(async () => { const button = [...document.querySelectorAll("button")].find(item => item.textContent.trim() === "Choose PDF"); if (!button) throw new Error("Choose PDF button was not available for UI interaction test."); button.click(); return true; })()');

  // Exercise the real React preview surface with Chromium pointer input:
  // drag a placement rectangle, then resize it using the southeast handle.
  const previewRect = await evaluate(page.webSocketDebuggerUrl, '(async () => { for (let i = 0; i < 80; i++) { const img = document.querySelector(\'img[alt^="PDF page "]\'); if (img && img.complete && img.naturalWidth > 0) { img.scrollIntoView({ block: "center" }); await new Promise(r => setTimeout(r, 100)); const r = img.getBoundingClientRect(); if (r.width > 100 && r.height > 100) { const surface=img.closest("[data-native-page-surface]"); const points=[[.2,.2],[.65,.6]]; if(surface && points.every(([x,y])=>surface.contains(document.elementFromPoint(r.x+r.width*x,r.y+r.height*y)))) return { x: r.x, y: r.y, width: r.width, height: r.height }; } } await new Promise(r => setTimeout(r, 100)); } throw new Error("PDF preview did not become visible and hit-testable for pointer test. " + document.body.innerText.slice(-1200)); })()');
  const dragStart = { x: previewRect.x + previewRect.width * 0.2, y: previewRect.y + previewRect.height * 0.2 };
  const dragEnd = { x: previewRect.x + previewRect.width * 0.65, y: previewRect.y + previewRect.height * 0.6 };
  await dispatchMouseSequence(page.webSocketDebuggerUrl, [
    { type: 'mouseMoved', x: dragStart.x, y: dragStart.y, button: 'none' },
    { type: 'mousePressed', x: dragStart.x, y: dragStart.y },
    { type: 'mouseMoved', x: dragEnd.x, y: dragEnd.y, buttons: 1 },
    { type: 'mouseReleased', x: dragEnd.x, y: dragEnd.y }
  ]);
  const placedRect = await evaluate(page.webSocketDebuggerUrl, '(async () => { await new Promise(r => setTimeout(r, 100)); const input = document.querySelector(\'input[aria-label="Image placement"]\'); const handle = document.querySelector(\'button[aria-label="Resize image placement se"]\'); if (!input || !handle) throw new Error("Image placement or resize handle was not rendered after drag."); const r = handle.getBoundingClientRect(); return { value: input.value, handle: { x: r.x + r.width / 2, y: r.y + r.height / 2 } }; })()');
  const beforeResize = placedRect.value.split(',').map(Number);
  assert.equal(beforeResize.length, 4);
  assert.ok(beforeResize[2] > 0 && beforeResize[3] > 0, 'pointer drag must produce a positive PDF placement rectangle');
  const resizedValue = await evaluate(page.webSocketDebuggerUrl, '(async () => { const handle = document.querySelector(\'button[aria-label="Resize image placement se"]\'); const surface = handle?.parentElement?.parentElement; if (!handle || !surface) throw new Error("Southeast resize handle surface was not found."); handle.scrollIntoView({ block: "center", inline: "center" }); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); const bounds = handle.getBoundingClientRect(); const x = bounds.x + bounds.width / 2; const y = bounds.y + bounds.height / 2; const hit = document.elementFromPoint(x, y); if (!handle.contains(hit) && hit !== handle) throw new Error("Pointer test coordinates miss southeast resize handle: hit=" + (hit?.tagName || "none") + ", handle=" + handle.tagName + ", rect=" + JSON.stringify({x,y,width:bounds.width,height:bounds.height})); const originalCapture = surface.setPointerCapture; surface.setPointerCapture = () => {}; try { handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y })); await new Promise(r => setTimeout(r, 30)); surface.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: -1, buttons: 1, clientX: x + 24, clientY: y + 18 })); await new Promise(r => setTimeout(r, 30)); surface.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: 0, clientX: x + 24, clientY: y + 18 })); await new Promise(r => setTimeout(r, 100)); return document.querySelector(\'input[aria-label="Image placement"]\')?.value || ""; } finally { surface.setPointerCapture = originalCapture; } })()');
  const afterResize = resizedValue.split(',').map(Number);
  assert.equal(afterResize.length, 4);
  assert.ok(afterResize[2] > beforeResize[2] && afterResize[3] > beforeResize[3], 'southeast pointer resize must enlarge the PDF placement rectangle; before=' + JSON.stringify(beforeResize) + ', after=' + JSON.stringify(afterResize));

  // Typed native zoom and scoped Ctrl+wheel must change the viewer zoom, then reset.
  const zoomResult=await evaluate(page.webSocketDebuggerUrl,'(async()=>{const input=document.querySelector("[aria-label=\\\"Native zoom percentage\\\"]");const scroll=document.querySelector("[data-native-page-scroll]");if(!input||input.disabled||!scroll)throw new Error("Native zoom controls missing.");const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;input.focus();setter.call(input,"150");input.dispatchEvent(new Event("input",{bubbles:true}));await frame();input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));await frame();const typed=input.value;const outside=new WheelEvent("wheel",{deltaY:-100,ctrlKey:true,bubbles:true,cancelable:true});document.body.dispatchEvent(outside);await frame();const outsideZoom=input.value;const inside=new WheelEvent("wheel",{deltaY:-100,ctrlKey:true,bubbles:true,cancelable:true});scroll.dispatchEvent(inside);await frame();const insideZoom=input.value;const reset=[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="100%");if(!reset)throw new Error("Reset zoom missing.");reset.click();await frame();return {typed,outsideZoom,insideZoom,insidePrevented:inside.defaultPrevented,reset:input.value};})()');
  assert.deepEqual(zoomResult,{typed:'150',outsideZoom:'150',insideZoom:'160',insidePrevented:true,reset:'100'});
  const history = await evaluate(page.webSocketDebuggerUrl, '(async () => { const id = ' + id + '; await window.proPdfDesktop.undo(id); const afterUndo = await window.proPdfDesktop.extractPdfPageText(id, 0); await window.proPdfDesktop.redo(id); const afterRedo = await window.proPdfDesktop.extractPdfPageText(id, 0); return { afterUndo, afterRedo }; })()');
  assert.match(history.afterUndo, /E2E INSERTED TEXT/);
  assert.doesNotMatch(history.afterUndo, /E2E REPLACED TEXT/);
  assert.match(history.afterRedo, /E2E REPLACED TEXT/);
  assert.doesNotMatch(history.afterRedo, /E2E INSERTED TEXT/);

  // Copy the exact replaced text object through the actual renderer button.
  // Start with different insertion controls so the test cannot pass by default.
  const formatResult=await evaluate(page.webSocketDebuggerUrl, '('+async function(){
    const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const tab=[...document.querySelectorAll('[aria-label="Native editor categories"] button')].find(b=>b.textContent.trim()==='Edit');
    if(!tab)throw new Error('Native Edit tab missing');
    tab.click();await frame();
    const input=document.querySelector('[aria-label="Original complete text object"]');
    const font=document.querySelector('[aria-label="Inserted text font"]');
    const size=document.querySelector('[aria-label="Inserted text font size"]');
    const color=document.querySelector('[aria-label="Inserted text color"]');
    if(!input||!font||!size||!color||input.disabled)throw new Error('Native formatting controls missing or disabled');
    const setInput=(element,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(element,value);element.dispatchEvent(new Event('input',{bubbles:true}));element.dispatchEvent(new Event('change',{bubbles:true}));};
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(font,'Courier-Bold');
    font.dispatchEvent(new Event('change',{bubbles:true}));
    setInput(size,'22');setInput(color,'#ff0000');setInput(input,'E2E REPLACED TEXT');await frame();
    if(font.value!=='Courier-Bold'||size.value!=='22'||color.value!=='#ff0000')throw new Error('Could not initialize different formatting controls');
    const copy=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Copy Text Format');
    if(!copy||copy.disabled)throw new Error('Copy Text Format button missing or disabled');
    copy.click();
    for(let attempt=0;attempt<200;attempt++){
      await new Promise(r=>setTimeout(r,50));
      if(!copy.disabled&&font.value==='Helvetica'&&size.value==='14'&&color.value==='#000000'){
        return {font:font.value,size:size.value,color:color.value};
      }
    }
    throw new Error('Copied formatting did not reach the Add Text controls: '+JSON.stringify({font:font.value,size:size.value,color:color.value}));
  }.toString()+')()');
  assert.deepEqual(formatResult,{font:'Helvetica',size:'14',color:'#000000'});
  // Verify bounded continuous previews with real page selection and return.
  const continuousResult=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const delay=()=>new Promise(r=>setTimeout(r,100));
    const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
    const wait=async(check,message)=>{for(let i=0;i<300;i++){const result=check();if(result)return result;await delay();}throw new Error(message);};
    const ready=number=>{
      const input=document.querySelector('[aria-label="Page number"]');
      const img=document.querySelector('[data-native-page-surface] img');
      return input&&!input.disabled&&input.value===String(number)&&img?.alt==='PDF page '+number&&img.complete&&img.naturalWidth>0;
    };
    const adjacent=number=>{
      const b=document.querySelector('[aria-label="Select native page '+number+' for editing"]');
      const img=b?.querySelector('img');
      return b&&!b.disabled&&img?.complete&&img.naturalWidth>0?b:null;
    };
    await wait(()=>ready(1),'Page one not ready before continuous view');
    const toggle=button('Continuous Scroll');
    if(!toggle||toggle.disabled)throw new Error('Continuous Scroll unavailable');
    toggle.click();
    const next=await wait(()=>adjacent(2),'Adjacent page two did not render');
    next.click();
    await wait(()=>ready(2),'Page two did not become the editable page');
    const edit=document.querySelector('[aria-label="Text to insert"]');
    if(!edit||edit.disabled)throw new Error('Edit controls unavailable on selected adjacent page');
    const previous=await wait(()=>adjacent(1),'Adjacent page one did not render');
    previous.click();
    await wait(()=>ready(1),'Page one did not become the editable page again');
    const single=button('Single Page');
    if(!single||single.disabled)throw new Error('Single Page toggle unavailable');
    single.click();
    await wait(()=>button('Continuous Scroll')&&!document.querySelector('[aria-label^="Select native page "]'),'Continuous previews were not removed');
    return {selectedPageTwo:true,editControlsAvailable:true,returnedPageOne:true,singlePageRestored:true};
  }.toString()+')()',120000);
  assert.deepEqual(continuousResult,{selectedPageTwo:true,editControlsAvailable:true,returnedPageOne:true,singlePageRestored:true});

  
  const nativeExe = path.join(ROOT, 'native', 'bin', 'propdf-native.exe');
  // Save a Copy must copy the active edited session version, not the original fixture.
  const copied = await evaluate(page.webSocketDebuggerUrl, '(async () => { const id = ' + id + '; return await window.proPdfDesktop.savePdfCopy(id); })()');
  assert.equal(copied.name, 'copy.pdf');
  const copiedText = execFileSync(nativeExe, ['text', save('copy.pdf'), '0'], { encoding: 'utf8' }).trim();
  assert.match(copiedText, /E2E REPLACED TEXT/);
  assert.match(copiedText, /PAGE ONE/);
  // Exercise native printable-copy IPC, using the E2E-only shell handoff stub.
  const printed = await evaluate(page.webSocketDebuggerUrl, '(async () => { const id = ' + id + '; return await window.proPdfDesktop.savePdfCopy(id, true); })()');
  assert.equal(printed.name, 'print-copy.pdf');
  assert.equal(printed.printOpened, true);
  assert.deepEqual(await fs.readFile(save('print-copy.pdf')), await fs.readFile(save('copy.pdf')), 'Printable copy must include the same active edited PDF version.');
  // Verify the native protection IPC operates on the edited document, not its original.
  const secured=await evaluate(page.webSocketDebuggerUrl,'(async()=>window.proPdfDesktop.protectNativePdf('+id+',{userPassword:"reader-e2e",ownerPassword:"owner-e2e",print:false,copy:false,edit:false}))()',120000);
  assert.equal(secured,true);
  const {runQpdf}=require('./local-encryption.cjs');
  const qpdf=path.join(ROOT,'native','bin','qpdf','bin','qpdf.exe');
  const encryptedPath=save('native-protected.pdf'), decodedPath=save('native-protected-test-decoded.pdf');
  assert.equal((await runQpdf(qpdf,[encryptedPath,'--requires-password'])).code,0);
  assert.equal((await runQpdf(qpdf,[encryptedPath,'--password=reader-e2e','--decrypt',decodedPath])).code,0);
  assert.match(execFileSync(nativeExe,['text',decodedPath,'0'],{encoding:'utf8'}),/E2E REPLACED TEXT/);
  // Searchable OCR primitive: text must survive reopening without changing pixels.
  const ocrPdf = path.join(temp, 'invisible-ocr.pdf');
  const ocrBefore = path.join(temp, 'ocr-before.ppm');
  const ocrAfter = path.join(temp, 'ocr-after.ppm');
  execFileSync(nativeExe, ['add-invisible-text', fixture, ocrPdf, '0', '40', '40', '12', 'OCR SEARCH TOKEN'], { encoding: 'utf8' });
  const ocrText = execFileSync(nativeExe, ['text', ocrPdf, '0'], { encoding: 'utf8' });
  assert.match(ocrText, /OCR SEARCH TOKEN/);
  assert.match(ocrText, /PAGE ONE/);
  execFileSync(nativeExe, ['render', fixture, '0', ocrBefore], { encoding: 'utf8' });
  execFileSync(nativeExe, ['render', ocrPdf, '0', ocrAfter], { encoding: 'utf8' });
  assert.deepEqual(await fs.readFile(ocrAfter), await fs.readFile(ocrBefore), 'Invisible OCR must preserve rendered page pixels');


  // Verify the real preload-to-main OCR export path and session history.
  const ocrIpc = await evaluate(page.webSocketDebuggerUrl, '(async () => { const id = ' + id + '; const saved = await window.proPdfDesktop.addOcrText(id, 0, 40, 40, 12, "IPC OCR TOKEN"); const text = await window.proPdfDesktop.extractPdfPageText(id, 0); await window.proPdfDesktop.undo(id); const undone = await window.proPdfDesktop.extractPdfPageText(id, 0); await window.proPdfDesktop.redo(id); const redone = await window.proPdfDesktop.extractPdfPageText(id, 0); return { saved, text, undone, redone }; })()');
  assert.equal(ocrIpc.saved.name, 'ocr-ipc.pdf');
  assert.equal(ocrIpc.saved.pageCount, 2);
  assert.match(ocrIpc.text, /IPC OCR TOKEN/);
  assert.match(ocrIpc.text, /E2E REPLACED TEXT/);
  assert.doesNotMatch(ocrIpc.undone, /IPC OCR TOKEN/);
  assert.match(ocrIpc.redone, /IPC OCR TOKEN/);
  execFileSync(nativeExe, ['render', save('copy.pdf'), '0', ocrBefore], { encoding: 'utf8' });
  execFileSync(nativeExe, ['render', save('ocr-ipc.pdf'), '0', ocrAfter], { encoding: 'utf8' });
  assert.deepEqual(await fs.readFile(ocrAfter), await fs.readFile(ocrBefore), 'IPC OCR export must preserve page pixels');

  // Use the UI action after pointer placement/resize. The E2E file dialog
  // queue supplies the JPEG fixture and the saved PDF is checked below.
  await evaluate(page.webSocketDebuggerUrl, '(async () => { const button = [...document.querySelectorAll("button")].find(item => item.textContent.includes("Insert JPEG Image & Export")); if (!button) throw new Error("Image export button was not available."); if (button.disabled) throw new Error("Image export button is disabled before click. Page diagnostics: " + document.body.innerText.slice(-1000)); button.click(); return { clicked: true, disabled: button.disabled }; })()');
  const imageExportStatus = await evaluate(page.webSocketDebuggerUrl, '(async () => { for (let i = 0; i < 600; i++) { const status = document.body.innerText; if (status.includes("Embedded JPEG image in exported PDF")) return status; const alert = document.querySelector("[role=alert]")?.innerText; if (alert) throw new Error("UI image insertion reported an error: " + alert + " | page=" + status.slice(-1200)); await new Promise(r => setTimeout(r, 100)); } throw new Error("UI image insertion did not complete within 60 seconds. Page diagnostics: " + document.body.innerText.slice(-2000)); })()', 70000);
  assert.match(imageExportStatus, /image\.pdf/);
  const imageInfo = JSON.parse(execFileSync(nativeExe, ['info', save('image.pdf')], { encoding: 'utf8' }).trim());
  assert.equal(imageInfo.pageCount, 2);
  const imagePpm = path.join(temp, 'image-export.ppm');
  const sourcePpm = path.join(temp, 'image-source.ppm');
  execFileSync(nativeExe, ['render', save('image.pdf'), '0', imagePpm], { encoding: 'utf8' });
  execFileSync(nativeExe, ['render', fixture, '0', sourcePpm], { encoding: 'utf8' });
  const imagePixels = await fs.readFile(imagePpm);
  const sourcePixels = await fs.readFile(sourcePpm);
  assert.notDeepEqual(imagePixels, sourcePixels, 'saved image export must change rendered page pixels');

  const rotated = await evaluate(page.webSocketDebuggerUrl, '(async () => { const id = ' + id + '; return await window.proPdfDesktop.rotatePage(id, 0, 1); })()');
  assert.equal(rotated.name, 'rotated.pdf');
  const rotation = JSON.parse(execFileSync(nativeExe, ['rotation', save('rotated.pdf'), '0'], { encoding: 'utf8' }).trim());
  assert.equal(rotation.rotation, 1, 'rotation must persist after export and reopen');

  const pageOps = await evaluate(page.webSocketDebuggerUrl, '(async () => { const id = ' + id + '; await window.proPdfDesktop.reorderPages(id, [2, 1]); const firstPageAfterReorder = await window.proPdfDesktop.extractPdfPageText(id, 0); const secondPageAfterReorder = await window.proPdfDesktop.extractPdfPageText(id, 1); const deleted = await window.proPdfDesktop.deletePage(id, 1); const afterDelete = await window.proPdfDesktop.getPdfInfo(id); const remainingText = await window.proPdfDesktop.extractPdfPageText(id, 0); await window.proPdfDesktop.undo(id); const afterUndoDelete = await window.proPdfDesktop.getPdfInfo(id); await window.proPdfDesktop.redo(id); const afterRedoDelete = await window.proPdfDesktop.getPdfInfo(id); return { firstPageAfterReorder, secondPageAfterReorder, deleted, afterDelete, remainingText, afterUndoDelete, afterRedoDelete }; })()');
  assert.match(pageOps.firstPageAfterReorder, /PAGE TWO/);
  assert.match(pageOps.secondPageAfterReorder, /PAGE ONE/);
  assert.match(pageOps.secondPageAfterReorder, /E2E REPLACED TEXT/);
  assert.equal(pageOps.deleted.pageCount, 1);
  assert.equal(pageOps.afterDelete.pageCount, 1);
  assert.match(pageOps.remainingText, /PAGE TWO/);
  assert.equal(pageOps.afterUndoDelete.pageCount, 2);
  assert.equal(pageOps.afterRedoDelete.pageCount, 1);

  const visuals = await evaluate(page.webSocketDebuggerUrl, '(async () => { const id = ' + id + '; await window.proPdfDesktop.drawShape(id, 0, "rectangle", 10, 10, 50, 40, 2, 255, 0, 0); await window.proPdfDesktop.whiteoutRect(id, 0, 20, 80, 150, 40); const textAfterWhiteout = await window.proPdfDesktop.extractPdfPageText(id, 0); await window.proPdfDesktop.secureRedactRect(id, 0, 20, 80, 150, 40); const textAfterRedaction = await window.proPdfDesktop.extractPdfPageText(id, 0); const finalInfo = await window.proPdfDesktop.getPdfInfo(id); return { textAfterWhiteout, textAfterRedaction, finalInfo }; })()');
  assert.match(visuals.textAfterWhiteout, /PAGE TWO/);
  assert.equal(visuals.textAfterRedaction.trim(), '');
  assert.equal(visuals.finalInfo.pageCount, 1);

  // Reopen the redacted one-page export through the workspace so React and native state are synchronized.
  await evaluate(page.webSocketDebuggerUrl,'(async()=>{const b=[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="Open PDF");if(!b||b.disabled)throw new Error("Open PDF unavailable.");b.click();for(let i=0;i<600;i++){const error=document.querySelector("[role=alert]");if(error)throw new Error(error.textContent);const page=document.querySelector("input[aria-label=\\\"Page number\\\"]");const preview=document.querySelector("[data-native-page-surface] img");if(page?.max==="1"&&!page.disabled&&preview?.complete&&preview.naturalWidth>0)return true;await new Promise(r=>setTimeout(r,100));}throw new Error("Could not reopen redacted fixture.");})()',70000);
  // Exercise both visible native insertion buttons and verify page content, undo and redo.
  await evaluate(page.webSocketDebuggerUrl, '(async()=>{const tab=[...document.querySelectorAll(".native-menubar button")].find(b=>b.textContent.trim()==="Pages");if(!tab)throw new Error("Native Pages tab missing.");tab.click();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return true;})()');
  const insertFromToolbar = async (label, expectedPages, outputName) => {
    await evaluate(page.webSocketDebuggerUrl, '(async()=>{const b=[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==='+JSON.stringify(label)+');if(!b||b.disabled||!b.getClientRects().length)throw new Error("Native insertion button unavailable.");b.click();return true;})()');
    const result=await evaluate(page.webSocketDebuggerUrl,'(async()=>{for(let i=0;i<600;i++){const error=document.querySelector("[role=alert]");if(error)throw new Error(error.textContent);const input=document.querySelector("input[aria-label=\\\"Page number\\\"]");const preview=document.querySelector("[data-native-page-surface] img");if(input?.max==='+JSON.stringify(String(expectedPages))+'&&!input.disabled&&preview&&preview.complete&&preview.naturalWidth>0)return true;await new Promise(r=>setTimeout(r,100));}throw new Error("Insertion did not finish: "+document.body.innerText.slice(-800));})()',70000);
    assert.equal(result,true);
    assert.ok((await fs.stat(save(outputName))).size>100,'Insertion must publish the requested PDF file.');
  };
  await insertFromToolbar('Insert PDF Above',3,'insert-above.pdf');
  const readInserted=(file,page)=>execFileSync(nativeExe,['text',save(file),String(page)],{encoding:'utf8'}).trim();
  assert.match(readInserted('insert-above.pdf',0),/PAGE ONE/);
  assert.match(readInserted('insert-above.pdf',1),/PAGE TWO/);
  assert.equal(readInserted('insert-above.pdf',2),'');
  await insertFromToolbar('Insert PDF Below',5,'insert-below.pdf');
  assert.match(readInserted('insert-below.pdf',0),/PAGE ONE/);
  assert.match(readInserted('insert-below.pdf',1),/PAGE ONE/);
  assert.match(readInserted('insert-below.pdf',2),/PAGE TWO/);
  assert.match(readInserted('insert-below.pdf',3),/PAGE TWO/);
  assert.equal(readInserted('insert-below.pdf',4),'');
  const historyViaToolbar=async(label,expected)=>evaluate(page.webSocketDebuggerUrl,'(async()=>{const b=[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==='+JSON.stringify(label)+');if(!b||b.disabled)throw new Error("History action unavailable.");b.click();for(let i=0;i<600;i++){const page=document.querySelector("input[aria-label=\\\"Page number\\\"]");const preview=document.querySelector("[data-native-page-surface] img");if(page?.max==='+JSON.stringify(String(expected))+'&&!page.disabled&&preview?.complete&&preview.naturalWidth>0)return true;await new Promise(r=>setTimeout(r,100));}throw new Error("History page count not restored.");})()',70000);
  assert.equal(await historyViaToolbar('Undo',3),true);
  assert.equal(await historyViaToolbar('Redo',5),true);
  // Test both real local-file drop zones on the active rendered page.
  const readPageOrder=(file,count)=>Array.from({length:count},(_,index)=>readInserted(file,index));
  const blankSource=save('redacted.pdf');
  const blankText=execFileSync(nativeExe,['text',blankSource,'0'],{encoding:'utf8'}).trim();
  const originalOrder=readPageOrder('insert-below.pdf',5);
  const dropFromCanvas=async(side,expectedCount,outputName)=>{
    const point=await evaluate(page.webSocketDebuggerUrl,'(async()=>{for(let i=0;i<300;i++){const s=document.querySelector("[data-native-page-surface]");const input=document.querySelector("input[aria-label=\\"Page number\\"]");if(s&&input&&!input.disabled){const r=s.getBoundingClientRect();const x=r.left+r.width/2,y=r.top+r.height*'+(side==='above'?'0.22':'0.78')+';if(r.width>0&&r.height>0&&s.contains(document.elementFromPoint(x,y)))return {x,y,page:Number(input.value)};}await new Promise(r=>setTimeout(r,100));}throw new Error("Local file drop target not visible.");})()',35000);
    await dispatchLocalFileDrop(page.webSocketDebuggerUrl,point,blankSource,async()=>{
      const marker='Insert PDF '+side+' page '+point.page;
      assert.equal(await evaluate(page.webSocketDebuggerUrl,'(async()=>{for(let i=0;i<100;i++){if(document.body.innerText.includes('+JSON.stringify(marker)+'))return true;await new Promise(r=>setTimeout(r,50));}return false;})()'),true,'Drop zone indicator did not show '+side);
    });
    const finished=await evaluate(page.webSocketDebuggerUrl,'(async()=>{for(let i=0;i<600;i++){const input=document.querySelector("input[aria-label=\\"Page number\\"]");const image=document.querySelector("[data-native-page-surface] img");if(input?.max==='+JSON.stringify(String(expectedCount))+'&&!input.disabled&&image?.complete&&image.naturalWidth>0)return true;await new Promise(r=>setTimeout(r,100));}throw new Error("File drop export did not finish: "+document.body.innerText.slice(-800));})()',70000);
    assert.equal(finished,true);
    assert.ok((await fs.stat(save(outputName))).size>100);
    return point.page-1+(side==='below'?1:0);
  };
  const aboveIndex=await dropFromCanvas('above',6,'drop-above.pdf');
  const afterAbove=[...originalOrder];afterAbove.splice(aboveIndex,0,blankText);
  assert.deepEqual(readPageOrder('drop-above.pdf',6),afterAbove);
  const belowIndex=await dropFromCanvas('below',7,'drop-below.pdf');
  const afterBelow=[...afterAbove];afterBelow.splice(belowIndex,0,blankText);
  assert.deepEqual(readPageOrder('drop-below.pdf',7),afterBelow);
  assert.equal(await historyViaToolbar('Undo',6),true);
  assert.equal(await historyViaToolbar('Redo',7),true);
  // Exercise the actual Electron workspace against a 150,000-page PDF:
  // open it through the file dialog, jump to the final page and verify that
  // the final page is rendered without constructing a full-page thumbnail grid.
  await evaluate(page.webSocketDebuggerUrl, '(async () => { const button = [...document.querySelectorAll("button")].find(item => item.textContent.trim() === "Open PDF"); if (!button) throw new Error("Open PDF control was not available for the large-document UI test."); button.click(); return true; })()');
  const largeUi = await evaluate(page.webSocketDebuggerUrl, '(async () => { for (let i = 0; i < 600; i++) { const text = document.body.innerText; const input = document.querySelector(\'input[aria-label="Page number"]\'); if (input && text.includes("150,000 pages")) { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; setter.call(input, "150000"); input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); for (let j = 0; j < 600; j++) { const status = document.body.innerText; const image = document.querySelector(\'img[alt="PDF page 150000"]\'); if (image && image.complete && image.naturalWidth > 0 && status.includes("Page 150000 of 150,000")) return { pageCount: text.includes("150,000 pages"), finalPageRendered: true, imageWidth: image.naturalWidth, status: status.slice(-500) }; await new Promise(r => setTimeout(r, 100)); } throw new Error("150,000-page document opened but final-page rendering/navigation did not complete. " + document.body.innerText.slice(-1000)); } await new Promise(r => setTimeout(r, 100)); } throw new Error("150,000-page document did not open in the Electron workspace. " + document.body.innerText.slice(-1000)); })()', 120000);
  assert.equal(largeUi.pageCount, true);
  assert.equal(largeUi.finalPageRendered, true);
  assert.ok(largeUi.imageWidth > 0);

  // Sample the actual renderer heap and live DOM during repeated distant
  // navigation. This fixture has 150,000 lightweight pages, not 30 GiB.
  // performance.memory measures JS heap only, not Electron/native total RAM.
  const memorySamples=[];
  const sampleTree=async()=>{
    // Capture the Electron root and descendants, including native helper processes
    // present at sampling time. Private bytes and working set are distinct metrics.
    const ps=`$ErrorActionPreference='Stop'; $all=@(Get-CimInstance Win32_Process); $ids=@(${child.pid}); do { $before=$ids.Count; $ids=@($ids + @($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }) | Sort-Object -Unique) } while ($ids.Count -gt $before); $rows=@(Get-Process -Id $ids -ErrorAction SilentlyContinue); if (!($rows | Where-Object Id -eq ${child.pid})) { throw 'Electron root missing' }; [pscustomobject]@{processCount=$rows.Count; privateBytes=[long](($rows | Measure-Object PrivateMemorySize64 -Sum).Sum); workingSetBytes=[long](($rows | Measure-Object WorkingSet64 -Sum).Sum)} | ConvertTo-Json -Compress`;
    const output=await new Promise((resolve,reject)=>require('node:child_process').execFile('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{encoding:'utf8',timeout:30000,windowsHide:true},(error,stdout)=>error?reject(error):resolve(stdout)));
    const v=JSON.parse(output);
    assert.ok(v.processCount>=1&&v.privateBytes>0&&v.workingSetBytes>0,'Invalid Electron process-tree memory sample');
    return v;
  };
  memorySamples.push({phase:'before-navigation',...await sampleTree()});
  let sampling=true,samplingError;
  const sampleDuring=(async()=>{try{while(sampling){memorySamples.push({phase:'during-navigation',...await sampleTree()});if(sampling)await new Promise(r=>setTimeout(r,500));}}catch(error){samplingError=error;}})();
  let largeNavigation;
  try { largeNavigation=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(check,label)=>{for(let i=0;i<600;i++){const v=check();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-1000));};
    const pages=[1,75000,150000,2,149999,150000,1,75000,150000];
    const samples=[];
    for(const target of pages){
      const input=await wait(()=>{const el=document.querySelector('[aria-label="Page number"]');return el&&!el.disabled&&el.max==='150000'?el:null;},'Large viewer page input unavailable');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,String(target));
      input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));
      await wait(()=>{const image=document.querySelector('img[alt="PDF page '+target+'"]');return image?.complete&&image.naturalWidth>0?image:null;},'Distant page '+target+' did not render');
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const memory=performance.memory;
      if(!memory||!Number.isFinite(memory.usedJSHeapSize)||memory.usedJSHeapSize<=0)throw Error('Chromium renderer heap telemetry unavailable');
      samples.push({page:target,usedJsHeapBytes:memory.usedJSHeapSize,totalJsHeapBytes:memory.totalJSHeapSize,domElements:document.getElementsByTagName('*').length,renderedPageImages:document.querySelectorAll('img[alt^="PDF page "]').length});
    }
    return samples;
  }.toString()+')()',240000);
  } finally { sampling=false; await sampleDuring; }
  if(samplingError)throw samplingError;
  memorySamples.push({phase:'after-navigation',...await sampleTree()});
  assert.ok(memorySamples.some(s=>s.phase==='during-navigation'),'No in-navigation process-tree memory samples');
  const peakPrivateBytes=Math.max(...memorySamples.map(s=>s.privateBytes));
  const peakWorkingSetBytes=Math.max(...memorySamples.map(s=>s.workingSetBytes));
  console.log('150,000-page Electron process-tree periodic sampled peaks (not OS high-water mark): '+JSON.stringify({samples:memorySamples,peakPrivateBytes,peakWorkingSetBytes,dense30GiBGuiCertified:false}));
  assert.equal(largeNavigation.length,9);
  for(const sample of largeNavigation){
    assert.ok(sample.usedJsHeapBytes>0&&sample.usedJsHeapBytes<=512*1024*1024,'Sampled renderer JS heap exceeded 512 MiB navigation budget');
    assert.ok(sample.domElements<10000,'Large viewer constructed an unbounded DOM');
    assert.ok(sample.renderedPageImages>=1&&sample.renderedPageImages<=8,'Large viewer retained an unbounded number of page images');
  }
  console.log('150,000-page lightweight viewer repeated distant navigation: '+JSON.stringify({samples:largeNavigation,peakSampledJsHeapBytes:Math.max(...largeNavigation.map(s=>s.usedJsHeapBytes)),peakDomElements:Math.max(...largeNavigation.map(s=>s.domElements)),wholeAppMemoryCertified:false,dense30GiBGuiCertified:false}));

  // Real renderer OCR on a scan with no existing text, then export positioned
  // invisible text and independently verify the result with the native engine.
  const recognized=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
    const delay=()=>new Promise(r=>setTimeout(r,100));
    const wait=async(check,label,limit=1200)=>{for(let i=0;i<limit;i++){const error=document.querySelector('[role="alert"]');if(error)throw new Error(error.textContent);const result=check();if(result)return result;await delay();}throw new Error(label+': '+document.body.innerText.slice(-600));};
    const open=button('Open PDF');if(!open||open.disabled)throw new Error('Scan open unavailable');open.click();
    await wait(()=>{const input=document.querySelector('[aria-label="Page number"]'),img=document.querySelector('[data-native-page-surface] img');return input?.max==='1'&&!input.disabled&&img?.complete&&img.naturalWidth>0;},'Scan not ready');
    const tab=button('OCR');if(!tab)throw new Error('OCR tab missing');tab.click();
    const run=await wait(()=>{const b=button('Run Offline OCR on Current Page');return b&&!b.disabled?b:null;},'OCR button disabled');
    run.click();
    const text=await wait(()=>{const b=button('Export Positioned OCR (Beta)'),pre=document.querySelector('aside pre');return b&&!b.disabled&&pre?.textContent?.trim()?pre.textContent:null;},'Offline OCR did not recognize the image');
    if(!/PAGE\s+ONE/i.test(text))throw new Error('Scanned text not recognized: '+text);
    button('Export Positioned OCR (Beta)').click();
    await wait(()=>document.body.innerText.includes('Positioned searchable OCR exported'),'Positioned OCR export incomplete');
    return text;
  }.toString()+')()',180000);
  assert.match(recognized,/PAGE\s+ONE/i);
  const qualityEvidence=[ocrQuality('PAGE ONE',recognized,'eng')];
  const scannedText=execFileSync(nativeExe,['text',save('scan-searchable.pdf'),'0'],{encoding:'utf8'});
  assert.match(scannedText,/PAGE\s+ONE/i);
  const scanBefore=save('scan-before.ppm'),scanAfter=save('scan-after.ppm');
  execFileSync(nativeExe,['render',scanPdf,'0',scanBefore]);
  execFileSync(nativeExe,['render',save('scan-searchable.pdf'),'0',scanAfter]);
  assert.deepEqual(await fs.readFile(scanAfter),await fs.readFile(scanBefore),'Positioned OCR must preserve scanned page pixels');
  console.log('Actual scanned-image OCR recognition and positioned searchable export passed.');
  // Two distinct image-only pages: recognition, search, export, and range validation.
  const batchResult=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
    const delay=()=>new Promise(r=>setTimeout(r,100));
    const wait=async(check,label,limit=1200)=>{for(let i=0;i<limit;i++){const result=check();if(result)return result;const error=document.querySelector('[role="alert"]');if(error)throw new Error(error.textContent);await delay();}throw new Error(label+': '+document.body.innerText.slice(-600));};
    const setInput=(input,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));};
    const open=button('Open PDF');if(!open||open.disabled)throw new Error('Batch source open unavailable');open.click();
    await wait(()=>{const input=document.querySelector('[aria-label="Page number"]'),img=document.querySelector('[data-native-page-surface] img');return input?.max==='2'&&!input.disabled&&img?.complete&&img.naturalWidth>0;},'Batch fixture not ready');
    button('OCR').click();
    const range=document.querySelector('[aria-label="Offline OCR page range"]');
    if(!range||range.disabled)throw new Error('OCR range control missing');
    setInput(range,'1-2');
    const run=button('Run OCR Range');if(!run||run.disabled)throw new Error('OCR range action missing');run.click();
    await wait(()=>document.body.innerText.includes('Offline OCR range complete · 2/2 pages processed · 2 with recognized text'),'Two-page OCR not complete');
    const first=document.querySelector('aside pre')?.textContent||'';
    if(!/PAGE\s+ONE/i.test(first))throw new Error('First OCR result incorrect: '+first);
    const input=document.querySelector('[aria-label="Page number"]');setInput(input,'2');
    await wait(()=>{const img=document.querySelector('[data-native-page-surface] img');return input.value==='2'&&!input.disabled&&img?.alt==='PDF page 2'&&img.complete;},'Second page not ready');
    button('Tools').click();
    const find=document.querySelector('[aria-label="Find text on current page"]');setInput(find,'PAGE TWO');
    await wait(()=>button('Find')&&!button('Find').disabled,'Search unavailable');
    button('Find').click();
    await wait(()=>document.body.innerText.includes('Found on page 2')&&document.body.innerText.includes('in combined native/OCR text'),'Second OCR result not available to search');
    button('OCR').click();
    const exportRange=button('Export OCR Range (Beta)');
    if(!exportRange||exportRange.disabled)throw new Error('Batch export unavailable');
    exportRange.click();
    await wait(()=>document.body.innerText.includes('Searchable OCR range exported · 2 recognized pages'),'Batch searchable PDF export incomplete');
    // Export adopts a new document revision and can remount the input.
    // Always resolve the current control and wait for React's update before clicking.
    const invalidRange=await wait(()=>{const input=document.querySelector('[aria-label="Offline OCR page range"]');return input?.isConnected&&!input.disabled?input:null;},'Current OCR range control missing after export');
    setInput(invalidRange,'1-51');
    await wait(()=>{const input=document.querySelector('[aria-label="Offline OCR page range"]');return input?.isConnected&&input.value==='1-51'&&!input.disabled;},'Invalid OCR range did not reach current input');
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const invalidRun=await wait(()=>{const control=button('Run OCR Range');return control&&!control.disabled?control:null;},'Invalid range action unavailable');
    invalidRun.click();
    await wait(()=>document.querySelector('[role="alert"]')?.textContent.includes('up to 50 pages'),'Invalid range not rejected');
    return {first:true,second:true,invalidRangeRejected:true};
  }.toString()+')()',180000);
  assert.deepEqual(batchResult,{first:true,second:true,invalidRangeRejected:true});
  assert.deepEqual(await fs.readFile(batchScan),batchSourceBefore,'Batch OCR must not change the original scan');
  const batchOutput=save('batch-searchable.pdf');
  const batchInfo=JSON.parse(execFileSync(nativeExe,['info',batchOutput],{encoding:'utf8'}));
  assert.equal(batchInfo.pageCount,2);
  for(const [index,expected] of [[0,/PAGE\s+ONE/i],[1,/PAGE\s+TWO/i]]){
    const recognizedText=execFileSync(nativeExe,['text',batchOutput,String(index)],{encoding:'utf8'});
    assert.match(recognizedText,expected);
    const before=save('batch-before-'+index+'.ppm'),after=save('batch-after-'+index+'.ppm');
    execFileSync(nativeExe,['render',batchScan,String(index),before]);
    execFileSync(nativeExe,['render',batchOutput,String(index),after]);
    assert.deepEqual(await fs.readFile(after),await fs.readFile(before),'Batch OCR changed original image pixels on page '+(index+1));
  }
  console.log('Actual multi-page image-only OCR, page-local search, searchable export and original pixel preservation passed.');
  for(const {language,expected,reference} of scriptScans){
    const text=await evaluate(page.webSocketDebuggerUrl,'('+async function(language){
      const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
      const delay=()=>new Promise(r=>setTimeout(r,100));
      // The preceding negative range test intentionally leaves an alert.
      // Wait for the open action to clear it before treating a new alert as failure.
      const previousAlert=document.querySelector('[role="alert"]');
      let priorAlertCleared=!previousAlert;
      const wait=async(check,label)=>{for(let i=0;i<1200;i++){
        const alert=document.querySelector('[role="alert"]');
        if(!alert||alert!==previousAlert)priorAlertCleared=true;
        if(alert&&priorAlertCleared)throw new Error(alert.textContent);
        if(priorAlertCleared){const result=check();if(result)return result;}
        await delay();
      }throw new Error(label+': '+document.body.innerText.slice(-600));};
      const open=button('Open PDF');if(!open||open.disabled)throw new Error('Indic scan open unavailable');
      const previousImage=document.querySelector('[data-native-page-surface] img')?.src;
      open.click();
      await wait(()=>{const input=document.querySelector('[aria-label="Page number"]'),img=document.querySelector('[data-native-page-surface] img');const workspace=document.querySelector('main[data-native-preview-ready="true"]');return workspace?.getAttribute('data-native-document-name')===language+'-image-only.pdf'&&input?.max==='1'&&!input.disabled&&img?.complete&&img.naturalWidth>0&&img.src!==previousImage;},'Indic scan not ready');
      button('OCR').click();
      const select=document.querySelector('[aria-label="Offline OCR language"]');
      if(!select||select.disabled)throw new Error('OCR language selector unavailable');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,language);
      select.dispatchEvent(new Event('change',{bubbles:true}));
      const run=await wait(()=>{const b=button('Run Offline OCR on Current Page');return b&&!b.disabled&&select.value===language?b:null;},'Language selection failed');
      run.click();
      return await wait(()=>document.body.innerText.includes('Offline OCR complete · page 1')&&document.querySelector('aside pre')?.textContent?.trim(),'Indic OCR recognition incomplete');
    }.toString()+')('+JSON.stringify(language)+')',180000);
    assert.ok(text.normalize('NFC').includes(expected.normalize('NFC')),language+' OCR failed expected word: '+text);
    qualityEvidence.push(ocrQuality(reference,text,language));
    console.log('Actual image-only '+language+' OCR recognition passed.');
  }
  assert.equal(qualityEvidence.length,3);
  assert.ok(qualityEvidence.every(q=>Number.isFinite(q.cer)&&Number.isFinite(q.wer)));
  console.log('OCR quality baseline (clean synthetic fixtures only; not Nitro comparison): '+JSON.stringify(qualityEvidence));
  // Real IPC route: explicit beta opt-in, original preservation and history.
  const overlaySourceBefore=await fs.readFile(fixture);
  const overlayRoundTrip=await evaluate(page.webSocketDebuggerUrl,'(async()=>{const api=window.proPdfDesktop;const opened=await api.openPdf();const id=opened.documentId;const result=await api.addText(id,0,24,25,12,"BOUNDED IPC TOKEN",{font:"Helvetica",color:"#123456",boundedOverlay:true});const added=await api.extractPdfPageText(id,0);await api.undo(id);const undone=await api.extractPdfPageText(id,0);await api.redo(id);const redone=await api.extractPdfPageText(id,0);await api.closePdf(id);return {result,added,undone,redone};})()',180000);
  assert.equal(overlayRoundTrip.result.saveMode,'bounded-overlay-beta');
  assert.equal(overlayRoundTrip.result.pageCount,2);
  assert.match(overlayRoundTrip.added,/BOUNDED IPC TOKEN/);
  assert.match(overlayRoundTrip.added,/PAGE ONE/);
  assert.doesNotMatch(overlayRoundTrip.undone,/BOUNDED IPC TOKEN/);
  assert.match(overlayRoundTrip.redone,/BOUNDED IPC TOKEN/);
  assert.deepEqual(await fs.readFile(fixture),overlaySourceBefore);
  console.log('Bounded overlay IPC add-text, source preservation and undo/redo passed.');
  // Measure actual peak job commit for repeated fresh exports. This is a
  // small-fixture service regression, not a whole-app or 30 GiB memory claim.
  const {exportTextOverlay,runBoundedQpdf}=require('./native-overlay-export.cjs');
  const readOverlayNative=async args=>execFileSync(nativeExe,args,{encoding:'utf8'});
  const repeatedGeometry=JSON.parse(await readOverlayNative(['page-geometry',fixture,'0']));
  const overlayBudget=12*1024**3;
  const previousProfile=process.env.PROPDF_PROFILE_NATIVE_EDIT;
  const repeatEvidence=[];
  try{
    process.env.PROPDF_PROFILE_NATIVE_EDIT='1';
    for(let cycle=1;cycle<=3;cycle++){
      const output=save('repeat-overlay-'+cycle+'.pdf');
      const token='REPEAT OVERLAY '+cycle;
      let measurement=null;
      const run=async(executable,args,options)=>{
        const result=await runBoundedQpdf(executable,args,options);
        if(args.includes('--overlay')){
          const match=result.stderr.match(/PROPDF_QPDF_PROFILE (\{[^\r\n]+\})/);
          assert.ok(match,'Missing actual bounded QPDF job memory measurement');
          measurement=JSON.parse(match[1]);
        }
        return result;
      };
      const result=await exportTextOverlay({nativeExe,source:fixture,destination:output,pageIndex:0,geometry:repeatedGeometry,pageCount:2,text:token,x:24,y:25,fontSize:12,font:'Helvetica',color:'#123456',budget:overlayBudget,readNative:readOverlayNative,run});
      assert.equal(result.pageCount,2);
      assert.ok(measurement&&Number.isSafeInteger(measurement.peakJobMemoryBytes)&&measurement.peakJobMemoryBytes>0,'Peak job memory missing or invalid');
      assert.equal(measurement.budgetBytes,overlayBudget);
      assert.ok(measurement.peakJobMemoryBytes<=overlayBudget,'Bounded job exceeded commit budget');
      assert.ok((await readOverlayNative(['text',output,'0'])).includes(token),'Repeated export text missing');
      assert.match(await readOverlayNative(['text',output,'1']),/PAGE TWO/);
      assert.deepEqual(await fs.readFile(fixture),overlaySourceBefore);
      assert.ok(!(await fs.readdir(path.dirname(output))).some(name=>name.startsWith('.propdf-overlay-')),'Temporary overlay artifacts leaked');
      repeatEvidence.push({cycle,...measurement});
      await fs.unlink(output);
    }
  }finally{
    if(previousProfile===undefined)delete process.env.PROPDF_PROFILE_NATIVE_EDIT;
    else process.env.PROPDF_PROFILE_NATIVE_EDIT=previousProfile;
  }
  console.log('Repeated bounded export peak job commit evidence: '+JSON.stringify(repeatEvidence));

  // Verify the Full Editor independently: it uses the same offline OCR worker,
  // but its editable line index and PDF.js search path differ from native mode.
  await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const back=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Full editor');
    if(!back||back.disabled)throw new Error('Full editor entry unavailable');
    back.click();
    for(let i=0;i<200;i++){
      if(document.querySelector('input[type="file"][accept="application/pdf,.pdf"]:not([multiple])'))return true;
      await new Promise(r=>setTimeout(r,100));
    }
    throw new Error('Full editor PDF file input not mounted');
  }.toString()+')()',30000);
  // Verify the in-memory native bridge independently of save dialogs.
  const bridgeSource=await fs.readFile(fixture);
  const bridgeResult=await evaluate(page.webSocketDebuggerUrl,'('+async function(encoded){
    const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    const copy=await window.proPdfDesktop.replaceTextBytes(bytes,0,'PAGE ONE','PAGE NEW');
    let rejected=false;
    try{await window.proPdfDesktop.replaceTextBytes(bytes,0,'MISSING TOKEN','PAGE NEW');}catch{rejected=true;}
    let binary='';for(let i=0;i<copy.length;i+=16384)binary+=String.fromCharCode(...copy.subarray(i,i+16384));
    return {encoded:btoa(binary),rejected};
  }.toString()+')('+JSON.stringify(bridgeSource.toString('base64'))+')',90000);
  assert.ok(bridgeResult.rejected,'Missing native object must reject');
  const bridgeOutput=save('full-editor-native-byte-bridge.pdf');
  await fs.writeFile(bridgeOutput,Buffer.from(bridgeResult.encoded,'base64'));
  const bridgeText=execFileSync(nativeExe,['text',bridgeOutput,'0'],{encoding:'utf8'});
  assert.match(bridgeText,/PAGE NEW/);assert.doesNotMatch(bridgeText,/PAGE ONE/);
  assert.match(execFileSync(nativeExe,['text',bridgeOutput,'1'],{encoding:'utf8'}),/PAGE TWO/);
  assert.deepEqual(await fs.readFile(fixture),bridgeSource);
  console.log('Full Editor native byte bridge unique English replacement, missing-object rejection and source preservation passed.');

  const removalBridgeResult=await evaluate(page.webSocketDebuggerUrl,'('+async function(encoded){
    const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    const result=await window.proPdfDesktop.removeUniqueTextBytes(bytes,0,'PAGE ONE');
    let missing=false,invalid=false;
    try{await window.proPdfDesktop.removeUniqueTextBytes(bytes,0,'MISSING TOKEN');}catch{missing=true;}
    try{await window.proPdfDesktop.removeUniqueTextBytes(bytes,-1,'PAGE ONE');}catch{invalid=true;}
    let binary='';for(let i=0;i<result.length;i+=16384)binary+=String.fromCharCode(...result.subarray(i,i+16384));
    return {encoded:btoa(binary),missing,invalid};
  }.toString()+')('+JSON.stringify(bridgeSource.toString('base64'))+')',90000);
  assert.ok(removalBridgeResult.missing&&removalBridgeResult.invalid);
  const removalBridgeOutput=save('full-editor-native-removal-bridge.pdf');
  await fs.writeFile(removalBridgeOutput,Buffer.from(removalBridgeResult.encoded,'base64'));
  assert.doesNotMatch(execFileSync(nativeExe,['text',removalBridgeOutput,'0'],{encoding:'utf8'}),/PAGE ONE/);
  assert.match(execFileSync(nativeExe,['text',removalBridgeOutput,'1'],{encoding:'utf8'}),/PAGE TWO/);
  const removalBridgeBefore=save('removal-bridge-before.ppm'),removalBridgeAfter=save('removal-bridge-after.ppm');
  execFileSync(nativeExe,['render',fixture,'1',removalBridgeBefore]);
  execFileSync(nativeExe,['render',removalBridgeOutput,'1',removalBridgeAfter]);
  assert.deepEqual(await fs.readFile(removalBridgeAfter),await fs.readFile(removalBridgeBefore));
  assert.deepEqual(await fs.readFile(fixture),bridgeSource);
  console.log('Full Editor native removal IPC rejects missing/invalid targets and preserves untouched page pixels and source.');

  // Exercise the Full Editor's real UI route, not just the IPC method.
  // A visual overlay would still leave PAGE ONE searchable and must fail.
  const nativeUiSource=save('native-full-editor-source.pdf');
  await fs.copyFile(fixture,nativeUiSource);
  await setBrowserFile(page.webSocketDebuggerUrl,'input[type="file"][accept="application/pdf,.pdf"]:not([multiple])',nativeUiSource);
  const nativeUiExport=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(check,label)=>{for(let i=0;i<600;i++){const v=check();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-900));};
    await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('native-full-editor-source.pdf · 2 pages.'),'Native UI source not ready');
    const home=await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Home'),'Home tab unavailable');
    home.click();
    const edit=await wait(()=>{const b=document.querySelector('[data-tool="Edit Text"] button');return b&&!b.disabled?b:null;},'Edit Text unavailable');
    edit.click();
    const hit=await wait(()=>[...document.querySelectorAll('.source-text-hit')].find(el=>/^Original text:\s*PAGE ONE\b/.test(el.title)&&el.getBoundingClientRect().width>0),'Native source text unavailable');
    hit.click();
    const area=await wait(()=>document.querySelector('.pdf-annotation textarea'),'Native UI text area unavailable');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,'PAGE NEW');
    area.dispatchEvent(new Event('input',{bubbles:true}));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const done=await wait(()=>area.closest('.pdf-annotation')?.querySelector('.text-edit-done'),'Native UI Done unavailable');
    done.click();
    await wait(()=>!document.querySelector('.pdf-annotation textarea')&&[...document.querySelectorAll('.committed-text')].some(el=>el.textContent==='PAGE NEW'),'Native UI replacement not committed');
    const convert=await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Convert'),'Convert tab unavailable');
    convert.click();
    const download=await wait(()=>{const b=document.querySelector('[data-tool="Download"] button');return b&&!b.disabled?b:null;},'Native UI download unavailable');
    const previousUrl=document.querySelector('.download-retry-link')?.href;
    download.click();
    const url=await wait(()=>{const a=document.querySelector('.download-retry-link');return a?.download==='native-full-editor-source-edited.pdf'&&a.href!==previousUrl?a.href:null;},'Native UI fresh export unavailable');
    const status=document.querySelector('.studio-statusbar')?.textContent||'';
    if(/original native text may remain searchable/i.test(status))throw Error('Supported unique English object fell back to visual masking: '+status);
    const bytes=new Uint8Array(await (await fetch(url)).arrayBuffer());
    if(bytes.length<100||bytes.length>25*1024*1024)throw Error('Unexpected native UI PDF size');
    let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(binary);
  }.toString()+')()',180000);
  const nativeUiOutput=save('native-full-editor-result.pdf');
  await fs.writeFile(nativeUiOutput,Buffer.from(nativeUiExport,'base64'));
  assert.equal(JSON.parse(execFileSync(nativeExe,['info',nativeUiOutput],{encoding:'utf8'})).pageCount,2);
  const nativeUiText=execFileSync(nativeExe,['text',nativeUiOutput,'0'],{encoding:'utf8'});
  assert.match(nativeUiText,/PAGE NEW/);assert.doesNotMatch(nativeUiText,/PAGE ONE/,'Visual masking is not native original-text replacement');
  assert.match(execFileSync(nativeExe,['text',nativeUiOutput,'1'],{encoding:'utf8'}),/PAGE TWO/);
  const nativeUiBeforePpm=save('native-ui-before.ppm'),nativeUiAfterPpm=save('native-ui-after.ppm');
  execFileSync(nativeExe,['render',nativeUiSource,'1',nativeUiBeforePpm]);
  execFileSync(nativeExe,['render',nativeUiOutput,'1',nativeUiAfterPpm]);
  assert.deepEqual(await fs.readFile(nativeUiAfterPpm),await fs.readFile(nativeUiBeforePpm),'Unedited page pixels changed');
  assert.deepEqual(await fs.readFile(nativeUiSource),bridgeSource,'Full Editor source file changed');
  console.log('Full Editor real UI native original-text removal, unchanged second page pixels, and source preservation passed.');
  function makeEditorLogicalRemovalFixture(filePath, words) {
    const chars=[...new Set(Array.from(words.join('')))];
    const codes=new Map(chars.map((char,i)=>[char,String.fromCharCode(33+i)]));
    const utf16hex=value=>Array.from({length:value.length},(_,i)=>value.charCodeAt(i).toString(16).padStart(4,'0')).join('').toUpperCase();
    const cmap='/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /ProPDFLogicalOCR def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n'+chars.length+' beginbfchar\n'+chars.map(char=>'<'+codes.get(char).charCodeAt(0).toString(16).padStart(2,'0')+'> <'+utf16hex(char)+'>').join('\n')+'\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
    let content='BT /F2 14 Tf 30 40 Td (KEEP NEIGHBOR) Tj ET\n';
    words.forEach((word,i)=>{
      const encoded=Buffer.from(Array.from(word,char=>codes.get(char)).join(''),'ascii').toString('hex');
      content+='/Span << /ActualText <FEFF'+utf16hex(word)+'> >> BDC\nq /GS0 gs BT /F1 12 Tf 1 0 0 1 30 '+(150-i*20)+' Tm <'+encoded+'> Tj ET Q\nEMC\n';
    });
    const stream=value=>'<< /Length '+Buffer.byteLength(value,'ascii')+' >>\nstream\n'+value+'endstream';
    const objects=[
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R /F2 7 0 R >> /ExtGState << /GS0 8 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /ToUnicode 6 0 R >>',
      stream(content),stream(cmap),
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      '<< /Type /ExtGState /ca 0 /CA 0 >>'
    ];
    let body='%PDF-1.4\n';const offsets=[];
    objects.forEach((obj,i)=>{offsets.push(Buffer.byteLength(body,'ascii'));body+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';});
    const xref=Buffer.byteLength(body,'ascii');
    body+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
    return fs.writeFile(filePath,body,'ascii');
  }


  // Exercise actual editor selection, deletion and export, not just IPC.
  const editorRemovalFixtures=[{name:'english',input:nativeUiSource,target:'PAGE ONE',retained:'PAGE TWO',pages:2,retainedPage:1}];
  for(const [language,target,retained] of [['hin','भारत','सरकार'],['guj','ગુજરાત','માહિતી']]){
    const input=save(language+'-editor-logical-removal.pdf');
    await makeEditorLogicalRemovalFixture(input,[target,retained]);
    editorRemovalFixtures.push({name:language,input,target,retained,pages:1,retainedPage:0});
  }
  for(const item of editorRemovalFixtures){
    const inputBytes=await fs.readFile(item.input);
    assert.ok(execFileSync(nativeExe,['text',item.input,'0'],{encoding:'utf8'}).includes(item.target));
    // Use a new filename even for the previously opened English fixture.
    const input=save(item.name+'-editor-delete-source.pdf');
    await fs.writeFile(input,inputBytes);
    await setBrowserFile(page.webSocketDebuggerUrl,'input[type="file"][accept="application/pdf,.pdf"]:not([multiple])',input);
    const result=await evaluate(page.webSocketDebuggerUrl,'('+async function({name,target,pages}){
      const wait=async(check,label)=>{for(let i=0;i<600;i++){const v=check();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-900));};
      await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes(name+'-editor-delete-source.pdf · '+pages+' pages.'),'Removal UI document not ready');
      const home=await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Home'),'Home unavailable');
      home.click();
      const edit=await wait(()=>{const b=document.querySelector('[data-tool="Edit Text"] button');return b&&!b.disabled?b:null;},'Edit Text unavailable');
      edit.click();
      const hit=await wait(()=>[...document.querySelectorAll('.source-text-hit')].find(el=>el.title.startsWith('Original text: '+target+' |')&&el.getBoundingClientRect().width>0),'Unique original text hit unavailable');
      const rect=hit.getBoundingClientRect();
      hit.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2}));
      const remove=await wait(()=>[...document.querySelectorAll('.pdf-context-menu button')].find(b=>b.textContent.includes('Delete Original Text')),'Delete Original Text action unavailable');
      remove.click();
      await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('PDF text permanently deleted and reopened for verification'),'Immediate deletion not verified');
      // Click the page after deletion, then verify the live text layer and search.
      const sourceHit=()=>[...document.querySelectorAll('.source-text-hit')].some(el=>el.title.startsWith('Original text: '+target+' |'));
      await wait(()=>!sourceHit(),'Deleted source text hit is still present');
      const canvas=document.querySelector('.pdf-page-stage canvas, .continuous-page-stage canvas');
      canvas?.dispatchEvent(new MouseEvent('click',{bubbles:true}));
      const search=await wait(()=>[...document.querySelectorAll('.side-tab')].find(b=>b.textContent.trim()==='Search'&&!b.disabled),'Search unavailable');
      search.click();
      const query=await wait(()=>document.querySelector('.search-panel input'),'Search input unavailable');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(query,target);
      query.dispatchEvent(new Event('input',{bubbles:true}));
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const find=await wait(()=>{const b=document.querySelector('.search-inline button');return b&&!b.disabled?b:null;},'Find unavailable');
      find.click();
      await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('No matches found'),'Deleted text remains searchable in editor');
      if(sourceHit())throw Error('Deleted text reappeared after click/search');
      const convert=await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Convert'),'Convert unavailable');
      convert.click();
      const download=await wait(()=>{const b=document.querySelector('[data-tool="Download"] button');return b&&!b.disabled?b:null;},'Download unavailable');
      const old=document.querySelector('.download-retry-link')?.href;download.click();
      const url=await wait(()=>{const a=document.querySelector('.download-retry-link');return a?.download===name+'-editor-delete-source-objects.pdf'&&a.href!==old?a.href:null;},'Deletion output unavailable');
      await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('Verified object-edited copy saved'),'Audited edited copy save not confirmed');
      const bytes=new Uint8Array(await (await fetch(url)).arrayBuffer());let binary='';
      for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
      return btoa(binary);
    }.toString()+')('+JSON.stringify({name:item.name,target:item.target,pages:item.pages})+')',180000);
    const output=save(item.name+'-editor-delete-result.pdf');await fs.writeFile(output,Buffer.from(result,'base64'));
    assert.equal(JSON.parse(execFileSync(nativeExe,['info',output],{encoding:'utf8'})).pageCount,item.pages);
    assert.ok(!execFileSync(nativeExe,['text',output,'0'],{encoding:'utf8'}).includes(item.target),item.name+' source token remains searchable');
    assert.ok(execFileSync(nativeExe,['text',output,String(item.retainedPage)],{encoding:'utf8'}).includes(item.retained),item.name+' neighboring token lost');
    assert.deepEqual(await fs.readFile(input),inputBytes);
    if(item.pages===2){
      const before=save('editor-delete-before.ppm'),after=save('editor-delete-after.ppm');
      execFileSync(nativeExe,['render',input,'1',before]);execFileSync(nativeExe,['render',output,'1',after]);
      assert.deepEqual(await fs.readFile(before),await fs.readFile(after));
    }
    console.log(item.name+' Full Editor actual unique original-text deletion, export and source/neighbor preservation passed.');
  }


  // The Edit ribbon launches individual object editing with the current PDF
  // already loaded. Exercise the actual renderer, IPC, and native engine.
  const graphicSource=save('remove-object-ribbon-source.pdf');
  makeTwoPagePdf(graphicSource,true);
  const graphicOriginal=await fs.readFile(graphicSource);
  await setBrowserFile(page.webSocketDebuggerUrl,'input[type="file"][accept="application/pdf,.pdf"]:not([multiple])',graphicSource);
  const startHit=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(check,label)=>{for(let i=0;i<600;i++){const v=check();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-1300));};
    await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('remove-object-ribbon-source.pdf · 2 pages.'),'Graphic source not ready');
    await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Edit'),'Edit tab unavailable').then(b=>b.click());
    await wait(()=>{const b=document.querySelector('[data-tool="Remove Object"] button');return b&&!b.disabled?b:null;},'Remove Object unavailable').then(b=>b.click());
    const hit=await wait(()=>document.querySelector('.inline-object-hit[aria-label^="Select Image / logo"]:not([disabled])'),'Inline native image hit missing');
    if(document.querySelector('dialog[open]'))throw Error('Unexpected separate object dialog');
    if(!hit.closest('.pdf-page-stage,.continuous-page-stage'))throw Error('Object not on existing editor page');
    hit.scrollIntoView({block:'center',inline:'nearest'});
    const r=hit.getBoundingClientRect();
    window.__originalObjectConfirm=window.confirm;window.confirm=()=>true;
    return {x:r.x+r.width/2,y:r.y+r.height/2,left:hit.style.left,top:hit.style.top};
  }.toString()+')()',180000);
  await dispatchMouseSequence(page.webSocketDebuggerUrl,[{type:'mousePressed',x:startHit.x,y:startHit.y},{type:'mouseMoved',x:startHit.x+24,y:startHit.y-18,buttons:1},{type:'mouseReleased',x:startHit.x+24,y:startHit.y-18}]);
  const graphicResult=await evaluate(page.webSocketDebuggerUrl,'('+async function(start){
    const wait=async(check,label)=>{for(let i=0;i<600;i++){const v=check();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-1300));};
    const hit=()=>document.querySelector('.inline-object-hit[aria-label^="Select Image / logo"]:not([disabled])');
    const oldClick=HTMLAnchorElement.prototype.click;
    let captured='';
    try{
      await wait(()=>hit()&&hit().style.left!==start.left&&document.querySelector('[data-tool="Undo"] button:not([disabled])'),'Inline move not committed');
      document.querySelector('[data-tool="Undo"] button').click();
      await wait(()=>hit()&&hit().style.left===start.left&&document.querySelector('[data-tool="Redo"] button:not([disabled])'),'Object undo failed');
      document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'y',ctrlKey:true,bubbles:true,cancelable:true}));
      await wait(()=>hit()&&hit().style.left!==start.left,'Object Ctrl+Y redo failed');
      hit().click();
      await wait(()=>[...document.querySelectorAll('.inline-object-layer button')].find(b=>b.textContent==='Copy'&&!b.disabled),'Object copy control missing').then(b=>b.click());
      await wait(()=>[...document.querySelectorAll('.inline-object-layer button')].find(b=>b.textContent==='Paste'&&!b.disabled),'Object paste control missing').then(b=>b.click());
      const list=()=>[...document.querySelectorAll('.inline-object-hit[aria-label^="Select Image / logo"]:not([disabled])')];
      await wait(()=>list().length===2,'Embedded image copy not committed');
      list()[1].click();
      await wait(()=>document.querySelector('button[aria-label="Delete selected PDF object"]:not([disabled])'),'Copied graphic delete control missing').then(b=>b.click());
      await wait(()=>list().length===1,'Copied embedded graphic deletion not committed');
      hit().click();
      await wait(()=>document.querySelector('button[aria-label="Delete selected PDF object"]:not([disabled])'),'Inline deletion control missing');
      hit().blur();document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}));
      await wait(()=>!hit()&&document.querySelector('.inline-object-layer[aria-busy="false"]')&&document.querySelector('[data-tool="Download"] button:not([disabled])'),'Inline object deletion did not finish');
      if(document.querySelector('dialog[open]'))throw Error('Unexpected modal after object deletion');
      if(document.querySelector('input[aria-label="Go to page"]').value!=='1')throw Error('Object edit changed page');
      HTMLAnchorElement.prototype.click=function(){if(this.download==='remove-object-ribbon-source-objects.pdf'){captured=this.href;return;}return oldClick.call(this);};
      document.querySelector('[data-tool="Download"] button').click();
      await wait(()=>captured,'Object copy download was not produced');
      const bytes=new Uint8Array(await (await fetch(captured)).arrayBuffer());let binary='';
      for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
      return btoa(binary);
    }finally{window.confirm=window.__originalObjectConfirm;delete window.__originalObjectConfirm;HTMLAnchorElement.prototype.click=oldClick;}
  }.toString()+')('+JSON.stringify(startHit)+')',180000);
  const graphicOutput=save('remove-object-ribbon-result.pdf');
  await fs.writeFile(graphicOutput,Buffer.from(graphicResult,'base64'));
  assert.equal(JSON.parse(execFileSync(nativeExe,['list-graphic-objects',graphicOutput,'0'],{encoding:'utf8'})).objects.length,0);
  for(const i of [0,1]){
    const before=save('object-ribbon-before-'+i+'.ppm'),after=save('object-ribbon-after-'+i+'.ppm');
    execFileSync(nativeExe,['render',fixture,String(i),before]);execFileSync(nativeExe,['render',graphicOutput,String(i),after]);
    assert.deepEqual(await fs.readFile(before),await fs.readFile(after));
  }
  assert.deepEqual(await fs.readFile(graphicSource),graphicOriginal);
  console.log('Edit > Remove Object stayed in the existing page: drag, undo, redo, embedded graphic copy/paste, keyboard delete and separate download preserved both underlying pages.');

  // Screenshot regression: a partially clipped independent graphic overlaps
  // native header text and sits immediately above an existing vector rule.
  const clippedSource=save('clipped-signature-source.pdf'),clippedBaseline=save('clipped-signature-baseline.pdf');
  makeTwoPagePdf(clippedSource,'clipped');makeTwoPagePdf(clippedBaseline,'clipped-baseline');
  const clippedOriginal=await fs.readFile(clippedSource);
  await setBrowserFile(page.webSocketDebuggerUrl,'input[type="file"][accept="application/pdf,.pdf"]:not([multiple])',clippedSource);
  const clippedResult=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(check,label)=>{for(let i=0;i<600;i++){const v=check();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-1300));};
    await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('clipped-signature-source.pdf · 2 pages.'),'Clipped source not ready');
    await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Edit'),'Edit tab unavailable').then(b=>b.click());
    await wait(()=>document.querySelector('[data-tool="Remove Object"] button:not([disabled])'),'Remove Object unavailable').then(b=>{if(b.getAttribute('aria-pressed')!=='true')b.click();});
    const button=await wait(()=>document.querySelector('.inline-object-hit[aria-label^="Select Image / logo"]:not([disabled])'),'Clipped signature selection unavailable');
    if(!button.title.includes('Delete to remove'))throw Error('Clipped object was not classified as a safe delete-only invocation');
    button.click();
    await wait(()=>document.querySelector('button[aria-label="Delete selected PDF object"]:not([disabled])'),'Not selected');
    // Typing into a real field must not delete a selected PDF object.
    const input=document.createElement('input');document.body.appendChild(input);input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}));
    await new Promise(r=>setTimeout(r,200));
    if(!document.querySelector('.inline-object-hit[aria-pressed="true"]'))throw Error('Typing Delete removed sign');
    input.remove();
    button.blur();
    document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}));
    await wait(()=>!document.querySelector('.inline-object-hit')&&document.querySelector('.inline-object-layer[aria-busy="false"]'),'Keyboard delete did not commit or graphic remained selectable');
    const old=document.querySelector('.download-retry-link')?.href;
    await wait(()=>document.querySelector('[data-tool="Download"] button:not([disabled])'),'Download unavailable').then(b=>b.click());
    const url=await wait(()=>{const a=document.querySelector('.download-retry-link');return a?.download==='clipped-signature-source-objects.pdf'&&a.href!==old?a.href:null;},'Clipped signature output missing');
    const bytes=new Uint8Array(await (await fetch(url)).arrayBuffer());let binary='';
    for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(binary);
  }.toString()+')()',180000);
  const clippedOutput=save('clipped-signature-result.pdf');await fs.writeFile(clippedOutput,Buffer.from(clippedResult,'base64'));
  assert.deepEqual(await fs.readFile(clippedSource),clippedOriginal);
  assert.equal(JSON.parse(execFileSync(nativeExe,['list-graphic-objects',clippedOutput,'0'],{encoding:'utf8'})).objects.length,0);
  for(const i of [0,1]){
    const before=save('clipped-expected-'+i+'.ppm'),after=save('clipped-actual-'+i+'.ppm');
    execFileSync(nativeExe,['render',clippedBaseline,String(i),before]);execFileSync(nativeExe,['render',clippedOutput,String(i),after]);
    assert.deepEqual(await fs.readFile(before),await fs.readFile(after),'Clipped signature removal changed underlying text, rules or the untouched page');
  }
  console.log('Clipped signature object keyboard Delete with focus outside selection, input protection, reopened object absence, exact native pixel reference and original preservation passed.');

  await setBrowserFile(page.webSocketDebuggerUrl,'input[type="file"][accept="application/pdf,.pdf"]:not([multiple])',scanPdf);
  const fullEditorResult=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const delay=()=>new Promise(r=>setTimeout(r,100));
    const wait=async(check,label)=>{for(let i=0;i<1200;i++){
      const result=check();if(result)return result;
      const status=document.querySelector('.studio-statusbar')?.textContent||'';
      if(/OCR failed:/i.test(status))throw new Error(status);
      await delay();
    }throw new Error(label+': '+document.body.innerText.slice(-900));};
    await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('scanned-image-only.pdf · 1 pages.'),'Full editor did not finish opening the expected source');
    const tab=await wait(()=>{const b=[...document.querySelectorAll('.side-tab')].find(b=>b.textContent.trim()==='OCR');return b&&!b.disabled?b:null;},'Full editor PDF open failed');
    tab.click();
    const select=await wait(()=>document.querySelector('.ocr-panel select'),'Full editor OCR panel missing');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'eng');
    select.dispatchEvent(new Event('change',{bubbles:true}));
    const run=await wait(()=>{const b=document.querySelector('.ocr-run-button');return b&&!b.disabled?b:null;},'Full editor OCR action unavailable');
    run.click();
    const completed=await wait(()=>{const status=document.querySelector('.studio-statusbar')?.textContent||'';return /OCR complete: 1 pages recognized\. [1-9]\d* words grouped into editable line regions/.test(status)?status:null;},'Full editor OCR failed to create editable line regions');
    const comparisonReady=()=>{const canvas=document.querySelector('.ocr-original-pane canvas');if(!canvas||canvas.width<10||canvas.height<10||getComputedStyle(canvas).display==='none')return false;const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let dark=0;for(let i=0;i<data.length;i+=4){if(data[i+3]>0&&data[i]<80&&data[i+1]<80&&data[i+2]<80)dark++;}return dark>20;};
    await wait(comparisonReady,'Original scan comparison did not render real text pixels');
    const close=[...document.querySelectorAll('.ocr-original-pane button')].find(b=>b.textContent.trim()==='Close comparison');
    if(!close)throw new Error('Close comparison button unavailable');close.click();
    await wait(()=>!document.querySelector('.ocr-original-pane'),'Original comparison did not close');
    const reopen=[...document.querySelectorAll('.ocr-panel button')].find(b=>b.textContent.trim()==='Compare original scan');
    if(!reopen||reopen.disabled)throw new Error('Reopen comparison unavailable');reopen.click();
    await wait(comparisonReady,'Original comparison failed to reopen');
    const search=[...document.querySelectorAll('.side-tab')].find(b=>b.textContent.trim()==='Search');
    if(!search||search.disabled)throw new Error('Full editor search panel missing');search.click();
    return await wait(()=>{const panel=document.querySelector('.search-panel');return /PAGE\s+ONE/i.test(panel?.textContent||'')?{completed,recognized:panel.textContent}:null;},'Full editor OCR index missing scanned text');
  }.toString()+')()',180000);
  assert.match(fullEditorResult.recognized,/PAGE\s+ONE/i);
  console.log('Full editor scanned-image OCR and editable line/search index passed.');
  // Edit the recognized line through the actual UI, commit it, and reopen
  // the downloaded PDF using the independent native parser and renderer.
  const scanBeforeEdit=await fs.readFile(scanPdf);
  const editedScanBytes=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(check,label)=>{for(let i=0;i<600;i++){const v=check();if(v)return v;const status=document.querySelector('.studio-statusbar')?.textContent||'';if(/OCR failed:|PDF export failed/i.test(status))throw Error(status);await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-900));};
    const close=[...document.querySelectorAll('.ocr-original-pane button')].find(b=>b.textContent.trim()==='Close comparison');
    if(close)close.click();
    const hit=await wait(()=>[...document.querySelectorAll('.source-text-hit')].find(el=>/Original text:\s*PAGE\s+ONE\b/i.test(el.title)&&el.getBoundingClientRect().width>0),'Recognized editable line not available');
    hit.click();
    const area=await wait(()=>document.querySelector('.pdf-annotation textarea'),'OCR text editor did not open');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,'EDIT TEST');
    area.dispatchEvent(new Event('input',{bubbles:true}));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const done=await wait(()=>area.closest('.pdf-annotation')?.querySelector('.text-edit-done'),'OCR edit Done button unavailable');
    done.click();
    await wait(()=>!document.querySelector('.pdf-annotation textarea')&&[...document.querySelectorAll('.committed-text')].some(el=>el.textContent==='EDIT TEST'),'OCR replacement not committed in editor');
    const convert=[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Convert');
    if(!convert)throw Error('Convert tab unavailable');convert.click();
    const download=await wait(()=>{const b=document.querySelector('[data-tool="Download"] button');return b&&!b.disabled?b:null;},'Edited scan download unavailable');
    download.click();
    const url=await wait(()=>{const a=document.querySelector('.download-retry-link');return a?.download==='scanned-image-only-edited.pdf'?a.href:null;},'Edited scan export did not publish output');
    const bytes=new Uint8Array(await (await fetch(url)).arrayBuffer());
    if(bytes.length<100||bytes.length>25*1024*1024)throw Error('Unexpected edited scan PDF size');
    let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(binary);
  }.toString()+')()',180000);
  const editedScan=save('actual-edited-scan.pdf');
  await fs.writeFile(editedScan,Buffer.from(editedScanBytes,'base64'));
  assert.equal(JSON.parse(execFileSync(nativeExe,['info',editedScan],{encoding:'utf8'})).pageCount,1);
  const editedScanText=execFileSync(nativeExe,['text',editedScan,'0'],{encoding:'utf8'});
  assert.match(editedScanText,/EDIT\s+TEST/);
  assert.doesNotMatch(editedScanText,/\bPAGE\s+ONE\b/i,'Obsolete OCR text must not remain searchable');
  const originalRendered=save('edit-scan-original.ppm'),editedRendered=save('edit-scan-result.ppm');
  execFileSync(nativeExe,['render',scanPdf,'0',originalRendered]);
  execFileSync(nativeExe,['render',editedScan,'0',editedRendered]);
  assert.notDeepEqual(await fs.readFile(editedRendered),await fs.readFile(originalRendered),'Edited scan must visibly change');
  assert.deepEqual(await fs.readFile(scanPdf),scanBeforeEdit,'Original image-only PDF must remain unchanged');
  console.log('Full editor actual scanned text replacement, searchable export and original preservation passed.');

  // Actual Full Editor selected-page OCR: two independent batches must
  // accumulate rather than erase earlier recognized pages.
  await setBrowserFile(page.webSocketDebuggerUrl,'input[type="file"][accept="application/pdf,.pdf"]:not([multiple])',batchScan);
  const selectedBatchBytes=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(check,label)=>{for(let i=0;i<900;i++){const v=check();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-900));};
    const status=()=>document.querySelector('.studio-statusbar')?.textContent||'';
    await wait(()=>status().includes('two-page-image-only.pdf · 2 pages.'),'Selected OCR source not ready');
    const tab=await wait(()=>[...document.querySelectorAll('.side-tab')].find(b=>b.textContent.trim()==='OCR'&&!b.disabled),'OCR tab unavailable');tab.click();
    const input=await wait(()=>document.querySelector('[aria-label="Full editor OCR page range"]'),'Selected OCR range missing');
    const lang=document.querySelector('.ocr-panel select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(lang,'eng');lang.dispatchEvent(new Event('change',{bubbles:true}));
    const setRange=async(value)=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const run=await wait(()=>{const b=document.querySelector('.ocr-run-button');return b&&!b.disabled?b:null;},'OCR run unavailable');
      run.click();
    };
    await setRange('1-3');
    await wait(()=>status().includes('OCR page range must be between 1 and 2.'),'Invalid range did not reject');
    await setRange('1');
    await wait(()=>status().includes('OCR complete: 1 pages recognized.')&&status().includes('Selected pages 1–1 processed'),'First OCR batch not complete');
    const layout=await wait(()=>document.querySelector('[aria-label="Full editor OCR page layout"]'),'OCR layout selector missing');
    if(layout.value!=='11')throw Error('Default sparse OCR layout changed');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(layout,'6');
    layout.dispatchEvent(new Event('change',{bubbles:true}));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    if(layout.value!=='6')throw Error('Single-block OCR mode not selected');
    await setRange('2');
    await wait(()=>status().includes('OCR complete: 1 pages recognized.')&&status().includes('Selected pages 2–2 processed'),'Second OCR batch not complete');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(layout,'11');
    layout.dispatchEvent(new Event('change',{bubbles:true}));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const convert=await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Convert'),'Convert tab unavailable');convert.click();
    const download=await wait(()=>{const b=document.querySelector('[data-tool="Download"] button');return b&&!b.disabled?b:null;},'Batch download unavailable');
    const prior=document.querySelector('.download-retry-link')?.href;download.click();
    const url=await wait(()=>{const a=document.querySelector('.download-retry-link');return a?.download==='two-page-image-only-edited.pdf'&&a.href!==prior?a.href:null;},'Batch export unavailable');
    const bytes=new Uint8Array(await(await fetch(url)).arrayBuffer());
    let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(binary);
  }.toString()+')()',240000);
  const selectedBatchOutput=save('full-editor-selected-batches.pdf');
  await fs.writeFile(selectedBatchOutput,Buffer.from(selectedBatchBytes,'base64'));
  assert.equal(JSON.parse(execFileSync(nativeExe,['info',selectedBatchOutput],{encoding:'utf8'})).pageCount,2);
  for(const [index,expected] of [[0,/PAGE\s+ONE/i],[1,/PAGE\s+TWO/i]]){
    assert.match(execFileSync(nativeExe,['text',selectedBatchOutput,String(index)],{encoding:'utf8'}),expected);
    const before=save('selected-batch-before-'+index+'.ppm'),after=save('selected-batch-after-'+index+'.ppm');
    execFileSync(nativeExe,['render',batchScan,String(index),before]);execFileSync(nativeExe,['render',selectedBatchOutput,String(index),after]);
    assert.deepEqual(await fs.readFile(after),await fs.readFile(before),'Selected OCR batch changed scan pixels');
  }
  assert.deepEqual(await fs.readFile(batchScan),batchSourceBefore);
  console.log('Actual Full Editor selected sparse/single-block OCR batches retain both pages, reject invalid ranges and preserve source pixels.');

  // Automatic page layout must handle actual image-only columns, not merely
  // pass a line grouping helper. Use distinct tokens in separate columns.
  const columnReference=[['ALPHA PUMP','BRAVO VALVE','CHARLIE MOTOR','DELTA SENSOR'],['OMEGA TANK','SIGMA FILTER','GAMMA FLOW','KAPPA LEVEL']];
  const columnRaster=await evaluate(page.webSocketDebuggerUrl,'('+async function(columns){
    await document.fonts.ready;
    const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=800;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,1200,800);
    ctx.fillStyle='#000000';ctx.font='48px Arial, sans-serif';ctx.textBaseline='alphabetic';
    for(let c=0;c<columns.length;c++)for(let r=0;r<columns[c].length;r++)ctx.fillText(columns[c][r],c?680:40,130+r*130);
    const rgba=ctx.getImageData(0,0,1200,800).data,rgb=new Uint8Array(1200*800*3);
    for(let a=0,b=0;a<rgba.length;a+=4){rgb[b++]=rgba[a];rgb[b++]=rgba[a+1];rgb[b++]=rgba[a+2];}
    let binary='';for(let i=0;i<rgb.length;i+=16384)binary+=String.fromCharCode(...rgb.subarray(i,i+16384));
    return btoa(binary);
  }.toString()+')('+JSON.stringify(columnReference)+')',30000);
  const columnScan=save('automatic-column-scan.pdf');
  makeScannedPdf(Buffer.concat([Buffer.from('P6\n1200 800\n255\n','ascii'),Buffer.from(columnRaster,'base64')]),columnScan);
  const columnOriginal=await fs.readFile(columnScan);
  assert.equal(execFileSync(nativeExe,['text',columnScan,'0'],{encoding:'utf8'}).trim(),'','Column fixture must be image-only');
  await setBrowserFile(page.webSocketDebuggerUrl,'input[type="file"][accept="application/pdf,.pdf"]:not([multiple])',columnScan);
  const columnResult=await evaluate(page.webSocketDebuggerUrl,'('+async function(columns){
    const wait=async(check,label)=>{for(let i=0;i<900;i++){const v=check();if(v)return v;const status=document.querySelector('.studio-statusbar')?.textContent||'';if(/OCR failed:/i.test(status))throw Error(status);await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-900));};
    const status=()=>document.querySelector('.studio-statusbar')?.textContent||'';
    await wait(()=>status().includes('automatic-column-scan.pdf · 1 pages.'),'Column scan not ready');
    const tab=await wait(()=>[...document.querySelectorAll('.side-tab')].find(b=>b.textContent.trim()==='OCR'&&!b.disabled),'OCR tab unavailable');tab.click();
    const setSelect=(element,value)=>{Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(element,value);element.dispatchEvent(new Event('change',{bubbles:true}));};
    setSelect(await wait(()=>document.querySelector('.ocr-panel select'),'Language missing'),'eng');
    const layout=await wait(()=>document.querySelector('[aria-label="Full editor OCR page layout"]'),'Layout selector missing');
    setSelect(layout,'3');
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    if(layout.value!=='3')throw Error('Automatic layout not selected');
    const run=await wait(()=>{const b=document.querySelector('.ocr-run-button');return b&&!b.disabled?b:null;},'OCR run unavailable');run.click();
    await wait(()=>/OCR complete: 1 pages recognized\. [1-9]\d* words/.test(status()),'Column OCR failed');
    const close=await wait(()=>[...document.querySelectorAll('.ocr-original-pane button')].find(b=>b.textContent.trim()==='Close comparison'),'Comparison close unavailable');
    close.click();
    const hits=await wait(()=>{
      const values=[...document.querySelectorAll('.source-text-hit')].map(el=>({text:el.textContent.trim().toUpperCase(),x:parseFloat(el.style.left)/100,w:parseFloat(el.style.width)/100})).filter(v=>v.text&&Number.isFinite(v.x)&&Number.isFinite(v.w));
      return values.some(v=>v.text.includes('ALPHA'))&&values.some(v=>v.text.includes('OMEGA'))?values:null;
    },'Column OCR geometry unavailable');
    for(let c=0;c<columns.length;c++){
      const other=columns[1-c].map(line=>line.split(' ')[0]);
      for(const line of columns[c]){
        const token=line.split(' ')[0],hit=hits.find(v=>v.text.includes(token));
        if(!hit)throw Error('Missing positioned token '+token);
        if(c===0?(hit.x>=.50||hit.x+hit.w>.56):hit.x<.50)throw Error('Wrong column position '+JSON.stringify(hit));
        if(other.some(t=>hit.text.includes(t)))throw Error('Cross-column merged region '+hit.text);
      }
    }
    setSelect(layout,'11');await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const convert=await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Convert'),'Convert unavailable');convert.click();
    const download=await wait(()=>{const b=document.querySelector('[data-tool="Download"] button');return b&&!b.disabled?b:null;},'Download unavailable');
    const prior=document.querySelector('.download-retry-link')?.href;download.click();
    const url=await wait(()=>{const a=document.querySelector('.download-retry-link');return a?.download==='automatic-column-scan-edited.pdf'&&a.href!==prior?a.href:null;},'Column export unavailable');
    const bytes=new Uint8Array(await(await fetch(url)).arrayBuffer());let binary='';
    for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return {encoded:btoa(binary),hits};
  }.toString()+')('+JSON.stringify(columnReference)+')',240000);
  const columnOutput=save('automatic-column-searchable.pdf');
  await fs.writeFile(columnOutput,Buffer.from(columnResult.encoded,'base64'));
  assert.equal(JSON.parse(execFileSync(nativeExe,['info',columnOutput],{encoding:'utf8'})).pageCount,1);
  const columnText=execFileSync(nativeExe,['text',columnOutput,'0'],{encoding:'utf8'}).toUpperCase().replace(/\s+/g,' ');
  const expectedTokens=columnReference.flat().flatMap(line=>line.split(' '));
  for(const token of expectedTokens)assert.ok(columnText.includes(token),'Searchable column export missing '+token+': '+columnText);
  const columnBefore=save('column-before.ppm'),columnAfter=save('column-after.ppm');
  execFileSync(nativeExe,['render',columnScan,'0',columnBefore]);execFileSync(nativeExe,['render',columnOutput,'0',columnAfter]);
  assert.deepEqual(await fs.readFile(columnBefore),await fs.readFile(columnAfter),'Searchable column OCR changed source artwork');
  assert.deepEqual(await fs.readFile(columnScan),columnOriginal,'Column OCR modified the original PDF');
  console.log('Actual automatic-layout image-only OCR: all '+expectedTokens.length+' reference tokens searchable, separate positioned columns and original pixels preserved.');


  // Actual multilingual searchable export with no user-selected fonts.
  // Visible edits later in this test still load locally installed Unicode fonts.
  // Independently reopen searchable output and compare text and page pixels.
  for(const {language,expected,scanned} of scriptScans){
    const sourceBefore=await fs.readFile(scanned);
    const fontDir=process.env.PROPDF_INDIC_TEST_FONT_DIR;
    assert.ok(fontDir,'Set PROPDF_INDIC_TEST_FONT_DIR to the pinned static Noto test fonts.');
    const localFont=path.join(fontDir,language==='hin'?'NotoSansDevanagari-Regular.ttf':'NotoSansGujarati-Regular.ttf');
    await fs.access(localFont);
    await setBrowserFile(page.webSocketDebuggerUrl,'input[type="file"][accept="application/pdf,.pdf"]:not([multiple])',scanned);
    await evaluate(page.webSocketDebuggerUrl,'('+async function(language){
      const wait=async(check,label)=>{for(let i=0;i<600;i++){const result=check();if(result)return result;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-700));};
      await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes(language+'-image-only.pdf · 1 pages.'),'Indic Full Editor source not ready');
      const tab=await wait(()=>[...document.querySelectorAll('.side-tab')].find(b=>b.textContent.trim()==='OCR'&&!b.disabled),'OCR tab unavailable');
      tab.click();
      await wait(()=>document.querySelector('.ocr-panel input[accept=".ttf,.otf"]'),'OCR font picker unavailable');
      const clear=[...document.querySelectorAll('.ocr-panel button')].find(b=>b.textContent.trim()==='Clear OCR fonts');
      if(clear)clear.click();
      await wait(()=>!Array.from(document.querySelectorAll('.ocr-panel button')).some(b=>b.textContent.trim()==='Clear OCR fonts'),'User-selected OCR fonts were not cleared');
      return true;
    }.toString()+')('+JSON.stringify(language)+')',90000);
    const exported=await evaluate(page.webSocketDebuggerUrl,'('+async function(language){
      const wait=async(check,label)=>{for(let i=0;i<1200;i++){const result=check();if(result)return result;const status=document.querySelector('.studio-statusbar')?.textContent||'';if(/OCR failed:|requires a local Unicode TTF|PDF export failed|regeneratorRuntime is not defined/i.test(status))throw Error(status);await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-900));};
      if(typeof globalThis.regeneratorRuntime?.wrap!=='function')throw Error('Offline fontkit generator runtime is missing');
      if(Array.from(document.querySelectorAll('.ocr-panel button')).some(b=>b.textContent.trim()==='Clear OCR fonts'))throw Error('Searchable-only export must run without selected fonts');
      const select=document.querySelector('.ocr-panel select');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,language);select.dispatchEvent(new Event('change',{bubbles:true}));
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const run=await wait(()=>{const b=document.querySelector('.ocr-run-button');return b&&!b.disabled?b:null;},'Indic OCR unavailable');
      run.click();
      await wait(()=>/OCR complete: 1 pages recognized\. [1-9]\d* words grouped/.test(document.querySelector('.studio-statusbar')?.textContent||''),'Indic Full Editor OCR did not complete');
      const convert=[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Convert');
      if(!convert)throw Error('Convert tab unavailable');convert.click();
      const download=await wait(()=>{const b=document.querySelector('[data-tool="Download"] button');return b&&!b.disabled?b:null;},'PDF download unavailable');
      download.click();
      const url=await wait(()=>{const a=document.querySelector('.download-retry-link');return a?.download===language+'-image-only-edited.pdf'?a.href:null;},'Indic PDF export did not publish output');
      const bytes=new Uint8Array(await (await fetch(url)).arrayBuffer());
      if(bytes.length<100||bytes.length>25*1024*1024)throw Error('Unexpected Indic export size');
      let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
      return btoa(binary);
    }.toString()+')('+JSON.stringify(language)+')',180000);
    const output=save(language+'-searchable-full-editor.pdf');
    await fs.writeFile(output,Buffer.from(exported,'base64'));
    assert.equal(JSON.parse(execFileSync(nativeExe,['info',output],{encoding:'utf8'})).pageCount,1);
    const extracted=execFileSync(nativeExe,['text',output,'0'],{encoding:'utf8'}).normalize('NFC');
    assert.ok(extracted.includes(expected.normalize('NFC')),language+' exported searchable text mismatch: '+extracted);
    const before=save(language+'-export-before.ppm'),after=save(language+'-export-after.ppm');
    execFileSync(nativeExe,['render',scanned,'0',before]);execFileSync(nativeExe,['render',output,'0',after]);
    assert.deepEqual(await fs.readFile(after),await fs.readFile(before),language+' searchable export changed scan pixels');
    assert.deepEqual(await fs.readFile(scanned),sourceBefore,language+' source scan changed');
    console.log('Actual '+language+' full editor Unicode searchable export and scan pixel preservation passed.');
    // Download commits the searchable PDF as the next source and clears OCR
    // regions. Reopen a distinct byte-identical image-only source for the
    // actual OCR replacement test, not the newly exported native text layer.
    const editSource=save(language+'-edit-image-only.pdf');
    await fs.copyFile(scanned,editSource);
    assert.equal(execFileSync(nativeExe,['text',editSource,'0'],{encoding:'utf8'}).trim(),'');
    await setBrowserFile(page.webSocketDebuggerUrl,'input[type="file"][accept="application/pdf,.pdf"]:not([multiple])',editSource);
    await evaluate(page.webSocketDebuggerUrl,'('+async function(language){
      const wait=async(check,label)=>{for(let i=0;i<600;i++){const v=check();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label);};
      await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes(language+'-edit-image-only.pdf · 1 pages.'),'Fresh image-only source not ready');
      const tab=await wait(()=>[...document.querySelectorAll('.side-tab')].find(b=>b.textContent.trim()==='OCR'&&!b.disabled),'Fresh OCR tab unavailable');
      tab.click();
      await wait(()=>document.querySelector('.ocr-panel input[accept=".ttf,.otf"]'),'Fresh OCR font picker unavailable');
      return true;
    }.toString()+')('+JSON.stringify(language)+')',90000);
    await setBrowserFile(page.webSocketDebuggerUrl,'.ocr-panel input[accept=".ttf,.otf"]',localFont);
    await evaluate(page.webSocketDebuggerUrl,'('+async function(language){
      const wait=async(check,label)=>{for(let i=0;i<1200;i++){const v=check();if(v)return v;const status=document.querySelector('.studio-statusbar')?.textContent||'';if(/OCR failed:/i.test(status))throw Error(status);await new Promise(r=>setTimeout(r,100));}throw Error(label);};
      await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('Loaded 1 local OCR export font(s).'),'Fresh OCR font not loaded');
      const select=document.querySelector('.ocr-panel select');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,language);
      select.dispatchEvent(new Event('change',{bubbles:true}));
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const run=await wait(()=>{const b=document.querySelector('.ocr-run-button');return b&&!b.disabled?b:null;},'Fresh OCR action unavailable');
      run.click();
      await wait(()=>/OCR complete: 1 pages recognized\. [1-9]\d* words grouped/.test(document.querySelector('.studio-statusbar')?.textContent||''),'Fresh OCR regions unavailable');
      return true;
    }.toString()+')('+JSON.stringify(language)+')',180000);
    const replacementText=language==='hin'?'नई सूचना':'નવી માહિતી';
    const editedBytes=await evaluate(page.webSocketDebuggerUrl,'('+async function({language,expected,replacementText}){
      const wait=async(check,label)=>{for(let i=0;i<600;i++){const v=check();if(v)return v;const status=document.querySelector('.studio-statusbar')?.textContent||'';if(/OCR failed:|PDF export failed|requires a local Unicode TTF|WinAnsi cannot encode|cannot encode/i.test(status))throw Error(status);await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-900));};
      const close=[...document.querySelectorAll('.ocr-original-pane button')].find(b=>b.textContent.trim()==='Close comparison');
      if(close)close.click();
      const hit=await wait(()=>[...document.querySelectorAll('.source-text-hit')].find(el=>el.title.startsWith('Original text:')&&el.title.includes('OCR – font not embedded in scan')&&el.title.normalize('NFC').includes(expected.normalize('NFC'))&&el.getBoundingClientRect().width>0),'Indic recognized line unavailable');
      hit.click();
      const area=await wait(()=>document.querySelector('.pdf-annotation textarea'),'Indic OCR editor unavailable');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,replacementText);
      area.dispatchEvent(new Event('input',{bubbles:true}));
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const done=await wait(()=>area.closest('.pdf-annotation')?.querySelector('.text-edit-done'),'Indic edit Done unavailable');
      done.click();
      await wait(()=>!document.querySelector('.pdf-annotation textarea')&&[...document.querySelectorAll('.committed-text')].some(el=>el.textContent===replacementText),'Indic replacement not committed');
      const convert=[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Convert');
      if(!convert)throw Error('Convert tab unavailable');convert.click();
      const download=await wait(()=>{const b=document.querySelector('[data-tool="Download"] button');return b&&!b.disabled?b:null;},'Indic edited download unavailable');
      const previousUrl=document.querySelector('.download-retry-link')?.href;
      download.click();
      const url=await wait(()=>{const a=document.querySelector('.download-retry-link');return a?.download===language+'-edit-image-only-edited.pdf'&&a.href!==previousUrl?a.href:null;},'Fresh Indic edited export unavailable');
      const bytes=new Uint8Array(await (await fetch(url)).arrayBuffer());
      if(bytes.length<100||bytes.length>25*1024*1024)throw Error('Unexpected Indic edited export size');
      let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
      return btoa(binary);
    }.toString()+')('+JSON.stringify({language,expected,replacementText})+')',180000);
    const editedOutput=save(language+'-actual-edited-full-editor.pdf');
    await fs.writeFile(editedOutput,Buffer.from(editedBytes,'base64'));
    assert.equal(JSON.parse(execFileSync(nativeExe,['info',editedOutput],{encoding:'utf8'})).pageCount,1);
    const editedText=execFileSync(nativeExe,['text',editedOutput,'0'],{encoding:'utf8'}).normalize('NFC');
    assert.ok(editedText.includes(replacementText.normalize('NFC')),language+' edited logical Unicode mismatch: '+editedText);
    const expectedWord=expected.normalize('NFC');
    assert.ok(editedText.split(expectedWord).length<extracted.split(expectedWord).length,language+' obsolete OCR word remains searchable');
    const editedPixels=save(language+'-edited-pixels.ppm');
    execFileSync(nativeExe,['render',editedOutput,'0',editedPixels]);
    assert.notDeepEqual(await fs.readFile(editedPixels),await fs.readFile(before),language+' edit did not visibly change scan');
    assert.deepEqual(await fs.readFile(scanned),sourceBefore,language+' edited export changed original source');
    assert.deepEqual(await fs.readFile(editSource),sourceBefore,language+' edit source changed');
    console.log('Actual '+language+' visible OCR edit, Unicode round-trip and source preservation passed.');

    // Reproduce the originally failing path separately: reopen the searchable
    // output (native text hits, no OCR regions), then edit with a Unicode font.
    // Full Editor native-text fallback is visual masking, not secure removal.
    const searchableBefore=await fs.readFile(output);
    await setBrowserFile(page.webSocketDebuggerUrl,'input[type="file"][accept="application/pdf,.pdf"]:not([multiple])',output);
    await evaluate(page.webSocketDebuggerUrl,'('+async function({language,expected}){
      const wait=async(check,label)=>{for(let i=0;i<600;i++){const v=check();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-900));};
      await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes(language+'-searchable-full-editor.pdf · 1 pages.'),'Reopened searchable source not ready');
      const search=await wait(()=>[...document.querySelectorAll('.side-tab')].find(b=>b.textContent.trim()==='Search'&&!b.disabled),'Reopened search tab unavailable');
      search.click();
      const input=await wait(()=>document.querySelector('.search-panel input'),'Search input unavailable');
      const find=await wait(()=>document.querySelector('.search-inline button'),'Find button unavailable');
      const query=async(value)=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
        input.dispatchEvent(new Event('input',{bubbles:true}));
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        await wait(()=>!find.disabled,'Search is busy');find.click();
        return await wait(()=>{const status=document.querySelector('.studio-statusbar')?.textContent||'';return status.includes('“'+value+'”')&&(/contain|No matches found/.test(status))?status:null;},'Search did not complete');
      };
      const found=await query(expected);
      if(!/1 page\(s\) contain/.test(found))throw Error('Indic native search failed: '+found);
      await wait(()=>document.querySelector('.pdf-search-highlight'),'No positioned search highlight');
      if(!document.querySelector('.search-panel').textContent.normalize('NFC').includes(expected.normalize('NFC')))throw Error('Search result snippet lacks expected Unicode');
      const absent=await query('ZZZNOTPRESENT9274');
      if(!/No matches found/.test(absent))throw Error('Search incorrectly matched absent text');
      await wait(()=>!document.querySelector('.pdf-search-highlight'),'Old search highlight not cleared');
      const home=await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Home'),'Home tab unavailable');home.click();
      const edit=await wait(()=>{const b=document.querySelector('[data-tool="Edit Text"] button');return b&&!b.disabled?b:null;},'Edit Text unavailable');edit.click();
      const tab=await wait(()=>[...document.querySelectorAll('.side-tab')].find(b=>b.textContent.trim()==='OCR'&&!b.disabled),'Reopened font panel unavailable');
      tab.click();
      await wait(()=>document.querySelector('.ocr-panel input[accept=".ttf,.otf"]'),'Reopened font picker unavailable');
      return true;
    }.toString()+')('+JSON.stringify({language,expected})+')',90000);
    console.log('Reopened '+language+' searchable PDF actual UI search, positioned highlight and absent-text cleanup passed.');
    await setBrowserFile(page.webSocketDebuggerUrl,'.ocr-panel input[accept=".ttf,.otf"]',localFont);
    const reopenedBytes=await evaluate(page.webSocketDebuggerUrl,'('+async function({language,expected,replacementText}){
      const wait=async(check,label)=>{for(let i=0;i<600;i++){const v=check();if(v)return v;const status=document.querySelector('.studio-statusbar')?.textContent||'';if(/PDF export failed|requires a local Unicode TTF|cannot encode/i.test(status))throw Error(status);await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-900));};
      await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('Loaded 1 local OCR export font(s).'),'Reopened Unicode font not loaded');
      const hit=await wait(()=>[...document.querySelectorAll('.source-text-hit')].find(el=>el.title.startsWith('Original text:')&&!el.title.includes('OCR – font not embedded in scan')&&el.title.normalize('NFC').includes(expected.normalize('NFC'))&&el.getBoundingClientRect().width>0),'Reopened native Unicode hit unavailable');
      hit.click();
      const area=await wait(()=>document.querySelector('.pdf-annotation textarea'),'Reopened native editor unavailable');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,replacementText);
      area.dispatchEvent(new Event('input',{bubbles:true}));
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const done=await wait(()=>area.closest('.pdf-annotation')?.querySelector('.text-edit-done'),'Reopened native Done unavailable');
      done.click();
      await wait(()=>!document.querySelector('.pdf-annotation textarea')&&[...document.querySelectorAll('.committed-text')].some(el=>el.textContent===replacementText),'Reopened native replacement not committed');
      const convert=[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Convert');
      if(!convert)throw Error('Convert tab unavailable');convert.click();
      const download=await wait(()=>{const b=document.querySelector('[data-tool="Download"] button');return b&&!b.disabled?b:null;},'Reopened native download unavailable');
      const previousUrl=document.querySelector('.download-retry-link')?.href;
      download.click();
      const url=await wait(()=>{const a=document.querySelector('.download-retry-link');return a?.download===language+'-searchable-full-editor-edited.pdf'&&a.href!==previousUrl?a.href:null;},'Fresh reopened Unicode export unavailable');
      const bytes=new Uint8Array(await (await fetch(url)).arrayBuffer());
      if(bytes.length<100||bytes.length>25*1024*1024)throw Error('Unexpected reopened Unicode export size');
      let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
      return btoa(binary);
    }.toString()+')('+JSON.stringify({language,expected,replacementText})+')',180000);
    const reopenedOutput=save(language+'-reopened-native-edited.pdf');
    await fs.writeFile(reopenedOutput,Buffer.from(reopenedBytes,'base64'));
    assert.equal(JSON.parse(execFileSync(nativeExe,['info',reopenedOutput],{encoding:'utf8'})).pageCount,1);
    const reopenedText=execFileSync(nativeExe,['text',reopenedOutput,'0'],{encoding:'utf8'}).normalize('NFC');
    assert.ok(reopenedText.includes(replacementText.normalize('NFC')),language+' reopened Unicode replacement missing: '+reopenedText);
    const reopenedPixels=save(language+'-reopened-native-pixels.ppm');
    execFileSync(nativeExe,['render',reopenedOutput,'0',reopenedPixels]);
    assert.notDeepEqual(await fs.readFile(reopenedPixels),await fs.readFile(after),language+' reopened edit did not change visible pixels');
    assert.deepEqual(await fs.readFile(output),searchableBefore,language+' reopened source changed');
    assert.deepEqual(await fs.readFile(scanned),sourceBefore,language+' original scan changed');
    console.log('Reopened '+language+' native Unicode visual replacement/export passed; original-word occurrences before='+ (extracted.split(expectedWord).length-1) +', after='+ (reopenedText.split(expectedWord).length-1) +'; no secure removal claim.');

  }
  const closed=await evaluate(page.webSocketDebuggerUrl,'(async()=>{const id='+id+';const concurrent=await Promise.all([window.proPdfDesktop.closePdf(id),window.proPdfDesktop.closePdf(id)]);const again=await window.proPdfDesktop.closePdf(id);let rejected=false;try{await window.proPdfDesktop.getPdfInfo(id);}catch(e){rejected=String(e).includes("session is no longer available");}return {concurrent,again,rejected};})()');
  assert.deepEqual(closed,{concurrent:[true,true],again:true,rejected:true});
  console.log('Duplicate and concurrent PDF session close passed; closed sessions cannot be read.');

  // Independently exercise actual full-editor Office downloads and timed
  // IndexedDB autosave, using a clean profile and an unchanged local source.
  await killTree(child);
  const officeProfile=save('office-autosave-profile');
  const officeSource=save('office-autosave-source.pdf');
  await fs.copyFile(fixture,officeSource);
  const originalOfficeSource=await fs.readFile(officeSource);
  child=launchElectron(officeProfile,officeSource,[]);
  page=await waitForPage(child);
  const sourcePicker='input[type="file"][accept="application/pdf,.pdf"]:not([multiple])';
  await setBrowserFile(page.webSocketDebuggerUrl,sourcePicker,officeSource);
  const officeFiles=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(fn,label)=>{for(let i=0;i<600;i++){const result=fn();if(result)return result;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-1000));};
    await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('office-autosave-source.pdf · 2 pages.'),'Office source not ready');
    const convert=await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Convert'),'Convert tab missing');
    convert.click();
    const files={};
    const originalClick=HTMLAnchorElement.prototype.click;
    try{
      for(const [tool,ext] of [['PDF to Word','docx'],['PDF to Excel','xlsx']]){
        let pending;
        HTMLAnchorElement.prototype.click=function(){
          if(this.download==='office-autosave-source.'+ext&&this.href.startsWith('blob:')){
            pending=fetch(this.href).then(r=>r.arrayBuffer());return;
          }
          return originalClick.call(this);
        };
        const button=await wait(()=>{const b=document.querySelector('[data-tool="'+tool+'"] button');return b&&!b.disabled?b:null;},tool+' button unavailable');
        button.click();
        await wait(()=>pending,tool+' did not produce a downloadable blob');
        const bytes=new Uint8Array(await pending);
        await wait(()=>!button.disabled,tool+' did not finish');
        if(bytes.length<200||bytes.length>5*1024*1024)throw Error(tool+' unexpected output size '+bytes.length);
        let raw='';for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
        files[ext]=btoa(raw);
      }
    }finally{HTMLAnchorElement.prototype.click=originalClick;}
    return files;
  }.toString()+')()',180000);
  // Use Windows/.NET ZIP and XML readers, independently of the application's
  // OOXML generator, to check actual exported content and package relationships.
  for(const ext of ['docx','xlsx']){
    const output=save('verified-office.'+ext);
    await fs.writeFile(output,Buffer.from(officeFiles[ext],'base64'));
    const reader=String.raw`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; $zip=[IO.Compression.ZipFile]::OpenRead($env:PROPDF_OFFICE_TEST_PATH); try { $parts=@{}; foreach($entry in $zip.Entries){$stream=$entry.Open();$reader=[IO.StreamReader]::new($stream);try{$raw=$reader.ReadToEnd();if($entry.FullName.EndsWith('.xml') -or $entry.FullName.EndsWith('.rels')){$null=[xml]$raw};$parts[$entry.FullName]=$raw}finally{$reader.Dispose()}}; $parts | ConvertTo-Json -Compress -Depth 4 } finally {$zip.Dispose()}`;
    const parts=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(reader,'utf16le').toString('base64')],{encoding:'utf8',env:{...process.env,PROPDF_OFFICE_TEST_PATH:output}}));
    assert.ok(parts['[Content_Types].xml']&&parts['_rels/.rels'],'Missing OOXML package metadata');
    const content=parts[ext==='docx'?'word/document.xml':'xl/worksheets/sheet1.xml'];
    assert.ok(content,ext+' missing main document/worksheet');
    assert.match(content,/PAGE ONE/);assert.match(content,/PAGE TWO/);
    assert.ok(content.indexOf('PAGE ONE')<content.indexOf('PAGE TWO'),ext+' page order incorrect');
    if(ext==='docx'){assert.match(content,/<w:t\b/);assert.match(parts['_rels/.rels'],/word\/document.xml/);}
    else{assert.match(content,/<c\b[^>]*t="inlineStr"/);assert.ok(parts['xl/workbook.xml']&&parts['xl/_rels/workbook.xml.rels']);assert.match(parts['xl/_rels/workbook.xml.rels'],/worksheets\/sheet1.xml/);}
    console.log(ext+' actual UI conversion output ZIP/XML structure, source text and page order passed.');
  }
  const savedJournal=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(fn,label)=>{for(let i=0;i<600;i++){const result=await fn();if(result)return result;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-1000));};
    const home=await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Home'),'Home tab unavailable');home.click();
    const edit=await wait(()=>{const b=document.querySelector('[data-tool="Edit Text"] button');return b&&!b.disabled?b:null;},'Edit Text unavailable');edit.click();
    const hit=await wait(()=>[...document.querySelectorAll('.source-text-hit')].find(el=>/^Original text:\s*PAGE ONE\b/.test(el.title)&&el.getBoundingClientRect().width>0),'Autosave source text missing');hit.click();
    const area=await wait(()=>document.querySelector('.pdf-annotation textarea'),'Autosave edit field missing');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,'AUTOSAVE RECOVERY TOKEN');
    area.dispatchEvent(new Event('input',{bubbles:true}));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const done=await wait(()=>area.closest('.pdf-annotation')?.querySelector('.text-edit-done'),'Autosave edit Done missing');done.click();
    await wait(()=>!document.querySelector('.pdf-annotation textarea')&&[...document.querySelectorAll('.committed-text')].some(el=>el.textContent==='AUTOSAVE RECOVERY TOKEN'),'Autosave edit did not commit');
    const read=()=>new Promise((resolve,reject)=>{const req=indexedDB.open('propdf-offline-journal-v1',1);req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result;const tx=db.transaction('journals','readonly');const query=tx.objectStore('journals').getAll();query.onsuccess=()=>resolve(query.result);query.onerror=()=>reject(query.error);tx.oncomplete=()=>db.close();};});
    const record=await wait(async()=>{const records=await read();return records.find(r=>r.key.startsWith('office-autosave-source.pdf|')&&JSON.stringify(r.snapshot.annotations).includes('AUTOSAVE RECOVERY TOKEN'));},'Timed autosave did not persist edit');
    return {key:record.key,annotations:record.snapshot.annotations.length};
  }.toString()+')()',120000);
  assert.ok(savedJournal.annotations>0);
  assert.deepEqual(await fs.readFile(officeSource),originalOfficeSource,'Autosave must not overwrite source');
  await killTree(child);
  child=launchElectron(officeProfile,officeSource,[]);
  page=await waitForPage(child);
  // Accept the real recovery prompt without blocking the automated CDP session.
  await evaluate(page.webSocketDebuggerUrl,'(()=>{window.__autosavePrompt="";window.confirm=message=>{window.__autosavePrompt=String(message);return true;};return true;})()');
  await setBrowserFile(page.webSocketDebuggerUrl,sourcePicker,officeSource);
  const restored=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    for(let i=0;i<600;i++){if(String(window.__autosavePrompt).includes('A local autosave was found')&&[...document.querySelectorAll('.committed-text')].some(el=>el.textContent==='AUTOSAVE RECOVERY TOKEN'))return true;await new Promise(r=>setTimeout(r,100));}
    throw Error('Autosave recovery after abrupt restart failed: '+document.body.innerText.slice(-1000));
  }.toString()+')()',90000);
  assert.equal(restored,true);
  assert.deepEqual(await fs.readFile(officeSource),originalOfficeSource);
  console.log('Full Editor timed IndexedDB autosave, abrupt restart, recovery prompt and recovered edit/source preservation passed.');

  // Separate native drawing and page extraction acceptance on a clean fixture.
  // Do not reuse the autosave session or change its source.
  await killTree(child);
  const nativeFeaturesSource=save('native-features-source.pdf');
  await fs.copyFile(fixture,nativeFeaturesSource);
  const nativeFeaturesBefore=await fs.readFile(nativeFeaturesSource);
  const ellipseFile=save('verified-ellipse.pdf'),freehandFile=save('verified-freehand.pdf'),splitFile=save('verified-split.pdf'),mergedFile=save('verified-merge.pdf');
  child=launchElectron(save('native-features-profile'),nativeFeaturesSource,[ellipseFile,freehandFile,splitFile]);
  page=await waitForPage(child);
  const featureResults=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const api=window.proPdfDesktop;
    const doc=await api.openPdf();const id=doc.documentId;
    let invalidShape=false,invalidStroke=false,invalidRange=false;
    try{await api.drawShape(id,0,'ellipse',15,15,0,25,3,255,0,0);}catch(e){invalidShape=true;}
    try{await api.drawFreehand(id,0,[{x:1,y:1}],3,0,0,255);}catch(e){invalidStroke=true;}
    try{await api.splitPages(id,2,1);}catch(e){invalidRange=true;}
    const ellipse=await api.drawShape(id,0,'ellipse',15,15,55,32,3,255,0,0);
    const freehand=await api.drawFreehand(id,0,[{x:100,y:25},{x:130,y:50},{x:160,y:25}],4,0,0,255);
    const split=await api.splitPages(id,2,2);
    const closed=await api.closePdf(id);
    return {invalidShape,invalidStroke,invalidRange,ellipse,freehand,split,closed};
  }.toString()+')()',120000);
  assert.equal(featureResults.invalidShape,true);
  assert.equal(featureResults.invalidStroke,true);
  assert.equal(featureResults.invalidRange,true);
  assert.equal(featureResults.ellipse.pageCount,2);
  assert.equal(featureResults.freehand.pageCount,2);
  assert.equal(featureResults.freehand.points,3);
  assert.equal(featureResults.split.pageCount,1);
  assert.equal(featureResults.closed,true);
  const infoOf=file=>JSON.parse(execFileSync(nativeExe,['info',file],{encoding:'utf8'}));
  const textOf=(file,index)=>execFileSync(nativeExe,['text',file,String(index)],{encoding:'utf8'});
  const rasterOf=async(file,index,label)=>{const output=save(label+'.ppm');execFileSync(nativeExe,['render',file,String(index),output]);return fs.readFile(output);};
  const baseRaster=await rasterOf(nativeFeaturesSource,0,'feature-original');
  const ellipseRaster=await rasterOf(ellipseFile,0,'feature-ellipse');
  const freehandRaster=await rasterOf(freehandFile,0,'feature-freehand');
  assert.notDeepEqual(ellipseRaster,baseRaster,'Ellipse output must change rendered pixels');
  assert.notDeepEqual(freehandRaster,ellipseRaster,'Freehand output must change rendered pixels beyond the ellipse');
  const neighborRaster=await rasterOf(nativeFeaturesSource,1,'feature-neighbor-original');
  assert.deepEqual(await rasterOf(ellipseFile,1,'feature-neighbor-ellipse'),neighborRaster);
  assert.deepEqual(await rasterOf(freehandFile,1,'feature-neighbor-freehand'),neighborRaster);
  assert.match(textOf(ellipseFile,0),/PAGE ONE/);
  assert.match(textOf(freehandFile,0),/PAGE ONE/);
  assert.equal(infoOf(splitFile).pageCount,1);
  assert.match(textOf(splitFile,0),/PAGE TWO/);
  assert.deepEqual(await rasterOf(splitFile,0,'feature-split'),neighborRaster);
  console.log('Ellipse/freehand native IPC export and split PDF page selection, pixel changes, neighbor preservation and invalid input rejection passed.');
  // Native merge output independent of the UI dialog: two distinct inputs
  // with different page counts, ordered output and unchanged originals.
  const splitBefore=await fs.readFile(splitFile);
  execFileSync(nativeExe,['merge-pdfs',mergedFile,splitFile,nativeFeaturesSource]);
  assert.equal(infoOf(mergedFile).pageCount,3);
  assert.match(textOf(mergedFile,0),/PAGE TWO/);
  assert.match(textOf(mergedFile,1),/PAGE ONE/);
  assert.match(textOf(mergedFile,2),/PAGE TWO/);
  assert.deepEqual(await fs.readFile(splitFile),splitBefore);
  assert.deepEqual(await fs.readFile(nativeFeaturesSource),nativeFeaturesBefore);
  console.log('Native merge output page count, selected input order, text and source preservation passed; UI merge dialog not covered.');

  await killTree(child);
  const uiSource=save('remaining-ui-source.pdf');
  await fs.copyFile(fixture,uiSource);
  const uiBefore=await fs.readFile(uiSource);
  child=launchElectron(save('remaining-ui-profile'),uiSource,[]);
  page=await waitForPage(child);
  await setBrowserFile(page.webSocketDebuggerUrl,sourcePicker,uiSource);
  const uiResult=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(fn,label)=>{for(let i=0;i<300;i++){const result=fn();if(result)return result;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-1200));};
    const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const tab=async(name)=>{const b=await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()===name),'Missing '+name+' tab');b.click();await frame();};
    const tool=async(name)=>{const b=await wait(()=>{const b=document.querySelector('[data-tool="'+name+'"] button');return b&&!b.disabled?b:null;},'Missing '+name);b.click();await frame();};
    const stage=()=>document.querySelector('.continuous-page-stage[data-page="1"],.pdf-page-stage');
    const clickPage=(x,y)=>{const s=stage(),r=s.getBoundingClientRect();s.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:r.left+x*r.width,clientY:r.top+y*r.height}));};
    const keys=(key,ctrlKey=true)=>{document.activeElement?.blur();document.body.dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey,bubbles:true,cancelable:true}));};
    const boxes=()=>[...stage().querySelectorAll('.pdf-annotation')].filter(el=>!el.classList.contains('pdf-whiteout'));
    const selected=()=>stage().querySelector('.pdf-annotation.selected');
    await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('remaining-ui-source.pdf · 2 pages.')&&stage()?.querySelector('canvas')?.width,'UI source unavailable');
    await tab('Home');await tool('Add Text');clickPage(.12,.12);
    await wait(()=>selected()?.textContent.includes('Type here'),'Text object was not created');
    const id=selected().dataset.annotationId;
    selected().querySelector('.committed-text').click();
    const input=await wait(()=>selected()?.querySelector('textarea'),'Text editing unavailable');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'UI FEATURE TOKEN');
    input.dispatchEvent(new Event('input',{bubbles:true}));await frame();
    selected().querySelector('.text-edit-done').click();
    await wait(()=>selected()?.querySelector('.committed-text')?.textContent==='UI FEATURE TOKEN','Text not committed');
    const boldBefore=selected().style.fontWeight;
    keys('b');
    await wait(()=>selected()?.style.fontWeight!==boldBefore,'Ctrl+B did not toggle bold');
    for(const [title,prop,expected] of [['italic','fontStyle','italic'],['underline','textDecoration','underline']]){
      const b=await wait(()=>{const e=document.querySelector('.studio-font-buttons button[title="'+title+'"]');return e&&!e.disabled?e:null;},title+' unavailable');
      if(b.getAttribute('aria-pressed')!=='true')b.click();
      await wait(()=>selected()?.style[prop].includes(expected),title+' did not reach rendered text');
    }
    window.getSelection()?.removeAllRanges();
    keys('c');await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('Text box copied'),'Ctrl+C did not copy object');
    keys('v');await wait(()=>boxes().length===2&&selected()?.dataset.annotationId!==id,'Ctrl+V did not create a distinct object');
    const clone=selected().dataset.annotationId;
    if(selected().querySelector('.committed-text')?.textContent!=='UI FEATURE TOKEN')throw Error('Copied text differs');
    if(selected().style.fontStyle!=='italic'||!selected().style.textDecoration.includes('underline'))throw Error('Copied formatting differs');
    const layer=async(label)=>{const b=await wait(()=>[...document.querySelectorAll('.studio-layer-actions button')].find(e=>e.textContent.includes(label)&&!e.disabled),label+' unavailable');b.click();await frame();};
    await layer('Send to Back');await wait(()=>boxes()[0]?.dataset.annotationId===clone,'Back layer order incorrect');
    await layer('Bring to Front');await wait(()=>boxes().at(-1)?.dataset.annotationId===clone,'Front layer order incorrect');
    keys('Delete',false);await wait(()=>boxes().length===1,'Delete shortcut failed');
    keys('z');await wait(()=>boxes().length===2,'Ctrl+Z did not restore deleted object');
    await tab('Home');await tool('Comment');
    clickPage(.72,.25);
    const comment=await wait(()=>document.querySelector('dialog[open] input'),'Comment dialog missing');
    comment.value='UI CONNECTOR TEST';comment.form.requestSubmit();
    await wait(()=>stage()?.querySelector('.comment-note')?.textContent.includes('UI CONNECTOR TEST'),'Comment not created');
    await wait(()=>stage()?.querySelector('.comment-connectors path[stroke-dasharray]')||stage()?.querySelector('[aria-label="Drag dotted comment connector"]'),'Connector not rendered');
    await tab('Edit');await tool('Hand / Move');
    const surface=stage().querySelector('canvas'),scroll=stage().closest('.studio-scroll');
    const r=surface.getBoundingClientRect(),x=r.left+r.width*.8,y=r.top+r.height*.8;
    const transformTarget=stage().closest('.continuous-pages')||stage();
    const before=transformTarget.style.transform;
    surface.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:91,button:0,buttons:1,clientX:x,clientY:y}));
    await frame();
    scroll.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:91,buttons:1,clientX:x+35,clientY:y+22}));
    await wait(()=>transformTarget.style.transform!==before,'Pan did not move page view');
    scroll.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:91,button:0,clientX:x+35,clientY:y+22}));
    return true;
  }.toString()+')()',180000);
  assert.equal(uiResult,true);
  console.log('Full Editor formatting UI, object clipboard shortcuts, layer ordering, Delete/undo, comment connector and pan acceptance passed.');

  // Crop a real two-color raster via the existing image paste route and
  // Chromium pointer interaction. Verify the cropped bitmap's dimensions
  // and retained pixels independently of the crop implementation.
  const cropPoints=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(fn,label)=>{for(let i=0;i<300;i++){const v=fn();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-1000));};
    const canvas=document.createElement('canvas');canvas.width=120;canvas.height=80;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#ff0000';ctx.fillRect(0,0,60,80);ctx.fillStyle='#0000ff';ctx.fillRect(60,0,60,80);
    const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
    const data=new DataTransfer();data.items.add(new File([blob],'crop-test.png',{type:'image/png'}));
    document.body.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    await wait(()=>{const img=document.querySelector('.pdf-annotation.selected img[alt="Pasted image"]');return img?.complete&&img.naturalWidth===120;},'Pasted raster not ready');
    const crop=await wait(()=>document.querySelector('.pdf-annotation.selected button[title*="crop this image"]'),'Crop button unavailable');crop.click();
    const dialog=await wait(()=>document.querySelector('[role="dialog"][aria-label="Crop image"]'),'Crop dialog unavailable');
    const image=await wait(()=>{const v=dialog.querySelector('img[alt="Image crop preview"]');return v?.complete&&v.naturalWidth===120?v:null;},'Crop preview unavailable');
    const h=dialog.querySelector('[aria-label="Move br crop corner"]');
    const rect=image.parentElement.getBoundingClientRect(),hr=h.getBoundingClientRect();
    return {start:{x:hr.left+hr.width/2,y:hr.top+hr.height/2},end:{x:rect.left+rect.width*.4,y:rect.top+rect.height*.7}};
  }.toString()+')()',90000);
  await dispatchMouseSequence(page.webSocketDebuggerUrl,[{type:'mouseMoved',...cropPoints.start},{type:'mousePressed',...cropPoints.start},{type:'mouseMoved',...cropPoints.end,buttons:1},{type:'mouseReleased',...cropPoints.end}]);
  const cropResult=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(fn,label)=>{for(let i=0;i<300;i++){const v=fn();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-1000));};
    const apply=[...document.querySelectorAll('[aria-label="Crop image"] button')].find(b=>b.textContent.trim()==='Apply Crop');
    if(!apply)throw Error('Apply Crop unavailable');apply.click();
    const img=await wait(()=>{const v=document.querySelector('.pdf-annotation.selected img[alt="Pasted image"]');return !document.querySelector('[aria-label="Crop image"]')&&v?.complete&&v.naturalWidth>0&&v.naturalWidth<120?v:null;},'Cropped image did not update');
    const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
    const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;let red=0,blue=0;
    for(let i=0;i<pixels.length;i+=4){if(pixels[i]>240&&pixels[i+2]<15)red++;if(pixels[i+2]>240&&pixels[i]<15)blue++;}
    return {width:canvas.width,height:canvas.height,red,blue};
  }.toString()+')()',90000);
  assert.ok(cropResult.width>=44&&cropResult.width<=52&&cropResult.height>=52&&cropResult.height<=60,JSON.stringify(cropResult));
  assert.equal(cropResult.red,cropResult.width*cropResult.height);assert.equal(cropResult.blue,0);
  console.log('Image crop UI pointer operation, cropped raster dimensions and retained pixel content passed.');

  assert.deepEqual(await fs.readFile(uiSource),uiBefore);

  // Verify Full Editor clipboard, Merge and Split from real UI controls
  // and independently reopen the produced PDFs with the native parser.
  await killTree(child);
  const pageToolsSource=save('page-tools-source.pdf');
  await fs.copyFile(fixture,pageToolsSource);
  const pageToolsBefore=await fs.readFile(pageToolsSource);
  const mergeSecondBefore=await fs.readFile(splitFile);
  const uiSplitOutput=save('ui-split-result.pdf'), uiExtractOutput=save('ui-extracted.pdf');
  child=launchElectron(save('page-tools-profile'),pageToolsSource,[uiSplitOutput,uiExtractOutput]);
  page=await waitForPage(child);
  await setBrowserFile(page.webSocketDebuggerUrl,sourcePicker,pageToolsSource);
  await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(fn,label)=>{for(let i=0;i<300;i++){const v=fn();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-1000));};
    const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const key=(value,ctrlKey=true)=>{document.activeElement?.blur();document.body.dispatchEvent(new KeyboardEvent('keydown',{key:value,ctrlKey,bubbles:true,cancelable:true}));};
    await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('page-tools-source.pdf · 2 pages.'),'Page tools source unavailable');
    const select=await wait(()=>{const b=document.querySelector('[data-tool="Select Text"] button');return b&&!b.disabled?b:null;},'Select Text unavailable');select.click();await frame();
    const hit=await wait(()=>[...document.querySelectorAll('.source-text-hit')].find(el=>el.textContent.trim()==='PAGE ONE'&&el.getBoundingClientRect().width>0),'Selectable original text unavailable');
    const selection=window.getSelection(),range=document.createRange();range.selectNodeContents(hit);selection.removeAllRanges();selection.addRange(range);
    if(selection.toString().trim()!=='PAGE ONE')throw Error('Native PDF text selection mismatch');
    key('c');await frame();selection.removeAllRanges();
    key('v');
    const pasted=await wait(()=>[...document.querySelectorAll('.pdf-annotation textarea')].find(el=>el.value.trim()==='PAGE ONE'),'Selected original PDF text did not paste into an editable box');
    pasted.closest('.pdf-annotation').querySelector('.text-edit-done').click();
    await wait(()=>[...document.querySelectorAll('.committed-text')].some(el=>el.textContent==='PAGE ONE'),'Pasted original text not committed');
    key('z');await wait(()=>!document.querySelector('.pdf-annotation'),'Undo did not remove pasted object');
    const pages=await wait(()=>[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Pages'),'Pages tab missing');pages.click();await frame();
    await wait(()=>document.querySelector('[data-tool="Add PDFs"] input[type="file"]'),'Merge file input missing');
    return true;
  }.toString()+')()',90000);
  console.log('Full Editor selected original PDF text copy/paste into editable object and undo passed; OS clipboard contents not certified.');
  await setBrowserFile(page.webSocketDebuggerUrl,'[data-tool="Add PDFs"] input[type="file"]',splitFile);
  const pageOutputs=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async(fn,label)=>{for(let i=0;i<600;i++){const v=fn();if(v)return v;await new Promise(r=>setTimeout(r,100));}throw Error(label+': '+document.body.innerText.slice(-1000));};
    const key=value=>{document.activeElement?.blur();document.body.dispatchEvent(new KeyboardEvent('keydown',{key:value,ctrlKey:true,bubbles:true,cancelable:true}));};
    const b=await wait(()=>{const v=document.querySelector('[data-tool="Merge"] button');return v&&!v.disabled&&v.textContent.includes('Merge 2 PDFs')?v:null;},'Merge button did not accept second PDF');
    b.click();
    await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('Successfully merged 2 PDFs into 3 pages.'),'Merge UI did not produce three pages');
    const oldClick=HTMLAnchorElement.prototype.click,oldConfirm=window.confirm;
    const downloads={};
    HTMLAnchorElement.prototype.click=function(){if(this.href.startsWith('blob:')&&this.download.endsWith('.pdf')){downloads[this.download]=fetch(this.href).then(r=>r.arrayBuffer());return;}return oldClick.call(this);};
    const encode=async(name)=>{const pending=await wait(()=>downloads[name],'Download missing '+name);const bytes=new Uint8Array(await pending);if(bytes.length<100||new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-')throw Error('Invalid PDF output '+name);let raw='';for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(raw);};
    try{
      const choose=async(tool,value,status)=>{
        const button=await wait(()=>{const e=document.querySelector('[data-tool="'+tool+'"] button');return e&&!e.disabled?e:null;},tool+' control missing');
        button.click();
        const input=await wait(()=>document.querySelector('dialog[open] input'),tool+' dialog missing');
        input.value='0-4';input.form.requestSubmit();
        if(!input.closest('dialog[open]')?.querySelector('[role=alert]')?.textContent)throw Error('Invalid pages accepted');
        input.value=value;input.form.requestSubmit();
        await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes(status),tool+' export did not complete');
      };
      await choose('Split','2, 1-1','Saved 2 page(s) in 2 PDF(s)');
      await choose('Extract','3, 1','Saved 2 page(s) in 1 PDF(s)');
      let confirmation='';
      window.confirm=message=>{confirmation=String(message);return false;};
      key('s');await wait(()=>confirmation.includes('Do you really want to save changes')&&document.querySelector('.studio-statusbar')?.textContent.includes('Save cancelled.'),'Ctrl+S confirmation/cancellation failed');
      key('d');
      const mergedBytes=await encode('merged-page-tools-source-edited.pdf');
      await wait(()=>document.querySelector('.studio-statusbar')?.textContent.includes('Download started:'),'Ctrl+D did not complete');
      return {mergedBytes};
    }finally{HTMLAnchorElement.prototype.click=oldClick;window.confirm=oldConfirm;}
  }.toString()+')()',180000);
  const uiMergedOutput=save('ui-merged-result.pdf');
  assert.match(textOf(save('ui-split-result-002.pdf'),0),/PAGE ONE/);
  assert.equal(infoOf(uiExtractOutput).pageCount,2);
  assert.match(textOf(uiExtractOutput,0),/PAGE TWO/);
  assert.match(textOf(uiExtractOutput,1),/PAGE ONE/);
  console.log('Split and Extract real modal input, validation and Windows file export with correct order passed.');
  await fs.writeFile(uiMergedOutput,Buffer.from(pageOutputs.mergedBytes,'base64'));
  assert.equal(infoOf(uiSplitOutput).pageCount,1);
  assert.match(textOf(uiSplitOutput,0),/PAGE TWO/);
  assert.equal(infoOf(uiMergedOutput).pageCount,3);
  assert.match(textOf(uiMergedOutput,0),/PAGE ONE/);
  assert.match(textOf(uiMergedOutput,1),/PAGE TWO/);
  assert.match(textOf(uiMergedOutput,2),/PAGE TWO/);
  assert.deepEqual(await fs.readFile(pageToolsSource),pageToolsBefore);
  assert.deepEqual(await fs.readFile(splitFile),mergeSecondBefore);
  console.log('Full Editor merge/split output, Ctrl+D download, Ctrl+S confirmation/cancellation and source preservation passed.');

  await killTree(child);
  const largeSource=path.join(userData,'ordinary-open-23382.pdf');
  const largeOriginal=await fs.readFile(largeSource);
  const section=save('chapters.pdf'), ordered=save('ordered-pages.pdf');
  child=launchElectron(save('large-page-tools'),largeSource,[section,ordered]);
  page=await waitForPage(child);
  await setBrowserFile(page.webSocketDebuggerUrl,sourcePicker,largeSource);
  await evaluate(page.webSocketDebuggerUrl,'('+async function(){
    const wait=async fn=>{
      for(let i=0;i<600;i++){
        const value=fn();
        if(value)return value;
        const error=document.querySelector('main [role=alert]')?.textContent;
        if(error)throw Error(error);
        await new Promise(r=>setTimeout(r,100));
      }
      throw Error('Large selection: '+document.body.innerText.slice(-600));
    };
    await wait(()=>document.querySelector('main[data-native-preview-ready="true"] [aria-label="Page number"][max="23382"]'));
    const request=async(tool,value,expected)=>{
      const button=await wait(()=>document.querySelector('[data-tool="'+tool+'"] button:enabled'));
      button.click();
      const field=await wait(()=>document.querySelector('dialog[open] input'));
      field.value=value;field.form.requestSubmit();
      await wait(()=>document.querySelector('.studio-footer')?.textContent.includes(expected));
    };
    await request('Split','1-2, 23382','Saved 3 page(s) in 2 PDF(s)');
    await request('Extract','23382, 2','Saved 2 page(s) in 1 PDF(s)');
    return true;
  }.toString()+')()',180000);
  const widthAt=(file,i)=>JSON.parse(execFileSync(nativeExe,['render',file,String(i),save('order-check.ppm')],{encoding:'utf8'})).width;
  assert.equal(infoOf(section).pageCount,2);
  assert.equal(widthAt(section,1),301);
  assert.equal(widthAt(save('chapters-002.pdf'),0),300+23381%61);
  assert.equal(infoOf(ordered).pageCount,2);
  assert.equal(widthAt(ordered,0),300+23381%61);
  assert.equal(widthAt(ordered,1),301);
  assert.deepEqual(await fs.readFile(largeSource),largeOriginal);
  console.log('23,382-page Split and Extract ribbon, first/second/last page identity, new output files and original preservation passed.');
});
