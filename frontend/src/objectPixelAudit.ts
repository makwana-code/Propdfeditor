// Compare deterministic opaque-white renders in actual viewport coordinates.
// Only isolated, one-level antialias rounding at existing edges is tolerated
// for structurally audited annotation / XObject changes. Native regeneration
// must still match exactly outside the selected geometry.
type Frame={width:number;height:number;data:Uint8ClampedArray};
type Region=[number,number,number,number];
export function auditObjectPixels(a:Frame,b:Frame,viewWidth:number,viewHeight:number,boxes:Region[],structural:boolean){
  if(a.width!==b.width||a.height!==b.height||a.data.length!==b.data.length)
    throw Error('Page geometry changed.');
  const w=a.width,h=a.height;
  const limits=boxes.map(r=>[Math.floor(r[0]*viewWidth)-3,Math.floor(r[1]*viewHeight)-3,Math.ceil(r[2]*viewWidth)+3,Math.ceil(r[3]*viewHeight)+3]);
  let rounding=0;
  const maxRounding=Math.max(16,Math.floor(w*h*.005));
  function existingEdge(x:number,y:number,i:number){
    // Never tolerate even a one-level change on a flat background.
    for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1);v++)for(let u=Math.max(0,x-1);u<=Math.min(w-1,x+1);u++){
      const k=4*(v*w+u);
      for(let c=0;c<3;c++)if(Math.abs(a.data[i+c]-a.data[k+c])>=12&&Math.abs(b.data[i+c]-b.data[k+c])>=12)return true;
    }
    return false;
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    if(limits.some(r=>x>=r[0]&&x<=r[2]&&y>=r[1]&&y<=r[3]))continue;
    const i=(y*w+x)*4;
    const delta=Math.max(Math.abs(a.data[i]-b.data[i]),Math.abs(a.data[i+1]-b.data[i+1]),Math.abs(a.data[i+2]-b.data[i+2]));
    if(!delta)continue;
    if(structural&&delta===1&&rounding<maxRounding&&existingEdge(x,y,i)){rounding++;continue;}
    throw Error('OBJECT_PIXEL_AUDIT_FAILED: nearby page content changed.');
  }
  return {rounding};
}
