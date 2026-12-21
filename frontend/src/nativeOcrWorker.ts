// Desktop-only Tesseract v6 transport: local assets, no IndexedDB or worker binary fetch.
type Progress = (stage: string) => void;
type Pending = { id: string; action: string; resolve: (value: any) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
export async function createNativeOcrWorker(language: string, progress: Progress = () => {}) {
  const languages = [...new Set(language.split('+'))];
  if (!languages.length || languages.some(code => !['eng','hin','guj'].includes(code))) throw new Error('Unsupported offline OCR language.');
  const localAsset = (relativePath: string) => new URL('./tesseract/' + relativePath, window.location.href).toString();
  const readAsset = async (relativePath: string, maxBytes: number) => {
    const response = await fetch(localAsset(relativePath), { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Cannot load local OCR asset: ' + relativePath + ' (' + response.status + ')');
    const data = new Uint8Array(await response.arrayBuffer());
    if (!data.length || data.length > maxBytes) throw new Error('Invalid local OCR asset size: ' + relativePath);
    return data;
  };
  progress('loading local recognition assets');
  const core = 'core/tesseract-core-lstm.wasm';
  const wasmBinary = await readAsset(core, 64 * 1024 * 1024);
  const models = await Promise.all(languages.map(async code => ({ code, data: await readAsset('lang/' + code + '.traineddata.gz', 32 * 1024 * 1024) })));
  const worker = new Worker(localAsset('worker.min.js'));
  let pending: Pending | undefined;
  let closed = false, sequence = 0;
  const terminate = async () => {
    if (closed) return;
    closed = true; worker.terminate();
    if (pending) { const p = pending; pending = undefined; clearTimeout(p.timer); p.reject(new Error('Offline OCR worker terminated during ' + p.action)); }
  };
  const fail = (error: Error) => {
    if (pending) { const p = pending; pending = undefined; clearTimeout(p.timer); p.reject(error); }
    void terminate();
  };
  worker.onerror = event => { event.preventDefault(); fail(new Error('OCR worker error: ' + (event.message || 'unknown error'))); };
  worker.onmessageerror = () => fail(new Error('OCR worker returned an unreadable message.'));
  worker.onmessage = event => {
    const message = event.data;
    if (!pending || message.jobId !== pending.id) return;
    if (message.status === 'progress') {
      const data = message.data;
      if (data?.status) progress(String(data.status) + (Number.isFinite(data.progress) ? ' ' + Math.round(data.progress * 100) + '%' : ''));
      return;
    }
    if (message.status !== 'resolve' && message.status !== 'reject') return;
    const p = pending; pending = undefined; clearTimeout(p.timer);
    if (message.status === 'reject') { p.reject(new Error('OCR ' + p.action + ': ' + String(message.data))); void terminate(); }
    else p.resolve({ data: message.data });
  };
  const request = (action: string, payload: unknown, transfer: Transferable[] = []) => new Promise<any>((resolve, reject) => {
    if (closed || pending) { reject(new Error('Offline OCR worker is closed or busy.')); return; }
    const id = 'native-ocr-' + (++sequence);
    const timer = setTimeout(() => fail(new Error('Offline OCR timed out during ' + action + '.')), 60000);
    pending = { id, action, resolve, reject, timer };
    try { worker.postMessage({ workerId:'native-ocr', jobId:id, action, payload }, transfer); }
    catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
  });
  try {
    await request('load', { options: { lstmOnly:true, corePath:localAsset(core + '.js'), logging:false, wasmBinary } }, [wasmBinary.buffer]);
    await request('loadLanguage', { langs:models, options:{cacheMethod:'none',gzip:true,lstmOnly:true} }, models.map(model => model.data.buffer));
    await request('initialize', { langs:language, oem:1, config:{} });
    let layout='6';
    return {
      setParameters: (params: Record<string,string>) => {
        if(params.tessedit_pageseg_mode)layout=params.tessedit_pageseg_mode;
        return request('setParameters',{params});
      },
      async recognize(image: string, options: Record<string,unknown>, output: Record<string,boolean>) {
        if (!image.startsWith('data:image/png;base64,')) throw new Error('OCR requires a locally rendered PNG.');
        const bytes = new Uint8Array(await (await fetch(image)).arrayBuffer());
        if (!bytes.length || bytes.length > 40 * 1024 * 1024) throw new Error('OCR image exceeds the local safety limit.');
        const first=await request('recognize', { image:bytes, options, output }, [bytes.buffer]);
        const original=scanQuality(first.data);
        first.quality={...original,passes:1,enhanced:false};
        if(typeof createImageBitmap!=='function'||!output.blocks||
           (original.confidence>=85 && original.weak<2 && original.letters>=24))return first;
        progress('checking faint text and uneven lighting');
        const cleaned=await improvedScan(image).catch(()=>null);
        if(!cleaned||closed||cleaned.byteLength>40*1024*1024)return first;
        // Per-call parameters are restored by Tesseract after recognition.
        // Keep the chosen layout unless the first pass yielded no usable text.
        const retry=original.letters ? options : {...options,tessedit_pageseg_mode:layout==='11'?'6':'11'};
        const second=await request('recognize',{image:cleaned,options:retry,output},[cleaned.buffer]);
        const adjusted=scanQuality(second.data);
        first.quality.passes=2;
        if(adjusted.letters<original.letters*.8 || adjusted.confidence<Math.max(35,original.confidence-(adjusted.letters>original.letters*2?20:3)) ||
           adjusted.score<=original.score*1.015)return first;
        second.quality={...adjusted,passes:2,enhanced:true};
        return second;
      },
      terminate
    };
  } catch (error) { await terminate(); throw error; }
}

// Estimate the local paper tone on overlapping neighbourhoods. Only the
// recognition copy is changed, so the visible page and every word's geometry
// remain in the original coordinate system, including Indic vowel marks.
function flattenPaper(rgba:Uint8ClampedArray,width:number,height:number){
  const stride=48, cols=Math.ceil(width/stride),rows=Math.ceil(height/stride);
  const gray=new Uint8Array(width*height);
  let dark=0;
  for(let p=0,i=0;p<gray.length;p++,i+=4){
    gray[p]=(77*rgba[i]+150*rgba[i+1]+29*rgba[i+2])>>8;
    if(gray[p]<110)dark++;
  }
  const invert=dark>gray.length*0.62;
  const paper=new Float32Array(cols*rows);
  const bins=new Uint32Array(256);
  for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
    bins.fill(0);
    const x0=Math.max(0,c*stride-16),x1=Math.min(width,(c+1)*stride+16);
    const y0=Math.max(0,r*stride-16),y1=Math.min(height,(r+1)*stride+16);
    for(let y=y0;y<y1;y+=2)for(let x=x0;x<x1;x+=2){
      const v=gray[y*width+x];bins[invert?255-v:v]++;
    }
    let need=Math.ceil((x1-x0)/2)*Math.ceil((y1-y0)/2)*.15;
    let level=255;
    while(level>0&&(need-=bins[level])>0)level--;
    paper[r*cols+c]=level;
  }
  for(let y=0;y<height;y++){
    const row=Math.max(0,y/stride-.5),a=Math.floor(row),b=Math.min(rows-1,a+1),fy=row-a;
    for(let x=0;x<width;x++){
      const col=Math.max(0,x/stride-.5),l=Math.floor(col),r=Math.min(cols-1,l+1),fx=col-l;
      const top=paper[a*cols+l]*(1-fx)+paper[a*cols+r]*fx;
      const bottom=paper[b*cols+l]*(1-fx)+paper[b*cols+r]*fx;
      const bg=top*(1-fy)+bottom*fy;
      const i=y*width+x,ink=bg-(invert?255-gray[i]:gray[i]);
      const v=255-Math.max(0,ink-4)*3.4;
      rgba[4*i]=rgba[4*i+1]=rgba[4*i+2]=v;
    }
  }
}
async function improvedScan(image:string) {
  const bitmap=await createImageBitmap(await (await fetch(image)).blob());
  const canvas=document.createElement('canvas');
  try{
    if(bitmap.width*bitmap.height>8000000)throw Error('OCR raster too large.');
    canvas.width=bitmap.width;canvas.height=bitmap.height;
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
    ctx.drawImage(bitmap,0,0);
    const frame=ctx.getImageData(0,0,canvas.width,canvas.height);
    flattenPaper(frame.data,canvas.width,canvas.height);
    ctx.putImageData(frame,0,0);
    const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('OCR encoding failed.')),'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  }finally{bitmap.close();canvas.width=canvas.height=0;}
}
function scanQuality(data:any){
  const words=(data.blocks||[]).flatMap((b:any)=>(b.paragraphs||[]).flatMap((p:any)=>
    (p.lines||[]).flatMap((l:any)=>l.words||[])));
  let weak=0,letters=0,weighted=0;
  for(const word of words){
    const n=(String(word.text).match(/[\p{L}\p{M}\p{N}]/gu)||[]).length;
    if(!n)continue;
    const conf=Math.max(0,Math.min(100,Number(word.confidence)||0));
    if(conf<65)weak++;
    letters+=n;weighted+=n*conf;
  }
  const confidence=letters?weighted/letters:(Number(data.confidence)||0);
  return {letters,weak,confidence:Math.round(confidence),score:confidence*Math.sqrt(letters)};
}
