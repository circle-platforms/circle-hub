// Decision 104: fetch the inputs of generateWorkbookFile for one run from the Hub with the user's own token instead of
// an administrator export: run.json, result.json, submission.json, and bound contract.json, profile.json, inventory.json.
import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord, failCall } from './text.ts';
import { RUN_ID, sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { fetchBytesRetrying, getRetrying, downloadRetryControl, readSubmittedFileBytes, KNOWLEDGE_MAX_BYTES, KNOWLEDGE_TIMEOUT_MS, MAX_BYTES, type RetryControl } from './hub-retry.ts';
import { assertEmptySourceOutput, sourceMaterialNames, type SourceMaterial } from './source-materials.ts';

const SLOTS = ['contract', 'profile', 'inventory'] as const;
/**
 * What the whole export of a run may weigh: its record, its submission and its result in one document. The Hub keeps a result as large as its record
 * limit allows, and a deployment may set that far above the 16 MiB of an ordinary read (the result of 26 cases was 14 MB on 2026-12-13, that of 10
 * heavier ones 7.8 MB), so a result the Hub could store would not be read back. The bound of a whole export is the largest one a read has.
 */
export const RUN_EXPORT_MAX_BYTES = KNOWLEDGE_MAX_BYTES;
/** The whole export of a run (/run-export/<run>): its record, its latest submission and the result of it. */
export const getRunExport = async (origin: string, bearer: string, run: string, retry?: RetryControl): Promise<Uint8Array> =>
  (await fetchBytesRetrying(`${origin}/run-export/${run}`, bearer, RUN_EXPORT_MAX_BYTES, { timeoutMs: KNOWLEDGE_TIMEOUT_MS, ...(retry ?? {}) })).bytes;
/** A file of a downloaded run (run.json, result.json, submission.json): one above the bound of an ordinary file is read up to that of a whole export, anything else as any file a tool is given. */
export async function readRunFileBytes(filePath: string, flag: string): Promise<Buffer> {
  const info = await lstat(filePath).catch(() => null);
  if (info !== null && !info.isSymbolicLink() && info.isFile() && info.size > MAX_BYTES && info.size <= RUN_EXPORT_MAX_BYTES) return readFile(filePath);
  return readSubmittedFileBytes(filePath, flag);
}
export interface RunInputs { run: Record<string, unknown>; result: Record<string, unknown>; submission: Record<string, unknown>; originals: Record<typeof SLOTS[number], Uint8Array>; run_reference?: string; accepted_result_reference?: string | null; materials?: SourceMaterial[] }
export async function fetchRunInputs(origin: string, bearer: string, run: string, retry?: RetryControl): Promise<RunInputs> {
  const raw = await getRunExport(origin, bearer, run, retry);
  let exported: unknown;
  try { exported = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); } catch { failCall('invalid_parameters', 'Hub 返回的测试用例和自动化用例无法读取', '重新获取完整 UTF-8 JSON 导出并检查协议后重试'); }
  if (!isRecord(exported) || exported.schema !== 'run-export@1' || !isRecord(exported.run) || !isRecord(exported.result) || !isRecord(exported.submission)) failCall('invalid_parameters', 'Hub 返回的测试用例和自动化用例不完整', '重新获取完整 run-export@1 导出并检查所需字段后重试');
  if (exported.run.run !== run || exported.result.run !== run || exported.submission.run !== run) failCall('invalid_parameters', 'Hub 返回的测试用例、自动化用例或检查结果不属于本次脚本编写，文件尚未保存', '检查指定运行与导出身份后重新下载');
  const sources = Array.isArray(exported.run.sources) ? exported.run.sources : [];
  const bindings = sources.filter(isRecord);
  const names = sourceMaterialNames(bindings);
  const originals = {} as RunInputs['originals'];
  const materials: SourceMaterial[] = [];
  for (const slot of SLOTS) {
    const bound = sources.filter((value) => isRecord(value) && value.slot === slot);
    const match = bound.length === 1 && isRecord(bound[0]) ? /^src:([0-9a-f]{64})$/.exec(String(bound[0].reference)) : null;
    if (!match) failCall('invalid_parameters', `来源槽 ${slot} 没有唯一绑定原件`, '检查当前运行的来源绑定，补齐该槽唯一的 src 引用后重试');
    const bytes = await getRetrying(`${origin}/run-export/${run}/sources/${match[1]}`, bearer, retry);
    if (sha256(bytes) !== match[1]) failCall('invalid_parameters', `来源槽 ${slot} 的字节与脚本编写时的原件不一致，文件尚未保存`, '恢复与运行绑定摘要一致的原件后重新下载');
    originals[slot] = bytes;
    const source = bound[0] as Record<string, unknown>;
    materials.push({ slot, role: typeof source.role === 'string' ? source.role : null, reference: String(source.reference), label: typeof source.label === 'string' ? source.label : null, media_type: typeof source.media_type === 'string' ? source.media_type : null, file: names[bindings.indexOf(source)], sha256: match[1] });
  }
  const run_reference = typeof exported.run_reference === 'string' && exported.run_reference ? exported.run_reference : undefined;
  const accepted_result_reference = typeof exported.accepted_result_reference === 'string' && exported.accepted_result_reference ? exported.accepted_result_reference : exported.accepted_result_reference === null ? null : undefined;
  return { materials, run: exported.run, result: exported.result, submission: exported.submission, originals, ...(run_reference !== undefined ? { run_reference } : {}), ...(accepted_result_reference !== undefined ? { accepted_result_reference } : {}) };
}
/**
 * A run's inputs as one JSON value that reads back as they were: the three originals are bytes, so they are written as base64. A tool that reads many runs (the final
 * step of a compile cut into scopes, assemble-scopes.ts) keeps what it read of each, so that a call that ended before it was done does not read them again.
 */
export const packRunInputs = (inputs: RunInputs): unknown => ({ ...inputs, originals: Object.fromEntries(SLOTS.map((slot) => [slot, Buffer.from(inputs.originals[slot]).toString('base64')])) });
/** The inputs a packRunInputs value stands for, or null when the value is not one (a file that was cut short, or written by something else). */
export function unpackRunInputs(value: unknown): RunInputs | null {
  if (!isRecord(value) || !isRecord(value.run) || !isRecord(value.result) || !isRecord(value.submission) || !isRecord(value.originals)) return null;
  const originals = {} as RunInputs['originals'];
  for (const slot of SLOTS) {
    const text = value.originals[slot];
    if (typeof text !== 'string') return null;
    originals[slot] = Buffer.from(text, 'base64');
  }
  return { ...(value as unknown as RunInputs), originals };
}
export async function fetchRunToDir(
  input: { origin: string; bearer: string; run: string; out: string },
  retry?: RetryControl,
): Promise<{ run: string; run_reference?: string; accepted_result_reference?: string | null; files: Record<string, string> }> {
  if (!RUN_ID.test(input.run)) failCall('invalid_parameters', 'run 不是声明格式的运行编号', '请使用本次用例重组或脚本编写的编号后重试');
  await assertEmptySourceOutput(input.out);
  // Every original is fetched and checked before anything is written, and a failed write removes what this call wrote, so
  // a failure never leaves part of the inputs behind.
  const fetched = await fetchRunInputs(input.origin, input.bearer, input.run, downloadRetryControl(input.out, retry));
  const hasRefs = fetched.run_reference !== undefined || fetched.accepted_result_reference !== undefined;
  const refDoc = hasRefs ? { schema: 'run-references@1', run: input.run, ...(fetched.run_reference !== undefined ? { run_reference: fetched.run_reference } : {}), ...(fetched.accepted_result_reference !== undefined ? { accepted_result_reference: fetched.accepted_result_reference } : {}) } : null;
  const outputs: Array<{ name: string; bytes: Uint8Array }> = [
    { name: 'run.json', bytes: Buffer.from(JSON.stringify(fetched.run)) },
    { name: 'result.json', bytes: Buffer.from(JSON.stringify(fetched.result)) },
    { name: 'submission.json', bytes: Buffer.from(JSON.stringify(fetched.submission)) },
    ...new Map((fetched.materials ?? []).map(material => [material.file!, { name: material.file!, bytes: fetched.originals[material.slot as typeof SLOTS[number]] }])).values(),
    { name: 'sources.json', bytes: Buffer.from(JSON.stringify(fetched.materials, null, 2) + '\n') },
    ...(refDoc ? [{ name: 'references.json', bytes: Buffer.from(JSON.stringify(refDoc, null, 2) + '\n') }] : []),
  ];
  await mkdir(input.out, { recursive: true, mode: 0o700 });

  const taken: string[] = [];
  for (const { name } of outputs) if (await lstat(join(input.out, name)).then(() => true, () => false)) taken.push(name);
  if (taken.length) failCall('occupied', '输出目录在下载期间出现了已有文件', '另选新的空目录重新下载，不覆盖已有资料', { path: input.out, legal_form: '--out <新的空目录>' });
  await mkdir(join(input.out, 'sources'), { mode: 0o700 });
  const files: Record<string, string> = {}; const written: string[] = [];
  try {
    for (const { name, bytes } of outputs) { const path = join(input.out, name); await writeFile(path, bytes, { flag: 'wx', mode: 0o600 }); written.push(path); files[name] = sha256(bytes); }
  } catch (error) { await Promise.all(written.map((path) => rm(path, { force: true }))); throw error; }
  return { run: input.run, ...(fetched.run_reference !== undefined ? { run_reference: fetched.run_reference } : {}), ...(fetched.accepted_result_reference !== undefined ? { accepted_result_reference: fetched.accepted_result_reference } : {}), files };
}
