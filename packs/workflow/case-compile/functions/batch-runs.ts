// The runs a batch of a compile has of its own (decision 252). A compile of more than one batch used to hand every recomposed
// case in to one recomposition run: each hand-in carries all the cases before it, so a mind map of 156 cases sent 422 MiB to
// deliver 6.5 MB and left a result of 15.7 MB that every later step read whole. From the second batch on, a batch now has a
// recomposition run of its own and a plan run bound to it; the first batch keeps the two runs the compile was opened with.
// They are opened when the first case of the batch is handed in and kept beside the open-compile file, by batch number: the
// Hub cuts the batches before the exclusions (functions/project.ts), so a batch keeps its number and its cases.
import { existsSync, readFileSync } from 'node:fs';
import { CallFailure, isRecord } from './text.ts';
import { replaceFile } from './whole-file.ts';

export interface BatchRuns {
  /** The plan run of the compile when these runs were opened: the batch's plan run follows it, or the booking that the round has now (followedBy). */
  plan_run: string;
  recompose_run: string;
  recompose_record: string;
  /** The batch's plan run, bound to its recomposition run: where the recomposed cases of the batch are read from, and the first run its plans are judged in. */
  late_run: string;
}
/** A batch whose recomposition run is open and whose plan run is not yet: the next call opens the plan run on the same recomposition run. */
export type OpeningBatchRuns = Omit<BatchRuns, 'late_run'> & { late_run?: string };

export const BATCH_RUNS_SCHEMA = 'compile-batch-runs@1';
const RUN = /^run_[a-z0-9]+$/, RECORD = /^rec:[0-9a-f]{64}$/;
export const batchRunsPath = (openFile: string): string => openFile.replace(/\.json$/u, '') + '.batches.json';

/**
 * A batch as an open record lists it. The Hub cuts the batches: `batch`, `total`, `count` and `cases`. Where it gave no judgement of a batch, the pipeline takes that one apart (withParts): each part
 * is listed as a batch of its own, under a number no other batch has, with the number of the batch it is a part of (`of`) and the cases of that batch that are not in it (`without`).
 */
export type BatchRow = Record<string, unknown>;
const listed = (open: Record<string, unknown>): BatchRow[] => (Array.isArray(open.batches) ? open.batches.filter(isRecord) : []);
const names = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []);
/** The number the Hub knows a batch by: its own, or that of the batch it is a part of. */
export const cutAs = (row: BatchRow): number => Number(row.of ?? row.batch);
/** The cases of a batch the Hub cut that are in the run, whatever parts they are in now. */
export const casesOfBatch = (open: Record<string, unknown>, batch: number): string[] => [...new Set(listed(open).filter((row) => cutAs(row) === batch).flatMap((row) => names(row.cases)))];
/**
 * The batches with their parts: the cases for which `partOf` gives a number stand under it, after the batches as the Hub cut them. Rows that hold parts already are cut anew from the whole of their
 * batch, so a part can be taken apart again, and the rows of a later run, which the Hub has cut whole again, get the parts of the runs before.
 */
export function withParts(rows: readonly BatchRow[], partOf: (autoid: string) => number | undefined): BatchRow[] {
  const whole: BatchRow[] = [], parts: BatchRow[] = [];
  for (const [cut, group] of Map.groupBy(rows, cutAs)) {
    const here = [...new Set(group.flatMap((row) => names(row.cases)))], all = [...new Set([...here, ...group.flatMap((row) => names(row.without))])];
    const { of: _part, without: _others, ...first } = group[0]!;
    for (const [batch, cases] of Map.groupBy(here, (autoid) => partOf(autoid) ?? cut)) {
      const without = all.filter((autoid) => !cases.includes(autoid));
      (batch === cut ? whole : parts).push({ ...first, batch, ...(batch === cut ? {} : { of: cut }), cases, count: cases.length, ...(without.length ? { without } : {}) });
    }
  }
  return [...whole, ...parts.sort((a, b) => Number(a.batch) - Number(b.batch))];
}
/**
 * Whether the compile was cut into more than one batch. A later plan run of the compile, opened with exclusions, lists the batches
 * that still hold a case under the numbers they had, so one listed batch can be the third of three: its `total` says so.
 */
export function inBatches(open: Record<string, unknown>): boolean {
  const batches = listed(open);
  return batches.length > 1 || batches.some((row) => (typeof row.total === 'number' && row.total > 1) || (typeof row.batch === 'number' && row.batch > 1));
}

/**
 * The run that the runs of a round are opened after. The Hub sends a workbook to the devices for a run whose predecessors hold them. The plan run of a round comes after the booking it was opened under; where that one is over and the
 * round goes on under another (tools/pipeline.ts, rebook: `plan_booking` is the one before), its runs come after that other one.
 */
export const followedBy = (open: Record<string, unknown>): string => String(typeof open.plan_booking === 'string' ? open.booking : open.plan_run);

/** The compile an open-compile file belongs to, by the recomposition run it was opened with: every later plan run of the compile is opened on that run again. */
function compileOf(openFile: string): string {
  let open: unknown = null;
  try { open = JSON.parse(readFileSync(openFile, 'utf8')); } catch { open = null; }
  if (!isRecord(open) || typeof open.recompose_run !== 'string' || !RUN.test(open.recompose_run)) throw new CallFailure('invalid_parameters', `${openFile} 不是 open-compile.ts 写的文件（缺 recompose_run）`, '--open 写 open-compile.ts 写的文件，不手改');
  return open.recompose_run;
}

export function readOpeningBatchRuns(openFile: string): Map<number, OpeningBatchRuns> {
  const path = batchRunsPath(openFile), out = new Map<number, OpeningBatchRuns>();
  if (!existsSync(path)) return out;
  const broken = (what: string) => new CallFailure('invalid_parameters', `${path} ${what}`, '这个文件由流水线在开各批的运行时写，不手改');
  let value: unknown;
  try { value = JSON.parse(readFileSync(path, 'utf8')); } catch { throw broken('不是完整的 JSON'); }
  if (!isRecord(value) || value.schema !== BATCH_RUNS_SCHEMA || !isRecord(value.batches)) throw broken(`不是 ${BATCH_RUNS_SCHEMA}`);
  // A file another compile left at this place names that compile's runs: none of them is this compile's.
  if (value.compile !== compileOf(openFile)) return out;
  for (const [key, row] of Object.entries(value.batches)) {
    const batch = Number(key);
    if (!Number.isInteger(batch) || batch < 2 || !isRecord(row) || typeof row.plan_run !== 'string' || !RUN.test(row.plan_run) || typeof row.recompose_run !== 'string' || !RUN.test(row.recompose_run) || typeof row.recompose_record !== 'string' || !RECORD.test(row.recompose_record) || (row.late_run !== undefined && (typeof row.late_run !== 'string' || !RUN.test(row.late_run)))) throw broken(`里第 ${key} 批的登记不完整`);
    out.set(batch, { plan_run: row.plan_run, recompose_run: row.recompose_run, recompose_record: row.recompose_record, ...(typeof row.late_run === 'string' ? { late_run: row.late_run } : {}) });
  }
  return out;
}

/** The batches whose two runs are open, by batch number. A compile of one batch, and the first batch of any compile, have none: they use the runs of the open-compile file. */
export function readBatchRuns(openFile: string): Map<number, BatchRuns> {
  const out = new Map<number, BatchRuns>();
  for (const [batch, row] of readOpeningBatchRuns(openFile)) if (row.late_run !== undefined) out.set(batch, { ...row, late_run: row.late_run });
  return out;
}

export async function writeBatchRuns(openFile: string, runs: ReadonlyMap<number, OpeningBatchRuns>): Promise<void> {
  const batches = Object.fromEntries([...runs].sort(([a], [b]) => a - b).map(([batch, row]) => [String(batch), row]));
  await replaceFile(batchRunsPath(openFile), JSON.stringify({ schema: BATCH_RUNS_SCHEMA, compile: compileOf(openFile), batches }, null, 2) + '\n');
}

/** The batch a case is in, as the Hub cut it; null for a compile of one batch and for a case the file does not list. */
export function batchOfCase(open: Record<string, unknown>, autoid: string): number | null {
  if (!inBatches(open)) return null;
  const found = listed(open).find((row) => Array.isArray(row.cases) && row.cases.includes(autoid));
  return found !== undefined && Number.isInteger(found.batch) ? cutAs(found) : null;
}
