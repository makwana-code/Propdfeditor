// Dense PDF open/render benchmark. Every image stream is physically written,
// referenced by its own page, and contains non-compressible random bytes.
// Node 22, Windows native engine; no external PDF library or network required.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

const GiB = 1024 ** 3;
const requested = Number(process.env.PROPDF_OVERLAY_TEST_GIB || '30');
assert.ok([1,30].includes(requested));
const editRequested = true;
const requestedPages = 150000;
const boundedMode=process.env.PROPDF_BOUNDED_OVERLAY==='1';
const budget=12*GiB;
const profileBounded=process.env.PROPDF_PROFILE_BOUNDED_OVERLAY==='1';
const repeatCount=Number(process.env.PROPDF_OVERLAY_REPEAT_COUNT||'1');
assert.ok(Number.isInteger(repeatCount)&&repeatCount>=1&&repeatCount<=3);
assert.ok(!profileBounded||boundedMode,'Bounded profiling requires the bounded service');
assert.ok(repeatCount===1||profileBounded,'Repeated acceptance requires profiling');
if(profileBounded)process.env.PROPDF_PROFILE_NATIVE_EDIT='1';
if(boundedMode)process.env.PROPDF_NATIVE_MEMORY_LIMIT_BYTES=String(budget);
const exe = path.resolve(process.env.PROPDF_NATIVE_EXE || path.join(__dirname, '../desktop/native/bin/propdf-native.exe'));
assert.ok(fs.existsSync(exe), 'Native executable missing: ' + exe);
const qpdf=path.join(path.dirname(exe),'qpdf','bin','qpdf.exe');
assert.ok(fs.existsSync(qpdf),'Bundled QPDF missing');
const root = path.resolve(process.env.PROPDF_BENCHMARK_DIR || os.tmpdir());
const storage = fs.statfsSync(root, { bigint: true });
const requiredBytes = requested * GiB * (editRequested ? 3 : 1) + 512 * 1024 ** 2;
assert.ok(storage.bavail * storage.bsize >= BigInt(requiredBytes),
  'Insufficient scratch disk space for the requested dense benchmark and export reserve.');
const dir = fs.mkdtempSync(path.join(root, 'propdf-dense-bench-'));
const pdf = path.join(dir, 'dense.pdf');
const dimension = 2048;
const imageLength = dimension * dimension * 3;
const count = requestedPages;
const denseCount = Math.ceil(requested * GiB / imageLength);
const denseIndices = Array.from({length:denseCount},(_,i)=>Math.round(i*(count-1)/(denseCount-1)));
const imageIds = new Map(denseIndices.map((index,i)=>[index,3+count*2+i]));
assert.equal(imageIds.size,denseCount);
const sampleIndices = [...new Set([count-1,0,Math.floor(count/2),denseIndices[Math.floor(denseCount/2)],1])];
assert.equal(sampleIndices.length,5);
const fontId = 3 + count * 2 + denseCount;
const xrefId = fontId + 1;
const pageOffsets = [];
let stage = 'generate';
let currentPage = null;
let sizeBytes = null;
let generationMs = null;
let openMetrics = null;
let openMs = null;
const samples = [];
const colors = index => [40 + index % 150, 60 + (index * 3) % 140, 80 + (index * 7) % 130];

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
    const kids = Array.from({length:count}, (_, i) => (3 + i * 2) + ' 0 R').join(' ');
    object(2, '<< /Type /Pages /Count ' + count + ' /Kids [' + kids + '] >>');
    const pixels = Buffer.allocUnsafe(imageLength);
    for (let index = 0; index < count; index++) {
      const pageId = 3 + index * 2, contentId = pageId+1;
      const imageId = imageIds.get(index);
      const rgb = colors(index);
      const imageResource = imageId ? ' /XObject << /Im1 ' + imageId + ' 0 R >>' : '';
      pageOffsets[index] = position;
      object(pageId, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 ' + fontId + ' 0 R >>' + imageResource + ' >> /Contents ' + contentId + ' 0 R >>');
      if(imageId){
        crypto.randomFillSync(pixels);
        const rowBytes = dimension * 3;
        const solid = Buffer.alloc(rowBytes / 2);
        for (let x=0;x<solid.length;x+=3){solid[x]=rgb[0];solid[x+1]=rgb[1];solid[x+2]=rgb[2];}
        for(let y=0;y<dimension;y++)solid.copy(pixels,y*rowBytes);
        offsets[imageId]=position;
        write(imageId + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + dimension + ' /Height ' + dimension + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ' + imageLength + ' >>\nstream\n');
        write(pixels);write('\nendstream\nendobj\n');
      }
      const label='DENSE-PAGE-'+String(index+1).padStart(6,'0');
      const artwork=imageId?'q 300 0 0 200 0 0 cm /Im1 Do Q\n':'q '+rgb.map(v=>(v/255).toFixed(6)).join(' ')+' rg 0 0 300 200 re f Q\n';
      const content=artwork+'BT /F1 12 Tf 1 1 1 rg 15 180 Td ('+label+') Tj ET\n';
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

// Exercise the reusable overlay code and independently inspect real page geometry
// before writing. This is still an experimental additive-only acceptance path.
const {buildTextOverlay}=require('../desktop/native-text-overlay.cjs');
const {inspectOverlayTarget}=require('../desktop/native-overlay-inspection.cjs');
async function overlayEdit(edited,target,added){
  if(boundedMode){
    const {exportTextOverlay,runBoundedQpdf}=require('../desktop/native-overlay-export.cjs');
    const started=performance.now();
    const geometry=JSON.parse(run(['page-geometry',pdf,String(target)]).output);
    let measurement=null;
    const invoke=async(executable,args,options)=>{
      const result=await runBoundedQpdf(executable,args,options);
      if(profileBounded&&args.includes('--overlay')){
        const match=result.stderr.match(/PROPDF_QPDF_PROFILE (\{[^\r\n]+\})/);
        assert.ok(match,'Missing actual bounded QPDF job peak memory');
        measurement=JSON.parse(match[1]);
        assert.ok(Number.isSafeInteger(measurement.peakJobMemoryBytes)&&measurement.peakJobMemoryBytes>0&&measurement.peakJobMemoryBytes<=budget,'Invalid or over-budget job peak memory');
        assert.equal(measurement.budgetBytes,budget);
      }
      return result;
    };
    const result=await exportTextOverlay({nativeExe:exe,source:pdf,destination:edited,pageIndex:target,geometry,pageCount:count,text:added,x:24,y:25,fontSize:12,font:'Helvetica',color:'#000000',budget,readNative:async args=>run(args).output,run:invoke});
    if(profileBounded)assert.ok(measurement,'Missing profiled export measurement');
    assert.equal(result.pageCount,count);
    assert.equal(result.sizeBytes,fs.statSync(edited).size);
    return {elapsedMs:Math.round(performance.now()-started),geometryVerified:true,memoryBudgetEnforced:true,memoryBudgetBytes:budget,peakJobMemoryBytes:measurement?.peakJobMemoryBytes};
  }
  const overlay=path.join(dir,'overlay.pdf');
  const geometry=JSON.parse(run(['page-geometry',pdf,String(target)]).output);
  const inspectStarted=performance.now();
  const dimensions=await inspectOverlayTarget(qpdf,pdf,target,count,geometry);
  const inspectionMs=Math.round(performance.now()-inspectStarted);
  assert.equal(dimensions.pageIndex,target);
  fs.writeFileSync(overlay,buildTextOverlay({...dimensions,x:24,y:25,fontSize:12,text:added}),{flag:'wx',encoding:'ascii'});
  const config=path.join(dir,'overlay-process.json');
  const args=[pdf,'--stream-data=preserve','--object-streams=preserve','--decode-level=none','--overlay',overlay,'--to='+String(target+1),'--from=1','--',edited];
  fs.writeFileSync(config,JSON.stringify({exe:qpdf,args,timeoutMs:40*60*1000}));
  const measured=JSON.parse(execFileSync('pwsh',['-NoProfile','-NonInteractive','-File',path.join(__dirname,'measure-native-edit.ps1'),'-Config',config],{encoding:'utf8',timeout:41*60*1000,maxBuffer:4*1024**2}));
  assert.ok(measured.samples>0&&measured.peakWorkingSetBytes>0&&measured.peakPrivateBytesSampled>0,'Missing overlay memory measurements');
  assert.equal(measured.exitCode,0,'QPDF overlay failed: '+measured.stderr);
  return {elapsedMs:measured.elapsedMs,inspectionMs,geometryVerified:true,peakWorkingSetBytes:measured.peakWorkingSetBytes,peakPrivateBytesSampled:measured.peakPrivateBytesSampled,memorySamples:measured.samples};
}
function run(args) {
  const start = performance.now();
  // Full-file SaveAsCopy rewrites the source; allow long writes without
  // weakening any correctness or bounded read/render memory checks.
  if(args[0]==='add-text'||args[0]==='add-text-incremental'){
    const config=path.join(dir,'edit-process.json');
    fs.writeFileSync(config,JSON.stringify({exe,args,timeoutMs:40*60*1000}));
    const measured=JSON.parse(execFileSync('pwsh',['-NoProfile','-NonInteractive','-File',path.join(__dirname,'measure-native-edit.ps1'),'-Config',config],{encoding:'utf8',timeout:41*60*1000,maxBuffer:4*1024**2}));
    assert.ok(measured.samples>0 && measured.peakWorkingSetBytes>0 && measured.peakPrivateBytesSampled>0,'Missing edit memory measurements');
    assert.equal(measured.exitCode,0,'Native edit failed: '+measured.stderr);
    return {output:measured.stdout.trim(),elapsedMs:measured.elapsedMs,peakWorkingSetBytes:measured.peakWorkingSetBytes,peakPrivateBytesSampled:measured.peakPrivateBytesSampled,memorySamples:measured.samples};
  }
  const output=execFileSync(exe,args,{encoding:'utf8',timeout:600000,maxBuffer:4*1024**2}).trim();
  return {output, elapsedMs:Math.round(performance.now()-start)};
}
// Hash in bounded chunks instead of allocating a whole large PDF.
function hashFile(file) {
  const hash=crypto.createHash('sha256');
  const fd=fs.openSync(file,'r');
  const buffer=Buffer.allocUnsafe(4*1024**2);
  try {
    for (;;) {
      const count=fs.readSync(fd,buffer,0,buffer.length,null);
      if(!count)break;
      hash.update(buffer.subarray(0,count));
    }
    return hash.digest('hex');
  } finally { fs.closeSync(fd); }
}
function verifyMemory(metrics) {
  assert.ok(metrics.memoryMeasured && metrics.peakWorkingSetBytes>0 && metrics.privateBytes>0, 'Missing process memory metrics.');
  assert.ok(metrics.peakWorkingSetBytes<=2*GiB && metrics.privateBytes<=2*GiB, 'Native memory exceeded 2 GiB benchmark ceiling.');
}
async function main(){
try {
  const start=performance.now();
  generate();
  sizeBytes=fs.statSync(pdf).size;
  generationMs=Math.round(performance.now()-start);
  assert.ok(sizeBytes>=requested*GiB);
  stage='open';
  const opened=run(['info',pdf]);
  const info=JSON.parse(opened.output);
  openMs=opened.elapsedMs;
  openMetrics={pageCount:info.pageCount,peakWorkingSetBytes:info.peakWorkingSetBytes,privateBytes:info.privateBytes};
  assert.equal(info.pageCount,count);verifyMemory(info);
  for(const index of sampleIndices) {
    currentPage=index+1;
    stage='sample-text';
    const text=run(['text',pdf,String(index)]);
    assert.ok(text.output.includes('DENSE-PAGE-'+String(index+1).padStart(6,'0')), 'Incorrect page text.');
    const ppm=path.join(dir,'page-'+index+'.ppm');
    stage='sample-render';
    const rendered=run(['render',pdf,String(index),ppm]);
    const metrics=JSON.parse(rendered.output);
    assert.equal(metrics.width,300);assert.equal(metrics.height,200);verifyMemory(metrics);
    const data=fs.readFileSync(ppm);
    const header=data.indexOf(Buffer.from('\n255\n'))+5;
    assert.ok(header>=5);
    const offset=header+(100*300+30)*3;
    const expected=colors(index);
    for(let channel=0;channel<3;channel++) assert.ok(Math.abs(data[offset+channel]-expected[channel])<=5,'Page image sample did not match expected RGB.');
    samples.push({page:index+1,textMs:text.elapsedMs,renderMs:rendered.elapsedMs,peakWorkingSetBytes:metrics.peakWorkingSetBytes,privateBytes:metrics.privateBytes,renderBytes:data.length});
  }
  let edit=null;
  if(editRequested){
    stage='source-hash';
    currentPage=null;
    const sourceHash=hashFile(pdf);
    const target=count-1;
    const edited=path.join(dir,'dense-edited.pdf');
    const added='PROPDF-DENSE-EDIT-VALIDATION';
    currentPage=target+1;
    stage='edit-export';
    const operation=await overlayEdit(edited,target,added);
    const editedSize=fs.statSync(edited).size;
    assert.ok(editedSize>0,'Edited PDF was empty.');
    stage='edit-reopen';
    const reopened=run(['info',edited]);
    const editedInfo=JSON.parse(reopened.output);
    assert.equal(editedInfo.pageCount,count,'Page count changed after editing.');
    verifyMemory(editedInfo);
    stage='verify-edited-text';
    const targetText=run(['text',edited,String(target)]).output;
    assert.ok(targetText.includes(added)&&targetText.includes('DENSE-PAGE-'+String(target+1).padStart(6,'0')),'Added or original target text missing.');
    const unchanged=[];
    for(const index of sampleIndices.filter(i=>i!==target)){
      stage='verify-unchanged-page';
      currentPage=index+1;
      const originalText=run(['text',pdf,String(index)]).output;
      const exportedText=run(['text',edited,String(index)]).output;
      assert.equal(exportedText,originalText,'Unedited page text changed.');
      const ppm=path.join(dir,'edited-page-'+index+'.ppm');
      const render=JSON.parse(run(['render',edited,String(index),ppm]).output);
      verifyMemory(render);
      assert.ok(fs.readFileSync(ppm).equals(fs.readFileSync(path.join(dir,'page-'+index+'.ppm'))),'Unedited page artwork changed.');
      unchanged.push(index+1);
    }
    stage='verify-edited-render';
    currentPage=target+1;
    const targetPpm=path.join(dir,'edited-target.ppm');
    const render=JSON.parse(run(['render',edited,String(target),targetPpm]).output);
    verifyMemory(render);
    assert.ok(!fs.readFileSync(targetPpm).equals(fs.readFileSync(path.join(dir,'page-'+target+'.ppm'))),'Added text did not change target rendering.');
    const repeatedExports=profileBounded?[{cycle:1,peakJobMemoryBytes:operation.peakJobMemoryBytes,elapsedMs:operation.elapsedMs,outputBytes:editedSize}]:[];
    if(repeatCount>1){
      fs.unlinkSync(edited);
      for(let cycle=2;cycle<=repeatCount;cycle++){
        stage='repeat-export-'+cycle;
        currentPage=target+1;
        const output=path.join(dir,'repeat-'+cycle+'.pdf');
        const marker='PROPDF-REPEAT-EXPORT-'+cycle;
        const op=await overlayEdit(output,target,marker);
        const repeatedInfo=JSON.parse(run(['info',output]).output);
        verifyMemory(repeatedInfo);
        assert.equal(repeatedInfo.pageCount,count);
        const extracted=run(['text',output,String(target)]).output;
        assert.ok(extracted.includes(marker)&&extracted.includes('DENSE-PAGE-'+String(target+1).padStart(6,'0')));
        assert.ok(!extracted.includes(added),'Previous export content leaked into fresh export');
        for(const index of sampleIndices.filter(i=>i!==target)){
          assert.equal(run(['text',output,String(index)]).output,run(['text',pdf,String(index)]).output);
          const ppm=path.join(dir,'repeat-'+cycle+'-page-'+index+'.ppm');
          verifyMemory(JSON.parse(run(['render',output,String(index),ppm]).output));
          assert.ok(fs.readFileSync(ppm).equals(fs.readFileSync(path.join(dir,'page-'+index+'.ppm'))),'Repeated export changed unedited artwork');
        }
        const ppm=path.join(dir,'repeat-'+cycle+'-target.ppm');
        verifyMemory(JSON.parse(run(['render',output,String(target),ppm]).output));
        assert.ok(!fs.readFileSync(ppm).equals(fs.readFileSync(path.join(dir,'page-'+target+'.ppm'))),'Repeated edit did not change rendering');
        repeatedExports.push({cycle,peakJobMemoryBytes:op.peakJobMemoryBytes,elapsedMs:op.elapsedMs,outputBytes:fs.statSync(output).size});
        fs.unlinkSync(output);
        assert.ok(!fs.readdirSync(dir).some(name=>name.startsWith('.propdf-overlay-')),'Temporary service files leaked');
      }
    }
    stage='verify-source-hash';
    currentPage=null;
    const sourceHashAfter=hashFile(pdf);
    assert.equal(sourceHashAfter,sourceHash,'Editing modified the original large PDF.');
    edit={passed:true,saveMode:boundedMode?'bounded-qpdf-export-service':'experimental-qpdf-overlay',memoryBudgetEnforced:operation.memoryBudgetEnforced??false,memoryBudgetBytes:operation.memoryBudgetBytes??null,targetPage:target+1,unchangedPages:unchanged,sourceHash,sourceHashAfter,editedSizeBytes:editedSize,editMs:operation.elapsedMs,geometryVerified:operation.geometryVerified,geometryInspectionMs:operation.inspectionMs,editPeakWorkingSetBytes:operation.peakWorkingSetBytes,editPeakPrivateBytesSampled:operation.peakPrivateBytesSampled,editMemorySamples:operation.memorySamples,peakJobMemoryBytes:operation.peakJobMemoryBytes,repeatedExports,reopenMs:reopened.elapsedMs,reopenPeakWorkingSetBytes:editedInfo.peakWorkingSetBytes,temporaryPdfBytes:sizeBytes+editedSize};
  }
  console.log(JSON.stringify({test:'combined-overlay-capacity',requestedGiB:requested,denseImagePages:denseCount,requestedPages,sizeBytes,pageCount:count,generationMs,openMs:opened.elapsedMs,openPeakWorkingSetBytes:info.peakWorkingSetBytes,openPrivateBytes:info.privateBytes,samples,edit,temporaryPdfBytes:edit?edit.temporaryPdfBytes:sizeBytes,passed:true},null,2));
} catch (error) {
  // Preserve measured evidence even if PDFium rejects a high-offset page.
  // Do not report a failed benchmark as successful or retain large fixtures.
  const offset=currentPage===null ? null : (pageOffsets[currentPage-1] ?? null);
  const rawStderr=String(error.stderr ?? '');
  const safeMessage=String(error.message ?? error).split(dir).join('<fixture>').slice(0,1000);
  console.log(JSON.stringify({
    test:'combined-overlay-capacity',requestedGiB:requested,denseImagePages:denseCount,requestedPages,sizeBytes,
    pageCount:count,generationMs,openMs,openMetrics,samples,editRequested,
    passed:false, failure:{
      stage,page:currentPage,pageObjectOffsetBytes:offset,
      exceedsUint32:offset===null ? null : offset>0xffffffff,
      nativeExitCode:typeof error.status==='number' ? error.status : null,
      code:error.code ?? null,
      message:safeMessage,
      stderr:rawStderr.split(dir).join('<fixture>').slice(0,1000)
    }
  },null,2));
  process.exitCode=1;
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
