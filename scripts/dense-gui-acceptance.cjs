// Installed Windows GUI capacity acceptance, using physically written image streams.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const GiB=1024**3,requested=30,requestedPages=150000;
const PORT=9230,TIMEOUT_MS=90000;
const root=path.resolve(process.env.PROPDF_BENCHMARK_DIR||os.tmpdir());
const disk=fs.statfsSync(root,{bigint:true});
assert.ok(disk.bavail*disk.bsize>=32n*BigInt(GiB),'Need 32 GiB free scratch space');
const exe=path.resolve(process.env.PROPDF_PACKAGED_EXE||'');
assert.ok(fs.statSync(exe).isFile(),'Installed application required');
const dir=fs.mkdtempSync(path.join(root,'propdf-gui-capacity-')),pdf=path.join(dir,'dense.pdf');
const dimension = 2048;
const imageLength = dimension * dimension * 3;
const count = requestedPages;
const denseCount = Math.ceil(requested * GiB / imageLength);
const denseIndices = Array.from({length:denseCount},(_,i)=>Math.round(i*(count-1)/(denseCount-1)));
const imageIds = new Map(denseIndices.map((index,i)=>[index,3+count*2+i]));
assert.equal(imageIds.size,denseCount);
const sampleIndices = [...new Set([count-1,0,Math.floor(count/2),denseIndices[Math.floor(denseCount/2)],1])];
assert.equal(sampleIndices.length,5);
const fontId = 3 + count * 2 + denseCount;
const xrefId = fontId + 1;
const pageOffsets = [];
let stage = 'generate';
let currentPage = null;
let sizeBytes = null;
let generationMs = null;
let openMetrics = null;
let openMs = null;
const samples = [];
const colors = index => [40 + index % 150, 60 + (index * 3) % 140, 80 + (index * 7) % 130];

function generate() {
  const fd = fs.openSync(pdf, 'wx');
  const offsets = [0];
  let position = 0;
  function write(input) {
    const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input, 'ascii');
    let done = 0;
    while (done < bytes.length) {
      const n = fs.writeSync(fd, bytes, done, bytes.length - done, position);
      if (n <= 0) throw new Error('Short PDF write.');
      done += n; position += n;
    }
  }
  function object(id, value) {
    offsets[id] = position;
    write(id + ' 0 obj\n' + value + '\nendobj\n');
  }
  try {
    write('%PDF-1.5\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    const kids = Array.from({length:count}, (_, i) => (3 + i * 2) + ' 0 R').join(' ');
    object(2, '<< /Type /Pages /Count ' + count + ' /Kids [' + kids + '] >>');
    const pixels = Buffer.allocUnsafe(imageLength);
    for (let index = 0; index < count; index++) {
      const pageId = 3 + index * 2, contentId = pageId+1;
      const imageId = imageIds.get(index);
      const rgb = colors(index);
      const imageResource = imageId ? ' /XObject << /Im1 ' + imageId + ' 0 R >>' : '';
      pageOffsets[index] = position;
      object(pageId, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 ' + fontId + ' 0 R >>' + imageResource + ' >> /Contents ' + contentId + ' 0 R >>');
      if(imageId){
        crypto.randomFillSync(pixels);
        const rowBytes = dimension * 3;
        const solid = Buffer.alloc(rowBytes / 2);
        for (let x=0;x<solid.length;x+=3){solid[x]=rgb[0];solid[x+1]=rgb[1];solid[x+2]=rgb[2];}
        for(let y=0;y<dimension;y++)solid.copy(pixels,y*rowBytes);
        offsets[imageId]=position;
        write(imageId + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + dimension + ' /Height ' + dimension + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ' + imageLength + ' >>\nstream\n');
        write(pixels);write('\nendstream\nendobj\n');
      }
      const label='DENSE-PAGE-'+String(index+1).padStart(6,'0');
      const artwork=imageId?'q 300 0 0 200 0 0 cm /Im1 Do Q\n':'q '+rgb.map(v=>(v/255).toFixed(6)).join(' ')+' rg 0 0 300 200 re f Q\n';
      const content=artwork+'BT /F1 12 Tf 1 1 1 rg 15 180 Td ('+label+') Tj ET\n';
      object(contentId, '<< /Length ' + Buffer.byteLength(content,'ascii') + ' >>\nstream\n' + content + 'endstream');
    }
    object(fontId,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    // Binary xref stream with 64-bit offsets supports files over 10 GB.
    const xrefOffset = position;
    offsets[xrefId] = position;
    const xref = Buffer.alloc((xrefId+1)*11);
    xref.writeUInt16BE(65535,9);
    for (let id=1;id<=xrefId;id++) {
      assert.ok(Number.isSafeInteger(offsets[id]));
      const entry=id*11;
      xref[entry]=1;
      xref.writeBigUInt64BE(BigInt(offsets[id]),entry+1);
    }
    write(xrefId + ' 0 obj\n<< /Type /XRef /Root 1 0 R /Size ' + (xrefId+1) + ' /W [1 8 2] /Length ' + xref.length + ' >>\nstream\n');
    write(xref);
    write('\nendstream\nendobj\nstartxref\n' + xrefOffset + '\n%%EOF\n');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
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


// Route a real disk-backed file into the same input used by Home and the ribbon.
// This test runs after the separate Windows native dialog path has rendered.
async function selectOrdinaryPdf(url, file) {
  const socket = new WebSocket(url);
  try {
    await new Promise((resolve,reject) => {
      const timer=setTimeout(()=>reject(Error('Open input connection timed out')),10000);
      socket.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});
      socket.addEventListener('error',()=>{clearTimeout(timer);reject(Error('Cannot connect to renderer'));},{once:true});
    });
    let sequence=0;
    const call = (method,params={})=>new Promise((resolve,reject)=>{
      const id=++sequence;
      const timer=setTimeout(()=>reject(Error(method+' timed out')),30000);
      const receive=event=>{
        const response=JSON.parse(event.data);
        if(response.id!==id)return;
        clearTimeout(timer);socket.removeEventListener('message',receive);
        if(response.error)reject(Error(response.error.message));else resolve(response.result);
      };
      socket.addEventListener('message',receive);
      socket.send(JSON.stringify({id,method,params}));
    });
    const {root}=await call('DOM.getDocument');
    const {nodeId}=await call('DOM.querySelector',{nodeId:root.nodeId,selector:'input[type="file"][accept="application/pdf,.pdf"]:not([multiple])'});
    assert.ok(nodeId,'Ordinary PDF chooser missing');
    await call('DOM.setFileInputFiles',{nodeId,files:[file]});
  } finally { socket.close(); }
}

async function main(){
let child;
try{
generate();
const size=fs.statSync(pdf).size;
assert.ok(size>=30*GiB);
child=spawn(exe,['--disable-gpu','--remote-debugging-port='+PORT,'--remote-allow-origins=*','--user-data-dir='+path.join(dir,'profile')],{windowsHide:true,stdio:'ignore',env:{...process.env,PROPDF_E2E:'1',PROPDF_E2E_OPEN_PATH:pdf,PROPDF_E2E_OPEN_PATHS:JSON.stringify([pdf])}});
const page=await waitForPage(child);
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
  try {
  await evaluate(page.webSocketDebuggerUrl, `(async()=>{let b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Large PDF workspace');if(!b){const tab=[...document.querySelectorAll('.studio-tab')].find(b=>b.textContent.trim()==='Tools');if(!tab)throw Error('Tools tab missing');tab.click();for(let i=0;i<100&&!b;i++){await new Promise(r=>setTimeout(r,100));b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Open large PDF');}}if(!b||b.disabled)throw Error('Native workspace switch missing');b.click();return true;})()`);
  // Packaged applications deliberately disable E2E dialog overrides. Drive the
  // real Windows Open dialog instead of bypassing the trusted IPC boundary.
  const dialogDriver=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Windows.Forms; $shell=New-Object -ComObject WScript.Shell; $deadline=(Get-Date).AddSeconds(45); do { if ($shell.AppActivate('Open PDF')) { Start-Sleep -Milliseconds 300; $shell.SendKeys('%n'); Start-Sleep -Milliseconds 200; $shell.SendKeys($env:PROPDF_GUI_FIXTURE); $shell.SendKeys('{ENTER}'); exit 0 }; Start-Sleep -Milliseconds 300 } while ((Get-Date) -lt $deadline); throw 'Native Open PDF dialog not found'`],{windowsHide:true,env:{...process.env,PROPDF_GUI_FIXTURE:pdf},stdio:'inherit'});
  const dialogDone=new Promise((resolve,reject)=>{dialogDriver.once('error',reject);dialogDriver.once('exit',code=>code===0?resolve():reject(Error('Native dialog driver failed: '+code)));});
  const openClick=evaluate(page.webSocketDebuggerUrl,`(async()=>{for(let i=0;i<100;i++){const b=document.querySelector('.native-studio-header button:nth-of-type(2)');if(b&&b.textContent.trim()==='Open PDF'&&!b.disabled){b.click();return true;}await new Promise(r=>setTimeout(r,100));}throw Error('Native Open PDF button missing');})()`,60000);
  await Promise.all([openClick,dialogDone]);
  if (process.env.PROPDF_VERIFY_DEFAULT_OPEN==='1') {
    await evaluate(page.webSocketDebuggerUrl,'('+async function(){
      const wait=async f=>{for(let i=0;i<900;i++){if(f())return;await new Promise(r=>setTimeout(r,100));}throw Error('Cannot switch from native Open to ordinary Open: '+document.body.innerText.slice(-600));};
      await wait(()=>document.querySelector('input[aria-label="Page number"][max="150000"]:enabled') &&
        document.querySelector('main[data-native-preview-ready="true"] img[alt="PDF page 1"]')?.naturalWidth>0);
      document.querySelector('.native-studio-header button').click();
      await wait(()=>document.querySelector('.studio-home-buttons .studio-primary'));
      window.wholeFileReads=0;
      const read=File.prototype.arrayBuffer;
      File.prototype.arrayBuffer=function(...args){
        if(this.size>=30*1024**3) {window.wholeFileReads++;throw Error('Full PDF read attempted');}
        return read.apply(this,args);
      };
      return true;
    }.toString()+')()',190000);
    await selectOrdinaryPdf(page.webSocketDebuggerUrl,pdf);
  }
  largeNavigation=await evaluate(page.webSocketDebuggerUrl,'('+async function(){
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
  if (process.env.PROPDF_VERIFY_DEFAULT_OPEN==='1') {
    assert.equal(await evaluate(page.webSocketDebuggerUrl,'window.wholeFileReads'),0);
    console.log('30 GiB / 150,000 pages passed through native dialog and ordinary Open input with no whole-file read.');
  }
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
  console.log('30 GiB / 150,000-page dense viewer repeated distant navigation: '+JSON.stringify({samples:largeNavigation,peakSampledJsHeapBytes:Math.max(...largeNavigation.map(s=>s.usedJsHeapBytes)),peakDomElements:Math.max(...largeNavigation.map(s=>s.domElements)),wholeAppMemoryCertified:false,dense30GiBGuiCertified:false}));


const budget=12*GiB;
assert.ok(peakPrivateBytes<=budget&&peakWorkingSetBytes<=budget,'Sampled process-tree memory exceeded 12 GiB');
if (process.env.PROPDF_SCAN_EVERY_PAGE==='1') {
  const library=path.join(path.dirname(process.env.PROPDF_NATIVE_EXE),'pdfium.dll');
  execFileSync('python',[path.join(__dirname,'check-dense-pages.py'),library,pdf,String(count)],
    {windowsHide:true,stdio:'inherit',timeout:90*60*1000});
}
console.log(JSON.stringify({passed:true,sizeBytes:size,pageCount:150000,peakPrivateBytes,peakWorkingSetBytes,navigationSamples:largeNavigation,physicalWindowsCertified:false,allOperationsCertified:false}));
}finally{
if(child?.pid){try{execFileSync('taskkill',['/pid',String(child.pid),'/T','/F'],{stdio:'ignore'});}catch{}}
fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:500});
}}
main().catch(e=>{console.error(e);process.exitCode=1;});
