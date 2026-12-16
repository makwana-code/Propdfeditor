import test from 'node:test';
import assert from 'node:assert/strict';
import { pageNumberToIndex, pdfRectToScreenRect, resizeImageRect, screenPointToPdfPoint, screenRectToPdfRect , normalizeOcrWordBox, ocrWordCoveredByEdit } from './desktopGeometry.ts';

test('screen rectangle maps to PDF points with bottom-left PDF origin', () => {
  assert.deepEqual(
    screenRectToPdfRect({ x: 100, y: 100, width: 200, height: 100 }, { width: 600, height: 400 }, { width: 300, height: 200 }),
    { x: 50, y: 100, width: 100, height: 50 }
  );
});

test('screen point conversion inverts the vertical axis', () => {
  assert.deepEqual(
    screenPointToPdfPoint({ x: 50, y: 60 }, { width: 600, height: 400 }, { width: 300, height: 200 }),
    { x: 25, y: 170 }
  );
});

test('screen rectangle conversion clamps a drag at page edges', () => {
  assert.deepEqual(
    screenRectToPdfRect({ x: 550, y: 350, width: 100, height: 100 }, { width: 600, height: 400 }, { width: 300, height: 200 }),
    { x: 275, y: 0, width: 25, height: 25 }
  );
});

test('PDF rectangle round-trips through screen coordinates', () => {
  const source = { x: 35, y: 42, width: 120, height: 64 };
  const screen = pdfRectToScreenRect(source, { width: 300, height: 200 }, { width: 900, height: 600 });
  const roundTrip = screenRectToPdfRect(screen, { width: 900, height: 600 }, { width: 300, height: 200 });
  for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(roundTrip[key] - source[key]) < 1e-9, key + ' did not round-trip accurately.');
});

test('invalid and out-of-page rectangles are rejected', () => {
  assert.throws(() => screenRectToPdfRect({ x: 1, y: 1, width: 0, height: 2 }, { width: 100, height: 100 }, { width: 300, height: 200 }));
  assert.throws(() => screenRectToPdfRect({ x: 120, y: 1, width: 20, height: 2 }, { width: 100, height: 100 }, { width: 300, height: 200 }));
});

test('150000-page desktop navigation accepts the final page and rejects invalid input', () => {
  assert.equal(pageNumberToIndex('150000', 150000), 149999);
  assert.equal(pageNumberToIndex('1', 150000), 0);
  assert.equal(pageNumberToIndex('0', 150000), null);
  assert.equal(pageNumberToIndex('150001', 150000), null);
  assert.equal(pageNumberToIndex('12.5', 150000), null);
});

test('image placement resize keeps the opposite corner fixed for all four handles', () => {
  const source = { x: 20, y: 30, width: 80, height: 60 };
  assert.deepEqual(resizeImageRect(source, 'nw', { x: -10, y: -5 }, { width: 200, height: 160 }), { x: 10, y: 25, width: 90, height: 65 });
  assert.deepEqual(resizeImageRect(source, 'ne', { x: 10, y: -5 }, { width: 200, height: 160 }), { x: 20, y: 25, width: 90, height: 65 });
  assert.deepEqual(resizeImageRect(source, 'sw', { x: -10, y: 5 }, { width: 200, height: 160 }), { x: 10, y: 30, width: 90, height: 65 });
  assert.deepEqual(resizeImageRect(source, 'se', { x: 10, y: 5 }, { width: 200, height: 160 }), { x: 20, y: 30, width: 90, height: 65 });
});

test('image placement resize clamps to page bounds and preserves minimum dimensions', () => {
  const source = { x: 20, y: 30, width: 80, height: 60 };
  assert.deepEqual(resizeImageRect(source, 'se', { x: 500, y: 500 }, { width: 120, height: 100 }), { x: 20, y: 30, width: 100, height: 70 });
  assert.deepEqual(resizeImageRect(source, 'nw', { x: 500, y: 500 }, { width: 120, height: 100 }), { x: 92, y: 82, width: 8, height: 8 });
  assert.throws(() => resizeImageRect(source, 'se', { x: Number.NaN, y: 0 }, { width: 120, height: 100 }));
  assert.throws(() => resizeImageRect(source, 'se', { x: 0, y: 0 }, { width: 120, height: 100 }, 0));
});


test('OCR word boxes reject malformed coordinates and preserve valid multilingual text', () => {
  assert.deepEqual(normalizeOcrWordBox({text:'  Valve  ',bbox:{x0:10,y0:20,x1:50,y1:60}},100,200),
    {text:'Valve',x0:0.1,y0:0.1,x1:0.5,y1:0.3});
  assert.deepEqual(normalizeOcrWordBox({text:'ગુજરાતી',bbox:{x0:-5,y0:20,x1:110,y1:120}},100,100),
    {text:'ગુજરાતી',x0:0,y0:0.2,x1:1,y1:1});
  for(const bbox of [{x0:NaN,y0:0,x1:5,y1:10},{x0:10,y0:0,x1:5,y1:10},{x0:101,y0:0,x1:110,y1:10},{x0:0,y0:0,x1:Infinity,y1:10},{x0:'0',y0:0,x1:5,y1:10}]){
    assert.equal(normalizeOcrWordBox({text:'word',bbox},100,100),null);
  }
  assert.equal(normalizeOcrWordBox({text:'',bbox:{x0:0,y0:0,x1:5,y1:10}},100,100),null);
  assert.equal(normalizeOcrWordBox({text:'word',bbox:{x0:0,y0:0,x1:5,y1:10}},0,100),null);
});

test('edited OCR source words are excluded without dropping nearby or unrelated search text',()=>{
  const word={x:.1,y:.2,w:.1,h:.05};
  const edit={page:1,coverOriginal:true,ocrRebuilt:true,sourceRect:{x0:.08,y0:.19,x1:.3,y1:.26}};
  assert.equal(ocrWordCoveredByEdit(word,[edit],1),true);
  assert.equal(ocrWordCoveredByEdit(word,[{...edit,ocrRebuilt:false,sourceHitId:'ocr-line-1-0'}],1),true);
  assert.equal(ocrWordCoveredByEdit(word,[edit],2),false);
  assert.equal(ocrWordCoveredByEdit(word,[{...edit,coverOriginal:false}],1),false);
  assert.equal(ocrWordCoveredByEdit(word,[{...edit,ocrRebuilt:false,sourceHitId:'native-1-0'}],1),false);
  assert.equal(ocrWordCoveredByEdit({...word,y:.28},[edit],1),false);
  assert.equal(ocrWordCoveredByEdit(word,[{...edit,sourceRect:{x0:.15,y0:.225,x1:.16,y1:.23}}],1),false);
  assert.equal(ocrWordCoveredByEdit(word,[{...edit,sourceRect:{...edit.sourceRect,x1:NaN}}],1),false);
});
