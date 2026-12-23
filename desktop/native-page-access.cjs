'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const maxPageBytes = 100 * 1024 ** 2;

function checkIndex(index, count) {
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(count) || index >= count)
    throw Error('Page outside document.');
}

// PDFium indexes from zero. QPDF ranges start at one. Never guess a different
// index if a damaged page tree gives the two parsers different page counts.
async function withSinglePage({ source, index, root, native, qpdf, verify, preview = false }, use) {
  const count = JSON.parse(await native(['info', source])).pageCount;
  checkIndex(index, count);
  const result = await qpdf(['--warning-exit-0', '--show-npages', source]);
  if (Number(result.stdout.trim()) !== count) throw Error('Page counts disagree. Check the PDF before retrying.');
  await verify();
  const dir = await fs.mkdtemp(path.join(root, 'propdf-page-'));
  const single = path.join(dir, 'selected.pdf');
  try {
    await qpdf(['--warning-exit-0', '--empty', '--object-streams=disable', '--stream-data=preserve',
      '--pages', source, String(index + 1), '--', single]);
    const isolatedCount = preview
      ? Number((await qpdf(['--warning-exit-0','--show-npages',single])).stdout.trim())
      : JSON.parse(await native(['info', single])).pageCount;
    if (isolatedCount !== 1) throw Error('Page isolation failed.');
    await verify();
    return await use(single);
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function readPage(options, operation, rest = []) {
  if (operation !== 'render' && operation !== 'text') throw Error('Unsupported page operation.');
  const { native, source, index, verify } = options;
  const run = async (file, target) => {
    const result = await native([operation, file, String(target), ...rest]);
    if (operation === 'text') return result;
    const metadata = JSON.parse(result);
    if (metadata.page !== target) throw Error('The renderer returned an unexpected page.');
    return { ...metadata, page: index, isolated: file !== source };
  };
  let result;
  try {
    result = await run(source, index);
  } catch (error) {
    if (!/\b(?:TEXT_)?PAGE_LOAD_FAILED\b/.test(error.message)) throw error;
    try {
      result = await withSinglePage(options, single => run(single, 0));
    } catch (cause) {
      throw Error('PAGE_LOAD_FAILED on page ' + (index + 1) + '. Could not recover this page. ' +
        (cause.message.includes('counts disagree') ? 'Page counts disagree.' : 'Retry or choose another page.'), {cause});
    }
  }
  await verify();
  return result;
}

async function editablePage(options) {
  return withSinglePage(options, async single => {
    const stat = await fs.stat(single);
    if (stat.size > maxPageBytes) throw Error('This page alone exceeds the 100 MiB editor limit. Use the document tools.');
    return new Uint8Array(await fs.readFile(single));
  });
}

// The renderer never gets the source path. Write a verified *new* document
// beside the selected destination, then publish without replacing any file.
async function replacePage({source, index, root, native, qpdf, verify}, bytes, destination) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 100 || bytes.length > maxPageBytes ||
      Buffer.from(bytes.subarray(0,5)).toString('ascii') !== '%PDF-') throw Error('Invalid edited page.');
  if (path.extname(destination).toLowerCase() !== '.pdf') throw Error('Choose a new PDF filename.');
  const count = JSON.parse(await native(['info', source])).pageCount;
  checkIndex(index, count);
  const output = path.join(path.dirname(destination), '.propdf-' + randomUUID() + '.pdf');
  const disk = await fs.statfs(path.dirname(destination));
  if (disk.bavail * disk.bsize < (await fs.stat(source)).size + bytes.length + 256 * 1024 ** 2)
    throw Error('Insufficient free space for the edited copy.');
  const dir = await fs.mkdtemp(path.join(root, 'propdf-edit-'));
  const replacement = path.join(dir, 'page.pdf');
  try {
    await fs.writeFile(replacement, bytes, {flag:'wx'});
    if (JSON.parse(await native(['info', replacement])).pageCount !== 1) throw Error('Keep one page in the page editor.');
    const ranges = [];
    if (index > 0) ranges.push('.', '1-' + index);
    ranges.push(replacement, '1');
    if (index + 1 < count) ranges.push('.', (index + 2) + '-z');
    await verify();
    await qpdf([source, '--stream-data=preserve', '--object-streams=preserve', '--pages', ...ranges, '--', output], 3600000);
    if (JSON.parse(await native(['info', output])).pageCount !== count) throw Error('Edited PDF page count changed.');
    const probe = path.join(dir, 'check.ppm');
    const check = JSON.parse(await native(['render', output, String(index), probe, '72']));
    if (check.page !== index || !(await fs.stat(probe)).size) throw Error('Edited page did not reopen.');
    await verify();
    await fs.link(output, destination);
    return count;
  } finally {
    await fs.rm(dir, { recursive:true, force:true, maxRetries:3 });
    await fs.unlink(output).catch(()=>{});
  }
}
module.exports = { readPage, editablePage, replacePage };

// Stage bounded groups of pages, keeping all disk paths in the main process.
// The source remains open and unchanged until the user reviews and saves.
async function beginCleanup(request) {
  const {source,root,verify,qpdf,native}=request;
  await verify();
  const count=JSON.parse(await native(['info',source])).pageCount;
  const countOf=async file=>Number((await qpdf(['--warning-exit-0','--show-npages',file])).stdout.trim());
  if(!Number.isSafeInteger(count)||count<1||await countOf(source)!==count)throw Error('Page count mismatch.');
  const dir=await fs.mkdtemp(path.join(root,'propdf-clean-'));
  const parts=[];
  let pending=null,last=0;
  const file=i=>path.join(dir,'chunk-'+i+'.pdf');
  const cap=100*1024**2;
  async function extract(start,end){
    await verify();
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<=last||start>end||end>count||end-start>=16)
      throw Error('Invalid cleanup range.');
    const temp=path.join(dir,'input.pdf');
    try{
      for(;;){
        await qpdf(['--warning-exit-0','--empty','--stream-data=preserve','--pages',source,start+'-'+end,'--',temp],600000);
        if((await fs.stat(temp)).size<=cap)break;
        if(start===end)throw Error('Page '+start+' exceeds the 100 MiB per-page editor limit.');
        await fs.unlink(temp);end=Math.floor((start+end)/2);
      }
      await verify();
      const bytes=new Uint8Array(await fs.readFile(temp));
      pending={start,end};
      return {bytes,end};
    }finally{await fs.rm(temp,{force:true});}
  }
  async function stage(bytes){
    await verify();
    if(!pending)throw Error('No pending cleanup group.');
    const {start,end}=pending;
    if(bytes!==null){
      if(!(bytes instanceof Uint8Array)||bytes.length>192*1024**2||Buffer.from(bytes.subarray(0,5)).toString()!=='%PDF-')
        throw Error('Invalid or oversized cleanup result.');
      const output=file(start);
      await fs.writeFile(output,bytes,{flag:'wx'});
      if(await countOf(output)!==end-start+1)throw Error('Group page count changed.');
      parts.push({start,end,output});
    }
    last=end;pending=null;
  }
  async function preview(page){
    if(!Number.isSafeInteger(page))throw Error('Invalid preview page.');
    const part=parts.find(p=>p.start<=page&&p.end>=page);
    if(!part)throw Error('No change on this page.');
    await verify();
    return {bytes:new Uint8Array(await fs.readFile(part.output)),page:page-part.start+1};
  }
  async function save(destination){
    if(!parts.length||pending||path.extname(destination).toLowerCase()!=='.pdf'||path.resolve(source)===path.resolve(destination))
      throw Error('Choose a new PDF filename after preparing all groups.');
    await verify();
    const output=path.join(path.dirname(destination),'.propdf-clean-'+randomUUID()+'.pdf');
    const segments=[];let first=1;
    for(const p of parts){
      if(first<p.start)segments.push([source,first+'-'+(p.start-1)]);
      segments.push([p.output,'1-z']);first=p.end+1;
    }
    if(first<=count)segments.push([source,first+'-'+count]);
    let serial=0;
    async function combine(items,target,primary){
      // Bound command length and open file handles on Windows.
      while(items.length>40||items.flat().join(' ').length>22000){
        if(items.length===1)throw Error('Cleanup path is too long.');
        const reduced=[];
        for(let i=0;i<items.length;i+=20){
          const group=items.slice(i,i+20);
          if(group.flat().join(' ').length>22000)throw Error('Choose a shorter file path.');
          const f=path.join(dir,'merge-'+(serial++)+'.pdf');
          await combine(group,f,false);
          reduced.push([f,'1-z']);
        }
        items=reduced;
      }
      const args=items.flatMap(([f,range])=>[primary&&f===source?'.':f,range]);
      await qpdf(['--warning-exit-0',primary?source:'--empty','--stream-data=preserve','--pages',...args,'--',target],3600000);
    }
    try{
      await combine(segments,output,true);
      await verify();
      if(await countOf(output)!==count||JSON.parse(await native(['info',output])).pageCount!==count)
        throw Error('Complete PDF page count changed.');
      await fs.link(output,destination);
      return {name:path.basename(destination),pageCount:count};
    }finally{
      await fs.rm(output,{force:true}).catch(()=>{});
      for(let i=0;i<serial;i++)await fs.rm(path.join(dir,'merge-'+i+'.pdf'),{force:true}).catch(()=>{});
    }
  }
  return {count,token:randomUUID(),extract,stage,preview,save,dispose:()=>fs.rm(dir,{recursive:true,force:true,maxRetries:3})};
}
module.exports.beginCleanup=beginCleanup;
