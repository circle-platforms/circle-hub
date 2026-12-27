import type { z } from 'zod';
import { argumentDigest, isSha256, type Principal } from '../records/api.ts';
import { runById } from '../runs/api.ts';
import type { GetNodesOutput } from '../../contracts/src/tools.ts';
import { RunId } from '../../contracts/src/common.ts';
import type { ServerDeps } from './api.ts';
import { observedCalls } from './inflight-calls.ts';

type Status=NonNullable<z.infer<typeof GetNodesOutput>['call_status']>;
const LOG_WINDOW=500, RETURNED=20;

/** Only the caller's own matching arguments are observed; no arguments or source text are retained here. */
export async function callStatus(deps:ServerDeps,user:Principal,tool:'start_run'|'get_nodes',args:Record<string,unknown>,trace?:string):Promise<Status> {
  const digest=argumentDigest(args).digest;
  let logUnavailable=false;
  const logs=await deps.records.callLog.query(user,{userId:user.id,tool,argsDigest:digest,...(trace===undefined?{}:{traceId:trace}),limit:LOG_WINDOW,newestFirst:true}).catch(()=>{logUnavailable=true;return {items:[],next:null};});
  const matches=logs.items.filter(row=>row.args_digest===digest&&(trace===undefined||row.trace_id===trace));
  const recoveries=new Map<string,Promise<{run:string;runRecord?:string;resultRecord?:string;productionMissing:boolean}|null>>();
  let recoveryUnavailable=false,productionMissing=false;
  const recover=(id:string)=>{
    let pending=recoveries.get(id);
    if(!pending){pending=(async()=>{
      const detail=await deps.runs.getRun(user,id);if(!detail)return null;
      const stored=await runById(deps.records.store,id);
      const validResult=detail.production&&isSha256(detail.production.record);
      return {run:id,productionMissing:Array.isArray(detail.run.requirements)&&detail.run.requirements.every(row=>row.accepted_producer==='fact')&&!validResult,...(stored&&isSha256(stored.digest)?{runRecord:`rec:${stored.digest}`} : {}),...(validResult?{resultRecord:`rec:${detail.production!.record}`} : {})};
    })().catch(()=>{recoveryUnavailable=true;return null;});recoveries.set(id,pending);}
    return pending;
  };
  const completed=await Promise.all(matches.slice(0,RETURNED).map(async row=>{
    let run:string|null=null,runRecord:string|undefined,resultRecord:string|undefined;
    if(tool==='start_run'&&row.call_result==='ok'&&row.run&&RunId.safeParse(row.run).success){
      const found=await recover(row.run);
      if(found){run=found.run;runRecord=found.runRecord;resultRecord=found.resultRecord;productionMissing ||= found.productionMissing;}
    }
    return {trace:row.trace_id,at:row.at,call_result:row.call_result,error_code:row.error_code,duration_ms:row.duration_ms,run,...(runRecord?{run_record:runRecord}:{}),...(resultRecord?{result_record:resultRecord}:{})};
  }));
  // Capture after the log read: a call finishing between snapshots can be temporarily unknown, never falsely finished.
  const running=observedCalls(deps,user.id,tool,args).filter(row=>trace===undefined||row.trace===trace),active=running.slice(0,RETURNED);
  const truncated=logs.next!==null||matches.length>RETURNED||running.length>RETURNED;
  const newest=completed[0];
  let missing:string|undefined,next_action:string;
  if(running.length){missing='A call that is running has no result yet';next_action='Ask again later with the same call_query, and do not repeat the call itself. The finished ones are calls of their own';}
  else if(logUnavailable){missing='The call log cannot be read, so it is not known whether the call has finished';next_action='An administrator restores the call log. Then ask again with the same arguments. This does not mean that the call failed: do not send it again';}
  else if(!newest){missing=logs.next?'The log has more than 500 calls with these arguments, and the older ones were not searched':'No such call is running here, and the log has none that finished. It may not have arrived yet, it may run in another process, or its line is missing';next_action=logs.next?'An administrator searches the older calls. This does not mean that the call failed':'Ask again later with the same call_query. If nothing is found then, an administrator checks the call log. This does not mean that the call failed: do not send it again';}
  else if(tool==='get_nodes'&&newest.call_result==='ok'){missing='The read has finished, and the text of its answer was not kept';next_action='Read the same reference or path again if you still need it';}
  else if(tool==='start_run'&&newest.run_record){next_action=`If the trace is that of your call, read ${newest.run_record}${newest.result_record?` and ${newest.result_record}`:''} with get_nodes. The run exists: do not start it again`;}
  else {missing=newest.call_result==='ok'?'The record of its run cannot be read now':'The call failed, and the log keeps its code only, not its words';next_action='An administrator looks up the reason by the trace. A call without a run record was still made';}
  if((running.length+completed.length>0 && trace===undefined)||running.length+completed.length>1){
    missing=[missing,'Several calls had these arguments, and the arguments alone do not tell which one is yours'].filter(Boolean).join('. ');
    next_action='Ask with the trace of your call. '+next_action;
  }
  if(logUnavailable&&running.length){missing=[missing,'The call log cannot be read'].filter(Boolean).join('. ');next_action='An administrator restores the call log. '+next_action;}
  if(recoveryUnavailable){missing=[missing,'The record of the run could not be read'].filter(Boolean).join('. ');next_action='An administrator restores the read of the run records. '+next_action;}
  if(productionMissing){missing=[missing,'The result that the Hub computed for the run cannot be read, or was not stored'].filter(Boolean).join('. ');next_action='An administrator checks that result record. '+next_action;}
  if(truncated){missing=[missing,'Not all calls with these arguments are listed: the newest 500 of the log were searched and 20 are shown'].filter(Boolean).join('. ');}
  return {tool,active_total:running.length,active,completed,truncated,...(missing?{missing}:{}),next_action};
}
