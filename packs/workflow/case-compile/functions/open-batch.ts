// Opens the two runs a batch has of its own (functions/batch-runs.ts): its recomposition run, whose scope is the cases of
// the batch, and its plan run, which follows the compile's plan run and is bound to that recomposition run. The pipeline
// calls it before the first case of the batch is handed in; what it opened is kept beside the open-compile file, so a call
// that is repeated, or one that was cut off between the two runs, opens nothing twice. Each start_run carries a client key, so
// a call whose answer was lost before it was kept gets the run it opened when it is sent again, by this tool too (startRunKeyed).
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { refusedContent } from './answer-statuses.ts';
import { RUN_ID } from './generated/skills/run-tools/hub-client/index.ts';
import { type RetryControl } from './hub-retry.ts';
import { casesOfBatch, cutAs, followedBy, inBatches, readOpeningBatchRuns, writeBatchRuns, type BatchRuns } from './batch-runs.ts';
import { subjectOf } from './compile-schedule.ts';
import { specificationInput } from './bound-specifications.ts';
import { SYSEXITS } from './sysexits.ts';
import { ExitFailure } from './sysexits.ts';
import { isRecord } from './text.ts';
import { parseHubOrigin } from './client-cli.ts';
import { hubTools, NotReady, refusalWords, startRunKeyed, type CallTool, type ToolAnswer } from '../tools/open-compile.ts';
import { inputOf, runRecord } from '../tools/open-merge.ts';

const refused = (fact: string, next: string) => new ExitFailure('invalid_parameters', fact, next, { exitCode: SYSEXITS.EX_DATAERR });
const runOf = (answer: ToolAnswer): string | null => (isRecord(answer.envelope?.run) && typeof answer.envelope.run.run === 'string' ? answer.envelope.run.run : null);
/**
 * What a start_run that opened nothing is thrown as. Where every error of the answer is the Hub's code for "ask again later" (it is
 * reading the build, or a source did not answer) the pipeline waits and asks again (EX_UNAVAILABLE); any other answer is a refusal,
 * which asking again does not change, and stops the cases of the batch with the Hub's words (EX_DATAERR). The registered code decides,
 * never the words.
 */
export function notOpened(what: string, answer: ToolAnswer): NotReady {
  const errors = Array.isArray(answer.envelope?.errors) ? answer.envelope.errors.filter(isRecord) : [];
  const later = errors.length > 0 && errors.every((error) => error.code === 'SOURCE_RETRYABLE');
  return new NotReady(`${what}开不起来：${refusalWords(answer)}`, later ? SYSEXITS.EX_UNAVAILABLE : SYSEXITS.EX_DATAERR, refusedContent(answer.envelope) ? 'turned_down' : undefined);
}
/**
 * The arguments of a start_run with the client key they are sent with. An answer that is lost (the call times out, the process is
 * killed) leaves a run the register does not know: the same call sent again with the same key is answered with that run for a day
 * (D05 R[5]). The key is made of the compile, the batch and the arguments themselves, so it names no other compile's run and a call
 * whose arguments differ (the plan run opened again) has another key.
 */
const keyed = (compile: string, batch: number, args: Record<string, unknown>): Record<string, unknown> => ({ ...args, client_key: `case-compile.batch.${createHash('sha256').update(JSON.stringify({ compile, batch, args })).digest('hex')}` });

export async function openBatchRuns(
  call: CallTool,
  input: { origin: string; token: string; open: Record<string, unknown>; openFile: string; batch: number; /** Cases of the batch the plan run leaves out, whose records are handed in too. */ also?: readonly string[] },
  retry?: RetryControl,
): Promise<BatchRuns & { batch: number; opened: boolean }> {
  const { open, batch } = input, planRun = String(open.plan_run ?? ''), compile = String(open.recompose_run ?? '');
  if (!RUN_ID.test(planRun) || !RUN_ID.test(compile) || typeof open.subject !== 'string' || typeof open.product !== 'string' || typeof open.build !== 'string') throw refused('--open 不是 open-compile.ts 写的文件（缺 plan_run、recompose_run、subject、product 或 build）', '传入这次编译的创建运行记录');
  const batches = Array.isArray(open.batches) ? open.batches.filter(isRecord) : [], row = batches.find((one) => cutAs(one) === batch);
  const cases = casesOfBatch(open, batch);
  if (!inBatches(open) || batch < 2 || row === undefined || cases.length === 0) throw refused(`--batch ${batch} 没有自己的运行：这次编译${inBatches(open) ? `这一轮的批号是 ${batches.map((one) => String(one.batch)).join('、')}，第 1 批用创建运行时的两个运行` : '只有一批'}`, '传第 2 批起、这一轮有的批号');
  const known = readOpeningBatchRuns(input.openFile), mine = known.get(batch), start = startRunKeyed(call, retry?.timing);
  if (mine?.late_run !== undefined) return { ...mine, late_run: mine.late_run, batch, opened: false };

  let recomposeRun = mine?.recompose_run, recomposeRecord = mine?.recompose_record;
  if (recomposeRun === undefined || recomposeRecord === undefined) {
    const scope = isRecord(open.scope) && typeof open.scope.words === 'string' && open.scope.words.trim() ? open.scope.words.trim() : '整份脑图';
    const spec = Array.isArray(open.spec) ? open.spec.filter((file): file is string => typeof file === 'string' && file !== '') : [];
    // knowledge_of: the batch is a part of the compile, opened hours after it. Its runs read the knowledge the compile's plan run
    // locked (K01 R[6]), so that a compile reads one tree whatever revisions its version line gets meanwhile (2026-12-16: the batches
    // opened after a revision stood on another tree than the plans that had been written for them).
    const begun = await start(keyed(compile, batch, {
      pack: 'recompose', product: open.product, build: open.build, knowledge_of: planRun, ...(typeof open.version === 'string' && open.version ? { version: open.version } : {}),
      inputs: { subject: subjectOf(open).startsWith('src:') ? { reference: subjectOf(open) } : { external: subjectOf(open) }, ...(spec.length ? { evidence: spec.map((file) => ({ external: file })) } : {}) },
      parameters: { scope: { words: `${scope}（第 ${batch} 批，共 ${String(row.total ?? batches.length)} 批）`, cases: [...new Set([...cases, ...(input.also ?? [])])] } },
    }));
    const run = runOf(begun), record = typeof begun.envelope?.record === 'string' ? begun.envelope.record : null;
    if (begun.failed || run === null || record === null) throw notOpened(`第 ${batch} 份的用例重组运行`, begun);
    recomposeRun = run; recomposeRecord = record;
    known.set(batch, { plan_run: planRun, recompose_run: run, recompose_record: record });
    await writeBatchRuns(input.openFile, known);
  }

  const frozen = await runRecord(input.origin, input.token, planRun, retry);
  const sources = Array.isArray(frozen.sources) ? frozen.sources.filter(isRecord) : [];
  const begun = await start(keyed(compile, batch, {
    pack: 'case-compile', product: open.product, build: open.build, predecessor: followedBy(open), knowledge_of: planRun,
    parameters: { ...(isRecord(frozen.parameters) ? frozen.parameters : {}), batch },
    inputs: {
      subject: inputOf(sources, 'subject'), contract: inputOf(sources, 'contract'), inventory: inputOf(sources, 'inventory'), profile: inputOf(sources, 'profile'),
      recomposition_run: { reference: recomposeRecord }, recomposition_result: { run: recomposeRun }, ...specificationInput(frozen),
    },
  }));
  const lateRun = runOf(begun);
  if (begun.failed || lateRun === null) throw notOpened(`第 ${batch} 份的脚本编写运行`, begun);
  const runs: BatchRuns = { plan_run: planRun, recompose_run: recomposeRun, recompose_record: recomposeRecord, late_run: lateRun };
  known.set(batch, runs);
  await writeBatchRuns(input.openFile, known);
  return { ...runs, batch, opened: true };
}

/**
 * One recomposition run for all cases of the compile, for the run in which they stand in one workbook: no plan run can read the records of several. It is opened as the first one was, on the knowledge that the compile reads
 * (knowledge_of), and the pipeline hands the accepted records of every batch in to it at once.
 */
export async function openForAllCases(call: CallTool, open: Record<string, unknown>, retry?: RetryControl): Promise<Pick<BatchRuns, 'recompose_run' | 'recompose_record'>> {
  const planRun = String(open.plan_run ?? ''), compile = String(open.recompose_run ?? ''), spec = Array.isArray(open.spec) ? open.spec.filter((file): file is string => typeof file === 'string' && file !== '') : [], subject = subjectOf(open);
  if (!RUN_ID.test(planRun) || !RUN_ID.test(compile) || typeof open.subject !== 'string' || typeof open.product !== 'string' || typeof open.build !== 'string') throw refused('--open 不是 open-compile.ts 写的文件（缺 plan_run、recompose_run、subject、product 或 build）', '传入这次编译的创建运行记录');
  const begun = await startRunKeyed(call, retry?.timing)(keyed(compile, 0, {
    pack: 'recompose', product: open.product, build: open.build, knowledge_of: planRun, ...(typeof open.version === 'string' && open.version ? { version: open.version } : {}),
    inputs: { subject: subject.startsWith('src:') ? { reference: subject } : { external: subject }, ...(spec.length ? { evidence: spec.map((file) => ({ external: file })) } : {}) },
    ...(isRecord(open.scope) ? { parameters: { scope: open.scope } } : {}),
  }));
  const run = runOf(begun), record = typeof begun.envelope?.record === 'string' ? begun.envelope.record : null;
  if (begun.failed || run === null || record === null) throw notOpened('全部用例的用例重组运行', begun);
  return { recompose_run: run, recompose_record: record };
}

async function openRecord(path: string): Promise<Record<string, unknown>> {
  let open: unknown;
  try { open = JSON.parse(await readFile(path, 'utf8')); } catch { throw refused(`--open ${path} 读不出 JSON`, '传入这次编译的创建运行记录'); }
  if (!isRecord(open)) throw refused(`--open ${path} 不是 open-compile.ts 写的文件`, '传入这次编译的创建运行记录');
  return open;
}
export const openForAllCasesOf = async (input: { hub: string; bearer: string; openFile: string }): Promise<Awaited<ReturnType<typeof openForAllCases>>> => openForAllCases(hubTools(parseHubOrigin(input.hub), input.bearer), await openRecord(input.openFile));
export async function openBatchRunsToFile(input: { hub: string; bearer: string; openFile: string; batch: number; also?: readonly string[] }, connect: (origin: string, bearer: string) => CallTool = hubTools, retry?: RetryControl): Promise<BatchRuns & { batch: number; opened: boolean }> {
  const origin = parseHubOrigin(input.hub), openFile = resolve(input.openFile), open = await openRecord(input.openFile);
  if (!Number.isInteger(input.batch)) throw refused('--batch 不是整数批号', '传入要创建运行的批号');
  return openBatchRuns(connect(origin, input.bearer), { origin, token: input.bearer, open, openFile, batch: input.batch, ...(input.also?.length ? { also: input.also } : {}) }, retry);
}
