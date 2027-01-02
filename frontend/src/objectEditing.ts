import {PDFDocument} from 'pdf-lib';
import {embeddedGraphics,changeEmbedded} from './embeddedGraphics';
import {auditObjectPixels} from './objectPixelAudit';
import * as pdfjs from 'pdfjs-dist';
import {inspect,hasSignature,cleanCopy,moveMark,changeMark} from './markRemoval';
export type Rect=[number,number,number,number];
export type ObjectHit={key:string;label:string;rect:Rect;screen:Rect;kind?:string;text?:string;deleteOnly?:boolean};
export type ObjectOperation='move'|'delete'|'resize'|'copy'|'text';
type NativeGraphic={index:number;type:number;rect:number[]};
type GraphicAPI=(bytes:Uint8Array,page:number,action:null|{op:'move'|'delete'|'resize';index:number;dx:number;dy:number;sx?:number;sy?:number})=>Promise<{objects:NativeGraphic[]}|Uint8Array>;
const api=():GraphicAPI|undefined=>(window as any).proPdfDesktop?.graphicObjectBytes;
const load=(bytes:ArrayBuffer)=>pdfjs.getDocument({data:new Uint8Array(bytes.slice(0)),isEvalSupported:false});
const rect=(v:number[]):Rect=>[Math.min(v[0],v[2]),Math.min(v[1],v[3]),Math.max(v[0],v[2]),Math.max(v[1],v[3])];
function screenRect(view:ReturnType<pdfjs.PDFPageProxy['getViewport']>,r:Rect):Rect{
  const a=rect(view.convertToViewportRectangle(r));
  return [a[0]/view.width,a[1]/view.height,a[2]/view.width,a[3]/view.height];
}
export async function objectHits(bytes:ArrayBuffer,index:number){
  const doc=await PDFDocument.load(bytes.slice(0),{updateMetadata:false});
  if(hasSignature(doc))return [];
  const task=load(bytes);
  try{
    const p=await (await task.promise).getPage(index),v=p.getViewport({scale:1});
    const hits:ObjectHit[]=[];
    function add(key:string,label:string,raw:number[],kind?:string,text?:string,deleteOnly?:boolean){
      if(raw.length!==4||!raw.every(Number.isFinite))return;
      const r=rect(raw),s=screenRect(v,r);
      if(s[2]<=s[0]||s[3]<=s[1]||s[0]<-.002||s[1]<-.002||s[2]>1.002||s[3]>1.002)return;
      hits.push({key,label,rect:r,screen:s,kind,text,deleteOnly});
    }
    for(const m of inspect(doc,index).marks)if(m.rect)add('a'+m.index,m.kind+' #'+(m.index+1),m.rect,m.kind,m.text);
    for(const [i,o] of embeddedGraphics(doc,index).entries()){
      const r=screenRect(v,o.rect);if((r[2]-r[0])*(r[3]-r[1])>.60)continue;
      add(o.key,(o.kind==='Embedded image'?'Image / logo':o.kind)+' #'+(i+1),o.rect,o.kind,undefined,o.deleteOnly);
    }
    const bridge=api();
    if(bridge&&bytes.byteLength<=100*1024*1024){
      try{
        const result=await bridge(new Uint8Array(bytes),index-1,null);
        if(!(result instanceof Uint8Array))for(const o of result.objects){
          if(![3,5].includes(o.type))continue;
          const r=screenRect(v,rect(o.rect));
          // A full-page scan or large form is not an independent signature.
          if((r[2]-r[0])*(r[3]-r[1])>.60)continue;
          if(hits.some(h=>h.key.startsWith('x')&&(
            h.screen.every((v,i)=>Math.abs(v-r[i])<.003)||
            (h.deleteOnly&&h.kind===(o.type===3?'Embedded image':'Graphic form')&&h.screen[0]>=r[0]-.003&&h.screen[1]>=r[1]-.003&&h.screen[2]<=r[2]+.003&&h.screen[3]<=r[3]+.003))))continue;
          add('g'+o.index,(o.type===3?'Image / logo':'Graphic form')+' #'+(o.index+1),o.rect);
        }
      }catch{/* Annotations remain available if the native object list is unsupported. */}
    }
    return hits;
  }finally{await task.destroy();}
}
export async function editObject(bytes:ArrayBuffer,index:number,hit:ObjectHit,op:ObjectOperation,offset:[number,number],destination?:Rect,text?:string){
  const pdf=await PDFDocument.load(bytes.slice(0),{updateMetadata:false});
  if(hasSignature(pdf))throw Error('Create an unsigned working copy first.');
  const task=load(bytes);
  let dx=0,dy=0,sx=1,sy=1,target:Rect|undefined;
  try{
    const page=await (await task.promise).getPage(index),v=page.getViewport({scale:1});
    const a=v.convertToPdfPoint(0,0),b=v.convertToPdfPoint(offset[0]*v.width,offset[1]*v.height);
    dx=b[0]-a[0];dy=b[1]-a[1];
    const s=hit.screen;
    if(op==='move'||op==='copy'||op==='resize'){
      const d=destination??[s[0]+offset[0],s[1]+offset[1],s[2]+offset[0],s[3]+offset[1]];
      if(!d.every(Number.isFinite)||d[0]<-1e-6||d[1]<-1e-6||d[2]>1+1e-6||d[3]>1+1e-6||d[2]<=d[0]||d[3]<=d[1])throw Error('Keep the object inside the page.');
      const p=v.convertToPdfPoint(d[0]*v.width,d[1]*v.height),q=v.convertToPdfPoint(d[2]*v.width,d[3]*v.height);
      target=rect([...p,...q]);
      sx=(target[2]-target[0])/(hit.rect[2]-hit.rect[0]);sy=(target[3]-target[1])/(hit.rect[3]-hit.rect[1]);
      if(op==='resize'){dx=target[0]-sx*hit.rect[0];dy=target[1]-sy*hit.rect[1];}
    }
  }finally{await task.destroy();}
  if(hit.key.startsWith('a')){
    const n=Number(hit.key.slice(1));
    if(op==='move')return moveMark(bytes,index,n,dx,dy);
    if(op==='delete')return cleanCopy(bytes,{page:index,annotations:[n],color:'all'});
    return changeMark(bytes,index,n,op,target,text);
  }
  if(hit.key.startsWith('x')){
    if(op==='text')throw Error('Image text is not independently editable.');
    return changeEmbedded(pdf,index,hit.key,op,dx,dy,op==='resize'?sx:1,op==='resize'?sy:1);
  }
  if(op==='copy'||op==='text')throw Error('This embedded graphic is not a separate editable annotation. Use Edit Text for native PDF text.');
  const bridge=api();if(!bridge)throw Error('Independent image editing requires the Windows desktop engine.');
  const output=await bridge(new Uint8Array(bytes),index-1,{op,index:Number(hit.key.slice(1)),dx,dy,sx,sy});
  if(!(output instanceof Uint8Array))throw Error('Invalid edited object output.');
  return new Uint8Array(output).buffer;
}
// Render both pages and reject any difference outside the source/destination
// selection. The independent text/geometry verification runs separately.
export async function verifyObjectPixels(before:ArrayBuffer,after:ArrayBuffer,index:number,hit:ObjectHit,offset:[number,number]|null,destination?:Rect){
  async function pixels(bytes:ArrayBuffer){
    const task=load(bytes),c=document.createElement('canvas');
    try{
      const p=await (await task.promise).getPage(index),base=p.getViewport({scale:1});
      const v=p.getViewport({scale:Math.min(2,1600/Math.max(base.width,base.height))});
      c.width=Math.ceil(v.width);c.height=Math.ceil(v.height);
      const ctx=c.getContext('2d',{alpha:false,willReadFrequently:true})!;
      ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
      await p.render({canvasContext:ctx,viewport:v,background:'#ffffff'}).promise;
      return {image:ctx.getImageData(0,0,c.width,c.height),viewportWidth:v.width,viewportHeight:v.height};
    }finally{c.width=c.height=0;await task.destroy();}
  }
  const a=await pixels(before),b=await pixels(after);
  if(a.viewportWidth!==b.viewportWidth||a.viewportHeight!==b.viewportHeight)throw Error('Page geometry changed.');
  const boxes:Rect[]=[hit.screen,...(destination?[destination]:[]),...(offset?[[hit.screen[0]+offset[0],hit.screen[1]+offset[1],hit.screen[2]+offset[0],hit.screen[3]+offset[1]] as Rect]:[])];
  auditObjectPixels(a.image,b.image,a.viewportWidth,a.viewportHeight,boxes,hit.key.startsWith('x')||hit.key.startsWith('a'));

}

// Compare page geometry and all searchable source text before adopting bytes.
export async function verifyObjectLayout(before:ArrayBuffer,after:ArrayBuffer,index:number){
  const a=load(before),b=load(after);
  try{
    const [left,right]=await Promise.all([a.promise,b.promise]);
    if(left.numPages!==right.numPages)throw Error('Page count changed. Edit blocked.');
    async function fingerprint(doc:pdfjs.PDFDocumentProxy,n:number){
      const p=await doc.getPage(n);
      try{
        const text=await p.getTextContent();
        return JSON.stringify([p.view,p.rotate,p.userUnit,text.items.map((t:any)=>[t.str,t.transform,t.width,t.height])]);
      }finally{p.cleanup();}
    }
    if(await fingerprint(left,index)!==await fingerprint(right,index))throw Error('Original text or page geometry changed. Edit blocked.');
  }finally{await Promise.allSettled([a.destroy(),b.destroy()]);}
}
