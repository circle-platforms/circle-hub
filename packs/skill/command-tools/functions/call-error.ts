import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { CALL_ERROR_CATEGORY_LABEL, labelOf, type CallErrorCategory as CallErrorCategoryCode } from './generated/vocabulary.ts';

export type { CallErrorCategoryCode };
const CATEGORY_PREFIX = new RegExp(`^(?:${Object.values(CALL_ERROR_CATEGORY_LABEL).join('|')})：`, 'u');
export const RUN_DIRECTORY_FORM = "--run '<运行目录>'（放 run.json 的目录，不是 run.json 文件）";
export const RUN_DOWNLOAD_AGAIN = '重新下载本次运行，run.json 与 knowledge/ 留在同一个运行目录里';
const RELATIVE_NEXT = '请改用工作目录内的真实相对路径，并保留用户文件后重试';
export const isRecord = (v: unknown): v is { [k: string]: unknown } => typeof v === 'object' && v !== null && !Array.isArray(v);
export const clip = (t: string, max: number): string => (t.length <= max ? t : `${t.slice(0, Math.max(1, max - 1))}…`);

export class CallFailure extends Error {
  readonly category: CallErrorCategoryCode; readonly fact: string; readonly next_action: string; readonly path?: string; readonly legal_form?: string;
  constructor(category: CallErrorCategoryCode, fact: string, next_action: string, fields: { path?: string; legal_form?: string } = {}) {
    if (!fact.trim() || !next_action.trim()) throw new TypeError('CallFailure requires a fact and next action');
    super(fact); this.name = 'CallFailure'; this.category = category; this.fact = fact; this.next_action = next_action; this.path = fields.path; this.legal_form = fields.legal_form;
  }
}

const sentence = (t: string): string => t.trim().replace(/[。．.!！;；]+$/u, '') + '。';
const nativeFailure = (err: unknown): CallFailure | null => {
  if (!(err instanceof Error)) return null;
  const code = (err as NodeJS.ErrnoException).code, path = typeof (err as NodeJS.ErrnoException).path === 'string' ? (err as NodeJS.ErrnoException).path : undefined, suffix = path ? `：${path}` : '';
  if (code === 'ENOENT' || code === 'ENOTDIR') return new CallFailure('not_found', `文件位置不存在或不是目录${suffix}`, '按本次文件参数核对位置，提供存在的普通文件或目录后重试', { path });
  if (code === 'EACCES' || code === 'EPERM') return new CallFailure('permission_denied', `本机文件操作被系统权限拒绝${suffix}`, '核对该位置的系统权限后再按同一参数重试', { path });
  if (code === 'EEXIST' || code === 'EBUSY') return new CallFailure('occupied', `本机目标位置已存在或被占用${suffix}`, '另选未占用位置或核对原位置后重试', { path });
  return null;
};
export function formatCallError(err: unknown): string {
  const f = err instanceof CallFailure ? err : nativeFailure(err) ?? new CallFailure('temporarily_unavailable', '调用未完成，缺少结构化错误原因', '请定位拒绝点并补齐错误类别、事实和下一步');
  return `${labelOf('call_error_category', f.category)}：${sentence(f.fact.replace(CATEGORY_PREFIX, ''))}${sentence(f.next_action)}${f.path ? `位置：${f.path}。` : ''}${f.legal_form ? `合法写法：${f.legal_form}。` : ''}`;
}

export interface OptionSpec { required: boolean; boolean?: boolean; multiple?: boolean }
export function parseCliOptions<K extends string>(argv: readonly string[], options: Record<K, OptionSpec>, usage: string) {
  const values: Partial<Record<K, string>> = {}, flags = new Set<K>(), keys = Object.keys(options) as K[];
  const repeated: Array<{ key: K; value: string }> = [];
  const list = keys.map((k) => `${options[k].required ? '' : '可选 '}--${k}`).join('、');
  for (let i = 0; i < argv.length; ) {
    const token = argv[i];
    if (!token?.startsWith('--') || token === '--') throw new CallFailure('invalid_parameters', '参数写法不对，不支持单独的参数', `请使用 ${usage}`);
    const eq = token.indexOf('=');
    if (eq >= 0) throw new CallFailure('invalid_parameters', `选项 ${token.slice(0, eq)} 不能用 = 连接参数值`, `请改为 ${token.slice(0, eq)} <值> 后重试`);
    const key = token.slice(2) as K;
    if (!Object.hasOwn(options, key)) throw new CallFailure('invalid_parameters', `未知选项 --${key}`, `只允许 ${list}，请按 ${usage} 重试`);
    if (options[key].boolean) {
      if (argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--')) throw new CallFailure('invalid_parameters', `--${key} 是开关选项，后面不要跟值`, `请按 ${usage} 重试`);
      if (flags.has(key)) throw new CallFailure('invalid_parameters', `选项 --${key} 只能写一次`, `请按 ${usage} 重试`);
      flags.add(key); i += 1; continue;
    }
    const val = argv[i + 1];
    if (val === undefined || val.startsWith('--')) throw new CallFailure('invalid_parameters', `第 ${i + 1} 个参数 --${key} 后缺少值`, `每个 --${key} 后须紧跟一个不以 -- 开头的值`);
    if (!options[key].multiple && (!val || Object.hasOwn(values, key))) throw new CallFailure('invalid_parameters', `选项 --${key} 必须只写一次且紧跟一个值`, `请按 ${usage} 重试`);
    if (options[key].multiple) repeated.push({ key, value: val });
    values[key] = val; i += 2;
  }
  for (const k of keys) if (options[k].required && !values[k]) throw new CallFailure('invalid_parameters', `缺少必填参数 --${k}`, `请按 ${usage} 重试`);
  return { values, flags, repeated };
}

export interface ResolvedCwd { lexical: string; canonical: string }
export interface ResolvedPath { lexical: string; canonical: string; relative: string }
export const resolveCwdRoots = (cwd?: string): ResolvedCwd => ({ lexical: resolve(cwd ?? process.cwd()), canonical: realpathSync(resolve(cwd ?? process.cwd())) });
const inside = (c: string, r: string) => { const rel = relative(r, c); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)); };

export function resolveExistingInsideCwd(cwd: ResolvedCwd, arg: string, label: string, kind: 'file' | 'directory', missingHint?: string, legalForm?: string): ResolvedPath {
  const form = legalForm ? { legal_form: legalForm } : {}, fail = (cat: CallErrorCategoryCode, fact: string): never => { throw new CallFailure(cat, fact, RELATIVE_NEXT, form); };
  if (!arg || /[\0\r\n]/.test(arg)) fail('invalid_parameters', `${label} 路径不能为空或包含控制字符。请改写相对工作目录路径后重试`);
  const lexical = isAbsolute(arg) ? resolve(arg) : resolve(cwd.canonical, arg);
  if (!inside(lexical, cwd.canonical) && !inside(lexical, cwd.lexical)) fail('invalid_parameters', `${label} 路径 ${arg} 超出当前工作目录。请改写工作目录下的相对路径`);
  let probe = lexical; const tail: string[] = [];
  while (!existsSync(probe)) {
    try { if (lstatSync(probe).isSymbolicLink()) fail('invalid_parameters', `${label} 路径中存在悬空符号链接 ${basename(probe)}。请改用工作目录内的真实路径后重试`); }
    catch (e) { if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') throw e; }
    const p = dirname(probe); if (p === probe) break; tail.unshift(basename(probe)); probe = p;
  }
  if (!inside(join(realpathSync(probe), ...tail), cwd.canonical)) fail('invalid_parameters', `${label} 路径 ${arg} 解析后超出当前工作目录。请改用工作目录内的真实路径后重试`);
  const kl = kind === 'file' ? '文件' : '目录', exp = kind === 'file' ? '普通文件' : '普通目录';
  let st: ReturnType<typeof lstatSync>;
  try { st = lstatSync(lexical); }
  catch (e) { if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') fail('not_found', `找不到 ${label} ${kl} ${arg}。${missingHint ?? `请确认 ${arg} 已在当前工作目录存在后重试`}`); throw e; }
  if (st.isSymbolicLink()) fail('invalid_parameters', `${label} ${kl} ${arg} 不能是符号链接。请改用工作目录内的真实${kl}后重试`);
  if (kind === 'file' ? !st.isFile() : !st.isDirectory()) fail('invalid_parameters', `${label} ${arg} 不是${exp}。请改用工作目录内的${exp}后重试`);
  const canonical = realpathSync(lexical);
  if (!inside(canonical, cwd.canonical)) fail('invalid_parameters', `${label} 路径 ${arg} 解析后超出当前工作目录。请改用工作目录内的真实路径后重试`);
  return { lexical, canonical, relative: relative(cwd.canonical, canonical) || '.' };
}

export const resolveRun = (value: string, cwd: ResolvedCwd, missingHint: string = RUN_DOWNLOAD_AGAIN) => ({
  directory: resolveExistingInsideCwd(cwd, value, '--run', 'directory', undefined, RUN_DIRECTORY_FORM),
  file: resolveExistingInsideCwd(cwd, join(value, 'run.json'), '--run 目录里的 run.json', 'file', missingHint, RUN_DIRECTORY_FORM),
});
