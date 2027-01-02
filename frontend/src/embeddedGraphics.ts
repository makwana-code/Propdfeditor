// Edit isolated XObject paint operations, not pixels or shared resources.
import {PDFDocument,PDFArray,PDFDict,PDFName,PDFRawStream,decodePDFRawStream} from 'pdf-lib';
import {reachable,finishCopy} from './markRemoval';
type Rect=[number,number,number,number];
type Matrix=[number,number,number,number,number,number];
type Token={value:string;start:number;end:number};
const n=PDFName.of;
const number=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const whitespace=/[\x00\x09\x0a\x0c\x0d\x20]/;
const delimiter=/[\x00\x09\x0a\x0c\x0d\x20()[\]<>\/%]/;
function tokens(s:string){
  const out:Token[]=[];
  for(let i=0;i<s.length;){
    if(whitespace.test(s[i])){i++;continue;}
    if(s[i]==='%'){while(i<s.length&&s[i]!=='\n'&&s[i]!=='\r')i++;continue;}
    const start=i;
    if(s[i]==='('){let depth=1;i++;while(i<s.length&&depth){if(s[i]==='\\'){i+=2;continue;}if(s[i]==='(')depth++;if(s[i]===')')depth--;i++;}if(depth)throw Error('Unclosed PDF string');}
    else if(s[i]==='<'&&s[i+1]!=='<'){i=s.indexOf('>',i+1)+1;if(!i)throw Error('Unclosed PDF hex string');}
    else if(s.slice(i,i+2)==='<<'||s.slice(i,i+2)==='>>')i+=2;
    else if(s[i]==='/'){i++;while(i<s.length&&!delimiter.test(s[i]))i++;}
    else if(delimiter.test(s[i]))i++;
    else {i++;while(i<s.length&&!delimiter.test(s[i]))i++;}
    const value=s.slice(start,i);if(value==='BI')throw Error('Inline raster content is not supported.');
    out.push({value,start,end:i});
  }
  return out;
}
function latin(bytes:Uint8Array){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return s;}
function encode(s:string){return Uint8Array.from(s,c=>c.charCodeAt(0));}
function bounds(matrix:Matrix,b:Rect):Rect{
  const [a,c1,c,d,e,f]=matrix;
  const points=[[b[0],b[1]],[b[0],b[3]],[b[2],b[1]],[b[2],b[3]]].map(([x,y])=>[a*x+c*y+e,c1*x+d*y+f]);
  return [Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))];
}
function numericArray(obj:unknown,count:number):number[]|undefined{
  if(!(obj instanceof PDFArray)||obj.size()!==count)return;
  const v=Array.from({length:count},(_,i)=>Number(obj.lookup(i)));return v.every(Number.isFinite)?v:undefined;
}
const identity:Matrix=[1,0,0,1,0,0];
function multiply(a:Matrix,b:Matrix):Matrix{
  return [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
}
function inverse(m:Matrix):Matrix|undefined{
  const [a,b,c,d,e,f]=m,det=a*d-b*c;
  if(!Number.isFinite(det)||Math.abs(det)<1e-12)return;
  return [d/det,-b/det,-c/det,a/det,(c*f-d*e)/det,(b*e-a*f)/det];
}
function inside(r:Rect,c:Rect){return r[0]>=c[0]-.03&&r[1]>=c[1]-.03&&r[2]<=c[2]+.03&&r[3]<=c[3]+.03;}
function intersect(a:Rect|undefined,b:Rect):Rect{return a?[Math.max(a[0],b[0]),Math.max(a[1],b[1]),Math.min(a[2],b[2]),Math.min(a[3],b[3])]:b;}
type Invocation={stream:number;start:number;end:number;name:string;source:string;resource:PDFName;form?:PDFRawStream;resources:PDFDict};
type Hit={key:string;rect:Rect;kind:string;matrix:Matrix;clip?:Rect;deleteOnly?:boolean;path:Invocation[]};
type State={matrix:Matrix;clip?:Rect;unsafeClip:boolean};
function resourceFor(resources:PDFDict,name:string){
  const x=resources.lookupMaybe(n('XObject'),PDFDict);
  return x?.entries().find(([key])=>String(key)===name||key.decodeText()===name.slice(1).replace(/#([0-9A-Fa-f]{2})/g,(_,hex)=>String.fromCharCode(parseInt(hex,16))));
}
export function embeddedGraphics(pdf:PDFDocument,pageNo:number):Hit[]{
  const page=pdf.getPage(pageNo-1),contents=page.node.Contents(),resources=page.node.Resources();
  if(!contents||!resources)return [];
  const streams=contents instanceof PDFArray?Array.from({length:contents.size()},(_,i)=>contents.lookup(i)):[contents];
  let budget=24*1024*1024;
  function walk(items:unknown[],res:PDFDict,state:State,path:Invocation[],seen:Set<PDFRawStream>):Hit[]{
    if(path.length>7)return [];
    const stack:State[]=[];let inText=false,depth=0,args:Token[]=[],rectPath:Rect|undefined,complexPath=false;
    const local:Hit[]=[]; // Do not expose hits from malformed streams.
    for(let k=0;k<items.length;k++){
      const stream=items[k];if(!(stream instanceof PDFRawStream))return [];
      const bytes=decodePDFRawStream(stream).decode();budget-=bytes.length;if(budget<0)throw Error('Page content exceeds object inspection budget.');
      const source=latin(bytes),t=tokens(source);
      for(const tok of t){
        const v=tok.value;
        if(v==='['||v==='<<'){depth++;args.push(tok);continue;}
        if(v===']'||v==='>>'){depth--;args.push(tok);continue;}
        if(depth>0||number.test(v)||v.startsWith('/')||v.startsWith('(')||v.startsWith('<')||['true','false','null'].includes(v)){args.push(tok);continue;}
        if(depth!==0)return [];
        const nums=(count:number)=>args.length===count&&args.every(a=>number.test(a.value))?args.map(a=>Number(a.value)):undefined;
        if(v==='q')stack.push({...state});
        else if(v==='Q'){if(!stack.length)return [];state=stack.pop()!;}
        else if(v==='BT')inText=true;
        else if(v==='ET')inText=false;
        else if(v==='cm'&&!inText){const m=nums(6);if(!m)return [];state={...state,matrix:multiply(state.matrix,m as Matrix)};}
        else if(v==='re'&&!inText){const p=nums(4);if(!p||rectPath||Math.abs(state.matrix[1])>.000001||Math.abs(state.matrix[2])>.000001)complexPath=true;else rectPath=bounds(state.matrix,[p[0],p[1],p[0]+p[2],p[1]+p[3]]);}
        else if(['m','l','c','v','y'].includes(v)&&!inText)complexPath=true;
        else if(['W','W*'].includes(v)&&!inText){
          state={...state,unsafeClip:state.unsafeClip||complexPath||!rectPath,clip:rectPath&&!complexPath?intersect(state.clip,rectPath):state.clip};
        }else if(['n','S','s','f','F','f*','B','B*','b','b*'].includes(v)){rectPath=undefined;complexPath=false;}
        else if(v==='Do'&&!inText&&args.length===1&&args[0].value.startsWith('/')&&inverse(state.matrix)){
          const arg=args[0];if(arg.start>tok.start||source.slice(arg.end,tok.start).includes('\u0000')){args=[];continue;}
          const entry=resourceFor(res,arg.value),x=entry&&pdf.context.lookup(entry[1]);
          if(x instanceof PDFRawStream&&entry){
            const subtype=String(x.dict.lookup(n('Subtype'))),form=subtype==='/Form';
            const b=form?numericArray(x.dict.lookup(n('BBox')),4):subtype==='/Image'?[0,0,1,1]:undefined;
            const fm=form?numericArray(x.dict.lookup(n('Matrix')),6):undefined;
            if(b){
              const m=fm?multiply(state.matrix,fm as Matrix):state.matrix,r=bounds(m,b as Rect);
              const call:Invocation={stream:k,start:arg.start,end:tok.end,name:arg.value,source,resource:entry[0],form:form?x:undefined,resources:res};
              const chain=[...path,call],key='x'+chain.map(p=>p.stream+'-'+p.start).join('.');
              // Forms can contain multiple items: expose independently painted children too.
              if(form&&!seen.has(x)&&path.length<7){
                const childRes=x.dict.lookupMaybe(n('Resources'),PDFDict)??res;
                // A rectangular form bounding box clips descendants. Non-axis-aligned forms are conservatively not traversed.
                if(Math.abs(m[1])<1e-6&&Math.abs(m[2])<1e-6){
                  try{local.push(...walk([x],childRes,{matrix:m,clip:intersect(state.clip,r),unsafeClip:state.unsafeClip},chain,new Set([...seen,x])));}catch{/* unsupported nested content */}
                }
              }
              // Deleting only this paint invocation is safe even under a clip;
              // the existing clip, paths, text, and other invocations are untouched.
              // For movement/copy/resize we still need a complete rectangular bound.
              const crop=page.getCropBox(),visible=intersect(intersect(state.clip,r),[crop.x,crop.y,crop.x+crop.width,crop.y+crop.height]);
              const deleteOnly=state.unsafeClip||!inside(r,visible);
              if(visible[2]-visible[0]>.01&&visible[3]-visible[1]>.01)local.push({key,rect:visible,kind:form?'Graphic form':'Embedded image',matrix:state.matrix,clip:state.clip,deleteOnly,path:chain});
            }
          }
        }
        args=[];
      }
      if(args.length)return []; // do not rewrite an operand split across streams
    }
    return !stack.length&&!inText&&depth===0?local:[];
  }
  try{return walk(streams,resources,{matrix:identity,unsafeClip:false},[],new Set());}catch{return [];}
}
function fmt(v:number){const s=v.toFixed(10).replace(/\.?0+$/,'');return s==='-0'||!s?'0':s;}
function replace(call:Invocation,replacement:string){return call.source.slice(0,call.start)+'\n'+replacement+'\n'+call.source.slice(call.end);}
function withResource(pdf:PDFDocument,original:PDFDict,ref:ReturnType<PDFDocument['context']['register']>){
  const res=original.clone(pdf.context),x=original.lookupMaybe(n('XObject'),PDFDict)?.clone(pdf.context)??pdf.context.obj({});
  let i=1,name=n('ProPDFObject'+i);while(x.has(name))name=n('ProPDFObject'+(++i));
  x.set(name,ref);res.set(n('XObject'),x);return {res,name:String(name)};
}
function cloneForm(pdf:PDFDocument,form:PDFRawStream,source:string,res?:PDFDict){
  const dict=form.dict.clone(pdf.context),compressed=pdf.context.flateStream(encode(source));
  dict.delete(n('DecodeParms'));dict.delete(n('Length'));dict.set(n('Filter'),n('FlateDecode'));
  if(res)dict.set(n('Resources'),res);
  return pdf.context.register(PDFRawStream.of(dict,compressed.getContents()));
}
export async function changeEmbedded(pdf:PDFDocument,pageNo:number,key:string,op:'move'|'delete'|'resize'|'copy',dx:number,dy:number,sx:number,sy:number){
  const hits=embeddedGraphics(pdf,pageNo),h=hits.find(x=>x.key===key);
  if(!h)throw Error('Object is no longer independently editable.');
  if(h.deleteOnly&&op!=='delete')throw Error('This clipped graphic can be removed, but cannot be moved, copied or resized safely.');
  const before=reachable(pdf),page=pdf.getPage(pageNo-1),contents=page.node.Contents()!;
  const transform:Matrix=[sx,0,0,sy,dx,dy];
  const destination=bounds(transform,h.rect);
  if(op!=='delete'&&h.clip&&!inside(destination,h.clip))throw Error('The destination is outside the object’s clipping boundary. Move it within the available area.');
  const inv=inverse(h.matrix);if(!inv)throw Error('Object transform is not invertible.');
  // Convert the page-space transform to the current local graphics state.
  const values=multiply(multiply(inv,transform),h.matrix);
  if(values.some(v=>!Number.isFinite(v)||Math.abs(v)>1e9))throw Error('Invalid object transform.');
  let call=h.path[h.path.length-1];
  const block='q\n'+values.map(fmt).join(' ')+' cm\n'+call.name+' Do\nQ';
  let next=replace(call,op==='delete'?'':op==='copy'?call.source.slice(call.start,call.end)+'\n'+block:block);
  let localResources:PDFDict|undefined;
  // Clone every enclosing form on the selected occurrence's path. Shared forms
  // and image resources on other pages or elsewhere on this page remain untouched.
  for(let i=h.path.length-2;i>=0;i--){
    const parent=h.path[i];if(!parent.form)throw Error('Missing enclosing form.');
    const ref=cloneForm(pdf,parent.form,next,localResources??call.resources);
    const assigned=withResource(pdf,parent.resources,ref);
    next=replace(parent,assigned.name+' Do');localResources=assigned.res;call=parent;
  }
  if(localResources)page.node.set(n('Resources'),localResources);
  const ref=pdf.context.register(pdf.context.flateStream(encode(next)));
  if(contents instanceof PDFArray){
    const refs=Array.from({length:contents.size()},(_,i)=>i===call.stream?ref:contents.get(i));
    page.node.set(n('Contents'),pdf.context.obj(refs));
  }else page.node.set(n('Contents'),ref);
  const buffer=await finishCopy(pdf,before);
  const reopened=await PDFDocument.load(buffer,{updateMetadata:false}),after=embeddedGraphics(reopened,pageNo);
  const same=(a:Rect,b:Rect)=>a.every((v,i)=>Math.abs(v-b[i])<.03);
  const matches=(list:Hit[],r:Rect)=>list.filter(v=>v.kind===h.kind&&same(v.rect,r)).length;
  if(op==='delete'?(matches(after,h.rect)!==matches(hits,h.rect)-1):
    op==='copy'?(matches(after,destination)!==matches(hits,destination)+1):
    !same(destination,h.rect)&&(matches(after,destination)!==matches(hits,destination)+1||matches(after,h.rect)!==matches(hits,h.rect)-1))throw Error('Object placement audit failed after reopening.');
  return buffer;
}
