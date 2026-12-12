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

export function pageNumberToIndex(value: string | number, pageCount: number): number | null {
  if (!Number.isSafeInteger(pageCount) || pageCount < 1) return null;
  const pageNumber = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > pageCount) return null;
  return pageNumber - 1;
}
