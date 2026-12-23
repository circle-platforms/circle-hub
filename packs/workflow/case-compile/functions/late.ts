import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalJson } from './canonical-json.ts';
import { CallFailure, inEnglish, isRecord, type BothTexts } from './text.ts';

export const LATE_SCHEMA = 'run-late@1';
export const LATE_FILE = 'late.json';

export interface LateInput { slot: string; run: string; reference?: string; missing?: string }
export interface RunLate {
  schema: typeof LATE_SCHEMA;
  run: string;
  run_reference?: string;
  resolved_at: string;
  late: { inputs: LateInput[]; refresh: string | null };
  items: Array<{ id: string; late: Record<string, unknown> }>;
}

const RUN = /^run_[a-z0-9]+$/;
const SHA256 = /^[0-9a-f]{64}$/;
const RECORD = /^rec:[0-9a-f]{64}$/;

const problem = (message: string, english: string): BothTexts => ({ message, english });
export function readLate(value: unknown, run?: string): RunLate | string {
  const read = lateOf(value, run);
  return 'message' in read ? read.message : read;
}
function lateOf(value: unknown, run?: string): RunLate | BothTexts {
  if (!isRecord(value)) return problem('顶层不是 JSON 对象', 'its top level is not a JSON object');
  if (value.schema !== LATE_SCHEMA) return problem(`schema 是 ${JSON.stringify(value.schema) ?? '没有'}，应是 ${LATE_SCHEMA}`, `its schema is ${JSON.stringify(value.schema) ?? 'missing'} and has to be ${LATE_SCHEMA}`);
  if (typeof value.run !== 'string' || !RUN.test(value.run)) return problem('run 不是运行编号', 'run is not a run id');
  if (run !== undefined && value.run !== run) return problem(`它是运行 ${value.run} 的，不是运行 ${run} 的`, `it belongs to run ${value.run}, not to run ${run}`);
  if (value.run_reference !== undefined && (typeof value.run_reference !== 'string' || !RECORD.test(value.run_reference))) return problem('run_reference 不是 rec: 引用', 'run_reference is not a rec: reference');
  if (typeof value.resolved_at !== 'string' || !value.resolved_at) return problem('缺 resolved_at', 'resolved_at is missing');
  const late = value.late;
  if (!isRecord(late) || !Array.isArray(late.inputs) || !(late.refresh === null || (typeof late.refresh === 'string' && SHA256.test(late.refresh)))) return problem('late 不是 {inputs, refresh}', 'late is not {inputs, refresh}');
  const inputs: LateInput[] = [];
  for (const [index, row] of late.inputs.entries()) {
    if (!isRecord(row) || typeof row.slot !== 'string' || !row.slot || typeof row.run !== 'string' || !RUN.test(row.run)) return problem(`late.inputs[${index}] 不是 {slot, run}`, `late.inputs[${index}] is not {slot, run}`);
    if (row.reference !== undefined && (typeof row.reference !== 'string' || !RECORD.test(row.reference))) return problem(`late.inputs[${index}].reference 不是不带片段的 rec: 引用`, `late.inputs[${index}].reference is not a rec: reference without a fragment`);
    if (row.missing !== undefined && (typeof row.missing !== 'string' || !/\S/.test(row.missing))) return problem(`late.inputs[${index}].missing 是空的`, `late.inputs[${index}].missing is empty`);
    inputs.push({ slot: row.slot, run: row.run, ...(row.reference !== undefined ? { reference: row.reference as string } : {}), ...(row.missing !== undefined ? { missing: row.missing as string } : {}) });
  }
  if (!Array.isArray(value.items)) return problem('缺 items', 'items is missing');
  const items: RunLate['items'] = [], seen = new Set<string>();
  for (const [index, row] of value.items.entries()) {
    if (!isRecord(row) || typeof row.id !== 'string' || !row.id || !isRecord(row.late)) return problem(`items[${index}] 不是 {id, late}`, `items[${index}] is not {id, late}`);
    if (seen.has(row.id)) return problem(`items 里条目 ${row.id} 出现了两次`, `items has the item ${row.id} twice`);
    seen.add(row.id);
    items.push({ id: row.id, late: row.late });
  }
  return { schema: LATE_SCHEMA, run: value.run, ...(value.run_reference !== undefined ? { run_reference: value.run_reference as string } : {}), resolved_at: value.resolved_at, late: { inputs, refresh: late.refresh as string | null }, items };
}

const FETCH_AGAIN = 'Fetch the late bindings of this run again with refresh-late.ts, which overwrites late.json. Do not edit the file';
export function readLateFile(directory: string, run?: string): RunLate | null {
  let text: string;
  try { text = readFileSync(join(directory, LATE_FILE), 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new CallFailure('invalid_parameters', `运行目录里的 ${LATE_FILE} 不是完整的 JSON`, '用 refresh-late.ts 重新取这个运行的晚绑定结果（它会覆盖写 late.json），不手改这个文件', inEnglish(`${LATE_FILE} in the run directory is not complete JSON`, FETCH_AGAIN)); }
  const read = lateOf(value, run);
  if ('message' in read) throw new CallFailure('invalid_parameters', `运行目录里的 ${LATE_FILE} 不是${run === undefined ? '' : `运行 ${run} 的`} ${LATE_SCHEMA} 答复：${read.message}`, '用 refresh-late.ts 重新取这个运行的晚绑定结果（它会覆盖写 late.json），不手改这个文件', inEnglish(`${LATE_FILE} in the run directory is not the ${LATE_SCHEMA} answer${run === undefined ? '' : ` of run ${run}`}: ${read.english}`, FETCH_AGAIN));
  return read;
}

export function overlayOf(late: RunLate | null | undefined, item: string): Record<string, unknown> | undefined {
  return late?.items.find((row) => row.id === item)?.late;
}

// Downloaded item files are copies of the run's entries. Check the copy before applying any late binding.
export function checkFrozenItem(items: unknown, item: unknown, where: string): void {
  if (!Array.isArray(items) || !items.length) return; // A standalone knowledge download has no case projections.
  const frozen = isRecord(item) && typeof item.id === 'string' && items.find(row => isRecord(row) && row.id === item.id);
  if (!frozen || canonicalJson(frozen) !== canonicalJson(item))
    throw new CallFailure('invalid_parameters', `${where} 对应的条目与 run.json 不一致`, '使用本次运行下载的原始条目');
}

export function withLate<T>(item: T, late: RunLate | null | undefined): T {
  if (!isRecord(item) || typeof item.id !== 'string' || isRecord(item.late)) return item;
  const overlay = overlayOf(late, item.id);
  return overlay === undefined ? item : { ...item, late: overlay } as T;
}

export function recompositionOf(item: unknown, late?: RunLate | null): Record<string, unknown> | undefined {
  if (!isRecord(item)) return undefined;
  const overlay = isRecord(item.late) ? item.late : typeof item.id === 'string' ? overlayOf(late, item.id) : undefined;
  const fields = isRecord(item.fields) ? item.fields : {};
  const value = overlay?.recomposition ?? fields.recomposition;
  return isRecord(value) ? value : undefined;
}

export function recompositionRecordOf(item: unknown, late?: RunLate | null): Record<string, unknown> | undefined {
  const proof = recompositionOf(item, late);
  return proof !== undefined && isRecord(proof.record) ? proof.record : undefined;
}
