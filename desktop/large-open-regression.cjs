const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');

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
      write((i + 3) + ' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + (300 + (i % 61)) + ' 200] /Resources << >> /Contents ' + (pageCount + 3) + ' 0 R >>\nendobj\n');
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

module.exports = async function verifyLargeOpen(url, dir, evaluate) {
  const run = expression => evaluate(url, expression);
  const wait = async (expression, label) => {
    for (let n=0; n<300; n++) {
      if (await run(expression)) return;
      await new Promise(r => setTimeout(r, 150));
    }
    throw Error(label + ': ' + await run('document.body.innerText.slice(-900)'));
  };
  const picker = 'input[type="file"][accept="application/pdf,.pdf"]:not([multiple])';
  for (const count of [11351,23382]) {
  const fixture = path.join(dir, 'ordinary-open-'+count+'.pdf');
  makeLargePagePdf(fixture, count);
  const original = await fs.readFile(fixture);
  // Track whole-document reads. A pass requires the native page-count check
  // to run before either File.arrayBuffer() or PDF-lib can read the source.
  await run(`(() => {
    window.largeReads=0;
    if (window.checkLargeRead) return true;
    window.checkLargeRead=true;
    const read=File.prototype.arrayBuffer;
    File.prototype.arrayBuffer=function(...args){
      if(this.name.startsWith('ordinary-open-')) window.largeReads++;
      return read.apply(this,args);
    };
    return true;
  })()`);
  for (const method of ['Open PDF','Explorer drop']) {
    await wait('!!document.querySelector(".studio-home-buttons .studio-primary")','Full editor missing');
    if (method==='Open PDF') {
      // Intercept just the OS picker, then select an actual disk file via CDP.
      const invoked=await run(`(() => {
        let called=false;
        document.querySelector('${picker}').addEventListener('click',e=>{e.preventDefault();called=true;},{once:true});
        document.querySelector('.studio-home-buttons .studio-primary').click();
        return called;
      })()`);
      assert.equal(invoked,true,'Home Open PDF did not activate the PDF input');
      await setBrowserFile(url,picker,fixture);
    } else {
      await run(`(() => {
        const target=document.createElement('input');
        target.type='file'; target.id='drop-source'; target.hidden=true; document.body.append(target);
        return true;
      })()`);
      await setBrowserFile(url,'#drop-source',fixture);
      await run(`(() => {
        const input=document.querySelector('#drop-source');
        const dataTransfer=new DataTransfer();
        dataTransfer.items.add(input.files[0]);
        document.querySelector('.studio-scroll').dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}));
        input.remove();
        return true;
      })()`);
    }
    for (const page of [1,2,3,Math.ceil(count/2),count,2,1]) {
      await wait(`!!document.querySelector('input[aria-label="Page number"][max="${count}"]:enabled')`, method+' did not load the entire page count');
      await run(`(() => {
        const input=document.querySelector('input[aria-label="Page number"]');
        if(!document.querySelector('.studio-ribbon [data-tool="Edit Text"]') ||
           !document.querySelector('.studio-ribbon [data-tool="Comment"]') ||
           !document.querySelector('.studio-tool-search') || !document.querySelector('.studio-pages') ||
           !document.querySelector('.studio-properties'))throw Error('Normal editor controls missing');
        if (Number(input.value)+1===${page}) {document.querySelector('.large-navigation [aria-label="Next page"]').click();return true;}
        if (Number(input.value)-1===${page}) {document.querySelector('.large-navigation [aria-label="Previous page"]').click();return true;}
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'${page}');
        input.dispatchEvent(new Event('input',{bubbles:true}));
        input.dispatchEvent(new Event('change',{bubbles:true}));
        return true;
      })()`);
      await wait(`(() => {
        const image=document.querySelector('img[alt="PDF page ${page}"]');
        return !!image?.complete && image.naturalWidth===${300+((page-1)%61)} &&
          document.querySelector('.studio-footer')?.textContent.includes('Page ${page} of ') &&
          document.querySelector('[aria-label="Page number"]')?.value==='${page}' && !!document.querySelector('main[data-native-preview-ready="true"]');
      })()`, method+' failed to render page '+page);
    }
    assert.equal(await run('window.largeReads'),0,'The full PDF was read into the renderer');
    await wait('!!document.querySelector(".native-studio-header button:enabled:first-of-type")','Full editor switch not ready');
    await run('document.querySelector(".native-studio-header button").click(); true');
    await wait('!!document.querySelector(".studio-home-buttons .studio-primary")','Could not return to the full editor');
    console.log(method+' passed: '+count+' pages, first / Next / Next / middle / last / second / Previous, normal editor, no whole-file read.');
  }
  assert.deepEqual(await fs.readFile(fixture), original);
  }
};
