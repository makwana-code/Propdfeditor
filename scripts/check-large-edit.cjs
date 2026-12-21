// Exercise the one-page editing path with a physically populated PDF.
// Reproduce the dense benchmark's image layout without touching the package source.
'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const assert=require('node:assert/strict');
const exec=require('node:util').promisify(require('node:child_process').execFile);
const {editablePage,replacePage}=require('../desktop/native-page-access.cjs');
const {runBoundedQpdf}=require('../desktop/native-overlay-export.cjs');
const GiB=1024**3, requested=Number(process.argv[2]),exe=process.env.PROPDF_NATIVE_EXE;
assert.ok([10,30].includes(requested));
// Some hosted images put %TEMP% on the smaller system drive. Allow
// independent volumes for source and export, including the runner work drive.
function scratch(){
  const volumes=new Map();
  for(const root of [process.env.RUNNER_TEMP,process.env.GITHUB_WORKSPACE,os.tmpdir(),process.cwd()].filter(Boolean)){
    const disk=fs.statfsSync(root);
    const drive=path.parse(path.resolve(root)).root.toLowerCase();
    if(!volumes.has(drive))volumes.set(drive,{root,free:disk.bavail*disk.bsize});
  }
  const options=[...volumes.values()].sort((a,b)=>b.free-a.free);
  console.log('Free scratch GiB:',options.map(v=>[path.parse(v.root).root,Math.floor(v.free/GiB)]));
  const source=options[0],target=source.free>=(requested*2+2)*GiB?source:options[1];
  assert.ok(source.free>=(requested+1)*GiB && target && target.free>=(requested+1)*GiB,'Insufficient disk across scratch volumes for dense source and output');
  const dir=fs.mkdtempSync(path.join(source.root,'propdf-page-copy-'));
  const out=source===target?dir:fs.mkdtempSync(path.join(target.root,'propdf-page-result-'));
  return {dir,out};
}
const {dir,out}=scratch();
const pdf=path.join(dir,'dense.pdf');
const dimension=2048,imageLength=dimension*dimension*3,count=Math.ceil(requested*GiB/imageLength);
const fontId=3+count*3,xrefId=fontId+1;
const colors=index=>[40+index%150,60+(index*3)%140,80+(index*7)%130];
function generate() {
  const fd = fs.openSync(pdf, 'wx');
  const offsets = [0];
  let position = 0;
  function write(input) {
    const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input, 'ascii');
    let done = 0;
    while (done < bytes.length) {
      const n = fs.writeSync(fd, bytes, done, bytes.length - done, position);
      if (n <= 0) throw new Error('Short PDF write.');
      done += n; position += n;
    }
  }
  function object(id, value) {
    offsets[id] = position;
    write(id + ' 0 obj\n' + value + '\nendobj\n');
  }
  try {
    write('%PDF-1.5\n');
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    const kids = Array.from({length:count}, (_, i) => (3 + i * 3) + ' 0 R').join(' ');
    object(2, '<< /Type /Pages /Count ' + count + ' /Kids [' + kids + '] >>');
    const pixels = Buffer.allocUnsafe(imageLength);
    for (let index = 0; index < count; index++) {
      const pageId = 3 + index * 3, imageId = pageId + 1, contentId = pageId + 2;

      object(pageId, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 ' + fontId + ' 0 R >> /XObject << /Im1 ' + imageId + ' 0 R >> >> /Contents ' + contentId + ' 0 R >>');
      crypto.randomFillSync(pixels);
      const rgb = colors(index);
      // The first half of every scanline is a known color for independent
      // render verification. The remaining half is real uncompressed noise.
      const rowBytes = dimension * 3;
      const solid = Buffer.alloc(rowBytes / 2);
      for (let x = 0; x < solid.length; x += 3) { solid[x]=rgb[0];solid[x+1]=rgb[1];solid[x+2]=rgb[2]; }
      for (let y = 0; y < dimension; y++) solid.copy(pixels,y*rowBytes);
      offsets[imageId] = position;
      write(imageId + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + dimension + ' /Height ' + dimension + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ' + imageLength + ' >>\nstream\n');
      write(pixels);
      write('\nendstream\nendobj\n');
      const label = 'DENSE-PAGE-' + String(index + 1).padStart(6,'0');
      const content = 'q 300 0 0 200 0 0 cm /Im1 Do Q\nBT /F1 12 Tf 1 1 1 rg 15 180 Td (' + label + ') Tj ET\n';
      object(contentId, '<< /Length ' + Buffer.byteLength(content,'ascii') + ' >>\nstream\n' + content + 'endstream');
    }
    object(fontId,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    // Binary xref stream with 64-bit offsets supports files over 10 GB.
    const xrefOffset = position;
    offsets[xrefId] = position;
    const xref = Buffer.alloc((xrefId+1)*11);
    xref.writeUInt16BE(65535,9);
    for (let id=1;id<=xrefId;id++) {
      assert.ok(Number.isSafeInteger(offsets[id]));
      const entry=id*11;
      xref[entry]=1;
      xref.writeBigUInt64BE(BigInt(offsets[id]),entry+1);
    }
    write(xrefId + ' 0 obj\n<< /Type /XRef /Root 1 0 R /Size ' + (xrefId+1) + ' /W [1 8 2] /Length ' + xref.length + ' >>\nstream\n');
    write(xref);
    write('\nendstream\nendobj\nstartxref\n' + xrefOffset + '\n%%EOF\n');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}


async function main(){
  generate();
  const baseline=fs.statSync(pdf,{bigint:true});
  assert.ok(baseline.size>=BigInt(requested*GiB));
  const native=async args=>(await exec(exe,args,{windowsHide:true,timeout:120000})).stdout.trim();
  const qpdf=(args,timeout)=>runBoundedQpdf(exe,args,{budget:12*GiB,timeout});
  const verify=async()=>{
    const stat=fs.statSync(pdf,{bigint:true});
    assert.equal(stat.size,baseline.size);assert.equal(stat.mtimeNs,baseline.mtimeNs);
    assert.equal(stat.ino,baseline.ino);
  };
  const options={source:pdf,index:1,root:dir,native,qpdf,verify};
  const selected=path.join(dir,'selected.pdf'),edited=path.join(dir,'edited.pdf'),output=path.join(out,'complete.pdf');
  const sample=async(file,index)=>{
    const ppm=path.join(dir,'check.ppm');
    await native(['render',file,String(index),ppm]);
    return crypto.createHash('sha256').update(fs.readFileSync(ppm)).digest('hex');
  };
  // Exercise the same export service the desktop ribbon invokes, including
  // page references beyond the traditional 32-bit PDF offset range.
  const {exportPages}=require('../desktop/page-export.cjs');
  const middle=Math.floor(count/2)+1;
  const split=path.join(out,'part.pdf'),last=path.join(out,'part-002.pdf'),extract=path.join(out,'extract.pdf');
  const sections=await exportPages(options,[[1,2],[count]],split);
  assert.equal(sections.files,2);assert.equal(sections.pageCount,3);
  const result=await exportPages(options,[[count,middle,2]],extract);
  assert.equal(result.files,1);assert.equal(result.pageCount,3);
  for(const [file,expected] of [[split,[1,2]],[last,[count]],[extract,[count,middle,2]]]){
    assert.equal(JSON.parse(await native(['info',file])).pageCount,expected.length);
    for(const [i,number] of expected.entries()){
      assert.ok((await native(['text',file,String(i)])).includes('DENSE-PAGE-'+String(number).padStart(6,'0')));
      assert.equal(await sample(file,i),await sample(pdf,number-1));
    }
    fs.unlinkSync(file);
  }
  await verify();
  console.log(requested+' GiB Split and ordered Extract passed with text and pixel comparisons.');
  fs.writeFileSync(selected,await editablePage(options));
  assert.match(await native(['text',selected,'0']),/DENSE-PAGE-000002/);
  const marker='PAGE-TWO-UPDATED';
  await native(['add-text',selected,edited,'0','20','30','12',marker]);
  assert.equal(await replacePage(options,fs.readFileSync(edited),output),count);
  const indices=[0,1,2,Math.floor(count/2),count-1];
  for(const index of indices){
    const before=await native(['text',pdf,String(index)]);
    const after=await native(['text',output,String(index)]);
    assert.ok(before.includes('DENSE-PAGE-'+String(index+1).padStart(6,'0')));
    assert.ok(after.includes(before.trim()));
    assert.equal(after.includes(marker),index===1);
    assert.equal(await sample(pdf,index)===await sample(output,index),index!==1);
  }
  await verify();
  console.log(JSON.stringify({passed:true,sourceBytes:Number(baseline.size),outputBytes:fs.statSync(output).size,pageCount:count,editedPage:2,checkedPages:indices.map(i=>i+1)}));
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  for(const folder of new Set([dir,out]))fs.rmSync(folder,{recursive:true,force:true,maxRetries:3});
});
