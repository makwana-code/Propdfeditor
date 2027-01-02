import fs from 'node:fs';
import * as module from 'node:module';
import assert from 'node:assert/strict';
const s=fs.readFileSync(new URL('../frontend/src/markRemoval.ts',import.meta.url),'utf8');
const source=s.slice(s.indexOf('function paper('),s.indexOf('export function filterInk'))+s.slice(s.indexOf('function protectPrint('),s.indexOf('function addScanOverlay'));
const strip=module.stripTypeScriptTypes||((input)=>{
  const ts=module.createRequire(new URL('../frontend/package.json',import.meta.url))('typescript');
  return ts.transpileModule(input,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
});
const {universalInk}=await import('data:text/javascript;base64,'+Buffer.from(strip(source)).toString('base64'));
class Canvas {
  _w=0;_h=0;data=new Uint8ClampedArray();
  set width(v){this._w=v;this.reset()}get width(){return this._w}
  set height(v){this._h=v;this.reset()}get height(){return this._h}
  reset(){this.data=new Uint8ClampedArray(this.width*this.height*4)}
  getContext(){return {canvas:this,createImageData:(w,h)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)}),
  getImageData:(x,y,w,h)=>{const d=new Uint8ClampedArray(w*h*4);for(let r=0;r<h;r++)d.set(this.data.subarray(((y+r)*this.width+x)*4,((y+r)*this.width+x+w)*4),r*w*4);return {width:w,height:h,data:d}},
  putImageData:(im,x,y)=>{for(let r=0;r<im.height;r++)this.data.set(im.data.subarray(r*im.width*4,(r+1)*im.width*4),((y+r)*this.width+x)*4)}}}
}
globalThis.document={createElement:()=>new Canvas()};
const c=new Canvas();c.width=480;c.height=320;
const put=(x,y,rgb)=>c.data.set([...rgb,255],(y*c.width+x)*4);
function rect(x,y,w,h,color){for(let yy=y;yy<y+h;yy++)for(let xx=x;xx<x+w;xx++)put(xx,yy,color)}
rect(0,0,480,320,[255,255,255]);const bg=[220,223,229];rect(96,32,240,144,bg);
const black=[20,20,20];rect(104,42,195,2,black);
for(let x=112;x<290;x+=13){rect(x,48,2,12,black);rect(x,48,8,2,black);rect(x,58,8,2,black)}
// A generic sweeping graphite stroke and underline, not a real signature.
const marks=[];
for(let x=120;x<316;x++){let y=Math.round(112-0.22*(x-120)+10*Math.sin(x/6));for(let i=0;i<2;i++){put(x,y+i,[151,151,151]);marks.push([x,y+i]);}
y=Math.round(157-0.24*(x-120));put(x,y,[153,153,153]);marks.push([x,y])}
const before=c.data.slice();const changed=universalInk(c);
const cleared=marks.filter(([x,y])=>c.data[(y*c.width+x)*4]===bg[0]).length;
let blackChanged=0,backgroundChanged=0;for(let k=0;k<before.length;k+=4){if(before[k]===20&&c.data[k]!==20)blackChanged++;if(before[k]===bg[0]&&c.data[k]!==bg[0])backgroundChanged++}
console.log({changed,cleared,total:marks.length,blackChanged,backgroundChanged});assert(cleared>marks.length*.9);assert.equal(blackChanged,0);assert.equal(backgroundChanged,0);
