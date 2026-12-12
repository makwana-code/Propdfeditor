import test from 'node:test';
import assert from 'node:assert/strict';
import { pageNumberToIndex, pdfRectToScreenRect, screenPointToPdfPoint, screenRectToPdfRect } from './desktopGeometry.ts';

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
