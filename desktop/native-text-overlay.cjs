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
module.exports={buildTextOverlay};
