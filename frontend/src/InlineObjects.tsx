import {useEffect,useRef,useState} from 'react';
import type {PointerEvent} from 'react';
import {PDFDocument} from 'pdf-lib';
import {hasSignature} from './markRemoval';
import {objectHits, type ObjectHit,type ObjectOperation,type Rect} from './objectEditing';

type Props={bytes:ArrayBuffer;page:number;busy:boolean;status:(s:string)=>void;apply:(hit:ObjectHit,op:ObjectOperation,offset:[number,number],target?:Rect,text?:string)=>void;unsigned:()=>void;exit:()=>void};
export default function InlineObjects({bytes,page,busy,status,apply,unsigned,exit}:Props){
  const [hits,setHits]=useState<ObjectHit[]>([]),[selected,setSelected]=useState(''),[offset,setOffset]=useState<[number,number]>([0,0]);
  const [draft,setDraft]=useState<Rect|null>(null),[editing,setEditing]=useState(false),[value,setValue]=useState('');
  const [copied,setCopied]=useState<ObjectHit|null>(null);const resize=useRef<{edge:string;x:number;y:number;w:number;h:number;rect:Rect;next:Rect}|null>(null);
  const [signed,setSigned]=useState(false),[loading,setLoading]=useState(true);
  const drag=useRef<{id:string;x:number;y:number;w:number;h:number;delta:[number,number]}|null>(null);
  const layer=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let live=true;setHits([]);setSelected('');setOffset([0,0]);setSigned(false);setLoading(true);drag.current=null;resize.current=null;setCopied(null);setDraft(null);setEditing(false);
    void (async()=>{
      try{
        const sign=hasSignature(await PDFDocument.load(bytes.slice(0),{updateMetadata:false}));
        if(!live)return;
        setSigned(sign);
        if(sign){status('Digitally signed document. Create a separate unsigned working copy to edit objects.');return;}
        const items=await objectHits(bytes,page);
        if(live){setHits(items);status(items.length?'Edit object: select, drag, resize, copy object, double-click editable text.':'No separable objects detected on this page. Flattened marks cannot be individually moved.');}
      }catch(e){if(live)status('Object selection unavailable: '+(e as Error).message);}
      finally{if(live)setLoading(false);}
    })();
    return()=>{live=false;};
  },[bytes,page]);
  const hit=hits.find(h=>h.key===selected);
  function begin(e:PointerEvent<HTMLButtonElement>,h:ObjectHit){
    if(busy||loading||editing||e.button!==0)return;
    e.stopPropagation();e.preventDefault();e.currentTarget.focus();
    const r=layer.current!.getBoundingClientRect();
    setSelected(h.key);setOffset([0,0]);
    drag.current={id:h.key,x:e.clientX,y:e.clientY,w:r.width,h:r.height,delta:[0,0]};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function position(e:PointerEvent<HTMLButtonElement>,h:ObjectHit){
    const d=drag.current;if(!d||d.id!==h.key||h.deleteOnly)return;
    if(Math.abs(e.clientX-d.x)+Math.abs(e.clientY-d.y)<4&&!d.delta.some(Boolean))return;
    const x=Math.max(-h.screen[0],Math.min(1-h.screen[2],(e.clientX-d.x)/d.w));
    const y=Math.max(-h.screen[1],Math.min(1-h.screen[3],(e.clientY-d.y)/d.h));
    d.delta=[x,y];setOffset(d.delta);
  }
  function end(e:PointerEvent<HTMLButtonElement>,h:ObjectHit){
    e.stopPropagation();position(e,h);const d=drag.current;drag.current=null;setOffset([0,0]);
    if(!busy&&d?.id===h.key&&d.delta.some(Boolean))apply(h,'move',d.delta);
  }
  function remove(){if(hit&&!busy&&!loading&&!editing)apply(hit,'delete',[0,0]);}
  // The page owns the selection, not the currently focused toolbar button.
  // Capture Delete even when a pointer action or the ribbon has moved focus.
  useEffect(()=>{
    const onDelete=(event:KeyboardEvent)=>{
      if(event.key!=='Delete'||!hit||editing||event.defaultPrevented||document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'))return;
      const target=event.target;
      if(target instanceof HTMLElement&&(target.isContentEditable||target.closest('input,textarea,select,[contenteditable="true"]')))return;
      event.preventDefault();event.stopImmediatePropagation();
      if(!event.repeat&&!busy&&!loading&&!drag.current&&!resize.current)remove();
    };
    window.addEventListener('keydown',onDelete,true);
    return()=>window.removeEventListener('keydown',onDelete,true);
  });
  function copy(){if(!hit||busy||loading)return;if(hit.deleteOnly||!/^[ax]/.test(hit.key)){status('This native graphic is not a copyable independent image or annotation.');return;}setCopied(hit);status('Object copied. Press Ctrl+V or click Paste to duplicate on this page.');}
  function paste(){
    const h=copied;if(!h||busy||loading)return;
    const s=h.screen,dx=s[2]+.035<=1?.035:s[0]>=.035?-.035:0,dy=s[3]+.035<=1?.035:s[1]>=.035?-.035:0;
    if(!dx&&!dy){status('No room to offset this object.');return;}
    apply(h,'copy',[dx,dy],[s[0]+dx,s[1]+dy,s[2]+dx,s[3]+dy]);
  }
  function editText(h:ObjectHit){
    if(busy||loading)return;
    if(h.kind!=='FreeText'){status('This object is not an editable text annotation. Use Edit Text for regular PDF text; flattened image text cannot be edited directly.');return;}
    setSelected(h.key);setValue(h.text||'');setEditing(true);
  }
  function resizeStart(e:PointerEvent<HTMLButtonElement>,edge:string){
    if(!hit||hit.deleteOnly||busy||editing||loading)return;
    e.preventDefault();e.stopPropagation();e.currentTarget.focus();
    const r=layer.current!.getBoundingClientRect();
    resize.current={edge,x:e.clientX,y:e.clientY,w:r.width,h:r.height,rect:[...hit.screen],next:[...hit.screen]};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function resizeMove(e:PointerEvent<HTMLButtonElement>){
    const a=resize.current;if(!a)return;e.stopPropagation();
    const dx=(e.clientX-a.x)/a.w,dy=(e.clientY-a.y)/a.h,[l,t,r,b]=a.rect;
    const minX=Math.min(.015,(r-l)*.5),minY=Math.min(.015,(b-t)*.5);
    a.next=[a.edge.includes('w')?Math.max(0,Math.min(r-minX,l+dx)):l,a.edge.includes('n')?Math.max(0,Math.min(b-minY,t+dy)):t,a.edge.includes('e')?Math.max(l+minX,Math.min(1,r+dx)):r,a.edge.includes('s')?Math.max(t+minY,Math.min(1,b+dy)):b];
    setDraft(a.next);
  }
  function resizeEnd(e:PointerEvent<HTMLButtonElement>){
    e.stopPropagation();resizeMove(e);const a=resize.current;resize.current=null;setDraft(null);
    if(hit&&a&&!busy&&a.next.some((v,i)=>Math.abs(v-a.rect[i])>.001))apply(hit,'resize',[0,0],a.next);
  }
  return <div ref={layer} className="inline-object-layer" aria-label="Objects on current page" aria-busy={loading||busy}
    style={{position:'absolute',inset:0,zIndex:40,pointerEvents:'none'}}
    onKeyDown={e=>{if(editing)return;const key=e.key.toLowerCase();if((e.ctrlKey||e.metaKey)&&key==='c'){e.preventDefault();e.stopPropagation();copy();}else if((e.ctrlKey||e.metaKey)&&key==='v'){e.preventDefault();e.stopPropagation();paste();}else if(e.key==='Escape'&&!busy){e.preventDefault();e.stopPropagation();exit();}}}
    onClick={e=>e.stopPropagation()} onContextMenu={e=>{e.stopPropagation();e.preventDefault();}}>
   {hits.slice().sort((a,b)=>((b.screen[2]-b.screen[0])*(b.screen[3]-b.screen[1]))-((a.screen[2]-a.screen[0])*(a.screen[3]-a.screen[1]))).map(h=>{
     const active=h.key===selected,[l,t,r,b]=active&&draft?draft:h.screen;
     const [dx,dy]=active?offset:[0,0];
     return <button type="button" key={h.key} className={'inline-object-hit'+(active?' selected':'')} aria-label={'Select '+h.label} aria-pressed={active} title={h.label+(h.deleteOnly?' · Delete to remove':' · drag to move or Delete')} disabled={busy||loading}
       style={{position:'absolute',left:(l+dx)*100+'%',top:(t+dy)*100+'%',width:(r-l)*100+'%',height:(b-t)*100+'%',border:active?'2px solid #1764bc':'1px dashed #3580c9',background:active?'rgba(38,113,210,.14)':'rgba(38,113,210,.025)',padding:0,pointerEvents:'auto',cursor:busy?'wait':h.deleteOnly?'pointer':'grab',touchAction:'none',zIndex:active?2:1}}
       onPointerDown={e=>begin(e,h)} onPointerMove={e=>position(e,h)} onPointerUp={e=>end(e,h)}
       onPointerCancel={()=>{drag.current=null;setOffset([0,0]);}} onClick={()=>setSelected(h.key)} onDoubleClick={()=>editText(h)} />;
   })}
   {hit&&!offset.some(Boolean)&&!editing&&(()=>{
     const [l,t,r,b]=draft||hit.screen;
     const handles=['nw','n','ne','e','se','s','sw','w'];
     const point=(edge:string)=>[edge.includes('w')?l:edge.includes('e')?r:(l+r)/2,edge.includes('n')?t:edge.includes('s')?b:(t+b)/2];
     return <>{!hit.deleteOnly&&handles.map(edge=>{const [x,y]=point(edge);return <button key={edge} type="button" aria-label={'Resize object '+edge} disabled={busy} style={{position:'absolute',left:x*100+'%',top:y*100+'%',width:10,height:10,transform:'translate(-50%,-50%)',padding:0,background:'#fff',border:'1.5px solid #1764bc',pointerEvents:'auto',zIndex:5,cursor:edge+'-resize',touchAction:'none'}} onPointerDown={e=>resizeStart(e,edge)} onPointerMove={resizeMove} onPointerUp={resizeEnd} onPointerCancel={()=>{resize.current=null;setDraft(null);}}/>})}
       {!draft&&<div style={{position:'absolute',left:Math.min(l,.65)*100+'%',top:Math.min(b+.012,.94)*100+'%',display:'flex',gap:3,flexWrap:'wrap',pointerEvents:'auto',zIndex:6,background:'#fff',padding:3,border:'1px solid #a6b7cd',borderRadius:4,boxShadow:'0 2px 8px #0002'}}>
         <button type="button" disabled={busy} aria-label="Delete selected PDF object" onClick={remove} style={{color:'#a61c26'}}>Delete object</button>
         {!hit.deleteOnly&&/^[ax]/.test(hit.key)&&<button type="button" disabled={busy} onClick={copy}>Copy</button>}
         {hit.kind==='FreeText'&&<button type="button" disabled={busy} onClick={()=>editText(hit)}>Edit text</button>}
         <button type="button" disabled={busy||!copied} onClick={paste}>Paste</button>
       </div>}
     </>;
   })()}
   {editing&&hit&&<div style={{position:'absolute',left:Math.min(hit.screen[0],.55)*100+'%',top:Math.min(hit.screen[1],.70)*100+'%',width:Math.max(30,(hit.screen[2]-hit.screen[0])*100)+'%',zIndex:8,pointerEvents:'auto',background:'#fff',border:'2px solid #1764bc',padding:6,boxSizing:'border-box'}}>
     <textarea autoFocus aria-label="Edit object text" style={{width:'100%',minHeight:80,boxSizing:'border-box'}} value={value} onChange={e=>setValue(e.target.value)}/>
     <button type="button" disabled={busy||!value.trim()} onClick={()=>{setEditing(false);apply(hit,'text',[0,0],undefined,value);}}>Apply text</button>
     <button type="button" onClick={()=>setEditing(false)}>Cancel</button>
   </div>}
   {signed&&<button type="button" disabled={busy} onClick={unsigned} style={{position:'absolute',top:8,left:8,pointerEvents:'auto',background:'#fff2da',color:'#784410',padding:8,border:'1px solid #b98836',borderRadius:4}}>Create unsigned working copy</button>}
  </div>;
}
