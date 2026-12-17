const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
// Reuse the exact PDF symbol from the existing frontend brand lockup.
(async()=>{
 const source=path.resolve(__dirname,'../../frontend/public/propdf-brand-transparent.webp');
 const dest=path.resolve(__dirname,'../build/icon.png');
 const info=await sharp(source).metadata();
 if(info.width!==640||info.height!==139) throw Error('Frontend logo dimensions changed; review the icon crop.');
 fs.mkdirSync(path.dirname(dest),{recursive:true});
 await sharp(source).extract({left:0,top:0,width:174,height:139}).resize(224,224,{fit:'contain',background:{r:0,g:0,b:0,alpha:0}}).extend({top:16,bottom:16,left:16,right:16,background:{r:0,g:0,b:0,alpha:0}}).png().toFile(dest);
 const result=await sharp(dest).metadata();
 if(result.width!==256||result.height!==256||!result.hasAlpha)throw Error('Invalid Windows brand icon.');
 console.log('Generated 256x256 transparent Windows icon from frontend PDF symbol.');
})().catch(error=>{console.error(error);process.exitCode=1;});
