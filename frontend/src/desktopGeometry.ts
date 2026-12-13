export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };

function assertSize(size: Size, label: string): void {
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width <= 0 || size.height <= 0) {
    throw new Error(label + " dimensions must be finite and positive.");
  }
}

export function screenPointToPdfPoint(point: Point, viewport: Size, page: Size): Point {
  assertSize(viewport, "Viewport");
  assertSize(page, "PDF page");
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error("Screen point must be finite.");
  const x = Math.max(0, Math.min(viewport.width, point.x));
  const y = Math.max(0, Math.min(viewport.height, point.y));
  return {
    x: x / viewport.width * page.width,
    y: page.height - y / viewport.height * page.height
  };
}

export function screenRectToPdfRect(rect: Rect, viewport: Size, page: Size): Rect {
  assertSize(viewport, "Viewport");
  assertSize(page, "PDF page");
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) {
    throw new Error("Screen rectangle must have finite coordinates and positive dimensions.");
  }
  const left = Math.max(0, Math.min(viewport.width, rect.x));
  const top = Math.max(0, Math.min(viewport.height, rect.y));
  const right = Math.max(0, Math.min(viewport.width, rect.x + rect.width));
  const bottom = Math.max(0, Math.min(viewport.height, rect.y + rect.height));
  if (right <= left || bottom <= top) throw new Error("Screen rectangle is outside the PDF page.");
  return {
    x: left / viewport.width * page.width,
    y: page.height - bottom / viewport.height * page.height,
    width: (right - left) / viewport.width * page.width,
    height: (bottom - top) / viewport.height * page.height
  };
}

export function pdfRectToScreenRect(rect: Rect, page: Size, viewport: Size): Rect {
  assertSize(page, "PDF page");
  assertSize(viewport, "Viewport");
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) {
    throw new Error("PDF rectangle must have finite coordinates and positive dimensions.");
  }
  return {
    x: rect.x / page.width * viewport.width,
    y: (page.height - rect.y - rect.height) / page.height * viewport.height,
    width: rect.width / page.width * viewport.width,
    height: rect.height / page.height * viewport.height
  };
}

export type ImageResizeCorner = 'nw' | 'ne' | 'sw' | 'se';

/** Resize a screen-space image placement while keeping the opposite corner fixed. */
export function resizeImageRect(
  rect: Rect,
  corner: ImageResizeCorner,
  delta: Point,
  bounds: Size,
  minimumSize = 8
): Rect {
  assertSize(bounds, "Resize bounds");
  if (![rect.x, rect.y, rect.width, rect.height, delta.x, delta.y, minimumSize].every(Number.isFinite) ||
      rect.width <= 0 || rect.height <= 0 || minimumSize <= 0) {
    throw new Error("Image resize geometry must contain finite positive dimensions.");
  }
  const minWidth = Math.min(minimumSize, bounds.width);
  const minHeight = Math.min(minimumSize, bounds.height);
  const left0 = Math.max(0, Math.min(bounds.width - minWidth, rect.x));
  const top0 = Math.max(0, Math.min(bounds.height - minHeight, rect.y));
  const right0 = Math.max(left0 + minWidth, Math.min(bounds.width, rect.x + rect.width));
  const bottom0 = Math.max(top0 + minHeight, Math.min(bounds.height, rect.y + rect.height));
  let left = left0, top = top0, right = right0, bottom = bottom0;
  if (corner.includes('w')) left = Math.max(0, Math.min(right - minWidth, left0 + delta.x));
  else right = Math.max(left + minWidth, Math.min(bounds.width, right0 + delta.x));
  if (corner.includes('n')) top = Math.max(0, Math.min(bottom - minHeight, top0 + delta.y));
  else bottom = Math.max(top + minHeight, Math.min(bounds.height, bottom0 + delta.y));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function pageNumberToIndex(value: string | number, pageCount: number): number | null {
  if (!Number.isSafeInteger(pageCount) || pageCount < 1) return null;
  const pageNumber = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > pageCount) return null;
  return pageNumber - 1;
}
