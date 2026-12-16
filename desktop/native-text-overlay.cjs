'use strict';
// Build one transparent, unrotated, origin-zero text overlay page.
// The caller MUST verify the target MediaBox, CropBox, rotation and user unit
// before using this on an existing PDF. This does not edit the source PDF.
const fonts = new Set(['Helvetica','Helvetica-Bold','Helvetica-Oblique','Helvetica-BoldOblique','Times-Roman','Times-Bold','Times-Italic','Times-BoldItalic','Courier','Courier-Bold','Courier-Oblique','Courier-BoldOblique']);
function number(value,min,max,name) {
  if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)throw new Error('Invalid overlay '+name);
  return Number(value.toFixed(6)).toFixed(6).replace(/\.?0+$/,'')||'0';
}
function buildTextOverlay({width,height,x,y,fontSize,text,font='Helvetica',color='#000000'}) {
  const w=number(width,1,14400,'width'),h=number(height,1,14400,'height');
  const px=number(x,0,width,'x'),py=number(y,0,height,'y'),size=number(fontSize,1,300,'font size');
  if(!fonts.has(font)||typeof color!=='string'||!/^#[0-9a-fA-F]{6}$/.test(color))throw new Error('Invalid overlay font or color');
  if(typeof text!=='string'||!text.trim()||text.length>1000||/[^\x20-\x7E]/.test(text))throw new Error('Invalid overlay text');
  const escaped=text.replace(/[\\()]/g,ch=>'\\'+ch);
  const rgb=[1,3,5].map(i=>(parseInt(color.slice(i,i+2),16)/255).toFixed(6)).join(' ');
  const content='q BT /F1 '+size+' Tf '+rgb+' rg '+px+' '+py+' Td ('+escaped+') Tj ET Q\n';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+w+' '+h+'] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /'+font+' /Encoding /WinAnsiEncoding >>','<< /Length '+content.length+' >>\nstream\n'+content+'endstream'];
  let data='%PDF-1.4\n',offsets=[];
  for(let i=0;i<objects.length;i++){offsets.push(data.length);data+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n';}
  const xref=data.length;
  data+='xref\n0 6\n0000000000 65535 f \n'+offsets.map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
  return data;
}
// Fail closed unless an independently inspected target page dictionary and
// the native page geometry agree. Inherited/indirect boxes are intentionally
// unsupported at this stage. Caller must obtain the actual target page object.
function verifyOverlayGeometry(geometry,pageDictionary) {
  const fail=()=>{throw new Error('Unsupported or unverified target page geometry');};
  if(!geometry||!pageDictionary||pageDictionary['/Type']!=='/Page'||geometry.rotation!==0)fail();
  const media=pageDictionary['/MediaBox'];
  const validBox=b=>Array.isArray(b)&&b.length===4&&b.every(n=>typeof n==='number'&&Number.isFinite(n))&&b[0]===0&&b[1]===0&&b[2]>=1&&b[3]>=1&&b[2]<=14400&&b[3]<=14400;
  const equal=(a,b)=>validBox(a)&&validBox(b)&&a.every((v,i)=>Math.abs(v-b[i])<=0.01);
  if(!validBox(media)||!equal(media,geometry.mediaBox))fail();
  // If an inherited crop is different, the effective native CropBox must
  // disagree or the dimensions must disagree. Reject indirect boxes too.
  if(Object.hasOwn(pageDictionary,'/CropBox')&&!equal(media,pageDictionary['/CropBox']))fail();
  if(geometry.cropBox!==null&&!equal(media,geometry.cropBox))fail();
  if(Object.hasOwn(pageDictionary,'/Rotate')&&pageDictionary['/Rotate']!==0)fail();
  // UserUnit is a page dictionary entry; absent means default 1.
  if(Object.hasOwn(pageDictionary,'/UserUnit')&&pageDictionary['/UserUnit']!==1)fail();
  if(typeof geometry.widthPoints!=='number'||typeof geometry.heightPoints!=='number'||!Number.isFinite(geometry.widthPoints)||!Number.isFinite(geometry.heightPoints)||Math.abs(geometry.widthPoints-media[2])>0.01||Math.abs(geometry.heightPoints-media[3])>0.01)fail();
  return {width:media[2],height:media[3]};
}
module.exports={buildTextOverlay,verifyOverlayGeometry};
