import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fixture,plan,call,assertion,EXPECTED_REF,BLOCK_ROOT} from '../testing/blocks.ts';
import {deliveryReport,modelCheckpointsOf,undosOf,type CaseOutcome,type ReportInput} from './delivery.ts';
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

test('the commands that nothing undoes are read from the record of a check that passed, apart from those whose undo nobody has checked',()=>{
 const rows=[{pointer:'/steps/0',object:'dut0',line:'widget undo a',undo:'no widget undo a',undo_pointer:'/steps/4'},{pointer:'/steps/1',object:'dut0',line:'widget part b',object_of:'/steps/0'},{pointer:'/steps/2',object:'dut1',line:'widget stays c'},{pointer:'/steps/3',object:'dut0',line:'widget goes d',in_partition:true},{pointer:'/steps/5',object:'dut0',line:'widget goes e',undo:'no widget goes e',in_partition:true}];
 const result=(verdict:string,undos_of_plan:unknown)=>({partitions:{accepted:[{item:'i',requirements:[{requirement:'contract',claims:[{statement:{verdict,data:{undos_of_plan}}}]}]}]}});
 assert.deepEqual(undosOf(result('pass',rows),'i'),{left:[{pointer:'/steps/2',object:'dut1',line:'widget stays c'}],unchecked:[{pointer:'/steps/0',object:'dut0',line:'widget undo a',undo:'no widget undo a'},{pointer:'/steps/1',object:'dut0',line:'widget part b',object_of:'/steps/0'}]});
 for(const [record,item] of [[result('pass',rows),'j'],[result('fail',rows),'i'],[result('pass',undefined),'i'],[null,'i']] as const)assert.deepEqual(undosOf(record,item),{left:[],unchecked:[]});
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

test('that a model chose what the plans check is said once for all of them, and no case is counted for it',()=>{
 const checkpoints={a:modelCheckpointsOf(recordedResult('item-1'),'item-1')},given=input({checkpoints,judge:'model'}),report=deliveryReport(given);
 assert.ok(report.includes('- 自动化用例检查什么、有没有测到作者要测的内容，由模型决定，没有经过人工确认。\n')&&!report.includes('复核'),report);
 assert.ok(!report.includes(LITERAL)&&!report.includes(RATIONALE),'the check and its reason stand in delivery.json');
 assert.doesNotMatch(replyText('/out',['case.xlsx'],given.assembly.cases,given),/复核/);
});
