import {useEffect,useRef,useState} from 'react';
import type {PointerEvent} from 'react';
import {PDFDocument} from 'pdf-lib';
import {hasSignature} from './markRemoval';
import {objectHits, type ObjectHit} from './objectEditing';

type Props={bytes:ArrayBuffer;page:number;busy:boolean;status:(s:string)=>void;apply:(hit:ObjectHit,op:'move'|'delete',offset:[number,number])=>void;unsigned:()=>void;exit:()=>void};
export default function InlineObjects({bytes,page,busy,status,apply,unsigned,exit}:Props){
  const [hits,setHits]=useState<ObjectHit[]>([]),[selected,setSelected]=useState(''),[offset,setOffset]=useState<[number,number]>([0,0]);
  const [signed,setSigned]=useState(false),[loading,setLoading]=useState(true);
  const drag=useRef<{id:string;x:number;y:number;w:number;h:number;delta:[number,number]}|null>(null);
  const layer=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let live=true;setHits([]);setSelected('');setOffset([0,0]);setSigned(false);setLoading(true);drag.current=null;
    void (async()=>{
      try{
        const sign=hasSignature(await PDFDocument.load(bytes.slice(0),{updateMetadata:false}));
        if(!live)return;
        setSigned(sign);
        if(sign){status('Digitally signed document. Create a separate unsigned working copy to edit objects.');return;}
        const items=await objectHits(bytes,page);
        if(live){setHits(items);status(items.length?'Remove Object: click an outline, drag to move or press Delete.':'No separable objects detected on this page. Flattened marks cannot be individually moved.');}
      }catch(e){if(live)status('Object selection unavailable: '+(e as Error).message);}
      finally{if(live)setLoading(false);}
    })();
    return()=>{live=false;};
  },[bytes,page]);
  const hit=hits.find(h=>h.key===selected);
  function begin(e:PointerEvent<HTMLButtonElement>,h:ObjectHit){
    if(busy||loading||e.button!==0)return;
    e.stopPropagation();e.preventDefault();e.currentTarget.focus();
    const r=layer.current!.getBoundingClientRect();
    setSelected(h.key);setOffset([0,0]);
    drag.current={id:h.key,x:e.clientX,y:e.clientY,w:r.width,h:r.height,delta:[0,0]};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function position(e:PointerEvent<HTMLButtonElement>,h:ObjectHit){
    const d=drag.current;if(!d||d.id!==h.key)return;
    if(Math.abs(e.clientX-d.x)+Math.abs(e.clientY-d.y)<4&&!d.delta.some(Boolean))return;
    const x=Math.max(-h.screen[0],Math.min(1-h.screen[2],(e.clientX-d.x)/d.w));
    const y=Math.max(-h.screen[1],Math.min(1-h.screen[3],(e.clientY-d.y)/d.h));
    d.delta=[x,y];setOffset(d.delta);
  }
  function end(e:PointerEvent<HTMLButtonElement>,h:ObjectHit){
    e.stopPropagation();position(e,h);const d=drag.current;drag.current=null;setOffset([0,0]);
    if(!busy&&d?.id===h.key&&d.delta.some(Boolean))apply(h,'move',d.delta);
  }
  function remove(){if(hit&&!busy&&!loading)apply(hit,'delete',[0,0]);}
  return <div ref={layer} className="inline-object-layer" aria-label="Objects on current page" aria-busy={loading||busy}
    style={{position:'absolute',inset:0,zIndex:40,pointerEvents:'none'}}
    onKeyDown={e=>{if(e.key==='Delete'&&!busy){e.preventDefault();e.stopPropagation();remove();}else if(e.key==='Escape'&&!busy){e.preventDefault();e.stopPropagation();exit();}}}
    onClick={e=>e.stopPropagation()} onContextMenu={e=>{e.stopPropagation();e.preventDefault();}}>
   {hits.slice().sort((a,b)=>((b.screen[2]-b.screen[0])*(b.screen[3]-b.screen[1]))-((a.screen[2]-a.screen[0])*(a.screen[3]-a.screen[1]))).map(h=>{
     const [l,t,r,b]=h.screen,active=h.key===selected;
     const [dx,dy]=active?offset:[0,0];
     return <button type="button" key={h.key} className={'inline-object-hit'+(active?' selected':'')} aria-label={'Select '+h.label} aria-pressed={active} title={h.label+' · drag to move or Delete'} disabled={busy||loading}
       style={{position:'absolute',left:(l+dx)*100+'%',top:(t+dy)*100+'%',width:(r-l)*100+'%',height:(b-t)*100+'%',border:active?'2px solid #1764bc':'1px dashed #3580c9',background:active?'rgba(38,113,210,.14)':'rgba(38,113,210,.025)',padding:0,pointerEvents:'auto',cursor:busy?'wait':'grab',touchAction:'none',zIndex:active?2:1}}
       onPointerDown={e=>begin(e,h)} onPointerMove={e=>position(e,h)} onPointerUp={e=>end(e,h)}
       onPointerCancel={()=>{drag.current=null;setOffset([0,0]);}} onClick={()=>setSelected(h.key)} />;
   })}
   {hit&&!offset.some(Boolean)&&<button type="button" disabled={busy} aria-label="Delete selected PDF object" onClick={remove} style={{position:'absolute',left:Math.min(hit.screen[0],.78)*100+'%',top:hit.screen[3]*100+'%',pointerEvents:'auto',zIndex:4,background:'#fff',color:'#a61c26',border:'1px solid #b94545',borderRadius:4,padding:'5px 9px',boxShadow:'0 2px 8px #0002'}}>Delete object</button>}
   {signed&&<button type="button" disabled={busy} onClick={unsigned} style={{position:'absolute',top:8,left:8,pointerEvents:'auto',background:'#fff2da',color:'#784410',padding:8,border:'1px solid #b98836',borderRadius:4}}>Create unsigned working copy</button>}
  </div>;
}
