import { isLegacyGlobalRoute, type VerifiedScope, legacyCall } from './partition-route.ts';
import { executionContextGaps } from './managed-sessions.ts';
import {callBoundaryGaps,type CallBoundaryGap} from './call-boundaries.ts';
import {blockMeta,blockPointer} from './blocks.ts';
import {cellInput} from './cell-selection.ts';
import {CallFailure,isRecord} from './text.ts';
import {isCommandTemplate} from './cell-commands.ts';
import {blockGraphGaps,captureLifecycleGaps} from './block-checks.ts';
import {blockRuntimeGaps,assertionTarget,assertionCells,runtimeBlocks,stepOps} from './block-runtime.ts';
import {prepareRestores} from './block-restore.ts';
import {commandObligations,definitionKey,type RunnerCovered,type UndoOfPlan} from './command-obligations.ts';
import {deviceCommandLines,engineeringReadStepIndexes,planCommands} from './plan-commands.ts';
import {readCommandPolicy} from './generated/skills/command-tools/command-check/command-policy.ts';
// One authority boundary is shared by checks, generation, workbook verification and dispatch.
import { destructiveHit, runtimeMethod, scopeAllows, type RuntimeContract } from './runtime-contract.ts';
import type { RuntimeProfile } from './profile.ts';
import {readSlots, type PlanSlots} from './slots.ts';
import {bindArguments,hostProgramLine} from './binding.ts';
import {identityOf,identityKey,valueProblem,type Authority,type ValueType} from './typed-contract.ts';
import type {CommandIdentity} from '../../../../contracts/generated/shared-interfaces.ts';
import type {Verdict} from '../../../../contracts/generated/vocabulary.ts';
import {addressKey,addressValue} from './manifest.ts';
import {readonlyLinuxRefusal} from './readonly-linux.ts';
import {scriptGaps} from './script-method.ts';
/** message: what the Hub keeps and shows, in Chinese. english: the same for the model that writes the plan. */
export interface AuthorityGap { document: string; pointer: string; message: string; english: string; verdict?:Verdict;obligation?:Record<string,unknown>;requested?:CallBoundaryGap['requested'];allowed_calls?:CallBoundaryGap['allowed_calls'];allowed_seats?:string[];step_pointer?:string;requested_output?:string;allowed_output_ids?:string[];expected_output?:string }
export function replacedIdentity(identity:CommandIdentity,slots:PlanSlots):CommandIdentity {
 const out=structuredClone(identity);for(const p of out.parameters)if(p.parsed.kind==='address'&&(p.parsed.value.kind==='ipv4'||p.parsed.value.kind==='ipv6')){const original=p.parsed.value.value;const replacement=slots.replacements.find(r=>addressKey(r.case)===addressKey(original));if(replacement){p.parsed.value.value=replacement.bed;p.raw=replacement.bed;}}return out;
}
export function typedAuthorityGaps(contract: RuntimeContract, profile: RuntimeProfile, slots: PlanSlots, known?:unknown,catalog?:unknown,caseTexts:readonly string[]=[],manifestSha?:string,services?:unknown,covered?:RunnerCovered[],executionContext?:VerifiedScope|null,sourceAtoms?:unknown,undosOfPlan?:UndoOfPlan[]): AuthorityGap[] {
 const blockGaps=blockRuntimeGaps(contract,profile,slots,catalog);
 const meta=blockMeta(slots);
 if(blockGaps.length&&(meta?.deferred.length||!runtimeBlocks(contract)||profile.block_model!==true))return blockGaps;
 const resolution=planCommands(contract,profile,slots,catalog,executionContext);
 const lexer=readCommandPolicy(isRecord(catalog)?catalog.policy:undefined)?.lexer;
 const contextOptions={contract,sourceAtoms,bedServices:services,executionRequirements:slots.execution_requirements,globalOnlyStepIndexes:resolution.globalOnlyStepIndexes,globalOnlyChangeIndexes:resolution.globalOnlyChangeIndexes};
 const globalWithEngineering=isLegacyGlobalRoute(executionContext)&&slots.steps.some(step=>step.method==='cmd_eng');
 const callGaps=callBoundaryGaps(contract,profile,slots);
 const contextGaps=globalWithEngineering?[]:executionContextGaps(profile,slots.steps,executionContext,contextOptions);
 const gaps:AuthorityGap[]=[...blockGaps,...callGaps,...contextGaps,...captureLifecycleGaps(contract,profile,slots),...scriptGaps(contract,profile,slots)];const note=(pointer:string,message:string,english:string,verdict:Verdict='inconc')=>gaps.push({document:'contract',pointer,message,english,verdict});
 gaps.push(...resolution.problems);gaps.push(...prepareRestores(contract,profile,slots,catalog,resolution.byPointer,manifestSha));gaps.push(...blockGraphGaps(contract,profile,slots,catalog,resolution.byPointer,services));const knownIds=Array.isArray(known)?known.map(item=>identityOf(item,lexer)):known===undefined?[]:null;
 const keys=new Set((knownIds??[]).filter((i):i is CommandIdentity=>i!==null).map(i=>definitionKey(replacedIdentity(i,slots))));
 for(const [index,step]of slots.steps.entries()){
  const at=`/steps/${index}`,entry=runtimeMethod(contract,step.object,step.method),allowed=profile.allowed.find(p=>p.object===step.object&&p.method===step.method);
  if(!entry||!allowed)continue;
  const a=entry.authority;if(!a){note(entry.sourcePointer??at,'缺 runtime-contract@2 的类型、角色闭集、效果表和来源引用；旧合约一律未检查',`the contract does not give ${step.object}.${step.method} the types, closed roles, effects and source references of runtime-contract@2; under an older contract nothing is checked`);continue;}
  const bound=bindArguments(entry,step,at,new Set(Object.entries(allowed.parameters).filter(([,role])=>role==='executor_return').map(([name])=>name)));for(const problem of bound.problems)note(problem.pointer,problem.message,problem.english,'fail');
  const omitted=new Set(allowed.unsupplied??[]);
  for(const v of bound.values){if(omitted.has(v.name)){note(v.pointer,`参数 ${v.name} 已声明永不传入`,`parameter ${v.name} is declared as one that is never passed`,'fail');continue;}const p=a.parameters[v.name];if(!p){note(v.pointer,`参数 ${v.name} 的原合约类型与角色未声明`,`the contract declares no type and no role of parameter ${v.name}`);continue;}if(allowed.parameters[v.name]!==p.role){note(v.pointer,`参数 ${v.name} 的配置角色不等于合约闭集声明`,`the role that the profile gives parameter ${v.name} is not the one that the contract declares`,'fail');continue;}
   const kind=p.type.address_kind??p.type.declaration.catalog_type;if((kind==='ipv4'||kind==='ipv6')&&typeof a.roles[p.role]?.bed_member!=='boolean')note(v.pointer,'地址角色缺 bed_member 用途声明','the role of this address has no declaration of bed_member');
   const problem=cellInput(step)&&v.pointer===at+'/args/0'?null:valueProblem(p.type,v.value);if(problem)note(v.pointer,problem.message,problem.english,'fail');
   if(p.role==='device_readonly_shell'){const refusal=readonlyLinuxRefusal(String(v.value));if(refusal)note(v.pointer,refusal.message,refusal.english,'fail');}
   if(p.role==='device_cli'){
    if(knownIds===null||knownIds.some(i=>i===null)){note(v.pointer,'用例声明身份结构未检查；修正 case_index 的明确声明后重检','the command identities that the case declares could not be read; correct the declarations in case_index, then check again');continue;}
    const parsed=resolution.byPointer.get(v.pointer)?.identity;const matches=parsed?[parsed]:[];
    if(matches.length!==1)continue;
    const identity=matches[0];if(step.cleanup!==true&&knownIds.length&&!keys.has(definitionKey(identity)))note(v.pointer,'自动化用例的命令与测试用例明确声明的命令身份不一致（已计入显式类型化替换）','this command has none of the command identities that the case declares (its typed replacements are taken into account)','fail');
    const destroys=destructiveHit(contract,identity.path);
    if(destroys!==null)note(v.pointer,`破坏性命令不派发：${identity.path} 命中执行器合约的破坏性命令声明（${destroys.message}；来源 ${contract.destructive!.source}@${contract.destructive!.sha256.slice(0,12)}）。测试环境是共享的，用例不重启、不关机、不整机清配，也不让别人登录不上；改用对象级的配置，用 no 形式撤销`,`a destructive command is not sent: ${identity.path} falls under what the contract declares as destructive (${destroys.english}; source ${contract.destructive!.source}@${contract.destructive!.sha256.slice(0,12)}). The test environment is shared: a case does not restart it, shut it down, clear its whole configuration or lock the others out. Configure single objects and undo them with the no form`,'fail');
    else if(!a.effects.some(e=>e.commands!==undefined?scopeAllows(contract,e,identity.path)&&e.commands.some(i=>!isCommandTemplate(identity)&&identityKey(replacedIdentity(i,slots))===identityKey(identity)):scopeAllows(contract,e,identity.path))){
     const unresolved=isCommandTemplate(identity)&&a.effects.some(effect=>scopeAllows(contract,effect,identity.path)&&effect.commands?.some(candidate=>definitionKey(candidate)===definitionKey(identity)));
     const outside='the complete command is not within both the command_scope and the listed commands that the contract allows';
     note(v.pointer,unresolved?'效果只允许逐条完整值，单格模板的实际值尚未取得':contract.destructive===undefined?'完整命令身份不在合约声明范围与逐条允许集合的交集；合约也没有破坏性命令声明，设备命令不能按命令树放行':'完整命令身份不在合约声明范围与逐条允许集合的交集',unresolved?'the contract allows only the complete values it lists, and the value of the selected cell is not known yet':contract.destructive===undefined?`${outside}; the contract declares no destructive commands either, so the command tree alone does not open a device command`:outside,unresolved?'inconc':'fail');
    }
    for(const parameter of identity.parameters)if(parameter.parsed.kind==='address'&&(parameter.parsed.value.kind==='ipv4'||parameter.parsed.value.kind==='ipv6')){const role=commandRole(a,identity,parameter.position,parameter.role?.name);if(role&&typeof a.roles[role]?.bed_member!=='boolean')note(v.pointer,`命令参数位置 ${parameter.position} 的合约角色 ${role} 缺 bed_member 用途声明`,`role ${role}, which the contract gives the command parameter at position ${parameter.position}, has no declaration of bed_member`);}
   }
  }
 }
 const ops=meta?[]:stepOps(contract,profile);
 for(const [i,expect]of slots.expects.entries()){
  if(!meta&&expect.op!==undefined&&!ops.includes(expect.op)){note(`/expects/${i}/op`,`op 收到 ${expect.op}；本次运行的执行器在 expects 里能做的检查：${[...ops,'不写 op（找到这段文字）'].join('、')}`,`op received ${JSON.stringify(expect.op)}; the executor of this run carries out in expects: ${[...ops,'no op (the text is found)'].join(', ')}`);continue;}
  const target=assertionTarget(contract,profile,expect),entry=target?.entry,a=entry?.authority,name=target?Object.keys(target.call.parameters).find(name=>target.call.parameters[name]==='literal_assertion'):null;
  if(!a||!name||!a.parameters[name]){if(!meta||target)note(entry?.sourcePointer??'/entries','断言方法缺类型、角色或效果依据','the contract gives the assertion method no type, role or effect');}
  else{if(a.parameters[name].role!=='literal_assertion')note(`/expects/${i}`,'断言角色不等于原合约声明','the role of the assertion is not the one that the contract declares','fail');if(!expect.register){const problem=valueProblem(a.parameters[name].type,assertionCells(expect,target!).g);if(problem)note(`/expects/${i}/text`,problem.message,problem.english,'fail');}if(expect.count!==undefined&&target){const countName=Object.keys(target.call.parameters).find(name=>target.call.parameters[name]==='checkpoint_count');if(countName&&a.parameters[countName]){const problem=valueProblem(a.parameters[countName].type,expect.count);if(problem)note(`/expects/${i}/count`,problem.message,problem.english,'fail');}}}
 }
 const discharged:RunnerCovered[]=[],byPlan:UndoOfPlan[]=[];
 gaps.push(...commandObligations((cleanupOperations(contract,profile,slots,resolution.answers)),slots,catalog,caseTexts,contract.cleanup,discharged,undefined,contract.cellOutputType,resolution.byPointer,path=>destructiveHit(contract,path)!==null,byPlan));
 // An engineering read supplements a legacy global action only after the command, role, effect and cleanup checks of its own step pass.
 // A gap of another step still refuses the plan, but says nothing about the method of this one.
 if(globalWithEngineering){
  const found=gaps.map(gap=>blockPointer(slots,gap.pointer)+'/');
  const reads=new Set([...engineeringReadStepIndexes(contract,profile,slots,resolution)].filter(index=>{const own=blockPointer(slots,`/steps/${index}`)+'/';return !found.some(pointer=>pointer.startsWith(own));}));
  gaps.splice(blockGaps.length+callGaps.length,0,...executionContextGaps(profile,slots.steps,executionContext,{...contextOptions,engineeringReadStepIndexes:reads}));
 }
 covered?.push(...discharged.map(row=>({...row,pointer:blockPointer(slots,row.pointer)})));
 const place=(row:UndoOfPlan):number=>Number(row.pointer.split('/')[2]);
 undosOfPlan?.push(...byPlan.sort((a,b)=>place(a)-place(b)).map(row=>({...row,...(row.undo===undefined&&legacyCall(contract,profile,slots.steps[place(row)]!)?.partition?{in_partition:true as const}:{}),pointer:blockPointer(slots,row.pointer),...(row.undo_pointer===undefined?{}:{undo_pointer:blockPointer(slots,row.undo_pointer)})})));
 return gaps.map(gap=>({...gap,pointer:blockPointer(slots,gap.pointer)}));
}
export function cleanupOperations(contract:RuntimeContract,profile:RuntimeProfile,slots:PlanSlots,answers:ReadonlySet<number>){return deviceCommandLines(contract,profile,slots,answers).map(({line,pointer,object,stepIndex,input_register})=>({line,pointer,object,cleanup:slots.steps[stepIndex].cleanup===true,...(input_register!==undefined?{input_register}:{})}));}
function commandRole(a:Authority,i:Pick<CommandIdentity,'signature'>,position:number,native?:string):string|null {
 const declared=a.effects.flatMap(e=>e.command_roles.filter(b=>b.signature===i.signature&&b.position===position).map(b=>b.role));
 if(native&&a.roles[native]&&a.effects.some(e=>e.roles.includes(native)))declared.push(native);
 const roles=[...new Set(declared)];return roles.length===1?roles[0]:null;
}
function bpfAddresses(text:string):Array<{value:string;kind:'ipv4'|'ipv6'}>{
 const found:Array<{index:number;end:number;value:string;kind:'ipv4'|'ipv6'}>=[];
 for(const m of text.matchAll(/(?<![0-9a-fA-F:./])(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F:.]*(?![0-9a-fA-F:./])/g)){
  const raw=m[0];
  if(addressValue('ipv6',raw)!==null)found.push({index:m.index,end:m.index+raw.length,value:raw,kind:'ipv6'});
 }
 for(const m of text.matchAll(/(?<![0-9./])\d{1,3}(?:\.\d{1,3}){3}(?![0-9./])/g)){
  const start=m.index,end=start+m[0].length;
  if(found.some(span=>start>=span.index&&end<=span.end))continue;
  if(addressValue('ipv4',m[0])!==null)found.push({index:start,end,value:m[0],kind:'ipv4'});
 }
 return found.sort((a,b)=>a.index-b.index).map(({value,kind})=>({value,kind}));
}
export interface AddressUse {value:string|number|null;kind:string;bed_member:boolean|undefined;pointer:string;input_register?:string;/** The mask or prefix length the command writes right after the address, as it is written. */mask?:string}
/** Typed address positions; a command address whose position has no declared role is checked like an environment member, where the author's own addresses are kept and disclosed (decisions 114, 115). */
export function typedAddressUses(contract:RuntimeContract,profile:RuntimeProfile,slots:PlanSlots,catalog?:unknown,executionContext?:VerifiedScope|null):AddressUse[]{
 // Flat callers keep their existing boundary; a block carrier must be lowered even when its steps is empty.
 if(slots.blocks?.length){
  const parsed=readSlots(slots);
  if(!parsed.ok)throw new CallFailure("invalid_parameters", '类型化地址检查需要结构完整的自动化用例：'+parsed.problems.map(problem=>problem.pointer+' '+problem.message).join('；'), "按返回的问题位置修正自动化用例的 blocks 结构，再执行类型化地址检查");
  slots=parsed.slots;
 }
 const resolved=planCommands(contract,profile,slots,catalog,executionContext);
 const uses:AddressUse[]=[];
 const put=(type:ValueType,value:string|number,a:Authority,role:string,pointer:string)=>{const kind=type.address_kind??type.declaration.catalog_type;if(kind==='ipv4'||kind==='ipv6'||kind==='mask'||kind==='ipv4_prefix'||kind==='ipv6_prefix')uses.push({value,kind,bed_member:a.roles[role]?.bed_member,pointer});};
 const deferred=(kind:string,member:boolean|undefined,pointer:string,register:string)=>{if(member!==false)uses.push({value:null,kind,bed_member:member,pointer,input_register:register});};
 const entries=isRecord(catalog)?Array.isArray(catalog.authority_entries)?catalog.authority_entries:Array.isArray(catalog.entries)?catalog.entries:[]:[];
 for(const [index,step]of slots.steps.entries()){
  const entry=runtimeMethod(contract,step.object,step.method),a=entry?.authority;if(!entry||!a)continue;
  const at=blockMeta(slots)&&step.origin?'/data'+step.origin:`/data/steps/${index}`;
  for(const v of bindArguments(entry,step,at).values){
   const param=a.parameters[v.name];if(!param)continue;
   const input=cellInput(step)&&v.pointer.endsWith('/args/0'),kind=param.type.address_kind??param.type.declaration.catalog_type;
   if(!input)put(param.type,v.value,a,param.role,v.pointer);
   else if(kind==='ipv4'||kind==='ipv6')deferred(kind,a.roles[param.role]?.bed_member,v.pointer,step.input_register!);
   if(param.role==='host_shell')for(const effect of a.effects){
    const line=hostProgramLine(effect.allowed_programs,String(v.value),input);
    for(const address of line?.addresses??[])uses.push({value:address,kind:address.includes(':')?'ipv6':'ipv4',bed_member:true,pointer:v.pointer});
    if(line?.unknown_addresses?.length)deferred('address',true,v.pointer,step.input_register!);
   }
   if(step.method==='capture_start'&&(param.role==='packet_filter'||v.name==='bpf')&&typeof v.value==='string'&&v.value){
    const member=a.roles[param.role]?.bed_member??true;
    for(const addr of bpfAddresses(v.value))uses.push({value:addr.value,kind:addr.kind,bed_member:member,pointer:v.pointer});
   }
   if(param.role==='device_cli'){
    const identity=resolved.byPointer.get(`/steps/${index}`+v.pointer.slice(at.length))?.identity;if(!identity)continue;
    for(const parameter of identity.parameters){
     const role=commandRole(a,identity,parameter.position,parameter.role?.name),member=role?a.roles[role]?.bed_member:true,pointer=v.pointer+'/command_parameters/'+parameter.position;
     const next=identity.parameters.find(other=>other.position===parameter.position+1)?.parsed;
     const mask=next?.kind==='address'?next.value.kind==='mask'?String(next.value.value):undefined:next?.kind==='text'||next?.kind==='int'?String(next.value):undefined;
     if(parameter.parsed.kind==='address')uses.push({value:parameter.parsed.value.value,kind:parameter.parsed.value.kind,bed_member:member,pointer,...(mask===undefined?{}:{mask})});
     else if(parameter.parsed.kind==='runtime_cell'){
      const declarations=entries.filter(isRecord).flatMap(row=>Array.isArray(row.signatures)?row.signatures.filter(isRecord).filter(signature=>signature.reference===identity.signature).map(signature=>Array.isArray(signature.params)?signature.params[parameter.position]:null):[]);
      if(declarations.length&&declarations.every(declaration=>isRecord(declaration)&&(declaration.type==='ipv4'||declaration.type==='ipv6')))deferred('address',member,pointer,parameter.parsed.register);
     }
    }
   }
  }
 }
 for(const [index,expect]of slots.expects.entries()){const target=assertionTarget(contract,profile,expect),a=target?.entry.authority,name=target?Object.keys(target.call.parameters).find(n=>target.call.parameters[n]==='literal_assertion'):null;if(a&&name&&a.parameters[name])put(a.parameters[name].type,expect.text,a,a.parameters[name].role,`/data/expects/${index}/text`);}
 return uses;
}
const DOC_LABELS: Readonly<Record<string, string>> = { blocks: '编写块步骤', catalog: '产品命令手册', contract: '执行器规则' };
const oneBased = (raw: string | undefined): number | null => {
 if (!raw || !/^(?:0|[1-9]\d*)$/.test(raw)) return null;
 const n = Number(raw);
 return Number.isSafeInteger(n) && n < Number.MAX_SAFE_INTEGER ? n + 1 : null;
};
export function humanGapLocation(document: string, pointer: string): string {
 const doc = DOC_LABELS[document] ?? '原合约与手册检查';
 const parts = pointer === '' ? [] : pointer.startsWith('/') ? pointer.slice(1).split('/') : [];
 if (!parts.length) return doc;
 if (parts[0] === 'blocks') {
  const block = oneBased(parts[1]);
  if (block === null) return '编写块步骤';
  if (parts[2] === 'call') {
   if (parts[3] === 'args') {
    const arg = oneBased(parts[4]);
    if (arg !== null) {
     const param = parts[5] === 'command_parameters' ? oneBased(parts[6]) : null;
     return param !== null ? `第 ${block} 块调用步骤第 ${arg} 个参数的第 ${param} 个命令参数` : `第 ${block} 块调用步骤第 ${arg} 个参数`;
    }
   }
   if (parts[3] === 'keywords') return `第 ${block} 块调用步骤的命名参数`;
   return `第 ${block} 块的调用步骤`;
  }
  const field = `（/${parts.slice(2).join('/')}）`;
  if (parts[2] === 'select') {
   const row = parts[3] === 'where' ? oneBased(parts[4]) : null;
   return row !== null ? `第 ${block} 块的第 ${row} 条选行条件${field}` : `第 ${block} 块的选行条件${field}`;
  }
  if (parts[2] === 'table') return `第 ${block} 块的表格设置${field}`;
  if (parts[2] === 'assertions') {
   const assertion = oneBased(parts[3]);
   return assertion !== null ? `第 ${block} 块的第 ${assertion} 条断言` : `第 ${block} 块的断言`;
  }
  return parts.length > 2 ? `第 ${block} 块${field}` : `第 ${block} 块`;
 }
 if (parts[0] === 'block_context') {
  const label: Readonly<Record<string, string>> = { preconditions: '预置条件声明', causal_links: '因果声明', responders: '应答者声明' };
  const index = oneBased(parts[2]);
  if (label[parts[1]] === undefined) return doc;
  return index === null ? `${label[parts[1]]}（${pointer}）` : `${label[parts[1]]}第 ${index} 条（${pointer}）`;
 }
 if (parts[0] === 'steps') {
  const step = oneBased(parts[1]);
  let loc = '执行步骤';
  if (step !== null) {
   if (parts[2] === 'args') {
    const arg = oneBased(parts[3]);
    if (arg !== null) {
     const param = parts[4] === 'command_parameters' ? oneBased(parts[5]) : null;
     loc = param !== null ? `第 ${step} 步第 ${arg} 个参数的第 ${param} 个命令参数` : `第 ${step} 步第 ${arg} 个参数`;
    } else loc = `第 ${step} 步`;
   } else if (parts[2] === 'keywords') loc = `第 ${step} 步的命名参数`;
   else loc = `第 ${step} 步`;
  }
  return document === 'catalog' || document === 'contract' ? `${doc}・${loc}` : loc;
 }
 if (parts[0] === 'expects') {
  const assertion = oneBased(parts[1]);
  return assertion !== null ? `第 ${assertion} 条断言（${doc}）` : `断言配置（${doc}）`;
 }
 if (parts[0] === 'entries') return '产品命令手册条目';
 return doc;
}
export const authorityRecovery = (gaps: readonly AuthorityGap[]): string => {
 const repair=gaps.some(gap=>gap.verdict==='fail')?'当前运行者按上述位置和未完成义务补齐作者命令、合法参数及逆序清理，再重新验证；不能改动已冻结的执行器配置来绕过':'当前运行者按上述位置请求产品包、合约或测试环境的管理员补齐相应事实；产品命令规则更新后，由管理员重新生成该构建的手册和命令树，再新建运行';
 return `缺少原合约的类型与效果事实或不符合显式授权：${gaps.map(gap => `${humanGapLocation(gap.document, gap.pointer)}：${gap.message}`).join('；')}。下一步：${repair}；按现行执行器规则检查。不能改动已冻结的执行器配置来绕过。Hub 为缺失事实绑定具名对象与期限；当前不生成或派发自动化用例 Excel。`;
};
