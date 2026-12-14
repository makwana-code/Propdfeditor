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
  assert.match(appSource, /workerPath:\s*localAsset\('worker\.min\.js'\)/, 'OCR worker must resolve from the app-local bundle.');
  assert.match(appSource, /corePath:\s*localAsset\('core'\)/, 'OCR core must resolve from the app-local bundle.');
  assert.match(appSource, /langPath:\s*localAsset\('lang'\)/, 'OCR language models must resolve from the app-local bundle.');
  assert.match(appSource, /workerBlobURL:\s*false/, 'Packaged offline OCR must not create a blob worker that bypasses the local worker URL.');

  assert.match(appSource, /async function runNativeWorkspaceOcr\s*\(/, 'Large-PDF workspace must expose a local OCR action.');
  assert.match(appSource, /worker\.recognize\(preview\)/, 'Large-PDF OCR must recognize the locally rendered current page.');
  assert.match(appSource, /ocrTextByPage\[page\]/, 'OCR text must be retained for page-local search.');

  assert.match(appSource, /const ocrRevision = ocrRevisionRef\.current;/, 'OCR must capture the active document revision.');
  assert.match(appSource, /if \(ocrRevision !== ocrRevisionRef\.current\) return;/, 'Stale OCR results must be discarded before publishing.');
  assert.match(appSource, /function markDocumentChanged\(saved: \{pageCount\?:number\}\) \{\s*ocrRevisionRef\.current\+\+;/, 'Edits must invalidate in-flight OCR.');
  console.log('Verified local OCR assets: worker, ' + javascriptVariants.length + ' WASM variants, and eng/hin/guj language models.');
});
