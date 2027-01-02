import {PDFDocument,PDFDict,PDFArray,PDFName,PDFRawStream,PDFRef,PDFStream,PDFObject,PDFObjectCopier,PDFSignature,PDFHexString,StandardFonts} from 'pdf-lib';

const n=PDFName.of;
export type Box={x:number,y:number,w:number,h:number};
export type Ink='blue'|'red'|'green'|'all'|'dark'|'pencil'|'brush';
export type Stroke={points:number[][],width:number,protect:boolean};
export type Action={page:number,annotations:number[],image?:string,box?:Box,color:Ink,strokes?:Stroke[],threshold?:number};
export type Mark={index:number,kind:string,rect?:number[],text?:string};
const imageTable=(pdf:PDFDocument,page:number)=>pdf.getPage(page-1).node.Resources()?.lookupMaybe(n('XObject'),PDFDict);

export function inspect(pdf:PDFDocument,page:number){
  const a=pdf.getPage(page-1).node.Annots();
  const marks:Mark[]=[];
  for(let i=0;a&&i<a.size();i++){
    const d=pdf.context.lookup(a.get(i));
    if(!(d instanceof PDFDict))continue;
    const kind=String(d.lookup(n('Subtype')));
    if(['/Stamp','/Ink','/Highlight','/Underline','/StrikeOut','/Squiggly','/Line','/Circle','/Square','/Polygon','/PolyLine','/FreeText','/Caret'].includes(kind)){
      const a=d.lookup(n('Rect'));const rect=a instanceof PDFArray&&a.size()===4?Array.from({length:4},(_,j)=>Number(a.lookup(j))):undefined;
      const contents=d.lookup(n('Contents'));
      const text=kind==='/FreeText'&&contents&&'decodeText' in contents?String((contents as PDFHexString).decodeText()):undefined;
      marks.push({index:i,kind:kind.slice(1),rect:rect?.every(Number.isFinite)?rect:undefined,text});
    }
  }
  const images=[];
  for(const [name,ref] of imageTable(pdf,page)?.entries()||[]){
    const obj=pdf.context.lookup(ref);
    if(obj instanceof PDFRawStream && String(obj.dict.lookup(n('Subtype')))==='/Image'){
      const width=Number(obj.dict.lookup(n('Width'))),height=Number(obj.dict.lookup(n('Height')));
      images.push({name:name.decodeText(),width,height,stream:obj});
    }
  }
  return {marks,images:images.sort((a,b)=>b.width*b.height-a.width*a.height)};
}

async function inflate(data:Uint8Array,size:number){
  const reader=new Blob([new Uint8Array(data)]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const out=new Uint8Array(size);
  let used=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      if(used+value.length>size)throw Error('Unsupported compressed scan.');
      out.set(value,used);used+=value.length;
    }
    if(used!==size)throw Error('Incomplete scan.');
    return out;
  }finally{await reader.cancel().catch(()=>{});}
}

export async function scanCanvas(img:ReturnType<typeof inspect>['images'][number]){
  const {width:w,height:h,stream}=img;
  const d=stream.dict;
  if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w*h>16000000||w>16000||h>16000)
    throw Error('Scan cleanup supports scans up to 16 megapixels.');
  const space=d.lookup(n('ColorSpace'));
  const icc=space instanceof PDFArray&&String(space.lookup(0))==='/ICCBased'?space.lookup(1):null;
  const rgbSpace=String(space)==='/DeviceRGB'||(icc instanceof PDFStream&&Number(icc.dict.lookup(n('N')))===3);
  if(d.has(n('SMask'))||d.has(n('Mask'))||String(d.lookup(n('ImageMask')))==='true')
    throw Error('Masked artwork cannot be processed as a paper scan.');
  // Decode grayscale, fax, indexed and monochrome scans in isolation. Never flatten the PDF page.
  if(d.has(n('Decode'))||!rgbSpace||Number(d.lookup(n('BitsPerComponent')))!==8||
     !['undefined','/DCTDecode','/FlateDecode'].includes(String(d.lookup(n('Filter'))).replace(/[\[\]\s]/g,''))){
    const temp=await PDFDocument.create(),pg=temp.addPage([w,h]),ctx=temp.context;
    const obj=PDFObjectCopier.for(d.context,ctx).copy(stream);
    pg.node.set(n('Resources'),ctx.obj({XObject:{Scan:ctx.register(obj)}}));
    pg.node.set(n('Contents'),ctx.register(ctx.stream('q '+w+' 0 0 '+h+' 0 0 cm /Scan Do Q')));
    const js=await import('pdfjs-dist');
    const task=js.getDocument({data:await temp.save(),isEvalSupported:false,stopAtErrors:true,maxImageSize:16000000});
    try{
      const page=await (await task.promise).getPage(1);
      const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
      await page.render({canvasContext:canvas.getContext('2d')!,viewport:page.getViewport({scale:1})}).promise;
      return canvas;
    }finally{await task.destroy().catch(()=>{});}
  }
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  const filter=String(d.lookup(n('Filter'))).replace(/[\[\]\s]/g,'');
  const src=stream.getContents();
  if(filter==='/DCTDecode'){
    const bitmap=await createImageBitmap(new Blob([new Uint8Array(src)],{type:'image/jpeg'}));
    try{
      if(bitmap.width!==w||bitmap.height!==h)throw Error('Unexpected JPEG size.');
      ctx.drawImage(bitmap,0,0);
    }finally{bitmap.close();}
  }else{
    const params=d.lookup(n('DecodeParms'));
    const dp=params instanceof PDFArray?params.lookup(0):params;
    const predictor=dp instanceof PDFDict?Number(dp.lookup(n('Predictor'))||1):1;
    if(!['undefined','/FlateDecode'].includes(filter)||!(predictor===1||(predictor>=10&&predictor<=15)))throw Error('Unsupported scan compression. No change made.');
    const stride=w*3;
    const decoded=filter==='/FlateDecode'?await inflate(src,(stride+(predictor===1?0:1))*h):src;
    const rgb=predictor===1?decoded:new Uint8Array(w*h*3);
    if(predictor!==1){
      let offset=0;
      for(let y=0;y<h;y++){
        const type=decoded[offset++];
        if(type>4)throw Error('Unsupported scan row filter.');
        for(let x=0;x<stride;x++){
          const i=y*stride+x,a=x<3?0:rgb[i-3],b=y?rgb[i-stride]:0,c=y&&x>=3?rgb[i-stride-3]:0;
          const pa=Math.abs(b-c),pb=Math.abs(a-c),pc=Math.abs(a+b-2*c);
          const paeth=pa<=pb&&pa<=pc?a:pb<=pc?b:c;
          rgb[i]=decoded[offset++]+[0,a,b,(a+b)>>1,paeth][type];
        }
      }
    }
    if(rgb.length!==w*h*3)throw Error('Unexpected image length.');
    const frame=ctx.createImageData(w,h);
    for(let i=0,j=0;i<rgb.length;i+=3,j+=4){
      frame.data[j]=rgb[i];frame.data[j+1]=rgb[i+1];frame.data[j+2]=rgb[i+2];frame.data[j+3]=255;
    }
    ctx.putImageData(frame,0,0);
  }
  return canvas;
}

// Estimate paper from the brightest neutral neighbourhood samples.
function paper(ctx:CanvasRenderingContext2D,box:Box){
  const bins=new Uint32Array(256);
  let count=0;
  const x=Math.max(0,box.x-12),y=Math.max(0,box.y-12);
  const w=Math.min(ctx.canvas.width-x,box.w+24),h=Math.min(ctx.canvas.height-y,box.h+24);
  for(let row=0;row<h;row+=Math.max(1,Math.floor(h/48))){
    const d=ctx.getImageData(x,y+row,w,1).data;
    for(let i=0;i<d.length;i+=4){
      const lo=Math.min(d[i],d[i+1],d[i+2]);
      if(lo>160&&Math.max(d[i],d[i+1],d[i+2])-lo<26){bins[Math.round((d[i]+d[i+1]+d[i+2])/3)]++;count++;}
    }
  }
  if(!count)return 255;
  let sum=0;
  for(let i=255;i>=0;i--)if((sum+=bins[i])>=count*.22)return i;
  return 255;
}
export function filterInk(data:Uint8ClampedArray,color:Ink,mask?:Uint8ClampedArray,paperTone=255,threshold=76){
  let changed=0;
  for(let i=0;i<data.length;i+=4){
    if(mask&&mask[i+3]<128)continue;
    const r=data[i],g=data[i+1],b=data[i+2];
    const high=Math.max(r,g,b),low=Math.min(r,g,b);
    if(color==='pencil'){
      if(low<threshold||high-low>23||high>=paperTone-3)continue;
    }else if(color==='dark'){if(!mask||high>218)continue;}else if(color!=='brush'){
      if(high<85||high-low<14)continue;
      if(color==='blue'&&b-Math.max(r,g)<12)continue;
      if(color==='red'&&r-Math.max(g,b)<12)continue;
      if(color==='green'&&g-Math.max(r,b)<12)continue;
    }
    if(r===paperTone&&g===paperTone&&b===paperTone)continue;
    data[i]=data[i+1]=data[i+2]=paperTone;changed++;
  }
  return changed;
}

// Find long connected pen strokes inside a tight selection. Protect small
// glyphs, ruled lines and components extending outside the selection.
export function darkMarks(data:Uint8ClampedArray,w:number,h:number,protectedMask?:Uint8ClampedArray){
  if(w*h>6000000)throw Error('Select a smaller area around the black mark.');
  const mask=new Uint8ClampedArray(data.length),queue=new Int32Array(w*h);
  const minimum=Math.max(12,Math.ceil(Math.max(w,h)*.18));
  for(let start=0;start<w*h;start++){
    if(mask[start*4]||!ink(start))continue;
    let left=w,top=h,right=0,bottom=0,end=1;
    queue[0]=start;mask[start*4]=1;
    for(let head=0;head<end;head++){
      const pos=queue[head],x=pos%w,y=Math.floor(pos/w);
      left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
      for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1);v++)
        for(let u=Math.max(0,x-1);u<=Math.min(w-1,x+1);u++){
          const j=v*w+u;
          if(mask[j*4]||!ink(j))continue;
          mask[j*4]=1;queue[end++]=j;
        }
    }
    if(!left||!top||right===w-1||bottom===h-1||Math.min(right-left,bottom-top)<4||
      Math.max(right-left,bottom-top)<minimum)continue;
    for(let j=0;j<end;j++)mask[queue[j]*4+3]=255;
  }
  return mask;
  function ink(i:number){
    const k=i*4;
    return (!protectedMask||protectedMask[k+3]>=128)&&Math.max(data[k],data[k+1],data[k+2])<=218;
  }
}

function maskFor(box:Box,strokes:Stroke[],brush:boolean){
  if(!strokes.length&&!brush)return;
  const c=document.createElement('canvas');c.width=box.w;c.height=box.h;
  const g=c.getContext('2d')!;g.lineCap=g.lineJoin='round';
  if(!brush)g.fillRect(0,0,c.width,c.height);
  g.translate(-box.x,-box.y);
  for(const s of strokes){
    g.globalCompositeOperation=s.protect?'destination-out':'source-over';
    g.lineWidth=s.width;g.beginPath();
    const [x,y]=s.points[0];g.moveTo(x,y);g.lineTo(x+.01,y);
    for(const [a,b] of s.points)g.lineTo(a,b);
    g.stroke();
  }
  const data=g.getImageData(0,0,c.width,c.height).data;c.width=c.height=0;
  return data;
}

export function reachable(pdf:PDFDocument){
  const seen=new Set<PDFObject>(),todo=Object.values(pdf.context.trailerInfo) as PDFObject[];
  while(todo.length){
    const x=todo.pop();
    if(!x||seen.has(x))continue;
    seen.add(x);
    if(x instanceof PDFRef){const obj=pdf.context.lookup(x);if(obj)todo.push(obj);}
    else if(x instanceof PDFStream)todo.push(x.dict);
    else if(x instanceof PDFDict){for(const [,item] of x.entries())todo.push(item);}
    else if(x instanceof PDFArray){for(let i=0;i<x.size();i++)todo.push(x.get(i));}
  }
  return seen;
}


export function hasSignature(pdf:PDFDocument){
  return pdf.context.enumerateIndirectObjects().some(([,v])=>v instanceof PDFDict&&
    (v.has(n('ByteRange'))||String(v.lookup(n('FT')))==='/Sig'));
}
export async function unsignedCopy(bytes:ArrayBuffer){
  const pdf=await PDFDocument.load(bytes.slice(0),{updateMetadata:false});
  const before=reachable(pdf),form=pdf.getForm();
  const fields=form.getFields().filter(f=>f instanceof PDFSignature);
  if(!fields.length)throw Error('No supported signature fields found.');
  // All cryptographic signatures are invalidated by modification. Remove
  // the fields and their appearances from a new, explicitly unsigned copy.
  for(const f of fields){
    const refs=new Set<PDFObject>([f.ref]);
    const widgets=new Set(f.acroField.getWidgets().map(w=>w.dict));
    for(const [ref,dict] of pdf.context.enumerateIndirectObjects())
      if(dict instanceof PDFDict&&widgets.has(dict))refs.add(ref);
    for(const page of pdf.getPages()){
      const annots=page.node.Annots();
      if(!annots)continue;
      for(let i=annots.size()-1;i>=0;i--)
        if(refs.has(annots.get(i))||widgets.has(pdf.context.lookup(annots.get(i)) as PDFDict))annots.remove(i);
    }
    form.acroForm.removeField(f.acroField);
    for(const ref of refs)if(ref instanceof PDFRef)pdf.context.delete(ref);
  }
  pdf.catalog.delete(n('Perms'));
  pdf.catalog.delete(n('DSS'));
  form.acroForm.dict.delete(n('SigFlags'));
  const output=await finishCopy(pdf,before);
  const reopened=await PDFDocument.load(output.slice(0),{updateMetadata:false});
  if(hasSignature(reopened))throw Error('Signature data remains; unsigned copy blocked.');
  return {output,removed:fields.length};
}

export async function moveMark(bytes:ArrayBuffer,page:number,index:number,dx:number,dy:number){
  const pdf=await PDFDocument.load(bytes.slice(0),{updateMetadata:false});
  if(hasSignature(pdf))throw Error('Create an unsigned working copy first.');
  if(![dx,dy].every(v=>Number.isFinite(v)&&Math.abs(v)<=100000)||(!dx&&!dy))throw Error('Invalid move.');
  const mark=inspect(pdf,page).marks.find(x=>x.index===index);
  if(!mark?.rect)throw Error('Annotation selection changed.');
  const pg=pdf.getPage(page-1),ctx=pdf.context;
  const annotationRef=pg.node.Annots()!.get(index);
  for(const other of pdf.getPages())if(other!==pg){const a=other.node.Annots();for(let i=0;a&&i<a.size();i++)if(a.get(i)===annotationRef)throw Error('Shared annotation cannot be moved independently.');}
  const dict=ctx.lookup(annotationRef);
  if(!(dict instanceof PDFDict))throw Error('Annotation not found.');
  const translate=(arr:PDFArray)=>{
    if(arr.size()%2)throw Error('Unsupported annotation coordinates.');
    const values=Array.from({length:arr.size()},(_,i)=>Number(arr.lookup(i))+(i%2?dy:dx));
    if(!values.every(Number.isFinite))throw Error('Unsupported annotation coordinates.');
    return ctx.obj(values);
  };
  for(const name of ['Rect','QuadPoints','Vertices','L','CL']){
    const arr=dict.lookup(n(name));if(arr instanceof PDFArray)dict.set(n(name),translate(arr));
  }
  const ink=dict.lookup(n('InkList'));
  if(ink instanceof PDFArray){
    const strokes=ctx.obj([]);
    for(let i=0;i<ink.size();i++){
      const a=ink.lookup(i);if(!(a instanceof PDFArray))throw Error('Unsupported ink path.');
      strokes.push(translate(a));
    }
    dict.set(n('InkList'),strokes);
  }
  const popup=dict.lookup(n('Popup'));
  if(popup instanceof PDFDict){
    const rect=popup.lookup(n('Rect'));if(rect instanceof PDFArray)popup.set(n('Rect'),translate(rect));
  }
  return finishCopy(pdf,reachable(pdf));
}

// Independent annotation editing. Page contents and shared appearance streams
// are untouched; only the selected annotation dictionary is replaced or copied.
export async function changeMark(bytes:ArrayBuffer,page:number,index:number,op:'copy'|'resize'|'text',target?:number[],text?:string){
  const pdf=await PDFDocument.load(bytes.slice(0),{updateMetadata:false});
  if(hasSignature(pdf))throw Error('Create an unsigned working copy first.');
  const mark=inspect(pdf,page).marks.find(x=>x.index===index);
  if(!mark?.rect)throw Error('Annotation selection changed.');
  const pg=pdf.getPage(page-1),ctx=pdf.context,annots=pg.node.Annots()!;
  const ref=annots.get(index),original=ctx.lookup(ref);
  if(!(original instanceof PDFDict))throw Error('Annotation not found.');
  for(const other of pdf.getPages())if(other!==pg){const a=other.node.Annots();for(let i=0;a&&i<a.size();i++)if(a.get(i)===ref)throw Error('Shared annotation cannot be edited independently.');}
  const before=reachable(pdf),dict=op==='copy'?original.clone(ctx):original;
  const source=mark.rect;
  const [l,b,r,t]=[Math.min(source[0],source[2]),Math.min(source[1],source[3]),Math.max(source[0],source[2]),Math.max(source[1],source[3])];
  if(op==='text'){
    if(mark.kind!=='FreeText')throw Error('Only independent editable text annotations support double-click editing.');
    if(typeof text!=='string'||!text.trim()||text.length>4000)throw Error('Enter 1–4000 text characters.');
    const font=await pdf.embedFont(StandardFonts.Helvetica,{subset:false});
    const lines=text.replace(/\r/g,'').split('\n'),w=r-l,h=t-b;
    if(w<8||h<8)throw Error('Text box is too small.');
    const da=String(original.lookup(n('DA'))??'');
    const color=da.match(/([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+rg/);
    const rgb=color?color.slice(1).map(x=>Math.max(0,Math.min(1,Number(x)))):[0,0,0];
    const maxSize=Math.min(12,(h-6)/(lines.length*1.2),...lines.map(line=>line?((w-6)/font.widthOfTextAtSize(line,1)):12));
    if(!Number.isFinite(maxSize)||maxSize<4)throw Error('Text does not fit. Resize the annotation first.');
    const ops=['q', '0 0 '+w+' '+h+' re W n',rgb.join(' ')+' rg','BT','/F0 '+maxSize+' Tf'];
    for(let i=0;i<lines.length;i++)ops.push('1 0 0 1 3 '+(h-3-maxSize-i*maxSize*1.2)+' Tm',font.encodeText(lines[i]).toString()+' Tj');
    ops.push('ET','Q');
    const appearance=ctx.flateStream(ops.join('\n'),{Type:'XObject',Subtype:'Form',BBox:[0,0,w,h],Resources:{Font:{F0:font.ref}}});
    dict.set(n('AP'),ctx.obj({N:ctx.register(appearance)}));
    dict.set(n('Contents'),PDFHexString.fromText(text));
    dict.set(n('DA'),PDFHexString.fromText('/F0 '+maxSize+' Tf '+rgb.join(' ')+' rg'));
    dict.delete(n('RC'));dict.delete(n('DS'));
  }else{
    if(!target||target.length!==4||!target.every(Number.isFinite)||r<=l||t<=b||target[2]<=target[0]||target[3]<=target[1])throw Error('Invalid object rectangle.');
    if(dict.has(n('Popup'))&&op==='resize')throw Error('Annotations with attached popups cannot be resized independently.');
    const sx=(target[2]-target[0])/(r-l),sy=(target[3]-target[1])/(t-b);
    const transform=(arr:PDFArray)=>{
      if(arr.size()%2)throw Error('Unsupported annotation coordinates.');
      const values=Array.from({length:arr.size()},(_,j)=>j%2?target[1]+(Number(arr.lookup(j))-b)*sy:target[0]+(Number(arr.lookup(j))-l)*sx);
      if(!values.every(Number.isFinite))throw Error('Unsupported annotation coordinates.');
      return ctx.obj(values);
    };
    for(const name of ['Rect','QuadPoints','Vertices','L','CL']){
      const arr=original.lookup(n(name));if(arr instanceof PDFArray)dict.set(n(name),transform(arr));
    }
    const ink=original.lookup(n('InkList'));
    if(ink instanceof PDFArray){const paths=ctx.obj([]);for(let j=0;j<ink.size();j++){const path=ink.lookup(j);if(!(path instanceof PDFArray))throw Error('Unsupported ink path.');paths.push(transform(path));}dict.set(n('InkList'),paths);}
    if(op==='copy'){
      for(const key of ['Popup','IRT','RT','NM','StructParent'])dict.delete(n(key));
      dict.set(n('P'),pg.ref);
      annots.push(ctx.register(dict));
    }
  }
  const output=await finishCopy(pdf,before);
  const reopened=await PDFDocument.load(output.slice(0),{updateMetadata:false});
  const checked=inspect(reopened,page).marks;
  if(op==='copy'&&!checked.some(m=>m.index===annots.size()-1&&m.kind===mark.kind))throw Error('Copied annotation did not survive reopening.');
  return output;
}

export async function cleanCopy(bytes:ArrayBuffer,action:Action){
  const pdf=await PDFDocument.load(bytes.slice(0),{updateMetadata:false});
  if(hasSignature(pdf))throw Error('Create an unsigned working copy first.');
  const before=reachable(pdf);
  await editPage(pdf,action);
  return finishCopy(pdf,before);
}

async function editPage(pdf:PDFDocument,action:Action){
  const {page,annotations,image,box,color}=action;
  const pg=pdf.getPage(page-1),ctx=pdf.context;
  const {marks,images}=inspect(pdf,page);
  const indices=new Set(annotations);
  if(!indices.size&&!image)throw Error('Select a mark.');
  if(annotations.some(i=>!marks.some(m=>m.index===i)))throw Error('Selection has changed.');
  if(indices.size){
    const arr=pg.node.Annots()!;
    const remove=new Set(annotations.map(i=>arr.get(i)));
    const keep=ctx.obj([]);
    for(let i=0;i<arr.size();i++){
      const item=arr.get(i),d=ctx.lookup(item);
      if(indices.has(i))continue;
      if(d instanceof PDFDict&&String(d.lookup(n('Subtype')))==='/Popup'&&remove.has(d.get(n('Parent'))!))continue;
      keep.push(item);
    }
    pg.node.set(n('Annots'),keep);
  }
  if(image){
    const img=images.find(x=>x.name===image);
    if(!img)throw Error('Choose an image on this page.');
    // Page-local resource dictionaries avoid changing other pages that
    // reference the same scan or stamp.
    const resources=pg.node.Resources()!.clone(),objects=imageTable(pdf,page)!.clone();
    if(box){
      const canvas=await scanCanvas(img);
      const c=canvas.getContext('2d')!;
      const {x,y,w,h}=box;
      if(![x,y,w,h].every(Number.isSafeInteger)||x<0||y<0||w<2||h<2||x+w>canvas.width||y+h>canvas.height)throw Error('Select a larger area.');
      const pixels=c.getImageData(x,y,w,h);
      const mask=maskFor(box,action.strokes||[],color==='brush');
      const selected=color==='dark'?darkMarks(pixels.data,w,h,mask):mask;
      if(!filterInk(pixels.data,color,selected,paper(c,box),action.threshold))
        throw Error('No matching pixels. Try a different ink setting or trace with the brush.');
      c.putImageData(pixels,x,y);
      const frame=c.getImageData(0,0,canvas.width,canvas.height).data;
      const rgb=new Uint8Array(img.width*img.height*3);
      for(let i=0,j=0;i<frame.length;i+=4){rgb[j++]=frame[i];rgb[j++]=frame[i+1];rgb[j++]=frame[i+2];}
      const replacement=ctx.flateStream(rgb,{Type:'XObject',Subtype:'Image',ColorSpace:'DeviceRGB',BitsPerComponent:8,Width:img.width,Height:img.height});
      objects.set(n(image),ctx.register(replacement));
      canvas.width=canvas.height=0;
    }else{
      objects.set(n(image),ctx.register(ctx.stream('',{Type:'XObject',Subtype:'Form',BBox:[0,0,1,1],Resources:{}})));
    }
    resources.set(n('XObject'),objects);pg.node.set(n('Resources'),resources);
  }
}

export async function finishCopy(pdf:PDFDocument,before:Set<PDFObject>){
  const ctx=pdf.context;
  // Drop displaced annotation appearances and unshared image streams.
  const after=reachable(pdf);
  for(const [ref] of ctx.enumerateIndirectObjects())if(before.has(ref)&&!after.has(ref))ctx.delete(ref);
  const out=new Uint8Array(await pdf.save({useObjectStreams:false,updateFieldAppearances:false})).buffer;
  const check=await PDFDocument.load(out.slice(0),{updateMetadata:false});
  if(check.getPageCount()!==pdf.getPageCount())throw Error('Page count changed.');
  const geometry=(d:PDFDocument)=>d.getPages().map(p=>[p.getMediaBox(),p.getCropBox(),p.getRotation().angle]);
  if(JSON.stringify(geometry(check))!==JSON.stringify(geometry(pdf)))throw Error('Page geometry changed.');
  return out;
}

// Keep small glyphs, dark print edges and axis-aligned rules. Only consider
// connected strokes on light paper. No geometric transforms or OCR reflow.
// A blurred glyph has a dark core surrounded by lighter antialiasing.
// Protect the whole glyph, not just pixels crossing a single threshold.
function protectPrint(d:Uint8ClampedArray,w:number,h:number,bg:number){
  const n=w*h,lum=new Uint8Array(n),safe=new Uint8Array(n);
  let dark=0,soft=0;
  const core=Math.round(bg*.5);
  for(let i=0;i<n;i++){
    const j=i*4,hi=Math.max(d[j],d[j+1],d[j+2]),lo=Math.min(d[j],d[j+1],d[j+2]);
    const v=hi-lo>24||d[j+3]<250?255:hi;
    lum[i]=v;
    if(v<core)dark++;
    if(v>=core&&v<bg-24)soft++;
  }
  // Protect straight rules even where handwriting interrupts their tone.
  function rules(start:number,step:number,size:number){
    let first=-1,last=-1;
    for(let t=0;t<=size;t++){
      const k=start+t*step;
      if(t<size&&lum[k]<bg*.74){
        if(first<0)first=t;
        last=t;
      }else if(first>=0&&(t===size||t-last>3)){
        if(last-first>=Math.max(52,Math.min(120,size*.08))){
          for(let x=first;x<=last;x++)safe[start+x*step]=2;
        }
        first=-1;
      }
    }
  }
  for(let y=0;y<h;y++)rules(y*w,1,w);
  for(let x=0;x<w;x++)rules(x,w,h);
  const textPage=dark>n*.003&&soft>n*.002;
  const blur=textPage&&soft>dark*.38;
  if(textPage){
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const k=y*w+x;
      if(lum[k]>=core||safe[k])continue;
      let hits=0;
      for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1);v++)
        for(let u=Math.max(0,x-1);u<=Math.min(w-1,x+1);u++)if(lum[v*w+u]<core)hits++;
      if(hits>=3||lum[k]<core*.63)safe[k]=1;
    }
  }
  if(blur){
    // Use dense groups of dark pixels to locate runs of small printed
    // characters. Include weaker digits and punctuation on the same line.
    const integral=new Uint32Array((w+1)*(h+1));
    for(let y=0;y<h;y++){
      let sum=0;
      for(let x=0;x<w;x++){
        const pos=y*w+x;
        if(lum[pos]<core&&safe[pos]!==2)sum++;
        integral[(y+1)*(w+1)+x+1]=integral[y*(w+1)+x+1]+sum;
      }
    }
    const count=(x:number,y:number,r:number,s:number)=>{
      const l=Math.max(0,x-r),t=Math.max(0,y-s)*(w+1),b=Math.min(h,y+s+1)*(w+1),a=Math.min(w,x+r+1);
      return integral[b+a]-integral[t+a]-integral[b+l]+integral[t+l];
    };
    for(let i=0;i<n;i++){
      if(safe[i]===2||lum[i]>=bg*.69)continue;
      const x=i%w,y=Math.floor(i/w);
      if(count(x,y,21,6)>=23||count(x,y,6,6)>=15||
         (lum[i]<core&&count(x,y,14,10)>=25)||y<3||h-y<=3)safe[i]=1;
      else if(count(x,y,18,9)<13)safe[i]=0;
    }
  }
  const out=new Uint8Array(n);
  for(let i=0;i<n;i++){
    if(!safe[i])continue;
    const x=i%w,y=Math.floor(i/w),radius=2;
    for(let v=Math.max(0,y-radius);v<=Math.min(h-1,y+radius);v++)
      for(let u=Math.max(0,x-radius);u<=Math.min(w-1,x+radius);u++){
        const p=v*w+u;
        if(lum[p]<255||safe[i]===2)out[p]=1;
      }
  }
  // Release detached fragments of faint ticks that extend into a
  // protected margin. Never release a rule or a row of joined print.
  if(blur){
    const seen=new Uint8Array(n),stack=new Int32Array(n);
    for(let i=0;i<n;i++){
      if(!out[i]||lum[i]>bg*.785||seen[i])continue;
      let size=1,cores=0,cut=false,rule=false;
      stack[0]=i;seen[i]=1;
      for(let head=0;head<size;head++){
        const k=stack[head],x=k%w,y=Math.floor(k/w);
        if(safe[k]===2||y<3||y>=h-3||x===0||x===w-1)rule=true;
        if(lum[k]<core)cores++;
        for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1);v++)
          for(let u=Math.max(0,x-1);u<=Math.min(w-1,x+1);u++){
            const p=v*w+u;
            if(seen[p]||lum[p]>bg*.785)continue;
            if(!out[p]){cut=true;continue;}
            seen[p]=1;stack[size++]=p;
          }
      }
      if(rule||!cut||cores>6||size>58||size<=6&&cores>=2)continue;
      for(let j=0;j<size;j++){
        const k=stack[j],x=k%w,y=Math.floor(k/w);out[k]=0;
        for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1);v++)
          for(let u=Math.max(0,x-1);u<=Math.min(w-1,x+1);u++){
            const p=v*w+u;
            if(!safe[p]&&lum[p]>bg*.785)out[p]=0;
          }
      }
    }
  }
  // A long sweeping stroke isolated from any grid is unlike a letter.
  // Reject compact shapes, connected rules and components spanning a row.
  if(textPage){
    const seen=new Uint8Array(n),q=new Int32Array(n);
    for(let i=0;i<n;i++){
      if(seen[i]||lum[i]>=core)continue;
      let left=w,right=0,top=h,bottom=0,size=1,grid=false;
      q[0]=i;seen[i]=1;
      for(let head=0;head<size;head++){
        const k=q[head],x=k%w,y=Math.floor(k/w);
        if(safe[k]===2)grid=true;
        left=Math.min(x,left);right=Math.max(x,right);top=Math.min(top,y);bottom=Math.max(bottom,y);
        for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1);v++)
          for(let u=Math.max(0,x-1);u<=Math.min(w-1,x+1);u++){
            const p=v*w+u;
            if(seen[p]||lum[p]>=core)continue;
            seen[p]=1;q[size++]=p;
          }
      }
      const dx=right-left+1,dy=bottom-top+1;
      if(grid||dx<Math.max(48,w*.09)||dy<Math.max(14,h*.018)||dx>w*.60||dy>h*.3||
         size>dx*dy*.22||dx<dy*1.25)continue;
      for(let j=0;j<size;j++)out[q[j]]=0;
    }
  }
  return {out,blur,lum};
}

// A faint stamp on a sparse sheet can break into dozens of isolated
// fragments. Group nearby pale strokes before testing size and density.
// Require a varied, two-dimensional interior, not just a box or rule.
function paleClusters(lum:Uint8Array,safe:Uint8Array,d:Uint8ClampedArray,w:number,h:number,bg:number,q:Int32Array){
  const step=Math.max(4,Math.min(12,Math.round(Math.min(w,h)/200)));
  const nx=Math.ceil(w/step),ny=Math.ceil(h/step),tiles=new Uint8Array(nx*ny);
  const low=bg*.51;
  for(let i=0;i<lum.length;i++){
    if(!safe[i]&&lum[i]>=low&&lum[i]<bg-17)
      tiles[Math.floor(i%w/step)+nx*Math.floor(i/(w*step))]=1;
  }
  let changed=0;
  for(let t=0;t<tiles.length;t++){
    if(!tiles[t])continue;
    let l=nx,r=0,u=ny,b=0,n=1;
    tiles[t]=0;q[0]=t;
    for(let j=0;j<n;j++){
      const x=q[j]%nx,y=Math.floor(q[j]/nx);
      l=Math.min(l,x);r=Math.max(r,x);u=Math.min(u,y);b=Math.max(b,y);
      for(let v=Math.max(0,y-1);v<=Math.min(ny-1,y+1);v++)
        for(let a=Math.max(0,x-1);a<=Math.min(nx-1,x+1);a++){
          const p=a+v*nx;
          if(tiles[p]){tiles[p]=0;q[n++]=p;}
        }
    }
    const dx=(r-l+1)*step,dy=(b-u+1)*step;
    if(n<20||dx<step*8||dy<step*6||dx>dy*5||dy>dx*3||dx>w*.8||dy>h*.9)continue;
    let ink=0,deep=0,mid=0,dark=0;
    for(let j=0;j<n;j++){
      const x=q[j]%nx*step,y=Math.floor(q[j]/nx)*step;
      for(let v=y;v<Math.min(y+step,h);v++)for(let a=x;a<Math.min(x+step,w);a++){
        const k=v*w+a;
        if(lum[k]<low)dark++;
        if(safe[k]||lum[k]<low||lum[k]>=bg-17)continue;
        ink++;
        if(lum[k]<bg-54)deep++;
        if(Math.abs(a-l*step-dx/2)<dx*.34&&Math.abs(v-u*step-dy/2)<dy*.34)mid++;
      }
    }
    if(ink<dx*dy*.045||ink>dx*dy*.58||deep<ink*.015||deep>ink*.72||mid<ink*.18||dark>ink*.12)continue;
    for(let j=0;j<n;j++){
      const x=q[j]%nx*step,y=Math.floor(q[j]/nx)*step;
      for(let v=Math.max(0,y-2*step);v<Math.min(y+3*step,h);v++)
        for(let a=Math.max(0,x-2*step);a<Math.min(x+3*step,w);a++){
          const k=v*w+a;
          if(safe[k]||lum[k]<low||lum[k]>=bg-1||d[k*4]===bg)continue;
          d[k*4]=d[k*4+1]=d[k*4+2]=bg;changed++;
        }
    }
  }
  return changed;
}

// A pale grey header/cell is a different paper tone from the white page.
// Detect large, nearly rectangular flat neutral regions using sparse samples.
// Clean only the interior on its own local background; never whiten the cell.
function grayPanels(ctx:CanvasRenderingContext2D,w:number,h:number){
  const source=ctx.getImageData(0,0,w,h),d=source.data;
  const step=8,nx=Math.floor(w/step),ny=Math.floor(h/step);
  const labels=new Uint8Array(nx*ny),q=new Int32Array(nx*ny);
  for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
    const bins=new Uint8Array(64);
    for(const [dx,dy] of [[2,2],[5,2],[2,5],[5,5],[4,4]]){
      const k=4*((y*step+dy)*w+x*step+dx),lo=Math.min(d[k],d[k+1],d[k+2]),hi=Math.max(d[k],d[k+1],d[k+2]);
      if(d[k+3]===255&&lo>=178&&hi<=244&&hi-lo<=22)bins[Math.round((d[k]+d[k+1]+d[k+2])/12)]++;
    }
    for(let i=0;i<64;i++)if(bins[i]>=3){labels[y*nx+x]=i;break;}
  }
  const panels:{x:number;y:number;image:ImageData;changed:number}[]=[];
  for(let i=0;i<labels.length;i++){
    const tone=labels[i];if(!tone)continue;
    let l=nx,r=0,t=ny,b=0,len=1;
    labels[i]=0;q[0]=i;
    for(let a=0;a<len;a++){
      const k=q[a],x=k%nx,y=Math.floor(k/nx);
      l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
      for(let v=Math.max(0,y-1);v<=Math.min(ny-1,y+1);v++)
        for(let u=Math.max(0,x-1);u<=Math.min(nx-1,x+1);u++){
          const p=v*nx+u;
          if(labels[p]&&Math.abs(labels[p]-tone)<=1){labels[p]=0;q[len++]=p;}
        }
    }
    const cw=(r-l+1)*step,ch=(b-t+1)*step;
    if(cw<48||ch<40||len<(r-l+1)*(b-t+1)*.62||cw*ch>w*h*.85)continue;
    const x=l*step,y=t*step;
    const image=ctx.getImageData(x,y,cw,ch),data=image.data;
    // Estimate the exact original background RGB from the dominant flat tone.
    const modes=new Map<number,number>();
    for(let k=0;k<data.length;k+=4){
      const rr=data[k],gg=data[k+1],bb=data[k+2];
      if(Math.abs((rr+gg+bb)/12-tone)>1||Math.max(rr,gg,bb)-Math.min(rr,gg,bb)>22)continue;
      const key=(rr<<16)|(gg<<8)|bb;modes.set(key,(modes.get(key)||0)+1);
    }
    let key=0,count=0;for(const [k,n] of modes)if(n>count){key=k;count=n;}
    if(count<cw*ch*.30)continue; // not a flat panel (e.g. a photo)
    const rgb=[key>>16,(key>>8)&255,key&255],bg=Math.round((rgb[0]+rgb[1]+rgb[2])/3);
    const canvas=document.createElement('canvas');canvas.width=cw;canvas.height=ch;
    const c=canvas.getContext('2d',{willReadFrequently:true})!,normalized=c.createImageData(cw,ch);
    for(let k=0;k<data.length;k+=4){
      for(let z=0;z<3;z++)normalized.data[k+z]=Math.min(255,data[k+z]+255-rgb[z]);
      normalized.data[k+3]=data[k+3];
    }
    c.putImageData(normalized,0,0);
    // Use the existing rule/print protection on the local white-equivalent crop.
    let changed=0;
    if(universalInk(canvas,false)){
      const cleaned=c.getImageData(0,0,cw,ch).data;
      for(let yy=2;yy<ch-2;yy++)for(let xx=2;xx<cw-2;xx++){
        const k=(yy*cw+xx)*4;
        if(cleaned[k]===normalized.data[k]&&cleaned[k+1]===normalized.data[k+1]&&cleaned[k+2]===normalized.data[k+2])continue;
        // Preserve dark printed strokes and cell-edge geometry.
        if(Math.max(data[k],data[k+1],data[k+2])<bg*.48)continue;
        for(let z=0;z<3;z++)data[k+z]=rgb[z];changed++;
      }
    }
    canvas.width=canvas.height=0;
    panels.push({x,y,image,changed});
  }
  return panels;
}

export function universalInk(canvas:HTMLCanvasElement,includePanels=true){
  const w=canvas.width,h=canvas.height,N=w*h;
  if(!N||N>16000000)throw Error('Image exceeds 16 megapixels.');
  const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
  const panels=includePanels?grayPanels(ctx,w,h):[];
  const restorePanels=()=>{let total=0;for(const p of panels){ctx.putImageData(p.image,p.x,p.y);total+=p.changed;}return total;};
  const bg=paper(ctx,{x:0,y:0,w,h});
  if(bg<190)return restorePanels();
  const frame=ctx.getImageData(0,0,w,h),d=frame.data;
  const {out:safe,blur,lum}=protectPrint(d,w,h,bg);
  // Keep local panels out of the global white-paper classification and count
  // only real pixel changes, not temporary changes later restored.
  for(const p of panels)for(let y=p.y;y<p.y+p.image.height;y++)
    safe.fill(2,y*w+p.x,y*w+p.x+p.image.width);
  const labels=new Uint8Array(N);
  let light=0;
  for(let i=0;i<N;i++){
    const k=4*i,r=d[k],g=d[k+1],b=d[k+2],hi=Math.max(r,g,b),lo=Math.min(r,g,b);
    if(d[k+3]<250)continue;
    if(safe[i]===2){light++;continue;}
    if(lo>=bg-22){light++;continue;}
    if(safe[i]){
      if(blur||lum[i]<bg*.5||lum[i]===255||lum[i]>=bg-22)continue;
      // On sharp scans, keep antialiasing but allow uniform, lighter
      // ink to meet the dark edge without leaving a bright outline.
      const x=i%w,y=Math.floor(i/w);
      let same=0;
      for(let v=Math.max(0,y-2);v<=Math.min(h-1,y+2);v++)
        for(let u=Math.max(0,x-2);u<=Math.min(w-1,x+2);u++)if(lum[v*w+u]===lum[i])same++;
      if(same<7)continue;
    }
    if(blur&&lum[i]<255){labels[i]=2;continue;}
    labels[i]=hi-lo>=24&&hi>=85?1:lo>=105&&hi-lo<24?2:hi<105?3:0;
  }
  if(light<N*.55)return restorePanels();
  const queue=new Int32Array(N);
  let changed=0;
  for(let i=0;i<N;i++){
    const type=labels[i];if(!type)continue;
    let a=w,b=h,c=0,e=0,length=1;
    queue[0]=i;labels[i]=0;
    for(let j=0;j<length;j++){
      const q=queue[j],x=q%w,y=Math.floor(q/w);
      a=Math.min(a,x);b=Math.min(b,y);c=Math.max(c,x);e=Math.max(e,y);
      for(let yy=Math.max(0,y-1);yy<=Math.min(h-1,y+1);yy++)
        for(let xx=Math.max(0,x-1);xx<=Math.min(w-1,x+1);xx++){
          const m=yy*w+xx;
          if(labels[m]===type){labels[m]=0;queue[length++]=m;}
        }
    }
    const dx=c-a+1,dy=e-b+1,span=Math.max(dx,dy);
    if(type===2&&blur){
      if(length<3||span<2||length>N*.24)continue;
      if(length<14&&span<6){
        let strong=false;
        for(let j=0;j<length;j++)if(lum[queue[j]]<bg*.45)strong=true;
        if(strong)continue;
      }
    }else if(type===1){
      if(length<8||span<6||length>N*.12)continue;
    }else{
      const scale=Math.min(w,h);
      if(span<Math.max(20,scale*(type===2 ? .019 : .075))||Math.min(dx,dy)<Math.max(6,scale*.009)
        ||dx>w*.62||dy>h*.45||length>dx*dy*.46||a===0||b===0||c===w-1||e===h-1)continue;
      // Strong, straight horizontal or vertical edges suggest a table or box.
      let ruled=false;
      const rows=new Uint32Array(dy),cols=new Uint32Array(dx);
      for(let j=0;j<length;j++){
        const pos=queue[j];
        if(++rows[Math.floor(pos/w)-b]>.84*dx||++cols[pos%w-a]>.84*dy){ruled=true;break;}
      }
      if(ruled)continue;
    }
    for(let j=0;j<length;j++){
      const k=queue[j]*4;
      d[k]=d[k+1]=d[k+2]=bg;
    }
    changed+=length;
  }
  if(!blur)changed+=paleClusters(lum,safe,d,w,h,bg,queue);
  if(changed&&blur){
    // Feather cleanup into the faint halo of removed ink only.
    const halo=new Uint8Array(N);
    for(let k=0;k<N;k++){
      if(safe[k]||lum[k]>=bg-22||d[k*4]!==bg)continue;
      const x=k%w,y=Math.floor(k/w);
      for(let v=Math.max(0,y-6);v<=Math.min(h-1,y+6);v++)
        halo.fill(1,v*w+Math.max(0,x-6),v*w+Math.min(w,x+7));
    }
    for(let k=0;k<N;k++){
      if(safe[k]||lum[k]===255||lum[k]<bg-22||lum[k]>=bg-2)continue;
      if(!halo[k])continue;
      d[k*4]=d[k*4+1]=d[k*4+2]=bg;
    }
  }
  if(changed)ctx.putImageData(frame,0,0);
  return changed+restorePanels();
}

function addScanOverlay(pdf:PDFDocument,num:number,bounds:number[],w:number,h:number,rgb:Uint8Array,alpha:Uint8Array){
  // Keep the original page content and searchable text. Only put
  // paper colour over changed pixels. This is not secure redaction.
  const ctx=pdf.context,pg=pdf.getPage(num-1),node=pg.node;
  const spec={Type:'XObject',Subtype:'Image',Width:w,Height:h,ColorSpace:'DeviceGray',BitsPerComponent:8,Interpolate:false};
  const mask=ctx.register(ctx.flateStream(alpha,spec));
  const overlay=ctx.register(ctx.flateStream(rgb,{...spec,ColorSpace:'DeviceRGB',SMask:mask}));
  const resources=node.Resources()?.clone()||ctx.obj({});
  const objects=resources.lookupMaybe(n('XObject'),PDFDict)?.clone()||ctx.obj({});
  const key=objects.uniqueKey('CleanScan');
  objects.set(key,overlay);resources.set(n('XObject'),objects);
  node.set(n('Resources'),resources);
  const old=node.Contents();
  const contents=old instanceof PDFArray?old.clone():ctx.obj([]);
  if(old instanceof PDFStream)contents.push(node.get(n('Contents'))!);
  contents.insert(0,ctx.getPushGraphicsStateContentStream());
  contents.push(ctx.getPopGraphicsStateContentStream());
  const [x,y,r,t]=bounds;
  const matrix=[r-x,0,0,t-y,x,y].map(v=>v.toFixed(7)).join(' ');
  contents.push(ctx.register(ctx.flateStream('q '+matrix+' cm '+key.toString()+' Do Q')));
  node.set(n('Contents'),contents);
}

// PDF.js can see composited scans even when a single editable page image
// does not exist (tiles, image masks, inline images and nested forms).
function renderedScans(source:ArrayBuffer){
  let task:import('pdfjs-dist').PDFDocumentLoadingTask|undefined;
  return {
    async apply(pdf:PDFDocument,num:number):Promise<boolean>{
      const js=await import('pdfjs-dist');
      task??=js.getDocument({data:new Uint8Array(source.slice(0)),isEvalSupported:false});
      const page=await (await task.promise).getPage(num);
      const canvas=document.createElement('canvas');
      try{
        const ops=await page.getOperatorList({annotationMode:js.AnnotationMode.DISABLE});
        const types=new Set<number>([js.OPS.paintImageXObject,js.OPS.paintImageMaskXObject,
          js.OPS.paintInlineImageXObject,js.OPS.paintImageXObjectRepeat,js.OPS.paintImageMaskXObjectRepeat,
          js.OPS.paintInlineImageXObjectGroup,js.OPS.paintImageMaskXObjectGroup]);
        if(!ops.fnArray.some(op=>types.has(op)))return false;
        const base=page.getViewport({scale:1,rotation:0});
        // Work in unrotated crop coordinates, at a bounded scan density.
        const target=base.width>=780&&base.width<=1160?base.width:1000;
        const scale=Math.min(target/base.width,2200/base.height,4);
        const view=page.getViewport({scale,rotation:0});
        const w=canvas.width=Math.max(1,Math.round(view.width)),h=canvas.height=Math.max(1,Math.round(view.height));
        const c=canvas.getContext('2d',{willReadFrequently:true})!;
        await page.render({canvasContext:c,viewport:view,annotationMode:js.AnnotationMode.DISABLE,
          transform:[w/view.width,0,0,h/view.height,0,0]}).promise;
        const original=c.getImageData(0,0,w,h).data;
        if(!universalInk(canvas))return false;
        const clean=c.getImageData(0,0,w,h).data;
        const rgb=new Uint8Array(w*h*3),alpha=new Uint8Array(w*h);
        let diff=0;
        for(let i=0;i<alpha.length;i++){
          const k=i*4;
          rgb[i*3]=clean[k];rgb[i*3+1]=clean[k+1];rgb[i*3+2]=clean[k+2];
          if(Math.max(original[k],original[k+1],original[k+2])<90)continue;
          if(original[k]===clean[k]&&original[k+1]===clean[k+1]&&original[k+2]===clean[k+2])continue;
          alpha[i]=255;diff++;
        }
        if(!diff)return false;
        // Keep visible, native text out of the overlay. An invisible OCR
        // layer alone does not prevent visual cleanup of the scan below it.
        let mode=0,visible=false;
        const modes:number[]=[];
        for(let i=0;i<ops.fnArray.length;i++){
          const op=ops.fnArray[i];
          if(op===js.OPS.save)modes.push(mode);
          if(op===js.OPS.restore)mode=modes.pop()??0;
          if(op===js.OPS.setTextRenderingMode)mode=ops.argsArray[i][0];
          if(op===js.OPS.showText&&(mode&3)!==3){visible=true;break;}
        }
        if(visible){
          const text=await page.getTextContent();
          for(const item of text.items){
            if(!('str' in item)||!item.str.trim())continue;
            const m=js.Util.transform(view.transform,item.transform);
            const size=Math.hypot(m[2],m[3]),angle=Math.atan2(m[1],m[0]);
            const dx=Math.cos(angle),dy=Math.sin(angle);
            const endX=m[4]+item.width*scale*dx,endY=m[5]+item.width*scale*dy;
            const padX=2+Math.abs(dy)*size,padY=2+Math.abs(dx)*size;
            const x0=Math.max(0,Math.floor(Math.min(m[4],endX)-padX));
            const x1=Math.min(w,Math.ceil(Math.max(m[4],endX)+padX));
            const y0=Math.max(0,Math.floor(Math.min(m[5],endY)-padY));
            const y1=Math.min(h,Math.ceil(Math.max(m[5],endY)+padY));
            if(x0<x1)for(let y=y0;y<y1;y++)alpha.fill(0,y*w+x0,y*w+x1);
          }
          if(!alpha.some(v=>v!==0))return false;
        }
        addScanOverlay(pdf,num,page.view,w,h,rgb,alpha);
        return true;
      }finally{canvas.width=canvas.height=0;page.cleanup();}
    },
    async close(){await task?.destroy().catch(()=>{});}
  };
}

export async function universalCopy(bytes:ArrayBuffer,pages:number[],progress:(i:number)=>void,allowUnchanged=false){
  const pdf=await PDFDocument.load(bytes.slice(0),{updateMetadata:false});
  const ctx=pdf.context;
  if(!pages.length||pages.some(p=>!Number.isInteger(p)||p<1||p>pdf.getPageCount()))throw Error('Invalid page selection.');
  if(hasSignature(pdf))throw Error('Signature fields detected. Create an unsigned working copy first.');
  const before=reachable(pdf),changed:number[]=[],skipped:number[]=[];
  const seen=new Map<PDFRawStream,PDFRef|null>();
  let marks=0,scans=0;
  const rendered:number[]=[],fallback=renderedScans(bytes);
  try{
    for(const page of new Set(pages)){
      progress(page);
      await new Promise(resolve=>setTimeout(resolve,0));
      const info=inspect(pdf,page);
      let edited=false;
      if(info.marks.length){
        await editPage(pdf,{page,annotations:info.marks.map(m=>m.index),color:'all'});
        marks+=info.marks.length;edited=true;
      }
      const node=pdf.getPage(page-1).node;
      // A lone small logo is not a page scan. Use page proportions as a
      // conservative guard, and never rescale the image to match the page.
      const {width:pw,height:ph}=pdf.getPage(page-1).getCropBox();
      const img=info.images.find(({width,height})=>Math.min(width,height)>=128&&
        Math.abs(Math.log((width/height)/(pw/ph)))<.23);
      let cleanedScan=false;
      if(img&&info.images.length===1){
        try{
          if(!seen.has(img.stream)){
            const canvas=await scanCanvas(img);
            try{
              let ref:PDFRef|null=null;
              if(universalInk(canvas)){
                const {width,height}=canvas;
                const data=canvas.getContext('2d')!.getImageData(0,0,width,height).data;
                const rgb=new Uint8Array(width*height*3);
                for(let i=0,j=0;i<data.length;i+=4){rgb[j++]=data[i];rgb[j++]=data[i+1];rgb[j++]=data[i+2];}
                const replacement=ctx.flateStream(rgb,{Type:'XObject',Subtype:'Image',ColorSpace:'DeviceRGB',BitsPerComponent:8,Width:width,Height:height});
                const interp=img.stream.dict.get(n('Interpolate'));if(interp)replacement.dict.set(n('Interpolate'),interp);
                ref=ctx.register(replacement);
              }
              seen.set(img.stream,ref);
            }finally{canvas.width=canvas.height=0;}
          }
          const ref=seen.get(img.stream);
          if(ref){
            const resources=node.Resources()!.clone(),objects=imageTable(pdf,page)!.clone();
            objects.set(n(img.name),ref);resources.set(n('XObject'),objects);node.set(n('Resources'),resources);
            scans++;edited=true;cleanedScan=true;
          }
        }catch(e){
          if(e instanceof RangeError)throw e;
          // Direct decoding is optional. Try the same renderer as preview.
        }
      }
      if(!cleanedScan&&typeof document!=='undefined'){
        try{
          if(await fallback.apply(pdf,page)){
            rendered.push(page);scans++;edited=true;
          }
        }catch(e){
          if(e instanceof RangeError)throw e;
          skipped.push(page);
        }
      }
      if(edited)changed.push(page);
    }
  }finally{await fallback.close();}
  if(!changed.length&&allowUnchanged)return {output:bytes,changed,skipped,marks,scans,rendered};
  if(!changed.length)throw Error(skipped.length?
    'The scan could not be rendered for cleanup on pages '+skipped.join(', ')+'. Try a clear PNG of the page.':
    'No separate marks or distinct ink strokes found. The original is unchanged.');
  const output=await finishCopy(pdf,before);
  return {output,changed,skipped,marks,scans,rendered};
}
