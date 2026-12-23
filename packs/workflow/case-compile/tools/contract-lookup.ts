import { readFileSync, realpathSync } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lookupBlock, lookupField, lookupMethod, lookupMethods, methodSourceOf, type BlockExample, type BlockSource, type MethodSource, type SourceFile } from '../functions/contract-lookup.ts';
import { readManifestSlots, readSourceBytes } from '../functions/source-materials.ts';
import { CallFailure, englishCallError, isRecord, parseCliOptions } from '../functions/text.ts';
import BLOCKS from '../tables/blocks-format.json' with { type: 'json' };
import { resolveCwdRoots, resolveRun } from './workspace-path.ts';

const OPTIONS: Record<string, boolean> = { run: true }, FORMS = ['method', 'methods', 'block', 'field'] as const;
const USAGE = "node '<skill dir>/tools/contract-lookup.ts' --run '<run dir>' with --method '<object>.<method>', --methods '<object>', --block '<block kind>' or --field '<field of a draft>', each as often as needed and in any order";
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
  const slots = ['contract', 'profile', 'inventory'];
  const documents: { [slot: string]: unknown } = {}, files: { [slot: string]: SourceFile } = {};
  try {
    const verified = info === null ? null : await readManifestSlots(directory, slots);
    for (const slot of slots) {
      const row = verified?.get(slot);
      documents[slot] = parseJson(row?.bytes ?? await readSourceBytes(directory, slot), `source ${slot}`);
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
  const slots = (await readRun(directory)).slots, runtime = await blockRuntimeOf(directory);
  if (!isRecord(slots) || !isRecord(slots.schema)) throw new CallFailure('invalid_parameters', 'run.json is missing frozen slots.schema; cannot look up block kinds', RETRY_SOURCES);
  return { schema: slots.schema, schemaSha256: typeof slots.sha256 === 'string' ? slots.sha256 : null, table: BLOCKS as unknown as Record<string, unknown>, example: sampleOf, runtime };
}
/** The block abilities the contract and the profile of this run declare; null where the run directory carries neither, and then nothing is said of them. */
async function blockRuntimeOf(directory: string): Promise<BlockSource['runtime']> {
  try {
    const [contract, profile] = await Promise.all(['contract', 'profile'].map(async (slot) => parseJson((await readManifestSlots(directory, [slot]).catch(() => null))?.get(slot)?.bytes ?? await readSourceBytes(directory, slot), `source ${slot}`)));
    const declared = isRecord(contract) && isRecord(contract.runtime) ? contract.runtime : {};
    return { block_model: isRecord(declared.block_model) ? declared.block_model : null, enabled: isRecord(profile) && profile.block_model === true, found_times: declared.found_times_supported === true, allowed: isRecord(profile) && Array.isArray(profile.allowed) ? profile.allowed : [] };
  } catch { return null; }
}
type Query = { form: typeof FORMS[number]; value: string };
function parseLookup(argv: string[]): { directory: string; queries: Query[] } {
  const singles: string[] = [], queries: Query[] = [];
  for (let i = 0; i < argv.length; i += 2) {
    const form = FORMS.find((name) => argv[i] === '--' + name), value = argv[i + 1];
    if (form === undefined) { singles.push(...argv.slice(i, i + 2)); continue; }
    if (!value || value.startsWith('--')) throw new CallFailure('invalid_parameters', `--${form} item ${queries.filter((query) => query.form === form).length + 1} has no value (${value === undefined ? 'nothing follows it' : 'received ' + JSON.stringify(value)})`, USAGE);
    queries.push({ form, value });
  }
  const args = parseCliOptions(singles, OPTIONS, USAGE);
  if (!queries.length) throw new CallFailure('invalid_parameters', 'Missing --method, --methods, --block, or --field', `Use ${USAGE}`);
  return { directory: args.run!, queries };
}
export async function main(argv: string[], io: ContractLookupIo = {}): Promise<number> {
  const out = io.out ?? ((t: string) => { process.stdout.write(t); }), err = io.err ?? ((t: string) => { process.stderr.write(t); });
  try {
    const { directory, queries } = parseLookup(argv);
    const run = resolveRun(directory, resolveCwdRoots(io.cwd), RETRY_SOURCES).directory.canonical;
    const methods = queries.some((query) => query.form === 'method' || query.form === 'methods') ? await readMethodSource(run) : null, blocks = queries.some((query) => query.form === 'block') ? await readBlockSource(run) : null;
    let failed = false;
    for (const [i, { form, value }] of queries.entries()) {
      let text: string;
      try { text = form === 'field' ? lookupField(value) : form === 'block' ? lookupBlock(blocks!, value) : form === 'method' ? lookupMethod(methods!, value) : lookupMethods(methods!, value); }
      catch (error) {
        if (queries.length === 1 || !(error instanceof CallFailure)) throw error;
        failed = true;
        text = englishCallError(error) + '\n';
      }
      out(queries.length === 1 ? text : `[${i + 1}/${queries.length} --${form}]\n${text}`);
    }
    return failed ? 1 : 0;
  } catch (error) { err(englishCallError(error) + '\n'); return 1; }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
