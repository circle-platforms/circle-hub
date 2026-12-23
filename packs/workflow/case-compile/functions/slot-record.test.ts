import assert from 'node:assert/strict';
import {test} from 'node:test';
import {slotProblems} from '../../../../hub/runs/engine/slots.ts';
import {slotWorkflow,frozenSlots} from '../testing/frozen-run.ts';
import {assertEnglish} from '../testing/english.ts';
import {slotRecordProblems} from './slot-record.ts';
import {goodData,QUOTE} from './test-support.ts';

type Slots=Record<string,unknown>;
const claim=(mutate:(value:Record<string,any>)=>void=()=>{}):Record<string,any>=>{const value:Record<string,any>={text:'合成计划槽位',quotes:[{...QUOTE}],data:goodData()};mutate(value);return value;};
const FIXTURES:Array<{label:string;slots:()=>Slots;says:string[]}>=[
 {label:'an accepted record',slots:()=>({plan:[claim()]}),says:[]},
 {label:'a claim without its text',slots:()=>({plan:[claim(value=>{delete value.text;})]}),says:['missing','a string']},
 {label:'a field the claim does not have',slots:()=>({plan:[{...claim(),extra:1}]}),says:['unknown field extra','allowed: text']},
 {label:'a text that is a number',slots:()=>({plan:[claim(value=>{value.text=7;})]}),says:['a string','got a number']},
 {label:'a quotation without its text',slots:()=>({plan:[claim(value=>{value.quotes=[{reference:QUOTE.reference}];})]}),says:['missing']},
 {label:'a data field that is missing',slots:()=>({plan:[claim(value=>{delete value.data.bucket;})]}),says:['missing']},
 {label:'no statement',slots:()=>({plan:[]}),says:['at least 1 statement','plan','got 0']},
 {label:'two statements',slots:()=>({plan:[claim(),claim()]}),says:['at most 1 statement','got 2']},
 {label:'a slot the pack does not declare',slots:()=>({plan:[claim()],other:[]}),says:['other','allowed: plan']},
 {label:'a record without the declared slot',slots:()=>({}),says:['plan is missing','[]']},
 {label:'a slot that is no list',slots:()=>({plan:claim()}),says:['a list','got an object']},
 {label:'an empty text',slots:()=>({plan:[claim(value=>{value.text='';})]}),says:['at least 1 character','got 0']},
 {label:'a data that is no object',slots:()=>({plan:[claim(value=>{value.data='x';})]}),says:['an object','got a string']},
 {label:'a reference that is no reference',slots:()=>({plan:[claim(value=>{value.quotes=[{reference:'bogus',text:'x'}];})]}),says:['"bogus"']},
 {label:'a statement that is no object',slots:()=>({plan:['x']}),says:['an object','got a string']},
 {label:'steps that are no list',slots:()=>({plan:[claim(value=>{value.data.steps='x';})]}),says:['an array','got a string']},
 {label:'a code the pack does not declare',slots:()=>({plan:[claim(value=>{value.code='x';})]}),says:['unknown field code']},
];

// Only the self-check of a plan calls this rule, so it speaks English to the writer. The Hub core says the same of a submission, in Chinese and at the same place.
test('the offline slot-record rule refuses what the Hub core refuses, at the same pointer, and says in English what was expected and what is there',()=>{
 const workflow=slotWorkflow(),schema=frozenSlots().schema;
 for(const {label,slots,says} of FIXTURES){
  const value=slots(),hub=slotProblems(workflow,[{id:'i1'} as never],{run:'run_x',model:'m',items:[{item:'i1',handling:'handled',slots:value}]} as never),local=slotRecordProblems(schema,value);
  assert.deepEqual(local.map(row=>row.pointer).sort(),hub.map(problem=>(problem.path??'').replace('/items/0','')).sort(),label);
  for(const row of local){assertEnglish(row.message,label);for(const word of says)assert.ok(row.message.includes(word),`${label}: ${word} in ${row.message}`);}
 }
});

test('what the frozen schemas of today do not have is said in English too: other types and bounds, and what this check cannot read',()=>{
 const of=(field:Record<string,unknown>,value:unknown)=>slotRecordProblems({type:'object',properties:{plan:{type:'array',items:{type:'object',properties:{text:field},required:['text']}}}},{plan:[{text:value}]}).map(row=>row.message);
 const cases:Array<[Record<string,unknown>,unknown,string[]]>=[
  [{type:'integer',minimum:1},1.5,['a whole number from 1','got 1.5']],[{type:'integer',minimum:1},0,['from 1','got 0']],[{type:'number',maximum:5},6,['up to 5','got 6']],[{type:'number'},'x',['a number','got a string']],
  [{type:'boolean'},'x',['true or false','got a string']],[{type:'null'},1,['null','got a number']],[{const:'a'},'b',['"a"','got "b"']],[{type:'array',minItems:2},[1],['at least 2 items','got 1']],[{type:'array',items:{type:'string'},maxItems:1},['a','b'],['at most 1 item','got 2']],
  [{type:'array',items:{type:'string'}},'x',['an array of strings']],[{type:'string',maxLength:2},'abc',['at most 2 characters','got 3']],[{type:'string',pattern:'^a$',description:'the letter a'},'b',['"b"','the letter a']],
  [{type:'object',additionalProperties:{type:'string'}},{x:1},['a string','got a number']],[{type:'odd'},1,['"odd"','the Hub']],[{type:'string',pattern:'('},'x',['pattern','the Hub']],[{type:'string',format:'ipv4'},'x',['format','run.json']],
 ];
 for(const [field,value,says] of cases){const said=of(field,value);assert.equal(said.length,1,JSON.stringify([field,said]));assertEnglish(said[0],JSON.stringify(field));for(const word of says)assert.ok(said[0]!.includes(word),`${word} in ${said[0]}`);}
 for(const [schema,slots] of [[undefined,{plan:[]}],[frozenSlots().schema,'x']] as const){const said=slotRecordProblems(schema,slots);assert.deepEqual(said.map(row=>row.pointer),['/slots']);assertEnglish(said[0]!.message);}
});

test('a block whose kind is no declared kind is named at its kind, where the Hub can only name the block',()=>{
 const schema=frozenSlots().schema,value={plan:[claim(entry=>{entry.data.blocks=[{id:'a',kind:'NOPE'}];})]};
 const problems=slotRecordProblems(schema,value);assert.equal(problems.length>=1,true);
 const kind=problems.find(row=>row.pointer==='/slots/plan/0/data/blocks/0/kind')!;assert.ok(kind,JSON.stringify(problems));assert.ok(kind.message.includes('"CONFIG"')&&kind.message.includes('"NOPE"'),kind.message);
});

test('a value that is none of the allowed ones is named beside them, not by its type',()=>{
 const schema=frozenSlots().schema,data=(change:(value:Record<string,any>)=>void):string[]=>slotRecordProblems(schema,{plan:[claim(entry=>change(entry.data))]}).map(row=>row.message);
 const op=data(value=>{value.expects[0].op='contains';});
 assert.deepEqual(op,['expected "not_found" | "equals" | "found_times" | "number_before" | "number_after", got "contains"']);
 const long=data(value=>{value.expects[0].op='x'.repeat(5000);});assert.ok(long[0]!.length<400,'a long value is cut');
 const list=data(value=>{value.expects[0].op=['equals'];});assert.ok(list[0]!.endsWith('got an array'),list[0]);
});

test('the claim shell and the data are reported together, where the Hub names the shell first and the data in the next round',()=>{
 const schema=frozenSlots().schema,value={plan:[claim(entry=>{delete entry.text;delete entry.data.bucket;})]};
 assert.deepEqual(slotRecordProblems(schema,value).map(row=>row.pointer).sort(),['/slots/plan/0/data/bucket','/slots/plan/0/text']);
 const workflow=slotWorkflow(),hub=slotProblems(workflow,[{id:'i1'} as never],{run:'run_x',model:'m',items:[{item:'i1',handling:'handled',slots:value}]} as never);
 assert.deepEqual(hub.map(problem=>problem.path).sort(),['/items/0/slots/plan/0/text'],'the Hub stops at the claim shell');
});

const evidence={type:'object',properties:{plan:{type:'array',minItems:1,items:{type:'object',additionalProperties:false,required:['text'],properties:{text:{type:'string',minLength:1},grounds:{type:'array',items:{type:'string'}},quotes:{type:'array',items:{type:'string'}}},anyOf:[{required:['grounds'],properties:{grounds:{minItems:1}}},{required:['quotes'],properties:{quotes:{minItems:1}}}]}}}};
test('alternatives apply together with the claim fields they sit beside',()=>{
 assert.deepEqual(slotRecordProblems(evidence,{plan:[{text:'x',quotes:['q']}]}),[]);
 assert.deepEqual(slotRecordProblems(evidence,{plan:[{text:'x',grounds:['g']}]}),[]);
 const none=slotRecordProblems(evidence,{plan:[{text:'x'}]});assert.ok(none.length>=1,'neither grounds nor quotes');
 assert.deepEqual(slotRecordProblems(evidence,{plan:[{text:'x',quotes:['q'],extra:1}]}).map(row=>row.pointer),['/slots/plan/0/extra'],'the claim\'s own fields are still judged');
 assert.deepEqual(slotRecordProblems(evidence,{plan:[{quotes:['q']}]}).map(row=>row.pointer),['/slots/plan/0/text']);
});
