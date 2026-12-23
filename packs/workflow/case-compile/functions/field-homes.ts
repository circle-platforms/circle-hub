import TABLE from '../tables/field-homes.json' with {type:'json'};
import {isRecord} from './text.ts';
import {PLAN_DATA,listedEnglish} from './refusal-form.ts';

export interface Counterpart {field:string;declared_at:string;instead:string;says:string}
export const counterparts=():readonly Counterpart[]=>TABLE.counterparts;

const DEPTH=32;
const ANY_INDEX='<n>',ANY_KEY='<key>';

/** The places of every field name, as pointers from `root`: into the file of a plan as it is sent, or from the root of the schema itself. */
export function fieldHomes(schema:unknown,root='/slots'):ReadonlyMap<string,readonly string[]>{
 const homes=new Map<string,string[]>();
 const add=(name:string,pointer:string):void=>{const list=homes.get(name)??[];if(!list.includes(pointer))list.push(pointer);homes.set(name,list);};
 const visit=(node:unknown,at:string,depth:number):void=>{
  if(!isRecord(node)||depth>DEPTH)return;
  if(isRecord(node.properties))for(const [name,child] of Object.entries(node.properties)){add(name,`${at}/${name}`);visit(child,`${at}/${name}`,depth+1);}
  if(Array.isArray(node.anyOf))for(const branch of node.anyOf)visit(branch,at,depth+1);
  if(isRecord(node.items))visit(node.items,`${at}/${node.maxItems===1?'0':ANY_INDEX}`,depth+1);
  if(isRecord(node.additionalProperties))visit(node.additionalProperties,`${at}/${ANY_KEY}`,depth+1);
 };
 visit(schema,root,0);
 return homes;
}

/** What the self-check of a plan adds to a field the schema does not have where it stands. Its reader is the model that writes the plan. */
export interface UnknownFieldNote {
 allowed:string[];
 also:string[];
 next:string;
}

/** data: where the data of the plan stands in the file its writer has, in front of the places the table names. */
export function unknownFieldNote(input:{homes:ReadonlyMap<string,readonly string[]>;keys:readonly string[];allowed:readonly string[];data?:string}):UnknownFieldNote{
 const also:string[]=[],moves:string[]=[];
 for(const key of input.keys){
  const places=input.homes.get(key);
  if(places!==undefined&&places.length)also.push(`The schema has ${key} at ${listedEnglish(places,4)}`);
  const row=TABLE.counterparts.find(entry=>entry.field===key);
  // Where the schema at hand has no such field, only a block has something else in its place: a step of a draft has precondition_locator.
  if(row!==undefined&&(places!==undefined||input.allowed.includes('kind'))){also.push(row.says);moves.push(`write what ${input.keys.length===1?'it':key} says in ${input.data??PLAN_DATA}${row.instead}`);}
  const inner=TABLE.inner.find(entry=>entry.field===key&&input.allowed.includes(entry.in));
  if(inner!==undefined){also.push(inner.says);moves.push(`put ${input.keys.length===1?'it':key} into ${inner.in} of the same block`);}
 }
 const names=input.keys.join(', ');
 const next=moves.length?`remove ${names} here; ${moves.join('; ')}`
  :also.length?`remove ${names}, or write ${input.keys.length===1?'it':'each'} at one of its places above`
  :`remove ${names}, or use one of the allowed fields`;
 return {allowed:[...input.allowed],also,next};
}
