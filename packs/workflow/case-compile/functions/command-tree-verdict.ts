import type {LockedTree} from './generated/skills/command-tools/command-check/catalog-selection.ts';
import type {RunLate} from './late.ts';
import {planBoundary} from './plan-boundary.ts';
import {englishFact,isRecord} from './text.ts';

export const COMMAND_TREE_CHECK='commands_catalog';
// What this check says has two readers. `message`, `why` and `reason` are for the people who read why a case stopped, `english` beside them for the model that writes the plan again.
export interface TreeProblem {pointer:string;message:string;english?:string;verdict?:string;code?:string}
export interface CommandTreeCheck {ran:boolean;why?:string;english?:string;problems:TreeProblem[]}
export type TreeStatus='accepted'|'refused'|'undetermined'|'not_run';
export interface TreeAnswer {status:TreeStatus;reason?:string;english?:string;problems?:TreeProblem[]}

const clip=(text:string,chars:number):string=>[...text].length>chars?[...text].slice(0,chars).join('')+'…':text;

export function commandTreeCheck(input:{run:unknown;item:string;slots:unknown;catalog?:LockedTree;catalogProblem?:{why:string;english:string};objects?:Readonly<Record<string,unknown>>;late?:RunLate|null}):CommandTreeCheck{
 if(!isRecord(input.run))return {ran:false,why:'没有这次运行冻结的 run.json；命令树检查要用它冻结的合约、环境配置和锁定命令树',english:'the run directory has no frozen run.json, which gives this check the contract, the profile and the locked command tree',problems:[]};
 if(input.catalog===undefined)return {ran:false,...(input.catalogProblem??{why:'缺这次运行冻结根的命令树（knowledge/nodes.jsonl）；没有它命令树检查跑不了',english:'the run directory has no command tree of the locked root (knowledge/nodes.jsonl)'}),problems:[]};
 let result:ReturnType<typeof planBoundary>;
 try{result=planBoundary({run:input.run,item:input.item,slots:input.slots,catalog:input.catalog,checks:[COMMAND_TREE_CHECK],reader:'both',...(input.objects!==undefined?{objects:input.objects}:{}),...(input.late!==undefined?{late:input.late}:{})});}
 catch(error){return {ran:false,why:`命令树检查在本地无法运行：${clip(error instanceof Error?error.message:String(error),200)}`,english:`the command tree check failed to run here: ${clip(englishFact(error),200)}`,problems:[]};}
 const row=result.coverage.find(entry=>entry.check===COMMAND_TREE_CHECK);
 const problems:TreeProblem[]=result.problems.map(problem=>({pointer:problem.pointer,message:problem.message,...(problem.english!==undefined?{english:problem.english}:{}),...(problem.verdict!==undefined?{verdict:problem.verdict}:{}),...(problem.code!==undefined?{code:problem.code}:{})}));
 // Why a check did not run, and what is wrong with the structure of a plan, are said in English only (plan-boundary.ts, slot-record.ts).
 if(row===undefined||!row.ran)return {ran:false,why:`命令树检查没有运行${result.structure_ok?'':'：自动化用例的结构还有问题'}`,english:`${row?.why??'the command tree check did not run'}${problems.length?`: ${clip(problems[0]!.english??problems[0]!.message,160)}`:''}`,problems:[]};
 return {ran:true,problems};
}

const within=(pointer:string,scope:string):boolean=>pointer===scope||pointer.startsWith(scope+'/');
const holderOf=(pointer:string):string|null=>/^\/(?:blocks|steps)\/\d+(?=\/|$)/u.exec(pointer)?.[0]??null;
const scopeOf=(pointer:string):string=>pointer.endsWith('/call')?pointer.slice(0,-'/call'.length):pointer;

export function commandTreeAnswer(check:CommandTreeCheck,pointer:string):TreeAnswer{
 if(!check.ran)return {status:'not_run',reason:check.why??'命令树检查未执行',english:check.english??'the command tree check did not run'};
 const scope=scopeOf(pointer),own=check.problems.filter(problem=>within(problem.pointer,scope));
 const refused=own.filter(problem=>problem.verdict==='fail');
 if(refused.length)return {status:'refused',problems:refused.slice(0,3)};
 const unsettled=own.length?own:check.problems.filter(problem=>holderOf(problem.pointer)===null),first=unsettled[0];
 if(first)return {status:'undetermined',reason:`${own.length?'命令树检查在这一步没有得出结论':'命令树检查有不属于任何一步的问题，不能说它与这条命令无关'}：${clip(first.message,160)}`,
  english:`${own.length?'the command tree check came to no result here':'the command tree check has a problem that belongs to no step, so it may concern this command'}: ${clip(first.english??'it gives its reason to people alone',160)}`,problems:unsettled.slice(0,3)};
 return {status:'accepted'};
}
