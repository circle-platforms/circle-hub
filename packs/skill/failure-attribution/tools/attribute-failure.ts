import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { AttributionCallError, deviceOutputs, evidenceProblems, executionRefusals, formatAttributionCallError, longNames, readNotes, runnerAbort, syntaxRejections } from '../functions/modules/attribution/index.ts';

const USAGE = "用法：node '<skill目录>/tools/attribute-failure.ts' extract --returns <目录> --item <编号> [--markers <标志JSON>] --out <输出JSON> | extract --session <文件> [--log <文件>] --out <输出JSON> | check (--returns <目录> | --device-text <文件>) --item <编号> --notes <说明JSON>";
const EXIT_OF = { permission_denied: 77, not_found: 66, occupied: 75, invalid_parameters: 64, temporarily_unavailable: 1 } as const;

function parseOpts(argv: readonly string[]): { subcommand: 'extract' | 'check'; flags: Record<string, string> } {
  const [sub, ...rest] = argv;
  if (sub !== 'extract' && sub !== 'check') throw new AttributionCallError('invalid_parameters', `子命令必须是 extract 或 check（收到 ${sub ?? '空'}）`, USAGE);
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i], v = rest[i + 1];
    if (!k?.startsWith('--') || v === undefined || v.startsWith('--')) throw new AttributionCallError('invalid_parameters', `选项 ${k ?? ''} 缺少参数值`, USAGE);
    flags[k.slice(2)] = v;
  }
  return { subcommand: sub, flags };
}

async function readText(pathArg: string, name: string, cwd: string): Promise<string> {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(await readFile(isAbsolute(pathArg) ? pathArg : resolve(cwd, pathArg))); }
  catch (e) { const code = (e as NodeJS.ErrnoException)?.code; throw new AttributionCallError(code === 'ENOENT' ? 'not_found' : code === 'EACCES' || code === 'EPERM' ? 'permission_denied' : 'invalid_parameters', `读取 --${name}（${pathArg}）失败`, '检查文件路径与 UTF-8 编码后重试'); }
}

export async function runFailureAttributionCli(argv: readonly string[], io: { cwd?: string; out?: (s: string) => void; err?: (s: string) => void } = {}): Promise<number> {
  const cwd = io.cwd ?? process.cwd(), out = io.out ?? ((s: string) => process.stdout.write(s)), err = io.err ?? ((s: string) => process.stderr.write(s));
  try {
    if (argv.includes('--help') || argv.includes('-h')) { out(`${USAGE}\n`); return 0; }
    const { subcommand, flags } = parseOpts(argv);
    const loadTexts = async (item: string) => [
      ...(flags.returns ? await deviceOutputs(isAbsolute(flags.returns) ? flags.returns : resolve(cwd, flags.returns), item) : []),
      ...(flags.session ? [await readText(flags.session, 'session', cwd)] : []),
      ...(flags['device-text'] ? [await readText(flags['device-text'], 'device-text', cwd)] : []),
    ];
    if (subcommand === 'extract') {
      if (flags.returns && !flags.item?.trim()) throw new AttributionCallError('invalid_parameters', '传 --returns 时必须同时提供 --item', USAGE);
      const item = flags.item?.trim() || 'case-1', texts = await loadTexts(item), logText = flags.log ? await readText(flags.log, 'log', cwd) : texts[0] ?? '';
      if (!texts.length && !flags.log) throw new AttributionCallError('invalid_parameters', '缺少设备输出来源（--returns --item 或 --session）', USAGE);
      let markers: string[] = [];
      if (flags.markers) {
        try { const parsed = JSON.parse(flags.markers); if (!Array.isArray(parsed) || parsed.some((v) => typeof v !== 'string')) throw new Error(); markers = parsed; }
        catch { throw new AttributionCallError('invalid_parameters', '--markers 必须是字符串 JSON 数组', USAGE); }
      }
      const result = { ok: true, item, syntax_rejected: texts.flatMap(syntaxRejections), execution_refused: markers.length ? texts.flatMap((t) => executionRefusals(t, markers)) : [], abort: logText ? runnerAbort(logText) : null, long_names: [...new Map(texts.flatMap((t) => longNames(t)).map((n) => [`${n.chars}:${n.head}:${n.tail}`, n])).values()] };
      if (flags.out) {
        const base = await realpath(cwd), full = resolve(base, flags.out);
        if (isAbsolute(flags.out) || relative(base, full).startsWith('..')) throw new AttributionCallError('permission_denied', '--out 必须位于当前工作目录以内', '传入工作目录内的新相对路径后重试');
        await mkdir(dirname(full), { recursive: true, mode: 0o700 });
        try { await writeFile(full, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); }
        catch (e) { throw new AttributionCallError((e as NodeJS.ErrnoException)?.code === 'EEXIST' ? 'occupied' : 'temporarily_unavailable', `写出 ${flags.out} 失败`, '换用新路径后重试'); }
      }
      out(JSON.stringify(result) + '\n');
      return 0;
    }
    const item = flags.item?.trim();
    if (!item || !flags.notes) throw new AttributionCallError('invalid_parameters', 'check 必须提供 --item 与 --notes', USAGE);
    let parsedNotes: unknown;
    try { parsedNotes = JSON.parse(await readText(flags.notes, 'notes', cwd)); }
    catch (e) { if (e instanceof AttributionCallError) throw e; throw new AttributionCallError('invalid_parameters', '--notes 不是有效 JSON', '改正 JSON 语法后重试'); }
    const texts = await loadTexts(item), problems = texts.length ? evidenceProblems(readNotes(parsedNotes, [item]), { [item]: texts }) : [];
    out(JSON.stringify({ ok: problems.length === 0, item, syntax_rejected: texts.flatMap(syntaxRejections), execution_refused: [], problems }) + '\n');
    return problems.length === 0 ? 0 : 1;
  } catch (error) {
    if (error instanceof AttributionCallError) { err(error.message + '\n'); return EXIT_OF[error.category]; }
    err(formatAttributionCallError('temporarily_unavailable', error instanceof Error ? error.message : '执行失败', '检查输入参数后重试') + '\n');
    return 1;
  }
}

if (import.meta.main) process.exitCode = await runFailureAttributionCli(process.argv.slice(2));
