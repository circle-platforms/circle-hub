import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateCompileBrief } from './authoring-brief.ts';
import { CallFailure, isRecord } from './text.ts';
import { parsedPlanFile } from '../tools/submit-plans.ts';
import {
  resolveCwdRoots,
  resolveExistingDirInsideCwd,
  resolveExistingFileInsideCwd,
  resolveInsideCwd,
} from '../tools/workspace-path.ts';

export interface CheckedBriefFile {
  ok: boolean;
  file: string;
  schema: string | null;
  brief_sha256: string | null;
  round: number | null;
  mode: string | null;
  problems: string[];
}

export interface CheckBriefReport {
  ok: boolean;
  checked: CheckedBriefFile[];
}

export async function checkBriefTarget(options: {
  file: string;
  item?: string;
  cwd?: string;
}): Promise<CheckBriefReport> {
  const cwd = resolveCwdRoots(options.cwd);
  const expectedItem = options.item !== undefined
    ? parsedPlanFile(
        options.item,
        await readFile(resolveExistingFileInsideCwd(cwd, options.item, '--item').canonical),
      )
    : undefined;

  const targetPeek = resolveInsideCwd(cwd, options.file, '--file');
  const st = await lstat(targetPeek.lexical).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  if (!st) {
    throw new CallFailure('not_found', `找不到 --file 目标 ${options.file}`, '核对当前工作目录中的结构化简报路径后重试', { path: options.file, legal_form: '--file <已有简报文件或目录>' });
  }
  if (st.isSymbolicLink()) {
    throw new CallFailure('invalid_parameters', `--file 目标 ${options.file} 不能是符号链接`, '使用工作目录内的真实简报文件或目录后重试', { path: options.file });
  }

  const filesToCheck: Array<{ relative: string; canonical: string }> = [];
  if (st.isDirectory()) {
    const dir = resolveExistingDirInsideCwd(cwd, options.file, '--file');
    const entries = (await readdir(dir.canonical)).filter((n) => /\.round-\d+\.json$/.test(n)).sort();
    if (entries.length === 0) {
      throw new CallFailure('not_found', `目录 ${dir.relative} 下没有 *.round-<n>.json 结构化简报文件`, '先生成本轮结构化简报，再指定其文件或目录重试', { path: dir.relative, legal_form: '--file <已有简报文件或目录>' });
    }
    for (const name of entries) {
      const f = resolveExistingFileInsideCwd(cwd, join(dir.relative, name), '--file');
      filesToCheck.push({ relative: f.relative, canonical: f.canonical });
    }
  } else {
    const f = resolveExistingFileInsideCwd(cwd, options.file, '--file');
    filesToCheck.push({ relative: f.relative, canonical: f.canonical });
  }

  const checked: CheckedBriefFile[] = [];
  for (const target of filesToCheck) {
    const raw = parsedPlanFile(target.relative, await readFile(target.canonical));
    const validation = validateCompileBrief(raw, expectedItem);
    const rec = isRecord(raw) ? raw : null;
    const identity = rec && isRecord(rec.identity) ? rec.identity : null;
    const task = rec && isRecord(rec.task) ? rec.task : null;
    checked.push({
      ok: validation.ok,
      file: target.relative,
      schema: rec && typeof rec.schema === 'string' ? rec.schema : null,
      brief_sha256: rec && typeof rec.brief_sha256 === 'string' ? rec.brief_sha256 : null,
      round: identity && typeof identity.round === 'number' ? identity.round : null,
      mode: task && typeof task.mode === 'string' ? task.mode : null,
      problems: validation.problems,
    });
  }

  return {
    ok: checked.every((c) => c.ok),
    checked,
  };
}
