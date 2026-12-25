// Device CLI parameters are identified by the frozen runtime contract/profile roles. Only whole grammar parses
// over the Hub-supplied locked catalog produce identities; source case declarations are a separate constraint.
import {compileGrammar,commandIdentity,parseCommandState,commandTokens,type CommandDefinition} from './generated/skills/command-tools/command-check/grammar.ts';
import {isRecord} from './text.ts';
import {bindArguments} from './binding.ts';
import {cellInput} from './cell-selection.ts';
import {commandTemplate,isCommandTemplate,resolvedKey,templateLexerRefusal,type CommandTemplate,type ResolvedCommand} from './cell-commands.ts';
import {destructiveHit,refusedAccess,runtimeMethod,type RuntimeContract} from './runtime-contract.ts';
import {runtimeBlocks} from './block-runtime.ts';
import {blockPointer} from './blocks.ts';
import {isLegacyGlobalRoute,isLegacyRoute,isPartitionRoute,legacyCall,type PartitionRoute,type VerifiedScope} from './partition-route.ts';
import {managedSession} from './managed-sessions.ts';
import type {RuntimeProfile} from './profile.ts';
import type {PlanSlots,PlanStep} from './slots.ts';
import {identityOf,identityKey} from './typed-contract.ts';
import {isGlobalOnlyCommand,isSessionTransitionCommand,readCommandPolicy,pathSegments,signatureAccess,within,writesConfiguration,type CommandPolicy,type Confirmation} from './generated/skills/command-tools/command-check/command-policy.ts';
import {readValueDomainClaims,valueDomainRefusals,TEXT_PARAMETER_TYPES,type ValueDomainClaim} from './generated/skills/command-tools/command-check/value-domain.ts';
import {clip} from './text.ts';
import type {Refusal} from './generated/skills/command-tools/command-check/grammar.ts';
import type {CommandIdentity} from '../../../../contracts/generated/shared-interfaces.ts';
import type {CatalogEntry} from '../../../../contracts/src/tables.ts';
import type {CommandParseStatus,Verdict} from '../../../../contracts/generated/vocabulary.ts';
type CommandVerdict = Extract<Verdict, 'inconc' | 'fail'>;
export interface CommandCatalog {policy?:unknown;authority_entries?:CatalogEntry[];root:string;complete:boolean;entries:CatalogEntry[];covered_lines?:string[];value_domains?:unknown[]}
/** message is for the people who read the Hub, english for the model that writes the plan. Only the reason why the catalog is missing has no english: it is passed on as it came, from the Hub's selection in Chinese and from the local one in English. */
export interface CommandProblem {document:string;pointer:string;message:string;english:string;verdict:CommandVerdict}
/** The locked parse of one command parameter. A text repeated in a different session need not resolve to the same signature. */
export interface ParsedCommandAt {line:string;identity:ResolvedCommand;segmentScope:boolean;scopeKey?:string}
/** Device CLI values of the plan; `answers` are the indexes of confirmation answer steps, which are dialogue, not commands. */
export function deviceCommandLines(contract:RuntimeContract,profile:RuntimeProfile,slots:PlanSlots,answers:ReadonlySet<number>=new Set()):Array<{line:string;pointer:string;object:string;method:string;input_register?:string;stepIndex:number}>{
 const lines:Array<{line:string;pointer:string;object:string;method:string;input_register?:string;stepIndex:number}>=[];
 for(const [index,step]of slots.steps.entries()){if(answers.has(index))continue;const entry=runtimeMethod(contract,step.object,step.method),allowed=profile.allowed.find(call=>call.object===step.object&&call.method===step.method);if(!entry||!allowed)continue;for(const value of bindArguments(entry,step,`/steps/${index}`).values)if(allowed.parameters[value.name]==='device_cli'&&typeof value.value==='string')lines.push({line:value.value,pointer:value.pointer,object:step.object,method:step.method,stepIndex:index,...(cellInput(step)&&value.pointer.endsWith('/args/0')?{input_register:step.input_register}:{})});}
 return lines;
}
/** What the product declares of a device line that asks for a confirmation (command-policy@1); undefined where it declares nothing. */
export function confirmationOf(policy:CommandPolicy|null,line:string):Confirmation|undefined{
 const tokens=commandTokens(line,policy?.lexer);
 return tokens?policy?.confirmations?.find(row=>{const words=pathSegments(row.command_prefix)!.slice(1).map(decodeURIComponent);return words.length<=tokens.length&&words.every((word,i)=>tokens[i].value===word&&!tokens[i].quoted);}):undefined;
}
/** The parameter by which a method takes the text at which the executor goes on, instead of at the prompt of the device; undefined where it takes none. */
export function promptParameter(contract:RuntimeContract,profile:RuntimeProfile,object:string,method:string):string|undefined{
 const authority=runtimeMethod(contract,object,method)?.authority,allowed=profile.allowed.find(call=>call.object===object&&call.method===method);
 return allowed&&Object.keys(allowed.parameters).find(name=>allowed.parameters[name]==='runner_option'&&!allowed.unsupplied?.includes(name)&&authority?.parameters[name]?.type.declaration.name==='runner_prompt');
}
/**
 * The steps that answer a question of the device. An answer is dialogue: it is not parsed against the catalog and has no cleanup obligation. It is the very next step behind the one that asks, on the same object and method, in the same
 * session and the same section, and holds nothing else but options of the executor.
 * Behind a command under a declared confirmation it is the declared answer, and the command has to pass the declared prompt as its runner prompt: without it the device waits inside the dialogue.
 * A product declares few of the commands that ask. Behind any other step whose runner prompt the plan sets, the answer is a plain word that is no command of the tree (`isCommand`): with the prompt the plan says that the device asks there,
 * and a device that asks nothing after all has no command of that name. A command of the tree stays one there, and a word that the contract calls destructive is no answer. A prompt without an answer behind it is refused.
 */
export function confirmationSteps(contract:RuntimeContract,profile:RuntimeProfile,slots:Pick<PlanSlots,'steps'>,policy:CommandPolicy|null,isCommand:(word:string)=>boolean):{answers:Set<number>;problems:CommandProblem[]}{
 const answers=new Set<number>(),problems:CommandProblem[]=[];
 const refuse=(pointer:string,message:string,english:string)=>problems.push({document:'catalog',pointer,message,english,verdict:'fail'});
 const isAnswer=(line:string)=>/^[\p{L}\p{N}]+$/u.test(line)&&!isCommand(line)&&destructiveHit(contract,'/commands/'+encodeURIComponent(line))===null;
 const steps=slots.steps.map((step,index)=>{
  const entry=runtimeMethod(contract,step.object,step.method),allowed=profile.allowed.find(call=>call.object===step.object&&call.method===step.method);
  if(!entry||!allowed)return null;
  const values=bindArguments(entry,step,`/steps/${index}`).values,asks=promptParameter(contract,profile,step.object,step.method),roleOf=(value:typeof values[number])=>allowed.parameters[value.name];
  const command=values.find(value=>roleOf(value)==='device_cli'&&typeof value.value==='string'),session=values.find(value=>roleOf(value)==='execution_context')?.value;
  return {step,command,prompt:values.find(value=>value.name===asks),session,alone:values.every(value=>value===command||roleOf(value)==='runner_option'||roleOf(value)==='execution_context')};
 });
 for(const [index,row]of steps.entries()){
  // An answer is no command that the product can have declared. It may meet a question of its own.
  const declared=row?.command&&!answers.has(index)?confirmationOf(policy,String(row.command.value)):undefined;
  if(!row?.command||!declared&&!row.prompt)continue;
  const next=steps[index+1],line=next?.command?String(next.command.value):null;
  const follows=line!==null&&next!.alone&&next!.step.object===row.step.object&&next!.step.method===row.step.method&&next!.session===row.session&&(next!.step.cleanup===true)===(row.step.cleanup===true);
  const answered=follows&&(declared?line===declared.answer:isAnswer(line!));
  if(answered)answers.add(index+1);
  if(declared&&(row.prompt?.value!==declared.prompt||!answered))refuse(`/steps/${index}`,`该命令需要设备确认：执行器提示符参数写 ${declared.prompt}，紧接着下一步在同一对象用同一方法只写应答 ${declared.answer}`,`this command needs a confirmation on the device: the prompt parameter of the executor is ${JSON.stringify(declared.prompt)}, and the very next step, on the same object with the same method, holds only the answer ${JSON.stringify(declared.answer)}`);
  if(!declared&&!answered)refuse(row.prompt!.pointer,`执行器提示符参数表示设备在这里提问，执行器等到这段文字就往下走，所以紧接着的下一步要在同一对象用同一方法只写应答：由字母和数字组成的一个词，既不是锁定命令树里的命令，也不是执行器规则声明的破坏性命令。${line===null?'这里后面没有设备命令行':`下一步是“${line}”`}。设备在这里不提问时，去掉该参数`,
   `the prompt parameter tells the executor to go on at a question of the device, so the very next step, on the same object with the same method, holds only the answer: one word of letters and digits that is neither a command of the locked command tree nor declared as destructive by the contract. ${line===null?'No device command follows here':`The next step is ${JSON.stringify(line)}`}. Where the device asks nothing at this command, remove the parameter`);
 }
 return {answers,problems};
}
export function implicitAccessRefused(level:string,method:string):boolean{
 if(level==='CLI_LEVEL_ENGINEER')return method!=='cmd_eng';
 if(level==='CLI_LEVEL_CONFIG')return method==='cmd_enable'||method==='cmd_seg_enable';
 return false;
}
export function accessRefusal(contract:RuntimeContract,profile:RuntimeProfile,catalog:CommandCatalog,identity:Pick<CommandIdentity,'path'|'signature'>,object:string,method:string):Refusal|null{
 const entry=catalog.entries.find(candidate=>isRecord(candidate)&&Array.isArray(candidate.words)&&'/commands/'+candidate.words.map(encodeURIComponent).join('/')===identity.path);
 const signature=entry?.signatures.find(candidate=>candidate.reference===identity.signature),level=signature?.access?.name;
 if(!level)return null;
 const declaredRefused=refusedAccess(contract,object,method).includes(level);
 const implicitRefused=!declaredRefused&&implicitAccessRefused(level,method);
 if(!declaredRefused&&!implicitRefused)return null;
 const expectedMethod=level==='CLI_LEVEL_ENGINEER'?'cmd_eng':level==='CLI_LEVEL_CONFIG'?(method==='cmd_seg_enable'?'cmd_seg_config':'cmd_config'):null;
 const others=profile.allowed.filter(call=>call.object===object&&call.method!==method&&Object.values(call.parameters).some(role=>role==='device_cli')&&!refusedAccess(contract,object,call.method).includes(level)&&!implicitAccessRefused(level,call.method)).map(call=>call.method).sort((a,b)=>(a===expectedMethod?-1:b===expectedMethod?1:0));
 const basis=declaredRefused?{message:'执行器规则 refused_access',english:'refused_access of the contract'}:{message:`命令级别默认约束（${level} 须走 ${expectedMethod}）`,english:`by default ${level} goes through ${expectedMethod}`};
 const available=others.length?{message:`这台设备上可以下发它的方法：${others.join('、')}`,english:`methods of this device that can send it: ${others.join(', ')}`}:expectedMethod?{message:`这台设备的 profile.allowed 当前未开放 ${object}.${expectedMethod}，不能下发 ${level} 级别命令；由执行器规则或环境配置的维护者开放 ${expectedMethod} 后重新创建运行`,english:`profile.allowed does not open ${object}.${expectedMethod}, so this device takes no ${level} commands; the maintainer of the contract or of the environment configuration opens ${expectedMethod}, then a new run is created`}:{message:'这台设备上没有声明可以下发它的方法，缺的是执行器规则的方法声明，由执行器规则的维护者补',english:'no method of this device is declared to send it: the contract lacks that declaration, and its maintainer adds it'};
 return {message:`命令“${entry!.words.join(' ')}”在锁定命令树里的级别是 ${level}，方法 ${method} 下发时所在的提示符不接受这一级别的命令（${basis.message}），设备会以语法错误拒绝；${available.message}`,
  english:`the command "${entry!.words.join(' ')}" is of level ${level} in the locked command tree, and the prompt at which method ${method} sends takes no commands of this level (${basis.english}): the device would refuse it as a syntax error; ${available.english}`};
}
function entrySectionPaths(catalog:CommandCatalog,path:string):string[][]{
 const out:string[][]=[],seen=new Set<string>();
 const sources=[...(Array.isArray(catalog.entries)?catalog.entries:[]),...(Array.isArray(catalog.authority_entries)?catalog.authority_entries:[])];
 for(const candidate of sources){
  if(!isRecord(candidate)||!Array.isArray(candidate.words))continue;
  if('/commands/'+candidate.words.map(encodeURIComponent).join('/')!==path)continue;
  const raw=(candidate as Record<string,unknown>).section_paths;
  if(!Array.isArray(raw))continue;
  for(const sp of raw){
   if(!Array.isArray(sp)||!sp.length||!sp.every((s):s is string=>typeof s==='string'&&s.length>0))continue;
   const key=JSON.stringify(sp);
   if(!seen.has(key)){seen.add(key);out.push(sp);}
  }
 }
 return out;
}
function stepSegment(contract:RuntimeContract,profile:RuntimeProfile,step:PlanStep|undefined,executionContext:VerifiedScope|null|undefined):string|PartitionRoute['segment']|null{
 if(!step)return null;
 if(isPartitionRoute(executionContext))return legacyCall(contract,profile,step)?.partition===true?executionContext.segment:null;
 const call=profile.allowed.find(row=>row.object===step.object&&row.method===step.method);
 if(call?.parameters.context==='execution_context'){
  const session=managedSession(profile,step.object,step.method,step.keywords.context);
  if(session)return session.segment;
 }
 if(!executionContext)return null;
 if(Array.isArray(executionContext)){
  const matched=executionContext.filter(part=>step.author_step_refs?.includes(part.atom_id));
  const segments=[...new Set(matched.map(part=>part.segment))];
  return segments.length===1?segments[0]!:null;
 }
 return executionContext.segment;
}
/** Only a resolved device session or the verified case scope distinguishes one cleanup from another. */
function stepScopeKey(profile:RuntimeProfile,step:PlanStep,scope:VerifiedScope|null|undefined,segment:string|PartitionRoute['segment']|null):string|undefined {
 const call=profile.allowed.find(row=>row.object===step.object&&row.method===step.method);
 const session=call?.parameters.context==='execution_context'?managedSession(profile,step.object,step.method,step.keywords.context):undefined;
 if(session)return JSON.stringify([session.segment,session.identity]);
 if(isLegacyRoute(scope))return JSON.stringify([segment,scope.identity]);
 if(scope&&!Array.isArray(scope))return JSON.stringify([scope.segment,scope.identity]);
 return undefined;
}
export function globalOnlyRefusal(policy:CommandPolicy|null,catalog:CommandCatalog,identity:Pick<ResolvedCommand,'path'>,line:string,segment:string|PartitionRoute['segment']):Refusal|null{
 const hit=isGlobalOnlyCommand(policy,identity.path,entrySectionPaths(catalog,identity.path));
 if(!hit)return null;
 const matched=hit.kind==='prefix'?{message:`global_only_prefixes（${hit.prefix}）`,english:`global_only_prefixes (${hit.prefix})`}:{message:`global_only_sections（${hit.section_path.join(' / ')}）`,english:`global_only_sections ("${hit.section_path.join(' / ')}")`};
 return {message:`命令“${line}”在 ${typeof segment==='string'?'segment='+segment:'未指名分区'} 会话中不允许执行：命中产品规则 ${matched.message}，仅允许在 segment=null 会话执行`,
  english:`the command "${line}" is not allowed in a session of ${typeof segment==='string'?'segment='+segment:'the unnamed partition'}: by the product's rule ${matched.english} it runs only in a session with segment=null`};
}
function isManagedExecutionStep(profile:RuntimeProfile,step:PlanStep|undefined):boolean{
 if(!step)return false;
 const call=profile.allowed.find(row=>row.object===step.object&&row.method===step.method);
 return call?.parameters.context==='execution_context';
}
export function sessionTransitionRefusal(policy:CommandPolicy|null,identity:Pick<ResolvedCommand,'path'>,line:string,object:string,method:string,pointer?:string,partitionRoute=false,legacyGlobalRoute=false):Refusal|null{
 const prefix=isSessionTransitionCommand(policy,identity.path);
 if(!prefix)return null;
 const at=pointer?`位置 ${pointer} `:'';
 const received=`the command "${line}" (path ${identity.path}) in the call ${object}.${method} falls under the product's rule session_transition_prefixes (${prefix}). `;
 if(partitionRoute||legacyGlobalRoute)return {message:`${at}调用 ${object}.${method} 收到命令“${line}”（路径 ${identity.path}），命中产品规则 session_transition_prefixes（${prefix}）。${partitionRoute?"分区":"全局"}方法只允许不切换会话模式或身份的命令`,english:`${received}The ${partitionRoute?'partition':'global'} methods take only commands that switch neither the mode nor the identity of the session`};
 return {message:`${at}受管会话调用 ${object}.${method} 收到命令“${line}”（路径 ${identity.path}），命中产品规则 session_transition_prefixes（${prefix}）；受管 execution_context 会话仅允许不含会话模式或身份切换前缀的命令`,english:`${received}A managed execution_context session takes only commands without a prefix that switches the mode or the identity of the session`};
}
export function deviceMethodRefusal(contract:RuntimeContract,profile:RuntimeProfile,object:string,method:string):Refusal|null{
 const blocks=runtimeBlocks(contract),outputs=blocks&&Array.isArray(blocks.output_methods)?blocks.output_methods.filter(isRecord):[];
 const declared=[...new Set(outputs.filter(row=>row.object===object&&typeof row.method==='string').map(row=>row.method as string))];
 if(!declared.length||declared.includes(method))return null;
 const usable=profile.allowed.filter(call=>call.object===object&&declared.includes(call.method)&&Object.values(call.parameters).some(role=>role==='device_cli')).map(call=>call.method);
 return {message:`设备命令行要用执行器规则为 ${object} 声明的设备方法下发（runtime.block_model.output_methods），方法 ${method} 不在其中；设备上的配置和观察都经这些方法下发。${usable.length?`这台设备上可以用：${usable.join('、')}`:'环境配置没有放行这些方法里能下发设备命令行的，缺的是环境配置的放行，由维护者补'}`,
  english:`a device command line goes through one of the methods the contract declares for ${object} (runtime.block_model.output_methods), and ${method} is none of them; both configuration and observation of a device go through these. ${usable.length?`This device has: ${usable.join(', ')}`:'The environment configuration opens none of them that sends a device command line; its maintainer has to open one'}`};
}
export function valueDomainMessages(identity:Pick<ResolvedCommand,'path'|'parameters'>,claims:readonly ValueDomainClaim[]):Refusal[]{
 const command=identity.path.split('/').slice(2).map(decodeURIComponent).join(' ');
 const parameters=identity.parameters.map(parameter=>({name:parameter.name,text:parameter.parsed.kind==='text'&&TEXT_PARAMETER_TYPES.includes(parameter.type.catalog_type??'')?parameter.parsed.value:null}));
 return valueDomainRefusals(command,parameters,claims).map(refusal=>{
  const shown=refusal.violations.slice(0,5),more=refusal.violations.length-shown.length;
  const told=shown.map(violation=>`${violation.message}（手册写：“${clip(violation.rule_quote,200)}”）`).join('；')+(refusal.violations.length>5?`；另有 ${refusal.violations.length-5} 条`:'');
  const said=shown.map(violation=>`${violation.english} (the manual: "${clip(violation.rule_quote,200)}")`).join('; ')+(more>0?`; and ${more} more`:'');
  return {message:`命令“${command}”的参数 ${refusal.parameter} 的取值“${clip(refusal.value,80)}”不符合手册对这个参数的说明。状态未确认，判断错误。原因还没查清，${told}。下一步由编写模型改成符合手册说明的取值；认为手册解读有误时，请管理员检查。证据是上述手册原句，决定者是模型`,
   english:`the value "${clip(refusal.value,80)}" of parameter ${refusal.parameter} of the command "${command}" does not fit what the manual says of this parameter: ${said}. Status unconfirmed: a model decided this on the sentences of the manual given here, and the cause is not established. Next: change the value to one that fits the manual; where the manual seems to be misread, an administrator checks it`};
 });
}
export function planCommands(contract:RuntimeContract,profile:RuntimeProfile,slots:PlanSlots,raw:unknown,executionContext?:VerifiedScope|null):{identities:CommandIdentity[];templates:ResolvedCommand[];byLine:Map<string,ResolvedCommand>;byPointer:Map<string,ParsedCommandAt>;problems:CommandProblem[];sessionTransitionProblems:CommandProblem[];catalog:CommandCatalog|null;answers:Set<number>;globalOnlyStepIndexes:Set<number>;globalOnlyChangeIndexes:Set<number>}{
 const policy=readCommandPolicy(isRecord(raw)?raw.policy:undefined);
 const lexer=policy?.lexer;
 const heads=new Set((isRecord(raw)&&Array.isArray(raw.entries)?raw.entries:[]).flatMap(entry=>isRecord(entry)&&Array.isArray(entry.words)&&entry.words.length===1?entry.words:[]));
 const dialogue=confirmationSteps(contract,profile,slots,policy,word=>heads.has(word));
 const lines=deviceCommandLines(contract,profile,slots,dialogue.answers),answers=dialogue.answers;
 const evidence=isRecord(raw)?{...(raw.policy!==undefined?{policy:raw.policy}:{}),...(Array.isArray(raw.authority_entries)?{authority_entries:raw.authority_entries}:Array.isArray(raw.entries)?{authority_entries:raw.entries}:{})}:{};
 const problems:CommandProblem[]=[...dialogue.problems],sessionTransitionProblems:CommandProblem[]=[],byLine=new Map<string,ResolvedCommand>(),byPointer=new Map<string,ParsedCommandAt>(),allTemplates:CommandTemplate[]=[],globalOnlyStepIndexes=new Set<number>(),globalOnlyChangeIndexes=new Set<number>();const note=(pointer:string,message:string,english:string,verdict:CommandVerdict='inconc')=>problems.push({document:'catalog',pointer,message,english,verdict});
 const declarations=(identities:CommandIdentity[]):void=>{ if(slots.command_identities!==undefined){if(!Array.isArray(slots.command_identities)){note('/command_identities','模型提交的可选命令身份声明不是列表','the optional declaration command_identities is not a list','fail');return;}const declared=slots.command_identities.map(item=>identityOf(item,lexer));if(declared.some(identity=>identity===null))note('/command_identities','模型提交的命令身份结构或类型化值不一致','an entry of command_identities does not have the structure of a command identity, or its typed value differs from its text','fail');else{const supplied=new Set(declared.map(identity=>identityKey(identity!))),actual=new Set(identities.map(identityKey));if(supplied.size!==actual.size||[...actual].some(key=>!supplied.has(key)))note('/command_identities','模型提交的命令身份不等于锁定目录对自动化用例命令的完整解析','command_identities is not what the locked command tree makes of the commands of the plan','fail');}}};
 if(!lines.length){declarations([]);return {identities:[],templates:[],byLine,byPointer,problems,sessionTransitionProblems,catalog:isRecord(raw)&&typeof raw.root==='string'&&typeof raw.complete==='boolean'?{root:raw.root,complete:raw.complete,entries:[],covered_lines:[],...evidence}:null,answers,globalOnlyStepIndexes,globalOnlyChangeIndexes};}
 if(!isRecord(raw)||typeof raw.root!=='string'||!Array.isArray(raw.entries)||typeof raw.complete!=='boolean'){note('/command_catalog','缺 Hub 按锁定根提供的 commands 目录；不能用用例身份或模型自报身份代替完整解析','the commands that the Hub takes from the locked root are missing; identities stated by the case or by a model do not stand in for a complete parse');return {identities:[],templates:[],byLine,byPointer,problems,sessionTransitionProblems,catalog:null,answers,globalOnlyStepIndexes,globalOnlyChangeIndexes};}
 // One text for both readers, for each side has one of them: the Hub reads its tree for people and says why in Chinese, the check beside the plan reads the downloaded one for the writer and says it in English.
 if(typeof raw.missing==='string'){note('/command_catalog',raw.missing,raw.missing);return {identities:[],templates:[],byLine,byPointer,problems,sessionTransitionProblems,catalog:null,answers,globalOnlyStepIndexes,globalOnlyChangeIndexes};}
 const catalog=raw as unknown as CommandCatalog;const claims=readValueDomainClaims(catalog.value_domains);const definitions:CommandDefinition[]=[],candidates=new Set<CatalogEntry>();
 for(const entry of catalog.entries){if(!isRecord(entry)||!Array.isArray(entry.words)||entry.words.some(word=>typeof word!=='string'||!word)||!Array.isArray(entry.signatures)||typeof entry.reference!=='string')continue;const path='/commands/'+entry.words.map(encodeURIComponent).join('/'),ref='tree:'+catalog.root+path;
  if(entry.reference!==ref&&!(entry.reference.slice(0,ref.length+1)===ref+'@'&&entry.reference.slice(ref.length+1).length===64))continue;
  definitions.push({path,words:entry.words,signatures:entry.signatures});
  if(lines.some(({line})=>{const tokens=commandTokens(line,lexer);return tokens&&entry.words.every((word,index)=>tokens[index]?.value===word&&!tokens[index].quoted);}))candidates.add(entry as CatalogEntry);
 }
 const grammar=compileGrammar(definitions);
 for(const {line,pointer,object,method,input_register,stepIndex}of lines){if(catalog.covered_lines&&!catalog.covered_lines.includes(line)){note(pointer,'目录回执未覆盖这条完整命令；重新检查自动化用例以取得锁定目录依据','the answer of the command tree does not cover this complete command; check the plan again to have it read from the locked tree');continue;}
  const seg=stepSegment(contract,profile,slots.steps[stepIndex],executionContext);
  const grammarOptions=lexer?{lexer,segmentScope:seg!==null}:undefined;
  const state=parseCommandState(grammar,line,grammarOptions) as {status:CommandParseStatus;missing?:string;lexer_refusal?:string;english?:string},parsed=commandIdentity(grammar,line,grammarOptions),identity=input_register?commandTemplate(definitions,line,input_register,contract.cellOutputType,grammarOptions):parsed?identityOf(parsed,lexer):null;
  const methodRefusal=deviceMethodRefusal(contract,profile,object,method);if(methodRefusal)note(pointer,methodRefusal.message,methodRefusal.english,'fail');
  if(identity){byLine.set(line,identity);byPointer.set(pointer,{line,identity,segmentScope:seg!==null,scopeKey:stepScopeKey(profile,slots.steps[stepIndex],executionContext,seg)});if(isCommandTemplate(identity))allTemplates.push(identity);const refusal=methodRefusal?null:accessRefusal(contract,profile,catalog,identity,object,method);if(refusal)note(pointer,refusal.message,refusal.english,'fail');if(isManagedExecutionStep(profile,slots.steps[stepIndex])||isLegacyRoute(executionContext)){const transitionRefusal=sessionTransitionRefusal(policy,identity,line,object,method,blockPointer(slots,pointer),isPartitionRoute(executionContext),isLegacyGlobalRoute(executionContext));if(transitionRefusal){const issue:CommandProblem={document:'catalog',pointer,...transitionRefusal,verdict:'fail'};problems.push(issue);sessionTransitionProblems.push(issue);}}/* A partition of no name is read back in the global session of its device as well: a device refuses some reads inside a partition, and a read changes nothing. A command that the product runs in the global session alone may also change something there, for no other session takes it. */const globalOnly=isGlobalOnlyCommand(policy,identity.path,entrySectionPaths(catalog,identity.path))!==null,reads=policy?.read_only.some(prefix=>within(identity.path,prefix))===true,outside=reads?(globalOnly||isPartitionRoute(executionContext)&&seg===null?globalOnlyStepIndexes:null):globalOnly?globalOnlyChangeIndexes:null;if(outside)for(let at=stepIndex;at===stepIndex||answers.has(at);at++)outside.add(at);if(seg!==null){const scopeRefusal=globalOnlyRefusal(policy,catalog,identity,line,seg);if(scopeRefusal)note(pointer,scopeRefusal.message,scopeRefusal.english,'fail');}for(const {message,english} of valueDomainMessages({...identity,parameters:identity.parameters.filter((parameter):parameter is CommandIdentity['parameters'][number]=>parameter.parsed.kind!=='runtime_cell')},claims))note(pointer,message,english,'fail');}
  else if(state.status==='parameters_unchecked'||state.status==='parsed'){
   const [message,english]=state.missing!==undefined&&state.english!==undefined?[state.missing,state.english]:['完整签名缺类型、原始声明或唯一身份；下一步由目录生产器补结构声明后重核','the complete signature lacks a type, an original declaration or a single identity. Next: the producer of the command tree adds the declaration, then check again'];
   note(pointer,message,english);
  }
  else {
   const templateRefusal=state.lexer_refusal===undefined&&input_register?templateLexerRefusal(definitions,line,input_register,contract.cellOutputType,grammarOptions):null;
   if(state.lexer_refusal!==undefined&&state.english!==undefined)note(pointer,state.lexer_refusal,state.english,'fail');
   else if(templateRefusal)note(pointer,templateRefusal.message,templateRefusal.english,'fail');
   else note(pointer,'不是锁定 /commands 完整语法可解析的命令；逐词、参数类型和完整消费均须满足','the locked /commands tree does not read this line as a complete command; every word, every parameter type and the whole line have to fit',catalog.complete?'fail':'inconc');
  }
 }
 const identities=[...new Map([...byPointer.values()].map(row=>row.identity).filter((identity):identity is CommandIdentity=>!isCommandTemplate(identity)).map(identity=>[identityKey(identity),identity])).values()],templates=[...new Map(allTemplates.map(template=>[resolvedKey(template),template])).values()];
 declarations(identities);
 return {identities,templates,byLine,byPointer,problems,sessionTransitionProblems,catalog:{root:catalog.root,complete:catalog.complete,entries:[...candidates],...evidence,covered_lines:[...new Set(lines.map(value=>value.line))]},answers,globalOnlyStepIndexes,globalOnlyChangeIndexes};
}

/** Fully resolved engineering reads. The caller must also check the invocation's typed authority and the selected legacy route. */
export function engineeringReadStepIndexes(contract: RuntimeContract, profile: RuntimeProfile, slots: PlanSlots, resolution: ReturnType<typeof planCommands>): ReadonlySet<number> {
  const indexes = new Set<number>();
  const catalog = resolution.catalog;
  const policy = readCommandPolicy(catalog?.policy);
  // A downloaded locked tree is intentionally marked incomplete. Each selected line still needs its own unique complete parse.
  // A problem of one command says nothing about the reads of other steps; one that names no step says that nothing was resolved.
  const own = resolution.problems.map(({ pointer }) => /^\/steps\/(\d+)(?:\/|$)/.exec(pointer)?.[1]);
  if (!catalog || !policy || own.includes(undefined)) return indexes;
  for (const { line, pointer, method, stepIndex, input_register } of deviceCommandLines(contract, profile, slots, resolution.answers)) {
    if (method !== 'cmd_eng' || own.includes(String(stepIndex)) || input_register !== undefined || slots.steps[stepIndex].cleanup || Object.hasOwn(slots.steps[stepIndex].keywords, 'context')) continue;
    const parsed = resolution.byPointer.get(pointer);
    if (!catalog.covered_lines?.includes(line) || !parsed || parsed.line !== line || parsed.segmentScope || isCommandTemplate(parsed.identity)) continue;
    const identity = parsed.identity;
    const signatures = [...catalog.entries, ...(catalog.authority_entries ?? [])].flatMap(entry =>
      isRecord(entry) && Array.isArray(entry.words) && entry.words.every(word => typeof word === 'string') && Array.isArray(entry.signatures) &&
      '/commands/' + entry.words.map(encodeURIComponent).join('/') === identity.path ? entry.signatures : []);
    const level = signatureAccess(signatures, identity.signature);
    if (level !== 'CLI_LEVEL_ENGINEER' || !policy.read_only.some(prefix => within(identity.path, prefix)) ||
        writesConfiguration(policy, identity.path, level) || destructiveHit(contract, identity.path) !== null) continue;
    indexes.add(stepIndex);
  }
  return indexes;
}
