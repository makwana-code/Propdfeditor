import {PDFDocument,PDFDict,PDFArray,PDFName,PDFRawStream,PDFRef,PDFStream,PDFObject} from 'pdf-lib';

const n=PDFName.of;
export type Box={x:number,y:number,w:number,h:number};
export type Action={page:number,annotations:number[],image?:string,box?:Box,color:'blue'|'red'};
export type Mark={index:number,kind:string};
const imageTable=(pdf:PDFDocument,page:number)=>pdf.getPage(page-1).node.Resources()?.lookupMaybe(n('XObject'),PDFDict);

export function inspect(pdf:PDFDocument,page:number){
  const a=pdf.getPage(page-1).node.Annots();
  const marks:Mark[]=[];
  for(let i=0;a&&i<a.size();i++){
    const d=pdf.context.lookup(a.get(i));
    if(!(d instanceof PDFDict))continue;
    const kind=String(d.lookup(n('Subtype')));
    if(kind==='/Stamp'||kind==='/Ink')marks.push({index:i,kind:kind.slice(1)});
  }
  const images=[];
  for(const [name,ref] of imageTable(pdf,page)?.entries()||[]){
    const obj=pdf.context.lookup(ref);
    if(obj instanceof PDFRawStream && String(obj.dict.lookup(n('Subtype')))==='/Image'){
      const width=Number(obj.dict.lookup(n('Width'))),height=Number(obj.dict.lookup(n('Height')));
      images.push({name:name.decodeText(),width,height,stream:obj});
    }
  }
  return {marks,images};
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
    throw Error('Selective colour cleanup supports scans up to 16 megapixels.');
  const space=d.lookup(n('ColorSpace'));
  const icc=space instanceof PDFArray&&String(space.lookup(0))==='/ICCBased'?space.lookup(1):null;
  const rgbSpace=String(space)==='/DeviceRGB'||(icc instanceof PDFStream&&Number(icc.dict.lookup(n('N')))===3);
  if(d.has(n('SMask'))||d.has(n('Mask'))||d.has(n('Decode'))||!rgbSpace||Number(d.lookup(n('BitsPerComponent')))!==8)
    throw Error('Select a standard RGB scan for colour cleanup.');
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

export function filterInk(data:Uint8ClampedArray,color:'red'|'blue'){
  let changed=0;
  for(let i=0;i<data.length;i+=4){
    const r=data[i],g=data[i+1],b=data[i+2];
    const peak=color==='red'?r:b,other=color==='red'?Math.max(g,b):Math.max(r,g);
    // Never touch neutral pixels or near-black print. Retain dark luminance
    // at intersections instead of whitening the selected rectangle.
    if(peak<85||peak-other<24)continue;
    const shade=peak>=165?255:peak;
    data[i]=data[i+1]=data[i+2]=shade;changed++;
  }
  return changed;
}

function reachable(pdf:PDFDocument){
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

export async function cleanCopy(bytes:ArrayBuffer,action:Action){
  const pdf=await PDFDocument.load(bytes.slice(0),{updateMetadata:false});
  const {page,annotations,image,box,color}=action;
  const pg=pdf.getPage(page-1),ctx=pdf.context;
  const before=reachable(pdf);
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
      if(![x,y,w,h].every(Number.isSafeInteger)||x<0||y<0||w<2||h<2||x+w>canvas.width||y+h>canvas.height)throw Error('Drag over the coloured mark.');
      const pixels=c.getImageData(x,y,w,h);
      if(!filterInk(pixels.data,color))throw Error('No matching coloured pixels in this region.');
      c.putImageData(pixels,x,y);
      const frame=c.getImageData(0,0,canvas.width,canvas.height).data;
      const rgb=new Uint8Array(img.width*img.height*3);
      for(let i=0,j=0;i<frame.length;i+=4){rgb[j++]=frame[i];rgb[j++]=frame[i+1];rgb[j++]=frame[i+2];}
      const replacement=ctx.flateStream(rgb,{Type:'XObject',Subtype:'Image',ColorSpace:img.stream.dict.get(n('ColorSpace'))!,BitsPerComponent:8,Width:img.width,Height:img.height});
      objects.set(n(image),ctx.register(replacement));
      canvas.width=canvas.height=0;
    }else{
      objects.set(n(image),ctx.register(ctx.stream('',{Type:'XObject',Subtype:'Form',BBox:[0,0,1,1],Resources:{}})));
    }
    resources.set(n('XObject'),objects);pg.node.set(n('Resources'),resources);
  }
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
