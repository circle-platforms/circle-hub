import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { BRIEF_SCHEMA, FidelityCallError, fidelityBrief, fidelityJudgmentProblems, fidelityProblems, formatFidelityCallError, isRecord, type FidelityBrief } from '../functions/modules/fidelity-audit/index.ts';

const USAGE = "用法：node '<skill目录>/tools/fidelity-audit.ts' brief --original <测试用例JSON> --plan <自动化用例JSON> [--item <编号>] --out <简报JSON> | check --file <判断JSON> --brief <简报JSON>";
const EXIT_OF = { permission_denied: 77, not_found: 66, occupied: 75, invalid_parameters: 64, temporarily_unavailable: 1 } as const;

function parseOpts(argv: readonly string[]): { subcommand: 'brief' | 'check'; flags: Record<string, string> } {
  const [sub, ...rest] = argv;
  if (sub !== 'brief' && sub !== 'check') throw new FidelityCallError('invalid_parameters', `子命令必须是 brief 或 check（收到 ${sub ?? '空'}）`, USAGE);
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i], v = rest[i + 1];
    if (!k?.startsWith('--') || v === undefined || v.startsWith('--')) throw new FidelityCallError('invalid_parameters', `选项 ${k ?? ''} 缺少参数值`, USAGE);
    flags[k.slice(2)] = v;
  }
  return { subcommand: sub, flags };
}

async function readJson(pathArg: string | undefined, name: string, cwd: string): Promise<unknown> {
  if (!pathArg) throw new FidelityCallError('invalid_parameters', `缺少必填选项 --${name}`, USAGE);
  let bytes: Buffer;
  try { bytes = await readFile(isAbsolute(pathArg) ? pathArg : resolve(cwd, pathArg)); }
  catch (e) { const code = (e as NodeJS.ErrnoException)?.code; throw new FidelityCallError(code === 'ENOENT' ? 'not_found' : code === 'EACCES' || code === 'EPERM' ? 'permission_denied' : 'temporarily_unavailable', `读取 --${name}（${pathArg}）失败`, '检查工作目录内的文件路径与权限后重试'); }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new FidelityCallError('invalid_parameters', `--${name}（${pathArg}）不是有效 UTF-8 JSON`, '改正 JSON 语法后重试'); }
}

async function writeNewOut(pathArg: string | undefined, cwd: string, payload: unknown): Promise<void> {
  if (!pathArg) throw new FidelityCallError('invalid_parameters', '缺少必填选项 --out', USAGE);
  const base = await realpath(cwd), full = resolve(base, pathArg);
  if (isAbsolute(pathArg) || relative(base, full).startsWith('..')) throw new FidelityCallError('permission_denied', '--out 必须位于当前工作目录以内', '传入工作目录内的相对输出路径后重试');
  await mkdir(dirname(full), { recursive: true, mode: 0o700 });
  try { await writeFile(full, JSON.stringify(payload, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); }
  catch (e) { throw new FidelityCallError((e as NodeJS.ErrnoException)?.code === 'EEXIST' ? 'occupied' : 'temporarily_unavailable', `写出 ${pathArg} 失败`, '换用尚未存在的新路径作为 --out 后重试'); }
}

export async function runFidelityAuditCli(argv: readonly string[], io: { cwd?: string; out?: (s: string) => void; err?: (s: string) => void } = {}): Promise<number> {
  const cwd = io.cwd ?? process.cwd(), out = io.out ?? ((s: string) => process.stdout.write(s)), err = io.err ?? ((s: string) => process.stderr.write(s));
  try {
    if (argv.includes('--help') || argv.includes('-h')) { out(`${USAGE}\n`); return 0; }
    const { subcommand, flags } = parseOpts(argv);
    if (subcommand === 'brief') {
      const original = await readJson(flags.original, 'original', cwd), plan = await readJson(flags.plan, 'plan', cwd);
      const brief = fidelityBrief(flags.item?.trim() || (isRecord(original) && typeof original.item === 'string' && original.item) || 'case-1', original, plan);
      if (!brief) throw new FidelityCallError('invalid_parameters', '测试用例缺少可执行测试步骤（atoms 或 author_steps）', '在 --original 中提供至少一条测试步骤后重试');
      await writeNewOut(flags.out, cwd, brief);
      out(JSON.stringify({ ok: true, item: brief.item, brief_sha256: brief.brief_sha256, author_steps: brief.author_steps.length, out: flags.out }) + '\n');
      return 0;
    }
    const verdict = await readJson(flags.file, 'file', cwd), briefDoc = await readJson(flags.brief, 'brief', cwd);
    if (!isRecord(briefDoc) || (briefDoc.schema !== BRIEF_SCHEMA && briefDoc.schema !== 'scenario-fidelity-brief@2') || typeof briefDoc.brief_sha256 !== 'string') throw new FidelityCallError('invalid_parameters', `--brief 不是有效的 ${BRIEF_SCHEMA} 简报`, '传入 brief 子命令生成的简报文件后重试');
    const brief = briefDoc as unknown as FidelityBrief, checked = isRecord(verdict) && 'brief_sha256' in verdict ? fidelityProblems(brief, verdict) : fidelityJudgmentProblems(brief, verdict);
    const ok = !checked.problems.some((p) => p.code === 'fidelity_shape' || p.code === 'fidelity_stale');
    const count = (v: string) => checked.rows.filter((r) => r.verdict === v).length;
    out(JSON.stringify({ ok, valid: ok, brief_sha256: brief.brief_sha256, problems: checked.problems, rows: checked.rows, preserved: count('preserved'), changed: count('changed'), unrealized: count('unrealized') }) + '\n');
    return ok ? 0 : 1;
  } catch (error) {
    if (error instanceof FidelityCallError) { err(error.message + '\n'); return EXIT_OF[error.category]; }
    err(formatFidelityCallError('temporarily_unavailable', error instanceof Error ? error.message : '执行失败', '检查输入参数与文件权限后重试') + '\n');
    return 1;
  }
}

if (import.meta.main) process.exitCode = await runFidelityAuditCli(process.argv.slice(2));
