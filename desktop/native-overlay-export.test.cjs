'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {buildTextOverlay}=require('./native-text-overlay.cjs');
const {exportTextOverlay,runBoundedQpdf,assertOpenFileIdentity}=require('./native-overlay-export.cjs');
const exec=promisify(execFile);
test('bounded bundled QPDF candidate publishes a fresh verified PDF and refuses overwrite',async()=>{
  const exe=process.env.PROPDF_NATIVE_EXE||path.join(__dirname,'native','bin','propdf-native.exe');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'propdf-overlay-'));
  const source=path.join(dir,'source (original).pdf'),destination=path.join(dir,'result.pdf');
  try{
    const seed=buildTextOverlay({width:300,height:200,x:10,y:150,fontSize:12,text:'SOURCE TOKEN'});
    await fs.writeFile(source,seed,'ascii');
    const readNative=async args=>(await exec(exe,args,{windowsHide:true,timeout:120000,maxBuffer:4*1024**2,encoding:'utf8'})).stdout.trim();
    const geometry=JSON.parse(await readNative(['page-geometry',source,'0']));
    const params={nativeExe:exe,source,destination,pageIndex:0,pageCount:1,geometry,text:'NEW OVERLAY TOKEN',x:24,y:25,fontSize:12,font:'Helvetica',color:'#000000',budget:1024**3,readNative};
    const result=await exportTextOverlay(params);
    assert.equal(result.pageCount,1);
    assert.match(await readNative(['text',destination,'0']),/SOURCE TOKEN/);
    assert.match(await readNative(['text',destination,'0']),/NEW OVERLAY TOKEN/);
    assert.equal(await fs.readFile(source,'ascii'),seed);
    const previous=await fs.readFile(destination);
    await assert.rejects(exportTextOverlay(params),/EEXIST/);
    assert.deepEqual(await fs.readFile(destination),previous);
    assert.deepEqual((await fs.readdir(dir)).sort(),['result.pdf','source (original).pdf']);
    await assert.rejects(runBoundedQpdf(exe,['--version'],{budget:1}),/memory budget/);
    await assert.rejects(exportTextOverlay({...params,destination:path.join(dir,'bad.pdf'),geometry:{...geometry,rotation:1}}),/geometry/);
    assert.deepEqual((await fs.readdir(dir)).sort(),['result.pdf','source (original).pdf']);
  }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('open-handle identity accepts original path and rejects different or modified files',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'propdf-identity-'));
  const source=path.join(dir,'source.pdf'),other=path.join(dir,'other.pdf');
  await fs.writeFile(source,'same content');
  await fs.writeFile(other,'same content');
  const handle=await fs.open(source,'r');
  try{
    const baseline=await assertOpenFileIdentity(handle,source);
    await assertOpenFileIdentity(handle,source,baseline);
    await assert.rejects(assertOpenFileIdentity(handle,other,baseline),/no longer matches/);
    await fs.appendFile(source,' changed');
    await assert.rejects(assertOpenFileIdentity(handle,source,baseline),/changed during overlay export/);
  }finally{await handle.close();await fs.rm(dir,{recursive:true,force:true});}
});
