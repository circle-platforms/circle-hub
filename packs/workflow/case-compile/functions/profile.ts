import { PROTOCOL, initializationDigest, validCertification, type Certification } from './runner-version.ts';
// The deployment profile selects a subset of the published contract; it cannot invent type, role or effect authority.
import DISPATCH from '../tables/dispatch-roles.json' with {type:'json'};
import FORMAT from '../tables/runtime-profile-format.json' with { type: 'json' };
import { isRecord } from './text.ts';
import { runtimeMethod, sourceDocument, type RuntimeContract, type DocumentProblem, type RuntimeEntry, type Problem } from './runtime-contract.ts';
import { readAuthority } from './typed-contract.ts';
import { addressKey, addressText, inOneSubnet, parseRange, type ManifestBed } from './manifest.ts';
import type { Refusal } from './generated/skills/command-tools/command-check/grammar.ts';
import { readManagedSessions, type ManagedSession } from './managed-sessions.ts';
import { isRepeatMethod } from './repeat-method.ts';
import { readTemplate, TemplateError } from './generated/skills/runner-workbook/workbook-writer/workbook-template.ts';
export interface AllowedCall { reviewed?:boolean; object: string; method: string; parameters: Record<string, string>; unsupplied?: string[] }
export interface ResponderService { name: string; host: string; ip?: string; target_addresses?: string[]; temporary_tls_endpoint?: boolean }
export interface RuntimeProfile {
  block_model?:boolean;
  synthetic: boolean;
  max_wait_seconds: number | null;
  /** How long one job may run on the executor, where the deployment says it (jobSeconds). */
  job_seconds?: number;
  runtimeVersion: string;
  certification?: Certification;
  digest: string;
  bed: string;
  device_count: number;
  fold_newlines: Array<{ object: string; method: string }>;
  workbook: { sheet: string; header: string[]; identity_marker: string; range_name: string; closing_row: string[]; autoid_pattern: string; template?: { sha256: string; xlsx_base64: string } };
  seats: Array<{ object: string; device: string; ordinal: number }>;
  hosts: Array<{ object: string; method: string; device: string; ordinal?:number }>;
  allowed: AllowedCall[];
  /** The calls that read a command again, where the profile opens them. They are none a plan can make, so they are not among `allowed`: the program writes them (repeat-read.ts). */
  repeats?: AllowedCall[];
  execution_contexts?: ManagedSession[];
  responder_services?: ReadonlyArray<ResponderService>;
  /** The addresses on the subnets of the devices under test that no machine has and that a case may use for virtual services and floating addresses, one by one. The profile writes them as ranges. */
  case_addresses?: string[];
  denied?: { device: string[]; host: string[] };
  /** Calls the deployment declares to run once before the first case of every workbook (cleaning the devices): each an allowed
   *  device call on a seat, with the arguments as they are to be written. Absent means none. */
  preparation?: Array<{ object: string; method: string; args: string[]; keywords: Record<string, string | number> }>;
  /** The deployment's declared trigger-capable device types (a subset of the manifest device types); absent means the
   *  pack's whole closed set, server included. */
  trigger_types?: string[];
}
/** How long one job may run on the executor of a test environment, in seconds, by its profile as published or as parsed. */
export const jobSeconds = (profile: unknown): number => (isRecord(profile) && Number.isSafeInteger(profile.job_seconds) && (profile.job_seconds as number) > 0 ? profile.job_seconds as number : FORMAT.job_seconds);
export type ParsedProfile = { ok: true; profile: RuntimeProfile } | { ok: false; problems: DocumentProblem[] };
export const oneLine = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.trim() === value && !/[\r\n\v\f\u0085\u2028\u2029]/.test(value) && !value.startsWith('=');
type Calls = { allowed: ReadonlyArray<Pick<AllowedCall, 'object' | 'method' | 'parameters'>> };
const takes = (role: string) => (profile: Calls) => (object: string, method: string): boolean => Object.values(profile.allowed.find((call) => call.object === object && call.method === method)?.parameters ?? {}).includes(role);
/** Whether a call types its command into the shell of a test host. */
export const hostShellOf = takes('host_shell');
/** Whether a call types its command into the command line of a device. */
export const deviceLineOf = takes('device_cli');
export function allowedCall(profile: RuntimeProfile, object: string, method: string): AllowedCall | null { return profile.allowed.find((v) => v.object === object && v.method === method) ?? null; }
function neverSupplied(raw: Record<string, unknown>, method: RuntimeEntry | null, listed: Record<string, unknown>): { names: string[]; problem: Refusal | null } {
  if (raw.unsupplied === undefined) return { names: [], problem: null };
  const names = raw.unsupplied;
  if (!Array.isArray(names) || names.some((name) => typeof name !== 'string') || new Set(names).size !== names.length) return { names: [], problem: { message: 'unsupplied 必须是无重复参数名列表', english: 'unsupplied has to be a list of parameter names, each once' } };
  if (names.some((name) => { const param = method?.parameters.find((item) => item.name === name); return !param || param.required || Object.hasOwn(listed, name); })) return { names: [], problem: { message: 'unsupplied 含必需、签名外或已定角色的参数', english: 'unsupplied has a parameter that is required, is not in the signature, or already has a role' } };
  return { names: names as string[], problem: null };
}
export function bookedBeds(leases: unknown): string[] {
  const entries = isRecord(leases) && Array.isArray(leases.entries) ? leases.entries : [];
  const beds = new Set<string>();
  for (const entry of entries) {
    if (!isRecord(entry) || entry.mine !== true || typeof entry.key !== 'string') continue;
    const parts = entry.key.split('/');
    if (parts.length === 3 && parts[0] === 'bed' && parts[1] !== '' && parts[2] !== '') beds.add(parts[1]!);
  }
  return [...beds].sort();
}
export function bookingProblem(value: unknown, leases: unknown): Problem | null {
  const booked = bookedBeds(leases);
  if (!booked.length || !isRecord(value) || typeof value.bed !== 'string' || booked.includes(value.bed)) return null;
  return {
    pointer: '/bed',
    message: `测试环境配置属于测试环境 ${value.bed}，本谱系预订的是 ${booked.join('、')}`,
    fix: `绑定属于 ${booked.join('、')} 的测试环境配置命名文档；请按本次预订的执行器登记重新开编译`,
  };
}
export function templateProblem(value: unknown): Problem | null {
  const workbook = isRecord(value) && isRecord(value.workbook) ? value.workbook : null;
  if (workbook === null || workbook.template === undefined) return null;
  try {
    readTemplate(workbook as unknown as RuntimeProfile['workbook']);
    return null;
  } catch (error) {
    if (!(error instanceof TemplateError)) throw error;
    return { pointer: '/workbook/template', message: error.message, fix: '请管理员换成能读出的执行器模板后重新发布这份配置' };
  }
}
export function parseProfile(value: unknown, contract: RuntimeContract, beds: readonly ManifestBed[]): ParsedProfile {
  const problems: DocumentProblem[] = [];
  const issue = (pointer: string, message: string, english: string) => problems.push({ pointer, message, english, fix: '管理员按 runtime-profile@1 形状检查配置、启用的执行器规则及测试环境清单，重新发布后开始新运行' });
  if (!isRecord(value)) return { ok: false, problems: [{ pointer: '', message: '测试环境配置不是对象', english: 'the profile of the test environment is not an object', fix: '绑定发布的 runtime-profile@1 文档' }] };
  if (value.schema !== FORMAT.profile_schema) issue('/schema', '不是 runtime-profile@1', 'this is not runtime-profile@1');
  if (typeof value.synthetic !== 'boolean') issue('/synthetic', '没有明确的 synthetic 布尔声明', 'there is no boolean synthetic');
  if (value.trigger_types !== undefined) {
    if (!Array.isArray(value.trigger_types) || value.trigger_types.some((type) => typeof type !== 'string' || !FORMAT.trigger_types.includes(type)) || new Set(value.trigger_types).size !== (value.trigger_types as string[]).length) issue('/trigger_types', 'trigger_types 必须是无重复的包声明触发类型子集；显式空数组表示没有触发类型', 'trigger_types has to be a subset of the trigger types that the pack declares, each once; an empty array means that there is none');
  }
  const runtime = isRecord(value.runtime) ? value.runtime : {};
  if (runtime.minimum_version !== contract.runtimeVersion) issue('/runtime/minimum_version', '运行时版本与执行器规则不符', 'the runtime version does not agree with the contract');
  const certified = validCertification(runtime.certification, contract);
  if ((runtime.certification !== undefined || contract.runtimeVersion === PROTOCOL) && !certified)
    issue('/runtime/certification', '执行要求缺少与执行器规则一致的执行器认证', 'the execution requirements lack a certification of the executor that agrees with the contract');
  for (const key of Object.keys(runtime)) if (key !== 'minimum_version' && key !== 'certification') issue(`/runtime/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`, '多余字段；运行时一节只写 minimum_version 和 certification', 'a member too many: runtime has only minimum_version and certification');
  if (!Number.isSafeInteger(value.device_count) || (value.device_count as number) < 1) issue('/device_count', '缺少只读预检的正整数设备数', 'the number of devices from the read-only check, a positive integer, is missing');
  if (value.job_seconds !== undefined && (!Number.isSafeInteger(value.job_seconds) || (value.job_seconds as number) < 1)) issue('/job_seconds', `执行器一次作业的时限必须是正整数秒数；不写时按 ${FORMAT.job_seconds} 秒`, `job_seconds, the longest that one job may run on the executor, has to be a positive integer; without it ${FORMAT.job_seconds} counts`);
  const bed = beds.find((v) => v.name === value.bed);
  if (!bed) issue('/bed', '配置的测试环境不在清单里', 'the test environment of the profile is not in the inventory');
  const workbook = isRecord(value.workbook) ? value.workbook : {};
  for (const key of ['sheet', 'identity_marker', 'range_name', 'autoid_pattern']) if (!oneLine(workbook[key])) issue(`/workbook/${key}`, '工作簿格式字面量不是合式的单行文字', 'this text of the workbook format is not a well-formed single line');
  const header = Array.isArray(workbook.header) ? workbook.header : [];
  if (header.length !== FORMAT.header_columns || header.some((v) => !oneLine(v)) || new Set(header).size !== header.length) issue('/workbook/header', '表头必须是九个不同的非空单行文字', 'the header has to be nine different single lines, none empty');
  const closing = Array.isArray(workbook.closing_row) ? workbook.closing_row : [];
  if (closing.length !== FORMAT.header_columns || closing.some((v) => typeof v !== 'string' || v !== '' && !oneLine(v)) || !closing.some((v) => v !== '')) issue('/workbook/closing_row', '结束行必须是九格文字，至少一格非空', 'the closing row has to be nine cells of text, at least one not empty');
  if(closing[2]!==''&&(typeof closing[2]!=='string'||!/^[0-9]+$/.test(closing[2])||!Number.isSafeInteger(Number(closing[2]))||Number(closing[2])===1))problems.push({pointer:'/workbook/closing_row',message:'结束行的 C 只能为空或不等于 1 的安全非负整数',english:'cell C of the closing row can only be empty or a safe integer, 0 or more, other than 1',fix:'管理员按 runtime-profile@1 修正结束行后重新发布'});
  if(workbook.template!==undefined&&(!isRecord(workbook.template)||typeof workbook.template.sha256!=='string'||!/^[a-f0-9]{64}$/.test(workbook.template.sha256)||typeof workbook.template.xlsx_base64!=='string'||!workbook.template.xlsx_base64))issue('/workbook/template','执行器模板要写成 {sha256, xlsx_base64}', 'the template of the executor has the form {sha256, xlsx_base64}');
  if (typeof workbook.autoid_pattern === 'string') {
    try { if (!workbook.autoid_pattern.startsWith('^') || !workbook.autoid_pattern.endsWith('$') || workbook.autoid_pattern.length > 200) throw new Error(); new RegExp(workbook.autoid_pattern, 'u'); } catch { issue('/workbook/autoid_pattern', '用例号形状必须是有首尾锚点的正则表达式，最多 200 字符', 'the form of a case number has to be a regular expression anchored at both ends, of at most 200 characters'); }
  }
  const seats: RuntimeProfile['seats'] = [];
  const document = sourceDocument(contract);
  const certification = isRecord(document?.certification) ? document.certification : {};
  const objects = new Set<string>(); const devices = new Set<string>(); const ordinals = new Set<number>();
  if (!Array.isArray(value.seats)) issue('/seats', '没有座位列表', 'there is no list of seats');
  for (const [i, raw] of (Array.isArray(value.seats) ? value.seats : []).entries()) {
    const at = `/seats/${i}`;
    if (!isRecord(raw)) { issue(at, '座位不是对象', 'the seat is not an object'); continue; }
    if (typeof raw.object !== 'string' || !contract.objects.includes(raw.object) || objects.has(raw.object)) issue(`${at}/object`, '座位对象不存在或重复', 'the object of the seat does not exist or stands twice');
    if (typeof raw.device !== 'string' || !bed?.devices.some((d) => d.name === raw.device && d.type === 'load-balancer') || devices.has(raw.device)) issue(`${at}/device`, '座位设备不是测试环境里的被测设备或重复', 'the device of the seat is no device under test of the test environment, or it stands twice');
    if (!Number.isSafeInteger(raw.ordinal) || (raw.ordinal as number) < 0 || ordinals.has(raw.ordinal as number)) issue(`${at}/ordinal`, '网关序号不是非负整数或重复', 'the ordinal is not an integer from 0, or it stands twice');
    const type=bed?.devices.find(device=>device.name===raw.device)?.type;
    const capacity=Math.min(bed?.devices.filter(device=>device.type===(type??'load-balancer')).length??0,Number(value.device_count));
    if(bed&&Number.isSafeInteger(value.device_count)&&Number(value.device_count)>0&&Number.isSafeInteger(raw.ordinal)&&Number(raw.ordinal)>=capacity)problems.push({pointer:`${at}/ordinal`,message:`框架取不到那台设备，这份自动化用例 Excel 不会执行测试：对象 ${String(raw.object)} 的零基序号 ${String(raw.ordinal)} 超出 ${type??'load-balancer'} 容量 ${capacity}`,english:`the executor does not reach that device, and this workbook will not run any test: the ordinal ${String(raw.ordinal)}, counted from 0, of object ${String(raw.object)} is beyond the ${capacity} device(s) of type ${type??'load-balancer'}`,fix:'按冻结测试环境清单与预检设备数量修正对象映射后重新编译整份自动化用例 Excel',capacityExceeded:true});
    objects.add(String(raw.object)); devices.add(String(raw.device)); ordinals.add(raw.ordinal as number);
    seats.push({ object: String(raw.object), device: String(raw.device), ordinal: raw.ordinal as number });
  }
  // A second execution object can refer to a physical seat only through an explicit binding
  // in both the runner's contract and this profile. An alias cannot own another alias.
  const aliases = new Set<string>();
  if (value.managed_seats !== undefined && !Array.isArray(value.managed_seats)) issue('/managed_seats', '受管对象与物理设备的绑定须为列表', 'the bindings of managed objects to physical devices have to be a list');
  const links = Array.isArray(certification.managed_seats) ? certification.managed_seats.filter(isRecord) : [];
  for (const [i, link] of (Array.isArray(value.managed_seats) ? value.managed_seats : []).entries()) {
    const at = '/managed_seats/' + i;
    if (!isRecord(link) || Object.keys(link).some(key => !['object','seat','ordinal'].includes(key)) ||
        !oneLine(link.object) || !contract.objects.includes(link.object) || objects.has(link.object) ||
        !oneLine(link.seat) || aliases.has(link.seat) || !Number.isSafeInteger(link.ordinal)) {
      issue(at, '受管对象重复、未声明或未指向物理设备', 'the managed object stands twice, is not declared, or names no physical device');
      continue;
    }
    const physical = seats.find(s => s.object === link.seat && s.ordinal === link.ordinal);
    const declared = links.filter(row => row.object === link.object);
    if (!physical || declared.length !== 1 || declared[0]!.seat !== link.seat || declared[0]!.ordinal !== link.ordinal) {
      issue(at, '受管对象、物理设备及序号与执行器声明不一致', 'the managed object, its physical device and its ordinal do not agree with what the executor declares');
      continue;
    }
    aliases.add(link.object);
    objects.add(link.object);
    seats.push({ ...physical, object: link.object });
  }
  const hosts: RuntimeProfile['hosts'] = [];
  const hostPairs = new Set<string>();
  if (!Array.isArray(value.hosts)) issue('/hosts', '没有主机方法列表', 'there is no list of host methods');
  for (const [i, raw] of (Array.isArray(value.hosts) ? value.hosts : []).entries()) {
    const at = `/hosts/${i}`;
    if (!isRecord(raw)) { issue(at, '主机方法不是对象', 'the host method is not an object'); continue; }
    if (typeof raw.object !== 'string' || typeof raw.method !== 'string' || !runtimeMethod(contract, raw.object, raw.method)) issue(at, '主机方法不是执行器规则启用组合', 'the host method is no object and method that the contract enables');
    const pair = JSON.stringify([raw.object, raw.method]); if (hostPairs.has(pair)) issue(at, '主机方法重复', 'the host method stands twice'); hostPairs.add(pair);
    if (typeof raw.device !== 'string' || !bed?.devices.some((d) => d.name === raw.device && d.type !== 'load-balancer' && d.type !== 'console')) issue(`${at}/device`, '主机方法没有指向测试环境的测试主机', 'the host method names no test host of the test environment');
    const device=bed?.devices.find(device=>device.name===raw.device);
    if(raw.ordinal!==undefined){
      if(!Number.isSafeInteger(raw.ordinal)||Number(raw.ordinal)<0)issue(at+'/ordinal','对象序号必须是显式安全非负整数', 'the ordinal of the object has to be a safe integer, 0 or more');
      else if(device&&Number(raw.ordinal)>=bed!.devices.filter(member=>member.type===device.type).length)problems.push({pointer:at+'/ordinal',message:`框架取不到那台设备，这份自动化用例 Excel 不会执行测试：对象 ${String(raw.object)} 的零基序号 ${raw.ordinal} 超出 ${device.type} 容量`,english:`the executor does not reach that device, and this workbook will not run any test: the ordinal ${raw.ordinal}, counted from 0, of object ${String(raw.object)} is beyond the devices of type ${device.type}`,fix:'按冻结测试环境同类型设备数量修正序号后重新编译整份自动化用例 Excel',capacityExceeded:true});
    }
    hosts.push({ object: String(raw.object), method: String(raw.method), device: String(raw.device),...(typeof raw.ordinal==='number'?{ordinal:raw.ordinal}:{}) });
  }
  const allowed: AllowedCall[] = [];
  const pairs = new Set<string>();
  if (!Array.isArray(value.allowed) || !value.allowed.length) issue('/allowed', '允许组合必须是非空列表', 'allowed has to be a list that is not empty');
  for (const [i, raw] of (Array.isArray(value.allowed) ? value.allowed : []).entries()) {
    const at = `/allowed/${i}`;
    if (!isRecord(raw)) { issue(at, '允许组合不是对象', 'the allowed call is not an object'); continue; }
    const method = runtimeMethod(contract, String(raw.object), String(raw.method));
    if (!method) issue(at, '允许组合不在执行器规则启用集合里', 'the contract does not enable this allowed call');
    const declared=DISPATCH.dispatches.find(v=>v.dispatch===method?.dispatch);
    const listed=isRecord(raw.parameters)?raw.parameters:{};
    const omitted=neverSupplied(raw,method??null,listed);
    if(omitted.problem)issue(`${at}/unsupplied`,omitted.problem.message,omitted.problem.english);
    else if(method&&omitted.names.length){
      const document=sourceDocument(contract);
      const rawEntry=document&&Array.isArray(document.entries)?document.entries.find(item=>isRecord(item)&&item.e===method.object&&item.f===method.method):null;
      if(isRecord(rawEntry)&&document)method.authority=readAuthority(document,rawEntry,method.parameters.map(param=>param.name),omitted.names);
    }
    const roleIssue=(pointer:string)=>problems.push({pointer,message:declared?.roles.length?'该派发方式不支持配置的参数角色；不能冒充其他角色':declared?.missing??'派发方式缺少可验证角色声明',english:declared?.roles.length?'this way of dispatch does not support the role that the profile gives the parameter; it cannot pass for another role':declared?.missing_english??'this way of dispatch has no declared roles that can be checked',fix:declared?.roles.length?'集成者按派发角色声明表修正配置或保持未开，重新发布后新建运行':declared?.next??'按包格式表补齐派发角色及检查，另写一页后重新发布'});
    if(method&&!method.authority&&(declared?.requires_method_review||method.parameters.length===0)&&raw[FORMAT.method_review_field]!==true)problems.push({pointer:at+'/'+FORMAT.method_review_field,message:declared?.requires_method_review?declared.missing!:'零参数方法内部动作没有被参数角色和拒绝表验证',english:declared?.requires_method_review?declared.missing_english!:'what a method without parameters does is checked by no parameter role and no deny list',fix:declared?.requires_method_review?declared.next!:'集成者逐个只读审阅后在 allowed 项显式写 reviewed:true 决定开；否则保持未开，重新发布后新建运行'});
    if(!method?.authority&&(!declared||!declared.roles.length))roleIssue(at);
    const pair = JSON.stringify([raw.object, raw.method]); if (pairs.has(pair)) issue(at, '允许组合重复', 'the allowed call stands twice'); pairs.add(pair);
    if (!isRecord(raw.parameters)) issue(`${at}/parameters`, '没有参数角色映射对象', 'there is no object that maps the parameters to their roles');
    const parameters = Object.create(null) as Record<string, string>;
    for (const [name, role] of Object.entries(isRecord(raw.parameters) ? raw.parameters : {})) {
      const pat = `${at}/parameters/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`;
      const param = method?.parameters.find((v) => v.name === name);
      if(typeof role==='string'&&!method?.authority&&!declared?.roles.some(candidate=>candidate===role))roleIssue(pat);
      if (!param || param.redacted) issue(pat, '参数不在签名里或是脱敏凭据参数', 'the parameter is not in the signature, or it is a masked credential');
      if (typeof role !== 'string' || (!FORMAT.parameter_roles.includes(role)&&!method?.authority?.roles[role])) issue(pat, '不认识的参数角色', 'the role of the parameter is not known');
      if (role === 'device_cli' && !seats.some((v) => v.object === raw.object)) issue(pat, '设备命令参数没有匹配的座位', 'no seat matches this device command parameter');
      if (role === 'device_readonly_shell' && !seats.some((v) => v.object === raw.object)) issue(pat, '设备只读 shell 参数没有匹配的座位', 'no seat matches this parameter of a read-only device shell');
      if (role === 'host_shell' && !hosts.some((v) => v.object === raw.object && v.method === raw.method)) issue(pat, '主机 shell 参数没有匹配的主机方法', 'no host method matches this host shell parameter');
      if (typeof role === 'string') parameters[name] = role;
    }
    const managed = Object.entries(method?.authority?.parameters ?? {}).filter(([, parameter]) => parameter.role === 'execution_context');
    const selectors = Object.keys(parameters).filter(name => parameters[name] === 'execution_context');
    if ((managed.length || selectors.length) && (managed.length !== 1 || managed[0][0] !== 'context' || selectors.length !== 1 || selectors[0] !== 'context' || !Object.values(parameters).includes('device_cli'))) {
      issue(`${at}/parameters`, '受管设备方法必须在执行器规则和测试环境配置中以唯一的 context 参数声明 execution_context 角色', 'a managed device method has to declare the role execution_context for one parameter, context, both in the contract and in the profile');
    }
    allowed.push({ object: String(raw.object), method: String(raw.method), parameters, ...(raw[FORMAT.method_review_field]===true?{reviewed:true}:{}), ...(omitted.names.length?{unsupplied:omitted.names}:{}) });
  }
  if(value.block_model!==undefined&&typeof value.block_model!=='boolean')issue('/block_model','block_model 必须是显式布尔声明', 'block_model has to be a boolean');
  const assertions = allowed.filter((v) => Object.values(v.parameters).some((role) => role === 'literal_assertion'));
  const runnerRuntime=isRecord(document?.runtime)?document.runtime:{},block=isRecord(runnerRuntime.block_model)?runnerRuntime.block_model:{},defaultCall=isRecord(block.default_assertion)?block.default_assertion:{};
  const defaults=value.block_model===true||assertions.length>1&&isRecord(block.default_assertion)?assertions.filter(call=>call.object===defaultCall.object&&call.method===defaultCall.method):assertions;
  if (defaults.length !== 1) issue('/allowed', '必须配置唯一的字面断言组合，供生成器从 expects 产生断言', 'the profile has to allow one literal assertion call and no second one, from which the assertions of expects are made');
  for (const call of assertions) {
    const names = Object.keys(call.parameters).filter((name) => call.parameters[name] === 'literal_assertion');
    const method = runtimeMethod(contract, call.object, call.method);
    // A required parameter filled by the executor (the previous step's return, e.g. the `result` of the two-argument
    // checkpoints) is not the model's to write: only such parameters may be required besides the expectation.
    if (names.length !== 1 || method?.parameters.some((p) => p.required && p.name !== names[0] && call.parameters[p.name] !== 'executor_return'&&!(value.block_model===true&&call.parameters[p.name]==='checkpoint_count'))) issue('/allowed', '字面断言只能有一个预期结果参数，其他必填参数只能是由执行器提供上一步返回的参数', 'a literal assertion has one parameter for the expected result; any other required parameter can only be one that the executor fills with the return of the step before');
  }
  const fold_newlines: RuntimeProfile['fold_newlines'] = [];
  if (value.fold_newlines !== undefined && !Array.isArray(value.fold_newlines)) issue('/fold_newlines', '折叠换行名单必须是对象和方法组合列表', 'fold_newlines has to be a list of objects with their methods');
  const folded = new Set<string>();
  for (const [i, raw] of (Array.isArray(value.fold_newlines) ? value.fold_newlines : []).entries()) {
    if (!isRecord(raw) || typeof raw.object !== 'string' || typeof raw.method !== 'string' || !allowed.some((v) => v.object === raw.object && v.method === raw.method)) { issue(`/fold_newlines/${i}`, '折叠换行名单必须是本轮允许的组合', 'fold_newlines can name only calls that are allowed here'); continue; }
    const key = JSON.stringify([raw.object, raw.method]); if (folded.has(key)) issue(`/fold_newlines/${i}`, '折叠换行组合重复', 'this call stands twice in fold_newlines'); folded.add(key);
    fold_newlines.push({ object: raw.object, method: raw.method });
  }
  const hasWait = allowed.some((call) => Object.values(call.parameters).some((role) => role === 'wait'));
  if (hasWait && (!Number.isSafeInteger(value.max_wait_seconds) || (value.max_wait_seconds as number) < 1)) issue('/max_wait_seconds', '等待角色必须配置明确的正整数秒数上限', 'the role wait needs an upper limit in seconds, a positive integer');
  if(value.denied!==undefined)issue('/denied','拒绝词表已退役；删除该字段，按 runtime-contract@2 的闭集角色、完整命令与效果授权重发', 'the lists of denied words are retired; remove this member and publish again with the closed roles, complete commands and effects of runtime-contract@2');
  const preparation: NonNullable<RuntimeProfile['preparation']> = [];
  const contexts = readManagedSessions(value.execution_contexts, contract, allowed, issue);
  for (const alias of aliases) {
    const routes = contexts.filter(c => c.object === alias);
    const accepted = Array.isArray(certification.execution_contexts) ? certification.execution_contexts.filter(isRecord) : [];
    const methods = allowed.filter(call => call.object === alias);
    if (!methods.length || !routes.length || !methods.every(call => call.parameters.context === 'execution_context' &&
        routes.some(row => row.method === call.method)) || !routes.every(row => accepted.some(a =>
          a.object === row.object && a.method === row.method && a.id === row.id && a.segment === row.segment &&
          a.identity === row.identity && a.channel === row.channel))) {
      issue('/managed_seats', '受管对象的每个调用都需要与执行器规则一致的身份和通道', 'every call of a managed object needs an identity and a channel that agree with the contract');
    }
  }
  if (value.preparation !== undefined && (!Array.isArray(value.preparation) || value.preparation.length < 1 || value.preparation.length > FORMAT.max_preparation_calls)) issue('/preparation', `测试执行前的调用必须是 1 至 ${FORMAT.max_preparation_calls} 项的列表；没有就不写这个字段`, `the calls before the tests have to be a list of 1 to ${FORMAT.max_preparation_calls}; without any, leave this member out`);
  for (const [i, raw] of (Array.isArray(value.preparation) ? value.preparation : []).entries()) {
    const at = `/preparation/${i}`;
    const call = isRecord(raw) ? allowed.find((v) => v.object === raw.object && v.method === raw.method) : undefined;
    if (call?.parameters.context === 'execution_context') { issue(at, '工作簿的测试执行前调用不能使用用例的受管会话', 'a call that a workbook makes before the tests cannot use a managed session of a case'); continue; }
    if (!isRecord(raw) || Object.keys(raw).some((key) => !['object', 'method', 'args', 'keywords'].includes(key)) || !call || !seats.some((seat) => seat.object === raw.object) || !Object.values(call.parameters).includes('device_cli')) { issue(at, '测试执行前的调用只写 object、method、args 和 keywords，必须是座位对象上带设备命令参数的允许组合', 'a call before the tests has only object, method, args and keywords, and it has to be an allowed call with a device command parameter on the object of a seat'); continue; }
    const keywords = raw.keywords === undefined ? {} : raw.keywords;
    if (!Array.isArray(raw.args) || !raw.args.length || raw.args.some((item) => !oneLine(item)) || !isRecord(keywords) || Object.values(keywords).some((item) => typeof item === 'number' ? !Number.isSafeInteger(item) : !oneLine(item))) { issue(at, '测试执行前的调用的 args 必须是非空的单行文字列表，keywords 的值必须是单行文字或整数', 'the args of a call before the tests have to be a list of single lines that is not empty, and the values of keywords single lines or integers'); continue; }
    preparation.push({ object: String(raw.object), method: String(raw.method), args: raw.args as string[], keywords: keywords as Record<string, string | number> });
  }
  if (isRecord(runtime.certification) && runtime.certification.initialization_sha256 !== undefined &&
      (!preparation.length || !contexts.length || initializationDigest(preparation) !== runtime.certification.initialization_sha256))
    issue('/runtime/certification/initialization_sha256', '工作簿初始化声明与受管环境的准备调用不符', 'the initialization that the workbook declares does not agree with the preparing calls of the managed environment');
  const responderServices: ResponderService[] = [];
  if (value.responder_services !== undefined) {
    if (!Array.isArray(value.responder_services)) {
      issue('/responder_services', 'responder_services 必须是列表', 'responder_services has to be a list');
    } else {
      const seenNames = new Set<string>();
      for (const [i, raw] of value.responder_services.entries()) {
        const at = `/responder_services/${i}`;
        if (!isRecord(raw) || Object.keys(raw).some((key) => !['name', 'host', 'ip', 'target_addresses', 'temporary_tls_endpoint'].includes(key))) {
          issue(at, 'responder_services 项只写 name、host 及可选的 ip、target_addresses、temporary_tls_endpoint', 'an entry of responder_services has only name and host, and optionally ip, target_addresses and temporary_tls_endpoint');
          continue;
        }
        if (typeof raw.name !== 'string' || !/^[a-z][a-z0-9_.-]{0,63}$/.test(raw.name) || seenNames.has(raw.name)) {
          issue(`${at}/name`, '应答者服务名无效或重复', 'the name of the responder service is not valid, or it stands twice');
          continue;
        }
        if (typeof raw.host !== 'string' || !raw.host || (bed && !bed.devices.some((d) => d.name === raw.host))) {
          issue(`${at}/host`, '应答者服务的 host 必须是该测试环境清单里的设备名', 'the host of a responder service has to be a device of the inventory of this test environment');
          continue;
        }
        if (raw.ip !== undefined && (typeof raw.ip !== 'string' || addressKey(raw.ip) === null)) {
          issue(`${at}/ip`, '应答者服务的 ip 必须是合法 IPv4 或 IPv6 地址', 'the ip of a responder service has to be a valid IPv4 or IPv6 address');
          continue;
        }
        if (raw.target_addresses !== undefined && (!Array.isArray(raw.target_addresses) || raw.target_addresses.length < 1 || raw.target_addresses.some((addr) => !oneLine(addr)))) {
          issue(`${at}/target_addresses`, '应答者服务的 target_addresses 必须是至少 1 项的非空单行文字列表', 'the target_addresses of a responder service have to be a list of at least one single line, none empty');
          continue;
        }
        if (raw.temporary_tls_endpoint !== undefined && typeof raw.temporary_tls_endpoint !== 'boolean') {
          issue(`${at}/temporary_tls_endpoint`, '应答者服务的 temporary_tls_endpoint 必须是布尔值', 'the temporary_tls_endpoint of a responder service has to be a boolean');
          continue;
        }
        seenNames.add(raw.name);
        responderServices.push({
          name: raw.name,
          host: raw.host,
          ...(typeof raw.ip === 'string' ? { ip: raw.ip } : {}),
          ...(Array.isArray(raw.target_addresses) ? { target_addresses: [...(raw.target_addresses as string[])] } : {}),
          ...(typeof raw.temporary_tls_endpoint === 'boolean' ? { temporary_tls_endpoint: raw.temporary_tls_endpoint } : {}),
        });
      }
    }
  }
  const caseAddresses: string[] = [];
  if (value.case_addresses !== undefined && !Array.isArray(value.case_addresses)) issue('/case_addresses', 'case_addresses 必须是列表，每项写成 "起始地址-结束地址"', 'case_addresses has to be a list of ranges, each with the form "first address-last address"');
  for (const [i, raw] of (Array.isArray(value.case_addresses) ? value.case_addresses : []).entries()) {
    const at = `/case_addresses/${i}`, range = parseRange(raw, { chinese: '给用例用的地址段', english: 'range of addresses for the cases' });
    if ('message' in range) { issue(at, range.message, range.english); continue; }
    if (!bed) continue;
    const { family, addresses, text } = range, [first, last] = [addresses[0]!, addresses.at(-1)!];
    const machine = bed.devices.flatMap((device) => device[family].map((iface) => ({ ...iface, device: device.name }))).find((iface) => iface.value >= first && iface.value <= last);
    const reserved = bed.reserved.find((one) => one.family === family && one.addresses[0]! <= last && one.addresses.at(-1)! >= first);
    if (!inOneSubnet(range, bed.devices.filter((device) => device.type === 'load-balancer'))) issue(at, `给用例用的地址段 ${text} 不在被测设备的一个网段里`, `the range of addresses for the cases ${text} does not lie in one subnet of a device under test`);
    else if (machine) issue(at, `给用例用的地址段 ${text} 里的 ${machine.address} 是 ${machine.device} 的接口地址`, `${machine.address} in the range of addresses for the cases ${text} is an interface address of ${machine.device}`);
    else if (reserved) issue(at, `给用例用的地址段 ${text} 和清单的保留段 ${reserved.text} 重叠`, `the range of addresses for the cases ${text} overlaps the reserved range ${reserved.text} of the inventory`);
    else caseAddresses.push(...addresses.map((one) => addressText(family, one)));
  }
  if (caseAddresses.length > FORMAT.max_case_addresses) issue('/case_addresses', `给用例用的地址一共有 ${caseAddresses.length} 个，最多 ${FORMAT.max_case_addresses} 个`, `there are ${caseAddresses.length} addresses for the cases, and ${FORMAT.max_case_addresses} is the most`);
  const repeats = allowed.filter((call) => isRepeatMethod(contract, call)), own = <T extends { object: string; method: string }>(rows: T[]): T[] => (repeats.length ? rows.filter((row) => !isRepeatMethod(contract, row)) : rows), sessions = own(contexts);
  return problems.length ? { ok: false, problems } : { ok: true, profile: { ...(certified ? { certification: runtime.certification as Certification } : {}), ...(value.block_model!==undefined?{block_model:value.block_model===true}:{}),synthetic: value.synthetic === true, max_wait_seconds: hasWait ? value.max_wait_seconds as number : null, ...(value.job_seconds === undefined ? {} : { job_seconds: value.job_seconds as number }), runtimeVersion: contract.runtimeVersion, digest: contract.pinned.identity, bed: String(value.bed), device_count: value.device_count as number, fold_newlines, workbook: workbook as unknown as RuntimeProfile['workbook'], seats, hosts, allowed: own(allowed), ...(repeats.length ? { repeats } : {}), ...(sessions.length ? { execution_contexts: sessions } : {}), ...(responderServices.length ? { responder_services: responderServices } : {}), ...(caseAddresses.length ? { case_addresses: [...new Set(caseAddresses)] } : {}), ...(preparation.length ? { preparation } : {}), ...(Array.isArray(value.trigger_types) ? { trigger_types: value.trigger_types as string[] } : {}) } };
}
