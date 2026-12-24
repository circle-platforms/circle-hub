import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {checkCommandsKnown,checkContractShape,checkAddresses,checkExpectedSources} from './checks.ts';
import {planSubject} from './subject.ts';
import {accessRefusal,globalOnlyRefusal,planCommands,sessionTransitionRefusal,valueDomainMessages} from './plan-commands.ts';
import {saidToBoth} from '../testing/both-readers.ts';
import {goodData,contractOf,bedsOf,COMMAND_CATALOG,COMMAND_IDENTITIES,CONTRACT_DOC,PROFILE_DOC,MANIFEST_DOC,QUOTE,AUTOID} from './test-support.ts';
import {parseRuntimeContract} from './runtime-contract.ts';
import {parseManifest} from './manifest.ts';
import {parseProfile} from './profile.ts';
import {generateWorkbook,GENERATOR} from './generate.ts';
import checkWorkbook from './workbook.ts';
import { caseGroup } from '../testing/frozen-run.ts';
import { coreModel } from '../testing/workbook-model.ts';
const hash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex');
const natural='开启合成服务，同时添加合成监听';
const baseGroup=caseGroup();
function input(){const data=goodData();delete data.command_identities;const fields={autoid:AUTOID,title:natural,path:['合成文档',natural],priority:'2',steps:[{text:natural}],expected:[QUOTE.text]};const raw={item:{id:'doc-1:c-1',location:QUOTE.reference,fields},slots:{plan:[{data}]},catalog:COMMAND_CATALOG.entries,catalog_complete:true,context:{command_policy:COMMAND_CATALOG.policy,root:COMMAND_CATALOG.root,groups:[baseGroup.group]},objects:baseGroup.objects};return {raw,data,fields,objects:baseGroup.objects,subject:planSubject(raw)};}
test('natural-language case without authored or model command identities resolves the complete plan against the locked catalog',()=>{
 const value=input();assert.equal(value.subject.command_identities,undefined);const outcome=checkCommandsKnown({subject:value.subject,objects:value.objects});assert.equal(outcome[0].verdict,'pass',JSON.stringify(outcome));assert.deepEqual((outcome[0].data as any).command_identities,[COMMAND_IDENTITIES[0]]);for(const check of [checkContractShape,checkAddresses,checkExpectedSources]){const results=check({subject:value.subject,objects:value.objects});assert.ok(results.every(row=>row.verdict==='pass'),JSON.stringify(results));}
});
test('unknown, abbreviated, prefix-only, prose, and wrong-typed plan commands cannot be known merely because the case is unconstrained',()=>{
 for(const line of ['widget unknown 60','wid health interval 60','widget health','执行 widget health interval 60','widget health interval hostname.invalid']){const value=input();value.data.steps[0].args=[line];const outcomes=checkCommandsKnown({subject:planSubject(value.raw),objects:value.objects});assert.ok(outcomes.some(row=>row.verdict==='fail'),line+' '+JSON.stringify(outcomes));}
});
test('an existing case identity remains an exact consistency requirement, and model identities cannot replace native parsing',()=>{
 const value=input();(value.raw.item.fields as any).command_identities=[{...COMMAND_IDENTITIES[1],path:'/commands/widget/other'}];assert.ok(checkCommandsKnown({subject:planSubject(value.raw),objects:value.objects}).some(row=>row.verdict==='fail'&&row.statement.includes('用例明确声明')));
 const changed=input();changed.data.command_identities=[COMMAND_IDENTITIES[1]];assert.ok(checkCommandsKnown({subject:planSubject(changed.raw),objects:changed.objects}).some(row=>row.verdict==='fail'));
 const missing=input();delete (missing.raw as any).catalog;assert.ok(checkCommandsKnown({subject:planSubject(missing.raw),objects:missing.objects}).some(row=>row.verdict==='inconc'));
});
test('the satisfied plan grammar drives client generation and independent workbook verification without author command declarations',()=>{
 const value=input(),outcome=checkCommandsKnown({subject:value.subject,objects:value.objects})[0];assert.equal(outcome.verdict,'pass');const catalog=(outcome.data as any).command_catalog;const contract=parseRuntimeContract(CONTRACT_DOC),inventory=parseManifest(MANIFEST_DOC);assert.ok(contract.ok&&inventory.ok);if(!contract.ok||!inventory.ok)return;const profile=parseProfile(PROFILE_DOC,contract.contract,inventory.beds);assert.ok(profile.ok);if(!profile.ok)return;
 const fields={...value.fields,command_catalog:catalog},generation={plan_run:'run_'+'0'.repeat(26),build:'Synthetic_zx-u_10_8_1',generator:GENERATOR};const bytes=generateWorkbook({slots:value.data,fields,contract:contract.contract,profile:profile.profile,...generation});const result=checkWorkbook({subject:{...value.subject,data:value.data,fields,generation,manifest_sha256:hash(JSON.stringify(MANIFEST_DOC)),workbook:{sha256:hash(bytes),model:coreModel(bytes)}},objects:value.objects});assert.ok(result.every(row=>row.verdict==='pass'),JSON.stringify(result));
});
test('a plan without device CLI still carries an empty locked grammar receipt for generation',()=>{
 const value=input();value.data.steps=value.data.steps.slice(1);value.data.expects[0].after=1;
 const outcome=checkCommandsKnown({subject:planSubject(value.raw),objects:value.objects})[0];assert.equal(outcome.verdict,'pass',JSON.stringify(outcome));
 assert.deepEqual((outcome.data as any).command_catalog,{root:COMMAND_CATALOG.root,complete:true,entries:[],covered_lines:[],policy:COMMAND_CATALOG.policy,authority_entries:COMMAND_CATALOG.entries});
});
test('native catalog selection budget failures stay unknown with a split-plan recovery',()=>{
 const value=input();(value.raw as any).catalog_missing='目录选择超出 128 条命令；拆分计划后重核';
 const outcomes=checkCommandsKnown({subject:planSubject(value.raw),objects:value.objects});
 assert.ok(outcomes.some(row=>row.verdict==='inconc'&&row.missing?.includes('拆分计划')),JSON.stringify(outcomes));
 assert.ok(!outcomes.some(row=>row.verdict==='fail'));
});
test('optional model identity declarations are checked only by commands_known, not the contract, address or expectation prerequisites',()=>{
 for(const declaration of [null,'synthetic invalid declaration',[{raw:'synthetic malformed declaration'}],[],[COMMAND_IDENTITIES[1]],[...COMMAND_IDENTITIES]]){
  const value=input();value.data.command_identities=declaration;
  const subject=planSubject(value.raw);
  for(const check of [checkContractShape,checkAddresses,checkExpectedSources])assert.ok(check({subject,objects:value.objects}).every(row=>row.verdict==='pass'),JSON.stringify(check({subject,objects:value.objects})));
  const result=checkCommandsKnown({subject,objects:value.objects});assert.ok(result.some(row=>row.verdict==='fail'&&row.pointer==='/data/command_identities'&&row.statement.includes('可选')),JSON.stringify(result));
 }
 const valid=input();valid.data.command_identities=[COMMAND_IDENTITIES[0]];assert.ok(checkCommandsKnown({subject:planSubject(valid.raw),objects:valid.objects}).every(row=>row.verdict==='pass'));
});
test('a model declaration on a host-only plan is compared with the empty derived identity set',()=>{
 const value=input();value.data.steps=value.data.steps.slice(1);value.data.command_identities=[COMMAND_IDENTITIES[0]];value.data.expects[0].after=1;
 const result=checkCommandsKnown({subject:planSubject(value.raw),objects:value.objects});assert.ok(result.some(row=>row.verdict==='fail'&&row.pointer==='/data/command_identities'));
});
test('each command that a plan cannot send is refused in the words of both readers',()=>{
 const contract=contractOf(),read=parseProfile(PROFILE_DOC,contract,bedsOf());assert.ok(read.ok);if(!read.ok)return;
 const problemsOf=(line:string,catalog:unknown=COMMAND_CATALOG,more:Partial<ReturnType<typeof goodData>>={})=>{const data=goodData();data.steps[0]!.args=[line];return planCommands(contract,read.profile,{...data,...more},catalog).problems;};
 const line='widget health interval 60',open={...structuredClone(COMMAND_CATALOG),complete:true};delete open.entries[0].signatures[0].params[0].type;
 saidToBoth(problemsOf(line,null),['缺 Hub 按锁定根提供的 commands 目录；不能用用例身份或模型自报身份代替完整解析']);
 saidToBoth(problemsOf(line,{...COMMAND_CATALOG,covered_lines:[]}),['目录回执未覆盖这条完整命令；重新检查自动化用例以取得锁定目录依据']);
 saidToBoth(problemsOf('widget health'),['不是锁定 /commands 完整语法可解析的命令；逐词、参数类型和完整消费均须满足']);
 saidToBoth(problemsOf(line,open),[`命令树中该参数的结构化类型或唯一完整签名尚未声明，涉及路径：${COMMAND_IDENTITIES[0]!.path}`]);
 const untyped=structuredClone(COMMAND_CATALOG);delete untyped.entries[0].signatures[0].params[0].native_type;
 saidToBoth(problemsOf(line,untyped),['完整签名缺类型、原始声明或唯一身份；下一步由目录生产器补结构声明后重核']);
 for(const [command_identities,chinese] of [['x','模型提交的可选命令身份声明不是列表'],[[{}],'模型提交的命令身份结构或类型化值不一致'],[[],'模型提交的命令身份不等于锁定目录对自动化用例命令的完整解析']] as const)saidToBoth(problemsOf(line,COMMAND_CATALOG,{command_identities}),[chinese]);
 const lost=problemsOf(line,{...COMMAND_CATALOG,missing:'目录读取失败'});assert.deepEqual([lost[0]!.message,lost[0]!.english],['目录读取失败','目录读取失败'],'the reason why the catalog is missing is passed on in the words it came in');
});

test('a command that its method, its session or the manual does not allow is refused in the words of both readers',()=>{
 const identity={path:'/commands/demo/set',signature:'r',parameters:[]} as any,catalog=(level:string)=>({entries:[{words:['demo','set'],signatures:[{reference:'r',access:{name:level}}]}]}) as any;
 const refused=(access:string[],level:string,method:string,allowed:string[])=>accessRefusal({refusedAccess:{rows:[{object:'D',method,access}]}} as any,{allowed:allowed.map(name=>({object:'D',method:name,parameters:{line:'device_cli'}}))} as any,catalog(level),identity,'D',method)!;
 const head=(level:string,method:string,basis:string)=>`命令“demo set”在锁定命令树里的级别是 ${level}，方法 ${method} 下发时所在的提示符不接受这一级别的命令（${basis}），设备会以语法错误拒绝；`;
 saidToBoth([refused(['CLI_LEVEL_CONFIG'],'CLI_LEVEL_CONFIG','cmd_enable',['cmd_enable','cmd_eng','cmd_config']),refused([],'CLI_LEVEL_ENGINEER','cmd_config',['cmd_config']),refused(['CLI_LEVEL_USER'],'CLI_LEVEL_USER','cmd_config',['cmd_config'])],[
  head('CLI_LEVEL_CONFIG','cmd_enable','执行器规则 refused_access')+'这台设备上可以下发它的方法：cmd_config、cmd_eng',
  head('CLI_LEVEL_ENGINEER','cmd_config','命令级别默认约束（CLI_LEVEL_ENGINEER 须走 cmd_eng）')+'这台设备的 profile.allowed 当前未开放 D.cmd_eng，不能下发 CLI_LEVEL_ENGINEER 级别命令；由执行器规则或环境配置的维护者开放 cmd_eng 后重新创建运行',
  head('CLI_LEVEL_USER','cmd_config','执行器规则 refused_access')+'这台设备上没有声明可以下发它的方法，缺的是执行器规则的方法声明，由执行器规则的维护者补',
 ]);
 const scoped=(policy:object,segment:any)=>globalOnlyRefusal({read_only:[],inverse_rules:[],...policy} as any,{entries:[{words:['demo','set'],section_paths:[['系统管理','授权']]}]} as any,identity,'demo set 5',segment)!;
 saidToBoth([scoped({global_only_prefixes:['/commands/demo']},'blue'),scoped({global_only_sections:[['系统管理']]},{named:false})],[
  '命令“demo set 5”在 segment=blue 会话中不允许执行：命中产品规则 global_only_prefixes（/commands/demo），仅允许在 segment=null 会话执行',
  '命令“demo set 5”在 未指名分区 会话中不允许执行：命中产品规则 global_only_sections（系统管理），仅允许在 segment=null 会话执行',
 ]);
 const switched=(...route:[boolean?,boolean?])=>sessionTransitionRefusal({read_only:[],inverse_rules:[],session_transition_prefixes:['/commands/demo']} as any,identity,'demo set 5','D','cmd','/steps/3',...route)!;
 const hit='D.cmd 收到命令“demo set 5”（路径 /commands/demo/set），命中产品规则 session_transition_prefixes（/commands/demo）';
 saidToBoth([switched(true),switched(false,true),switched()],[`位置 /steps/3 调用 ${hit}。分区方法只允许不切换会话模式或身份的命令`,`位置 /steps/3 调用 ${hit}。全局方法只允许不切换会话模式或身份的命令`,`位置 /steps/3 受管会话调用 ${hit}；受管 execution_context 会话仅允许不含会话模式或身份切换前缀的命令`]);
 const claim=(quote:string,rules:object[])=>({commands:['demo set'],parameter:'name',reference:'tree:x',row:quote,rules:rules.map(rule=>({...rule,quote}))}) as any,named={path:'/commands/demo/set',parameters:[{name:'name',type:{catalog_type:'string'},parsed:{kind:'text',value:'a b'}}]} as any;
 const many=['max_bytes','max_characters'].map(kind=>({kind,limit:2})),marks=[{kind:'allowed_specials',characters:['_']},{kind:'forbidden_characters',characters:[' ']},{kind:'not_at_start',characters:['a']},{kind:'not_at_end',characters:['b']},{kind:'no_whitespace'}];
 const said=valueDomainMessages(named,[claim('不超过2个字符，不能有空格',[...many,...marks])]);
 assert.equal(said.length,1);assert.match(said[0]!.message,/^命令“demo set”的参数 name 的取值“a b”不符合手册对这个参数的说明。状态未确认，判断错误。原因还没查清，长度 3 个字节，手册写的上限是 2 个字节（手册写：“不超过2个字符，不能有空格”）；.*；另有 2 条。下一步由编写模型改成符合手册说明的取值；认为手册解读有误时，请管理员检查。证据是上述手册原句，决定者是模型$/);
 saidToBoth(said,[said[0]!.message]);assert.match(said[0]!.english,/^the value "a b" of parameter name of the command "demo set" does not fit what the manual says of this parameter: it has 3 bytes, and the manual allows at most 2 \(the manual: "不超过2个字符，不能有空格"\); .*; and 2 more\. /);
});
