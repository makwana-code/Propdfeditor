'use strict';
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const fs=require('node:fs/promises');
const path=require('node:path');
const {verifyOverlayGeometry}=require('./native-text-overlay.cjs');
const exec=promisify(execFile);
async function query(executable,input,args,maxBuffer,run) {
  try {
    const argv=[input,'--json=2','--json-stream-data=none','--decode-level=none',...args];
    const {stdout}=run?await run(argv,{timeout:120000,maxBuffer}):await exec(executable,argv,{windowsHide:true,timeout:120000,maxBuffer,encoding:'utf8'});
    const json=JSON.parse(stdout);
    if(json.version!==2)throw new Error('Unsupported JSON version');
    return json;
  }catch{throw new Error('QPDF page inspection failed or exceeded its safety limit.');}
}
// Read-only inspection. Warnings and unsupported geometry fail closed.
async function inspectOverlayTarget(executable,input,pageIndex,pageCount,geometry,run) {
  if(!Number.isSafeInteger(pageCount)||pageCount<1||pageCount>150000||!Number.isSafeInteger(pageIndex)||pageIndex<0||pageIndex>=pageCount)throw new Error('Invalid overlay page selection.');
  if(typeof input!=='string'||/[\r\n\0]/.test(input))throw new Error('Invalid local PDF path.');
  input=path.resolve(input);
  const before=await fs.stat(input);
  if(!before.isFile())throw new Error('Overlay source is not a file.');
  const listing=await query(executable,input,['--json-key=pages'],64*1024*1024,run);
  if(!Array.isArray(listing.pages)||listing.pages.length!==pageCount)throw new Error('QPDF and native page counts disagree.');
  const target=listing.pages[pageIndex];
  const match=typeof target?.object==='string'&&/^([1-9]\d{0,9}) (\d{1,5}) R$/.exec(target.object);
  if(!match||target.pageposfrom1!==pageIndex+1)throw new Error('Unable to identify exact target PDF page.');
  const objects=await query(executable,input,['--json-key=qpdf','--json-object='+match[1]+','+match[2],'--json-object=trailer'],4*1024*1024,run);
  const table=objects.qpdf?.[1],trailer=table?.trailer?.value;
  if(!trailer||typeof trailer!=='object'||Object.hasOwn(trailer,'/Encrypt'))throw new Error('Encrypted or unverified PDF not supported for overlay.');
  const dimensions=verifyOverlayGeometry(geometry,table?.['obj:'+target.object]?.value);
  const after=await fs.stat(input);
  if(after.size!==before.size||after.mtimeMs!==before.mtimeMs||after.ino!==before.ino||after.dev!==before.dev)throw new Error('PDF changed during page inspection.');
  return {pageIndex,...dimensions};
}
module.exports={inspectOverlayTarget};
