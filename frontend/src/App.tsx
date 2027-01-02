import {removeSelectedText} from './permanentDelete';
import CleanMarks from './CleanMarks';
import InlineObjects from './InlineObjects';
import {editObject,verifyObjectPixels,verifyObjectLayout,type ObjectHit,type ObjectOperation,type Rect} from './objectEditing';
import {unsignedCopy} from './markRemoval';
import {visiblePages} from './visiblePages';
import {askStudio,selectPages,pageGroups} from './studioDialog';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { pageNumberToIndex, resizeImageRect, screenPointToPdfPoint, screenRectToPdfRect, normalizeOcrWordBox, ocrWordCoveredByEdit } from './desktopGeometry';
import * as pdfjs from 'pdfjs-dist';
import { createNativeOcrWorker } from './nativeOcrWorker';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PDFDocument, StandardFonts, PDFDict, PDFName, PDFString, PDFHexString, PDFOperator, PDFOperatorNames, rgb, degrees, PDFTextField, PDFCheckBox, PDFDropdown, PDFRadioGroup, PDFOptionList } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import {insertionIndex,shiftPage,shiftItem,shiftRecord} from './page-insertion.mjs';
import {DEFAULT_PREFS,readPrefs,writePrefs,normalizePrefs} from './studio-preferences.mjs';
import type {StudioPrefs} from './studio-preferences.mjs';
import {groupNativeHits,canNudge,safeMaskRect} from './text-layout.mjs';

import { createClient } from '@supabase/supabase-js';
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const supabase = !window.proPdfDesktop && supabaseUrl && supabaseKey ? createClient(supabaseUrl, supabaseKey) : null;

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const ERASER_CURSOR = 'url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 237 195%22 width=%2232%22 height=%2226%22%3E%3Cpath d=%22M85 95 55 125Q40 140 53 156L75 178Q84 187 98 186L119 184Q129 182 138 172L216 95Q223 88 216 80L164 28Q156 20 148 28Z%22 fill=%22%23cfd8dc%22 stroke=%22%23050505%22 stroke-width=%228%22 stroke-linejoin=%22round%22/%3E%3Cpath d=%22M85 95 156 27 217 89 147 158Z%22 fill=%22%232196ed%22 stroke=%22%23050505%22 stroke-width=%228%22 stroke-linejoin=%22round%22/%3E%3Cpath d=%22m85 95 62 63%22 fill=%22none%22 stroke=%22%23050505%22 stroke-width=%228%22 stroke-linecap=%22round%22/%3E%3C/svg%3E") 16 13, crosshair';
const WHITEOUT_CURSOR = 'url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 48 48%22 width=%2248%22 height=%2248%22%3E%3Cpath d=%22M24 16V32 M16 24H32%22 fill=%22none%22 stroke=%22%23424242%22 stroke-width=%221.6%22 stroke-linecap=%22round%22/%3E%3C/svg%3E") 24 24, crosshair';

// Product upload targets. Browser memory and PDF complexity still affect practical limits.
const MAX_PDF_FILE_BYTES = 1024 * 1024 * 1024;
const MAX_PDF_PAGES = 5000;
// Common Microsoft Word / Office font families. The exact list also depends on
// fonts installed in Windows and the Office version on the user's computer.
const FONT_FAMILIES = [
  'Arial','Arial Black','Arial Narrow','Arial Rounded MT Bold','Bahnschrift','Baskerville Old Face',
  'Bauhaus 93','Bell MT','Berlin Sans FB','Berlin Sans FB Demi','Bernard MT Condensed','Blackadder ITC',
  'Bodoni MT','Bodoni MT Black','Bodoni MT Condensed','Book Antiqua','Bookman Old Style','Bookshelf Symbol 7',
  'Bradley Hand ITC','Britannic Bold','Broadway','Brush Script MT','Calibri','Calibri Light','Calibri Body',
  'Californian FB','Calisto MT','Cambria','Cambria Math','Candara','Candara Light','Cascadia Code',
  'Cascadia Mono','Castellar','Centaur','Century','Century Gothic','Century Schoolbook','Chiller',
  'Colonna MT','Comic Sans MS','Consolas','Constantia','Cooper Black','Copperplate Gothic Bold',
  'Copperplate Gothic Light','Corbel','Corbel Light','Courier New','Curlz MT','Dubai','Dubai Light',
  'Dubai Medium','Ebrima','Edwardian Script ITC','Elephant','Engravers MT','Eras Bold ITC',
  'Eras Demi ITC','Eras Light ITC','Eras Medium ITC','Felix Titling','Footlight MT Light',
  'Forte','Franklin Gothic Book','Franklin Gothic Demi','Franklin Gothic Heavy','Franklin Gothic Medium',
  'Freestyle Script','French Script MT','Gabriola','Gadugi','Garamond','Georgia','Gigi','Gill Sans MT',
  'Gill Sans MT Condensed','Gill Sans MT Ext Condensed Bold','Gill Sans Ultra Bold','Gloucester MT Extra Condensed',
  'Goudy Old Style','Goudy Stout','Haettenschweiler','Harlow Solid Italic','Harrington','High Tower Text',
  'Imprint MT Shadow','Informal Roman','Ink Free','Javanese Text','Jokerman','Juice ITC','Kristen ITC',
  'Kunstler Script','Leelawadee UI','Leelawadee UI Semilight','Lucida Bright','Lucida Calligraphy',
  'Lucida Console','Lucida Fax','Lucida Handwriting','Lucida Sans','Lucida Sans Typewriter',
  'Lucida Sans Unicode','Magneto','Maiandra GD','Malgun Gothic','Matura MT Script Capitals',
  'Microsoft Himalaya','Microsoft JhengHei','Microsoft New Tai Lue','Microsoft PhagsPa',
  'Microsoft Sans Serif','Microsoft Tai Le','Microsoft YaHei','Microsoft Yi Baiti','MingLiU',
  'Mistral','Modern No. 20','Mongolian Baiti','Monotype Corsiva','MS Gothic','MS Mincho',
  'MS Outlook','MS PGothic','MS PMincho','MV Boli','Myanmar Text','Niagara Engraved','Niagara Solid',
  'Nirmala UI','OCR A Extended','Old English Text MT','Onyx','Palatino Linotype','Papyrus',
  'Parchment','Perpetua','Perpetua Titling MT','Playbill','Poor Richard','Pristina','Rage Italic',
  'Ravie','Rockwell','Rockwell Condensed','Rockwell Extra Bold',' sans-serif','Script MT Bold',
  'Segoe MDL2 Assets','Segoe Print','Segoe Script','Segoe UI','Segoe UI Black','Segoe UI Emoji',
  'Segoe UI Historic','Segoe UI Light','Segoe UI Semibold','Segoe UI Symbol','Showcard Gothic',
  'SimHei','SimSun','Sitka Banner','Sitka Display','Sitka Heading','Sitka Small','Snap ITC',
  'Stencil','Sylfaen','Symbol','Tahoma','Tempus Sans ITC','Times New Roman','Trebuchet MS',
  'Tw Cen MT','Tw Cen MT Condensed','Tw Cen MT Condensed Extra Bold','Verdana','Viner Hand ITC',
  'Vivaldi','Vladimir Script','Wide Latin','Wingdings','Wingdings 2','Wingdings 3','Yu Gothic',
  'Aptos','Aptos Display','Aptos Narrow','Aptos Mono','Aptos Serif','Aptos Black',
  'Franklin Gothic','Garamond','Palatino','Courier New'
].filter((family,index,list)=>family.trim() && list.indexOf(family)===index).map(family=>family.trim()).sort((a,b)=>a.localeCompare(b));
const PDF_FONT: Record<string, string> = {
  'Times New Roman': StandardFonts.TimesRoman, Cambria: StandardFonts.TimesRoman,
  Georgia: StandardFonts.TimesRoman, Garamond: StandardFonts.TimesRoman,
  'Book Antiqua': StandardFonts.TimesRoman, 'Courier New': StandardFonts.Courier
};
type PdfDocument = { file: File; bytes: ArrayBuffer; pages: number };
type TextStyle = { id: string; label: string; font: string; size: number; color: string; bold: boolean; italic: boolean; underline: boolean; align: 'left' | 'center' | 'right' };
const TEXT_STYLES: TextStyle[] = [
  {
    "id": "title",
    "label": "Title",
    "font": "Aptos Display",
    "size": 30,
    "color": "#17365D",
    "bold": true,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "subtitle",
    "label": "Subtitle",
    "font": "Aptos",
    "size": 20,
    "color": "#4472C4",
    "bold": false,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "heading1",
    "label": "Heading 1",
    "font": "Arial",
    "size": 24,
    "color": "#1F4E78",
    "bold": true,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "heading2",
    "label": "Heading 2",
    "font": "Arial",
    "size": 20,
    "color": "#2F5597",
    "bold": true,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "heading3",
    "label": "Heading 3",
    "font": "Calibri",
    "size": 16,
    "color": "#4472C4",
    "bold": true,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "heading4",
    "label": "Heading 4",
    "font": "Calibri",
    "size": 14,
    "color": "#5B9BD5",
    "bold": true,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "body",
    "label": "Body Text",
    "font": "Calibri",
    "size": 12,
    "color": "#222222",
    "bold": false,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "bodycompact",
    "label": "Compact Body",
    "font": "Arial",
    "size": 10,
    "color": "#333333",
    "bold": false,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "caption",
    "label": "Caption",
    "font": "Arial",
    "size": 9,
    "color": "#666666",
    "bold": false,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "quote",
    "label": "Quote",
    "font": "Georgia",
    "size": 14,
    "color": "#595959",
    "bold": false,
    "italic": true,
    "underline": false,
    "align": "left"
  },
  {
    "id": "pullquote",
    "label": "Pull Quote",
    "font": "Georgia",
    "size": 20,
    "color": "#7030A0",
    "bold": false,
    "italic": true,
    "underline": false,
    "align": "center"
  },
  {
    "id": "emphasis",
    "label": "Emphasis",
    "font": "Calibri",
    "size": 12,
    "color": "#C00000",
    "bold": true,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "strong",
    "label": "Strong",
    "font": "Arial",
    "size": 12,
    "color": "#1F1F1F",
    "bold": true,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "subtle",
    "label": "Subtle",
    "font": "Calibri Light",
    "size": 11,
    "color": "#7F7F7F",
    "bold": false,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "highlight",
    "label": "Highlight",
    "font": "Arial",
    "size": 12,
    "color": "#BF9000",
    "bold": true,
    "italic": false,
    "underline": true,
    "align": "left"
  },
  {
    "id": "bluecallout",
    "label": "Blue Callout",
    "font": "Aptos",
    "size": 14,
    "color": "#1F4E79",
    "bold": true,
    "italic": false,
    "underline": false,
    "align": "center"
  },
  {
    "id": "success",
    "label": "Success",
    "font": "Arial",
    "size": 12,
    "color": "#548235",
    "bold": true,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "warning",
    "label": "Warning",
    "font": "Arial",
    "size": 12,
    "color": "#C65911",
    "bold": true,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "legal",
    "label": "Legal / Formal",
    "font": "Times New Roman",
    "size": 11,
    "color": "#222222",
    "bold": false,
    "italic": false,
    "underline": false,
    "align": "left"
  },
  {
    "id": "mono",
    "label": "Code / Monospace",
    "font": "Courier New",
    "size": 11,
    "color": "#375623",
    "bold": false,
    "italic": false,
    "underline": false,
    "align": "left"
  }
] as const;
const PDF_FONT_STYLE: Record<string, { regular: string; bold: string; italic: string; boldItalic: string }> = {
  serif: { regular: StandardFonts.TimesRoman, bold: StandardFonts.TimesRomanBold, italic: StandardFonts.TimesRomanItalic, boldItalic: StandardFonts.TimesRomanBoldItalic },
  sans: { regular: StandardFonts.Helvetica, bold: StandardFonts.HelveticaBold, italic: StandardFonts.HelveticaOblique, boldItalic: StandardFonts.HelveticaBoldOblique },
  mono: { regular: StandardFonts.Courier, bold: StandardFonts.CourierBold, italic: StandardFonts.CourierOblique, boldItalic: StandardFonts.CourierBoldOblique }
};
function readPdfFontMetadata(pdfPage: any, item: any, styles: any) {
  let embeddedFont: any = null;
  try {
    // getTextContent resolves the page's font dependencies before returning.
    // commonObjs contains the decoded PDF.js Font, not just the CSS font name.
    embeddedFont = pdfPage?.commonObjs?.get?.(item.fontName) || null;
  } catch {
    embeddedFont = null;
  }
  const style = styles?.[item.fontName] || {};
  const fontDescriptor = embeddedFont?.fontDescriptor || embeddedFont?.descriptor || {};
  const fontProperties = embeddedFont?.properties || {};
  const names = [
    embeddedFont?.name, embeddedFont?.loadedName, embeddedFont?.fallbackName,
    embeddedFont?.fontName, embeddedFont?.familyName, style.fontFamily, item.fontName
  ].filter(value => value !== undefined && value !== null && String(value).trim());
  // Prefer the real face name, but retain every PDF.js name as a style signal.
  const rawName = String(names[0] || '').replace(/^[A-Z]{6,8}\\+/, '').trim();
  const family = String(embeddedFont?.fontFamily || style.fontFamily || '').trim();
  const descriptor = [
    ...names, family, style.fontWeight, style.fontStyle, embeddedFont?.fontWeight,
    embeddedFont?.weight, fontDescriptor?.fontName, fontDescriptor?.fontWeight,
    fontProperties?.fontName, fontProperties?.fontWeight
  ].filter(value => value !== undefined && value !== null).join(' ');
  const numericWeights = [
    style.fontWeight, embeddedFont?.fontWeight, embeddedFont?.weight,
    fontDescriptor?.fontWeight, fontProperties?.fontWeight
  ].map(value => Number(value)).filter(value => Number.isFinite(value));
  // PDF FontDescriptor flag bit 18 (262144) is ForceBold. Some producers
  // preserve this bit even when the subset font's PostScript name says Regular.
  const flagValues = [
    embeddedFont?.flags, embeddedFont?.fontFlags, fontDescriptor?.flags,
    fontProperties?.flags
  ].map(value => Number(value)).filter(value => Number.isFinite(value));
  const forceBold = flagValues.some(flags => (flags & 262144) !== 0);
  const truthyStyle = (...values: any[]) => values.some(value =>
    value === true || value === 1 || (typeof value === 'string' && /^(true|bold|black|yes)$/i.test(value.trim()))
  );
  const bold = forceBold ||
    truthyStyle(embeddedFont?.bold, embeddedFont?.black, embeddedFont?.isBold,
      style.bold, style.black, style.isBold, fontDescriptor?.bold, fontProperties?.bold) ||
    numericWeights.some(weight => weight >= 600) ||
    /bold|black|heavy|demi|semibold|extrabold|ultrabold|mediumitalic|mediummt|bdmt|bd\\b|\\bblackmt/i.test(descriptor);
  const italic = truthyStyle(embeddedFont?.italic, embeddedFont?.isItalic,
    style.italic, style.isItalic, fontDescriptor?.italic, fontProperties?.italic) ||
    flagValues.some(flags => (flags & 64) !== 0) || /italic|oblique/i.test(descriptor);
  return {
    fontName: rawName,
    fontFamily: family,
    bold,
    italic,
    underline: truthyStyle(embeddedFont?.underline, style.underline) || /underline/i.test(descriptor)
  };
}

function fontStyleFor(annotation: TextAnnotation) {
  const family = annotation.font.toLowerCase();
  const kind = family.includes('courier') || family.includes('consolas') ? 'mono' : ['times','cambria','georgia','garamond','antiqua','palatino','bookman'].some(v => family.includes(v)) ? 'serif' : 'sans';
  const style = PDF_FONT_STYLE[kind];
  return annotation.bold && annotation.italic ? style.boldItalic : annotation.bold ? style.bold : annotation.italic ? style.italic : style.regular;
};

type TextAnnotation = { nativeEditOrigin?:{x:number;y:number;w:number;h:number}; sourceBaselineOffset?:number; sourceMaskPatches?:Array<{x0:number;y0:number;x1:number;y1:number;image:string}>; opacity?: number; strikeout?: boolean; lineSpacing?: number; id: string; page: number; sourceFontName?: string; sourceFontFamily?: string; sourceFontSize?: number; formatChanged?: boolean; ocrRebuilt?: boolean; deletedOriginal?: boolean; kind?: 'whiteout'|'image'; imageData?: string; text: string; x: number; y: number; w: number; h: number; maskColor?: string; font: string; size: number; color: string; styleId?: string; bold?: boolean; italic?: boolean; underline?: boolean; align?: 'left'|'center'|'right'; coverOriginal?: boolean; sourceHitId?: string; originalText?: string; sourceRect?: {x0:number;y0:number;x1:number;y1:number}; sourceRects?: Array<{x0:number;y0:number;x1:number;y1:number}> };
type PdfTextHit = { baseline?:number; id: string; page: number; text: string; x: number; y: number; w: number; h: number; sourceRects?: Array<{x0:number;y0:number;x1:number;y1:number}>; fontSize: number; fontName?: string; fontFamily?: string; bold?: boolean; italic?: boolean; underline?: boolean; align?: 'left'|'center'|'right'; color?: string; cleanBackground?: boolean };
type PdfComment = { id: string; page: number; x: number; y: number; boxX?: number; boxY?: number; text: string; boxColor?: string; textColor?: string; fontSize?: number; fontFamily?: string; bold?: boolean; italic?: boolean };
type OcrWord = { text: string; x: number; y: number; w: number; h: number; cleanBackground?: boolean; lineKey?: number };

// OCR returns individual word boxes. Group nearby words into line-sized
// targets so a phrase or complete line can be replaced in one editing action.
// Prefer original text from the layer which actually matched. When search
// tokens span both layers, retain both sources rather than hiding OCR hits.
function chooseMixedSearchSource(nativeText:string,ocrText:string,tokens:string[],normalize:(value:string)=>string):string{
  const native=normalize(nativeText),ocr=normalize(ocrText);
  if(tokens.every(token=>native.includes(token)))return nativeText;
  if(tokens.every(token=>ocr.includes(token)))return ocrText;
  const nativeMatches=tokens.some(token=>native.includes(token));
  const ocrMatches=tokens.some(token=>ocr.includes(token));
  if(nativeMatches&&ocrMatches)return [nativeText,ocrText].filter(Boolean).join('\n');
  return nativeMatches?nativeText:ocrMatches?ocrText:nativeText||ocrText;
}
function parseFullOcrRange(value:string,pageCount:number):{first:number;last:number;partial:boolean}{
  if(!Number.isSafeInteger(pageCount)||pageCount<1)throw Error('No PDF pages available.');
  const text=value.trim();
  if(!text)return {first:1,last:pageCount,partial:false};
  const match=/^(\d+)(?:\s*-\s*(\d+))?$/.exec(text);
  if(!match)throw Error('Enter a page number or range such as 2-10, or leave blank for all pages.');
  const first=Number(match[1]),last=Number(match[2]||match[1]);
  if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<1||last<first||last>pageCount)throw Error('OCR page range must be between 1 and '+pageCount+'.');
  if(last-first+1>50)throw Error('Choose up to 50 pages per selected OCR batch, or leave blank for all pages.');
  return {first,last,partial:true};
}
function groupOcrWordsToLines(words: OcrWord[]): OcrWord[] {
  const sorted = [...words].filter(word => word.text.trim()).sort((a,b) => {
    const ay=a.y+a.h/2, by=b.y+b.h/2;
    return Math.abs(ay-by) > Math.max(a.h,b.h)*0.45 ? ay-by : a.x-b.x;
  });
  const lines: Array<{words:OcrWord[];centerY:number;height:number;lineKey?:number}> = [];
  for (const word of sorted) {
    const centerY=word.y+word.h/2;
    let best: typeof lines[number] | undefined;
    let bestDistance=Infinity;
    for (const line of lines) {
      // Never merge independent lines detected in different blocks/columns.
      if(line.lineKey!==word.lineKey)continue;
      if(word.lineKey!==undefined){best=line;break;}
      const distance=Math.abs(centerY-line.centerY);
      if (distance <= Math.max(word.h,line.height)*0.48 && distance < bestDistance) {
        best=line; bestDistance=distance;
      }
    }
    if (!best) lines.push({words:[word],centerY,height:word.h,lineKey:word.lineKey});
    else {
      best.words.push(word);
      best.centerY=best.words.reduce((sum,item)=>sum+item.y+item.h/2,0)/best.words.length;
      best.height=Math.max(best.height,word.h);
    }
  }
  const output: OcrWord[]=[];
  lines.sort((a,b)=>a.centerY-b.centerY);
  for (const line of lines) {
    const ordered=line.words.sort((a,b)=>a.x-b.x);
    let segment: OcrWord[]=[];
    const flush=()=>{
      if(!segment.length)return;
      const x=Math.min(...segment.map(word=>word.x));
      const y=Math.min(...segment.map(word=>word.y));
      const right=Math.max(...segment.map(word=>word.x+word.w));
      const bottom=Math.max(...segment.map(word=>word.y+word.h));
      output.push({text:segment.map(word=>word.text.trim()).filter(Boolean).join(' '),x,y,w:right-x,h:bottom-y,cleanBackground:segment.every(word=>word.cleanBackground!==false)});
      segment=[];
    };
    for(const word of ordered){
      const previous=segment[segment.length-1];
      if(previous && word.x-(previous.x+previous.w)>Math.max(word.h,previous.h)*4.5) flush();
      segment.push(word);
    }
    flush();
  }
  return output.sort((a,b)=>a.y-b.y || a.x-b.x);
}
type DrawStroke = { opacity?: number; straight?: boolean; id: string; page: number; color: string; width: number; points: Array<{x:number;y:number}> };
type EditorSnapshot = { annotations: TextAnnotation[]; comments: PdfComment[]; strokes: DrawStroke[] };
type EditorHistoryItem = { id: string; label: string; createdAt: number; snapshot: EditorSnapshot };
type ResizeSession = { id: string; edge: string; startX: number; startY: number; start: TextAnnotation; pageWidth: number; pageHeight: number };


type OfflineJournalRecord = { key: string; updatedAt: number; snapshot: EditorSnapshot };
const OFFLINE_JOURNAL_DB = 'propdf-offline-journal-v1';

function openOfflineJournalDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(OFFLINE_JOURNAL_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('journals')) db.createObjectStore('journals', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local autosave storage.'));
  });
}

async function readOfflineJournal(key: string): Promise<EditorSnapshot | null> {
  const db = await openOfflineJournalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('journals', 'readonly');
    const request = tx.objectStore('journals').get(key);
    let snapshot: EditorSnapshot | null = null;
    request.onsuccess = () => {
      const record = request.result as OfflineJournalRecord | undefined;
      snapshot = record?.snapshot || null;
    };
    request.onerror = () => reject(request.error || new Error('Could not read local autosave.'));
    tx.oncomplete = () => { db.close(); resolve(snapshot); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error('Could not read local autosave.')); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error('Local autosave read was interrupted.')); };
  });
}

async function writeOfflineJournal(key: string, snapshot: EditorSnapshot): Promise<void> {
  const db = await openOfflineJournalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('journals', 'readwrite');
    tx.objectStore('journals').put({ key, updatedAt: Date.now(), snapshot } satisfies OfflineJournalRecord);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error('Could not write local autosave.')); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error('Local autosave write was interrupted.')); };
  });
}

async function deleteOfflineJournal(key: string): Promise<void> {
  const db = await openOfflineJournalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('journals', 'readwrite');
    tx.objectStore('journals').delete(key);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error || new Error('Could not clear local autosave.')); };
    tx.onabort = () => { db.close(); reject(tx.error || new Error('Clearing local autosave was interrupted.')); };
  });
}



function officeXmlEscape(value: string) {
  return value.replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char] as string))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}
function makeOfficeZip(files: Array<{name:string;content:string|Uint8Array}>) {
  const encoder = new TextEncoder();
  const crc32 = (bytes: Uint8Array) => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit=0; bit<8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = typeof file.content==='string'?encoder.encode(file.content):file.content;
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0,0x04034b50,true); lv.setUint16(4,20,true); lv.setUint16(6,0x0800,true);
    lv.setUint16(8,0,true); lv.setUint16(10,0,true); lv.setUint16(12,0,true);
    lv.setUint32(14,crc,true); lv.setUint32(18,data.length,true); lv.setUint32(22,data.length,true);
    lv.setUint16(26,name.length,true); lv.setUint16(28,0,true);
    local.set(name,30); local.set(data,30+name.length);
    localParts.push(local);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0,0x02014b50,true); cv.setUint16(4,20,true); cv.setUint16(6,20,true);
    cv.setUint16(8,0x0800,true); cv.setUint16(10,0,true); cv.setUint16(12,0,true); cv.setUint16(14,0,true);
    cv.setUint32(16,crc,true); cv.setUint32(20,data.length,true); cv.setUint32(24,data.length,true);
    cv.setUint16(28,name.length,true); cv.setUint16(30,0,true); cv.setUint16(32,0,true);
    cv.setUint16(34,0,true); cv.setUint16(36,0,true); cv.setUint32(38,0,true); cv.setUint32(42,offset,true);
    central.set(name,46); centralParts.push(central);
    offset += local.length;
  }
  const centralSize = centralParts.reduce((sum,part)=>sum+part.length,0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0,0x06054b50,true); ev.setUint16(4,0,true); ev.setUint16(6,0,true);
  ev.setUint16(8,files.length,true); ev.setUint16(10,files.length,true);
  ev.setUint32(12,centralSize,true); ev.setUint32(16,offset,true); ev.setUint16(20,0,true);
  return new Blob([...localParts,...centralParts,end].map(part=>part.buffer.slice(part.byteOffset,part.byteOffset+part.byteLength) as ArrayBuffer),{type:'application/zip'});
}
function downloadOfficeFile(blob: Blob, filename: string) {
  const url=URL.createObjectURL(blob);
  const anchor=window.document.createElement('a');
  anchor.href=url; anchor.download=filename; anchor.style.display='none';
  window.document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function excelColumnName(index:number) {
  let name='';
  let value=index+1;
  while(value>0){const remainder=(value-1)%26;name=String.fromCharCode(65+remainder)+name;value=Math.floor((value-1)/26);}
  return name;
}
function createExcelBlob(pages: Array<{page:number;rows:string[][]}>) {
  const allRows:string[][]=[];
  pages.forEach((page,index)=>{
    if(index) allRows.push([]);
    page.rows.forEach(row=>allRows.push(row));
  });
  if(allRows.length>1048576) throw new Error('Excel worksheet exceeds 1,048,576 rows. Convert a smaller PDF.');
  const maxColumns=allRows.reduce((max,row)=>Math.max(max,row.length),1);
  if(maxColumns>16384) throw new Error('Excel worksheet exceeds 16,384 columns.');
  // Calculate column widths in the same pass as cell serialization rather
  // than rescanning every row for each column.
  const columnWidths=Array<number>(maxColumns).fill(12);
  const worksheetRows=allRows.map((row,rowIndex)=>{
    const cells=row.map((value,colIndex)=>{
      if(value.length>32767) throw new Error('Excel cell exceeds 32,767 characters. Convert to Word or split the source.');
      columnWidths[colIndex]=Math.max(columnWidths[colIndex],Math.min(42,value.length+2));
      const ref=excelColumnName(colIndex)+(rowIndex+1);
      return '<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+officeXmlEscape(value)+'</t></is></c>';
    }).join('');
    return '<row r="'+(rowIndex+1)+'">'+cells+'</row>';
  }).join('');
  const widths=columnWidths.map((width,index)=>{
    return '<col min="'+(index+1)+'" max="'+(index+1)+'" width="'+width+'" customWidth="1"/>';
  }).join('');
  return makeOfficeZip([
    {name:'[Content_Types].xml',content:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'},
    {name:'_rels/.rels',content:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'},
    {name:'xl/workbook.xml',content:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="PDF Data" sheetId="1" r:id="rId1"/></sheets></workbook>'},
    {name:'xl/_rels/workbook.xml.rels',content:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'},
    {name:'xl/worksheets/sheet1.xml',content:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>'+widths+'</cols><sheetData>'+worksheetRows+'</sheetData></worksheet>'}
  ]);
}
type WordExportBlock = {kind:'paragraph';text:string;fontSize?:number;indentPoints?:number} | {kind:'table';rows:string[][];columnWeights?:number[]};
type WordExportPage = {page:number;lines:string[];tableRows?:string[][];widthPoints?:number;heightPoints?:number;columnWeights?:number[];blocks?:WordExportBlock[];preserveSourceLayout?:boolean};

// Split consecutive aligned multi-column rows from standalone text. Avoid
// converting a heading, note or footer into a table cell merely because another
// region on the page contains a table. This is heuristic, not OCR/layout proof.
function buildWordExportBlocks(lines:Array<{cells:Array<{x:number;text:string;right:number}>;text:string;fontSize?:number}>, anchors:number[]):WordExportBlock[] {
  const blocks:WordExportBlock[]=[];
  const sorted=anchors.filter(Number.isFinite).sort((a,b)=>a-b);
  const columns=sorted.length;
  let right=columns?sorted[columns-1]+12:0;
  let left=Infinity;
  for(const line of lines)for(const cell of line.cells){if(Number.isFinite(cell.right))right=Math.max(right,cell.right);if(Number.isFinite(cell.x))left=Math.min(left,cell.x);}
  const weights=sorted.map((anchor,index)=>Math.max(12,(sorted[index+1]??right)-anchor));
  const pending:Array<{line:typeof lines[number];row:string[]}>= [];
  const paragraph=(line:typeof lines[number]):WordExportBlock=>({kind:'paragraph',text:line.text,fontSize:line.fontSize,indentPoints:Number.isFinite(left)&&line.cells.length?Math.max(0,line.cells[0].x-left):0});
  const flush=()=>{
    if(pending.length>=2)blocks.push({kind:'table',rows:pending.map(entry=>entry.row),columnWeights:weights});
    else if(pending.length)blocks.push(paragraph(pending[0].line));
    pending.length=0;
  };
  for(const line of lines){
    const row=Array<string>(columns).fill('');
    let valid=columns>=2&&columns<=63&&line.cells.length>=2;
    if(valid)for(const cell of line.cells){
      let best=-1,distance=Infinity;
      for(let index=0;index<columns;index++){
        const delta=Math.abs(cell.x-sorted[index]);
        if(delta<distance){best=index;distance=delta;}
      }
      if(best<0||distance>14){valid=false;break;}
      row[best]+=(row[best]?' ':'')+cell.text;
    }
    if(valid&&row.filter(Boolean).length>=2)pending.push({line,row});
    else {flush();blocks.push(paragraph(line));}
  }
  flush();
  return blocks;
}
// Native text extraction does not supply page geometry. Only promote explicit
// tab-delimited rows with consistent column counts; never infer tables from
// ordinary spaces or isolated pipe characters in prose.
function nativeDelimitedBlocks(lines:string[]):WordExportBlock[] {
  const blocks:WordExportBlock[]=[];
  let pending:string[][]=[];
  let originals:string[]=[];
  let columns=0;
  const flush=()=>{
    if(pending.length>=2) blocks.push({kind:'table',rows:pending});
    else for(const text of originals) blocks.push({kind:'paragraph',text});
    pending=[];originals=[];columns=0;
  };
  for(const line of lines){
    const cells=line.split('\t').map(value=>value.trim());
    const valid=cells.length>=2&&cells.length<=63&&cells.filter(Boolean).length>=2;
    if(!valid){flush();blocks.push({kind:'paragraph',text:line});continue;}
    if(columns&&columns!==cells.length)flush();
    columns=cells.length;pending.push(cells);originals.push(line);
  }
  flush();
  return blocks;
}
function createWordBlob(pages: WordExportPage[]) {
  const geometry=(page:WordExportPage)=>{
    const twips=(value:number|undefined,fallback:number)=>typeof value==='number'&&Number.isFinite(value)&&value>0?Math.max(1440,Math.min(31680,Math.round(value*20))):fallback;
    const width=twips(page.widthPoints,11906),height=twips(page.heightPoints,16838);
    const margin=Math.min(1134,Math.floor(Math.min(width,height)*0.1));
    return {width,height,margin,usable:width-2*margin};
  };
  const section=(page:WordExportPage,next:boolean)=>{
    const g=geometry(page);
    return '<w:sectPr>'+(next?'<w:type w:val="nextPage"/>':'')+'<w:pgSz w:w="'+g.width+'" w:h="'+g.height+'"'+(g.width>g.height?' w:orient="landscape"':'')+'/><w:pgMar w:top="'+g.margin+'" w:right="'+g.margin+'" w:bottom="'+g.margin+'" w:left="'+g.margin+'" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>';
  };
  const body=pages.map((page,index)=>{
    const heading=page.preserveSourceLayout?'':'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Page '+page.page+'</w:t></w:r></w:p>';
    const paragraph=(line:string,fontSize?:number,indentPoints?:number)=>{
      const size=typeof fontSize==='number'&&Number.isFinite(fontSize)?Math.round(Math.max(4,Math.min(96,fontSize))*2):0;
      const indent=typeof indentPoints==='number'&&Number.isFinite(indentPoints)?Math.round(Math.max(0,Math.min(geometry(page).usable/2,indentPoints*20))):0;
      const props=indent?'<w:pPr><w:ind w:left="'+indent+'"/></w:pPr>':'';
      const runProps=size?'<w:rPr><w:sz w:val="'+size+'"/><w:szCs w:val="'+size+'"/></w:rPr>':'';
      return '<w:p>'+props+'<w:r>'+runProps+'<w:t xml:space="preserve">'+officeXmlEscape(line)+'</w:t></w:r></w:p>';
    };
    const paragraphs=page.lines.length?page.lines.map(line=>paragraph(line)).join(''):paragraph('[No selectable text found on this page]');
    // Real editable tables; relative widths remain an approximation.
    const renderTable=(rows:string[][],columnWeights?:number[])=>{
      const columns=rows.reduce((max,row)=>Math.max(max,row.length),0);
      if(rows.length<2||columns<2||columns>63)return rows.map(row=>paragraph(row.join('  '))).join('');
      const tableWidth=geometry(page).usable;
      const weights=columnWeights?.length===columns && columnWeights.every(v=>Number.isFinite(v)&&v>0)?columnWeights:Array<number>(columns).fill(1);
      const weightSum=weights.reduce((sum,value)=>sum+value,0);
      const minimum=Math.min(240,Math.floor(tableWidth/columns));
      const remaining=tableWidth-minimum*columns;
      const widths=weights.map(weight=>minimum+Math.floor(remaining*weight/weightSum));
      widths[widths.length-1]+=tableWidth-widths.reduce((sum,value)=>sum+value,0);
      const grid=widths.map(width=>'<w:gridCol w:w="'+width+'"/>').join('');
      const border=['top','left','bottom','right','insideH','insideV'].map(edge=>'<w:'+edge+' w:val="single" w:sz="4" w:color="B0B0B0"/>').join('');
      const cells=rows.map(row=>'<w:tr>'+Array.from({length:columns},(_,col)=>'<w:tc><w:tcPr><w:tcW w:w="'+widths[col]+'" w:type="dxa"/></w:tcPr>'+paragraph(row[col]||'')+'</w:tc>').join('')+'</w:tr>').join('');
      return '<w:tbl><w:tblPr><w:tblW w:w="'+tableWidth+'" w:type="dxa"/><w:tblBorders>'+border+'</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>'+grid+'</w:tblGrid>'+cells+'</w:tbl>'+paragraph('');
    };
    const content=page.blocks?.length?page.blocks.map(block=>block.kind==='table'?renderTable(block.rows,block.columnWeights):paragraph(block.text,block.fontSize,block.indentPoints)).join(''):page.tableRows?renderTable(page.tableRows,page.columnWeights):paragraphs;
    return heading+content+(index<pages.length-1?'<w:p><w:pPr>'+section(page,true)+'</w:pPr></w:p>':'');
  }).join('');
  const documentXml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+section(pages[pages.length-1]||{page:1,lines:[]},false)+'</w:body></w:document>';
  return makeOfficeZip([
    {name:'[Content_Types].xml',content:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'},
    {name:'_rels/.rels',content:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'},
    {name:'word/document.xml',content:documentXml}
  ]);
}

type NativeDesktopDocument = { documentId: string; name: string; sizeBytes: number; modifiedMs: number; recoveredSession: boolean; canUndo: boolean; canRedo: boolean };

function rasterScale(width:number,height:number,requested:number){
  if(!Number.isFinite(width*height)||width<=0||height<=0)throw Error('Invalid PDF page dimensions.');
  return Math.min(requested,8192/Math.max(width,height),Math.sqrt(7900000/(width*height)));
}

// Recover a single selected page with the bundled PDF.js worker. Isolation
// validates the page index against both parsers before transferring any bytes.
async function readRaster(api:NonNullable<Window['proPdfDesktop']>,id:string,index:number,dpi?:number){
  try{
    const result=await api.renderPdfPage(id,index,dpi);
    if(result.metadata.page!==index)throw Error('Unexpected page returned.');
    return result;
  }catch(error){
    const reason=String(error);
    if(/changed|session|outside document|out.of.range|counts disagree|unexpected page/i.test(reason))throw error;
    const data=await api.previewPage(id,index);
    const task=pdfjs.getDocument({data:new Uint8Array(data),isEvalSupported:false});
    const canvas=document.createElement('canvas');
    try{
      const pdf=await task.promise;
      if(pdf.numPages!==1)throw Error('Could not isolate the requested page.');
      const pdfPage=await pdf.getPage(1);
      const base=pdfPage.getViewport({scale:1});
      const viewport=pdfPage.getViewport({scale:rasterScale(base.width,base.height,(dpi||96)/72)});
      canvas.width=Math.max(1,Math.floor(viewport.width));
      canvas.height=Math.max(1,Math.floor(viewport.height));
      const context=canvas.getContext('2d');
      if(!context)throw Error('Cannot allocate preview.');
      await pdfPage.render({canvasContext:context,viewport}).promise;
      const png=canvas.toDataURL('image/png');
      if(!png.startsWith('data:image/png'))throw Error('Preview unavailable.');
      return {data:png,metadata:{width:canvas.width,height:canvas.height,widthPoints:base.width,heightPoints:base.height,page:index,format:'png'}};
    }finally{
      canvas.width=canvas.height=0;
      await task.destroy().catch(()=>undefined);
    }
  }
}
function ppmToDataUrl(bytes: Uint8Array|string) {
  if(typeof bytes==='string')return bytes;
  let cursor = 0;
  const readToken = () => {
    while (cursor < bytes.length) {
      if (bytes[cursor] === 35) { while (cursor < bytes.length && bytes[cursor] !== 10) cursor++; }
      else if (bytes[cursor] <= 32) cursor++;
      else break;
    }
    const start = cursor;
    while (cursor < bytes.length && bytes[cursor] > 32) cursor++;
    return new TextDecoder().decode(bytes.subarray(start, cursor));
  };
  const magic = readToken(), width = Number(readToken()), height = Number(readToken()), max = Number(readToken());
  if (magic !== 'P6' || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > 8000000 || max !== 255) {
    throw new Error('Rendered page format or dimensions are not supported.');
  }
  if (cursor >= bytes.length || bytes[cursor] > 32) throw new Error('Rendered page header is invalid.');
  if (bytes[cursor] === 13 && bytes[cursor + 1] === 10) cursor += 2;
  else cursor += 1;
  const expected = width * height * 3;
  if (bytes.length - cursor !== expected) throw new Error('Rendered page data is incomplete.');
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not create the page preview.');
  const pixels = context.createImageData(width, height);
  for (let source = cursor, target = 0; target < pixels.data.length; source += 3, target += 4) {
    pixels.data[target] = bytes[source];
    pixels.data[target + 1] = bytes[source + 1];
    pixels.data[target + 2] = bytes[source + 2];
    pixels.data[target + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  return canvas.toDataURL('image/png');
}

type PreparedNativePdf = NativeDesktopDocument & { pageCount: number };
type LargeView = {
  file: NativeDesktopDocument; page: number; count: number; ready: boolean; locked: boolean;
  status: string; surface: React.ReactNode; controls: React.ReactNode; navigation: React.ReactNode;
  thumbnails: React.ReactNode; close: () => void; actions: Record<string, () => void>;
  changePage: (index:number) => void; chooseTools: (tab:StudioTab) => void;
  saved: (result:{pageCount:number;name:string;sizeBytes:number}) => void;
  editing: (active:boolean) => void; canUndo:boolean; canRedo:boolean;
};

function DesktopPdfWorkspace({ onBack, initial }: { onBack: () => void; initial: PreparedNativePdf | null }) {
  const api = window.proPdfDesktop!;
  const [editingPage,setEditingPage] = useState(false);
  const [pageDraft,setPageDraft] = useState<string|null>(null);
  const [retry,setRetry] = useState(0);
  const [advanced,setAdvanced] = useState(false);
  const [nativeTab,setNativeTab]=useState<StudioTab>('Edit');
  const [nativeDropSide,setNativeDropSide]=useState<'above'|'below'|null>(null);
  const [nativeProtect,setNativeProtect]=useState(false);
  const [nativeUserPassword,setNativeUserPassword]=useState('');
  const [nativeOwnerPassword,setNativeOwnerPassword]=useState('');
  const [nativePrint,setNativePrint]=useState(true);
  const [nativeCopy,setNativeCopy]=useState(true);
  const [nativeEdit,setNativeEdit]=useState(true);
  const [opened, setOpened] = useState<NativeDesktopDocument | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [continuousNative,setContinuousNative]=useState(false);
  const [adjacentNative,setAdjacentNative]=useState<{identity:string;pages:Array<{index:number;url:string;width:number;height:number}>}>({identity:'',pages:[]});
  const activeSurfaceRef=useRef<HTMLDivElement|null>(null);
  const [zoomDraft,setZoomDraft]=useState('100');
  const nativeScrollRef=useRef<HTMLElement|null>(null);
  useEffect(()=>{setZoomDraft(String(zoom));},[zoom]);
  useEffect(()=>{setPageDraft(null);},[page,pageCount]);
  function submitPage(value:string){
    const next=pageNumberToIndex(value,pageCount);
    setPageDraft(null);
    if(next!==null)setPage(next);
  }
  function commitNativeZoom(){
    const value=Number(zoomDraft.trim().replace(/%$/,''));
    if(!zoomDraft.trim()||!Number.isFinite(value)){setZoomDraft(String(zoom));return;}
    const clamped=Math.max(25,Math.min(200,Math.round(value)));
    setZoom(clamped);setZoomDraft(String(clamped));
  }
  const [preview, setPreview] = useState('');
  const [previewIdentity, setPreviewIdentity] = useState('');
  const [pageDimensions, setPageDimensions] = useState<{ width: number; height: number; widthPoints: number; heightPoints: number } | null>(null);
  const [imageDrag, setImageDrag] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [imageDragStart, setImageDragStart] = useState<{ x: number; y: number } | null>(null);
  const [imageResizeStart, setImageResizeStart] = useState<{ corner: 'nw' | 'ne' | 'sw' | 'se'; pointerX: number; pointerY: number; rect: { x: number; y: number; width: number; height: number } } | null>(null);
  const [freehandMode, setFreehandMode] = useState(false);
  const [freehandPoints, setFreehandPoints] = useState<Array<{x:number;y:number}>>([]);
  const freehandPointsRef = useRef<Array<{x:number;y:number}>>([]);
  const [extractedText, setExtractedText] = useState('');
  const [ocrLanguage, setOcrLanguage] = useState('eng');
  const [ocrRange,setOcrRange]=useState('1');
  const [ocrBatchActive,setOcrBatchActive]=useState(false);
  const ocrBatchCancelRef=useRef(false);
  const [ocrTextByPage, setOcrTextByPage] = useState<Record<number, string>>({});
  type OcrWordBox = {text:string;x0:number;y0:number;x1:number;y1:number};
  const [ocrBoxesByPage, setOcrBoxesByPage] = useState<Record<number,OcrWordBox[]>>({});
  const [textBusy, setTextBusy] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [insertText, setInsertText] = useState('');
  const [insertX, setInsertX] = useState('40');
  const [insertY, setInsertY] = useState('40');
  const [insertFontSize, setInsertFontSize] = useState('14');
  const [insertFont,setInsertFont]=useState('Helvetica');
  const [boundedOverlay,setBoundedOverlay]=useState(false);
  const [insertColor,setInsertColor]=useState('#000000');
  const [lineStart, setLineStart] = useState('40,40');
  const [lineEnd, setLineEnd] = useState('180,140');
  const [lineWidth, setLineWidth] = useState('2');
  const [whiteoutRect, setWhiteoutRect] = useState('20,80,150,40');
  const [imagePlacement, setImagePlacement] = useState('40,40,160,100');
  const [pageOrderInput, setPageOrderInput] = useState('');
  const [nativeMoveDestination,setNativeMoveDestination]=useState('1');
  const [splitRangeInput, setSplitRangeInput] = useState('1-2');
  const [officeRange, setOfficeRange] = useState('1');
  const [officeExporting, setOfficeExporting] = useState(false);
  const officeCancelRef = useRef(false);
  const [findResult, setFindResult] = useState('');
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [documentRevision, setDocumentRevision] = useState(0);
  const currentPreviewIdentity = JSON.stringify([opened?.documentId ?? null, page, documentRevision]);
  const previewReady = Boolean(opened && preview && pageDimensions && previewIdentity === currentPreviewIdentity);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Open a PDF stored on this computer.');
  const requestRef = useRef(0);
  const ocrRevisionRef = useRef(0);
  useEffect(() => () => { ocrRevisionRef.current++; ocrBatchCancelRef.current=true; }, []);
  const lastAnnouncedPageRef = useRef<{ documentId: string | null; page: number }>({ documentId: null, page: -1 });
  // Keep at most two rendered pages (current + one neighbour) in memory.
  // This is a bounded LRU cache; it never grows with the document page count.
  const pageCacheRef = useRef<Map<number, { dataUrl: string; metadata: { width: number; height: number; widthPoints: number; heightPoints: number }; usedAt: number }>>(new Map());
  const cacheClockRef = useRef(0);
  const buttonStyle = { border: '1px solid #cbd5e1', borderRadius: 7, background: '#fff', padding: '8px 12px', color: '#17243b', cursor: 'pointer', fontWeight: 600 };

  // Adopt the already inspected session after mount. This keeps the initial
  // StrictMode cleanup from closing it before the first page can render.
  useEffect(() => {
    if (!initial) return;
    setOpened(initial);
    setCanUndo(initial.canUndo);
    setCanRedo(initial.canRedo);
    setPageCount(initial.pageCount);
    setStatus('Opening ' + initial.name + '…');
  }, [initial]);

  async function closeCurrent() {
    if (busy || textBusy) return;
    ocrRevisionRef.current++;
    requestRef.current++;
    setPreview(''); setPageDimensions(null); setImageDrag(null); setExtractedText(''); setOcrTextByPage({}); setOcrBoxesByPage({}); setFindResult('');
    pageCacheRef.current.clear();
    if (opened) await api.closePdf(opened.documentId).catch(() => false);
    setOpened(null); setPageCount(0); setPage(0); setCanUndo(false); setCanRedo(false); setDocumentRevision(value=>value+1);
    setStatus('Open a PDF stored on this computer.');
  }
  async function openPdf() {
    if (busy || textBusy) return;
    setBusy(true); setError('');
    try {
      const next = await api.openPdf();
      if (!next) return;
      ocrRevisionRef.current++;
      if (opened) await api.closePdf(opened.documentId).catch(() => false);
      pageCacheRef.current.clear();
      setOpened(next); setPreview(''); setPageDimensions(null); setImageDrag(null); setExtractedText(''); setOcrTextByPage({}); setOcrBoxesByPage({}); setFindResult(''); setPage(0); setCanUndo(next.canUndo); setCanRedo(next.canRedo); setDocumentRevision(value=>value+1);
      const info = await api.getPdfInfo(next.documentId);
      setPageCount(info.pageCount);
      setStatus(`${next.recoveredSession?'Recovered previous editing session':'Opened locally'} · ${info.pageCount.toLocaleString()} pages · ${(next.sizeBytes / (1024 * 1024)).toFixed(1)} MB`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  function closeNativeProtection(){setNativeProtect(false);setNativeUserPassword('');setNativeOwnerPassword('');}
  async function protectNativeDocument(){
    if(!opened||busy||textBusy||!nativeUserPassword||!nativeOwnerPassword||nativeUserPassword===nativeOwnerPassword)return;
    const options={userPassword:nativeUserPassword,ownerPassword:nativeOwnerPassword,print:nativePrint,copy:nativeCopy,edit:nativeEdit};
    closeNativeProtection();setBusy(true);setError('');
    try{const saved=await api.protectNativePdf(opened.documentId,options);setStatus(saved?'AES-256 protected PDF saved locally. Source unchanged.':'Password protection cancelled.');}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
  }
  async function saveCopy(printPreview = false) {
    if (!opened) return;
    setBusy(true); setError('');
    try {
      const saved = await api.savePdfCopy(opened.documentId, printPreview);
      if (!saved) { if (printPreview) setStatus('Print cancelled.'); return; }
      if (printPreview) setStatus(saved.printOpened ? 'Printable PDF opened in your Windows PDF viewer. Use Ctrl+P to print.' : 'Printable PDF saved as ' + saved.name + '. Open it in your PDF viewer to print.');
      else setStatus(`Saved copy · ${saved.name} · ${(saved.sizeBytes / (1024 * 1024)).toFixed(1)} MB`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  function markDocumentChanged(saved: {pageCount?:number}) {
    ocrRevisionRef.current++;
    pageCacheRef.current.clear();
    setCanUndo(true);
    setCanRedo(false);
    if (Number.isSafeInteger(saved.pageCount) && (saved.pageCount as number) > 0) {
      setPageCount(saved.pageCount as number);
      setPage(current => Math.min(current, (saved.pageCount as number) - 1));
    }
    // Page edits can change content or page order; discard stale OCR and search results.
    setOcrTextByPage({}); setOcrBoxesByPage({}); setExtractedText(''); setFindResult('');
    setDocumentRevision(value => value + 1);
  }
  async function undoPdfEdit() {
    if (!opened || !canUndo) return;
    setBusy(true); setError('');
    try {
      const result = await api.undo(opened.documentId);
      if (!result) return;
      markDocumentChanged(result);
      setCanUndo(result.canUndo); setCanRedo(result.canRedo);
      setStatus('Undo completed · restored ' + result.name + '.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function redoPdfEdit() {
    if (!opened || !canRedo) return;
    setBusy(true); setError('');
    try {
      const result = await api.redo(opened.documentId);
      if (!result) return;
      setCanUndo(result.canUndo); setCanRedo(result.canRedo);
      markDocumentChanged(result);
      setStatus('Redo completed · restored ' + result.name + '.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  const [originalObjectText, setOriginalObjectText] = useState('');
  const [replacementObjectText, setReplacementObjectText] = useState('');
  async function copyNativeTextStyle() {
    if(!opened||busy||textBusy||!originalObjectText.trim())return;
    setBusy(true);setError('');
    try {
      const style=await api.inspectTextStyle(opened.documentId,page,originalObjectText);
      setInsertFont(style.font);setInsertFontSize(String(style.fontSize));setInsertColor(style.color.toLowerCase());
      setStatus('Copied standard font, size and color to Add Text controls. Enter new text and choose Add Text & Export.');
    } catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  async function replaceOriginalObject() {
    if (!opened || busy || textBusy || !originalObjectText.trim() || !replacementObjectText.trim()) return;
    setBusy(true); setError('');
    try {
      const bridge = api as typeof api & { replaceTextObject: (id: string, page: number, original: string, text: string) => Promise<{name:string;sizeBytes:number;pageCount:number}|null> };
      const saved = await bridge.replaceTextObject(opened.documentId, page, originalObjectText, replacementObjectText);
      if (!saved) return;
      markDocumentChanged(saved);
      setOriginalObjectText(''); setReplacementObjectText('');
      setStatus('Native text replacement exported · ' + saved.name);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function addTextToPdf() {
    if (!opened || !insertText.trim()) return;
    setBusy(true); setError('');
    try {
      const saved = await api.addText(opened.documentId, page, Number(insertX), Number(insertY), Number(insertFontSize), insertText, {font:insertFont,color:insertColor,boundedOverlay});
      if (!saved) return;
      markDocumentChanged(saved);
      setStatus(`${saved.saveMode==='bounded-overlay-beta'?'Bounded overlay beta exported':'Exported edited PDF'} · ${saved.name} · ${(saved.sizeBytes / (1024 * 1024)).toFixed(1)} MB · ${saved.pageCount.toLocaleString()} pages. Original remains unchanged.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function applyVisualWhiteout() {
    if (!opened) return;
    const values = whiteoutRect.split(',').map(part => Number(part.trim()));
    if (values.length !== 4 || values.some(value => !Number.isFinite(value)) || values[2] <= 0 || values[3] <= 0) {
      setError('Enter whiteout as X,Y,width,height (example: 20,80,150,40).'); return;
    }
    setBusy(true); setError('');
    try {
      const saved = await api.whiteoutRect(opened.documentId, page, values[0], values[1], values[2], values[3]);
      if (!saved) return;
      markDocumentChanged(saved);
      setStatus('Exported visual whiteout · ' + saved.name + '. WARNING: underlying text/content remains in the PDF; this is NOT secure redaction.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function applySecureRedaction() {
    if (!opened) return;
    const values = whiteoutRect.split(',').map(part => Number(part.trim()));
    if (values.length !== 4 || values.some(value => !Number.isFinite(value)) || values[0] < 0 || values[1] < 0 || values[2] <= 0 || values[3] <= 0) {
      setError('Enter redaction as X,Y,width,height in PDF points (example: 20,80,150,40).'); return;
    }
    const confirmed = window.confirm('SECURE REDACTION WARNING\n\nThe selected page will be permanently converted to a 144 DPI image. The selected area will be replaced with opaque white pixels and searchable text on that page will be removed. This reduces quality and removes selectable text from the entire page. Bookmarks, document metadata, attachments and form features may not be preserved. The source PDF is kept unchanged. Undo history, recovery files and earlier exported copies may still contain confidential content. Other pages may retain confidential information. Only share the inspected redacted export, not the original or editing history. This feature is not independently certified for legal or regulatory compliance; verify the exported PDF with a separate PDF inspection tool before sharing.\n\nContinue?');
    if (!confirmed) return;
    setBusy(true); setError('');
    try {
      const saved = await api.secureRedactRect(opened.documentId, page, values[0], values[1], values[2], values[3]);
      if (!saved) return;
      markDocumentChanged(saved);
      setStatus('Rasterized redaction exported · ' + saved.name + ' · Page ' + (saved.redactedPageIndex + 1) + ' · 144 DPI. Searchable content removed from the entire redacted page; source file unchanged.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function insertImageIntoPdf() {
    if (!opened) return;
    const values = imagePlacement.split(',').map(part => Number(part.trim()));
    if (values.length !== 4 || values.some(value => !Number.isFinite(value)) || values[2] <= 0 || values[3] <= 0) {
      setError('Enter image placement as X,Y,width,height in PDF points (example: 40,40,160,100).'); return;
    }
    setBusy(true); setError('');
    try {
      const saved = await api.insertImage(opened.documentId, page, values[0], values[1], values[2], values[3]);
      if (!saved) return;
      markDocumentChanged(saved);
      setStatus('Embedded JPEG image in exported PDF · ' + saved.name + ' · ' + saved.pageCount.toLocaleString() + ' pages. Original remains unchanged.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function drawLineOnPdf() {
    if (!opened) return;
    const parsePoint = (value: string) => value.split(',').map(part => Number(part.trim()));
    const start = parsePoint(lineStart);
    const end = parsePoint(lineEnd);
    if (start.length !== 2 || end.length !== 2 || [...start, ...end].some(value => !Number.isFinite(value))) {
      setError('Enter line points as X,Y (example: 40,40).'); return;
    }
    const width = Number(lineWidth);
    if (!Number.isFinite(width) || width < 0.1 || width > 100) { setError('Line width must be between 0.1 and 100 points.'); return; }
    setBusy(true); setError('');
    try {
      const saved = await api.drawLine(opened.documentId, page, start[0], start[1], end[0], end[1], width, 220, 38, 38);
      if (!saved) return;
      markDocumentChanged(saved);
      setStatus('Exported PDF with red vector line · ' + saved.name + ' · ' + saved.pageCount.toLocaleString() + ' pages. Original remains unchanged.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function drawShapeOnPdf(shape: 'rectangle' | 'ellipse') {
    if (!opened) return;
    const parsePoint = (value: string) => value.split(',').map(part => Number(part.trim()));
    const start = parsePoint(lineStart);
    const end = parsePoint(lineEnd);
    if (start.length !== 2 || end.length !== 2 || [...start, ...end].some(value => !Number.isFinite(value))) {
      setError('Enter shape corners as X,Y (example: 40,40).'); return;
    }
    const x = Math.min(start[0], end[0]), y = Math.min(start[1], end[1]);
    const width = Math.abs(end[0] - start[0]), height = Math.abs(end[1] - start[1]);
    const stroke = Number(lineWidth);
    if (width <= 0 || height <= 0) { setError('Shape needs a non-zero width and height.'); return; }
    if (!Number.isFinite(stroke) || stroke < 0.1 || stroke > 100) { setError('Stroke width must be between 0.1 and 100 points.'); return; }
    setBusy(true); setError('');
    try {
      const saved = await api.drawShape(opened.documentId, page, shape, x, y, width, height, stroke, 20, 80, 220);
      if (!saved) return;
      markDocumentChanged(saved);
      setStatus('Exported PDF with blue vector ' + shape + ' · ' + saved.name + ' · ' + saved.pageCount.toLocaleString() + ' pages. Original remains unchanged.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function rotateCurrentPage(quarterTurns: 1 | 2 | 3) {
    if (!opened) return;
    setBusy(true); setError('');
    try {
      const saved = await api.rotatePage(opened.documentId, page, quarterTurns);
      if (!saved) return;
      markDocumentChanged(saved);
      setStatus(`Exported PDF with page ${page + 1} rotated ${quarterTurns * 90}° clockwise · ${saved.name} · ${(saved.sizeBytes / (1024 * 1024)).toFixed(1)} MB · ${saved.pageCount.toLocaleString()} pages. Original remains unchanged.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function deleteCurrentPage() {
    if (!opened || pageCount <= 1) return;
    setBusy(true); setError('');
    try {
      const saved = await api.deletePage(opened.documentId, page);
      if (!saved) return;
      markDocumentChanged(saved);
      setStatus(`Exported PDF without page ${page + 1} · ${saved.name} · ${(saved.sizeBytes / (1024 * 1024)).toFixed(1)} MB · ${saved.pageCount.toLocaleString()} pages. Original remains unchanged.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function moveNativePage(){
    if(!opened||busy||textBusy||pageCount<2)return;
    const destination=Number(nativeMoveDestination);
    if(!Number.isSafeInteger(destination)||destination<1||destination>pageCount){setError('Enter a destination page from 1 to '+pageCount+'.');return;}
    if(destination===page+1){setStatus('Selected page is already at that position.');return;}
    const order=Array.from({length:pageCount},(_,index)=>index+1);
    const [moved]=order.splice(page,1);
    order.splice(destination-1,0,moved);
    setBusy(true);setError('');
    try{
      const saved=await api.reorderPages(opened.documentId,order);
      if(!saved)return;
      markDocumentChanged(saved);setPage(destination-1);
      setStatus('Moved page '+(page+1)+' to position '+destination+' · '+saved.name+'. Original unchanged.');
    }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
  }
  async function exportReorderedPages() {
    if (!opened || pageCount < 2) return;
    const order = pageOrderInput.split(',').map(value => Number(value.trim()));
    if (order.length !== pageCount || order.some(value => !Number.isInteger(value) || value < 1 || value > pageCount) || new Set(order).size !== pageCount) {
      setError(`Enter all ${pageCount} page numbers exactly once, separated by commas (example: 3,1,2).`);
      return;
    }
    setBusy(true); setError('');
    try {
      const saved = await api.reorderPages(opened.documentId, order);
      if (!saved) return;
      markDocumentChanged(saved);
      setStatus(`Exported reordered PDF · ${saved.name} · ${(saved.sizeBytes / (1024 * 1024)).toFixed(1)} MB · ${saved.pageCount.toLocaleString()} pages. Original remains unchanged.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function insertNativePdf(side:'above'|'below',file?:File) {
    if(!opened||busy||textBusy)return;
    if(file&&!file.name.toLowerCase().endsWith('.pdf')){setError('Drop a PDF file.');return;}
    const index=page+(side==='below'?1:0);
    setNativeDropSide(null);setBusy(true);setError('');
    try {
      const saved=file?await api.insertDroppedPdf(opened.documentId,index,file):await api.insertPdf(opened.documentId,index);
      if(!saved)return;
      markDocumentChanged(saved);setPage(index);
      setStatus('Inserted '+saved.insertedPages.toLocaleString()+' pages '+side+' page '+(page+1)+' · '+saved.name+' · '+saved.pageCount.toLocaleString()+' pages. Original unchanged.');
    }catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}
  }
  async function mergePdfFiles() {
    setBusy(true); setError('');
    try {
      const saved = await api.mergePdfs();
      if (!saved) return;
      setStatus('Merged PDF files · ' + saved.name + ' · ' + saved.pageCount.toLocaleString() + ' pages · ' + (saved.sizeBytes / (1024 * 1024)).toFixed(1) + ' MB. Source files remain unchanged.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function splitSelectedPages(split?:boolean) {
    if(!opened||busy||textBusy)return;
    setError('');
    try{
      const groups=split===undefined?pageGroups(splitRangeInput,pageCount,false):
        await selectPages(split,pageCount,page+1,true);
      if(!groups)return;
      setBusy(true);setStatus('Exporting selected pages…');
      const saved=await api.exportPages(opened.documentId,groups);
      setStatus(saved?'Saved '+saved.pageCount+' page(s) in '+saved.files+' PDF(s) · '+saved.name:'Export cancelled.');
    }catch(e){setError(e instanceof Error?e.message:String(e));setStatus('Page export failed.');}
    finally{setBusy(false);}
  }
  async function extractCurrentPageText() {
    if (!opened || busy || textBusy) return;
    setTextBusy(true); setError('');
    try {
      const text = await api.extractPdfPageText(opened.documentId, page);
      setExtractedText(text);
      setStatus(`Extracted text from page ${page + 1} · ${text.length.toLocaleString()} characters`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTextBusy(false);
    }
  }

  async function exportPositionedOcr() {
    if (!opened || busy || textBusy) return;
    const words=ocrBoxesByPage[page]||[];
    if (!words.length || words.length>150 || words.some(w=>!/^[\x21-\x7e]{1,100}$/.test(w.text)||[w.x0,w.y0,w.x1,w.y1].some(v=>!Number.isFinite(v))||w.x1<=w.x0||w.y1<=w.y0)) {
      setError('Positioned OCR requires 1–150 printable English words with valid positions. Run OCR again or use the basic text export.');return;
    }
    setBusy(true);setError('');
    try {
      const bridge=api as typeof api & {addPositionedOcr:(id:string,page:number,words:OcrWordBox[])=>Promise<{name:string;sizeBytes:number;pageCount:number}|null>};
      const saved=await bridge.addPositionedOcr(opened.documentId,page,words);
      if(!saved)return;
      markDocumentChanged(saved);
      setStatus('Positioned searchable OCR exported · '+saved.name+' · '+words.length+' words.');
    } catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false);}
  }
  async function exportRecognizedOcr() {
    const text = (ocrTextByPage[page] || '').trim().replace(/\s+/g, ' ');
    if (!opened || busy || textBusy || !text) return;
    if (!/^[\x20-\x7e]{1,1000}$/.test(text)) {
      setError('This experimental export supports up to 1,000 printable English characters per page. No text was exported.');
      return;
    }
    setBusy(true); setError('');
    try {
      const bridge = api as typeof api & { addOcrText: (id: string, page: number, x: number, y: number, size: number, text: string) => Promise<{name:string;sizeBytes:number;pageCount:number}|null> };
      const saved = await bridge.addOcrText(opened.documentId, page, 10, 20, 10, text);
      if (!saved) return;
      markDocumentChanged(saved);
      setStatus('Searchable OCR text exported · ' + saved.name + ' · experimental unpositioned text layer.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function exportNativeOcrRange() {
    if(!opened||busy||textBusy)return;
    const match=/^(\d+)(?:\s*-\s*(\d+))?$/.exec(ocrRange.trim());
    const first=match?Number(match[1]):0,last=match?Number(match[2]||match[1]):0;
    if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<1||last<first||last>pageCount||last-first>=10){setError('Enter up to 10 recognized pages for searchable PDF export.');return;}
    const pages=Array.from({length:last-first+1},(_,i)=>({pageIndex:first-1+i,words:ocrBoxesByPage[first-1+i]||[]}));
    if(pages.some(entry=>!entry.words.length)){setError('Run OCR on every selected page before exporting the range.');return;}
    setBusy(true);setTextBusy(true);setError('');
    try{
      const saved=await api.exportPositionedOcrRange(opened.documentId,pages);
      if(!saved)return;
      markDocumentChanged(saved);
      setStatus('Searchable OCR range exported · '+saved.recognizedPages+' recognized pages · '+saved.name);
    }catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setTextBusy(false);setBusy(false);}
  }
  async function runNativeOcrRange() {
    if(!opened||busy||textBusy)return;
    const match=/^(\d+)(?:\s*-\s*(\d+))?$/.exec(ocrRange.trim());
    const first=match?Number(match[1]):0,last=match?Number(match[2]||match[1]):0;
    if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<1||last<first||last>pageCount||last-first>=50){
      setError('Enter a valid OCR page range of up to 50 pages, e.g. 1-10.');return;
    }
    const revision=ocrRevisionRef.current;
    ocrBatchCancelRef.current=false;
    setOcrBatchActive(true);setTextBusy(true);setError('');setFindResult('');
    let worker:any=null,completed=0,recognizedPages=0;
    const stopped=()=>ocrBatchCancelRef.current||revision!==ocrRevisionRef.current;
    try{
      worker=await createNativeOcrWorker(ocrLanguage, stage => { if(!stopped())setStatus('Offline OCR · '+stage); });
      await worker.setParameters({preserve_interword_spaces:'1'});
      for(let index=first-1;index<last;index++){
        if(stopped())break;
        setStatus('Offline OCR · processing page '+(index+1)+' of '+last+' ('+completed+'/'+(last-first+1)+' completed)');
        const result=await readRaster(api,opened.documentId,index,300);
        if(stopped())break;
        await worker.setParameters({user_defined_dpi:String(Math.max(1,Math.round(72*result.metadata.width/result.metadata.widthPoints)))});
        const dataUrl=ppmToDataUrl(result.data);
        const recognizedResult:any=await worker.recognize(dataUrl,{},{text:true,blocks:true});
        if(stopped())break;
        const recognized=String(recognizedResult.data?.text||'').trim();
        const words=(recognizedResult.data?.blocks||[]).flatMap((block:any)=>(block.paragraphs||[]).flatMap((paragraph:any)=>(paragraph.lines||[]).flatMap((line:any)=>line.words||[])));
        const boxes:OcrWordBox[]=words.map((word:any)=>normalizeOcrWordBox(word,result.metadata.width,result.metadata.height)).filter((word:OcrWordBox|null):word is OcrWordBox=>word!==null);
        // Bound retained OCR results; no page images are retained by this loop.
        if(recognized.length>100000||boxes.length>10000)throw new Error('OCR page result exceeds the safety limit. Process this page separately.');
        setOcrTextByPage(old=>({...old,[index]:recognized}));
        setOcrBoxesByPage(old=>({...old,[index]:boxes}));
        if(index===page)setExtractedText(recognized);
        completed++;if(recognized)recognizedPages++;
      }
      if(revision===ocrRevisionRef.current)setStatus('Offline OCR '+(ocrBatchCancelRef.current?'cancelled':'range complete')+' · '+completed+'/'+(last-first+1)+' pages processed · '+recognizedPages+' with recognized text. Results available for search and copy.');
    }catch(e){if(revision===ocrRevisionRef.current)setError('Offline OCR range failed after '+completed+' pages: '+(e instanceof Error?e.message:String(e)));}
    finally{if(worker)await worker.terminate().catch(()=>undefined);setOcrBatchActive(false);setTextBusy(false);}
  }
  async function runNativeWorkspaceOcr() {
    if (!opened || !previewReady || !pageDimensions || busy || textBusy) return;
    const ocrRevision = ocrRevisionRef.current;
    setTextBusy(true); setError('');
    let worker: any = null;
    try {
      worker = await createNativeOcrWorker(ocrLanguage, stage => { if(ocrRevision===ocrRevisionRef.current)setStatus('Offline OCR · '+stage); });
      const raster = await readRaster(api,opened.documentId,page,300);
      if (ocrRevision !== ocrRevisionRef.current) return;
      await worker.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: String(Math.max(1,Math.round(72*raster.metadata.width/raster.metadata.widthPoints))) });
      const result: any = await worker.recognize(ppmToDataUrl(raster.data), {}, {text:true,blocks:true});
      if (ocrRevision !== ocrRevisionRef.current) return;
      const recognized = String(result.data?.text || '').trim();
      setOcrTextByPage(previous => ({ ...previous, [page]: recognized }));
      const words = (result.data?.blocks || []).flatMap((block:any)=>(block.paragraphs||[]).flatMap((paragraph:any)=>(paragraph.lines||[]).flatMap((line:any)=>line.words||[])));
      const boxes:OcrWordBox[] = words.map((word:any)=>normalizeOcrWordBox(word,raster.metadata.width,raster.metadata.height)).filter((word:OcrWordBox|null): word is OcrWordBox=>word!==null);
      setOcrBoxesByPage(previous=>({...previous,[page]:boxes}));
      setExtractedText(recognized);
      setStatus(recognized
        ? 'Offline OCR complete · page ' + (page + 1) + ' · ' + recognized.length.toLocaleString() + ' characters recognized. OCR text is available for page search and copy. '+(result.quality?.weak||0)+' low-confidence word(s) to review.'
        : 'Offline OCR completed · no readable text detected on page ' + (page + 1) + '.');
    } catch (e) {
      if (ocrRevision === ocrRevisionRef.current) setError('Offline OCR failed: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      if (worker) await worker.terminate().catch(() => undefined);
      setTextBusy(false);
    }
  }
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (editingPage || window.document.querySelector('dialog[open]')) return;
      if (opened && !busy && !textBusy && !event.altKey && (event.ctrlKey || event.metaKey)) {
        const active = event.target as HTMLElement|null;
        if (active?.matches('input,textarea,select,[contenteditable]')) return;
        const key=event.key.toLowerCase();
        if (key==='s' || key==='d') {event.preventDefault();void saveCopy();}
        if (key==='z' || key==='y') {
          event.preventDefault();
          if(key==='y'||event.shiftKey)void redoPdfEdit();else void undoPdfEdit();
        }
        return;
      }
      if (!opened || busy || textBusy || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault(); setPage(event.key==='Home'?0:pageCount-1);
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault(); setPage(value => Math.max(0, value - 1));
      } else if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault(); setPage(value => Math.min(pageCount - 1, value + 1));
      } else if (event.key === '+' || event.key === '=') {
        setZoom(value => Math.min(200, value + 10));
      } else if (event.key === '-') {
        setZoom(value => Math.max(25, value - 10));
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [opened?.documentId, pageCount, busy, textBusy, editingPage, canUndo, canRedo]);

  useEffect(()=>{
    const surface=nativeScrollRef.current;
    if(!surface)return;
    const onWheel=(event:WheelEvent)=>{
      if(!event.ctrlKey||!opened||busy||textBusy||event.deltaY===0)return;
      event.preventDefault();
      setZoom(value=>Math.max(25,Math.min(200,value+(event.deltaY<0?10:-10))));
    };
    surface.addEventListener('wheel',onWheel,{passive:false});
    return()=>surface.removeEventListener('wheel',onWheel);
  },[opened?.documentId,busy,textBusy,editingPage]);

  const documentSearchCancelRef = useRef(false);
  const [documentSearching, setDocumentSearching] = useState(false);
  useEffect(() => () => { documentSearchCancelRef.current = true; }, []);

  async function exportNativeOffice(format: 'docx' | 'xlsx') {
    if (!opened || busy || textBusy) return;
    const range = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(officeRange.trim());
    const first = range ? Number(range[1]) : 0;
    const last = range ? Number(range[2] || range[1]) : 0;
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) ||
        first < 1 || last < first || last > pageCount || last - first >= 200) {
      setError('Enter a valid page or range of up to 200 pages, e.g. 1-20.');
      return;
    }
    const revision = ocrRevisionRef.current;
    officeCancelRef.current = false;
    setOfficeExporting(true); setBusy(true); setTextBusy(true); setError('');
    try {
      const pages: WordExportPage[] = [];
      let chars = 0;
      let lineCount = 0;
      for (let n = first; n <= last; n++) {
        if (officeCancelRef.current || revision !== ocrRevisionRef.current) {
          setStatus('Office export cancelled.'); return;
        }
        setStatus('Extracting page ' + n + ' of ' + last + ' for offline Office export…');
        const native = await api.extractPdfPageText(opened.documentId, n - 1);
        if (officeCancelRef.current || revision !== ocrRevisionRef.current) {
          setStatus('Office export cancelled.'); return;
        }
        // Prefer native text, using recognized OCR only for otherwise empty pages.
        const content = native.trim() || (ocrTextByPage[n - 1] || '').trim();
        chars += content.length;
        if (chars > 1000000) throw new Error('Text export exceeds the 1 million character limit. Choose a smaller page range.');
        const lines = content.split(/\r\n|\n|\r/).map(line => line.trim()).filter(Boolean);
        lineCount += lines.length;
        if (lineCount > 20000) throw new Error('Text export exceeds 20,000 lines. Choose a smaller page range.');
        if (format === 'xlsx' && lines.some(line => line.length > 32767)) {
          throw new Error('A line exceeds the Excel cell limit. Export to Word instead.');
        }
        pages.push({page:n,lines,blocks:nativeDelimitedBlocks(lines)});
      }
      if (!chars) throw new Error('No selectable text. Run offline OCR on the required scanned pages first.');
      const base = opened.name.replace(/\.pdf$/i, '') || 'converted';
      const blob = format === 'docx' ? createWordBlob(pages) : createExcelBlob(
        pages.map(item => ({page:item.page,rows:[['Page '+item.page],...(item.blocks||[]).flatMap(block=>block.kind==='table'?block.rows:[[block.text]])]}))
      );
      if (officeCancelRef.current || revision !== ocrRevisionRef.current) {
        setStatus('Office export cancelled.'); return;
      }
      downloadOfficeFile(blob, base + '-pages-' + first + '-' + last + '.' + format);
      setStatus('Editable text export generated: ' + pages.length + ' pages, ' + chars.toLocaleString() + ' characters. Consistent tab-delimited tables are editable; original visual layout and other table structures are not guaranteed.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setOfficeExporting(false); setTextBusy(false); setBusy(false); }
  }

  async function findNextInDocument() {
    const query = findQuery.trim().toLocaleLowerCase();
    if (!opened || !query || pageCount < 1 || textBusy || busy) return;
    documentSearchCancelRef.current = false;
    setDocumentSearching(true); setTextBusy(true); setBusy(true); setError('');
    try {
      // Stream one page at a time, starting after the current page and wrapping once.
      for (let offset = 1; offset <= pageCount; offset++) {
        if (documentSearchCancelRef.current) break;
        const index = (page + offset) % pageCount;
        setFindResult(`Searching document: ${offset.toLocaleString()} / ${pageCount.toLocaleString()} pages…`);
        const native = await api.extractPdfPageText(opened.documentId, index);
        if (documentSearchCancelRef.current) break;
        const combined = [native.trim(), (ocrTextByPage[index] || '').trim()].filter(Boolean).join('\n');
        if (combined.toLocaleLowerCase().includes(query)) {
          setPage(index); setExtractedText(combined);
          setFindResult(`Found on page ${index + 1}.`);
          return;
        }
      }
      setFindResult(documentSearchCancelRef.current ? 'Document search cancelled.' : 'No match in native text or previously recognized OCR pages.');
    } catch (e) {
      setFindResult('Document search stopped.');
      setError(e instanceof Error ? e.message : String(e));
    } finally { setDocumentSearching(false); setTextBusy(false); setBusy(false); }
  }

  async function findOnCurrentPage() {
    if (busy || textBusy) return;
    const query = findQuery.trim();
    if (!opened || !query) { setFindResult('Enter text to find on this page.'); return; }
    setTextBusy(true); setFindResult('Searching current page…'); setError('');
    try {
      const nativeText = await api.extractPdfPageText(opened.documentId, page);
      const ocrText = ocrTextByPage[page] || '';
      const text = [nativeText.trim(), ocrText.trim()].filter(Boolean).join('\n');
      setExtractedText(text);
      const index = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
      setFindResult(index >= 0 ? `Found on page ${page + 1} (character ${index + 1})${ocrText.trim() ? ' in combined native/OCR text' : ''}.` : 'No match on this page.');
    } catch (e) {
      setFindResult('');
      setError(e instanceof Error ? e.message : String(e));
    } finally { setTextBusy(false); }
  }

  useEffect(() => {
    if (!opened || pageCount < 1) return;
    const request = ++requestRef.current;
    let active = true;
    const shouldAnnouncePage = lastAnnouncedPageRef.current.documentId !== opened.documentId || lastAnnouncedPageRef.current.page !== page;
    lastAnnouncedPageRef.current = { documentId: opened.documentId, page };
    setError('');
    const cached = pageCacheRef.current.get(page);
    if (cached) {
      cached.usedAt = ++cacheClockRef.current;
      setPreview(cached.dataUrl);
      setPageDimensions(cached.metadata);
      setPreviewIdentity(currentPreviewIdentity);
      setBusy(false);
      if (shouldAnnouncePage) setStatus(`Page ${page + 1} of ${pageCount.toLocaleString()} · loaded from local page cache`);
    } else {
      setPreview(''); setPageDimensions(null); setPreviewIdentity('');
      setBusy(true);
      if (shouldAnnouncePage) setStatus('Loading page ' + (page+1) + ' of ' + pageCount.toLocaleString() + '…');
      readRaster(api,opened.documentId, page).then(result => {
        if (!active || request !== requestRef.current) return;
        const dataUrl = ppmToDataUrl(result.data);
        setPageDimensions({ width: result.metadata.width, height: result.metadata.height, widthPoints: result.metadata.widthPoints, heightPoints: result.metadata.heightPoints });
        pageCacheRef.current.set(page, { dataUrl, metadata: { width: result.metadata.width, height: result.metadata.height, widthPoints: result.metadata.widthPoints, heightPoints: result.metadata.heightPoints }, usedAt: ++cacheClockRef.current });
        while (pageCacheRef.current.size > 2) {
          let oldestPage = -1;
          let oldestUse = Number.POSITIVE_INFINITY;
          for (const [index, item] of pageCacheRef.current) {
            if (item.usedAt < oldestUse) { oldestUse = item.usedAt; oldestPage = index; }
          }
          if (oldestPage < 0) break;
          pageCacheRef.current.delete(oldestPage);
        }
        setPreview(dataUrl);
        setPreviewIdentity(currentPreviewIdentity);
        if (shouldAnnouncePage) setStatus(`Page ${page + 1} of ${pageCount.toLocaleString()} · ${result.metadata.width} × ${result.metadata.height} px`);
        // Warm exactly one adjacent page in the background. The two-entry LRU
        // keeps this prefetch bounded even when the document has 150k pages.
        const neighbour = page + 1 < pageCount ? page + 1 : page - 1;
        if (!initial && neighbour >= 0 && !pageCacheRef.current.has(neighbour)) {
          void readRaster(api,opened.documentId, neighbour).then(prefetched => {
            if (!active || request !== requestRef.current || pageCacheRef.current.has(neighbour)) return;
            pageCacheRef.current.set(neighbour, {
              dataUrl: ppmToDataUrl(prefetched.data),
              metadata: { width: prefetched.metadata.width, height: prefetched.metadata.height, widthPoints: prefetched.metadata.widthPoints, heightPoints: prefetched.metadata.heightPoints },
              usedAt: ++cacheClockRef.current
            });
            while (pageCacheRef.current.size > 2) {
              let oldestPage = -1;
              let oldestUse = Number.POSITIVE_INFINITY;
              for (const [index, item] of pageCacheRef.current) {
                if (item.usedAt < oldestUse) { oldestUse = item.usedAt; oldestPage = index; }
              }
              if (oldestPage < 0) break;
              pageCacheRef.current.delete(oldestPage);
            }
          }).catch(() => { /* Prefetch is optional; foreground rendering remains available. */ });
        }
      }).catch(e => {
        if (active && request === requestRef.current) {
          const message = e instanceof Error ? e.message : String(e);
          setError(message.includes('PAGE_LOAD_FAILED') ? 'Page '+(page+1)+' could not be loaded. Retry or select another page.' : message);
          setStatus('Page ' + (page+1) + ' of ' + pageCount.toLocaleString() + ' · could not render');
        }
      }).finally(() => { if (active && request === requestRef.current) setBusy(false); });
    }
    return () => { active = false; };
  }, [opened?.documentId, page, pageCount, api, documentRevision, retry]);
  // Render at most two neighbouring previews in continuous view. A revision
  // identity prevents stale page images from surviving edits or reorders.
  useEffect(()=>{
    if((!continuousNative&&!initial)||!opened||!previewReady||busy||textBusy||editingPage)return;
    let active=true;
    const identity=currentPreviewIdentity;
    const neighbours=[page-1,page+1].filter(i=>i>=0&&i<pageCount);
    setAdjacentNative({identity,pages:[]});
    void (async()=>{
      for(const index of neighbours){
        if(!active)return;
        try{
          const cached=pageCacheRef.current.get(index);
          const rendered=cached?{url:cached.dataUrl,width:cached.metadata.width,height:cached.metadata.height}:await readRaster(api,opened.documentId,index).then(result=>({url:ppmToDataUrl(result.data),width:result.metadata.width,height:result.metadata.height}));
          if(!active)return;
          setAdjacentNative(old=>old.identity===identity?{identity,pages:[...old.pages,{index,...rendered}]}:old);
        }catch{/* Selected page remains editable even if a neighbour fails. */}
      }
    })();
    return()=>{active=false;};
  },[continuousNative,opened?.documentId,currentPreviewIdentity,previewReady,busy,textBusy,pageCount,api,initial,editingPage]);
  useEffect(()=>{
    if(continuousNative&&previewReady)activeSurfaceRef.current?.scrollIntoView({block:'center',inline:'nearest'});
  },[continuousNative,currentPreviewIdentity,previewReady]);
  function adjacentPage(index:number){
    const item=adjacentNative.identity===currentPreviewIdentity?adjacentNative.pages.find(p=>p.index===index):undefined;
    if(!continuousNative||index<0||index>=pageCount||!item)return null;
    return <button key={index} type="button" aria-label={`Select native page ${index+1} for editing`} disabled={busy||textBusy} onClick={()=>{if(!busy&&!textBusy)setPage(index);}} style={{flex:'0 0 auto',width:`min(${zoom}cqw, ${zoom*item.width/item.height}cqh)`,padding:0,border:'1px solid #cbd5e1',background:'#fff',cursor:'pointer'}}>
      <span style={{display:'block',padding:6,fontSize:12}}>Page {index+1} · select to edit</span>
      <img alt={`Adjacent PDF page ${index+1}`} src={item.url} draggable={false} style={{display:'block',width:'100%',height:'auto'}}/>
    </button>;
  }
  useEffect(() => { setNativeDropSide(null); setImageDrag(null); setImageDragStart(null); setImageResizeStart(null); freehandPointsRef.current=[]; setFreehandPoints([]); }, [currentPreviewIdentity]);
  useEffect(() => () => { if (opened) void api.closePdf(opened.documentId).catch(() => false); }, [opened?.documentId]);

  const controls = (
    <nav className="native-ribbon" aria-label="Native PDF editing toolbar">
      <div role="group" aria-label="Home tools" className="native-ribbon-group" hidden={nativeTab!=='Home'}>
        <small>Choose a category for additional document tools.</small>
      </div>
      <div role="group" aria-label="Edit tools" className="native-ribbon-group" hidden={nativeTab!=='Edit'}>
      <input aria-label="Text to insert" placeholder="Text to add (English)" value={insertText} onChange={e=>setInsertText(e.target.value)} disabled={!opened||busy||textBusy} style={{width:130,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <input aria-label="Text X position in points" title="X position (PDF points)" value={insertX} onChange={e=>setInsertX(e.target.value)} disabled={!opened||busy||textBusy} style={{width:48,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <input aria-label="Text Y position in points" title="Y position (PDF points)" value={insertY} onChange={e=>setInsertY(e.target.value)} disabled={!opened||busy||textBusy} style={{width:48,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <input aria-label="Inserted text font size" title="Font size (points)" value={insertFontSize} onChange={e=>setInsertFontSize(e.target.value)} disabled={!opened||busy||textBusy} style={{width:42,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <select aria-label="Inserted text font" value={insertFont} onChange={e=>setInsertFont(e.target.value)} disabled={!opened||busy||textBusy} style={{maxWidth:145,padding:7,border:'1px solid #cbd5e1',borderRadius:6}}>{["Helvetica","Helvetica-Bold","Helvetica-Oblique","Helvetica-BoldOblique","Times-Roman","Times-Bold","Times-Italic","Times-BoldItalic","Courier","Courier-Bold","Courier-Oblique","Courier-BoldOblique"].map(font=><option key={font} value={font}>{font}</option>)}</select>
      <input aria-label="Inserted text color" type="color" value={insertColor} onChange={e=>setInsertColor(e.target.value)} disabled={!opened||busy||textBusy} title="Inserted text color" style={{width:34,height:34,padding:2}}/>
      <label title="Beta: memory-bounded additive English text only, unrotated origin-zero pages; requires a fresh destination. Does not replace or redact original text."><input type="checkbox" aria-label="Bounded text overlay beta" checked={boundedOverlay} disabled={!opened||busy||textBusy} onChange={e=>setBoundedOverlay(e.target.checked)}/> Bounded text overlay (Beta)</label>
      <button style={buttonStyle} onClick={()=>void addTextToPdf()} disabled={!opened||busy||!insertText.trim()||textBusy}>Add Text & Export</button>
      <input aria-label="Original complete text object" placeholder="Exact original text" value={originalObjectText} onChange={e=>setOriginalObjectText(e.target.value)} disabled={!opened||busy||textBusy} style={{width:150,padding:8}}/>
      <button style={buttonStyle} onClick={()=>void copyNativeTextStyle()} disabled={!opened||busy||textBusy||!originalObjectText.trim()} title="Copy supported standard font, size and color to Add Text controls">Copy Text Format</button>
      <input aria-label="Replacement text" placeholder="Replacement text" value={replacementObjectText} onChange={e=>setReplacementObjectText(e.target.value)} disabled={!opened||busy||textBusy} style={{width:150,padding:8}}/>
      <button style={buttonStyle} title="Experimental: replace a unique complete native text object, not a partial word or scanned image" onClick={()=>void replaceOriginalObject()} disabled={!opened||busy||textBusy||!originalObjectText.trim()||!replacementObjectText.trim()||originalObjectText===replacementObjectText}>Edit Original Text & Export</button>
      <input aria-label="Image placement" title="Drag a rectangle on the page to set X,Y,width,height in PDF points" placeholder="X,Y,W,H" value={imagePlacement} onChange={e=>setImagePlacement(e.target.value)} disabled={!opened||busy||textBusy} style={{width:125,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <button style={buttonStyle} onClick={()=>void insertImageIntoPdf()} disabled={!opened||busy||textBusy}>Insert JPEG Image & Export</button>
      </div>
      <div role="group" aria-label="Annotate tools" className="native-ribbon-group" hidden={nativeTab!=='Annotate'}>
      <input aria-label="Drawing line start point" title="Line start X,Y in PDF points" placeholder="Start X,Y" value={lineStart} onChange={e=>setLineStart(e.target.value)} disabled={!opened||busy||textBusy} style={{width:78,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <input aria-label="Drawing line end point" title="Line end X,Y in PDF points" placeholder="End X,Y" value={lineEnd} onChange={e=>setLineEnd(e.target.value)} disabled={!opened||busy||textBusy} style={{width:78,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <input aria-label="Drawing line width" title="Line width in points" value={lineWidth} onChange={e=>setLineWidth(e.target.value)} disabled={!opened||busy||textBusy} style={{width:42,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <button style={buttonStyle} onClick={()=>void drawLineOnPdf()} disabled={!opened||busy||textBusy}>Draw Red Line & Export</button>
      <button style={buttonStyle} onClick={()=>void drawShapeOnPdf('rectangle')} disabled={!opened||busy||textBusy}>Draw Rectangle & Export</button>
      <button style={buttonStyle} onClick={()=>void drawShapeOnPdf('ellipse')} disabled={!opened||busy||textBusy}>Draw Ellipse & Export</button>
      <button style={{...buttonStyle,background:freehandMode?'#fee2e2':'#fff',borderColor:freehandMode?'#dc2626':'#cbd5e1'}} onClick={()=>{setFreehandMode(value=>!value);freehandPointsRef.current=[];setFreehandPoints([]);setStatus(freehandMode?'Freehand drawing mode disabled.':'Freehand mode enabled. Drag on the PDF page to draw, then release to export.');}} disabled={!opened||busy||textBusy}>{freehandMode?'Finish Freehand Mode':'Freehand Draw Mode'}</button>
      <input aria-label="Whiteout rectangle coordinates" title="X,Y,width,height in PDF points" placeholder="X,Y,W,H" value={whiteoutRect} onChange={e=>setWhiteoutRect(e.target.value)} disabled={!opened||busy||textBusy} style={{width:112,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <button style={buttonStyle} onClick={()=>void applyVisualWhiteout()} disabled={!opened||busy||textBusy}>Visual Whiteout & Export</button>
      </div>
      <div role="group" aria-label="Convert tools" className="native-ribbon-group" hidden={nativeTab!=='Convert'}>
      <label style={{fontSize:13}}>Office export pages <input aria-label="Office export page range" value={officeRange} onChange={e=>setOfficeRange(e.target.value)} disabled={busy||textBusy} placeholder="1-20" style={{width:90,padding:7,border:'1px solid #cbd5e1',borderRadius:6}}/></label>
      <button style={buttonStyle} disabled={busy||textBusy} onClick={()=>void exportNativeOffice('docx')}>Export Word Text</button>
      <button style={buttonStyle} disabled={busy||textBusy} onClick={()=>void exportNativeOffice('xlsx')}>Export Excel Text</button>
      {officeExporting && <button style={buttonStyle} onClick={()=>{officeCancelRef.current=true;}}>Cancel Export</button>}
      <small style={{color:'#64748b'}}>Offline text-only export · up to 200 pages · no original layout</small>
      </div>
      <div role="group" aria-label="OCR tools" className="native-ribbon-group" hidden={nativeTab!=='OCR'}>
      <button style={buttonStyle} onClick={()=>void extractCurrentPageText()} disabled={!opened||busy||textBusy}>Extract Page Text</button>
      <select aria-label="Offline OCR language" value={ocrLanguage} onChange={event=>setOcrLanguage(event.target.value)} disabled={!opened||busy||textBusy} style={{padding:8,border:'1px solid #cbd5e1',borderRadius:7}}><option value="eng">OCR English</option><option value="hin">OCR Hindi</option><option value="guj">OCR Gujarati</option><option value="eng+hin">OCR English + Hindi</option><option value="eng+guj">OCR English + Gujarati</option><option value="eng+hin+guj">OCR English + Hindi + Gujarati</option></select>
      <button style={buttonStyle} onClick={()=>void runNativeWorkspaceOcr()} disabled={!opened||!previewReady||busy||textBusy}>Run Offline OCR on Current Page</button>
      <input aria-label="Offline OCR page range" title="Recognize up to 50 pages per batch" value={ocrRange} onChange={e=>setOcrRange(e.target.value)} disabled={!opened||busy||textBusy} style={{width:80,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <button style={buttonStyle} onClick={()=>void runNativeOcrRange()} disabled={!opened||busy||textBusy}>Run OCR Range</button>
      <button style={buttonStyle} onClick={()=>void exportNativeOcrRange()} disabled={!opened||busy||textBusy} title="English, up to 10 recognized unrotated pages, PDFs up to 100 MiB">Export OCR Range (Beta)</button>
      {ocrBatchActive&&<button style={buttonStyle} onClick={()=>{ocrBatchCancelRef.current=true;setStatus('OCR cancellation requested; current page will finish first.');}}>Cancel OCR Range</button>}
      <button style={buttonStyle} onClick={()=>void exportRecognizedOcr()} disabled={!opened||busy||textBusy||!ocrTextByPage[page]?.trim()} title="Experimental English-only searchable text layer; word positions are not preserved.">Export Searchable OCR Page (Beta)</button>
      <button style={buttonStyle} onClick={()=>void exportPositionedOcr()} disabled={!opened||busy||textBusy||!ocrBoxesByPage[page]?.length} title="English only, unrotated page, up to 150 words">Export Positioned OCR (Beta)</button>
      </div>
      <div role="group" aria-label="Pages tools" className="native-ribbon-group" hidden={nativeTab!=='Pages'}>
      <button style={buttonStyle} onClick={()=>void rotateCurrentPage(1)} disabled={!opened||busy||textBusy}>Rotate 90° & Export</button>
      <button style={buttonStyle} onClick={()=>void rotateCurrentPage(2)} disabled={!opened||busy||textBusy}>Rotate 180° & Export</button>
      <button style={buttonStyle} onClick={()=>void rotateCurrentPage(3)} disabled={!opened||busy||textBusy}>Rotate 270° & Export</button>
      <button style={buttonStyle} onClick={()=>void deleteCurrentPage()} disabled={!opened||pageCount<=1||busy||textBusy}>Delete Current Page & Export</button>
      <input aria-label="New page order" title="Comma-separated page numbers in new order" placeholder="New order: 3,1,2" value={pageOrderInput} onChange={e=>setPageOrderInput(e.target.value)} disabled={!opened||busy||textBusy} style={{width:125,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <button style={buttonStyle} onClick={()=>void exportReorderedPages()} disabled={!opened||pageCount<2||busy||!pageOrderInput.trim()||textBusy}>Reorder Pages & Export</button>
      <label style={{fontSize:12}}>Move current page to <input aria-label="Native page move destination" type="number" min={1} max={pageCount||1} value={nativeMoveDestination} onChange={e=>setNativeMoveDestination(e.target.value)} disabled={!opened||pageCount<2||busy||textBusy} style={{width:82,padding:7,border:'1px solid #cbd5e1',borderRadius:6}}/></label>
      <button style={buttonStyle} onClick={()=>void moveNativePage()} disabled={!opened||pageCount<2||busy||textBusy}>Move Page & Export</button>
      <button style={buttonStyle} onClick={()=>void insertNativePdf('above')} disabled={!opened||busy||textBusy}>Insert PDF Above</button>
      <button style={buttonStyle} onClick={()=>void insertNativePdf('below')} disabled={!opened||busy||textBusy}>Insert PDF Below</button>
      <button style={buttonStyle} onClick={()=>void mergePdfFiles()} disabled={busy||textBusy}>Merge PDF Files</button>
      <input aria-label="Split page range" placeholder="Pages: 1, 3-5" value={splitRangeInput} onChange={e=>setSplitRangeInput(e.target.value)} disabled={!opened||busy||textBusy} style={{width:112,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <button style={buttonStyle} onClick={()=>void splitSelectedPages()} disabled={!opened||busy||!splitRangeInput.trim()||textBusy}>Extract pages</button>
      <button style={buttonStyle} onClick={()=>void splitSelectedPages(true)} disabled={!opened||busy||textBusy}>Split PDF…</button>
      </div>
      <div role="group" aria-label="Protect tools" className="native-ribbon-group" hidden={nativeTab!=='Protect'}>
      <button style={buttonStyle} onClick={()=>setNativeProtect(true)} disabled={!opened||busy||textBusy}>Protect PDF</button>
      <button style={{...buttonStyle,borderColor:'#b91c1c',color:'#991b1b'}} onClick={()=>void applySecureRedaction()} disabled={!opened||busy||textBusy}>Secure Redact Page & Export</button>
        <small>Local AES-256 protection up to 100 MiB. Secure redaction is separate from visual whiteout.</small>
      </div>
      <div role="group" aria-label="Tools tools" className="native-ribbon-group" hidden={nativeTab!=='Tools'}>
      <input aria-label="Find text on current page" placeholder="Find on page…" value={findQuery} onChange={e=>setFindQuery(e.target.value)} disabled={!opened||busy||textBusy} style={{width:145,padding:8,border:'1px solid #cbd5e1',borderRadius:7}}/>
      <button style={buttonStyle} onClick={()=>void findOnCurrentPage()} disabled={!opened||busy||textBusy||!findQuery.trim()}>Find</button>
      <button style={buttonStyle} onClick={()=>void findNextInDocument()} disabled={!opened||busy||textBusy||!findQuery.trim()}>Find Next Page</button>
      {documentSearching && <button style={buttonStyle} onClick={()=>{documentSearchCancelRef.current=true;}}>Cancel Search</button>}
      </div>
    </nav>
  );
  const navigation = (
    <nav style={{display:'flex',alignItems:'center',justifyContent:'center',gap:10,padding:10,background:'#f8fafc',borderBottom:'1px solid #dbe3ed'}}>
      {initial&&<button style={buttonStyle} aria-label="First page" disabled={page===0||busy||textBusy} onClick={()=>setPage(0)}>⏮</button>}
      <button style={buttonStyle} disabled={!opened||page===0||busy||textBusy} onClick={()=>setPage(p=>Math.max(0,p-1))} aria-label="Previous page">← Previous</button>
      <button type="button" style={buttonStyle} aria-pressed={continuousNative} disabled={!opened||busy||textBusy} onClick={()=>{setAdjacentNative({identity:'',pages:[]});setContinuousNative(v=>!v);}}>{continuousNative?'Single Page':'Continuous Scroll'}</button>
      <label style={{fontSize:13}}>Page <input aria-label="Page number" type="number" min="1" max={pageCount||1} value={pageDraft??String(pageCount?page+1:1)} disabled={!opened||busy||textBusy}
        onFocus={e=>e.currentTarget.select()}
        onChange={e=>{if(window.document.activeElement===e.currentTarget)setPageDraft(e.target.value);else submitPage(e.target.value);}}
        onBlur={e=>{if(pageDraft!==null)submitPage(e.currentTarget.value);}}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();submitPage(e.currentTarget.value);e.currentTarget.blur();}else if(e.key==='Escape'){e.preventDefault();setPageDraft(null);}}} style={{width:76,padding:7,border:'1px solid #cbd5e1',borderRadius:6}}/> / {pageCount.toLocaleString()}</label>
      <button style={buttonStyle} disabled={!opened||page>=pageCount-1||busy||textBusy} onClick={()=>setPage(p=>Math.min(pageCount-1,p+1))} aria-label="Next page">Next →</button>
      {initial&&<button style={buttonStyle} aria-label="Last page" disabled={page===pageCount-1||busy||textBusy} onClick={()=>setPage(pageCount-1)}>⏭</button>}
      <span style={{width:14}}/><button style={buttonStyle} disabled={!opened} onClick={()=>setZoom(z=>Math.max(25,z-10))}>−</button>
      <label style={{display:'inline-flex',alignItems:'center',gap:2,fontSize:13}} title="Type a zoom percentage from 25 to 200"><input aria-label="Native zoom percentage" inputMode="numeric" value={zoomDraft} disabled={!opened||busy||textBusy} onChange={event=>setZoomDraft(event.target.value)} onBlur={commitNativeZoom} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur();}else if(event.key==='Escape'){event.preventDefault();setZoomDraft(String(zoom));}}} style={{width:48,textAlign:'center',padding:'6px 3px',border:'1px solid #cbd5e1',borderRadius:6}}/>%</label>
      <button style={buttonStyle} disabled={!opened} onClick={()=>setZoom(z=>Math.min(200,z+10))}>＋</button>
      <button style={buttonStyle} disabled={!opened} onClick={()=>setZoom(100)}>100%</button>
    </nav>
  );
  const surface = (<>
    <section ref={nativeScrollRef} data-native-page-scroll style={{flex:1,minHeight:0,display:'flex',flexDirection:continuousNative?'column':'row',gap:continuousNative?16:0,alignItems:'safe center',justifyContent:continuousNative?'flex-start':'safe center',overflow:'auto',padding:24,containerType:'size'}}>
      {!opened && <div style={{textAlign:'center',maxWidth:520,padding:36,background:'#fff',border:'1px solid #dbe3ed',borderRadius:14}}>
        <div style={{fontSize:42,marginBottom:12}}>▤</div><h2 style={{margin:'0 0 8px'}}>Open a PDF from your computer</h2>
        <p style={{color:'#64748b',lineHeight:1.6}}>The desktop engine reads the local file and renders one page at a time. Your original PDF is not modified.</p>
        <button style={{...buttonStyle,background:'#2563eb',color:'#fff',borderColor:'#2563eb'}} onClick={()=>void openPdf()} disabled={busy||textBusy}>Choose PDF</button>
      </div>}
      {opened && !previewReady && busy && <p style={{color:'#64748b'}}>Rendering page…</p>}
      {previewReady&&adjacentPage(page-1)}
      {previewReady && pageDimensions && <div ref={activeSurfaceRef} data-native-page-surface style={{position:'relative',width:`min(${zoom}cqw, ${zoom*pageDimensions.width/pageDimensions.height}cqh)`,maxWidth:'none',flex:'0 0 auto',touchAction:'none',userSelect:'none'}}
          onDragOver={event=>{if(!opened||busy||textBusy||!Array.from(event.dataTransfer.types).includes('Files'))return;event.preventDefault();event.dataTransfer.dropEffect='copy';const rect=event.currentTarget.getBoundingClientRect();setNativeDropSide(event.clientY<rect.top+rect.height/2?'above':'below');}}
          onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setNativeDropSide(null);}}
          onDrop={event=>{event.preventDefault();event.stopPropagation();const rect=event.currentTarget.getBoundingClientRect();const side=event.clientY<rect.top+rect.height/2?'above':'below';setNativeDropSide(null);if(event.dataTransfer.files.length!==1){setError('Drop one PDF at a time.');return;}void insertNativePdf(side,event.dataTransfer.files[0]);}}
          onPointerDown={event=>{if(!opened||busy||textBusy)return;const r=event.currentTarget.getBoundingClientRect();const x=Math.max(0,Math.min(pageDimensions.width,(event.clientX-r.left)*pageDimensions.width/Math.max(1,r.width)));const y=Math.max(0,Math.min(pageDimensions.height,(event.clientY-r.top)*pageDimensions.height/Math.max(1,r.height)));if(freehandMode){const first=[{x,y}];freehandPointsRef.current=first;setFreehandPoints(first);event.currentTarget.setPointerCapture(event.pointerId);event.preventDefault();return;}setImageDrag({x,y,width:0,height:0});setImageDragStart({x,y});event.currentTarget.setPointerCapture(event.pointerId);}}
          onPointerMove={event=>{const r=event.currentTarget.getBoundingClientRect();const x=Math.max(0,Math.min(pageDimensions.width,(event.clientX-r.left)*pageDimensions.width/Math.max(1,r.width)));const y=Math.max(0,Math.min(pageDimensions.height,(event.clientY-r.top)*pageDimensions.height/Math.max(1,r.height)));if(freehandMode&&freehandPointsRef.current.length){const current=freehandPointsRef.current;const last=current[current.length-1];if(Math.hypot(x-last.x,y-last.y)>=2&&current.length<500){const next=[...current,{x,y}];freehandPointsRef.current=next;setFreehandPoints(next);}return;}if(imageResizeStart){const delta={x:(event.clientX-imageResizeStart.pointerX)*pageDimensions.width/Math.max(1,r.width),y:(event.clientY-imageResizeStart.pointerY)*pageDimensions.height/Math.max(1,r.height)};setImageDrag(resizeImageRect(imageResizeStart.rect,imageResizeStart.corner,delta,{width:pageDimensions.width,height:pageDimensions.height}));return;}if(!imageDragStart)return;setImageDrag({x:Math.min(imageDragStart.x,x),y:Math.min(imageDragStart.y,y),width:Math.abs(x-imageDragStart.x),height:Math.abs(y-imageDragStart.y)});}}
          onPointerUp={async event=>{if(busy||textBusy){freehandPointsRef.current=[];setFreehandPoints([]);setImageDragStart(null);setImageResizeStart(null);return;}const r=event.currentTarget.getBoundingClientRect();if(freehandMode&&freehandPointsRef.current.length>=2&&pageDimensions&&opened){const pixelPoints=freehandPointsRef.current;freehandPointsRef.current=[];setFreehandPoints([]);const points=pixelPoints.map(point=>screenPointToPdfPoint(point,{width:pageDimensions.width,height:pageDimensions.height},{width:pageDimensions.widthPoints,height:pageDimensions.heightPoints}));setBusy(true);setError('');try{const saved=await api.drawFreehand(opened.documentId,page,points,Math.max(0.1,Number(lineWidth)||2),220,38,38);if(saved){markDocumentChanged(saved);setStatus('Exported PDF with freehand vector drawing · '+saved.name+' · '+saved.pageCount.toLocaleString()+' pages. Original remains unchanged.');}}catch(e){setError(e instanceof Error?e.message:String(e));}finally{setBusy(false);}return;}if(freehandMode){freehandPointsRef.current=[];setFreehandPoints([]);return;}if(imageResizeStart&&imageDrag&&pageDimensions){const pdfRect=screenRectToPdfRect(imageDrag,{width:pageDimensions.width,height:pageDimensions.height},{width:pageDimensions.widthPoints,height:pageDimensions.heightPoints});setImagePlacement([pdfRect.x,pdfRect.y,pdfRect.width,pdfRect.height].map(v=>String(Math.round(v*100)/100)).join(','));setStatus('Image placement resized. Choose Insert JPEG Image & Export to embed the JPEG.');setImageResizeStart(null);setImageDragStart(null);return;}if(!imageDragStart||!pageDimensions)return;const x=Math.max(0,Math.min(pageDimensions.width,(event.clientX-r.left)*pageDimensions.width/Math.max(1,r.width)));const y=Math.max(0,Math.min(pageDimensions.height,(event.clientY-r.top)*pageDimensions.height/Math.max(1,r.height)));const left=Math.min(imageDragStart.x,x),top=Math.min(imageDragStart.y,y),w=Math.abs(x-imageDragStart.x),h=Math.abs(y-imageDragStart.y);if(w>=8&&h>=8){const pdfRect=screenRectToPdfRect({x:left,y:top,width:w,height:h},{width:pageDimensions.width,height:pageDimensions.height},{width:pageDimensions.widthPoints,height:pageDimensions.heightPoints});setImagePlacement([pdfRect.x,pdfRect.y,pdfRect.width,pdfRect.height].map(v=>String(Math.round(v*100)/100)).join(','));setStatus('Image placement selected by dragging on the page. Drag a blue handle to resize. Choose Insert JPEG Image & Export to embed the JPEG.');}setImageDragStart(null);}}
          onPointerCancel={()=>{setImageDragStart(null);setImageResizeStart(null);freehandPointsRef.current=[];setFreehandPoints([]);}}>
          <img src={preview} alt={`PDF page ${page+1}`} draggable={false} style={{display:'block',width:'100%',height:'auto',background:'#fff',boxShadow:'0 3px 18px rgba(15,23,42,.18)',pointerEvents:'none'}}/>
          {nativeDropSide&&<div style={{position:'absolute',left:0,right:0,[nativeDropSide==='above'?'top':'bottom']:0,pointerEvents:'none',zIndex:20,borderTop:'5px solid #2563eb',background:'#dbeafe',color:'#123b75',textAlign:'center',padding:8}}>Insert PDF {nativeDropSide} page {page+1}</div>}
          {freehandPoints.length>1&&pageDimensions&&<svg aria-label="Freehand drawing preview" viewBox={'0 0 '+pageDimensions.width+' '+pageDimensions.height} preserveAspectRatio="none" style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none'}}><polyline points={freehandPoints.map(point=>point.x+','+point.y).join(' ')} fill="none" stroke="#dc2626" strokeWidth={Math.max(1,Number(lineWidth)||2)} strokeLinecap="round" strokeLinejoin="round"/></svg>}
          {imageDrag&&pageDimensions&&<div style={{position:'absolute',left:`${imageDrag.x/pageDimensions.width*100}%`,top:`${imageDrag.y/pageDimensions.height*100}%`,width:`${imageDrag.width/pageDimensions.width*100}%`,height:`${imageDrag.height/pageDimensions.height*100}%`,border:'2px dashed #2563eb',background:'rgba(37,99,235,.12)',boxSizing:'border-box',pointerEvents:'none'}}>{(['nw','ne','sw','se'] as const).map(corner=><button key={corner} type="button" aria-label={`Resize image placement ${corner}`} title={`Resize ${corner}`} onPointerDown={event=>{event.preventDefault();event.stopPropagation();if(!imageDrag||busy||textBusy)return;setImageResizeStart({corner,pointerX:event.clientX,pointerY:event.clientY,rect:{...imageDrag}});const surface=event.currentTarget.parentElement?.parentElement;if(surface&&'setPointerCapture' in surface)(surface as HTMLElement).setPointerCapture(event.pointerId);}} style={{position:'absolute',left:corner.endsWith('w')?0:'100%',top:corner.startsWith('n')?0:'100%',transform:'translate(-50%,-50%)',width:14,height:14,border:'2px solid #fff',borderRadius:3,background:'#2563eb',boxShadow:'0 1px 4px rgba(0,0,0,.35)',padding:0,cursor:corner==='nw'||corner==='se'?'nwse-resize':'nesw-resize',pointerEvents:'auto',touchAction:'none'}}/> )}</div>}
        </div>}
      {previewReady&&adjacentPage(page+1)}
      {findResult && <div role="status" style={{position:'fixed',right:16,bottom:16,padding:10,background:'#fff',border:'1px solid #cbd5e1',borderRadius:8,fontSize:12}}>{findResult}</div>}
      {extractedText !== '' && <aside style={{position:'fixed',right:16,bottom:48,width:'min(520px,45vw)',maxHeight:'38vh',overflow:'auto',padding:12,background:'#fff',border:'1px solid #cbd5e1',borderRadius:8,boxShadow:'0 4px 18px rgba(15,23,42,.12)'}}><div style={{display:'flex',justifyContent:'space-between',fontWeight:700,marginBottom:8}}>Extracted page text <button style={buttonStyle} onClick={()=>setExtractedText('')}>Close</button></div><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontFamily:'Segoe UI,Arial,sans-serif',fontSize:13,margin:0}}>{extractedText}</pre></aside>}
      {opened && !previewReady && !busy && error && <button type="button" style={buttonStyle} onClick={()=>setRetry(v=>v+1)}>Retry page {page+1}</button>}
      {error && <div role="alert"  style={{position:'fixed',bottom:54,left:'50%',transform:'translateX(-50%)',maxWidth:'80vw',padding:12,background:'#fff1f2',border:'1px solid #fecdd3',color:'#9f1239',borderRadius:8}}>{error}</div>}
    </section>
    {nativeProtect&&<div className="studio-modal" role="dialog" aria-modal="true" aria-label="Protect native PDF"><section><h2>Protect PDF</h2><p>Local AES-256 encryption for the current saved native PDF version, up to 100 MiB. PDF reader permissions are not absolute. No password or file is sent online.</p><label>Open password<input type="password" autoComplete="new-password" maxLength={64} value={nativeUserPassword} onChange={e=>setNativeUserPassword(e.target.value)}/></label><label>Separate owner password<input type="password" autoComplete="new-password" maxLength={64} value={nativeOwnerPassword} onChange={e=>setNativeOwnerPassword(e.target.value)}/></label><label className="studio-checkbox"><input type="checkbox" checked={nativePrint} onChange={e=>setNativePrint(e.target.checked)}/>Allow printing</label><label className="studio-checkbox"><input type="checkbox" checked={nativeCopy} onChange={e=>setNativeCopy(e.target.checked)}/>Allow copying</label><label className="studio-checkbox"><input type="checkbox" checked={nativeEdit} onChange={e=>setNativeEdit(e.target.checked)}/>Allow editing</label><div className="studio-modal-actions"><button onClick={closeNativeProtection}>Cancel</button><button className="studio-primary" disabled={!nativeUserPassword||!nativeOwnerPassword||nativeUserPassword===nativeOwnerPassword||busy} onClick={()=>void protectNativeDocument()}>Encrypt &amp; Save</button></div></section></div>}
  </>);
  if (initial && !opened) return <main role="status">Opening PDF…</main>;
  if (initial && opened) {
    const showTools=(tab:StudioTab)=>{
      if(tab==='Convert')setOfficeRange(String(page+1));
      if(tab==='OCR')setOcrRange(String(page+1));
      if(tab==='Pages')setSplitRangeInput(String(page+1));
      setNativeTab(tab);setAdvanced(true);
    };
    const locked=busy||textBusy;
    const actions:LargeView['actions']={
      'Save':()=>void saveCopy(), 'Save As':()=>void saveCopy(), 'Download':()=>void saveCopy(),
      'Print':()=>void saveCopy(true), 'Undo':()=>void undoPdfEdit(), 'Redo':()=>void redoPdfEdit(),
      'Rotate':()=>void rotateCurrentPage(1), 'Insert':()=>void insertNativePdf('below'),
      'Delete':()=>void deleteCurrentPage(), 'Reorder':()=>showTools('Pages'),
      'Split':()=>void splitSelectedPages(true), 'Extract':()=>void splitSelectedPages(false), 'Merge':()=>void mergePdfFiles(),
      'Add PDFs':()=>void mergePdfFiles(), 'PDF to Excel':()=>showTools('Convert'),
      'PDF to Word':()=>showTools('Convert'), 'OCR all pages':()=>showTools('OCR'),
      'Protect PDF':()=>setNativeProtect(true), 'Secure Redact':()=>showTools('Protect'),
      'Continuous scroll':()=>setContinuousNative(value=>!value),
      'Zoom in':()=>setZoom(z=>Math.min(200,z+10)), 'Zoom out':()=>setZoom(z=>Math.max(25,z-10)),
      'Zoom':()=>setZoom(100), 'Next page':()=>setPage(p=>Math.min(pageCount-1,p+1)),
      'Page':()=>setPage(p=>Math.max(0,p-1)),
    };
    const thumbnails=<div className="page-mini-list">
      {[page-1,page,page+1].filter(i=>i>=0&&i<pageCount).map(i=>{
        const image=i===page?(previewReady?preview:''):adjacentNative.identity===currentPreviewIdentity?adjacentNative.pages.find(p=>p.index===i)?.url:'';
        return <button key={i} type="button" className={i===page?'page-mini active':'page-mini'} aria-label={'Go to page '+(i+1)} disabled={locked} onClick={()=>setPage(i)}>
          {image&&<img alt="" src={image} style={{width:'100%',maxHeight:165,objectFit:'contain'}}/>}
          <span>{i+1}</span>
        </button>;
      })}
    </div>;
    return <WebApp large={{
      file:opened,page,count:pageCount,ready:previewReady,locked,status,surface,navigation,
      thumbnails,actions,close:onBack,chooseTools:showTools,changePage:setPage,canUndo,canRedo,
      controls:advanced&&<div className="document-tools">
        <button type="button" aria-label="Close document tools" onClick={()=>setAdvanced(false)}>×</button>
        {controls}
      </div>,
      editing:setEditingPage,
      saved:result=>{markDocumentChanged(result);setOpened({...opened,name:result.name,sizeBytes:result.sizeBytes});setStatus('Saved '+result.name+' · page '+(page+1)+' updated.');}
    }}/>;
  }
  return <main data-native-document-name={opened?.name||''} data-native-preview-ready={previewReady?'true':'false'} style={{height:'100vh',display:'flex',flexDirection:'column',background:'#eef2f7',color:'#17243b',fontFamily:'Segoe UI,Arial,sans-serif'}}>
    <header className="studio-header native-studio-header" style={{height:'auto',minHeight:48,flex:'0 0 auto',display:'flex',flexWrap:'wrap',alignContent:'flex-start',alignItems:'center',justifyContent:'flex-start',gap:8,padding:'5px 12px',background:'#0b2144',borderBottom:'1px solid #dbe3ed'}}>
      <span className="studio-brand-lockup"><img className="studio-header-brand-image" src="./propdf-brand-transparent.webp" alt="ProPDF Studio" width={640} height={139}/><img className="studio-header-brand-contrast" src="./propdf-brand-transparent.webp" alt="" aria-hidden="true" width={640} height={139}/></span>
      <button style={buttonStyle} onClick={onBack} disabled={busy||textBusy}>Full editor</button><span style={{flex:1}}/>
      <button style={buttonStyle} onClick={()=>void openPdf()} disabled={busy||textBusy}>Open PDF</button>
      <button style={buttonStyle} onClick={()=>void saveCopy()} disabled={!opened||busy||textBusy}>Save a Copy</button>
      <button style={buttonStyle} onClick={()=>void saveCopy(true)} disabled={!opened||busy||textBusy}>Print PDF</button>
      <button style={buttonStyle} onClick={()=>void undoPdfEdit()} disabled={!opened||busy||!canUndo||textBusy}>Undo</button>
      <button style={buttonStyle} onClick={()=>void redoPdfEdit()} disabled={!opened||busy||!canRedo||textBusy}>Redo</button>
      <button style={buttonStyle} onClick={()=>void closeCurrent()} disabled={!opened||busy||textBusy}>Close</button>
    </header>
    <nav className="studio-menubar native-menubar" aria-label="Native editor categories">
      <div className="studio-tabs">{studioTabs.map(tab=><button key={tab} type="button" aria-pressed={nativeTab===tab} className={nativeTab===tab?'studio-tab active':'studio-tab'} onClick={()=>{setNativeTab(tab);if(tab!=='Annotate'){setFreehandMode(false);freehandPointsRef.current=[];setFreehandPoints([]);}}}><StudioIcon name={({Home:'home',Edit:'draw',Annotate:'comment',Convert:'convert',OCR:'ocr',Pages:'pages',Protect:'protect',Tools:'format'})[tab]} size={16}/>{tab}</button>)}</div>
    </nav>
    {controls}
    {navigation}
    {surface}
    <footer style={{minHeight:34,display:'flex',alignItems:'center',padding:'0 14px',background:'#fff',borderTop:'1px solid #dbe3ed',fontSize:12,color:'#64748b'}}>{status}<span style={{flex:1}}/><span>←/→ or PgUp/PgDn: pages · +/- or Ctrl+wheel on page: zoom</span></footer>
  </main>;
}

const studioIconPaths: Record<string,string> = {"open":"M3 7h6l2 2h10v10H3z M3 7V5h7l2 2","save":"M4 3h13l3 3v15H4z M8 3v7h9V3 M8 21v-7h8v7","download":"M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5","select":"m5 3 14 10-7 1-3 7z","text":"M4 5h16M12 5v15M8 20h8","add":"M3 5h14M10 5v14M7 19h6M19 12v8m-4-4h8","whiteout":"m4 14 10-11 6 6-10 11H8z M4 14l6 6","erase":"m4 13 10-10 7 7-10 10H8zM9 20h12","comment":"M3 4h18v13H10l-5 4v-4H3z M7 9h10m-10 4h7","draw":"m4 20 2-6L17 3l4 4L10 18z","rotate":"M20 8a8 8 0 1 0 1 6M20 3v5h-5","delete":"M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7","split":"M8 9l12 12M16 9 4 21M8 9a3 3 0 1 0-4-4 3 3 0 0 0 4 4zm8 0a3 3 0 1 1 4-4 3 3 0 0 1-4 4z","merge":"M3 3h8v8H3zM13 13h8v8h-8zM11 7h6v6M7 11v6h6","convert":"M4 7h16l-4-4m4 14H4l4 4M20 7l-4 4M4 17l4-4","ocr":"M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M7 8h10v8H7z","pages":"M5 3h11l4 4v14H5z M15 3v5h5M8 12h8m-8 4h8","protect":"M12 3 3 7v5c0 5 4 8 9 10 5-2 9-5 9-10V7z M12 8v6m0 3v1","search":"M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm5 12 6 6","hand":"M8 12V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v7c0 4-3 6-7 6-3 0-5-2-7-5l-3-5a2 2 0 0 1 3-2z","undo":"M9 4 3 10l6 6M3 10h11a6 6 0 0 1 6 6","redo":"m15 4 6 6-6 6m6-6H10a6 6 0 0 0-6 6","format":"M4 4h13v7H4zM17 7h3v7h-7v7","upload":"M5 3h10l5 5v13H5zM14 3v6h6M12 17v-6m-3 3 3-3 3 3","home":"m3 11 9-8 9 8v10h-7v-7h-4v7H3z","book":"M5 3h14v18l-7-4-7 4z","history":"M3 12a9 9 0 1 0 3-7M3 3v6h6M12 7v6l4 2"};
Object.assign(studioIconPaths,{"print":"M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6z M17 11h1","image":"M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 5M15 8h2","highlight":"m4 15 10-11 5 5-10 11H5zM3 21h18","underline":"M6 3v9a6 6 0 0 0 12 0V3M4 21h16","strike":"M6 6c0-5 12-5 12 0M6 18c0 5 12 5 12 0M3 12h18","extract":"M4 9V4h5M15 4h5v5M4 15v5h5M15 20h5v-5M8 16l8-8m-5 0h5v5","form":"M4 3h16v18H4zM8 8h2m3 0h3M8 12h2m3 0h3M8 16h2m3 0h3","attachment":"M8 13l7-7a4 4 0 0 1 6 6l-9 9a6 6 0 0 1-8-8l9-9M8 13a2 2 0 0 0 3 3l7-7","spark":"M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4z","settings":"M10.3 2.5h3.4l.6 2.5 1.8.8 2.2-1.4 2.4 2.4-1.4 2.2.8 1.8 2.5.6v3.4l-2.5.6-.8 1.8 1.4 2.2-2.4 2.4-2.2-1.4-1.8.8-.6 2.5h-3.4l-.6-2.5-1.8-.8-2.2 1.4-2.4-2.4 1.4-2.2-.8-1.8-2.5-.6v-3.4l2.5-.6.8-1.8-1.4-2.2 2.4-2.4 2.2 1.4 1.8-.8.6-2.5Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"});
// Original artwork comparison uses PDF.js, not a browser PDF-plugin iframe.
const OCR_COMPARE_MAX_BYTES=100*1024*1024;
function OcrOriginalPane({file,page,onClose}:{file:File;page:number;onClose:()=>void}){
  const canvasRef=useRef<HTMLCanvasElement>(null);
  const [source,setSource]=useState<any>(null);
  const [notice,setNotice]=useState('Loading original scan…');
  useEffect(()=>{
    let stopped=false;
    let task:any=null;
    setSource(null);setNotice('Loading original scan…');
    void (async()=>{
      try{
        if(file.size>OCR_COMPARE_MAX_BYTES)throw new Error('Original comparison supports PDFs up to 100 MiB.');
        const bytes=await file.arrayBuffer();
        if(stopped)return;
        task=pdfjs.getDocument({data:new Uint8Array(bytes)});
        const pdf=await task.promise;
        if(!stopped)setSource(pdf);
      }catch(error){if(!stopped)setNotice(error instanceof Error?error.message:String(error));}
    })();
    return ()=>{stopped=true;if(task)void task.destroy().catch(()=>undefined);};
  },[file]);
  useEffect(()=>{
    if(!source)return;
    let stopped=false;
    let render:any=null;
    const target=canvasRef.current;
    if(!target)return;
    setNotice('Rendering original page '+page+'…');
    void(async()=>{
      try{
        const original=await source.getPage(page);
        if(stopped)return;
        const base=original.getViewport({scale:1});
        const scale=Math.min(1000/base.width,1600/base.height,Math.sqrt(1800000/(base.width*base.height)));
        if(!Number.isFinite(scale)||scale<=0)throw new Error('Invalid original page dimensions.');
        const viewport=original.getViewport({scale});
        const scratch=window.document.createElement('canvas');
        scratch.width=Math.ceil(viewport.width);scratch.height=Math.ceil(viewport.height);
        try{
          const context=scratch.getContext('2d');if(!context)throw new Error('Original page canvas unavailable.');
          render=original.render({canvasContext:context,viewport});await render.promise;
          if(stopped)return;
          target.width=scratch.width;target.height=scratch.height;
          const visible=target.getContext('2d');if(!visible)throw new Error('Original preview unavailable.');
          visible.drawImage(scratch,0,0);setNotice('');
        }finally{scratch.width=0;scratch.height=0;}
      }catch(error){if(!stopped)setNotice(error instanceof Error?error.message:String(error));}
    })();
    return ()=>{stopped=true;if(render)render.cancel();target.width=0;target.height=0;};
  },[source,page]);
  return <section className="ocr-original-pane"><div className="ocr-pane-heading"><b>Original scanned PDF · Page {page}</b><button type="button" onClick={onClose}>Close comparison</button></div><div className="ocr-original-raster">{notice&&<p role="status">{notice}</p>}<canvas ref={canvasRef} aria-label={'Original scanned PDF page '+page} style={{display:notice?'none':'block'}}/></div></section>;
}

function StudioIcon({name,size=24}:{name:string;size?:number}) {return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={studioIconPaths[name]||studioIconPaths.pages}/></svg>;}
const studioTabs = ['Home','Edit','Annotate','Convert','OCR','Pages','Protect','Tools'] as const;
type StudioTab = typeof studioTabs[number];
function WebApp({ onOpenLargePdf, large }: { large?:LargeView; onOpenLargePdf?: (prepared?: PreparedNativePdf) => void }) {
  const openingLocalFile = useRef(false);
  const isDesktopOffline=Boolean(window.proPdfDesktop);
  const [prefs,setPrefs]=useState<StudioPrefs>(readPrefs);
  const [prefsDraft,setPrefsDraft]=useState<StudioPrefs>(()=>({...prefs}));
  const [prefsNotice,setPrefsNotice]=useState('');
  function changePref<K extends keyof StudioPrefs>(key:K,value:StudioPrefs[K]){setPrefsDraft(old=>({...old,[key]:value}));setPrefsNotice('');}
  const [document, setDocument] = useState<PdfDocument | null>(null);
  const [cleaning,setCleaning]=useState<'cleanup'|null>(null);
  const objectGuard=useRef(false);
  const objectOrigin=useRef<any>(null);
  const [objectHistory,setObjectHistory]=useState<{undo:PdfDocument[];redo:PdfDocument[]}>({undo:[],redo:[]});
  const [objectEdited,setObjectEdited]=useState(false);

  const [pageToken,setPageToken] = useState('');
  const browsing = !document ? large : undefined;
  const [markupMode,setMarkupMode] = useState<'ink'|'highlight'|'underline'|'strike'>('ink');
  const imageFileRef = useRef<HTMLInputElement>(null);
  const attachmentFileRef = useRef<HTMLInputElement>(null);
  const [attachmentItems,setAttachmentItems] = useState<Array<{name:string;content:Uint8Array}>>([]);
  const [formFields,setFormFields] = useState<Array<{name:string;kind:string;value:string;options?:string[]}>>([]);
  const [protectDialog,setProtectDialog] = useState(false);
  const [pdfPassword,setPdfPassword] = useState('');
  const [ownerPassword,setOwnerPassword] = useState('');
  const [protectPrint,setProtectPrint] = useState(true);
  const [protectCopy,setProtectCopy] = useState(true);
  const [protectEdit,setProtectEdit] = useState(true);
  const [ribbonTab,setRibbonTab] = useState<StudioTab>('Home');
  const [toolQuery,setToolQuery] = useState('');
  const [recentFiles,setRecentFiles] = useState<Array<{file:File;pages:number;opened:number}>>([]);
  const toolSearchRef = useRef<HTMLInputElement>(null);
  useEffect(()=>{const handler=(e:KeyboardEvent)=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();toolSearchRef.current?.focus();}};window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);},[]);
  const showRibbonTool = (label:string,tabs:StudioTab[]) => toolQuery.trim()?label.toLowerCase().includes(toolQuery.trim().toLowerCase()):ribbonTab==='Tools'||tabs.includes(ribbonTab);
  const sourceFileHandleRef = useRef<any>(null);
  const documentInputRef = useRef<HTMLInputElement>(null);
  const [cloudUser, setCloudUser] = useState<{id:string;email?:string}|null>(null);
  const [page, setPage] = useState(1);
  const [pageNumberInput, setPageNumberInput] = useState('1');
  const [moveDestinationInput, setMoveDestinationInput] = useState('1');
  const [continuousView, setContinuousView] = useState(prefs.continuous);
  const [continuousUrl, setContinuousUrl] = useState('');
  const [zoom, setZoom] = useState(prefs.zoom);
  const [fitZoom, setFitZoom] = useState(100);
  const [tool, setTool] = useState<'select'|'select-text'|'edit'|'text'|'comment'|'draw'|'erase'|'whiteout'|'object'>(prefs.startTool);
  const [isPanning, setIsPanning] = useState(false);
  const [panOffset, setPanOffset] = useState({x:0,y:0});
  const panRef = useRef<{pointerId:number;startX:number;startY:number;startOffset:{x:number;y:number}}|null>(null);
  const [annotations, setAnnotations] = useState<TextAnnotation[]>([]);
  const [comments, setComments] = useState<PdfComment[]>([]);
  const [selectedCommentId, setSelectedCommentId] = useState<string | null>(null);
  const selectedComment = useMemo(() => comments.find(comment => comment.id === selectedCommentId) || null, [comments, selectedCommentId]);
  function updateComment(id: string, patch: Partial<PdfComment>) { setComments(old => old.map(comment => comment.id === id ? { ...comment, ...patch } : comment)); }
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);
  const [drawColor, setDrawColor] = useState(prefs.drawColor);
  const [eraseBrushColor, setEraseBrushColor] = useState(prefs.eraseColor);
  const [searchHighlights, setSearchHighlights] = useState<PdfTextHit[]>([]);
  const [downloadFallback, setDownloadFallback] = useState<{url:string;name:string}|null>(null);
  const [drawWidth, setDrawWidth] = useState(prefs.drawWidth);
  const [eraseBrushWidth, setEraseBrushWidth] = useState(prefs.eraseWidth);
  const drawingRef = useRef<DrawStroke | null>(null);
  const drawingBaseRef = useRef<EditorSnapshot | null>(null);
  const whiteoutDragRef = useRef<{start:{x:number;y:number};current:{x:number;y:number};page:number}|null>(null);
  const [whiteoutDraft, setWhiteoutDraft] = useState<{x:number;y:number;w:number;h:number}|null>(null);
  const undoRef = useRef<EditorSnapshot[]>([]);
  const redoRef = useRef<EditorSnapshot[]>([]);
  const lastSnapshotRef = useRef<EditorSnapshot | null>(null);
  const applyingHistoryRef = useRef(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cropEditor, setCropEditor] = useState<{id:string;imageData:string;imageWidth:number;imageHeight:number;left:number;top:number;right:number;bottom:number}|null>(null);
  const [cropDragCorner, setCropDragCorner] = useState<'tl'|'tr'|'bl'|'br'|null>(null);
  const [historyItems, setHistoryItems] = useState<EditorHistoryItem[]>([]);
  const copiedAnnotationRef = useRef<TextAnnotation | null>(null);
  const copiedPdfTextRef = useRef<{text:string;page:number;hit:PdfTextHit|null;sourceFile:File|null;bounds:{x:number;y:number;w:number;h:number}|null} | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [font, setFont] = useState(prefs.font);
  const [showFontFamilyList, setShowFontFamilyList] = useState(false);
  const [fontFamilyQuery, setFontFamilyQuery] = useState('');
  const [fontSize, setFontSize] = useState(prefs.fontSize);
  const [fontSizeInput, setFontSizeInput] = useState(String(prefs.fontSize));
  const [fontColor, setFontColor] = useState(prefs.fontColor);
  const [fontAssets, setFontAssets] = useState<Record<string, Uint8Array>>({});
  const [activeStyleId, setActiveStyleId] = useState('body');
  const [formatPainterStyle, setFormatPainterStyle] = useState<{font:string;size:number;color:string;bold:boolean;italic:boolean;underline:boolean;align:'left'|'center'|'right'}|null>(null);
  const [formatPainterActive, setFormatPainterActive] = useState(false);
  // Synchronous one-shot guard: a copied style can be pasted only once.
  const formatPainterArmedRef = useRef(false);
  const [formatPainterSourceHit, setFormatPainterSourceHit] = useState<PdfTextHit | null>(null);
  const formatPainterSelectingRef = useRef(false);
  const formatPainterSelectionHitsRef = useRef<PdfTextHit[]>([]);
  const formatPainterDidDragRef = useRef(false);
  const [commentDraft, setCommentDraft] = useState('');
  const [contextMenu, setContextMenu] = useState<{x:number;y:number;hit:PdfTextHit|null;annotation:TextAnnotation|null;point:{x:number;y:number}}|null>(null);
  const [pageContextMenu, setPageContextMenu] = useState<{x:number;y:number;page:number}|null>(null);
  const [mergeFiles, setMergeFiles] = useState<File[]>([]);
  const pageDragRef = useRef<number | null>(null);
  const [pdfDropTarget,setPdfDropTarget]=useState<{page:number;side:'above'|'below'}|null>(null);
  const [insertingPdf,setInsertingPdf]=useState(false);
  const insertionLockRef=useRef(false);
  useEffect(()=>{
    const clear=()=>setPdfDropTarget(null);
    const outside=(e:DragEvent)=>{if(e.dataTransfer?.types.includes('Files')&&!(e.target instanceof Element&&e.target.closest('.page-mini-wrap')))clear();};
    window.addEventListener('dragover',outside);window.addEventListener('drop',clear);window.addEventListener('dragend',clear);
    return()=>{window.removeEventListener('dragover',outside);window.removeEventListener('drop',clear);window.removeEventListener('dragend',clear);};
  },[]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('Open a PDF to start editing.');
  const [activePanel, setActivePanel] = useState<'pages'|'bookmarks'|'outline'|'search'|'history'|'ocr'|'comments'|'forms'|'attachments'|'ai'|'settings'>('pages');
  const [showLeftPanel, setShowLeftPanel] = useState(prefs.leftPanel);
  const [showRightPanel, setShowRightPanel] = useState(prefs.rightPanel);
  const [leftPanelWidth, setLeftPanelWidth] = useState(prefs.leftWidth);
  const [rightPanelWidth, setRightPanelWidth] = useState(prefs.rightWidth);
  const [resizingPanel, setResizingPanel] = useState<'left'|'right'|null>(null);
  const [zoomInput, setZoomInput] = useState(String(prefs.zoom));
  const [bookmarks, setBookmarks] = useState<Array<{title:string; page:number}>>([]);
  const [textHits, setTextHits] = useState<PdfTextHit[]>([]);
  const [continuousHits, setContinuousHits] = useState<PdfTextHit[]>([]);
  const continuousCanvasRefs = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const thumbnailCanvasRefs = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Array<{page:number;text:string}>>([]);
  const [ocrPages, setOcrPages] = useState<Record<number,string>>({});
  const [ocrWords, setOcrWords] = useState<Record<number,OcrWord[]>>({});
  const [ocrLanguage, setOcrLanguage] = useState(prefs.ocrLanguage);
  const [ocrScale, setOcrScale] = useState(prefs.ocrScale);
  const [fullOcrRange,setFullOcrRange]=useState('');
  const [fullOcrLayout,setFullOcrLayout]=useState<'11'|'3'|'6'>('11');
  const [ocrExportFonts,setOcrExportFonts]=useState<Array<{name:string;bytes:Uint8Array}>>([]);
  async function chooseOcrExportFonts(files:FileList|null){
    if(!files?.length)return;
    try{
      if(files.length>4)throw new Error('Choose up to four Unicode font files.');
      const selected=Array.from(files);
      if(selected.some(file=>!/\.(ttf|otf)$/i.test(file.name)||file.size<1||file.size>20*1024*1024))throw new Error('Choose TTF or OTF fonts, each no larger than 20 MB.');
      const loaded=await Promise.all(selected.map(async file=>({name:file.name,bytes:new Uint8Array(await file.arrayBuffer())})));
      // Local fonts stay in this editor session and are not uploaded.
      setOcrExportFonts(loaded);
      setStatus('Loaded '+loaded.length+' local OCR export font(s). Font coverage is checked during PDF export.');
    }catch(error){setStatus(error instanceof Error?error.message:String(error));}
  }
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrCompareMode, setOcrCompareMode] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const autoOcrOutputFileRef = useRef<File | null>(null);
  const autoOcrStartedFileRef = useRef<File | null>(null);
  const resizeRef = useRef<ResizeSession | null>(null);
  const moveRef = useRef<ResizeSession | null>(null);
  const commentMoveRef = useRef<{id:string;startX:number;startY:number;start:{x:number;y:number};pageWidth:number;pageHeight:number;cardWidth:number;cardHeight:number}|null>(null);
  const connectorMoveRef = useRef<{id:string;pageLeft:number;pageTop:number;pageWidth:number;pageHeight:number}|null>(null);
  const pageSizeRef = useRef({ width: 0, height: 0 });
  const pageMetricsRef = useRef<Map<number, {width:number;height:number;scale:number}>>(new Map());
  const selected = useMemo(() => annotations.find(a => a.id === selectedId) || null, [annotations, selectedId]);
  useEffect(() => { setPageNumberInput(String(page)); }, [page, document?.pages]);
  // Keep the active thumbnail visible while the user scrolls through a long PDF.
  useEffect(() => {
    if (!document || activePanel !== 'pages' || !showLeftPanel) return;
    const thumbnail = thumbnailCanvasRefs.current.get(page);
    const item = thumbnail?.closest<HTMLElement>('.page-mini-wrap');
    item?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' });
  }, [page, document?.pages, activePanel, showLeftPanel]);
  function scrollToContinuousPage(targetPage: number) {
    if (!continuousView || !document) return;
    // Scroll the actual page inside the continuous viewer, not just update the
    // page counter. scrollIntoView also works when the viewer is nested.
    requestAnimationFrame(() => {
      const container = stageRef.current;
      const pageElement = container?.querySelector<HTMLElement>('.continuous-page-stage[data-page="' + targetPage + '"]');
      if (pageElement) pageElement.scrollIntoView({ block: 'start', behavior: 'auto' });
    });
  }
  function navigateToPage(targetPage: number) {
    if (!document) return;
    const target = Math.max(1, Math.min(document.pages, Math.trunc(targetPage)));
    setPage(target);
    setPageNumberInput(String(target));
    scrollToContinuousPage(target);
  }
  function commitPageNumber(value = pageNumberInput) {
    if (!document) return;
    const parsed = Number(value.trim());
    if (!value.trim() || !Number.isFinite(parsed)) { setPageNumberInput(String(page)); return; }
    navigateToPage(parsed);
  }
  // Keep scroll-driven page detection passive: only explicit page navigation
  // should force a scroll position, otherwise scrolling would snap every page.
  useEffect(() => {
    if (!continuousView || !document) return;
    const container = stageRef.current;
    const pageElement = container?.querySelector<HTMLElement>('.continuous-page-stage[data-page="' + page + '"]');
    if (container && pageElement) {
      const containerRect = container.getBoundingClientRect();
      const pageRect = pageElement.getBoundingClientRect();
      if (pageRect.top < containerRect.top || pageRect.top > containerRect.bottom) {
        pageElement.scrollIntoView({ block: 'start', behavior: 'auto' });
      }
    }
  }, [page, continuousView, document?.pages]);
  function syncPageFromContinuousScroll(event: React.UIEvent<HTMLDivElement>) {
    const container = event.currentTarget;
    const rect = container.getBoundingClientRect();
    const markerY = rect.top + Math.min(80, rect.height * 0.2);
    const pageStages = Array.from(container.querySelectorAll<HTMLElement>('.continuous-page-stage[data-page]'));
    let visiblePage = page;
    let smallestDistance = Number.POSITIVE_INFINITY;
    for (const stage of pageStages) {
      const stageRect = stage.getBoundingClientRect();
      if (stageRect.bottom < rect.top || stageRect.top > rect.bottom) continue;
      const distance = Math.abs(stageRect.top - markerY);
      if (distance < smallestDistance) {
        smallestDistance = distance;
        visiblePage = Number(stage.dataset.page) || page;
      }
    }
    if (visiblePage !== page) setPage(visiblePage);
  }
  useEffect(() => { setFontSizeInput(String(selected?.size ?? fontSize)); }, [selected?.size, fontSize]);
  useEffect(() => {
    if (!document) { setContinuousUrl(''); return; }
    const url = URL.createObjectURL(new Blob([document.bytes], { type: 'application/pdf' }));
    setContinuousUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [document]);

  // OCR is intentionally user-triggered from the OCR panel; opening a PDF never starts it.

  useEffect(() => {
    if (isDesktopOffline || !supabase) return;
    void supabase.auth.getSession().then(({data}) => setCloudUser(data.session?.user ? {id:data.session.user.id,email:data.session.user.email} : null));
    const {data:{subscription}} = supabase.auth.onAuthStateChange((_event,session) => setCloudUser(session?.user ? {id:session.user.id,email:session.user.email} : null));
    return () => subscription.unsubscribe();
  }, []);
  async function signInOrUp() {
    if (!supabase) { setStatus('Cloud service is not configured.'); return; }
    const email = window.prompt('Enter your email address:'); if (!email) return;
    const password = window.prompt('Enter your password (minimum 6 characters):'); if (!password) return;
    try { setBusy(true); const createAccount = window.confirm('OK creates a new account; Cancel signs in.'); const result = createAccount ? await supabase.auth.signUp({email,password,options:{emailRedirectTo:window.location.origin}}) : await supabase.auth.signInWithPassword({email,password}); if (result.error) throw result.error; setStatus(createAccount && !result.data.session ? 'Account created. Check your email to confirm it.' : 'Signed in to ProPDF Cloud.'); }
    catch(error) { setStatus(error instanceof Error ? error.message : 'Authentication failed.'); } finally { setBusy(false); }
  }
  async function saveToCloud() {
    if (!document) { setStatus('Open a PDF before saving to cloud.'); return; }
    if (!supabase) { setStatus('Cloud service is not configured.'); return; }
    if (!cloudUser) { await signInOrUp(); return; }
    if (document.bytes.byteLength > 50*1024*1024) { setStatus('PDF exceeds the 50 MB cloud limit.'); return; }
    setBusy(true); setStatus('Saving PDF and edit progress to your private cloud…');
    try { const safeName=document.file.name.replace(/[^a-zA-Z0-9._-]/g,'_'); const path=cloudUser.id+'/'+crypto.randomUUID()+'-'+safeName; const upload=await supabase.storage.from('pdf-documents').upload(path,new Blob([document.bytes.slice(0)],{type:'application/pdf'}),{contentType:'application/pdf'}); if(upload.error) throw upload.error; const record=await supabase.from('saved_documents').insert({user_id:cloudUser.id,file_name:document.file.name,storage_path:path,file_size:document.bytes.byteLength,editor_state:{page,zoom,annotations,comments,strokes,ocrPages,ocrWords}}); if(record.error) { await supabase.storage.from('pdf-documents').remove([path]); throw record.error; } setStatus('Saved privately to ProPDF Cloud with your current edits.'); }
    catch(error) { setStatus(error instanceof Error ? 'Cloud save failed: '+error.message : 'Cloud save failed.'); } finally { setBusy(false); }
  }
  async function openFromCloud() {
    if (!supabase || !cloudUser) { await signInOrUp(); return; }
    setBusy(true);
    try { const {data,error}=await supabase.from('saved_documents').select('file_name,storage_path,editor_state,created_at').order('created_at',{ascending:false}).limit(30); if(error) throw error; if(!data?.length) { setStatus('No cloud documents found.'); return; } const promptText='Choose document number:\n'+data.map((item,index)=>(index+1)+'. '+item.file_name+' — '+new Date(item.created_at).toLocaleString()).join('\n'); const choice=window.prompt(promptText,'1'); if(choice===null) return; const record=data[Number(choice)-1]; if(!record) throw new Error('Invalid document number.'); const downloaded=await supabase.storage.from('pdf-documents').download(record.storage_path); if(downloaded.error) throw downloaded.error; await openPdf(new File([downloaded.data],record.file_name,{type:'application/pdf'})); const state=record.editor_state as any; setAnnotations(state.annotations||[]); setComments(state.comments||[]); setStrokes(state.strokes||[]); setOcrPages(state.ocrPages||{}); setOcrWords(state.ocrWords||{}); if(state.page) setPage(state.page); if(state.zoom) setZoom(state.zoom); setStatus('Loaded '+record.file_name+' from your private cloud.'); }    catch(error) { setStatus(error instanceof Error ? 'Cloud open failed: '+error.message : 'Cloud open failed.'); } finally { setBusy(false); }
  }
  async function signOutCloud() { if(!supabase) return; const {error}=await supabase.auth.signOut(); setStatus(error ? error.message : 'Signed out of ProPDF Cloud.'); }
  const canUndo = tool==='object'?objectHistory.undo.length>0:undoRef.current.length > 0;
  const canRedo = tool==='object'?objectHistory.redo.length>0:redoRef.current.length > 0;

  useEffect(() => {
    const current: EditorSnapshot = { annotations, comments, strokes };
    if (!lastSnapshotRef.current) { lastSnapshotRef.current = current; setHistoryItems([{id:crypto.randomUUID(),label:'Document opened',createdAt:Date.now(),snapshot:current}]); return; }
    if (applyingHistoryRef.current) { applyingHistoryRef.current = false; lastSnapshotRef.current = current; return; }
    if (drawingRef.current) return;
    // Ignore array copies that contain exactly the same immutable objects.
    // React handlers (including text Done/blur) can create a new array even
    // when no document content changed. Such snapshots are not undo actions.
    const previous = lastSnapshotRef.current;
    const sameItems = <T,>(left: T[], right: T[]) => left.length === right.length && left.every((item, i) => item === right[i]);
    if (sameItems(previous.annotations, current.annotations) &&
        sameItems(previous.comments, current.comments) &&
        sameItems(previous.strokes, current.strokes)) return;
    undoRef.current = [...undoRef.current.slice(-99), lastSnapshotRef.current];
    redoRef.current = [];
    lastSnapshotRef.current = current;
    setHistoryItems(items => [...items.slice(-99), {id:crypto.randomUUID(),label:'Edit step '+(items.length+1),createdAt:Date.now(),snapshot:current}]);
  }, [annotations, comments, strokes]);

  // Persist edit operations locally in IndexedDB. The source PDF itself is never
  // copied into the journal; recovery is offered only when the same file
  // fingerprint (name, size and modified time) is opened again.
  useEffect(() => {
    if (!document||!isDesktopOffline) return;
    const key = document.file.name.toLocaleLowerCase() + '|' + document.file.size + '|' + document.file.lastModified;
    const snapshot: EditorSnapshot = { annotations, comments, strokes };
    let writeInProgress = false;
    const persistSnapshot = () => {
      if (writeInProgress) return;
      writeInProgress = true;
      void writeOfflineJournal(key, snapshot).catch(() => {
        setStatus('Local autosave could not be written. Please save or download your edited PDF.');
      }).finally(() => {
        writeInProgress = false;
      });
    };
    const timer = window.setTimeout(persistSnapshot, 900);
    const onPageHide = () => persistSnapshot();
    const onVisibilityChange = () => {
      if (window.document.visibilityState === 'hidden') persistSnapshot();
    };
    window.addEventListener('pagehide', onPageHide);
    window.document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pagehide', onPageHide);
      window.document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [document?.file.name, document?.file.size, document?.file.lastModified, annotations, comments, strokes]);

  function adoptObjectBytes(bytes:ArrayBuffer,base:PdfDocument,label:string){
    const name=base.file.name.replace(/(?:-objects|-unsigned)?\.pdf$/i,'')+(label==='Unsigned copy'||base.file.name.endsWith('-unsigned.pdf')?'-unsigned.pdf':'-objects.pdf');
    if(!objectEdited)objectOrigin.current=sourceFileHandleRef.current;
    sourceFileHandleRef.current=null;
    setObjectHistory(h=>({undo:[...h.undo.slice(-2),base],redo:[]}));
    setObjectEdited(true);
    setDocument({file:new File([bytes],name,{type:'application/pdf'}),bytes,pages:base.pages});
    setTextHits([]);setContinuousHits([]);setFormatPainterSourceHit(null);setSearchResults([]);setSearchHighlights([]);setSelectedId(null);setEditingTextId(null);
  }
  async function applyInlineObject(hit:ObjectHit,op:ObjectOperation,offset:[number,number],target?:Rect,text?:string){
    if(!document||busy||objectGuard.current||tool!=='object')return;
    if(annotations.length||comments.length||strokes.length||Object.keys(ocrWords).length){setStatus('Save other pending edits before editing PDF objects.');return;}
    if(op==='copy'&&(hit.kind==='Stamp'||hit.kind==='Ink'||hit.key.startsWith('x'))&&!window.confirm('Duplicate this object in a separate edited copy? Only copy graphics, stamps or handwriting you are authorized to reproduce. This does not transfer any digital signature or approval.'))return;
    if(hit.key.startsWith('g')&&!window.confirm((op==='move'?'Move':op==='resize'?'Resize':'Delete')+' the entire selected graphic? Only independent objects can be edited safely.'))return;
    objectGuard.current=true;setBusy(true);const base=document,index=page;
    try{
      setStatus('Checking object edit and original layout…');
      const output=await editObject(base.bytes,index,hit,op,offset,target,text);
      await verifyObjectLayout(base.bytes,output,index);
      await verifyObjectPixels(base.bytes,output,index,hit,op==='move'?offset:null,target);
      // Keep the original file separate; the editor now uses the verified PDF bytes.
      adoptObjectBytes(output,base,op);
      setStatus('Object '+({move:'moved',delete:'deleted',resize:'resized',copy:'copied',text:'text updated'}[op])+'. Layout verified. Save or Download a separate edited copy.');
    }catch(e){
      const message=(e as Error).message;
      setStatus(message.includes('OBJECT_PIXEL_AUDIT_FAILED')?'Object was not changed because nearby content could not be preserved. Select a smaller independent graphic or use Clean marks preview for a flattened mark. Original unchanged.':message.includes('GRAPHIC_REOPEN_AUDIT_FAILED')?'Object edit blocked: the native engine could not verify the regenerated PDF. Original is unchanged. Try another independent object.':'Object edit blocked. '+message);
    }finally{objectGuard.current=false;setBusy(false);}
  }
  async function makeInlineUnsigned(){
    if(!document||busy||objectGuard.current||!window.confirm('Create a separate unsigned working copy? Digital signature fields and their appearances will be removed. The original stays unchanged.'))return;
    objectGuard.current=true;setBusy(true);
    try{const base=document,{output}=await unsignedCopy(base.bytes);adoptObjectBytes(output,base,'Unsigned copy');setStatus('Unsigned working copy created. Original signatures remain valid only on the unchanged original.');}
    catch(e){setStatus('Unsigned copy failed: '+(e as Error).message);}
    finally{objectGuard.current=false;setBusy(false);}
  }
  function inlineObjects(n:number){
    return tool==='object'&&document&&n===page?<InlineObjects key={n} bytes={document.bytes} page={n} busy={busy} status={setStatus} apply={(hit,op,offset,target,text)=>void applyInlineObject(hit,op,offset,target,text)} unsigned={()=>void makeInlineUnsigned()} exit={()=>setTool('select-text')}/>:null;
  }

  useEffect(()=>{if(tool!=='object')setObjectHistory({undo:[],redo:[]});},[tool]);
  function undoEdit() {
    if(insertionLockRef.current||busy)return;
    if(tool==='object'){const previous=objectHistory.undo.at(-1);if(previous&&document){setObjectHistory({undo:objectHistory.undo.slice(0,-1),redo:[...objectHistory.redo,document]});setDocument(previous);setSearchResults([]);setSearchHighlights([]);setStatus('Object edit undone.');}return;}
    const previous = undoRef.current.pop(); if (!previous) return;
    const current: EditorSnapshot = { annotations, comments, strokes };
    redoRef.current.push(current); applyingHistoryRef.current = true;
    setAnnotations(previous.annotations); setComments(previous.comments); setStrokes(previous.strokes);
    lastSnapshotRef.current = previous; setStatus('Last edit undone.');
  }
  function redoEdit() {
    if(insertionLockRef.current||busy)return;
    if(tool==='object'){const next=objectHistory.redo.at(-1);if(next&&document){setObjectHistory({undo:[...objectHistory.undo,document],redo:objectHistory.redo.slice(0,-1)});setDocument(next);setSearchResults([]);setSearchHighlights([]);setStatus('Object edit restored.');}return;}
    const next = redoRef.current.pop(); if (!next) return;
    const current: EditorSnapshot = { annotations, comments, strokes };
    undoRef.current.push(current); applyingHistoryRef.current = true;
    setAnnotations(next.annotations); setComments(next.comments); setStrokes(next.strokes);
    lastSnapshotRef.current = next; setStatus('Edit restored.');
  }

  function restoreHistoryItem(item: EditorHistoryItem) {
    if(insertionLockRef.current)return;
    const current: EditorSnapshot = { annotations, comments, strokes };
    undoRef.current.push(current); redoRef.current = []; applyingHistoryRef.current = true;
    setAnnotations(item.snapshot.annotations); setComments(item.snapshot.comments); setStrokes(item.snapshot.strokes);
    lastSnapshotRef.current = item.snapshot;
    setStatus('Restored '+item.label+'.');
  }

  async function openImageCrop(annotation: TextAnnotation) {
    if (annotation.kind !== 'image' || !annotation.imageData) return;
    try {
      const image = await new Promise<HTMLImageElement>((resolve,reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('Could not load image preview.'));
        element.src = annotation.imageData!;
      });
      setCropEditor({id:annotation.id,imageData:annotation.imageData,imageWidth:image.naturalWidth,imageHeight:image.naturalHeight,left:0,top:0,right:1,bottom:1});
      setCropDragCorner(null);
    } catch(error) {
      setStatus(error instanceof Error?error.message:'Could not open image crop.');
    }
  }

  function moveCropCorner(event: ReactPointerEvent<HTMLElement>, corner: 'tl'|'tr'|'bl'|'br') {
    if (!cropEditor) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds || !bounds.width || !bounds.height) return;
    const x = Math.max(0,Math.min(1,(event.clientX-bounds.left)/bounds.width));
    const y = Math.max(0,Math.min(1,(event.clientY-bounds.top)/bounds.height));
    const minGap = .03;
    setCropEditor(current => {
      if (!current) return current;
      const next = {...current};
      if (corner === 'tl') { next.left=Math.min(x,next.right-minGap); next.top=Math.min(y,next.bottom-minGap); }
      if (corner === 'tr') { next.right=Math.max(x,next.left+minGap); next.top=Math.min(y,next.bottom-minGap); }
      if (corner === 'bl') { next.left=Math.min(x,next.right-minGap); next.bottom=Math.max(y,next.top+minGap); }
      if (corner === 'br') { next.right=Math.max(x,next.left+minGap); next.bottom=Math.max(y,next.top+minGap); }
      next.left=Math.max(0,next.left); next.top=Math.max(0,next.top);
      next.right=Math.min(1,next.right); next.bottom=Math.min(1,next.bottom);
      return next;
    });
  }

  async function applyFourCornerCrop() {
    if (!cropEditor) return;
    const editor = cropEditor;
    const annotation = annotations.find(item => item.id === editor.id);
    if (!annotation) { setCropEditor(null); return; }
    try {
      const image = await new Promise<HTMLImageElement>((resolve,reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('Could not load image for cropping.'));
        element.src = editor.imageData;
      });
      const sx=Math.round(image.naturalWidth*editor.left), sy=Math.round(image.naturalHeight*editor.top);
      const sw=Math.max(1,Math.round(image.naturalWidth*(editor.right-editor.left)));
      const sh=Math.max(1,Math.round(image.naturalHeight*(editor.bottom-editor.top)));
      const canvas=window.document.createElement('canvas');
      canvas.width=sw; canvas.height=sh;
      const context=canvas.getContext('2d');
      if(!context) throw new Error('Image crop is not supported in this browser.');
      context.drawImage(image,sx,sy,sw,sh,0,0,sw,sh);
      const cropped=canvas.toDataURL('image/png');
      const nextX=annotation.x+annotation.w*editor.left, nextY=annotation.y+annotation.h*editor.top;
      const nextW=annotation.w*(editor.right-editor.left), nextH=annotation.h*(editor.bottom-editor.top);
      setAnnotations(old=>old.map(item=>item.id===editor.id?{...item,imageData:cropped,x:nextX,y:nextY,w:nextW,h:nextH}:item));
      setSelectedId(editor.id); setCropEditor(null); setCropDragCorner(null);
      setStatus('Image cropped successfully. Save or Download the PDF to keep the crop.');
    } catch(error) {
      setStatus(error instanceof Error?error.message:'Could not crop this image.');
    }
  }

  async function pasteClipboardImage(file: File) {
    if (!document || !file.type.startsWith('image/')) return;
    try {
      const dataUrl = await new Promise<string>((resolve,reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read the copied image.'));
        reader.onerror = () => reject(new Error('Could not read the copied image.'));
        reader.readAsDataURL(file);
      });
      const dimensions = await new Promise<{width:number;height:number}>((resolve,reject) => {
        const image = new Image();
        image.onload = () => resolve({width:image.naturalWidth,height:image.naturalHeight});
        image.onerror = () => reject(new Error('The clipboard image format could not be opened.'));
        image.src = dataUrl;
      });
      const aspect = dimensions.width / Math.max(1,dimensions.height);
      const width = Math.min(.58, Math.max(.12, aspect >= 1 ? .42 : .42 * aspect));
      const height = Math.min(.62, Math.max(.10, width / Math.max(.05,aspect)));
      const id = crypto.randomUUID();
      const imageAnnotation: TextAnnotation = {
        id, page, kind:'image', imageData:dataUrl, text:'', x:(1-width)/2, y:(1-height)/2,
        w:width, h:height, font:'Arial', size:12, color:'#000000'
      };
      setAnnotations(old => [...old,imageAnnotation]);
      setSelectedId(id); setSelectedCommentId(null); setEditingTextId(null); setTool('select');
      setStatus('Image pasted onto page '+page+'. Drag it to move, use the selection handles to resize, then Save or Download the PDF.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not paste the clipboard image.');
    }
  }

  function copySelectedAnnotation() {
    const annotation = annotations.find(item => item.id === selectedId);
    if (!annotation) return false;
    copiedAnnotationRef.current = {...annotation};
    setStatus('Text box copied. Press Ctrl+V to paste.');
    return true;
  }

  function pasteCopiedAnnotation(point?: {x:number;y:number}) {
    const copied = copiedAnnotationRef.current;
    if (!copied) { setStatus('Copy a text box first.'); return false; }
    const x = point?.x ?? Math.min(1-copied.w, copied.x+.02);
    const y = point?.y ?? Math.min(1-copied.h, copied.y+.02);
    const id = crypto.randomUUID();
    const clone = {...copied,id,x:Math.max(0,Math.min(1-copied.w,x)),y:Math.max(0,Math.min(1-copied.h,y)),sourceHitId:undefined,sourceRect:undefined,originalText:undefined,coverOriginal:false,deletedOriginal:false,formatChanged:false};
    setAnnotations(old=>[...old,clone]); setSelectedId(id); setEditingTextId(null); setTool('edit');
    setStatus('Text box pasted.'); return true;
  }
  const activeStyle: TextStyle = selected ? { id: selected.styleId || activeStyleId, label: TEXT_STYLES.find(style => style.id === selected.styleId)?.label || 'Custom', font:selected.font, size:selected.size, color:selected.color, bold:selected.bold||false, italic:selected.italic||false, underline:selected.underline||false, align:selected.align||'left' } : (TEXT_STYLES.find(style => style.id === activeStyleId) || TEXT_STYLES[6]);

  function resolveFormatPainterFont(source: PdfTextHit | TextAnnotation, isHit: boolean) {
    const hit = isHit ? source as PdfTextHit : null;
    const annotation = isHit ? null : source as TextAnnotation;
    const family = String(hit ? (hit.fontFamily || '') : (annotation?.font || '')).trim();
    const name = String(hit ? (hit.fontName || '') : (annotation?.font || '')).replace(/^[A-Z]{6,8}\+/,'').trim();
    const candidate = family && !/^(sans-serif|serif|monospace|cursive|fantasy)$/i.test(family) ? family : name;
    const normalized = candidate.toLowerCase().replace(/[,_-]+/g,' ').replace(/\\s+/g,' ').trim();
    if (/calibri/.test(normalized)) return 'Calibri';
    if (/aptos/.test(normalized)) return /display/.test(normalized) ? 'Aptos Display' : 'Aptos';
    if (/arial|helvetica/.test(normalized)) return 'Arial';
    if (/verdana/.test(normalized)) return 'Verdana';
    if (/tahoma/.test(normalized)) return 'Tahoma';
    if (/trebuchet/.test(normalized)) return 'Trebuchet MS';
    if (/segoe/.test(normalized)) return 'Segoe UI';
    if (/times|times new roman/.test(normalized)) return 'Times New Roman';
    if (/cambria/.test(normalized)) return 'Cambria';
    if (/georgia/.test(normalized)) return 'Georgia';
    if (/courier|consolas|mono/.test(normalized)) return 'Courier New';
    if (/garamond/.test(normalized)) return 'Garamond';
    if (/palatino/.test(normalized)) return 'Palatino Linotype';
    return isHit ? 'Arial' : (family || 'Arial');
  }

  function copyFormatFromTarget(source: PdfTextHit | TextAnnotation) {
    const isHit = 'fontSize' in source;
    // Copy the style currently visible on the source. For an edited annotation,
    // sourceFontFamily/sourceFontSize describe the PDF's original text and must
    // not override the annotation's current formatting.
    // Native PDF text runs do not carry a reliable colour field from PDF.js.
    // Sample the rendered glyph pixels instead of silently copying black for
    // coloured source text. Edited annotations already have authoritative style.
    const sampledAppearance = isHit ? sampleTextAppearance(source as PdfTextHit) : null;
    const resolvedFamily = resolveFormatPainterFont(source, isHit);
    setFormatPainterStyle({
      // Keep the measured PDF point size and the actual sampled glyph colour.
      // Never replace source properties with generic defaults when metadata exists.
      font: resolvedFamily,
      size: isHit ? Math.max(1, source.fontSize) : source.size,
      color: isHit ? (sampledAppearance?.color || source.color || '#222222') : (source.color || '#222222'),
      bold: !!source.bold,
      italic: !!source.italic,
      underline: !!source.underline,
      align: source.align || 'left'
    });
    setFormatPainterSourceHit(isHit ? source as PdfTextHit : null);
    formatPainterArmedRef.current = true;
    setFormatPainterActive(true);
    setTool('select');
    setEditingTextId(null);
    setSelectedId(isHit ? null : source.id);
    setContextMenu(null);
    setStatus('Format Painter ON: click the destination text once to apply the selected source formatting.');
  }

  function beginFormatPainterSourceSelection(hit: PdfTextHit, event: ReactPointerEvent<HTMLElement>) {
    if ((tool !== 'select' && tool !== 'edit') || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    formatPainterSelectingRef.current = true;
    formatPainterDidDragRef.current = false;
    formatPainterSelectionHitsRef.current = [hit];
    setFormatPainterSourceHit(hit);
    setSelectedId(null);
    setEditingTextId(null);
    setStatus(tool==='edit'?'Drag across the words you want to edit, then release to open them together in one text box.':'Drag across the original word, sentence or lines while holding the left mouse button. Release, then click Format Painter.');
  }

  function extendFormatPainterSourceSelection(hit: PdfTextHit, event: ReactPointerEvent<HTMLElement>) {
    if (!formatPainterSelectingRef.current || event.buttons !== 1) return;
    const hits = formatPainterSelectionHitsRef.current;
    if (!hits.some(item => item.id === hit.id)) {
      hits.push(hit);
      formatPainterDidDragRef.current = true;
      const left = Math.min(...hits.map(item => item.x));
      const top = Math.min(...hits.map(item => item.y));
      const right = Math.max(...hits.map(item => item.x + item.w));
      const bottom = Math.max(...hits.map(item => item.y + item.h));
      const first = hits[0];
      setFormatPainterSourceHit({
        ...first,
        id: 'format-selection-' + hits.map(item => item.id).join('|'),
        text: hits.map(item => item.text).join(' '),
        x: left, y: top, w: right - left, h: bottom - top,
        fontSize: hits.reduce((sum, item) => sum + item.fontSize, 0) / hits.length,
        bold: hits.filter(item => item.bold).length > hits.length / 2,
        italic: hits.filter(item => item.italic).length > hits.length / 2
      });
    }
  }

  function finishFormatPainterSourceSelection() {
    formatPainterSelectingRef.current = false;
    const hits = formatPainterSelectionHitsRef.current;
    if (hits.length > 1 && formatPainterDidDragRef.current) {
      const left = Math.min(...hits.map(item => item.x));
      const top = Math.min(...hits.map(item => item.y));
      const right = Math.max(...hits.map(item => item.x + item.w));
      const bottom = Math.max(...hits.map(item => item.y + item.h));
      const first = hits[0];
      const merged: PdfTextHit = {
        ...first,
        id: 'multi-edit-' + hits.map(item => item.id).join('|'),
        text: hits.map(item => item.text).join(' '),
        x: left, y: top, w: right - left, h: bottom - top,
        sourceRects: hits.map(item=>({x0:item.x,y0:item.y,x1:item.x+item.w,y1:item.y+item.h})),
        fontSize: hits.reduce((sum, item) => sum + item.fontSize, 0) / hits.length,
        bold: hits.filter(item => item.bold).length > hits.length / 2,
        italic: hits.filter(item => item.italic).length > hits.length / 2
      };
      if (tool==='edit') {
        formatPainterSelectionHitsRef.current=[];
        formatPainterDidDragRef.current=true;
        editExistingText(merged);
        setStatus('Multiple selected words opened together. Edit the complete phrase, then click Done');
      } else {
        setFormatPainterSourceHit(merged);
        setStatus('Original text selection captured (' + hits.length + ' text blocks). Click Format Painter, then click the destination text box');
      }
    }
  }

  function startFormatPainter() {
    if (formatPainterActive) {
      formatPainterArmedRef.current = false;
      setFormatPainterActive(false);
      setFormatPainterSourceHit(null);
      setFormatPainterStyle(null);
      setStatus('Format Painter cancelled.');
      return;
    }
    if (formatPainterSourceHit) { copyFormatFromTarget(formatPainterSourceHit); return; }
    if (!selected) {
      setStatus('Select a source text or text box first, then click Format Painter.');
      return;
    }
    copyFormatFromTarget(selected);
  }

  function applyFormatPainterToHit(hit: PdfTextHit) {
    if (!formatPainterArmedRef.current || !formatPainterActive || !formatPainterStyle) return false;
    const existing = annotations.find(item => item.sourceHitId === hit.id);
    if (existing) return applyFormatPainter(existing);
    // Consume the copied format immediately so a second destination cannot reuse it.
    formatPainterArmedRef.current = false;
    const appearance = sampleTextAppearance(hit);
    const id = crypto.randomUUID();
    const style = formatPainterStyle;
    const x = Math.max(0, hit.x), y = Math.max(0, hit.y);
    const replacement: TextAnnotation = {
      id, page: hit.page, text: hit.text, originalText: hit.text,
      sourceRect: { x0: hit.x, y0: hit.y, x1: hit.x + hit.w, y1: hit.y + hit.h },
      x, y, w: Math.min(1-x, Math.max(hit.w,.012)), h: Math.min(1-y, Math.max(hit.h,.012)),
      maskColor: appearance.maskColor, font: style.font || 'Arial',
      size: style.size, color: style.color || appearance.color || '#222222',
      bold: !!style.bold, italic: !!style.italic, underline: !!style.underline,
      align: style.align || 'left', coverOriginal: true, formatChanged: true, sourceHitId: hit.id,
      sourceFontName: hit.fontName, sourceFontFamily: hit.fontFamily,
      sourceFontSize: hit.fontSize, ocrRebuilt: hit.id.startsWith('ocr-')
    };
    setAnnotations(old => [...old, replacement]);
    setSelectedId(id);
    setEditingTextId(null);
    setPage(hit.page);
    // Match Word's single-click Format Painter: apply once, then return to normal selection.
    setFormatPainterActive(false);
    setFormatPainterSourceHit(null);
    setFormatPainterStyle(null);
    setStatus('Formatting applied. Format Painter is OFF.');
    return true;
  }

  function applyFormatPainter(target: TextAnnotation) {
    // The destination may already be selected when its context menu is opened.
    // Do not reject it merely because selectedId matches the destination.
    if (!formatPainterArmedRef.current || !formatPainterActive || !formatPainterStyle) {
      setStatus('Format Painter is not active. Copy formatting from a source text first.');
      return false;
    }
    // Consume the copied format immediately; a new Copy Formatting action is required for the next paste.
    formatPainterArmedRef.current = false;
    const style = {
      font: formatPainterStyle.font || target.font || 'Arial',
      size: Number.isFinite(formatPainterStyle.size) && formatPainterStyle.size > 0 ? formatPainterStyle.size : target.size,
      color: formatPainterStyle.color || target.color || '#222222',
      bold: !!formatPainterStyle.bold,
      italic: !!formatPainterStyle.italic,
      underline: !!formatPainterStyle.underline,
      align: formatPainterStyle.align || 'left' as const,
      styleId: undefined
    };
    // A native-PDF text edit starts as a transparent overlay so the original
    // glyphs remain visible. Merely changing the overlay's CSS leaves those
    // original glyphs untouched, making Format Painter appear to do nothing.
    // Promote that destination to a real replacement: mask its original glyphs
    // and render the annotation using the copied style in both canvas and export.
    setAnnotations(old => old.map(item => item.id === target.id
      ? {
          ...item,
          ...style,
          formatChanged: true,
          coverOriginal: item.sourceHitId ? true : item.coverOriginal,
          maskColor: item.maskColor || '#ffffff'
        }
      : item
    ));
    setSelectedId(target.id);
    setEditingTextId(null);
    // Keep the painter active like Excel's double-click Format Painter workflow:
    // the user can apply the same copied formatting to several destinations.
    // Click the Format Painter button again (or press Escape) to exit.
    // One click copies formatting to one destination, as in Microsoft Word.
    setFormatPainterActive(false);
    setFormatPainterSourceHit(null);
    setFormatPainterStyle(null);
    setStatus('Formatting applied. Format Painter is OFF. Right-click another source and choose Copy Formatting before the next paste.');
    return true;
  }

  function applyTextStyle(styleId: string) {
    const preset = TEXT_STYLES.find(style => style.id === styleId);
    if (!preset) return;
    setActiveStyleId(styleId); setFont(preset.font); setFontSize(preset.size); setFontColor(preset.color);
    if (selected) updateAnnotation(selected.id, { styleId, font: preset.font, size: preset.size, color: preset.color, bold: preset.bold, italic: preset.italic, underline: preset.underline, align: preset.align });
  }

  function resizeSelectedBox(dimension: 'w'|'h', amount: number) {
    if (!selected) return;
    const next = Math.max(dimension === 'w' ? .08 : .04, Math.min(dimension === 'w' ? 1-selected.x : 1-selected.y, selected[dimension] + amount));
    if (dimension === 'w') updateAnnotation(selected.id, { w: next });
    else updateAnnotation(selected.id, { h: next });
  }

  function fitSelectedBoxToText() {
    // Use the actively edited annotation first. The toolbar selection can be
    // stale/null when the inline Fit to text button is clicked.
    const targetId = editingTextId || selectedId;
    const target = annotations.find(item => item.id === targetId) || selected;
    if (!target) {
      setStatus('Select or edit a text box first.');
      return;
    }
    const canvas = window.document.createElement('canvas');
    const context = canvas.getContext('2d');
    const pageElement = window.document.querySelector(
      (continuousView ? '.continuous-page-stage[data-page="' : '.pdf-page-stage[data-page="') + target.page + '"]'
    ) as HTMLElement | null;
    const pageRect = pageElement?.getBoundingClientRect();
    const metrics = pageMetricsRef.current.get(target.page);
    const pageWidth = pageRect?.width || (continuousView
      ? (continuousCanvasRefs.current.get(target.page)?.clientWidth || metrics?.width || 1)
      : (canvasRef.current?.clientWidth || metrics?.width || 1));
    const pageHeight = pageRect?.height || (continuousView
      ? (continuousCanvasRefs.current.get(target.page)?.clientHeight || metrics?.height || 1)
      : (canvasRef.current?.clientHeight || metrics?.height || 1));
    const scale = metrics?.scale || fitZoom * zoom / 10000;
    const fontPx = Math.max(6, target.size * scale);
    if (!context || pageWidth <= 1 || pageHeight <= 1) {
      setStatus('Could not measure the page. Please wait for it to finish rendering, then try Fit to text again.');
      return;
    }
    context.font = (target.italic ? 'italic ' : '') + (target.bold ? '700 ' : '400 ') + fontPx + 'px "' + target.font + '"';
    const availableWidth = Math.max(12, (1 - target.x) * pageWidth - 8);
    const lines = (target.text || ' ').split(/\r?\n/);
    let visualLineCount = 0;
    let widestLine = 0;
    const measure = (value: string) => context.measureText(value).width;
    for (const sourceLine of lines) {
      if (!sourceLine.length) { visualLineCount += 1; continue; }
      let currentLine = '';
      // Wrap on spaces first, then character-wrap very long words so they
      // cannot remain clipped outside the resized text box.
      for (const word of sourceLine.split(/(\s+)/).filter(Boolean)) {
        if (/^\s+$/.test(word)) {
          if (currentLine && measure(currentLine + word) <= availableWidth) currentLine += word;
          continue;
        }
        let remaining = word;
        while (remaining.length) {
          const candidate = currentLine + remaining;
          if (measure(candidate) <= availableWidth) {
            currentLine = candidate;
            remaining = '';
          } else if (currentLine) {
            widestLine = Math.max(widestLine, measure(currentLine.trimEnd()));
            visualLineCount += 1;
            currentLine = '';
          } else {
            let fitCount = 1;
            while (fitCount < remaining.length && measure(remaining.slice(0, fitCount + 1)) <= availableWidth) fitCount += 1;
            const piece = remaining.slice(0, fitCount);
            widestLine = Math.max(widestLine, measure(piece));
            visualLineCount += 1;
            remaining = remaining.slice(fitCount);
          }
        }
      }
      widestLine = Math.max(widestLine, measure(currentLine.trimEnd()));
      visualLineCount += 1;
    }
    const widthPx = Math.min(availableWidth, Math.max(12, widestLine + 8));
    const heightPx = Math.max(fontPx * 1.25 + 6, visualLineCount * fontPx * 1.2 + 6);
    const nextWidth = Math.min(1 - target.x, widthPx / pageWidth);
    const nextHeight = Math.min(1 - target.y, heightPx / pageHeight);
    setSelectedId(target.id);
    setAnnotations(old => old.map(item => item.id === target.id ? { ...item, w: nextWidth, h: nextHeight } : item));
    setStatus('Text box resized to fit its text. If the text is very long, it wraps within the page width.');
  }

  async function tryNativePreview(source:PdfDocument,index:number,screen:HTMLCanvasElement,cancelled:()=>boolean){
    if(!window.proPdfDesktop||source.bytes.byteLength>192*1024**2||cancelled())return false;
    try{
      const bmp=await window.proPdfDesktop.renderPreviewBytes(new Uint8Array(source.bytes),index-1);
      if(cancelled())return false;
      const image=new Image();
      image.src=ppmToDataUrl(bmp.data);
      await image.decode();
      if(cancelled()||!screen.isConnected)return false;
      const scale=Math.min(900,Math.max(300,(stageRef.current?.clientWidth||760)-40))*zoom/100/bmp.metadata.widthPoints;
      const width=bmp.metadata.widthPoints*scale,height=bmp.metadata.heightPoints*scale;
      screen.width=image.naturalWidth;screen.height=image.naturalHeight;
      screen.style.width=width+'px';screen.style.height=height+'px';
      const slot=screen.closest<HTMLElement>('.continuous-page-stage');
      if(slot){slot.style.width=screen.style.width;slot.style.height=screen.style.height;}
      screen.getContext('2d')!.drawImage(image,0,0);
      if(!slot)pageSizeRef.current={width,height};
      pageMetricsRef.current.set(index,{width,height,scale});
      return true;
    }catch{return false;}
  }

  useEffect(() => {
    let cancelled = false;
    let loadingTask:ReturnType<typeof pdfjs.getDocument>|null=null;
    let activeRender:ReturnType<Awaited<ReturnType<Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>['getPage']>>['render']>|null=null;
    const releaseLoadingTask=async()=>{
      const task=loadingTask;
      loadingTask=null;
      try{await task?.destroy();}catch{/* cancellation must not mask render errors */}
    };
    async function renderPage() {
      if (!document || (continuousView && continuousUrl)) return;
      const screen=canvasRef.current;
      if(screen){screen.width=1;screen.height=1;}
      setTextHits([]);
      try {
        loadingTask = pdfjs.getDocument({ data: new Uint8Array(document.bytes.slice(0)) });
        const pdf = await loadingTask.promise;
        if (cancelled) return;
        const pdfPage = await pdf.getPage(page);
        if(cancelled)return;
        const base = pdfPage.getViewport({ scale: 1 });
        const width = Math.min(900, Math.max(300, (stageRef.current?.clientWidth || 760) - 40));
        const fit = width / base.width;
        setFitZoom(Math.round(fit * 100));
        const viewport = pdfPage.getViewport({ scale: fit * zoom / 100 });
        pageSizeRef.current = { width: viewport.width, height: viewport.height };
        pageMetricsRef.current.set(page, { width: viewport.width, height: viewport.height, scale: viewport.scale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const dpr = rasterScale(viewport.width,viewport.height,window.devicePixelRatio || 1);
        canvas.width = Math.max(1,Math.round(viewport.width * dpr));
        canvas.height = Math.max(1,Math.round(viewport.height * dpr));
        canvas.style.width = viewport.width + 'px';
        canvas.style.height = viewport.height + 'px';
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        activeRender=pdfPage.render({ canvasContext: ctx, viewport });
        await activeRender.promise;
        activeRender=null;
        if(cancelled)return;
        const content = await pdfPage.getTextContent().catch(()=>({items:[],styles:{}}));
        const rawHits: PdfTextHit[] = (content.items as any[])
          .filter(item => typeof item.str === 'string' && item.str.trim() && Array.isArray(item.transform))
          .map((item:any,index:number) => {
            const fontMeta = readPdfFontMetadata(pdfPage, item, content.styles);
            const m = pdfjs.Util.transform(viewport.transform, item.transform);
            const glyphHeight = Math.max(3, Math.hypot(m[2], m[3]));
            const ux = Math.hypot(m[0], m[1]) || 1;
            const vx = Math.hypot(m[2], m[3]) || glyphHeight;
            const glyphWidth = Math.max(1, Number(item.width)>0 ? Number(item.width)*viewport.scale : item.str.length*glyphHeight*.45);
            const uxX = m[0] / ux, uxY = m[1] / ux;
            const vxX = m[2] / vx, vxY = m[3] / vx;
            const x0 = m[4], y0 = m[5];
            const corners = [
              [x0, y0], [x0 + uxX * glyphWidth, y0 + uxY * glyphWidth],
              [x0 + vxX * glyphHeight, y0 + vxY * glyphHeight],
              [x0 + uxX * glyphWidth + vxX * glyphHeight, y0 + uxY * glyphWidth + vxY * glyphHeight]
            ];
            const pad = .25;
            const left = Math.max(0, Math.min(...corners.map(p=>p[0])) - pad);
            const top = Math.max(0, Math.min(...corners.map(p=>p[1])) - pad);
            const right = Math.min(viewport.width, Math.max(...corners.map(p=>p[0])) + pad);
            const bottom = Math.min(viewport.height, Math.max(...corners.map(p=>p[1])) + pad);
            return { id: page + '-' + index, page, text:item.str, x:left/viewport.width, y:top/viewport.height,
              w:Math.max(1/viewport.width,(right-left)/viewport.width), h:Math.max(1/viewport.height,(bottom-top)/viewport.height), baseline:Math.abs(uxY)<.02&&uxX>.99?y0/viewport.height:undefined,
              fontSize:glyphHeight/Math.max(.01,viewport.scale), fontName:fontMeta.fontName, fontFamily:fontMeta.fontFamily, bold:fontMeta.bold, italic:fontMeta.italic, underline:fontMeta.underline, align:'left' };
          });
        const hits=groupNativeHits(rawHits,viewport.width,viewport.height,viewport.scale);
        if (!cancelled && (hits.length || ocrWords[page]?.length)) {
          // Keep native PDF text hit targets AND OCR word targets on mixed pages.
          const recognized = groupOcrWordsToLines(ocrWords[page] || []).map((line, index) => ({
            id: 'ocr-line-' + page + '-' + index, page, text: line.text,
            x: line.x, y: line.y, w: line.w, h: line.h, cleanBackground: line.cleanBackground,
            fontSize: Math.max(7, Math.min(24, line.h * viewport.height * 0.72 / Math.max(.01, viewport.scale)))
          }));
          setTextHits([...hits, ...recognized]);
        } else if (!cancelled && hits.length) {
          setTextHits(hits);
        } else if (!cancelled) {
          // OCR runs only when the user explicitly presses Run OCR.
          setTextHits([]);
          setStatus('No selectable text found on this page. Open OCR and click Run OCR to recognize scanned text.');

        }
      } catch (error) {
        if(cancelled)return;
        if(screen&&await tryNativePreview(document,page,screen,()=>cancelled)){
          setStatus('Page '+page+' loaded with the alternate renderer. Use OCR for scanned text.');
          return;
        }
        if(!cancelled)setStatus(error instanceof Error ? error.message : 'Unable to render PDF page.');
      }finally{
        activeRender=null;
        await releaseLoadingTask();
      }
    }
    void renderPage();
    return () => {
      cancelled=true;
      activeRender?.cancel();
      void releaseLoadingTask();
    };
  }, [document, page, zoom, ocrWords, continuousView, continuousUrl]);

  useEffect(() => {
    if (!document || activePanel!=='pages'||!showLeftPanel) return;
    const viewportAbort=new AbortController();
    let cancelled = false;
    let loadingTask:ReturnType<typeof pdfjs.getDocument>|null=null;
    let activeRender:ReturnType<Awaited<ReturnType<Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>['getPage']>>['render']>|null=null;
    const releaseLoadingTask=async()=>{
      const task=loadingTask;
      loadingTask=null;
      try{await task?.destroy();}catch{/* cancellation must not mask render errors */}
    };
    async function renderPageThumbnails() {
      try {
        loadingTask = pdfjs.getDocument({ data: new Uint8Array(document!.bytes.slice(0)) });
        const pdf = await loadingTask.promise;
        for await(const pageNumber of visiblePages(thumbnailCanvasRefs.current,pdf.numPages,viewportAbort.signal,true)) {
          try{
          if (cancelled) return;
          let canvas = thumbnailCanvasRefs.current.get(pageNumber);
          for (let attempt = 0; !canvas && attempt < 30 && !cancelled; attempt++) {
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
            canvas = thumbnailCanvasRefs.current.get(pageNumber);
          }
          if (cancelled) return;
          if (!canvas) continue;
          const pdfPage = await pdf.getPage(pageNumber);
          if(cancelled)return;
          const base = pdfPage.getViewport({ scale: 1 });
          const scale = Math.min(104 / base.width, 118 / base.height);
          const viewport = pdfPage.getViewport({ scale });
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          canvas.width = Math.max(1, Math.round(viewport.width * dpr));
          canvas.height = Math.max(1, Math.round(viewport.height * dpr));
          canvas.style.width = viewport.width + 'px';
          canvas.style.height = viewport.height + 'px';
          const context = canvas.getContext('2d');
          if (!context) continue;
          context.setTransform(dpr, 0, 0, dpr, 0, 0);
          activeRender=pdfPage.render({ canvasContext: context, viewport });
          await activeRender.promise;
          activeRender=null;
          pdfPage.cleanup();
          if(cancelled)return;
          }catch{if(cancelled)return;activeRender=null;}
        }
      } catch (error) {
        if (!cancelled) setStatus(error instanceof Error ? 'Page thumbnails could not be rendered: ' + error.message : 'Page thumbnails could not be rendered.');
      }finally{
        activeRender=null;
        await releaseLoadingTask();
      }
    }
    void renderPageThumbnails();
    return () => {
      cancelled=true;viewportAbort.abort();
      activeRender?.cancel();
      void releaseLoadingTask();
    };
  }, [document,activePanel,showLeftPanel]);

  useEffect(() => {
    if (!continuousView || !document || !continuousUrl) return;
    const currentDocument = document;
    const viewportAbort=new AbortController();
    let cancelled = false;
    let loadingTask:ReturnType<typeof pdfjs.getDocument>|null=null;
    let activeRender:ReturnType<Awaited<ReturnType<Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>['getPage']>>['render']>|null=null;
    const releaseLoadingTask=async()=>{
      const task=loadingTask;
      loadingTask=null;
      try{await task?.destroy();}catch{/* cancellation must not mask render errors */}
    };
    async function renderAllPages() {
      try {
        loadingTask = pdfjs.getDocument({ data: new Uint8Array(currentDocument.bytes.slice(0)) });
        const pdf = await loadingTask.promise;
        const byPage=new Map<number,PdfTextHit[]>();
        setContinuousHits([]);
        for await(const pageNumber of visiblePages(continuousCanvasRefs.current,pdf.numPages,viewportAbort.signal,false)) {
          try{
          if (cancelled) return;
          // React may still be attaching refs for a long document when this
          // effect starts. Wait for each page canvas instead of silently skipping it.
          let canvas = continuousCanvasRefs.current.get(pageNumber);
          for (let attempt = 0; !canvas && attempt < 30 && !cancelled; attempt++) {
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
            canvas = continuousCanvasRefs.current.get(pageNumber);
          }
          if (cancelled) return;
          if (!canvas) throw new Error('Continuous Scroll could not initialize page ' + pageNumber + ' of ' + pdf.numPages + '. Please switch Continuous Scroll off and on, then retry.');
          const pdfPage = await pdf.getPage(pageNumber);
          if(cancelled)return;
          const base = pdfPage.getViewport({ scale: 1 });
          const availableWidth = Math.min(900, Math.max(300, (stageRef.current?.clientWidth || 760) - 40));
          const fitScale = availableWidth / base.width;
          const viewport = pdfPage.getViewport({ scale: fitScale * zoom / 100 });
          pageMetricsRef.current.set(pageNumber, { width: viewport.width, height: viewport.height, scale: viewport.scale });
          const dpr = rasterScale(viewport.width,viewport.height,Math.min(1.25,window.devicePixelRatio||1));
          canvas.width = Math.max(1,Math.round(viewport.width * dpr));
          canvas.height = Math.max(1,Math.round(viewport.height * dpr));
          canvas.style.width = viewport.width + 'px';
          canvas.style.height = viewport.height + 'px';
          const slot = canvas.closest('.continuous-page-stage') as HTMLElement|null;
          if (slot) { slot.style.width = viewport.width + 'px'; slot.style.height = viewport.height + 'px'; }
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Could not create canvas context for page ' + pageNumber + '.');
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          activeRender=pdfPage.render({ canvasContext: ctx, viewport });
          await activeRender.promise;
          activeRender=null;
          if(cancelled)return;
          const content = await pdfPage.getTextContent().catch(()=>({items:[],styles:{}}));
          const pageHits:PdfTextHit[]=[];
          (content.items as any[]).filter(item => typeof item.str === 'string' && item.str.trim() && Array.isArray(item.transform)).forEach((item:any,index:number) => {
             const fontMeta = readPdfFontMetadata(pdfPage, item, content.styles);
            const m = pdfjs.Util.transform(viewport.transform, item.transform);
            const glyphHeight = Math.max(3, Math.hypot(m[2], m[3]));
            const ux = Math.hypot(m[0], m[1]) || 1, vx = Math.hypot(m[2], m[3]) || glyphHeight;
            const glyphWidth = Math.max(1, Number(item.width)>0 ? Number(item.width)*viewport.scale : item.str.length*glyphHeight*.45);
            const uxX=m[0]/ux, uxY=m[1]/ux, vxX=m[2]/vx, vxY=m[3]/vx, x0=m[4], y0=m[5];
            const corners=[[x0,y0],[x0+uxX*glyphWidth,y0+uxY*glyphWidth],[x0+vxX*glyphHeight,y0+vxY*glyphHeight],[x0+uxX*glyphWidth+vxX*glyphHeight,y0+uxY*glyphWidth+vxY*glyphHeight]];
            const pad=.25;
            const left=Math.max(0,Math.min(...corners.map(p=>p[0]))-pad), top=Math.max(0,Math.min(...corners.map(p=>p[1]))-pad);
            const right=Math.min(viewport.width,Math.max(...corners.map(p=>p[0]))+pad), bottom=Math.min(viewport.height,Math.max(...corners.map(p=>p[1]))+pad);
            pageHits.push({id:pageNumber+'-'+index,page:pageNumber,text:item.str,x:left/viewport.width,y:top/viewport.height,w:Math.max(1/viewport.width,(right-left)/viewport.width),h:Math.max(1/viewport.height,(bottom-top)/viewport.height),baseline:Math.abs(uxY)<.02&&uxX>.99?y0/viewport.height:undefined,fontSize:glyphHeight/Math.max(.01,viewport.scale),fontName:fontMeta.fontName,fontFamily:fontMeta.fontFamily,bold:fontMeta.bold,italic:fontMeta.italic,underline:fontMeta.underline,align:'left'});
          });
          if(cancelled)return;
          const allHits=groupNativeHits(pageHits,viewport.width,viewport.height,viewport.scale);
          const words=ocrWords[pageNumber]||[];
            groupOcrWordsToLines(words).forEach((line, index) => allHits.push({ id:'ocr-line-'+pageNumber+'-'+index, page:pageNumber, text:line.text, x:line.x, y:line.y, w:line.w, h:line.h, cleanBackground:line.cleanBackground, fontSize:Math.max(7, Math.min(24, line.h * (pageMetricsRef.current.get(pageNumber)?.height || 700) * .72 / Math.max(.01, pageMetricsRef.current.get(pageNumber)?.scale || 1))) }));
          byPage.set(pageNumber,allHits);
          if(pdf.numPages>12){
            for(const key of byPage.keys()){
              if(key!==pageNumber&&continuousCanvasRefs.current.get(key)?.width===1)byPage.delete(key);
            }
          }
          setContinuousHits([...byPage.values()].flat());
          pdfPage.cleanup();
          }catch(e){
            if(cancelled)return;
            activeRender=null;
            const target=continuousCanvasRefs.current.get(pageNumber);
            if(target&&await tryNativePreview(currentDocument,pageNumber,target,()=>cancelled))continue;
            if(!cancelled)setStatus('Page '+pageNumber+' could not render. Switch to single-page view to retry.');
          }
        }
      } catch (error) {
        if (!cancelled){
          if(window.proPdfDesktop)setContinuousView(false);
          setStatus(error instanceof Error ? error.message : 'Unable to render continuous PDF pages.');
        }
      }finally{
        activeRender=null;
        await releaseLoadingTask();
      }
    }
    void renderAllPages();
    return () => {
      cancelled=true;viewportAbort.abort();
      activeRender?.cancel();
      void releaseLoadingTask();
    };
  }, [continuousView, continuousUrl, document, zoom, ocrWords]);

  useEffect(() => {
    if (!resizingPanel) return;
    const move = (event: PointerEvent) => {
      if (resizingPanel === 'left') setLeftPanelWidth(Math.max(150, Math.min(520, event.clientX - 82)));
      else setRightPanelWidth(Math.max(230, Math.min(620, window.innerWidth - event.clientX)));
    };
    const stop = () => setResizingPanel(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop, { once: true });
    window.addEventListener('pointercancel', stop, { once: true });
    window.document.body.style.cursor = 'col-resize';
    window.document.body.style.userSelect = 'none';
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      window.document.body.style.cursor = '';
      window.document.body.style.userSelect = '';
    };
  }, [resizingPanel]);

  useEffect(() => {
    // Capture at window level so Chromium never applies its native page zoom.
    // Only wheel gestures originating inside the PDF viewer change PDF zoom.
    const onPdfWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = event.target as Element | null;
      if (!target?.closest('.studio-viewer .studio-scroll')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setZoom(value => Math.max(25, Math.min(500, value + (event.deltaY < 0 ? 10 : -10))));
    };
    window.addEventListener('wheel', onPdfWheel, { passive: false, capture: true });
    window.addEventListener('paste', onPaste, true);
    function onPaste(event: ClipboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT','TEXTAREA','SELECT'].includes(target.tagName))) return;
      const items = Array.from(event.clipboardData?.items || []);
      const imageItem = items.find(item => item.kind === 'file' && item.type.startsWith('image/'));
      const imageFile = imageItem?.getAsFile();
      if (!imageFile) return;
      event.preventDefault();
      event.stopPropagation();
      void pasteClipboardImage(imageFile);
    }
    window.addEventListener('paste', onPaste, true);
    function onKey(event: KeyboardEvent) {
      if(window.document.querySelector('dialog[open]'))return;
      if (browsing) return;
      if(tool==='object'&&(event.key==='Delete'||((event.ctrlKey||event.metaKey)&&['c','v'].includes(event.key.toLowerCase()))))return;
      const target = event.target as HTMLElement | null;
      const isTyping = !!target && (
        target.isContentEditable ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'INPUT' ||
        target.tagName === 'SELECT'
      );
      const command = event.ctrlKey || event.metaKey;
      // Let the active PDF text editor handle Space and Backspace natively.
      // This is a capture-phase global shortcut handler, so return before any
      // editor shortcuts can interfere with typing spaces or deleting chars.
      if (target?.closest('.pdf-annotation textarea') && (event.key === ' ' || event.key === 'Backspace')) return;

      // Save always creates a downloadable, edited PDF. Avoid relying on the
      // optional File System Access API / overwrite permission for Ctrl+S.
      if (command && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        event.stopPropagation();
        if (document && !busy) void exportPdf(false);
        return;
      }
      if (command && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (document && !busy) void confirmAndSavePdf();
        return;
      }

      // In Select Text mode, explicitly copy the browser selection to the
      // system clipboard. The PDF text overlays are positioned spans, and
      // relying only on Chromium's default copy behavior can leave the
      // selection highlighted without placing text on the clipboard.
      if (tool === 'select-text' && command && event.key.toLowerCase() === 'c') {
        const selection = window.getSelection();
        const nativeSelectedText = selection?.toString() || '';
        let selectedText = nativeSelectedText;
        // PDF.js often renders adjacent text runs as separate spans. Browser
        // selection concatenates those spans without the visual word spaces.
        // Read the exact selected substring from each intersected run, then
        // restore spaces from the runs' measured horizontal gaps.
        if (selection && nativeSelectedText.trim()) {
          try {
            const range = selection.getRangeAt(0);
            const fragment = range.cloneContents();
            const selectedRuns = Array.from(fragment.querySelectorAll('[data-source-hit-id]')) as HTMLElement[];
            const allHits = [...continuousHits, ...textHits];
            const runParts = selectedRuns.map(element => {
              const id = element.getAttribute('data-source-hit-id');
              const hit = id ? allHits.find(item => item.id === id) : null;
              return hit ? { text: element.textContent || '', hit } : null;
            }).filter((item): item is {text:string;hit:PdfTextHit} => !!item && !!item.text);
            if (runParts.length > 0) {
              const pageWidth = pageMetricsRef.current.get(runParts[0].hit.page)?.width || 800;
              const scale = pageMetricsRef.current.get(runParts[0].hit.page)?.scale || 1;
              // Keep the source text runs in their original visual order and
              // translate their measured PDF gap into actual whitespace. A
              // single space loses table-column alignment in copied PDF rows.
              selectedText = runParts.reduce((joined, part, index) => {
                if (!index) return part.text;
                const previous = runParts[index - 1].hit;
                const gap = Math.max(0, (part.hit.x - (previous.x + previous.w)) * pageWidth);
                const fontPx = Math.max(1, Math.min(previous.fontSize, part.hit.fontSize) * scale);
                const spaceWidth = Math.max(1.5, fontPx * 0.25);
                const gapSpaces = gap > fontPx * 0.12 ? Math.max(1, Math.min(40, Math.round(gap / spaceWidth))) : 0;
                const needsSeparator = gapSpaces > 0 && !joined.endsWith(' ') && !part.text.startsWith(' ');
                return joined + (needsSeparator ? ' '.repeat(gapSpaces) : '') + part.text;
              }, '');
            }
          } catch { selectedText = nativeSelectedText; }
        }
        if (selectedText.trim()) {
          const anchorElement = selection?.anchorNode instanceof Element ? selection.anchorNode : selection?.anchorNode?.parentElement;
          const hitElement = anchorElement?.closest('[data-source-hit-id]') as HTMLElement | null;
          const hitId = hitElement?.getAttribute('data-source-hit-id');
          const selectedHit = hitId ? [...continuousHits, ...textHits].find(hit => hit.id === hitId) || null : null;
          const selectedHitParts = (() => {
            try {
              const fragment = selection?.getRangeAt(0).cloneContents();
              const elements = Array.from(fragment?.querySelectorAll('[data-source-hit-id]') || []) as HTMLElement[];
              const allHits = [...continuousHits, ...textHits];
              return elements.map(element => allHits.find(item => item.id === element.getAttribute('data-source-hit-id'))).filter((item): item is PdfTextHit => !!item);
            } catch { return selectedHit ? [selectedHit] : []; }
          })();
          const bounds = selectedHitParts.length ? {
            x:Math.min(...selectedHitParts.map(item=>item.x)),
            y:Math.min(...selectedHitParts.map(item=>item.y)),
            w:Math.max(...selectedHitParts.map(item=>item.x+item.w))-Math.min(...selectedHitParts.map(item=>item.x)),
            h:Math.max(...selectedHitParts.map(item=>item.y+item.h))-Math.min(...selectedHitParts.map(item=>item.y))
          } : null;
          copiedPdfTextRef.current = { text:selectedText, page:selectedHit?.page || page, hit:selectedHit, sourceFile:document?.file || null, bounds };
          event.preventDefault();
          event.stopPropagation();
          const fallbackCopy = () => {
            const temporary = window.document.createElement('textarea');
            temporary.value = selectedText;
            temporary.setAttribute('readonly', '');
            temporary.style.position = 'fixed';
            temporary.style.left = '-9999px';
            temporary.style.top = '0';
            window.document.body.appendChild(temporary);
            temporary.select();
            let copied = false;
            try { copied = window.document.execCommand('copy'); } catch { copied = false; }
            temporary.remove();
            setStatus(copied ? 'Selected PDF text copied. Press Ctrl+V to paste.' : 'Copy failed. Please select the text again and press Ctrl+C.');
          };
          if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(selectedText)
              .then(() => setStatus('Selected PDF text copied. Press Ctrl+V to paste.'))
              .catch(fallbackCopy);
          } else {
            fallbackCopy();
          }
          return;
        }
      }

      // Ctrl+B toggles bold on the currently selected PDF text box.
      // Keep native browser behavior in unrelated inputs and form fields.
      if (command && event.key.toLowerCase() === 'b' && selectedId && (!isTyping || !!target?.closest('.pdf-annotation'))) {
        const current = annotations.find(item => item.id === selectedId);
        if (current) {
          event.preventDefault();
          event.stopPropagation();
          updateAnnotation(selectedId, { bold: !current.bold });
          setStatus(!current.bold ? 'Selected text set to Bold.' : 'Bold removed from selected text.');
          return;
        }
      }

      // Keep the browser's native undo while the user is typing in a field;
      // otherwise undo the latest editor operation.
      if(command&&(event.key.toLowerCase()==='y'||(event.key.toLowerCase()==='z'&&event.shiftKey))){if(!isTyping){event.preventDefault();if(!busy)redoEdit();}return;}
      if (command && event.key.toLowerCase() === 'z' && !event.shiftKey) {
        if (!isTyping) {
          event.preventDefault();
          if (!busy) undoEdit();
        }
        return;
      }

      // Text-box clipboard shortcuts take priority when a box is selected.
      // Escape exits text-entry mode so arrows/Delete operate on the whole box.
      if (event.key === 'Escape' && selectedId && editingTextId) {
        event.preventDefault();
        setEditingTextId(null);
        target?.blur();
        setStatus('Text box selected. Use arrow keys to move it; Shift+Arrow moves faster.');
        return;
      }
      if (command && event.key.toLowerCase() === 'c' && selectedId && !window.getSelection()?.toString().trim() && (!isTyping || target?.closest('.pdf-annotation'))) {
        if (copySelectedAnnotation()) { event.preventDefault(); event.stopPropagation(); return; }
      }
      if (command && event.key.toLowerCase() === 'v' && copiedPdfTextRef.current && !isTyping && (tool==='select-text' || tool==='edit' || tool==='select')) {
        event.preventDefault(); event.stopPropagation();
        const copied = copiedPdfTextRef.current;
        if (!document || !copied.sourceFile || copied.sourceFile !== document.file) {
          setStatus('Copied PDF text can only be pasted back into the same open PDF. Reopen the source PDF and copy the text again.');
          return;
        }
        const hit = copied.hit;
        const text = copied.text;
        const id = crypto.randomUUID();
        const bounds = copied.bounds;
        const baseX = bounds?.x ?? (hit ? Math.min(1-.34, hit.x) : .08);
        const baseY = bounds ? Math.min(1-.08, bounds.y + bounds.h + .012) : (hit ? Math.min(1-.08, hit.y + hit.h + .012) : .08);
        const size = Math.max(6, Math.min(36, hit?.fontSize || fontSize));
        // Use the full selected run span for the pasted text box so Done
        // doesn't squeeze a multi-column selection into the first text run.
        const width = Math.max(.12, Math.min(.94, bounds?.w || hit?.w || .34));
        const height = Math.max(.045, Math.min(.3, size / 720 * Math.max(1, text.split('\\n').length) + .025));
        const newText: TextAnnotation = { id, page:copied.page, text, x:Math.max(0,Math.min(1-width,baseX)), y:Math.max(0,Math.min(1-height,baseY)), w:width, h:height, font:hit?.fontFamily || font || 'Arial', size, color:hit?.color || fontColor || '#222222', bold:!!hit?.bold, italic:!!hit?.italic, underline:!!hit?.underline, align:hit?.align || 'left' };
        setAnnotations(old=>[...old,newText]); setSelectedId(id); setEditingTextId(id); setPage(copied.page); setPageNumberInput(String(copied.page)); setTool('edit'); setStatus('Selected PDF text pasted into this PDF on page '+copied.page+'. Move it as needed, then Download or Save to apply it.'); return;
      }
      if (command && event.key.toLowerCase() === 'v' && copiedAnnotationRef.current && !isTyping) {
        event.preventDefault(); event.stopPropagation(); pasteCopiedAnnotation(); return;
      }

      // Typing must never move the PDF object. Escape/Done exits editing;
      // arrows move only a selected object when no text field has focus.
      if (canNudge(tool,selectedId,editingTextId,isTyping,busy,command,event.altKey,event.key)) {
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey ? 0.01 : 0.004;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        setAnnotations(old => old.map(item => item.id === selectedId ? {...item,x:Math.max(0,Math.min(1-item.w,item.x+dx)),y:Math.max(0,Math.min(1-item.h,item.y+dy))} : item));
        return;
      }

      if (event.key === 'Delete' && selectedId && !busy &&
          !isTyping && !editingTextId) {
        // Delete removes the object only outside text entry; inside a textarea it deletes a character.
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        deleteTextBox(selectedId);
        return;
      }
      if (event.key === 'Delete' && formatPainterSourceHit && !selectedId && !busy && !isTyping) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        markNativeTextDeleted(formatPainterSourceHit);
        setFormatPainterSourceHit(null);
        return;
      }

      if (command && event.key === '+') setZoom(z => Math.min(300, z + 10));
      if (command && event.key === '-') setZoom(z => Math.max(25, z - 10));
    }
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('wheel', onPdfWheel, true);
      window.removeEventListener('paste', onPaste, true);
    };
  }, [selectedId, editingTextId, document, busy, annotations, comments, strokes, ocrWords, tool, objectHistory, formatPainterSourceHit]);

  useEffect(() => {
    function moveResize(event: PointerEvent) {
      const movingConnector = connectorMoveRef.current;
      if (movingConnector) {
        const x = Math.max(0, Math.min(1, (event.clientX - movingConnector.pageLeft) / movingConnector.pageWidth));
        const y = Math.max(0, Math.min(1, (event.clientY - movingConnector.pageTop) / movingConnector.pageHeight));
        setComments(old => old.map(item => item.id === movingConnector.id ? {...item, x, y} : item));
        return;
      }
      const movingComment = commentMoveRef.current;
      if (movingComment) {
        const dx = (event.clientX - movingComment.startX) / movingComment.pageWidth;
        const dy = (event.clientY - movingComment.startY) / movingComment.pageHeight;
        const maxX = Math.max(0, 1 - movingComment.cardWidth / movingComment.pageWidth);
        const maxY = Math.max(0, 1 - movingComment.cardHeight / movingComment.pageHeight);
        const boxX = Math.max(0, Math.min(maxX, movingComment.start.x + dx));
        const boxY = Math.max(0, Math.min(maxY, movingComment.start.y + dy));
        setComments(old => old.map(item => item.id === movingComment.id ? {...item,boxX,boxY} : item));
        return;
      }
      const moving = moveRef.current;
      if (moving) {
        const dx = (event.clientX-moving.startX)/moving.pageWidth, dy=(event.clientY-moving.startY)/moving.pageHeight;
        const didDrag = Math.hypot(event.clientX-moving.startX, event.clientY-moving.startY) > 3;
        if(!didDrag)return;
        const x=Math.max(0,Math.min(1-moving.start.w,moving.start.x+dx)), y=Math.max(0,Math.min(1-moving.start.h,moving.start.y+dy));
        setAnnotations(old=>old.map(item=>item.id===moving.id?{...item,x,y,...(didDrag && item.sourceHitId ? {coverOriginal:true} : {})}:item)); return;
      }
      const session = resizeRef.current;
      if (!session) return;
      const dx = (event.clientX - session.startX) / session.pageWidth;
      const dy = (event.clientY - session.startY) / session.pageHeight;
      const a = session.start;
      let x = a.x, y = a.y, w = a.w, h = a.h;
      if (session.edge.includes('e')) w = Math.max(.08, Math.min(1 - x, a.w + dx));
      if (session.edge.includes('s')) h = Math.max(.04, Math.min(1 - y, a.h + dy));
      if (session.edge.includes('w')) {
        const right = a.x + a.w;
        x = Math.max(0, Math.min(right - .08, a.x + dx));
        w = right - x;
      }
      if (session.edge.includes('n')) {
        const bottom = a.y + a.h;
        y = Math.max(0, Math.min(bottom - .04, a.y + dy));
        h = bottom - y;
      }
      setAnnotations(old => old.map(item => item.id === session.id ? { ...item, x, y, w, h } : item));
    }
    function endResize() { resizeRef.current = null; moveRef.current = null; commentMoveRef.current = null; connectorMoveRef.current = null; }
    window.addEventListener('pointermove', moveResize);
    window.addEventListener('pointerup', endResize);
    window.addEventListener('pointercancel', endResize);
    return () => {
      window.removeEventListener('pointermove', moveResize);
      window.removeEventListener('pointerup', endResize);
      window.removeEventListener('pointercancel', endResize);
    };
  }, []);

  function beginConnectorMove(event: ReactPointerEvent<SVGPathElement>, comment: PdfComment) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const stage = (event.currentTarget as SVGPathElement).closest('.pdf-page-stage, .continuous-page-stage') as HTMLElement | null;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    connectorMoveRef.current = { id: comment.id, pageLeft: rect.left, pageTop: rect.top, pageWidth: rect.width, pageHeight: rect.height };
    try { (event.currentTarget as SVGPathElement).setPointerCapture(event.pointerId); } catch {}
  }

  function beginCommentMove(event: ReactPointerEvent<HTMLElement>, comment: PdfComment) {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    event.stopPropagation();
    const stage = (event.currentTarget as HTMLElement).closest('.pdf-page-stage, .continuous-page-stage') as HTMLElement | null;
    const card = (event.currentTarget as HTMLElement).closest('.comment-note') as HTMLElement | null;
    if (!stage || !card) return;
    const pageRect = stage.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    if (!pageRect.width || !pageRect.height) return;
    // Read the rendered position so drag remains correct after zooming/resizing
    // and for comments created by older versions that have no saved boxX/boxY.
    const currentX = (cardRect.left - pageRect.left) / pageRect.width;
    const currentY = (cardRect.top - pageRect.top) / pageRect.height;
    commentMoveRef.current = {
      id: comment.id, startX: event.clientX, startY: event.clientY,
      start: {x: currentX, y: currentY},
      pageWidth: pageRect.width, pageHeight: pageRect.height,
      cardWidth: cardRect.width, cardHeight: cardRect.height
    };
    try { (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); } catch {}
  }

  function beginPagePan(event: ReactPointerEvent<HTMLDivElement>) {
    if (tool !== 'select' || event.button !== 0) return;
    const target = event.target as HTMLElement;
    // Only drag the actual PDF canvas/page, never text boxes, comments or controls.
    if (target.closest('button,input,textarea,select,a,.pdf-annotation,.source-text-hit,.comment-note,.pdf-context-menu,.resize-handle,.text-edit-done')) return;
    const pageCanvas = target.closest('.pdf-page-stage, .continuous-page-stage');
    if (!pageCanvas) return;
    event.preventDefault();
    panRef.current = {
      pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      startOffset: { ...panOffset }
    };
    setIsPanning(true);
    try { (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); } catch {}
  }

  function movePagePan(event: ReactPointerEvent<HTMLDivElement>) {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    event.preventDefault();
    setPanOffset({
      x: pan.startOffset.x + (event.clientX - pan.startX),
      y: pan.startOffset.y + (event.clientY - pan.startY)
    });
  }

  function endPagePan(event?: ReactPointerEvent<HTMLDivElement>) {
    if (!panRef.current) return;
    if (event && panRef.current.pointerId !== event.pointerId) return;
    panRef.current = null;
    setIsPanning(false);
  }

  function beginMove(event: ReactPointerEvent<HTMLElement>, annotation: TextAnnotation, keepEditing = false) {
    if (event.button !== 0 || formatPainterActive) return;
    event.preventDefault();
    event.stopPropagation();
    const current = event.currentTarget as HTMLElement;
    // Annotation x/y are normalized against the page overlay, not the PDF
    // canvas backing store. Always measure the exact page-stage coordinate
    // system in both Normal and Continuous Scroll modes.
    const stage = current.closest('.pdf-page-stage, .continuous-page-stage') as HTMLElement | null;
    const canvas = continuousView ? continuousCanvasRefs.current.get(annotation.page) : canvasRef.current;
    const bounds = stage?.getBoundingClientRect() || canvas?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
      setStatus('The PDF page is not ready for dragging. Please wait for rendering to finish and try again.');
      return;
    }
    moveRef.current = {
      id: annotation.id, edge: 'move', startX: event.clientX, startY: event.clientY,
      start: { ...annotation }, pageWidth: bounds.width, pageHeight: bounds.height
    };
    setSelectedId(annotation.id);
    // Keep the textarea and Done button mounted when the user drags the
    // dedicated handle in Edit Text mode. The live annotation position is
    // updated during the drag and must remain visible when Done is clicked.
    if (!keepEditing) setEditingTextId(null);
    // Window-level pointermove drives the drag, so capture is best-effort only.
    try { current.setPointerCapture(event.pointerId); } catch {}
  }

  function beginResize(event: ReactPointerEvent<HTMLButtonElement>, annotation: TextAnnotation, edge: string) {
    event.preventDefault();
    event.stopPropagation();
    const canvas = continuousView ? (continuousCanvasRefs.current.get(annotation.page) || null) : canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    resizeRef.current = {
      id: annotation.id, edge, startX: event.clientX, startY: event.clientY,
      start: { ...annotation }, pageWidth: rect.width, pageHeight: rect.height
    };
    setSelectedId(annotation.id);
  }

  function applyStudioPrefs(value:StudioPrefs) {
    if(busy||editingTextId){setPrefsNotice('Finish the current editing operation first.');return;}
    const next=normalizePrefs(value);
    const stored=writePrefs(next);setPrefs(next);setPrefsDraft({...next});
    setZoom(next.zoom);setContinuousView(next.continuous);setTool(next.startTool);
    setLeftPanelWidth(next.leftWidth);setRightPanelWidth(next.rightWidth);setShowRightPanel(next.rightPanel);
    setFont(next.font);setFontSize(next.fontSize);setFontColor(next.fontColor);setActiveStyleId('body');
    setDrawColor(next.drawColor);setDrawWidth(next.drawWidth);setEraseBrushColor(next.eraseColor);setEraseBrushWidth(next.eraseWidth);
    setOcrLanguage(next.ocrLanguage);setOcrScale(next.ocrScale);
    if(!next.recentFiles)setRecentFiles([]);
    setPrefsNotice(stored?'Preferences saved in this browser.':'Applied for this session; browser storage is unavailable.');
    setStatus(stored?'Settings saved.':'Settings applied for this session.');
    setShowLeftPanel(next.leftPanel);
  }
  async function openPdfFromPicker() {
    // Chromium's file input and Windows Explorer drops both supply a disk-backed
    // File that Electron can resolve without passing its path through page JS.
    if (isDesktopOffline) { documentInputRef.current?.click(); return; }
    const picker = (window as any).showOpenFilePicker;
    if (typeof picker !== 'function') { documentInputRef.current?.click(); return; }
    try {
      const [handle] = await picker({ multiple: false, types: [{ description: 'PDF document', accept: { 'application/pdf': ['.pdf'] } }] });
      if (!handle) return;
      await openPdf(await handle.getFile(), handle);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setStatus(error instanceof Error ? error.message : 'Could not open the selected PDF.');
    }
  }

  async function openPdf(file?: File, fileHandle?: any) {
    if (large) {setStatus('Close the current PDF before opening another file.');return;}
    if (!file || insertionLockRef.current || openingLocalFile.current) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) { setStatus('Please select a PDF file.'); return; }
    const selected = file;
    const desktop = window.proPdfDesktop;
    async function routeIfLarge(force = false) {
      if (!desktop || !onOpenLargePdf) return false;
      const prepared = await desktop.routeLocalPdf(selected, force);
      if (!prepared) return false;
      if (document && (annotations.length || comments.length || strokes.length || editingTextId) &&
          !window.confirm('Open this large PDF? Unsaved changes in the current document will be discarded.')) {
        await desktop.closePdf(prepared.documentId);
        setStatus('Open cancelled. Your current document is still open.');
        return true;
      }
      onOpenLargePdf(prepared);
      return true;
    }
    openingLocalFile.current = true;
    let outlineTask:ReturnType<typeof pdfjs.getDocument>|null=null;
    try {
      setStatus('Loading PDF…');
      if (desktop) {
        try {
          if (await routeIfLarge()) return;
        } catch (error) {
          // A small document may still be readable by the full editor.
          if (file.size >= MAX_PDF_FILE_BYTES) throw error;
        }
      }
      if (file.size > MAX_PDF_FILE_BYTES) {
        setStatus(desktop ? 'Save the PDF locally and open it from Tools → Open large PDF.' : 'This PDF is larger than the 1 GB ProPDF limit. Please choose a smaller file.');
        return;
      }
      const bytes = await file.arrayBuffer();
      const parsed = await PDFDocument.load(bytes);
      const pageCount = parsed.getPageCount();
      if (pageCount > MAX_PDF_PAGES) {
        if (await routeIfLarge(true)) return;
        setStatus(desktop ? 'Choose the original file using Tools → Open large PDF.' : 'This PDF has '+pageCount.toLocaleString()+' pages. ProPDF currently supports up to 5,000 pages per PDF.');
        return;
      }
      sourceFileHandleRef.current = fileHandle || null;
      objectOrigin.current=null;setObjectEdited(false);setObjectHistory({undo:[],redo:[]});
      const journalKey = file.name.toLocaleLowerCase() + '|' + file.size + '|' + file.lastModified;
      let recoveredSnapshot: EditorSnapshot | null = null;
      try {
        const savedJournal = isDesktopOffline ? await readOfflineJournal(journalKey) : null;
        if (savedJournal) {
          const restore = window.confirm('A local autosave was found for "' + file.name + '".\n\nRestore your unsaved text, image, whiteout, comment and drawing edits?');
          if (restore) recoveredSnapshot = savedJournal;
          else await deleteOfflineJournal(journalKey);
        }
      } catch {
        setStatus('PDF opened. Local autosave storage is unavailable on this device.');
      }
      setOcrCompareMode(false);
      setDocument({ file, bytes, pages: pageCount });
      setMarkupMode('ink'); setAttachmentItems([]); setFormFields([]);
      // Continuous mode currently paints every page. Avoid allocating thousands
      // of canvases up front for multi-hundred-page Windows documents.
      setContinuousView(prefs.continuous && (!desktop || pageCount <= 80));
      pageMetricsRef.current.clear();
      continuousCanvasRefs.current.clear();
      outlineTask = pdfjs.getDocument({data:new Uint8Array(bytes.slice(0))});
      const pdfView = await outlineTask.promise;
      const outline = await pdfView.getOutline().catch(()=>null);
      const entries:Array<{title:string;page:number}> = [];
      const visit = async (nodes:any[]) => { for (const node of nodes || []) { let target:any=node.dest; if (typeof target === 'string') target=await pdfView.getDestination(target); let targetPage=1; if (Array.isArray(target) && target[0]) { try { targetPage=(await pdfView.getPageIndex(target[0]))+1; } catch {} } entries.push({title:String(node.title||'Untitled bookmark'),page:targetPage}); if (node.items?.length) await visit(node.items); } };
      await visit(outline || []).catch(()=>undefined); setBookmarks(entries); setSearchResults([]); setSearchHighlights([]); setTextHits([]);
      setPage(1); setZoom(prefs.zoom); setActivePanel('pages'); setTool(prefs.startTool); const cleanSnapshot: EditorSnapshot = recoveredSnapshot || {annotations:[],comments:[],strokes:[]}; setAnnotations(cleanSnapshot.annotations); setComments(cleanSnapshot.comments); setStrokes(cleanSnapshot.strokes); setOcrPages({}); setOcrWords({}); setFullOcrRange(''); undoRef.current=[]; redoRef.current=[]; lastSnapshotRef.current=cleanSnapshot; setSelectedId(null); setEditingTextId(null); setHistoryItems([{id:crypto.randomUUID(),label:recoveredSnapshot?'Recovered local edits':'Document opened',createdAt:Date.now(),snapshot:cleanSnapshot}]); copiedAnnotationRef.current=null;
      setRibbonTab('Home');
      if(prefs.recentFiles)setRecentFiles(old=>[{file,pages:pageCount,opened:Date.now()},...old.filter(x=>x.file.name!==file.name||x.file.size!==file.size||x.file.lastModified!==file.lastModified)].slice(0,8));
      setStatus(file.name + ' · ' + parsed.getPageCount() + ' pages. '+(prefs.startTool==='edit'?'Edit Text is active: click existing PDF text.':prefs.startTool==='select'?'Hand / Move is active.':'Select Text is active.'));
    } catch (error) {
      if(desktop&&onOpenLargePdf){
        try{if(await routeIfLarge(true))return;}catch{/* retain the original diagnostic */}
      }
      setStatus(desktop && error instanceof Error ? 'Could not open PDF: ' + error.message : 'Could not open this PDF. It may be damaged or password protected.');
    } finally { await outlineTask?.destroy().catch(()=>undefined); openingLocalFile.current = false; }
  }

  function normalizedPoint(event: { clientX: number; clientY: number; currentTarget?: EventTarget | null }) {
    const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    const stage = target?.closest('.continuous-page-stage') as HTMLElement|null;
    const canvas = stage?.querySelector('canvas') || canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  }

  function handleStageClick(event: MouseEvent<HTMLDivElement>) {
    if (contextMenu) setContextMenu(null);
    if (tool === 'draw') return;
    if ((event.target as HTMLElement).closest('.pdf-annotation, .comment-pin, .comment-note, button, textarea, input')) return;
    const point = normalizedPoint(event);
    if (!point) return;
    // Page-level fallback: transparent hit buttons can be difficult to tap on dense tables.
    if (tool === 'edit') {
      const hit = textHits.filter(item => item.page === page).map(item => {
        const dx = point.x < item.x ? item.x - point.x : point.x > item.x + item.w ? point.x - (item.x + item.w) : 0;
        const dy = point.y < item.y ? item.y - point.y : point.y > item.y + item.h ? point.y - (item.y + item.h) : 0;
        return { item, distance: Math.hypot(dx, dy) };
      }).filter(entry => entry.distance <= .012).sort((a,b) => a.distance - b.distance)[0]?.item;
      if (hit) { editExistingText(hit); return; }
    }
    if (tool === 'text') {
      const id = crypto.randomUUID();
      setAnnotations(old => [...old, { id, page, text: 'Type here', x: point.x, y: point.y, w: .34, h: .12, font, size: fontSize, color: fontColor, styleId: activeStyle.id, bold: activeStyle.bold, italic: activeStyle.italic, underline: activeStyle.underline, align: activeStyle.align }]);
      setSelectedId(id);
      setTool('edit');
      setStatus('Text box added. Type to edit; drag the text box itself to move it.');
    } else if (tool === 'comment') {
      addCommentAt(point);
    }
  }

  function sampleTextAppearance(hit: PdfTextHit) {
    const canvas = continuousView ? (continuousCanvasRefs.current.get(hit.page) || canvasRef.current) : canvasRef.current;
    if (!canvas || !canvas.width || !canvas.height) return { maskColor:'#ffffff', color:'#222222' };
    const ctx = canvas.getContext('2d');
    if (!ctx) return { maskColor:'#ffffff', color:'#222222' };
    const x = hit.x * canvas.width, y = hit.y * canvas.height;
    const w = Math.max(2, hit.w * canvas.width), h = Math.max(2, hit.h * canvas.height);
    const margin = Math.max(2, Math.round((window.devicePixelRatio || 1) * 2));    const buckets = new Map<string,{count:number;rgb:[number,number,number]}>();
    const add = (data:Uint8ClampedArray) => {
      const rgbValue:[number,number,number] = [data[0],data[1],data[2]];
      const key = rgbValue.map(v=>Math.round(v/12)).join(',');
      const old = buckets.get(key) || {count:0,rgb:rgbValue};
      old.count++; buckets.set(key,old);
    };
    // Sample a perimeter outside the glyphs. It is less likely to mistake
    // antialiased letter pixels for the page/cell background.
    const steps = 24;
    for (let i=0;i<=steps;i++) {
      const t=i/steps;
      for (const [sx,sy] of [[x+w*t,y-margin],[x+w*t,y+h+margin],[x-margin,y+h*t],[x+w+margin,y+h*t]]) {
        const px=Math.max(0,Math.min(canvas.width-1,Math.round(sx)));
        const py=Math.max(0,Math.min(canvas.height-1,Math.round(sy)));
        add(ctx.getImageData(px,py,1,1).data);
      }
    }
    const bgEntry=[...buckets.values()].sort((a,b)=>b.count-a.count)[0];
    const bg=bgEntry?.rgb || [255,255,255];
    const bgL=bg[0]*.299+bg[1]*.587+bg[2]*.114;
    const inkBuckets=new Map<string,{count:number;rgb:[number,number,number]}>();
    const x0=Math.max(0,Math.floor(x)),y0=Math.max(0,Math.floor(y));
    const x1=Math.min(canvas.width,Math.ceil(x+w)),y1=Math.min(canvas.height,Math.ceil(y+h));
    const stride=Math.max(1,Math.floor(Math.min(w,h)/18));
    for(let py=y0;py<y1;py+=stride) for(let px=x0;px<x1;px+=stride) {
      const d=ctx.getImageData(px,py,1,1).data;
      const lum=d[0]*.299+d[1]*.587+d[2]*.114;
      if(Math.abs(lum-bgL)<35) continue;
      const rgbValue:[number,number,number]=[d[0],d[1],d[2]];
      const key=rgbValue.map(v=>Math.round(v/16)).join(',');
      const old=inkBuckets.get(key)||{count:0,rgb:rgbValue};
      old.count++;inkBuckets.set(key,old);
    }
    const inkEntry=[...inkBuckets.values()].sort((a,b)=>b.count-a.count)[0];
    const toHex=(c:number[])=>'#'+c.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
    return {maskColor:toHex(bg),color:inkEntry?toHex(inkEntry.rgb):'#222222'};
  }

  // A mask is tied to the original glyph rectangles, not the editable box.
  // Preserve long straight table rules crossing the glyph region from the original canvas.
  function captureSourceMaskPatches(a:TextAnnotation,canvas:HTMLCanvasElement|null|undefined) {
    const ctx=canvas?.getContext('2d');if(!canvas||!ctx||!a.sourceRect)return undefined;
    const patches:Array<{x0:number;y0:number;x1:number;y1:number;image:string}>=[];
    try{
      for(const raw of a.sourceRects?.length?a.sourceRects:[a.sourceRect]){
        const r=safeMaskRect(raw);
        const x0=Math.max(0,Math.floor(r.x0*canvas.width)),y0=Math.max(0,Math.floor(r.y0*canvas.height));
        const x1=Math.min(canvas.width,Math.ceil(r.x1*canvas.width)),y1=Math.min(canvas.height,Math.ceil(r.y1*canvas.height));
        const w=x1-x0,h=y1-y0;if(w<=0||h<=0||w*h>1000000)continue;
        const margin=Math.max(6,Math.round(8*(window.devicePixelRatio||1)));
        const sx=Math.max(0,x0-margin),sy=Math.max(0,y0-margin),ex=Math.min(canvas.width,x1+margin),ey=Math.min(canvas.height,y1+margin);
        const sw=ex-sx,sh=ey-sy,source=ctx.getImageData(sx,sy,sw,sh);
        const ink=(x:number,y:number)=>{const k=((y-sy)*sw+x-sx)*4;return source.data[k+3]>160&&(source.data[k]*.299+source.data[k+1]*.587+source.data[k+2]*.114)<190;};
        const longRun=(start:number,end:number,read:(v:number)=>boolean)=>{let n=0,best=0;for(let i=start;i<end;i++){n=read(i)?n+1:0;best=Math.max(best,n);}return best;};
        const rows=new Set<number>(),cols=new Set<number>();
        for(let y=y0;y<y1;y++){const left=x0-sx,right=ex-x1;const outside=(left>=4&&longRun(sx,x0,x=>ink(x,y))>=left*.8)||(right>=4&&longRun(x1,ex,x=>ink(x,y))>=right*.8);if(outside&&longRun(sx,ex,x=>ink(x,y))>=sw*.72)rows.add(y);}
        for(let x=x0;x<x1;x++){const top=y0-sy,bottom=ey-y1;const outside=(top>=4&&longRun(sy,y0,y=>ink(x,y))>=top*.8)||(bottom>=4&&longRun(y1,ey,y=>ink(x,y))>=bottom*.8);if(outside&&longRun(sy,ey,y=>ink(x,y))>=sh*.72)cols.add(x);}
        const patch=window.document.createElement('canvas');patch.width=w;patch.height=h;
        const pc=patch.getContext('2d');if(!pc)continue;pc.fillStyle=a.maskColor||'#fff';pc.fillRect(0,0,w,h);
        const data=pc.getImageData(0,0,w,h);
        for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){if(!rows.has(y)&&!cols.has(x))continue;const from=((y-sy)*sw+x-sx)*4,to=((y-y0)*w+x-x0)*4;data.data.set(source.data.subarray(from,from+4),to);}
        pc.putImageData(data,0,0);patches.push({x0:x0/canvas.width,y0:y0/canvas.height,x1:x1/canvas.width,y1:y1/canvas.height,image:patch.toDataURL('image/png')});
      }
      return patches.length===(a.sourceRects?.length||1)?patches:undefined;
    }catch{return undefined;}
  }
  function renderSourceMasks(a:TextAnnotation){
    if(!a.sourceRect)return null;
    const rects=a.sourceMaskPatches?.length?a.sourceMaskPatches:(a.sourceRects?.length?a.sourceRects:[a.sourceRect]);
    return rects.map((raw,i)=>{const r=safeMaskRect(raw);const image='image' in raw?String(raw.image):undefined;return <div key={a.id+'-source-mask-'+i} className="source-original-mask" style={{left:r.x0*100+'%',top:r.y0*100+'%',width:(r.x1-r.x0)*100+'%',height:(r.y1-r.y0)*100+'%',backgroundColor:a.maskColor||'#fff',backgroundImage:image?'url('+image+')':undefined,backgroundSize:'100% 100%'}}/>;});
  }
  function editExistingText(hit: PdfTextHit) {
    const existing = annotations.find(item => item.sourceHitId === hit.id);
    if (existing) {
      if(existing.deletedOriginal)return;
      setSelectedId(existing.id);
      setEditingTextId(existing.id);
      setTool('edit');
      setStatus('Original text selected. Type your replacement; the background mask and text box will adjust as needed.');
      return;
    }
    const id = crypto.randomUUID();
    const style = TEXT_STYLES.find(item=>item.id==='body') || TEXT_STYLES[6];
    // Edit in-place: anchor the replacement textarea to the exact original
    // PDF text run bounds. Do not create a separate, offset text box.
    // Give the on-screen mask a tiny safety margin around the glyphs.
    // Keep sourceRect unchanged: the export endpoint resolves and removes the
    // actual native PDF text independently from this visual editing overlay.
    const targetCanvas = continuousView ? continuousCanvasRefs.current.get(hit.page) : canvasRef.current;
    const pageWidth = targetCanvas?.clientWidth || pageMetricsRef.current.get(hit.page)?.width || 760;
    const pageHeight = targetCanvas?.clientHeight || pageMetricsRef.current.get(hit.page)?.height || 1000;
    const boxX = Math.max(0, hit.x);
    const editFont=resolveFormatPainterFont(hit,true)||style.font;
    const px=hit.fontSize*(pageMetricsRef.current.get(hit.page)?.scale||fitZoom*zoom/10000);
    const ctx=targetCanvas?.getContext('2d');
    let baselinePixels=px*.9;
    if(ctx&&px>0){ctx.save();ctx.font=(hit.italic?'italic ':'')+(hit.bold?'700 ':'400 ')+px+'px "'+editFont+'"';const m=ctx.measureText(hit.text);const asc=m.fontBoundingBoxAscent,desc=m.fontBoundingBoxDescent;if(Number.isFinite(asc)&&Number.isFinite(desc))baselinePixels=asc+(px*1.18-asc-desc)/2;ctx.restore();}
    const boxY = Math.max(0, hit.baseline===undefined?hit.y:hit.baseline-baselinePixels/pageHeight);
    const boxW = Math.min(1 - boxX, Math.max(2 / pageWidth, hit.w+1/pageWidth));
    const boxH = Math.min(1 - boxY, Math.max(3 / pageHeight, hit.h,px*1.18/pageHeight));
    // Estimate the cell/page background and original glyph colour from rendered pixels.
    const appearance = sampleTextAppearance(hit);
    const maskColor = appearance.maskColor;
    const annotation: TextAnnotation = {
      id, page: hit.page, text: hit.text, originalText: hit.text, sourceRect: { x0: hit.x, y0: hit.y, x1: hit.x + hit.w, y1: hit.y + hit.h }, sourceRects: hit.sourceRects, x: boxX, y: boxY, w: boxW, h: boxH, maskColor,
      font: editFont, size: Math.max(1, hit.fontSize), sourceFontSize: hit.fontSize, sourceBaselineOffset:hit.baseline===undefined?undefined:hit.baseline-boxY,
      color: appearance.color, styleId: 'body', bold:!!hit.bold, italic:!!hit.italic, align: 'left', sourceFontName:hit.fontName, sourceFontFamily:hit.fontFamily, coverOriginal: true, sourceHitId: hit.id,
      ocrRebuilt: hit.id.startsWith('ocr-')
    };
    annotation.nativeEditOrigin={x:annotation.x,y:annotation.y,w:annotation.w,h:annotation.h};
    annotation.sourceMaskPatches=captureSourceMaskPatches(annotation,targetCanvas);
    setAnnotations(old => [...old, annotation]);
    setSelectedId(id);
    setEditingTextId(id);
    setTool('edit');
    setStatus(hit.id.startsWith('ocr-') && hit.cleanBackground === false
      ? 'OCR text selected and editable. This area has a complex background; check the mask carefully before exporting.'
      : 'OCR/native text selected. Type your replacement directly in the text box.');
  }

  function beginMoveOriginalText(event: ReactPointerEvent<HTMLElement>, hit: PdfTextHit) {
    // Convert a native/OCR text run into a movable overlay without opening
    // the editor. The original PDF text remains masked at its source position.
    event.preventDefault();
    event.stopPropagation();
    const existing = annotations.find(item => item.sourceHitId === hit.id);
    if (existing) {
      if(existing.deletedOriginal)return;
      setEditingTextId(null);
      beginMove(event, existing);
      return;
    }
    const appearance = sampleTextAppearance(hit);
    const id = crypto.randomUUID();
    const x = Math.max(0, hit.x);
    const y = Math.max(0, hit.y);
    const annotation: TextAnnotation = {
      id, page: hit.page, text: hit.text, originalText: hit.text,
      sourceRect: { x0: hit.x, y0: hit.y, x1: hit.x + hit.w, y1: hit.y + hit.h },
      x, y, w: Math.min(1 - x, Math.max(hit.w, .012)),
      h: Math.min(1 - y, Math.max(hit.h, .012)),
      maskColor: appearance.maskColor, font: hit.fontFamily || 'Arial',
      size: Math.max(1, hit.fontSize), sourceFontSize: hit.fontSize,
      color: appearance.color, styleId: 'body', bold: !!hit.bold, italic: !!hit.italic,
      align: 'left', sourceFontName: hit.fontName, sourceFontFamily: hit.fontFamily,
      coverOriginal: true, sourceHitId: hit.id, ocrRebuilt: hit.id.startsWith('ocr-')
    };
    setAnnotations(old => [...old, annotation]);
    setEditingTextId(null);
    setSelectedId(id);
    setFormatPainterSourceHit(hit);
    beginMove(event, annotation);
    setStatus('Text box selected. Drag to move it; use Edit Text mode to change its text.');
  }

  // Remove PDF content immediately, then replace the active editor document
  // only after the native engine and independent PDF.js reader agree.
  async function permanentlyDeleteText(edit: Parameters<typeof removeSelectedText>[1][number], selectedBox?:string) {
    if(!document||busy||objectGuard.current)return;
    if(annotations.some(a=>a.id!==selectedBox)||comments.length||strokes.length||Object.keys(ocrWords).length){
      setStatus('Save other pending edits and reopen the edited copy before permanently deleting PDF text.');return;
    }
    const base=document;
    objectGuard.current=true;setBusy(true);
    setContextMenu(null);setEditingTextId(null);
    try{
      setStatus('Permanently removing selected PDF text…');
      const check=await PDFDocument.load(base.bytes.slice(0),{updateMetadata:false});
      if(check.getForm().getFields().some(f=>f.constructor.name==='PDFSignature'))throw Error('Signed document: create a separate unsigned working copy first.');
      const read=async(bytes:ArrayBuffer,n:number)=>{
        const task=pdfjs.getDocument({data:new Uint8Array(bytes.slice(0))});
        try{
          const doc=await task.promise;
          if(doc.numPages!==base.pages)throw Error('Deletion changed page count.');
          const content=await (await doc.getPage(n)).getTextContent();
          return content.items.flatMap(t=>'str' in t&&t.str.trim()?[t.str]:[]);
        }finally{await task.destroy();}
      };
      const output=await removeSelectedText(base.bytes,[edit],(window as any).proPdfDesktop?.removeUniqueTextBytes,read);
      // No whiteout, tombstone or old text-hit cache survives a successful edit.
      setAnnotations([]);setFormatPainterSourceHit(null);setContinuousHits([]);
      undoRef.current=[];redoRef.current=[];setHistoryItems([]);lastSnapshotRef.current={annotations:[],comments:[],strokes:[]};
      adoptObjectBytes(output,base,'Permanent text deletion');
      setStatus('PDF text permanently deleted and reopened for verification. Save or Download a separate edited copy. Original unchanged.');
    }catch(e){setStatus('Permanent deletion blocked: '+(e as Error).message+' Original unchanged.');}
    finally{objectGuard.current=false;setBusy(false);}
  }

  function markNativeTextDeleted(hit: PdfTextHit) {
    const existing=annotations.find(a=>a.sourceHitId===hit.id);
    void permanentlyDeleteText({page:hit.page,originalText:hit.text,sourceHitId:hit.id,ocrRebuilt:hit.id.startsWith('ocr-')},existing?.id);
  }

  async function addCommentAt(point: {x:number;y:number}, targetPage = page) {
    // Ask for the note only after the user has chosen the exact page position.
    const entered = commentDraft.trim() || (await askStudio('Comment', '', {title:'Add comment',action:'Add'}))?.trim() || '';
    if (!entered) {
      setTool('select');
      setCommentDraft('');
      setStatus('Comment cancelled. Choose Comment and click the page to add a note.');
      return;
    }
    const comment: PdfComment = {
      id: crypto.randomUUID(), page: targetPage, x: point.x, y: point.y,
      boxX: Math.min(.74, Math.max(.02, point.x + .02)),
      boxY: Math.min(.88, Math.max(.02, point.y + .01)), text: entered,
      boxColor: '#fff7d6', textColor: '#222222', fontSize: 11, fontFamily: 'Helvetica', bold: false, italic: false
    };
    setComments(old => [...old, comment]);
    setSelectedCommentId(comment.id);
    setSelectedId(null);
    setCommentDraft('');
    setTool('select');
    setStatus('Comment added at the selected position on page ' + targetPage + '.');
  }

  async function runOcr() {
    if (!document) { setStatus('Open a PDF before running OCR.'); return; }
    if(busy)return;
    let range:ReturnType<typeof parseFullOcrRange>;
    try{range=parseFullOcrRange(fullOcrRange,document.pages);}catch(error){setStatus(error instanceof Error?error.message:'Invalid OCR range.');return;}
    setBusy(true);
    let worker: any = null;
    let ocrPdfTask: ReturnType<typeof pdfjs.getDocument> | null = null;
    try {
      // The viewer's cached PDF may belong to a previous file or a cancelled
      // render. OCR owns its source task and releases it on every exit.
      ocrPdfTask = pdfjs.getDocument({ data: new Uint8Array(document.bytes.slice(0)) });
      const pdf = await ocrPdfTask.promise;
      // Share the bounded app-local OCR transport with the native workspace.
      // This avoids worker-side asset fetch and propagates initialization failures.
      let completedPages=0,enhancedPages=0,reviewWords=0;
      const batchCount=range.last-range.first+1;
      worker=await createNativeOcrWorker(ocrLanguage, stage=>{
        setStatus('Offline OCR · page '+Math.min(range.last,range.first+completedPages)+' of '+pdf.numPages+' · '+stage);
      });
      await worker.setParameters({
        preserve_interword_spaces: '1',
        tessedit_pageseg_mode: fullOcrLayout,
        user_defined_dpi: '300'
      });
      // Replace only the requested range. Previously recognized pages outside it remain intact.
      const outsideRange=(key:string)=>Number(key)<range.first||Number(key)>range.last;
      const extracted: Record<number,string> = range.partial?Object.fromEntries(Object.entries(ocrPages).filter(([key])=>outsideRange(key))):{};
      const positionedWords: Record<number,OcrWord[]> = range.partial?Object.fromEntries(Object.entries(ocrWords).filter(([key])=>outsideRange(key))):{};
      setOcrProgress(0);
      for (let pageNumber = range.first; pageNumber <= range.last; pageNumber++) {
        setStatus('High-resolution OCR: page ' + pageNumber + ' of ' + pdf.numPages + '…');
        const pdfPage = await pdf.getPage(pageNumber);
        const baseViewport = pdfPage.getViewport({ scale: 1 });
        const safeScale = Math.min(ocrScale, 4200 / Math.max(baseViewport.width, baseViewport.height), Math.sqrt(7800000/(baseViewport.width*baseViewport.height)));
        if(!Number.isFinite(safeScale)||safeScale<=0)throw new Error('Invalid OCR page dimensions on page '+pageNumber+'.');
        const viewport = pdfPage.getViewport({ scale: safeScale });
        if(!Number.isFinite(viewport.width)||!Number.isFinite(viewport.height)||viewport.width<=0||viewport.height<=0||Math.ceil(viewport.width)*Math.ceil(viewport.height)>8000000)throw new Error('OCR raster exceeds the 8-megapixel safety limit on page '+pageNumber+'.');
        const canvas = window.document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const processed = window.document.createElement('canvas');
        try {
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Could not create an OCR canvas for page ' + pageNumber + '.');
        await pdfPage.render({ canvasContext: context, viewport }).promise;
        // Enhanced local OCR preprocessing: upscale rendering, normalize
        // illumination, convert to grayscale and increase text contrast before
        // Tesseract recognition. Coordinates remain identical to the source page.
        processed.width = canvas.width;
        processed.height = canvas.height;
        const processedContext = processed.getContext('2d');
        if (!processedContext) throw new Error('Could not create the OCR preprocessing canvas.');
        processedContext.drawImage(canvas, 0, 0);
        const pixels = processedContext.getImageData(0, 0, processed.width, processed.height);
        for (let i = 0; i < pixels.data.length; i += 4) {
          const luminance = 0.299*pixels.data[i] + 0.587*pixels.data[i+1] + 0.114*pixels.data[i+2];
          const contrast = Math.max(0, Math.min(255, (luminance - 128) * 1.28 + 128));
          pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = contrast;
        }
        processedContext.putImageData(pixels, 0, 0);
        await worker.setParameters({user_defined_dpi:String(Math.max(1,Math.round(72*safeScale)))});
        const result: any = await worker.recognize(processed.toDataURL('image/png'), {}, {text:true,blocks:true});
        if(result.quality?.enhanced)enhancedPages++;
        reviewWords+=result.quality?.weak||0;
        const text = result.data.text.trim();
        if (text) extracted[pageNumber] = text;
        // Keep individual word boxes, not only whole-line boxes. Their x/y/width
        // coordinates preserve the OCR-detected word positions and inter-word gaps.
        const blockLines = (result.data.blocks || []).flatMap((block:any)=>(block.paragraphs||[]).flatMap((paragraph:any)=>paragraph.lines||[]));
        // Tesseract v6 returns word and line geometry inside opt-in blocks.
        // Retain legacy flat arrays only as a compatibility fallback.
        const validBox=(item:any)=>item.text?.trim() && item.bbox && [item.bbox.x0,item.bbox.y0,item.bbox.x1,item.bbox.y1].every(Number.isFinite) && item.bbox.x1>item.bbox.x0 && item.bbox.y1>item.bbox.y0 && item.bbox.x1>0 && item.bbox.y1>0 && item.bbox.x0<canvas.width && item.bbox.y0<canvas.height;
        // Preserve the recognized line identity across paragraphs and blocks.
        // Legacy flat arrays have no reliable line identity and keep geometry grouping.
        const recognizedWords = (blockLines.length ? blockLines.flatMap((line:any,lineKey:number)=>(line.words||[]).map((word:any)=>({...word,lineKey}))) : (result.data.words||[])).filter(validBox);
        const recognizedLines = (blockLines.length ? blockLines.map((line:any,lineKey:number)=>({...line,lineKey})) : (result.data.lines||[])).filter((line:any)=>validBox(line) && line.confidence>=20);
        const ocrPixels = context.getImageData(0, 0, canvas.width, canvas.height);
        const hasCleanPaperBehind = (box: any) => {
          // Sample outside the glyph box: rebuild only light, low-variation paper.
          // Coloured/photo regions (stamps, signatures, logos) stay untouched.
          const image = ocrPixels;
          const x0=Math.max(0,Math.floor(box.x0)), x1=Math.min(canvas.width-1,Math.ceil(box.x1));
          const y0=Math.max(0,Math.floor(box.y0)), y1=Math.min(canvas.height-1,Math.ceil(box.y1));
          const pad=Math.max(2,Math.round((y1-y0)*.16)), samples:number[][]=[];
          const sample=(x:number,y:number)=>{const i=(Math.max(0,Math.min(canvas.height-1,y))*canvas.width+Math.max(0,Math.min(canvas.width-1,x)))*4;samples.push([image.data[i],image.data[i+1],image.data[i+2]]);};
          for(let x=x0;x<=x1;x+=Math.max(1,Math.floor((x1-x0)/8))){sample(x,y0-pad);sample(x,y1+pad);}
          for(let y=y0;y<=y1;y+=Math.max(1,Math.floor((y1-y0)/4))){sample(x0-pad,y);sample(x1+pad,y);}
          const brightness=samples.reduce((a,p)=>a+(p[0]+p[1]+p[2])/3,0)/Math.max(1,samples.length);
          const levels=samples.map(p=>(p[0]+p[1]+p[2])/3);
          return brightness>=205 && Math.max(...levels)-Math.min(...levels)<=58;
        };
        const words: OcrWord[] = [];
        for(const item of (recognizedWords.length ? recognizedWords : recognizedLines)){
          // Clamp both endpoints, not just the origin and width independently.
          // Use the actual raster coordinate space and reject empty intersections.
          const box=normalizeOcrWordBox(item,canvas.width,canvas.height);
          if(!box)continue;
          words.push({text:box.text,x:box.x0,y:box.y0,w:box.x1-box.x0,h:box.y1-box.y0,cleanBackground:hasCleanPaperBehind(item.bbox),lineKey:Number.isSafeInteger(item.lineKey)?item.lineKey:undefined});
        }
        if (words.length) positionedWords[pageNumber] = words;
        completedPages=pageNumber-range.first+1;
        setOcrProgress(Math.round(completedPages / batchCount * 100));
        } finally {
          // Release backing stores even if preprocessing or recognition fails.
          canvas.width = 0; canvas.height = 0;
          processed.width = 0; processed.height = 0;
          pdfPage.cleanup();
        }
      }
      setOcrPages(extracted);
      setOcrWords(positionedWords);
      const found = Object.entries(extracted).map(([pageNumber,text]) => ({ page:Number(pageNumber), text:text.slice(0,500) }));
      // Keep the original PDF page artwork intact. OCR text is indexed as
      // positioned word boxes and edited through the same in-place annotation
      // layer used for native PDF text. Rebuilding/reopening the PDF here used
      // to reset OCR state and produced unreliable hit targets.
      const activePageWords = positionedWords[page] || [];
      const nativeHits = textHits.filter(hit => hit.page === page && !hit.id.startsWith('ocr-'));
      const recognizedHits = groupOcrWordsToLines(activePageWords).map((line,index) => ({
        id:'ocr-line-'+page+'-'+index, page, text:line.text, x:line.x, y:line.y,
        w:line.w, h:line.h, cleanBackground:line.cleanBackground,
        fontSize:Math.max(7,Math.min(24,line.h*(pageSizeRef.current.height||700)*0.72/Math.max(0.01,fitZoom*zoom/100)))
      }));
      setTextHits([...nativeHits, ...recognizedHits]);
      setSelectedId(null);
      setEditingTextId(null);
      setTool('edit');
      setSearchHighlights([]);
      setSearchResults(found);
      setActivePanel('ocr');
      if(Object.keys(positionedWords).length&&document.file.size<=OCR_COMPARE_MAX_BYTES)setOcrCompareMode(true);
      const recognizedInBatch=Object.keys(extracted).filter(key=>!outsideRange(key)).length;
      const batchWords=Object.entries(positionedWords).filter(([key])=>!outsideRange(key)).reduce((n,[,words])=>n+words.length,0);
      setStatus('OCR complete: '+recognizedInBatch+' pages recognized. '+batchWords+' words grouped into editable line regions. '+enhancedPages+' enhanced page(s). '+reviewWords+' low-confidence word(s) to review. '+(range.partial?'Selected pages '+range.first+'–'+range.last+' processed; other OCR pages retained. ':'')+'Edit mode is active; click a recognized text line to replace it.');
    } catch (error) {
      setStatus(error instanceof Error ? 'OCR failed: ' + error.message : 'OCR failed.');
    } finally {
      if (worker) await worker.terminate().catch(()=>undefined);
      if (ocrPdfTask) await ocrPdfTask.destroy().catch(()=>undefined);
      setBusy(false);
    }
  }
  async function runSearch() {
    if(busy)return;
    if (!document || !searchQuery.trim()) {
      setSearchResults([]);
      setSearchHighlights([]);
      return;
    }
    // Indic vowel signs and other combining marks are significant characters.
    const normalizeSearch = (value: string) => value.toLocaleLowerCase().normalize('NFKC').replace(/[’‘]/g, "'").replace(/[^\p{L}\p{M}\p{N}']+/gu, ' ').trim();
    const query = normalizeSearch(searchQuery);
    const tokens = query.split(/\s+/).filter(Boolean);
    if(!tokens.length){setSearchResults([]);setSearchHighlights([]);setStatus('Enter searchable letters or numbers.');return;}
    let searchTask:ReturnType<typeof pdfjs.getDocument>|null=null;
    const results: Array<{page:number;text:string}> = [];
    const highlights: PdfTextHit[] = [];
    setBusy(true);
    try {
      searchTask = pdfjs.getDocument({ data: new Uint8Array(document.bytes.slice(0)) });
      const pdf = await searchTask.promise;
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        const pdfPage = await pdf.getPage(pageNumber);
        try {
        const content = await pdfPage.getTextContent();
        const nativeItems = (content.items as any[]).filter(item => typeof item.str === 'string' && item.str.trim() && Array.isArray(item.transform));
        const nativeText = nativeItems.map(item => item.str).join(' ');
        const words = ocrWords[pageNumber] || [];
        const ocrText = ocrPages[pageNumber] || words.map(word => word.text).join(' ');
        const searchable = normalizeSearch(nativeText + ' ' + ocrText);
        // Search both native PDF text and OCR output. A match is accepted only
        // when every query token occurs on the page, while each matching OCR
        // word receives its own positioned highlight box below.
        const pageHasMatch = tokens.every(token => searchable.includes(token));
        if (!pageHasMatch) continue;
        const source = chooseMixedSearchSource(nativeText,ocrText,tokens,normalizeSearch);
        const at = source.toLocaleLowerCase().indexOf(query);
        const tokenAt = tokens.map(token => source.toLocaleLowerCase().indexOf(token)).filter(index => index >= 0);
        const snippetAt = at >= 0 ? at : (tokenAt.length ? Math.min(...tokenAt) : 0);
        results.push({page:pageNumber,text:source.slice(Math.max(0,snippetAt-70),Math.min(source.length,snippetAt+Math.max(query.length,100)))});
        const viewport = pdfPage.getViewport({scale:1});
        // Highlight every matching native text run. This supports phrases split
        // across PDF text objects and multi-word searches without requiring a
        // phrase to live inside one PDF drawing command.
        nativeItems.forEach((item,index) => {
          const value = normalizeSearch(String(item.str || ''));
          if (!tokens.some(token => value.includes(token))) return;
          const m = pdfjs.Util.transform(viewport.transform,item.transform);
          const h = Math.max(3,Math.hypot(m[2],m[3]));
          const w = Math.max(4,Number(item.width)||String(item.str).length*h*.45);
          highlights.push({id:'search-native-'+pageNumber+'-'+index,page:pageNumber,text:item.str,x:Math.max(0,m[4]/viewport.width),y:Math.max(0,(m[5]-h)/viewport.height),w:Math.min(1,w/viewport.width),h:Math.min(1,h/viewport.height),fontSize:h});
        });
        // For scanned pages, highlight each OCR word that matches any search
        // token. A phrase can span line breaks; token-level matching still finds
        // and highlights all of its words.
        words.forEach((word,index) => {
          const value=normalizeSearch(word.text);
          const matchedTokens=tokens.filter(token => value.split(/\s+/).some(part => part===token || part.includes(token)));
          if (!matchedTokens.length) return;
          highlights.push({
            id:'search-ocr-'+pageNumber+'-'+index,
            page:pageNumber,
            text:word.text,
            x:Math.max(0,word.x),
            y:Math.max(0,word.y),
            w:Math.max(.004,Math.min(1-word.x,word.w)),
            h:Math.max(.008,Math.min(1-word.y,word.h)),
            fontSize:Math.max(7,word.h*viewport.height*.72)
          });
        });
        } finally { pdfPage.cleanup(); }
      }
      setSearchResults(results);
      setSearchHighlights(highlights);
      if (results.length) {
        navigateToPage(results[0].page);
        setTool('select');
      }
      setStatus(results.length
        ? results.length+' page(s) contain “'+searchQuery+'”. '+highlights.length+' matching text area(s) highlighted.'
        : 'No matches found for “'+searchQuery+'”. Run OCR first for scanned/image-only pages.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Search failed.');
    } finally {
      await searchTask?.destroy().catch(()=>undefined);
      setBusy(false);
    }
  }

  function updateAnnotation(id: string, patch: Partial<TextAnnotation>) {
    setAnnotations(old => old.map(a => {
      if (a.id !== id) return a;
      const next = { ...a, ...patch };
      if (['font','size','color','bold','italic','underline','align','strikeout','lineSpacing','opacity'].some(key => Object.prototype.hasOwnProperty.call(patch, key))) next.formatChanged = true;
      // Grow original-text replacement boxes as the user types so the new
      // string is not squeezed into the old PDF run's narrow width.
      if (a.sourceHitId && typeof patch.text === 'string') {
        // A click only selects the original text. Mask it only after its content
        // actually changes; restoring the original text removes the mask again.
        next.coverOriginal = patch.text !== (a.originalText ?? '') || !!next.formatChanged;
      }
      // Keep the text box's dimensions stable while the user types.
      // Recalculating width/height from every keystroke caused Space and
      // Backspace to shrink the box (especially when a trailing word/space
      // changed the measured text width). Text box sizing is user-controlled
      // through the resize handles and the Properties panel.
      // A blur or Done action can submit the already-current text. Preserve
      // object identity for no-op updates so they do not consume an undo step.
      const keys = Object.keys(next) as Array<keyof TextAnnotation>;
      return keys.every(key => Object.is(a[key], next[key])) ? a : next;
    }));
  }

  function finishTextEdit(annotation: TextAnnotation, liveText: string) {
    // Commit once. Previously Done called updateAnnotation and then a second
    // setAnnotations based on stale state, which could restore the old box size.
    if (annotation.sourceHitId && liveText === (annotation.originalText || '') && !annotation.formatChanged) {
      setAnnotations(old => old.filter(item => item.id !== annotation.id));
      setSelectedId(null);
      setEditingTextId(null);
      setStatus('Original PDF text selection closed. No changes were made to its font, size or position.');
      return;
    }
    if(annotation.sourceHitId&&annotation.originalText&&!liveText.trim()){deleteTextBox(annotation.id);return;}
    updateAnnotation(annotation.id, { text: liveText });
    setSelectedId(annotation.id);
    setEditingTextId(null);
    setStatus('Text edit applied and retained on the page. Download or Save to commit it into the PDF.');
  }

  function deleteTextBox(id: string) {
    const annotation = annotations.find(item => item.id === id);
    if (!annotation) return;
    if (annotation.sourceHitId && annotation.sourceRect && annotation.originalText) {
      void permanentlyDeleteText(annotation,id);
      return;
    }
    setAnnotations(old => old.filter(item => item.id !== id));
    setSelectedId(null);
    setEditingTextId(null);
    setContextMenu(null);
    setFormatPainterSourceHit(null);setSearchResults([]);setSearchHighlights([]);
    setStatus('Added text deleted. Save a separate PDF to commit it.');
  }

  function beginDrawing(event: ReactPointerEvent<HTMLDivElement>) {
    const targetPage = Number((event.currentTarget as HTMLElement).dataset.page) || page;
    if (tool === 'whiteout') {
      if ((event.target as HTMLElement).closest('.comment-note')) return;
      const point = normalizedPoint(event); if (!point) return;
      event.preventDefault();
      whiteoutDragRef.current = { start: point, current: point, page: targetPage };
      setWhiteoutDraft({x:point.x,y:point.y,w:0,h:0});
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    if ((tool !== 'draw' && tool !== 'erase') || (event.target as HTMLElement).closest('.pdf-annotation,.comment-note')) return;
    const point = normalizedPoint(event); if (!point) return;
    event.preventDefault();
    const stroke: DrawStroke = { id: crypto.randomUUID(), page: targetPage, color: tool === 'erase' ? eraseBrushColor : markupMode==='highlight'?'#ffdb24':drawColor, width: tool === 'erase' ? eraseBrushWidth : markupMode==='highlight'?12:markupMode==='ink'?drawWidth:1.2, opacity:tool==='draw'&&markupMode==='highlight'?.32:1, straight:tool==='draw'&&markupMode!=='ink', points: [point] };
    drawingBaseRef.current = lastSnapshotRef.current || { annotations, comments, strokes }; drawingRef.current = stroke; setStrokes(old => [...old, stroke]);
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function continueDrawing(event: ReactPointerEvent<HTMLDivElement>) {
    if (whiteoutDragRef.current) {
      const point = normalizedPoint(event); if (!point) return;
      const start = whiteoutDragRef.current.start;
      whiteoutDragRef.current.current = point;
      setWhiteoutDraft({x:Math.min(start.x,point.x),y:Math.min(start.y,point.y),w:Math.abs(point.x-start.x),h:Math.abs(point.y-start.y)});
      return;
    }
    if (!drawingRef.current) return;
    const point = normalizedPoint(event); if (!point) return;
    const active = drawingRef.current;
    const next = { ...active, points: active.straight?[active.points[0],{x:point.x,y:active.points[0].y}]:[...active.points, point] };
    drawingRef.current = next;
    setStrokes(old => old.map(item => item.id === next.id ? next : item));
  }
  function finishDrawing() {
    if (whiteoutDragRef.current) {
      const drag = whiteoutDragRef.current; whiteoutDragRef.current = null;
      const x=Math.min(drag.start.x,drag.current.x), y=Math.min(drag.start.y,drag.current.y);
      const w=Math.abs(drag.current.x-drag.start.x), h=Math.abs(drag.current.y-drag.start.y);
      setWhiteoutDraft(null);
      if (w >= .004 && h >= .004) {
        const id=crypto.randomUUID();
        setAnnotations(old=>[...old,{id,page:drag.page,kind:'whiteout',text:'',x,y,w,h,font:'Arial',size:12,color:'#ffffff'}]);
        setSelectedId(id); setStatus('Whiteout area added. It will cover the selected region in the exported PDF.');
      } else setStatus('Whiteout cancelled. Drag across an area to cover it.');
      return;
    }
    if (!drawingRef.current) return;
    const base = drawingBaseRef.current;
    if (base) { undoRef.current = [...undoRef.current.slice(-99), base]; redoRef.current = []; }
    drawingRef.current = null; drawingBaseRef.current = null;
    lastSnapshotRef.current = { annotations, comments, strokes };
    setStatus('Freehand stroke added.');
  }

  async function confirmAndSavePdf() {
    if(large){await exportPdf(false);return;}
    if (!document || busy) return;
    const confirmed = window.confirm(
      (objectEdited||annotations.some(a=>a.deletedOriginal))?'Save permanent deletions to a separate PDF? The source stays unchanged.':'Do you really want to save changes to "' + document.file.name + '"?\\n\\nOK = Save changes to the opened PDF file. Cancel = Keep editing.'
    );
    if (!confirmed) {
      setStatus('Save cancelled. Your edits are still available.');
      return;
    }
    await exportPdf(true);
  }


  async function convertPdfToOffice(format: 'xlsx'|'docx') {
    if (!document || busy) return;
    setBusy(true);
    setDownloadFallback(null);
    setStatus(format==='xlsx'?'Detecting PDF table structure for Excel…':'Extracting PDF text for Word…');
    let loadingTask:ReturnType<typeof pdfjs.getDocument>|null=null;
    try {
      loadingTask=pdfjs.getDocument({data:new Uint8Array(document.bytes.slice(0))});
      const pdf=await loadingTask.promise;
      const excelPages:Array<{page:number;rows:string[][]}>= [];
      const wordPages:WordExportPage[]= [];
      let extractedCharacters=0;
      for(let pageNumber=1;pageNumber<=pdf.numPages;pageNumber++){
        setStatus('Converting page '+pageNumber+' of '+pdf.numPages+'…');
        const pdfPage=await pdf.getPage(pageNumber);
        const viewport=pdfPage.getViewport({scale:1});
        const content=await pdfPage.getTextContent();
        const items=(content.items as any[]).filter(item=>typeof item.str==='string'&&item.str.trim()).map(item=>({
          text:String(item.str).trim(),
          x:Number(item.transform?.[4]||0),
          y:Number(item.transform?.[5]||0),
          width:Number(item.width||0),
          fontSize:Math.max(1,Math.abs(Number(item.transform?.[3]||10)))
        }));
        const lineGroups:Array<{y:number;items:typeof items}>=[];
        for(const item of items){
          let line=lineGroups.find(candidate=>Math.abs(candidate.y-item.y)<=3);
          if(!line){line={y:item.y,items:[]};lineGroups.push(line);}
          line.items.push(item);
          line.y=line.items.reduce((sum,part)=>sum+part.y,0)/line.items.length;
        }
        lineGroups.sort((a,b)=>b.y-a.y);
        const visualLines=lineGroups.map(group=>{
          const ordered=group.items.sort((a,b)=>a.x-b.x);
          const cells:Array<{x:number;text:string;right:number}>=[];
          for(const item of ordered){
            const previous=cells[cells.length-1];
            const gap=previous?item.x-previous.right:0;
            const joinThreshold=Math.max(5,Math.min(16,item.fontSize*0.8));
            if(previous && gap<=joinThreshold){
              previous.text+=' '+item.text;
              previous.right=Math.max(previous.right,item.x+item.width);
            }else{
              cells.push({x:item.x,text:item.text,right:item.x+item.width});
            }
          }
          return {cells,text:cells.map(cell=>cell.text).join('  '),fontSize:ordered.reduce((sum,item)=>sum+item.fontSize,0)/Math.max(1,ordered.length)};
        }).filter(line=>line.text.trim());

        // Repeated horizontal start positions reveal real table columns.
        // A column is accepted only when it aligns across multiple text rows.
        const starts=visualLines.flatMap(line=>line.cells.map(cell=>cell.x)).sort((a,b)=>a-b);
        const anchors:number[]=[];
        starts.forEach(x=>{
          const nearest=anchors.findIndex(anchor=>Math.abs(anchor-x)<=12);
          if(nearest>=0){
            const count=starts.filter(value=>Math.abs(value-anchors[nearest])<=12).length;
            anchors[nearest]=anchors[nearest]+(x-anchors[nearest])/Math.max(2,count);
          }else anchors.push(x);
        });
        anchors.sort((a,b)=>a-b);
        const stableAnchors=anchors.filter(anchor=>
          visualLines.filter(line=>line.cells.some(cell=>Math.abs(cell.x-anchor)<=14)).length>=2
        );
        const tableLines=visualLines.filter(line=>line.cells.length>=2);
        const isTabular=stableAnchors.length>=2 && tableLines.length>=2;
        const rows:string[][]=[];
        if(isTabular){
          visualLines.forEach(line=>{
            const row=Array(stableAnchors.length).fill('');
            line.cells.forEach(cell=>{
              let bestIndex=0;
              let bestDistance=Infinity;
              stableAnchors.forEach((anchor,index)=>{
                const distance=Math.abs(cell.x-anchor);
                if(distance<bestDistance){bestDistance=distance;bestIndex=index;}
              });
              if(bestDistance<=28){
                row[bestIndex]=(row[bestIndex]?(row[bestIndex]+' '):'')+cell.text;
              }else{
                const last=stableAnchors.length-1;
                row[last]=(row[last]?(row[last]+' '):'')+cell.text;
              }
            });
            if(row.some(value=>value.trim())) rows.push(row.map(value=>value.trim()));
          });
        }else{
          visualLines.forEach(line=>rows.push([line.text]));
        }
        let pageRows=rows;
        if(!pageRows.length && ocrPages[pageNumber]?.trim()){
          pageRows=ocrPages[pageNumber].split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map(line=>[line]);
        }
        const pageLines=pageRows.map(row=>row.filter(Boolean).join(' | '));
        pageRows.forEach(row=>row.forEach(cell=>{extractedCharacters+=cell.length;}));
        excelPages.push({page:pageNumber,rows:pageRows});
        const blocks=visualLines.length?buildWordExportBlocks(visualLines,isTabular?stableAnchors:[]):undefined;
        wordPages.push({page:pageNumber,lines:pageLines,blocks,widthPoints:viewport.width,heightPoints:viewport.height,preserveSourceLayout:true});
      }
      if(!extractedCharacters){
        throw new Error('No selectable text was found. For a scanned/image-only PDF, run OCR all pages first, then convert again.');
      }
      const baseName=document.file.name.replace(/\.pdf$/i,'')||'converted';
      if(format==='xlsx'){
        const blob=createExcelBlob(excelPages);
        downloadOfficeFile(blob,baseName+'.xlsx');
        const tablePages=excelPages.filter(item=>item.rows.some(row=>row.length>1)).length;
        setStatus('PDF converted to editable Excel. '+excelPages.reduce((sum,item)=>sum+item.rows.length,0)+' rows exported'+(tablePages?' with table columns detected on '+tablePages+' page(s).':'.'));
      }else{
        const blob=createWordBlob(wordPages);
        downloadOfficeFile(blob,baseName+'.docx');
        setStatus('PDF converted to Word successfully. '+extractedCharacters.toLocaleString()+' text characters exported.');
      }
    }catch(error){
      setStatus(error instanceof Error?error.message:'PDF conversion failed. Please try again.');
    }finally{
      await loadingTask?.destroy().catch(()=>undefined);
      setBusy(false);
    }
  }

  function startPdfDownload() {
    if (!document || busy) return;
    // Always generate and validate a real PDF Blob for Download. The File
    // System Access API remains available through Save, but is deliberately
    // bypassed here to avoid browser-specific empty-file write behaviour.
    void exportPdf(false);
  }

  async function exportSecureRedactedPdf() {
    if (!document || busy) return;
    const masks = annotations.filter(item => item.kind === 'whiteout');
    if (!masks.length) {
      setStatus('Add at least one whiteout mask before creating a secure redacted copy.');
      return;
    }
    const confirmed = window.confirm(
      'Create a SECURE REDACTED copy? Every page will be flattened into a new image-only PDF. The selected whiteout regions will be burned into the page pixels. Text selection/search, links, forms, attachments, metadata and all non-whiteout editor changes will not be preserved. The original PDF will remain unchanged. Continue?'
    );
    if (!confirmed) return;

    setBusy(true);
    setStatus('Preparing secure redacted PDF…');
    let sourceTask: any = null;
    let verifyTask: any = null;
    try {
      sourceTask = pdfjs.getDocument({
        data: new Uint8Array(document.bytes.slice(0)),
        useSystemFonts: true,
        isEvalSupported: false
      });
      const sourcePdf = await sourceTask.promise;
      if (sourcePdf.numPages !== document.pages) {
        throw new Error('Source page-count validation failed. No redacted file was created.');
      }

      const redactedPdf = await PDFDocument.create();
      const masksByPage = new Map<number, TextAnnotation[]>();
      for (const mask of masks) {
        if (!Number.isInteger(mask.page) || mask.page < 1 || mask.page > sourcePdf.numPages ||
            ![mask.x, mask.y, mask.w, mask.h].every(Number.isFinite) ||
            mask.x < 0 || mask.y < 0 || mask.w <= 0 || mask.h <= 0 ||
            mask.x + mask.w > 1.0001 || mask.y + mask.h > 1.0001) {
          throw new Error('A redaction mask has invalid page coordinates. No file was exported.');
        }
        const pageMasks = masksByPage.get(mask.page) || [];
        pageMasks.push(mask);
        masksByPage.set(mask.page, pageMasks);
      }

      const verificationPoints: Array<{ page: number; x: number; y: number }> = [];
      for (let pageNumber = 1; pageNumber <= sourcePdf.numPages; pageNumber++) {
        setStatus('Flattening page ' + pageNumber.toLocaleString() + ' of ' + sourcePdf.numPages.toLocaleString() + '…');
        const sourcePage = await sourcePdf.getPage(pageNumber);
        const scale = 2;
        const viewport = sourcePage.getViewport({ scale });
        const canvas = window.document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d', { alpha: false });
        if (!context) throw new Error('Could not create a page rasterization surface.');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        await sourcePage.render({
          canvasContext: context,
          viewport,
          intent: 'print',
          annotationMode: 2
        }).promise;

        const pageMasks = masksByPage.get(pageNumber) || [];
        for (const mask of pageMasks) {
          const left = Math.max(0, Math.floor(mask.x * viewport.width));
          const top = Math.max(0, Math.floor(mask.y * viewport.height));
          const right = Math.min(canvas.width, Math.ceil((mask.x + mask.w) * viewport.width));
          const bottom = Math.min(canvas.height, Math.ceil((mask.y + mask.h) * viewport.height));
          if (right <= left || bottom <= top) throw new Error('A redaction mask is too small or outside the visible page.');
          context.save();
          context.globalCompositeOperation = 'source-over';
          context.fillStyle = '#ffffff';
          context.fillRect(left, top, right - left, bottom - top);
          context.restore();
          verificationPoints.push({
            page: pageNumber,
            x: Math.min(canvas.width - 1, Math.max(0, Math.floor((left + right) / 2))),
            y: Math.min(canvas.height - 1, Math.max(0, Math.floor((top + bottom) / 2)))
          });
        }

        const pngBlob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode flattened page ' + pageNumber + '.')), 'image/png');
        });
        const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
        const image = await redactedPdf.embedPng(pngBytes);
        const outputPage = redactedPdf.addPage([viewport.width / scale, viewport.height / scale]);
        outputPage.drawImage(image, {
          x: 0, y: 0,
          width: viewport.width / scale,
          height: viewport.height / scale
        });
        canvas.width = 0;
        canvas.height = 0;
        sourcePage.cleanup();
      }
      await sourcePdf.destroy();
      sourceTask = null;

      setStatus('Validating redacted PDF…');
      const outputBytes = await redactedPdf.save({ useObjectStreams: false });
      verifyTask = pdfjs.getDocument({
        data: new Uint8Array(outputBytes.slice(0)),
        isEvalSupported: false
      });
      const verifiedPdf = await verifyTask.promise;
      if (verifiedPdf.numPages !== document.pages) {
        throw new Error('Redacted output page-count verification failed.');
      }
      for (let pageNumber = 1; pageNumber <= verifiedPdf.numPages; pageNumber++) {
        const verifiedPage = await verifiedPdf.getPage(pageNumber);
        const textContent = await verifiedPage.getTextContent();
        if (textContent.items.length !== 0) {
          throw new Error('Redacted output still contains selectable text on page ' + pageNumber + '. Export was blocked.');
        }
        verifiedPage.cleanup();
      }
      for (const point of verificationPoints) {
        const verifiedPage = await verifiedPdf.getPage(point.page);
        const viewport = verifiedPage.getViewport({ scale: 2 });
        const canvas = window.document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) throw new Error('Could not verify the redacted page pixels.');
        await verifiedPage.render({ canvasContext: context, viewport, intent: 'print', annotationMode: 0 }).promise;
        const pixel = context.getImageData(
          Math.min(canvas.width - 1, point.x),
          Math.min(canvas.height - 1, point.y),
          1, 1
        ).data;
        canvas.width = 0;
        canvas.height = 0;
        verifiedPage.cleanup();
        if (pixel[0] < 250 || pixel[1] < 250 || pixel[2] < 250 || pixel[3] !== 255) {
          throw new Error('A redaction mask did not remain opaque white after reopening the exported PDF.');
        }
      }
      await verifiedPdf.destroy();
      verifyTask = null;

      const blob = new Blob([outputBytes.buffer.slice(outputBytes.byteOffset, outputBytes.byteOffset + outputBytes.byteLength) as ArrayBuffer], { type: 'application/pdf' });
      if (blob.size < 100 || new TextDecoder().decode(new Uint8Array(outputBytes.slice(0, 5))) !== '%PDF-') {
        throw new Error('Redacted output failed the PDF file validation.');
      }
      const baseName = document.file.name.replace(/\.pdf$/i, '') || 'document';
      const downloadName = baseName + '-secure-redacted-flattened.pdf';
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = downloadName;
      link.rel = 'noopener';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      setStatus('Secure redacted copy created and reopened successfully. Page count, absence of selectable text and redaction pixels were verified. Original PDF unchanged.');
    } catch (error) {
      setStatus('Secure redaction export stopped: ' + (error instanceof Error ? error.message : 'Unknown error') + '. The original PDF and editor changes remain unchanged.');
    } finally {
      if (sourceTask) await sourceTask.destroy().catch(() => {});
      if (verifyTask) await verifyTask.destroy().catch(() => {});
      setBusy(false);
    }
  }

  async function exportPdf(saveToFile = false, downloadHandle: any = null, outputAction?: (blob:Blob)=>void|Promise<void>) {
    if (!document) return;
    if (large && !outputAction) {
      if (!pageToken || document.pages!==1) {setStatus('Keep one page in the editor to update the complete PDF.');return;}
      saveToFile=false;
      outputAction=async blob=>{
        setStatus('Saving and checking the complete PDF…');
        const saved=await window.proPdfDesktop!.applyEditedPage(large.file.documentId,pageToken,new Uint8Array(await blob.arrayBuffer()));
        if(!saved){setStatus('Save cancelled. Your edits are still available.');return;}
        await deleteOfflineJournal(document.file.name.toLocaleLowerCase()+'|'+document.file.size+'|'+document.file.lastModified).catch(()=>{});
        large.saved(saved);
        leavePageEditor();
      };
    }
    if(objectEdited&&!annotations.length&&!comments.length&&!strokes.length&&!Object.keys(ocrWords).length){
      const blob=new Blob([document.bytes],{type:'application/pdf'});
      const name=document.file.name.replace(/(?:-objects)?\.pdf$/i,'')+'-objects.pdf';
      try{
        if(outputAction){await outputAction(blob);return;}
        let handle=downloadHandle;
        if(saveToFile&&!handle&&typeof (window as any).showSaveFilePicker==='function')handle=await (window as any).showSaveFilePicker({suggestedName:name,types:[{description:'PDF',accept:{'application/pdf':['.pdf']}}]});
        if(handle){
          if(objectOrigin.current&&await handle.isSameEntry(objectOrigin.current))throw Error('Choose a separate output PDF.');
          const w=await handle.createWritable();try{await w.write(blob);await w.close();}catch(e){await w.abort().catch(()=>{});throw e;}
        }else{
          const url=URL.createObjectURL(blob);setDownloadFallback({url,name});const a=window.document.createElement('a');a.href=url;a.download=name;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),120000);
        }
        setStatus('Verified object-edited copy saved. Original unchanged.');
      }catch(e){setStatus('Save cancelled or failed. '+(e as Error).message);}
      return;
    }
    const deletions=annotations.filter(a=>a.deletedOriginal);
    let saveHandle: any = downloadHandle || (!objectEdited&&!deletions.length&&saveToFile ? sourceFileHandleRef.current : null);
    try {
      const picker = (window as any).showSaveFilePicker;
      // For Download, open the native save dialog immediately while the click
      // still has user activation. This avoids browsers blocking a delayed
      // download after the PDF has finished asynchronous processing.
      if (saveToFile && !saveHandle && typeof picker === 'function') {
        saveHandle = await picker({
          suggestedName: document.file.name.toLowerCase().endsWith('.pdf') ? document.file.name.replace(/\.pdf$/i, '-edited.pdf') : document.file.name + '-edited.pdf',
          types: [{ description: 'PDF document', accept: { 'application/pdf': ['.pdf'] } }]
        });
        // Download/Save As always writes a new output file, never overwrites the source handle.
      }
      if((deletions.length||objectEdited)&&saveHandle&&(objectOrigin.current||sourceFileHandleRef.current)&&await saveHandle.isSameEntry(objectOrigin.current||sourceFileHandleRef.current))throw Error('Choose a separate output PDF.');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setStatus('Download cancelled. Your edits are still available.');
        return;
      }
      setStatus(error instanceof Error ? 'Could not open the PDF save dialog: ' + error.message : 'Could not open Save dialog.');
      return;
    }
    setBusy(true);
    let exportLoadingTask:ReturnType<typeof pdfjs.getDocument>|null=null;
    try {
      let sourceBytes = document.bytes.slice(0);
      let nativeEditsApplied = false;
      let nativeObjectRemoved=false;
      // The source is read-only. Commit all explicit deletions before adding
      // any visual edits, and fail closed if the reopened text differs.
      async function readText(bytes:ArrayBuffer,n:number){
        const task=pdfjs.getDocument({data:new Uint8Array(bytes.slice(0))});
        try{
          const doc=await task.promise;
          if(doc.numPages!==document!.pages)throw Error('Deletion changed page count.');
          const p=await doc.getPage(n),content=await p.getTextContent();
          return content.items.flatMap(t=>'str' in t&&t.str.trim()?[t.str]:[]);
        }finally{await task.destroy();}
      }
      if(deletions.length){
        setStatus('Permanently removing selected PDF text and verifying the reopened output…');
        const sourceCheck=await PDFDocument.load(sourceBytes.slice(0),{updateMetadata:false});
        if(sourceCheck.getForm().getFields().some(f=>f.constructor.name==='PDFSignature'))throw Error('Signed document. First create an unsigned working copy in Clean marks.');
        sourceBytes=await removeSelectedText(sourceBytes,deletions,(window as any).proPdfDesktop?.removeUniqueTextBytes,readText);
      }
      const originalEdits = annotations.filter(item => !item.deletedOriginal && item.coverOriginal && item.sourceRect && item.originalText && !item.ocrRebuilt);
      // Only use the audited native byte route for a single unchanged-style,
      // unmoved source object. Other edits retain the existing visual fallback.
      const nativeByteBridge=(window as any).proPdfDesktop?.replaceTextBytes;
      const soleEdit=originalEdits.length===1?originalEdits[0]:null;
      const origin=soleEdit?.nativeEditOrigin;
      if(isDesktopOffline&&nativeByteBridge&&soleEdit&&origin&&
        sourceBytes.byteLength<=100*1024*1024&&!soleEdit.formatChanged&&!soleEdit.deletedOriginal&&
        !soleEdit.kind&&!soleEdit.strikeout&&soleEdit.lineSpacing===undefined&&soleEdit.opacity===undefined&&
        /^\d+-\d+$/.test(soleEdit.sourceHitId||'')&&
        soleEdit.text!==soleEdit.originalText&&
        [soleEdit.originalText||'',soleEdit.text].every(value=>value.trim()&&value.length<=1000&&/^[\x20-\x7E]+$/.test(value))&&
        (['x','y','w','h'] as const).every(key=>Math.abs(soleEdit[key]-origin[key])<1e-8)){
        try{
          setStatus('Preparing audited local original text replacement…');
          const nativeBytes=await nativeByteBridge(new Uint8Array(sourceBytes),soleEdit.page-1,soleEdit.originalText,soleEdit.text);
          if(!(nativeBytes instanceof Uint8Array)||nativeBytes.byteLength<100||nativeBytes.byteLength>100*1024*1024||new TextDecoder().decode(nativeBytes.subarray(0,5))!=='%PDF-')throw Error('Invalid native replacement output.');
          sourceBytes=new Uint8Array(nativeBytes).buffer;
          nativeEditsApplied=true;
        }catch{
          setStatus('Native replacement unavailable for this object; using visual replacement.');
        }
      }
      // An explicit deletion (or unique non-ASCII source replacement) may
      // remove the decoded original object first. Keep the existing visual
      // masking path for underlying scan pixels and draw the replacement.
      // Never report this as general secure redaction.
      const removeBridge=(window as any).proPdfDesktop?.removeUniqueTextBytes;
      if(isDesktopOffline&&!nativeEditsApplied&&removeBridge&&soleEdit&&
        sourceBytes.byteLength<=100*1024*1024&&/^\d+-\d+$/.test(soleEdit.sourceHitId||'')&&
        !soleEdit.kind&&soleEdit.originalText&&soleEdit.originalText.length<=1000&&
        (soleEdit.deletedOriginal||(/[^\x20-\x7E]/.test(soleEdit.originalText)&&soleEdit.text!==soleEdit.originalText))){
        try{
          setStatus('Removing the uniquely identified original PDF text object…');
          const removed=await removeBridge(new Uint8Array(sourceBytes),soleEdit.page-1,soleEdit.originalText);
          if(!(removed instanceof Uint8Array)||removed.byteLength<100||removed.byteLength>100*1024*1024||new TextDecoder().decode(removed.subarray(0,5))!=='%PDF-')throw Error('Invalid native removal output.');
          sourceBytes=new Uint8Array(removed).buffer;
          nativeObjectRemoved=true;
        }catch{
          setStatus('Unique native removal unavailable; using visual replacement.');
        }
      }
      if (originalEdits.length && !isDesktopOffline && !originalEdits.some(item=>item.strikeout||item.lineSpacing!==undefined||item.opacity!==undefined||item.sourceHitId?.startsWith('multi-edit-'))) {
        // Try the optional native-text endpoint when it is deployed. On the
        // static Vercel frontend this route may be rewritten to index.html;
        // detect that and continue with the in-browser whiteout + replacement.
        try {
          setStatus('Preparing original text replacement…');
          const form = new FormData();
          form.append('file', new Blob([sourceBytes], { type: 'application/pdf' }), document.file.name);
          form.append('edits', JSON.stringify(originalEdits.filter(item=>!item.sourceHitId?.startsWith('multi-edit-')).map(item => ({
            page: item.page,
            originalText: item.originalText,
            text: item.text,
            rect: item.sourceRect,
            box: { x0: item.x, y0: item.y, x1: item.x + item.w, y1: item.y + item.h },
            maskColor: item.maskColor || '#ffffff',
            size: item.size,
            color: parseInt(item.color.replace('#',''), 16),
            font: item.font,
            sourceFontFamily: item.sourceFontFamily || item.font,
            sourceFontName: item.sourceFontName || '',
            bold: !!item.bold,
            italic: !!item.italic,
            underline: !!item.underline,
            align: item.align || 'left', baseline: item.sourceBaselineOffset===undefined?undefined:item.y+item.sourceBaselineOffset
          }))));
          const response = await fetch('/api/edit-original-text', { method: 'POST', body: form });
          const contentType = response.headers.get('content-type') || '';
          if (!response.ok || !contentType.toLowerCase().includes('application/pdf')) {
            const failure = contentType.toLowerCase().includes('application/json')
              ? await response.json().catch(() => ({}))
              : {};
            throw new Error(failure.error || 'Native editing service is unavailable.');
          }
          const candidate = await response.arrayBuffer();
          if (candidate.byteLength < 100 || new TextDecoder().decode(new Uint8Array(candidate, 0, 5)) !== '%PDF-') {
            throw new Error('Native editing service returned an invalid PDF.');
          }
          sourceBytes = candidate;
          nativeEditsApplied = true;
        } catch (nativeError) {
          // Keep the original PDF bytes. The PDF-lib export loop below masks
          // the source text and draws the edited text so Download still works.
          setStatus('Using browser-based text replacement…');
        }
      }
      const pdf = await PDFDocument.load(sourceBytes);
      pdf.registerFontkit(fontkit);
      const embeddedFonts = new Map<string, Awaited<ReturnType<typeof pdf.embedFont>>>();
      type OcrExportFont = {font:Awaited<ReturnType<typeof pdf.embedFont>>;coverage:Set<number>};
      let localOcrFonts:OcrExportFont[]|null=null;
      const getLocalOcrFonts=async()=>{
        if(localOcrFonts)return localOcrFonts;
        const loaded:OcrExportFont[]=[];
        for(const item of ocrExportFonts){
          const font=await pdf.embedFont(item.bytes,{subset:false});
          loaded.push({font,coverage:new Set(font.getCharacterSet())});
        }
        localOcrFonts=loaded;
        return loaded;
      };
      const coversOcrText=(coverage:Set<number>,text:string)=>Array.from(text).every(char=>char==='\n'||char==='\r'||coverage.has(char.codePointAt(0)!));
      // Use PDF.js's exact page viewport as the coordinate authority for export.
      // Editor annotations are stored as normalized coordinates in the visible
      // (CropBox + page rotation) viewport, whereas pdf-lib draws in PDF user space.
      // Converting through the inverse viewport transform prevents shifts caused by
      // non-zero CropBox origins, differing MediaBox/CropBox sizes, and page rotation.
      exportLoadingTask=pdfjs.getDocument({data:new Uint8Array(sourceBytes.slice(0)),isEvalSupported:false});
      const exportPdfJs=await exportLoadingTask.promise;
      const exportViewports = new Map<number, any>();
      const getExportViewport = async (pageNumber: number) => {
        let viewport = exportViewports.get(pageNumber);
        if (!viewport) {
          const sourcePage = await exportPdfJs.getPage(pageNumber);
          viewport = sourcePage.getViewport({ scale: 1 });
          exportViewports.set(pageNumber, viewport);
        }
        return viewport;
      };
      const pdfPointFromNormalized = (viewport: any, x: number, y: number): [number, number] => {
        const point = viewport.convertToPdfPoint(x * viewport.width, y * viewport.height);
        return [point[0], point[1]];
      };
      const pdfRectFromNormalized = (viewport: any, x: number, y: number, w: number, h: number) => {
        const points = [
          pdfPointFromNormalized(viewport, x, y),
          pdfPointFromNormalized(viewport, x + w, y),
          pdfPointFromNormalized(viewport, x, y + h),
          pdfPointFromNormalized(viewport, x + w, y + h)
        ];
        const xs = points.map(point => point[0]);
        const ys = points.map(point => point[1]);
        return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
      };
      // When the browser fallback deletes original PDF text, a white mask can
      // also cover table rules underneath the glyphs. Detect straight rules
      // from the original PDF render and redraw only the rule portions inside
      // each deletion mask, between the mask and any replacement text.
      const restoredLinesByAnnotation = new Map<string, Array<{x0:number;y0:number;x1:number;y1:number;thickness:number;color:any}>>();
      if (originalEdits.length && !nativeEditsApplied) {
        try {
          // The export owns this independent loading task until its finally.
          // Never reuse a viewer worker which navigation may cancel.
          const sourcePdf = exportPdfJs;
          const pageIds = [...new Set(originalEdits.map(item => item.page))];
          for (const pageId of pageIds) {
            const sourcePage = await sourcePdf.getPage(pageId);
            const scale = 2;
            const viewport = sourcePage.getViewport({ scale });
            const sourceCanvas = window.document.createElement('canvas');
            sourceCanvas.width = Math.ceil(viewport.width);
            sourceCanvas.height = Math.ceil(viewport.height);
            const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
            if (!sourceContext) continue;
            await sourcePage.render({ canvasContext: sourceContext, viewport }).promise;
            const image = sourceContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
            const pixelIsInk = (x:number,y:number) => {
              if (x<0 || y<0 || x>=image.width || y>=image.height) return false;
              const p=(y*image.width+x)*4;
              // Include anti-aliased gray rules as well as solid black strokes.
              return image.data[p+3]>160 && (image.data[p]*.299+image.data[p+1]*.587+image.data[p+2]*.114)<190;
            };
            for (const item of originalEdits.filter(edit => edit.page === pageId && edit.sourceHitId)) {
              const rects=item.sourceRects?.length?item.sourceRects:[item.sourceRect!];
              const lines:Array<{x0:number;y0:number;x1:number;y1:number;thickness:number;color:any}>=[];
              for (const rect of rects) {
                const x0=Math.max(0,Math.floor(rect.x0*viewport.width)),x1=Math.min(image.width-1,Math.ceil(rect.x1*viewport.width));
                const y0=Math.max(0,Math.floor(rect.y0*viewport.height)),y1=Math.min(image.height-1,Math.ceil(rect.y1*viewport.height));
                if (x1<=x0 || y1<=y0) continue;
                const extraX=Math.round(16*scale),extraY=Math.round(8*scale);
                const scanX0=Math.max(0,x0-extraX),scanX1=Math.min(image.width-1,x1+extraX);
                const scanY0=Math.max(0,y0-extraY),scanY1=Math.min(image.height-1,y1+extraY);
                const scanWidth=scanX1-scanX0+1,scanHeight=scanY1-scanY0+1;
                const groups=(values:number[])=>{
                  const out:number[][]=[];for(const value of values){const last=out[out.length-1];if(last&&value<=last[last.length-1]+1)last.push(value);else out.push([value]);}return out;
                };
                const longestRun=(start:number,end:number,inkAt:(v:number)=>boolean)=>{
                  let run=0,best=0;for(let v=start;v<=end;v++){if(inkAt(v)){run++;best=Math.max(best,run);}else run=0;}return best;
                };
                const horizontalRows:number[]=[];
                for(let y=scanY0;y<=scanY1;y++){
                  let count=0;for(let x=scanX0;x<=scanX1;x++)if(pixelIsInk(x,y))count++;
                  const run=longestRun(scanX0,scanX1,x=>pixelIsInk(x,y));
                  if(count>=Math.max(6,scanWidth*.68)&&run>=Math.max(10,scanWidth*.68))horizontalRows.push(y);
                }
                const verticalCols:number[]=[];
                for(let x=scanX0;x<=scanX1;x++){
                  let count=0;for(let y=scanY0;y<=scanY1;y++)if(pixelIsInk(x,y))count++;
                  const run=longestRun(scanY0,scanY1,y=>pixelIsInk(x,y));
                  if(count>=Math.max(6,scanHeight*.68)&&run>=Math.max(10,scanHeight*.68))verticalCols.push(x);
                }
                const makeColor=(samples:Array<[number,number]>)=>{
                  let rr=0,gg=0,bb=0,n=0;for(const [x,y] of samples){if(!pixelIsInk(x,y))continue;const p=(y*image.width+x)*4;rr+=image.data[p];gg+=image.data[p+1];bb+=image.data[p+2];n++;}
                  return n?rgb(rr/n/255,gg/n/255,bb/n/255):rgb(0,0,0);
                };
                for(const group of groups(horizontalRows)){
                  const row=Math.round((group[0]+group[group.length-1])/2);
                  // Draw only rules that pass through the deleted glyph area.
                  if(row<y0-2||row>y1+2)continue;
                  const samples:Array<[number,number]>=[];for(let x=scanX0;x<=scanX1;x+=Math.max(1,Math.floor(scanWidth/100)))samples.push([x,row]);
                  lines.push({x0:Math.max(0,rect.x0-.003),y0:row/viewport.height,x1:Math.min(1,rect.x1+.003),y1:row/viewport.height,thickness:Math.max(.35,group.length/scale),color:makeColor(samples)});
                }
                for(const group of groups(verticalCols)){
                  const col=Math.round((group[0]+group[group.length-1])/2);
                  if(col<x0-2||col>x1+2)continue;
                  const samples:Array<[number,number]>=[];for(let y=scanY0;y<=scanY1;y+=Math.max(1,Math.floor(scanHeight/100)))samples.push([col,y]);
                  lines.push({x0:col/viewport.width,y0:Math.max(0,rect.y0-.003),x1:col/viewport.width,y1:Math.min(1,rect.y1+.003),thickness:Math.max(.35,group.length/scale),color:makeColor(samples)});
                }
              }
              restoredLinesByAnnotation.set(item.id,lines);
            }
            sourceCanvas.width=0;sourceCanvas.height=0;
          }
        } catch (lineRestoreError) {
          console.warn('Could not detect table rules beneath deleted PDF text:', lineRestoreError);
        }
      }
      // Paint every whiteout first, then all inserted/edited text on top,
      // independent of the order in which the user created the annotations.
      const exportLayer = (item: TextAnnotation) => item.kind === 'whiteout' || item.deletedOriginal ? 0 : item.coverOriginal ? 1 : 2;
      const exportAnnotations = [...annotations].sort((a, b) => exportLayer(a) - exportLayer(b));
      for (const annotation of exportAnnotations) {
        if(annotation.deletedOriginal)continue;
        if (annotation.kind === 'whiteout') {
          const target = pdf.getPage(annotation.page - 1);
          const viewport = await getExportViewport(annotation.page);
          const rect = pdfRectFromNormalized(viewport, annotation.x, annotation.y, annotation.w, annotation.h);
          target.drawRectangle({ ...rect, color: rgb(1,1,1), borderWidth: 0 });
          continue;
        }
        if (annotation.kind === 'image' && annotation.imageData) {
          const target = pdf.getPage(annotation.page - 1);
          const viewport = await getExportViewport(annotation.page);
          const response = await fetch(annotation.imageData);
          const imageBytes = new Uint8Array(await response.arrayBuffer());
          const embeddedImage = annotation.imageData.startsWith('data:image/jpeg') || annotation.imageData.startsWith('data:image/jpg')
            ? await pdf.embedJpg(imageBytes)
            : await pdf.embedPng(imageBytes);
          const topLeft = pdfPointFromNormalized(viewport, annotation.x, annotation.y);
          const topRight = pdfPointFromNormalized(viewport, annotation.x + annotation.w, annotation.y);
          const bottomLeft = pdfPointFromNormalized(viewport, annotation.x, annotation.y + annotation.h);
          target.drawImage(embeddedImage, {
            x: Math.min(topLeft[0],topRight[0],bottomLeft[0]),
            y: Math.min(topLeft[1],topRight[1],bottomLeft[1]),
            width: Math.hypot(topRight[0]-topLeft[0],topRight[1]-topLeft[1]),
            height: Math.hypot(bottomLeft[0]-topLeft[0],bottomLeft[1]-topLeft[1]), opacity: annotation.opacity??1
          });
          continue;
        }
        // A source-text annotation that was only clicked/selected must not be
        // drawn again: the original PDF glyphs remain untouched until the user
        // types a replacement or actually drags the text to a new position.
        if (annotation.sourceHitId && !annotation.coverOriginal) continue;
        // Skip drawing only when the native endpoint really returned a valid PDF.
        // Otherwise the client-side mask and replacement below handle this edit.
        if (nativeEditsApplied && originalEdits.some(edit=>edit.id===annotation.id)) continue;
        const target = pdf.getPage(annotation.page - 1);
        const viewport = await getExportViewport(annotation.page);
        const fontKey = annotation.font + ':' + (annotation.bold ? 'b' : '') + (annotation.italic ? 'i' : '');
        let embedded = embeddedFonts.get(fontKey);
        if (!embedded) {
          // Use a separately uploaded bold/italic face only when available.
          // Otherwise embed the correct standard PDF face so bold/italic flags
          // are preserved in the downloaded file as well as the editor preview.
          const faceSuffix = annotation.bold && annotation.italic ? '-bold-italic' : annotation.bold ? '-bold' : annotation.italic ? '-italic' : '';
          const uploadedFont = fontAssets[annotation.font + faceSuffix] || (!faceSuffix ? fontAssets[annotation.font] : null);
          embedded = uploadedFont
            ? await pdf.embedFont(uploadedFont, { subset: true })
            : await pdf.embedFont(fontStyleFor(annotation));
          embeddedFonts.set(fontKey, embedded);
        }
        if(annotation.text&&!coversOcrText(new Set(embedded.getCharacterSet()),annotation.text)){
          const candidate=(await getLocalOcrFonts()).find(item=>coversOcrText(item.coverage,annotation.text));
          if(!candidate)throw new Error('Edited text on page '+annotation.page+' requires a local Unicode TTF/OTF font covering the complete replacement. Select suitable fonts in the OCR panel and retry.');
          embedded=candidate.font;
        }
        const topLeft = pdfPointFromNormalized(viewport, annotation.x, annotation.y);
        const boxTopRight = pdfPointFromNormalized(viewport, annotation.x + annotation.w, annotation.y);
        const boxWidth = Math.max(1, Math.hypot(boxTopRight[0] - topLeft[0], boxTopRight[1] - topLeft[1]));
        const pageTextRotation = degrees(((viewport.rotation % 360) + 360) % 360);
        if (annotation.coverOriginal) {
          const mask = annotation.maskColor || '#ffffff';
          const maskRgb = rgb(parseInt(mask.slice(1,3),16)/255, parseInt(mask.slice(3,5),16)/255, parseInt(mask.slice(5,7),16)/255);
          // For in-place edits, mask only the original glyph bounds. The edit
          // textarea may grow wider, but its white background must never erase
          // table borders or neighbouring cells in the exported PDF.
          if (annotation.sourceHitId && annotation.sourceRect) {
            const rects = annotation.sourceRects?.length ? annotation.sourceRects : [annotation.sourceRect];
            const pad = 0;
            for (const r of rects) {
              const rect = pdfRectFromNormalized(viewport, r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0);
              target.drawRectangle({
                x: rect.x + pad, y: rect.y + pad,
                width: Math.max(0, rect.width - pad * 2), height: Math.max(0, rect.height - pad * 2),
                color: maskRgb, borderWidth: 0
              });
            }
            // Restore original table rules that were hidden by the text mask.
            // Coordinates are normalized top-down from the original PDF.js
            // render; pdf-lib uses bottom-up page coordinates.
            for (const line of restoredLinesByAnnotation.get(annotation.id) || []) {
              const start = pdfPointFromNormalized(viewport, line.x0, line.y0);
              const end = pdfPointFromNormalized(viewport, line.x1, line.y1);
              target.drawLine({
                start:{x:start[0],y:start[1]},
                end:{x:end[0],y:end[1]},
                thickness:line.thickness,
                color:line.color
              });
            }
          } else {
            const rect = pdfRectFromNormalized(viewport, annotation.x, annotation.y, annotation.w, annotation.h);
            target.drawRectangle({x:rect.x-0.35,y:rect.y-0.35,width:rect.width+0.7,height:rect.height+0.7,color:maskRgb,borderWidth:0});
          }
        }
        let size = annotation.size;
        const color = rgb(parseInt(annotation.color.slice(1,3),16)/255, parseInt(annotation.color.slice(3,5),16)/255, parseInt(annotation.color.slice(5,7),16)/255);
        // The editor textarea and committed text layer use a zero-padding
        // border-box. Export must use the exact same left/top anchor and full
        // box width; an export-only inset shifts table-cell text horizontally.
        const maxWidth = boxWidth;
        const wrapped: string[] = [];
        const hasExplicitLineBreak = annotation.text.includes('\n');
        // Keep a single-line edit as a single PDF text line. Browser font metrics
        // and embedded PDF font metrics can differ slightly, so re-wrapping here
        // caused text that looked one line in the editor to split after download.
        if (!hasExplicitLineBreak) {
          wrapped.push(annotation.text);
        } else {
          for (const paragraph of annotation.text.split('\n')) {
            if (!paragraph) { wrapped.push(''); continue; }
            let current = '';
            for (const word of paragraph.split(/\s+/)) {
              const candidate = current ? current + ' ' + word : word;
              if (current && embedded.widthOfTextAtSize(candidate, size) > maxWidth) {
                wrapped.push(current);
                current = word;
              } else if (!current && embedded.widthOfTextAtSize(word, size) > maxWidth) {
                let chunk = '';
                for (const char of word) {
                  if (chunk && embedded.widthOfTextAtSize(chunk + char, size) > maxWidth) {
                    wrapped.push(chunk);
                    chunk = char;
                  } else chunk += char;
                }
                current = chunk;
              } else current = candidate;
            }
            if (current) wrapped.push(current);
          }
        }
        const widest = Math.max(1, ...wrapped.map(line => embedded.widthOfTextAtSize(line, size)));
        // Fit single-line text to the saved box without adding a line break.
        // Keep the annotation's x/y anchor untouched so its placement remains.
        // Keep the font size identical to the editor. Auto-scaling text to
        // fit the saved rectangle made exported text subtly smaller and moved
        // column alignment compared with the on-screen layout. The box size
        // and font size are user-controlled; export preserves both exactly.
        void widest;
        const lineHeight = size * (annotation.lineSpacing??1.18);
        wrapped.forEach((line, index) => {
          if (!line) return;
          const lineWidth = embedded.widthOfTextAtSize(line, size);
          const align = annotation.align || 'left';
          const displayOffset = align === 'center' ? Math.max(0,(maxWidth-lineWidth)/2) : align === 'right' ? Math.max(0,maxWidth-lineWidth) : 0;
          // Convert the baseline anchor for each line independently. This keeps
          // multi-line text aligned to the same visible top-left position at every zoom.
          const baseline = pdfPointFromNormalized(viewport, annotation.x + displayOffset / viewport.width, annotation.y + (annotation.sourceBaselineOffset??size/viewport.height) + index * lineHeight / viewport.height);
          // Preserve logical Unicode for visible OCR replacements, too: the
          // same Indic font shaping ambiguity affects the extracted glyph text.
          const editedOcrActualText=/[^\x20-\x7E]/.test(line);
          if(editedOcrActualText)target.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence,[
            PDFName.of('Span'),'<< /ActualText '+PDFHexString.fromText(line).toString()+' >>'
          ]));
          target.drawText(line, { x: baseline[0], y: baseline[1], size, font: embedded, color, opacity:annotation.opacity??1, rotate: pageTextRotation });
          if(editedOcrActualText)target.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
          if (annotation.underline) {
            const underlineStart = pdfPointFromNormalized(viewport, annotation.x + displayOffset / viewport.width, annotation.y + (annotation.sourceBaselineOffset??size/viewport.height) + (index * lineHeight + 1.5) / viewport.height);
            const underlineEnd = pdfPointFromNormalized(viewport, annotation.x + (displayOffset + lineWidth) / viewport.width, annotation.y + (annotation.sourceBaselineOffset??size/viewport.height) + (index * lineHeight + 1.5) / viewport.height);
            target.drawLine({ start:{x:underlineStart[0],y:underlineStart[1]}, end:{x:underlineEnd[0],y:underlineEnd[1]}, thickness:0.6, color, opacity:annotation.opacity??1 });
          }
          if(annotation.strikeout){const start=pdfPointFromNormalized(viewport,annotation.x+displayOffset/viewport.width,annotation.y+(size*.65+index*lineHeight)/viewport.height);const end=pdfPointFromNormalized(viewport,annotation.x+(displayOffset+lineWidth)/viewport.width,annotation.y+(size*.65+index*lineHeight)/viewport.height);target.drawLine({start:{x:start[0],y:start[1]},end:{x:end[0],y:end[1]},thickness:.6,color,opacity:annotation.opacity??1});}
        });
      }
      // Export comments as native PDF FreeText annotations so Adobe Acrobat
      // recognises them in its Comments pane instead of flattening them into pixels.
      for (const comment of comments) {
        const target = pdf.getPage(comment.page - 1);
        const { width, height } = target.getSize();
        const boxX = comment.boxX ?? Math.min(.74, Math.max(.02, comment.x + .02));
        const boxY = comment.boxY ?? Math.min(.88, Math.max(.02, comment.y + .01));
        // Use a compact, text-sized annotation rectangle instead of the old
        // fixed quarter-page box. This also gives Acrobat a predictable AP size.
        const fontSize = Math.max(6, Math.min(48, comment.fontSize || 11));
        const lines = (comment.text || '').split(/\r?\n/);
        const maxChars = Math.max(1, ...lines.map(line => line.length));
        const boxWidth = Math.max(72, Math.min(260, maxChars * fontSize * .58 + 16));
        const boxHeight = Math.max(fontSize * 1.8 + 12, lines.length * fontSize * 1.35 + 12);
        const rectWidth = Math.min(width - boxX * width, boxWidth);
        const rectHeight = Math.min(height - boxY * height, boxHeight);
        const rect = [boxX * width, height - (boxY * height + rectHeight), boxX * width + rectWidth, height - boxY * height];
        const bg = (comment.boxColor || '#fff7d6').replace('#', '');
        const fg = (comment.textColor || '#222222').replace('#', '');
        const bgRgb = [0,2,4].map(index => parseInt(bg.slice(index,index+2),16)/255);
        const fgRgb = [0,2,4].map(index => parseInt(fg.slice(index,index+2),16)/255);
        const family = (comment.fontFamily || 'Helvetica').toLowerCase();
        const isTimes = family.includes('times') || family.includes('georgia') || family.includes('cambria');
        const isCourier = family.includes('courier');
        const fontKey = isTimes
          ? (comment.bold && comment.italic ? 'TiBI' : comment.bold ? 'TiBo' : comment.italic ? 'TiIt' : 'TiRo')
          : isCourier ? (comment.bold && comment.italic ? 'CoBI' : comment.bold ? 'CoBo' : comment.italic ? 'CoOb' : 'Cour')
          : (comment.bold && comment.italic ? 'HeBI' : comment.bold ? 'HeBo' : comment.italic ? 'HeIt' : 'Helv');
        const da = '/' + fontKey + ' ' + Math.max(6, Math.min(48, comment.fontSize || 11)) + ' Tf ' + fgRgb.map(value => value.toFixed(4)).join(' ') + ' rg';
        const annotationDict = pdf.context.obj({
          Type: 'Annot', Subtype: 'FreeText', Rect: rect,
          Contents: PDFHexString.fromText(comment.text),
          T: PDFHexString.fromText('ProPDF Studio'),
          NM: PDFHexString.fromText(comment.id),
          F: 4, C: bgRgb, IC: bgRgb, Q: 0,
          DA: PDFString.of(da),
          DR: { Font: {
            Helv: pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' }),
            HeBo: pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica-Bold' }),
            HeIt: pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica-Oblique' }),
            HeBI: pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica-BoldOblique' }),
            TiRo: pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Times-Roman' }),
            TiBo: pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Times-Bold' }),
            TiIt: pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Times-Italic' }),
            TiBI: pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Times-BoldItalic' }),
            Cour: pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Courier' }),
            CoBo: pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Courier-Bold' }),
            CoOb: pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Courier-Oblique' }),
            CoBI: pdf.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Courier-BoldOblique' })
          }},
          BS: { Type: 'Border', W: 1, S: PDFName.of('S') },
          DS: PDFString.of('font-size: ' + (comment.fontSize || 11) + 'pt; color: #' + fg + '; font-weight: ' + (comment.bold ? 'bold' : 'normal') + '; font-style: ' + (comment.italic ? 'italic' : 'normal') + ';')
        });
        // Supply an explicit normal appearance stream. Without /AP some PDF
        // viewers regenerate FreeText appearance from /DA differently, which
        // can cause doubled/overlapping comment text after download.
        const appearanceLines = (comment.text || '').split(/\r?\n/);
        const apFontSize = fontSize;
        const apLeading = apFontSize * 1.25;
        const apTop = rectHeight - 7 - apFontSize;
        const apText = appearanceLines.map((line,index) =>
          'BT /' + fontKey + ' ' + apFontSize + ' Tf ' +
          fgRgb.map(value => value.toFixed(4)).join(' ') + ' rg 1 0 0 1 8 ' +
          Math.max(4, apTop - index * apLeading).toFixed(2) + ' Tm ' +
          PDFHexString.fromText(line).toString() + ' Tj ET'
        ).join('\n');
        const apContent = 'q ' + bgRgb.map(value => value.toFixed(4)).join(' ') +
          ' rg 0 0 ' + rectWidth.toFixed(2) + ' ' + rectHeight.toFixed(2) +
          ' re f Q\n' + apText;
        const apResources = pdf.context.obj({ Font: {
          [fontKey]: pdf.context.obj({ Type:'Font', Subtype:'Type1', BaseFont:
            fontKey.startsWith('Ti') ? (fontKey==='TiBo'?'Times-Bold':fontKey==='TiIt'?'Times-Italic':fontKey==='TiBI'?'Times-BoldItalic':'Times-Roman') :
            fontKey.startsWith('Co') ? (fontKey==='CoBo'?'Courier-Bold':fontKey==='CoOb'?'Courier-Oblique':fontKey==='CoBI'?'Courier-BoldOblique':'Courier') :
            (fontKey==='HeBo'?'Helvetica-Bold':fontKey==='HeIt'?'Helvetica-Oblique':fontKey==='HeBI'?'Helvetica-BoldOblique':'Helvetica')
          })
        }});
        const apStream = pdf.context.stream(apContent, {
          Type:'XObject', Subtype:'Form', FormType:1,
          BBox:[0,0,rectWidth,rectHeight], Resources:apResources
        } as any);
        annotationDict.set(PDFName.of('AP'), pdf.context.obj({ N: pdf.context.register(apStream) }));
        target.node.addAnnot(pdf.context.register(annotationDict));
      }
      for (const stroke of strokes) {
        const target = pdf.getPage(stroke.page - 1); const { width, height } = target.getSize();
        const color = rgb(parseInt(stroke.color.slice(1,3),16)/255, parseInt(stroke.color.slice(3,5),16)/255, parseInt(stroke.color.slice(5,7),16)/255);
        for (let i=1;i<stroke.points.length;i++) {
          const a=stroke.points[i-1], b=stroke.points[i];
          target.drawLine({ start:{x:a.x*width,y:height-a.y*height}, end:{x:b.x*width,y:height-b.y*height}, thickness:stroke.width, color, opacity:stroke.opacity??1 });
          target.drawCircle({ x:a.x*width, y:height-a.y*height, size:stroke.width/2, color, opacity:stroke.opacity??1 });
          if (i===stroke.points.length-1) target.drawCircle({ x:b.x*width, y:height-b.y*height, size:stroke.width/2, color, opacity:stroke.opacity??1 });
        }
      }
      // Select a font that covers the entire recognized word. Never silently
      // discard Hindi/Gujarati text or replace unsupported characters.
      const ocrFont = await pdf.embedFont(StandardFonts.Helvetica);
      // Searchable-only OCR uses standard ASCII glyphs and logical ToUnicode
      // banks for other scripts. Local fonts are needed only for visible edits.
      // Invisible OCR need not use shaped glyphs. Give each logical scalar a
      // distinct one-byte code and a ToUnicode mapping. PDF readers which do
      // not honor ActualText can then recover the same logical Unicode.
      type LogicalOcrBank={font:Awaited<ReturnType<typeof pdf.embedFont>>;codes:Map<string,string>};
      const logicalOcrBanks:LogicalOcrBank[]=[];
      const logicalOcrAlphabet=Array.from({length:94},(_,i)=>String.fromCharCode(33+i));
      const encodeLogicalOcrWord=async(text:string)=>{
        const scalars=[...new Set(Array.from(text))];
        if(scalars.length>logicalOcrAlphabet.length)throw Error('OCR word exceeds logical Unicode mapping capacity.');
        let bank=logicalOcrBanks.find(item=>item.codes.size+scalars.filter(char=>!item.codes.has(char)).length<=logicalOcrAlphabet.length);
        if(!bank){
          if(logicalOcrBanks.length>=512)throw Error('OCR Unicode mapping capacity exceeded. Export a smaller page range.');
          bank={font:await pdf.embedFont(StandardFonts.Helvetica),codes:new Map()};
          logicalOcrBanks.push(bank);
        }
        for(const char of scalars)if(!bank.codes.has(char))bank.codes.set(char,logicalOcrAlphabet[bank.codes.size]);
        return {font:bank.font,text:Array.from(text,char=>bank!.codes.get(char)!).join('')};
      };
      for (const [pageNumber, words] of Object.entries(ocrWords)) {
        const number=Number(pageNumber);
        if(!Number.isSafeInteger(number)||number<1||number>pdf.getPageCount())continue;
        const target = pdf.getPage(number - 1);
        const viewport=await getExportViewport(number);
        for (const word of words) {
          if (!word.text || ![word.x,word.y,word.w,word.h].every(Number.isFinite) || word.w <= 0 || word.h <= 0) continue;
          // Edited or deleted OCR lines already have a visible replacement/mask.
          // Do not also export their obsolete recognized words as invisible text.
          if(ocrWordCoveredByEdit(word,annotations,number))continue;
          const text=word.text.trim();
          if(!text)continue;
          const left=pdfPointFromNormalized(viewport,word.x,word.y+word.h*0.92);
          const right=pdfPointFromNormalized(viewport,word.x+word.w,word.y+word.h*0.92);
          const top=pdfPointFromNormalized(viewport,word.x,word.y);
          const availableWidth=Math.hypot(right[0]-left[0],right[1]-left[1]);
          const availableHeight=Math.hypot(top[0]-left[0],top[1]-left[1]);
          const needsActualText=/[^\x20-\x7E]/.test(text);
          const logical=needsActualText?await encodeLogicalOcrWord(text):{font:ocrFont,text};
          const naturalWidth=logical.font.widthOfTextAtSize(logical.text,1);
          if(!Number.isFinite(naturalWidth)||naturalWidth<=0||availableWidth<=0||availableHeight<=0)continue;
          const size=Math.min(300,availableHeight,availableWidth/naturalWidth);
          if(!Number.isFinite(size)||size<=0)continue;
          const angle=Math.atan2(right[1]-left[1],right[0]-left[0])*180/Math.PI;
          // Indic shaping can reuse glyph IDs with ambiguous ToUnicode mappings.
          // The invisible word carries its exact logical OCR Unicode sequence
          // in a PDF ActualText span, without changing the rendered scan.
          if(needsActualText)target.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence,[
            PDFName.of('Span'),'<< /ActualText '+PDFHexString.fromText(text).toString()+' >>'
          ]));
          target.drawText(logical.text,{
            x:left[0],y:left[1],size,font:logical.font,
            rotate:degrees(angle),opacity:0
          });
          if(needsActualText)target.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
        }
      }
      // Embed after the final encodeText call; pdf-lib will not overwrite an
      // already embedded unmodified font during save. CMap destinations are
      // UTF-16BE without a BOM, including surrogate pairs for astral scalars.
      for(const bank of logicalOcrBanks){
        await bank.font.embed();
        const hex=(value:string)=>Array.from({length:value.length},(_,i)=>value.charCodeAt(i).toString(16).padStart(4,'0')).join('').toUpperCase();
        const mappings=[...bank.codes.entries()].map(([char,code])=>'<'+code.charCodeAt(0).toString(16).padStart(2,'0').toUpperCase()+'> <'+hex(char)+'>').join('\n');
        const cmap='/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /ProPDFLogicalOCR def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n'+bank.codes.size+' beginbfchar\n'+mappings+'\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
        const dictionary=pdf.context.lookup(bank.font.ref,PDFDict);
        dictionary.set(PDFName.of('ToUnicode'),pdf.context.register(pdf.context.flateStream(cmap)));
      }
      const commentFont = await pdf.embedFont(StandardFonts.Helvetica);
      for (const comment of comments) {
        const target = pdf.getPage(comment.page - 1);
        const { width, height } = target.getSize();
        const cardWidth = width * 0.24;
        const cardHeight = Math.max(34, height * 0.075);
        const anchor = { x: comment.x * width, y: height - comment.y * height };
        // Preserve the user's dragged comment-card position in the exported PDF.
        // boxX/boxY are normalized top-left coordinates in the on-screen page.
        const requestedX = (comment.boxX ?? Math.min(.74, Math.max(.02, comment.x + .02))) * width;
        const requestedTop = (comment.boxY ?? Math.min(.88, Math.max(.02, comment.y + .01))) * height;
        const cardX = Math.max(4, Math.min(width - cardWidth - 4, requestedX));
        const cardY = Math.max(4, Math.min(height - cardHeight - 4, height - requestedTop - cardHeight));
        const connectorEnd = { x: cardX, y: cardY + cardHeight / 2 };
        const commentColor = rgb(0.82, 0.54, 0.15);
        target.drawLine({ start: anchor, end: connectorEnd, thickness: 1.4, color: commentColor });        target.drawCircle({ x: anchor.x, y: anchor.y, size: 4, color: commentColor });
        target.drawRectangle({
          x: cardX, y: cardY, width: cardWidth, height: cardHeight,
          color: rgb(1, 0.98, 0.93), borderColor: rgb(0.93, 0.81, 0.62), borderWidth: 0.8
        });
        target.drawText(comment.text, {
          x: cardX + 6, y: cardY + cardHeight - 13, size: 8, font: commentFont,
          color: rgb(0.42, 0.31, 0.13), maxWidth: cardWidth - 12, lineHeight: 10
        });
      }
      // Whiteout must sit above *all* page content and existing PDF annotations.
      // A page-content rectangle alone can appear underneath widgets, stamps,
      // comments, or other source annotations in some viewers. Add a printable
      // Square annotation with an explicit appearance stream, appended last in
      // /Annots, while retaining the content-stream rectangle as a fallback.
      const whiteoutAnnotations = annotations.filter(item =>
        item.kind === 'whiteout' && item.w > 0 && item.h > 0 &&
        item.page >= 1 && item.page <= pdf.getPageCount()
      );
      for (const item of whiteoutAnnotations) {
        const target = pdf.getPage(item.page - 1);
        const viewport = await getExportViewport(item.page);
        const rect = pdfRectFromNormalized(viewport, item.x, item.y, item.w, item.h);
        const left = Math.min(rect.x, rect.x + rect.width);
        const bottom = Math.min(rect.y, rect.y + rect.height);
        const width = Math.abs(rect.width);
        const height = Math.abs(rect.height);
        if (!(width > 0 && height > 0)) continue;
        const appearance = pdf.context.stream(
          'q 1 1 1 rg 0 0 ' + width.toFixed(4) + ' ' + height.toFixed(4) + ' re f Q',
          {
            Type: 'XObject',
            Subtype: 'Form',
            FormType: 1,
            BBox: [0, 0, width, height],
            Resources: pdf.context.obj({})
          } as any
        );
        const annotation = pdf.context.obj({
          Type: 'Annot',
          Subtype: 'Square',
          Rect: [left, bottom, left + width, bottom + height],
          Contents: PDFHexString.fromText('ProPDF Whiteout'),
          NM: PDFHexString.fromText('proPdfWhiteout-' + item.id),
          F: 4,
          C: [1, 1, 1],
          IC: [1, 1, 1],
          CA: 1,
          Border: [0, 0, 0],
          BS: { Type: 'Border', W: 0, S: 'S' }
        });
        annotation.set(PDFName.of('AP'), pdf.context.obj({
          N: pdf.context.register(appearance)
        }));
        // addAnnot appends to the page annotation array, keeping this whiteout
        // above pre-existing annotations and the comments exported earlier.
        target.node.addAnnot(pdf.context.register(annotation));
      }
      const bytes = await pdf.save({ useObjectStreams: false });
      if (!bytes || bytes.byteLength < 100 || String.fromCharCode(...bytes.slice(0,5)) !== '%PDF-') {
        throw new Error('PDF export returned an empty file. Your edits are still available; please try Download again.');
      }
      // Copy the exact byte range into a standalone ArrayBuffer. Passing the
      // PDFDocument Uint8Array view directly to Blob can produce a zero-byte
      // or truncated file in some browser/runtime combinations.
      const pdfBuffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(pdfBuffer).set(bytes);
      for(const edit of deletions){
        if((await readText(pdfBuffer,edit.page)).join('').normalize('NFKC').replace(/\s+/gu,'').includes(edit.originalText!.normalize('NFKC').replace(/\s+/gu,'')))throw Error('Deleted text is still searchable in the final PDF. Export blocked.');
      }
      const downloadBytes = new Uint8Array(pdfBuffer.byteLength);
      downloadBytes.set(new Uint8Array(pdfBuffer));
      const pdfBlob = new Blob([downloadBytes], { type: 'application/pdf' });
      if (pdfBlob.size !== bytes.byteLength || pdfBlob.size < 100) {
        throw new Error('The generated PDF data is incomplete. Your edits are still available.');
      }
      const blobCheck = new Uint8Array(await pdfBlob.slice(0, 5).arrayBuffer());
      if (new TextDecoder().decode(blobCheck) !== '%PDF-') throw new Error('The download file failed its PDF header check. No empty file was saved.');
      const verifiedPdf = await PDFDocument.load(pdfBuffer.slice(0));
      if (verifiedPdf.getPageCount() !== pdf.getPageCount()) throw new Error('PDF verification failed. Your edits are preserved.');
      if(outputAction){await outputAction(pdfBlob);return;}
      const downloadName = document.file.name.toLowerCase().endsWith('.pdf')
        ? document.file.name.replace(/\.pdf$/i, '-edited.pdf')
        : document.file.name + '-edited.pdf';
      let savedToFile = false;
      if (saveHandle) {
        let writable: any = null;
        try {
          writable = await saveHandle.createWritable({ keepExistingData: false });
          await writable.write(downloadBytes);
          await writable.truncate(downloadBytes.byteLength);
          await writable.close();
          writable = null;
          const writtenFile = await saveHandle.getFile();
          if (!writtenFile || writtenFile.size !== downloadBytes.byteLength || writtenFile.size < 100) throw new Error('Saved file size verification failed: expected '+downloadBytes.byteLength+' bytes, got '+(writtenFile?.size ?? 0)+'.');
          const writtenHead = new Uint8Array(await writtenFile.slice(0,5).arrayBuffer());
          if (new TextDecoder().decode(writtenHead) !== '%PDF-') throw new Error('Saved file does not contain a valid PDF header.');
          savedToFile = true;
        } catch (writeError) {
          try { await writable?.abort?.(); } catch { /* ignore cleanup failure */ }
          // If a browser grants the picker but fails to write, still offer a
          // normal download instead of silently creating an empty file.
          setStatus('Direct save failed: ' + (writeError instanceof Error ? writeError.message : 'Unknown file write error') + '. Use the Download ready link below.');
        }
      }
      if (!savedToFile) {
        const url = URL.createObjectURL(pdfBlob);
        setDownloadFallback({url,name:downloadName});
        const anchor = window.document.createElement('a');
        anchor.href = url;
        anchor.download = downloadName;
        anchor.type = 'application/pdf';
        anchor.rel = 'noopener';
        anchor.style.position = 'fixed';
        anchor.style.left = '-10000px';
        window.document.body.appendChild(anchor);
        // Trigger the standard browser download so the file appears in the
        // browser Downloads list/shelf, while retaining the retry link as backup.
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 120000);
      }
      // Make the committed PDF the new editor source; subsequent saves must not
      // replay edits against the original, unmodified bytes.
      if(deletions.length)sourceFileHandleRef.current=null;
      const committedBytes = pdfBuffer.slice(0);
      const committedFile = new File([pdfBlob], document.file.name, { type: 'application/pdf' });
      setDocument({ file: committedFile, bytes: committedBytes, pages: pdf.getPageCount() });
      if (savedToFile || !saveToFile) {
        setAnnotations([]);
        setEditingTextId(null);
        setComments([]);
        setStrokes([]);
        setOcrWords({});
        setOcrPages({});
        setSearchHighlights([]);
        setSearchResults([]);
        setSelectedId(null);
      }
      // A successful PDF save is not proof that the underlying source text
      // was removed. Full Editor uses a visual mask if the native rewrite
      // was unavailable. Keep that distinction visible after export.
      const deletionNotice=deletions.length?(deletions.length===1?' One unique native text object was removed.':' '+deletions.length+' native text objects were removed.')+' Reopened PDF verified. Original file preserved.':'';
      const visualOnlyNotice=originalEdits.length&&!nativeEditsApplied
        ? (nativeObjectRemoved?' One unique native text object was removed; other PDF content may remain. This is not secure redaction.':' Warning: original native text may remain searchable underneath the visual replacement; this is not secure redaction.')
        : '';
      setStatus((savedToFile
        ? 'Edited PDF saved successfully as ' + downloadName + ' (' + Math.round(pdfBlob.size / 1024) + ' KB).'
        : 'Download started: ' + downloadName + ' (' + pdfBlob.size.toLocaleString() + ' bytes). Check your browser Downloads list.')+deletionNotice+visualOnlyNotice);

    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'PDF export failed.');
    } finally {
      // Dispose the temporary PDF.js document/worker on success, rejection,
      // cancelled output, or early return. The interactive viewer owns a
      // different loading task and must stay open.
      try { await exportLoadingTask?.destroy(); } catch { /* cleanup must not mask the export outcome */ }
      setBusy(false);
    }
  }


  function downloadStudioFile(blob:Blob,name:string) {
    const url=URL.createObjectURL(blob);const a=window.document.createElement('a');a.href=url;a.download=name;window.document.body.appendChild(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),120000);
  }
  async function saveAsStudio() {
    if(large){await exportPdf(false);return;}
    if(!document||busy)return;
    try { const picker=(window as any).showSaveFilePicker;
      if(typeof picker!=='function'){startPdfDownload();return;}
      const handle=await picker({suggestedName:document.file.name.replace(/\.pdf$/i,'-edited.pdf'),types:[{description:'PDF document',accept:{'application/pdf':['.pdf']}}]});
      if(handle) await exportPdf(false,handle);
    }catch(e){if(!(e instanceof DOMException&&e.name==='AbortError'))setStatus('Save As failed. Try Download.');}
  }
  function printStudio() {
    if(!document||busy)return;
    if(isDesktopOffline&&window.proPdfDesktop){void exportPdf(false,null,async blob=>{const opened=await window.proPdfDesktop!.openPrintPreview(new Uint8Array(await blob.arrayBuffer()));if(!opened){setStatus('Print cancelled.');return;}setStatus('Printable PDF opened in your Windows PDF viewer. Use Ctrl+P to print.');});return;}
    const popup=window.open('','_blank');if(!popup){setStatus('Allow popups to open the printable PDF.');return;}
    popup.document.title='Preparing printable PDF';popup.document.body.textContent='Preparing the edited PDF for printing…';
    void exportPdf(false,null,blob=>{const url=URL.createObjectURL(blob);popup.location.href=url;window.setTimeout(()=>URL.revokeObjectURL(url),600000);setStatus('Printable PDF opened. Use the browser PDF viewer Print button or Ctrl+P.');});
  }
  async function replaceStudioSource(pdf:PDFDocument) {
    if(!document)return;const bytes=await pdf.save();const buffer=new Uint8Array(bytes).buffer;
    setDocument({file:new File([buffer],document.file.name,{type:'application/pdf'}),bytes:buffer,pages:pdf.getPageCount()});
  }
  async function appendBlankStudio() {
    if(!document||busy)return;if(document.pages>=MAX_PDF_PAGES){setStatus('Page limit reached.');return;}
    setBusy(true);try{const pdf=await PDFDocument.load(document.bytes.slice(0));pdf.addPage([595.28,841.89]);await replaceStudioSource(pdf);setPage(pdf.getPageCount());setPageNumberInput(String(pdf.getPageCount()));setStatus('Blank A4 page appended. Reorder using page thumbnails.');}catch(e){setStatus('Could not insert a blank page.');}finally{setBusy(false);}
  }
  async function refreshStudioForms() {
    if(!document)return;try{const pdf=await PDFDocument.load(document.bytes.slice(0));const fields=pdf.getForm().getFields().map(f=>{const name=f.getName();if(f instanceof PDFTextField)return{name,kind:'text',value:f.getText()||''};if(f instanceof PDFCheckBox)return{name,kind:'check',value:f.isChecked()?'true':'false'};if(f instanceof PDFDropdown||f instanceof PDFOptionList)return{name,kind:'choice',value:f.getSelected()[0]||'',options:f.getOptions()};if(f instanceof PDFRadioGroup)return{name,kind:'choice',value:f.getSelected()||'',options:f.getOptions()};return{name,kind:'unsupported',value:''};});setFormFields(fields);}catch{setStatus('Could not read PDF form fields.');}
  }
  async function applyStudioForms() {
    if(!document||busy)return;setBusy(true);try{const pdf=await PDFDocument.load(document.bytes.slice(0));const form=pdf.getForm();for(const entry of formFields){const f=form.getField(entry.name);if(f.isReadOnly())continue;if(f instanceof PDFTextField)f.setText(entry.value);else if(f instanceof PDFCheckBox){if(entry.value==='true')f.check();else f.uncheck();}else if((f instanceof PDFDropdown||f instanceof PDFOptionList||f instanceof PDFRadioGroup)&&entry.value)f.select(entry.value);}await replaceStudioSource(pdf);setStatus('Form field values applied. Save or Download to export.');}catch(e){setStatus(e instanceof Error?e.message:'Could not apply form values.');}finally{setBusy(false);}
  }
  async function refreshStudioAttachments() {
    if(!document)return;try{const task=pdfjs.getDocument({data:new Uint8Array(document.bytes.slice(0))});const pdf=await task.promise;try{const entries=await pdf.getAttachments();setAttachmentItems(Object.values(entries||{}).filter((a):a is {filename:string;content:Uint8Array}=>!!a&&typeof a==='object'&&'filename' in a&&typeof a.filename==='string'&&'content' in a&&a.content instanceof Uint8Array).map(a=>({name:a.filename,content:a.content})));}finally{await pdf.destroy();}}catch{setStatus('Could not read PDF attachments.');}
  }
  async function addStudioAttachment(file?:File) {
    if(!file||!document||busy)return;if(file.size>20*1024*1024||document.file.size+file.size>MAX_PDF_FILE_BYTES){setStatus('Attachment exceeds the supported size.');return;}setBusy(true);try{const pdf=await PDFDocument.load(document.bytes.slice(0));await pdf.attach(await file.arrayBuffer(),file.name,{mimeType:file.type||'application/octet-stream'});const bytes=await pdf.save();const buffer=new Uint8Array(bytes).buffer;setDocument({file:new File([buffer],document.file.name,{type:'application/pdf'}),bytes:buffer,pages:pdf.getPageCount()});setStatus('Attachment added. Save or Download to export.');const task=pdfjs.getDocument({data:new Uint8Array(buffer.slice(0))});const view=await task.promise;try{const entries=await view.getAttachments();setAttachmentItems(Object.values(entries||{}).filter((a):a is {filename:string;content:Uint8Array}=>!!a&&typeof a==='object'&&'filename' in a&&typeof a.filename==='string'&&'content' in a&&a.content instanceof Uint8Array).map(a=>({name:a.filename,content:a.content})));}finally{await view.destroy();}}catch(e){setStatus('Could not attach file.');}finally{setBusy(false);}
  }
  function moveStudioLayer(front:boolean) {
    if(!selected||selected.kind==='whiteout'||selected.coverOriginal||selected.deletedOriginal)return;
    setAnnotations(old=>{const item=old.find(a=>a.id===selected.id);if(!item)return old;const others=old.filter(a=>a.id!==item.id);return front?[...others,item]:[item,...others];});setStatus(front?'Object brought to front.':'Object sent to back.');
  }
  function chooseStudioMarkup(mode:'highlight'|'underline'|'strike') {
    setMarkupMode(mode);setTool('draw');setSelectedId(null);setEditingTextId(null);setStatus('Drag horizontally across text to add '+mode+' markup. This is a visual markup, not a text-content change.');
  }
  async function protectStudioPdf(){
    if(!document||busy||!pdfPassword||!ownerPassword||pdfPassword===ownerPassword)return;
    const userPassword=pdfPassword,owner=ownerPassword;setProtectDialog(false);setPdfPassword('');setOwnerPassword('');
    await exportPdf(false,null,async blob=>{if(isDesktopOffline){if(blob.size>100*1024*1024)throw Error('Local password protection supports PDFs up to 100 MiB.');if(!window.proPdfDesktop)throw Error('Local encryption engine unavailable.');const saved=await window.proPdfDesktop.protectPdf(new Uint8Array(await blob.arrayBuffer()),{userPassword,ownerPassword:owner,print:protectPrint,copy:protectCopy,edit:protectEdit});setStatus(saved?'AES-256 password-protected PDF saved locally. Original unchanged.':'Password protection cancelled.');return;}if(blob.size>4000000)throw Error('Password protection supports exported PDFs up to 4 MB.');const form=new FormData();form.append('file',blob,'document.pdf');form.append('userPassword',userPassword);form.append('ownerPassword',owner);form.append('print',String(protectPrint));form.append('copy',String(protectCopy));form.append('edit',String(protectEdit));const res=await fetch('/api/protect-pdf',{method:'POST',body:form});if(!res.ok||!res.headers.get('content-type')?.includes('application/pdf'))throw Error('Password protection failed. The original PDF is unchanged.');const result=await res.blob();if(result.size<100)throw Error('Invalid protected PDF.');downloadStudioFile(result,document.file.name.replace(/\.pdf$/i,'-protected.pdf'));setStatus('Password-protected PDF downloaded. Original remains unchanged.');});
  }
  async function splitPdf(split:boolean) {
    if (!document || busy) return;
    const groups = await selectPages(split,document.pages,page);
    if(!groups)return;
    const save=async(blob:Blob)=>{
      if(window.proPdfDesktop && blob.size<=256*1024**2){
        const saved=await window.proPdfDesktop.exportPages(null,groups,new Uint8Array(await blob.arrayBuffer()));
        setStatus(saved?'Saved '+saved.pageCount+' page(s) in '+saved.files+' PDF(s) · '+saved.name:'Export cancelled.');
        return;
      }
      const source=await PDFDocument.load(await blob.arrayBuffer());
      const files=[];
      let size=0;
      for(const group of groups){
        const output=await PDFDocument.create();
        const pages=await output.copyPages(source,group.map(n=>n-1));
        pages.forEach(p=>output.addPage(p));
        const content=await output.save();
        size+=content.length;
        if(size>512*1024**2&&groups.length>1)throw Error('Split fewer pages per batch to reduce memory use.');
        files.push({name:'Part-'+String(files.length+1).padStart(3,'0')+'.pdf',content});
      }
      if(files.length===1)downloadStudioFile(new Blob([new Uint8Array(files[0].content)],{type:'application/pdf'}),'extracted-pages.pdf');
      else downloadStudioFile(makeOfficeZip(files),'split-pages.zip');
      setStatus('Created '+files.length+' PDF(s) from selected pages.');
    };
    try {
      setBusy(true);setStatus('Exporting selected pages…');
      if(!annotations.length&&!comments.length&&!strokes.length&&!Object.keys(ocrWords).length)
        await save(new Blob([document.bytes],{type:'application/pdf'}));
      else await exportPdf(false,null,save);
    }catch(e){setStatus(e instanceof Error?e.message:'Page export failed.');}
    finally{setBusy(false);}
  }

  async function rotatePages(mode: 'all' | 'current' | 'custom') {
    if (!document || busy) return;
    let pagesToRotate: number[];
    if (mode === 'all') {
      pagesToRotate = Array.from({ length: document.pages }, (_, index) => index + 1);
    } else if (mode === 'current') {
      // The active page is the page the user is viewing/has selected.
      pagesToRotate = [Math.min(document.pages, Math.max(1, page))];
    } else {
      const entry = await askStudio(
        'Enter page numbers or ranges to rotate clockwise by 90°. Examples: 1-5 or 1, 3, 7 or 1-3, 8, 10-12',
        String(page)
      );
      if (entry === null) return;
      const tokens = entry.split(',').map(value => value.trim()).filter(Boolean);
      if (!tokens.length) { setStatus('Enter at least one page number or range.'); return; }
      const requested = new Set<number>();
      for (const token of tokens) {
        const match = token.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
        if (!match) { setStatus('Invalid page entry: "' + token + '". Use numbers and ranges such as 1-5, 3, 7.'); return; }
        const start = Number(match[1]);
        const end = match[2] === undefined ? start : Number(match[2]);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < 1 || start > document.pages || end > document.pages) {
          setStatus('Page numbers must be between 1 and ' + document.pages + '.'); return;
        }
        if (start > end) { setStatus('Page range "' + token + '" must be entered in ascending order, for example 1-5.'); return; }
        for (let number = start; number <= end; number++) requested.add(number);
      }
      pagesToRotate = [...requested].sort((a, b) => a - b);
    }
    if (!pagesToRotate.length) return;
    setBusy(true);
    setStatus('Rotating ' + pagesToRotate.length + ' page(s)…');
    try {
      const pdf = await PDFDocument.load(document.bytes.slice(0));
      for (const pageNumber of pagesToRotate) {
        const target = pdf.getPage(pageNumber - 1);
        const currentAngle = ((target.getRotation().angle % 360) + 360) % 360;
        target.setRotation(degrees((currentAngle + 90) % 360));
      }
      const bytes = await pdf.save({ useObjectStreams: false });
      // Re-open the generated bytes and verify the page rotation before replacing
      // the active document, so a failed write cannot look like a successful rotate.
      const verified = await PDFDocument.load(bytes.slice(0));
      for (const pageNumber of pagesToRotate) {
        const angle = ((verified.getPage(pageNumber - 1).getRotation().angle % 360) + 360) % 360;
        if (angle % 90 !== 0) throw new Error('Rotation verification failed for page ' + pageNumber + '.');
      }
      const file = new File([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], document.file.name, { type: 'application/pdf' });
      setDocument({ file, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, pages: verified.getPageCount() });
      setPage(page);
      setPageNumberInput(String(page));
      setSelectedId(null);
      setStatus(pagesToRotate.length === document.pages
        ? 'All ' + pagesToRotate.length + ' pages rotated 90 degrees clockwise.'
        : 'Rotated page(s) ' + pagesToRotate.join(', ') + ' 90 degrees clockwise. The updated PDF preview is refreshed.');
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Could not rotate pages.'); }
    finally { setBusy(false); }
  }

  function remapEditorPages(mapPage:(n:number)=>number,deleted=new Set<number>()){
    const mapId=(id:string):string=>id.startsWith('multi-edit-')?
      'multi-edit-'+id.slice(11).split('|').map(mapId).join('|'):
      id.replace(/^(ocr-line-|search-native-|search-ocr-)?(\d+)-/,(_,prefix,n)=>(prefix||'')+mapPage(Number(n))+'-');
    const move=<T extends {page:number;sourceHitId?:string}>(items:T[])=>items.filter(item=>!deleted.has(item.page)).map(item=>{
      const copy={...item,page:mapPage(item.page)};
      if(item.sourceHitId)copy.sourceHitId=mapId(item.sourceHitId);
      return copy;
    });
    const remap=(snapshot:EditorSnapshot):EditorSnapshot=>({annotations:move(snapshot.annotations),comments:move(snapshot.comments),strokes:move(snapshot.strokes)});
    undoRef.current=undoRef.current.map(remap);redoRef.current=redoRef.current.map(remap);
    applyingHistoryRef.current=true;
    if(lastSnapshotRef.current)lastSnapshotRef.current=remap(lastSnapshotRef.current);
    setHistoryItems(old=>old.map(entry=>({...entry,snapshot:remap(entry.snapshot)})));
    setAnnotations(move);setComments(move);setStrokes(move);setBookmarks(move);
    setSearchResults([]);setSearchHighlights([]);setContinuousHits([]);setTextHits([]);
    setSelectedId(null);setSelectedCommentId(null);setEditingTextId(null);
    pageMetricsRef.current.clear();copiedPdfTextRef.current=null;
  }

  async function deleteCurrentPage(pageToDelete?: number) {
    if (!document) return;
    if (document.pages <= 1) { setStatus('A PDF must contain at least one page.'); return; }

    const entry = pageToDelete !== undefined ? String(pageToDelete) : await askStudio(
      'Enter page numbers or ranges to delete. Examples: 1-15 or 1, 2, 5, 15 or 1-3, 8, 10-12',
      String(page)
    );
    if (entry === null) return;
    const tokens = entry.split(',').map(value => value.trim()).filter(Boolean);
    if (!tokens.length) { setStatus('Enter at least one page number or range.'); return; }

    const requested = new Set<number>();
    for (const token of tokens) {
      const match = token.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
      if (!match) {
        setStatus('Invalid page entry: "' + token + '". Use numbers and ranges such as 1-15, 2, 5.');
        return;
      }
      const start = Number(match[1]);
      const end = match[2] === undefined ? start : Number(match[2]);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < 1 || start > document.pages || end > document.pages) {
        setStatus('Page numbers must be between 1 and ' + document.pages + '.');
        return;
      }
      if (start > end) {
        setStatus('Page range "' + token + '" must be entered in ascending order, for example 1-15.');
        return;
      }
      for (let number = start; number <= end; number++) requested.add(number);
    }

    const pagesToDelete = [...requested].sort((left, right) => left - right);
    if (pagesToDelete.length >= document.pages) {
      setStatus('You must keep at least one page in the PDF.');
      return;
    }
    const displayPages = pagesToDelete.length > 30
      ? pagesToDelete.slice(0, 30).join(', ') + ', … (' + pagesToDelete.length + ' pages total)'
      : pagesToDelete.join(', ');
    if (!window.confirm('Delete ' + pagesToDelete.length + ' page(s)?\n\nPages: ' + displayPages)) return;

    setBusy(true);
    try {
      const deleted = new Set(pagesToDelete);
      const mapPage = (oldPage: number) => oldPage - pagesToDelete.filter(number => number < oldPage).length;
      const pdf = await PDFDocument.load(document.bytes.slice(0));
      // Remove in descending order so each original page index remains valid.
      [...pagesToDelete].sort((left, right) => right - left).forEach(number => pdf.removePage(number - 1));
      const bytes = await pdf.save();
      const file = new File([bytes as unknown as BlobPart], document.file.name, { type: 'application/pdf' });
      const nextPage = Math.max(1, Math.min(mapPage(page), pdf.getPageCount()));
      setDocument({ file, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, pages: pdf.getPageCount() });
      remapEditorPages(mapPage,deleted);
      setOcrPages(old => Object.fromEntries(Object.entries(old).filter(([key]) => !deleted.has(Number(key))).map(([key, value]) => [String(mapPage(Number(key))), value])));
      setOcrWords(old => Object.fromEntries(Object.entries(old).filter(([key]) => !deleted.has(Number(key))).map(([key, value]) => [String(mapPage(Number(key))), value])));
      setPage(nextPage);
      setPageNumberInput(String(nextPage));
      setSelectedId(null);
      setStatus(pagesToDelete.length + ' page(s) deleted. Page-linked text, comments, drawings, OCR data and bookmarks were adjusted.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not delete pages.');
    }finally{setBusy(false);}
  }

  async function mergePdfs() {
    if (!document) { setStatus('Open the first PDF, then add up to 19 more PDFs (20 PDFs total).'); return; }
    if (!mergeFiles.length) { setStatus('Add at least one PDF to merge with the currently open document.'); return; }
    if (mergeFiles.length > 19) { setStatus('You can merge up to 20 PDFs total, including the currently open PDF.'); return; }
    setBusy(true);
    setStatus('Preparing PDF merge…');
    try {
      // Keep the open document's catalog and pending annotations intact.
      const merged = await PDFDocument.load(document.bytes.slice(0),{updateMetadata:false});
      const sources: Array<{name:string; read:() => Promise<ArrayBuffer>}> = [
        { name: document.file.name, read: async () => document.bytes.slice(0) },
        ...mergeFiles.map(file => ({ name: file.name, read: () => file.arrayBuffer() }))
      ];
      let totalPages = merged.getPageCount();
      let rasterizedFiles = 0;

      // Keep native/vector pages when pdf-lib can copy them. If a PDF has
      // unsupported object structures, recover its visible pages with PDF.js.
      const appendRenderedPdf = async (fileName: string, fileBytes: ArrayBuffer) => {
        const loadingTask = pdfjs.getDocument({
          data: new Uint8Array(fileBytes.slice(0)),
          useSystemFonts: true,
          isEvalSupported: false
        });
        let renderedPdf: any = null;
        try {
          renderedPdf = await loadingTask.promise;
          if (!renderedPdf.numPages) throw new Error('The PDF has no pages.');
          for (let pageNumber = 1; pageNumber <= renderedPdf.numPages; pageNumber++) {
            setStatus('Recovering "' + fileName + '" – rendering page ' + pageNumber + ' of ' + renderedPdf.numPages + '…');
            const pdfPage = await renderedPdf.getPage(pageNumber);
            const original=pdfPage.getViewport({scale:1});
            const scale=rasterScale(original.width,original.height,1.75);
            const viewport = pdfPage.getViewport({ scale });
            const canvas = window.document.createElement('canvas');
            canvas.width = Math.max(1, Math.ceil(viewport.width));
            canvas.height = Math.max(1, Math.ceil(viewport.height));
            const context = canvas.getContext('2d', { alpha: false });
            if (!context) throw new Error('Could not create a rendering surface.');
            context.fillStyle = '#ffffff';
            context.fillRect(0, 0, canvas.width, canvas.height);
            await pdfPage.render({ canvasContext: context, viewport }).promise;
            const imageBytes = await new Promise<Uint8Array>((resolve, reject) => {
              canvas.toBlob(async blob => {
                if (!blob) { reject(new Error('Could not encode a rendered page.')); return; }
                try { resolve(new Uint8Array(await blob.arrayBuffer())); }
                catch (error) { reject(error); }
              }, 'image/png');
            });
            const embeddedImage = await merged.embedPng(imageBytes);
            const outputPage = merged.addPage([viewport.width / scale, viewport.height / scale]);
            outputPage.drawImage(embeddedImage, {
              x: 0, y: 0,
              width: viewport.width / scale,
              height: viewport.height / scale
            });
            canvas.width = 1;
            canvas.height = 1;
            pdfPage.cleanup();
            totalPages++;
          }
        } finally {
          if (renderedPdf) await renderedPdf.destroy();
          else await loadingTask.destroy();
        }
      };

      for (let index = 1; index < sources.length; index++) {
        const file = sources[index];
        setStatus('Reading PDF ' + (index + 1) + ' of ' + sources.length + ': ' + file.name);
        const fileBytes = await file.read();
        if (fileBytes.byteLength < 5 || new TextDecoder().decode(fileBytes.slice(0, 5)) !== '%PDF-') {
          throw new Error('"' + file.name + '" is not a valid PDF file.');
        }

        let copiedNatively = false;
        let nativeError: unknown = null;
        try {
          const sourcePdf = await PDFDocument.load(fileBytes.slice(0), {
            ignoreEncryption: false,
            updateMetadata: false
          });
          const indices = sourcePdf.getPageIndices();
          if (!indices.length) throw new Error('The PDF contains no pages.');
          const copied = await merged.copyPages(sourcePdf, indices);
          copied.forEach(pageCopy => merged.addPage(pageCopy));
          totalPages += copied.length;
          copiedNatively = true;
        } catch (error) {
          nativeError = error;
        }

        if (!copiedNatively) {
          try {
            await appendRenderedPdf(file.name, fileBytes);
            rasterizedFiles++;
          } catch (renderError) {
            const detail = renderError instanceof Error ? renderError.message : String(renderError);
            const nativeDetail = nativeError instanceof Error ? nativeError.message : String(nativeError || 'unsupported PDF structure');
            throw new Error('Could not merge "' + file.name + '". PDF copy failed (' + nativeDetail + ') and browser recovery failed (' + detail + '). If this PDF is password-protected, unlock it first.');
          }
        }
        setStatus('Processed PDF ' + (index + 1) + ' of ' + sources.length + ' (' + totalPages + ' pages total)…');
      }

      if (!totalPages) throw new Error('No pages were added. Please check the selected PDFs.');
      setStatus('Creating merged PDF…');
      const bytes = await merged.save({ useObjectStreams: false });
      const mergedFile = new File(
        [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
        'merged-' + document.file.name.replace(/\.pdf$/i, '') + '.pdf',
        { type: 'application/pdf' }
      );
      if(totalPages>MAX_PDF_PAGES||bytes.length>MAX_PDF_FILE_BYTES)throw Error('Merged PDF exceeds the full editor limit. Use the large PDF tools.');
      const mergedBuffer=new Uint8Array(bytes).buffer;
      if((await PDFDocument.load(mergedBuffer,{updateMetadata:false})).getPageCount()!==totalPages)throw Error('Merge verification failed.');
      setMergeFiles([]);
      setDocument({file:mergedFile,bytes:mergedBuffer,pages:totalPages});
      setSearchResults([]);setSearchHighlights([]);
      sourceFileHandleRef.current=null;
      setStatus(
        'Successfully merged ' + sources.length + ' PDFs into ' + totalPages + ' pages.' +
        (rasterizedFiles ? ' ' + rasterizedFiles + ' PDF(s) required visual recovery; their pages are image-based.' : '') +
        ' Arrange pages in the Pages panel, then edit and save.'
      );
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Merge failed. Please check the selected PDFs.');
    } finally {
      setBusy(false);
    }
  }

  async function insertDroppedPdfs(files:File[],targetPage:number,side:'above'|'below') {
    if(!document||busy||insertionLockRef.current)return;
    if(editingTextId||drawingRef.current||moveRef.current||resizeRef.current){setStatus('Finish the active edit before inserting a PDF.');return;}
    if(!files.length)return;
    if(files.length>19||files.some(f=>!(/\.pdf$/i.test(f.name)||f.type==='application/pdf'))){setStatus('Drop up to 19 PDF files only.');return;}
    if(document.bytes.byteLength+files.reduce((sum,f)=>sum+f.size,0)>MAX_PDF_FILE_BYTES){setStatus('Combined PDF input exceeds the 1 GB browser limit.');return;}
    insertionLockRef.current=true;setInsertingPdf(true);setBusy(true);setPdfDropTarget(null);
    try{
      const position=insertionIndex(targetPage,side,document.pages);
      // Modify a private copy of the base document; do not recreate it from pages.
      // Its catalog, existing bookmarks, embedded files and native form references remain intact.
      const output=await PDFDocument.load(document.bytes.slice(0),{updateMetadata:false});
      if(output.getPageCount()!==document.pages)throw Error('Document page count changed; retry the insertion.');
      let inserted=0;
      for(const file of files){
        setStatus('Inserting '+file.name+' '+side+' page '+targetPage+'…');
        const incoming=await PDFDocument.load(await file.arrayBuffer(),{updateMetadata:false,ignoreEncryption:false});
        const count=incoming.getPageCount();
        if(count<1)throw Error(file.name+' contains no pages.');
        if(document.pages+inserted+count>MAX_PDF_PAGES)throw Error('Combined document exceeds the 5,000-page limit.');
        // copyPages does not import a separate document's AcroForm catalog.
        if(incoming.getForm().getFields().length)throw Error(file.name+' has interactive form fields. Flatten that PDF before inserting it.');
        const copied=await output.copyPages(incoming,incoming.getPageIndices());
        copied.forEach((pageCopy,i)=>output.insertPage(position+inserted+i,pageCopy));
        inserted+=copied.length;
      }
      const bytes=await output.save({useObjectStreams:false});
      if(bytes.byteLength>MAX_PDF_FILE_BYTES)throw Error('Inserted document exceeds the 1 GB browser limit.');
      const buffer=new Uint8Array(bytes).buffer;
      const check=await PDFDocument.load(buffer,{updateMetadata:false});
      if(check.getPageCount()!==document.pages+inserted)throw Error('Inserted PDF page-count validation failed.');
      const remap=<T extends {page:number;sourceHitId?:string}>(items:T[])=>items.map(item=>shiftItem(item,position,inserted));
      const remapSnapshot=(snapshot:EditorSnapshot):EditorSnapshot=>({annotations:remap(snapshot.annotations),comments:remap(snapshot.comments),strokes:remap(snapshot.strokes)});
      // Only commit after all files and the saved PDF have passed validation.
      const nextFile=new File([buffer],document.file.name,{type:'application/pdf'});
      undoRef.current=undoRef.current.map(remapSnapshot);redoRef.current=redoRef.current.map(remapSnapshot);
      applyingHistoryRef.current=true;
      if(lastSnapshotRef.current)lastSnapshotRef.current=remapSnapshot(lastSnapshotRef.current);
      setHistoryItems(old=>old.map(item=>({...item,snapshot:remapSnapshot(item.snapshot)})));
      setAnnotations(remap);setComments(remap);setStrokes(remap);
      setBookmarks(remap);setOcrPages(old=>shiftRecord(old,position,inserted));setOcrWords(old=>shiftRecord(old,position,inserted));
      setSearchResults([]);setSearchHighlights([]);setTextHits([]);setContinuousHits([]);
      setSelectedId(null);setSelectedCommentId(null);setEditingTextId(null);setContextMenu(null);setPageContextMenu(null);setFormatPainterSourceHit(null);setFormatPainterActive(false);formatPainterArmedRef.current=false;formatPainterSelectionHitsRef.current=[];
      setOcrCompareMode(false);
      pageMetricsRef.current.clear();copiedPdfTextRef.current=null;
      setDocument({file:nextFile,bytes:buffer,pages:check.getPageCount()});
      setPage(position+1);setPageNumberInput(String(position+1));setMoveDestinationInput(String(position+1));setPanOffset({x:0,y:0});
      setStatus('Inserted '+inserted+' page(s) from '+files.length+' PDF(s) '+side+' page '+targetPage+'. Total: '+check.getPageCount()+' pages. Save or Download to keep the changes.');
    }catch(error){setStatus('Insertion failed; existing PDF unchanged. '+(error instanceof Error?error.message:'Check the dropped PDFs.'));}
    finally{insertionLockRef.current=false;setInsertingPdf(false);setBusy(false);}
  }
  async function movePageToPosition(sourcePage: number, destinationPage: number) {
    if (!document || busy || sourcePage < 1 || destinationPage < 1 || sourcePage > document.pages || destinationPage > document.pages || sourcePage === destinationPage) return;
    setBusy(true);
    try {
      const source = await PDFDocument.load(document.bytes.slice(0));
      const order = source.getPageIndices();
      const [movedPage] = order.splice(sourcePage - 1, 1);
      order.splice(destinationPage - 1, 0, movedPage);
      // Move the existing page object in its own catalog. Copying pages into
      // a blank document discards interactive fields, outlines and attachments.
      const reordered=source;
      const moving=source.getPage(sourcePage-1);
      source.removePage(sourcePage-1);
      source.insertPage(destinationPage-1,moving);
      const bytes = await reordered.save({ useObjectStreams: false });
      const file = new File([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], document.file.name, {type:'application/pdf'});
      const pageMap = new Map<number,number>();
      order.forEach((originalIndex,newIndex)=>pageMap.set(originalIndex+1,newIndex+1));
      const remap = (n:number) => pageMap.get(n) ?? n;
      remapEditorPages(remap);
      setOcrPages(old=>Object.fromEntries(Object.entries(old).map(([k,v])=>[String(remap(Number(k))),v])));
      setOcrWords(old=>Object.fromEntries(Object.entries(old).map(([k,v])=>[String(remap(Number(k))),v])));
      const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;
      setDocument({file,bytes:buffer,pages:reordered.getPageCount()});
      setPage(destinationPage); setPageNumberInput(String(destinationPage)); setPageContextMenu(null);
      setStatus('Page '+sourcePage+' moved to position '+destinationPage+'. Existing edits and annotations were preserved.');
    } catch(error) { setStatus(error instanceof Error?error.message:'Could not move page.'); }
    finally { setBusy(false); }
  }

  async function movePageAfter(sourcePage: number, afterPage: number) {
    if (!document || sourcePage === afterPage || afterPage < 1 || afterPage > document.pages) return;
    const destinationPage = sourcePage < afterPage ? afterPage : afterPage + 1;
    await movePageToPosition(sourcePage, Math.min(document.pages, destinationPage));
  }

  function leavePageEditor(){
    setPageToken('');setDocument(null);setAnnotations([]);setComments([]);setStrokes([]);
    setSelectedId(null);setSelectedCommentId(null);setEditingTextId(null);setActivePanel('pages');
    setOcrCompareMode(false);setTextHits([]);setHistoryItems([]);setOcrWords({});setOcrPages({});
    undoRef.current=[];redoRef.current=[];large?.editing(false);
  }
  async function startPageEdit(label:string) {
    if(!browsing || busy || browsing.locked || !browsing.ready)return;
    const session=browsing;
    if(label==='Clean marks'){setCleaning('cleanup');return;}
    session.editing(true);setBusy(true);
    try{
      const {bytes,token}=await window.proPdfDesktop!.editablePage(session.file.documentId,session.page);
      const data=new Uint8Array(bytes).buffer;
      const pdf=await PDFDocument.load(data.slice(0),{updateMetadata:false});
      if(pdf.getPageCount()!==1)throw Error('The selected page could not be isolated.');
      const file=new File([data],session.file.name.replace(/\.pdf$/i,'')+'-page-'+(session.page+1)+'.pdf',{type:'application/pdf',lastModified:session.file.modifiedMs});
      setPageToken(token);setDocument({file,bytes:data,pages:1});setPage(1);setPageNumberInput('1');
      setContinuousView(false);setZoom(prefs.zoom);setActivePanel('pages');setToolQuery('');
      setPanOffset({x:0,y:0});setMarkupMode('ink');setFormatPainterActive(false);
      setAttachmentItems([]);setFormFields([]);setSearchResults([]);setSearchHighlights([]);setFullOcrRange('');
      const modes:Record<string,typeof tool>={'Select Text':'select-text','Edit Text':'edit','Add Text':'text','Hand / Move':'select','Comment':'comment','Draw':'draw','Highlight':'draw','Underline':'draw','Strikeout':'draw','Whiteout':'whiteout','Erase':'erase'};
      setTool(modes[label]||'edit');
      if(label==='Highlight'||label==='Underline'||label==='Strikeout')chooseStudioMarkup(label==='Strikeout'?'strike':label==='Underline'?'underline':'highlight');
      if(label==='Edit Image')imageFileRef.current?.click();
      if(label==='Comments')setActivePanel('comments');

      setStatus('Editing page '+(session.page+1)+' of '+session.count.toLocaleString()+'. Save creates a complete PDF copy.');
    }catch(e){session.editing(false);window.alert(e instanceof Error?e.message:'Could not prepare this page.');}
    finally{setBusy(false);}
  }
  function ribbonCommand(label:string, standard:React.ReactNode){
    if(!browsing)return standard;
    const title:Record<string,string>={'OCR all pages':'OCR range','Add PDFs':'Add PDFs','Merge':'Merge PDFs','Page':'Previous page','Zoom':'100%'};
    const action=browsing.actions[label];
    return <button type="button" className="toolbar-button"
      disabled={busy||browsing.locked||(!browsing.ready&&!['Split','Extract','Page','Next page','Save','Save As','Download'].includes(label))||(label==='Undo'&&!browsing.canUndo)||(label==='Redo'&&!browsing.canRedo)}
      onClick={()=>{if(action)action();else void startPageEdit(label);}}>{title[label]||label}</button>;
  }
  return <main data-native-document-name={large?.file.name} data-native-preview-ready={browsing?String(browsing.ready):undefined} className={'app-shell pdf-studio studio-workspace-'+prefs.workspace+(prefs.compactRibbon?' studio-compact-ribbon':'')+(insertingPdf?' studio-inserting-pdf':'')}>
    {insertingPdf&&<div className="studio-insertion-progress" role="status" aria-live="polite"><span>{status}</span></div>}
    <header className={large?'studio-header native-studio-header':'studio-header'}>
      <div className="brand"><span className="studio-brand-lockup"><img className="studio-header-brand-image" src="./propdf-brand-transparent.webp" alt="ProPDF Studio" width={640} height={139}/><img className="studio-header-brand-contrast" src="./propdf-brand-transparent.webp" alt="" aria-hidden="true" width={640} height={139}/></span></div>
      {large&&<div className="studio-document-tab"><StudioIcon name="pages" size={17}/><span>{large.file.name}</span>
        <button type="button" aria-label={document?'Back to all pages':'Close PDF'} disabled={busy||large.locked} onClick={()=>{
          if(!document)large.close();
          else if(window.confirm('Return to the document and discard unsaved changes on this page?'))leavePageEditor();
        }}>{document?'Back to all pages':'×'}</button>
      </div>}
      {large&&document&&<span>Editing page {large.page+1} of {large.count.toLocaleString()} · Save a complete copy</span>}
      {!large&&document&&<div className="studio-document-tab"><StudioIcon name="pages" size={17}/><span>{document.file.name}</span><button type="button" aria-label="Close PDF" title="Close PDF" disabled={!document||busy} onClick={()=>{if((objectEdited||annotations.length||comments.length||strokes.length)&&!window.confirm('Close this document? Unsaved edits will be discarded.'))return;setDocument(null);setAnnotations([]);setComments([]);setStrokes([]);setSelectedId(null);setSelectedCommentId(null);setEditingTextId(null);setActivePanel('pages');setRibbonTab('Home');setOcrCompareMode(false);sourceFileHandleRef.current=null;setStatus('Open a PDF to start editing.');}}>×</button></div>}
      
      {!isDesktopOffline&&<div className="cloud-account">{cloudUser ? <><span>{cloudUser.email || "Signed in"}</span><button className="sign-in" type="button" onClick={()=>void openFromCloud()}>My cloud files</button><button className="sign-in" type="button" onClick={()=>void signOutCloud()}>Sign out</button></> : <button className="sign-in" type="button" onClick={()=>void signInOrUp()}>Sign in</button>}</div>}
    </header>

    <nav className="studio-menubar" aria-label="Editor categories">
      <div className="studio-tabs">{studioTabs.map(tab=><button key={tab} type="button" aria-pressed={ribbonTab===tab} className={ribbonTab===tab?'studio-tab active':'studio-tab'} onClick={()=>{setRibbonTab(tab);setToolQuery('');}}><StudioIcon name={({Home:'home',Edit:'draw',Annotate:'comment',Convert:'convert',OCR:'ocr',Pages:'pages',Protect:'protect',Tools:'format'})[tab]} size={16}/>{tab}</button>)}</div>
      <label className="studio-tool-search"><StudioIcon name="search" size={17}/><input ref={toolSearchRef} aria-label="Search tools" placeholder="Search tools, features or help..." value={toolQuery} onChange={e=>setToolQuery(e.target.value)}/><kbd>Ctrl + K</kbd></label>
    </nav>
    <nav className="studio-toolbar studio-ribbon" aria-label="PDF editing toolbar">
      <input ref={imageFileRef} type="file" accept="image/png,image/jpeg" hidden onChange={e=>{const file=e.target.files?.[0];if(file)void pasteClipboardImage(file);e.currentTarget.value='';}}/>
      <input ref={attachmentFileRef} type="file" hidden onChange={e=>{void addStudioAttachment(e.target.files?.[0]);e.currentTarget.value='';}}/>
      <input ref={documentInputRef} type="file" accept="application/pdf,.pdf" style={{display:'none'}} onChange={e=>{void openPdf(e.target.files?.[0]);e.currentTarget.value='';}}/>
      {!large&&showRibbonTool("Open",["Home","Edit","Annotate","Convert","OCR","Pages","Protect"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Open"><StudioIcon name="open"/><button className="toolbar-button open-file" type="button" onClick={()=>void openPdfFromPicker()}>Open</button></div>}
      {showRibbonTool("Save",["Home","Edit","Annotate"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Save"><StudioIcon name="save"/>{ribbonCommand("Save",<button className="toolbar-button" disabled={!document||busy} onClick={()=>void confirmAndSavePdf()}>Save</button>)}</div>}
      {showRibbonTool("Save As",["Home","Edit","Convert"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Save As"><StudioIcon name="save"/>{ribbonCommand("Save As",<button type="button" className="toolbar-button" disabled={!document||busy} onClick={()=>void saveAsStudio()} >Save As</button>)}</div>}
      {!large&&isDesktopOffline&&onOpenLargePdf&&showRibbonTool("Open large PDF",["Tools"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Open large PDF"><StudioIcon name="open"/><button className="toolbar-button" type="button" disabled={!!document||busy} onClick={()=>onOpenLargePdf()} title="Open very large PDF files using the local native engine. Close the current document first.">Open large PDF</button></div>}
      {(!large||browsing)&&showRibbonTool("Print",["Home","Tools"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Print"><StudioIcon name="print"/>{ribbonCommand("Print",<button type="button" className="toolbar-button" disabled={!document||busy} onClick={printStudio} >Print</button>)}</div>}
      {showRibbonTool("Download",["Convert","Edit","Annotate","Pages"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Download"><StudioIcon name="download"/>{ribbonCommand("Download",<button className="toolbar-button primary-toolbar" disabled={!document||busy} onClick={startPdfDownload}>{busy?'Preparing…':'⬇ Download'}</button>)}</div>}
      {showRibbonTool("Select Text",["Home","Edit"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Select Text"><StudioIcon name="select"/>{ribbonCommand("Select Text",<button className={tool==='select-text'?'toolbar-button active':'toolbar-button'} type="button" disabled={!document} title="Select text: hold the left mouse button and drag over text, then press Ctrl+C to copy and paste anywhere." onClick={()=>{setTool('select-text');setEditingTextId(null);setSelectedId(null);setStatus('Select Text mode: hold the left mouse button and drag across the text. Release, then press Ctrl+C to copy the selected text and paste it wherever you need.')}}>Select Text</button>)}</div>}
      {showRibbonTool("Edit Text",["Home","Edit"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Edit Text"><StudioIcon name="text"/>{ribbonCommand("Edit Text",<button className={tool==='edit'?'toolbar-button active':'toolbar-button'} onClick={()=>{setTool('edit');setEditingTextId(null);setStatus('Edit Text mode: click original PDF text, then type to replace it.')}}>Edit Text</button>)}</div>}
      {showRibbonTool("Add Text",["Home","Edit"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Add Text"><StudioIcon name="add"/>{ribbonCommand("Add Text",<button className={tool==='text'?'toolbar-button active':'toolbar-button'} onClick={()=>{setTool('text');setStatus('Click anywhere on the PDF page to add a new text box.')}}>Add Text</button>)}</div>}
      {showRibbonTool("Hand / Move",["Edit"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Hand / Move"><StudioIcon name="hand"/>{ribbonCommand("Hand / Move",<button className={tool==='select'?'toolbar-button active':'toolbar-button'} disabled={!document} title="Pan: hold the left mouse button and drag anywhere on the PDF page to move the whole page, like Adobe Acrobat Hand tool." onClick={()=>{setTool('select');setEditingTextId(null);setStatus('Hand / Pan mode: hold the left mouse button and drag anywhere on the page to move the PDF view. Use the mouse wheel to scroll and Ctrl + wheel to zoom.')}}>Hand / Move</button>)}</div>}
      {showRibbonTool("Format Painter",["Edit"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Format Painter"><StudioIcon name="format"/>{ribbonCommand("Format Painter",<button className={formatPainterActive?'toolbar-button active':'toolbar-button'} type="button" disabled={!document||(!selected&&!formatPainterSourceHit)} title={formatPainterActive?"Format Painter READY: click a destination text box or original PDF text once.":"Hold the left mouse button and drag across source text to select it, release, then click Format Painter."} onClick={startFormatPainter}>🖌 {formatPainterActive?"Format Painter Selected":"Format Painter"}</button>)}</div>}
      {showRibbonTool("Edit Image",["Home","Edit"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Edit Image"><StudioIcon name="image"/>{ribbonCommand("Edit Image",<button type="button" className="toolbar-button" disabled={!document||busy} onClick={()=>{if(selected?.kind==='image')void openImageCrop(selected);else imageFileRef.current?.click();}} >Edit Image</button>)}</div>}
      {showRibbonTool("Remove Object",["Edit"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Remove Object"><StudioIcon name="delete"/><button type="button" aria-pressed={tool==='object'} className={tool==='object'?'toolbar-button active':'toolbar-button'} disabled={!document||busy||!!large||document.bytes.byteLength>100*1024*1024} title={large?"Individual object editing is currently available in the standard PDF editor (up to 100 MiB).":"Select an independent stamp, signature, logo or image. Drag to move or delete, then verify the layout."} onClick={()=>{if(annotations.length||comments.length||strokes.length||Object.keys(ocrWords).length){window.alert('Save your edits before editing original objects.');return;}setTool(tool==='object'?'select-text':'object');setSelectedId(null);setEditingTextId(null);setContextMenu(null);setFormatPainterSourceHit(null);}}>Remove Object</button></div>}
      {showRibbonTool("Clean marks signatures stamps",["Home","Edit","Protect"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Clean marks"><StudioIcon name="erase"/>{ribbonCommand("Clean marks",<button className="toolbar-button" disabled={busy} title="Universal sign, stamp and markup removal" onClick={()=>{if(annotations.length||comments.length||strokes.length||Object.keys(ocrWords).length){window.alert('Save your edits and reopen the saved copy before cleaning marks.');return;}setCleaning('cleanup');}}>Clean marks</button>)}</div>}
      {showRibbonTool("Whiteout",["Home","Edit"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Whiteout"><StudioIcon name="whiteout"/>{ribbonCommand("Whiteout",<button className={tool==='whiteout'?'toolbar-button active':'toolbar-button'} disabled={!document} onClick={()=>{if(!window.confirm('Visual whiteout only covers content. It does not securely remove underlying PDF information. Continue?'))return;setTool('whiteout');setSelectedId(null);setStatus('Visual whiteout only. Use Secure Redact & Flatten for confidential information.')}}>Whiteout</button>)}</div>}
      {(!large||browsing)&&showRibbonTool("Secure Redact",["Protect","Edit"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Secure Redact"><StudioIcon name="protect"/>{ribbonCommand("Secure Redact",<button className="toolbar-button" disabled={!document||busy||!annotations.some(item=>item.kind==='whiteout')} onClick={()=>void exportSecureRedactedPdf()} title="Creates a separate flattened image-only PDF with masks permanently applied.">Secure Redact</button>)}</div>}
      {showRibbonTool("Erase",["Home","Edit"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Erase"><StudioIcon name="erase"/>{ribbonCommand("Erase",<button className={tool==='erase'?'toolbar-button active':'toolbar-button'} disabled={!document} onClick={()=>{setTool('erase');setSelectedId(null);setStatus('Eraser: paint freely over the PDF with a white brush. Adjust brush size using the width control.')}}>Erase</button>)}</div>}
      {showRibbonTool("Drawing color",["Edit","Annotate"])&&<div className="ribbon-item" data-tool="Drawing color"><input className="toolbar-color" aria-label={tool==='erase'?'Eraser brush colour':'Drawing colour'} type="color" value={tool==='erase'?eraseBrushColor:drawColor} onChange={e=>tool==='erase'?setEraseBrushColor(e.target.value):setDrawColor(e.target.value)}/></div>}
      {showRibbonTool("Brush width",["Edit","Annotate"])&&<div className="ribbon-item" data-tool="Brush width"><select className="toolbar-select" aria-label={tool==='erase'?'Eraser brush size':'Drawing width'} title={tool==='erase'?'Eraser brush size':'Drawing width'} value={tool==='erase'?eraseBrushWidth:drawWidth} onChange={e=>tool==='erase'?setEraseBrushWidth(Number(e.target.value)):setDrawWidth(Number(e.target.value))}><option value={1}>1 px</option><option value={2.5}>2.5 px</option><option value={4}>4 px</option><option value={6}>6 px</option><option value={8}>8 px</option><option value={12}>12 px</option><option value={16}>16 px</option><option value={24}>24 px</option><option value={32}>32 px</option><option value={40}>40 px</option><option value={48}>48 px</option></select></div>}
      {showRibbonTool("Draw",["Edit","Annotate"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Draw"><StudioIcon name="draw"/>{ribbonCommand("Draw",<button className={tool==='draw'?'toolbar-button active':'toolbar-button'} onClick={()=>{setMarkupMode('ink');setTool('draw');setStatus('Draw freehand on the PDF page. Drawing is included in the downloaded PDF.')}}>Draw</button>)}</div>}
      {showRibbonTool("Highlight",["Home","Annotate"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Highlight"><StudioIcon name="highlight"/>{ribbonCommand("Highlight",<button type="button" className="toolbar-button" disabled={!document||busy} onClick={()=>chooseStudioMarkup('highlight')} >Highlight</button>)}</div>}
      {showRibbonTool("Underline",["Home","Annotate"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Underline"><StudioIcon name="underline"/>{ribbonCommand("Underline",<button type="button" className="toolbar-button" disabled={!document||busy} onClick={()=>chooseStudioMarkup('underline')} >Underline</button>)}</div>}
      {showRibbonTool("Strikeout",["Home","Annotate"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Strikeout"><StudioIcon name="strike"/>{ribbonCommand("Strikeout",<button type="button" className="toolbar-button" disabled={!document||busy} onClick={()=>chooseStudioMarkup('strike')} >Strikeout</button>)}</div>}
      {showRibbonTool("Comment",["Home","Annotate"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Comment"><StudioIcon name="comment"/>{ribbonCommand("Comment",<button className={tool==='comment'?'toolbar-button active':'toolbar-button'} disabled={!document} onClick={()=>{setCommentDraft('');setTool('comment');setStatus('Comment mode: click the exact position on the PDF page, then enter your note.');}}>Comment</button>)}</div>}
      {showRibbonTool("Rotate",["Home","Pages"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Rotate"><StudioIcon name="rotate"/>{ribbonCommand("Rotate",<button className="toolbar-button" disabled={!document||busy} onClick={()=>void rotatePages('current')}>Rotate</button>)}</div>}
      {!large&&showRibbonTool("Rotate pages",["Pages"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Rotate pages"><StudioIcon name="rotate"/><button className="toolbar-button" disabled={!document||busy} onClick={()=>void rotatePages('custom')}>Rotate pages…</button></div>}
      {!large&&showRibbonTool("Rotate all",["Pages"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Rotate all"><StudioIcon name="rotate"/><button className="toolbar-button" disabled={!document||busy} onClick={()=>void rotatePages('all')}>Rotate all pages</button></div>}
      {(!large||browsing)&&showRibbonTool("Insert",["Home","Pages"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Insert"><StudioIcon name="add"/>{ribbonCommand("Insert",<button type="button" className="toolbar-button" disabled={!document||busy} onClick={()=>void appendBlankStudio()} title="Append a blank A4 page; use Reorder to reposition it.">Insert</button>)}</div>}
      {(!large||browsing)&&showRibbonTool("Delete",["Home","Pages"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Delete"><StudioIcon name="delete"/>{ribbonCommand("Delete",<button className="toolbar-button" disabled={!document||document.pages<=1||busy} onClick={()=>void deleteCurrentPage()}>Delete</button>)}</div>}
      {(!large||browsing)&&showRibbonTool("Extract",["Home","Pages"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Extract"><StudioIcon name="extract"/>{ribbonCommand("Extract",<button type="button" className="toolbar-button" disabled={!document||busy} onClick={()=>void splitPdf(false)} >Extract</button>)}</div>}
      {(!large||browsing)&&showRibbonTool("Reorder",["Home","Pages"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Reorder"><StudioIcon name="pages"/>{ribbonCommand("Reorder",<button type="button" className="toolbar-button" disabled={!document||busy} onClick={()=>{setShowLeftPanel(true);setActivePanel('pages');setStatus('Drag thumbnails or use Move selected page.');}} >Reorder</button>)}</div>}
      {(!large||browsing)&&showRibbonTool("Split",["Home","Pages"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Split"><StudioIcon name="split"/>{ribbonCommand("Split",<button className="toolbar-button" disabled={!document||busy} onClick={()=>void splitPdf(true)}>Split</button>)}</div>}
      {(!large||browsing)&&showRibbonTool("Add PDFs",["Pages"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Add PDFs"><StudioIcon name="merge"/>{ribbonCommand("Add PDFs",<label className="toolbar-button merge-file-picker">＋ Add PDFs to merge<input type="file" accept="application/pdf,.pdf" multiple disabled={busy} onChange={event=>{const incoming=Array.from(event.target.files||[]);setMergeFiles(old=>{const seen=new Set(old.map(file=>file.name+'|'+file.size+'|'+file.lastModified));const additions=incoming.filter(file=>{const key=file.name+'|'+file.size+'|'+file.lastModified;if(seen.has(key))return false;seen.add(key);return true;});const next=[...old,...additions];if(next.length>19){setStatus('Maximum 20 PDFs total, including the currently open PDF. Only the first 19 additional PDFs are kept.');return next.slice(0,19);}return next;});event.currentTarget.value='';}} /></label>)}</div>}
      {(!large||browsing)&&showRibbonTool("Merge",["Home","Pages"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Merge"><StudioIcon name="merge"/>{ribbonCommand("Merge",<button className="toolbar-button" disabled={!document||mergeFiles.length<1||busy} onClick={()=>void mergePdfs()}>{document && mergeFiles.length > 0 ? 'Merge ' + (mergeFiles.length + 1) + ' PDFs' : 'Merge PDFs'}</button>)}</div>}
      {showRibbonTool("PDF to Excel",["Convert"])&&<div className="ribbon-item ribbon-icon-item" data-tool="PDF to Excel"><StudioIcon name="convert"/>{ribbonCommand("PDF to Excel",<button className="toolbar-button" disabled={!document||busy} title="Extract PDF text into an Excel workbook" onClick={()=>void convertPdfToOffice('xlsx')}>PDF to Excel</button>)}</div>}
      {showRibbonTool("PDF to Word",["Convert"])&&<div className="ribbon-item ribbon-icon-item" data-tool="PDF to Word"><StudioIcon name="convert"/>{ribbonCommand("PDF to Word",<button className="toolbar-button" disabled={!document||busy} title="Extract PDF text into an editable Word document" onClick={()=>void convertPdfToOffice('docx')}>PDF to Word</button>)}</div>}
      {showRibbonTool("OCR all pages",["OCR"])&&<div className="ribbon-item ribbon-icon-item" data-tool="OCR all pages"><StudioIcon name="ocr"/>{ribbonCommand("OCR all pages",<button className="toolbar-button" disabled={!document||busy} onClick={()=>void runOcr()}>{busy?'Processing OCR…':'OCR all pages'}</button>)}</div>}
      {(!large||browsing)&&showRibbonTool("Continuous scroll",["Pages"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Continuous scroll"><StudioIcon name="pages"/>{ribbonCommand("Continuous scroll",<button className={continuousView?'toolbar-button active':'toolbar-button'} disabled={!document||!continuousUrl} onClick={()=>{setContinuousView(v=>!v);setStatus(continuousView?'Returned to single-page editor.':'Continuous Scroll: full editing tools are available on every page.')}}>▤ {continuousView?'Single-page view':'Continuous scroll · Full editor'}</button>)}</div>}
      {showRibbonTool("Undo",["Edit","Annotate"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Undo"><StudioIcon name="undo"/>{ribbonCommand("Undo",<button className="toolbar-button" disabled={!canUndo} onClick={undoEdit}>Undo</button>)}</div>}
      {showRibbonTool("Redo",["Edit","Annotate"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Redo"><StudioIcon name="redo"/>{ribbonCommand("Redo",<button className="toolbar-button" disabled={!canRedo} onClick={redoEdit}>Redo</button>)}</div>}
      {showRibbonTool("Color",["Edit","Annotate"])&&<div className="ribbon-item" data-tool="Color"><input className="toolbar-color" aria-label="Text colour" type="color" value={fontColor} onChange={e=>{setFontColor(e.target.value);if(selected)updateAnnotation(selected.id,{color:e.target.value})}}/></div>}
      {showRibbonTool("Bold",["Edit"])&&<div className="ribbon-item" data-tool="Bold"><button className={selected?.bold?"toolbar-button active":"toolbar-button"} type="button" disabled={!selected} title="Toggle bold" onClick={()=>selected&&updateAnnotation(selected.id,{bold:!selected.bold})}><b>B</b></button></div>}
      {showRibbonTool("Font size",["Edit"])&&<div className="ribbon-item" data-tool="Font size"><select className="toolbar-select" aria-label="Font size" value={selected?.size||fontSize} onChange={e=>{const v=Number(e.target.value);setFontSize(v);if(selected)updateAnnotation(selected.id,{size:v})}}>{[8,9,10,11,12,14,16,18,20,24,28,32,36,48].map(v=><option key={v} value={v}>{v}px</option>)}</select></div>}
      {showRibbonTool("Remove",["Edit"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Remove"><StudioIcon name="delete"/><button className="toolbar-button" disabled={!selected} onClick={()=>selected&&deleteTextBox(selected.id)}>Remove</button></div>}
      {showRibbonTool("Page",["Pages"])&&<div className="ribbon-item" data-tool="Page">{ribbonCommand("Page",<label className="toolbar-page">Page <button className="toolbar-button toolbar-page-prev" type="button" title="Previous page" aria-label="Previous page" disabled={!document||page<=1} onClick={()=>navigateToPage(page-1)}>◀</button><input aria-label="Go to page" type="number" min={1} max={document?.pages||1} disabled={!document} value={pageNumberInput} onChange={e=>setPageNumberInput(e.target.value)} onBlur={()=>commitPageNumber()} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();commitPageNumber();e.currentTarget.blur();}}}/> / {document?.pages||'–'}</label>)}</div>}
      {showRibbonTool("Next page",["Pages"])&&<div className="ribbon-item" data-tool="Next page">{ribbonCommand("Next page",<button className="toolbar-button" disabled={!document||page>=(document?.pages||1)} onClick={()=>navigateToPage(page+1)}>▶</button>)}</div>}
      {(!large||browsing)&&showRibbonTool("Protect PDF",["Protect"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Protect PDF"><StudioIcon name="protect"/>{ribbonCommand("Protect PDF",<button type="button" className="toolbar-button" disabled={!document||busy} onClick={()=>setProtectDialog(true)} >Protect PDF</button>)}</div>}
      {showRibbonTool("Zoom out",["Home","Pages"])&&<div className="ribbon-item" data-tool="Zoom out">{ribbonCommand("Zoom out",<button className="toolbar-button" disabled={!document} onClick={()=>setZoom(z=>Math.max(25,z-10))}>−</button>)}</div>}
      {showRibbonTool("Zoom",["Home","Pages"])&&<div className="ribbon-item" data-tool="Zoom">{ribbonCommand("Zoom",<label className="toolbar-zoom-control" title="Type 25–500 and press Enter"><input className="toolbar-zoom-input" aria-label="PDF zoom percentage" type="number" min="25" max="500" step="1" disabled={!document} value={zoomInput} onFocus={()=>setZoomInput(String(Math.round(fitZoom*zoom/100)))} onChange={event=>setZoomInput(event.target.value)} onBlur={()=>{const value=Number(zoomInput);if(Number.isFinite(value)&&value>=25&&value<=500)setZoom(Math.round(value/Math.max(1,fitZoom)*100));else setZoomInput(String(Math.round(fitZoom*zoom/100)));}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur();}}}/> <span>%</span></label>)}</div>}
      {showRibbonTool("Zoom in",["Home","Pages"])&&<div className="ribbon-item" data-tool="Zoom in">{ribbonCommand("Zoom in",<button className="toolbar-button" disabled={!document} onClick={()=>setZoom(z=>Math.min(300,z+10))}>＋</button>)}</div>}
      {showRibbonTool("Full screen",["Home","Pages","Tools"])&&<div className="ribbon-item"><button className="toolbar-button" title="Toggle full screen" onClick={()=>{if(window.document.fullscreenElement)void window.document.exitFullscreen();else void window.document.documentElement.requestFullscreen().catch(()=>setStatus('Full screen is not supported.'));}}>⛶</button></div>}
      {!isDesktopOffline&&showRibbonTool("Save to cloud",["Tools"])&&<div className="ribbon-item ribbon-icon-item" data-tool="Save to cloud"><StudioIcon name="save"/><button className="toolbar-button" disabled={!document||busy} onClick={()=>void saveToCloud()}>Save to cloud</button></div>}
      {browsing&&<div className="ribbon-item ribbon-icon-item" data-tool="Document tools"><StudioIcon name="format"/><button type="button" className="toolbar-button" disabled={busy||browsing.locked} onClick={()=>browsing.chooseTools(ribbonTab==='Home'?'Pages':ribbonTab)}>Document tools</button></div>}
      {ribbonTab==='Protect'&&!toolQuery.trim()&&<span className="studio-unavailable">{isDesktopOffline?"AES-256 password protection · local only · up to 100 MiB":"AES-256 password protection · up to 4 MB · server processing"}</span>}
    </nav>

    {browsing?.controls}
    <section className="studio-workspace" style={{gridTemplateColumns:`${showLeftPanel?'116px '+leftPanelWidth+'px 6px ':''}${ocrCompareMode?'minmax(0,1fr) minmax(0,1fr)':'minmax(0,1fr)'}${showRightPanel?' 6px '+rightPanelWidth+'px':''}`}} onWheelCapture={event=>{if(event.ctrlKey||event.metaKey){event.preventDefault();event.stopPropagation();}}}>
      {showLeftPanel && <>
      <aside className="studio-pages">
        <button className={activePanel==='pages'?'side-tab active':'side-tab'} type="button" onClick={()=>setActivePanel('pages')}><StudioIcon name="pages"/><span>Pages</span></button>
        <button className={activePanel==='bookmarks'?'side-tab active':'side-tab'} type="button" disabled={!document} onClick={()=>setActivePanel('bookmarks')}><StudioIcon name="book"/><span>Bookmarks</span></button>
        <button className={activePanel==='comments'?'side-tab active':'side-tab'} type="button" disabled={!document&&!browsing} onClick={browsing?()=>{void startPageEdit('Comments')}:()=>{setActivePanel('comments');}}><StudioIcon name="comment"/><span>Comments</span></button>
        <button className={activePanel==='forms'?'side-tab active':'side-tab'} type="button" disabled={!document} onClick={()=>{setActivePanel('forms');void refreshStudioForms();}}><StudioIcon name="form"/><span>Forms</span></button>
        <button className={activePanel==='attachments'?'side-tab active':'side-tab'} type="button" disabled={!document} onClick={()=>{setActivePanel('attachments');void refreshStudioAttachments();}}><StudioIcon name="attachment"/><span>Attachments</span></button>
        <button className={activePanel==='outline'?'side-tab active':'side-tab'} type="button" disabled={!document} onClick={()=>setActivePanel('outline')}><StudioIcon name="pages"/><span>Outline</span></button>
        <button className={activePanel==='search'?'side-tab active':'side-tab'} type="button" disabled={!document&&!browsing} onClick={browsing?()=>{browsing.chooseTools('Tools')}:()=>setActivePanel('search')}><StudioIcon name="search"/><span>Search</span></button>
        <button className={activePanel==='history'?'side-tab active':'side-tab'} type="button" disabled={!document&&!browsing} onClick={browsing?()=>{setActivePanel('history')}:()=>setActivePanel('history')}><StudioIcon name="history"/><span>History</span></button>
        <button className={activePanel==='ocr'?'side-tab active':'side-tab'} type="button" disabled={!document&&!browsing} onClick={browsing?()=>{browsing.chooseTools('OCR')}:()=>setActivePanel('ocr')}><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M7 9h10v6H7zM9 12h6"/></svg><span>OCR</span></button>
        <button className={activePanel==='settings'?'side-tab active':'side-tab'} type="button" disabled={false} onClick={()=>{setActivePanel('settings');}}><StudioIcon name="settings"/><span>Settings</span></button>
      </aside>

      <aside className="studio-thumbnails" aria-label="PDF navigation panel"><div className="panel-heading-control"><b>{activePanel==='pages'?'Pages ('+(browsing?.count||document?.pages||0)+')':activePanel[0].toUpperCase()+activePanel.slice(1)}</b><button className="panel-inline-toggle" type="button" title="Hide left panel" aria-label="Hide left panel" onClick={()=>setShowLeftPanel(false)}>◧</button></div>
        {activePanel==='pages' && browsing?.thumbnails}
        {activePanel==='pages' && !browsing && (document ? <div className="page-mini-list"><div style={{display:'flex',flexDirection:'column',gap:6,padding:'9px',borderBottom:'1px solid #e2e8f0',background:'#f8fafc'}}><b style={{fontSize:11,color:'#334155'}}>Move selected page</b><div style={{display:'flex',alignItems:'center',gap:6,fontSize:11}}><span style={{whiteSpace:'nowrap'}}>Page {page} to</span><input aria-label="Move selected page to position" type="number" min={1} max={document.pages} value={moveDestinationInput} onChange={event=>setMoveDestinationInput(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'){const destination=Number(moveDestinationInput);if(Number.isInteger(destination)&&destination>=1&&destination<=document.pages&&destination!==page)void movePageToPosition(page,destination);else setStatus('Enter a different destination page between 1 and '+document.pages+'.');}}} style={{width:58,minWidth:0,padding:'5px',border:'1px solid #cbd5e1',borderRadius:5,fontSize:12}}/><button type="button" disabled={busy||!Number.isInteger(Number(moveDestinationInput))||Number(moveDestinationInput)<1||Number(moveDestinationInput)>document.pages||Number(moveDestinationInput)===page} onClick={()=>void movePageToPosition(page,Number(moveDestinationInput))} style={{flex:1,padding:'6px 8px',border:0,borderRadius:5,background:'#2563eb',color:'#fff',fontSize:11,fontWeight:600,cursor:'pointer'}}>Move page</button></div><small style={{fontSize:10,color:'#64748b'}}>Drop a PDF on a thumbnail’s upper half to insert above, or lower half to insert below. Drag thumbnails to reorder.</small></div>{Array.from({length:document.pages},(_,index)=><div key={index+1} className={'page-mini-wrap'+(pdfDropTarget?.page===index+1?' pdf-insert-'+pdfDropTarget.side:'')} draggable={!busy} onDragStart={event=>{if(busy){event.preventDefault();return;}pageDragRef.current=index+1;event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',String(index+1));}} onDragOver={event=>{const external=Array.from(event.dataTransfer.types).includes('Files');if(!external&&!pageDragRef.current)return;event.preventDefault();event.stopPropagation();if(busy){event.dataTransfer.dropEffect='none';return;}if(external){event.dataTransfer.dropEffect='copy';const rect=event.currentTarget.getBoundingClientRect();const side=event.clientY<rect.top+rect.height/2?'above':'below';setPdfDropTarget(old=>old?.page===index+1&&old.side===side?old:{page:index+1,side});}else event.dataTransfer.dropEffect='move';}} onDragLeave={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null))setPdfDropTarget(old=>old?.page===index+1?null:old);}} onDrop={event=>{event.preventDefault();event.stopPropagation();setPdfDropTarget(null);const files=Array.from(event.dataTransfer.files);if(files.length){pageDragRef.current=null;const rect=event.currentTarget.getBoundingClientRect();void insertDroppedPdfs(files,index+1,event.clientY<rect.top+rect.height/2?'above':'below');return;}const from=pageDragRef.current;pageDragRef.current=null;if(from&&from!==index+1&&!busy)void movePageToPosition(from,index+1);}} onDragEnd={()=>{pageDragRef.current=null;setPdfDropTarget(null);}} title="Drop a PDF on the upper half to insert before this page, or lower half to insert after. Drag a thumbnail to reorder."><button className={page===index+1?'page-mini active':'page-mini'} onContextMenu={event=>{event.preventDefault();setPageContextMenu({x:event.clientX,y:event.clientY,page:index+1});}} onClick={()=>navigateToPage(index+1)}><span className="page-mini-preview"><canvas aria-label={'Preview of PDF page '+(index+1)} ref={node=>{if(node)thumbnailCanvasRefs.current.set(index+1,node);else thumbnailCanvasRefs.current.delete(index+1);}}/></span><b>{index+1}</b></button><div className="page-order-controls"><button type="button" title="Move page up" aria-label={'Move page '+(index+1)+' up'} disabled={busy||index===0} onClick={()=>void movePageToPosition(index+1,index)}>↑</button><button type="button" title="Move page down" aria-label={'Move page '+(index+1)+' down'} disabled={busy||index===document.pages-1} onClick={()=>void movePageToPosition(index+1,index+2)}>↓</button></div></div>)}<small>{document.pages} page(s) · Drop PDF files above/below a thumbnail to insert pages; drag existing thumbnails to reorder.</small></div> : <div className="thumbnail-empty"><StudioIcon name="pages" size={34}/><p>No PDF open</p><small>Page previews appear here.</small></div>)}
        {pageContextMenu && <div style={{position:'fixed',left:Math.min(pageContextMenu.x,window.innerWidth-220),top:Math.min(pageContextMenu.y,window.innerHeight-150),zIndex:1000,background:'#fff',border:'1px solid #cbd5e1',boxShadow:'0 8px 24px rgba(15,23,42,.18)',borderRadius:8,padding:10,width:205}} onContextMenu={e=>e.preventDefault()}>
          <b style={{display:'block',fontSize:12,marginBottom:8}}>Page {pageContextMenu.page}</b>
          <button type="button" style={{width:'100%',padding:7,marginBottom:6}} onClick={async()=>{const from=pageContextMenu.page;setPageContextMenu(null);const raw=await askStudio('Place selected page '+from+' BEFORE which page number? Enter 1-'+(document?.pages||1)+'.',''+Math.max(1,from-1));if(raw===null)return;const before=Number(raw);if(!Number.isInteger(before)||before<1||before>(document?.pages||0)){setStatus('Enter a valid page number.');return;}if(from===before){setStatus('The selected page is already that page. Choose another page.');return;}const destination=from<before?before-1:before;void movePageToPosition(from,destination);}}>↑ Move before page number…</button>
           <button type="button" style={{width:'100%',padding:7,marginBottom:6}} onClick={async()=>{const from=pageContextMenu.page;setPageContextMenu(null);const raw=await askStudio('Place selected page '+from+' AFTER which page number? Enter 1-'+(document?.pages||1)+'.',''+Math.min(document?.pages||1,from+1));if(raw===null)return;const after=Number(raw);if(!Number.isInteger(after)||after<1||after>(document?.pages||0)){setStatus('Enter a valid page number.');return;}if(from===after){setStatus('Choose a different page number.');return;}void movePageAfter(from,after);}}>↓ Move after page number…</button>
           <button type="button" style={{width:'100%',padding:7,marginBottom:6}} onClick={async()=>{const from=pageContextMenu.page;setPageContextMenu(null);const raw=await askStudio('Move page '+from+' to which final position? Enter 1-'+(document?.pages||1)+'.',''+Math.min(document?.pages||1,from+1));if(raw===null)return;const to=Number(raw);if(!Number.isInteger(to)||to<1||to>(document?.pages||0)){setStatus('Enter a valid destination page number.');return;}void movePageToPosition(from,to);}}>↕ Move to exact position…</button>
          <button type="button" style={{width:'100%',padding:7}} onClick={()=>{const target=pageContextMenu.page;setPageContextMenu(null);navigateToPage(target);}}>Go to this page</button>
          <button type="button" style={{width:'100%',padding:7,marginTop:6}} disabled={busy||!document||document.pages<=1} onClick={()=>{const target=pageContextMenu.page;setPageContextMenu(null);void deleteCurrentPage(target);}}>Delete this page</button>
          <button type="button" style={{width:'100%',padding:7,marginTop:6}} onClick={()=>setPageContextMenu(null)}>Cancel</button>
        </div>}
        {activePanel==='comments'&&<div className="nav-results"><b>Comments ({comments.length})</b>{comments.length?comments.map(c=><button key={c.id} onClick={()=>{navigateToPage(c.page);setSelectedCommentId(c.id);setSelectedId(null);setShowRightPanel(true);}}>{c.text}<small>Page {c.page}</small></button>):<p>No new comments in this session.</p>}<button disabled={!document} onClick={()=>{setTool('comment');setStatus('Click a page to add a comment.');}}>Add comment</button></div>}
        {activePanel==='forms'&&<div className="nav-results studio-form-panel"><b>Fill PDF forms</b>{formFields.length?formFields.map((f,i)=><label key={f.name}>{f.name}{f.kind==='check'?<input type="checkbox" checked={f.value==='true'} onChange={e=>setFormFields(old=>old.map((v,j)=>j===i?{...v,value:String(e.target.checked)}:v))}/>:f.kind==='choice'?<select value={f.value} onChange={e=>setFormFields(old=>old.map((v,j)=>j===i?{...v,value:e.target.value}:v))}><option value="">Select</option>{f.options?.map(v=><option key={v}>{v}</option>)}</select>:f.kind==='text'?<input value={f.value} onChange={e=>setFormFields(old=>old.map((v,j)=>j===i?{...v,value:e.target.value}:v))}/>:<small>Unsupported field type</small>}</label>):<p>No supported interactive form fields found. Scanned forms can be filled using Add Text.</p>}<button disabled={!formFields.length||busy} onClick={()=>void applyStudioForms()}>Apply form values</button><button onClick={()=>void refreshStudioForms()}>Refresh fields</button></div>}
        {activePanel==='attachments'&&<div className="nav-results"><b>Embedded attachments</b>{attachmentItems.length?attachmentItems.map((a,i)=><button key={i} onClick={()=>downloadStudioFile(new Blob([new Uint8Array(a.content)]),a.name)}>{a.name}<small>Download attachment</small></button>):<p>No embedded attachments found.</p>}<button disabled={busy||!document} onClick={()=>attachmentFileRef.current?.click()}>Attach a file</button><button onClick={()=>void refreshStudioAttachments()}>Refresh</button></div>}
        {activePanel==='ai'&&<div className="nav-results"><b>Document intelligence</b><p>Local OCR and document text search are available. Generative AI is not connected.</p><button disabled={!document} onClick={()=>setActivePanel('ocr')}>Open OCR</button><button disabled={!document} onClick={()=>setActivePanel('search')}>Search document</button></div>}
        {activePanel==='settings'&&<div className="studio-preferences"><div className="pref-intro"><b>Preferences</b><small>Customize your PDF workspace. Save to remember these settings in this browser.</small></div><fieldset disabled={busy||!!editingTextId} className="pref-fields">
          <details open><summary>General &amp; startup</summary><label className="pref-field"><span>Default page view</span><select value={String(prefsDraft.continuous)} onChange={e=>changePref('continuous',e.target.value==='true')}><option value={"true"}>Continuous scroll</option><option value={"false"}>Single page</option></select></label><label className="pref-field"><span>Startup tool</span><select value={prefsDraft.startTool} onChange={e=>changePref('startTool',e.target.value as StudioPrefs['startTool'])}><option value={"edit"}>Edit Text</option><option value={"select"}>Hand / Move</option><option value={"select-text"}>Select Text</option></select></label><label className="pref-field"><span>Default zoom (relative to fit)</span><select value={prefsDraft.zoom} onChange={e=>changePref('zoom',Number(e.target.value))}><option value={50}>50%</option><option value={75}>75%</option><option value={100}>100%</option><option value={125}>125%</option><option value={150}>150%</option><option value={200}>200%</option><option value={300}>300%</option></select></label></details>
          <details open><summary>Appearance &amp; layout</summary><label className="pref-field"><span>Workspace background</span><select value={prefsDraft.workspace} onChange={e=>changePref('workspace',e.target.value as StudioPrefs['workspace'])}><option value={"blue"}>Soft blue</option><option value={"gray"}>Neutral gray</option><option value={"white"}>White</option></select></label><label className="pref-check"><input type="checkbox" checked={prefsDraft.compactRibbon} onChange={e=>changePref('compactRibbon',e.target.checked)}/><span>Compact toolbar</span></label><label className="pref-check"><input type="checkbox" checked={prefsDraft.leftPanel} onChange={e=>changePref('leftPanel',e.target.checked)}/><span>Show navigation panel</span></label><label className="pref-check"><input type="checkbox" checked={prefsDraft.rightPanel} onChange={e=>changePref('rightPanel',e.target.checked)}/><span>Show text properties</span></label><label className="pref-field"><span>Navigation width (px)</span><input type="number" min={150} max={520} step={1} value={prefsDraft.leftWidth} onChange={e=>changePref('leftWidth',Number(e.target.value))}/></label><label className="pref-field"><span>Properties width (px)</span><input type="number" min={230} max={620} step={1} value={prefsDraft.rightWidth} onChange={e=>changePref('rightWidth',Number(e.target.value))}/></label><button type="button" onClick={()=>{setPrefsDraft(old=>({...old,leftPanel:showLeftPanel,rightPanel:showRightPanel,leftWidth:leftPanelWidth,rightWidth:rightPanelWidth}));setPrefsNotice('Current panel layout copied. Save to keep it.');}}>Use current panel layout</button></details>
          <details><summary>Text editing defaults</summary><label className="pref-field"><span>New text font</span><select value={prefsDraft.font} onChange={e=>changePref('font',e.target.value as StudioPrefs['font'])}><option value={"Arial"}>Arial</option><option value={"Times New Roman"}>Times New Roman</option><option value={"Calibri"}>Calibri</option><option value={"Cambria"}>Cambria</option><option value={"Aptos"}>Aptos</option><option value={"Georgia"}>Georgia</option><option value={"Verdana"}>Verdana</option><option value={"Tahoma"}>Tahoma</option><option value={"Courier New"}>Courier New</option></select></label><label className="pref-field"><span>Font size (pt)</span><input type="number" min={1} max={96} step={0.5} value={prefsDraft.fontSize} onChange={e=>changePref('fontSize',Number(e.target.value))}/></label><label className="pref-field pref-color"><span>Text color</span><input type="color" value={prefsDraft.fontColor} onChange={e=>changePref('fontColor',e.target.value)}/></label><small>Applies to newly added text; existing PDF text retains its own formatting.</small></details>
          <details><summary>Drawing &amp; eraser</summary><label className="pref-field pref-color"><span>Drawing color</span><input type="color" value={prefsDraft.drawColor} onChange={e=>changePref('drawColor',e.target.value)}/></label><label className="pref-field"><span>Brush width</span><input type="number" min={0.5} max={20} step={0.5} value={prefsDraft.drawWidth} onChange={e=>changePref('drawWidth',Number(e.target.value))}/></label><label className="pref-field pref-color"><span>Eraser color</span><input type="color" value={prefsDraft.eraseColor} onChange={e=>changePref('eraseColor',e.target.value)}/></label><label className="pref-field"><span>Eraser width</span><input type="number" min={1} max={100} step={1} value={prefsDraft.eraseWidth} onChange={e=>changePref('eraseWidth',Number(e.target.value))}/></label></details>
          <details><summary>OCR preferences</summary><label className="pref-field"><span>OCR language</span><select value={prefsDraft.ocrLanguage} onChange={e=>changePref('ocrLanguage',e.target.value as StudioPrefs['ocrLanguage'])}><option value={"eng"}>English</option><option value={"hin"}>Hindi</option><option value={"guj"}>Gujarati</option><option value={"eng+hin"}>English + Hindi</option><option value={"eng+guj"}>English + Gujarati</option><option value={"eng+hin+guj"}>English + Hindi + Gujarati</option></select></label><label className="pref-field"><span>Recognition quality</span><select value={prefsDraft.ocrScale} onChange={e=>changePref('ocrScale',Number(e.target.value))}><option value={2}>Standard (2×)</option><option value={2.5}>High (2.5×)</option><option value={3}>Very high (3×)</option></select></label></details>
          <details><summary>Privacy &amp; recent files</summary><label className="pref-check"><input type="checkbox" checked={prefsDraft.recentFiles} onChange={e=>changePref('recentFiles',e.target.checked)}/><span>Keep recent files during this session</span></label><button type="button" onClick={()=>{setRecentFiles([]);setPrefsNotice('Recent file list cleared.');}}>Clear recent files</button><small>Preferences are stored locally. PDF contents and passwords are not stored by this settings feature. Recent files are session-only.</small></details>
          <details><summary>Keyboard shortcuts</summary><dl className="pref-shortcuts"><dt>Ctrl + S</dt><dd>Save</dd><dt>Ctrl + D</dt><dd>Download</dd><dt>Ctrl + Z</dt><dd>Undo (outside text input)</dd><dt>Ctrl + K</dt><dd>Search tools</dd><dt>Ctrl + B</dt><dd>Bold selected text</dd><dt>Esc</dt><dd>Exit text entry</dd><dt>Arrow keys</dt><dd>Move selected box outside text entry</dd><dt>Ctrl + mouse wheel</dt><dd>PDF zoom</dd></dl></details>
          <div className="pref-actions"><button type="button" className="pref-save" onClick={()=>applyStudioPrefs(prefsDraft)}>Save &amp; Apply</button><button type="button" onClick={()=>{setPrefsDraft({...prefs});setPrefsNotice('Unsaved settings discarded.');}}>Cancel changes</button><button type="button" onClick={()=>{if(window.confirm('Restore the default application preferences? Your PDF will not be changed.'))applyStudioPrefs({...DEFAULT_PREFS});}}>Reset defaults</button></div></fieldset>{editingTextId&&<small>Click Done in the text editor before applying preferences.</small>}<p role="status" className="pref-notice">{prefsNotice}</p></div>}
        {activePanel==='bookmarks' && <div className="nav-results"><b>Bookmarks</b>{bookmarks.length?bookmarks.map((item,i)=><button key={i} onClick={()=>navigateToPage(item.page)}>{item.title}<small>Page {item.page}</small></button>):<p>No PDF bookmarks found in this file.</p>}</div>}
        {activePanel==='outline' && <div className="nav-results"><b>Document outline</b>{bookmarks.length?bookmarks.map((item,i)=><button key={i} onClick={()=>navigateToPage(item.page)}>{item.title}<small>Page {item.page}</small></button>):<p>This PDF does not contain a built-in outline. Use Search to find headings and topics across all pages.</p>}</div>}
        {activePanel==='search' && <div className="nav-results search-panel"><b>Find in document</b><div className="search-inline"><input value={searchQuery} onChange={e=>setSearchQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')void runSearch()}} placeholder="Search text…"/><button onClick={()=>void runSearch()} disabled={busy}>Find</button></div>{searchResults.map((item,i)=><button key={i} onClick={()=>navigateToPage(item.page)}><span>{item.text}</span><small>Page {item.page}</small></button>)}{searchResults.length===0&&<p>Enter a word or phrase and select Find.</p>}</div>}
        {activePanel==='history' && <div className="nav-results edit-history-panel"><div className="history-heading"><b>Edit History</b><button type="button" disabled={!historyItems.length} onClick={()=>{setHistoryItems([]);setStatus('Edit history list cleared. Current PDF edits are unchanged.');}}>Clear list</button></div><p>Choose a previous step to restore that version. Deleting an entry only removes it from this history list.</p>{historyItems.slice().reverse().map(item=><div className="history-item" key={item.id}><div><b>{item.label}</b><small>{new Date(item.createdAt).toLocaleTimeString()}</small></div><button type="button" onClick={()=>restoreHistoryItem(item)}>Restore</button><button type="button" aria-label={'Delete '+item.label+' from history'} onClick={()=>setHistoryItems(old=>old.filter(entry=>entry.id!==item.id))}>×</button></div>)}{!historyItems.length&&<p>No history entries yet.</p>}</div>}
        {activePanel==='ocr' && <div className="nav-results ocr-panel"><b>Scanned PDF OCR</b><p>Reconstruct scanned text as visible PDF text objects where paper is clean. Photos, stamps, signatures and coloured artwork are preserved from the scan. Original stays left; edit recognized text on the right. Exact fonts and complex layouts may need manual correction.</p><label className="ocr-field">OCR language<select value={ocrLanguage} disabled={busy} onChange={event=>setOcrLanguage(event.target.value)}><option value="eng">English</option><option value="hin">Hindi</option><option value="guj">Gujarati</option><option value="eng+hin">English + Hindi</option><option value="eng+guj">English + Gujarati</option><option value="eng+hin+guj">English + Hindi + Gujarati</option></select></label><label className="ocr-field">Recognition quality<select value={ocrScale} disabled={busy} onChange={event=>setOcrScale(Number(event.target.value))}><option value={2}>Standard (2×)</option><option value={2.5}>High (2.5×)</option><option value={3}>Very High (3×)</option><option value={300/72}>Fine print (up to 300 dpi)</option></select></label><small>Faint scans are checked twice. Review names, numbers and low-confidence words.</small><label className="ocr-field">Page layout<select aria-label="Full editor OCR page layout" value={fullOcrLayout} disabled={busy} onChange={event=>{const value=event.target.value;if(value==='11'||value==='3'||value==='6')setFullOcrLayout(value);}}><option value="11">Sparse text / forms</option><option value="3">Automatic page layout / columns</option><option value="6">Single text block</option></select></label><label className="ocr-field">OCR page range (optional)<input aria-label="Full editor OCR page range" value={fullOcrRange} onChange={event=>setFullOcrRange(event.target.value)} disabled={busy} placeholder="All pages, or 1-10"/></label><label className="ocr-field">Optional Unicode OCR export fonts<input type="file" accept=".ttf,.otf" multiple disabled={busy} onChange={event=>{void chooseOcrExportFonts(event.target.files);event.target.value='';}}/></label><p>{ocrExportFonts.length?ocrExportFonts.map(item=>item.name).join(', '):'Searchable OCR export needs no extra font. For visible Hindi/Gujarati text edits, select a local font that supports the script.'}</p>{ocrExportFonts.length>0&&<button type="button" disabled={busy} onClick={()=>setOcrExportFonts([])}>Clear OCR fonts</button>}<button type="button" className="ocr-run-button" disabled={!document||busy} onClick={()=>void runOcr()}>{busy?'Processing OCR…':'Scan & Create Editable PDF'}</button>{Object.keys(ocrWords).length>0&&document&&<button type="button" disabled={busy||document.file.size>OCR_COMPARE_MAX_BYTES} title={document.file.size>OCR_COMPARE_MAX_BYTES?'Comparison supports PDFs up to 100 MiB':'Compare original scan and editable page'} onClick={()=>setOcrCompareMode(v=>!v)}>{ocrCompareMode?'Close original comparison':'Compare original scan'}</button>}{busy&&<div className="ocr-progress"><div><span>OCR progress</span><b>{ocrProgress}%</b></div><div className="ocr-progress-track"><i style={{width:ocrProgress+'%'}}/></div></div>}<p>{Object.keys(ocrWords).length} page(s) have OCR text. Rebuilt text is real visible PDF text where safe to replace; image regions remain preserved. Select recognized words or lines on the right to edit.</p></div>}
      </aside>
      <div className="panel-resizer left-resizer" role="separator" aria-orientation="vertical" aria-label="Resize navigation panel" title="Drag to resize navigation panel" onPointerDown={event=>{event.preventDefault();setResizingPanel('left')}} />
      </>}

      {!showLeftPanel&&<button className="panel-restore left" type="button" title="Show left panel" aria-label="Show left panel" onClick={()=>setShowLeftPanel(true)}>▤</button>}
      {ocrCompareMode && document && <OcrOriginalPane file={document.file} page={page} onClose={()=>setOcrCompareMode(false)}/>}
      <article className="studio-viewer">
        {browsing ? <>
          <div className="large-sheet" style={{pointerEvents:busy?'none':undefined}}>{browsing.surface}</div>
          <div className="large-navigation" style={{pointerEvents:busy?'none':undefined}}>{browsing.navigation}</div>
        </> : <>
        <div className={'studio-scroll'+(tool==='select'?' pan-mode':'')+(isPanning?' is-panning':'')} onDragOver={event=>{if(!document&&Array.from(event.dataTransfer.types||[]).includes('Files')){event.preventDefault();event.dataTransfer.dropEffect='copy';}}} onDrop={event=>{if(!document&&event.dataTransfer.files?.length){event.preventDefault();event.stopPropagation();const file=Array.from(event.dataTransfer.files).find(item=>item.type==='application/pdf'||item.name.toLowerCase().endsWith('.pdf'));if(file){void openPdf(file);}else{setStatus('Please drop a PDF file.');}}}} onPointerDownCapture={beginPagePan} onPointerMoveCapture={movePagePan} onPointerUpCapture={endPagePan} onPointerCancelCapture={endPagePan} onScroll={syncPageFromContinuousScroll} onWheelCapture={event=>{if(event.ctrlKey||event.metaKey){event.preventDefault();event.stopPropagation();setZoom(value=>Math.max(25,Math.min(300,value+(event.deltaY<0?10:-10))));}}}>
          {document ? (continuousView && continuousUrl ? <div className="page-scroll continuous-pages" ref={stageRef} style={{transform:'translate3d('+panOffset.x+'px,'+panOffset.y+'px,0)'}} onScroll={syncPageFromContinuousScroll}>{Array.from({length:document.pages},(_,idx)=>{const pageNo=idx+1;return <div key={pageNo} className="continuous-page-wrap"><div className="continuous-page-stage" data-page={pageNo} style={{cursor:tool==='whiteout'?WHITEOUT_CURSOR:tool==='erase'?ERASER_CURSOR:undefined}} onPointerDown={beginDrawing} onPointerMove={continueDrawing} onPointerUp={()=>{finishFormatPainterSourceSelection();finishDrawing();}} onPointerCancel={()=>{finishFormatPainterSourceSelection();finishDrawing();}} onContextMenu={event=>{event.preventDefault();const point=normalizedPoint(event);if(!point)return;const rect=event.currentTarget.getBoundingClientRect();const target=event.target as HTMLElement;const hitEl=target.closest('[data-source-hit-id]') as HTMLElement|null;const hit=(hitEl?continuousHits.find(h=>h.id===hitEl.getAttribute('data-source-hit-id')):null)||continuousHits.find(h=>h.page===pageNo&&point.x>=h.x&&point.x<=h.x+h.w&&point.y>=h.y&&point.y<=h.y+h.h)||null;const annotationEl=target.closest('.pdf-annotation') as HTMLElement|null;const annotation=(annotationEl?annotations.find(a=>a.id===annotationEl.getAttribute('data-annotation-id')):null)||annotations.find(a=>a.page===pageNo&&point.x>=a.x&&point.x<=a.x+a.w&&point.y>=a.y&&point.y<=a.y+a.h)||null;setPage(pageNo);setContextMenu({x:event.clientX-rect.left,y:event.clientY-rect.top,hit,annotation,point});}} onClick={event=>{if(contextMenu){setContextMenu(null);return;}if((event.target as HTMLElement).closest('.pdf-annotation,button,textarea,input'))return;const point=normalizedPoint(event);if(!point)return;if(tool==='text'){const id=crypto.randomUUID();setAnnotations(old=>[...old,{id,page:pageNo,text:'Type here',x:point.x,y:point.y,w:.34,h:.12,font,size:fontSize,color:fontColor,styleId:activeStyle.id,bold:activeStyle.bold,italic:activeStyle.italic,underline:activeStyle.underline,align:activeStyle.align}]);setSelectedId(id);setPage(pageNo);setTool('edit');}else if(tool==='comment'){setPage(pageNo);addCommentAt(point,pageNo);}else if(tool==='edit'){const hit=continuousHits.filter(item=>item.page===pageNo).map(item=>{const dx=point.x<item.x?item.x-point.x:point.x>item.x+item.w?point.x-(item.x+item.w):0;const dy=point.y<item.y?item.y-point.y:point.y>item.y+item.h?point.y-(item.y+item.h):0;return {item,distance:Math.hypot(dx,dy)};}).filter(entry=>entry.distance<=.012).sort((a,b)=>a.distance-b.distance)[0]?.item;if(hit){setPage(pageNo);editExistingText(hit);}}}}><canvas ref={node=>{if(node)continuousCanvasRefs.current.set(pageNo,node);else continuousCanvasRefs.current.delete(pageNo);}}/>{inlineObjects(pageNo)}<svg className="freehand-layer" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-label="Freehand drawing overlay" style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none',overflow:'visible'}}>{strokes.filter(stroke=>stroke.page===pageNo).map(stroke=><polyline key={stroke.id} points={stroke.points.map(p=>(p.x*1000)+','+(p.y*1000)).join(' ')} fill="none" stroke={stroke.color} strokeOpacity={stroke.opacity??1} strokeWidth={stroke.width*1.6} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>)}</svg>{searchHighlights.filter(hit=>hit.page===pageNo).map(hit=><div key={hit.id} className="pdf-search-highlight" style={{position:'absolute',left:(hit.x*100)+'%',top:(hit.y*100)+'%',width:(hit.w*100)+'%',height:(hit.h*100)+'%',background:'rgba(255,220,0,.48)',outline:'1px solid rgba(220,150,0,.9)',pointerEvents:'none',zIndex:8}}/>)}{(tool==='edit'||tool==='select'||tool==='select-text')&&continuousHits.filter(hit=>hit.page===pageNo&&!annotations.some(a=>a.sourceHitId===hit.id)).map(hit=><span key={hit.id} className="source-text-hit" data-source-hit-id={hit.id} style={{position:'absolute',left:(hit.x*100)+'%',top:(hit.y*100)+'%',width:(hit.w*100)+'%',height:(hit.h*100)+'%',zIndex:9,pointerEvents:'auto',background:(formatPainterSourceHit?.id===hit.id||formatPainterSourceHit?.id.includes(hit.id))?'rgba(59,130,246,.28)':'transparent',outline:(formatPainterSourceHit?.id===hit.id||formatPainterSourceHit?.id.includes(hit.id))?'1px solid rgba(37,99,235,.85)':'none',border:0,padding:0,cursor:tool==='select-text'?'text':'text',color:tool==='select-text'?'rgba(0,0,0,0.01)':'transparent',userSelect:tool==='select-text'?'text':'none',WebkitUserSelect:tool==='select-text'?'text':'none',whiteSpace:'pre-wrap',touchAction:tool==='select-text'?'auto':'none'}} title={'Original text: '+hit.text+' | Size: '+hit.fontSize.toFixed(1)+' pt | Font: '+(hit.fontFamily||hit.fontName||(hit.id.startsWith('ocr-')?'OCR – font not embedded in scan':'Unknown'))+' | Style: '+(hit.bold?'Bold':'Regular')+(hit.italic?' Italic':'')+' | Click to edit'} onPointerDown={e=>{if(tool==='select-text'){e.stopPropagation();return;}if(formatPainterActive){e.stopPropagation();}else if(tool==='select'||tool==='edit'){beginFormatPainterSourceSelection(hit,e);}else e.stopPropagation();}} onPointerEnter={e=>extendFormatPainterSourceSelection(hit,e)} onClick={e=>{e.stopPropagation();if(tool==='select-text'){return;}if(formatPainterActive){applyFormatPainterToHit(hit);return;}if(tool==='select'){if(formatPainterDidDragRef.current){formatPainterDidDragRef.current=false;return;}setFormatPainterSourceHit(hit);setEditingTextId(null);setPage(pageNo);setStatus('Source text selected. Click Format Painter, then click the destination text.');}else if(tool==='edit'){if(formatPainterDidDragRef.current){formatPainterDidDragRef.current=false;return;}if(window.getSelection()?.toString().trim())return;setPage(pageNo);editExistingText(hit);}}}>{hit.text}</span>) }{annotations.filter(a=>a.page===pageNo&&a.coverOriginal&&a.sourceRect).map(renderSourceMasks)}{annotations.filter(a=>a.page===pageNo&&!a.deletedOriginal).map(a=>a.kind==='whiteout' ? <div key={a.id} data-annotation-id={a.id} className={'pdf-annotation pdf-whiteout '+(selectedId===a.id?'selected':'')} title="Whiteout area" onClick={e=>{e.stopPropagation();setSelectedId(a.id);}} style={{position:'absolute',left:(a.x*100)+'%',top:(a.y*100)+'%',width:(a.w*100)+'%',height:(a.h*100)+'%',background:'#fff',border:selectedId===a.id?'1px dashed #2878d0':'1px solid transparent',boxSizing:'border-box',zIndex:10,cursor:'pointer',pointerEvents:tool==='text'?'none':'auto'}}/> : <div key={a.id} data-annotation-id={a.id} className={'pdf-annotation '+(selectedId===a.id?'selected':'')+(a.sourceHitId?' source-text-edit'+(a.coverOriginal?' covered-original':''):'')} title={'Edited text: '+(a.text||'(empty)')+' | Size: '+a.size.toFixed(1)+' pt | Font: '+(a.sourceFontFamily||a.sourceFontName||a.font||'Unknown')+' | Weight: '+(a.bold?'Bold':'Regular')+(a.italic?' Italic':'')+(a.sourceHitId?' | Original: '+(a.originalText||'')+' | Original size/style: '+(a.sourceFontSize??a.size).toFixed(1)+' pt, '+(a.bold?'Bold':'Regular')+(a.italic?' Italic':''):'')} style={{left:(a.x*100)+'%',top:(a.y*100)+'%',width:(a.w*100)+'%',height:(a.h*100)+'%',zIndex:12,cursor:tool==='select'?'grab':'default',touchAction:tool==='select'?'none':'auto',userSelect:tool==='select'?'none':'auto',fontFamily:a.font,fontSize:(a.size*(pageMetricsRef.current.get(pageNo)?.scale||fitZoom*zoom/10000))+'px',color:a.color,fontWeight:a.bold?'700':'400',fontStyle:a.italic?'italic':'normal',textDecoration:[a.underline?'underline':'',a.strikeout?'line-through':''].filter(Boolean).join(' ')||'none',textAlign:a.align||'left','--source-mask-color':a.maskColor||'#ffffff'} as React.CSSProperties} onPointerDownCapture={e=>{if(tool==='select'&&!formatPainterActive)beginMove(e,a);}} onClick={e=>{e.stopPropagation();setPage(pageNo);if(formatPainterActive){applyFormatPainter(a);return;}setSelectedId(a.id);if(tool==='select'){setEditingTextId(null);setFormatPainterSourceHit(null);}else{setEditingTextId(a.id);setFormatPainterSourceHit(null);setTool('edit');}}}>{a.kind==='image'&&a.imageData&&<img src={a.imageData} alt="Pasted image" draggable={false} style={{position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'contain',pointerEvents:'none',zIndex:2}}/>}{a.kind==='image'&&selectedId===a.id&&<button type="button" title="Drag the four corner handles to crop this image" onPointerDown={e=>{e.preventDefault();e.stopPropagation();}} onClick={e=>{e.preventDefault();e.stopPropagation();openImageCrop(a);}} style={{position:'absolute',top:-27,left:0,zIndex:50,padding:'3px 9px',border:'1px solid #2878d0',borderRadius:5,background:'#fff',color:'#1d4ed8',fontSize:11,fontWeight:600,cursor:'pointer',whiteSpace:'nowrap'}}>✂ Crop Image</button>}<div className={"annotation-drag-strip"+(tool==="select"?" move-enabled":"")} role="button" aria-label="Drag text box to move" title="Drag here to move this text box" onPointerDown={event=>{if(tool==='select'&&event.button===0&&!formatPainterActive)beginMove(event,a);}}/>{editingTextId===a.id ? <textarea autoFocus value={a.text} readOnly={tool!=='edit'} onChange={e=>updateAnnotation(a.id,{text:e.target.value})} onKeyDown={e=>{if(e.key===" "||e.key==="Backspace"){e.stopPropagation();}}} onBlur={e=>updateAnnotation(a.id,{text:e.currentTarget.value})} onPointerDown={e=>{if(tool!=='edit'&&e.button===0)beginMove(e,a)}} onFocus={e=>{if(a.coverOriginal)e.currentTarget.select();}} aria-label="Editable PDF text box" style={{display:'block',width:'100%',height:'100%',boxSizing:'border-box',margin:0,padding:0,border:selectedId===a.id?'1px solid #2878d0':'1px solid transparent',outline:'none',background:'transparent',color:a.color,fontFamily:a.font,fontSize:'inherit',fontWeight:a.bold?'700':'400',fontStyle:a.italic?'italic':'normal',textDecoration:[a.underline?'underline':'',a.strikeout?'line-through':''].filter(Boolean).join(' ')||'none',textAlign:a.align||'left',lineHeight:String(a.lineSpacing??1.18),opacity:a.opacity??1,resize:'none',overflow:'hidden',whiteSpace:'pre'}}/> : <div className="committed-text" style={{display:'block',width:'100%',height:'100%',whiteSpace:'pre-wrap',overflow:'hidden',overflowWrap:'anywhere',background:'transparent',color:a.color,fontFamily:a.font,fontSize:'inherit',fontWeight:a.bold?'700':'400',fontStyle:a.italic?'italic':'normal',textDecoration:[a.underline?'underline':'',a.strikeout?'line-through':''].filter(Boolean).join(' ')||'none',textAlign:a.align||'left',lineHeight:String(a.lineSpacing??1.18),opacity:a.opacity??1,verticalAlign:'top'}}>{a.text}</div>}{editingTextId===a.id && (['n','s','e','w','ne','nw','se','sw'] as const).map(edge=><button key={edge} type="button" aria-label={'Resize text box '+edge} className={'resize-handle resize-'+edge} onPointerDown={event=>beginResize(event,a,edge)}/>)}{editingTextId===a.id && <button type="button" aria-label="Fit text box to its text" title="Resize this box to fit its text" onPointerDown={e=>{e.preventDefault();e.stopPropagation();}} onClick={e=>{e.preventDefault();e.stopPropagation();fitSelectedBoxToText();}} style={{position:'absolute',top:-23,right:0,zIndex:40,padding:'2px 7px',border:'1px solid #2878d0',borderRadius:4,background:'#fff',color:'#1d4ed8',fontSize:10,fontWeight:600,lineHeight:'14px',cursor:'pointer',whiteSpace:'nowrap'}}>Fit to text</button>}{editingTextId===a.id && <button type="button" className="text-edit-done" onClick={e=>{e.stopPropagation();const liveText=e.currentTarget.parentElement?.querySelector('textarea')?.value??a.text;finishTextEdit(a,liveText);}}>Done</button>}{editingTextId===a.id && <span className="resize-label">Drag to resize</span>}</div>)}{whiteoutDraft && tool==='whiteout' && whiteoutDragRef.current?.page===pageNo && <div className="pdf-whiteout-draft" style={{position:'absolute',left:(whiteoutDraft.x*100)+'%',top:(whiteoutDraft.y*100)+'%',width:(whiteoutDraft.w*100)+'%',height:(whiteoutDraft.h*100)+'%',background:'#fff',border:'1px dashed #2878d0',pointerEvents:'none',zIndex:20}}/>}{<svg className="comment-connectors" viewBox="0 0 1000 1000" preserveAspectRatio="none" style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none',overflow:'visible',zIndex:11}}>{comments.filter(c=>c.page===pageNo).map(c=>{const bx=(c.boxX??Math.min(.74,Math.max(.02,c.x+.02)))*1000;const by=(c.boxY??Math.min(.88,Math.max(.02,c.y+.01)))*1000;const d='M '+(c.x*1000)+' '+(c.y*1000)+' L '+(bx+120)+' '+(by+35);return <g key={c.id}><path d={d} stroke="#d28b27" strokeOpacity="0.001" strokeWidth="24" fill="none" style={{pointerEvents:'stroke',cursor:'grab',touchAction:'none'}} onPointerDown={e=>beginConnectorMove(e,c)} aria-label="Drag comment connector"/><path d={d} stroke="#d28b27" strokeWidth="2.4" fill="none" strokeDasharray="6 5" style={{pointerEvents:'none'}}/><circle cx={c.x*1000} cy={c.y*1000} r="8" fill="#d28b27" stroke="#fff" strokeWidth="3" style={{pointerEvents:'none'}}/></g>})}</svg>}{comments.filter(c=>c.page===pageNo).map((c,i)=><div key={c.id} className={'comment-note '+(selectedCommentId===c.id?'selected-comment':'')} style={{'--comment-x':((c.boxX??Math.min(.74,Math.max(.02,c.x+.02)))*100)+'%','--comment-y':((c.boxY??Math.min(.88,Math.max(.02,c.y+.01)))*100)+'%',background:c.boxColor||'#fff7d6',color:c.textColor||'#222222',fontFamily:c.fontFamily||'Helvetica',fontSize:(c.fontSize||11)+'px',fontWeight:c.bold?'700':'400',fontStyle:c.italic?'italic':'normal',outline:selectedCommentId===c.id?'2px solid #2878d0':'none',touchAction:'none',userSelect:'none'} as React.CSSProperties} onClick={e=>{e.stopPropagation();setSelectedCommentId(c.id);setSelectedId(null);}} onPointerDown={e=>beginCommentMove(e,c)} title="Drag anywhere on this comment box to move it"><b className="comment-drag-handle">Comment {i+1} · Page {pageNo} <span>↕ Move</span></b><span>{c.text}</span><button type="button" className="comment-delete-button" aria-label="Delete comment" title="Delete comment" style={{position:'absolute',right:6,top:6,zIndex:50,display:'inline-flex',alignItems:'center',justifyContent:'center',minWidth:24,height:24,padding:'2px 7px',border:'1px solid #dc2626',borderRadius:5,background:'#fff',color:'#b91c1c',fontSize:11,fontWeight:700,cursor:'pointer',pointerEvents:'auto',touchAction:'manipulation'}} onPointerDown={e=>{e.preventDefault();e.stopPropagation();}} onMouseDown={e=>{e.preventDefault();e.stopPropagation();}} onClick={e=>{e.preventDefault();e.stopPropagation();setComments(old=>old.filter(v=>v.id!==c.id));setSelectedCommentId(old=>old===c.id?null:old);setStatus('Comment deleted.');}}>Delete</button></div>)}{contextMenu&&page===pageNo&&<div className="pdf-context-menu" style={{left:Math.max(8,contextMenu.x),top:Math.max(8,contextMenu.y)}} onClick={e=>e.stopPropagation()}>{tool!=='select'&&(contextMenu.annotation||contextMenu.hit)&&<button type="button" onClick={()=>{const hit=contextMenu.hit;const ann=contextMenu.annotation;setContextMenu(null);setPage(pageNo);if(ann){setSelectedId(ann.id);setEditingTextId(ann.id);setTool('edit');}else if(hit)editExistingText(hit);}}>✎ Edit Text</button>}{tool!=='select'&&<button type="button" onClick={()=>{const point=contextMenu.point;setContextMenu(null);setPage(pageNo);const id=crypto.randomUUID();setAnnotations(old=>[...old,{id,page:pageNo,text:'Type here',x:point.x,y:point.y,w:.34,h:.12,font,size:fontSize,color:fontColor,styleId:activeStyle.id,bold:activeStyle.bold,italic:activeStyle.italic,underline:activeStyle.underline,align:activeStyle.align}]);setSelectedId(id);setEditingTextId(id);setTool('edit');}}>T Add Text</button>}<button type="button" onClick={()=>{const point=contextMenu.point;setContextMenu(null);setPage(pageNo);addCommentAt(point,pageNo);}}>▤ Add Comment</button>{contextMenu.annotation&&<><button type="button" onClick={()=>{copiedAnnotationRef.current={...contextMenu.annotation!};setSelectedId(contextMenu.annotation!.id);setContextMenu(null);setStatus('Text box copied. Press Ctrl+V to paste.');}}>▣ Copy</button><button type="button" disabled={!copiedAnnotationRef.current} onClick={()=>{const point=contextMenu.point;setContextMenu(null);pasteCopiedAnnotation(point);}}>▣ Paste</button><button type="button" onClick={()=>{const id=contextMenu.annotation!.id;deleteTextBox(id);}}>⌫ Delete Text</button></>}{contextMenu.hit&&<button type="button" onClick={()=>{const hit=contextMenu.hit!;setContextMenu(null);markNativeTextDeleted(hit);}}>⌫ Delete Original Text</button>}<button type="button" onClick={()=>setContextMenu(null)}>Cancel</button></div>}</div></div>})}</div> : <div className="page-scroll" ref={stageRef}><div className="pdf-page-stage" style={{transform:'translate3d('+panOffset.x+'px,'+panOffset.y+'px,0)',cursor:tool==='whiteout'?WHITEOUT_CURSOR:tool==='erase'?ERASER_CURSOR:undefined}} onContextMenu={event=>{event.preventDefault();const point=normalizedPoint(event);if(!point)return;const target=event.target as HTMLElement;const annotationEl=target.closest('.pdf-annotation') as HTMLElement|null;const annotation=(annotationEl?annotations.find(a=>a.id===annotationEl.getAttribute('data-annotation-id')):null)||annotations.find(a=>a.page===page&&point.x>=a.x&&point.x<=a.x+a.w&&point.y>=a.y&&point.y<=a.y+a.h)||null;const hitEl=target.closest('[data-source-hit-id]') as HTMLElement|null;const hit=(hitEl?textHits.find(h=>h.id===hitEl.getAttribute('data-source-hit-id')):null)||textHits.find(h=>h.page===page&&point.x>=h.x&&point.x<=h.x+h.w&&point.y>=h.y&&point.y<=h.y+h.h)||null;const rect=event.currentTarget.getBoundingClientRect();setContextMenu({x:event.clientX-rect.left,y:event.clientY-rect.top,hit,annotation,point});}} onClick={handleStageClick} onPointerDown={beginDrawing} onPointerMove={continueDrawing} onPointerUp={()=>{finishFormatPainterSourceSelection();finishDrawing();}} onPointerCancel={()=>{finishFormatPainterSourceSelection();finishDrawing();}}>
            <canvas ref={canvasRef}/>{inlineObjects(page)}{searchHighlights.filter(hit=>hit.page===page).map(hit=><div key={hit.id} className="pdf-search-highlight" style={{position:'absolute',left:(hit.x*100)+'%',top:(hit.y*100)+'%',width:(hit.w*100)+'%',height:(hit.h*100)+'%',background:'rgba(255,220,0,.48)',outline:'1px solid rgba(220,150,0,.9)',pointerEvents:'none',zIndex:8}}/>)}
            <svg className="freehand-layer" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-label="Freehand drawing overlay" style={{position:'absolute',inset:0,width:'100%',height:'100%',pointerEvents:'none',overflow:'visible'}}>{strokes.filter(stroke=>stroke.page===page).map(stroke=><polyline key={stroke.id} points={stroke.points.map(p=>(p.x*1000)+','+(p.y*1000)).join(' ')} fill="none" stroke={stroke.color} strokeOpacity={stroke.opacity??1} strokeWidth={stroke.width*1.6} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>)}</svg>
            {whiteoutDraft && tool==='whiteout' && <div className="pdf-whiteout-draft" style={{position:'absolute',left:(whiteoutDraft.x*100)+'%',top:(whiteoutDraft.y*100)+'%',width:(whiteoutDraft.w*100)+'%',height:(whiteoutDraft.h*100)+'%',background:'#fff',border:'1px dashed #2878d0',pointerEvents:'none',zIndex:20}}/>}
            {(tool==='edit'||tool==='select'||tool==='select-text') ? textHits.filter(hit=>hit.page===page && !annotations.some(a=>a.sourceHitId===hit.id)).map(hit=><span key={hit.id} className="source-text-hit" style={{position:'absolute',left:(hit.x*100)+'%',top:(hit.y*100)+'%',width:(hit.w*100)+'%',height:(hit.h*100)+'%',zIndex:9,pointerEvents:'auto',display:'block',background:(formatPainterSourceHit?.id===hit.id||formatPainterSourceHit?.id.includes(hit.id))?'rgba(59,130,246,.28)':'transparent',outline:(formatPainterSourceHit?.id===hit.id||formatPainterSourceHit?.id.includes(hit.id))?'1px solid rgba(37,99,235,.85)':'none',border:0,padding:0,margin:0,cursor:tool==='select-text'?'text':'text',color:tool==='select-text'?'rgba(0,0,0,0.01)':'transparent',userSelect:tool==='select-text'?'text':'none',WebkitUserSelect:tool==='select-text'?'text':'none',whiteSpace:'pre-wrap',touchAction:tool==='select-text'?'auto':'none'}} title={'Original text: '+hit.text+' | Size: '+hit.fontSize.toFixed(1)+' pt | Font: '+(hit.fontFamily||hit.fontName||(hit.id.startsWith('ocr-')?'OCR – font not embedded in scan':'Unknown'))+' | Style: '+(hit.bold?'Bold':'Regular')+(hit.italic?' Italic':'')+' | Click to edit'} onPointerDown={e=>{if(tool==='select-text'){e.stopPropagation();return;}if(formatPainterActive){e.preventDefault();e.stopPropagation();}else if(tool==='select'||tool==='edit'){beginFormatPainterSourceSelection(hit,e);}else e.stopPropagation();}} onPointerEnter={e=>extendFormatPainterSourceSelection(hit,e)} onClick={e=>{e.stopPropagation();if(tool==='select-text'){return;}if(formatPainterActive){applyFormatPainterToHit(hit);return;}if(tool==='select'){if(formatPainterDidDragRef.current){formatPainterDidDragRef.current=false;return;}setFormatPainterSourceHit(hit);setEditingTextId(null);setStatus('Source text selected. Click Format Painter, then click the destination text.');}else if(tool==='edit'){if(window.getSelection()?.toString().trim())return;editExistingText(hit);}}} aria-label={'Edit original PDF text: '+hit.text}>{hit.text}</span>) : null}
            {annotations.filter(a=>a.page===page&&a.coverOriginal&&a.sourceRect).map(renderSourceMasks)}{annotations.filter(a=>a.page===page&&!a.deletedOriginal).map(a=>a.kind==='whiteout' ? <div key={a.id} data-annotation-id={a.id} className={'pdf-annotation pdf-whiteout '+(selectedId===a.id?'selected':'')} title="Whiteout area" onClick={e=>{e.stopPropagation();setSelectedId(a.id)}} style={{position:'absolute',left:(a.x*100)+'%',top:(a.y*100)+'%',width:(a.w*100)+'%',height:(a.h*100)+'%',background:'#fff',border:selectedId===a.id?'1px dashed #2878d0':'1px solid transparent',boxSizing:'border-box',zIndex:10,cursor:'pointer',pointerEvents:tool==='text'?'none':'auto'}}/> : <div key={a.id} data-annotation-id={a.id} className={'pdf-annotation '+(selectedId===a.id?'selected':'')+(a.sourceHitId?' source-text-edit':'')} title={'Edited text: '+(a.text||'(empty)')+' | Size: '+a.size.toFixed(1)+' pt | Font: '+(a.sourceFontFamily||a.sourceFontName||a.font||'Unknown')+' | Weight: '+(a.bold?'Bold':'Regular')+(a.italic?' Italic':'')+(a.sourceHitId?' | Original: '+(a.originalText||'')+' | Original size/style: '+a.size.toFixed(1)+' pt, '+(a.bold?'Bold':'Regular')+(a.italic?' Italic':''):'')} style={{left:(a.x*100)+'%',top:(a.y*100)+'%',width:(a.w*100)+'%',height:(a.h*100)+'%',zIndex:12,cursor:tool==='select'?'grab':'default',touchAction:tool==='select'?'none':'auto',userSelect:tool==='select'?'none':'auto',fontFamily:a.font,fontSize:(a.size*fitZoom*zoom/10000)+'px',color:a.color,fontWeight:a.bold?'700':'400',fontStyle:a.italic?'italic':'normal',textDecoration:[a.underline?'underline':'',a.strikeout?'line-through':''].filter(Boolean).join(' ')||'none',textAlign:a.align||'left','--source-mask-color':a.maskColor||'#ffffff'} as React.CSSProperties}  onPointerDownCapture={e=>{if(tool==='select'&&!formatPainterActive)beginMove(e,a);}} onClick={e=>{e.stopPropagation();if(formatPainterActive){applyFormatPainter(a);return;}setSelectedId(a.id);if(tool==='select'){setEditingTextId(null);setFormatPainterSourceHit(null);}else{setEditingTextId(a.id);setFormatPainterSourceHit(null);setTool('edit');}}}>
              {a.kind==='image'&&a.imageData&&<img src={a.imageData} alt="Pasted image" draggable={false} style={{position:'absolute',inset:0,width:'100%',height:'100%',objectFit:'contain',pointerEvents:'none',zIndex:2}}/>}{a.kind==='image'&&selectedId===a.id&&<button type="button" title="Drag the four corner handles to crop this image" onPointerDown={e=>{e.preventDefault();e.stopPropagation();}} onClick={e=>{e.preventDefault();e.stopPropagation();openImageCrop(a);}} style={{position:'absolute',top:-27,left:0,zIndex:50,padding:'3px 9px',border:'1px solid #2878d0',borderRadius:5,background:'#fff',color:'#1d4ed8',fontSize:11,fontWeight:600,cursor:'pointer',whiteSpace:'nowrap'}}>✂ Crop Image</button>}<div className={"annotation-drag-strip"+(tool==="select"?" move-enabled":"")} role="button" aria-label="Drag text box to move" title="Drag here to move this text box" onPointerDown={e=>{if(tool==='select'&&e.button===0)beginMove(e,a);}} />
              {editingTextId===a.id ? <textarea autoFocus value={a.text} onChange={e=>updateAnnotation(a.id,{text:e.target.value})} onBlur={e=>updateAnnotation(a.id,{text:e.currentTarget.value})} onClick={e=>e.stopPropagation()} aria-label="Edit existing PDF text" style={{display:'block',width:'100%',height:'100%',minWidth:0,minHeight:0,boxSizing:'border-box',margin:0,padding:0,border:0,outline:'1px solid #2878d0',outlineOffset:'-1px',background:'transparent',color:a.color,fontFamily:a.font,fontSize:'inherit',fontWeight:a.bold?'700':'400',fontStyle:a.italic?'italic':'normal',textDecoration:[a.underline?'underline':'',a.strikeout?'line-through':''].filter(Boolean).join(' ')||'none',textAlign:a.align||'left',lineHeight:String(a.lineSpacing??1.18),opacity:a.opacity??1,resize:'none',overflow:'hidden',whiteSpace:'pre-wrap',overflowWrap:'anywhere',textShadow:'none',letterSpacing:'normal',verticalAlign:'top'}}/> : <div className="committed-text" onClick={e=>{e.stopPropagation();if(formatPainterActive)return;setSelectedId(a.id);if(tool==='select'){setEditingTextId(null);setFormatPainterSourceHit(null);}else{setEditingTextId(a.id);setFormatPainterSourceHit(null);setTool('edit');}}} style={{display:'block',width:'100%',height:'100%',whiteSpace:'pre-wrap',overflow:'hidden',overflowWrap:'anywhere',background:'transparent',color:a.color,fontFamily:a.font,fontSize:'inherit',fontWeight:a.bold?'700':'400',fontStyle:a.italic?'italic':'normal',textDecoration:[a.underline?'underline':'',a.strikeout?'line-through':''].filter(Boolean).join(' ')||'none',textAlign:a.align||'left',lineHeight:String(a.lineSpacing??1.18),opacity:a.opacity??1,verticalAlign:'top'}}>{a.text}</div>}
              {editingTextId===a.id && (['n','s','e','w','ne','nw','se','sw'] as const).map(edge=><button key={edge} type="button" aria-label={'Resize text box '+edge} className={'resize-handle resize-'+edge} onPointerDown={event=>beginResize(event,a,edge)}/>)}
              {editingTextId===a.id && <button type="button" aria-label="Fit text box to its text" title="Resize this box to fit its text" onPointerDown={e=>{e.preventDefault();e.stopPropagation();}} onClick={e=>{e.preventDefault();e.stopPropagation();fitSelectedBoxToText();}} style={{position:'absolute',top:-23,right:0,zIndex:40,padding:'2px 7px',border:'1px solid #2878d0',borderRadius:4,background:'#fff',color:'#1d4ed8',fontSize:10,fontWeight:600,lineHeight:'14px',cursor:'pointer',whiteSpace:'nowrap'}}>Fit to text</button>}{editingTextId===a.id && <button type="button" className="text-edit-done" onClick={e=>{e.stopPropagation();const liveText=e.currentTarget.parentElement?.querySelector('textarea')?.value??a.text;updateAnnotation(a.id,{text:liveText});setEditingTextId(null);if(a.sourceHitId&&liveText===(a.originalText||'')&&!a.formatChanged){setAnnotations(old=>old.filter(item=>item.id!==a.id));setSelectedId(null);setStatus('Original PDF text selection closed. No changes were made to its font, size or position.');}else{setSelectedId(a.id);setAnnotations(old=>old.map(item=>item.id===a.id&&item.sourceHitId?{...item,text:liveText,coverOriginal:true}:item.id===a.id?{...item,text:liveText}:item));setStatus('Text edit applied and retained on the page. Download or Save to commit it into the PDF.');}}}>Done</button>}
              {editingTextId===a.id && <span className="resize-label">Drag to resize</span>}
            </div>)}
            {contextMenu && <div className="pdf-context-menu" style={{left:Math.min(contextMenu.x,Math.max(8,(canvasRef.current?.clientWidth||500)-170)),top:Math.min(contextMenu.y,Math.max(8,(canvasRef.current?.clientHeight||700)-100))}} onClick={e=>e.stopPropagation()}>{tool!=='select'&&<button type="button" onClick={()=>{const hit=contextMenu.hit;const ann=contextMenu.annotation;setContextMenu(null);if(ann){setSelectedId(ann.id);setEditingTextId(ann.id);setTool('edit');}else if(hit){editExistingText(hit);}else{setStatus('Right-click directly on text to edit it.');}}}>✎ Edit Text</button>}<button type="button" onClick={()=>{const point=contextMenu.point;setContextMenu(null);addCommentAt(point);}}>▤ Add Comment</button>{contextMenu.annotation&&<><button type="button" onClick={()=>{copiedAnnotationRef.current={...contextMenu.annotation!};setSelectedId(contextMenu.annotation!.id);setContextMenu(null);setStatus('Text box copied. Press Ctrl+V to paste.');}}>▣ Copy</button><button type="button" disabled={!copiedAnnotationRef.current} onClick={()=>{const point=contextMenu.point;setContextMenu(null);pasteCopiedAnnotation(point);}}>▣ Paste</button><button type="button" onClick={()=>{const id=contextMenu.annotation!.id;deleteTextBox(id);setContextMenu(null);}}>⌫ Delete Text</button></>}{contextMenu.hit&&<button type="button" onClick={()=>{const hit=contextMenu.hit!;setContextMenu(null);markNativeTextDeleted(hit);}}>⌫ Delete Original Text</button>}<button type="button" onClick={()=>setContextMenu(null)}>Cancel</button></div>}\n            <svg className="comment-connectors" viewBox="0 0 1000 1000" preserveAspectRatio="none" style={{pointerEvents:'none'}}>{comments.filter(c=>c.page===page).map(c=>{const bx=(c.boxX??Math.min(.74,Math.max(.02,c.x+.02)))*1000;const by=(c.boxY??Math.min(.88,Math.max(.02,c.y+.01)))*1000;const d='M '+(c.x*1000)+' '+(c.y*1000)+' L '+(bx+120)+' '+(by+35);return <g key={c.id}><path d={d} stroke="#d28b27" strokeOpacity="0.001" strokeWidth="24" fill="none" style={{pointerEvents:'stroke',cursor:'grab',touchAction:'none'}} onPointerDown={e=>beginConnectorMove(e,c)} aria-label="Drag dotted comment connector"/><path d={d} stroke="#d28b27" strokeWidth="2.4" fill="none" strokeDasharray="6 5" style={{pointerEvents:'none'}}/><circle cx={c.x*1000} cy={c.y*1000} r="8" fill="#d28b27" stroke="#fff" strokeWidth="3" style={{pointerEvents:'none'}}/></g>})}</svg>
            {comments.filter(c=>c.page===page).map((c,i)=><div key={c.id} className={'comment-note '+(selectedCommentId===c.id?'selected-comment':'')} style={{'--comment-x':((c.boxX??Math.min(.74,Math.max(.02,c.x+.02)))*100)+'%','--comment-y':((c.boxY??Math.min(.88,Math.max(.02,c.y+.01)))*100)+'%',background:c.boxColor||'#fff7d6',color:c.textColor||'#222222',fontFamily:c.fontFamily||'Helvetica',fontSize:(c.fontSize||11)+'px',fontWeight:c.bold?'700':'400',fontStyle:c.italic?'italic':'normal',outline:selectedCommentId===c.id?'2px solid #2878d0':'none'} as React.CSSProperties} onClick={e=>{e.stopPropagation();setSelectedCommentId(c.id);setSelectedId(null);}} onPointerDown={e=>beginCommentMove(e,c)} title="Drag anywhere on this comment box to move it"><b className="comment-drag-handle">Comment {i+1} · Page {c.page} <span>↕ Move</span></b><span>{c.text}</span><button type="button" className="comment-delete-button" aria-label="Delete comment" title="Delete comment" style={{position:'absolute',right:6,top:6,zIndex:50,display:'inline-flex',alignItems:'center',justifyContent:'center',minWidth:24,height:24,padding:'2px 7px',border:'1px solid #dc2626',borderRadius:5,background:'#fff',color:'#b91c1c',fontSize:11,fontWeight:700,cursor:'pointer',pointerEvents:'auto',touchAction:'manipulation'}} onPointerDown={e=>{e.preventDefault();e.stopPropagation();}} onMouseDown={e=>{e.preventDefault();e.stopPropagation();}} onClick={e=>{e.preventDefault();e.stopPropagation();setComments(old=>old.filter(v=>v.id!==c.id));setSelectedCommentId(old=>old===c.id?null:old);setStatus('Comment deleted.');}}>Delete</button></div>)}
          </div></div>) : <div className="studio-empty studio-home">
            <div className="studio-home-brand"><h1 className="studio-home-logo-heading"><img className="studio-home-brand-image" src="./propdf-brand-transparent.webp" alt="ProPDF Studio" width={640} height={139}/></h1></div>
            <div className="studio-home-sub">Edit <i/> Annotate <i/> Convert <i/> OCR <i/> Organize <i/> Secure</div>
            <div className="studio-dropzone"><StudioIcon name="upload" size={48}/><h2>Open or Drop PDF Here</h2><p>Drag &amp; drop a PDF file, or click below to open.</p><div className="studio-home-buttons"><button type="button" className="studio-primary" onClick={()=>void openPdfFromPicker()}><StudioIcon name="open" size={20}/> Open PDF</button><button type="button" onClick={async()=>{try{const blank=await PDFDocument.create();blank.addPage([595.28,841.89]);const bytes=await blank.save();sourceFileHandleRef.current=null;await openPdf(new File([new Uint8Array(bytes)],'Untitled.pdf',{type:'application/pdf'}));}catch{setStatus('Could not create a blank PDF.');}}}><StudioIcon name="add" size={20}/> Create PDF</button></div></div>
            <div className="studio-quick-actions">{([{tab:'Edit',icon:'draw',title:'Edit PDF',desc:'Edit text and images',tone:'blue'},{tab:'Annotate',icon:'comment',title:'Annotate',desc:'Comments and markup',tone:'purple'},{tab:'Convert',icon:'convert',title:'Convert',desc:'PDF to Word, Excel',tone:'green'},{tab:'OCR',icon:'ocr',title:'OCR',desc:'Extract text from scans',tone:'amber'},{tab:'Pages',icon:'pages',title:'Organize Pages',desc:'Merge, split, rotate',tone:'rose'},{tab:'Protect',icon:'protect',title:'Protect PDF',desc:'Password & permissions',tone:'purple'}] as const).map(card=><button type="button" disabled={false} key={card.tab} className={'studio-quick '+card.tone} onClick={()=>{setRibbonTab(card.tab);setToolQuery('');if(card.tab==='Protect'&&document){setProtectDialog(true);}}}><StudioIcon name={card.icon} size={30}/><b>{card.title}</b><small>{card.desc}</small></button>)}</div>
            {prefs.recentFiles&&<div className="studio-recent"><div className="studio-recent-heading"><b><StudioIcon name="history" size={19}/> Recent Files</b><div><button type="button" onClick={()=>void openPdfFromPicker()}><StudioIcon name="open" size={16}/> Open PDF</button><button type="button" disabled={!recentFiles.length} onClick={()=>setRecentFiles([])}>Clear List</button></div></div>{recentFiles.length?recentFiles.map(item=><button type="button" className="studio-recent-row" key={item.file.name+'-'+item.file.lastModified+'-'+item.file.size} onClick={()=>{sourceFileHandleRef.current=null;void openPdf(item.file);}}><StudioIcon name="pages" size={24}/><b>{item.file.name}</b><span>{(item.file.size/1048576).toFixed(2)} MB</span><span>{item.pages} pages</span><span>{new Date(item.opened).toLocaleTimeString()}</span></button>):<p className="studio-no-recents">Your recently opened PDFs will appear here during this session.</p>}</div>}
          </div>}
        </div>
        <div className="studio-statusbar"><span>{status || (document?'Page '+page+' of '+document.pages:'Ready')}</span>{downloadFallback&&<a className="download-retry-link" href={downloadFallback.url} download={downloadFallback.name} onClick={()=>setStatus('Browser download requested for '+downloadFallback.name+'.')}>⬇ Download ready · {downloadFallback.name}</a>}<div className="bottom-page-nav"><button disabled={!document} title="First page" aria-label="First page" onClick={()=>navigateToPage(1)}>⏮</button><button disabled={!document||page<=1} title="Previous page" aria-label="Previous page" onClick={()=>navigateToPage(page-1)}>◀</button><label>Page <input aria-label="Go to page" type="number" min={1} max={document?.pages||1} disabled={!document} value={document?pageNumberInput:"1"} onChange={e=>setPageNumberInput(e.target.value)} onBlur={()=>commitPageNumber()} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();commitPageNumber();e.currentTarget.blur();}}}/> / {document?.pages||'–'}</label><button disabled={!document||page>=(document?.pages||1)} title="Next page" aria-label="Next page" onClick={()=>navigateToPage(page+1)}>▶</button><button disabled={!document} title="Last page" aria-label="Last page" onClick={()=>navigateToPage(document?.pages||1)}>⏭</button></div><span className="bottom-zoom">⌕　{Math.round(fitZoom*zoom/100)}%　<button disabled={!document} onClick={()=>setZoom(100)}>⛶</button></span></div>
        </>}
      </article>

      {showRightPanel&&<div className="panel-resizer right-resizer" style={{gridColumn:showLeftPanel?'5':'2'}} role="separator" aria-orientation="vertical" aria-label="Resize properties panel" title="Drag to resize properties panel" onPointerDown={event=>{event.preventDefault();setResizingPanel('right')}} />}
      {!showRightPanel&&<button className="panel-restore right" type="button" title="Show right panel" aria-label="Show right panel" onClick={()=>setShowRightPanel(true)}>▤</button>}
      {showRightPanel && <aside className="studio-properties">
        <div className="panel-heading-control"><b>Text Properties</b><button className="panel-inline-toggle" type="button" title="Hide right panel" aria-label="Hide right panel" onClick={()=>setShowRightPanel(false)}>◨</button></div>
        {selectedComment && <><div className="property-heading size-heading"><b>▤　Comment Formatting</b><span>⌃</span></div><div className="formatting-panel comment-formatting">
          <label htmlFor="comment-box-color">Comment box colour</label><input id="comment-box-color" type="color" value={selectedComment.boxColor||'#fff7d6'} onChange={e=>updateComment(selectedComment.id,{boxColor:e.target.value})}/>
          <label htmlFor="comment-text-color">Comment text colour</label><input id="comment-text-color" type="color" value={selectedComment.textColor||'#222222'} onChange={e=>updateComment(selectedComment.id,{textColor:e.target.value})}/>
          <label htmlFor="comment-font-family">Comment font</label><select id="comment-font-family" value={selectedComment.fontFamily||'Helvetica'} onChange={e=>updateComment(selectedComment.id,{fontFamily:e.target.value})}><option>Helvetica</option><option>Times New Roman</option><option>Courier</option></select>
          <label htmlFor="comment-font-size">Comment font size (pt)</label><input id="comment-font-size" type="number" min="6" max="48" value={selectedComment.fontSize||11} onChange={e=>updateComment(selectedComment.id,{fontSize:Math.max(6,Math.min(48,Number(e.target.value)||11))})}/>
          <div className="format-toggle-row"><label>Bold</label><button type="button" className={selectedComment.bold?'toolbar-button active':'toolbar-button'} onClick={()=>updateComment(selectedComment.id,{bold:!selectedComment.bold})}><b>B</b></button></div>
          <div className="format-toggle-row"><label>Italic</label><button type="button" className={selectedComment.italic?'toolbar-button active':'toolbar-button'} onClick={()=>updateComment(selectedComment.id,{italic:!selectedComment.italic})}><i>I</i></button></div>
          <button type="button" className="toolbar-button" onClick={()=>{setComments(old=>old.filter(c=>c.id!==selectedComment.id));setSelectedCommentId(null);setStatus('Comment deleted.')}}>Delete comment</button>
        </div></>}
        <div className="property-heading size-heading"><b>Font</b><span>⌃</span></div>
        <div className="formatting-panel">          <label htmlFor="font-family">Font family</label><div className="font-family-picker"><div className="font-family-input-row"><input id="font-family" type="text" autoComplete="off" spellCheck={false} placeholder="Type to search fonts (e.g. Arial)" value={showFontFamilyList?fontFamilyQuery:(selected?.font||font)} onFocus={()=>{setFontFamilyQuery('');setShowFontFamilyList(true)}} onChange={e=>{setFontFamilyQuery(e.target.value);setShowFontFamilyList(true)}} onKeyDown={e=>{if(e.key==='Escape'){setFontFamilyQuery('');setShowFontFamilyList(false)}if(e.key==='ArrowDown'){e.preventDefault();setShowFontFamilyList(true)}if(e.key==='Enter'){e.preventDefault();const q=fontFamilyQuery.trim().toLowerCase();const match=FONT_FAMILIES.find(f=>f.toLowerCase()===q)||FONT_FAMILIES.find(f=>f.toLowerCase().includes(q));const chosen=match||fontFamilyQuery.trim();if(chosen){setFont(chosen);if(selected)updateAnnotation(selected.id,{font:chosen});setFontFamilyQuery('');setShowFontFamilyList(false)}}}}/><button type="button" className="font-family-list-toggle" aria-label="Show all font families" title="Show all font families" aria-expanded={showFontFamilyList} onMouseDown={e=>e.preventDefault()} onClick={()=>{setFontFamilyQuery('');setShowFontFamilyList(v=>!v)}}>▾</button></div>{showFontFamilyList&&<div className="font-family-options" role="listbox" aria-label="Font families">{FONT_FAMILIES.filter(f=>!fontFamilyQuery.trim()||f.toLowerCase().includes(fontFamilyQuery.trim().toLowerCase())).map(f=><button type="button" role="option" aria-selected={(selected?.font||font)===f} key={f} className={(selected?.font||font)===f?'font-family-option active':'font-family-option'} style={{fontFamily:f}} onMouseDown={e=>e.preventDefault()} onClick={()=>{setFont(f);if(selected)updateAnnotation(selected.id,{font:f});setFontFamilyQuery('');setShowFontFamilyList(false)}}>{f}</button>)}{fontFamilyQuery.trim()&&!FONT_FAMILIES.some(f=>f.toLowerCase().includes(fontFamilyQuery.trim().toLowerCase()))&&<small className="font-family-empty">No matching font. Press Enter to use “{fontFamilyQuery.trim()}” as a custom font.</small>}</div>}</div>
          {selected?.sourceHitId && <div className="detected-text-style"><b>Original text style</b><span>Size: {selected.size.toFixed(1)} pt</span><span>Font: {selected.sourceFontFamily || selected.sourceFontName || 'OCR – estimated style'}</span><span>Weight: {selected.bold ? 'Bold' : 'Regular'}{selected.italic ? ' · Italic' : ''}</span></div>}
          <label htmlFor="font-size">Font size (pt)</label><div className="format-size"><button onClick={()=>{const v=Math.max(6,(selected?.size||fontSize)-1);setFontSize(v);if(selected)updateAnnotation(selected.id,{size:v})}}>−</button><input id="font-size" type="number" min="1" max="300" step="0.5" inputMode="decimal" value={fontSizeInput} onFocus={()=>setFontSizeInput(String(selected?.size??fontSize))} onChange={e=>{setFontSizeInput(e.target.value);const raw=e.target.value.trim();if(raw!==''&&Number.isFinite(Number(raw))&&Number(raw)>0&&Number(raw)<=300){const v=Number(raw);setFontSize(v);if(selected)updateAnnotation(selected.id,{size:v});}}} onBlur={()=>{const parsed=Number(fontSizeInput);const v=Number.isFinite(parsed)&&parsed>0?Math.min(300,Math.max(1,parsed)):selected?.size??fontSize;setFontSize(v);setFontSizeInput(String(v));if(selected)updateAnnotation(selected.id,{size:v});}} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();e.stopPropagation();}}/><button onClick={()=>{const v=Math.min(96,(selected?.size||fontSize)+1);setFontSize(v);if(selected)updateAnnotation(selected.id,{size:v})}}>＋</button></div>
          <div className="studio-font-buttons">{([{key:'bold',label:'B'},{key:'italic',label:'I'},{key:'underline',label:'U'},{key:'strikeout',label:'S'}] as const).map(({key,label})=><button type="button" key={key} title={key} disabled={!selected||!!selected.kind} aria-pressed={!!selected?.[key]} className={selected?.[key]?'active':''} onClick={()=>selected&&updateAnnotation(selected.id,{[key]:!selected[key]})}>{label}</button>)}<input aria-label="Text colour" type="color" value={selected?.color||fontColor} onChange={e=>{setFontColor(e.target.value);if(selected)updateAnnotation(selected.id,{color:e.target.value});}}/></div>
          <div className="property-heading size-heading"><b>Paragraph</b></div><div className="studio-align-buttons">{(['left','center','right'] as const).map(value=><button key={value} disabled={!selected||!!selected.kind} className={(selected?.align||'left')===value?'active':''} title={'Align '+value} onClick={()=>selected&&updateAnnotation(selected.id,{align:value})}>{value==='left'?'≡':value==='center'?'≡':'≡'}<small>{value}</small></button>)}</div><label>Line spacing <select disabled={!selected||!!selected.kind} value={selected?.lineSpacing??1.18} onChange={e=>selected&&updateAnnotation(selected.id,{lineSpacing:Number(e.target.value)})}>{[1,1.15,1.18,1.5,2].map(v=><option key={v}>{v}</option>)}</select></label>

          <label>Selected text box</label><p className="selection-note">{selected?Math.round(selected.w*100)+'% wide × '+Math.round(selected.h*100)+'% high':'Select a text box on the page to edit its dimensions.'}</p>
          <small>{comments.length} comment(s) on this document. Use the top Comment button or right-click the page.</small>
        </div>
<div className="property-heading size-heading"><b>Text Box</b><span>⌃</span></div>
        <div className="box-size-control"><label htmlFor="box-width">Width:</label><button disabled={!selected} onClick={()=>resizeSelectedBox('w',-.02)}>−</button><input id="box-width" type="range" min="8" max="95" value={Math.round((selected?.w||.34)*100)} disabled={!selected} onChange={e=>selected&&updateAnnotation(selected.id,{w:Number(e.target.value)/100})}/><button disabled={!selected} onClick={()=>resizeSelectedBox('w',.02)}>＋</button><b>{selected?Math.round(selected.w*100):100}%</b></div>
        <div className="box-size-control"><label htmlFor="box-height">Height:</label><button disabled={!selected} onClick={()=>resizeSelectedBox('h',-.02)}>−</button><input id="box-height" type="range" min="4" max="80" value={Math.round((selected?.h||.12)*100)} disabled={!selected} onChange={e=>selected&&updateAnnotation(selected.id,{h:Number(e.target.value)/100})}/><button disabled={!selected} onClick={()=>resizeSelectedBox('h',.02)}>＋</button><b>{selected?Math.round(selected.h*100):100}%</b></div>
        <label className="resize-check"><input type="checkbox" checked readOnly/> Show resize handles</label>
        <button type="button" className="toolbar-button" disabled={!selected} title="Automatically fit the selected text box to its text content" onClick={fitSelectedBoxToText}>↔ Fit box to text</button>
        <div className="property-heading size-heading"><b>Appearance</b></div><label className="studio-opacity">Opacity <input type="range" min="10" max="100" disabled={!selected||!!selected.kind} value={Math.round((selected?.opacity??1)*100)} onChange={e=>selected&&updateAnnotation(selected.id,{opacity:Number(e.target.value)/100})}/><b>{Math.round((selected?.opacity??1)*100)}%</b></label><div className="property-heading size-heading"><b>Layer</b></div><div className="studio-layer-actions"><button disabled={!selected||selected.kind==='whiteout'||selected.coverOriginal} onClick={()=>moveStudioLayer(true)}>Bring to Front ↑</button><button disabled={!selected||selected.kind==='whiteout'||selected.coverOriginal} onClick={()=>moveStudioLayer(false)}>Send to Back ↓</button></div>
      </aside>}
    </section>
    <style>{`.font-family-picker{position:relative;width:100%;margin:4px 0 10px}.font-family-input-row{display:flex;width:100%;align-items:stretch}.font-family-input-row input{flex:1;min-width:0;width:calc(100% - 32px);border:1px solid #cbd5e1;border-right:0;border-radius:6px 0 0 6px;padding:8px 9px;font:inherit;background:#fff;color:#0f172a}.font-family-list-toggle{width:32px;flex:0 0 32px;border:1px solid #cbd5e1;border-radius:0 6px 6px 0;background:#fff;color:#334155;cursor:pointer}.font-family-options{position:absolute;top:calc(100% + 2px);left:0;right:0;z-index:120;max-height:230px;overflow-y:auto;border:1px solid #cbd5e1;border-radius:6px;background:#fff;box-shadow:0 8px 20px rgba(15,23,42,.16);padding:4px}.font-family-option{display:block;width:100%;padding:6px 8px;border:0;border-radius:4px;background:#fff;color:#0f172a;text-align:left;font-size:12px;cursor:pointer}.font-family-option:hover,.font-family-option.active{background:#eaf2ff;color:#1d4ed8}.font-family-empty{display:block;padding:8px;color:#64748b;font-size:11px}
.detected-text-style{display:flex;flex-direction:column;gap:3px;padding:8px 10px;margin:6px 0 10px;border:1px solid #cbd5e1;border-radius:7px;background:#f8fafc;color:#334155;font-size:11px}.detected-text-style b{font-size:12px;margin-bottom:2px}.format-toggle-row{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:8px 0}.format-toggle-row .toolbar-button{min-width:76px;display:inline-flex;align-items:center;justify-content:center;gap:6px}.page-mini-preview{display:flex!important;align-items:center;justify-content:center;width:100%;height:100%;min-height:0;background:#eef2f7;overflow:hidden}.page-mini-preview canvas{display:block;max-width:100%;max-height:100%;object-fit:contain;background:#fff;box-shadow:0 0 0 1px #e2e8f0}.panel-heading-control{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 8px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569}.panel-inline-toggle{width:28px;height:28px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#334155;cursor:pointer;font-size:17px;flex:0 0 auto}.search-panel{min-width:0;padding:14px!important}.search-panel .search-inline{display:flex;gap:6px;flex-wrap:wrap}.search-panel .search-inline input{width:100%;min-width:0;height:38px;font-size:14px}.search-panel .search-inline button{height:34px}.search-panel>button{font-size:13px;line-height:1.4;padding:10px!important;white-space:normal}.ocr-panel{padding:10px!important}.ocr-panel>p{font-size:11px;color:#64748b;line-height:1.45;white-space:normal}.ocr-field{display:flex;flex-direction:column;gap:5px;margin:12px 0;font-size:11px;font-weight:600}.ocr-field select{width:100%;padding:8px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#0f172a}.ocr-run-button{width:100%;padding:9px 8px;border:0;border-radius:6px;background:#2563eb;color:#fff;font-weight:600;cursor:pointer}.ocr-run-button:disabled{opacity:.55;cursor:not-allowed}.ocr-progress{margin:12px 0}.ocr-progress>div:first-child{display:flex;justify-content:space-between;font-size:11px;margin-bottom:5px}.ocr-progress-track{height:6px;background:#e2e8f0;border-radius:10px;overflow:hidden}.ocr-progress-track i{display:block;height:100%;background:#2563eb;transition:width .2s}.edit-history-panel{padding:10px!important}.history-heading{display:flex;align-items:center;justify-content:space-between;gap:6px}.history-heading button,.history-item button{border:1px solid #cbd5e1;background:#fff;border-radius:5px;padding:4px 7px;font-size:11px;cursor:pointer}.edit-history-panel>p{font-size:11px;color:#64748b;line-height:1.4}.history-item{display:flex;align-items:center;gap:4px;padding:7px 0;border-bottom:1px solid #e2e8f0}.history-item>div{min-width:0;flex:1;display:flex;flex-direction:column}.history-item b{font-size:11px}.history-item small{font-size:10px;color:#64748b}.history-item button:disabled{opacity:.4;cursor:not-allowed}.pdf-search-highlight{border-radius:2px}.toolbar-zoom-control{display:inline-flex;align-items:center;gap:2px;border:1px solid #cbd5e1;border-radius:6px;padding:0 5px;height:34px;background:#fff;color:#334155}.toolbar-zoom-input{width:48px;border:0;outline:0;text-align:center;font:inherit;font-size:13px;color:inherit;background:transparent;padding:0}.toolbar-zoom-input::-webkit-inner-spin-button,.toolbar-zoom-input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}.panel-resizer{width:6px;min-width:6px;cursor:col-resize;position:relative;z-index:30;touch-action:none;background:transparent}.panel-resizer:hover,.panel-resizer:active{background:#93c5fd}.left-resizer{grid-column:3;grid-row:1}.right-resizer{grid-column:5;grid-row:1;margin-left:-3px}.download-retry-link{display:inline-flex;align-items:center;font-size:12px;font-weight:700;color:#fff;background:#2563eb;border-radius:5px;padding:6px 10px;text-decoration:none;white-space:nowrap;cursor:pointer;position:relative;z-index:100}.studio-workspace{position:relative}.ocr-original-pane{min-width:0;min-height:0;display:flex;flex-direction:column;border-right:1px solid #cbd5e1;background:#eef2f7;overflow:hidden}.ocr-pane-heading{height:38px;flex:0 0 38px;display:flex;align-items:center;justify-content:space-between;padding:0 10px;background:#f8fafc;border-bottom:1px solid #cbd5e1;font-size:12px;color:#334155}.ocr-pane-heading button{border:1px solid #cbd5e1;background:#fff;border-radius:5px;padding:4px 8px;font-size:11px;cursor:pointer}.ocr-original-raster{min-height:0;flex:1;overflow:auto;display:flex;flex-direction:column;align-items:center;padding:12px;gap:8px}.ocr-original-raster canvas{max-width:100%;height:auto;background:white;box-shadow:0 1px 6px #0002}.ocr-original-raster p{font-size:12px;color:#475569}.studio-workspace:has(.ocr-original-pane) .studio-viewer{min-width:0}.panel-restore{position:absolute;z-index:50;top:50%;transform:translateY(-50%);width:30px;height:48px;border:1px solid #cbd5e1;background:#fff;color:#334155;cursor:pointer}.panel-restore.left{left:0;border-radius:0 7px 7px 0}.panel-restore.right{right:2px;border-radius:7px 0 0 7px}`}</style>
    {cleaning&&<CleanMarks nativeId={large?.file.documentId} source={large?undefined:document?.bytes} current={large?large.page+1:page} count={large?.count||document?.pages||1} download={downloadStudioFile} close={()=>setCleaning(null)} save={async bytes=>{
      if(document){
        downloadStudioFile(new Blob([bytes],{type:'application/pdf'}),document.file.name.replace(/\.pdf$/i,'')+'-clean.pdf');
        setStatus('Clean PDF download started. Original unchanged.');
      }
      setCleaning(null);
    }}/>}
    {protectDialog&&<div className="studio-modal" role="dialog" aria-modal="true" aria-label="Protect PDF"><section><h2>Protect PDF</h2><p>{isDesktopOffline?'AES-256 encryption on your computer (up to 100 MiB). No PDF or password is sent online. An unencrypted temporary copy is removed after the operation; the original stays unchanged. PDF reader permissions are not absolute.':'AES-256 encryption. Your edited PDF (up to 4 MB) and passwords will be sent to this website’s server for processing. The source file stays unchanged. Permissions depend on the PDF reader.'}</p><label>Open password<input type="password" autoComplete="new-password" maxLength={64} value={pdfPassword} onChange={e=>setPdfPassword(e.target.value)}/></label><label>Separate owner password<input type="password" autoComplete="new-password" maxLength={64} value={ownerPassword} onChange={e=>setOwnerPassword(e.target.value)}/></label><label className="studio-checkbox"><input type="checkbox" checked={protectPrint} onChange={e=>setProtectPrint(e.target.checked)}/>Allow printing</label><label className="studio-checkbox"><input type="checkbox" checked={protectCopy} onChange={e=>setProtectCopy(e.target.checked)}/>Allow copying</label><label className="studio-checkbox"><input type="checkbox" checked={protectEdit} onChange={e=>setProtectEdit(e.target.checked)}/>Allow editing</label><div className="studio-modal-actions"><button onClick={()=>{setProtectDialog(false);setPdfPassword('');setOwnerPassword('');}}>Cancel</button><button className="studio-primary" disabled={!pdfPassword||!ownerPassword||pdfPassword===ownerPassword||busy} onClick={()=>void protectStudioPdf()}>{isDesktopOffline?'Encrypt & Save':'Encrypt & download'}</button></div></section></div>}
    {cropEditor && <div role="dialog" aria-modal="true" aria-label="Crop image" style={{position:'fixed',inset:0,zIndex:10000,background:'rgba(15,23,42,.72)',display:'flex',alignItems:'center',justifyContent:'center',padding:20}}>
      <section style={{width:'min(900px,96vw)',maxHeight:'92vh',overflow:'auto',background:'#fff',borderRadius:12,padding:18,boxShadow:'0 20px 60px rgba(0,0,0,.35)'}}>
        <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12,marginBottom:8}}>
          <div><h2 style={{margin:'0 0 4px',fontSize:18,color:'#17243b'}}>Crop Image</h2><p style={{margin:0,fontSize:12,color:'#64748b'}}>Drag any of the 4 blue corner handles to set the crop area.</p></div>
          <button type="button" onClick={()=>{setCropEditor(null);setCropDragCorner(null);}} style={{border:'1px solid #cbd5e1',background:'#fff',borderRadius:6,padding:'7px 12px',cursor:'pointer'}}>✕ Close</button>
        </div>
        <div
          onPointerMove={event=>{if(cropDragCorner)moveCropCorner(event,cropDragCorner);}}
          onPointerUp={()=>setCropDragCorner(null)}
          onPointerCancel={()=>setCropDragCorner(null)}
          style={{position:'relative',width:'min(100%, '+(65*cropEditor.imageWidth/cropEditor.imageHeight)+'vh)',aspectRatio:cropEditor.imageWidth+'/'+cropEditor.imageHeight,maxHeight:'65vh',margin:'14px auto',lineHeight:0,userSelect:'none',touchAction:'none',background:'#e2e8f0',overflow:'visible'}}
        >
          <img src={cropEditor.imageData} alt="Image crop preview" draggable={false} style={{display:'block',width:'100%',height:'100%',objectFit:'fill',userSelect:'none',pointerEvents:'none'}} />
          <div style={{position:'absolute',inset:0,border:'2px solid #2563eb',boxSizing:'border-box',pointerEvents:'none'}}>
            <div style={{position:'absolute',left:cropEditor.left*100+'%',top:cropEditor.top*100+'%',width:(cropEditor.right-cropEditor.left)*100+'%',height:(cropEditor.bottom-cropEditor.top)*100+'%',border:'2px dashed #fff',boxShadow:'0 0 0 9999px rgba(0,0,0,.48)',boxSizing:'border-box'}}/>
          </div>
          {(['tl','tr','bl','br'] as const).map(corner => <button key={corner} type="button" aria-label={'Move '+corner+' crop corner'} onPointerDown={event=>{event.preventDefault();event.stopPropagation();setCropDragCorner(corner);event.currentTarget.setPointerCapture(event.pointerId);}} onPointerUp={()=>setCropDragCorner(null)} onPointerCancel={()=>setCropDragCorner(null)} style={{position:'absolute',left:(corner.endsWith('l')?cropEditor.left:cropEditor.right)*100+'%',top:(corner.startsWith('t')?cropEditor.top:cropEditor.bottom)*100+'%',transform:'translate(-50%,-50%)',width:28,height:28,border:'3px solid #fff',borderRadius:'50%',background:'#2563eb',boxShadow:'0 1px 6px rgba(0,0,0,.55)',padding:0,cursor:'grab',touchAction:'none',zIndex:3}}/> )}
        </div>
        <div style={{display:'flex',justifyContent:'flex-end',gap:8,marginTop:12}}>
          <button type="button" onClick={()=>{setCropEditor(null);setCropDragCorner(null);}} style={{border:'1px solid #cbd5e1',background:'#fff',borderRadius:6,padding:'9px 16px',cursor:'pointer'}}>Cancel</button>
          <button type="button" onClick={()=>void applyFourCornerCrop()} style={{border:'1px solid #1d4ed8',background:'#2563eb',color:'#fff',borderRadius:6,padding:'9px 18px',fontWeight:600,cursor:'pointer'}}>Apply Crop</button>
        </div>
      </section>
    </div>}
    <footer className="studio-footer"><span role="status">{browsing?.status||status}</span><span>ProPDF Studio</span></footer>
  </main>;
}
export default function App() {
  // undefined = full editor, null = empty native workspace opened via Tools.
  const [nativePdf, setNativePdf] = useState<PreparedNativePdf | null | undefined>(undefined);
  if (window.proPdfDesktop && nativePdf !== undefined) {
    return <DesktopPdfWorkspace initial={nativePdf} onBack={() => setNativePdf(undefined)} />;
  }
  return <WebApp onOpenLargePdf={window.proPdfDesktop ? prepared => setNativePdf(prepared ?? null) : undefined} />;
}
