'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');

// Validate again in the main process and compact consecutive pages. No free
// text from the renderer is forwarded as a qpdf command-line argument.
function selections(groups, count) {
  if (!Array.isArray(groups) || !groups.length || groups.length > 250 ||
      !Number.isSafeInteger(count) || count < 1) throw Error('Invalid selection.');
  const seen = new Set();
  return groups.map(group => {
    if (!Array.isArray(group) || !group.length || group.length > count) throw Error('Invalid page range.');
    const runs = [];
    for (const page of group) {
      if (!Number.isSafeInteger(page) || page < 1 || page > count || seen.has(page))
        throw Error('Invalid or overlapping pages.');
      seen.add(page);
      const last = runs.at(-1);
      if (last && last[1] + 1 === page) last[1] = page;
      else runs.push([page,page]);
    }
    const range = runs.map(([a,b]) => a===b ? String(a) : a+'-'+b).join(',');
    if (range.length > 18000) throw Error('Use shorter page ranges.');
    return {range, size: group.length};
  });
}

async function exportPages({source, native, qpdf, verify}, groups, destination) {
  if (path.extname(destination).toLowerCase() !== '.pdf') throw Error('Choose a PDF filename.');
  await verify();
  const count = JSON.parse(await native(['info', source])).pageCount;
  const plan = selections(groups, count);
  if (Number((await qpdf(['--warning-exit-0','--show-npages',source])).stdout.trim()) !== count)
    throw Error('Page counts disagree. Check the PDF before exporting.');
  const targets = plan.map((_,i)=>i ? destination.slice(0,-4)+'-'+String(i+1).padStart(3,'0')+'.pdf' : destination);
  for (const target of targets) {
    try { await fs.lstat(target); throw Error('Choose a new filename. '+path.basename(target)+' already exists.'); }
    catch(e) { if(e.code!=='ENOENT')throw e; }
  }
  const dir = await fs.mkdtemp(path.join(path.dirname(destination),'.propdf-pages-'));
  const staged = [], published = [];
  try {
    let pages = 0;
    for (const {range, size} of plan) {
      await verify();
      const file = path.join(dir, staged.length+'.pdf');
      await qpdf(['--warning-exit-0','--empty','--stream-data=preserve','--pages',source,range,'--',file],3600000);
      if (JSON.parse(await native(['info',file])).pageCount !== size ||
          Number((await qpdf(['--warning-exit-0','--show-npages',file])).stdout.trim()) !== size)
        throw Error('The exported page count changed.');
      for (const index of new Set([0,size-1])) {
        const probe=path.join(dir,'preview.ppm');
        const preview=JSON.parse(await native(['render',file,String(index),probe,'72']));
        if (preview.page!==index || !(await fs.stat(probe)).size) throw Error('The exported page could not be reopened.');
      }
      staged.push(file);
      pages+=size;
    }
    await verify();
    for (const [i,file] of staged.entries()) {
      try { await fs.link(file,targets[i]); }
      catch(e) {
        if(!['EXDEV','EPERM','ENOTSUP','EOPNOTSUPP','ENOSYS'].includes(e.code))throw e;
        await fs.copyFile(file,targets[i],fs.constants.COPYFILE_EXCL);
      }
      published.push(targets[i]);
    }
    return {name:path.basename(destination),files:published.length,pageCount:pages};
  } catch(error) {
    for(const file of published)await fs.unlink(file).catch(()=>{});
    throw error;
  } finally { await fs.rm(dir,{recursive:true,force:true,maxRetries:3}); }
}
module.exports={selections,exportPages};
