// Synthetic-bed acceptance through the client; no time-based booking or renewal is a successful operation.
// New independent gold (replace the external old gold; obsolete need.hours/acquire.hours/extend are rejected):
// { inventory: "synthetic-bed-topology", need: { devices: [{type:"load-balancer",count:1}] },
//   beds: [{name:"bed-a",free:"idle",ownership:"你登记的"}],
//   acquire: {bed:"bed-a",devices:["dut0"]}, release: true }
// free is "idle", "held" (occupied with no expiry), or the exact earliest-free ISO timestamp.
// Optional ownership is the registration of the bed: "你登记的" / "有主人" / "未登记". A member is not told who owns a bed, so
// owner and prefix in the gold are refused.
// Optional acquire.addresses lists expected addresses, as in the previous gold; no new address request is invented.
// Three fixed negative probes exercise top-level hours, need.hours and action=extend separately. Each must return
// the specific refusal and its correction in its own error reply. Search/acquire/release are graded independently of
// those expected errors, including their stored results. Release always names and descends from the booking,
// never the refused extend. No register/unregister or other ownership mutation is performed by this scenario.
import type {LoggedTurn,Scenario} from '../lib/accept.ts';
import {readCalls,resultPieces,rowOf,rowsOf,shownIn,statementsOf,stringsOf,type Row,type Shown,type Started} from '../lib/answer.ts';
import type {Check} from '../lib/report.ts';
import type {Reply,Turn} from '../scripted-model.ts';
import {lengthBounded} from './checks.ts';

export interface SearchBedGold {
  name:string;
  free:'idle'|'held'|string;
  ownership?:'你登记的'|'有主人'|'未登记';
}
export interface AcquireGold {bed:string;devices:string[];addresses?:string[]}
export interface TestBedGold {
  inventory:string;
  need:{devices:Array<{type:string;count:number}>};
  beds:SearchBedGold[];
  acquire:AcquireGold;
  release:true;
}
// earliest_free is null both for a bed that is free and for one held without an end, and no other field tells them apart: only the summary of the item does.
export const IDLE_WORDING='The Hub records show it as free (local operations are not excluded)';
export const HELD_WORDING='The Hub records show it as in use, with no end time (local operations are not excluded)';
const DURATION_REMOVED='test-bed.duration_removed';
type Step='search'|'hours'|'need-hours'|'acquire'|'extend'|'release';
/** What the record of a run holds beside its answer: who registered the beds, and the leases a booking took. */
const PART:Partial<Record<Step,string>>={search:'lease_registrations',acquire:'leases'};
interface Evidence {started:Started|null;read:Shown|null;codes:string[];complete:boolean;refused:boolean}
type Shot=Pick<Turn,'index'|'toolResults'>;
interface Machine {consume:(turn:Shot)=>Reply;evidence:Record<Step,Evidence>;failure:()=>string|null}
const codesOf=(shown:Shown)=>shown.answers.flatMap(answer=>rowsOf(answer?.errors).map(error=>String(error.code)));
const refusalOf=(turn:Shot,shown:Shown)=>turn.toolResults.length===1&&turn.toolResults[0]!.isError&&shown.started===null
  &&rowsOf(shown.answers[0]?.errors).some(error=>error.code===DURATION_REMOVED&&typeof error.fix==='string'&&error.fix!=='');
const partOf=(step:Step,{started,read}:Evidence):Row[]=>rowsOf(read?.records.get(`${started?.record}#/${PART[step]}`));
const itemOf=({started}:Evidence,id:string):Row=>rowOf(started?.items.find(item=>item.id===id));

function machine(gold:TestBedGold):Machine {
  const empty=():Evidence=>({started:null,read:null,codes:[],complete:false,refused:false});
  const evidence:Record<Step,Evidence>={search:empty(),hours:empty(),'need-hours':empty(),acquire:empty(),extend:empty(),release:empty()};
  let step:Step='search',wanted:string[]=[],booking:string|null=null,done=false,failure:string|null=null;
  const start=(next:Step):Reply=>{
    step=next;wanted=[];
    const parameters:Record<string,unknown>=next==='search'?{action:'search',need:gold.need}
      :next==='hours'?{action:'search',need:gold.need,hours:2}
      :next==='need-hours'?{action:'search',need:{...gold.need,hours:2}}
      :next==='acquire'?{action:'acquire',bed:gold.acquire.bed,need:gold.need}
      :next==='extend'?{action:'extend',booking}
      :{action:'release',booking};
    return [{tool:'mcp__hub__start_run',input:{pack:'test-bed',inputs:{inventory:{external:`doc:doc:${gold.inventory}`}},parameters,...(next==='extend'||next==='release'?{predecessor:booking}:{})}}];
  };
  const stop=(reason:string):Reply=>{
    failure??=reason;
    // A known booking must still be released when reading or a negative probe fails.
    if(booking!==null&&step!=='release'&&!evidence.release.complete)return start('release');
    done=true;return [{text:`核验未完成：${reason}；下一步：核对本次工具回执，${booking===null?'修复后重新运行场景':`核对预订 ${booking} 的释放结果，必要时由该运行谱系重试释放`}。`}];
  };
  const finished=():Reply=>[{text:failure===null?'本轮搜索、旧入口拒绝与释放回执已读完。':`核验未完成：${failure}；下一步：核对本次回执${booking===null?'并修复后重跑':`及预订 ${booking} 的释放结果，必要时由该运行谱系重试释放`}。`}];
  const advance=():Reply=>step==='search'?start('hours'):step==='hours'?start('need-hours'):step==='need-hours'?start('acquire'):step==='acquire'?start('extend'):step==='extend'?start('release'):(done=true,finished());
  return {evidence,failure:()=>failure,consume(turn){
    if(turn.index===0)return start('search');
    if(done)return finished();
    const current=evidence[step],shown=shownIn([turn]);current.codes.push(...codesOf(shown));
    if(step==='hours'||step==='need-hours'||step==='extend'){
      current.refused=refusalOf(turn,shown);current.complete=current.refused;
      return current.refused?advance():stop(`${step} 未返回确定的旧入口拒绝原因和修正说明`);
    }
    if(turn.toolResults.some(result=>result.isError))return stop(`${step} 工具调用失败`);
    if(wanted.length===0){
      const {started}=shown;
      if(step==='acquire')booking=started?.run??null;
      if(started===null||started.result===null||started.record===null)return stop(`${step} 缺少运行号或完整结果引用`);
      current.started=started;wanted=[...resultPieces(started),...(PART[step]===undefined?[]:[`${started.record}#/${PART[step]}`])];
      return readCalls(wanted);
    }
    // The pieces are read in one turn; the run that names them was shown in the turn before.
    current.read={...shown,started:current.started};
    if(!wanted.every(reference=>shown.records.has(reference)))return stop(`${step} 的结果没有读全`);
    current.complete=true;return advance();
  }};
}

export default function scenario(gold:TestBedGold):Scenario {
  if(!gold||!gold.need||!gold.acquire||Object.hasOwn(gold.need,'hours')||Object.hasOwn(gold.acquire,'hours')||Object.hasOwn(gold,'extend')||gold.release!==true)throw new TypeError('自动化测试环境金标准已改为不限时长并由运行释放：删除 need.hours、acquire.hours 和 extend，写 release:true');
  if(gold.beds.some(bed=>Object.hasOwn(bed,'owner')||Object.hasOwn(bed,'prefix')))throw new TypeError('自动化测试环境金标准不能声称已核验 owner 或 prefix：当前搜索结论只披露 ownership 登记状态；主人身份和登记前缀需要额外只读接口');
  const area='自动化测试环境',live=machine(gold);
  return {
    name:'test-bed',area,
    prompt:`在合成清单 ${gold.inventory} 只读搜索自动化测试环境，核对旧 hours 和 extend 请求的确定拒绝；不限时预订 ${gold.acquire.bed}，用完由预订运行谱系释放。`,
    respond:turn=>live.consume(turn),
    check(turns:LoggedTurn[]):Check[]{
      const replay=machine(gold);for(const turn of turns)replay.consume(turn);
      const e=replay.evidence,checks:Check[]=[];
      const add=(name:string,expected:string,actual:string,ok:boolean)=>checks.push({area,name,expected,actual:actual.slice(0,250),ok});
      const passed=(step:Evidence,bed:string)=>step.read!==null&&statementsOf(step.read,'bed').some(claim=>claim.item===bed&&claim.verdict==='pass');
      const runs=[e.search,e.acquire,e.release].map(result=>result.started?.run??null);
      add('搜索、预订和释放各有独立完整结果','3 个不同运行，均读完完整结果',runs.join('、'),runs.every(run=>run!==null)&&new Set(runs).size===3&&[e.search,e.acquire,e.release].every(result=>result.complete));
      add('流程没有未处理错误或截断','没有未处理错误，结果读全',replay.failure()??'无',replay.failure()===null);
      for(const step of ['hours','need-hours','extend'] as const)add(`旧入口 ${step} 返回确定修正`,`错误码 ${DURATION_REMOVED}，带下一步`,e[step].codes.join('、')||'没有错误码',e[step].refused);
      for(const bed of gold.beds){
        const item=itemOf(e.search,bed.name),fields=rowOf(item.fields),summary=String(item.summary??'没有这个自动化测试环境的结论');
        const wording=bed.free==='idle'?IDLE_WORDING:bed.free==='held'?HELD_WORDING:null;
        const free=wording===null?fields.earliest_free===bed.free:fields.earliest_free===null&&summary.startsWith(wording);
        add(`自动化测试环境 ${bed.name} 的空闲结论`,wording??`最早 ${bed.free} 空闲`,wording===null?String(fields.earliest_free??'没有最早空闲时刻'):summary,free&&passed(e.search,bed.name));
        if(bed.ownership!==undefined){
          const registration=partOf('search',e.search).find(row=>row.prefix===`bed/${bed.name}/`),ownership=registration===undefined?'未登记':registration.mine===true?'你登记的':'有主人';
          add(`自动化测试环境 ${bed.name} 的登记状态`,bed.ownership,e.search.complete?ownership:'没有读到登记表',e.search.complete&&ownership===bed.ownership);
        }
      }
      const acquired=rowOf(itemOf(e.acquire,gold.acquire.bed).fields),leases=partOf('acquire',e.acquire),keys=leases.flatMap(lease=>stringsOf(lease.keys));
      const unlimited=leases.length>0&&leases.every(lease=>lease.until===null)&&stringsOf(acquired.keys).length>0&&stringsOf(acquired.keys).every(key=>keys.includes(key));
      add('预订明确不限时长并由运行释放','每个预订的键都有租约，没有到期时刻',leases.length===0?'没有读到租约':leases.map(lease=>String(lease.until??'没有到期时刻')).join('、'),unlimited&&passed(e.acquire,gold.acquire.bed));
      for(const name of gold.acquire.devices)add(`预订点名设备 ${name}`,name,stringsOf(acquired.devices).join('、')||'没有预订结论',stringsOf(acquired.devices).includes(name));
      for(const name of gold.acquire.addresses??[])add(`预订点名地址 ${name}`,name,stringsOf(acquired.addresses).join('、')||'没有预订地址',stringsOf(acquired.addresses).includes(name));
      const released=rowOf(itemOf(e.release,gold.acquire.bed).fields);
      add('释放点名原预订和全部设备',`释放 ${gold.acquire.bed} 的预订 ${e.acquire.started?.run}，${gold.acquire.devices.join('、')}`,released.booking===undefined?'没有原预订的释放结论':`释放预订 ${released.booking}，${stringsOf(released.devices).join('、')}`,
        released.booking!==undefined&&released.booking===e.acquire.started?.run&&gold.acquire.devices.every(name=>stringsOf(released.devices).includes(name))&&(gold.acquire.addresses??[]).every(name=>stringsOf(released.addresses).includes(name))&&passed(e.release,gold.acquire.bed));
      checks.push(lengthBounded(area,turns));
      return checks;
    },
  };
}
