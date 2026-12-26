// Original runner contract, not an adapter into a new contract format. Identity covers all original members.
import { createHash } from 'node:crypto';
import FORMAT from '../tables/runtime-contract-format.json' with { type: 'json' };
import {readAuthority,type Authority} from './typed-contract.ts';
import type {Refusal} from './generated/skills/command-tools/command-check/grammar.ts';
import { isRecord } from './text.ts';
export interface Problem { capacityExceeded?:boolean; pointer: string; message: string; fix: string }
export interface RuntimeParameter { name: string; kind: string; required: boolean; redacted: boolean }
/** The legacy reader verifies signatures only; unknown/raw metadata never becomes typed authority. */
/** cellFormats: the formats by which a method that selects a cell cuts a table, where the contract lists them. */
export interface RuntimeEntry { object: string; method: string; dispatch: string; parameters: RuntimeParameter[]; sourcePointer?: string; authority?: Authority | null; cellFormats?: readonly string[] }
export interface PinnedIdentity { identity: string; build: string; bytes: string | null }
/**
 * The runner's own cleanup (a runtime-contract@2 addition, decision 112): at every case boundary and at the end of a workbook
 * the runner clears the listed objects, deriving its clear commands from every command line it sent, tested against these
 * prefix rules in source order (first hit wins). Only the prefixes are declared, never the clear commands: many are
 * module-wide and are not a teardown a case may copy. `pinned` says whether the original contract's source_hashes record
 * the same digest for the source; when it does not, the digest is the Hub-side declaration only.
 */
export interface CommandDomainProbe { command: string; reference: string; read_only: true }
export interface RunnerCleanupOrder { rule_match: 'first_hit'; tail: string[]; before: Array<[string, string]> }
export interface RunnerCleanupRule { prefixes: string[]; clears?: string[]; line: number | null; probe?: CommandDomainProbe }
export interface RunnerCleanup { source: string; sha256: string; objects: string[]; order?: RunnerCleanupOrder; rules: RunnerCleanupRule[]; pinned: boolean }
/**
 * Device commands the runner is never asked to send (a runtime-contract@2 addition, decision 114). The reference
 * implementation bans, unconditionally, the commands that take a shared environment's device down or wipe it with its
 * management access (the source of the declaration and its digest are declared here). The
 * same set is written on the locked command tree, never on wording: exact paths, paths with everything under them, and path
 * segments anywhere (the lifecycle verbs). With it, a device CLI effect that names no command scope authorises every command
 * the locked tree resolves, except these.
 */
export interface DestructiveCommands { source: string; sha256: string; exact: string[]; prefixes: string[]; segments: string[] }
export interface FailureMarkers { source: string; sha256: string; lines: string[] }
export interface RefusedAccess { source: string; sha256: string; rows: Array<{ object: string; method: string; access: string[] }> }
/** facts: what the executor says that it does by itself (runtime.block_model.facts), one line of English each. Nothing is checked by them: the tasks of the models have them word for word (executor-rules.ts). */
export interface RuntimeContract { cellOutputType?: 'ipv4'|'ipv6'; runtimeVersion: string; digest: string; pinned: PinnedIdentity; objects: string[]; enabled: RuntimeEntry[]; cleanup?: RunnerCleanup; destructive?: DestructiveCommands; failureMarkers?: FailureMarkers; refusedAccess?: RefusedAccess; facts?: string[] }
export function refusedAccess(contract: RuntimeContract, object: string, method: string): string[] {
  return contract.refusedAccess?.rows.find((row) => row.object === object && row.method === method)?.access ?? [];
}
/** Whole path segments of a /commands path, or null when it is not one. */
const segmentsOf = (path: string): string[] | null => /^\/commands(\/[^/]+)*$/.test(path) ? path.split('/').filter(Boolean) : null;
const under = (path: string, prefix: string): boolean => { const a = segmentsOf(path), b = segmentsOf(prefix); return !!a && !!b && a.length >= b.length && b.every((segment, i) => a[i] === segment); };
/**
 * Which part of the runner contract's destructive-command declaration a command path hits (decision 114), or null: an exact
 * path, a declared path and everything under it, or a declared path segment anywhere. Compared on whole path segments.
 */
export function destructiveHit(contract: Pick<RuntimeContract, 'destructive'>, path: string): Refusal | null {
  const d = contract.destructive; if (!d) return null;
  if (d.exact.includes(path)) return { message: `命令 ${path}`, english: `the command ${path}` };
  const prefix = d.prefixes.find((p) => under(path, p)); if (prefix) return { message: `${prefix} 及其下的命令`, english: `${prefix} and the commands under it` };
  const segments = segmentsOf(path) ?? []; const segment = d.segments.find((s) => segments.includes(s)); return segment ? { message: `路径段 ${segment}`, english: `the path segment ${segment}` } : null;
}
/** The same declaration for a model that writes a plan, before it does: by the words of the commands, not the paths of the tree. */
export function destructiveNames({ exact, prefixes, segments }: DestructiveCommands): string {
  const named = (paths: readonly string[]): string => paths.map((path) => `\`${path.split('/').slice(2).map(decodeURIComponent).join(' ')}\``).join(', ');
  return [
    ...(exact.length ? [named(exact)] : []),
    ...(prefixes.length ? [`${named(prefixes)} and the commands under ${prefixes.length > 1 ? 'them' : 'it'}`] : []),
    ...(segments.length ? [`every command with the word ${segments.slice(0, -1).join(', ')}${segments.length > 1 ? ' or ' : ''}${segments.at(-1)} in its name`] : []),
  ].join('; ');
}
/**
 * Whether one effect authorises a device command path (decision 114): a declared command scope narrows as before; a device CLI
 * effect with no scope authorises the whole locked tree when the contract declares its destructive commands. A destructive
 * command is never authorised, whatever the scope.
 */
export function scopeAllows(contract: RuntimeContract, effect: { roles: string[]; command_scope?: string[]; commands?: unknown[] }, path: string): boolean {
  if (destructiveHit(contract, path) !== null) return false;
  if (effect.command_scope !== undefined) return effect.command_scope.some((prefix) => under(path, prefix));
  if (effect.commands !== undefined) return true;
  return contract.destructive !== undefined && effect.roles.includes('device_cli');
}
const sourceDocuments = new WeakMap<RuntimeContract, Record<string, unknown>>();
export function sourceDocument(contract: RuntimeContract): Record<string, unknown> | null { return sourceDocuments.get(contract) ?? null; }
/** What is wrong with a frozen document. english says message to the model that writes a plan: its self-check shows it. fix is for the administrator alone. */
export interface DocumentProblem extends Problem { english: string }
export type ParsedRuntimeContract = { ok: true; contract: RuntimeContract } | { ok: false; problems: DocumentProblem[] };
const SHA = /^[a-f0-9]{64}$/;
const pointer = (value: string): string => value.replaceAll('~', '~0').replaceAll('/', '~1');
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isLine = (value: unknown, most: number): value is string => nonempty(value) && value.length <= most && value === value.trim() && !/[\r\n]/.test(value);
const FACTS = 20, FACT_CHARS = 500;

/** Python-compatible sorted compact JSON, with UTF-8 text preserved. Unsafe numbers cannot prove original identity. */
export function contractCanonical(value: unknown): string {
  if (typeof value === 'string' && /[\uD800-\uDFFF]/u.test(value)) throw new Error('执行器规则文字含未配对的代理字符，无法按 UTF-8 重算');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error('执行器规则数字必须是可精确表示的整数');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(contractCanonical).join(',')}]`;
  if (!isRecord(value)) throw new Error('执行器规则含有不是 JSON 的值');
  return `{${Object.keys(value).sort().map((key) => {
    if (/[\uD800-\uDFFF]/.test(key)) throw new Error('执行器规则键含有 BMP 以外或未配对的字符');
    return `${JSON.stringify(key)}:${contractCanonical(value[key])}`;
  }).join(',')}}`;
}
export function runtimeDigest(value: Record<string, unknown>): string {
  const unsigned = Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'contract_sha256'));
  return createHash('sha256').update(contractCanonical(unsigned), 'utf8').digest('hex');
}
export function runtimeMethod(contract: RuntimeContract, object: string, method: string): RuntimeEntry | null {
  return contract.enabled.find((entry) => entry.object === object && entry.method === method) ?? null;
}
/** The members a runtime-contract@2 document adds on top of the original contract (Hub-side deployment declaration). */
const ADDITIONS = ['types', 'roles', 'effects', 'promotions', 'cleanup', 'destructive', 'exec_failure_markers', 'refused_access'];
/**
 * Runtime members B1 reads that the pinned original contract does not have. That original (canonical identity
 * ca32544f…) has exactly minimum_version, runner_source, runner_sha256 and found_times_supported. block_model and
 * checkpoint_two_argument are the closed @2 additions; found_times_supported stays. This is not "drop every unknown
 * runtime member".
 */
export const RUNTIME_ADDITIONS = ['block_model', 'checkpoint_two_argument'] as const;
function withoutRuntimeAdditions(member: Record<string, unknown>): Record<string, unknown> {
  if (!RUNTIME_ADDITIONS.some((field) => Object.hasOwn(member, field))) return member;
  return Object.fromEntries(Object.entries(member).filter(([field]) => !RUNTIME_ADDITIONS.some((addition) => addition === field)));
}
/**
 * Removes the @2 additions (types, roles, effects, per-entry typed_authority, the runtime members in
 * RUNTIME_ADDITIONS, and the original declaration itself) and restores the original schema and its contract_sha256:
 * the recovered document must carry the original contract's canonical identity. Every runtime member outside that
 * closed set stays. Returns null when the value is not a @2 document with an original declaration.
 */
export function stripAdditions(value: Record<string, unknown>): Record<string, unknown> | null {
  if (value.schema !== 'runtime-contract@2' || !isRecord(value.original)) return null;
  const out: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(value)) {
    if (key === 'schema' || key === 'contract_sha256' || key === 'original' || ADDITIONS.includes(key)) continue;
    out[key] = key === 'entries' && Array.isArray(member)
      ? member.map((entry) => isRecord(entry) ? Object.fromEntries(Object.entries(entry).filter(([field]) => field !== 'typed_authority')) : entry)
      : key === 'runtime' && isRecord(member) ? withoutRuntimeAdditions(member) : member;
  }
  out.schema = FORMAT.contract_schema;
  out.contract_sha256 = value.original.contract_sha256;
  return out;
}
function declaredItem(item: unknown): unknown {
  if (!isRecord(item)) return item;
  const out: Record<string, unknown> = { ...item };
  if (isRecord(item.source)) out.source = Object.fromEntries(Object.entries(item.source).filter(([field]) => !FORMAT.interface.source_omitted.includes(field)));
  if (typeof item.status_authority === 'string' && item.status_authority.startsWith(FORMAT.receipt_authority_prefix)) out.status_authority = FORMAT.receipt_authority_prefix;
  return out;
}
export function interfaceForm(original: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(original)) {
    if (FORMAT.interface.omitted.includes(key)) continue;
    if (key === 'runtime' && isRecord(member)) out[key] = Object.fromEntries(Object.entries(member).filter(([field]) => !FORMAT.interface.runtime_omitted.includes(field)));
    else if (FORMAT.interface.source_in.includes(key) && Array.isArray(member)) out[key] = member.map(declaredItem);
    else out[key] = member;
  }
  return out;
}
export function interfaceDigest(original: Record<string, unknown>): string {
  return createHash('sha256').update(contractCanonical(interfaceForm(original)), 'utf8').digest('hex');
}
const readContracts = new WeakMap<object, ParsedRuntimeContract>();
/**
 * A frozen document stays as it is (`boundDocument` of source-materials.ts), so its reading is kept with it: taking its digests is the dearest thing in the check of a plan. Each reader gets entries of
 * its own, because `parseProfile` narrows the authority of a method whose parameters the profile never supplies.
 */
export function parseRuntimeContract(value: unknown, expected?: { runtimeVersion: string; digest: string }): ParsedRuntimeContract {
  if (expected !== undefined || !isRecord(value) || !Object.isFrozen(value)) return readRuntimeContract(value, expected);
  const kept = readContracts.get(value) ?? readRuntimeContract(value);
  readContracts.set(value, kept);
  if (!kept.ok) return kept;
  const contract = { ...kept.contract, enabled: kept.contract.enabled.map((entry) => ({ ...entry })) };
  sourceDocuments.set(contract, value);
  return { ok: true, contract };
}
/** Whole-document refusal: no unknown format value can silently remove an unsafe entry from the integrity check. */
function readRuntimeContract(value: unknown, expected?: { runtimeVersion: string; digest: string }): ParsedRuntimeContract {
  const problems: DocumentProblem[] = [];
  const issue = (at: string, message: string, english: string) => problems.push({ pointer: at, message, english, fix: '按执行器原始函数规则格式改正并重算身份；管理员重新发布执行器规则和匹配的测试环境配置' });
  if (!isRecord(value)) return { ok: false, problems: [{ pointer: '', message: '执行器规则不是对象', english: 'the contract of the executor is not an object', fix: '绑定发布的原格式执行器规则' }] };
  const inspect = (v: unknown, at: string): void => {
    if (typeof v === 'string' && /[\uD800-\uDFFF]/u.test(v)) issue(at, '文字含有未配对的代理字符，无法按 UTF-8 重算', 'this text has an unpaired surrogate, so its digest over UTF-8 cannot be computed');
    if (typeof v === 'number' && !Number.isSafeInteger(v)) issue(at, '数字不是可精确表示的整数', 'this number is not an integer that can be represented exactly');
    if (Array.isArray(v)) v.forEach((child, i) => inspect(child, `${at}/${i}`));
    else if (isRecord(v)) for (const [key, child] of Object.entries(v)) {
      if (/[\uD800-\uDFFF]/.test(key)) issue(`${at}/${pointer(key)}`, '键含有 BMP 以外或未配对的字符', 'this key has a character outside the BMP or an unpaired surrogate');
      inspect(child, `${at}/${pointer(key)}`);
    }
  };
  inspect(value, '');
  if (value.schema !== FORMAT.contract_schema && value.schema !== 'runtime-contract@2') issue('/schema', '不是执行器原始函数规则 schema', 'this is not the schema of a function contract of the executor');
  if (value.complete !== true) issue('/complete', '执行器规则没有声明完整', 'the contract does not declare that it is complete');
  const runtime = isRecord(value.runtime) ? value.runtime : {};
  if (runtime.cell_output_type !== undefined && (value.schema !== 'runtime-contract@2' ||
      (runtime.cell_output_type !== 'ipv4' && runtime.cell_output_type !== 'ipv6'))) {
    issue('/runtime/cell_output_type', '取格类型须由类型化的执行器规则声明为 ipv4 或 ipv6', 'cell_output_type has to be ipv4 or ipv6, and only runtime-contract@2 can declare it');
  }
  const facts = isRecord(runtime.block_model) ? runtime.block_model.facts : undefined;
  if (facts !== undefined && (value.schema !== 'runtime-contract@2' || !Array.isArray(facts) || facts.length > FACTS)) issue('/runtime/block_model/facts', `执行器自己做的事只能是 runtime-contract@2 里最多 ${FACTS} 条文字的列表`, `facts can only be a list in runtime-contract@2, of at most ${FACTS} texts`);
  else for (const [k, fact] of (facts as unknown[] ?? []).entries()) if (!isLine(fact, FACT_CHARS)) issue(`/runtime/block_model/facts/${k}`, `这一条不是一行 1 到 ${FACT_CHARS} 个字符、首尾没有空白的文字`, `this entry of facts is not one line of 1 to ${FACT_CHARS} characters without white space at either end`);
  for (const field of ['minimum_version', 'runner_source']) if (!nonempty(runtime[field])) issue(`/runtime/${field}`, '缺少运行时标识或源文件名', 'the identifier of the runtime or the name of its source file is missing');
  if (typeof runtime.runner_sha256 !== 'string' || !SHA.test(runtime.runner_sha256)) issue('/runtime/runner_sha256', '源文件摘要写法无效', 'this is not a valid digest of a source file');
  if (typeof runtime.found_times_supported !== 'boolean') issue('/runtime/found_times_supported', '能力标志不是布尔值', 'this capability flag is not a boolean');
  if (!isRecord(value.source_hashes)) issue('/source_hashes', '缺少源文件摘要表', 'the table with the digests of the source files is missing');
  else for (const [path, digest] of Object.entries(value.source_hashes)) if (!path || typeof digest !== 'string' || !SHA.test(digest)) issue(`/source_hashes/${pointer(path)}`, '源文件摘要写法无效', 'this is not a valid digest of a source file');
  if (!isRecord(value.atlas_snapshot)) issue('/atlas_snapshot', '缺少快照元数据', 'the metadata of the snapshot is missing');
  if (!(Array.isArray(value.execute_actions) || isRecord(value.execute_actions))) issue('/execute_actions', '缺少原格式动作注册表（仅核身份完整性，角色覆盖另按包声明表检查）', 'the registry of actions in its original form is missing (only its identity is checked here; the roles are checked with the tables of the pack)');
  if (!isRecord(value.certification) || value.certification.schema !== FORMAT.certification_schema || !Number.isSafeInteger(value.certification.receipt_count) || (value.certification.receipt_count as number) < 0) issue('/certification', '认证集合形状无效', 'the certification set does not have a valid shape');
  const objects = new Map<string, string>();
  if (!Array.isArray(value.objects)) issue('/objects', '没有对象列表', 'there is no list of objects');
  for (const [i, object] of (Array.isArray(value.objects) ? value.objects : []).entries()) {
    const at = `/objects/${i}`;
    if (!isRecord(object)) { issue(at, '对象条目不是对象', 'this entry of objects is not a JSON object'); continue; }
    // The name lives in `e` in the real contract; `name` stays accepted. Both present and different is a refusal:
    // the reader never picks between two names.
    const name = nonempty(object.e) ? String(object.e) : nonempty(object.name) ? String(object.name) : '';
    if (nonempty(object.e) && nonempty(object.name) && object.e !== object.name) issue(`${at}/e`, '对象同时写了 e 和 name 且不相同，不改原件也不猜', 'this object has both e and name, and they differ: neither is taken for the other');
    if (!name) issue(`${at}/e`, '对象没有名称', 'this object has no name');
    else { if (objects.has(name)) issue(`${at}/e`, '对象名重复', 'the name of this object stands twice'); objects.set(name, String(object.status)); }
    if (!FORMAT.statuses.includes(String(object.status))) issue(`${at}/status`, '不认识的对象状态', 'the status of this object is not known');
    if (object.reason !== undefined && typeof object.reason !== 'string') issue(`${at}/reason`, '禁用原因不是文字', 'the reason why this object is disabled is not a text');
  }
  // A @2 promotion enables a certification candidate the original contract records as device certified (its status_authority
  // a device receipt set) once the contract publisher names it with that same authority and gives it typed authority; the
  // final release replay is the dispatch of a workbook that uses it (decision 104, as SyntheticReference's promoted release replay).
  const promotions = new Map<string, { index: number; status_authority: string }>();
  if (value.promotions !== undefined) {
    if (value.schema !== 'runtime-contract@2' || !Array.isArray(value.promotions) || value.promotions.length > 64) issue('/promotions', '认证候选推广只能是 runtime-contract@2 里最多 64 条的列表', 'promotions can only be a list in runtime-contract@2, of at most 64 entries');
    else for (const [k, row] of value.promotions.entries()) {
      const at = `/promotions/${k}`;
      if (!isRecord(row) || Object.keys(row).some((key) => !['object', 'method', 'status_authority', 'reason'].includes(key)) || !nonempty(row.object) || !nonempty(row.method) || typeof row.status_authority !== 'string' || !row.status_authority.startsWith(FORMAT.receipt_authority_prefix) || !SHA.test(row.status_authority.slice(FORMAT.receipt_authority_prefix.length)) || !nonempty(row.reason) || String(row.reason).length > 400) { issue(at, '推广须写对象、方法、该条目的设备回执集认证依据和理由', 'a promotion needs object, method, status_authority (the device receipt set that certifies the entry) and reason'); continue; }
      const key = JSON.stringify([row.object, row.method]);
      if (promotions.has(key)) issue(at, '同一条目重复推广', 'the same entry is promoted twice'); else promotions.set(key, { index: k, status_authority: row.status_authority });
    }
  }
  let cleanup: RunnerCleanup | undefined;
  if (value.cleanup !== undefined) {
    const c = value.cleanup;
    const rules = isRecord(c) && Array.isArray(c.rules) ? c.rules : [];
    const probe = (p: unknown): boolean => p === undefined || isRecord(p) && Object.keys(p).every(key => ['command', 'reference', 'read_only'].includes(key)) && typeof p.command === 'string' && p.command.length > 0 && p.command.length <= 2000 && !/[\u0000-\u0008\u000a-\u001f\u007f]/.test(p.command) && typeof p.reference === 'string' && /^tree:[a-f0-9]{64}\/commands(?:\/[^@\s/]+)+(?:@[a-f0-9]{64})?$/.test(p.reference) && p.read_only === true;
    const prefix = (p: unknown): p is string => typeof p === 'string' && /\S/.test(p) && p.length <= 200 && !/[\r\n]/.test(p);
    const validOrder = (o: unknown): o is RunnerCleanupOrder => isRecord(o)
      && Object.keys(o).every((key) => key === 'rule_match' || key === 'tail' || key === 'before')
      && o.rule_match === 'first_hit'
      && Array.isArray(o.tail) && o.tail.length <= 16 && o.tail.every(prefix) && new Set(o.tail).size === o.tail.length
      && Array.isArray(o.before) && o.before.length <= 32 && o.before.every((pair) => Array.isArray(pair) && pair.length === 2 && prefix(pair[0]) && prefix(pair[1]) && pair[0] !== pair[1]);
    const validRule = (r: unknown): boolean => isRecord(r)
      && Object.keys(r).every((key) => key === 'prefixes' || key === 'clears' || key === 'line' || key === 'probe')
      && Array.isArray(r.prefixes) && r.prefixes.length > 0 && r.prefixes.length <= 16 && r.prefixes.every(prefix)
      && (r.clears === undefined || (Array.isArray(r.clears) && r.clears.length > 0 && r.clears.length <= 16 && r.clears.every(prefix)))
      && probe(r.probe)
      && (r.line === undefined || (Number.isSafeInteger(r.line) && (r.line as number) >= 1));
    if (value.schema !== 'runtime-contract@2' || !isRecord(c) || Object.keys(c).some((key) => !['source', 'sha256', 'objects', 'order', 'rules'].includes(key)) || !nonempty(c.source) || typeof c.sha256 !== 'string' || !SHA.test(c.sha256)
      || !Array.isArray(c.objects) || c.objects.length === 0 || c.objects.length > 16 || c.objects.some((o) => !nonempty(o)) || new Set(c.objects).size !== c.objects.length
      || (c.order !== undefined && !validOrder(c.order))
      || rules.length === 0 || rules.length > 512 || !rules.every(validRule)) {
      issue('/cleanup', '执行器清理声明只能是 runtime-contract@2 里的 source、sha256、objects（1–16 个对象）、可选 order（rule_match/tail/before）和 rules（1–512 条，每条 1–16 个单行前缀，可带 clears、源码行号和显式只读 probe）', 'the cleanup of the executor can only stand in runtime-contract@2, with source, sha256, objects (1 to 16), optionally order (rule_match, tail, before), and rules (1 to 512, each with 1 to 16 prefixes of one line, and optionally clears, the line in the source and a declared read-only probe)');
    } else {
      for (const [k, o] of (c.objects as string[]).entries()) if (!objects.has(o)) issue(`/cleanup/objects/${k}`, '清理声明的对象不在执行器规则对象列表里', 'this object of the cleanup is not in the list of objects of the contract');
      // Rules can stand in more than one file of the executor: "<file> and <file>", with the digest of the lines "<digest> <file>" of all of them. Where the table has not every one, nothing is known of the bytes.
      const files = String(c.source).split(' and '), digests = files.map((file) => (isRecord(value.source_hashes) ? value.source_hashes[file] : undefined));
      const recorded = files.length === 1 ? digests[0] : digests.includes(undefined) ? undefined : createHash('sha256').update(files.map((file, n) => `${String(digests[n])} ${file}\n`).join('')).digest('hex');
      if (recorded !== undefined && recorded !== c.sha256) issue('/cleanup/sha256', '清理源文件摘要与原执行器规则源文件摘要表记的不同', 'the digest of the source of the cleanup differs from the one in source_hashes of the original contract');
      const order = c.order !== undefined ? { rule_match: 'first_hit' as const, tail: [...(c.order as RunnerCleanupOrder).tail], before: (c.order as RunnerCleanupOrder).before.map(([a, b]): [string, string] => [a, b]) } : undefined;
      cleanup = {
        source: String(c.source),
        sha256: c.sha256,
        objects: [...c.objects as string[]],
        ...(order ? { order } : {}),
        rules: rules.map((r) => {
          const row = r as { prefixes: string[]; clears?: string[]; line?: unknown; probe?: CommandDomainProbe };
          return {
            prefixes: [...row.prefixes],
            ...(row.clears !== undefined ? { clears: [...row.clears] } : {}),
            line: typeof row.line === 'number' ? row.line : null,
            ...(row.probe === undefined ? {} : {probe: structuredClone(row.probe)}),
          };
        }),
        pinned: recorded === c.sha256,
      };
    }
  }
  let destructive: DestructiveCommands | undefined;
  if (value.destructive !== undefined) {
    const d = value.destructive;
    const path = (p: unknown): boolean => typeof p === 'string' && p.length <= 300 && /^\/commands(\/[^/\s]+)+$/.test(p);
    const segment = (p: unknown): boolean => typeof p === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(p);
    const list = (v: unknown, ok: (p: unknown) => boolean): boolean => v === undefined || (Array.isArray(v) && v.length <= 64 && v.every(ok) && new Set(v).size === v.length);
    if (value.schema !== 'runtime-contract@2' || !isRecord(d) || Object.keys(d).some((key) => !['source', 'sha256', 'exact', 'prefixes', 'segments'].includes(key)) || !nonempty(d.source) || typeof d.sha256 !== 'string' || !SHA.test(d.sha256)
      || !list(d.exact, path) || !list(d.prefixes, path) || !list(d.segments, segment) || [d.exact, d.prefixes, d.segments].every((v) => !Array.isArray(v) || v.length === 0)) {
      issue('/destructive', '破坏性命令声明只能是 runtime-contract@2 里的 source、sha256，和至少一项非空的 exact、prefixes（/commands 下的命令树路径，最多 64 条）或 segments（路径段，最多 64 个）', 'the declaration of destructive commands can only stand in runtime-contract@2, with source, sha256 and at least one list that is not empty: exact or prefixes (paths of the command tree under /commands, at most 64) or segments (path segments, at most 64)');
    } else {
      destructive = { source: String(d.source), sha256: d.sha256 as string, exact: [...((d.exact as string[] | undefined) ?? [])], prefixes: [...((d.prefixes as string[] | undefined) ?? [])], segments: [...((d.segments as string[] | undefined) ?? [])] };
    }
  }
  let failureMarkers: FailureMarkers | undefined;
  if (value.exec_failure_markers !== undefined) {
    const m = value.exec_failure_markers;
    if (value.schema !== 'runtime-contract@2' || !isRecord(m) || Object.keys(m).some((key) => !['source', 'sha256', 'lines'].includes(key)) || !nonempty(m.source) || typeof m.sha256 !== 'string' || !SHA.test(m.sha256)
      || !Array.isArray(m.lines) || m.lines.length === 0 || m.lines.length > 32 || !m.lines.every((one) => isLine(one, 200)) || new Set(m.lines).size !== m.lines.length) {
      issue('/exec_failure_markers', '执行失败标记只能是 runtime-contract@2 里的 source、sha256 和 lines（1–32 条不重复的单行文字，每条最多 200 字，首尾无空白）', 'the failure markers can only stand in runtime-contract@2, with source, sha256 and lines (1 to 32 different single lines, each of at most 200 characters, without white space at either end)');
    } else failureMarkers = { source: String(m.source), sha256: m.sha256 as string, lines: [...m.lines as string[]] };
  }
  let refused: RefusedAccess | undefined;
  if (value.refused_access !== undefined) {
    const r = value.refused_access;
    const word = (v: unknown): boolean => typeof v === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(v);
    const row = (v: unknown): boolean => isRecord(v) && Object.keys(v).every((key) => ['object', 'method', 'access'].includes(key)) && nonempty(v.object) && nonempty(v.method)
      && Array.isArray(v.access) && v.access.length >= 1 && v.access.length <= 8 && v.access.every(word) && new Set(v.access).size === v.access.length;
    if (value.schema !== 'runtime-contract@2' || !isRecord(r) || Object.keys(r).some((key) => !['source', 'sha256', 'rows'].includes(key)) || !nonempty(r.source) || typeof r.sha256 !== 'string' || !SHA.test(r.sha256)
      || !Array.isArray(r.rows) || r.rows.length === 0 || r.rows.length > 64 || !r.rows.every(row) || new Set(r.rows.map((v) => `${String(v.object)}\u0000${String(v.method)}`)).size !== r.rows.length) {
      issue('/refused_access', '提示符不接受的命令级别声明只能是 runtime-contract@2 里的 source、sha256 和 rows（1–64 行，每行 object、method 和 1–8 个不重复的级别名，同一对象方法只写一行）', 'the command levels that a prompt does not accept can only stand in runtime-contract@2, with source, sha256 and rows (1 to 64, each with object, method and 1 to 8 different names of levels; one row for each object and method)');
    } else refused = { source: String(r.source), sha256: r.sha256 as string, rows: (r.rows as Array<Record<string, unknown>>).map((v) => ({ object: String(v.object), method: String(v.method), access: [...v.access as string[]] })) };
  }
  const promotedPairs = new Set<string>();
  const enabled: RuntimeEntry[] = [];
  const pairs = new Set<string>();
  if (!Array.isArray(value.entries)) issue('/entries', '没有函数条目列表', 'there is no list of function entries');
  for (const [i, entry] of (Array.isArray(value.entries) ? value.entries : []).entries()) {
    const at = `/entries/${i}`;
    if (!isRecord(entry)) { issue(at, '函数条目不是对象', 'this function entry is not a JSON object'); continue; }
    if (!nonempty(entry.e) || !objects.has(String(entry.e))) issue(`${at}/e`, '函数条目的对象不存在', 'the object of this function entry does not exist');
    if (!nonempty(entry.f)) issue(`${at}/f`, '函数条目没有方法名', 'this function entry has no method name');
    const pair = JSON.stringify([entry.e, entry.f]);
    if (pairs.has(pair)) issue(at, '对象和方法组合重复', 'this object and method stand twice');
    pairs.add(pair);
    if (!FORMAT.statuses.includes(String(entry.status))) issue(`${at}/status`, '不认识的条目状态', 'the status of this function entry is not known');
    if (!FORMAT.dispatches.includes(String(entry.dispatch))) issue(`${at}/dispatch`, '不认识的派发方式', 'this way of dispatch is not known');
    if (entry.status === 'enabled' && objects.get(String(entry.e)) !== 'enabled') issue(`${at}/status`, '未启用对象下存在启用条目', 'this function entry is enabled although its object is not');
    const authority = entry.status_authority;
    if (typeof authority !== 'string' || !(FORMAT.status_authorities.includes(authority) || authority.startsWith(FORMAT.receipt_authority_prefix) && SHA.test(authority.slice(FORMAT.receipt_authority_prefix.length)))) issue(`${at}/status_authority`, '不认识的状态来源', 'the authority of this status is not known');
    for (const field of ['python_symbol', 'g_syntax', 'h_semantics', 'i_semantics', 'reason', 'minimum_runtime']) if (typeof entry[field] !== 'string') issue(`${at}/${field}`, '函数说明字段不是文字', 'this member that describes the function is not a text');
    if (!isRecord(entry.source) || !nonempty(entry.source.path) || !Number.isSafeInteger(entry.source.line) || (entry.source.line as number) < 1) issue(`${at}/source`, '函数源位置不合式', 'the position of the function in its source is not well formed');
    if (entry.certification_candidate !== undefined && typeof entry.certification_candidate !== 'boolean') issue(`${at}/certification_candidate`, '认证候选标志不是布尔值', 'certification_candidate is not a boolean');
    const signature = isRecord(entry.signature) ? entry.signature : {};
    if (!Array.isArray(signature.parameters)) issue(`${at}/signature/parameters`, '没有签名参数列表', 'there is no list of the parameters of the signature');
    const parameters: RuntimeParameter[] = [];
    const names = new Set<string>();
    for (const [k, param] of (Array.isArray(signature.parameters) ? signature.parameters : []).entries()) {
      const pat = `${at}/signature/parameters/${k}`;
      if (!isRecord(param)) { issue(pat, '参数不是对象', 'this parameter is not a JSON object'); continue; }
      if (!nonempty(param.name) || names.has(String(param.name))) issue(`${pat}/name`, '参数名为空或重复', 'the name of this parameter is empty or stands twice');
      names.add(String(param.name));
      if (!FORMAT.parameter_kinds.includes(String(param.kind))) issue(`${pat}/kind`, '不认识的参数种类', 'the kind of this parameter is not known');
      if (typeof param.required !== 'boolean') issue(`${pat}/required`, '必填标志不是布尔值', 'required is not a boolean');
      if (!(param.default === null || typeof param.default === 'string')) issue(`${pat}/default`, '默认值不是源码文字或 null', 'the default is neither the text of the source nor null');
      parameters.push({ name: String(param.name), kind: String(param.kind), required: param.required === true, redacted: param.default === FORMAT.redacted_default });
    }
    for (const [field, required] of [['required', true], ['optional', false]] as const) {
      const wanted = parameters.filter((param) => param.required === required).map((param) => param.name);
      if (JSON.stringify(signature[field]) !== JSON.stringify(wanted)) issue(`${at}/signature/${field}`, '签名参数分组与逐参数标志不一致', 'this group of parameters does not agree with the flag of each parameter');
    }
    if (typeof signature.text !== 'string') issue(`${at}/signature/text`, '签名说明不是文字', 'the description of the signature is not a text');
    const promotion = promotions.get(pair);
    if (promotion) {
      if (entry.certification_candidate !== true || entry.status !== 'enabled' || entry.status_authority !== promotion.status_authority) issue(`/promotions/${promotion.index}`, '推广的条目不是已启用的认证候选，或认证依据与原执行器规则记录不同', 'the promoted entry is not an enabled certification candidate, or its certification differs from the one in the original contract');
      else if (!isRecord(entry.typed_authority)) issue(`/promotions/${promotion.index}`, '推广的认证候选必须带 runtime-contract@2 的类型权限', 'a promoted certification candidate has to carry the typed authority of runtime-contract@2');
      else promotedPairs.add(pair);
    }
    if (entry.status === 'enabled' && (entry.certification_candidate !== true || promotedPairs.has(pair))) enabled.push({ object: String(entry.e), method: String(entry.f), dispatch: String(entry.dispatch), parameters, sourcePointer: at, authority: readAuthority(value,entry,parameters.map(p=>p.name)) });
  }
  for (const [key, promotion] of promotions) if (!pairs.has(key)) issue(`/promotions/${promotion.index}`, '推广的对象和方法在执行器规则里不存在', 'the contract does not have the object and method of this promotion');
  let digest = '';
  try { digest = runtimeDigest(value); } catch { /* Precise numeric/key problems were already listed above. */ }
  if (typeof value.contract_sha256 !== 'string' || !SHA.test(value.contract_sha256)) issue('/contract_sha256', '声明的执行器规则摘要无效', 'the digest that the contract declares for itself is not valid');
  else if (digest !== value.contract_sha256) issue('/contract_sha256', '重算执行器规则摘要与声明值不一致', 'the digest computed from the contract differs from the one it declares');
  let pinned: PinnedIdentity = { identity: digest, build: digest, bytes: null };
  if (value.schema === 'runtime-contract@2') {
    const original = isRecord(value.original) ? value.original : null;
    if (original === null || typeof original.contract_sha256 !== 'string' || !SHA.test(original.contract_sha256) || typeof original.sha256 !== 'string' || !SHA.test(original.sha256)) {
      issue('/original', 'runtime-contract@2 必须显式带原执行器规则的规范身份与字节摘要', 'runtime-contract@2 has to give the canonical identity and the byte digest of the original contract');
    } else {
      const recovered = stripAdditions(value);
      let recoveredDigest = '';
      try { recoveredDigest = recovered === null ? '' : runtimeDigest(recovered); } catch { /* listed below as a mismatch */ }
      if (recoveredDigest !== original.contract_sha256) issue('/original', '去掉 @2 增补后恢复不出原执行器规则的规范身份', 'without what @2 adds, the contract does not give the canonical identity of the original contract');
      pinned = { identity: original.contract_sha256, build: original.contract_sha256, bytes: original.sha256 };
      if (original.interface_sha256 !== undefined) {
        let recomputed = '';
        try { recomputed = recovered === null ? '' : interfaceDigest(recovered); } catch { }
        if (typeof original.interface_sha256 !== 'string' || !SHA.test(original.interface_sha256) || recomputed !== original.interface_sha256) issue('/original/interface_sha256', '声明的接口身份与按原执行器规则重算的不一致', 'the declared identity of the interface differs from the one computed from the original contract');
        else pinned = { identity: original.interface_sha256, build: original.contract_sha256, bytes: original.sha256 };
      }
    }
  }
  if (expected && (expected.digest !== pinned.identity || expected.runtimeVersion !== runtime.minimum_version)) issue('/runtime', '执行器规则身份与测试环境配置的预期值不一致', 'the identity of the contract differs from the one that is expected of it');
  for (const [k, row] of (refused?.rows ?? []).entries()) if (!enabled.some((entry) => entry.object === row.object && entry.method === row.method)) issue(`/refused_access/rows/${k}`, '这一行写的对象方法不是执行器规则启用的组合', 'the contract does not enable the object and method of this row');
  if (problems.length) return { ok: false, problems };
  const block = isRecord(runtime.block_model) ? runtime.block_model : {}, formats = Array.isArray(block.cell_table_formats) ? block.cell_table_formats.filter(nonempty) : [];
  for (const entry of formats.length ? enabled : []) if (Array.isArray(block.cell_methods) && block.cell_methods.some((row) => isRecord(row) && row.object === entry.object && row.method === entry.method)) entry.cellFormats = formats;
  const contract: RuntimeContract = { ...(runtime.cell_output_type === 'ipv4' || runtime.cell_output_type === 'ipv6' ? {cellOutputType:runtime.cell_output_type} : {}), digest, runtimeVersion: String(runtime.minimum_version), pinned, objects: [...objects.keys()], enabled, ...(cleanup ? { cleanup } : {}), ...(destructive ? { destructive } : {}), ...(failureMarkers ? { failureMarkers } : {}), ...(refused ? { refusedAccess: refused } : {}), ...(Array.isArray(facts) && facts.length ? { facts: [...facts as string[]] } : {}) };
  sourceDocuments.set(contract, value);
  return { ok: true, contract };
}
