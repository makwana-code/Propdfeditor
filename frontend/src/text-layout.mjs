export const groupNativeHits = function(hits,width,height,scale) {
  const sorted=[...hits].sort((a,b)=>(a.baseline??(a.y+a.h))-(b.baseline??(b.y+b.h))||a.x-b.x);
  const rows=[];
  for(const hit of sorted){
    const baseline=hit.baseline??(hit.y+hit.h);
    const prev=rows[rows.length-1];
    if(prev&&Math.abs(baseline-(prev[0].baseline??(prev[0].y+prev[0].h)))*height<=Math.max(1,Math.min(hit.fontSize,prev[0].fontSize)*scale*.18))prev.push(hit);
    else rows.push([hit]);
  }
  const result=[];
  for(const row of rows){
    row.sort((a,b)=>a.x-b.x);
    let block=[];
    function flush(){
      if(!block.length)return;
      const first=block[0];
      if(block.length===1){result.push(first);block=[];return;}
      const x=Math.min(...block.map(v=>v.x)),y=Math.min(...block.map(v=>v.y));
      const right=Math.max(...block.map(v=>v.x+v.w)),bottom=Math.max(...block.map(v=>v.y+v.h));
      let text=first.text;
      for(let i=1;i<block.length;i++){
        const p=block[i-1],v=block[i],gap=(v.x-p.x-p.w)*width;
        if(gap>Math.max(1,Math.min(p.fontSize,v.fontSize)*scale*.16)&&!/\s$/.test(text)&&!/^\s/.test(v.text)&&!/^[.,:/-]/.test(v.text)&&!/[.,:/-]$/.test(text))text+=' ';
        text+=v.text;
      }
      result.push({...first,id:first.id+'-line',text,x,y,w:right-x,h:bottom-y,sourceRects:block.flatMap(v=>v.sourceRects?.length?v.sourceRects:[{x0:v.x,y0:v.y,x1:v.x+v.w,y1:v.y+v.h}])});
      block=[];
    }
    for(const hit of row){
      const prev=block[block.length-1];
      if(prev){
        const em=Math.min(prev.fontSize,hit.fontSize)*scale;
        const gap=(hit.x-prev.x-prev.w)*width;
        const incompatible=!!prev.bold!==!!hit.bold||!!prev.italic!==!!hit.italic||String(prev.fontFamily||prev.fontName||'').toLowerCase()!==String(hit.fontFamily||hit.fontName||'').toLowerCase()||Math.abs(prev.fontSize-hit.fontSize)>Math.max(prev.fontSize,hit.fontSize)*.08;
        if(incompatible||prev.baseline===undefined||hit.baseline===undefined||gap>Math.max(1,em*.4)||gap< -Math.max(1,em*.25))flush();
      }
      block.push(hit);
    }
    flush();
  }
  return result;
};
export const canNudge = function(tool,selectedId,editingTextId,isTyping,busy,command,altKey,key){return (tool==='select'||tool==='edit')&&!!selectedId&&!editingTextId&&!isTyping&&!busy&&!command&&!altKey&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(key)};
export const safeMaskRect = function(rect){return{x0:Math.max(0,rect.x0),y0:Math.max(0,rect.y0),x1:Math.min(1,rect.x1),y1:Math.min(1,rect.y1)}};
