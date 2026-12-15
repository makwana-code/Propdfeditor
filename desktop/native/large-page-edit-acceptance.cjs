// Standalone acceptance gate: native editing of a synthetic 150,000-page PDF.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {performance}=require('node:perf_hooks');
const exe=path.resolve(process.env.PROPDF_NATIVE_EXE || path.join(__dirname,'bin/propdf-native.exe'));
assert.ok(fs.existsSync(exe),'Native engine not found');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'propdf-150k-edit-'));
const report={test:'150000-page-native-edit',passed:false,stage:'generate',samples:[]};
const GiB=1024**3;

function make150kPagePdf() {
  const pageCount = 150000;
  // Each page has independent content and a unique searchable identifier.
  // This is a synthetic text/vector workload, not a customer production PDF.
  const largePdf = path.join(dir, '150k-pages.pdf');
  const fd = fs.openSync(largePdf, 'w');
  const offsets = [0];
  let position = 0;
  const fontId = 3 + pageCount * 2;
  const write = (value) => {
    const buffer = Buffer.from(value, 'ascii');
    fs.writeSync(fd, buffer, 0, buffer.length, position);
    position += buffer.length;
  };
  try {
    write('%PDF-1.4\n');
    offsets.push(position);
    write('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offsets.push(position);
    write('2 0 obj\n<< /Type /Pages /Kids [');
    for (let i = 0; i < pageCount; i++) write((3 + i * 2) + ' 0 R ');
    write('] /Count ' + pageCount + ' >>\nendobj\n');
    for (let i = 0; i < pageCount; i++) {
      const pageId = 3 + i * 2;
      const contentId = pageId + 1;
      const label = 'PAGE-ID-' + String(i + 1).padStart(6, '0');
      const content = 'q 0.2 0.4 0.8 RG 1 w 20 25 260 150 re S Q\n' +
        'BT /F1 14 Tf 30 145 Td (' + label + ') Tj 0 -25 Td (Synthetic engineering document) Tj ET\n' +
        'q 0.3 0.5 0.7 rg 30 50 ' + (40 + i % 180) + ' 12 re f Q\n';
      offsets.push(position);
      write(pageId + ' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 ' + fontId + ' 0 R >> >> /Contents ' + contentId + ' 0 R >>\nendobj\n');
      offsets.push(position);
      write(contentId + ' 0 obj\n<< /Length ' + Buffer.byteLength(content, 'ascii') + ' >>\nstream\n' + content + 'endstream\nendobj\n');
    }
    offsets.push(position);
    write(fontId + ' 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
    const xref = position;
    write('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
    for (let i = 1; i < offsets.length; i++) write(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
    write('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  } finally {
    fs.closeSync(fd);
  }
  return largePdf;
}

function run(args){
  const start=performance.now();
  const output=execFileSync(exe,args,{encoding:'utf8',timeout:600000,maxBuffer:4*1024**2}).trim();
  return {output,ms:Math.round(performance.now()-start)};
}
function hash(file){
  const h=crypto.createHash('sha256'),fd=fs.openSync(file,'r'),buf=Buffer.allocUnsafe(4*1024**2);
  try{for(;;){const n=fs.readSync(fd,buf,0,buf.length,null);if(!n)break;h.update(buf.subarray(0,n));}return h.digest('hex');}
  finally{fs.closeSync(fd);}
}
function checkMemory(m){
  assert.ok(m.memoryMeasured && m.peakWorkingSetBytes>0 && m.privateBytes>0,'Missing native process metrics');
  assert.ok(m.peakWorkingSetBytes<=2*GiB && m.privateBytes<=2*GiB,'Native read/render memory exceeds 2 GiB');
}
function inspect(file,index,name){
  const extracted=run(['text',file,String(index)]);
  const label='PAGE-ID-'+String(index+1).padStart(6,'0');
  assert.deepEqual(extracted.output.match(/PAGE-ID-\d{6}/g),[label]);
  const ppm=path.join(dir,name+'.ppm');
  const rendered=run(['render',file,String(index),ppm]);
  const metrics=JSON.parse(rendered.output);
  checkMemory(metrics);
  assert.equal(metrics.width,300);assert.equal(metrics.height,200);
  return {text:extracted.output,renderHash:hash(ppm),textMs:extracted.ms,renderMs:rendered.ms,peakWorkingSetBytes:metrics.peakWorkingSetBytes,privateBytes:metrics.privateBytes};
}
try{
  const start=performance.now();
  const source=make150kPagePdf();
  report.generationMs=Math.round(performance.now()-start);
  report.sourceBytes=fs.statSync(source).size;
  report.stage='open';
  const opened=run(['info',source]), info=JSON.parse(opened.output);
  assert.equal(info.pageCount,150000);checkMemory(info);
  report.openMs=opened.ms;report.openMemory=info.peakWorkingSetBytes;
  report.sourceHash=hash(source);
  const indices=[0,74999,149999],before=new Map();
  report.stage='baseline';
  for(const i of indices){report.page=i+1;before.set(i,inspect(source,i,'before-'+i));}
  report.stage='edit-export';report.page=150000;
  const edited=path.join(dir,'edited.pdf'),marker='PROPDF-150K-EDIT-CHECK';
  const change=run(['add-text',source,edited,'149999','24','20','10',marker]);
  assert.equal(JSON.parse(change.output).saved,true);
  report.editMs=change.ms;report.exportBytes=fs.statSync(edited).size;
  report.stage='reopen';
  const reopened=run(['info',edited]), reinfo=JSON.parse(reopened.output);
  assert.equal(reinfo.pageCount,150000);checkMemory(reinfo);
  report.reopenMs=reopened.ms;report.reopenMemory=reinfo.peakWorkingSetBytes;
  report.stage='verify-pages';
  for(const i of indices){
    report.page=i+1;const after=inspect(edited,i,'after-'+i),original=before.get(i);
    if(i===149999){
      assert.ok(after.text.includes(marker),'New text missing');
      assert.notEqual(after.renderHash,original.renderHash,'Edited page rendering unchanged');
      assert.ok(after.text.includes('Synthetic engineering document'),'Original content lost');
    }else{
      assert.equal(after.text,original.text,'Unedited page text changed');
      assert.equal(after.renderHash,original.renderHash,'Unedited page pixels changed');
    }
    report.samples.push({page:i+1,edited:i===149999,textMs:after.textMs,renderMs:after.renderMs,peakWorkingSetBytes:after.peakWorkingSetBytes,privateBytes:after.privateBytes});
  }
  report.stage='source-integrity';report.page=null;
  report.sourceHashAfter=hash(source);assert.equal(report.sourceHashAfter,report.sourceHash);
  report.pageCount=150000;report.stage='complete';report.passed=true;
}catch(error){
  report.failure=String(error.stderr||error.message||error).split(dir).join('<fixture>').slice(0,1000);
  process.exitCode=1;
}finally{
  console.log(JSON.stringify(report,null,2));
  fs.rmSync(dir,{recursive:true,force:true});
}
