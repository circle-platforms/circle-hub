// The English half of a refusal: refusal-form.ts builds the sentence for the people who read the Hub, this one the sentence for the model that writes the plan.
import {LISTED_LIMIT,shownValue,type RefusalForm} from './refusal-form.ts';
export type {Refusal} from './generated/skills/command-tools/command-check/grammar.ts';

export function listedEnglish(values:readonly string[],limit:number=LISTED_LIMIT):string{
 return values.length?values.slice(0,limit).join(', ')+(values.length>limit?`, ... (${values.length} in all)`:''):'none';
}
export const shownEnglish=(value:unknown):string=>value===undefined?'nothing':shownValue(value);
/** What is wrong, with the place, what stands there and what is allowed; then what else is known, then the next step. */
export function refusalEnglish(form:RefusalForm):string{
 const facts=[...(form.place!==undefined?[`at ${form.place}`]:[]),...(form.seen!==undefined?[`got ${form.seen}`]:[]),...(form.allowed!==undefined?[`allowed: ${listedEnglish(form.allowed)}`]:[])];
 return [`${form.what}${facts.length?` (${facts.join('; ')})`:''}`,...(form.also??[]),`Next: ${form.next}`].join('. ');
}
