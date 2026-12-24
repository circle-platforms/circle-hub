import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fixture,plan,call,assertion,EXPECTED_REF,BLOCK_ROOT} from '../testing/blocks.ts';
import {deliveryReport,modelCheckpointsOf,type CaseOutcome,type ReportInput} from './delivery.ts';
import {checkExpectedSources} from './checks.ts';
import {replyText} from '../tools/assemble-delivery.ts';

const SENTENCE='合成应答带有签名记录',LITERAL='SYNTH-SIG',RATIONALE='模型选择应答里的签名记录名作为检查点；这是模型判断，由上机验证裁定';
const f=fixture();
function recordedResult(item:string,literal=LITERAL){
 const quote={reference:EXPECTED_REF,text:SENTENCE};
 const data=plan([{kind:'OBSERVE_ASSERT',id:'observe',call:call(),assertions:[{...assertion('a_sig','observe','abs_found'),literal,quote,expectation:EXPECTED_REF,criterion:'c_sig'}]}]);
 data.criteria=[{id:'c_sig',expectation:EXPECTED_REF,quote,kind:'literal',operator:'abs_found',literal,rationale:RATIONALE,scope_root:BLOCK_ROOT}];
 const outcome=checkExpectedSources(f.subject(data,{expected_nodes:[{reference:EXPECTED_REF,text:SENTENCE}]}))[0];
 assert.equal(outcome.verdict,'pass',JSON.stringify(outcome));
 return {partitions:{accepted:[{item,requirements:[{requirement:'expected_grounded',status:'satisfied',claims:[{statement:{verdict:outcome.verdict,data:outcome.data}}]}]}]}};
}
const delivered:CaseOutcome={autoid:'a',status:'accepted',history:[{ordinal:1,run:'first',job:'first',verdict:'pass'}]};
const input=(over:Partial<ReportInput>={})=>({name:'synthetic',generatedAt:'synthetic',build:null,assembly:{cases:[delivered],totals:{cases:1},pass:{items:['a']},unsuccessful:null},notes:{cases:{}},originals:{a:{title:'合成用例',lines:[]}},excluded:[],files:{pass:{sha256:'a'.repeat(64)},unsuccessful:null},logs:{},...over}) as unknown as ReportInput;

test('the checkpoints a block plan stands on are read from the Hub record of its expectation check',()=>{
 const found=modelCheckpointsOf(recordedResult('item-1'),'item-1');
 assert.deepEqual(found,[{expectation:SENTENCE,literal:LITERAL,rationale:RATIONALE}]);
 assert.deepEqual(modelCheckpointsOf(recordedResult('item-1'),'item-2'),[]);
});

test('the checkpoints of a flat model_judgment expectation are read the same way, and only from a supporting expected_grounded record',()=>{
 const claim=(verdict:string,data:unknown)=>({statement:{verdict,data}});
 const flat={model_expectations:[{index:0,text:'service enabled',quote:{reference:'src:'+'a'.repeat(64)+'/x',text:'服务已启用'},after:1,basis:'model_judgment',rationale:'选设备明确输出的状态文字'}]};
 const result=(requirement:string,verdict:string)=>({partitions:{accepted:[{item:'i',requirements:[{requirement,claims:[claim(verdict,flat)]}]}]}});
 assert.deepEqual(modelCheckpointsOf(result('expected_grounded','pass'),'i'),[{expectation:'服务已启用',literal:'service enabled',rationale:'选设备明确输出的状态文字'}]);
 assert.deepEqual(modelCheckpointsOf(result('contract_shape','pass'),'i'),[]);
 assert.deepEqual(modelCheckpointsOf(result('expected_grounded','inconc'),'i'),[]);
 assert.deepEqual(modelCheckpointsOf({partitions:{accepted:[{item:'i',requirements:[{requirement:'expected_grounded',claims:[claim('pass',{model_criteria:[{quote:{text:'x'},rationale:5}]})]}]}]}},'i'),[]);
 const absent={model_expectations:[{index:0,op:'not_found',text:'record-a',quote:{reference:'src:'+'a'.repeat(64)+'/x',text:'删除后查询不再包含记录'},after:3,basis:'model_judgment',rationale:'配置过的名字'}]};
 assert.deepEqual(modelCheckpointsOf({partitions:{accepted:[{item:'i',requirements:[{requirement:'expected_grounded',claims:[claim('pass',absent)]}]}]}},'i'),[]);
 assert.deepEqual(modelCheckpointsOf(null,'i'),[]);assert.deepEqual(modelCheckpointsOf({partitions:[]},'i'),[]);
 const counted=modelCheckpointsOf({partitions:{accepted:[{item:'i',requirements:[{requirement:'expected_grounded',claims:[claim('pass',{model_criteria:[{quote:{text:'记录出现两次'},literal:'row',count:2,rationale:'次数检查点'}]})]}]}]}},'i');
 assert.deepEqual(counted,[{expectation:'记录出现两次',literal:'row',count:2,rationale:'次数检查点'}]);
 // The number beside a text, from a plan in blocks and from one in steps.
 const aged=[{model_criteria:[{operator:'number_before',literal:'(s)',min:45,max:60,quote:{text:'显示的时长正确'},rationale:'开始约 50 秒后读取'}]},{model_expectations:[{index:0,op:'number_before',text:'(s)',min:45,max:60,quote:{text:'显示的时长正确'},rationale:'开始约 50 秒后读取'}]}].map(data=>modelCheckpointsOf({partitions:{accepted:[{item:'i',requirements:[{requirement:'expected_grounded',claims:[claim('pass',data)]}]}]}},'i'));
 assert.deepEqual(aged[0],aged[1]);
});

test('passed cases whose checks a model chose are counted once in the report and in the reply, and a case that did not pass is not among them',()=>{
 const checkpoints={a:modelCheckpointsOf(recordedResult('item-1'),'item-1')},given=input({checkpoints}),report=deliveryReport(given);
 assert.ok(report.includes('- 1 条通过的用例，作者没有写明预期的具体值，检查什么由模型决定。\n- 上面说到的用例请您复核，编号和内容在 delivery.json 里。\n'),report);
 assert.ok(!report.includes(LITERAL)&&!report.includes(RATIONALE),'the check and its reason stand in delivery.json');
 assert.ok(replyText('/out',['case.xlsx'],given.assembly.cases,given).split('\n').includes('通过的用例里有 1 条请您复核，理由在交付报告里。'));
 const failed:CaseOutcome={autoid:'a',status:'failed',history:[{ordinal:1,run:'first',job:'first',verdict:'fail'}]};
 for(const other of [input(),input({checkpoints,assembly:{...given.assembly,cases:[failed]}})])for(const text of [deliveryReport(other),replyText('/out',['case.xlsx'],other.assembly.cases,other)])assert.doesNotMatch(text,/复核|由模型决定/);
});
