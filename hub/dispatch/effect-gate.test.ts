import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {AllowedEffect} from '../../contracts/src/pack.ts';
import type {CheckOutcome} from '../../contracts/src/tables.ts';
import type {EffectCheckReplay} from '../ports.ts';
import {prepareEffectGate,effectParameters,EffectBoundaryError,intentConsumesBudget} from './effect-gate.ts';
import type {Event} from './journal.ts';
import {inspectInput} from './proof.ts';
import {refusalText} from './boundary.ts';
import {ReleaseDiagnosticError} from './release-diagnostics.ts';
import {definition} from './testing/definition.ts';
import {effectsDocument} from './testing/effects.ts';
const document=effectsDocument({target:'synthetic-bed',manifest_sha256:'a'.repeat(64),build:'synthetic-build',sha256:'b'.repeat(64),items:['synthetic-case'],generator:'synthetic-workflow@1.0.0'});
const detail={run:{run:'run_synthetic',pack_digest:'c'.repeat(64),started_at:'2026-10-23T00:00:00.000Z'},latest:{result:{cross_item:[],partitions:{},submission:'d'.repeat(64),acceptance:'accepted'},record:'e'.repeat(64)}};
const gate=(recheck:EffectCheckReplay|undefined)=>prepareEffectGate({records:{} as never,runs:{getRun:async()=>detail} as never,workflows:{byDigest:async()=>({readJson:async()=>document})} as never,recheck,by:{} as never,run:detail.run.run,executor:'synthetic-executor',definition:definition('http://192.0.2.1') as never,resolved_digest:'f'.repeat(64),now:()=>new Date('2026-10-23T00:00:01.000Z')});
const row=(over:Partial<AllowedEffect>):AllowedEffect=>({...document.effects[0],...over}) as AllowedEffect;
const parameterRow=row({parameters:{policy:'policies/synthetic.json',check:'first'},policy_checks:['first']});
const support:CheckOutcome={verdict:'pass',statement:'合成通过',grounds:[],tier:'blocking'};
const refute:CheckOutcome={verdict:'fail',code:'synthetic.denied',statement:'合成拒绝',grounds:[],tier:'blocking'};
const unknown=(extra:Partial<CheckOutcome>):CheckOutcome=>({verdict:'error',reason:'check_error',missing:'M',statement:'合成未知',grounds:[],tier:'blocking',...extra} as CheckOutcome);
const refusal=async(attempt:Promise<unknown>)=>{try{await attempt;}catch(error){assert.ok(error instanceof EffectBoundaryError,String(error));return error.failure;}assert.fail('the gate must refuse');};

test('the policy rerun names the first check without a conclusion, with its reason and missing fact',async()=>{
 const g=await gate(async()=>({first:[support],second:[unknown({reason:'missing_input',missing:'M2'})],third:[unknown({reason:'timeout',missing:'M3'})]}));
 const failure=await refusal(g.context.policies(row({policy_checks:['first','second','third']})));
 assert.equal(failure.clause,7);assert.equal(failure.code,'PACK_POLICY_DENIED');assert.equal(failure.row,document.effects[0].id);assert.deepEqual(failure.requirements,document.effects[0].release.requirements);
 assert.match(failure.message,/^政策检查 second 没有给出政策结论：1\/1 条结果是未知（缺输入），缺 M2；/);assert.doesNotMatch(failure.message,/third|M3/);
 assert.match(failure.message,/不是计划、工作簿或包被驳回$/);assert.doesNotMatch(failure.message,/什么都没发出|提交已调用/);assert.equal(failure.no_conclusion,true);
 assert.match(refusalText(failure,false),/不是计划、工作簿或包被驳回；什么都没发出$/);
 assert.match(refusalText(failure,true),/不是计划、工作簿或包被驳回；提交已调用，原请求是否执行须对账$/);assert.doesNotMatch(refusalText(failure,true),/什么都没发出/);
});
test('a refutation of any policy check is a refusal of the policy, whatever else has no conclusion',async()=>{
 const g=await gate(async()=>({first:[unknown({})],second:[support,refute]}));
 assert.equal(await g.context.policies(row({policy_checks:['first','second']})),false);
});
test('a refutation decides the parameter gate as it decides the policy rerun, whatever else has no conclusion',async()=>{
 const sandbox=unknown({data:{sandbox:'SANDBOX_UNAVAILABLE'}});
 for(const outcomes of [[refute,sandbox],[sandbox,refute],[support,refute,unknown({})],[refute]]){
  const g=await gate(async()=>({first:outcomes}));
  const verdicts=outcomes.map(outcome=>outcome.verdict).join();
  assert.equal(await g.context.parameterPolicy(parameterRow),false,'clause 2: '+verdicts);assert.equal(await g.context.policies(row({policy_checks:['first']})),false,'clause 7: '+verdicts);
 }
 for(const outcomes of [[support,sandbox],[sandbox],[unknown({})],[]]){
  const g=await gate(async()=>({first:outcomes}));
  const parameter=await refusal(g.context.parameterPolicy(parameterRow)),policy=await refusal(g.context.policies(row({policy_checks:['first']})));
  assert.deepEqual([parameter.clause,parameter.no_conclusion,policy.clause,policy.no_conclusion],[2,true,7,true],outcomes.map(outcome=>outcome.verdict).join());
 }
});
test('the refusal counts every unknown outcome of the check and reads its cause from the first of them',async()=>{
 const needsInput=unknown({reason:'missing_input',missing:'A'}),slow=unknown({reason:'timeout',missing:'B'}),sandbox=unknown({missing:'S',data:{sandbox:'SANDBOX_UNAVAILABLE'}});
 const cases:Array<[string,CheckOutcome[],RegExp[],RegExp[]]>=[
  ['a later sandbox failure does not make the first cause the sandbox\'s',[needsInput,support,sandbox],[/没有给出(参数范围|政策)结论：2\/3 条结果是未知（缺输入），缺 A；/],[/沙箱没能运行|缺 S|缺 B/]],
  ['the first of two unknown outcomes is read, not the last',[needsInput,slow],[/没有给出(参数范围|政策)结论：2\/2 条结果是未知（缺输入），缺 A；/],[/超时|缺 B/]],
  ['a first sandbox failure is the sandbox\'s, whatever follows it',[sandbox,needsInput],[/没有运行完：Hub 的沙箱没能运行它（2\/2 条结果是未知），未取得(参数范围|政策)结论；/],[/缺输入|缺 A/]],
  ['supported outcomes are counted in the total but not as unknown',[support,slow,needsInput],[/没有给出(参数范围|政策)结论：2\/3 条结果是未知（超时），缺 B；/],[/缺输入|缺 A/]],
 ];
 for(const [name,outcomes,present,absent] of cases){
  const g=await gate(async()=>({first:outcomes}));
  for(const failure of [await refusal(g.context.parameterPolicy(parameterRow)),await refusal(g.context.policies(row({policy_checks:['first']})))]){
   for(const pattern of present)assert.match(failure.message,pattern,name);
   for(const pattern of absent)assert.doesNotMatch(failure.message,pattern,name);
  }
 }
});
test('every policy check supporting is a pass, and a check absent from the replay is one without a conclusion',async()=>{
 const g=await gate(async({checks})=>Object.fromEntries(checks.filter(id=>id!=='gone').map(id=>[id,[support,support]])));
 assert.equal(await g.context.policies(row({policy_checks:['first','second']})),true);
 const failure=await refusal(g.context.policies(row({policy_checks:['first','gone']})));
 assert.match(failure.message,/^政策检查 gone 没有给出任何结果，未取得政策结论；/);
});
test('only a sandbox that could not run the check reads as the sandbox\'s failure: the closed code, nothing else',async()=>{
 const sandbox=(code:unknown,extra:Partial<CheckOutcome>={})=>gate(async()=>({first:[unknown({data:{sandbox:code},...extra})]}));
 const unavailable=await refusal((await sandbox('SANDBOX_UNAVAILABLE')).context.parameterPolicy(parameterRow));
 assert.equal(unavailable.clause,2);assert.match(unavailable.message,/^参数政策检查 first 没有运行完：Hub 的沙箱没能运行它（1\/1 条结果是未知），未取得参数范围结论；/);assert.doesNotMatch(unavailable.message,/缺 M|冻结来源/);assert.match(unavailable.fix,/^原样重核同一参数对象；/);
 for(const code of ['SANDBOX_TIMEOUT','FUNCTION_THREW','sandbox unavailable',['SANDBOX_UNAVAILABLE'],7]){
  const other=await refusal((await sandbox(code,{reason:'timeout'})).context.parameterPolicy(parameterRow));
  assert.match(other.message,/^参数政策检查 first 没有给出参数范围结论：1\/1 条结果是未知（超时），缺 M；/,String(code));assert.doesNotMatch(other.message,/沙箱没能运行/);assert.match(other.fix,/^补上“缺”的内容后重核同一参数对象；/);
 }
});
test('the parameter gate and the policy rerun refuse with their own clause and the same code, for a result that is not a list too',async()=>{
 for(const outcomes of [undefined,[],'not a list' as unknown as CheckOutcome[]]){
  const g=await gate(async()=>({first:outcomes as CheckOutcome[]}));
  const parameter=await refusal(g.context.parameterPolicy(parameterRow)),policy=await refusal(g.context.policies(row({policy_checks:['first']})));
  assert.deepEqual([parameter.clause,parameter.code,policy.clause,policy.code],[2,'PACK_POLICY_DENIED',7,'PACK_POLICY_DENIED']);
  assert.match(parameter.message,/^参数政策检查 first 没有给出任何结果，未取得参数范围结论；/);assert.match(policy.message,/^政策检查 first 没有给出任何结果，未取得政策结论；/);
  assert.match(parameter.fix,/核对冻结包里该检查的声明和输出/);
 }
});
test('an unknown outcome that names no reason or missing fact is worded without printing an absent value',async()=>{
 const bare={verdict:'inconc',statement:'合成未知',grounds:[],tier:'blocking'} as unknown as CheckOutcome;
 const g=await gate(async()=>({first:[bare]}));
 const failure=await refusal(g.context.parameterPolicy(parameterRow));
 assert.match(failure.message,/^参数政策检查 first 没有给出参数范围结论：1\/1 条结果是未知，缺 合成未知；/);assert.doesNotMatch(failure.message,/undefined/);
});
test('without the replay port the gate still says the interface is missing, not that a check had no conclusion',async()=>{
 const g=await gate(undefined);
 const failure=await refusal(g.context.parameterPolicy(parameterRow));
 assert.equal(failure.clause,2);assert.match(failure.message,/缺少冻结提交重核接口/);assert.equal(failure.no_conclusion,undefined);
});
// The build of a dispatch (decision 223). The verified fact is read twice: by the gate, which selects the effect row from candidate
// parameters, and by the release check, which derives the parameters again from the fact. A dispatch needs both.
const hex=(c:string)=>c.repeat(64);
const bound={...definition('http://192.0.2.1'),target:'synthetic-bed',manifest_sha256:hex('a')};
async function dispatchOf(locked:string|undefined,named:unknown){
 const data={plan_run:'run_plan',sha256:hex('b'),autoids:['synthetic-case'],bed:{id:'synthetic-bed',manifest_sha256:hex('a')},generator:'synthetic-workflow@1.0.0',...(named===undefined?{}:{build:named})};
 const claim={requirement:bound.proof.requirement,qualifier:{epistemic:'verified'},warrant:{producer:'function',id:bound.proof.warrant_id},statement:{verdict:'pass',data},validity:{status:'valid',bound:[hex('d')]}};
 const result={run:'run_synthetic',submission:hex('d'),acceptance:'accepted',errors:[],cross_item:[],partitions:{accepted:[{item:'synthetic-case',requirements:[{requirement:bound.proof.requirement,status:'satisfied',claims:[claim]}]}]}};
 const run={run:'run_synthetic',pack:bound.proof.package+'@1.0.0',pack_digest:hex('c'),runner:'usr_synthetic',predecessor:'run_plan',items:[{id:'synthetic-case'}],started_at:'2026-10-23T00:00:00.000Z',sources:[{slot:bound.proof.slot,role:'artifact_under_verification',reference:'src:'+hex('b')},{slot:'inventory',role:'subject',reference:'src:'+hex('a')}],...(locked===undefined?{}:{build:locked})};
 const plan={run:{run:'run_plan',runner:'usr_synthetic',predecessor:null,items:[],sources:[],pack:'synthetic-plan@1.0.0',pack_digest:hex('9')},latest:null};
 const workflow={pack:{id:bound.proof.package,version:'1.0.0',digest:hex('c')},requirements:[{key:bound.proof.requirement,required:true,target:'item',accepted_producer:'fact'}],workflow:{inputs:[]},readJson:async()=>document};
 const records={principals:{get:async()=>({id:'usr_synthetic',disabled:false})},pointers:{}} as never,workflows={byDigest:async()=>workflow} as never;
 const runs={getRun:async(_by:unknown,id:string)=>id==='run_synthetic'?{run,latest:{result,record:hex('e')}}:id==='run_plan'?plan:null} as never;
 const by={id:'usr_synthetic'} as never,now=new Date('2026-10-23T00:00:01.000Z');
 const proof=await inspectInput(by,'run_synthetic',bound as never,records,runs,workflows,now);
 const g=await prepareEffectGate({records,runs,workflows,by,run:'run_synthetic',executor:'synthetic-executor',definition:bound as never,resolved_digest:hex('f'),now:()=>now});
 const selected=await g.context.parameterPrerequisite!().then(()=>true,error=>{assert.ok(error instanceof EffectBoundaryError,String(error));assert.equal(error.failure.code,'EFFECT_RELEASE_UNMET');return false;});
 // The release itself: the parameters the row was selected with are compared with the ones derived again, and it hands the fact on or refuses.
 const released=await g.context.release!(document.effects[0]).then(input=>Object.keys(effectParameters(input)).sort(),error=>{assert.ok(error instanceof ReleaseDiagnosticError,String(error));return null;});
 return {parameters:proof.input?Object.keys(effectParameters(proof.input)).sort():null,unmet:proof.checks.filter(check=>check.satisfied!==true).map(check=>check.condition),selected,released};
}
test('a run locked to a build is dispatched only with that build, and only a run locked to none is dispatched without one (decision 223)',async()=>{
 const SIX=['build','generator','items','manifest_sha256','sha256','target'],FIVE=SIX.slice(1);
 // Locked: the fact names the build of the run, or nothing is derived to dispatch with; a fact that names none does not even select a row.
 assert.deepEqual(await dispatchOf('synthetic-build','synthetic-build'),{parameters:SIX,unmet:[],selected:true,released:SIX});
 for(const named of [undefined,null])assert.deepEqual(await dispatchOf('synthetic-build',named),{parameters:null,unmet:['proof.fields.build','proof.build'],selected:false,released:null},String(named));
 for(const named of ['','another-build',7]){
  const out=await dispatchOf('synthetic-build',named);
  assert.deepEqual([out.parameters,out.released],[null,null],String(named));assert.ok(out.unmet.includes('proof.build'),String(named)+': '+out.unmet.join());
 }
 // Locked to none: the fact names no build and the dispatch has five parameters; a build it does name is still a non-empty string.
 for(const named of [undefined,null])assert.deepEqual(await dispatchOf(undefined,named),{parameters:FIVE,unmet:[],selected:true,released:FIVE},String(named));
 assert.deepEqual(await dispatchOf(undefined,'synthetic-build'),{parameters:SIX,unmet:[],selected:true,released:SIX});
 for(const named of ['',7])assert.deepEqual(await dispatchOf(undefined,named),{parameters:null,unmet:['proof.fields.build'],selected:true,released:null},String(named));
});
test('intentConsumesBudget excludes intents proven never executed while keeping in-flight, effective, frozen and disposed jobs',()=>{
 const evt=(phase:string,detail:Record<string,unknown>={}):Event=>({digest:'a'.repeat(64),body:{detail:{phase,...detail}}} as unknown as Event);
 const intent=(detail:Record<string,unknown>={})=>evt('intent',detail);
 assert.equal(intentConsumesBudget(intent(),[intent()]),true,'in-flight job without complete spends budget');
 assert.equal(intentConsumesBudget(intent(),[intent(),evt('complete',{done:true,outcome:'effective'})]),true,'effective job spends budget');
 assert.equal(intentConsumesBudget(intent(),[intent(),evt('unknown',{uncertain:true}),evt('complete',{done:true,outcome:'not_dispatched',submit_invoked:false})]),true,'frozen job spends budget');
 assert.equal(intentConsumesBudget(intent(),[intent(),evt('dispose',{disposition:'mark_failed'}),evt('complete',{done:true,outcome:'not_dispatched',submit_invoked:false})]),true,'disposed job spends budget');
 assert.equal(intentConsumesBudget(intent(),[intent(),evt('complete',{done:true,outcome:'not_dispatched'})]),true,'not_dispatched without submit_invoked:false spends budget');
 assert.equal(intentConsumesBudget(intent(),[intent(),evt('complete',{done:true,outcome:'not_dispatched',submit_invoked:false})]),false,'proven unsent post-intent job does not spend budget');
 assert.equal(intentConsumesBudget(intent(),[intent(),evt('complete',{done:true,outcome:'target_rejected'})]),false,'certified target_rejected does not spend budget');
 assert.equal(intentConsumesBudget(intent(),[intent(),evt('complete',{done:true,outcome:'proven_not_executed'})]),false,'proven_not_executed does not spend budget');
 assert.equal(intentConsumesBudget(intent({round:2}),[intent({round:2}),evt('round',{round:2,not_started:true,outcome:'not_dispatched',submit_invoked:false}),evt('complete',{done:true,outcome:'effective'})]),false,'per-round unstarted not_dispatched does not spend budget');
});
