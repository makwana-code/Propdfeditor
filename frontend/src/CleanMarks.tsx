import {useEffect,useRef,useState} from 'react';
import {PDFDocument} from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist';
import {universalCopy,universalInk} from './markRemoval';
import {pageGroups} from './studioDialog';
import './cleanMarks.css';

type Props={source?:ArrayBuffer;current:number;count:number;large:boolean;close:()=>void;save:(b:ArrayBuffer)=>Promise<void>;download:(b:Blob,name:string)=>void};
type Input={data:ArrayBuffer;name:string;count:number;photo:boolean};
type Result={rendered?:number[];output:ArrayBuffer;changed:number[];skipped:number[];marks:number;scans:number};
const openPdf=(data:ArrayBuffer)=>pdfjs.getDocument({data:new Uint8Array(data.slice(0)),isEvalSupported:false});
async function verify(source:ArrayBuffer,result:Result,progress:(n:number)=>void){
  const a=openPdf(source),b=openPdf(result.output);
  async function fingerprint(doc:pdfjs.PDFDocumentProxy,num:number){
    const p=await doc.getPage(num);
    try{
      const text=await p.getTextContent();
      return JSON.stringify([p.view,p.rotate,p.userUnit,text.items.map((t:any)=>[t.str,t.transform,t.width,t.height])]);
    }finally{p.cleanup();}
  }
  try{
    const [left,right]=await Promise.all([a.promise,b.promise]);
    for(const n of result.changed){
      progress(n);
      if(await fingerprint(left,n)!==await fingerprint(right,n))throw Error('Page '+n+' text or layout changed. Export blocked.');
    }
  }finally{await Promise.allSettled([a.destroy(),b.destroy()]);}
}

async function renderPage(data:ArrayBuffer,num:number){
  const task=openPdf(data),c=document.createElement('canvas');
  try{
    const pdf=await task.promise,p=await pdf.getPage(num);
    const base=p.getViewport({scale:1});
    const viewport=p.getViewport({scale:Math.min(2,1600/Math.max(base.width,base.height))});
    c.width=Math.ceil(viewport.width);c.height=Math.ceil(viewport.height);
    await p.render({canvasContext:c.getContext('2d')!,viewport}).promise;
    return c.toDataURL();
  }finally{c.width=c.height=0;await task.destroy().catch(()=>{});}
}

async function cleanPhoto(input:Input):Promise<Result>{
  const bitmap=await createImageBitmap(new Blob([input.data]));
  const c=document.createElement('canvas');
  try{
    if(bitmap.width*bitmap.height>16000000||Math.max(bitmap.width,bitmap.height)>16000)throw Error('Photo exceeds the 16 MP or 16,000 px limit.');
    c.width=bitmap.width;c.height=bitmap.height;
    c.getContext('2d',{willReadFrequently:true})!.drawImage(bitmap,0,0);
    if(!universalInk(c))throw Error('No supported marks detected on light paper.');
    const blob=await new Promise<Blob>((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('Could not export PNG.')),'image/png'));
    return {output:await blob.arrayBuffer(),changed:[1],marks:0,scans:1,skipped:[]};
  }finally{bitmap.close();c.width=c.height=0;}
}

export default function CleanMarks({source,current,count,large,close,save,download}:Props){
  const dialog=useRef<HTMLDialogElement>(null),stop=useRef(false);
  const [input,setInput]=useState<Input|undefined>(source?{data:source,count,photo:false,name:''}:undefined);
  const [selection,setSelection]=useState(String(current)),[index,setIndex]=useState(current);
  const [result,setResult]=useState<Result>(),[view,setView]=useState<string[]>([]);
  const [review,setReview]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState('');
  const [zoom,setZoom]=useState(1);
  const reset=()=>{setResult(undefined);setReview(false);setError('');};
  useEffect(()=>{const d=dialog.current!;d.showModal();return ()=>d.close();},[]);
  useEffect(()=>{
    setView([]);if(!input)return;
    let active=true;
    const urls:string[]=[];
    async function show(data:ArrayBuffer){
      if(!input!.photo)return renderPage(data,index);
      const url=URL.createObjectURL(new Blob([data]));urls.push(url);return url;
    }
    void Promise.all([show(input.data),...(result?[show(result.output)]:[])]).then(v=>{if(active)setView(v);})
      .catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;urls.forEach(url=>URL.revokeObjectURL(url));};
  },[input,index,result]);
  let pages:number[]=[],reason='';
  if(input)try{
    pages=/^all$/i.test(selection.trim())?Array.from({length:input.count},(_,i)=>i+1):pageGroups(selection,input.count,false)[0];
  }catch(e){reason=(e as Error).message;}
  async function choose(file?:File){
    if(!file)return;
    reset();setBusy('Opening…');setInput(undefined);
    try{
      if(file.size>256*1024**2)throw Error('Open PDFs over 256 MiB in the main editor.');
      const data=await file.arrayBuffer(),photo=!/\.pdf$/i.test(file.name);
      if(photo&&!/\.(png|jpe?g|webp)$/i.test(file.name))throw Error('Choose a PDF, PNG, JPEG or WebP.');
      const total=photo?1:(await PDFDocument.load(data.slice(0),{updateMetadata:false})).getPageCount();
      setInput({data,count:total,photo,name:file.name});setSelection('1');setIndex(1);
    }catch(e){setError((e as Error).message);}finally{setBusy('');}
  }
  async function build(){
    if(!input||!pages.length)return;
    reset();stop.current=false;setBusy('Preparing…');
    function update(n:number,phase:string){
      if(stop.current)throw Error('Cancelled. Original unchanged.');
      setBusy(phase+' page '+n+' of '+input!.count);
    }
    try{
      const r=input.photo?await cleanPhoto(input):await universalCopy(input.data,pages,n=>update(n,'Cleaning'));
      if(!input.photo)await verify(input.data,r,n=>update(n,'Checking'));
      if(!stop.current){setView([]);setIndex(r.changed[0]);setResult(r);}
    }catch(e){setError((e as Error).message);}finally{setBusy('');}
  }
  async function finish(){
    if(!result||!input||!review)return;
    setBusy('Saving…');
    try{
      if(!input.name)await save(result.output);
      else{
        const mime=input.photo?'image/png':'application/pdf';
        download(new Blob([result.output],{type:mime}),input.name.replace(/\.[^.]+$/,'')+'-clean.'+(input.photo?'png':'pdf'));
        close();
      }
    }catch(e){setError((e as Error).message);}finally{setBusy('');}
  }
  const list=result?.changed||pages;
  const at=list.indexOf(index);
  return <dialog className="clean-marks" ref={dialog} aria-label="Universal cleanup" onCancel={e=>{e.preventDefault();if(!busy)close();else stop.current=true;}}>
    <header><strong>Universal sign, stamp &amp; markup removal</strong>
      <button onClick={()=>{if(busy)stop.current=true;else close();}}>{busy?'Stop':'Cancel'}</button></header>
    <section>
      <fieldset disabled={!!busy}>
        {!large&&<label className="cm-file">{input?'Choose another PDF or photo':'Open PDF or photo'}<input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={e=>{void choose(e.target.files?.[0]);e.target.value='';}}/></label>}
        {input?.name&&<p className="cm-name">{input.name}</p>}
        {input&&!input.photo&&<>
          {large?<p>Isolated large-file page. Saving updates this page in a new complete PDF.</p>:<>
            <label>Pages (1–{input.count})<input type="text" aria-label="Pages to clean" placeholder="1, 3, 8-15, 50" value={selection}
              onChange={e=>{reset();setSelection(e.target.value);}}
              onBlur={()=>{if(pages.length&&!pages.includes(index))setIndex(pages[0]);}}/></label>
            <div className="cm-actions"><button onClick={()=>{reset();setSelection('all');setIndex(1);}}>All pages</button>
            <button onClick={()=>{reset();setSelection(String(index));}}>This page</button></div>
            <p>{reason||pages.length+' selected · e.g. 1, 3, 8-15, 50'}</p>
          </>}
        </>}
        {input&&<>
          <button className="primary" disabled={!pages.length||!!result} onClick={()=>void build()}>Preview removal</button>
          {result&&<>
            <button onClick={reset}>Change selection</button>
            <p role="status">{result.changed.length} changed · {pages.length-result.changed.length} unchanged<br/>{result.marks} annotations · {result.scans} images</p>
            {!!result.rendered?.length&&<p>Visual cleanup on {result.rendered.length} page(s). Original scan data remains in the PDF. Review before saving.</p>}
            {result.skipped.length>0&&<p className="cm-warning">Some images skipped on pages {result.skipped.join(', ')}.</p>}
          </>}
          {!!list.length&&!input.photo&&<div className="cm-actions">
            <button aria-label="Previous preview" disabled={at<=0} onClick={()=>setIndex(list[at-1])}>‹</button>
            <label>{result?'Changed':'Preview'}<input aria-label="Preview page" type="number" key={index} defaultValue={index} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}} onBlur={e=>{const n=Number(e.target.value);if(list.includes(n))setIndex(n);else e.target.value=String(index);}}/></label>
            <button aria-label="Next preview" disabled={at>=list.length-1} onClick={()=>setIndex(list[at+1])}>›</button></div>}
          <label>Zoom · {zoom}×<input type="range" min="1" max="4" value={zoom} onChange={e=>setZoom(+e.target.value)}/></label>
          <p>Review scans closely. Faint print, coloured logos and drawings may change. Overlapping or hidden letters cannot be reconstructed.</p>
          {result&&<label className="check"><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/>I checked the text and layout</label>}
        </>}
        {error&&<div role="alert">{error}</div>}
      </fieldset>
      <div className="cm-view">
        {!input?<p>Choose a PDF or a photo of a document to start.</p>:!view.length?<p>Loading preview…</p>:
          view.map((url,i)=><figure key={i} style={{minWidth:'calc('+100*zoom/view.length+'% - 8px)'}}>
            <figcaption>{i?'Cleaned preview':'Original'}{!input.photo?' · '+index:''}</figcaption>
            <img src={url} alt={i?'After cleanup':'Before cleanup'}/></figure>)}
      </div>
    </section>
    <footer><span>{busy||'Only selected pages are processed. The original stays unchanged.'}</span>
      <button className="primary" disabled={!review||!!busy||!result||view.length!==2||!!error} onClick={()=>void finish()}>{input?.photo?'Download clean photo':large?'Save complete copy':'Download clean PDF'}</button></footer>
  </dialog>;
}
