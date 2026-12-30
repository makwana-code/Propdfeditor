import {useEffect,useRef,useState,useMemo} from 'react';
import type {PointerEvent as ReactPointerEvent} from 'react';
import {objectHits,editObject,verifyObjectPixels} from './objectEditing';
import type {ObjectHit} from './objectEditing';
import {PDFDocument} from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist';
import {universalCopy,universalInk,hasSignature,unsignedCopy} from './markRemoval';
import {pageGroups} from './studioDialog';
import './cleanMarks.css';

type Props={objectMode?:boolean;nativeId?:string;source?:ArrayBuffer;current:number;count:number;close:()=>void;save:(b:ArrayBuffer)=>Promise<void>;download:(b:Blob,name:string)=>void};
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

export default function CleanMarks({objectMode=false,nativeId:sessionId,source,current,count,close,save,download}:Props){
  const [owned,setOwned]=useState<string>();
  const nativeId=sessionId||owned;
  const dialog=useRef<HTMLDialogElement>(null),stop=useRef(false);
  const [input,setInput]=useState<Input|undefined>(source||nativeId?{data:source||new ArrayBuffer(0),count,photo:false,name:''}:undefined);
  const [selection,setSelection]=useState('all'),[index,setIndex]=useState(current);
  const [result,setResult]=useState<Result>(),[view,setView]=useState<string[]>([]);
  const [review,setReview]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState('');
  const [zoom,setZoom]=useState(1);
  const [manual,setManual]=useState(objectMode),[objects,setObjects]=useState<ObjectHit[]>([]),[object,setObject]=useState('');
  const [offset,setOffset]=useState<[number,number]>([0,0]),[redo,setRedo]=useState<[number,number]|null>(null);
  const [op,setOp]=useState<'move'|'delete'>('delete');
  const drag=useRef<{key:string;x:number;y:number;w:number;h:number;base:[number,number]}|null>(null);
  const [objectLoading,setObjectLoading]=useState(false);
  const [signed,setSigned]=useState(false),[unsigned,setUnsigned]=useState(false);
  useEffect(()=>{
    let active=true;setObject('');setObjects([]);setOffset([0,0]);setRedo(null);setOp('delete');setSigned(false);setObjectLoading(false);
    if(input&&!nativeId&&!input.photo){
      void PDFDocument.load(input.data.slice(0),{updateMetadata:false}).then(async pdf=>{
        if(!active)return;
        const sign=hasSignature(pdf);setSigned(sign);
        if(manual&&!sign){
          setObjectLoading(true);
          const items=await objectHits(input.data,index);
          if(active)setObjects(items);
        }
      }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setObjectLoading(false);});
    }
    return()=>{active=false;};
  },[input,index,nativeId,manual]);

  function selectObject(key:string){
    setObject(key);setOffset([0,0]);setRedo(null);setOp('delete');
  }
  function beginDrag(e:ReactPointerEvent<HTMLButtonElement>,hit:ObjectHit){
    if(busy||result)return;
    e.preventDefault();e.stopPropagation();e.currentTarget.focus();
    const area=e.currentTarget.parentElement!.getBoundingClientRect();
    const base=object===hit.key?offset:[0,0] as [number,number];
    if(object!==hit.key)selectObject(hit.key);
    drag.current={key:hit.key,x:e.clientX,y:e.clientY,w:area.width,h:area.height,base};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function updateDrag(e:ReactPointerEvent<HTMLButtonElement>,hit:ObjectHit){
    const d=drag.current;if(!d||d.key!==hit.key)return;
    const x=Math.max(-hit.screen[0],Math.min(1-hit.screen[2],d.base[0]+(e.clientX-d.x)/d.w));
    const y=Math.max(-hit.screen[1],Math.min(1-hit.screen[3],d.base[1]+(e.clientY-d.y)/d.h));
    if(Math.abs(e.clientX-d.x)+Math.abs(e.clientY-d.y)>2){setOffset([x,y]);setOp('move');setRedo(null);}
  }
  function endDrag(){drag.current=null;}
  const token=useRef('');
  const discard=()=>{
    const key=token.current;token.current='';
    if(nativeId&&key)void window.proPdfDesktop!.batchCleanup(nativeId,'discard',key).catch(()=>{});
  };
  useEffect(()=>()=>discard(),[nativeId]);
  useEffect(()=>()=>{if(owned)void window.proPdfDesktop!.closePdf(owned).catch(()=>{});},[owned]);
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
    async function views(){
      if(!nativeId)return Promise.all([show(input!.data),...(result?[show(result.output)]:[])]);
      const api=window.proPdfDesktop!;
      const original=await api.previewPage(nativeId,index-1);
      const before=await renderPage(new Uint8Array(original).buffer,1);
      if(!active||!result)return [before];
      if(!result.changed.includes(index))return [before,before];
      const group=await api.batchCleanup(nativeId,'preview',token.current,index);
      return [before,await renderPage(new Uint8Array(group.bytes).buffer,group.page)];
    }
    void views().then(v=>{if(active)setView(v);})
      .catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;urls.forEach(url=>URL.revokeObjectURL(url));};
  },[input,index,result]);
  const {pages,reason}=useMemo(()=>{
    if(!input)return {pages:[] as number[],reason:''};
    try{
      const pages=/^all$/i.test(selection.trim())?Array.from({length:input.count},(_,i)=>i+1):pageGroups(selection,input.count,false)[0];
      return {pages,reason:''};
    }catch(e){return {pages:[] as number[],reason:(e as Error).message};}
  },[selection,input]);
  async function choose(file?:File){
    if(!file)return;
    reset();setBusy('Opening…');setInput(undefined);setUnsigned(false);setManual(objectMode);setOwned(undefined);
    try{
      if(objectMode&&(!/\.pdf$/i.test(file.name)||file.size>100*1024**2))throw Error('Remove Object requires a PDF up to 100 MiB.');
      if(file.size>100*1024**2&&/\.pdf$/i.test(file.name)&&window.proPdfDesktop?.routeLocalPdf){
        const opened=await window.proPdfDesktop.routeLocalPdf(file,false);
        if(opened){
          setOwned(opened.documentId);
          setInput({data:new ArrayBuffer(0),count:opened.pageCount,name:file.name,photo:false});
          setSelection('all');setIndex(1);return;
        }
      }
      if(file.size>256*1024**2)throw Error('Open this file in the desktop editor.');
      const data=await file.arrayBuffer(),photo=!/\.pdf$/i.test(file.name);
      if(photo&&!/\.(png|jpe?g|webp)$/i.test(file.name))throw Error('Choose a PDF, PNG, JPEG or WebP.');
      const total=photo?1:(await PDFDocument.load(data.slice(0),{updateMetadata:false})).getPageCount();
      setInput({data,count:total,photo,name:file.name});setSelection('all');setIndex(1);
    }catch(e){setError((e as Error).message);}finally{setBusy('');}
  }
  async function processGroups(id:string,pages:number[],update:(n:number,s:string)=>void):Promise<Result>{
    const api=window.proPdfDesktop!;
    const order=[...pages].sort((a,b)=>a-b);
    const summary:Result={output:new ArrayBuffer(0),changed:[],skipped:[],rendered:[],marks:0,scans:0};
    const job=await api.batchCleanup(id,'begin');
    token.current=job.token;
    if(job.count!==input?.count)throw Error('Document changed. Reopen the PDF.');
    for(let i=0;i<order.length;){
      const first=order[i];
      let end=first;
      while(end-first<15&&order[i+end-first+1]===end+1)end++;
      let block:Result,data:ArrayBuffer;
      for(;;){
        update(first,'Reading');
        const group=await api.batchCleanup(id,'extract',job.token,first,end);
        end=group.end;
        data=new Uint8Array(group.bytes).buffer;
        const local=Array.from({length:end-first+1},(_,j)=>j+1);
        block=await universalCopy(data,local,n=>update(first+n-1,'Cleaning'),true);
        if(block.output.byteLength<=192*1024**2||first===end)break;
        end=Math.floor((first+end)/2);
      }
      if(block.changed.length){
        update(first,'Checking');
        // Verify against the exact isolated source even after reducing a group.
        await verify(data,block,n=>update(first+n-1,'Checking'));
      }
      await api.batchCleanup(id,'stage',job.token,block.changed.length?new Uint8Array(block.output):null);
      for(const key of ['changed','rendered','skipped'] as const)
        for(const page of block[key]||[])summary[key]!.push(first+page-1);
      summary.marks+=block.marks;summary.scans+=block.scans;i+=end-first+1;
    }
    if(!summary.changed.length)throw Error('No removable marks detected across the selected pages. Original unchanged.');
    return summary;
  }
  async function build(){
    if(!input||!pages.length)return;
    reset();stop.current=false;setBusy('Preparing…');
    function update(n:number,phase:string){
      if(stop.current)throw Error('Cancelled. Original unchanged.');
      setBusy(phase+' page '+n+' of '+input!.count+' · '+pages.length+' selected');
    }
    try{
      if(signed)throw Error('Create an unsigned copy before cleaning signature fields.');
      if(manual){
        const hit=objects.find(o=>o.key===object);
        if(!hit||nativeId||input.photo)throw Error('Select a supported object.');
        if(hit.key.startsWith('g')&&!window.confirm((op==='move'?'Move':'Delete')+' this entire independent graphic object? Review the result before saving.'))return;
        if(op==='move'&&!offset.some(Boolean))throw Error('Drag the selected object to its new position.');
        const output=await editObject(input.data,index,hit,op,offset);
        const r={output,changed:[index],marks:hit.key.startsWith('a')?1:0,scans:0,skipped:[]};
        await verify(input.data,r,n=>update(n,'Checking text and geometry'));
        await verifyObjectPixels(input.data,output,index,hit,op==='move'?offset:null);
        setSelection(String(index));setView([]);setResult(r);return;
      }
      const r=nativeId?await processGroups(nativeId,pages,update):input.photo?await cleanPhoto(input):await universalCopy(input.data,pages,n=>update(n,'Cleaning'));
      if(!nativeId&&!input.photo)await verify(input.data,r,n=>update(n,'Checking'));
      if(!stop.current){setView([]);setIndex(pages[0]);setResult(r);}else discard();
    }catch(e){discard();setError((e as Error).message);}finally{setBusy('');}
  }
  async function makeUnsigned(){
    if(!input||nativeId||!signed)return;
    if(!window.confirm('Create a separate UNSIGNED copy? All digital signature fields and their appearances will be removed. The original signatures will not be valid on the edited copy. The original file stays unchanged.'))return;
    reset();setBusy('Creating unsigned copy…');
    try{
      const {output,removed}=await unsignedCopy(input.data);
      const name=(input.name||'document.pdf').replace(/\.pdf$/i,'')+'-unsigned.pdf';
      download(new Blob([output],{type:'application/pdf'}),name);
      setInput({...input,data:output,name});setUnsigned(true);setSigned(false);
      setError('Unsigned copy downloaded. '+removed+' signature field(s) removed. You can now clean other marks.');
    }catch(e){setError((e as Error).message);}finally{setBusy('');}
  }
  async function finish(){
    if(!result||!input||!review)return;
    setError('');setBusy('Saving…');
    try{
      if(nativeId){
        const saved=await window.proPdfDesktop!.batchCleanup(nativeId,'save',token.current);
        if(saved){token.current='';close();}
      }else if(!input.name)await save(result.output);
      else{
        const mime=input.photo?'image/png':'application/pdf';
        download(new Blob([result.output],{type:mime}),input.name.replace(/\.[^.]+$/,'')+'-clean.'+(input.photo?'png':'pdf'));
        close();
      }
    }catch(e){setError((e as Error).message);}finally{setBusy('');}
  }
  const list=objectMode&&!result&&input?Array.from({length:input.count},(_,i)=>i+1):pages;
  const at=list.indexOf(index);
  return <dialog className="clean-marks" ref={dialog} aria-label={objectMode?"Remove Object":"Universal cleanup"} onCancel={e=>{e.preventDefault();if(!busy)close();else stop.current=true;}} onKeyDown={e=>{if(e.key==='Delete'&&manual&&object&&!busy&&!result&&!(e.target instanceof HTMLInputElement)&&!(e.target instanceof HTMLSelectElement)){e.preventDefault();setOp('delete');setOffset([0,0]);}}}>
    <header><strong>{objectMode?"Remove Object · Move or Delete":"Universal sign, stamp & markup removal"}</strong>
      <button disabled={busy==='Saving…'} onClick={()=>{if(busy)stop.current=true;else close();}}>{busy?'Stop':'Cancel'}</button></header>
    <section>
      <fieldset disabled={!!busy}>
        {!nativeId&&<label className="cm-file">{objectMode?'Choose PDF':input?'Choose another PDF or photo':'Open PDF or photo'}<input type="file" accept={objectMode?'.pdf':'.pdf,.jpg,.jpeg,.png,.webp'} onChange={e=>{void choose(e.target.files?.[0]);e.target.value='';}}/></label>}
        {input?.name&&<p className="cm-name">{input.name}</p>}
        {input&&!input.photo&&<>
            {signed&&<div className="cm-warning"><p>Digital signature fields detected. Editing invalidates the original signatures. Keep the signed PDF and create a separate unsigned working copy.</p><button onClick={()=>void makeUnsigned()}>Create unsigned copy</button></div>}
            {unsigned&&<p>Working on unsigned copy.</p>}
            {!nativeId&&!signed&&!result&&<><label className="check"><input type="checkbox" checked={manual} disabled={objectMode} onChange={e=>{reset();setManual(e.target.checked);}}/>Select individual object</label>
              {manual&&<>{objectLoading?<p>Finding independent objects…</p>:<p>Click an outlined logo, image or mark. Drag it to move. Press Delete to select removal, then preview.</p>}
                <label>Object on preview page<select value={object} onChange={e=>selectObject(e.target.value)}><option value="">Choose object</option>{objects.map(o=><option key={o.key} value={o.key}>{o.label}</option>)}</select></label>
                {!objectLoading&&!objects.length&&<p>No independent graphics or annotation objects detected. Flattened scan marks require automatic cleanup or redaction.</p>}
                {object&&<><label>Action<select value={op} onChange={e=>{setOp(e.target.value as 'move'|'delete');if(e.target.value==='delete')setOffset([0,0]);}}><option value="delete">Delete selected object</option><option value="move">Move selected object</option></select></label>
                  <div className="cm-actions"><button disabled={!offset.some(Boolean)} onClick={()=>{setRedo(offset);setOffset([0,0]);}}>Undo move</button><button disabled={!redo} onClick={()=>{if(redo){setOp('move');setOffset(redo);setRedo(null);}}}>Redo move</button></div>
                </>}
              </>}</>}


            {!objectMode&&<><strong style={{fontSize:16}}>{pages.length===input.count?'All '+input.count+' pages':pages.length+' of '+input.count+' pages'}</strong>
            <label>Pages (1–{input.count})<input type="text" aria-label="Pages to clean" placeholder="1, 3, 8-15, 50" value={selection}
              onFocus={e=>e.currentTarget.select()} onChange={e=>{reset();setSelection(e.target.value);}}
              onBlur={()=>{if(pages.length&&!pages.includes(index))setIndex(pages[0]);}}/></label>
            <div className="cm-actions"><button onClick={()=>{reset();setSelection('all');setIndex(1);}} aria-pressed={pages.length===input.count} className={pages.length===input.count?'primary':''}>All pages</button>
            <button onClick={()=>{reset();setSelection(String(index));}}>Current only</button></div>
            <p>{reason||'Preview removal checks every selected page in one click. Enter a range to limit cleanup.'}</p></>}
            {objectMode&&<p>Only the selected object on the preview page is edited. Text, geometry and surrounding pixels are verified before download.</p>}
        </>}
        {input&&<>
          <button className="primary" disabled={!pages.length||!!result||signed||(manual&&!object)} onClick={()=>void build()}>{manual&&op==='move'?'Preview move':'Preview removal'}</button>
          {result&&<>
            <button onClick={()=>{discard();reset();if(objectMode)setSelection('all');}}>Change selection</button>
            <p role="status">{pages.length} checked · {result.changed.length} changed · {pages.length-result.changed.length} unchanged<br/>{result.marks} annotations · {result.scans} images</p>
            {!!result.rendered?.length&&<p>Visual cleanup on {result.rendered.length} page(s). Original scan data remains in the PDF. Review before saving.</p>}
            {result.skipped.length>0&&<p className="cm-warning">Some images skipped on pages {result.skipped.join(', ')}.</p>}
          </>}
          {!!list.length&&!input.photo&&<div className="cm-actions">
            <button aria-label="Previous preview" disabled={at<=0} onClick={()=>setIndex(list[at-1])}>‹</button>
            <label>{result?'Page':'Preview'}<input aria-label="Preview page" type="number" key={index} defaultValue={index} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}} onBlur={e=>{const n=Number(e.target.value);if(list.includes(n))setIndex(n);else e.target.value=String(index);}}/></label>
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
            <figcaption>{i?(result?.changed.includes(index)?'Cleaned preview':'Unchanged'):'Original'}{!input.photo?' · '+index:''}</figcaption>
            <div className="cm-page"><img src={url} alt={i?'After cleanup':'Before cleanup'}/>
              {manual&&!result&&!signed&&!i&&objects.map(hit=>{
                const selected=object===hit.key,shift=selected&&op==='move'?offset:[0,0];
                const r=hit.screen;
                return <button type="button" key={hit.key} aria-label={'Select '+hit.label} title={hit.label} className={'cm-object '+(selected?'selected':'')} style={{left:(r[0]+shift[0])*100+'%',top:(r[1]+shift[1])*100+'%',width:(r[2]-r[0])*100+'%',height:(r[3]-r[1])*100+'%'}} onPointerDown={e=>beginDrag(e,hit)} onPointerMove={e=>updateDrag(e,hit)} onPointerUp={endDrag} onPointerCancel={endDrag} onClick={()=>{if(object!==hit.key)selectObject(hit.key);}}/>;
              })}
            </div></figure>)}
      </div>
    </section>
    <footer><span>{busy||'Only selected pages are processed. The original stays unchanged.'}</span>
      <button className="primary" disabled={!review||!!busy||!result||view.length!==2} onClick={()=>void finish()}>{input?.photo?'Download clean photo':nativeId?'Save complete copy':'Download clean PDF'}</button></footer>
  </dialog>;
}
