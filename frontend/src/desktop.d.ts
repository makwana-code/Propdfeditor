export {};

declare global {
  interface Window {
    proPdfDesktop?: {
      openPrintPreview(bytes:Uint8Array):Promise<boolean>;
      protectPdf(bytes:Uint8Array,options:{userPassword:string;ownerPassword:string;print:boolean;copy:boolean;edit:boolean}):Promise<boolean>;
      protectNativePdf(documentId:string,options:{userPassword:string;ownerPassword:string;print:boolean;copy:boolean;edit:boolean}):Promise<boolean>;
      getSystemInfo(): Promise<{
        appVersion: string;
        platform: string;
        arch: string;
        release: string;
        totalMemoryBytes: number;
        freeMemoryBytes: number;
        cpuCores: number;
        appDataPath: string;
        tempPath: string;
      }>;
      savePdfCopy(documentId: string, printPreview?: boolean): Promise<null | { name: string; sizeBytes: number; printOpened: boolean }>;
      exportPositionedOcrRange(documentId:string,pages:Array<{pageIndex:number;words:Array<{text:string;x0:number;y0:number;x1:number;y1:number}>}>):Promise<null|{name:string;sizeBytes:number;pageCount:number;recognizedPages:number}>;
      addText(documentId: string, pageIndex: number, x: number, y: number, fontSize: number, text: string, style?: {font:string;color:string;boundedOverlay?:boolean}): Promise<null | { name: string; sizeBytes: number; pageCount: number;saveMode?:'bounded-overlay-beta' }>;
      secureRedactRect(documentId: string, pageIndex: number, x: number, y: number, width: number, height: number): Promise<null | { name: string; sizeBytes: number; pageCount: number; redactedPageIndex: number; dpi: number; pageRasterized: boolean }>;
      insertImage(documentId: string, pageIndex: number, x: number, y: number, width: number, height: number): Promise<null | { name: string; sizeBytes: number; pageCount: number; imageEmbedded: true }>;
      drawLine(documentId: string, pageIndex: number, x1: number, y1: number, x2: number, y2: number, width: number, red: number, green: number, blue: number): Promise<null | { name: string; sizeBytes: number; pageCount: number }>;
      undo(documentId: string): Promise<null | { name: string; sizeBytes: number; pageCount: number; canUndo: boolean; canRedo: boolean }>;
      redo(documentId: string): Promise<null | { name: string; sizeBytes: number; pageCount: number; canUndo: boolean; canRedo: boolean }>;
      drawFreehand(documentId: string, pageIndex: number, points: Array<{x:number;y:number}>, strokeWidth: number, red: number, green: number, blue: number): Promise<null | { name: string; sizeBytes: number; pageCount: number; points: number }>;
      drawShape(documentId: string, pageIndex: number, shape: 'rectangle' | 'ellipse', x: number, y: number, width: number, height: number, strokeWidth: number, red: number, green: number, blue: number): Promise<null | { name: string; sizeBytes: number; pageCount: number }>;
      whiteoutRect(documentId: string, pageIndex: number, x: number, y: number, width: number, height: number): Promise<null | { name: string; sizeBytes: number; pageCount: number; visualOnly: true }>;
      rotatePage(documentId: string, pageIndex: number, quarterTurns: number): Promise<null | { name: string; sizeBytes: number; pageCount: number; rotation: number }>;
      mergePdfs(): Promise<null | { name: string; sizeBytes: number; pageCount: number }>;
      insertPdf(documentId:string,index:number):Promise<null|{name:string;sizeBytes:number;pageCount:number;insertedPages:number}>;
      insertDroppedPdf(documentId:string,index:number,file:File):Promise<null|{name:string;sizeBytes:number;pageCount:number;insertedPages:number}>;
      splitPages(documentId: string, firstPage: number, lastPage: number): Promise<null | { name: string; sizeBytes: number; pageCount: number }>;
      deletePage(documentId: string, pageIndex: number): Promise<null | { name: string; sizeBytes: number; pageCount: number }>;
      reorderPages(documentId: string, pageOrder: number[]): Promise<null | { name: string; sizeBytes: number; pageCount: number }>;
      routeLocalPdf(file: File, forceNative?: boolean): Promise<null | {
        documentId: string; name: string; sizeBytes: number; modifiedMs: number;
        recoveredSession: boolean; canUndo: boolean; canRedo: boolean; pageCount: number;
      }>;
      openPdf(): Promise<null | {
        documentId: string;
        name: string;
        sizeBytes: number;
        modifiedMs: number;
        recoveredSession: boolean;
        canUndo: boolean;
        canRedo: boolean;
      }>;
      readPdfRange(documentId: string, offset: number, length: number): Promise<{
        offset: number;
        bytesRead: number;
        data: Uint8Array;
      }>;
      closePdf(documentId: string): Promise<boolean>;
      getPdfInfo(documentId: string): Promise<{ pageCount: number }>;
      inspectTextStyle(documentId:string,pageIndex:number,original:string):Promise<{font:string;fontSize:number;color:string}>;
      extractPdfPageText(documentId: string, pageIndex: number): Promise<string>;
      renderPreviewBytes(bytes:Uint8Array,index:number):Promise<{data:Uint8Array;metadata:{widthPoints:number;heightPoints:number}}>;
      batchCleanup(id:string,cmd:'begin'|'extract'|'stage'|'preview'|'save'|'discard',token?:string,a?:number|Uint8Array|null,b?:number):Promise<any>;
      previewPage(id:string,index:number):Promise<Uint8Array>;
      exportPages(id:string|null,groups:number[][],bytes?:Uint8Array):Promise<null|{name:string;files:number;pageCount:number}>;
      editablePage(id:string,index:number):Promise<{bytes:Uint8Array;token:string}>;
      applyEditedPage(id:string,token:string,bytes:Uint8Array):Promise<null|{name:string;sizeBytes:number;pageCount:number}>;
      renderPdfPage(documentId: string, pageIndex: number, dpi?: number): Promise<{
        metadata: { page: number; width: number; height: number; widthPoints: number; heightPoints: number; format: string };
        data: Uint8Array;
        mimeType: string;
      }>;
      checkPath(filePath: string): Promise<{
        sizeBytes: number;
        isFile: boolean;
        isDirectory: boolean;
      }>;
    };
  }
}
