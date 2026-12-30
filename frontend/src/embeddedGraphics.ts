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
type Hit={key:string;rect:Rect;kind:string;stream:number;start:number;end:number;matrix:Matrix;name:string;source:string};
export function embeddedGraphics(pdf:PDFDocument,pageNo:number):Hit[]{
  const page=pdf.getPage(pageNo-1),contents=page.node.Contents(),resources=page.node.Resources()?.lookupMaybe(n('XObject'),PDFDict);
  if(!contents||!resources)return [];
  const streams=contents instanceof PDFArray?Array.from({length:contents.size()},(_,i)=>contents.lookup(i)):[contents];
  const found:Hit[]=[];let safe=true,stack:boolean[]=[];let inText=false;
  try{
    for(let k=0;k<streams.length;k++){
      const stream=streams[k];if(!(stream instanceof PDFRawStream))return [];
      const bytes=decodePDFRawStream(stream).decode();if(bytes.length>24*1024*1024)return [];
      const source=latin(bytes),t=tokens(source);
      for(let i=0;i<t.length;i++){
        const v=t[i].value;
        if(v==='q'){
          const group=t.slice(i,i+11).map(x=>x.value);
          if(safe&&!inText&&group.length===11&&group.slice(1,7).every(x=>number.test(x))&&group[7]==='cm'&&group[8].startsWith('/')&&group[9]==='Do'&&group[10]==='Q'){
            const name=group[8],resource=resources.entries().find(([key])=>String(key)===name||key.decodeText()===name.slice(1).replace(/#([0-9A-Fa-f]{2})/g,(_,hex)=>String.fromCharCode(parseInt(hex,16))));
            const x=resource&&pdf.context.lookup(resource[1]),m=group.slice(1,7).map(Number) as Matrix;
            if(x instanceof PDFRawStream&&m.every(Number.isFinite)){
              const subtype=String(x.dict.lookup(n('Subtype')));
              // A form may include native text; the independent text audit rejects edits that change it.
              let box:Rect|undefined=subtype==='/Image'?[0,0,1,1]:undefined;
              if(subtype==='/Form'){
                const b=numericArray(x.dict.lookup(n('BBox')),4),fm=numericArray(x.dict.lookup(n('Matrix')),6);
                if(b)box=(fm?bounds(fm as Matrix,b as Rect):b) as Rect;
              }
              if(box){const rect=bounds(m,box);found.push({key:'x'+k+'-'+t[i].start,rect,kind:subtype==='/Image'?'Embedded image':'Graphic form',stream:k,start:t[i].start,end:t[i+10].end,matrix:m,name,source});}
            }
            i+=10;continue;
          }
          stack.push(safe);
        }else if(v==='Q'){if(!stack.length)return [];safe=stack.pop()!;}
        else if(v==='BT')inText=true;
        else if(v==='ET')inText=false;
        else if(['cm','W','W*','gs','Do','sh'].includes(v)&&!inText)safe=false;
      }
    }
  }catch{return [];}
  return stack.length||inText?[]:found;
}
export async function changeEmbedded(pdf:PDFDocument,pageNo:number,key:string,op:'move'|'delete'|'resize'|'copy',dx:number,dy:number,sx:number,sy:number){
  const hits=embeddedGraphics(pdf,pageNo),h=hits.find(x=>x.key===key);
  const before=reachable(pdf);
  if(!h)throw Error('Object is no longer independently editable.');
  const page=pdf.getPage(pageNo-1),contents=page.node.Contents()!;
  const [a,b,c,d,e,f]=h.matrix;
  const values=[sx*a,sy*b,sx*c,sy*d,sx*e+dx,sy*f+dy];
  if(values.some(v=>!Number.isFinite(v)||Math.abs(v)>1e9))throw Error('Invalid object transform.');
  const fmt=(v:number)=>v.toFixed(8).replace(/\.?0+$/,'')||'0';
  const block='q\n'+values.map(fmt).join(' ')+' cm\n'+h.name+' Do\nQ';
  const replacement=op==='delete'?'':op==='copy'?h.source.slice(h.start,h.end)+'\n'+block:block;
  const next=h.source.slice(0,h.start)+'\n'+replacement+'\n'+h.source.slice(h.end);
  const ref=pdf.context.register(pdf.context.flateStream(encode(next)));
  if(contents instanceof PDFArray){
    const refs=Array.from({length:contents.size()},(_,i)=>i===h.stream?ref:contents.get(i));
    page.node.set(n('Contents'),pdf.context.obj(refs));
  }else page.node.set(n('Contents'),ref);
  const buffer=await finishCopy(pdf,before);
  const reopened=await PDFDocument.load(buffer,{updateMetadata:false});
  // Source streams are never mutated; each edit replaces only one page's stream.
  const expected=embeddedGraphics(reopened,pageNo).length;
  // The calling layer performs independent rendered-pixel and text audits.
  if(expected!==hits.length+(op==='copy'?1:op==='delete'?-1:0))throw Error('Object count audit failed after reopening.');
  return buffer;
}
