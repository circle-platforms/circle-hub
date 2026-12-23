import assert from 'node:assert/strict';
import {test} from 'node:test';
import {caseConclusion,CLOSING,closeFailed,closingCounts,closingLine,deliveryReport,type CaseOutcome,type ReportInput} from './delivery.ts';
import type {DeviceDefect} from './device-defect.ts';
import {labelOf} from './generated/vocabulary.ts';
function inputOf(outcome:CaseOutcome):ReportInput{
 return {name:'synthetic',generatedAt:'2026-11-16 09:00',build:null,assembly:{cases:[outcome],pass:null,unsuccessful:null,totals:{cases:1,accepted:0,failed:0,unsettled:0,unrun:1}},notes:{cases:{a:{judged:'合成模型说明',remedy:'合成下一步'}}},originals:{a:{title:'合成标题',lines:[]}},excluded:[],files:{pass:null,unsuccessful:null},logs:{}};
}
test('verified author conflict uses the generated author-input reason without replacing recorded causes or other closings',()=>{
 const conflict:CaseOutcome={autoid:'a',status:'unrun',history:[],closing:'author_conflict',basis:{plan_run:'synthetic',attributions:['unattributed'],gaps:[]}};
 const before=structuredClone(conflict);assert.ok(caseConclusion(inputOf(conflict),conflict).includes('原因：'+labelOf('attribution','author_input')));assert.ok(closingCounts([conflict]).includes(labelOf('attribution','author_input')));assert.deepEqual(conflict,before);
 for(const closing of ['authoring_failure','device_defect','missing_fact']as const){const other={...conflict,closing},input=inputOf(other),text=caseConclusion(input,other);assert.ok(text.includes('原因（模型的分析）：合成模型说明')&&!text.includes(labelOf('attribution','author_input')),text);assert.equal(caseConclusion({...input,userRulings:{a:[{source:'scope.md',target:'a',ruling:'使用者决定：合成决定'}]}},other),text);}
});
test('a scoped recorded user ruling routes an existing author conflict to the author and retains the actual ruling',()=>{
 const conflict:CaseOutcome={autoid:'a',status:'unrun',history:[],closing:'author_conflict'};const input=inputOf(conflict);
  assert.match(caseConclusion(input,conflict),/下一步：由作者或用户根据/);
  const ruling='用户决定：合成原文，不根据词语猜测其意思';
  const withRuling={...input,userRulings:{a:[{source:'scope.md',target:'a',ruling}]}};
  assert.match(caseConclusion(withRuling,conflict),/下一步：等作者裁定测试用例。/);assert.doesNotMatch(caseConclusion(withRuling,conflict),/由作者或用户/);assert.ok(deliveryReport(withRuling).includes(ruling));
  assert.match(caseConclusion({...input,userRulings:{b:[{source:'scope.md',target:'b',ruling}]}} as ReportInput,conflict),/下一步：由作者或用户根据/);
  const prose=inputOf(conflict);prose.notes.cases.a.judged='用户决定：保留测试用例';assert.match(caseConclusion(prose,conflict),/下一步：由作者或用户根据/);
});
const failed=(over:Partial<CaseOutcome>={}):CaseOutcome=>({autoid:'a',status:'failed',rounds:2,history:[{ordinal:1,run:'run_01'+'a'.repeat(24),job:'synthetic-job',verdict:'fail'}],...over});
const reportOf=(outcome:CaseOutcome):string=>{const input=inputOf(outcome);return deliveryReport({...input,build:'Fixture_Build_A',assembly:{...input.assembly,totals:{cases:1,accepted:0,failed:1,unsettled:0,unrun:0}}} as ReportInput);};
test('a conflict with a specification is reported with both quotes and the place of the second: the file, the line and the heading it stands under',()=>{
 const reference='src:'+'d'.repeat(64),text='# 合成规格\r\n\r\n## 功能描述\r\n\r\n2.  间隔默认值为 60，超过上限后，\r\n不报错\r\n',author='超过上限时给出错误',manual='超过上限后，\n不报错';
 const closed=closeFailed([failed()],{cases:{a:{judged:'合成判断',remedy:'合成下一步',author_conflict:{author,manual,reference}}}},{a:2},{},{},{authored:{a:[author]},statements:new Map([[reference,text]]),documents:new Map([[reference,'合成规格.md']])});
 assert.deepEqual([closed.problems,closed.cases[0]!.closing,closed.cases[0]!.conflict],[[],'author_conflict',{author,manual,reference,specification:{document:'合成规格.md',line:5,heading:'功能描述'}}]);
 const report=reportOf(closed.cases[0]!);
 for(const words of ['测试用例与规格书冲突（模型的判断，未经确认）','作者写“超过上限时给出错误”，规格书写“超过上限后， 不报错”','**证据，规格书原话**，文件“合成规格.md”第 5 行，在“功能描述”一节，已按照规则检查原文。\n```\n超过上限后，\n不报错\n```'])assert.ok(report.includes(words),words+'\n'+report);
 assert.match(closingLine(closed.cases[0]!)!,/模型判断测试用例的要求和这次编译绑定的规格书不一致。作者原句和规格书原句已逐字检查（见下），.*是按规格书改测试用例，还是作者就要照原样测，由作者或用户裁定。它已测试执行 1 次（已验证 2 份不同内容），这次不再为它测试执行/);
 const open=inputOf(failed());open.notes.cases.a={...open.notes.cases.a!,author_conflict:{author,manual,reference}};
 assert.ok(deliveryReport(open).includes('**模型提出的规格书原话**，未取得完整的逐字检查依据。'),'a specification is of no build');
});
test('a defect that two runs have established is reported so that it can be sent on, and only while its quotes stand where they are said to',()=>{
 const defect:DeviceDefect={command:'show widget',on:'seat1',text:'limit 17000',expected:['17000'],source:{from:'specification',words:'上限默认 17000。',reference:'src:'+'d'.repeat(64),document:'合成规格.md',line:5},answer:'show widget\nlimit 16384',log:'rework-2/returns-1/a.txt',runs:4,returns:['returns-1','rework-2/returns-1']};
 const notes={cases:{a:{judged:'合成判断',remedy:'合成下一步',attribution:'target_side'as const}}},ground={authored:{a:['合成步骤']},statements:new Map([['src:'+'d'.repeat(64),'列出窗口，上限默认 17000。']])};
 const settle=(over:Partial<DeviceDefect>={},output='x\nshow widget\nlimit 16384\n')=>closeFailed([failed()],notes,{a:2},{},{a:[output]},ground,undefined,undefined,undefined,{a:{...defect,...over}});
 const {cases:[held],problems}=settle();
 assert.deepEqual([problems,held!.closing,held!.defect],[[],'device_defect',defect]);
 const report=reportOf(held!);
 for(const words of ['测试用例的预期结果与设备输出不一致','规格书“合成规格.md”第 5 行写“上限默认 17000。”，两次测试执行里命令“show widget”的回答都没有“17000”','**设备问题说明**，由程序检查两次测试执行的记录得出，可以转交；是不是产品缺陷由用户裁定。','命令“show widget”（发到 seat1）的回答里应有“limit 17000”，实际没有“17000”。预期的出处，规格书“合成规格.md”第 5 行：\n```\n上限默认 17000。\n```','```\nshow widget\nlimit 16384\n```','这次编译里有 4 次测试执行读过这条命令的回答，都没有“17000”。'])assert.ok(report.includes(words),words+'\n'+report);
 assert.ok(reportOf(settle({host:true}).cases[0]!).includes('这次编译里有 4 次测试执行留有测试主机的输出，都没有“17000”。'));
 assert.ok(closingLine(held!)!.startsWith(CLOSING.device_defect+'：同一份自动化用例测试执行两次得到同样的回答，和有出处的预期不符。'));
 for(const [over,output] of [[{},'show widget\nlimit 17000'],[{source:{...defect.source,words:'上限默认 18000。'}},undefined]]as const){const refused=settle(over,output);assert.deepEqual([refused.cases[0]!.closing,refused.cases[0]!.pending?.length],[undefined,1]);}
});
