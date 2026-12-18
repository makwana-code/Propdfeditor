// Prepare an isolated copy so the web and Windows builds remain unchanged.
import {cpSync, readFileSync, writeFileSync} from 'node:fs';
const root = 'mobile-editor/';
for (const name of ['src','public','index.html','vite.config.ts','scripts']) cpSync('frontend/'+name,root+name,{recursive:true});
function replace(file, before, after) {
  let text = readFileSync(root+file,'utf8');
  if (!text.includes(before)) throw Error('Review Android integration for '+before);
  writeFileSync(root+file,text.replace(before,after));
}
const app = (a,b) => replace('src/App.tsx',a,b);
app('let savedToFile = false;', 'let savedToFile = await (window as any).saveAndroidFile(pdfBlob, downloadName);');
app('if (originalEdits.length && !isDesktopOffline &&', 'if (originalEdits.length && !isDesktopOffline && !(window as any).ProPDFStorage &&');
app('Open or Drop PDF Here','Work on a PDF');
app('</div>}\\n            <svg className="comment-connectors"', '</div>} <svg className="comment-connectors"');
app('Drag &amp; drop a PDF file, or click below to open.','Choose a file from your phone or start a blank page.');
app("title:'Protect PDF',desc:'Password & permissions'", "title:'Redact PDF',desc:'Make a flattened copy'");
app('OK = Save changes to the opened PDF file.', 'OK = Choose a folder for the edited copy.');
replace('src/studio-preferences.mjs', '"leftPanel":true,"rightPanel":true','"leftPanel":false,"rightPanel":false');
replace('src/studio-preferences.mjs','"compactRibbon":false','"compactRibbon":true');
replace('src/studio-preferences.mjs','"continuous":true','"continuous":false');
replace('index.html','<title>','<script src="./mobile.js"></script><title>');
const css = readFileSync(root+'src/style.css','utf8').replace(/@import url\([^;]*?'\);/g,'').replace(/^@import [\s\S]*?display=swap'\);/,'');
writeFileSync(root+'src/style.css',css+'\n'+readFileSync('android/mobile.css','utf8'));
cpSync('android/mobile.js',root+'public/mobile.js');
