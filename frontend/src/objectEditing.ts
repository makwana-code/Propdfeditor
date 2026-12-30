import {PDFDocument} from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist';
import {inspect,hasSignature,cleanCopy,moveMark} from './markRemoval';
export type Rect=[number,number,number,number];
export type ObjectHit={key:string;label:string;rect:Rect;screen:Rect};
type NativeGraphic={index:number;type:number;rect:number[]};
type GraphicAPI=(bytes:Uint8Array,page:number,action:null|{op:'move'|'delete';index:number;dx:number;dy:number})=>Promise<{objects:NativeGraphic[]}|Uint8Array>;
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
    function add(key:string,label:string,raw:number[]){
      if(raw.length!==4||!raw.every(Number.isFinite))return;
      const r=rect(raw),s=screenRect(v,r);
      if(s[2]<=s[0]||s[3]<=s[1]||s[0]<-.002||s[1]<-.002||s[2]>1.002||s[3]>1.002)return;
      hits.push({key,label,rect:r,screen:s});
    }
    for(const m of inspect(doc,index).marks)if(m.rect)add('a'+m.index,m.kind+' #'+(m.index+1),m.rect);
    const bridge=api();
    if(bridge&&bytes.byteLength<=100*1024*1024){
      try{
        const result=await bridge(new Uint8Array(bytes),index-1,null);
        if(!(result instanceof Uint8Array))for(const o of result.objects){
          if(![3,5].includes(o.type))continue;
          const r=screenRect(v,rect(o.rect));
          // A full-page scan or large form is not an independent signature.
          if((r[2]-r[0])*(r[3]-r[1])>.60)continue;
          add('g'+o.index,(o.type===3?'Image / logo':'Graphic form')+' #'+(o.index+1),o.rect);
        }
      }catch{/* Annotations remain available if the native object list is unsupported. */}
    }
    return hits;
  }finally{await task.destroy();}
}
export async function editObject(bytes:ArrayBuffer,index:number,hit:ObjectHit,op:'move'|'delete',offset:[number,number]){
  const pdf=await PDFDocument.load(bytes.slice(0),{updateMetadata:false});
  if(hasSignature(pdf))throw Error('Create an unsigned working copy first.');
  const task=load(bytes);
  let dx=0,dy=0;
  try{
    const page=await (await task.promise).getPage(index),v=page.getViewport({scale:1});
    const a=v.convertToPdfPoint(0,0),b=v.convertToPdfPoint(offset[0]*v.width,offset[1]*v.height);
    dx=b[0]-a[0];dy=b[1]-a[1];
    if(op==='move'){
      const s=hit.screen;
      if(s[0]+offset[0]<-1e-6||s[1]+offset[1]<-1e-6||s[2]+offset[0]>1+1e-6||s[3]+offset[1]>1+1e-6)throw Error('Keep the object inside the page.');
    }
  }finally{await task.destroy();}
  if(hit.key.startsWith('a'))return op==='move'?moveMark(bytes,index,Number(hit.key.slice(1)),dx,dy):cleanCopy(bytes,{page:index,annotations:[Number(hit.key.slice(1))],color:'all'});
  const bridge=api();if(!bridge)throw Error('Independent image editing requires the Windows desktop engine.');
  const output=await bridge(new Uint8Array(bytes),index-1,{op,index:Number(hit.key.slice(1)),dx,dy});
  if(!(output instanceof Uint8Array))throw Error('Invalid edited object output.');
  return new Uint8Array(output).buffer;
}
// Render both pages and reject any difference outside the source/destination
// selection. The independent text/geometry verification runs separately.
export async function verifyObjectPixels(before:ArrayBuffer,after:ArrayBuffer,index:number,hit:ObjectHit,offset:[number,number]|null){
  async function pixels(bytes:ArrayBuffer){
    const task=load(bytes),c=document.createElement('canvas');
    try{
      const p=await (await task.promise).getPage(index),base=p.getViewport({scale:1});
      const v=p.getViewport({scale:Math.min(2,1600/Math.max(base.width,base.height))});
      c.width=Math.ceil(v.width);c.height=Math.ceil(v.height);
      const ctx=c.getContext('2d')!;
      await p.render({canvasContext:ctx,viewport:v}).promise;
      return ctx.getImageData(0,0,c.width,c.height);
    }finally{c.width=c.height=0;await task.destroy();}
  }
  const a=await pixels(before),b=await pixels(after);
  if(a.width!==b.width||a.height!==b.height)throw Error('Page geometry changed.');
  const boxes=[hit.screen,...(offset?[[hit.screen[0]+offset[0],hit.screen[1]+offset[1],hit.screen[2]+offset[0],hit.screen[3]+offset[1]]]:[])];
  const pad=3;
  for(let y=0;y<a.height;y++)for(let x=0;x<a.width;x++){
    if(boxes.some(r=>x>=r[0]*a.width-pad&&x<=r[2]*a.width+pad&&y>=r[1]*a.height-pad&&y<=r[3]*a.height+pad))continue;
    const i=(y*a.width+x)*4;
    if(a.data[i]!==b.data[i]||a.data[i+1]!==b.data[i+1]||a.data[i+2]!==b.data[i+2])
      throw Error('Pixels outside the selected object changed. Export blocked.');
  }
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
