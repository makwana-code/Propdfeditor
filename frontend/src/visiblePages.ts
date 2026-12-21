// Keep canvas backing stores only for visible pages and a small scroll margin.
// The consumer renders serially. Abort also wakes a consumer waiting on scroll.
export async function* visiblePages(refs:Map<number,HTMLCanvasElement>,count:number,
                                   signal:AbortSignal,thumbs=false) {
  if(count<=12 || typeof IntersectionObserver==='undefined'){
    for(let page=1;page<=count&&!signal.aborted;page++)yield page;
    return;
  }
  const queued=new Set<number>(), visible=new Set<number>();
  const indices=new Map<Element,number>();
  let wake=()=>{};
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries){
      const page=indices.get(entry.target);
      if(!page)continue;
      if(entry.isIntersecting){
        if(!visible.has(page))queued.add(page);
        visible.add(page);
      }else{
        visible.delete(page);queued.delete(page);
        const canvas=refs.get(page);
        if(canvas&&canvas.dataset.rendered){
          canvas.width=1;canvas.height=1;delete canvas.dataset.rendered;
        }
      }
    }
    wake();
  },{rootMargin:thumbs?'450px 0px':'800px 0px'});
  const cancel=()=>{observer.disconnect();wake();};
  signal.addEventListener('abort',cancel,{once:true});
  try{
    for(const [page,canvas] of refs){
      if(!canvas.style.height){
        canvas.width=canvas.height=1;
        canvas.style.width=thumbs?'92px':'650px';
        canvas.style.height=thumbs?'118px':'840px';
      }
      indices.set(canvas,page);observer.observe(canvas);
    }
    while(!signal.aborted){
      if(!queued.size){await new Promise<void>(resolve=>{wake=resolve;});continue;}
      const page=queued.values().next().value!;
      queued.delete(page);
      yield page;
      const canvas=refs.get(page);
      if(!signal.aborted&&canvas){
        if(visible.has(page))canvas.dataset.rendered='1';
        else{canvas.width=1;canvas.height=1;}
      }
    }
  }finally{observer.disconnect();signal.removeEventListener('abort',cancel);}
}
