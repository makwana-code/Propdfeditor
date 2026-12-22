import {useEffect,useRef,useState} from 'react';
import {PDFDocument,PDFDict,PDFName} from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist';
import {cleanCopy,inspect,scanCanvas,type Box,type Ink,type Stroke} from './markRemoval';
import './cleanMarks.css';

async function preview(bytes:ArrayBuffer,index:number){
  const task=pdfjs.getDocument({data:new Uint8Array(bytes.slice(0)),isEvalSupported:false});
  const canvas=document.createElement('canvas');
  try{
    const pdf=await task.promise,p=await pdf.getPage(index);
    const base=p.getViewport({scale:1});
    const viewport=p.getViewport({scale:Math.min(2,1600/Math.max(base.width,base.height))});
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    await p.render({canvasContext:canvas.getContext('2d')!,viewport}).promise;
    const text=await p.getTextContent();
    const fingerprint=JSON.stringify(text.items.map((t:any)=>[t.str,t.transform,t.width,t.height]));
    const pixels=canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height).data;
    const blank=!pixels.some((v,i)=>i%4!==3&&v<225);
    return {url:canvas.toDataURL(),fingerprint,blank};
  }finally{canvas.width=canvas.height=0;await task.destroy().catch(()=>{});}
}

type Props={source:ArrayBuffer;current:number;count:number;large:boolean;close:()=>void;save:(b:ArrayBuffer)=>Promise<void>};
export default function CleanMarks({source,current,count,large,close,save}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const [bytes,setBytes]=useState(source),[page,setPage]=useState(current);
  const [items,setItems]=useState<ReturnType<typeof inspect>>();
  const [selected,setSelected]=useState<number[]>([]),[image,setImage]=useState('');
  const [mode,setMode]=useState('marks'),[color,setColor]=useState<Ink>('all');
  const [strokes,setStrokes]=useState<Stroke[]>([]),[protect,setProtect]=useState(false);
  const [width,setWidth]=useState(12),[zoom,setZoom]=useState(1),[threshold,setThreshold]=useState(76);
  const brush=color==='brush',drawing=brush||protect;
  function clearArea(){setBox(undefined);setStrokes([]);setProtect(false);start.current=null;}
  function bounds(){
    if(!brush)return box;
    if(!chosen||!strokes.some(s=>!s.protect))return;
    let x=chosen.width,y=chosen.height,r=0,b=0;
    for(const s of strokes)for(const [a,t] of s.points){
      const d=Math.ceil(s.width/2)+1;
      x=Math.min(x,a-d);y=Math.min(y,t-d);r=Math.max(r,a+d);b=Math.max(b,t+d);
    }
    x=Math.max(0,x);y=Math.max(0,y);
    return {x,y,w:Math.min(chosen.width,r)-x,h:Math.min(chosen.height,b)-y};
  }
  const [before,setBefore]=useState<Awaited<ReturnType<typeof preview>>>();
  const [after,setAfter]=useState<{bytes:ArrayBuffer;url:string}>();
  const [scan,setScan]=useState(''),[box,setBox]=useState<Box>();
  const [error,setError]=useState(''),[working,setWorking]=useState(false);
  const [review,setReview]=useState(false);
  const start=useRef<{x:number;y:number}|null>(null);
  const chosen=items?.images.find(x=>x.name===image);
  const reset=()=>{setAfter(undefined);setError('');setReview(false);};
  useEffect(()=>{const node=dialog.current!;node.showModal();return ()=>node.close();},[]);
  useEffect(()=>{
    let active=true;
    setItems(undefined);setBefore(undefined);setImage('');setSelected([]);setMode('marks');reset();
    void (async()=>{
      const pdf=await PDFDocument.load(bytes.slice(0),{updateMetadata:false});
      if(!active)return;
      if(pdf.context.enumerateIndirectObjects().some(([,v])=>v instanceof PDFDict&&v.has(PDFName.of('ByteRange'))&&v.has(PDFName.of('Contents'))))
        throw Error('Digitally signed PDF. Use an unsigned source to preserve signature verification.');
      const details=inspect(pdf,page);
      const view=await preview(bytes,page);
      if(!active)return;
      setItems(details);setBefore(view);
      setSelected(details.marks.filter(m=>m.kind==='Stamp').map(m=>m.index));
      if(!details.marks.length&&details.images.length){setMode('scan');setImage(details.images[0].name);}
    })().catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[bytes,page]);
  useEffect(()=>{
    let active=true;setScan('');clearArea();setZoom(1);
    if(chosen&&mode==='scan')void scanCanvas(chosen).then(c=>{
      if(active)setScan(c.toDataURL());c.width=c.height=0;
    }).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;};
  },[chosen,mode]);
  const changed=bytes!==source;
  const ready=!!before&&(mode==='marks'?!!selected.length:!!chosen&&(mode==='layer'||!!bounds()));
  async function build(){
    if(!before||!ready)return;
    setWorking(true);reset();
    try{
      const output=await cleanCopy(bytes,{page,annotations:mode==='marks'?selected:[],image:mode==='marks'?undefined:image,box:mode==='scan'?bounds():undefined,color,strokes,threshold});
      const view=await preview(output,page);
      if(view.fingerprint!==before.fingerprint)throw Error('Text or positions changed. This edit was blocked.');
      if(before.url===view.url)throw Error('No visible change. Try another selection.');
      if(mode==='layer'&&view.blank)throw Error('This image contains the page. Use scan cleanup instead.');
      setAfter({bytes:output,url:view.url});
    }catch(e){setError((e as Error).message);}finally{setWorking(false);}
  }
  async function finish(){
    setWorking(true);
    try{await save(after?.bytes||bytes);}catch(e){setError((e as Error).message);}finally{setWorking(false);}
  }
  function point(e:React.PointerEvent<HTMLDivElement>){
    const r=e.currentTarget.getBoundingClientRect();
    return {x:Math.round(Math.min(1,Math.max(0,(e.clientX-r.left)/r.width))*chosen!.width),
      y:Math.round(Math.min(1,Math.max(0,(e.clientY-r.top)/r.height))*chosen!.height)};
  }
  const canSave=after?review:changed;
  return <dialog className="clean-marks" ref={dialog} aria-label="Clean signatures and stamps" onCancel={e=>{e.preventDefault();if(!working)close();}}>
    <header><strong>Clean signatures &amp; stamps</strong><button type="button" disabled={working} onClick={close}>Cancel</button></header>
    <section>
      <fieldset disabled={working}>
        {count>1&&<label>Page (1–{count})<input type="number" key={page} defaultValue={page} min={1} max={count} disabled={!!after}
          onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}
          onBlur={e=>{const p=Number(e.target.value);if(Number.isInteger(p)&&p>=1&&p<=count)setPage(p);else e.target.value=String(page);}}/></label>}
        <label>Removal method<select value={mode} onChange={e=>{reset();setMode(e.target.value);setImage(items?.images[0]?.name||'');}}>
          <option value="marks">Stamp, handwriting or markup</option>
          <option value="layer">Separate signature or stamp image</option>
          <option value="scan">Pen, pencil or stamp on a scan</option>
        </select></label>
        {mode==='marks'?<>
          {!items?.marks.length&&<p>No separate mark found on this page.</p>}
          {items?.marks.map(m=><label className="check" key={m.index}><input type="checkbox" checked={selected.includes(m.index)} onChange={e=>{reset();setSelected(e.target.checked?[...selected,m.index]:selected.filter(i=>i!==m.index));}}/>{m.kind} · {m.index+1}</label>)}
          <p>Ink can also be a drawing. Select only the marks you want removed.</p>
        </>:<>
          <label>Page image<select value={image} onChange={e=>{reset();setImage(e.target.value);}}>
            {items?.images.map((m,i)=><option key={m.name} value={m.name}>{i+1} · {m.width} × {m.height} px</option>)}
          </select></label>
          {!chosen&&<p>No separate image found. Outlined artwork cannot be safely isolated here.</p>}
          {mode==='scan'?<>
            <label>Ink on scan<select value={color} onChange={e=>{reset();clearArea();setColor(e.target.value as Ink);}}>
              <option value="all">All colours · keep neutral print</option><option value="blue">Blue</option><option value="red">Red</option><option value="green">Green</option>
              <option value="pencil">Pencil / grey · keep dark print</option><option value="dark">Black ink · connected strokes</option><option value="brush">Black pen / any ink · trace by hand</option></select></label>
            <p>{brush?'Trace only the unwanted strokes. This also erases print under the brush. Switch to Restore to bring pixels back.':color==='dark'?'Box the whole signature with a small margin. Long connected marks inside are selected. Touching text can also be erased. Protect text first.':'Drag a box around the mark. Matching text and logos inside may change. Paint over text to protect it.'} Covered letters cannot be recovered.</p>
            {color==='pencil'&&<label>Protect shadows below {threshold}<input type="range" min="12" max="190" value={threshold} onChange={e=>{reset();setThreshold(+e.target.value);}}/></label>}
            <label>Zoom · {zoom}×<input type="range" min="1" max="8" value={zoom} onChange={e=>setZoom(+e.target.value)}/></label>
            <label className="check"><input type="checkbox" disabled={!brush&&!box} checked={protect} onChange={e=>{reset();setProtect(e.target.checked);}}/>{brush?'Restore original pixels':'Protect text with brush'}</label>
            {drawing&&<label>Brush · {width} px<input type="range" min="1" max="160" value={width} onChange={e=>setWidth(+e.target.value)}/></label>}
            <div className="cm-actions"><button disabled={!strokes.length} onClick={()=>{reset();setStrokes(strokes.slice(0,-1));}}>Undo stroke</button>
            <button onClick={()=>{reset();clearArea();}}>Clear</button></div>
            {!brush&&color!=='dark'&&chosen&&<button onClick={()=>{reset();clearArea();setBox({x:0,y:0,w:chosen.width,h:chosen.height});}}>Select entire image</button>}
          </>:<p>This removes every use of the selected image on this page. Check that the underlying text and artwork are intact.</p>}
        </>}
        <button className="primary" disabled={!ready} onClick={()=>void build()}>Preview removal</button>
        {after&&<><label className="check"><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/>I checked the text and layout</label>
          <button disabled={!review} onClick={()=>{setBytes(after.bytes);reset();}}>Keep &amp; edit another mark</button>
          <button onClick={reset}>Discard preview</button></>}
        {error&&<div role="alert">{error}</div>}
      </fieldset>
      <div className="cm-view">
        {mode==='scan'&&scan&&chosen&&!after?<figure style={{minWidth:100*zoom+'%'}}><figcaption>Source image · {drawing?(protect?'restore pixels':'trace a mark'):'drag to select'}</figcaption>
          <div className="cm-image" onPointerDown={e=>{
              if(working||!e.isPrimary||e.button!==0)return;
              reset();const p=point(e);start.current=p;e.currentTarget.setPointerCapture(e.pointerId);
              if(drawing)setStrokes(s=>[...s,{width,protect,points:[[p.x,p.y]]}]);
              else{setBox(undefined);setStrokes([]);}
            }}
            onPointerMove={e=>{
              const a=start.current;if(!a||working||!e.isPrimary)return;const b=point(e);
              if(drawing)setStrokes(s=>{const last=s[s.length-1];return !last?s:[...s.slice(0,-1),{...last,points:[...last.points,[b.x,b.y]]}];});
              else setBox({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),w:Math.abs(a.x-b.x),h:Math.abs(a.y-b.y)});
            }}
            onPointerUp={()=>start.current=null} onLostPointerCapture={()=>start.current=null} onPointerCancel={()=>start.current=null}>
            <img src={scan} draggable={false} alt="Select scan marks"/>
            <svg viewBox={'0 0 '+chosen.width+' '+chosen.height} preserveAspectRatio="none">
              {strokes.map((s,i)=><polyline key={i} points={[...s.points,[s.points[0][0]+.01,s.points[0][1]]].slice(0,s.points.length===1?2:s.points.length).map(p=>p.join(',')).join(' ')} fill="none" stroke={s.protect?'#00b997':'#f33460'} strokeOpacity=".55" strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round"/>)}
            </svg>
            {box&&<i style={{left:100*box.x/chosen.width+'%',top:100*box.y/chosen.height+'%',width:100*box.w/chosen.width+'%',height:100*box.h/chosen.height+'%'}}/>}
          </div></figure>:before&&<figure><figcaption>{changed?'Working copy':'Original page'}</figcaption><img alt="Before cleanup" src={before.url}/></figure>}
        {after&&<figure><figcaption>Cleaned preview</figcaption><img alt="After cleanup" src={after.url}/></figure>}
      </div>
    </section>
    <footer><span>{working?'Processing locally…':large?'Current page only. Save creates a new complete PDF.':'Only clean documents you are authorised to edit. The original stays unchanged.'}</span>
      <button className="primary" disabled={!canSave||working||!before} onClick={()=>void finish()}>{large?'Save complete copy':'Download clean PDF'}</button></footer>
  </dialog>;
}
