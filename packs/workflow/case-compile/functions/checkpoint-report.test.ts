import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fixture,plan,call,assertion,EXPECTED_REF,BLOCK_ROOT} from '../testing/blocks.ts';
import {caseConclusion,deliveryReport,unsuccessfulReport,modelCheckpointsOf,type CaseOutcome,type ReportInput} from './delivery.ts';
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
 assert.ok(deliveryReport(input({checkpoints:{a:aged[0]}})).includes('- 预期结果“显示的时长正确”：检查点“(s)”前面的数在 45 到 60 之间（含 45 和 60）。模型的理由：开始约 50 秒后读取'));
});

test('a delivered case with a model-written checkpoint says so: drafted by the model, not reviewed, and a device result only says whether it was hit',()=>{
 const checkpoints={a:modelCheckpointsOf(recordedResult('item-1'),'item-1')};
 const plain=caseConclusion(input(),delivered),text=caseConclusion(input({checkpoints}),delivered);
 assert.ok(text.startsWith(plain),'the sentence after the usual conclusion, which stays as it was');
 for(const word of ['1 项预期结果在测试用例中没有给出具体取值','检查点由模型拟定','未经独立复核','只说明这些检查点是否命中'])assert.ok(text.includes(word),word+' / '+text);
 assert.doesNotMatch(text.slice(plain.length),/已确认|已复核|通过|满足/);
 const report=deliveryReport(input({checkpoints}));
 assert.match(report,/模型拟定的检查点：测试用例的这些预期结果没有给出具体取值，检查点由模型拟定，是模型的判断，未经独立复核；测试执行的结果只说明这些检查点是否命中，不说明预期结果已被确认。/);
 assert.ok(report.includes(`- 预期结果“${SENTENCE}”：检查点“${LITERAL}”。模型的理由：${RATIONALE}`),report);
 assert.equal(deliveryReport(input({checkpoints:{}})),deliveryReport(input()));assert.doesNotMatch(deliveryReport(input()),/模型拟定/);
});

test('the closing reply carries the sentence beside the case it belongs to',()=>{
 const checkpoints={a:modelCheckpointsOf(recordedResult('item-1'),'item-1')};
 const reply=replyText('/out',['case.xlsx'],[delivered],input({checkpoints}));
 assert.ok(reply.includes('生成成功的用例里有 1 条含模型拟定的检查点（共 1 处），建议复核，逐项见交付报告。'),reply);
 assert.ok(!replyText('/out',['case.xlsx'],[delivered],input()).includes('模型拟定'));
});

test('a case that failed on the bed lists its model-written checkpoints too, so the error is not read as the device\'s',()=>{
 const failed:CaseOutcome={autoid:'a',status:'failed',history:[{ordinal:1,run:'first',job:'first',verdict:'fail'}]};
 const checkpoints={a:modelCheckpointsOf(recordedResult('item-1'),'item-1')};
 const shared=input({assembly:{cases:[failed],totals:{cases:1},pass:null,unsuccessful:{items:['a'],sources:{a:{plan_run:'run_'+'a'.repeat(26),run:'first'}}}} as never,notes:{cases:{a:{judged:'合成说明',remedy:'合成下一步'}}},files:{pass:null,unsuccessful:{sha256:'b'.repeat(64)}},checkpoints});
 for(const text of [deliveryReport(shared),unsuccessfulReport(shared)]){
  assert.ok(text.includes('检查点由模型拟定'),text);assert.ok(text.includes(`检查点“${LITERAL}”`),text);assert.ok(text.includes('未经独立复核'));
 }
});
