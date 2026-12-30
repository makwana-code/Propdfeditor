const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const exe = path.resolve(process.env.PROPDF_NATIVE_EXE || path.join(__dirname, 'bin/propdf-native.exe'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'propdf-native-smoke-'));
const pdf = path.join(dir, 'smoke.pdf');
const ppm = path.join(dir, 'page.ppm');
const editedPdf = path.join(dir, 'edited.pdf');

function makePdf(filePath = pdf, stream = 'BT /F1 18 Tf 30 100 Td (PDFium offline smoke test) Tj ET\n', font = 'Helvetica', pageBoxes = '/MediaBox [0 0 300 200]') {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R ' + pageBoxes + ' /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /' + font + ' >>\nendobj\n',
    '5 0 obj\n<< /Length ' + Buffer.byteLength(stream, 'ascii') + ' >>\nstream\n' + stream + 'endstream\nendobj\n'
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(body, 'ascii'));
    body += object;
  }
  const xref = Buffer.byteLength(body, 'ascii');
  body += 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) body += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  body += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  fs.writeFileSync(filePath, body, 'ascii');
}


function makeTwoPagePdf(filePath) {
  const streamOne = 'BT /F1 18 Tf 30 100 Td (PAGE ONE) Tj ET\n';
  const streamTwo = 'BT /F1 18 Tf 30 100 Td (PAGE TWO) Tj ET\n';
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R /Annots [8 0 R] >>\nendobj\n',
    '4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '6 0 obj\n<< /Length ' + Buffer.byteLength(streamOne, 'ascii') + ' >>\nstream\n' + streamOne + 'endstream\nendobj\n',
    '7 0 obj\n<< /Length ' + Buffer.byteLength(streamTwo, 'ascii') + ' >>\nstream\n' + streamTwo + 'endstream\nendobj\n',
    '8 0 obj\n<< /Type /Annot /Subtype /Text /Rect [10 10 30 30] /Contents (ANNOTATION_PRIVATE_SENTINEL) /T (Private annotation) >>\nendobj\n',
    '9 0 obj\n<< /Title (DOCUMENT_METADATA_PRIVATE_SENTINEL) /Subject (PRIVATE_SUBJECT_SENTINEL) >>\nendobj\n'
  ];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(body, 'ascii'));
    body += object;
  }
  const xref = Buffer.byteLength(body, 'ascii');
  body += 'xref\n0 10\n0000000000 65535 f \n';
  for (let i = 1; i <= 9; i++) body += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  body += 'trailer\n<< /Size 10 /Root 1 0 R /Info 9 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  fs.writeFileSync(filePath, body, 'ascii');
}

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


function make30GiBSparsePdf() {
  const largePdf = path.join(dir, '30-gib-sparse.pdf');
  const streamLength = 30 * 1024 * 1024 * 1024;
  const fd = fs.openSync(largePdf, 'w');
  execFileSync('fsutil', ['sparse', 'setflag', largePdf], { stdio: 'pipe' });
  const offsets = [0];
  let position = 0;
  const write = (value) => {
    const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value, 'ascii');
    fs.writeSync(fd, buffer, 0, buffer.length, position);
    position += buffer.length;
  };
  try {
    write('%PDF-1.5\n');
    offsets.push(position);
    write('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    offsets.push(position);
    write('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
    offsets.push(position);
    write('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << >> /Contents 4 0 R >>\nendobj\n');
    offsets.push(position);
    const content = 'q Q\n';
    write('4 0 obj\n<< /Length ' + Buffer.byteLength(content, 'ascii') + ' >>\nstream\n' + content + 'endstream\nendobj\n');
    offsets.push(position);
    write('5 0 obj\n<< /Type /EmbeddedFile /Length ' + streamLength + ' >>\nstream\n');
    const streamEnd = position + streamLength;
    fs.ftruncateSync(fd, streamEnd);
    position = streamEnd;
    write('\nendstream\nendobj\n');
    offsets.push(position);
    const xrefOffset = position;
    const xrefData = Buffer.alloc(7 * 11);
    xrefData[0] = 0;
    xrefData.writeBigUInt64BE(0n, 1);
    xrefData.writeUInt16BE(65535, 9);
    for (let objectNumber = 1; objectNumber <= 6; objectNumber++) {
      const entry = objectNumber * 11;
      xrefData[entry] = 1;
      xrefData.writeBigUInt64BE(BigInt(offsets[objectNumber]), entry + 1);
      xrefData.writeUInt16BE(0, entry + 9);
    }
    write('6 0 obj\n<< /Type /XRef /Size 7 /Root 1 0 R /W [1 8 2] /Length ' + xrefData.length + ' >>\nstream\n');
    write(xrefData);
    write('\nendstream\nendobj\nstartxref\n' + xrefOffset + '\n%%EOF\n');
    fs.ftruncateSync(fd, position);
  } finally {
    fs.closeSync(fd);
  }
  return largePdf;
}

try {
  if (!fs.existsSync(exe)) throw new Error('Native PDFium executable is missing: ' + exe);
  makePdf();
  if(process.platform==='win32'){
    const validEnv={...process.env,PROPDF_NATIVE_MEMORY_LIMIT_BYTES:String(512*1024**2)};
    const limitedInfo=JSON.parse(execFileSync(exe,['info',pdf],{encoding:'utf8',env:validEnv}));
    if(limitedInfo.pageCount!==1)throw new Error('Native memory-budget setup regression.');
    let invalidRejected=false;
    try{execFileSync(exe,['info',pdf],{encoding:'utf8',env:{...process.env,PROPDF_NATIVE_MEMORY_LIMIT_BYTES:'invalid'}});}catch(error){invalidRejected=error.status===79;}
    if(!invalidRejected)throw new Error('Invalid native memory budget was not rejected.');
  }
  const info = JSON.parse(execFileSync(exe, ['info', pdf], { encoding: 'utf8' }).trim());
  if (info.pageCount !== 1) throw new Error('Expected exactly one page.');
  const extracted = execFileSync(exe, ['text', pdf, '0'], { encoding: 'utf8' }).trim();
  if (!extracted.includes('PDFium offline smoke test')) throw new Error('Native text extraction did not return the fixture text.');
  execFileSync(exe, ['add-text', pdf, editedPdf, '0', '30', '40', '14', 'Inserted by offline editor'], { encoding: 'utf8' });
  // Verify a standard bold-italic font and non-black color survive native export.
  // Page geometry must be explicit; this diagnostic does not certify UserUnit.
  const geometry=JSON.parse(execFileSync(exe,['page-geometry',pdf,'0'],{encoding:'utf8'}));
  if(JSON.stringify(geometry.mediaBox)!=='[0,0,300,200]'||geometry.widthPoints!==300||geometry.heightPoints!==200||geometry.rotation!==0||geometry.userUnitVerified!==false)throw new Error('Unexpected page geometry '+JSON.stringify(geometry));
  const cropped=path.join(dir,'geometry-cropped.pdf');
  makePdf(cropped,undefined,'Helvetica','/MediaBox [10 20 310 220] /CropBox [20 30 280 190] /Rotate 90');
  const croppedGeometry=JSON.parse(execFileSync(exe,['page-geometry',cropped,'0'],{encoding:'utf8'}));
  if(JSON.stringify(croppedGeometry.mediaBox)!=='[10,20,310,220]'||JSON.stringify(croppedGeometry.cropBox)!=='[20,30,280,190]'||croppedGeometry.rotation!==1||croppedGeometry.userUnitVerified!==false)throw new Error('Cropped/rotated geometry not identified '+JSON.stringify(croppedGeometry));
  let badGeometryRejected=false;
  try{execFileSync(exe,['page-geometry',pdf,'99'],{encoding:'utf8'});}catch(error){badGeometryRejected=error.status===66;}
  if(!badGeometryRejected)throw new Error('Out-of-range geometry query accepted.');
  const styledAdd=path.join(dir,'styled-add.pdf');
  const styledAddPpm=path.join(dir,'styled-add.ppm');
  execFileSync(exe,['add-text-styled',pdf,styledAdd,'0','30','40','18','Styled native text','Times-BoldItalic','E00000'],{encoding:'utf8'});
  if(!execFileSync(exe,['text',styledAdd,'0'],{encoding:'utf8'}).includes('Styled native text'))throw new Error('Styled text extraction failed.');
  execFileSync(exe,['render',styledAdd,'0',styledAddPpm],{encoding:'utf8'});
  const styledPixels=fs.readFileSync(styledAddPpm);
  const pixelStart=styledPixels.indexOf(Buffer.from('\n255\n','ascii'))+5;
  if(pixelStart<5)throw new Error('Styled text render did not produce PPM.');
  let redInk=0;
  for(let i=pixelStart;i+2<styledPixels.length;i+=3)if(styledPixels[i]>150&&styledPixels[i+1]<90&&styledPixels[i+2]<90)redInk++;
  if(redInk<10)throw new Error('Styled inserted text color missing.');
  if(!fs.readFileSync(styledAdd).includes(Buffer.from('/Times-BoldItalic')))throw new Error('Styled inserted PDF font missing.');
  const copiedStyle=JSON.parse(execFileSync(exe,['inspect-text-style',styledAdd,'0','Styled native text'],{encoding:'utf8'}));
  if(copiedStyle.font!=='Times-BoldItalic'||Math.abs(copiedStyle.fontSize-18)>0.001||copiedStyle.color.toUpperCase()!=='#E00000')throw new Error('Native copied format did not match inserted style: '+JSON.stringify(copiedStyle));
  let missingStyleRejected=false;
  try{execFileSync(exe,['inspect-text-style',styledAdd,'0','Missing original text'],{encoding:'utf8'});}catch(error){missingStyleRejected=error.status===63;}
  if(!missingStyleRejected)throw new Error('Missing source text style was accepted.');
  let rejectedStyle=false;
  try{execFileSync(exe,['add-text-styled',pdf,path.join(dir,'invalid-style.pdf'),'0','30','40','18','Invalid','NotAFont','E00000'],{encoding:'utf8'});}catch{rejectedStyle=true;}
  if(!rejectedStyle)throw new Error('Invalid styled text font was accepted.');
  // Check incremental export separately; the current production edit path remains unchanged.
  const incrementalPdf=path.join(dir,'incremental-add-text.pdf');
  const originalIncrementalBytes=fs.readFileSync(pdf);
  execFileSync(exe,['add-text-incremental',pdf,incrementalPdf,'0','30','40','14','Incremental additive edit'],{encoding:'utf8'});
  const incrementalBytes=fs.readFileSync(incrementalPdf);
  if(incrementalBytes.length<=originalIncrementalBytes.length||!incrementalBytes.subarray(0,originalIncrementalBytes.length).equals(originalIncrementalBytes))throw new Error('Incremental export did not retain original PDF prefix.');
  if(!fs.readFileSync(pdf).equals(originalIncrementalBytes))throw new Error('Incremental save modified source.');
  const incrementalText=execFileSync(exe,['text',incrementalPdf,'0'],{encoding:'utf8'});
  if(!incrementalText.includes('Incremental additive edit')||!incrementalText.includes('PDFium offline smoke test'))throw new Error('Incremental text round trip failed.');
  let incrementalOverwriteRejected=false;
  try{execFileSync(exe,['add-text-incremental',pdf,incrementalPdf,'0','30','40','14','Overwrite attempt'],{encoding:'utf8'});}catch{incrementalOverwriteRejected=true;}
  if(!incrementalOverwriteRejected||!fs.readFileSync(incrementalPdf).equals(incrementalBytes))throw new Error('Incremental export overwrote existing output.');
  const positioned = path.join(dir,'positioned-ocr.pdf');
  const positionedReport=JSON.parse(execFileSync(exe,['add-positioned-ocr',pdf,positioned,'0','0.1','0.1','0.3','0.18','OCRFIRST','0.5','0.7','0.8','0.79','OCRSECOND'],{encoding:'utf8'}).trim());
  if(!positionedReport.saved||positionedReport.wordCount!==2||positionedReport.geometryAuditPassed!==true)throw new Error('Positioned OCR batch or geometry audit failed.');
  const positionedText=execFileSync(exe,['text',positioned,'0'],{encoding:'utf8'});
  if(!positionedText.includes('OCRFIRST')||!positionedText.includes('OCRSECOND'))throw new Error('Positioned OCR words missing.');
  const beforeOcr=path.join(dir,'before-positioned.ppm'),afterOcr=path.join(dir,'after-positioned.ppm');
  execFileSync(exe,['render',pdf,'0',beforeOcr],{encoding:'utf8'});
  execFileSync(exe,['render',positioned,'0',afterOcr],{encoding:'utf8'});
  if(!fs.readFileSync(beforeOcr).equals(fs.readFileSync(afterOcr)))throw new Error('Invisible positioned OCR changed visible rendering.');
  // Adjacent words on the same baseline exercise PDFium's synthesized spaces.
  const adjacentOcr=path.join(dir,'adjacent-positioned.pdf');
  const adjacentReport=JSON.parse(execFileSync(exe,['add-positioned-ocr',pdf,adjacentOcr,'0','0.10','0.40','0.25','0.47','PAGE','0.29','0.40','0.40','0.47','ONE','0.44','0.40','0.59','0.47','PAGE'],{encoding:'utf8'}));
  if(!adjacentReport.geometryAuditPassed||adjacentReport.wordCount!==3)throw new Error('Adjacent OCR word geometry audit failed.');
  const adjacentText=execFileSync(exe,['text',adjacentOcr,'0'],{encoding:'utf8'});
  if(!/PAGE\s+ONE\s+PAGE/.test(adjacentText))throw new Error('Adjacent OCR words were not searchable in order.');
  execFileSync(exe,['render',adjacentOcr,'0',afterOcr],{encoding:'utf8'});
  if(!fs.readFileSync(beforeOcr).equals(fs.readFileSync(afterOcr)))throw new Error('Adjacent OCR changed visible page pixels.');
  const invalidOcr=path.join(dir,'invalid-positioned.pdf');
  let invalidRejected=false;
  try{execFileSync(exe,['add-positioned-ocr',pdf,invalidOcr,'0','0.6','0.1','0.3','0.18','INVALID'],{encoding:'utf8'});}
  catch(error){invalidRejected=String(error.stderr||'').includes('INVALID_OCR_WORD');}
  if(!invalidRejected||fs.existsSync(invalidOcr))throw new Error('Invalid positioned OCR rectangle produced an output.');
  const beforePositioned=fs.readFileSync(positioned);
  let overwriteRejected=false;
  try{execFileSync(exe,['add-positioned-ocr',pdf,positioned,'0','0.1','0.1','0.3','0.18','OTHER'],{encoding:'utf8'});}
  catch(error){overwriteRejected=String(error.stderr||'').includes('OUTPUT_CREATE_FAILED');}
  if(!overwriteRejected||!fs.readFileSync(positioned).equals(beforePositioned))throw new Error('Positioned OCR did not preserve an existing destination.');
  const rotatedPdf = path.join(dir, 'rotated.pdf');
  execFileSync(exe, ['rotate', pdf, rotatedPdf, '0', '1'], { encoding: 'utf8' });
  const rotation = JSON.parse(execFileSync(exe, ['rotation', rotatedPdf, '0'], { encoding: 'utf8' }).trim());
  if (rotation.rotation !== 1) throw new Error('Native page rotation was not preserved after save and reopen.');
  let invalidRotationRejected = false;
  try { execFileSync(exe, ['rotate', pdf, path.join(dir, 'invalid-rotation.pdf'), '0', '4'], { encoding: 'utf8' }); }
  catch (error) { invalidRotationRejected = String(error.stderr || '').includes('ROTATION_MUST_BE_0_TO_3'); }
  if (!invalidRotationRejected) throw new Error('Native page rotation accepted an invalid quarter-turn value.');
  const editedInfo = JSON.parse(execFileSync(exe, ['info', editedPdf], { encoding: 'utf8' }).trim());
  if (editedInfo.pageCount !== 1) throw new Error('Edited PDF did not reopen with the expected page count.');
  const editedText = execFileSync(exe, ['text', editedPdf, '0'], { encoding: 'utf8' }).trim();
  if (!editedText.includes('Inserted by offline editor')) throw new Error('Inserted text was not preserved after save and reopen.');
  const jpegPath = path.join(dir, 'one-pixel.jpg');
  fs.writeFileSync(jpegPath, Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAAB//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EB//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EB//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EB//2Q==', 'base64'));
  const imagePdf = path.join(dir, 'image-inserted.pdf');
  execFileSync(exe, ['insert-jpeg', pdf, imagePdf, '0', jpegPath, '40', '40', '120', '90'], { encoding: 'utf8' });
  const imageInfo = JSON.parse(execFileSync(exe, ['info', imagePdf], { encoding: 'utf8' }).trim());
  if (imageInfo.pageCount !== 1) throw new Error('JPEG insertion changed the page count.');
  const imagePpm = path.join(dir, 'image-inserted.ppm');
  const imageOriginalPpm = path.join(dir, 'image-original.ppm');
  execFileSync(exe, ['render', imagePdf, '0', imagePpm], { encoding: 'utf8' });
  execFileSync(exe, ['render', pdf, '0', imageOriginalPpm], { encoding: 'utf8' });
  if (fs.readFileSync(imagePpm).equals(fs.readFileSync(imageOriginalPpm))) throw new Error('Inserted JPEG did not change rendered page pixels.');
  // Native graphics are selected by actual placement index, never resource name.
  const graphics=file=>JSON.parse(execFileSync(exe,['list-graphic-objects',file,'0'],{encoding:'utf8'})).objects;
  const originalImageBytes=fs.readFileSync(imagePdf);
  const item=graphics(imagePdf).find(o=>o.type===3);
  if(!item)throw Error('Independent image placement was not found.');
  const movedGraphic=path.join(dir,'graphic-moved.pdf'),deletedGraphic=path.join(dir,'graphic-deleted.pdf');
  const moveAudit=JSON.parse(execFileSync(exe,['edit-graphic-object',imagePdf,movedGraphic,'0',String(item.index),'move','10','15'],{encoding:'utf8'}));
  if(!moveAudit.saved||!moveAudit.reopenAuditPassed)throw Error('Graphic move audit failed.');
  const moved=graphics(movedGraphic).find(o=>o.type===3);
  if(!moved||moved.rect.some((v,i)=>Math.abs(v-item.rect[i]-(i%2?15:10))>.05))throw Error('Moved image bounds incorrect.');
  const resizedGraphic=path.join(dir,'graphic-resized.pdf');
  const resizeAudit=JSON.parse(execFileSync(exe,['edit-graphic-object',movedGraphic,resizedGraphic,'0',String(moved.index),'resize','0','0','1.2','0.8'],{encoding:'utf8'}));
  const resized=graphics(resizedGraphic).find(o=>o.type===3);
  if(!resizeAudit.saved||!resizeAudit.reopenAuditPassed||!resized||resized.rect.some((v,i)=>Math.abs(v-moved.rect[i]*(i%2?.8:1.2))>.05))throw Error('Graphic resize audit failed.');
  console.log('Native image resize and reopened bounds verified.');
  const deleteAudit=JSON.parse(execFileSync(exe,['edit-graphic-object',resizedGraphic,deletedGraphic,'0',String(resized.index),'delete','0','0'],{encoding:'utf8'}));
  if(!deleteAudit.saved||!deleteAudit.reopenAuditPassed||graphics(deletedGraphic).some(o=>o.type===3))throw Error('Graphic deletion audit failed.');
  if(!fs.readFileSync(imagePdf).equals(originalImageBytes))throw Error('Graphic source changed.');
  const deletedPpm=path.join(dir,'graphic-deleted.ppm');
  execFileSync(exe,['render',deletedGraphic,'0',deletedPpm],{encoding:'utf8'});
  if(!fs.readFileSync(deletedPpm).equals(fs.readFileSync(imageOriginalPpm)))throw Error('Underlying page pixels changed after deleting image.');
  console.log('Independent native graphic move/delete and original underlying page pixels verified.');
  for (const shape of ['rect', 'ellipse']) {
    const shapePdf = path.join(dir, 'drawn-' + shape + '.pdf');
    const shapeResult = JSON.parse(execFileSync(exe, ['draw-' + shape, pdf, shapePdf, '0', '60', '50', '120', '80', '2', '20', '80', '220'], { encoding: 'utf8' }).trim());
    if (!shapeResult.saved || shapeResult.shape !== (shape === 'rect' ? 'rectangle' : 'ellipse')) throw new Error(shape + ' drawing did not report a successful export.');
    const shapeInfo = JSON.parse(execFileSync(exe, ['info', shapePdf], { encoding: 'utf8' }).trim());
    if (shapeInfo.pageCount !== 1) throw new Error(shape + ' drawing changed the page count.');
    const shapeText = execFileSync(exe, ['text', shapePdf, '0'], { encoding: 'utf8' }).trim();
    if (!shapeText.includes('PDFium offline smoke test')) throw new Error(shape + ' drawing did not preserve existing page text.');
    const shapePpm = path.join(dir, 'drawn-' + shape + '.ppm');
    execFileSync(exe, ['render', shapePdf, '0', shapePpm], { encoding: 'utf8' });
    const basePpm = path.join(dir, 'draw-' + shape + '-base.ppm');
    execFileSync(exe, ['render', pdf, '0', basePpm], { encoding: 'utf8' });
    if (fs.readFileSync(shapePpm).equals(fs.readFileSync(basePpm))) throw new Error(shape + ' vector drawing did not change rendered pixels.');
  }

  const drawnPdf = path.join(dir, 'drawn-line.pdf');
  execFileSync(exe, ['draw-line', pdf, drawnPdf, '0', '40', '40', '180', '140', '2', '220', '38', '38'], { encoding: 'utf8' });
  const drawnInfo = JSON.parse(execFileSync(exe, ['info', drawnPdf], { encoding: 'utf8' }).trim());
  if (drawnInfo.pageCount !== 1) throw new Error('Drawing export did not preserve the page count.');
  const drawnPpm = path.join(dir, 'drawn-line.ppm');
  execFileSync(exe, ['render', drawnPdf, '0', drawnPpm], { encoding: 'utf8' });
  const drawnImage = fs.readFileSync(drawnPpm);
  const originalPpm = path.join(dir, 'original.ppm');
  execFileSync(exe, ['render', pdf, '0', originalPpm], { encoding: 'utf8' });
  if (drawnImage.equals(fs.readFileSync(originalPpm))) throw new Error('Vector line drawing did not change the rendered page.');
  const freehandPdf = path.join(dir, 'drawn-freehand.pdf');
  const freehandResult = JSON.parse(execFileSync(exe, ['draw-freehand', pdf, freehandPdf, '0', '3', '20', '80', '220', '30', '30', '80', '80', '140', '45', '180', '100'], { encoding: 'utf8' }).trim());
  if (!freehandResult.saved || freehandResult.points !== 4) throw new Error('Native freehand drawing did not report all points.');
  const freehandInfo = JSON.parse(execFileSync(exe, ['info', freehandPdf], { encoding: 'utf8' }).trim());
  if (freehandInfo.pageCount !== 1) throw new Error('Freehand drawing changed the page count.');
  const freehandPpm = path.join(dir, 'drawn-freehand.ppm');
  execFileSync(exe, ['render', freehandPdf, '0', freehandPpm], { encoding: 'utf8' });
  if (fs.readFileSync(freehandPpm).equals(fs.readFileSync(originalPpm))) throw new Error('Freehand path did not change rendered page pixels.');
  let invalidFreehandRejected = false;
  try { execFileSync(exe, ['draw-freehand', pdf, path.join(dir, 'invalid-freehand.pdf'), '0', '3', '20', '80', '220', '30', '30'], { encoding: 'utf8' }); }
  catch (error) { invalidFreehandRejected = String(error.stderr || '').includes('INVALID_FREEHAND_ARGUMENT'); }
  if (!invalidFreehandRejected) throw new Error('Freehand drawing accepted fewer than two points.');

  // Compare replacement against an independently generated styled reference.
  const styledSource = path.join(dir, 'styled-source.pdf');
  const styledExpected = path.join(dir, 'styled-expected.pdf');
  const styledEdited = path.join(dir, 'styled-edited.pdf');
  const styledStream = value => 'BT /F1 22 Tf 0.2 0.4 0.8 rg 1 0.12 0 1 40 110 Tm (' + value + ') Tj ET\n';
  makePdf(styledSource, styledStream('OLD TEXT'), 'Courier-Bold');
  makePdf(styledExpected, styledStream('NEW TEXT'), 'Courier-Bold');
  const sourceBytes = fs.readFileSync(styledSource);
  const styledResult = JSON.parse(execFileSync(exe, ['replace-text-object', styledSource, styledEdited, '0', 'OLD TEXT', 'NEW TEXT'], {encoding:'utf8'}).trim());
  if (!styledResult.saved || !styledResult.styleAuditPassed || !styledResult.reopenAuditPassed) throw new Error('Native text style or exported-file audit did not pass.');
  const styledText = execFileSync(exe, ['text', styledEdited, '0'], {encoding:'utf8'});
  if (!styledText.includes('NEW TEXT') || styledText.includes('OLD TEXT') || !fs.readFileSync(styledSource).equals(sourceBytes)) throw new Error('Styled text replacement failed or changed its source.');
  const expectedPpm = path.join(dir, 'styled-expected.ppm');
  const editedPpm = path.join(dir, 'styled-edited.ppm');
  execFileSync(exe, ['render', styledExpected, '0', expectedPpm], {encoding:'utf8'});
  execFileSync(exe, ['render', styledEdited, '0', editedPpm], {encoding:'utf8'});
  const expectedPixels = fs.readFileSync(expectedPpm);
  const editedPixels = fs.readFileSync(editedPpm);
  const header = expectedPixels.indexOf(Buffer.from('\n255\n')) + 5;
  if (header < 5 || expectedPixels.length !== editedPixels.length) throw new Error('Styled replacement render dimensions changed.');
  let inkPixels = 0, changedPixels = 0;
  for (let i = header; i < expectedPixels.length; i += 3) {
    const ink = Math.min(expectedPixels[i],expectedPixels[i+1],expectedPixels[i+2],editedPixels[i],editedPixels[i+1],editedPixels[i+2]) < 240;
    if (!ink) continue;
    inkPixels++;
    if (Math.max(Math.abs(expectedPixels[i]-editedPixels[i]),Math.abs(expectedPixels[i+1]-editedPixels[i+1]),Math.abs(expectedPixels[i+2]-editedPixels[i+2])) > 20) changedPixels++;
  }
  if (!inkPixels || changedPixels / inkPixels > 0.1) throw new Error('Replacement render differs from styled reference by more than 10% of text pixels.');
  // A unique original must be replaceable even when the destination value
  // already exists elsewhere on the page. Preserve that existing text object.
  const existingTextSource=path.join(dir,'existing-text-source.pdf');
  const existingTextEdited=path.join(dir,'existing-text-edited.pdf');
  makePdf(existingTextSource,'BT /F1 14 Tf 30 140 Td (ORIGINAL TOKEN) Tj ET\nBT /F1 14 Tf 30 70 Td (REPLACEMENT TOKEN) Tj ET\n');
  const existingTextSourceBytes=fs.readFileSync(existingTextSource);
  const existingTextResult=JSON.parse(execFileSync(exe,['replace-text-object',existingTextSource,existingTextEdited,'0','ORIGINAL TOKEN','REPLACEMENT TOKEN'],{encoding:'utf8'}).trim());
  if(!existingTextResult.saved||!existingTextResult.styleAuditPassed||!existingTextResult.reopenAuditPassed)throw Error('Existing replacement value audit failed.');
  const existingText=execFileSync(exe,['text',existingTextEdited,'0'],{encoding:'utf8'});
  if(existingText.includes('ORIGINAL TOKEN')||existingText.split('REPLACEMENT TOKEN').length!==3||!fs.readFileSync(existingTextSource).equals(existingTextSourceBytes))throw Error('Existing replacement token was lost, duplicated, or source was changed.');
  console.log('Unique native replacement preserves pre-existing identical destination text.');

  // Exact native removal is separate from text replacement. Verify the
  // removed object and unchanged neighboring text against a reference render.
  const removalSource=path.join(dir,'unique-removal-source.pdf');
  const removalExpected=path.join(dir,'unique-removal-expected.pdf');
  const removalOutput=path.join(dir,'unique-removal-output.pdf');
  const neighbor='BT /F1 14 Tf 30 70 Td (KEEP NEIGHBOR) Tj ET\n';
  makePdf(removalSource,'BT /F1 14 Tf 30 140 Td (REMOVE TOKEN) Tj ET\n'+neighbor);
  makePdf(removalExpected,neighbor);
  const removalSourceBytes=fs.readFileSync(removalSource);
  const removalAudit=JSON.parse(execFileSync(exe,['remove-unique-text-object',removalSource,removalOutput,'0','REMOVE TOKEN'],{encoding:'utf8'}).trim());
  if(!removalAudit.saved||!removalAudit.uniqueObjectRemoved||!removalAudit.reopenAuditPassed)throw Error('Native removal audit failed.');
  const removalText=execFileSync(exe,['text',removalOutput,'0'],{encoding:'utf8'});
  if(removalText.includes('REMOVE TOKEN')||!removalText.includes('KEEP NEIGHBOR')||!fs.readFileSync(removalSource).equals(removalSourceBytes))throw Error('Native removal changed source or neighbor.');
  const removalPpm=path.join(dir,'unique-removal-output.ppm'),removalReference=path.join(dir,'unique-removal-expected.ppm');
  execFileSync(exe,['render',removalOutput,'0',removalPpm]);execFileSync(exe,['render',removalExpected,'0',removalReference]);
  if(!fs.readFileSync(removalPpm).equals(fs.readFileSync(removalReference)))throw Error('Native removal changed neighboring render.');
  const duplicateRemoval=path.join(dir,'duplicate-removal-source.pdf'),duplicateRemovalOutput=path.join(dir,'duplicate-removal-output.pdf');
  makePdf(duplicateRemoval,'BT /F1 14 Tf 30 140 Td (DUPLICATE) Tj ET\nBT /F1 14 Tf 30 70 Td (DUPLICATE) Tj ET\n');
  for(const [input,output,target] of [[duplicateRemoval,duplicateRemovalOutput,'DUPLICATE'],[removalSource,path.join(dir,'missing-removal-output.pdf'),'ABSENT']]){
    let rejected=false;
    try{execFileSync(exe,['remove-unique-text-object',input,output,'0',target],{encoding:'utf8'});}
    catch(error){rejected=String(error.stderr||'').includes('TEXT_REMOVAL_NOT_UNIQUE');}
    if(!rejected||fs.existsSync(output))throw Error('Ambiguous/missing removal was not rejected.');
  }
  console.log('Unique native text removal, neighboring render preservation and duplicate/missing rejection passed.');

  // Exercise the actual logical Unicode OCR encoding, rather than assuming
  // that a Windows native object-removal test with ASCII proves Indic support.
  function makeLogicalOcrRemovalFixture(filePath, words) {
    const chars=[...new Set(Array.from(words.join('')))];
    const codes=new Map(chars.map((char,i)=>[char,String.fromCharCode(33+i)]));
    const utf16hex=value=>Array.from({length:value.length},(_,i)=>value.charCodeAt(i).toString(16).padStart(4,'0')).join('').toUpperCase();
    const cmap='/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /ProPDFLogicalOCR def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n'+chars.length+' beginbfchar\n'+chars.map(char=>'<'+codes.get(char).charCodeAt(0).toString(16).padStart(2,'0')+'> <'+utf16hex(char)+'>').join('\n')+'\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
    let content='BT /F2 14 Tf 30 40 Td (KEEP NEIGHBOR) Tj ET\n';
    words.forEach((word,i)=>{
      const encoded=Buffer.from(Array.from(word,char=>codes.get(char)).join(''),'ascii').toString('hex');
      content+='/Span << /ActualText <FEFF'+utf16hex(word)+'> >> BDC\nq /GS0 gs BT /F1 12 Tf 1 0 0 1 30 '+(150-i*20)+' Tm <'+encoded+'> Tj ET Q\nEMC\n';
    });
    const stream=value=>'<< /Length '+Buffer.byteLength(value,'ascii')+' >>\nstream\n'+value+'endstream';
    const objects=[
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R /F2 7 0 R >> /ExtGState << /GS0 8 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /ToUnicode 6 0 R >>',
      stream(content),stream(cmap),
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      '<< /Type /ExtGState /ca 0 /CA 0 >>'
    ];
    let body='%PDF-1.4\n';const offsets=[];
    objects.forEach((obj,i)=>{offsets.push(Buffer.byteLength(body,'ascii'));body+=(i+1)+' 0 obj\n'+obj+'\nendobj\n';});
    const xref=Buffer.byteLength(body,'ascii');
    body+='xref\n0 '+(objects.length+1)+'\n0000000000 65535 f \n'+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+(objects.length+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
    fs.writeFileSync(filePath,body,'ascii');
  }
  for(const [language,target,retained] of [['hin','भारत','सरकार'],['guj','ગુજરાત','માહિતી']]){
    const input=path.join(dir,language+'-logical-removal-source.pdf'),output=path.join(dir,language+'-logical-removal-output.pdf');
    makeLogicalOcrRemovalFixture(input,[target,retained]);
    const before=fs.readFileSync(input);
    const extractedBefore=execFileSync(exe,['text',input,'0'],{encoding:'utf8'});
    if(!extractedBefore.includes(target)||!extractedBefore.includes(retained))throw Error(language+' logical OCR fixture extraction failed.');
    const audit=JSON.parse(execFileSync(exe,['remove-unique-text-object',input,output,'0',target],{encoding:'utf8'}).trim());
    if(!audit.saved||!audit.uniqueObjectRemoved||!audit.reopenAuditPassed)throw Error(language+' native removal audit failed.');
    const extractedAfter=execFileSync(exe,['text',output,'0'],{encoding:'utf8'});
    if(extractedAfter.includes(target)||!extractedAfter.includes(retained)||!extractedAfter.includes('KEEP NEIGHBOR')||!fs.readFileSync(input).equals(before))throw Error(language+' removal did not preserve the remaining objects and source.');
    const beforePpm=path.join(dir,language+'-logical-before.ppm'),afterPpm=path.join(dir,language+'-logical-after.ppm');
    execFileSync(exe,['render',input,'0',beforePpm]);execFileSync(exe,['render',output,'0',afterPpm]);
    if(!fs.readFileSync(beforePpm).equals(fs.readFileSync(afterPpm)))throw Error(language+' invisible OCR removal changed visible pixels.');
    for(const [kind,words] of [['duplicate',[target,target]],['missing',[retained]]]){
      const rejectedSource=path.join(dir,language+'-'+kind+'-removal-source.pdf'),rejectedOutput=path.join(dir,language+'-'+kind+'-removal-output.pdf');
      makeLogicalOcrRemovalFixture(rejectedSource,words);
      const rejectedBefore=fs.readFileSync(rejectedSource);let rejected=false;
      try{execFileSync(exe,['remove-unique-text-object',rejectedSource,rejectedOutput,'0',target],{encoding:'utf8'});}
      catch(error){rejected=String(error.stderr||'').includes('TEXT_REMOVAL_NOT_UNIQUE');}
      if(!rejected||fs.existsSync(rejectedOutput)||!fs.readFileSync(rejectedSource).equals(rejectedBefore))throw Error(language+' '+kind+' removal not safely rejected.');
    }
    console.log(language+' exact logical Unicode OCR removal, pixel preservation and duplicate/missing rejection passed.');
  }


  const noOpOutput=path.join(dir,'no-op-text-replacement.pdf');
  const noOpResult=JSON.parse(execFileSync(exe,['replace-text-object',styledSource,noOpOutput,'0','OLD TEXT','OLD TEXT'],{encoding:'utf8'}).trim());
  if(!noOpResult.saved||!noOpResult.styleAuditPassed||!noOpResult.reopenAuditPassed)throw Error('No-op native replacement failed its audit.');
  const noOpText=execFileSync(exe,['text',noOpOutput,'0'],{encoding:'utf8'});
  if(noOpText.split('OLD TEXT').length!==2||!fs.readFileSync(styledSource).equals(sourceBytes))throw Error('No-op native replacement duplicated text or changed source.');
  const missingOutput = path.join(dir,'missing-text-replacement.pdf');
  let missingRejected = false;
  try { execFileSync(exe, ['replace-text-object', styledSource, missingOutput, '0', 'NOT PRESENT', 'NEW TEXT'], {encoding:'utf8'}); }
  catch (error) { missingRejected = String(error.stderr || '').includes('TEXT_OBJECT_NOT_UNIQUE'); }
  if (!missingRejected || fs.existsSync(missingOutput)) throw new Error('Missing text replacement produced an output.');

  const duplicateSource = path.join(dir, 'duplicate-text.pdf');
  const duplicateOutput = path.join(dir, 'duplicate-replacement.pdf');
  makePdf(duplicateSource, 'BT /F1 14 Tf 30 140 Td (DUPLICATE TEXT) Tj ET\nBT /F1 14 Tf 30 70 Td (DUPLICATE TEXT) Tj ET\n');
  const duplicateBytes = fs.readFileSync(duplicateSource);
  let duplicateRejected = false;
  try { execFileSync(exe, ['replace-text-object', duplicateSource, duplicateOutput, '0', 'DUPLICATE TEXT', 'NEW TEXT'], {encoding:'utf8'}); }
  catch (error) { duplicateRejected = String(error.stderr || '').includes('TEXT_OBJECT_NOT_UNIQUE'); }
  if (!duplicateRejected || fs.existsSync(duplicateOutput) || !fs.readFileSync(duplicateSource).equals(duplicateBytes)) throw new Error('Ambiguous text edit was not safely rejected.');

  const protectedOutput = path.join(dir, 'existing-replacement-output.pdf');
  const protectedBytes = Buffer.from('EXISTING OUTPUT MUST NOT CHANGE');
  fs.writeFileSync(protectedOutput, protectedBytes);
  let existingRejected = false;
  try { execFileSync(exe, ['replace-text-object', styledSource, protectedOutput, '0', 'OLD TEXT', 'NEW TEXT'], {encoding:'utf8'}); }
  catch (error) { existingRejected = String(error.stderr || '').includes('OUTPUT_CREATE_FAILED'); }
  if (!existingRejected || !fs.readFileSync(protectedOutput).equals(protectedBytes) || !fs.readFileSync(styledSource).equals(sourceBytes)) throw new Error('Existing destination or source was modified by text replacement.');

  const redactedPdf = path.join(dir, 'secure-redacted-raster.pdf');
  const redactionResult = JSON.parse(execFileSync(exe, ['redact-raster', pdf, redactedPdf, '0', '20', '80', '200', '40'], { encoding: 'utf8' }).trim());
  if (!redactionResult.saved || redactionResult.redaction !== 'rasterized-page' || redactionResult.dpi !== 144 || redactionResult.structureAuditPassed !== true) throw new Error('Secure redaction did not report the expected rasterized-page export.');
  const redactedInfo = JSON.parse(execFileSync(exe, ['info', redactedPdf], { encoding: 'utf8' }).trim());
  if (redactedInfo.pageCount !== 1) throw new Error('Secure redaction changed the page count.');
  const redactedText = execFileSync(exe, ['text', redactedPdf, '0'], { encoding: 'utf8' }).trim();
  if (redactedText.includes('PDFium offline smoke test')) throw new Error('Redacted page still exposes the original searchable text.');
  if (fs.readFileSync(redactedPdf).includes(Buffer.from('PDFium offline smoke test', 'ascii'))) throw new Error('Original searchable phrase remains in the redacted PDF bytes.');
  if (!execFileSync(exe, ['text', pdf, '0'], { encoding: 'utf8' }).includes('PDFium offline smoke test')) throw new Error('Secure redaction modified the original source PDF.');
  const redactedPpm = path.join(dir, 'secure-redacted.ppm');
  const redactedRender = JSON.parse(execFileSync(exe, ['render', redactedPdf, '0', redactedPpm], { encoding: 'utf8' }).trim());
  const redactedImage = fs.readFileSync(redactedPpm);
  const redactedHeaderEnd = redactedImage.indexOf(Buffer.from('\n255\n', 'ascii'));
  if (redactedHeaderEnd < 0 || !redactedRender.width || !redactedRender.height) throw new Error('Could not parse secure-redaction render.');
  const redactedDataOffset = redactedHeaderEnd + Buffer.byteLength('\n255\n', 'ascii');
  const redactedSampleOffset = redactedDataOffset + (100 * redactedRender.width + 50) * 3;
  if (redactedImage[redactedSampleOffset] !== 255 || redactedImage[redactedSampleOffset + 1] !== 255 || redactedImage[redactedSampleOffset + 2] !== 255) throw new Error('Secure redaction area did not render as opaque white.');
  let outOfBoundsRedactionRejected = false;
  try { execFileSync(exe, ['redact-raster', pdf, path.join(dir, 'invalid-redaction.pdf'), '0', '290', '180', '50', '50'], { encoding: 'utf8' }); }
  catch (error) { outOfBoundsRedactionRejected = String(error.stderr || '').includes('REDACTION_RECTANGLE_OUTSIDE_PAGE'); }
  if (!outOfBoundsRedactionRejected) throw new Error('Secure redaction accepted a rectangle outside the page.');

  // Redaction failure must never truncate or delete a pre-existing destination.
  const existingRedactionOutput = path.join(dir, 'existing-redaction-output.pdf');
  const existingContents = Buffer.from('Existing file must remain unchanged.', 'utf8');
  fs.writeFileSync(existingRedactionOutput, existingContents);
  let existingOutputRejected = false;
  try { execFileSync(exe, ['redact-raster', pdf, existingRedactionOutput, '0', '20', '80', '200', '40'], { encoding: 'utf8' }); }
  catch (error) { existingOutputRejected = String(error.stderr || '').includes('OUTPUT_CREATE_FAILED'); }
  if (!existingOutputRejected || !fs.readFileSync(existingRedactionOutput).equals(existingContents)) {
    throw new Error('Redaction overwrote or removed an existing destination.');
  }
  const sourceBeforeRedactionAttempt = fs.readFileSync(pdf);
  let samePathRejected = false;
  try { execFileSync(exe, ['redact-raster', pdf, pdf, '0', '20', '80', '200', '40'], { encoding: 'utf8' }); }
  catch (error) { samePathRejected = String(error.stderr || '').includes('REDACTION_OUTPUT_MUST_DIFFER_FROM_SOURCE'); }
  if (!samePathRejected || !fs.readFileSync(pdf).equals(sourceBeforeRedactionAttempt)) {
    throw new Error('Redaction failed to protect the original source path.');
  }

  const whiteoutPdf = path.join(dir, 'visual-whiteout.pdf');
  execFileSync(exe, ['whiteout-rect', pdf, whiteoutPdf, '0', '20', '80', '150', '40'], { encoding: 'utf8' });
  const whiteoutInfo = JSON.parse(execFileSync(exe, ['info', whiteoutPdf], { encoding: 'utf8' }).trim());
  if (whiteoutInfo.pageCount !== 1) throw new Error('Visual whiteout changed the page count.');
  const whiteoutText = execFileSync(exe, ['text', whiteoutPdf, '0'], { encoding: 'utf8' }).trim();
  if (!whiteoutText.includes('PDFium offline smoke test')) throw new Error('Visual whiteout unexpectedly changed source text; expected this operation to be a visual-only mask, not secure redaction.');
  const whiteoutPpm = path.join(dir, 'visual-whiteout.ppm');
  const whiteoutRender = JSON.parse(execFileSync(exe, ['render', whiteoutPdf, '0', whiteoutPpm], { encoding: 'utf8' }).trim());
  const whiteoutImage = fs.readFileSync(whiteoutPpm);
  const originalForWhiteout = path.join(dir, 'whiteout-original.ppm');
  execFileSync(exe, ['render', pdf, '0', originalForWhiteout], { encoding: 'utf8' });
  if (whiteoutImage.equals(fs.readFileSync(originalForWhiteout))) throw new Error('Visual whiteout rectangle did not change rendered page pixels.');
  const ppmHeaderEnd = whiteoutImage.indexOf(Buffer.from('\n255\n', 'ascii'));
  if (ppmHeaderEnd < 0 || !whiteoutRender.width || !whiteoutRender.height) throw new Error('Could not parse visual whiteout PPM output.');
  const ppmDataOffset = ppmHeaderEnd + 5;
  const sampleX = 50, sampleY = 100;
  const sampleOffset = ppmDataOffset + (sampleY * whiteoutRender.width + sampleX) * 3;
  if (whiteoutImage[sampleOffset] !== 255 || whiteoutImage[sampleOffset + 1] !== 255 || whiteoutImage[sampleOffset + 2] !== 255) {
    throw new Error('Visual whiteout sample pixel is not opaque white.');
  }

  const render = JSON.parse(execFileSync(exe, ['render', editedPdf, '0', ppm], { encoding: 'utf8' }).trim());
  if (render.width !== 300 || render.height !== 200) throw new Error('Unexpected page dimensions.');
  const image = fs.readFileSync(ppm);
  if (image.subarray(0, 3).toString('ascii') !== 'P6\n') throw new Error('Rendered output is not a PPM image.');
  const twoPagePdf = path.join(dir, 'two-pages.pdf');
  const onePagePdf = path.join(dir, 'one-page-after-delete.pdf');
  makeTwoPagePdf(twoPagePdf);
  const redactedTwoPagePdf = path.join(dir, 'two-pages-with-one-redacted-page.pdf');
  execFileSync(exe, ['redact-raster', twoPagePdf, redactedTwoPagePdf, '0', '20', '80', '200', '40'], { encoding: 'utf8' });
  const redactedFirstPageText = execFileSync(exe, ['text', redactedTwoPagePdf, '0'], { encoding: 'utf8' }).trim();
  const preservedSecondPageText = execFileSync(exe, ['text', redactedTwoPagePdf, '1'], { encoding: 'utf8' }).trim();
  if (redactedFirstPageText.trim().length !== 0) throw new Error('Redaction left extractable text on the selected page.');
  if (!preservedSecondPageText.includes('PAGE TWO')) throw new Error('Redaction damaged the non-selected page.');
  const redactedRawBytes = fs.readFileSync(redactedTwoPagePdf);
  const sourceTwoPageBytes = fs.readFileSync(twoPagePdf);
  for (const hiddenValue of ['ANNOTATION_PRIVATE_SENTINEL', 'DOCUMENT_METADATA_PRIVATE_SENTINEL', 'PRIVATE_SUBJECT_SENTINEL']) {
    if (!sourceTwoPageBytes.includes(Buffer.from(hiddenValue, 'ascii'))) throw new Error('Adversarial redaction fixture is missing hidden source value: ' + hiddenValue);
    if (redactedRawBytes.includes(Buffer.from(hiddenValue, 'ascii'))) throw new Error('Adversarial redaction output retained hidden annotation/document metadata: ' + hiddenValue);
  }
  if (redactedRawBytes.includes(Buffer.from('PAGE ONE', 'ascii'))) {
    throw new Error('Adversarial redaction check found the original confidential phrase in raw PDF bytes.');
  }
  const redactedPagePpm = path.join(dir, 'redacted-page.ppm');
  const redactedPageInfo = JSON.parse(execFileSync(exe, ['render', redactedTwoPagePdf, '0', redactedPagePpm], { encoding: 'utf8' }).trim());
  const redactedPixels = fs.readFileSync(redactedPagePpm);
  const twoPageRedactedHeaderEnd = redactedPixels.indexOf(Buffer.from('\n255\n', 'ascii'));
  if (twoPageRedactedHeaderEnd < 0 || redactedPageInfo.width !== 300 || redactedPageInfo.height !== 200) {
    throw new Error('Could not inspect rasterized redaction output.');
  }
  const twoPageRedactedDataOffset = twoPageRedactedHeaderEnd + 5;
  const confidentialPixelOffset = twoPageRedactedDataOffset + (100 * redactedPageInfo.width + 50) * 3;
  if (redactedPixels[confidentialPixelOffset] !== 255 ||
      redactedPixels[confidentialPixelOffset + 1] !== 255 ||
      redactedPixels[confidentialPixelOffset + 2] !== 255) {
    throw new Error('Adversarial redaction check found non-white pixels inside the protected text region.');
  }
  const reorderedPdf = path.join(dir, 'reordered-pages.pdf');
  execFileSync(exe, ['reorder-pages', twoPagePdf, reorderedPdf, '2,1'], { encoding: 'utf8' });
  const reorderedInfo = JSON.parse(execFileSync(exe, ['info', reorderedPdf], { encoding: 'utf8' }).trim());
  if (reorderedInfo.pageCount !== 2) throw new Error('Reordered PDF page count changed.');
  const reorderedFirstText = execFileSync(exe, ['text', reorderedPdf, '0'], { encoding: 'utf8' }).trim();
  const reorderedSecondText = execFileSync(exe, ['text', reorderedPdf, '1'], { encoding: 'utf8' }).trim();
  if (!reorderedFirstText.includes('PAGE TWO') || !reorderedSecondText.includes('PAGE ONE')) {
    throw new Error('Reordered PDF content order was not preserved.');
  }
  const orderFile = path.join(dir,'page-order.txt');
  const reorderedFromFile = path.join(dir,'reordered-from-file.pdf');
  fs.writeFileSync(orderFile,'2,1');
  execFileSync(exe,['reorder-pages-file',twoPagePdf,reorderedFromFile,orderFile],{encoding:'utf8'});
  if(!execFileSync(exe,['text',reorderedFromFile,'0'],{encoding:'utf8'}).includes('PAGE TWO')||
     !execFileSync(exe,['text',reorderedFromFile,'1'],{encoding:'utf8'}).includes('PAGE ONE')) throw new Error('File-backed reorder changed page sequence.');
  for(const invalid of ['1,1','2,1,','1','2,0','2,1'+String.fromCharCode(0),'1'.repeat(1050001)]){
    fs.writeFileSync(orderFile,invalid);
    let rejected=false;
    try{execFileSync(exe,['reorder-pages-file',twoPagePdf,path.join(dir,'invalid-order-file.pdf'),orderFile],{encoding:'utf8'});}catch{rejected=true;}
    if(!rejected)throw new Error('Invalid file-backed reorder accepted.');
  }
  const mergedPdf = path.join(dir, 'merged.pdf');
  execFileSync(exe, ['merge-pdfs', mergedPdf, twoPagePdf, pdf], { encoding: 'utf8' });
  const mergedInfo = JSON.parse(execFileSync(exe, ['info', mergedPdf], { encoding: 'utf8' }).trim());
  if (mergedInfo.pageCount !== 3) throw new Error('Merging two PDFs did not preserve the expected combined page count.');
  const mergedFirst = execFileSync(exe, ['text', mergedPdf, '0'], { encoding: 'utf8' }).trim();
  const mergedSecond = execFileSync(exe, ['text', mergedPdf, '1'], { encoding: 'utf8' }).trim();
  const mergedThird = execFileSync(exe, ['text', mergedPdf, '2'], { encoding: 'utf8' }).trim();
  if (!mergedFirst.includes('PAGE ONE') || !mergedSecond.includes('PAGE TWO') || !mergedThird.includes('PDFium offline smoke test')) {
    throw new Error('Merged PDF page content/order does not match the selected source sequence.');
  }
  // Insert a distinct one-page PDF at every boundary of the two-page source.
  const originalBytes = fs.readFileSync(twoPagePdf);
  for (const index of [0,1,2]) {
    const output=path.join(dir,'inserted-'+index+'.pdf');
    execFileSync(exe,['insert-pdf',twoPagePdf,output,pdf,String(index)],{encoding:'utf8'});
    const info=JSON.parse(execFileSync(exe,['info',output],{encoding:'utf8'}).trim());
    if(info.pageCount!==3)throw new Error('Inserted PDF page count mismatch.');
    const expected=['PAGE ONE','PAGE TWO'];expected.splice(index,0,'PDFium offline smoke test');
    for(let page=0;page<3;page++){
      const actual=execFileSync(exe,['text',output,String(page)],{encoding:'utf8'});
      if(!actual.includes(expected[page]))throw new Error('Inserted PDF page order mismatch.');
    }
  }
  if(!fs.readFileSync(twoPagePdf).equals(originalBytes))throw new Error('Insertion changed the original PDF.');
  let invalidInsertRejected=false;
  try{execFileSync(exe,['insert-pdf',twoPagePdf,path.join(dir,'invalid-insert.pdf'),pdf,'3'],{encoding:'utf8'});}catch{invalidInsertRejected=true;}
  if(!invalidInsertRejected)throw new Error('Out-of-range insertion accepted.');
  const splitPdf = path.join(dir, 'split-page-two.pdf');
  execFileSync(exe, ['split-pages', twoPagePdf, splitPdf, '2', '2'], { encoding: 'utf8' });
  const splitInfo = JSON.parse(execFileSync(exe, ['info', splitPdf], { encoding: 'utf8' }).trim());
  if (splitInfo.pageCount !== 1) throw new Error('Splitting page range 2-2 did not create exactly one page.');
  const splitText = execFileSync(exe, ['text', splitPdf, '0'], { encoding: 'utf8' }).trim();
  if (!splitText.includes('PAGE TWO')) throw new Error('Split PDF did not contain the selected source page.');
  let invalidSplitRejected = false;
  try { execFileSync(exe, ['split-pages', twoPagePdf, path.join(dir, 'invalid-split.pdf'), '0', '2'], { encoding: 'utf8' }); }
  catch (error) { invalidSplitRejected = String(error.stderr || '').includes('INVALID_PAGE_RANGE'); }
  if (!invalidSplitRejected) throw new Error('Native PDF split accepted an invalid page range.');
  let invalidOrderRejected = false;
  try { execFileSync(exe, ['reorder-pages', twoPagePdf, path.join(dir, 'invalid-order.pdf'), '1,1'], { encoding: 'utf8' }); }
  catch (error) { invalidOrderRejected = String(error.stderr || '').includes('INVALID_PAGE_ORDER'); }
  if (!invalidOrderRejected) throw new Error('Native page reordering accepted a duplicate page number.');
  const twoPageInfo = JSON.parse(execFileSync(exe, ['info', twoPagePdf], { encoding: 'utf8' }).trim());
  if (twoPageInfo.pageCount !== 2) throw new Error('Expected two-page deletion fixture.');
  execFileSync(exe, ['delete-page', twoPagePdf, onePagePdf, '0'], { encoding: 'utf8' });
  const onePageInfo = JSON.parse(execFileSync(exe, ['info', onePagePdf], { encoding: 'utf8' }).trim());
  if (onePageInfo.pageCount !== 1) throw new Error('Deleting one page did not produce a one-page PDF.');
  let lastPageDeleteRejected = false;
  try { execFileSync(exe, ['delete-page', onePagePdf, path.join(dir, 'empty.pdf'), '0'], { encoding: 'utf8' }); }
  catch (error) { lastPageDeleteRejected = String(error.stderr || '').includes('CANNOT_DELETE_LAST_PAGE'); }
  if (!lastPageDeleteRejected) throw new Error('Native page deletion allowed deleting the last remaining page.');
  const largePdf = make150kPagePdf();
  const largeInfo = JSON.parse(execFileSync(exe, ['info', largePdf], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }).trim());
  if (largeInfo.pageCount !== 150000) throw new Error('Native PDFium did not report all 150,000 pages.');
  if (!largeInfo.memoryMeasured || largeInfo.peakWorkingSetBytes <= 0 || largeInfo.privateBytes <= 0) throw new Error('Native PDFium memory metrics were not reported for the 150,000-page fixture.');
  if (largeInfo.peakWorkingSetBytes > 2 * 1024 * 1024 * 1024) throw new Error('Native PDFium exceeded the 2 GiB smoke-test memory ceiling on the 150,000-page fixture.');
  console.log('150,000-page fixture memory · peak working set ' + (largeInfo.peakWorkingSetBytes / (1024 * 1024)).toFixed(1) + ' MB · private bytes ' + (largeInfo.privateBytes / (1024 * 1024)).toFixed(1) + ' MB · fixture size ' + (fs.statSync(largePdf).size / (1024 * 1024)).toFixed(1) + ' MB.');
  // Jump between widely separated pages and verify each independent content stream.
  for (const index of [149999, 0, 74999, 149998, 9999]) {
    const label = 'PAGE-ID-' + String(index + 1).padStart(6, '0');
    const pageText = execFileSync(exe, ['text', largePdf, String(index)], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 120000 }).trim();
    if (!pageText.includes(label) || !pageText.includes('Synthetic engineering document')) {
      throw new Error('Wrong content extracted at page ' + (index + 1) + ': ' + pageText);
    }
    const labels = pageText.match(/PAGE-ID-\d{6}/g) || [];
    if (labels.length !== 1 || labels[0] !== label) throw new Error('Page text leaked from a different page.');
  }
  // Native OCR receives a higher-resolution raster while normal preview stays at 72 DPI.
  const ocrRaster=path.join(dir,'high-resolution-ocr.ppm');
  const ocrRender=JSON.parse(execFileSync(exe,['render',pdf,'0',ocrRaster,'300'],{encoding:'utf8'}));
  if(ocrRender.width!==1250||ocrRender.height!==833||ocrRender.widthPoints!==300||ocrRender.heightPoints!==200)throw new Error('High-resolution OCR raster geometry incorrect.');
  const cappedPdf=path.join(dir,'ocr-cap.pdf');
  makePdf(cappedPdf,'','Helvetica','/MediaBox [0 0 2500 2500]');
  const cappedRender=JSON.parse(execFileSync(exe,['render',cappedPdf,'0',ocrRaster,'300'],{encoding:'utf8'}));
  if(cappedRender.width*cappedRender.height>8000000||cappedRender.width<2500||cappedRender.height<2500)throw new Error('OCR raster memory cap incorrect.');
  const planPdf=path.join(dir,'oversize-drawing.pdf');
  makePdf(planPdf,'','Helvetica','/MediaBox [0 0 5000 3500]');
  const plan=JSON.parse(execFileSync(exe,['render',planPdf,'0',ocrRaster],{encoding:'utf8'}));
  if(plan.width*plan.height>8000000||plan.width<3000||plan.widthPoints!==5000||plan.heightPoints!==3500)
    throw Error('Oversized drawing did not fit the preview budget.');
  console.log('17.5 MP engineering drawing preview fits 8 MP, original page coordinates preserved.');
  let invalidDpiRejected=false;
  try{execFileSync(exe,['render',pdf,'0',ocrRaster,'301'],{encoding:'utf8'});}catch(e){invalidDpiRejected=String(e.stderr).includes('INVALID_RENDER_DPI');}
  if(!invalidDpiRejected)throw new Error('Invalid OCR DPI was accepted.');
  console.log('High-resolution OCR render, geometry, 8 MP limit and invalid DPI rejection passed.');
  const lastPagePpm = path.join(dir, 'last-page.ppm');
  const lastPageRender = JSON.parse(execFileSync(exe, ['render', largePdf, '149999', lastPagePpm], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }).trim());
  if (lastPageRender.width !== 300 || lastPageRender.height !== 200) throw new Error('Could not render page 150,000 from the native large-page fixture.');
  if (!lastPageRender.memoryMeasured || lastPageRender.peakWorkingSetBytes > 2 * 1024 * 1024 * 1024) throw new Error('150000-page final-page render memory measurement failed or exceeded 2 GiB.');
  const middlePpm = path.join(dir, 'middle-page.ppm');
  const middleRender = JSON.parse(execFileSync(exe, ['render', largePdf, '74999', middlePpm], {encoding:'utf8',timeout:120000}).trim());
  if (!middleRender.memoryMeasured || middleRender.peakWorkingSetBytes > 2 * 1024 * 1024 * 1024) throw new Error('Middle-page render exceeded memory ceiling.');
  if (fs.readFileSync(middlePpm).equals(fs.readFileSync(lastPagePpm))) throw new Error('Independent pages unexpectedly rendered the same image.');
  console.log('150,000 unique-content pages: five non-sequential text checks and two independent render checks passed.');

  const sparse30GiB = make30GiBSparsePdf();
  const sparseSize = fs.statSync(sparse30GiB).size;
  if (sparseSize < 30 * 1024 * 1024 * 1024) throw new Error('30 GiB sparse PDF fixture was not created at the expected logical size.');
  const sparseInfo = JSON.parse(execFileSync(exe, ['info', sparse30GiB], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }).trim());
  if (sparseInfo.pageCount !== 1) throw new Error('PDFium could not open the 30 GiB sparse PDF through the path-based file API.');
  if (!sparseInfo.memoryMeasured || sparseInfo.peakWorkingSetBytes > 2 * 1024 * 1024 * 1024) throw new Error('30 GiB sparse PDF open memory measurement failed or exceeded 2 GiB.');
  const sparsePpm = path.join(dir, '30-gib-page.ppm');
  const sparseRender = JSON.parse(execFileSync(exe, ['render', sparse30GiB, '0', sparsePpm], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }).trim());
  if (sparseRender.width !== 300 || sparseRender.height !== 200) throw new Error('Could not render the page from the 30 GiB sparse PDF.');
  if (!sparseRender.memoryMeasured || sparseRender.peakWorkingSetBytes > 2 * 1024 * 1024 * 1024) throw new Error('30 GiB sparse PDF render memory measurement failed or exceeded 2 GiB.');
  console.log('30 GiB sparse PDF · logical size ' + (sparseSize / (1024 * 1024 * 1024)).toFixed(1) + ' GiB · open peak working set ' + (sparseInfo.peakWorkingSetBytes / (1024 * 1024)).toFixed(1) + ' MB · render peak working set ' + (sparseRender.peakWorkingSetBytes / (1024 * 1024)).toFixed(1) + ' MB.');

  console.log('PDFium smoke test passed: normal open/edit/delete/rotation/export/reopen/render plus native metadata, non-sequential text and render checks for a 150,000-page unique-content synthetic fixture. The 30 GiB case uses a sparse PDF with a 30 GiB unreferenced stream; it validates large-file addressing and bounded metadata/page rendering, not dense 30 GiB content or full UI integration.');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
