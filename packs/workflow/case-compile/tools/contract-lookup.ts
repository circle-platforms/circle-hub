import { readFileSync, realpathSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatClientCallError } from '../functions/client-cli.ts';
import { lookupBlock, lookupMethod, lookupMethods, methodSourceOf, type BlockExample, type BlockSource, type MethodSource, type SourceFile } from '../functions/contract-lookup.ts';
import { readSourceBytes, readSourceManifest, type SourceMaterial } from '../functions/source-materials.ts';
import { CallFailure, isRecord, parseCliOptions } from '../functions/text.ts';
import BLOCKS from '../tables/blocks-format.json' with { type: 'json' };
import { resolveCwdRoots, resolveRun } from './workspace-path.ts';

const OPTIONS: Record<string, boolean> = { run: true, method: false, methods: false, block: false }, FORMS = ['method', 'methods', 'block'] as const;
const USAGE = "node '<skill dir>/tools/contract-lookup.ts' --run '<run dir>' with one of --method '<object>.<method>', --methods '<object>', or --block '<block kind>'";
const RETRY_SOURCES = 'Re-download this run with tools/download-run.ts keeping run.json, sources.json, and sources/ in the same directory';
export interface ContractLookupIo { out?: (text: string) => void; err?: (text: string) => void; cwd?: string }
const missing = (e: unknown): e is NodeJS.ErrnoException => e instanceof Error && ((e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ENOTDIR');
const parseJson = (bytes: Uint8Array, what: string): unknown => {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new CallFailure('invalid_parameters', `${what} is not valid UTF-8`, RETRY_SOURCES); }
  try { return JSON.parse(text); } catch (e) { throw e instanceof CallFailure ? e : new CallFailure('invalid_parameters', `${what} is not valid JSON`, RETRY_SOURCES); }
};
async function readRun(directory: string): Promise<{ [key: string]: unknown }> {
  const run = parseJson(await readFile(join(directory, 'run.json')), 'run.json');
  if (!isRecord(run) || typeof run.run !== 'string') throw new CallFailure('invalid_parameters', 'run.json is missing run and is not a valid run export', RETRY_SOURCES);
  return run;
}
export async function readMethodSource(directory: string): Promise<MethodSource> {
  await readRun(directory);
  const info = await lstat(join(directory, 'sources.json')).catch((e: NodeJS.ErrnoException) => (missing(e) ? null : Promise.reject(e)));
  let manifest: SourceMaterial[] | null = null;
  const documents: { [slot: string]: unknown } = {}, files: { [slot: string]: SourceFile } = {};
  try {
    if (info !== null) manifest = await readSourceManifest(directory);
    for (const slot of ['contract', 'profile', 'inventory']) {
      const row = manifest?.find((c) => c.slot === slot);
      documents[slot] = parseJson(await readSourceBytes(directory, slot), `source ${slot}`);
      files[slot] = { file: row?.file ?? `${slot}.json`, reference: row?.reference ?? null };
    }
  } catch (e) {
    if (missing(e)) throw new CallFailure('not_found', `Missing source file in run directory${e.path === undefined ? '' : `: ${e.path}`}; the manifest points to an unreadable file`, RETRY_SOURCES);
    throw e;
  }
  return methodSourceOf({ contract: documents.contract, profile: documents.profile, inventory: documents.inventory }, { contract: files.contract!, profile: files.profile!, inventory: files.inventory! });
}
const SAMPLES = new URL('../samples/positive/', import.meta.url);
function sampleOf(kind: string): BlockExample | null {
  if (!/^[A-Z][A-Z0-9_]*$/.test(kind)) return null;
  try {
    const sample = JSON.parse(readFileSync(new URL(`typed-block-${kind}.json`, SAMPLES), 'utf8')) as unknown;
    const blocks = isRecord(sample) && isRecord(sample.subject) && isRecord(sample.subject.data) && Array.isArray(sample.subject.data.blocks) ? sample.subject.data.blocks : [];
    const index = blocks.findIndex((b) => isRecord(b) && b.kind === kind);
    return index < 0 ? null : { file: `samples/positive/typed-block-${kind}.json`, index: index + 1, count: blocks.length, block: blocks[index] };
  } catch { return null; }
}
export async function readBlockSource(directory: string): Promise<BlockSource> {
  const slots = (await readRun(directory)).slots;
  if (!isRecord(slots) || !isRecord(slots.schema)) throw new CallFailure('invalid_parameters', 'run.json is missing frozen slots.schema; cannot look up block kinds', RETRY_SOURCES);
  return { schema: slots.schema, schemaSha256: typeof slots.sha256 === 'string' ? slots.sha256 : null, table: BLOCKS as unknown as Record<string, unknown>, example: sampleOf };
}
export async function main(argv: string[], io: ContractLookupIo = {}): Promise<number> {
  const out = io.out ?? ((t: string) => { process.stdout.write(t); }), err = io.err ?? ((t: string) => { process.stderr.write(t); });
  try {
    const args = parseCliOptions(argv, OPTIONS, USAGE), given = FORMS.filter((name) => args[name] !== undefined);
    if (given.length !== 1) throw new CallFailure('invalid_parameters', given.length === 0 ? 'Missing --method, --methods, or --block; pass exactly one' : 'Pass only one of --method, --methods, or --block', `Use ${USAGE}`);
    const run = resolveRun(args.run!, resolveCwdRoots(io.cwd), RETRY_SOURCES), form = given[0]!;
    if (form === 'block') out(lookupBlock(await readBlockSource(run.directory.canonical), args.block!));
    else { const src = await readMethodSource(run.directory.canonical); out(form === 'method' ? lookupMethod(src, args.method!) : lookupMethods(src, args.methods!)); }
    return 0;
  } catch (error) { err(formatClientCallError(error) + '\n'); return 1; }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
