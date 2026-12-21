// Electron does not implement prompt(). Use a real modal form for both shells.
export function askStudio(label:string, initial='', options:{
  title?:string; action?:string; validate?:(value:string)=>string; hint?:string
}={}):Promise<string|null>{
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog');
    dialog.className='studio-question';
    dialog.setAttribute('aria-labelledby','studio-question-title');
    dialog.innerHTML=`<form>
      <h2 id="studio-question-title"></h2>
      <label for="studio-answer"></label>
      <input id="studio-answer" autocomplete="off" spellcheck="false" required>
      <small id="studio-hint"></small>
      <div role="alert"></div>
      <footer><button type="button">Cancel</button><button type="submit"></button></footer>
    </form>`;
    const input=dialog.querySelector('input')!;
    const error=dialog.querySelector('[role=alert]')!;
    dialog.querySelector('h2')!.textContent=options.title||'ProPDF Studio';
    dialog.querySelector('label')!.textContent=label;
    dialog.querySelector('small')!.textContent=options.hint||'';
    dialog.querySelector('[type=submit]')!.textContent=options.action||'Continue';
    input.value=initial;
    input.setAttribute('aria-describedby','studio-hint');
    input.oninput=()=>{error.textContent='';input.removeAttribute('aria-invalid');};
    let answer:string|null=null;
    dialog.querySelector('form')!.onsubmit=e=>{
      e.preventDefault();
      const value=input.value.trim();
      const reason=value ? options.validate?.(value) : 'Enter a value.';
      if(reason){error.textContent=reason;input.setAttribute('aria-invalid','true');input.focus();return;}
      answer=value;dialog.close();
    };
    dialog.querySelector('button')!.onclick=()=>dialog.close();
    dialog.onclose=()=>{dialog.remove();resolve(answer);};
    document.body.append(dialog);
    dialog.showModal();input.focus();input.select();
  });
}

export function pageGroups(input:string,total:number,split:boolean):number[][]{
  if(input.length>12000)throw Error('Shorten the selection using ranges.');
  const parts=input.split(',');
  if(split&&parts.length>250)throw Error('Split up to 250 files per batch.');
  const seen=new Set<number>();
  const groups=parts.map(part=>{
    const m=part.trim().match(/^(\d+)(?:\s*[-–—]\s*(\d+))?$/);
    if(!m)throw Error('Use commas between pages or ranges, for example 1-3, 5.');
    const a=Number(m[1]),b=Number(m[2]||m[1]);
    if(a<1||a>b||b>total)throw Error('Enter ascending page ranges between 1 and '+total+'.');
    const pages=[];
    for(let i=a;i<=b;i++){
      if(seen.has(i))throw Error('Page '+i+' is listed twice. Remove overlapping ranges.');
      seen.add(i);pages.push(i);
    }
    return pages;
  });
  return split?groups:[groups.flat()];
}

export async function selectPages(split:boolean,total:number,current:number,large=false){
  const mid=Math.ceil(total/2);
  const range=(a:number,b:number)=>a===b?String(a):a+'-'+b;
  const initial=split&&total>1?range(1,mid)+', '+range(mid+1,total):String(current);
  const answer=await askStudio('Pages (1–'+total.toLocaleString()+')',initial,{
    title:split?'Split PDF':'Extract pages',
    action:split?'Split and save':'Extract and save',
    hint:split?'Each comma starts a separate PDF. For example, 1-3, 4-6 creates two files. '+
      (large||window.proPdfDesktop?'Choose a new filename for the first file. Other files are numbered in the same folder.':'Multiple files download as one ZIP.'):
      'Enter a page or a list such as 3, 1-2. Selected pages are saved in that order in one new PDF.',
    validate:value=>{try{pageGroups(value,total,split);return '';}catch(e){return (e as Error).message;}}
  });
  return answer===null?null:pageGroups(answer,total,split);
}
