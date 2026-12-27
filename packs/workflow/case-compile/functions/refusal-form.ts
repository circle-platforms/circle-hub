export const PLAN_DATA='/slots/plan/0/data';

export const LISTED_LIMIT=12;
export const SHOWN_LIMIT=120;

export interface RefusalForm {
 what:string;
 place?:string;
 seen?:string;
 allowed?:readonly string[];
 also?:readonly string[];
 /** Only where there is a next step beyond what is allowed. */
 next?:string;
}

export function listed(values:readonly string[],limit:number=LISTED_LIMIT):string{
 if(!values.length)return '无';
 const shown=values.slice(0,limit).join('、');
 return values.length>limit?`${shown}…（共 ${values.length} 个）`:shown;
}

export function shownValue(value:unknown):string{
 if(value===undefined)return '没有';
 const text=JSON.stringify(value)??String(value);
 return [...text].length>SHOWN_LIMIT?[...text].slice(0,SHOWN_LIMIT-1).join('')+'…':text;
}

export function refusalText(form:RefusalForm):string{
 return [
  form.what,
  ...(form.place!==undefined?[`位置：${form.place}`]:[]),
  ...(form.seen!==undefined?[`看到：${form.seen}`]:[]),
  ...(form.allowed!==undefined?[`允许：${listed(form.allowed)}`]:[]),
  ...(form.also??[]),
  ...(form.next!==undefined?[`下一步：${form.next}`]:[]),
 ].join('；');
}

// The same three for the model that writes the plan. A refusal that people read too is given a form in each language, side by side.
export function listedEnglish(values:readonly string[],limit:number=LISTED_LIMIT):string{
 if(!values.length)return 'none';
 return values.slice(0,limit).join(', ')+(values.length>limit?`... (${values.length} total)`:'');
}

export const shownEnglish=(value:unknown):string=>value===undefined?'nothing':shownValue(value);

export function refusalEnglish(form:RefusalForm):string{
 const facts=[
  ...(form.place!==undefined?[`at ${form.place}`]:[]),
  ...(form.seen!==undefined?[`got ${form.seen}`]:[]),
  ...(form.allowed!==undefined?[`allowed: ${listedEnglish(form.allowed)}`]:[]),
 ];
 return [`${form.what}${facts.length?` (${facts.join('; ')})`:''}`,...(form.also??[]),...(form.next!==undefined?[`Next: ${form.next}`]:[])].map(part=>part.replace(/[.\s]+$/,'')).join('. ');
}
