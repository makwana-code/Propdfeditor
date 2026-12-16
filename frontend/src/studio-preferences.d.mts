export type StudioPrefs={zoom:number;continuous:boolean;startTool:'edit'|'select'|'select-text';leftPanel:boolean;rightPanel:boolean;leftWidth:number;rightWidth:number;workspace:'blue'|'gray'|'white';compactRibbon:boolean;font:string;fontSize:number;fontColor:string;drawColor:string;drawWidth:number;eraseColor:string;eraseWidth:number;ocrLanguage:string;ocrScale:number;recentFiles:boolean};
export const DEFAULT_PREFS:Readonly<StudioPrefs>;
export function normalizePrefs(input:unknown):StudioPrefs;
export function readPrefs():StudioPrefs;
export function writePrefs(value:StudioPrefs):boolean;
