const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const RENDERER = path.join(ROOT, 'desktop', 'renderer');
const OCR = path.join(RENDERER, 'tesseract');

test('offline renderer contains every local Tesseract worker, core and language asset', async () => {
  const workerPath = path.join(OCR, 'worker.min.js');
  const languageRoot = path.join(OCR, 'lang');
  const coreRoot = path.join(OCR, 'core');

  const worker = await fs.stat(workerPath);
  assert.ok(worker.isFile() && worker.size > 10_000, 'Bundled OCR worker is missing or unexpectedly small.');

  for (const language of ['eng', 'hin', 'guj']) {
    const modelPath = path.join(languageRoot, language + '.traineddata.gz');
    const model = await fs.stat(modelPath);
    assert.ok(model.isFile() && model.size > 1_000_000, 'Offline OCR language model is missing or incomplete: ' + language);
  }

  const coreFiles = await fs.readdir(coreRoot);
  const javascriptVariants = coreFiles.filter(name => /^tesseract-core.*\.wasm\.js$/.test(name));
  assert.ok(javascriptVariants.length >= 4, 'Expected all Tesseract WebAssembly JS variants; found ' + javascriptVariants.length + '.');
  for (const variant of javascriptVariants) {
    const wasmName = variant.slice(0, -3);
    const wasmPath = path.join(coreRoot, wasmName);
    const wasm = await fs.stat(wasmPath);
    assert.ok(wasm.isFile() && wasm.size > 100_000, 'Matching WebAssembly binary is missing or incomplete: ' + wasmName);
  }

  const appSource = await fs.readFile(path.join(ROOT, 'frontend', 'src', 'App.tsx'), 'utf8');
  const ocrTransport = await fs.readFile(path.join(ROOT,'frontend','src','nativeOcrWorker.ts'),'utf8');
  assert.match(ocrTransport,/new Worker\(localAsset\('worker\.min\.js'\)\)/,'OCR worker must resolve from the app-local bundle.');
  assert.match(ocrTransport,/const core = 'core\/tesseract-core-lstm\.wasm'/,'OCR core must resolve from the app-local bundle.');
  assert.match(ocrTransport,/readAsset\('lang\/' \+ code \+ '\.traineddata\.gz'/,'OCR language models must resolve from the app-local bundle.');
  assert.equal((appSource.match(/await createNativeOcrWorker\(ocrLanguage/g)||[]).length,3,'Both workspaces and batch OCR must use the local transport.');

  assert.match(appSource, /async function runNativeWorkspaceOcr\s*\(/, 'Large-PDF workspace must expose a local OCR action.');
  assert.match(appSource, /worker\.recognize\(ppmToDataUrl\(raster\.data\),\s*\{\},\s*\{text:true,blocks:true\}\)/, 'Large-PDF OCR must recognize the locally rendered current page.');
  assert.match(appSource, /ocrTextByPage\[page\]/, 'OCR text must be retained for page-local search.');

  assert.match(appSource, /const ocrRevision = ocrRevisionRef\.current;/, 'OCR must capture the active document revision.');
  assert.match(appSource, /if \(ocrRevision !== ocrRevisionRef\.current\) return;/, 'Stale OCR results must be discarded before publishing.');
  assert.match(appSource, /function markDocumentChanged\(saved: \{pageCount\?:number\}\) \{\s*ocrRevisionRef\.current\+\+;/, 'Edits must invalidate in-flight OCR.');
  assert.match(appSource, /if \(!opened \|\| busy \|\| textBusy \|\| event\.ctrlKey/, 'Keyboard navigation must not change pages during an active operation.');
  assert.match(appSource, /onClick=\{\(\)=>void openPdf\(\)\} disabled=\{busy\|\|textBusy\}/, 'Open must wait for OCR or extraction.');
  assert.match(appSource, /onClick=\{\(\)=>void closeCurrent\(\)\} disabled=\{!opened\|\|busy\|\|textBusy\}/, 'Close must wait for OCR or extraction.');
  assert.match(appSource, /worker\.recognize\(processed\.toDataURL\('image\/png'\),\s*\{\},\s*\{text:true,blocks:true\}\)/, 'Full editor must opt in to Tesseract v6 block geometry.');
  assert.match(appSource, /blockLines\.flatMap\(\(line:any,lineKey:number\)=>\(line\.words\|\|\[\]\)\.map\(\(word:any\)=>\(\{\.\.\.word,lineKey\}\)\)\)/, 'Full editor must preserve nested OCR line identity.');
  assert.match(appSource, /setOcrWords\(positionedWords\)/, 'A full OCR rerun must replace old word geometry.');
  assert.match(appSource,/const logical=needsActualText\?await encodeLogicalOcrWord\(text\):\{font:ocrFont,text\}/, 'Searchable OCR uses a font-independent logical Unicode map.');
  assert.match(appSource,/const coversOcrText=\(coverage:Set<number>,text:string\)=>Array\.from\(text\)\.every/, 'Shared coverage helper must check every Unicode code point.');
  assert.match(appSource,/pdfPointFromNormalized\(viewport,word\.x,word\.y\+word\.h\*0\.92\)/, 'OCR export must respect the source viewport.');
  assert.match(appSource,/rotate:degrees\(angle\),opacity:0/, 'OCR export must place invisible rotated text.');
  console.log('Verified local OCR assets: worker, ' + javascriptVariants.length + ' WASM variants, and eng/hin/guj language models.');
});


test('native Office export generates real bounded DOCX and XLSX packages', async () => {
  // Node 22 strips erasable TypeScript annotations without depending on npm module placement.
  const { stripTypeScriptTypes } = require('node:module');
  const vm = require('node:vm');
  const source = await fs.readFile(path.join(ROOT, 'frontend', 'src', 'App.tsx'), 'utf8');
  const start = source.indexOf('function officeXmlEscape(');
  const end = source.indexOf('type NativeDesktopDocument', start);
  const exportStart = source.indexOf('  async function exportNativeOffice(');
  const exportEnd = source.indexOf('  async function findNextInDocument(', exportStart);
  assert.ok(start >= 0 && end > start && exportStart >= 0 && exportEnd > exportStart);
  // Exercise the actual renderer export code with a fake local page extractor.
  const fixture = {0:'Alpha & <Beta>\r\nSecond line',1:'',2:'Final page'};
  const downloads = [];
  const errors = [];
  const calls = [];
  const context = vm.createContext({
    Blob, TextEncoder,
    opened:{documentId:'fixture',name:'sample.pdf'},
    busy:false,textBusy:false,officeRange:'1-3',pageCount:3,
    ocrRevisionRef:{current:1},officeCancelRef:{current:false},
    ocrTextByPage:{1:'Scanned OCR text'},
    setOfficeExporting(){},setBusy(){},setTextBusy(){},setError(value){if(value)errors.push(value);},setStatus(){},
    api:{async extractPdfPageText(id,index){assert.equal(id,'fixture');calls.push(index);return fixture[index] || '';}},
    window:{document:{
      createElement(){return {style:{},click(){downloads.push({name:this.download,url:this.href});},remove(){}};},
      body:{appendChild(){}}
    },setTimeout(){}},
    URL:{createObjectURL(blob){return blob;},revokeObjectURL(){}}
  });
  const compiled = stripTypeScriptTypes(source.slice(start,end) + '\n' + source.slice(exportStart,exportEnd) +
    '\nglobalThis.exportNativeOffice = exportNativeOffice;\nglobalThis.createWordBlob = createWordBlob;\nglobalThis.createExcelBlob = createExcelBlob;\nglobalThis.buildWordExportBlocks = buildWordExportBlocks;\nglobalThis.nativeDelimitedBlocks = nativeDelimitedBlocks;');
  vm.runInContext(compiled,context);
  async function entries(blob) {
    const buffer=Buffer.from(await blob.arrayBuffer());
    const files=new Map();
    let offset=0;
    while(offset+30<=buffer.length && buffer.readUInt32LE(offset)===0x04034b50){
      const size=buffer.readUInt32LE(offset+18);
      const nameLength=buffer.readUInt16LE(offset+26);
      const extraLength=buffer.readUInt16LE(offset+28);
      const name=buffer.toString('utf8',offset+30,offset+30+nameLength);
      const dataStart=offset+30+nameLength+extraLength;
      assert.ok(dataStart+size<=buffer.length);
      files.set(name,buffer.toString('utf8',dataStart,dataStart+size));
      offset=dataStart+size;
    }
    assert.equal(buffer.readUInt32LE(offset),0x02014b50);
    assert.equal(buffer.readUInt32LE(buffer.length-22),0x06054b50);
    assert.equal(buffer.readUInt16LE(buffer.length-12),files.size);
    assert.ok(files.has('[Content_Types].xml') && files.has('_rels/.rels'));
    return files;
  }
  const table=await entries(context.createWordBlob([{page:1,lines:['Item | Qty','Valve | 4'],tableRows:[['Item','Qty'],['Valve','4']]}]));
  const xml=table.get('word/document.xml');
  assert.match(xml,/<w:tbl>/);
  assert.equal((xml.match(/<w:tr>/g)||[]).length,2);
  assert.equal((xml.match(/<w:tc>/g)||[]).length,4);
  assert.match(xml,/>Valve<\/w:t>/);
  assert.doesNotMatch(xml,/Item \| Qty/);
  const mixed=await entries(context.createWordBlob([
    {page:1,lines:['Portrait'],widthPoints:595,heightPoints:842},
    {page:2,lines:['Description','Qty'],tableRows:[['Description','Qty'],['Valve assembly','4']],widthPoints:842,heightPoints:595,columnWeights:[3,1]}
  ]));
  const mixedXml=mixed.get('word/document.xml');
  assert.match(mixedXml,/<w:pgSz w:w="11900" w:h="16840"\/>/);
  assert.match(mixedXml,/<w:pgSz w:w="16840" w:h="11900" w:orient="landscape"\/>/);
  assert.equal((mixedXml.match(/<w:sectPr>/g)||[]).length,2);
  assert.match(mixedXml,/<w:type w:val="nextPage"\/>/);
  const widths=Array.from(mixedXml.matchAll(/<w:gridCol w:w="(\d+)"\/>/g),match=>Number(match[1]));
  assert.equal(widths.length,2);
  assert.equal(widths[0]+widths[1],16840-2268);
  assert.ok(widths[0]>2*widths[1],'Detected wider description column must stay wider.');
  const cell=(x,text)=>({x,text,right:x+text.length*5});
  const lines=[
    {cells:[cell(40,'REPORT TITLE')],text:'REPORT TITLE',fontSize:18},
    {cells:[cell(40,'Item'),cell(220,'Qty')],text:'Item Qty',fontSize:10},
    {cells:[cell(40,'Valve'),cell(220,'4')],text:'Valve 4',fontSize:10},
    {cells:[cell(40,'Standalone note')],text:'Standalone note',fontSize:12},
    {cells:[cell(60,'Indented paragraph')],text:'Indented paragraph',fontSize:11}
  ];
  const blocks=context.buildWordExportBlocks(lines,[40,220]);
  assert.equal(JSON.stringify(blocks.map(b=>b.kind)),JSON.stringify(['paragraph','table','paragraph','paragraph']));
  const separated=await entries(context.createWordBlob([{page:1,lines:[],blocks,widthPoints:595,heightPoints:842,preserveSourceLayout:true}]));
  const separatedXml=separated.get('word/document.xml');
  assert.match(separatedXml,/<w:sz w:val="36"\/>/);
  assert.match(separatedXml,/<w:ind w:left="400"\/>/);
  assert.doesNotMatch(separatedXml,/>Page 1<\/w:t>/);
  assert.ok(separatedXml.indexOf('REPORT TITLE')<separatedXml.indexOf('<w:tbl>'));
  assert.ok(separatedXml.indexOf('Standalone note')>separatedXml.indexOf('</w:tbl>'));
  assert.equal((separatedXml.match(/<w:tr>/g)||[]).length,2);
  assert.match(separatedXml,/<w:tblLayout w:type="fixed"\/>/);

  assert.throws(()=>context.createExcelBlob([{page:1,rows:[['x'.repeat(32768)]]}]),/32,767 characters/);
  assert.throws(()=>context.createExcelBlob([{page:1,rows:[Array(16385).fill('')]}]),/16,384 columns/);
  const safeExcel=await entries(context.createExcelBlob([{page:1,rows:[['=1+1','00123','12345678901234567890']]}]));
  const safeXml=safeExcel.get('xl/worksheets/sheet1.xml');
  assert.match(safeXml,/t="inlineStr"/);
  assert.match(safeXml,/>=1\+1<\/t>/);
  assert.match(safeXml,/>00123<\/t>/);
  assert.match(safeXml,/>12345678901234567890<\/t>/);
  assert.doesNotMatch(safeXml,/<f>/);
  await context.exportNativeOffice('docx');
  assert.deepEqual(calls,[0,1,2]);
  assert.equal(downloads[0].name,'sample-pages-1-3.docx');
  const word=await entries(downloads[0].url);
  assert.match(word.get('word/document.xml'),/Alpha &amp; &lt;Beta&gt;/);
  assert.match(word.get('word/document.xml'),/Scanned OCR text/);
  assert.match(word.get('word/document.xml'),/Final page/);
  await context.exportNativeOffice('xlsx');
  assert.equal(downloads[1].name,'sample-pages-1-3.xlsx');
  const excel=await entries(downloads[1].url);
  assert.match(excel.get('xl/worksheets/sheet1.xml'),/Scanned OCR text/);
  assert.match(excel.get('xl/worksheets/sheet1.xml'),/Alpha &amp; &lt;Beta&gt;/);
  context.officeRange='1-999';
  await context.exportNativeOffice('docx');
  assert.match(errors.at(-1),/valid page or range/);
  assert.equal(downloads.length,2);
  context.officeRange='1';
  fixture[0]='x'.repeat(1000001);
  await context.exportNativeOffice('docx');
  assert.match(errors.at(-1),/1 million character limit/);
  assert.equal(downloads.length,2);
  // Native export must retain explicit columns without converting ordinary
  // prose, a single tab-separated line or inconsistent rows into a table.
  const nativeBlocks=context.nativeDelimitedBlocks(['REPORT','Item\tQty','Valve\t4','Note with | pipe','Single\trow']);
  assert.equal(JSON.stringify(nativeBlocks.map(b=>b.kind)),JSON.stringify(['paragraph','table','paragraph','paragraph']));
  assert.equal(JSON.stringify(nativeBlocks[1].rows),JSON.stringify([['Item','Qty'],['Valve','4']]));
  context.officeRange='1';
  fixture[0]='REPORT\nItem\tQty\tUnit\nValve\t4\tEA\nNotes remain prose';
  await context.exportNativeOffice('docx');
  const nativeWord=(await entries(downloads.at(-1).url)).get('word/document.xml');
  assert.match(nativeWord,/<w:tbl>/);
  assert.equal((nativeWord.match(/<w:tc>/g)||[]).length,6);
  assert.ok(nativeWord.indexOf('REPORT')<nativeWord.indexOf('<w:tbl>'));
  assert.ok(nativeWord.indexOf('Notes remain prose')>nativeWord.indexOf('</w:tbl>'));
  await context.exportNativeOffice('xlsx');
  const nativeExcel=(await entries(downloads.at(-1).url)).get('xl/worksheets/sheet1.xml');
  assert.match(nativeExcel,/<c r="B3"[^>]*><is><t[^>]*>Qty<\/t>/);
  assert.match(nativeExcel,/<c r="C4"[^>]*><is><t[^>]*>EA<\/t>/);
  assert.equal(downloads.length,4);
  fixture[0]='test';
  context.api.extractPdfPageText=async()=>{context.officeCancelRef.current=true;return 'test';};
  await context.exportNativeOffice('xlsx');
  assert.equal(downloads.length,4,'Cancelled export must not download an incomplete file.');
});


test('native work queue bounds subprocess concurrency and recovers from failures', async () => {
  const {createNativeWorkQueue}=require('./native-work-queue.cjs');
  const enqueue=createNativeWorkQueue(2,2);
  let active=0,peak=0;
  const started=[],release=[];
  const work=n=>async()=>{
    active++;peak=Math.max(peak,active);started.push(n);
    try {
      await new Promise(resolve=>{release[n]=resolve;});
      if(n===1)throw new Error('synthetic failure');
      return n;
    }finally{active--;}
  };
  const a=enqueue(work(0));
  const b=enqueue(work(1));
  const failure=assert.rejects(b,/synthetic failure/);
  const c=enqueue(work(2));
  const d=enqueue(work(3));
  await assert.rejects(enqueue(work(4)),/engine is busy/);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(started,[0,1]);
  release[1]();await failure;
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(started,[0,1,2]);
  release[0]();assert.equal(await a,0);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(started,[0,1,2,3]);
  release[2]();release[3]();
  assert.deepEqual(await Promise.all([c,d]),[2,3]);
  assert.equal(peak,2);assert.equal(active,0);
  await assert.rejects(enqueue(()=>{throw new Error('sync failure');}),/sync failure/);
  assert.equal(await enqueue(()=>42),42);
});

test('native OCR transport loads paired assets and terminates on initialization failure', async () => {
  const source = await fs.readFile(path.join(ROOT,'frontend','src','nativeOcrWorker.ts'),'utf8');
  const { stripTypeScriptTypes } = require('node:module');
  const vm = require('node:vm');
  const calls=[], transfers=[], progress=[];
  let instances=0, terminated=0, rejectAt='';
  class FakeWorker {
    constructor(url) { instances++; assert.match(url,/app:\/\/renderer\/tesseract\/worker\.min\.js$/); }
    postMessage(packet, transfer) {
      calls.push(packet); transfers.push(transfer.length);
      queueMicrotask(() => {
        this.onmessage({data:{jobId:packet.jobId,status:'progress',data:{status:'working',progress:0.5}}});
        this.onmessage({data:{jobId:packet.jobId,status:packet.action===rejectAt?'reject':'resolve',data:packet.action==='recognize'?{text:'PAGE ONE',blocks:[]}:null}});
      });
    }
    terminate(){terminated++;}
  }
  const context=vm.createContext({Worker:FakeWorker,URL,Uint8Array,AbortSignal,setTimeout,clearTimeout,window:{location:{href:'app://renderer/index.html'}},
    fetch:async url=>{assert.match(url,/^(app:\/\/renderer\/tesseract\/|data:image\/png;base64,)/);return {ok:true,arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer};}});
  const code=stripTypeScriptTypes(source.replace('export async function','async function'));
  vm.runInContext(code+'\nglobalThis.createNativeOcrWorker=createNativeOcrWorker;',context);
  const create=context.createNativeOcrWorker;
  const worker=await create('eng+hin',value=>progress.push(value));
  await worker.setParameters({user_defined_dpi:'300'});
  const result=await worker.recognize('data:image/png;base64,AAAA',{}, {text:true,blocks:true});
  assert.equal(result.data.text,'PAGE ONE');
  assert.deepEqual(calls.map(x=>x.action),['load','loadLanguage','initialize','setParameters','recognize']);
  assert.match(calls[0].payload.options.corePath,/tesseract-core-lstm\.wasm\.js$/);
  assert.equal(calls[1].payload.options.cacheMethod,'none');
  assert.equal(calls[1].payload.langs.map(x=>x.code).join('+'),'eng+hin');
  assert.equal(calls[2].payload.langs,'eng+hin');
  assert.deepEqual(transfers,[1,2,0,0,1]);
  assert.ok(progress.includes('working 50%'));
  await worker.terminate();
  rejectAt='initialize';
  await assert.rejects(create('eng'),/OCR initialize/);
  await assert.rejects(create('not-a-language'),/Unsupported offline OCR language/);
  assert.equal(instances,2);
  assert.equal(terminated,2);
});

test('OCR gzip decoding uses browser primitives without Node Buffer and bounds decompressed models', async () => {
  const { pathToFileURL } = require('node:url');
  const { inflateOcrModel, patchOcrWorker } = await import(pathToFileURL(path.join(ROOT,'frontend','scripts','ocr-worker-patch.mjs')).href);
  const { gzipSync } = require('node:zlib');
  const vm = require('node:vm');
  const sandbox = vm.createContext({Uint8Array,Blob,DecompressionStream});
  const inflate = vm.runInContext('('+inflateOcrModel.toString()+')',sandbox);
  assert.equal(vm.runInContext('typeof Buffer',sandbox),'undefined');
  const original = new Uint8Array([1,2,3,4,5,255]);
  const compressed = new Uint8Array(gzipSync(original));
  assert.deepEqual(await inflate(compressed),original);
  await assert.rejects(inflate(compressed,3),/exceeds memory limit/);
  await assert.rejects(inflate(new Uint8Array([1,2,3])),/Invalid OCR gzip header/);
  const installedWorker = await fs.readFile(path.join(ROOT,'node_modules','tesseract.js','src','worker-script','index.js'),'utf8');
  const patched = patchOcrWorker(installedWorker);
  assert.match(patched,/await Core\(/);
  assert.match(patched,/new DecompressionStream\('gzip'\)/);
  assert.doesNotMatch(patched,/data = adapter\.gunzip\(data\)/);
  assert.throws(()=>patchOcrWorker('changed source'),/source changed/);
  // Check the actual bundled language assets, not just a synthetic gzip.
  for (const code of ['eng','hin','guj']) {
    const bytes = new Uint8Array(await fs.readFile(path.join(OCR,'lang',code+'.traineddata.gz')));
    const model = await inflate(bytes);
    assert.ok(model.byteLength>1000000,'Truncated language model: '+code);
  }
});

test('full editor OCR clamps geometry and enforces the actual raster budget',async()=>{
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  const full=source.slice(source.indexOf('  async function runOcr() {'),source.indexOf('  async function runSearch()',source.indexOf('  async function runOcr() {')));
  assert.match(full,/Math\.ceil\(viewport\.width\)\*Math\.ceil\(viewport\.height\)>8000000/);
  assert.match(full,/normalizeOcrWordBox\(item,canvas\.width,canvas\.height\)/);
  assert.match(full,/w:box\.x1-box\.x0,h:box\.y1-box\.y0/);
  assert.match(full,/finally\s*\{[\s\S]*?canvas\.width = 0; canvas\.height = 0;[\s\S]*?processed\.width = 0; processed\.height = 0;/);
  assert.doesNotMatch(full,/Math\.max\(0\.01, safeScale\)/);
});

test('Visible OCR edits require Unicode font coverage but searchable-only export does not',async()=>{
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  assert.match(source,/const getLocalOcrFonts=async\(\)=>/);
  assert.match(source,/coversOcrText\(new Set\(embedded\.getCharacterSet\(\)\),annotation\.text\)/);
  assert.match(source,/\(await getLocalOcrFonts\(\)\)\.find\(item=>coversOcrText\(item\.coverage,annotation\.text\)\)/);
  // Guard the behavior, not the exact user-facing error wording.
  const fontFallback=source.slice(source.indexOf('if(annotation.text&&!coversOcrText('),source.indexOf('const topLeft = pdfPointFromNormalized',source.indexOf('if(annotation.text&&!coversOcrText(')));
  assert.match(fontFallback,/^if\(annotation\.text&&!coversOcrText\(/,'Fallback must apply to reopened native text edits as well as OCR regions.');
  assert.match(fontFallback,/if\(!candidate\)throw new Error\(/,'Missing coverage must reject export rather than silently corrupt Unicode.');
  assert.match(fontFallback,/embedded=candidate\.font;/,'The verified Unicode font must be used for visible text.');
  assert.match(fontFallback,/requires a local Unicode TTF\/OTF font/);
  const invisible=source.slice(source.indexOf('type LogicalOcrBank='),source.indexOf('const commentFont = await pdf.embedFont'));
  assert.ok(invisible.length>0);
  assert.doesNotMatch(invisible,/getLocalOcrFonts|ocrCandidates|requires a local Unicode TTF/);
  assert.match(invisible,/const logical=needsActualText\?await encodeLogicalOcrWord\(text\):\{font:ocrFont,text\}/);
});

test('shared OCR coverage helper checks Unicode scalar values and ignores line breaks',async()=>{
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  const {stripTypeScriptTypes}=require('node:module');
  const vm=require('node:vm');
  const match=source.match(/const coversOcrText=[^\n]+;/);
  assert.ok(match,'Missing shared OCR coverage helper');
  const covers=vm.runInNewContext(stripTypeScriptTypes(match[0]+'\ncoversOcrText;'));
  const sample='ભારત भारत 😀';
  const coverage=new Set(Array.from(sample,char=>char.codePointAt(0)));
  assert.equal(covers(coverage,sample+'\r\n'),true);
  assert.equal(covers(new Set([65]),'AB'),false);
  assert.equal(covers(new Set([0xd83d]),'😀'),false);
});

test('offline renderer initializes the legacy fontkit generator runtime before mounting',async()=>{
  const pkg=JSON.parse(await fs.readFile(path.join(ROOT,'frontend','package.json'),'utf8'));
  assert.equal(pkg.dependencies['regenerator-runtime'],'0.14.1');
  const entry=await fs.readFile(path.join(ROOT,'frontend','src','main.tsx'),'utf8');
  assert.ok(entry.startsWith("import 'regenerator-runtime/runtime';"));
});

test('Unicode OCR searchable words preserve logical source text independently of shaped glyph mappings',async()=>{
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  assert.ok(source.includes('PDFOperatorNames.BeginMarkedContentSequence'));
  assert.ok(source.includes("PDFHexString.fromText(text).toString()"));
  assert.ok(source.includes('if(needsActualText)target.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent))'));
  // Resolve from the frontend workspace so npm hoisting and nested installs both work.
  const lib=require('node:module').createRequire(path.join(ROOT,'frontend','package.json'))('pdf-lib');
  const value='ગુજરાત';
  const hex=lib.PDFHexString.fromText(value);
  assert.equal(hex.decodeText(),value);
  const op=lib.PDFOperator.of(lib.PDFOperatorNames.BeginMarkedContentSequence,[lib.PDFName.of('Span'),'<< /ActualText '+hex.toString()+' >>']);
  assert.match(op.toString(),/^\/Span << \/ActualText <FEFF[0-9A-Fa-f]+> >> BDC$/i);
});

test('full editor export releases its independent PDF.js task on all exit paths',async()=>{
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  const start=source.indexOf('async function exportPdf(');
  const section=source.slice(start,source.indexOf('function startPdfDownload',start));
  assert.ok(section.includes('exportLoadingTask=pdfjs.getDocument('));
  assert.ok(section.includes('const exportPdfJs=await exportLoadingTask.promise;'));
  assert.match(section,/finally\s*\{[\s\S]*?await exportLoadingTask\?\.destroy\(\);[\s\S]*?setBusy\(false\)/);
});

test('visible Unicode OCR replacements also carry exact logical ActualText',async()=>{
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  const start=source.indexOf('const editedOcrActualText=');
  const end=source.indexOf('if (annotation.underline)',start);
  assert.ok(start>0&&end>start);
  const section=source.slice(start,end);
  assert.ok(section.includes('PDFHexString.fromText(line).toString()'));
  assert.ok(section.indexOf('BeginMarkedContentSequence')<section.indexOf('target.drawText(line,'));
  assert.ok(section.indexOf('EndMarkedContent')>section.indexOf('target.drawText(line,'));
});


test('full editor reports visual-only native replacement after successful save',async()=>{
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  const start=source.indexOf('const visualOnlyNotice=');
  assert.ok(start>0);
  const section=source.slice(start,source.indexOf('} catch (error)',start));
  assert.match(section,/originalEdits\.length&&!nativeEditsApplied/);
  assert.match(section,/original native text may remain searchable/);
  assert.match(section,/not secure redaction/);
  assert.match(section,/\+visualOnlyNotice\);/);
});


test('invisible Unicode OCR uses a dedicated logical ToUnicode map instead of shaped glyph mappings',async()=>{
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  assert.match(source,/const logical=needsActualText\?await encodeLogicalOcrWord\(text\)/);
  assert.match(source,/target\.drawText\(logical\.text,\{[\s\S]*?font:logical\.font,[\s\S]*?opacity:0/);
  assert.match(source,/await bank\.font\.embed\(\)/);
  assert.match(source,/dictionary\.set\(PDFName\.of\('ToUnicode'\),pdf\.context\.register\(pdf\.context\.flateStream\(cmap\)\)\)/);
  assert.match(source,/value\.charCodeAt\(i\)\.toString\(16\)\.padStart\(4,'0'\)/);
  assert.ok(source.includes('beginbfchar'));
});


test('viewer navigation, thumbnails and continuous scroll dispose their owned PDF.js workers',async()=>{
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  for(const name of ['renderPage','renderPageThumbnails','renderAllPages']){
    const fn=source.indexOf('async function '+name+'()');
    assert.ok(fn>0,name+' effect missing');
    const start=source.lastIndexOf('useEffect(() => {',fn);
    const end=source.indexOf('}, [',source.indexOf('void '+name+'();',fn));
    const section=source.slice(start,end);
    assert.match(section,/loadingTask\s*=\s*pdfjs\.getDocument/);
    assert.match(section,/await task\?\.destroy\(\)/);
    assert.match(section,/finally\{[\s\S]*?await releaseLoadingTask\(\)/);
    assert.match(section,/activeRender\?\.cancel\(\);[\s\S]*?void releaseLoadingTask\(\)/);
  }
  assert.ok(source.includes('const sourcePdf = exportPdfJs;'));
  assert.ok(!source.includes('pdfRef.current'));
});


test('OCR search preserves Indic combining marks and releases search and outline workers',async()=>{
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  const match=source.match(/const normalizeSearch = \(value: string\) => ([^\n]+);/);
  assert.ok(match,'Search normalization helper missing');
  const normalize=require('node:vm').runInNewContext('(value)=>'+match[1]);
  assert.equal(normalize('ગુજરાત સરકાર'),'ગુજરાત સરકાર');
  assert.equal(normalize('नई सूचना'),'नई सूचना');
  assert.notEqual(normalize('કિ'),normalize('કી'));
  assert.notEqual(normalize('कि'),normalize('की'));
  assert.equal(normalize('PAGE  ONE!'),'page one');
  assert.equal(normalize('!!!'),'');
  const open=source.slice(source.indexOf('async function openPdf(file?'),source.indexOf('function normalizedPoint'));
  assert.match(open,/outlineTask = pdfjs\.getDocument/);
  assert.match(open,/finally \{ await outlineTask\?\.destroy\(\)/);
  const search=source.slice(source.indexOf('async function runSearch()'),source.indexOf('function updateAnnotation'));
  assert.match(search,/searchTask = pdfjs\.getDocument/);
  assert.match(search,/await searchTask\?\.destroy\(\)/);
  assert.match(search,/if\(!tokens\.length\)/);
});


test('OCR line grouping preserves independently recognized same-row columns and supports legacy geometry',async()=>{
  const {stripTypeScriptTypes}=require('node:module');
  const vm=require('node:vm');
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  const start=source.indexOf('function groupOcrWordsToLines(');
  const end=source.indexOf('type DrawStroke',start);
  assert.ok(start>=0&&end>start);
  const group=vm.runInNewContext(stripTypeScriptTypes(source.slice(start,end))+'\ngroupOcrWordsToLines;');
  const word=(text,x,lineKey,y=.2)=>({text,x,y,w:.08,h:.025,lineKey,cleanBackground:true});
  const words=[word('Pressure',.1,0),word('Gauge',.19,0),word('Temperature',.30,1),word('Sensor',.39,1)];
  const lines=group(words);
  assert.equal(lines.length,2);
  assert.equal(lines[0].text,'Pressure Gauge');
  assert.equal(lines[1].text,'Temperature Sensor');
  assert.ok(lines[0].x+lines[0].w<=lines[1].x);
  const legacy=group(words.slice(0,2).map(({lineKey,...item})=>item));
  assert.equal(legacy.length,1);
  assert.equal(legacy[0].text,'Pressure Gauge');
  const separated=group([word('First',.1,2),word('Second',.7,2)]);
  assert.equal(separated.length,2,'Wide gaps within a detected line must still separate edit regions');
  assert.match(source,/lineKey:Number\.isSafeInteger\(item\.lineKey\)\?item\.lineKey:undefined/);
});


test('Full Editor OCR accepts selected ranges and preserves prior OCR outside the batch',async()=>{
  const {stripTypeScriptTypes}=require('node:module');
  const vm=require('node:vm');
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  const start=source.indexOf('function parseFullOcrRange(');
  const end=source.indexOf('function groupOcrWordsToLines(',start);
  assert.ok(start>=0&&end>start);
  const parse=vm.runInNewContext(stripTypeScriptTypes(source.slice(start,end))+'\nparseFullOcrRange;');
  assert.equal(JSON.stringify(parse('',150)),'{"first":1,"last":150,"partial":false}');
  assert.equal(JSON.stringify(parse('3',150)),'{"first":3,"last":3,"partial":true}');
  assert.equal(JSON.stringify(parse(' 2 - 10 ',150)),'{"first":2,"last":10,"partial":true}');
  assert.equal(parse('1-50',150).last,50);
  for(const invalid of ['0','51-1','1-151','1-51','a','1,2','9007199254740993'])assert.throws(()=>parse(invalid,150));
  const section=source.slice(source.indexOf('async function runOcr()'),source.indexOf('async function runSearch()'));
  assert.match(section,/Object\.entries\(ocrPages\)\.filter\(\(\[key\]\)=>outsideRange\(key\)\)/);
  assert.match(section,/Object\.entries\(ocrWords\)\.filter\(\(\[key\]\)=>outsideRange\(key\)\)/);
  assert.match(section,/for \(let pageNumber = range\.first; pageNumber <= range\.last; pageNumber\+\+\)/);
  assert.match(section,/pdfPage\.cleanup\(\)/);
});


test('Full Editor Word and Excel conversion destroys its owned PDF.js loading task',async()=>{
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  const section=source.slice(source.indexOf('async function convertPdfToOffice('),source.indexOf('function startPdfDownload('));
  assert.match(section,/let loadingTask:ReturnType<typeof pdfjs\.getDocument>\|null=null/);
  assert.match(section,/loadingTask=pdfjs\.getDocument/);
  assert.match(section,/finally\{\s*await loadingTask\?\.destroy\(\)\.catch\(\(\)=>undefined\)/);
});


test('Mixed native and OCR search chooses the matching text layer and releases each page',async()=>{
  const {stripTypeScriptTypes}=require('node:module');
  const vm=require('node:vm');
  const source=await fs.readFile(path.join(ROOT,'frontend','src','App.tsx'),'utf8');
  const start=source.indexOf('function chooseMixedSearchSource('),end=source.indexOf('function parseFullOcrRange(',start);
  assert.ok(start>=0&&end>start);
  const choose=vm.runInNewContext(stripTypeScriptTypes(source.slice(start,end))+'\nchooseMixedSearchSource;');
  const normalize=value=>value.toLocaleLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}']+/gu,' ').trim();
  assert.equal(choose('Native header','PAGE TWO',['page','two'],normalize),'PAGE TWO');
  assert.equal(choose('Native header','नई सूचना',['नई','सूचना'],normalize),'नई सूचना');
  assert.equal(choose('Native header','ગુજરાત સરકાર',['ગુજરાત','સરકાર'],normalize),'ગુજરાત સરકાર');
  assert.equal(choose('PAGE ONE','PAGE TWO',['one'],normalize),'PAGE ONE');
  assert.equal(choose('Native header','नई सूचना',['header','सूचना'],normalize),'Native header\nनई सूचना');
  assert.equal(choose('','ગુજરાત સરકાર',['ગુજરાત'],normalize),'ગુજરાત સરકાર');
  const section=source.slice(source.indexOf('async function runSearch()'),source.indexOf('function updateAnnotation('));
  assert.match(section,/chooseMixedSearchSource\(nativeText,ocrText,tokens,normalizeSearch\)/);
  assert.match(section,/finally \{ pdfPage\.cleanup\(\); \}/);
});

test('Uneven scan illumination, inverted paper and confidence review preserve positions',async()=>{
  const {stripTypeScriptTypes}=require('node:module');
  const source=await fs.readFile(path.join(ROOT,'frontend','src','nativeOcrWorker.ts'),'utf8');
  const {flattenPaper,scanQuality}=require('node:vm').runInNewContext(stripTypeScriptTypes(source.slice(source.indexOf('function flattenPaper(')))+'\n({flattenPaper,scanQuality})');
  for(const inverted of [false,true]){
    const w=900,h=90,data=new Uint8ClampedArray(4*w*h);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const v=120+125*x/w-(y>=41&&y<=45&&x%60<30?48:0);
      data.set([inverted?255-v:v,0,0,255],4*(w*y+x));
      data[4*(w*y+x)+1]=data[4*(w*y+x)+2]=data[4*(w*y+x)];
    }
    flattenPaper(data,w,h);
    for(const x of [10,250,610,850]){
      assert.ok(data[4*(w*43+x)]<150);
      assert.ok(data[4*(w*32+x)]>200);
      assert.equal(data[4*(w*43+x)+3],255);
    }
  }
  const quality=scanQuality({blocks:[{paragraphs:[{lines:[{words:[{text:'TEST',confidence:95},{text:'350',confidence:30}]}]}]}]});
  assert.equal(quality.letters,7);assert.equal(quality.weak,1);
});

test('Mark cleanup isolates the chosen annotation and preserves the page content stream',async()=>{
  const lib=require('pdf-lib');
  const src=await fs.readFile(path.join(ROOT,'frontend','src','markRemoval.ts'),'utf8');
  const here=src.replace(/^import .*$/m,'').replace(/^export /gm,'');
  const code=require('node:module').stripTypeScriptTypes(here);
  const {cleanCopy,inspect,filterInk}=require('node:vm').runInNewContext(
    code+'\n({cleanCopy,inspect,filterInk})',{...lib,Uint8Array,ArrayBuffer});
  const doc=await lib.PDFDocument.create(),ctx=doc.context;
  const pg=doc.addPage([400,300]);pg.drawText('AMOUNT 19850');
  const second=doc.addPage([300,400]);second.setRotation(lib.degrees(90));
  const stamp=ctx.register(ctx.obj({Type:'Annot',Subtype:'Stamp',Rect:[0,0,90,80]}));
  const ink=ctx.register(ctx.obj({Type:'Annot',Subtype:'Ink',Rect:[1,1,22,22]}));
  const note=ctx.register(ctx.obj({Type:'Annot',Subtype:'Text',Rect:[60,60,80,80]}));
  const annotations=ctx.register(ctx.obj([stamp,ink,note]));
  for(const page of [pg,second])page.node.set(lib.PDFName.of('Annots'),annotations);
  const input=new Uint8Array(await doc.save()).buffer;
  const check=await lib.PDFDocument.load(await cleanCopy(input,{page:1,annotations:[0,1]}));
  assert.equal(inspect(check,1).marks.length,0);
  assert.equal(inspect(check,2).marks.length,2);
  assert.equal(check.getPage(0).node.Annots().size(),1);
  assert.equal(check.getPage(1).getRotation().angle,90);
  const stream=p=>Buffer.from(p.node.Contents().lookup(0,lib.PDFStream).getContents());
  assert.deepEqual(stream(check.getPage(0)),stream(pg));
  await assert.rejects(cleanCopy(input,{page:1,annotations:[2]}),/Selection/);
  const data=new Uint8ClampedArray([20,20,20,255,10,30,240,255,230,20,10,255]);
  assert.equal(filterInk(data,'blue'),1);
  assert.deepEqual([...data],[20,20,20,255,255,255,255,255,230,20,10,255]);
});

test('Scan cleanup protects neutral text, restored pixels and small glyphs',async()=>{
  const src=await fs.readFile(path.join(ROOT,'frontend','src','markRemoval.ts'),'utf8');
  const code=require('node:module').stripTypeScriptTypes(src.replace(/^import .*$/m,'').replace(/^export /gm,''));
  const {filterInk,darkMarks}=require('node:vm').runInNewContext(code+'\n({filterInk,darkMarks})',require('pdf-lib'));
  for(const color of ['all','green','pencil','brush']){
    const data=new Uint8ClampedArray([0,0,0,255,0,0,65,255,0,155,20,255,160,160,160,255]);
    const mask=new Uint8ClampedArray(16).fill(255);mask[3]=0;
    assert.equal(filterInk(data,color,mask),color==='brush'?3:1);
    assert.equal(data[0],0);
    if(color!=='brush')assert.equal(data[6],65);
    assert.equal(data[color==='pencil'?12:8],255);
  }
  const data=new Uint8ClampedArray(100*100*4).fill(255);
  for(let x=10;x<90;x++)data.fill(0,(x*100+x)*4,(x*100+x)*4+3);
  data.fill(0,28,31);
  assert.equal(filterInk(data,'dark',darkMarks(data,100,100)),80);
  assert.equal(data[28],0);
});

test('Universal cleanup preserves excluded pages and the geometry of a 60 page document',async()=>{
  const lib=require('pdf-lib');
  const src=await fs.readFile(path.join(ROOT,'frontend','src','markRemoval.ts'),'utf8');
  const code=require('node:module').stripTypeScriptTypes(src.replace(/^import .*$/m,'').replace(/^export /gm,''));
  const {universalCopy,inspect}=require('node:vm').runInNewContext(code+'\n({universalCopy,inspect})',{...lib,setTimeout,Uint8Array,ArrayBuffer});
  const doc=await lib.PDFDocument.create(),ctx=doc.context;
  const stamp=ctx.register(ctx.obj({Type:'Annot',Subtype:'Stamp',Rect:[0,0,85,55]}));
  const list=ctx.register(ctx.obj([stamp]));
  for(let i=1;i<=60;i++){
    const p=doc.addPage([400+i,550]);p.setRotation(lib.degrees(i%4*90));
    p.node.set(lib.PDFName.of('Annots'),list);
  }
  const input=new Uint8Array(await doc.save()).buffer;
  const nums=[1,3,50,59,60];
  for(const selected of [nums,Array.from({length:60},(_,i)=>i+1)]){
    const out=await universalCopy(input,selected,()=>{});
    assert.equal(out.marks,selected.length);
    const result=await lib.PDFDocument.load(out.output);
    assert.equal(result.getPageCount(),60);
    for(let n=1;n<=60;n++){
      assert.equal(inspect(result,n).marks.length,selected.includes(n)?0:1);
      assert.equal(result.getPage(n-1).getWidth(),400+n);
      assert.equal(result.getPage(n-1).getRotation().angle,n%4*90);
    }
  }
  await assert.rejects(universalCopy(input,[1,61],()=>{}),/Invalid page/);
});

test('Scan cleanup preserves glyphs and horizontal and vertical table rules under lighter ink',async()=>{
  const src=await fs.readFile(path.join(ROOT,'frontend','src','markRemoval.ts'),'utf8');
  const code=require('node:module').stripTypeScriptTypes(src.replace(/^import .*$/m,'').replace(/^export /gm,''));
  const {universalInk}=require('node:vm').runInNewContext(code+'\n({universalInk})',{...require('pdf-lib')});
  const width=480,height=260;
  const pixels=new Uint8ClampedArray(width*height*4).fill(255);
  const set=(x,y,v)=>{const i=4*(y*width+x);pixels.fill(v,i,i+3);};
  for(let x=12;x<=456;x++)for(const y of [42,105,180])set(x,y,65);
  for(let y=42;y<=180;y++)for(const x of [12,132,240,456])set(x,y,75);
  for(let x=24;x<400;x+=13)for(let y=60;y<=75;y++){
    set(x,y,55);set(x+7,y,55);if(y===68)for(let i=0;i<7;i++)set(x+i,y,55);
  }
  const clean=pixels.slice();
  for(let x=30;x<385;x++){
    const y=Math.round(95+40*Math.sin(x/18));
    for(let j=0;j<3;j++)if(pixels[4*((y+j)*width+x)]===255)set(x,y+j,177);
  }
  const canvas={width,height,getContext:()=>({canvas,getImageData:(x,y,w,h)=>({data:pixels.slice(y*width*4,(y+h)*width*4)}),putImageData:f=>pixels.set(f.data)})};
  assert.ok(universalInk(canvas)>0);
  for(let i=0;i<clean.length;i+=4)if(clean[i]!==255)assert.equal(pixels[i],clean[i]);
});

test('Rendered scan correction stays on its selected page even with shared content and resources',async()=>{
  const lib=require('pdf-lib');
  const src=await fs.readFile(path.join(ROOT,'frontend','src','markRemoval.ts'),'utf8');
  const code=require('node:module').stripTypeScriptTypes(src.replace(/^import .*$/m,'').replace(/^export /gm,''));
  const {addScanOverlay}=require('node:vm').runInNewContext(code+'\n({addScanOverlay})',{...lib,Uint8Array,ArrayBuffer});
  const pdf=await lib.PDFDocument.create(),ctx=pdf.context;
  const resources=ctx.obj({XObject:{}}),content=ctx.obj([ctx.register(ctx.stream('q Q'))]);
  const key=lib.PDFName.of;
  const pages=[pdf.addPage([400,500]),pdf.addPage([400,500])];
  for(const p of pages){
    p.node.set(key('Contents'),content);p.node.set(key('Resources'),resources);
    p.setCropBox(8,10,360,430);p.setRotation(lib.degrees(90));
  }
  addScanOverlay(pdf,1,[8,10,368,440],2,2,new Uint8Array([255,255,255,255]),new Uint8Array([0,255,0,0]));
  const checked=await lib.PDFDocument.load(await pdf.save());
  const first=checked.getPage(0),second=checked.getPage(1);
  assert.equal(first.getRotation().angle,90);
  assert.deepEqual(first.getCropBox(),second.getCropBox());
  assert.equal(first.node.Contents().size(),4);
  assert.equal(second.node.Contents().size(),1);
  const objects=p=>p.node.Resources().lookup(key('XObject'),lib.PDFDict).entries();
  assert.equal(objects(second).length,0);
  const obj=checked.context.lookup(objects(first)[0][1]);
  const mask=obj.dict.lookup(key('SMask'),lib.PDFStream);
  assert.deepEqual([...require('node:zlib').inflateSync(mask.getContents())],[0,255,0,0]);
});

test('Whole-document cleanup checks 10, 50 and 500 pages and keeps clean groups intact',async()=>{
  const lib=require('pdf-lib');
  const src=await fs.readFile(path.join(ROOT,'frontend','src','markRemoval.ts'),'utf8');
  const code=require('node:module').stripTypeScriptTypes(src.replace(/^import .*$/m,'').replace(/^export /gm,''));
  const {universalCopy,inspect}=require('node:vm').runInNewContext(code+'\n({universalCopy,inspect})',{...lib,setTimeout,Uint8Array,ArrayBuffer});
  for(const size of [10,50,500]){
    const doc=await lib.PDFDocument.create(),ctx=doc.context;
    const ann=ctx.register(ctx.obj(['Ink','Highlight','Stamp'].map(Subtype=>ctx.register(ctx.obj({Type:'Annot',Subtype,Rect:[1,1,55,55]})))));
    const pages=Array.from({length:size},(_,i)=>i+1);
    for(const n of pages){
      const p=doc.addPage([400+n,660]);p.setRotation(lib.degrees(90*(n%4)));
      p.node.set(lib.PDFName.of('Annots'),ann);
    }
    const source=new Uint8Array(await doc.save()).buffer;
    const visited=[];
    const result=await universalCopy(source,pages,n=>visited.push(n),true);
    assert.deepEqual(visited,pages);
    assert.equal(result.marks,3*size);
    const out=await lib.PDFDocument.load(result.output);
    assert.equal(out.getPageCount(),size);
    for(const n of pages){
      assert.equal(inspect(out,n).marks.length,0);
      assert.equal(out.getPage(n-1).getWidth(),400+n);
      assert.equal(out.getPage(n-1).getRotation().angle,90*(n%4));
    }
    const unchanged=await universalCopy(result.output,[1,2],()=>{},true);
    assert.equal(unchanged.changed.length,0);
    assert.equal(unchanged.output,result.output);
  }
});

test('Sparse continuation sheet detects a fragmented pale stamp and keeps dark rules',async()=>{
  const src=await fs.readFile(path.join(ROOT,'frontend','src','markRemoval.ts'),'utf8');
  const code=require('node:module').stripTypeScriptTypes(src.replace(/^import .*$/m,'').replace(/^export /gm,''));
  const clean=require('node:vm').runInNewContext(code+'\nuniversalInk',{...require('pdf-lib')});
  const width=480,height=320;
  const pixels=new Uint8ClampedArray(width*height*4).fill(255);
  const set=(x,y,v)=>{const i=4*(y*width+x);pixels.fill(v,i,i+3);};
  const canvas={width,height,getContext:()=>({canvas,getImageData:(x,y,w,h)=>({data:pixels.slice(y*width*4,(y+h)*width*4)}),putImageData:f=>pixels.set(f.data)})};
  for(let x=40;x<=420;x++)set(x,130,50);
  for(let x=120;x<=220;x++){set(x,140,224);set(x,182,224);}
  for(let y=140;y<=182;y++){set(120,y,224);set(220,y,224);}
  assert.equal(clean(canvas),0);
  for(let x=124;x<214;x++){
    const y=Math.round(160+7*Math.sin(x/6));
    set(x,y,x%4===0?169:225);set(x,y+1,230);
  }
  assert.ok(clean(canvas)>0);
  for(let x=40;x<=420;x++)assert.equal(pixels[4*(130*width+x)],50);
  for(let y=140;y<=182;y++)for(let x=120;x<=220;x++)assert.equal(pixels[4*(y*width+x)],255);
});

test('Explicit deletion requires real rewritten bytes and fails closed on a visual mask',async()=>{
  const lib=require('pdf-lib');
  const src=await fs.readFile(path.join(ROOT,'frontend','src','permanentDelete.ts'),'utf8');
  const code=require('node:module').stripTypeScriptTypes(src.replace(/^export /gm,''));
  const fn=require('node:vm').runInNewContext(code+'\nremoveSelectedText',{Uint8Array,ArrayBuffer,TextDecoder});
  const make=async labels=>{
    const doc=await lib.PDFDocument.create();const p=doc.addPage();
    for(let i=0;i<labels.length;i++)p.drawText(labels[i],{x:20,y:100+i*20});
    return new Uint8Array(await doc.save()).buffer;
  };
  const original=await make(['Keep','Delete A','Delete B']);
  const a=await make(['Delete B','Keep']),b=await make(['Keep']);
  const read=async bytes=>Buffer.from(bytes).equals(Buffer.from(original))?['Keep','Delete A','Delete B']:Buffer.from(bytes).equals(Buffer.from(a))?['Delete B','Keep']:['Keep'];
  const edits=['Delete A','Delete B'].map((originalText,i)=>({page:1,sourceHitId:'1-'+i,originalText}));
  await assert.rejects(fn(original,edits,undefined,read),/requires the offline/);
  await assert.rejects(fn(original,edits,async x=>x,read),/verification failed/);
  const out=await fn(original,edits,async (_,p,t)=>new Uint8Array(t==='Delete A'?a:b),read);
  assert.deepEqual(await read(out),['Keep']);
  assert.deepEqual(await read(original),['Keep','Delete A','Delete B']);
});

test('Create explicit unsigned copy removes signature widgets and retains ordinary forms and content',async()=>{
  const lib=require('pdf-lib');
  const src=await fs.readFile(path.join(ROOT,'frontend','src','markRemoval.ts'),'utf8');
  const code=require('node:module').stripTypeScriptTypes(src.replace(/^import .*$/m,'').replace(/^export /gm,''));
  const {unsignedCopy,hasSignature,universalCopy}=require('node:vm').runInNewContext(code+'\n({unsignedCopy,hasSignature,universalCopy})',{...lib,Uint8Array,ArrayBuffer,setTimeout});
  const doc=await lib.PDFDocument.create(),p=doc.addPage([300,400]),ctx=doc.context;
  p.drawText('Original text');
  const form=doc.getForm(),field=form.createTextField('Keep');field.setText('Unchanged');field.addToPage(p);
  const value=ctx.register(ctx.obj({Type:'Sig',ByteRange:[0,10,20,10],Contents:lib.PDFHexString.of('00')}));
  const sig=ctx.register(ctx.obj({Type:'Annot',Subtype:'Widget',FT:'Sig',T:lib.PDFHexString.fromText('Approval'),Rect:[20,20,100,50],P:p.ref,V:value}));
  p.node.addAnnot(sig);form.acroForm.addField(sig);
  const original=new Uint8Array(await doc.save()).buffer;
  assert.ok(hasSignature(await lib.PDFDocument.load(original)));
  await assert.rejects(universalCopy(original,[1],()=>{}),/unsigned working copy/);
  const result=await unsignedCopy(original);
  const out=await lib.PDFDocument.load(result.output);
  assert.equal(result.removed,1);assert.equal(hasSignature(out),false);
  assert.equal(out.getForm().getTextField('Keep').getText(),'Unchanged');
  assert.equal(out.getPage(0).getWidth(),300);assert.equal(out.getPage(0).node.Annots().size(),1);
  assert.ok(hasSignature(await lib.PDFDocument.load(original)));
});

test('Move one stamp or ink annotation without changing page content or other pages',async()=>{
  const lib=require('pdf-lib'),src=await fs.readFile(path.join(ROOT,'frontend','src','markRemoval.ts'),'utf8');
  const code=require('node:module').stripTypeScriptTypes(src.replace(/^import .*$/m,'').replace(/^export /gm,''));
  const {moveMark,inspect,cleanCopy}=require('node:vm').runInNewContext(code+'\n({moveMark,inspect,cleanCopy})',{...lib,Uint8Array,ArrayBuffer});
  const doc=await lib.PDFDocument.create(),ctx=doc.context,p=doc.addPage([300,400]),q=doc.addPage([300,400]);
  p.drawText('KEEP TEXT');p.drawLine({start:{x:10,y:80},end:{x:290,y:80},thickness:1});
  const ink=ctx.register(ctx.obj({Type:'Annot',Subtype:'Ink',Rect:[30,50,70,90],InkList:[[30,50,50,80,70,90]]}));
  const stamp=ctx.register(ctx.obj({Type:'Annot',Subtype:'Stamp',Rect:[100,100,160,140]}));
  p.node.addAnnot(ink);q.node.addAnnot(stamp);
  const input=new Uint8Array(await doc.save()).buffer;
  const out=await lib.PDFDocument.load(await moveMark(input,1,0,20,30));
  assert.deepEqual(Array.from(inspect(out,1).marks[0].rect),[50,80,90,120]);
  assert.deepEqual(Array.from(inspect(out,2).marks[0].rect),[100,100,160,140]);
  const coords=out.context.lookup(out.getPage(0).node.Annots().get(0)).lookup(lib.PDFName.of('InkList')).lookup(0);
  assert.deepEqual(Array.from({length:coords.size()},(_,i)=>Number(coords.lookup(i))),[50,80,70,110,90,120]);
  const before=await lib.PDFDocument.load(input);
  assert.deepEqual(Array.from(inspect(before,1).marks[0].rect),[30,50,70,90]);
  const stream=page=>Buffer.from(page.node.Contents().lookup(0,lib.PDFStream).getContents());
  assert.deepEqual(stream(out.getPage(0)),stream(before.getPage(0)));
  const removed=await lib.PDFDocument.load(await cleanCopy(input,{page:1,annotations:[0],color:'all'}));
  assert.equal(inspect(removed,1).marks.length,0);assert.equal(inspect(removed,2).marks.length,1);
  assert.deepEqual(stream(removed.getPage(0)),stream(before.getPage(0)));
});
