'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const exec = require('node:util').promisify(require('node:child_process').execFile);
const {buildTextOverlay} = require('./native-text-overlay.cjs');
const {runBoundedQpdf} = require('./native-overlay-export.cjs');
const {readPage, editablePage, replacePage} = require('./native-page-access.cjs');

test('second page recovery, page editing and complete copy preserve page identity',async t=>{
  const exe=process.env.PROPDF_NATIVE_EXE||path.join(__dirname,'native','bin','propdf-native.exe');
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'propdf-page-test-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const source=path.join(root,'three different pages.pdf');
  const qpdf=args=>runBoundedQpdf(exe,args,{budget:1024**3});
  const native=async args=>(await exec(exe,args,{windowsHide:true})).stdout.trim();
  const page=(text,width)=>Buffer.from(buildTextOverlay({width,height:250,x:20,y:120,fontSize:12,text}),'ascii');
  const parts=[];
  for(const [i,name] of ['FIRST','SECOND','LAST'].entries()){
    const file=path.join(root,name+'.pdf');
    await fs.writeFile(file,page(name,300+i*40));parts.push(file,'1');
  }
  await qpdf(['--empty','--pages',...parts,'--',source]);
  const original=await fs.readFile(source);
  const normal={source,index:1,root,native,qpdf,verify:async()=>{}};
  const {exportPages,selections}=require('./page-export.cjs');
  assert.deepEqual(selections([[3,1,2]],3),[{range:'3,1-2',size:3}]);
  for(const bad of [[],[[0]],[[4]],[[1],[1]],[[1.5]],[[1,'2']],[[]]])assert.throws(()=>selections(bad,3));
  const first=path.join(root,'chapter.pdf'),second=path.join(root,'chapter-002.pdf');
  const extracted=path.join(root,'extract.pdf');
  const split=await exportPages(normal,[[1,2],[3]],first);
  assert.equal(split.files,2);
  assert.match(await native(['text',first,'1']),/SECOND/);
  assert.match(await native(['text',second,'0']),/LAST/);
  await assert.rejects(exportPages(normal,[[1]],first),/already exists/);
  await exportPages(normal,[[3,1,2]],extracted);
  for(const [i,label] of ['LAST','FIRST','SECOND'].entries())
    assert.ok((await native(['text',extracted,String(i)])).includes(label));
  assert.deepEqual(await fs.readFile(source),original);
  for(const f of [first,second,extracted])await fs.unlink(f);
  console.log('Split and ordered extract reopened, overlaps and overwrite rejected, original unchanged.');
  const output=path.join(root,'test.ppm');
  const direct=await readPage(normal,'render',[output]);
  assert.equal(direct.page,1);assert.equal(direct.width,340);assert.equal(direct.isolated,false);
  const expected=await fs.readFile(output);await fs.unlink(output);
  // Only the initial reader failure is injected. Isolation and rerender use the real binaries.
  const failing={...normal,native:async args=>{
    if(args[1]===source&&args[2]==='1'&&['render','text'].includes(args[0]))throw Error('Native PDF engine failed: PAGE_LOAD_FAILED');
    return native(args);
  }};
  const recovered=await readPage(failing,'render',[output]);
  assert.equal(recovered.isolated,true);assert.equal(recovered.page,1);
  assert.deepEqual(await fs.readFile(output),expected);
  assert.equal(await readPage(failing,'text'),'SECOND');
  await assert.rejects(readPage({...failing,qpdf:async()=>({stdout:'4'})},'text'),/disagree/);
  const edited=path.join(root,'updated.pdf');
  const isolated=path.join(root,'selected.pdf');
  await fs.writeFile(isolated,await editablePage(normal));
  assert.equal(await native(['text',isolated,'0']),'SECOND');
  assert.equal(await replacePage(normal,page('PAGE TWO EDITED',340),edited),3);
  for(const [index,text] of ['FIRST','PAGE TWO EDITED','LAST'].entries())
    assert.equal(await native(['text',edited,String(index)]),text);
  assert.deepEqual(await fs.readFile(source),original);
  assert.deepEqual((await fs.readdir(root)).filter(p=>p.startsWith('propdf-')),[]);
});

test('wrong page, invalid input and non-page errors cannot silently change page',async()=>{
  const options={source:'test.pdf',index:1,native:async()=>JSON.stringify({page:0}),verify:async()=>{}};
  await assert.rejects(readPage(options,'render'),/unexpected page/);
  await assert.rejects(readPage({...options,native:async()=>{throw Error('PAGE_OUT_OF_RANGE');}},'render'),/PAGE_OUT_OF_RANGE/);
  await assert.rejects(editablePage({...options,index:-1}),/outside document/);
});
