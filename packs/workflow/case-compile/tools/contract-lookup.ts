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
const MAX_QUERIES = 8;
const USAGE = `node '<技能目录>/tools/contract-lookup.ts' --run '<运行目录>' 加 --method '<对象>.<方法>'、--methods '<对象>' 或 --block '<块种类>' 之一（--method 或 --methods 可重复，最多 ${MAX_QUERIES} 项）`;
const RETRY_SOURCES = '用 tools/download-run.ts 重新下载本次运行，run.json、sources.json 与 sources/ 留在同一个目录里';
export interface ContractLookupIo { out?: (text: string) => void; err?: (text: string) => void; cwd?: string }
const missing = (e: unknown): e is NodeJS.ErrnoException => e instanceof Error && ((e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ENOTDIR');
const parseJson = (bytes: Uint8Array, what: string): unknown => {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new CallFailure('invalid_parameters', `${what} 不是完整的 UTF-8`, RETRY_SOURCES); }
  try { return JSON.parse(text); } catch (e) { throw e instanceof CallFailure ? e : new CallFailure('invalid_parameters', `${what} 不是完整的 JSON`, RETRY_SOURCES); }
};
async function readRun(directory: string): Promise<{ [key: string]: unknown }> {
  const run = parseJson(await readFile(join(directory, 'run.json')), 'run.json');
  if (!isRecord(run) || typeof run.run !== 'string') throw new CallFailure('invalid_parameters', 'run.json 缺少 run，不是运行导出的原件', RETRY_SOURCES);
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
      documents[slot] = parseJson(await readSourceBytes(directory, slot), `来源 ${slot}`);
      files[slot] = { file: row?.file ?? `${slot}.json`, reference: row?.reference ?? null };
    }
  } catch (e) {
    if (missing(e)) throw new CallFailure('not_found', `下载目录里缺来源文件${e.path === undefined ? '' : `：${e.path}`}，来源清单指向的文件读不到`, RETRY_SOURCES);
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
  if (!isRecord(slots) || !isRecord(slots.schema)) throw new CallFailure('invalid_parameters', 'run.json 里没有冻结的 slots.schema，查不了块种类', RETRY_SOURCES);
  return { schema: slots.schema, schemaSha256: typeof slots.sha256 === 'string' ? slots.sha256 : null, table: BLOCKS as unknown as Record<string, unknown>, example: sampleOf };
}
function once(error: unknown): unknown {
  if (!(error instanceof CallFailure)) return error;
  const fact = error.fact.replace(/^(参数无效|无权限|不存在|已被占用|暂时不可用)：/u, '');
  return fact === error.fact ? error : new CallFailure(error.category, fact, error.next_action, { ...(error.path === undefined ? {} : { path: error.path }), ...(error.legal_form === undefined ? {} : { legal_form: error.legal_form }) });
}
function parseLookup(argv: string[]) {
  const singles: string[] = [];
  const queries: Record<typeof FORMS[number], string[]> = { method: [], methods: [], block: [] };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i], value = argv[i + 1];
    if (flag !== '--method' && flag !== '--methods') {
      singles.push(...argv.slice(i, i + 2));
      continue;
    }
    const items = flag === '--method' ? queries.method : queries.methods;
    if (value === undefined || value.startsWith('--')) throw new CallFailure('invalid_parameters', `${flag} 第 ${items.length + 1} 项缺少值（${value === undefined ? '末尾没有参数' : '收到 ' + JSON.stringify(value)}）`, USAGE);
    items.push(value);
  }
  const args = parseCliOptions(singles, OPTIONS, USAGE);
  if (args.block !== undefined) queries.block.push(args.block);
  const given = FORMS.filter((name) => queries[name].length > 0);
  if (given.length !== 1) throw new CallFailure('invalid_parameters', given.length === 0 ? '缺少 --method、--methods 或 --block，必须写一个' : `--method、--methods 与 --block 只能选一种（收到 ${given.map(name => '--' + name).join('、')}）`, `请按 ${USAGE} 重试`);
  const form = given[0]!, values = queries[form];
  if (values.length > MAX_QUERIES) throw new CallFailure('invalid_parameters', `--${form} 收到 ${values.length} 项，每次允许 1 到 ${MAX_QUERIES} 项`, USAGE);
  return { directory: args.run!, form, values };
}
export async function main(argv: string[], io: ContractLookupIo = {}): Promise<number> {
  const out = io.out ?? ((t: string) => { process.stdout.write(t); }), err = io.err ?? ((t: string) => { process.stderr.write(t); });
  try {
    const { directory, form, values } = parseLookup(argv);
    const run = resolveRun(directory, resolveCwdRoots(io.cwd), RETRY_SOURCES);
    if (form === 'block') {
      out(lookupBlock(await readBlockSource(run.directory.canonical), values[0]!));
      return 0;
    }
    const source = await readMethodSource(run.directory.canonical);
    const lookup = form === 'method' ? lookupMethod : lookupMethods;
    let failed = false;
    for (const [i, value] of values.entries()) {
      let text: string;
      try { text = lookup(source, value); }
      catch (error) {
        if (values.length === 1 || !(error instanceof CallFailure)) throw error;
        failed = true;
        text = formatClientCallError(once(error)) + '\n';
      }
      out(values.length === 1 ? text : `[${i + 1}/${values.length} --${form}]\n${text}`);
    }
    return failed ? 1 : 0;
  } catch (error) { err(formatClientCallError(once(error)) + '\n'); return 1; }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
