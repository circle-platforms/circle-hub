import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { AttributionCallError, deviceOutputs, evidenceProblems, executionRefusals, formatAttributionCallError, longNames, readNotes, runnerAbort, syntaxRejections } from '../functions/modules/attribution/index.ts';

const USAGE = "Usage: node '<skill_dir>/tools/attribute-failure.ts' extract --returns <dir> --item <item_id> [--markers <markers_json>] --out <out_json> | extract --session <file> [--log <file>] --out <out_json> | check (--returns <dir> | --device-text <file>) --item <item_id> --notes <notes_json>";
const EXIT_OF = { permission_denied: 77, not_found: 66, occupied: 75, invalid_parameters: 64, temporarily_unavailable: 1 } as const;

function parseOpts(argv: readonly string[]): { subcommand: 'extract' | 'check'; flags: Record<string, string> } {
  const [sub, ...rest] = argv;
  if (sub !== 'extract' && sub !== 'check') throw new AttributionCallError('invalid_parameters', `Subcommand must be extract or check (received ${sub ?? 'none'})`, USAGE);
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i], v = rest[i + 1];
    if (!k?.startsWith('--') || v === undefined || v.startsWith('--')) throw new AttributionCallError('invalid_parameters', `Option ${k ?? ''} is missing a value`, USAGE);
    flags[k.slice(2)] = v;
  }
  return { subcommand: sub, flags };
}

async function readText(pathArg: string, name: string, cwd: string): Promise<string> {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(await readFile(isAbsolute(pathArg) ? pathArg : resolve(cwd, pathArg))); }
  catch (e) { const code = (e as NodeJS.ErrnoException)?.code; throw new AttributionCallError(code === 'ENOENT' ? 'not_found' : code === 'EACCES' || code === 'EPERM' ? 'permission_denied' : 'invalid_parameters', `Failed to read --${name} (${pathArg})`, 'Check the file path and UTF-8 encoding and retry'); }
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
      if (flags.returns && !flags.item?.trim()) throw new AttributionCallError('invalid_parameters', '--item is required when --returns is specified', USAGE);
      const item = flags.item?.trim() || 'case-1', texts = await loadTexts(item), logText = flags.log ? await readText(flags.log, 'log', cwd) : texts[0] ?? '';
      if (!texts.length && !flags.log) throw new AttributionCallError('invalid_parameters', 'Missing device output source (--returns --item or --session)', USAGE);
      let markers: string[] = [];
      if (flags.markers) {
        try { const parsed = JSON.parse(flags.markers); if (!Array.isArray(parsed) || parsed.some((v) => typeof v !== 'string')) throw new Error(); markers = parsed; }
        catch { throw new AttributionCallError('invalid_parameters', '--markers must be a JSON string array', USAGE); }
      }
      const result = { ok: true, item, syntax_rejected: texts.flatMap(syntaxRejections), execution_refused: markers.length ? texts.flatMap((t) => executionRefusals(t, markers)) : [], abort: logText ? runnerAbort(logText) : null, long_names: [...new Map(texts.flatMap((t) => longNames(t)).map((n) => [`${n.chars}:${n.head}:${n.tail}`, n])).values()] };
      if (flags.out) {
        const base = await realpath(cwd), full = resolve(base, flags.out);
        if (isAbsolute(flags.out) || relative(base, full).startsWith('..')) throw new AttributionCallError('permission_denied', '--out must be a relative path inside the current working directory', 'Pass a new relative path inside the working directory for --out');
        await mkdir(dirname(full), { recursive: true, mode: 0o700 });
        try { await writeFile(full, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); }
        catch (e) { throw new AttributionCallError((e as NodeJS.ErrnoException)?.code === 'EEXIST' ? 'occupied' : 'temporarily_unavailable', `Failed to write ${flags.out}`, 'Choose a new path that does not already exist for --out and retry'); }
      }
      out(JSON.stringify(result) + '\n');
      return 0;
    }
    const item = flags.item?.trim();
    if (!item || !flags.notes) throw new AttributionCallError('invalid_parameters', 'check requires --item and --notes', USAGE);
    let parsedNotes: unknown;
    try { parsedNotes = JSON.parse(await readText(flags.notes, 'notes', cwd)); }
    catch (e) { if (e instanceof AttributionCallError) throw e; throw new AttributionCallError('invalid_parameters', '--notes is not valid JSON', 'Fix the JSON syntax and retry'); }
    const texts = await loadTexts(item), problems = texts.length ? evidenceProblems(readNotes(parsedNotes, [item], { audience: 'model' }), { [item]: texts }, { audience: 'model' }) : [];
    out(JSON.stringify({ ok: problems.length === 0, item, syntax_rejected: texts.flatMap(syntaxRejections), execution_refused: [], problems }) + '\n');
    return problems.length === 0 ? 0 : 1;
  } catch (error) {
    if (error instanceof AttributionCallError) { err(error.message + '\n'); return EXIT_OF[error.category]; }
    err(formatAttributionCallError('temporarily_unavailable', error instanceof Error ? error.message : 'Execution failed', 'Check input parameters and retry') + '\n');
    return 1;
  }
}

if (import.meta.main) process.exitCode = await runFailureAttributionCli(process.argv.slice(2));
