export function insertionIndex(page:number,side:'above'|'below',total:number):number;
export function shiftPage(page:number,index:number,count:number):number;
export function shiftHitId(id:string,index:number,count:number):string;
export function shiftItem<T extends {page:number;sourceHitId?:string}>(item:T,index:number,count:number):T;
export function shiftRecord<T>(record:Record<number,T>,index:number,count:number):Record<number,T>;
