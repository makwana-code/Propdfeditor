type Rect={x0:number;y0:number;x1:number;y1:number};
type Hit={id:string;text:string;x:number;y:number;w:number;h:number;baseline?:number;fontSize:number;fontFamily?:string;fontName?:string;bold?:boolean;italic?:boolean;sourceRects?:Rect[]};
export function groupNativeHits<T extends Hit>(hits:T[],width:number,height:number,scale:number):T[];
export function canNudge(tool:string,selectedId:string|null,editingTextId:string|null,isTyping:boolean,busy:boolean,command:boolean,altKey:boolean,key:string):boolean;
export function safeMaskRect(rect:Rect):Rect;
