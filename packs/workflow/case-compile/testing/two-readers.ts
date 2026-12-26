// A refusal of a check that the Hub and the self-check share has a text for each of its readers: Chinese for the people on the Hub, English for the
// model that writes the plan.
import assert from 'node:assert/strict';
import {isRecord,type Outcome} from '../functions/text.ts';

export interface Refusal {pointer:string;message:string;english?:unknown}
/** The refusals of some outcomes as problemsOf reads them: the gaps of an outcome that has any, else the outcome itself. */
export const refusalsOf=(outcomes:readonly Outcome[]):Refusal[]=>outcomes.filter(outcome=>outcome.verdict!=='pass').flatMap(outcome=>{
 const data=isRecord(outcome.data)?outcome.data:{},gaps=Array.isArray(data.problems)?data.problems.filter(isRecord):[];
 return gaps.length?gaps.map(gap=>({pointer:String(gap.pointer),message:String(gap.message),english:gap.english})):[{pointer:outcome.pointer??'',message:outcome.statement,english:data.english}];
});

/** Outside the words it quotes, the English of a refusal has no Chinese and calls no step or block by a number: the program puts steps of its own into a plan. */
export function assertEnglish(text:unknown):asserts text is string{
 assert.equal(typeof text,'string');
 const own=String(text).replace(/"(?:[^"\\]|\\.)*"/g,'""');
 assert.doesNotMatch(own,/[\u3000-\u9fff\uff00-\uffef]/,String(text));
 assert.doesNotMatch(own,/\b(?:steps?|blocks?) \d/,String(text));
}

/** The English text of the refusal with these Chinese words, checked; `parts` are facts that both texts give. */
export function bothTexts(refusals:readonly Refusal[],chinese:string,...parts:string[]):string{
 const found=refusals.find(refusal=>refusal.message.includes(chinese));
 assert.ok(found,`no refusal says ${chinese}: ${JSON.stringify(refusals.map(refusal=>refusal.message))}`);
 assertEnglish(found.english);
 for(const part of parts){assert.ok(found.english.includes(part),`${part} is not in: ${found.english}`);assert.ok(found.message.includes(part),`${part} is not in: ${found.message}`);}
 return found.english;
}
