import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { CALL_ERROR_CATEGORY_LABEL, type CallErrorCategory as CallErrorCategoryCode } from './generated/vocabulary.ts';

export type { CallErrorCategoryCode };
const ENGLISH_CATEGORY_LABEL: Record<CallErrorCategoryCode, string> = {
  invalid_parameters: 'Invalid parameters',
  permission_denied: 'Permission denied',
  not_found: 'Not found',
  occupied: 'Occupied',
  temporarily_unavailable: 'Temporarily unavailable',
};
const CATEGORY_PREFIX = new RegExp(`^(?:(?:${Object.values(CALL_ERROR_CATEGORY_LABEL).join('|')})：|(?:${Object.values(ENGLISH_CATEGORY_LABEL).join('|')}):\\s*)`, 'u');
export const RUN_DIRECTORY_FORM = "--run '<run dir>' (directory containing run.json, not the run.json file)";
export const RUN_DOWNLOAD_AGAIN = 'Re-download this run so run.json and knowledge/ stay in the same run directory';
const RELATIVE_NEXT = 'Use a real relative path inside the working directory and retry';
export const isRecord = (v: unknown): v is { [k: string]: unknown } => typeof v === 'object' && v !== null && !Array.isArray(v);
export const clip = (t: string, max: number): string => (t.length <= max ? t : `${t.slice(0, Math.max(1, max - 1))}…`);

export class CallFailure extends Error {
  readonly category: CallErrorCategoryCode; readonly fact: string; readonly next_action: string; readonly path?: string; readonly legal_form?: string;
  constructor(category: CallErrorCategoryCode, fact: string, next_action: string, fields: { path?: string; legal_form?: string } = {}) {
    if (!fact.trim() || !next_action.trim()) throw new TypeError('CallFailure requires a fact and next action');
    super(fact); this.name = 'CallFailure'; this.category = category; this.fact = fact; this.next_action = next_action; this.path = fields.path; this.legal_form = fields.legal_form;
  }
}

const sentence = (t: string): string => t.trim().replace(/[。．.!！;；]+$/u, '') + '.';
const nativeFailure = (err: unknown): CallFailure | null => {
  if (!(err instanceof Error)) return null;
  const code = (err as NodeJS.ErrnoException).code, path = typeof (err as NodeJS.ErrnoException).path === 'string' ? (err as NodeJS.ErrnoException).path : undefined, suffix = path ? `: ${path}` : '';
  if (code === 'ENOENT' || code === 'ENOTDIR') return new CallFailure('not_found', `Path does not exist or is not a directory${suffix}`, 'Check the path argument and provide an existing regular file or directory', { path });
  if (code === 'EACCES' || code === 'EPERM') return new CallFailure('permission_denied', `Local filesystem permission denied${suffix}`, 'Check local permissions for this path and retry', { path });
  if (code === 'EEXIST' || code === 'EBUSY') return new CallFailure('occupied', `Target path already exists or is busy${suffix}`, 'Choose an unused target path or inspect the existing one and retry', { path });
  return null;
};
export function formatCallError(err: unknown): string {
  const f = err instanceof CallFailure ? err : nativeFailure(err) ?? new CallFailure('temporarily_unavailable', 'Call did not complete and returned no structured error reason', 'Inspect the refusal point and supply category, fact, and next action');
  return `${ENGLISH_CATEGORY_LABEL[f.category]}: ${sentence(f.fact.replace(CATEGORY_PREFIX, ''))} ${sentence(f.next_action)}${f.path ? ` Path: ${f.path}.` : ''}${f.legal_form ? ` Expected: ${f.legal_form}.` : ''}`;
}

export interface OptionSpec { required: boolean; boolean?: boolean; multiple?: boolean }
export function parseCliOptions<K extends string>(argv: readonly string[], options: Record<K, OptionSpec>, usage: string) {
  const values: Partial<Record<K, string>> = {}, flags = new Set<K>(), keys = Object.keys(options) as K[];
  const repeated: Array<{ key: K; value: string }> = [];
  const list = keys.map((k) => `${options[k].required ? '' : 'optional '}--${k}`).join(', ');
  for (let i = 0; i < argv.length; ) {
    const token = argv[i];
    if (!token?.startsWith('--') || token === '--') throw new CallFailure('invalid_parameters', 'Positional arguments are not accepted', `Usage: ${usage}`);
    const eq = token.indexOf('=');
    if (eq >= 0) throw new CallFailure('invalid_parameters', `Option ${token.slice(0, eq)} cannot use '=' syntax`, `Use ${token.slice(0, eq)} <value> instead`);
    const key = token.slice(2) as K;
    if (!Object.hasOwn(options, key)) throw new CallFailure('invalid_parameters', `Unknown option --${key}`, `Allowed options: ${list}. Usage: ${usage}`);
    if (options[key].boolean) {
      if (argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--')) throw new CallFailure('invalid_parameters', `--${key} is a boolean flag and takes no value`, `Usage: ${usage}`);
      if (flags.has(key)) throw new CallFailure('invalid_parameters', `Option --${key} may only be specified once`, `Usage: ${usage}`);
      flags.add(key); i += 1; continue;
    }
    const val = argv[i + 1];
    if (val === undefined || val.startsWith('--')) throw new CallFailure('invalid_parameters', `Argument ${i + 1}: --${key} has no value`, `Put one value that does not start with -- after every --${key}`);
    if (!options[key].multiple && (!val || Object.hasOwn(values, key))) throw new CallFailure('invalid_parameters', `Option --${key} must appear once followed by a value`, `Usage: ${usage}`);
    if (options[key].multiple) repeated.push({ key, value: val });
    values[key] = val; i += 2;
  }
  for (const k of keys) if (options[k].required && !values[k]) throw new CallFailure('invalid_parameters', `Missing required option --${k}`, `Usage: ${usage}`);
  return { values, flags, repeated };
}

export interface ResolvedCwd { lexical: string; canonical: string }
export interface ResolvedPath { lexical: string; canonical: string; relative: string }
export const resolveCwdRoots = (cwd?: string): ResolvedCwd => ({ lexical: resolve(cwd ?? process.cwd()), canonical: realpathSync(resolve(cwd ?? process.cwd())) });
const inside = (c: string, r: string) => { const rel = relative(r, c); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)); };

export function resolveExistingInsideCwd(cwd: ResolvedCwd, arg: string, label: string, kind: 'file' | 'directory', missingHint?: string, legalForm?: string): ResolvedPath {
  const form = legalForm ? { legal_form: legalForm } : {}, fail = (cat: CallErrorCategoryCode, fact: string, next = RELATIVE_NEXT): never => { throw new CallFailure(cat, fact, next, form); };
  if (!arg || /[\0\r\n]/.test(arg)) fail('invalid_parameters', `${label} path is empty or contains control characters`);
  const lexical = isAbsolute(arg) ? resolve(arg) : resolve(cwd.canonical, arg);
  if (!inside(lexical, cwd.canonical) && !inside(lexical, cwd.lexical)) fail('invalid_parameters', `${label} path ${arg} escapes the working directory`);
  let probe = lexical; const tail: string[] = [];
  while (!existsSync(probe)) {
    try { if (lstatSync(probe).isSymbolicLink()) fail('invalid_parameters', `${label} path contains a dangling symlink ${basename(probe)}`); }
    catch (e) { if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') throw e; }
    const p = dirname(probe); if (p === probe) break; tail.unshift(basename(probe)); probe = p;
  }
  if (!inside(join(realpathSync(probe), ...tail), cwd.canonical)) fail('invalid_parameters', `${label} path ${arg} resolves outside the working directory`);
  const exp = kind === 'file' ? 'regular file' : 'regular directory';
  let st: ReturnType<typeof lstatSync>;
  try { st = lstatSync(lexical); }
  catch (e) { if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') fail('not_found', `${label} ${kind} ${arg} not found`, missingHint ?? `Ensure ${arg} exists inside the working directory and retry`); throw e; }
  if (st.isSymbolicLink()) fail('invalid_parameters', `${label} ${kind} ${arg} cannot be a symlink`);
  if (kind === 'file' ? !st.isFile() : !st.isDirectory()) fail('invalid_parameters', `${label} ${arg} is not a ${exp}`);
  const canonical = realpathSync(lexical);
  if (!inside(canonical, cwd.canonical)) fail('invalid_parameters', `${label} path ${arg} resolves outside the working directory`);
  return { lexical, canonical, relative: relative(cwd.canonical, canonical) || '.' };
}

export const resolveRun = (value: string, cwd: ResolvedCwd, missingHint: string = RUN_DOWNLOAD_AGAIN) => ({
  directory: resolveExistingInsideCwd(cwd, value, '--run', 'directory', undefined, RUN_DIRECTORY_FORM),
  file: resolveExistingInsideCwd(cwd, join(value, 'run.json'), 'run.json in --run', 'file', missingHint, RUN_DIRECTORY_FORM),
});
