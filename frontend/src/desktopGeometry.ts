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


// OCR geometry is untrusted recognizer output. Reject non-finite, inverted,
// or wholly off-page word boxes before they can reach PDF editing operations.
export function normalizeOcrWordBox(word: {text?:unknown;bbox?:{x0?:unknown;y0?:unknown;x1?:unknown;y1?:unknown}} | null | undefined, width: number, height: number) {
  if (!word || typeof word.text !== 'string' || !word.text.trim() || !word.bbox ||
      !Number.isFinite(width) || !Number.isFinite(height) || width<=0 || height<=0) return null;
  const {x0,y0,x1,y1}=word.bbox;
  if (typeof x0!=='number' || typeof y0!=='number' || typeof x1!=='number' || typeof y1!=='number' ||
      ![x0,y0,x1,y1].every(Number.isFinite) || x1<=x0 || y1<=y0) return null;
  const clamp=(value:number)=>Math.max(0,Math.min(1,value));
  const normalized={text:word.text.trim(),x0:clamp(x0/width),y0:clamp(y0/height),x1:clamp(x1/width),y1:clamp(y1/height)};
  return normalized.x1>normalized.x0 && normalized.y1>normalized.y0 ? normalized : null;
}

/** Suppress obsolete invisible OCR words only at an edited OCR source region.
 * Unrelated text edits and other pages must not lose their OCR search layer.
 */
export function ocrWordCoveredByEdit(
  word: {x:number;y:number;w:number;h:number},
  edits: ReadonlyArray<{page:number;coverOriginal?:boolean;ocrRebuilt?:boolean;sourceHitId?:string;sourceRect?:{x0:number;y0:number;x1:number;y1:number}}>,
  page: number
): boolean {
  if (![word.x,word.y,word.w,word.h].every(Number.isFinite)||word.w<=0||word.h<=0) return false;
  const cx=word.x+word.w/2,cy=word.y+word.h/2;
  return edits.some(edit=>{
    const rect=edit.sourceRect;
    if(edit.page!==page||!edit.coverOriginal||!(edit.ocrRebuilt||edit.sourceHitId?.startsWith('ocr-'))||!rect||
       ![rect.x0,rect.y0,rect.x1,rect.y1].every(Number.isFinite)||rect.x1<=rect.x0||rect.y1<=rect.y0) return false;
    if(cx<rect.x0||cx>rect.x1||cy<rect.y0||cy>rect.y1)return false;
    const overlapX=Math.max(0,Math.min(word.x+word.w,rect.x1)-Math.max(word.x,rect.x0));
    const overlapY=Math.max(0,Math.min(word.y+word.h,rect.y1)-Math.max(word.y,rect.y0));
    return overlapX*overlapY>=word.w*word.h*0.5;
  });
}
