const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

function validateOptions(options) {
  if (!options || typeof options !== 'object') throw new Error('Invalid encryption options.');
  for (const key of ['userPassword','ownerPassword']) {
    const value=options[key];
    if(typeof value!=='string'||!value.trim()||/[\x00-\x1f\x7f]/.test(value)||Buffer.byteLength(value,'utf8')>127) throw new Error('Use nonempty passwords up to 127 UTF-8 bytes without control characters.');
  }
  if(options.userPassword===options.ownerPassword) throw new Error('Use different open and owner passwords.');
  for(const key of ['print','copy','edit']) if(typeof options[key]!=='boolean') throw new Error('Invalid PDF permission setting.');
}

function runQpdf(executable, args, timeout=120000) {
  if(args.some(arg=>/[\r\n\0]/.test(arg))) return Promise.reject(new Error('Invalid local PDF path or password.'));
  return new Promise((resolve,reject)=>{
    const child=spawn(executable,['@-'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    let out='',err='',overflow=false;
    const timer=setTimeout(()=>{child.kill();reject(new Error('Local PDF encryption timed out.'));},timeout);
    child.on('error',()=>{clearTimeout(timer);reject(new Error('Bundled local encryption engine could not start.'));});
    child.stdout.on('data',data=>{out+=data.toString();if(out.length>1024*1024){overflow=true;child.kill();}});
    child.stderr.on('data',data=>{err+=data.toString();if(err.length>1024*1024){overflow=true;child.kill();}});
    child.stdin.on('error',()=>{});
    child.on('close',code=>{clearTimeout(timer);if(overflow)reject(new Error('Local encryption output exceeded its safety limit.'));else resolve({code,stdout:out});});
    // Passwords are passed through a private stdin pipe, not process arguments, disk job files or logs.
    child.stdin.end(args.join('\n')+'\n','utf8');
  });
}

async function encryptPdfFile(executable,input,destination,options) {
  validateOptions(options);
  input=path.resolve(input);destination=path.resolve(destination);
  if(input.toLowerCase()===destination.toLowerCase()||path.extname(destination).toLowerCase()!=='.pdf') throw new Error('Choose a different PDF destination.');
  const tmp=path.join(path.dirname(destination),'.propdf-encrypt-'+randomUUID()+'.pdf');
  try {
    const source=await fs.stat(input);
    if(!source.isFile()||source.size<100||source.size>100*1024*1024) throw new Error('Local encryption supports PDFs up to 100 MiB.');
    const result=await runQpdf(executable,[input,'--encrypt','--user-password='+options.userPassword,'--owner-password='+options.ownerPassword,'--bits=256','--print='+(options.print?'full':'none'),'--extract='+(options.copy?'y':'n'),'--modify='+(options.edit?'all':'none'),'--',tmp]);
    if(result.code!==0) throw new Error('Local PDF encryption failed. Original PDF unchanged.');
    const check=await runQpdf(executable,[tmp,'--password='+options.userPassword,'--check']);
    const info=await runQpdf(executable,[tmp,'--password='+options.userPassword,'--show-encryption']);
    const noPassword=await runQpdf(executable,[tmp,'--requires-password']);
    if(check.code!==0||info.code!==0||!/AESv3/i.test(info.stdout)||!/R\s*=\s*6\b/.test(info.stdout)||noPassword.code!==0) throw new Error('Encrypted PDF did not pass AES-256 validation.');
    const sourceAfter=await fs.stat(input);
    if(sourceAfter.size!==source.size||sourceAfter.mtimeMs!==source.mtimeMs||sourceAfter.ino!==source.ino) throw new Error('The input PDF changed during encryption. No destination was published.');
    const output=await fs.open(tmp,'r+');
    try{await output.sync();}finally{await output.close();}
    // Hard-link publishing is atomic and refuses any existing destination, including aliases.
    await fs.link(tmp,destination);
    return true;
  } finally {await fs.unlink(tmp).catch(()=>{});}
}
module.exports={encryptPdfFile,validateOptions,runQpdf};
