const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {encryptPdfFile,runQpdf,validateOptions}=require('./local-encryption.cjs');
const qpdf=process.env.PROPDF_QPDF_EXE||path.join(__dirname,'native','bin','qpdf','bin','qpdf.exe');
test('local AES-256 PDF encryption, reader/owner passwords, permissions and safe publication',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'propdf-aes-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const frontendRequire=require('node:module').createRequire(path.join(__dirname,'..','frontend','package.json'));
  const {PDFDocument,StandardFonts}=frontendRequire('pdf-lib');
  const pdf=await PDFDocument.create();const page=pdf.addPage();const font=await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText('PROPDF ENCRYPTION TEST',{font,x:30,y:50,size:14});
  const input=path.join(dir,'source.pdf'),output=path.join(dir,'encrypted.pdf');
  const original=Buffer.from(await pdf.save());await fs.writeFile(input,original);
  const options={userPassword:'reader-test-pass',ownerPassword:'owner-test-pass',print:false,copy:false,edit:false};
  assert.throws(()=>validateOptions({...options,ownerPassword:options.userPassword}));
  assert.throws(()=>validateOptions({...options,userPassword:'bad\npassword'}));
  assert.equal(await encryptPdfFile(qpdf,input,output,options),true);
  assert.deepEqual(await fs.readFile(input),original);
  const encrypted=await fs.readFile(output);
  assert.notDeepEqual(encrypted,original);
  assert.equal((await runQpdf(qpdf,[output,'--requires-password'])).code,0);
  assert.notEqual((await runQpdf(qpdf,[output,'--password=wrong','--check'])).code,0);
  for(const password of [options.userPassword,options.ownerPassword]){
    const info=await runQpdf(qpdf,[output,'--password='+password,'--show-encryption']);
    assert.equal(info.code,0);assert.match(info.stdout,/AESv3/);assert.match(info.stdout,/R\s*=\s*6\b/);
    assert.match(info.stdout,/print high resolution:\s*not allowed/i);
    assert.match(info.stdout,/extract for any purpose:\s*not allowed/i);
    assert.match(info.stdout,/modify anything:\s*not allowed/i);
    assert.equal((await runQpdf(qpdf,[output,'--password='+password,'--check'])).code,0);
  }
  await assert.rejects(encryptPdfFile(qpdf,input,output,options));
  assert.deepEqual(await fs.readFile(output),encrypted);
  assert.equal((await fs.readdir(dir)).filter(name=>name.startsWith('.propdf-encrypt-')).length,0);
});

test('QPDF target audit checks exact page, geometry and original integrity',async t=>{
  const {inspectOverlayTarget}=require('./native-overlay-inspection.cjs');
  const {buildTextOverlay}=require('./native-text-overlay.cjs');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'propdf-overlay-audit-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const input=path.join(dir,'source.pdf'),encrypted=path.join(dir,'encrypted.pdf');
  const original=Buffer.from(buildTextOverlay({width:300,height:200,x:30,y:100,fontSize:12,text:'AUDIT SOURCE'}),'ascii');
  await fs.writeFile(input,original);
  const geo={mediaBox:[0,0,300,200],cropBox:null,widthPoints:300,heightPoints:200,rotation:0};
  assert.deepEqual(await inspectOverlayTarget(qpdf,input,0,1,geo),{pageIndex:0,width:300,height:200});
  await assert.rejects(inspectOverlayTarget(qpdf,input,1,1,geo));
  await assert.rejects(inspectOverlayTarget(qpdf,input,0,2,geo));
  await assert.rejects(inspectOverlayTarget(qpdf,input,0,1,{...geo,rotation:1}));
  await encryptPdfFile(qpdf,input,encrypted,{userPassword:'reader-audit',ownerPassword:'owner-audit',print:false,copy:false,edit:false});
  await assert.rejects(inspectOverlayTarget(qpdf,encrypted,0,1,geo));
  assert.deepEqual(await fs.readFile(input),original);
});
