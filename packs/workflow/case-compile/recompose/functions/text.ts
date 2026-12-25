import { CALL_ERROR_CATEGORY_LABEL, isCallErrorCategory, labelOf, type CallErrorCategory as CallErrorCode } from './generated/vocabulary.ts';
import type { Verdict, CheckTier, Reason as UnknownReason } from '../../../../../contracts/generated/vocabulary.ts';
// Shared helpers of the case-compile pack functions (pure TypeScript, no imports outside the pack).

export const PACK = 'case-compile';

export function isRecord(value: unknown): value is { [key: string]: unknown } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** The shape of a scope file: the member's words and the cases they name. A launch's scope is taken from a file of this shape and from no other. */
export const isScopeFile = (value: unknown): value is { words: string; cases: string[] } => isRecord(value) && typeof value.words === 'string' && Array.isArray(value.cases) && value.cases.every((one) => typeof one === 'string');

const OBJECT_REF = /^[^@\s]+@([0-9a-f]{64})$/;
export function objectRefSha256(ref: unknown): string | null {
  return typeof ref === 'string' ? (OBJECT_REF.exec(ref)?.[1] ?? null) : null;
}
export function readObjectByRef(objects: unknown, ref: unknown): unknown {
  const sha = objectRefSha256(ref);
  return sha !== null && isRecord(objects) && Object.hasOwn(objects, sha) ? objects[sha] : undefined;
}

export function sealed(value: unknown): unknown {
  return value === undefined || value === null ? value : { sealed: JSON.stringify(value) };
}
export function opened(value: unknown): unknown {
  return isRecord(value) && typeof value.sealed === 'string' && Object.keys(value).length === 1 ? JSON.parse(value.sealed) : value;
}

export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`;
}

export const PROSE_WRAP_MAX_CHARS = 1_600;

export function wrapProseLine(prefix: string, body: string, maxChars: number = PROSE_WRAP_MAX_CHARS): string[] {
  const width = Math.max(40, Math.floor(maxChars));
  const normalized = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalized.includes('\n') && prefix.length + normalized.length <= width) {
    return [`${prefix}${normalized}`];
  }
  const paragraphs = normalized.split('\n');
  const out: string[] = [];
  for (let pIndex = 0; pIndex < paragraphs.length; pIndex++) {
    let curPrefix = pIndex === 0 ? prefix : '  ';
    let rest = paragraphs[pIndex]!;
    if (rest.length === 0) {
      out.push(pIndex === 0 ? prefix : '');
      continue;
    }
    while (curPrefix.length + rest.length > width) {
      const budget = Math.max(1, width - curPrefix.length);
      let cut = Math.min(budget, rest.length);
      if (cut < rest.length && cut > 1) {
        const prev = rest.charCodeAt(cut - 1);
        if (prev >= 0xd800 && prev <= 0xdbff) cut--;
      }
      const spaceIdx = rest.slice(0, cut).search(/[ \t][^ \t]*$/);
      let trimmedSpace = false;
      if (spaceIdx >= Math.floor(cut * 0.6) && spaceIdx > 0) {
        cut = spaceIdx;
        trimmedSpace = true;
      }
      out.push(`${curPrefix}${rest.slice(0, cut)}`);
      rest = trimmedSpace ? rest.slice(cut).replace(/^[ \t]+/, '') : rest.slice(cut);
      curPrefix = '  ';
      if (rest.length === 0) break;
    }
    if (rest.length > 0) out.push(`${curPrefix}${rest}`);
  }
  return out;
}

export function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

export interface PackWarning {
  code: string;
  message: string;
}

export function refusal(code: string, message: string, fix: string, warnings: PackWarning[] = [], pointer?: string): { error: { code: string; message: string; fix: string; pointer?: string }; warnings: PackWarning[] } {
  return { error: { code: `${PACK}.${code}`, message, fix, ...(pointer !== undefined ? { pointer } : {}) }, warnings };
}

/** A check outcome, statement always closed by the two markers (the synthetic one only when the contract is synthetic). */
export interface Outcome {
  judgment_sources?:string[];
  missing?: string;
  verdict: Extract<Verdict, 'pass' | 'fail' | 'inconc' | 'error'>;
  code?: string;
  statement: string;
  grounds: string[];
  tier: CheckTier;
  reason?: Extract<UnknownReason, 'missing_input' | 'integrity_unproven' | 'check_error' | 'output_failed' | 'awaiting_step'>;
  item?: string;
  /** Where the judged content sits in the subject (the /data/... forms of this pack, or the interpreter's own). */
  pointer?: string;
  data?: { [key: string]: unknown };
}

/** The two markers every conclusion of this pack carries (task page A.5): never "可以运行". */
export function markers(synthetic: boolean, identity?: { runtimeVersion: string; digest: string }): string {
  const basis = synthetic ? '按合成合约检查' : '按发布的执行器合约检查';
  const who = identity ? `；运行时 ${identity.runtimeVersion}；身份 ${(identity as { pinned?: { identity: string } }).pinned?.identity.slice(0, 12) ?? identity.digest.slice(0, 12)}` : '';
  return `（${basis}${who}；不证明在真实设备上跑得通）`;
}

export function reportStatement(text: string): string {
  return text.replace(/（(按合成合约检查|按发布的执行器合约检查|按合成合约核对|按发布的运行器合约核对)；运行时 [^；\r\n]+；身份 [a-f0-9]{12}；不证明在真实设备上跑得通）/gu, '（$1；不证明在真实设备上跑得通）');
}

export function localMinute(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth()+1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}`;
}

export function outcome(kind: Outcome['verdict'], statement: string, tier: Outcome['tier'], item: string, extras: Partial<Outcome> = {}): Outcome {
  return { verdict: kind, statement, grounds: [], tier, item, ...extras };
}

/** A reason that two readers get: message is for people, english the same for a model. */
export interface BothTexts { message: string; english: string }

/** Wraps a check so a defect of the pack itself is a check_error, never an exception across the boundary. */
export function guarded(run: () => unknown, failure: (message: string) => unknown): unknown {
  try {
    return run();
  } catch (error) {
    return failure(error instanceof Error ? error.message : String(error));
  }
}

export type CallErrorCategory = (typeof CALL_ERROR_CATEGORY_LABEL)[keyof typeof CALL_ERROR_CATEGORY_LABEL];
/** What a failed call says to a model that made it, in English. The fact and the next step of the failure itself are for people. */
export interface CallFailureForModel { fact: string; next_action: string; legal_form?: string }
export interface CallFailureFields { path?: string; legal_form?: string; for_model?: CallFailureForModel }
/** The English of a failure, written beside its Chinese where the call is refused. */
export const inEnglish = (fact: string, next_action: string, legal_form?: string): { for_model: CallFailureForModel } => ({ for_model: { fact, next_action, ...(legal_form === undefined ? {} : { legal_form }) } });
export class CallFailure extends Error {
  readonly category: CallErrorCode;
  readonly fact: string;
  readonly next_action: string;
  readonly path?: string;
  readonly legal_form?: string;
  readonly for_model?: CallFailureForModel;
  constructor(category: CallErrorCode, fact: string, next_action: string, fields: CallFailureFields = {}) {
    if (!isCallErrorCategory(category) || typeof fact !== 'string' || typeof next_action !== 'string' || !fact.trim() || !next_action.trim()) throw new TypeError('CallFailure requires a fact and next action');
    super(fact);
    this.name = 'CallFailure'; this.category = category; this.fact = fact; this.next_action = next_action;
    this.path = fields.path; this.legal_form = fields.legal_form; this.for_model = fields.for_model;
  }
}
export function failCall(category: CallErrorCode, fact: string, next_action: string, fields: CallFailureFields = {}): never {
  throw new CallFailure(category, fact, next_action, fields);
}
const bare = (text: string): string => text.trim().replace(/[。．.!！;；]+$/u, '');
const sentence = (text: string): string => bare(text) + '。';
function nativeFailure(error: unknown): CallFailure | null {
  if (!(error instanceof Error)) return null;
  const fields = error as Error & { code?: unknown; path?: unknown };
  const path = typeof fields.path === 'string' ? fields.path : undefined;
  const code = fields.code;
  if (code === 'ENOENT' || code === 'ENOTDIR') return new CallFailure('not_found', `文件位置不存在或不是目录${path ? '：' + path : ''}`, '按本次文件参数检查位置，提供存在的普通文件或目录后重试', { path, ...inEnglish(`The path does not exist or is not a directory${path ? ': ' + path : ''}`, 'Give the path of an existing regular file or directory') });
  if (code === 'EACCES' || code === 'EPERM') return new CallFailure('permission_denied', `本机文件操作被系统权限拒绝${path ? '：' + path : ''}`, '由运行者检查该位置的系统权限，再按同一参数重试', { path, ...inEnglish(`The operating system refused access to a local file${path ? ': ' + path : ''}`, 'Whoever runs this checks the permissions there; then call again with the same arguments') });
  if (code === 'EEXIST' || code === 'EBUSY') return new CallFailure('occupied', `本机目标位置已存在或被占用${path ? '：' + path : ''}`, '另选未占用位置，或由运行者检查原位置后重试', { path, ...inEnglish(`The target exists already or is in use${path ? ': ' + path : ''}`, 'Choose a path that is not in use, or whoever runs this looks at what is there; then call again') });
  if (typeof code === 'string' && ['ECONNREFUSED','ECONNRESET','ETIMEDOUT','EAI_AGAIN','ENOTFOUND','EHOSTUNREACH','ENETUNREACH','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET'].includes(code)) return new CallFailure('temporarily_unavailable', `连接操作失败（${String(code)}）`, '由运行者检查当前连接目标与服务状态后重试同一请求');
  return null;
}
export interface CallFailureData extends CallFailureFields {
  category: CallErrorCode | null;
  fact: string;
  next_action: string;
}
const JSON_STRING = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y, JSON_WORD = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
/** The index of the first thing in a text that JSON has no place for. The parser names no position for a token it did not expect: a comma before a closing bracket, a word without quotes. */
function jsonErrorAt(text: string): number {
  const open: string[] = [];
  let at = 0, want: 'value' | 'key' | 'first' | 'next' = 'value';
  const take = (pattern: RegExp): boolean => { pattern.lastIndex = at; const found = pattern.test(text); if (found) at = pattern.lastIndex; return found; };
  const blanks = (): string | undefined => { while (at < text.length && ' \t\r\n'.includes(text[at]!)) at++; return text[at]; };
  for (;;) {
    const sign = blanks(), close = open.at(-1);
    if ((want === 'first' || want === 'next') && close !== undefined && sign === close) { at++; open.pop(); want = 'next'; continue; }
    if (want === 'next') {
      if (close === undefined || sign !== ',') return at;
      at++; want = close === '}' ? 'key' : 'value';
      continue;
    }
    if (want === 'key' || want === 'first' && close === '}') {
      if (!take(JSON_STRING) || blanks() !== ':') return at;
      at++; want = 'value';
    } else if (sign === '{' || sign === '[') { open.push(sign === '{' ? '}' : ']'); at++; want = 'first'; }
    else if (take(JSON_STRING) || take(JSON_WORD)) want = 'next';
    else return at;
  }
}
/** Where a text stops being JSON, in the words of the parser, with the line, the column and, where the reader wrote it, the text around it. Null for valid JSON. */
export function jsonSyntaxFact(text: string, near = true): string | null {
  let message: string;
  try { JSON.parse(text); return null; } catch (error) { message = (error as Error).message; }
  const named = /at position (\d+)/.exec(message), at = named ? Number(named[1]) : /Unexpected end/.test(message) ? text.length : jsonErrorAt(text);
  const reason = message.replace(/ in JSON at position.*$/s, '').replace(/, (?:\.\.\.)?"[\s\S]*$/, '').replace(/ \(line \d+ column \d+\)$/, '');
  const before = text.slice(0, at), line = before.split('\n').length, column = at - before.lastIndexOf('\n');
  return `${reason}, line ${line}, column ${column}` + (near ? ': ' + (text.slice(Math.max(0, at - 50), at) + ' <-- here --> ' + text.slice(at, at + 40)).replace(/\s+/g, ' ') : '');
}
/** The first frame of an error inside the pack, for a failure nobody described. */
function thrownAt(error: Error): string {
  const frame = (error.stack ?? '').split('\n').map((line) => /((?:functions|tools|workflows)\/[\w./-]+\.[tj]s:\d+)/.exec(line)?.[1]).find(Boolean);
  return frame ? ` (${frame})` : '';
}
export function callFailureData(error: unknown): CallFailureData {
  const failure = error instanceof CallFailure ? error : nativeFailure(error);
  const thrown = error instanceof Error ? `${error.name}: ${error.message.split('\n', 1)[0]!.slice(0, 300)}${thrownAt(error)}` : '';
  return failure ?? { category: null, fact: '调用未完成，缺少结构化错误原因' + (thrown && `：${thrown}`), next_action: '请维护者定位本次拒绝点并补齐错误类别、事实和下一步；不据此改写输入内容或判断业务结论',
    ...inEnglish('The call did not finish and gave no structured reason' + (thrown && `: ${thrown}`), 'The maintainer of the tool has to find the cause. It is no reason to change the input, and it says nothing about the result') };
}
export function formatCallError(error: unknown): string {
  const failure = callFailureData(error);
  const category = failure.category ?? 'temporarily_unavailable';
  return labelOf('call_error_category', category) + '：' + sentence(failure.fact) + sentence(failure.next_action) + (failure.path ? `位置：${failure.path}。` : '') + (failure.legal_form ? `合法写法：${failure.legal_form}。` : '');
}
const CATEGORY_IN_ENGLISH: Readonly<Record<CallErrorCode, string>> = { invalid_parameters: 'Invalid parameters', permission_denied: 'Permission denied', not_found: 'Not found', occupied: 'Occupied', temporarily_unavailable: 'Temporarily unavailable' };
/** What a thrown error says to a model, where it is one problem among others. One that has no English of its own is told in the words it has. */
export const englishFact = (error: unknown): string => (error instanceof CallFailure ? (error.for_model ?? error).fact : error instanceof Error ? error.message : String(error));
/** The failure line of a tool that a model runs itself, in the form of formatCallError. A tool the workflow runs prints that one: people read it. */
export function englishCallError(error: unknown): string {
  const failure = callFailureData(error), { fact, next_action, legal_form = failure.legal_form } = failure.for_model ?? failure;
  const said = [`${CATEGORY_IN_ENGLISH[failure.category ?? 'temporarily_unavailable']}: ${bare(fact)}`, bare(next_action), ...(failure.path ? [`Path: ${failure.path}`] : []), ...(legal_form ? [`Expected: ${legal_form}`] : [])];
  return said.join('. ') + '.';
}

export function parseCliOptions<K extends string>(
  argv: readonly string[],
  options: Record<K, boolean>,
  usage: string,
): Partial<Record<K, string>> {
  const values: Partial<Record<K, string>> = {};
  const allowedKeys = Object.keys(options) as K[];
  const optionList = allowedKeys.map((key) => `${options[key] ? '' : '可选 '}--${key}`).join('、');
  const inOrder = allowedKeys.map((key) => `${options[key] ? '' : 'optional '}--${key}`).join(', ');
  for (let i = 0; i < argv.length; i += 2) {
    const token = argv[i];
    if (!token?.startsWith('--')) {
      failCall('invalid_parameters', '参数写法不对，不支持单独的参数', `请使用 ${usage}`, inEnglish('An argument without the name of its option is not accepted', `Usage: ${usage}`));
    }
    const eq = token.indexOf('=');
    if (eq >= 0) {
      failCall('invalid_parameters', `选项 ${token.slice(0, eq)} 不能用 = 连接参数值`, `请改为 ${token.slice(0, eq)} <值> 后重试`, inEnglish(`The option ${token.slice(0, eq)} does not take its value with =`, `Write ${token.slice(0, eq)} <value>`));
    }
    const key = token.slice(2) as K;
    if (!Object.hasOwn(options, key)) {
      failCall('invalid_parameters', `未知选项 --${key}`, `只允许 ${optionList}，请按 ${usage} 重试`, inEnglish(`Unknown option --${key}; allowed: ${inOrder}`, `Usage: ${usage}`));
    }
    const val = argv[i + 1];
    if (!val || val.startsWith('--') || Object.hasOwn(values, key)) {
      failCall('invalid_parameters', `选项 --${key} 必须只写一次且紧跟一个值`, `请按 ${usage} 重试`, inEnglish(`The option --${key} must stand once, with a value behind it`, `Usage: ${usage}`));
    }
    values[key] = val;
  }
  for (const key of allowedKeys) {
    if (options[key] && !values[key]) {
      failCall('invalid_parameters', `缺少必填参数 --${key}`, `请按 ${usage} 重试`, inEnglish(`The required option --${key} is missing`, `Usage: ${usage}`));
    }
  }
  return values;
}

/** Whether a word that a model gives for a name says that there is none, where the form has null for that. A report had told the makers of a device that a model found step "None" of a plan at fault. */
export const namesNone = (word: string): boolean => /^(?:none|null|nil|n\/a|-+|无|没有)?$/i.test(word.trim());
