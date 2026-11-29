import type {DeliveryDisposition, Epistemic, RunPhase} from '../../contracts/generated/vocabulary.ts';
import {isUnknownVerdict, summarizeVerdicts, type ValidationResult} from '../../contracts/src/validation.ts';
import type {RunSummary,RunStatistics} from '../ports.ts';
import {isAbandonedResult} from './engine/abandoned.ts';

export function primaryRunResult(detail:RunSummary):RunSummary['latest']{
 if(detail.latest?.result.system_input)return detail.latest;
 return detail.run.requirements.length>0&&detail.run.requirements.every(row=>row.accepted_producer==='fact')?detail.production:detail.latest;
}
export function runPhase(detail:RunSummary):RunPhase{
 if(detail.management!==undefined)return 'abandoned';
 const primary=primaryRunResult(detail);if(primary===null||primary.result.acceptance!=='accepted')return 'awaiting';
 if(isAbandonedResult(primary.result))return 'abandoned';
 return primary.result.partitions.quarantined.length?'held':'completed';
}
export function runDisposition(detail:RunSummary):DeliveryDisposition|undefined{
 const primary=primaryRunResult(detail);if(primary===null||primary.result.acceptance!=='accepted')return undefined;
 const parts=primary.result.partitions;
 if(parts.quarantined.length)return 'quarantined';
 if(parts.pending.length)return 'pending';
 if(parts.rejected.length)return 'rejected';
 return 'accepted';
}
export function runPendingCount(detail:RunSummary):number{
 const primary=primaryRunResult(detail);if(primary===null||primary.result.acceptance!=='accepted')return 0;
 return primary.result.partitions.accepted.flatMap(item=>item.requirements).filter(row=>row.status==='pending'||row.layers.some(layer=>isUnknownVerdict(layer)||layer.confirmed===false)).length;
}
export function runStatistics(detail:RunSummary):RunStatistics{
 const phase=runPhase(detail),disposition=runDisposition(detail),pending=runPendingCount(detail);
 const primary=primaryRunResult(detail);
 if(primary===null||primary.result.acceptance!=='accepted'){
  return {phase,...(disposition?{disposition}:{}),summary:summarizeVerdicts([]),pending,checks:[],blockers:[]};
 }
 const checks=new Map<string,RunStatistics['checks'][number]>();
 const entries:Array<{verdict:ValidationResult['partitions']['accepted'][number]['requirements'][number]['layers'][number]['verdict'];epistemic?:Epistemic}>=[];
 for(const item of Object.values(primary.result.partitions).flat())for(const requirement of item.requirements)for(const row of requirement.layers){
  entries.push({verdict:row.verdict,...(row.confirmed===false?{epistemic:'model_judgment' as const}:row.verdict==='pass'||row.verdict==='fail'?{epistemic:'verified' as const}:{})});
  const key=row.layer+':'+row.verdict,held=checks.get(key);if(held)held.count++;else checks.set(key,{layer:row.layer,verdict:row.verdict,unknown:isUnknownVerdict(row),count:1});
 }
 const parts=primary.result.partitions,blockers=new Map<string,RunStatistics['blockers'][number]>();
 for(const row of [...parts.rejected,...parts.pending,...parts.quarantined]){
  const value='code'in row?{code:row.code}:'reason'in row?{reason:row.reason}:null;if(!value)continue;
  const key=JSON.stringify(value),held=blockers.get(key);if(held)held.count++;else blockers.set(key,{...value,count:1});
 }
 return {phase,...(disposition?{disposition}:{}),summary:summarizeVerdicts(entries),pending,checks:[...checks.values()],blockers:[...blockers.values()]};
}
/**
 * What a result comes to when it is the one that counts for its run: the statistics of a run whose current result it is,
 * with no production result and no management disposition. A function of the result alone, so it can be worked out once,
 * where the result is stored (its summary record, W08 R[6]).
 */
export function resultStatistics(result:ValidationResult):RunStatistics{
 return runStatistics({run:{requirements:[]},latest:{record:'',result},production:null} as unknown as RunSummary);
}
/**
 * The statistics of a run from those of its counting result (primaryRunResult): what runStatistics answers for the same
 * run. An abandoned run is abandoned whatever its result; a run with no counting result awaits one.
 */
export function statisticsFor(management:boolean,primary:RunStatistics|null):RunStatistics{
 const base=primary??{phase:'awaiting' as const,summary:summarizeVerdicts([]),pending:0,checks:[],blockers:[]};
 return management?{...base,phase:'abandoned'}:base;
}
