import { CallFailure, inEnglish, type BothTexts } from '../functions/text.ts';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';

export interface ResolvedCwd {
  lexical: string;
  canonical: string;
}

export interface ResolvedCwdPath {
  lexical: string;
  canonical: string;
  relative: string;
}

export function resolveCwdRoots(cwd?: string): ResolvedCwd {
  const lexical = resolve(cwd ?? process.cwd());
  const canonical = realpathSync(lexical);
  return { lexical, canonical };
}

export const isInsideRoot = (candidate: string, root: string): boolean => {
  const rel = relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

function isInsideCwdLexical(candidate: string, cwd: ResolvedCwd): boolean {
  return isInsideRoot(candidate, cwd.canonical) || isInsideRoot(candidate, cwd.lexical);
}

/** The name of a path or a hint for it: one text where it is the same for people and for a model, such as the name of an option. */
type Named = string | BothTexts;
const both = (text: Named): BothTexts => (typeof text === 'string' ? { message: text, english: text } : text);
const REAL_PATH = 'Give a real relative path inside the working directory and leave the files of the user as they are';

export function resolveInsideCwd(
  cwd: ResolvedCwd,
  targetArg: string,
  named: Named,
  hint?: string,
): ResolvedCwdPath {
  const { message: label, english } = both(named);
  const suggestion = hint ? `（${hint}）` : '';
  if (!targetArg || /[\0\r\n]/.test(targetArg)) {
    throw new CallFailure('invalid_parameters', `参数无效：${label} 路径不能为空或包含控制字符。请改写相对工作目录路径后重试`, "请改用工作目录内的真实相对路径，并保留用户文件后重试", inEnglish(`The path ${english} is empty or holds a control character`, REAL_PATH));
  }
  const lexical = isAbsolute(targetArg) ? resolve(targetArg) : resolve(cwd.canonical, targetArg);
  if (!isInsideCwdLexical(lexical, cwd)) {
    throw new CallFailure('invalid_parameters', `参数无效：${label} 路径 ${targetArg} 超出当前工作目录。请改写工作目录下的相对路径${suggestion}`, "请改用工作目录内的真实相对路径，并保留用户文件后重试", inEnglish(`The path ${english} is outside the working directory: ${targetArg}`, hint ? `${REAL_PATH} (${hint})` : REAL_PATH));
  }
  let probe = lexical;
  const tail: string[] = [];
  while (!existsSync(probe)) {
    try {
      if (lstatSync(probe).isSymbolicLink()) {
        throw new CallFailure('invalid_parameters', `参数无效：${label} 路径中存在悬空符号链接 ${basename(probe)}。请改用工作目录内的真实路径后重试`, "请改用工作目录内的真实相对路径，并保留用户文件后重试", inEnglish(`The path ${english} has a symbolic link that points to nothing: ${basename(probe)}`, REAL_PATH));
      }
    } catch (error) {
      if ((error as { code?: unknown })?.code !== 'ENOENT') throw error;
    }
    const parent = dirname(probe);
    if (parent === probe) break;
    tail.unshift(basename(probe));
    probe = parent;
  }
  const canonical = join(realpathSync(probe), ...tail);
  if (!isInsideRoot(canonical, cwd.canonical)) {
    throw new CallFailure('invalid_parameters', `参数无效：${label} 路径 ${targetArg} 解析后超出当前工作目录。请改用工作目录内的真实路径后重试`, "请改用工作目录内的真实相对路径，并保留用户文件后重试", inEnglish(`The path ${english} leads outside the working directory: ${targetArg}`, REAL_PATH));
  }
  return {
    lexical,
    canonical,
    relative: relative(cwd.canonical, canonical) || '.',
  };
}

function resolveExistingEntryInsideCwd(
  cwd: ResolvedCwd,
  entryArg: string,
  named: Named,
  kind: 'file' | 'directory',
  missingHint?: Named,
): ResolvedCwdPath {
  const resolved = resolveInsideCwd(cwd, entryArg, named), { message: label, english } = both(named);
  const kindLabel = kind === 'file' ? '文件' : '目录';
  const expectedType = kind === 'file' ? '普通文件' : '普通目录';
  let st: ReturnType<typeof lstatSync>;
  try {
    st = lstatSync(resolved.lexical);
  } catch (error) {
    if ((error as { code?: unknown })?.code === 'ENOENT') {
      const next = both(missingHint ?? { message: `请确认 ${entryArg} 已在当前工作目录存在后重试`, english: REAL_PATH });
      throw new CallFailure('not_found', `不存在：找不到 ${label} ${kindLabel} ${entryArg}。${next.message}`, "请改用工作目录内的真实相对路径，并保留用户文件后重试", inEnglish(`The ${kind} ${english} does not exist: ${entryArg}`, next.english));
    }
    throw error;
  }
  if (st.isSymbolicLink()) {
    throw new CallFailure('invalid_parameters', `参数无效：${label} ${kindLabel} ${entryArg} 不能是符号链接。请改用工作目录内的真实${kindLabel}后重试`, "请改用工作目录内的真实相对路径，并保留用户文件后重试", inEnglish(`The ${kind} ${english} is a symbolic link: ${entryArg}`, REAL_PATH));
  }
  if (kind === 'file' ? !st.isFile() : !st.isDirectory()) {
    throw new CallFailure('invalid_parameters', `参数无效：${label} ${entryArg} 不是${expectedType}。请改用工作目录内的${expectedType}后重试`, "请改用工作目录内的真实相对路径，并保留用户文件后重试", inEnglish(`The path ${english} is not a regular ${kind}: ${entryArg}`, REAL_PATH));
  }
  const canonical = realpathSync(resolved.lexical);
  if (!isInsideRoot(canonical, cwd.canonical)) {
    throw new CallFailure('invalid_parameters', `参数无效：${label} 路径 ${entryArg} 解析后超出当前工作目录。请改用工作目录内的真实路径后重试`, "请改用工作目录内的真实相对路径，并保留用户文件后重试", inEnglish(`The path ${english} leads outside the working directory: ${entryArg}`, REAL_PATH));
  }
  return {
    lexical: resolved.lexical,
    canonical,
    relative: relative(cwd.canonical, canonical) || '.',
  };
}

export function resolveExistingFileInsideCwd(
  cwd: ResolvedCwd,
  fileArg: string,
  label: Named,
  missingHint?: Named,
): ResolvedCwdPath {
  return resolveExistingEntryInsideCwd(cwd, fileArg, label, 'file', missingHint);
}

export function resolveExistingDirInsideCwd(
  cwd: ResolvedCwd,
  dirArg: string,
  label: string,
  missingHint?: string,
): ResolvedCwdPath {
  return resolveExistingEntryInsideCwd(cwd, dirArg, label, 'directory', missingHint);
}

export const RUN_DIRECTORY_FORM = "--run '<运行目录>'（放 run.json 的目录，不是 run.json 文件）";
export const RUN_DOWNLOAD_AGAIN = '用 tools/download-run.ts 重新下载本次运行，run.json 留在运行目录里';
const RUN_FORM_IN_ENGLISH = "--run '<run dir>' (the directory that holds run.json, not the file run.json)";
const RUN_JSON: Named = { message: '--run 目录里的 run.json', english: 'run.json of --run' };
const DOWNLOAD_AGAIN: Named = { message: RUN_DOWNLOAD_AGAIN, english: 'Download this run again with tools/download-run.ts and leave run.json in the run directory' };

function withRunForm(error: unknown): unknown {
  if (!(error instanceof CallFailure)) return error;
  const fact = error.fact.replace(/^(参数无效|无权限|不存在|已被占用|暂时不可用)：/u, '');
  return new CallFailure(error.category, fact, error.next_action, { ...(error.path === undefined ? {} : { path: error.path }), legal_form: RUN_DIRECTORY_FORM, ...(error.for_model === undefined ? {} : { for_model: { ...error.for_model, legal_form: RUN_FORM_IN_ENGLISH } }) });
}
const anywhere = (): ResolvedCwd => resolveCwdRoots(parse(process.cwd()).root);

export function resolveRunDirectory(value: string, cwd?: ResolvedCwd): ResolvedCwdPath {
  try { return cwd === undefined ? resolveExistingDirInsideCwd(anywhere(), resolve(value), '--run') : resolveExistingDirInsideCwd(cwd, value, '--run'); }
  catch (error) { throw withRunForm(error); }
}

export function resolveRunFile(directory: ResolvedCwdPath, cwd?: ResolvedCwd, missingHint: Named = DOWNLOAD_AGAIN): ResolvedCwdPath {
  try {
    return cwd === undefined
      ? resolveExistingFileInsideCwd(anywhere(), join(directory.lexical, 'run.json'), RUN_JSON, missingHint)
      : resolveExistingFileInsideCwd(cwd, join(directory.relative, 'run.json'), RUN_JSON, missingHint);
  } catch (error) { throw withRunForm(error); }
}

export function resolveRun(value: string, cwd?: ResolvedCwd, missingHint?: string): { directory: ResolvedCwdPath; file: ResolvedCwdPath } {
  const directory = resolveRunDirectory(value, cwd);
  return { directory, file: resolveRunFile(directory, cwd, missingHint) };
}
