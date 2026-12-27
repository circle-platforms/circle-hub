import { realpathSync } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CallFailure, formatCallError, isRecord, parseCliOptions, resolveCwdRoots, resolveExistingInsideCwd, resolveRun, RUN_DOWNLOAD_AGAIN, type OptionSpec } from '../functions/call-error.ts';
import { lookupBatch, lookupCommandQa, type LookupPosition, type LookupRequest, type LookupSource } from '../functions/cmd-lookup.ts';
import { lockedTree } from '../functions/modules/command-check/catalog-selection.ts';
import { blockPositions } from '../functions/modules/command-check/knowledge-text.ts';

const OPTIONS: Record<'run' | 'param' | 'heads' | 'text' | 'node' | 'check' | 'commands-file' | 'segment' | 'json', OptionSpec> = {
  run: { required: true }, param: { required: false, multiple: true }, heads: { required: false, multiple: true }, text: { required: false, multiple: true }, node: { required: false, multiple: true },
  check: { required: false, multiple: true }, 'commands-file': { required: false }, segment: { required: false, boolean: true }, json: { required: false, boolean: true },
};
const LOOKUPS = ['param', 'heads', 'text', 'node'] as const, FORMS = [...LOOKUPS, 'check', 'commands-file'] as const;
const USAGE = "node '<skill dir>/tools/cmd-lookup.ts' --run '<run dir>' with --param '<command words>', --heads '<command prefix>', --text '<words of the manual>' or --node '<path or tree: reference>' (repeatable, may be mixed), or alone with --check '<command>' (repeatable) or --commands-file '<commands.json>'";
export interface LookupIo { out?: (text: string) => void; err?: (text: string) => void; cwd?: string }

export function parseLookupArgs(argv: readonly string[]) {
  const { values: args, flags, repeated } = parseCliOptions(argv, OPTIONS, USAGE);
  const given = FORMS.filter((name) => args[name] !== undefined);
  if (!given.length) throw new CallFailure('invalid_parameters', 'Missing one of --param, --heads, --text, --node, --check, or --commands-file', `Usage: ${USAGE}`);
  if (given.length > 1 && (args.check !== undefined || args['commands-file'] !== undefined)) {
    throw new CallFailure('invalid_parameters', `Options that cannot be mixed: ${given.map(name => '--' + name).join(', ')}`, `Usage: ${USAGE}`);
  }
  const common = { run: args.run!, json: flags.has('json'), ...(flags.has('segment') ? { segment: true } : {}) };
  if (args['commands-file'] !== undefined) return { ...common, file: args['commands-file'] };
  if (args.check !== undefined) {
    const commands = repeated.map(({ value }) => value);
    const empty = commands.indexOf('');
    if (empty >= 0) throw new CallFailure('invalid_parameters', `--check item ${empty + 1} is an empty string`, 'Put one non-empty command after every --check');
    return { ...common, commands };
  }
  const requests: LookupRequest[] = repeated.flatMap(({ key, value }) => { const mode = LOOKUPS.find((name) => name === key); return mode === undefined ? [] : [{ mode, query: value }]; });
  return { ...common, requests };
}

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

/** What the contract among the sources of the run says of commands. A run without one, such as that of a recomposition, says nothing of them. */
async function contractFacts(directory: string): Promise<Pick<LookupSource, 'cleared' | 'destructive'>> {
  try {
    const sources: unknown = JSON.parse(await readFile(join(directory, 'sources.json'), 'utf8')), row = Array.isArray(sources) ? sources.filter(isRecord).find((one) => one.slot === 'contract') : undefined;
    if (typeof row?.file !== 'string' || !/^sources\/[\w.-]+$/.test(row.file)) return {};
    const contract: unknown = JSON.parse(await readFile(join(directory, row.file), 'utf8')), part = (name: string): Record<string, unknown> => { const value = isRecord(contract) ? contract[name] : undefined; return isRecord(value) ? value : {}; };
    const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && one !== '') : []), { rules } = part('cleanup'), { exact, prefixes, segments } = part('destructive');
    return { cleared: (Array.isArray(rules) ? rules : []).filter(isRecord).flatMap((rule) => texts(rule.prefixes)), destructive: { exact: texts(exact), prefixes: texts(prefixes), segments: texts(segments) } };
  } catch { return {}; }
}

/** The sections of the manual by the first line of their files, where a workflow has put each of them in a file of its own beneath knowledge/manual/: that is where its readers look for them, and not in the one file of the whole manual. */
async function sectionFiles(directory: string): Promise<Map<string, LookupPosition>> {
  const found = new Map<string, LookupPosition>();
  const within = async (folder: string): Promise<void> => {
    for (const entry of await readdir(join(directory, 'knowledge', folder), { withFileTypes: true }).catch(() => [])) {
      const file = `${folder}/${entry.name}`;
      if (entry.isDirectory()) await within(file);
      else if (entry.isFile() && file.endsWith('.txt')) { const first = (await readFile(join(directory, 'knowledge', file), 'utf8')).split(/\r?\n/, 1)[0]!; if (first.startsWith('# /')) found.set(first.slice(2), { file, line: 1, alone: true }); }
    }
  };
  if ((await lstat(join(directory, 'knowledge', 'manual')).catch(() => null))?.isDirectory()) await within('manual');
  return found;
}

export async function readLookupSource(directory: string, withPositions = true): Promise<LookupSource> {
  const run = parseJson(await readFile(join(directory, 'run.json')), 'run.json');
  if (!isRecord(run) || typeof run.run !== 'string' || typeof run.root !== 'string') throw new CallFailure('invalid_parameters', 'run.json is missing run or root', RUN_DOWNLOAD_AGAIN);
  const nodes = await knowledgeFile(directory, 'nodes.jsonl');
  if (nodes === null) throw new CallFailure('not_found', 'knowledge/nodes.jsonl not found in run directory', RUN_DOWNLOAD_AGAIN);
  let rows: unknown[];
  try { rows = utf8(nodes, 'knowledge/nodes.jsonl').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as unknown); }
  catch (error) { throw error instanceof CallFailure ? error : new CallFailure('invalid_parameters', 'knowledge/nodes.jsonl is not line-delimited JSON', RUN_DOWNLOAD_AGAIN); }
  const tree = lockedTree(rows, { run: run.run, root: run.root });
  if (typeof tree === 'string') throw new CallFailure('invalid_parameters', tree, RUN_DOWNLOAD_AGAIN);
  const base = { tree, run: run as unknown as LookupSource['run'], ...await contractFacts(directory) };
  if (!withPositions) return base;
  const sections = await sectionFiles(directory), blocks = new Map<string, LookupPosition>(sections);
  for (const name of ['commands.txt', ...(sections.size ? [] : ['manual.txt'])]) {
    const text = await knowledgeFile(directory, name);
    if (text !== null) for (const [path, at] of blockPositions(name, utf8(text, `knowledge/${name}`))) blocks.set(path, at);
  }
  return { ...base, blocks };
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
    const args = parseLookupArgs(argv), cwd = resolveCwdRoots(io.cwd);
    const withPositions = !('requests' in args) || args.requests.length < 2 || args.json;
    const source = await readLookupSource(resolveRun(args.run, cwd).directory.canonical, withPositions);
    if ('requests' in args) {
      const batch = lookupBatch(source, args.requests, args.json);
      out(batch.text);
      return batch.failed ? 1 : 0;
    }
    const commands = 'file' in args ? await readCommandsFile(cwd, args.file) : args.commands;
    const result = lookupCommandQa(source, { mode: 'verify', commands, ...(args.segment ? { segmentScope: true } : {}) });
    out(args.json ? `${JSON.stringify(result, null, 2)}\n` : result.text);
    return 0;
  } catch (error) { err(formatCallError(error) + '\n'); return 1; }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
