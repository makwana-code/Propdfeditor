'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildTextOverlay}=require('./native-text-overlay.cjs');
const settings={width:595.28,height:841.89,x:24.5,y:25.75,fontSize:12,text:'A (B) \\ C',font:'Times-BoldItalic',color:'#E00080'};
test('overlay preserves page dimensions, coordinates, font and escaped literal text',()=>{
  const pdf=buildTextOverlay(settings);
  assert.ok(pdf.includes('/MediaBox [0 0 595.28 841.89]'));
  assert.ok(pdf.includes('/BaseFont /Times-BoldItalic'));
  assert.ok(pdf.includes('24.5 25.75 Td (A \\(B\\) \\\\ C) Tj'));
  assert.ok(pdf.includes('0.878431 0.000000 0.501961 rg'));
  const start=Number(pdf.match(/startxref\n(\d+)/)[1]);
  const entries=pdf.slice(start).split('\n');
  assert.equal(entries[0],'xref');assert.equal(entries[1],'0 6');
  for(let i=1;i<=5;i++)assert.ok(pdf.startsWith(i+' 0 obj\n',Number(entries[2+i].slice(0,10))));
  const stream=pdf.match(/\/Length (\d+) >>\nstream\n([\s\S]*?)endstream/);
  assert.equal(Number(stream[1]),Buffer.byteLength(stream[2],'ascii'));
  assert.match(buildTextOverlay({...settings,width:300,height:200,x:0,y:0}),/0 0 Td/);
});
test('reject unsupported or unsafe text overlay parameters',()=>{
  for(const change of [{width:0},{height:Infinity},{x:-1},{y:900},{fontSize:0},{font:'Bad/Name'},{color:'#123'},{text:'\u00e9'},{text:'a\nb'},{text:' '.repeat(10)},{text:'x'.repeat(1001)}])assert.throws(()=>buildTextOverlay({...settings,...change}));
});
