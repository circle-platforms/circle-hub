import { PROTOCOL, initializationDigest, validCertification, type Certification } from './runner-version.ts';
// The deployment profile selects a subset of the published contract; it cannot invent type, role or effect authority.
import DISPATCH from '../tables/dispatch-roles.json' with {type:'json'};
import FORMAT from '../tables/runtime-profile-format.json' with { type: 'json' };
import { isRecord } from './text.ts';
import { runtimeMethod, sourceDocument, type RuntimeContract, type RuntimeEntry, type Problem } from './runtime-contract.ts';
import { readAuthority } from './typed-contract.ts';
import { addressKey, type ManifestBed } from './manifest.ts';
import { readManagedSessions, type ManagedSession } from './managed-sessions.ts';
import { readTemplate, TemplateError } from './generated/skills/runner-workbook/workbook-writer/workbook-template.ts';
export interface AllowedCall { reviewed?:boolean; object: string; method: string; parameters: Record<string, string>; unsupplied?: string[] }
export interface ResponderService { name: string; host: string; ip?: string; target_addresses?: string[]; temporary_tls_endpoint?: boolean }
export interface RuntimeProfile {
  block_model?:boolean;
  synthetic: boolean;
  max_wait_seconds: number | null;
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
  execution_contexts?: ManagedSession[];
  responder_services?: ReadonlyArray<ResponderService>;
  denied?: { device: string[]; host: string[] };
  /** Calls the deployment declares to run once before the first case of every workbook (cleaning the devices): each an allowed
   *  device call on a seat, with the arguments as they are to be written. Absent means none. */
  preparation?: Array<{ object: string; method: string; args: string[]; keywords: Record<string, string | number> }>;
  /** The deployment's declared trigger-capable device types (a subset of the manifest device types); absent means the
   *  pack's whole closed set, server included. */
  trigger_types?: string[];
}
export type ParsedProfile = { ok: true; profile: RuntimeProfile } | { ok: false; problems: Problem[] };
export const oneLine = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.trim() === value && !/[\r\n\v\f\u0085\u2028\u2029]/.test(value) && !value.startsWith('=');
/** Whether a call types its command into the shell of a test host. */
export const hostShellOf = (profile: { allowed: ReadonlyArray<Pick<AllowedCall, 'object' | 'method' | 'parameters'>> }) => (object: string, method: string): boolean => Object.values(profile.allowed.find((call) => call.object === object && call.method === method)?.parameters ?? {}).includes('host_shell');
export function allowedCall(profile: RuntimeProfile, object: string, method: string): AllowedCall | null { return profile.allowed.find((v) => v.object === object && v.method === method) ?? null; }
function neverSupplied(raw: Record<string, unknown>, method: RuntimeEntry | null, listed: Record<string, unknown>): { names: string[]; problem: string | null } {
  if (raw.unsupplied === undefined) return { names: [], problem: null };
  const names = raw.unsupplied;
  if (!Array.isArray(names) || names.some((name) => typeof name !== 'string') || new Set(names).size !== names.length) return { names: [], problem: 'unsupplied 必须是无重复参数名列表' };
  if (names.some((name) => { const param = method?.parameters.find((item) => item.name === name); return !param || param.required || Object.hasOwn(listed, name); })) return { names: [], problem: 'unsupplied 含必需、签名外或已定角色的参数' };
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
  const problems: Problem[] = [];
  const issue = (pointer: string, message: string) => problems.push({ pointer, message, fix: '管理员按 runtime-profile@1 形状检查配置、启用的执行器规则及测试环境清单，重新发布后开始新运行' });
  if (!isRecord(value)) return { ok: false, problems: [{ pointer: '', message: '测试环境配置不是对象', fix: '绑定发布的 runtime-profile@1 文档' }] };
  if (value.schema !== FORMAT.profile_schema) issue('/schema', '不是 runtime-profile@1');
  if (typeof value.synthetic !== 'boolean') issue('/synthetic', '没有明确的 synthetic 布尔声明');
  if (value.trigger_types !== undefined) {
    if (!Array.isArray(value.trigger_types) || value.trigger_types.some((type) => typeof type !== 'string' || !FORMAT.trigger_types.includes(type)) || new Set(value.trigger_types).size !== (value.trigger_types as string[]).length) issue('/trigger_types', 'trigger_types 必须是无重复的包声明触发类型子集；显式空数组表示没有触发类型');
  }
  const runtime = isRecord(value.runtime) ? value.runtime : {};
  if (runtime.minimum_version !== contract.runtimeVersion) issue('/runtime/minimum_version', '运行时版本与执行器规则不符');
  const certified = validCertification(runtime.certification, contract);
  if ((runtime.certification !== undefined || contract.runtimeVersion === PROTOCOL) && !certified)
    issue('/runtime/certification', '执行要求缺少与执行器规则一致的执行器认证');
  for (const key of Object.keys(runtime)) if (key !== 'minimum_version' && key !== 'certification') issue(`/runtime/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`, '多余字段；运行时一节只写 minimum_version 和 certification');
  if (!Number.isSafeInteger(value.device_count) || (value.device_count as number) < 1) issue('/device_count', '缺少只读预检的正整数设备数');
  const bed = beds.find((v) => v.name === value.bed);
  if (!bed) issue('/bed', '配置的测试环境不在清单里');
  const workbook = isRecord(value.workbook) ? value.workbook : {};
  for (const key of ['sheet', 'identity_marker', 'range_name', 'autoid_pattern']) if (!oneLine(workbook[key])) issue(`/workbook/${key}`, '工作簿格式字面量不是合式的单行文字');
  const header = Array.isArray(workbook.header) ? workbook.header : [];
  if (header.length !== FORMAT.header_columns || header.some((v) => !oneLine(v)) || new Set(header).size !== header.length) issue('/workbook/header', '表头必须是九个不同的非空单行文字');
  const closing = Array.isArray(workbook.closing_row) ? workbook.closing_row : [];
  if (closing.length !== FORMAT.header_columns || closing.some((v) => typeof v !== 'string' || v !== '' && !oneLine(v)) || !closing.some((v) => v !== '')) issue('/workbook/closing_row', '收尾行必须是九格文字，至少一格非空');
  if(closing[2]!==''&&(typeof closing[2]!=='string'||!/^[0-9]+$/.test(closing[2])||!Number.isSafeInteger(Number(closing[2]))||Number(closing[2])===1))problems.push({pointer:'/workbook/closing_row',message:'收尾行的 C 只能为空或不等于 1 的安全非负整数',fix:'管理员按 runtime-profile@1 修正收尾行后重新发布'});
  if(workbook.template!==undefined&&(!isRecord(workbook.template)||typeof workbook.template.sha256!=='string'||!/^[a-f0-9]{64}$/.test(workbook.template.sha256)||typeof workbook.template.xlsx_base64!=='string'||!workbook.template.xlsx_base64))issue('/workbook/template','执行器模板要写成 {sha256, xlsx_base64}');
  if (typeof workbook.autoid_pattern === 'string') {
    try { if (!workbook.autoid_pattern.startsWith('^') || !workbook.autoid_pattern.endsWith('$') || workbook.autoid_pattern.length > 200) throw new Error(); new RegExp(workbook.autoid_pattern, 'u'); } catch { issue('/workbook/autoid_pattern', '用例号形状必须是有首尾锚点的正则表达式，最多 200 字符'); }
  }
  const seats: RuntimeProfile['seats'] = [];
  const document = sourceDocument(contract);
  const certification = isRecord(document?.certification) ? document.certification : {};
  const objects = new Set<string>(); const devices = new Set<string>(); const ordinals = new Set<number>();
  if (!Array.isArray(value.seats)) issue('/seats', '没有座位列表');
  for (const [i, raw] of (Array.isArray(value.seats) ? value.seats : []).entries()) {
    const at = `/seats/${i}`;
    if (!isRecord(raw)) { issue(at, '座位不是对象'); continue; }
    if (typeof raw.object !== 'string' || !contract.objects.includes(raw.object) || objects.has(raw.object)) issue(`${at}/object`, '座位对象不存在或重复');
    if (typeof raw.device !== 'string' || !bed?.devices.some((d) => d.name === raw.device && d.type === 'load-balancer') || devices.has(raw.device)) issue(`${at}/device`, '座位设备不是测试环境里的被测设备或重复');
    if (!Number.isSafeInteger(raw.ordinal) || (raw.ordinal as number) < 0 || ordinals.has(raw.ordinal as number)) issue(`${at}/ordinal`, '网关序号不是非负整数或重复');
    const type=bed?.devices.find(device=>device.name===raw.device)?.type;
    const capacity=Math.min(bed?.devices.filter(device=>device.type===(type??'load-balancer')).length??0,Number(value.device_count));
    if(bed&&Number.isSafeInteger(value.device_count)&&Number(value.device_count)>0&&Number.isSafeInteger(raw.ordinal)&&Number(raw.ordinal)>=capacity)problems.push({pointer:`${at}/ordinal`,message:`框架取不到那台设备，这份自动化用例 Excel 不会执行测试：对象 ${String(raw.object)} 的零基序号 ${String(raw.ordinal)} 超出 ${type??'load-balancer'} 容量 ${capacity}`,fix:'按冻结测试环境清单与预检设备数量修正对象映射后重新编译整份自动化用例 Excel',capacityExceeded:true});
    objects.add(String(raw.object)); devices.add(String(raw.device)); ordinals.add(raw.ordinal as number);
    seats.push({ object: String(raw.object), device: String(raw.device), ordinal: raw.ordinal as number });
  }
  // A second execution object can refer to a physical seat only through an explicit binding
  // in both the runner's contract and this profile. An alias cannot own another alias.
  const aliases = new Set<string>();
  if (value.managed_seats !== undefined && !Array.isArray(value.managed_seats)) issue('/managed_seats', '受管对象与物理设备的绑定须为列表');
  const links = Array.isArray(certification.managed_seats) ? certification.managed_seats.filter(isRecord) : [];
  for (const [i, link] of (Array.isArray(value.managed_seats) ? value.managed_seats : []).entries()) {
    const at = '/managed_seats/' + i;
    if (!isRecord(link) || Object.keys(link).some(key => !['object','seat','ordinal'].includes(key)) ||
        !oneLine(link.object) || !contract.objects.includes(link.object) || objects.has(link.object) ||
        !oneLine(link.seat) || aliases.has(link.seat) || !Number.isSafeInteger(link.ordinal)) {
      issue(at, '受管对象重复、未声明或未指向物理设备');
      continue;
    }
    const physical = seats.find(s => s.object === link.seat && s.ordinal === link.ordinal);
    const declared = links.filter(row => row.object === link.object);
    if (!physical || declared.length !== 1 || declared[0]!.seat !== link.seat || declared[0]!.ordinal !== link.ordinal) {
      issue(at, '受管对象、物理设备及序号与执行器声明不一致');
      continue;
    }
    aliases.add(link.object);
    objects.add(link.object);
    seats.push({ ...physical, object: link.object });
  }
  const hosts: RuntimeProfile['hosts'] = [];
  const hostPairs = new Set<string>();
  if (!Array.isArray(value.hosts)) issue('/hosts', '没有主机方法列表');
  for (const [i, raw] of (Array.isArray(value.hosts) ? value.hosts : []).entries()) {
    const at = `/hosts/${i}`;
    if (!isRecord(raw)) { issue(at, '主机方法不是对象'); continue; }
    if (typeof raw.object !== 'string' || typeof raw.method !== 'string' || !runtimeMethod(contract, raw.object, raw.method)) issue(at, '主机方法不是执行器规则启用组合');
    const pair = JSON.stringify([raw.object, raw.method]); if (hostPairs.has(pair)) issue(at, '主机方法重复'); hostPairs.add(pair);
    if (typeof raw.device !== 'string' || !bed?.devices.some((d) => d.name === raw.device && d.type !== 'load-balancer' && d.type !== 'console')) issue(`${at}/device`, '主机方法没有指向测试环境的测试主机');
    const device=bed?.devices.find(device=>device.name===raw.device);
    if(raw.ordinal!==undefined){
      if(!Number.isSafeInteger(raw.ordinal)||Number(raw.ordinal)<0)issue(at+'/ordinal','对象序号必须是显式安全非负整数');
      else if(device&&Number(raw.ordinal)>=bed!.devices.filter(member=>member.type===device.type).length)problems.push({pointer:at+'/ordinal',message:`框架取不到那台设备，这份自动化用例 Excel 不会执行测试：对象 ${String(raw.object)} 的零基序号 ${raw.ordinal} 超出 ${device.type} 容量`,fix:'按冻结测试环境同类型设备数量修正序号后重新编译整份自动化用例 Excel',capacityExceeded:true});
    }
    hosts.push({ object: String(raw.object), method: String(raw.method), device: String(raw.device),...(typeof raw.ordinal==='number'?{ordinal:raw.ordinal}:{}) });
  }
  const allowed: AllowedCall[] = [];
  const pairs = new Set<string>();
  if (!Array.isArray(value.allowed) || !value.allowed.length) issue('/allowed', '允许组合必须是非空列表');
  for (const [i, raw] of (Array.isArray(value.allowed) ? value.allowed : []).entries()) {
    const at = `/allowed/${i}`;
    if (!isRecord(raw)) { issue(at, '允许组合不是对象'); continue; }
    const method = runtimeMethod(contract, String(raw.object), String(raw.method));
    if (!method) issue(at, '允许组合不在执行器规则启用集合里');
    const declared=DISPATCH.dispatches.find(v=>v.dispatch===method?.dispatch);
    const listed=isRecord(raw.parameters)?raw.parameters:{};
    const omitted=neverSupplied(raw,method??null,listed);
    if(omitted.problem)issue(`${at}/unsupplied`,omitted.problem);
    else if(method&&omitted.names.length){
      const document=sourceDocument(contract);
      const rawEntry=document&&Array.isArray(document.entries)?document.entries.find(item=>isRecord(item)&&item.e===method.object&&item.f===method.method):null;
      if(isRecord(rawEntry)&&document)method.authority=readAuthority(document,rawEntry,method.parameters.map(param=>param.name),omitted.names);
    }
    const roleIssue=(pointer:string)=>problems.push({pointer,message:declared?.roles.length?'该派发方式不支持配置的参数角色；不能冒充其他角色':declared?.missing??'派发方式缺少可验证角色声明',fix:declared?.roles.length?'集成者按派发角色声明表修正配置或保持未开，重新发布后新建运行':declared?.next??'按包格式表补齐派发角色及检查，另写一页后重新发布'});
    if(method&&!method.authority&&(declared?.requires_method_review||method.parameters.length===0)&&raw[FORMAT.method_review_field]!==true)problems.push({pointer:at+'/'+FORMAT.method_review_field,message:declared?.requires_method_review?declared.missing!:'零参数方法内部动作没有被参数角色和拒绝表验证',fix:declared?.requires_method_review?declared.next!:'集成者逐个只读审阅后在 allowed 项显式写 reviewed:true 决定开；否则保持未开，重新发布后新建运行'});
    if(!method?.authority&&(!declared||!declared.roles.length))roleIssue(at);
    const pair = JSON.stringify([raw.object, raw.method]); if (pairs.has(pair)) issue(at, '允许组合重复'); pairs.add(pair);
    if (!isRecord(raw.parameters)) issue(`${at}/parameters`, '没有参数角色映射对象');
    const parameters = Object.create(null) as Record<string, string>;
    for (const [name, role] of Object.entries(isRecord(raw.parameters) ? raw.parameters : {})) {
      const pat = `${at}/parameters/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`;
      const param = method?.parameters.find((v) => v.name === name);
      if(typeof role==='string'&&!method?.authority&&!declared?.roles.some(candidate=>candidate===role))roleIssue(pat);
      if (!param || param.redacted) issue(pat, '参数不在签名里或是脱敏凭据参数');
      if (typeof role !== 'string' || (!FORMAT.parameter_roles.includes(role)&&!method?.authority?.roles[role])) issue(pat, '不认识的参数角色');
      if (role === 'device_cli' && !seats.some((v) => v.object === raw.object)) issue(pat, '设备命令参数没有匹配的座位');
      if (role === 'device_readonly_shell' && !seats.some((v) => v.object === raw.object)) issue(pat, '设备只读 shell 参数没有匹配的座位');
      if (role === 'host_shell' && !hosts.some((v) => v.object === raw.object && v.method === raw.method)) issue(pat, '主机 shell 参数没有匹配的主机方法');
      if (typeof role === 'string') parameters[name] = role;
    }
    const managed = Object.entries(method?.authority?.parameters ?? {}).filter(([, parameter]) => parameter.role === 'execution_context');
    const selectors = Object.keys(parameters).filter(name => parameters[name] === 'execution_context');
    if ((managed.length || selectors.length) && (managed.length !== 1 || managed[0][0] !== 'context' || selectors.length !== 1 || selectors[0] !== 'context' || !Object.values(parameters).includes('device_cli'))) {
      issue(`${at}/parameters`, '受管设备方法必须在执行器规则和测试环境配置中以唯一的 context 参数声明 execution_context 角色');
    }
    allowed.push({ object: String(raw.object), method: String(raw.method), parameters, ...(raw[FORMAT.method_review_field]===true?{reviewed:true}:{}), ...(omitted.names.length?{unsupplied:omitted.names}:{}) });
  }
  if(value.block_model!==undefined&&typeof value.block_model!=='boolean')issue('/block_model','block_model 必须是显式布尔声明');
  const assertions = allowed.filter((v) => Object.values(v.parameters).some((role) => role === 'literal_assertion'));
  const runnerRuntime=isRecord(document?.runtime)?document.runtime:{},block=isRecord(runnerRuntime.block_model)?runnerRuntime.block_model:{},defaultCall=isRecord(block.default_assertion)?block.default_assertion:{};
  const defaults=value.block_model===true||assertions.length>1&&isRecord(block.default_assertion)?assertions.filter(call=>call.object===defaultCall.object&&call.method===defaultCall.method):assertions;
  if (defaults.length !== 1) issue('/allowed', '必须配置唯一的字面断言组合，供生成器从 expects 产生断言');
  for (const call of assertions) {
    const names = Object.keys(call.parameters).filter((name) => call.parameters[name] === 'literal_assertion');
    const method = runtimeMethod(contract, call.object, call.method);
    // A required parameter filled by the executor (the previous step's return, e.g. the `result` of the two-argument
    // checkpoints) is not the model's to write: only such parameters may be required besides the expectation.
    if (names.length !== 1 || method?.parameters.some((p) => p.required && p.name !== names[0] && call.parameters[p.name] !== 'executor_return'&&!(value.block_model===true&&call.parameters[p.name]==='checkpoint_count'))) issue('/allowed', '字面断言只能有一个预期结果参数，其他必填参数只能是由执行器提供上一步返回的参数');
  }
  const fold_newlines: RuntimeProfile['fold_newlines'] = [];
  if (value.fold_newlines !== undefined && !Array.isArray(value.fold_newlines)) issue('/fold_newlines', '折叠换行名单必须是对象和方法组合列表');
  const folded = new Set<string>();
  for (const [i, raw] of (Array.isArray(value.fold_newlines) ? value.fold_newlines : []).entries()) {
    if (!isRecord(raw) || typeof raw.object !== 'string' || typeof raw.method !== 'string' || !allowed.some((v) => v.object === raw.object && v.method === raw.method)) { issue(`/fold_newlines/${i}`, '折叠换行名单必须是本轮允许的组合'); continue; }
    const key = JSON.stringify([raw.object, raw.method]); if (folded.has(key)) issue(`/fold_newlines/${i}`, '折叠换行组合重复'); folded.add(key);
    fold_newlines.push({ object: raw.object, method: raw.method });
  }
  const hasWait = allowed.some((call) => Object.values(call.parameters).some((role) => role === 'wait'));
  if (hasWait && (!Number.isSafeInteger(value.max_wait_seconds) || (value.max_wait_seconds as number) < 1)) issue('/max_wait_seconds', '等待角色必须配置明确的正整数秒数上限');
  if(value.denied!==undefined)issue('/denied','拒绝词表已退役；删除该字段，按 runtime-contract@2 的闭集角色、完整命令与效果授权重发');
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
      issue('/managed_seats', '受管对象的每个调用都需要与执行器规则一致的身份和通道');
    }
  }
  if (value.preparation !== undefined && (!Array.isArray(value.preparation) || value.preparation.length < 1 || value.preparation.length > FORMAT.max_preparation_calls)) issue('/preparation', `测试执行前的调用必须是 1 至 ${FORMAT.max_preparation_calls} 项的列表；没有就不写这个字段`);
  for (const [i, raw] of (Array.isArray(value.preparation) ? value.preparation : []).entries()) {
    const at = `/preparation/${i}`;
    const call = isRecord(raw) ? allowed.find((v) => v.object === raw.object && v.method === raw.method) : undefined;
    if (call?.parameters.context === 'execution_context') { issue(at, '工作簿的测试执行前调用不能使用用例的受管会话'); continue; }
    if (!isRecord(raw) || Object.keys(raw).some((key) => !['object', 'method', 'args', 'keywords'].includes(key)) || !call || !seats.some((seat) => seat.object === raw.object) || !Object.values(call.parameters).includes('device_cli')) { issue(at, '测试执行前的调用只写 object、method、args 和 keywords，必须是座位对象上带设备命令参数的允许组合'); continue; }
    const keywords = raw.keywords === undefined ? {} : raw.keywords;
    if (!Array.isArray(raw.args) || !raw.args.length || raw.args.some((item) => !oneLine(item)) || !isRecord(keywords) || Object.values(keywords).some((item) => typeof item === 'number' ? !Number.isSafeInteger(item) : !oneLine(item))) { issue(at, '测试执行前的调用的 args 必须是非空的单行文字列表，keywords 的值必须是单行文字或整数'); continue; }
    preparation.push({ object: String(raw.object), method: String(raw.method), args: raw.args as string[], keywords: keywords as Record<string, string | number> });
  }
  if (isRecord(runtime.certification) && runtime.certification.initialization_sha256 !== undefined &&
      (!preparation.length || !contexts.length || initializationDigest(preparation) !== runtime.certification.initialization_sha256))
    issue('/runtime/certification/initialization_sha256', '工作簿初始化声明与受管环境的准备调用不符');
  const responderServices: ResponderService[] = [];
  if (value.responder_services !== undefined) {
    if (!Array.isArray(value.responder_services)) {
      issue('/responder_services', 'responder_services 必须是列表');
    } else {
      const seenNames = new Set<string>();
      for (const [i, raw] of value.responder_services.entries()) {
        const at = `/responder_services/${i}`;
        if (!isRecord(raw) || Object.keys(raw).some((key) => !['name', 'host', 'ip', 'target_addresses', 'temporary_tls_endpoint'].includes(key))) {
          issue(at, 'responder_services 项只写 name、host 及可选的 ip、target_addresses、temporary_tls_endpoint');
          continue;
        }
        if (typeof raw.name !== 'string' || !/^[a-z][a-z0-9_.-]{0,63}$/.test(raw.name) || seenNames.has(raw.name)) {
          issue(`${at}/name`, '应答者服务名无效或重复');
          continue;
        }
        if (typeof raw.host !== 'string' || !raw.host || (bed && !bed.devices.some((d) => d.name === raw.host))) {
          issue(`${at}/host`, '应答者服务的 host 必须是该测试环境清单里的设备名');
          continue;
        }
        if (raw.ip !== undefined && (typeof raw.ip !== 'string' || addressKey(raw.ip) === null)) {
          issue(`${at}/ip`, '应答者服务的 ip 必须是合法 IPv4 或 IPv6 地址');
          continue;
        }
        if (raw.target_addresses !== undefined && (!Array.isArray(raw.target_addresses) || raw.target_addresses.length < 1 || raw.target_addresses.some((addr) => !oneLine(addr)))) {
          issue(`${at}/target_addresses`, '应答者服务的 target_addresses 必须是至少 1 项的非空单行文字列表');
          continue;
        }
        if (raw.temporary_tls_endpoint !== undefined && typeof raw.temporary_tls_endpoint !== 'boolean') {
          issue(`${at}/temporary_tls_endpoint`, '应答者服务的 temporary_tls_endpoint 必须是布尔值');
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
  return problems.length ? { ok: false, problems } : { ok: true, profile: { ...(certified ? { certification: runtime.certification as Certification } : {}), ...(value.block_model!==undefined?{block_model:value.block_model===true}:{}),synthetic: value.synthetic === true, max_wait_seconds: hasWait ? value.max_wait_seconds as number : null, runtimeVersion: contract.runtimeVersion, digest: contract.pinned.identity, bed: String(value.bed), device_count: value.device_count as number, fold_newlines, workbook: workbook as unknown as RuntimeProfile['workbook'], seats, hosts, allowed, ...(contexts.length ? { execution_contexts: contexts } : {}), ...(responderServices.length ? { responder_services: responderServices } : {}), ...(preparation.length ? { preparation } : {}), ...(Array.isArray(value.trigger_types) ? { trigger_types: value.trigger_types as string[] } : {}) } };
}
