import { cp, mkdir, copyFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modules = path.resolve(root, '..', 'node_modules'); // npm workspaces hoist dependencies to the repository root.
const publicRoot = path.join(root, 'public', 'tesseract');
const languageRoot = path.join(publicRoot, 'lang');
const coreSource = path.join(modules, 'tesseract.js-core');
const workerSource = path.join(modules, 'tesseract.js', 'dist', 'worker.min.js');

await mkdir(languageRoot, { recursive: true });
await mkdir(path.join(publicRoot, 'core'), { recursive: true });

await access(workerSource);
await access(coreSource);
await copyFile(workerSource, path.join(publicRoot, 'worker.min.js'));
await cp(coreSource, path.join(publicRoot, 'core'), { recursive: true, force: true });

for (const language of ['eng', 'hin', 'guj']) {
  const source = path.join(modules, '@tesseract.js-data', language, '4.0.0_best_int', language + '.traineddata.gz');
  await access(source);
  await copyFile(source, path.join(languageRoot, language + '.traineddata.gz'));
}

console.log('Bundled offline Tesseract worker, core and eng/hin/guj language data.');
