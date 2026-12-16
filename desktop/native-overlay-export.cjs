'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {buildTextOverlay}=require('./native-text-overlay.cjs');
const {inspectOverlayTarget}=require('./native-overlay-inspection.cjs');
const exec=promisify(execFile);
const GIB=1024**3;
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
async function runBoundedQpdf(nativeExe,args,{budget,timeout=120000,maxBuffer=4*1024*1024}){
  if(!Number.isSafeInteger(budget)||budget<512*1024**2||budget>12*GIB)throw Error('Invalid overlay memory budget.');
  if(!Array.isArray(args)||args.some(a=>typeof a!=='string'||/[\r\n\0]/.test(a)))throw Error('Invalid overlay arguments.');
  return exec(nativeExe,['qpdf-local',...args],{windowsHide:true,timeout,maxBuffer,encoding:'utf8',env:{...process.env,PROPDF_NATIVE_MEMORY_LIMIT_BYTES:String(budget)}});
}
// Candidate export to a fresh path only. Never replace an original or existing
// output. The caller supplies native read operations and serializes this work.
async function exportTextOverlay({nativeExe,source,destination,pageIndex,geometry,pageCount,text,x,y,fontSize,font,color,budget,readNative,run=runBoundedQpdf}){
  source=path.resolve(source);destination=path.resolve(destination);
  if(source.toLowerCase()===destination.toLowerCase()||path.extname(destination).toLowerCase()!=='.pdf')throw Error('Choose a new PDF destination.');
  const before=await fs.stat(source);
  if(!before.isFile()||before.size<100||before.size>31*GIB)throw Error('Unsupported overlay source size.');
  const disk=await fs.statfs(path.dirname(destination),{bigint:true});
  if(disk.bavail*disk.bsize<BigInt(before.size)+2n*1024n**3n)throw Error('Insufficient disk space for overlay export.');
  const invoke=(args,opts={})=>run(nativeExe,args,{...opts,budget});
  const stem=path.join(path.dirname(destination),'.propdf-overlay-'+randomUUID());
  const overlay=stem+'-page.pdf',tmp=stem+'-result.pdf';
  try{
    const dimensions=await inspectOverlayTarget(null,source,pageIndex,pageCount,geometry,invoke);
    await fs.writeFile(overlay,buildTextOverlay({...dimensions,x,y,fontSize,text,font,color}),{encoding:'ascii',flag:'wx'});
    if(!same(before,await fs.stat(source)))throw Error('Source changed before overlay export.');
    await invoke([source,'--stream-data=preserve','--object-streams=preserve','--decode-level=none','--overlay',overlay,'--to='+String(pageIndex+1),'--from=1','--',tmp],{timeout:60*60*1000});
    const info=JSON.parse(await readNative(['info',tmp]));
    if(info.pageCount!==pageCount)throw Error('Overlay changed page count.');
    const actual=await readNative(['text',tmp,String(pageIndex)]);
    if(!actual.includes(text))throw Error('Overlay text not found on target page.');
    const reopened=JSON.parse(await readNative(['page-geometry',tmp,String(pageIndex)]));
    if(reopened.rotation!==geometry.rotation||Math.abs(reopened.widthPoints-geometry.widthPoints)>.01||Math.abs(reopened.heightPoints-geometry.heightPoints)>.01)throw Error('Overlay changed target geometry.');
    if(!same(before,await fs.stat(source)))throw Error('Source changed during overlay export.');
    const output=await fs.open(tmp,'r+');
    let stat;try{stat=await output.stat();if(!stat.isFile()||stat.size<100)throw Error('Empty overlay result.');await output.sync();}finally{await output.close();}
    // Refuses existing files and aliases, without a check/rename race.
    await fs.link(tmp,destination);
    return {pageCount,sizeBytes:stat.size};
  }finally{
    await Promise.all([overlay,tmp].map(p=>fs.unlink(p).catch(()=>{})));
  }
}
// On Windows, libuv's stat(path) and fstat(handle) may report different
// volume/file identifiers. Compare two actual open handles using lossless
// bigint IDs and timestamps, not path metadata or rounded Number IDs.
function sameOpenFile(a,b){
  return a.isFile()&&b.isFile()&&a.ino>0n&&a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
}
async function assertOpenFileIdentity(handle,file,baseline){
  const original=await handle.stat({bigint:true});
  if(baseline&&!sameOpenFile(baseline,original))throw Error('Open PDF changed during overlay export.');
  const reopened=await fs.open(file,'r');
  try{
    const candidate=await reopened.stat({bigint:true});
    if(!sameOpenFile(original,candidate)||!sameOpenFile(original,await handle.stat({bigint:true})))throw Error('Source path no longer matches the open PDF.');
    return original;
  }finally{await reopened.close();}
}
module.exports={exportTextOverlay,runBoundedQpdf,assertOpenFileIdentity};
