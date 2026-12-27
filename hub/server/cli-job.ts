import { documentsByRevision, type DocumentsByRevision } from '../refs/api.ts';
import { ExecutorStableName } from '../../contracts/api.ts';
import { secretUseLabels } from './secret-use-labels.ts';
// Administrator CLI only. Remote content is retained as sources; terminal output carries no remote body or resource names.
import { parseArgs } from 'node:util';
import { readFile, writeFile, mkdir, lstat, realpath } from 'node:fs/promises';
import { dirname, join, resolve, basename } from 'node:path';
import { ExecutorNames, ExecutorRegistry, ExecutorSource, registrationMissing, observationHashes, staleWarrant, type DispatchService, type JobStatus } from '../dispatch/api.ts';
import type { BuildKnowledge } from '../dispatch/api.ts';
import {VariableInputError,referencesIn} from '../../contracts/src/variables.ts';
import { currentExecutorDefinition, isAdmin, isSha256, sha256Hex, VariableError, type Principal, type RecordsKit } from '../records/api.ts';
import type { LeaseService } from '../leases/api.ts';
import { labelOf } from '../../contracts/generated/vocabulary.ts';
import { ResourceAssignmentSubject, UserId } from '../../contracts/src/common.ts';
import { CliError, UsageError } from './errors.ts';
import { decided } from './cli-arguments.ts';
import { teamOf } from './cli-team.ts';
import { changeDocuments, changeWarrant, showExecutor } from './cli-executor-definition.ts';
import type { DispatchView } from './api.ts';
export const EXECUTOR_USAGE = 'add --name=<名字> (<定义文件> | --reference=src:<摘要>) | name <现有执行器编号> <明确名字> | update <执行器> (<定义文件> | --reference=src:<摘要>) | show <执行器> [--json] | documents <执行器> [<槽位>=<文档名> …] [--remove=<槽位> …] | warrant <执行器> <核验函数@版本> | assign|unassign <执行器> (--team=<团队名或ID> | --user=<账户>) | list | disable <执行器>（定义里的 credential 引用命名密钥；换值用 secret set --name）';
export const JOB_USAGE = 'list --executor <执行器> | conformance --executor <执行器> [--save <目录>] | precheck --executor <执行器> [--booking <运行>] [--save <目录>] | dispatch --run <核验运行> --executor <执行器> | explain-release --run <核验运行> --executor <执行器> | status|resume <作业摘要> | dispose <作业摘要> --reconcile <编号> | --keep-unknown | --mark-failed --reason <原因> [--accept-possible-duplicate-effects] [--numeric-id（对账编号显式为整数）]';
/** The version of a pack that is in use (the highest published and not retired); null when there is none. */
export interface PackVersionsInUse { latestVersion(packId: string): Promise<{ version: string } | null> }
/**
 * One line for an executor whose verification function is not the version of its workflow that is in use, null otherwise.
 * A workflow version verifies with its own function, so until the executor's definition names it the Hub releases no
 * device verification of that version on this executor.
 */
export function staleWarrantLine(id: string, proof: { package?: unknown; warrant_id?: unknown } | undefined, inUse: string | null | undefined, target?: unknown): string | null {
  const pack = typeof proof?.package === 'string' ? proof.package : null;
  const stale = pack === null ? null : staleWarrant(proof?.warrant_id, pack, inUse);
  if (stale === null) return null;
  // The test environment comes first: the console shows these lines without executor numbers, and there it is what tells
  // two executors apart. The identity to name follows the version in use; a version that renamed the check names its own.
  const where = typeof target === 'string' && target !== '' && !target.includes('${') ? `测试环境 ${target} 的` : '';
  return `${where}执行器 ${id}：指定的核验函数是 ${stale.named}，工作流 ${pack} 现行的版本是 ${inUse}；${inUse} 核验的结果在这个执行器上不放行测试执行。更新：先对这个执行器执行 circle-hub executor warrant <执行器> ${stale.wanted}（新版本改了检查名时以新版本的为准），再用 circle-hub executor show <执行器> 检查输入槽文档，新版本要求的文档名不同或没有登记的，用 circle-hub executor documents <执行器> <槽位>=<文档名> 登记`;
}
/**
 * After a workflow version is published: the enabled executors of that workflow that name another version of its
 * verification function. Reads source definitions; the test environment is added where the definition resolves.
 */
export async function staleExecutorLines(records: RecordsKit, by: Principal, pack: string, inUse: string | null): Promise<string[]> {
  const lines: string[] = [];
  const registry = new ExecutorRegistry(records);
  for (const entry of await registry.sources(by)) {
    const source = entry.source as { enabled?: unknown; target?: unknown; proof?: { package?: unknown; warrant_id?: unknown } };
    if (source.enabled !== true || source.proof?.package !== pack || staleWarrantLine(entry.id, source.proof, inUse) === null) continue;
    let target: unknown = source.target;
    try { target = (await registry.get(entry.id))?.definition.target ?? target; } catch { /* a variable without a value: the line goes without the test environment */ }
    lines.push(staleWarrantLine(entry.id, source.proof, inUse, target)!);
  }
  return lines;
}
export function staleManifestLine(executor: { id: string; definition: { target: string } }, name: string, current: string): string {
  return `测试环境 ${executor.definition.target} 的执行器 ${executor.id}：登记的清单摘要与命名文档 ${name} 的旧修订相同。要使用现行修订 ${current}，请用 circle-hub executor update 重新登记执行器；清单由普通变量指定时，请更新该变量，再用 circle-hub executor list 检查`;
}

export interface JobCommandSession {
  ctx: { io: { cwd: string } };
  options: { readSecret?: (label: string) => Promise<string> };
  out(line: string): void;
  err(line: string): void;
  admin(): Promise<Principal>;
  member?(): Promise<Principal>;
  leases?(): Promise<Pick<LeaseService, 'registrations'>>;
  records(): Promise<RecordsKit>;
  hub(requireVaultKey?: boolean): Promise<{ dispatch: DispatchService | null; records: RecordsKit; executorRegistry: ExecutorRegistry; knowledge?: BuildKnowledge; deps?: { dispatch?: Pick<DispatchView, 'readiness'> }; registry?: PackVersionsInUse }>;
}
async function service(s: JobCommandSession, requireKey = true): Promise<DispatchService> {
  const hub = await s.hub(requireKey); if (hub.dispatch && hub.knowledge) hub.dispatch.options.knowledge = hub.knowledge; if (!hub.dispatch) throw new Error('作业服务没有可用的租约服务'); return hub.dispatch;
}
function output(s: JobCommandSession, state: JobStatus): void {
  s.out(`阶段 ${state.phase}；码 ${state.outcome}（${labelOf('effect_outcome', state.outcome)}）；作业摘要 ${state.job}；冻结 ${Number(state.frozen)}；动作 ${state.events}`);
  if(state.qualifier_marks?.length)s.out('判定限定：'+state.qualifier_marks.map(mark=>labelOf('qualifier_mark',mark)).join('、'));
  for (const round of state.rounds ?? []) s.out(`第 ${round.round} 轮 ${labelOf('verdict', round.verdict)}${round.reason ? `；${labelOf('reason', round.reason)}` : ''}`);
  for(const request of state.requests ?? [])s.out(`待终结请求 ${request.id}；问题摘要 ${request.question_sha256 ?? '历史未记录'}；期限 ${request.deadline ?? '历史未记录'}`);
  if(state.marks?.length)s.out(`效果标记：${state.marks.map(mark=>labelOf('effect_mark',mark)).join('、')}`);
  if(state.disposition)s.out(`处置：${labelOf('disposition',state.disposition)}；决定人 ${state.decided_by ?? '未记录'}；时间 ${state.decided_at ?? '未记录'}`);
  if(state.unprobed_devices?.length)s.out(`未探测（非派发目标）：${state.unprobed_devices.map(device=>`清单第 ${device.index + 1} 台（类型 ${device.type ?? '清单未声明'}）`).join('、')}；只按清单身份参与拓扑与地址绑定，不派发命令`);
  if(state.unjudged?.length)s.out(`未对照：${state.unjudged.map(item=>item.pointer!==undefined?`条件 ${JSON.stringify(item.pointer)}`:`座位 ${JSON.stringify(item.seat ?? '')} 的 ${item.check ?? 'version'}`).join('、')}；没有运行锁定的构建，只把设备自述记为观察，不按任何版本判断；派发时按运行锁定的构建检查`);
  for(const condition of state.failed_conditions ?? [])s.out(`未满足条件：${JSON.stringify(condition.pointer)}；运算 ${condition.operator}`);
  for(const reading of state.condition_readings ?? [])s.out(`条件 ${JSON.stringify(reading.pointer)} 读到 ${reading.read}；要求 ${reading.expected}`);
  for(const check of state.failed_checks ?? [])s.out(`未满足检查：步骤 ${JSON.stringify(check.step)}${check.seat!==undefined?`；座位 ${JSON.stringify(check.seat)}`:''}${check.check!==undefined?`；检查 ${JSON.stringify(check.check)}`:''}；缺事实：${check.missing_fact}；下一步：${check.next_action}`);
  if(state.admin_release)for(const check of state.admin_release.filter(check=>check.satisfied!==true))s.out('管理员放行说明：'+JSON.stringify(check));
  if(state.admin_release_missing)s.out('管理员放行说明：诊断记录未能保存或读取，请查看管理员日志');
  if (state.reason) s.out(`说明：${state.reason}`);
  if (state.missing_fact) s.out(`缺事实：${state.missing_fact}`);
  if (state.result) s.out(`结果引用 ${state.result}`);
  if (state.next_action) s.out(`下一步：${state.next_action}`);
}
export async function readUploadedCommandBytes(records: Pick<RecordsKit, 'artifacts'>, by: Principal, reference: string): Promise<Uint8Array> {
  return (await readUploadedSource(records, by, reference)).bytes;
}
export async function readUploadedSource(records: Pick<RecordsKit, 'artifacts'>, by: Principal, reference: string): Promise<{ bytes: Uint8Array; mediaType: string }> {
  if (!reference.startsWith('src:') || !isSha256(reference.slice(4))) throw new UsageError('上传引用须为 src:<完整摘要>，不接受片段或记录引用');
  const source = await records.artifacts.source(by, reference.slice(4), { consumer: 'function' });
  if (!source?.bytes) throw new CliError('上传原件不可读取；请检查当前账户的读取权限和原件读取策略');
  return { bytes: source.bytes, mediaType: source.mediaType };
}
async function readDefinition(s: JobCommandSession, records: RecordsKit, by: Principal, file?: string, reference?: string): Promise<unknown> {
  let bytes: Uint8Array;
  if (reference !== undefined) bytes = await readUploadedCommandBytes(records, by, reference);
  else {
    try { bytes = await readFile(resolve(s.ctx.io.cwd, file!)); } catch { throw new UsageError('执行器定义不是可读取的 JSON 文件'); }
  }
  let input: unknown;
  try { input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new UsageError('执行器定义不是有效的 UTF-8 JSON'); }
  const parsed = ExecutorSource.safeParse(input);
  if (!parsed.success) {
    const paths = [...new Set(parsed.error.issues.map(issue => '/' + issue.path.map(segment => String(segment).replaceAll('~', '~0').replaceAll('/', '~1')).join('/')))];
    throw new UsageError('执行器源定义字段无效：' + paths.join('、') + '；请按字段修正定义，凭据只使用命名密钥引用');
  }
  return input;
}
async function executorLine(s:JobCommandSession,registry:ExecutorRegistry,by:import('../records/api.ts').Principal,e:import('../dispatch/api.ts').RegisteredExecutor) {
 const uses = await secretUseLabels(registry.records, by, e.variables);
 s.out(`执行器编号 ${e.id}；定义摘要 ${e.digest}；启用 ${Number(e.definition.enabled)}；具备派发登记 ${Number(registrationMissing(e.definition).length===0)}；解析后摘要 ${e.resolved_digest}；引用 ${uses.join('、')||'无'}`);
}
export async function executorCommand(s: JobCommandSession, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args;
  let parsed;
  try { parsed = parseArgs({ args: [...rest], options: { secret: { type: 'boolean' }, reference: { type: 'string' }, name: { type: 'string' }, team: { type: 'string' }, user: { type: 'string' }, json: { type: 'boolean' }, remove: { type: 'string', multiple: true } }, allowPositionals: true, strict: true }); } catch { throw new UsageError('命令参数写法无效；密钥只从标准输入读取'); }
  if(parsed.values.secret)throw new UsageError('--secret 已退役：用 circle-hub secret set --name <名字> 换钥匙，引用它的执行器下次开会话用新版本');
  if (parsed.values.json !== undefined && sub !== 'show') throw new UsageError('参数无效：--json 只用于 show。去掉 --json，或写成 executor show <执行器> --json。');
  if (parsed.values.remove !== undefined && sub !== 'documents') throw new UsageError('参数无效：--remove 只用于 documents。写成 executor documents <执行器> --remove=<槽位>。');
  if (sub === 'show' && parsed.positionals.length !== 1) throw new UsageError('参数无效：show 要给一个执行器。写成 executor show <执行器> [--json]。');
  if (sub === 'documents' && parsed.positionals.length < 1) throw new UsageError('参数无效：documents 要先给执行器。写成 executor documents <执行器> <槽位>=<文档名> …。');
  if (sub === 'warrant' && parsed.positionals.length !== 2) throw new UsageError('参数无效：warrant 要给执行器和核验函数。写成 executor warrant <执行器> <核验函数@版本>。');
  const assignment = sub === 'assign' || sub === 'unassign';
  if (assignment) {
    if (parsed.positionals.length !== 1 || parsed.values.reference !== undefined || (parsed.values.team !== undefined) === (parsed.values.user !== undefined)) throw new UsageError('执行器分配须且只能指定 --team=<团队名或ID> 或 --user=<账户>');
  } else if (parsed.values.team !== undefined || parsed.values.user !== undefined) throw new UsageError('团队和账户参数只用于 assign/unassign');
  if (sub==='add' && !ExecutorStableName.safeParse(parsed.values.name).success) throw new UsageError('新执行器须用 --name 明确指定名字；名字不能使用内部编号');
  if (sub!=='add' && parsed.values.name!==undefined) throw new UsageError('--name 只用于登记新执行器；给现有执行器命名用 executor name <编号> <名字>');
  if (sub==='name' && (parsed.positionals.length!==2 || !ExecutorStableName.safeParse(parsed.positionals[1]).success)) throw new UsageError('给现有执行器命名：executor name <现有编号> <明确名字>');
  const reference = parsed.values.reference;
  const fileCount = sub === 'add' ? 1 : sub === 'update' ? 2 : null;
  if (reference !== undefined && (fileCount === null || parsed.positionals.length !== fileCount - 1) || fileCount !== null && reference === undefined && parsed.positionals.length !== fileCount) throw new UsageError('定义文件和 --reference 必须且只能提供一种；引用只用于 add/update');
  if (reference !== undefined && (!reference.startsWith('src:') || !isSha256(reference.slice(4)))) throw new UsageError('上传引用须为 src:<完整摘要>');
  const by = assignment && s.member ? await s.member() : await s.admin();
  const hub = await s.hub(sub === 'add' || sub === 'update' || sub === 'documents' || sub === 'warrant'); const registry = hub.executorRegistry;
  if(sub==='name'){
    const result=await new ExecutorNames(hub.records).assign(by,parsed.positionals[0],parsed.positionals[1]);
    s.out(`执行器名字 ${result.binding.name} ${result.created?'已登记':'已存在'}；源定义和历史未改变`);return 0;
  }
  if (assignment) {
    const current = await registry.readSource(parsed.positionals[0]);
    if (!current) throw new CliError('执行器不可用');
    if (!isAdmin(by)) {
      if (!s.leases) throw new CliError('只有管理员或环境登记主人可以分享测试环境');
      const registrations = await (await s.leases()).registrations('');
      const owned = registrations.filter(row => row.owner === by.id).map(row => row.prefix);
      if (!current.source.resources.length || !current.source.resources.every(res => owned.some(prefix => res.startsWith(prefix)))) {
        throw new CliError('只有管理员或环境登记主人可以分享测试环境');
      }
    }
    let recipient: { id: string; name: string } | null = null;
    if (parsed.values.team !== undefined) {
      const teamArg = parsed.values.team;
      if (isAdmin(by)) {
        recipient = await hub.records.teams.get(by, await teamOf(hub.records.teams, by, teamArg));
      } else if (hub.records.teams.findForShare) {
        const matched = await decided(() => hub.records.teams.findForShare!(by, teamArg));
        if (matched.status === 'ambiguous') throw new UsageError(`有 ${matched.count} 个团队都叫“${teamArg.slice(0, 80)}”；请联系管理员在控制台处理`);
        if (matched.status === 'not_found') throw new UsageError(`没有叫“${teamArg.slice(0, 80)}”的团队`);
        recipient = matched.team;
      }
    } else {
      recipient = UserId.safeParse(parsed.values.user).success ? await hub.records.principals.get(parsed.values.user!) : await hub.records.principals.findByName(parsed.values.user!);
    }
    if (!recipient) throw new CliError(parsed.values.team !== undefined ? '团队不可用' : '账户不可用');
    const subject = ResourceAssignmentSubject.parse(recipient.id);
    if (sub === 'assign') await decided(() => hub.records.authorizations.assignResource(by, current.id, subject));
    else await decided(() => hub.records.authorizations.unassignResource(by, current.id, subject));
    // The registration may write the environment's name through an ordinary variable: the answer names the environment, not the reference.
    const environment = (await registry.get(current.id).then((found) => found?.definition.target, () => undefined)) ?? current.source.target;
    s.out(sub === 'assign' ? `测试环境 ${environment} 已分配给 ${recipient.name}` : `已撤回测试环境 ${environment} 给 ${recipient.name} 的分配`);
    return 0;
  }
  if (sub === 'list' && !parsed.positionals.length) {
    const entries=await registry.sources(by);
    // The version of a workflow that is in use, read once per workflow. A read that fails costs the lines about executors left
    // behind, said once, never the list itself.
    const inUse=new Map<string,string|null>();let unread=false;
    const versionInUse=async(pack:string):Promise<string|null>=>{if(!inUse.has(pack)){let version:string|null=null;try{version=(await hub.registry?.latestVersion(pack))?.version??null;}catch{unread=true;}inUse.set(pack,version);}return inUse.get(pack)??null;};
    let revisions: DocumentsByRevision | undefined;
    for(const source of entries){
      try {
        const e = await registry.get(source.id);
        if (!e) continue;
        await executorLine(s, registry, by, e);
        if (!e.definition.calls.submit.write) s.out(`执行器 ${e.id}：写声明未写；请 executor update 补齐`);
        const stale = e.definition.enabled ? staleWarrantLine(e.id, e.definition.proof, await versionInUse(e.definition.proof.package), e.definition.target) : null;
        if (stale !== null) s.out(stale);
        if (e.definition.manifest_sha256) {
          revisions ??= await documentsByRevision(hub.records.pointers).catch(() => {
            s.err('注意：未能读取命名文档的修订记录，无法检查执行器登记的清单');
            return new Map();
          });
          for (const doc of revisions.get(e.definition.manifest_sha256) ?? []) {
            if (doc.current !== e.definition.manifest_sha256) s.out(staleManifestLine(e, doc.name, doc.current));
          }
        }
      } catch(error){if(!(error instanceof VariableError)&&!(error instanceof VariableInputError))throw error;const names=[...new Set(referencesIn(source.source).filter(ref=>ref.kind==='var').map(ref=>ref.name))];s.out(`执行器编号 ${source.id}；定义摘要 ${source.digest}；启用 ${Number(source.source.enabled)}；具备派发登记 0；解析后摘要 未解析；普通变量 ${names.join('、')} 缺决定或取值不合定义：先 var show <名字> --value 检查并 var set，再重做 executor list`);}
    }
    if(unread)s.err('注意：没有读到工作流现行的版本，没有检查执行器指定的核验函数是不是现行版本的');
    s.out(`执行器 ${entries.length}`); return 0;
  }
  if (sub === 'disable' && parsed.positionals.length === 1) {
    const e = await registry.disable(by, parsed.positionals[0]); s.out(`执行器编号 ${e.id}；定义摘要 ${e.digest}；启用 0`); return 0;
  }
  if (sub === 'add') {
    const input = await readDefinition(s, hub.records, by, parsed.positionals[0], reference);
    const e = await registry.add(by, input, parsed.values.name); s.out(`执行器名字 ${parsed.values.name} 已登记`); await executorLine(s,registry,by,e); return 0;
  }
  if (sub === 'update') {
    const [id, file] = parsed.positionals; const definition = await readDefinition(s, hub.records, by, file, reference);
    const e = await registry.update(by, id, definition);
    await executorLine(s,registry,by,e); return 0;
  }
  // The stored definition read out, and one field of it changed without the file (cli-executor-definition.ts).
  if (sub === 'show') { await showExecutor(s, registry, parsed.positionals[0], parsed.values.json === true); return 0; }
  if (sub === 'documents') {
    const [id, ...words] = parsed.positionals;
    await changeDocuments(s, registry, by, id, words, parsed.values.remove ?? [], (e) => executorLine(s, registry, by, e)); return 0;
  }
  if (sub === 'warrant') { await changeWarrant(s, registry, by, parsed.positionals[0], parsed.positionals[1], (e) => executorLine(s, registry, by, e)); return 0; }
  throw new UsageError(`executor 的子命令：${EXECUTOR_USAGE}`);
}
async function exportPrecheck(s: JobCommandSession, dispatch: DispatchService, job: string, destination: string): Promise<number> {
  let parent = resolve(s.ctx.io.cwd, destination); const missing: string[] = [];
  while (!await lstat(parent).then(() => true, () => false)) { missing.unshift(basename(parent)); const next = dirname(parent); if (next === parent) throw new UsageError('暂存目录不可用'); parent = next; }
  const target = join(await realpath(parent), ...missing);
  for (let dir = target;; dir = dirname(dir)) {
    if (await lstat(join(dir, '.git')).then(() => true, () => false)) throw new UsageError('--save 必须在 Git 仓库外的暂存目录');
    if (dirname(dir) === dir) break;
  }
  await mkdir(target, { recursive: true, mode: 0o700 });
  const events = await dispatch.journal.events(job);
  const binding = await dispatch.journal.binding(job);
  const definitionBytes = await (await s.records()).objects.get(binding.executor_digest);
  if (!definitionBytes) throw new Error('冻结的执行器定义不可读取');
  const { ExecutorDefinition } = await import('../dispatch/api.ts');
  const definition = ExecutorDefinition.parse(currentExecutorDefinition(JSON.parse(new TextDecoder().decode(definitionBytes)), binding.executor_digest));
  const refs = [...new Set(events.filter(e => /^(?:precheck(?:\.[0-9]+)?|query|submit|probe\.[0-9]+\.[^.]+)\.response$/.test(String(e.body.detail.phase))).flatMap(e => e.body.inputs).filter(r => /^src:[a-f0-9]{64}$/.test(r)))];
  const by = await s.admin(); const records = await s.records(); let count = 0; const hashes: Array<Record<string, unknown>> = [];
  for (const reference of refs) {
    const source = await records.artifacts.source(by, reference.slice(4), { consumer: 'function' });
    if (!source?.bytes) throw new Error('预检原件的读取策略未放行，不能导出');
    const file = `observation-${++count}.json`;
    await writeFile(join(target, file), source.bytes, { mode: 0o600, flag: 'wx' });
    const phase = String(events.find(e => e.body.inputs.includes(reference) && /^(?:precheck(?:\.[0-9]+)?|query|submit|probe\.[0-9]+\.[^.]+)\.response$/.test(String(e.body.detail.phase)))?.body.detail.phase);
    const step = /^precheck\.([0-9]+)\.response$/.exec(phase);
    const config = step ? definition.precheck_reads[Number(step[1]) - 1] : definition;
    const probe = /^probe\.([0-9]+)\.([^.]+)\.response$/.exec(phase);
    const tags = {operation:phase.replace(/\.response$/,''),...(probe?{seat_index:Number(probe[1]),seat:definition.probes?.seats.find(s=>s.index===Number(probe[1]))?.seat ?? null,check:probe[2]}:{})};
    const protocolPointers = probe && definition.probes ? [definition.probes.output] : phase === 'query.response' ? Object.values(definition.reconciliation ?? {}) : phase === 'submit.response' ? Object.values(definition.receipt) : [];
    const pointers = [...new Set([...protocolPointers.filter((p): p is string => typeof p === 'string' && (p === '' || p.startsWith('/'))), ...(!protocolPointers.length ? [...(config?.capture_pointers ?? []), ...(config?.conditions ?? []).map(c => c.pointer)] : [])])];
    for (const pointer of pointers) {
      try { hashes.push({ file, reference, ...tags, ...observationHashes(source.bytes, pointer, phase === 'submit.response') }); }
      catch { hashes.push({ file, reference, ...tags, pointer, original_sha256:sha256Hex(source.bytes), missing_fact: '该指针缺少有效工具回答或字段，不能计算内容摘要' }); }
    }
  }
  await writeFile(join(target, 'checksums.json'), JSON.stringify({ definition_sha256: binding.executor_digest, observations: hashes }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  return count;
}
export async function jobCommand(s: JobCommandSession, args: readonly string[]): Promise<number> {
  const [sub, ...rest] = args;
  let parsed;
  try { parsed = parseArgs({ args: [...rest], allowPositionals: true, strict: true, options: {
    executor: { type: 'string' }, booking: { type: 'string' }, save: { type: 'string' }, run: { type: 'string' }, reconcile: { type: 'string' },
    'keep-unknown': { type: 'boolean' }, 'mark-failed': { type: 'boolean' }, reason: { type: 'string' }, 'accept-possible-duplicate-effects': { type: 'boolean' }, 'numeric-id': { type: 'boolean' },
  } }); } catch { throw new UsageError('命令参数写法无效；密钥只从标准输入读取'); }
  const { positionals, values } = parsed;
  const flags: Record<string, Record<string, boolean>> = { list: {executor:true}, conformance: { executor: true, save: true }, precheck: { executor: true, booking: true, save: true }, dispatch: { run: true, executor: true }, 'explain-release':{run:true,executor:true}, status: {}, resume: {}, dispose: { reconcile: true, 'keep-unknown': true, 'mark-failed': true, reason: true, 'accept-possible-duplicate-effects': true, 'numeric-id': true } };
  if (!sub || !Object.hasOwn(flags, sub) || Object.keys(values).some(key => !Object.hasOwn(flags[sub], key))) throw new UsageError('该子命令不能使用这些参数');
  const by = await s.admin(); const dispatch = await service(s, sub !== 'status' && sub !== 'list' && sub !== 'explain-release');
  try {
  if(sub==='list' && values.executor && positionals.length===0) {
    const jobs=await dispatch.list(by,values.executor);for(const state of jobs)output(s,state);s.out(`未结束作业 ${jobs.length}`);return 0;
  }
  if(sub==='explain-release'&&values.run&&values.executor&&positionals.length===0){
    const report=await dispatch.explainRelease(by,values.run,values.executor);
    s.out('只读诊断范围：第 3 款放行条件和租约覆盖；派发时仍须完整重核九款');
    for(const check of report.checks)s.out(JSON.stringify(check));
    for(const row of report.rows){s.out(JSON.stringify({row_sha256:row.row_sha256,applicable:row.applicable}));for(const check of row.checks)s.out(JSON.stringify(check));}
    for(const gap of report.unresolved)s.out(`无判定前提 ${gap.premise}；缺事实：${gap.missing_fact}；下一步：${gap.next_action}`);
    if(report.lease_coverage)s.out(JSON.stringify(report.lease_coverage));
    s.out(`放行条件满足 ${Number(report.satisfied)}`);
    const covered=report.lease_coverage?.satisfied;
    if(report.lease_coverage)s.out(`租约覆盖 ${covered===null?'未知':Number(covered)}${covered===false?'：派发会被边界拒绝':''}`);
    // Unknown is not success: the exit code is 0 only when the release conditions hold and the lineage is known to hold every key.
    return report.satisfied&&covered===true?0:1;
  }
  if (sub === 'conformance' && values.executor && positionals.length === 0) {
    const state = await dispatch.conformance(by,values.executor); output(s,state);
    if (values.save) s.out(`已导出观察 ${await exportPrecheck(s,dispatch,state.job,values.save)} 份`);
    return (await dispatch.journal.events(state.job)).some(e=>e.body.detail.conformance_verified === true) ? 0 : 1;
  }
  if (sub === 'precheck' && values.executor && positionals.length === 0) {
    const state = await dispatch.precheck(by, values.executor, values.booking); output(s, state);
    try {
      const view = (await s.hub(false)).deps?.dispatch;
      if (!view?.readiness) s.out('本地只读就绪报告未知：报告尚未接线；原预检结论不变');
      else {
        const entry = await dispatch.registry.get(values.executor);
        if (!entry) s.out('本地只读就绪报告未知：目标配置不可读取；原预检结论不变');
        else s.out('本地只读就绪报告（不作许可或拒绝）：' + JSON.stringify(await view.readiness(by, entry.definition.target)));
      }
    } catch { s.out('本地只读就绪报告未知：读取未完成；原预检结论不变'); }
    if (values.save) s.out(`已导出观察 ${await exportPrecheck(s, dispatch, state.job, values.save)} 份`);
    const events = await dispatch.journal.events(state.job); return events.some(e => e.body.detail.readonly_verified === true) ? 0 : 1;
  }
  if (sub === 'dispatch' && values.run && values.executor && positionals.length === 0) {
    const state = await dispatch.dispatch(by, values.run, values.executor, job => s.out(`阶段已预留；作业摘要 ${job}`)); output(s, state); return state.outcome === 'effective' && !state.frozen ? 0 : 1;
  }
  if ((sub === 'status' || sub === 'resume') && positionals.length === 1) {
    const state = sub === 'status' ? await dispatch.status(by, positionals[0]) : await dispatch.resume(by, positionals[0]); output(s, state); return state.outcome === 'unknown' ? 1 : 0;
  }
  if (sub === 'dispose' && positionals.length === 1) {
    if (Number(values.reconcile !== undefined) + Number(values['keep-unknown'] === true) + Number(values['mark-failed'] === true) !== 1) throw new UsageError('处置必须且只能选择一个选项');
    if (values['mark-failed'] && !values.reason?.trim()) throw new UsageError('标记失败必须写 --reason');
    if (values['accept-possible-duplicate-effects'] && !values['mark-failed']) throw new UsageError('风险确认只用于标记失败');
    if (values['numeric-id'] && (values.reconcile === undefined || !/^-?(?:0|[1-9][0-9]*)$/.test(values.reconcile) || !Number.isSafeInteger(Number(values.reconcile)))) throw new UsageError('--numeric-id 要求可精确表示的十进制整数对账编号');
    const state = await dispatch.dispose(by, positionals[0], { choice: values.reconcile !== undefined ? 'reconcile' : values['keep-unknown'] ? 'keep_unknown' : 'mark_failed', remote_id: values['numeric-id'] ? Number(values.reconcile) : values.reconcile, reason: values.reason, acceptPossibleDuplicateEffects: values['accept-possible-duplicate-effects'] === true });
    output(s, state); return state.frozen ? 1 : 0;
  }
  throw new UsageError(`job 的子命令：${JOB_USAGE}`);
  } finally { await dispatch.close(); }
}

export const BED_USAGE = 'baseline record <执行器> --probe <id> [--reason <说明>] | baseline list [<执行器>] | baseline show <执行器> --probe <id> | hold clear <执行器> --reason <理由>';

export async function bedCommand(s: JobCommandSession, args: readonly string[]): Promise<number> {
  const [group, sub, ...rest] = args;
  if (group !== 'baseline' && group !== 'hold') throw new UsageError(`bed 的子命令：${BED_USAGE}`);
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      strict: true,
      options: {
        probe: { type: 'string' },
        reason: { type: 'string' },
      },
    });
  } catch {
    throw new UsageError('命令参数写法无效');
  }
  const { positionals, values } = parsed;
  const by = await s.admin();
  const dispatch = await service(s, group === 'baseline' && sub === 'record');
  try {
    if (group === 'hold') {
      if (sub !== 'clear' || positionals.length !== 1) throw new UsageError(`bed hold clear 用法：hold clear <执行器> --reason <理由>`);
      if (!values.reason || !values.reason.trim() || values.reason.includes('\n') || values.reason.includes('\r')) throw new UsageError('结清理由必须是一行非空说明');
      const result = await dispatch.clearBedHold(by, positionals[0], values.reason.trim());
      if (!result.cleared) { s.out('没有未结清的占用'); return 0; }
      s.out(`已结清占用：执行器 ${positionals[0]}；测试环境 ${result.bed}；作业 ${result.job.slice(0, 12)}；方式 admin`);
      return 0;
    }
    if (sub === 'record') {
      if (positionals.length !== 1 || !values.probe) throw new UsageError(`bed baseline record 用法：baseline record <执行器> --probe <id> [--reason <说明>]`);
      const executor = positionals[0];
      const result = await dispatch.recordBaseline(by, executor, values.probe, values.reason);
      s.out(`已登记基线：执行器 ${result.executor}；探针 ${result.probe}；原件摘要 ${result.sha256}；引用 ${result.reference}${result.reason ? `；理由 ${result.reason}` : ''}`);
      return 0;
    }
    if (sub === 'list') {
      if (positionals.length > 1) throw new UsageError(`bed baseline list 用法：baseline list [<执行器>]`);
      const executor = positionals[0];
      const records = await dispatch.listBaselines(by, executor);
      for (const item of records) {
        s.out(`执行器 ${item.executor}；探针 ${item.probe}；原件摘要 ${item.sha256}；引用 ${item.reference}；登记人 ${item.recorded_by}；登记时间 ${item.created_at}${item.reason ? `；理由 ${item.reason}` : ''}`);
      }
      s.out(`登记基线 ${records.length} 条`);
      return 0;
    }
    if (sub === 'show') {
      if (positionals.length !== 1 || !values.probe) throw new UsageError(`bed baseline show 用法：baseline show <执行器> --probe <id>`);
      const executor = positionals[0];
      const item = await dispatch.showBaseline(by, executor, values.probe);
      s.out(`执行器 ${item.executor}；探针 ${item.probe}；原件摘要 ${item.sha256}；引用 ${item.reference}；登记人 ${item.recorded_by}；登记时间 ${item.created_at}${item.reason ? `；理由 ${item.reason}` : ''}`);
      s.out(item.text);
      return 0;
    }
    throw new UsageError(`bed 的子命令：${BED_USAGE}`);
  } finally {
    await dispatch.close();
  }
}
