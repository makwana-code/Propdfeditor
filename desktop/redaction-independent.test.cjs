// Independent PDF.js parser checks against a PDFium redaction export.
// Synthetic secrets only. This is not a third-party security certification.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { deflateSync } = require('node:zlib');
const { execFileSync } = require('node:child_process');
const frontendRequire = createRequire(path.resolve(__dirname,'../frontend/package.json'));
const exe = path.resolve(process.env.PROPDF_NATIVE_EXE || path.join(__dirname,'native/bin/propdf-native.exe'));
const secrets = ['HIDDEN_TEXT_SENTINEL','LINK_PRIVATE_SENTINEL','NOTE_PRIVATE_SENTINEL','ATTACHED_PRIVATE_SENTINEL','METADATA_PRIVATE_SENTINEL','FORM_PRIVATE_SENTINEL'];
function makeFixture(file) {
  const objects = [];
  const bytes = value => Buffer.from(value,'ascii');
  const object = value => objects.push(bytes(value));
  const stream = (dict, content) => objects.push(Buffer.concat([bytes('<< '+dict+' /Length '+content.length+' >>\nstream\n'),content,bytes('\nendstream')]));
  object('<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [(private.txt) 11 0 R] >> >> /AcroForm << /Fields [12 0 R] /DA (/F1 12 Tf 0 g) /DR << /Font << /F1 5 0 R >> >> >> >>');
  object('<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>');
  object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R /Annots [8 0 R 9 0 R 12 0 R] >>');
  object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>');
  object('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const encoded=Buffer.from(secrets[0],'ascii').toString('hex');
  stream('/Filter /FlateDecode',deflateSync(bytes('BT /F1 12 Tf 30 100 Td (VISIBLE CONFIDENTIAL) Tj 0 -20 Td 3 Tr <'+encoded+'> Tj ET\n')));
  stream('',bytes('BT /F1 14 Tf 30 100 Td (PUBLIC SECOND PAGE) Tj ET\n'));
  object('<< /Type /Annot /Subtype /Link /Rect [30 80 250 115] /A << /S /URI /URI (https://example.invalid/'+secrets[1]+') >> >>');
  object('<< /Type /Annot /Subtype /Text /Rect [30 80 50 100] /Contents ('+secrets[2]+') >>');
  stream('/Type /EmbeddedFile /Filter /FlateDecode',deflateSync(bytes(secrets[3])));
  object('<< /Type /Filespec /F (private.txt) /EF << /F 10 0 R >> >>');
  object('<< /Type /Annot /Subtype /Widget /FT /Tx /T (privateField) /V ('+secrets[5]+') /Rect [30 80 240 110] /P 3 0 R /F 4 /DA (/F1 12 Tf 0 g) >>');
  object('<< /Title ('+secrets[4]+') >>');
  const parts=[bytes('%PDF-1.4\n')], offsets=[0];
  let length=parts[0].length;
  for (let i=0;i<objects.length;i++){
    offsets.push(length);
    const part=Buffer.concat([bytes((i+1)+' 0 obj\n'),objects[i],bytes('\nendobj\n')]);
    parts.push(part);length+=part.length;
  }
  const xref='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(v=>String(v).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R /Info 13 0 R >>\nstartxref\n'+length+'\n%%EOF\n';
  parts.push(bytes(xref));fs.writeFileSync(file,Buffer.concat(parts));
}
test('independent PDF.js redaction inspection removes compressed hidden text and private structures',async()=>{
  const pdfjs=await import(pathToFileURL(frontendRequire.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'propdf-redaction-inspect-'));
  let originalTask,redactedTask;
  try{
    const source=path.join(folder,'source.pdf'),output=path.join(folder,'redacted.pdf');
    makeFixture(source);
    const originalBytes=fs.readFileSync(source);
    const options=file=>({data:new Uint8Array(fs.readFileSync(file)),isEvalSupported:false,useSystemFonts:true,disableFontFace:true});
    originalTask=pdfjs.getDocument(options(source));const original=await originalTask.promise;
    const before=await original.getPage(1);
    const beforeText=(await before.getTextContent()).items.map(i=>i.str||'').join(' ');
    assert.ok(beforeText.includes(secrets[0]),'Fixture must actually expose hidden text before redaction.');
    const annotations=JSON.stringify(await before.getAnnotations());
    assert.ok(annotations.includes(secrets[1])&&annotations.includes(secrets[2]),'Fixture links and notes must be inspectable.');
    const attachment=await original.getAttachments();
    assert.ok(Object.values(attachment||{}).some(v=>Buffer.from(v.content).toString('ascii')===secrets[3]),'Fixture attachment missing.');
    assert.equal((await original.getMetadata()).info.Title,secrets[4]);
    assert.ok(JSON.stringify(await original.getFieldObjects()).includes(secrets[5]),'Fixture form value missing.');
    const report=JSON.parse(execFileSync(exe,['redact-raster',source,output,'0','15','65','265','65'],{encoding:'utf8',timeout:120000}).trim());
    assert.equal(report.structureAuditPassed,true);
    assert.ok(fs.readFileSync(source).equals(originalBytes),'Source was modified.');
    redactedTask=pdfjs.getDocument(options(output));const redacted=await redactedTask.promise;
    assert.equal(redacted.numPages,2);
    const selected=await redacted.getPage(1),other=await redacted.getPage(2);
    assert.equal((await selected.getTextContent()).items.map(i=>i.str||'').join('').trim(),'');
    assert.equal((await selected.getAnnotations()).length,0);
    assert.equal(Object.keys(await redacted.getAttachments()||{}).length,0);
    assert.equal(Object.keys(await redacted.getFieldObjects()||{}).length,0);
    const metadata=JSON.stringify(await redacted.getMetadata());
    const operators=await selected.getOperatorList();
    assert.ok(operators.fnArray.includes(pdfjs.OPS.paintImageXObject)||operators.fnArray.includes(pdfjs.OPS.paintInlineImageXObject),'Redacted page is missing the expected image.');
    assert.ok(!operators.fnArray.includes(pdfjs.OPS.showText)&&!operators.fnArray.includes(pdfjs.OPS.showSpacedText),'Redacted page contains text drawing operators.');
    assert.ok((await other.getTextContent()).items.map(i=>i.str||'').join(' ').includes('PUBLIC SECOND PAGE'));
    for(const secret of secrets){
      assert.ok(!metadata.includes(secret),'Private metadata retained.');
      assert.ok(!fs.readFileSync(output).includes(Buffer.from(secret)),'Private sentinel retained in raw bytes: '+secret);
    }
    console.log('Independent parser verified hidden text, annotations, attachments, form values and metadata absent from inspected redacted output.');
  } finally {
    if(redactedTask)await redactedTask.destroy();
    if(originalTask)await originalTask.destroy();
    fs.rmSync(folder,{recursive:true,force:true});
  }
});
