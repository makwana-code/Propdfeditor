import {PDFDocument,PDFDict,PDFArray,PDFName,PDFRawStream,PDFRef,PDFStream,PDFObject,PDFObjectCopier} from 'pdf-lib';

const n=PDFName.of;
export type Box={x:number,y:number,w:number,h:number};
export type Ink='blue'|'red'|'green'|'all'|'dark'|'pencil'|'brush';
export type Stroke={points:number[][],width:number,protect:boolean};
export type Action={page:number,annotations:number[],image?:string,box?:Box,color:Ink,strokes?:Stroke[],threshold?:number};
export type Mark={index:number,kind:string};
const imageTable=(pdf:PDFDocument,page:number)=>pdf.getPage(page-1).node.Resources()?.lookupMaybe(n('XObject'),PDFDict);

export function inspect(pdf:PDFDocument,page:number){
  const a=pdf.getPage(page-1).node.Annots();
  const marks:Mark[]=[];
  for(let i=0;a&&i<a.size();i++){
    const d=pdf.context.lookup(a.get(i));
    if(!(d instanceof PDFDict))continue;
    const kind=String(d.lookup(n('Subtype')));
    if(['/Stamp','/Ink','/Highlight','/Underline','/StrikeOut','/Squiggly','/Line','/Circle','/Square','/Polygon','/PolyLine','/FreeText','/Caret'].includes(kind))marks.push({index:i,kind:kind.slice(1)});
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
