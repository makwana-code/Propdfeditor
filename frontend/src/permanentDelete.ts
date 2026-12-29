// Apply only proven native object removal. No overlay fallback is permitted.
export type Deletion={page:number;originalText?:string;sourceHitId?:string;ocrRebuilt?:boolean};
type Remove=(bytes:Uint8Array,page:number,text:string)=>Promise<Uint8Array>;
type Read=(bytes:ArrayBuffer,page:number)=>Promise<string[]>;
export async function removeSelectedText(bytes:ArrayBuffer,edits:Deletion[],remove:Remove|undefined,read:Read){
  if(!edits.length)return bytes;
  if(!remove)throw Error('Permanent text removal requires the offline desktop engine. Use Secure Redact for unsupported selections.');
  let result=bytes;
  for(const edit of edits){
    const text=edit.originalText;
    if(!text||!text.trim()||edit.ocrRebuilt||!/^\d+-\d+$/.test(edit.sourceHitId||''))
      throw Error('This selection is not an individually removable PDF text object. Use Secure Redact for this area.');
    const before=await read(result,edit.page);
    const matching=before.filter(t=>t===text);
    if(matching.length!==1)throw Error('Selected text is not unique on page '+edit.page+'. Use Secure Redact for this area.');
    const candidate=await remove(new Uint8Array(result),edit.page-1,text);
    if(!(candidate instanceof Uint8Array)||candidate.length<100||new TextDecoder().decode(candidate.subarray(0,5))!=='%PDF-')
      throw Error('Native removal returned an invalid PDF.');
    const next=new Uint8Array(candidate).buffer;
    const after=await read(next,edit.page);
    const expected=before.filter(t=>t!==text);
    // PDFium may reorder independent text operators when saving. Compare the
    // full multiset of decoded runs, retaining duplicate counts.
    if(JSON.stringify([...expected].sort())!==JSON.stringify([...after].sort()))
      throw Error('Reopened PDF text verification failed. No deletion was saved.');
    result=next;
  }
  return result;
}
