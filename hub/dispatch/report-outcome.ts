// Resolve only the executor-declared complete/list/item/outcome pointers and exact closed scalar map.
import {at,mapped,readDeclaredTime,type ExecutorDefinition} from './definition.ts';
import {releaseDigest} from './release-diagnostics.ts';
import {toolLocalMinute} from '../telemetry/api.ts';
import {labelOf,type Verdict} from '../../contracts/generated/vocabulary.ts';
export interface ReportCheck {
 condition:string;pointer:string;declared_pointer:string;resolved:boolean;present:boolean;
 actual_sha256:string;result_definition_sha256:string;mapped_verdict?:Verdict;
 missing_fact?:string;next_action?:string;
}
export interface RunStop {last:string;closed:boolean|null;unreached:string[]}
export interface DeviceDown {device:string;received:string}
export function parseDeviceDown(value:unknown,received:string):DeviceDown|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const raw=(value as Record<string,unknown>).device_down;
 if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
 const {device}=raw as Record<string,unknown>;
 if(typeof device!=='string'||!device.trim())return null;
 return {device:device.trim(),received};
}
/** Display the executor's reported start separately. Its clock never decides whether an item ran. */
export function withReportedOutageStart(value: unknown, fact: string): string {
 const since = at(value, '/device_down/since');
 return typeof since === 'string' && Number.isFinite(readDeclaredTime(since))
  ? `按执行器自己的时钟（可能不准），失联开始于 ${toolLocalMinute(since)}。${fact}` : fact;
}
const filled=(value:unknown):boolean=>typeof value==='string'&&value.trim()!=='';
function reached(row:unknown,d:ExecutorDefinition):boolean{
 const outcome=at(row,d.result.item_outcome);
 if(outcome!==undefined&&outcome!==null&&(typeof outcome!=='string'||outcome.trim()!==''))return true;
 if(d.result.log&&filled(at(row,d.result.log)))return true;
 const sessions=d.result.sessions?at(row,d.result.sessions):undefined;
 return sessions!==null&&typeof sessions==='object'&&!Array.isArray(sessions)&&Object.values(sessions).some(filled);
}
export function runStop(value:unknown,d:ExecutorDefinition,items:readonly string[]):RunStop|null{
 const rows=at(value,d.result.items);
 if(!Array.isArray(rows)||items.length<2)return null;
 const byId=new Map<unknown,unknown[]>();
 for(const row of rows){const key=at(row,d.result.item_id),same=byId.get(key);if(same)same.push(row);else byId.set(key,[row]);}
 const placed:unknown[]=[];
 for(const id of items){const found=byId.get(id);if(found?.length!==1)return null;placed.push(found[0]);}
 const held=placed.map(row=>reached(row,d)),last=held.lastIndexOf(true);
 if(last<0||last===items.length-1||held.slice(0,last).includes(false))return null;
 const log=d.result.log?at(placed[last],d.result.log):undefined;
 return {last:items[last],closed:d.result.closing_marker&&filled(log)?(log as string).includes(d.result.closing_marker):null,unreached:items.slice(last+1)};
}
// The report is read only after the target said that the job ended, and again for a while where it is not complete (report-read.ts).
const ENDED='执行已结束，报告在补读时限内仍不完整：管理员可再 job resume 一次，读到的仍是同一份就不会再有新内容；按本条已有的日志和会话找出执行没有写完报告的原因，处理后另开一次测试执行，不重新提交这次测试执行';
const RESUME='按该指针对照已保存原件：原件未齐时稍后 job resume；原件已齐时修正执行器 result 相对指针或完全相等映射后 job resume；不重新提交';
function downWords(down:DeviceDown,d:ExecutorDefinition,id:string,foundCount:number):{missing_fact:string;next_action:string}{
 const atTime=toolLocalMinute(down.received);
 const detail=foundCount===0?`结果里缺少条目 ${id} 的记录`:`条目 ${id} 在设备失联前未完成收尾或未给出有效结论`;
 return {
  missing_fact:`Hub 在 ${atTime} 收到设备 ${down.device} 不可用的报告，结果完整字段 ${d.result.complete} 不为 true，${detail}`,
  next_action:`Hub 在 ${atTime} 收到设备 ${down.device} 不可用的报告，已完成的条目照常保留；待设备恢复后只对未完成条目重开测试执行，不要重跑已完成条目`,
 };
}
function stopWords(stop:RunStop,d:ExecutorDefinition,id:string,deviceDown:DeviceDown|null=null):{missing_fact:string;next_action:string}{
 const held=[d.result.log?'日志':null,d.result.sessions?'会话':null,'结果'].filter((word):word is string=>word!==null);
 const lacks=held.length>1?`${held.slice(0,-1).join('、')}和${held.at(-1)}`:held[0];
 const count=stop.unreached.length,shown=stop.unreached.slice(0,5).join('、')+(count>5?' 等':'');
 const where=id===stop.last?`执行在本条处结束${stop.closed===false?'，本条日志没有收尾标记':''}，其后 ${count} 条（${shown}）没有${lacks}`
  :stop.unreached.includes(id)?`本条没有${lacks}，执行在条目 ${stop.last} 处结束，没有到达本条`
  :`执行在条目 ${stop.last} 处结束，其后 ${count} 条没有到达，整份报告因此不完整，本条没有判定`;
 const downPrefix=deviceDown?`Hub 在 ${toolLocalMinute(deviceDown.received)} 收到设备 ${deviceDown.device} 不可用的报告，`:'';
 return {
  missing_fact:`${downPrefix}结果完整字段 ${d.result.complete} 尚不为 true，缺完整报告：${where}`,
  next_action:deviceDown
   ?`Hub 在 ${toolLocalMinute(deviceDown.received)} 收到设备 ${deviceDown.device} 不可用的报告，已完成的条目照常保留；待设备恢复后只对未完成条目重开测试执行，不要重跑已完成条目`
   :`执行已结束，缺的条目补读不到，job resume 只会再读到同一份不完整的报告，不必等也不必 resume：读条目 ${stop.last} 的日志，找出执行在那里结束的原因，处理后另开一次测试执行；不重新提交这次测试执行`,
 };
}
export function reportOutcome(value:unknown,d:ExecutorDefinition,id:string,stop:RunStop|null=null,deviceDown:DeviceDown|null=null):{row:unknown;matches:number;reported:Verdict|null;check:ReportCheck}{
 const definition=releaseDigest(d.result),rows=at(value,d.result.items),complete=at(value,d.result.complete)===true;
 const found=Array.isArray(rows)?rows.map((row,index)=>({row,index})).filter(entry=>at(entry.row,d.result.item_id)===id):[];
 const row=found.length===1?found[0].row:null,index=found.length===1?found[0].index:undefined;
 const pointer=index===undefined?d.result.items+'/*'+d.result.item_outcome:d.result.items+'/'+index+d.result.item_outcome;
 const raw=row?at(row,d.result.item_outcome):undefined;
 const mappedRaw=found.length===1?mapped(d.result.map,raw)??null:null;
 const finishedVerdict=mappedRaw==='pass'||mappedRaw==='fail';
 const log=row&&d.result.log?at(row,d.result.log):undefined;
 const closedOk=!d.result.closing_marker||(d.result.log!==undefined&&typeof log==='string'&&log.includes(d.result.closing_marker));
 const preCrashFinished=!complete&&deviceDown!==null&&found.length===1&&finishedVerdict&&closedOk&&(!stop||(!stop.unreached.includes(id)&&(id!==stop.last||stop.closed===true)));
 const reported=(complete||preCrashFinished)&&found.length===1?mappedRaw:null;
 const make=(condition:string,path:string,declared:string,actual:unknown,message?:string,next?:string):ReportCheck=>({condition,pointer:path,declared_pointer:declared,resolved:!message,present:actual!==undefined,actual_sha256:releaseDigest(actual),result_definition_sha256:definition,...(reported!==null?{mapped_verdict:reported}:{}),...(message?{missing_fact:message,next_action:next??RESUME}:{})});
 let check:ReportCheck;
 if(!complete){
  if(preCrashFinished){
   check=make('result.item_outcome',pointer,d.result.item_outcome,raw);
  }else{
   const said=stop?stopWords(stop,d,id,deviceDown):deviceDown?downWords(deviceDown,d,id,found.length):null;
   if (deviceDown && said) said.missing_fact = withReportedOutageStart(value, said.missing_fact);
   check=make('result.complete',d.result.complete,d.result.complete,at(value,d.result.complete),said?.missing_fact??`结果完整字段 ${d.result.complete} 尚不为 true，缺完整报告`,said?.next_action??ENDED);
  }
 }
 else if(!Array.isArray(rows))check=make('result.items',d.result.items,d.result.items,rows,`结果条目字段 ${d.result.items} 缺失或不是数组`);
 else if(found.length!==1)check=make('result.item_id',d.result.items+'/*'+d.result.item_id,d.result.item_id,rows.map(row=>at(row,d.result.item_id)),`条目标识 ${d.result.items}/*${d.result.item_id} 未唯一匹配冻结条目，匹配数 ${found.length}`);
 else if(raw===undefined||raw===null)check=make('result.item_outcome',pointer,d.result.item_outcome,raw,`结果值字段 ${pointer} ${raw===undefined?'缺失':'为 null'}；result.item_outcome 相对于单个条目，不能写响应根路径`);
 else if(typeof raw!=='string'&&typeof raw!=='number'&&typeof raw!=='boolean')check=make('result.item_outcome.scalar',pointer,d.result.item_outcome,raw,`结果字段 ${pointer} 不是可映射的标量；检查 result.item_outcome 的相对位置`);
 else if(reported===null)check=make('result.map',pointer,d.result.item_outcome,raw,`结果字段 ${pointer} 的标量值没有可用的 result.map 完全相等声明（值摘要 ${releaseDigest(raw)}），缺设备结果映射事实`);
 else if(reported!=='pass'&&reported!=='fail')check=make('result.map.verdict',pointer,d.result.item_outcome,raw,`结果字段 ${pointer} 经 result.map 映射为${labelOf('verdict',reported)}，没有产生${labelOf('verdict','pass')}或${labelOf('verdict','fail')}判定`);
 else check=make('result.resolved',pointer,d.result.item_outcome,raw);
 return {row,matches:found.length,reported,check};
}
