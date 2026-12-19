// The returns of a device verification the compile downloads (device-returns@1) carry the verdict of each row. Model 97 replaced the words
// of those verdicts (no_verdict became inconc, not_run became none), so the format of the downloaded folder is 3 from then on. A folder of
// the format before was written by the previous version of the tool: it is not read and not converted (the Hub still holds the jobs and
// gives their rows in the current words when they are downloaded again), and a tool that is asked to read one says so and what to do.
import { CallFailure, isRecord } from './text.ts';

/** The mark index.json of a downloaded folder carries (download-returns.ts writes it; download-run.ts downloads a folder again when it is not this one). */
export const RETURNS_FORMAT = 3;

/** The verdict words a row of the returns had before model 97 (pass and fail are the same in both vocabularies). */
const RETIRED_ROW_VERDICTS: ReadonlySet<string> = new Set(['no_verdict', 'not_run', 'incomplete']);

/** Whether a row of an index still has the retired words: the key the Hub's rows had, or a verdict only the older vocabulary has. */
const retiredRow = (row: unknown): boolean => isRecord(row) && (Object.hasOwn(row, 'dynamic_terminal') || (typeof row.verdict === 'string' && RETIRED_ROW_VERDICTS.has(row.verdict)));

/**
 * Throws when `index` is the index of a returns folder written before this format: one that says another format, or says none and
 * has rows in the retired words (the tool always says its format, so an index without one is a hand-written file, which is read when
 * its rows are in the current words). Anything else (not an index, the current one) passes.
 */
export function checkReturnsFormat(index: unknown, where: string): void {
  if (!isRecord(index) || index.schema !== 'device-returns@1') return;
  const said = typeof index.format === 'number' ? index.format : null;
  if (said === RETURNS_FORMAT) return;
  if (said === null && !(Array.isArray(index.jobs) && index.jobs.some((job) => isRecord(job) && Array.isArray(job.rows) && job.rows.some(retiredRow)))) return;
  throw new CallFailure(
    'invalid_parameters',
    `${where} 是升级前的包下载的测试执行返还（format ${said ?? '没有写'}，现行是 ${RETURNS_FORMAT}）：里面的判定词已经换了，这版不读它，也不替它换算`,
    '用 download-returns 把这次测试执行的返还重新下载到新的目录（Hub 里的作业和结论没有变，下载时由 Hub 按现行判定词给出），再接着做',
  );
}
