import { realpathSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CallFailure, formatCallError, isRecord, parseCliOptions, resolveCwdRoots, resolveExistingInsideCwd, resolveRun, RUN_DOWNLOAD_AGAIN, type OptionSpec } from '../functions/call-error.ts';
import { lookupCommandQa, type LookupSource } from '../functions/cmd-lookup.ts';
import { lockedTree } from '../functions/modules/command-check/catalog-selection.ts';
import { blockPositions, type BlockPosition } from '../functions/modules/command-check/knowledge-text.ts';

const OPTIONS: Record<'run' | 'param' | 'heads' | 'check' | 'commands-file' | 'segment' | 'json', OptionSpec> = {
  run: { required: true }, param: { required: false }, heads: { required: false },
  check: { required: false }, 'commands-file': { required: false }, segment: { required: false, boolean: true }, json: { required: false, boolean: true },
};
const FORMS = ['param', 'heads', 'check', 'commands-file'] as const;
const USAGE = "node '<skill dir>/tools/cmd-lookup.ts' --run '<run dir>' with one of --param '<command words>', --heads '<prefix>', --check '<command>', or --commands-file '<commands.json>'";
export interface LookupIo { out?: (text: string) => void; err?: (text: string) => void; cwd?: string }

async function knowledgeFile(directory: string, name: string): Promise<Buffer | null> {
  const path = join(directory, 'knowledge', name);
  const info = await lstat(path).catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (info === null) return null;
  if (info.isSymbolicLink() || !info.isFile()) throw new CallFailure('invalid_parameters', `knowledge/${name} is not a regular file`, RUN_DOWNLOAD_AGAIN);
  return readFile(path);
}
const utf8 = (bytes: Uint8Array, what: string, next = RUN_DOWNLOAD_AGAIN): string => {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, ''); }
  catch { throw new CallFailure('invalid_parameters', `${what} is not valid UTF-8`, next); }
};
const parseJson = (bytes: Uint8Array, label: string, next = RUN_DOWNLOAD_AGAIN): unknown => {
  try { return JSON.parse(utf8(bytes, label, next)); }
  catch (error) { throw error instanceof CallFailure ? error : new CallFailure('invalid_parameters', `${label} is not valid JSON`, next); }
};

export async function readLookupSource(directory: string): Promise<LookupSource> {
  const run = parseJson(await readFile(join(directory, 'run.json')), 'run.json');
  if (!isRecord(run) || typeof run.run !== 'string' || typeof run.root !== 'string') throw new CallFailure('invalid_parameters', 'run.json is missing run or root', RUN_DOWNLOAD_AGAIN);
  const nodes = await knowledgeFile(directory, 'nodes.jsonl');
  if (nodes === null) throw new CallFailure('not_found', 'knowledge/nodes.jsonl not found in run directory', RUN_DOWNLOAD_AGAIN);
  let rows: unknown[];
  try { rows = utf8(nodes, 'knowledge/nodes.jsonl').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as unknown); }
  catch (error) { throw error instanceof CallFailure ? error : new CallFailure('invalid_parameters', 'knowledge/nodes.jsonl is not line-delimited JSON', RUN_DOWNLOAD_AGAIN); }
  const tree = lockedTree(rows, { run: run.run, root: run.root });
  if (typeof tree === 'string') throw new CallFailure('invalid_parameters', tree, RUN_DOWNLOAD_AGAIN);
  const blocks = new Map<string, BlockPosition>();
  for (const name of ['commands.txt', 'manual.txt']) {
    const text = await knowledgeFile(directory, name);
    if (text !== null) for (const [path, at] of blockPositions(name, utf8(text, `knowledge/${name}`))) blocks.set(path, at);
  }
  return { tree, run: run as unknown as LookupSource['run'], blocks };
}

async function readCommandsFile(cwd: ReturnType<typeof resolveCwdRoots>, fileArg: string): Promise<string[]> {
  const file = resolveExistingInsideCwd(cwd, fileArg, '--commands-file', 'file');
  const next = 'Provide a JSON string array or {"commands":[...]} and retry';
  let parsed: unknown;
  try { parsed = JSON.parse(utf8(await readFile(file.canonical), fileArg, next)); }
  catch (error) { throw error instanceof CallFailure ? error : new CallFailure('invalid_parameters', `--commands-file ${fileArg} is not valid UTF-8 JSON`, next); }
  const list = Array.isArray(parsed) ? parsed : isRecord(parsed) && Array.isArray(parsed.commands) ? parsed.commands : null;
  if (list === null || list.length === 0 || list.some((row) => typeof row !== 'string' || !row.trim())) throw new CallFailure('invalid_parameters', `--commands-file ${fileArg} must be a non-empty array of command strings`, 'Provide at least one non-empty command string and retry');
  return list as string[];
}

export async function main(argv: string[], io: LookupIo = {}): Promise<number> {
  const out = io.out ?? ((text: string) => { process.stdout.write(text); }), err = io.err ?? ((text: string) => { process.stderr.write(text); });
  try {
    const { values: args, flags } = parseCliOptions(argv, OPTIONS, USAGE), given = FORMS.filter((name) => args[name] !== undefined);
    if (given.length !== 1) throw new CallFailure('invalid_parameters', given.length === 0 ? 'Missing one of --param, --heads, --check, or --commands-file' : 'Specify only one of --param, --heads, --check, or --commands-file', `Usage: ${USAGE}`);
    const cwd = resolveCwdRoots(io.cwd), source = await readLookupSource(resolveRun(args.run!, cwd).directory.canonical), form = given[0]!;
    const request = form === 'param' || form === 'heads' ? ({ mode: form, query: args[form]! } as const) : ({ mode: 'verify', commands: form === 'check' ? [args.check!] : await readCommandsFile(cwd, args['commands-file']!), ...(flags.has('segment') ? { segmentScope: true } : {}) } as const);
    const result = lookupCommandQa(source, request);
    out(flags.has('json') ? `${JSON.stringify(result, null, 2)}\n` : result.text);
    return 0;
  } catch (error) { err(formatCallError(error) + '\n'); return 1; }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
