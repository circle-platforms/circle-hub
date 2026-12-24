import { lstat, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { HubReplyError, RUN_ID, sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { fetchBytesRetrying, MAX_BYTES, type RetryControl } from './hub-retry.ts';
import { LATE_FILE, LATE_SCHEMA, overlayOf, readLate, readLateFile, type RunLate } from './late.ts';
import { failCall, isRecord } from './text.ts';
import { writeBriefs } from '../tools/authoring-brief.ts';

export async function fetchLate(origin: string, bearer: string, run: string, retry?: RetryControl): Promise<RunLate | null> {
  let reply: Awaited<ReturnType<typeof fetchBytesRetrying>>;
  try { reply = await fetchBytesRetrying(`${origin}/run-export/${run}/late`, bearer, MAX_BYTES, retry); } catch (error) {
    if (error instanceof HubReplyError && error.status === 404) return null;
    throw error;
  }
  if (reply.digest !== null && sha256(reply.bytes) !== reply.digest) failCall('invalid_parameters', '晚绑定导出的字节与 Hub 给的摘要不符，什么都没有写入', '稍后用同一命令重取；仍不符时请维护者检查 Hub 的晚绑定导出');
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(reply.bytes)); } catch { failCall('invalid_parameters', 'Hub 的晚绑定导出不是完整的 UTF-8 JSON，什么都没有写入', '稍后用同一命令重取；仍不完整时请维护者检查 Hub 的晚绑定导出'); }
  const late = readLate(value, run);
  if (typeof late === 'string') failCall('invalid_parameters', `Hub 的晚绑定导出不是运行 ${run} 的 run-late@1 答复（${late}），什么都没有写入`, '检查 --run 是本次脚本编写的运行号；仍不符时请维护者检查 Hub 的晚绑定导出');
  return late;
}

const lateBytes = (late: RunLate): Buffer => Buffer.from(JSON.stringify(late, null, 2) + '\n');

export async function writeNewLateFile(directory: string, late: RunLate): Promise<void> {
  await writeFile(join(directory, LATE_FILE), lateBytes(late), { flag: 'wx', mode: 0o600 });
}

export async function replaceLateFile(directory: string, late: RunLate): Promise<void> {
  const target = join(directory, LATE_FILE), staged = join(directory, `.${LATE_FILE}.${process.pid}.tmp`);
  try {
    await writeFile(staged, lateBytes(late), { flag: 'wx', mode: 0o600 });
    await rename(staged, target);
  } catch (error) { await rm(staged, { force: true }); throw error; }
}

/**
 * The late file of a run directory after an export is taken in. A compile of more than one batch has a recomposition run for
 * each batch from the second on (functions/batch-runs.ts), and the recomposed cases of such a batch are read from the batch's
 * own plan run: its export is taken into the file of the compile's plan run, which stays that run's file. An export replaces
 * what the file holds of its items, except that it does not take away a case admitted from a recomposition run it is not
 * bound to: the compile's plan run sees the cases of the other batches as not handed in.
 */
export function mergeLate(kept: RunLate | null, run: string, part: RunLate): RunLate {
  const bound = new Set(part.late.inputs.map((row) => row.run)), ofRun = part.run === run;
  const elsewhere = (row: RunLate['items'][number]): boolean => { const proof = row.late.recomposition; return isRecord(proof) && typeof proof.run === 'string' && !bound.has(proof.run); };
  // The run's own export is all the run holds: what the file held before goes, except the cases taken in from the plan run of a batch.
  const before = (kept?.items ?? []).filter((row) => !ofRun || elsewhere(row));
  const otherInputs = (kept?.late.inputs ?? []).filter((row) => !part.late.inputs.some((one) => one.slot === row.slot && one.run === row.run));
  if (ofRun && before.length === 0 && otherInputs.length === 0) return part;
  // A row of the export takes the place of the row the file held, unless that one was admitted elsewhere and the export only says the case is not handed in.
  const held = new Map(before.map((row) => [row.id, row]));
  const taken = part.items.map((row) => { const had = held.get(row.id); return had !== undefined && elsewhere(had) && !isRecord(row.late.recomposition) ? had : row; });
  const listed = new Set(part.items.map((row) => row.id)), placed = new Map(taken.map((row) => [row.id, row]));
  // The run's own export gives the order of its items; an export of a batch leaves the file's order and adds what the file did not hold.
  const items = ofRun ? [...taken, ...before.filter((row) => !listed.has(row.id))] : [...before.map((row) => placed.get(row.id) ?? row), ...taken.filter((row) => !held.has(row.id))];
  const own = ofRun ? part : kept;
  return { schema: LATE_SCHEMA, run, ...(own?.run_reference !== undefined ? { run_reference: own.run_reference } : {}), resolved_at: part.resolved_at, late: { inputs: [...otherInputs, ...part.late.inputs], refresh: own?.late.refresh ?? null }, items };
}

export function lateSummary(late: RunLate, before: RunLate | null): { accepted: string[]; waiting: Array<{ item: string; state: string | null; problem: string | null }>; newly_accepted: string[]; changed: string[] } {
  const accepted: string[] = [], waiting: Array<{ item: string; state: string | null; problem: string | null }> = [], newly: string[] = [], changed: string[] = [];
  for (const row of late.items) {
    const proof = row.late.recomposition, earlier = overlayOf(before, row.id)?.recomposition;
    if (isRecord(proof)) {
      accepted.push(row.id);
      if (!isRecord(earlier)) newly.push(row.id);
      else if (earlier.record_sha256 !== proof.record_sha256) changed.push(row.id);
      continue;
    }
    const waits = isRecord(row.late.recomposition_waiting) ? row.late.recomposition_waiting : null;
    waiting.push({ item: row.id, state: waits && typeof waits.state === 'string' ? waits.state : null, problem: typeof row.late.recomposition_problem === 'string' ? row.late.recomposition_problem : null });
  }
  return { accepted, waiting, newly_accepted: newly, changed };
}

async function indicesForItems(directory: string, targets: ReadonlySet<string>): Promise<string[]> {
  if (!targets.size) return [];
  const names = (await readdir(join(directory, 'items')).catch(() => [] as string[])).filter((v) => /^\d+\.json$/.test(v)).sort();
  const out: string[] = [];
  for (const name of names) {
    try { const v: unknown = JSON.parse(await readFile(join(directory, 'items', name), 'utf8')); if (isRecord(v) && typeof v.id === 'string' && targets.has(v.id)) out.push(name.slice(0, -5)); } catch { }
  }
  return out;
}

export async function refreshLateDir(
  input: { origin: string; bearer: string; run: string; dir: string; /** Another run of the same compile whose late binding holds these items: the plan run of their batch. */ from?: string; items?: readonly string[]; indices?: readonly string[]; brief?: (directory: string, options?: { indices?: readonly string[] }) => Promise<{ briefs: number }> },
  retry?: RetryControl,
): Promise<Record<string, unknown>> {
  if (!RUN_ID.test(input.run)) failCall('invalid_parameters', 'run 不是声明格式的运行编号', '请使用本次脚本编写的运行编号后重试');
  const directory = resolve(input.dir);
  const runFile = await lstat(join(directory, 'run.json')).catch(() => null);
  if (!runFile?.isFile()) failCall('not_found', `${input.dir} 里没有 run.json（不是 download-run.ts 下载的运行目录），什么都没有写入`, '传入 download-run.ts 下载本次脚本编写运行的目录（放 run.json 的目录）');
  let frozen: unknown;
  try { frozen = JSON.parse(await readFile(join(directory, 'run.json'), 'utf8')); } catch { failCall('invalid_parameters', `${input.dir} 里的 run.json 不是完整的 JSON，什么都没有写入`, '用 download-run.ts 把本次脚本编写运行重新下载到一个新目录，再读取该目录'); }
  if (!isRecord(frozen) || frozen.run !== input.run) failCall('invalid_parameters', `${input.dir} 里的 run.json 是运行 ${isRecord(frozen) ? String(frozen.run) : '（不明）'} 的，不是 ${input.run}，什么都没有写入`, '传入 download-run.ts 下载这个脚本编写运行的目录，保持 run 编号一致');
  if (input.from !== undefined && !RUN_ID.test(input.from)) failCall('invalid_parameters', 'from 不是声明格式的运行编号', '请使用这一批的脚本编写运行编号后重试');
  const before = readLateFile(directory, input.run), source = input.from ?? input.run;
  const exported = await fetchLate(input.origin, input.bearer, source, retry);
  if (!exported) {
    return { run: input.run, dir: input.dir, late: false, note: `Hub 说运行 ${source} 没有创建运行后再绑定的输入（晚绑定导出答 404），${LATE_FILE} 不写；条目的重组记录都冻结在 items/<序号>.json` };
  }
  const late = mergeLate(before, input.run, exported);
  await replaceLateFile(directory, late);
  const summary = lateSummary(late, before);
  const changedIndices = summary.changed.length ? await indicesForItems(directory, new Set(summary.changed)) : [];
  for (const idx of changedIndices) await rm(join(directory, 'briefs', `${idx}.md`), { force: true });
  const targetIndices = input.indices?.length
    ? [...new Set(input.indices)]
    : await indicesForItems(directory, new Set(input.items?.length ? input.items : summary.accepted));
  let briefs = 0, note: string | undefined;
  if (targetIndices.length > 0) {
    try { briefs = (await (input.brief ?? writeBriefs)(directory, { indices: targetIndices })).briefs; } catch (error) { note = `编写简报没有写成：${error instanceof Error ? error.message : '原因还没查清'}；${LATE_FILE} 已更新，编写子代理可直接读它和 items/<序号>.json`; }
  }
  return { run: input.run, dir: input.dir, resolved_at: late.resolved_at, inputs: late.late.inputs, accepted: summary.accepted.length, newly_accepted: summary.newly_accepted, ...(summary.changed.length ? { changed: summary.changed, changed_note: '这些用例的重组记录在上次取之后又被受理了一份不同的记录（record_sha256 变了）；已写的简报和自动化用例要按新记录检查' } : {}), waiting: summary.waiting, briefs, ...(note ? { briefs_note: note } : {}) };
}
