import CHECKS from '../checks.json' with {type:'json'};
import REQUIREMENTS from '../requirements.json' with {type:'json'};
import * as checkModule from './checks.ts';
import * as subjectModule from './subject.ts';
import {slotRecordProblems} from './slot-record.ts';
import {selectedCatalog,type LockedTree,type SelectedCatalog} from './generated/skills/command-tools/command-check/catalog-selection.ts';
import {englishFact,isRecord,type Outcome} from './text.ts';
import {overlayOf,type RunLate} from './late.ts';
import {PLAN_DATA,listedEnglish,shownValue} from './refusal-form.ts';
import {frozenQuoteView,quoteVerdicts} from './quote-sources.ts';
import type {QuotePlaces} from './subject.ts';
import type {Verdict} from '../../../../contracts/generated/vocabulary.ts';

const MODULES:Record<string,Record<string,unknown>>={'functions/checks.ts':checkModule,'functions/subject.ts':subjectModule};
const LOCAL_INTERPRETER='quote@1';
const PLACES_OF:Record<string,string>={quoteSubject:'quotePlaces'};
/** The largest object that a function of the pack may make for a check at the Hub (outputBytes in hub/rules/sandbox/sandbox.ts). No check of a plan with a larger one is decided there. */
const MAX_SUBJECT_BYTES=8*1024*1024;
export const LATER_STAGE:Readonly<Record<string,string>>={
 scenario_fidelity:'Scenario fidelity audit runs after plan authoring via the pipeline and writes data.fidelity; submit-plans re-verifies with fidelityProblems before submission',
};
export interface HubCheckCoverage {
 check:string;requirements:string[];ran:boolean;
 why?:string;problems?:number;
 unread?:Array<{pointer:string;reference:string;why:string}>;
 /** What the reason `why` lists: a reader who counts by the file of the plan is told it in the places of that file. */
 refused?:ReadonlyArray<{pointer:string;code:string}>;
}
export interface BoundaryProblem { code?:string;pointer:string;message:string;english?:string;verdict?:Extract<Verdict,'fail'|'inconc'>;[key:string]:unknown }
/** absent_only: the assertions of an observation that is checked for nothing but a text that is not there. They are taken, and said. */
export interface BoundaryResult { structure_ok:boolean;problems:BoundaryProblem[];coverage:HubCheckCoverage[];absent_only:string[] }

function selectionOf(check:typeof CHECKS.checks[number]):((input:unknown)=>unknown)|undefined{
 const select=(check as {catalog_select?:{module:string;export:string}}).catalog_select;
 return select===undefined?undefined:MODULES[select.module]?.[select.export] as ((input:unknown)=>unknown)|undefined;
}
const requirementsOf=(check:string):string[]=>REQUIREMENTS.requirements.filter(row=>(row.checks as string[]).includes(check)).map(row=>row.key);
export function notRunReason(check:typeof CHECKS.checks[number]):string|null{
 if(LATER_STAGE[check.id]!==undefined)return LATER_STAGE[check.id];
 if(check.applies!=='item')return 'This check applies to the whole run, not a single plan';
 const fn=(check as {function?:{module:string;export?:string}}).function,subject=(check as {subject?:{module:string;export:string}}).subject;
 if('interpreter' in check&&check.interpreter!==undefined){
  if(check.interpreter!==LOCAL_INTERPRETER)return `Core interpreter ${String(check.interpreter)} runs only on Hub and is unavailable locally`;
  const places=subject===undefined?undefined:PLACES_OF[subject.export];
  if(subject===undefined||places===undefined||MODULES[subject.module]?.[subject.export]===undefined||MODULES[subject.module]?.[places]===undefined)return `Local runner has no subject builder loaded for ${check.interpreter}`;
  if('catalog' in check&&selectionOf(check)===undefined)return 'This check reads the command catalog without a catalog selector; Hub reads the full catalog and local checks do not replay it';
  return null;
 }
 if(fn===undefined||subject===undefined)return 'This check declares no pack function or subject builder';
 if(subject.export==='workbookSubject')return 'This check verifies the uploaded workbook, which does not exist at the plan stage';
 if(MODULES[fn.module]?.[fn.export??'default']===undefined||MODULES[subject.module]?.[subject.export]===undefined)return `Local runner has not loaded ${fn.module} (${fn.export??'default'})`;
 if('catalog' in check&&selectionOf(check)===undefined)return 'This check reads the command catalog without a catalog selector; Hub reads the full catalog and local checks do not replay it';
 return null;
}
const stripData=(pointer:string):string=>pointer==='/data'?'':pointer.startsWith('/data/')?pointer.slice('/data'.length):pointer;
const canonical=(value:unknown):string=>JSON.stringify(value,(_key,inner)=>isRecord(inner)?Object.fromEntries(Object.entries(inner).sort(([a],[b])=>a<b?-1:a>b?1:0)):inner);

export function frozenRunProblem(run:unknown,item:string|null):BoundaryProblem{
 if(!isRecord(run))return {pointer:'/run',message:'--run did not resolve to a frozen run (at --run; got non-object JSON). Next: point --run to the downloaded plan-authoring run directory containing run.json, not a plan or verdict file; re-download instead of hand-editing.'};
 const groups=Array.isArray(run.groups)?run.groups.filter(isRecord):[],cases=groups.filter(group=>group.kind==='case-compile');
 const named=`run ${String(run.run)} (${String(run.pack)})`;
 if(cases.length!==1)return {pointer:'/run',message:`Frozen run lacks a unique case-compile group (at --run; got ${named} with ${cases.length} case-compile group(s), groups: ${groups.length?listedEnglish(groups.map(group=>String(group.kind))):'none'}; allowed: exactly 1 group with kind "case-compile"). Next: point --run to the downloaded plan-authoring run directory, not a recomposition or other run.`};
 const rows=Array.isArray(run.items)?run.items.filter(isRecord):[],ids=rows.map(row=>String(row.id));
 const numbered=item===null?undefined:rows.find(row=>isRecord(row.fields)&&row.fields.autoid===item);
 const next=numbered!==undefined?`set /item to ${shownValue(numbered.id)}: ${shownValue(item)} is its case autoid (fields.autoid), not the item id`:ids.length?'set /item to one of the allowed item ids':'re-download the plan-authoring run and point --run to its directory';
 return {pointer:'/item',message:`Plan item is not in the frozen run (at /item; got ${item===null?'missing':shownValue(item)}; allowed: ${listedEnglish(ids.map(shownValue))}). ${named} has ${ids.length} item(s) in run.json items[].id (matching items/<n>.json id). Next: ${next}.`};
}

export function frozenContext(run:Record<string,unknown>,late?:RunLate|null):Record<string,unknown>{
 const lateInputs=late?late.late.inputs:Array.isArray(run.late_inputs)?run.late_inputs.filter(isRecord).map(row=>({slot:row.slot,run:row.run})):undefined;
 const names=(Array.isArray(run.target_basis)?run.target_basis:[]).flatMap(claim=>isRecord(claim)&&isRecord(claim.statement)&&isRecord(claim.statement.data)&&claim.statement.data.field==='product'&&Array.isArray(claim.statement.data.names)?claim.statement.data.names:[]);
 return {run:run.run,predecessor:run.predecessor??null,...(run.product_pack_digest?{product_pack_digest:run.product_pack_digest}:{}),...(run.skills!==undefined?{skills:run.skills}:{}),...(run.command_policy?{command_policy:run.command_policy}:{}),...(run.feeding_offset?{feeding_offset:run.feeding_offset}:{}),product:run.product??null,names,line:run.version??null,build:run.build??null,root:run.root??null,parameters:run.parameters??{},groups:Array.isArray(run.groups)?run.groups:[],...(lateInputs!==undefined?{late_inputs:lateInputs}:{})};
}
export function checkInput(run:Record<string,unknown>,item:Record<string,unknown>,slots:unknown,catalog?:{entries:unknown[];complete:boolean;missing?:string},late?:RunLate|null,objects?:Readonly<Record<string,unknown>>):Record<string,unknown>{
 const overlay=typeof item.id==='string'?overlayOf(late,item.id):undefined;
 return {applies:'item',item:{id:item.id,label:item.label,location:item.location,fields:item.fields,...(overlay!==undefined?{late:overlay}:{})},slots,evidence:[],context:frozenContext(run,late),...(objects!==undefined?{objects}:{}),...(catalog!==undefined?{catalog:catalog.entries,catalog_complete:catalog.complete,...(catalog.missing!==undefined?{catalog_missing:catalog.missing}:{})}:{})};
}
export type Reader='model'|'both';
/**
 * A refusal of a shared check has two readers. The Hub keeps and shows its Chinese words; the model that writes the plan gets the English ones, which stand beside
 * them where the refusal is made: `english` of a gap, `data.english` of an outcome. The command gate of the pipeline (command-tree-verdict.ts) says a refusal to
 * people and to the writer, so it asks for both: `message` in the words of the Hub, and `english` beside it.
 */
export function refusalsFor(reader:Reader,outcome:Outcome):BoundaryProblem[]{
 // The words for people are never given to the model in the place of its own (the owner, 2026-12-24). Some refusals are said in English only, those of the quotes for one; a check that has Chinese words alone is named by its code and its place.
 const code=outcome.code??outcome.reason,told=(given:unknown,chinese:unknown,pointer:unknown):{message:string;english?:string}=>{
  const text=String(chinese??''),english=typeof given==='string'&&given!==''?given:text!==''&&!/[\u3400-\u9fff]/.test(text)?text:`refused${code===undefined?'':` by ${code}`}${pointer?` at ${String(pointer)}`:''}; this check gives its reason to people alone`;
  return reader==='model'?{message:english}:{message:String(chinese??''),english};
 };
 const gaps=isRecord(outcome.data)&&Array.isArray(outcome.data.problems)?outcome.data.problems.filter(isRecord):[];
 if(gaps.length)return gaps.map(({english,...gap})=>({...gap,...(code!==undefined?{code}:{}),pointer:String(gap.pointer??''),...told(english,gap.message,gap.pointer)}) as BoundaryProblem);
 return [{...(code!==undefined?{code}:{}),pointer:stripData(outcome.pointer??''),...told(isRecord(outcome.data)?outcome.data.english:undefined,outcome.statement,stripData(outcome.pointer??'')),verdict:outcome.verdict as Extract<Verdict,'fail'|'inconc'>}];
}
export const problemsOf=(outcome:Outcome):BoundaryProblem[]=>refusalsFor('model',outcome);

/** Why the quotes were not checked: the places the shape of the plan was refused at, each once. */
export const refusedShape=(rows:ReadonlyArray<{pointer:string;code:string}>):string=>`contract_shape rejected this plan (${listedEnglish([...new Set(rows.map(row=>`${row.pointer||'the plan'} (${row.code})`))],3)}); Hub skips quote checks until prerequisites pass`;
function quoteCheck(found:QuotePlaces,run:Record<string,unknown>,tree:LockedTree|undefined,objects?:Readonly<Record<string,unknown>>):{rows:BoundaryProblem[];coverage:Pick<HubCheckCoverage,'ran'|'why'|'problems'|'unread'|'refused'>}{
 if(found.kind==='blocked')return {rows:[],coverage:{ran:false,why:refusedShape(found.blocked),refused:found.blocked}};
 if(found.kind==='gap')return {rows:[],coverage:{ran:false,why:'contract_shape could not decide on this plan (its problem says what is missing); Hub skips quote checks until it can'}};
 if(found.kind==='unreadable')return {rows:[],coverage:{ran:false,why:'Plan slots, frozen contract, or inventory unreadable; fix structure or re-download the run'}};
 const done=quoteVerdicts(found.item,found.places,frozenQuoteView(run,tree,objects));
 const rows=done.outcomes.filter(outcome=>outcome.verdict!=='pass').flatMap(problemsOf);
 const unread=done.unread.map(row=>({pointer:row.frozen===true?`frozen item ${row.place}`:`${PLAN_DATA}${row.place}`,reference:row.reference,why:row.why}));
 const reasons=listedEnglish([...new Set(unread.map(row=>row.why))],3);
 const decided=found.places.length-unread.length;
 return {rows,coverage:{ran:decided>0||found.places.length===0,problems:rows.length,...(unread.length?{why:`${unread.length} quote(s) unreadable locally (${reasons}); deferred to Hub submission receipt`,unread}:{})}};
}

export function planBoundary(input:{run:Record<string,unknown>;item:string;slots:unknown;catalog?:LockedTree;checks?:readonly string[];late?:RunLate|null;objects?:Readonly<Record<string,unknown>>;reader?:Reader}):BoundaryResult{
 const coverage:HubCheckCoverage[]=[],problems:BoundaryProblem[]=[],seen=new Set<string>(),absent=new Set<string>();
 const add=(row:BoundaryProblem):void=>{const key=canonical(row);if(!seen.has(key)){seen.add(key);problems.push(row);}};
 const frozen=isRecord(input.run.slots)?input.run.slots.schema:undefined;
 const structure=slotRecordProblems(frozen,input.slots);
 for(const row of structure)add({code:'SUBMISSION_SCHEMA_VIOLATION',pointer:row.pointer,message:row.message});
 const item=(Array.isArray(input.run.items)?input.run.items:[]).find(row=>isRecord(row)&&row.id===input.item);
 const selections=new Map<string,SelectedCatalog>();
 const catalogOf=(check:typeof CHECKS.checks[number],raw:Record<string,unknown>,tree:LockedTree)=>{
  const key=JSON.stringify([(check as {catalog?:string}).catalog,(check as {catalog_select?:unknown}).catalog_select]);
  let selected=selections.get(key);
  if(selected===undefined){selected=selectedCatalog(tree,selectionOf(check)!(raw));selections.set(key,selected);}
  return 'entries' in selected?{entries:selected.entries,complete:tree.complete}:{entries:[],complete:false,missing:selected.missing};
 };
 for(const check of CHECKS.checks){
  if(input.checks!==undefined&&!input.checks.includes(check.id))continue;
  const why=notRunReason(check),requirements=requirementsOf(check.id);
  if(why!==null){coverage.push({check:check.id,requirements,ran:false,why});continue;}
  if(structure.length){coverage.push({check:check.id,requirements,ran:false,why:'Hub skips item checks while slot-record structure has errors; fix structure first'});continue;}
  if(!isRecord(item)){coverage.push({check:check.id,requirements,ran:false,why:'Item is not present in the frozen run'});continue;}
  const fn=(check as unknown as {function:{module:string;export?:string}}).function,subject=(check as unknown as {subject:{module:string;export:string}}).subject;
  if('interpreter' in check){
   try{
    const bare=checkInput(input.run,item,input.slots,undefined,input.late,input.objects);
    const raw='catalog' in check&&input.catalog!==undefined?checkInput(input.run,item,input.slots,catalogOf(check,bare,input.catalog),input.late,input.objects):bare;
    const found=(MODULES[subject.module][PLACES_OF[subject.export]!] as (value:unknown)=>QuotePlaces)(raw);
    const done=quoteCheck(found,input.run,input.catalog,input.objects);
    for(const row of done.rows)add(row);
    coverage.push({check:check.id,requirements,...done.coverage});
   }catch(error){
    add({code:'check_error',pointer:'',message:`Check ${check.id} failed to run locally: ${englishFact(error)}`,verdict:'inconc'});
    coverage.push({check:check.id,requirements,ran:false,why:'Local execution error'});
   }
   continue;
  }
  let outcomes:Outcome[];
  try{
   const bare=checkInput(input.run,item,input.slots,undefined,input.late,input.objects);
   const raw='catalog' in check&&input.catalog!==undefined?checkInput(input.run,item,input.slots,catalogOf(check,bare,input.catalog),input.late,input.objects):bare;
   const built=(MODULES[subject.module][subject.export] as (value:unknown)=>unknown)(raw);
   if(Buffer.byteLength(JSON.stringify(built))>MAX_SUBJECT_BYTES){
    add({code:'check_error',pointer:'',message:`The plan has ${Buffer.byteLength(JSON.stringify(input.slots))} bytes as it is sent. With its case that is more than the ${MAX_SUBJECT_BYTES} that the Hub takes for a check, and none of its checks would be decided. A locator without line_range and span quotes the whole text of its source`,verdict:'inconc'});
    coverage.push({check:check.id,requirements,ran:false,why:'The object of this check is larger than the Hub takes'});continue;
   }
   outcomes=(MODULES[fn.module][fn.export??'default'] as (value:unknown)=>Outcome[])({check:check.id,subject:built,context:{run:input.run.run,requirement:requirements[0],pack:'case-compile',sets:{}},sources:{},unread_sources:[],...(input.objects!==undefined?{objects:input.objects}:{})});
  }catch(error){
   add({code:'check_error',pointer:'',message:`Check ${check.id} failed to run locally: ${englishFact(error)}`,verdict:'inconc'});
   coverage.push({check:check.id,requirements,ran:false,why:'Local execution error'});continue;
  }
  for(const {data} of outcomes)if(isRecord(data)&&Array.isArray(data.absent_only))for(const pointer of data.absent_only)absent.add(stripData(String(pointer)));
  const rows=outcomes.filter(outcome=>outcome.verdict!=='pass').flatMap(outcome=>refusalsFor(input.reader??'model',outcome));
  for(const row of rows)add(row);
  coverage.push({check:check.id,requirements,ran:true,problems:rows.length});
 }
 return {structure_ok:structure.length===0,problems,coverage,absent_only:[...absent]};
}
