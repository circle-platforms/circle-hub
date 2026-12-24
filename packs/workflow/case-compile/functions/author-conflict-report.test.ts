import assert from 'node:assert/strict';
import {test} from 'node:test';
import {closeFailed,deliveryReport,type CaseOutcome,type ReportInput} from './delivery.ts';
import type {DeviceDefect} from './device-defect.ts';
function inputOf(outcome:CaseOutcome):ReportInput{
 return {name:'synthetic',generatedAt:'2026-11-16 09:00',build:null,assembly:{cases:[outcome],pass:null,unsuccessful:null,totals:{cases:1,accepted:0,failed:0,unsettled:0,unrun:1}},notes:{cases:{a:{judged:'合成模型说明',remedy:'合成下一步'}}},originals:{a:{title:'合成标题',lines:[]}},excluded:[],files:{pass:null,unsuccessful:null},logs:{}};
}
const failed=(over:Partial<CaseOutcome>={}):CaseOutcome=>({autoid:'a',status:'failed',rounds:2,history:[{ordinal:1,run:'run_01'+'a'.repeat(24),job:'synthetic-job',verdict:'fail'}],...over});
const reportOf=(outcome:CaseOutcome):string=>{const input=inputOf(outcome);return deliveryReport({...input,build:'Fixture_Build_A',assembly:{...input.assembly,totals:{cases:1,accepted:0,failed:1,unsettled:0,unrun:0}}} as ReportInput);};
test('a conflict with a specification keeps both quotes and the place of the second for delivery.json, the file, the line and the heading it stands under, and the report says it in one sentence',()=>{
 const reference='src:'+'d'.repeat(64),text='# 合成规格\r\n\r\n## 功能描述\r\n\r\n2.  间隔默认值为 60，超过上限后，\r\n不报错\r\n',author='超过上限时给出错误',manual='超过上限后，\n不报错';
 const closed=closeFailed([failed()],{cases:{a:{judged:'合成判断',remedy:'合成下一步',author_conflict:{author,manual,reference}}}},{a:2},{},{},{authored:{a:[author]},statements:new Map([[reference,text]]),documents:new Map([[reference,'合成规格.md']])});
 assert.deepEqual([closed.problems,closed.cases[0]!.closing,closed.cases[0]!.conflict],[[],'author_conflict',{author,manual,reference,specification:{document:'合成规格.md',line:5,heading:'功能描述'}}]);
 assert.ok(reportOf(closed.cases[0]!).includes('| a | 合成标题 | 测试用例的要求和规格书不一致。 |'));
});
test('a defect that two runs have established closes the case with all that can be sent on, and only while its quotes stand where they are said to',()=>{
 const defect:DeviceDefect={command:'show widget',on:'seat1',text:'limit 17000',expected:['17000'],source:{from:'specification',words:'上限默认 17000。',reference:'src:'+'d'.repeat(64),document:'合成规格.md',line:5},answer:'show widget\nlimit 16384',log:'rework-2/returns-1/a.txt',runs:4,returns:['returns-1','rework-2/returns-1']};
 const notes={cases:{a:{judged:'合成判断',remedy:'合成下一步',attribution:'target_side'as const}}},ground={authored:{a:['合成步骤']},statements:new Map([['src:'+'d'.repeat(64),'列出窗口，上限默认 17000。']])};
 const settle=(over:Partial<DeviceDefect>={},output='x\nshow widget\nlimit 16384\n')=>closeFailed([failed()],notes,{a:2},{},{a:[output]},ground,undefined,undefined,undefined,{a:{...defect,...over}});
 const {cases:[held],problems}=settle();
 assert.deepEqual([problems,held!.closing,held!.defect],[[],'device_defect',defect]);
 assert.ok(reportOf(held!).includes('| a | 合成标题 | 设备的表现和预期不一致。 |'));
 for(const [over,output] of [[{},'show widget\nlimit 17000'],[{source:{...defect.source,words:'上限默认 18000。'}},undefined]]as const){const refused=settle(over,output);assert.deepEqual([refused.cases[0]!.closing,refused.cases[0]!.pending?.length],[undefined,1]);}
});
