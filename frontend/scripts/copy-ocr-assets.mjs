import { cp, mkdir, copyFile, access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { patchOcrWorker } from './ocr-worker-patch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modules = path.resolve(root, '..', 'node_modules'); // dependencies are installed at the repository workspace root.
const publicRoot = path.join(root, 'public', 'tesseract');
const languageRoot = path.join(publicRoot, 'lang');
const coreSource = path.join(modules, 'tesseract.js-core');
const workerEntry = path.join(modules, 'tesseract.js', 'src', 'worker-script', 'browser', 'index.js');

await mkdir(languageRoot, { recursive: true });
await mkdir(path.join(publicRoot, 'core'), { recursive: true });
await access(coreSource);
await access(workerEntry);

// The npm package intentionally ships worker source rather than the generated
// dist/worker.min.js bundle. Build that browser worker locally with Vite's
// esbuild dependency so the packaged desktop app never fetches a CDN worker.
await build({
  entryPoints: [workerEntry],
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'iife',
  target: ['es2020'],
  outfile: path.join(publicRoot, 'worker.min.js'),
  // Browser worker dependencies may reference Node's global alias. Resolve it
  // to the worker's own global scope without enabling Node integration.
  define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
  plugins: [{
    name: 'propdf-local-wasm-and-rejection',
    setup(builder) {
      builder.onLoad({ filter: /[\\/]worker-script[\\/]index\.js$/ }, async args => {
        const source = await readFile(args.path, 'utf8');
        return { loader: 'js', resolveDir: path.dirname(args.path), contents: patchOcrWorker(source) };
      });
    }
  }]
});

await cp(coreSource, path.join(publicRoot, 'core'), { recursive: true, force: true });

for (const language of ['eng', 'hin', 'guj']) {
  const source = path.join(modules, '@tesseract.js-data', language, '4.0.0_best_int', language + '.traineddata.gz');
  await access(source);
  await copyFile(source, path.join(languageRoot, language + '.traineddata.gz'));
}

console.log('Bundled offline Tesseract worker, core and eng/hin/guj language data.');
