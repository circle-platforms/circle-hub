import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { DEFAULT_TIMING, getRetrying, requireBearerToken, type RetryControl } from '../functions/hub-retry.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { fetchRunToDir } from '../functions/fetch-run.ts';
import { generateWorkbookFile } from '../functions/generate-workbook.ts';
import { ExitFailure, SYSEXITS, clientErrorExitCode, type SysExitCode } from '../functions/sysexits.ts';
import { CallFailure, isRecord, parseCliOptions } from '../functions/text.ts';
import { launchOf, ownLaunch } from '../functions/launch.ts';
import { failureOf, failureOfRefusal, kindLine } from '../functions/failure.ts';
import { answerLine } from '../functions/answer.ts';
import { answerStatuses, refusedContent, uncheckedWhole, WORKBOOK_CHECK as WORKBOOK } from '../functions/answer-statuses.ts';
import { readLateFile } from '../functions/late.ts';
import { MERGE_PREFIX, UNJUDGED_FILE } from '../functions/round-position.ts';
import { cutAs, followedBy, inBatches, readBatchRuns } from '../functions/batch-runs.ts';
import { specificationInput } from '../functions/bound-specifications.ts';
import { replaceFile } from '../functions/whole-file.ts';
import { envelopeOf } from '../functions/envelope.ts';
import { hubTools, readStdinLines, refusalWords, startRunKeyed, type CallTool, type ToolAnswer } from './open-compile.ts';
import { failedHandIn, submitPlansDir } from './submit-plans.ts';

const USAGE = "open-merge.ts --hub <MCP地址> --open <open-compile.json> --plans <收拢的自动化用例目录> --model <模型> --out <工作目录> [--batch <批号> [--without <autoid,...>]] [--after-sec <秒>]";
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const SUBMIT_SECONDS = 480;
/**
 * How often a step asks for the answer again that it has waited for in vain. The Hub judges on when its client has gone, takes the hand-ins of a run one after the other, and answers the same plans from the result of the first. The
 * plans of 24 real cases took 60 to 92 seconds on 2026-12-24, so those of a workbook of all cases can take longer than one command may.
 */
const MAX_WAITS = 2;
/** What a client gives one command, less what the tool needs beside the hand-in: a pause before the hand-in takes its time from it. */
const COMMAND_SECONDS = 570;
export const MERGE_STATE_SCHEMA = 'open-merge-state@1';

/** `words`: what the Hub said, for people. */
interface Said { item: string; requirement: string; words: string }
/** `english`: the check and what it found, for the writer of the plan. */
interface Refused extends Said { english: string }
export class MergeRefused extends ExitFailure {
  readonly cases: Refused[];
  readonly refusedPath?: string;
  readonly hubErrors?: unknown[];
  /** The Hub refused the plans or the workbook themselves (refusedContent): it will at every launch. */
  readonly turnedDown: boolean;
  constructor(fact: string, nextAction = '按返回信息修正后重新合并', cases: Refused[] = [], exitCode: SysExitCode = SYSEXITS.EX_DATAERR, refusedPath?: string, hubErrors?: unknown[], answer?: Record<string, unknown> | null) {
    super(exitCode === SYSEXITS.EX_TEMPFAIL ? 'occupied' : 'invalid_parameters', fact, nextAction, { exitCode, ...(answer || hubErrors ? { failure: failureOfRefusal(answer?.errors ?? hubErrors) } : {}) });
    this.cases = cases;
    this.refusedPath = refusedPath;
    this.hubErrors = hubErrors;
    this.turnedDown = refusedContent(answer);
  }
}

/** The Hub took what was handed in, twice, and judged none of the cases against: what it said is in the file (merge-unjudged@1). It is no refusal of any case. */
export class MergeUnjudged extends ExitFailure {
  readonly unjudgedPath: string;
  constructor(fact: string, unjudgedPath: string) {
    super('temporarily_unavailable', fact, `用 pipeline.ts apart --unjudged ${unjudgedPath} 把这一批拆开，再分别合并`, { exitCode: SYSEXITS.EX_UNAVAILABLE });
    this.unjudgedPath = unjudgedPath;
  }
}

export interface Merged { planRun: string; mergeRun: string; workbook: string; xlsx: string; items: number }
export type MergeStep = 'start_plan_run' | 'submit_plan' | 'build_and_upload_workbook' | 'start_merge_run' | 'submit_merge' | 'done';
export interface OpenMergeState { schema: typeof MERGE_STATE_SCHEMA; plan_run: string; recompose_run: string; product: string; build: string; batch?: number; /** When its merge run was opened: the Hub sends its workbook for a day from then on. */ opened_at?: string; /** The cases of the batch that do not run with it. */ without?: readonly string[]; /** The directory of the plans it was begun with: where a case has given one of them up since, it is not gone on with (functions/round-position.ts). */ plans?: string; /** The plan run of this batch alone: the plans of the batch are judged there, and the merge run follows it. */ batch_plan_run?: string; step: MergeStep; /** The plans of this step went to the Hub once already and it gave no judgement of them. */ asked?: true; /** How often this step has waited for the answer to its hand-in in vain (MAX_WAITS). */ waited?: number; plan_submitted?: boolean; client_key?: string; xlsx?: string; workbook?: string; merge_run?: string; items?: number; refused?: string }
export interface OpenMergeOperation { name: string; done: boolean; metadata: Record<string, unknown>; response?: Record<string, unknown>; error?: Record<string, unknown> }
export interface OpenMergeDeps { submitPlans?: typeof submitPlansDir; fetchRun?: typeof fetchRunToDir; generateWorkbook?: typeof generateWorkbookFile; retry?: RetryControl }

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const writeJson = (path: string, value: unknown) => replaceFile(path, JSON.stringify(value, null, 2) + '\n');
const runOf = (answer: ToolAnswer) => isRecord(answer.envelope?.run) && typeof answer.envelope.run.run === 'string' ? answer.envelope.run.run : null;

/**
 * What of an answer is not satisfied. `refused`: the Hub ran a check of the case and the check failed. `unjudged`: the cases none of whose checks failed and some of whose checks came to no verdict; of them
 * nothing is known. On 2026-12-23 a check that broke for every case of a batch was taken for a refusal of all 24, and they left the compile with their finished plans.
 */
export function unsatisfied(envelope: Record<string, unknown>, except: string[] = []): { items: string[]; refused: Refused[]; unjudged: Said[] } {
  const statuses = answerStatuses(envelope), refused: Refused[] = [], unjudged: Said[] = [];
  for (const row of statuses) {
    const open = row.requirements.filter((req) => req.status !== 'satisfied' && !except.includes(req.requirement)), failed = open.filter((req) => req.failed);
    for (const req of failed.length ? failed : open) {
      const said: Said = { item: row.item, requirement: req.requirement, words: [...new Set(req.statements)].slice(0, 3).join('；').slice(0, 900) || `状态 ${req.status ?? '没有得出结论'}` };
      if (req.failed) refused.push({ ...said, english: [req.requirement, [...new Set(req.english)].slice(0, 3).join('; ').slice(0, 900)].filter(Boolean).join(': ') }); else unjudged.push(said);
    }
  }
  return { items: statuses.map((row) => row.item), refused, unjudged };
}
const casesIn = (rows: readonly Said[]): number => new Set(rows.map((row) => row.item)).size;
const errorWords = (error: Record<string, unknown>): string => `${String(error.message ?? error.code)}${error.path ? `（位置 ${String(error.path)}）` : ''}${error.fix ? `；下一步：${String(error.fix)}` : ''}`;

/**
 * W08 R[1]: a wholly refused submission still names the item and requirement of
 * a non-verbatim quotation even though it has no accepted partitions. The recorded
 * compile story refusal of 2026-12-21 also contained missing_input for workbook_verified
 * on the other items (the workbook is not supplied at the plan stage).
 * Only this observed, wholly named combination can identify cases to exclude.
 * Anything else remains a whole refusal; in particular, no other protocol errors,
 * ambiguous item identities or workbook failures can be treated as a named case.
 */
function namedPlanQuoteRefusals(errors: readonly unknown[]): MergeRefused['cases'] {
  const cases: MergeRefused['cases'] = [];
  for (const error of errors) {
    if (!isRecord(error) || typeof error.item !== 'string' || !error.item.trim() || typeof error.path !== 'string' ||
        typeof error.message !== 'string' || !error.message.trim()) return [];
    if (error.code === 'missing_input' && error.requirement === WORKBOOK && /^\/items\/\d+$/.test(error.path)) continue;
    if (error.code !== 'QUOTE_MISMATCH' || error.requirement !== 'plan' ||
        !/^\/items\/\d+\/slots\/plan\/\d+\/quotes\/\d+\/text$/.test(error.path)) return [];
    const told = isRecord(error.english) && typeof error.english.message === 'string' ? `${error.path}: ${error.english.message}` : `${error.code} at ${error.path}`;
    cases.push({ item: error.item, requirement: error.requirement, words: errorWords(error), english: `${error.requirement}: ${told}` });
  }
  return cases;
}

/**
 * The rejected envelope is still a refusal of the entire submission. The named
 * cases only tell the caller which drafts to leave out before opening and checking
 * a successor run; no other item's plan has been accepted by this receipt.
 */
export function envelopeRefusal(text: string, what: string, planStage = false): Record<string, unknown> {
  const envelope = envelopeOf(text);
  if (!envelope) throw new MergeRefused(`${what}没有交上去：${text.trim().slice(0, 600) || '没有输出'}`);
  if (envelope.acceptance !== 'accepted') {
    const errors = Array.isArray(envelope.errors) ? envelope.errors : undefined;
    const cases = planStage && envelope.acceptance === 'not_accepted' && envelope.call_result === 'error' && errors
      ? namedPlanQuoteRefusals(errors) : [];
    const detail = (errors ?? []).filter(isRecord).map(errorWords).slice(0, 6).join('；另：');
    throw new MergeRefused(`${what}整份没有被 Hub 受理：${detail || '没有说明'}`, undefined, cases, SYSEXITS.EX_DATAERR, undefined, errors, envelope);
  }
  return envelope;
}

/** `said`: the Hub took the hand-in for one it could not check at all, in these words. None of its cases was judged, and the answer names none. */
interface Judged { items: string[]; refused: Refused[]; unjudged: Said[]; said?: string }
function judgedOf(text: string, what: string, planStage: boolean): Judged {
  const envelope = envelopeOf(text);
  if (uncheckedWhole(envelope)) return { items: [], refused: [], unjudged: [], said: [...new Set((envelope!.errors as unknown[]).filter(isRecord).map(errorWords))].slice(0, 3).join('；').slice(0, 900) };
  return unsatisfied(envelopeRefusal(text, what, planStage), planStage ? [WORKBOOK] : []);
}

export function inputOf(sources: Array<Record<string, unknown>>, slot: string): Record<string, string> {
  const source = sources.find((row) => row.slot === slot);
  if (!source) throw new MergeRefused(`脚本编写运行没有输入槽 ${slot}，开不了脚本合并运行`, '重新下载这个运行检查');
  if (typeof source.external === 'string' && source.external) return { external: slot === 'subject' ? source.external.replace(/@[0-9a-f]{64}$/, '') : source.external };
  if (typeof source.reference === 'string' && source.reference) return { reference: source.reference };
  throw new MergeRefused(`脚本编写运行的输入槽 ${slot} 没有外部名字也没有引用`);
}

/** What the Hub exports of a run; null where that cannot be read as JSON. A Hub that does not answer says nothing of the run, and the step is taken again later: its failure is thrown as it is. */
async function exportedOf(url: string, bearer: string, retry?: RetryControl): Promise<unknown> {
  try { return JSON.parse(new TextDecoder('utf-8').decode(await getRetrying(url, bearer, retry))); }
  catch (error) { if (error instanceof ExitFailure || error instanceof CallFailure && error.category === 'temporarily_unavailable') throw error; return null; }
}
/** The record of a run as the Hub holds it (its sources and frozen parameters), without its result. */
export async function runRecord(origin: string, bearer: string, run: string, retry?: RetryControl): Promise<Record<string, unknown>> {
  const exported = await exportedOf(`${origin}/run-export/${run}/run`, bearer, retry);
  if (!isRecord(exported) || exported.schema !== 'run-export@1' || !isRecord(exported.run) || exported.run.run !== run) throw new MergeRefused(`读不到脚本编写运行 ${run} 的记录`, '重新下载这个运行检查');
  return exported.run;
}

/** Whether a run follows this one already (a merge run follows the plan run it merged). */
async function followed(origin: string, bearer: string, run: string, retry?: RetryControl): Promise<boolean> {
  const listed = await exportedOf(`${origin}/run-export/${run}/successors`, bearer, retry);
  if (!isRecord(listed) || listed.schema !== 'run-successors@1' || listed.run !== run || !Array.isArray(listed.successors)) throw new MergeRefused(`读不到脚本编写运行 ${run} 有没有后继运行`, '稍后重试脚本合并');
  return listed.successors.length > 0;
}

/** How long before its deadline a plan run is still handed plans: a hand-in is waited for up to SUBMIT_SECONDS, and the Hub gives a run that passed its deadline a result of its own. */
const DEADLINE_MARGIN_MS = 3_600_000;
/** Whether the plan run a batch was given with its recomposition run can judge the batch's plans: nothing follows it, and it is well before its deadline (it was opened when the first case of the batch was handed in, which can be a day before the merge). `booking`: the one that the round has been given since it began, which the run has to come after. */
async function takesPlans(origin: string, bearer: string, run: string, booking: string | undefined, retry?: RetryControl): Promise<boolean> {
  if (await followed(origin, bearer, run, retry)) return false;
  const record = await runRecord(origin, bearer, run, retry), due = Date.parse(String(record.submission_due ?? ''));
  return (booking === undefined || record.predecessor === booking) && Number.isFinite(due) && due - Date.now() > DEADLINE_MARGIN_MS;
}

async function readMergeState(out: string, planRun: string): Promise<OpenMergeState | null> {
  const statePath = join(out, 'merge-state.json');
  if (existsSync(statePath)) {
    let raw: unknown;
    try { raw = JSON.parse(await readFile(statePath, 'utf8')); }
    catch { throw new MergeRefused(`--out ${out} 的 merge-state.json 不是合法 JSON`, '另给一个新的输出目录重试', [], SYSEXITS.EX_TEMPFAIL); }
    if (!isRecord(raw) || raw.schema !== MERGE_STATE_SCHEMA || typeof raw.plan_run !== 'string' || typeof raw.step !== 'string') throw new MergeRefused(`--out ${out} 的 merge-state.json 结构无效`, '另给一个新的输出目录重试', [], SYSEXITS.EX_TEMPFAIL);
    if (raw.plan_run !== planRun) throw new MergeRefused(`--out ${out} 已有另一个脚本编写运行 ${raw.plan_run} 的合并状态，不覆盖`, '另给一个新的输出目录重试', [], SYSEXITS.EX_TEMPFAIL);
    return raw as unknown as OpenMergeState;
  }
  if ((await readdir(out).catch(() => [] as string[])).length) throw new MergeRefused(`--out ${out} 已经存在且不是可恢复的合并目录，不覆盖`, '另给一个新的输出目录重试', [], SYSEXITS.EX_TEMPFAIL);
  return null;
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []);
/**
 * `cut`: the number the Hub knows the batch by, which is another one for a part of a batch that was taken apart; `without`: the cases of that batch that are not in the part (functions/batch-runs.ts), and those
 * that `left` names: a batch that goes to the devices while others are still written goes without its cases that have stopped or passed before.
 */
function batchCasesOf(open: Record<string, unknown>, batch: number | undefined, left: readonly string[]): { batch?: number; cut?: number; cases?: string[]; without?: string[] } {
  const batches = Array.isArray(open.batches) ? open.batches.filter(isRecord) : [], numbers = batches.map((b) => String(b.batch)).join('、');
  if (batch === undefined) {
    if (inBatches(open)) throw new MergeRefused(`本次编译分批，这一轮的批号是 ${numbers}，请用 --batch 指定当前批次`);
    return {};
  }
  if (!Number.isInteger(batch) || batch < 1) throw new MergeRefused('--batch 必须是从 1 开始的整数批号', '请传合法 --batch 后重试', [], SYSEXITS.EX_USAGE);
  if (!batches.length) return { batch, cut: batch };
  const found = batches.find((b) => b.batch === batch);
  if (!found || !Array.isArray(found.cases) || !found.cases.every((v) => typeof v === 'string')) throw new MergeRefused(`--batch ${batch} 不在这一轮的批号里（${numbers}）`, '请传这些批号之一');
  const cases = found.cases as string[], strange = left.filter((one) => !cases.includes(one));
  if (strange.length || left.length >= cases.length) throw new MergeRefused(strange.length ? `--without 里的 ${strange.join('、')} 不在第 ${batch} 批里` : `--without 写了第 ${batch} 批的全部用例，没有可合并的`, '只写这一批里不执行的用例', [], SYSEXITS.EX_USAGE);
  return { batch, cut: cutAs(found), cases: cases.filter((one) => !left.includes(one)), without: [...strings(found.without), ...left] };
}

export async function openMergeStep(
  call: CallTool,
  options: { hub: string; origin: string; open: Record<string, unknown>; openFile: string; plans: string; model: string; out: string; token: string; batch?: number; /** The cases of the batch that do not run with it. */ without?: readonly string[]; /** The seconds the command has waited before this step. */ after?: number },
  deps: OpenMergeDeps = {},
): Promise<OpenMergeOperation> {
  const { open } = options;
  const planRun = String(open.plan_run ?? ''), recomposeRun = String(open.recompose_run ?? '');
  if (!RUN_ID.test(planRun) || !RUN_ID.test(recomposeRun) || typeof open.product !== 'string' || typeof open.build !== 'string') {
    throw new MergeRefused('--open 不是 open-compile.ts 写的文件（缺 plan_run、recompose_run、product 或 build）');
  }
  const resolvedBatch = batchCasesOf(open, options.batch, options.without ?? []);
  // From its second batch on a compile has a recomposition run for each batch (functions/batch-runs.ts): the plans of the batch are judged against that one.
  const own = resolvedBatch.cut === undefined ? undefined : readBatchRuns(resolve(options.openFile)).get(resolvedBatch.cut);
  const batchRecomposeRun = own?.recompose_run ?? recomposeRun;
  const opName = `operations/merge/${planRun}`, statePath = join(options.out, 'merge-state.json'), recordPath = join(options.out, 'open-merge.json'), refusedPath = join(options.out, 'refused.json'), unjudgedPath = join(options.out, UNJUDGED_FILE);
  const timeoutSec = Math.min(SUBMIT_SECONDS, COMMAND_SECONDS - (options.after ?? 0));
  const saveOp = async (next: OpenMergeState, step: MergeStep, next_step: MergeStep, extra: Record<string, unknown> = {}): Promise<OpenMergeOperation> => {
    await writeJson(statePath, next);
    return { name: opName, done: false, metadata: { schema: 'open-merge-operation@1', plan_run: planRun, step, next_step, ...extra, poll_interval_seconds: 0 } };
  };

  if (existsSync(recordPath)) {
    let existing: unknown;
    try { existing = JSON.parse(await readFile(recordPath, 'utf8')); }
    catch { throw new MergeRefused(`--out ${options.out} 里的 open-merge.json 损坏`, '另给一个新的输出目录重试', [], SYSEXITS.EX_TEMPFAIL); }
    if (!isRecord(existing) || existing.schema !== 'open-merge@1' || existing.plan_run !== planRun) throw new MergeRefused(`--out ${options.out} 属于另一个脚本编写运行，不覆盖`, '另给一个新的输出目录重试', [], SYSEXITS.EX_TEMPFAIL);
    return { name: opName, done: true, metadata: { schema: 'open-merge-operation@1', plan_run: planRun, merge_run: existing.merge_run, step: 'done', resumed: true }, response: existing };
  }

  let state = await readMergeState(options.out, planRun);
  if (existsSync(refusedPath) && state?.refused) {
    let refusedDoc: unknown = null;
    try { refusedDoc = JSON.parse(await readFile(refusedPath, 'utf8')); } catch { refusedDoc = null; }
    const cases = isRecord(refusedDoc) && Array.isArray(refusedDoc.cases) ? refusedDoc.cases as Refused[] : [];
    throw new MergeRefused(`脚本合并运行 ${state.merge_run ?? ''} 之前已被 Hub 拒绝，记录在 ${refusedPath}`, `用 ${refusedPath} 重开编写（reopen）后再试`, cases, SYSEXITS.EX_DATAERR, refusedPath);
  }

  if (existsSync(unjudgedPath)) throw new MergeUnjudged('这次脚本合并没有得到检查结论，Hub 的答复已经记下', unjudgedPath);

  const submitPlans = deps.submitPlans ?? submitPlansDir;
  const fetchRun = deps.fetchRun ?? fetchRunToDir;
  const generateWorkbook = deps.generateWorkbook ?? generateWorkbookFile;

  const started = { schema: MERGE_STATE_SCHEMA, plan_run: planRun, recompose_run: batchRecomposeRun, product: open.product, build: open.build, ...(resolvedBatch.batch ? { batch: resolvedBatch.batch } : {}), ...(options.without?.length ? { without: options.without } : {}), plans: options.plans } as const;
  // A batch of a compile is judged in a plan run of its own. One run for the plans of every batch does not serve: its result grows with the whole
  // mind map (69 MB for 151 cases on 2026-12-13, more than a tool reads), and once the merge run of the first batch follows it the Hub takes no
  // plans for it again, so the second batch could not be merged. The run the compile was opened with stays what the plans were written against.
  // So are the plans of a round whose booking is another than the one its plan run was opened under: no run that comes after that plan run can go to the devices any more.
  // And so are the plans of a workbook that is merged anew after its merge run had waited too long to be sent: that one follows the plan run.
  const follows = followedBy(open), before = state !== null || resolvedBatch.batch !== undefined || follows !== planRun ? [] : (await readdir(dirname(options.out)).catch(() => [] as string[])).filter((name) => name.startsWith(MERGE_PREFIX) && name !== basename(options.out));
  if (!state && (resolvedBatch.batch !== undefined || follows !== planRun || before.length > 0 && await followed(options.origin, options.token, planRun, deps.retry))) {
    // The plan run the batch was given with its recomposition run judges its plans the first time: it follows this plan run,
    // nothing follows it yet and it is before its deadline. After a merge run follows it the Hub takes no plans for it, and a
    // later round opens a new one below. A batch with no runs of its own (the first batch, and a folder whose cases were all
    // handed in to the compile's recomposition run) is judged against the compile's recomposition run, as it always was.
    // It has every case of the batch as the Hub cut it, so a part of that batch gets a run of its own.
    if (own !== undefined && own.plan_run === planRun && !resolvedBatch.without?.length && await takesPlans(options.origin, options.token, own.late_run, follows === planRun ? undefined : follows, deps.retry)) {
      await mkdir(options.out, { recursive: true, mode: 0o700 });
      return saveOp({ ...started, batch_plan_run: own.late_run, step: 'submit_plan' }, 'start_plan_run', 'submit_plan', { batch_plan_run: own.late_run });
    }
    const frozen = await runRecord(options.origin, options.token, planRun, deps.retry);
    const sources = Array.isArray(frozen.sources) ? frozen.sources.filter(isRecord) : [];
    const record = sources.find((row) => row.slot === 'recomposition_run'), result = sources.find((row) => row.slot === 'recomposition_result' && row.reference !== undefined);
    const parameters = isRecord(frozen.parameters) ? frozen.parameters : {}, exclude = [...new Set([...strings(parameters.exclude), ...(resolvedBatch.without ?? [])])];
    // knowledge_of: every later run of a compile reads the knowledge its plan run locked (K01 R[6]).
    const begun = await call('start_run', {
      pack: 'case-compile', product: open.product, build: open.build, predecessor: follows, knowledge_of: planRun,
      parameters: { ...parameters, ...(resolvedBatch.cut === undefined ? {} : { batch: resolvedBatch.cut }), ...(exclude.length ? { exclude } : {}) },
      inputs: {
        subject: inputOf(sources, 'subject'), contract: inputOf(sources, 'contract'), inventory: inputOf(sources, 'inventory'), profile: inputOf(sources, 'profile'),
        ...(own !== undefined
          ? { recomposition_run: { reference: own.recompose_record }, recomposition_result: { run: own.recompose_run } }
          : typeof record?.reference === 'string' ? { recomposition_run: { reference: record.reference }, recomposition_result: typeof result?.reference === 'string' ? { reference: result.reference } : { run: recomposeRun } } : {}),
        ...specificationInput(frozen),
      },
    });
    const batchPlanRun = runOf(begun);
    if (begun.failed || !batchPlanRun) throw new MergeRefused(`${resolvedBatch.batch === undefined ? '' : `第 ${resolvedBatch.batch} 份的`}脚本编写运行开不起来：${refusalWords(begun)}`, undefined, [], SYSEXITS.EX_DATAERR, undefined, undefined, begun.envelope);
    await mkdir(options.out, { recursive: true, mode: 0o700 });
    return saveOp({ ...started, batch_plan_run: batchPlanRun, step: 'submit_plan' }, 'start_plan_run', 'submit_plan', { batch_plan_run: batchPlanRun });
  }
  /** The run that judges the plans of this merge: the batch's own plan run, or the compile's plan run when the compile is one batch. */
  const judged = state?.batch_plan_run ?? planRun;
  /**
   * The Hub judged against no case of the hand-in and gave no judgement of some, or of any. A Hub that is short of time or room for a moment judges the same plans later, so they go in once more
   * first: the caller waits and calls this step again. When that came to nothing either, what the Hub said is kept, and the caller takes the batch apart.
   */
  const notJudged = async (at: OpenMergeState, run: string, handedIn: number, answer: Judged): Promise<OpenMergeOperation> => {
    const step = at.step, words = answer.said ?? [...new Set(answer.unjudged.map((row) => row.words))].slice(0, 3).join('；').slice(0, 900), count = answer.said === undefined ? casesIn(answer.unjudged) : handedIn;
    await mkdir(options.out, { recursive: true, mode: 0o700 });
    if (!at.asked) return saveOp({ ...at, asked: true }, step, step, { unjudged: count, said: words });
    await writeJson(unjudgedPath, { schema: 'merge-unjudged@1', plan_run: planRun, run, ...(resolvedBatch.batch === undefined ? {} : { batch: resolvedBatch.batch }), cases: answer.unjudged, said: words });
    throw new MergeUnjudged(`${count} 条自动化用例交给 Hub 检查了两次，都没有得到结论：${words}`, unjudgedPath);
  };
  const settledStep = ({ asked: _once, waited: _times, ...at }: OpenMergeState): OpenMergeState => at;
  /** Hands the plans in. An operation in the place of the answer: it is not here yet, and the same step asks for it again. */
  const handIn = async (at: OpenMergeState, run: string): Promise<Awaited<ReturnType<typeof submitPlans>> | OpenMergeOperation> => {
    try { return await submitPlans({ hub: options.hub, bearer: options.token, run, model: options.model, plans: options.plans, timeoutSec }, deps.retry); }
    catch (error) {
      const waited = (at.waited ?? 0) + 1;
      if (!(error instanceof Error) || !(error.cause instanceof Error) || error.cause.name !== 'TimeoutError' || waited > MAX_WAITS) throw error;
      await mkdir(options.out, { recursive: true, mode: 0o700 });
      return saveOp({ ...at, waited }, at.step, at.step, { still_judging: true });
    }
  };

  if (!state || state.step === 'submit_plan') {
    // The directory holds the plans of every batch of the round. A case that waits for a judgement has left the round and its run has it still, so a batch is told by its own cases.
    const held = (await readdir(options.plans)).filter((name) => name.endsWith('.json')).length, needed = resolvedBatch.cases?.filter((one) => !state?.without?.includes(one)).length;
    if (needed === undefined ? typeof open.items === 'number' && held !== open.items : held < needed) throw new MergeRefused(`${options.plans} 里有 ${held} 份自动化用例，${needed === undefined ? `这次编译有 ${String(open.items)} 条` : `第 ${resolvedBatch.batch} 批有 ${needed} 条`}，没有提交`, '按缺失条目的编写状态补齐自动化用例并重新收拢后重试');
    const at: OpenMergeState = state ?? { ...started, step: 'submit_plan' };
    const sent = await handIn(at, judged);
    if ('done' in sent) return sent;
    const planned = judgedOf(sent.text, '自动化用例', true);
    if (planned.refused.length) throw new MergeRefused(`Hub 没有判正确的自动化用例有 ${casesIn(planned.refused)} 条，不能合并`, '按返回的 cases 修正自动化用例并重新收拢后重试', planned.refused);
    if (planned.unjudged.length || planned.said !== undefined) return notJudged(at, judged, sent.itemsCount, planned);
    await mkdir(options.out, { recursive: true, mode: 0o700 });
    return saveOp({ ...settledStep(at), step: 'build_and_upload_workbook', plan_submitted: true }, 'submit_plan', 'build_and_upload_workbook');
  }

  if (state.step === 'build_and_upload_workbook') {
    const fetched = join(options.out, 'plan-run'), xlsx = join(options.out, 'case.xlsx');
    await rm(fetched, { recursive: true, force: true });
    await rm(xlsx, { force: true });
    await fetchRun({ origin: options.origin, bearer: options.token, run: judged, out: fetched }, deps.retry);
    await generateWorkbook({ runDir: fetched, resultPath: join(fetched, 'result.json'), submissionPath: join(fetched, 'submission.json'), outPath: xlsx });
    const bytes = await readFile(xlsx), digest = sha256(bytes);
    const uploaded = await call('upload_file', { file_path: bytes.toString('base64'), name: 'case.xlsx', media_type: XLSX, provenance_type: 'declared' });
    const reference = typeof uploaded.envelope?.reference === 'string' ? uploaded.envelope.reference : '';
    if (uploaded.failed || reference !== `src:${digest}`) throw new MergeRefused(`自动化用例 Excel 没有传上去：${uploaded.failed ? refusalWords(uploaded) : `Hub 记下的是 ${reference || '（没有引用）'}，本地生成的是 src:${digest}`}`, undefined, [], SYSEXITS.EX_DATAERR, undefined, undefined, uploaded.envelope);
    // One key per start attempt, saved before the call, so an answer that was lost is recovered inside the Hub's idempotency window instead of starting a second merge run.
    return saveOp({ ...state, xlsx, workbook: reference, client_key: randomUUID(), step: 'start_merge_run' }, 'build_and_upload_workbook', 'start_merge_run', { workbook: reference, xlsx });
  }

  if (state.step === 'start_merge_run') {
    if (state.merge_run) return saveOp({ ...state, step: 'submit_merge' }, 'start_merge_run', 'submit_merge', { merge_run: state.merge_run, workbook: state.workbook, xlsx: state.xlsx, resumed: true });
    const frozen = JSON.parse(await readFile(join(options.out, 'plan-run', 'run.json'), 'utf8')) as Record<string, unknown>;
    const sources = Array.isArray(frozen.sources) ? frozen.sources.filter(isRecord) : [];
    const lateResult = readLateFile(join(options.out, 'plan-run'), judged)?.late.inputs.find((row) => row.slot === 'recomposition_result' && row.run === state.recompose_run && row.reference !== undefined);
    const sourceResult = sources.find((row) => row.slot === 'recomposition_result' && row.reference !== undefined);
    const boundResult = lateResult?.reference ?? sourceResult?.reference;
    const record = sources.find((row) => row.slot === 'recomposition_run');
    if (typeof record?.reference !== 'string') throw new MergeRefused('脚本编写运行没有绑定用例重组运行的记录，开不了脚本合并运行');
    if (!state.workbook) throw new MergeRefused('合并状态缺少已上传的工作簿引用');
    const started = await startRunKeyed(call, deps.retry?.timing)({
      pack: 'case-compile', product: state.product, build: state.build, predecessor: judged, knowledge_of: planRun,
      ...(state.client_key ? { client_key: state.client_key } : {}),
      parameters: { ...(isRecord(frozen.parameters) ? frozen.parameters : {}), plan_run: judged },
      inputs: {
        subject: inputOf(sources, 'subject'), contract: inputOf(sources, 'contract'), inventory: inputOf(sources, 'inventory'), profile: inputOf(sources, 'profile'),
        recomposition_run: { reference: record.reference }, recomposition_result: boundResult ? { reference: boundResult } : { run: state.recompose_run }, plan_result: { run: judged }, workbook: { reference: state.workbook }, ...specificationInput(frozen),
      },
    });
    const mergeRun = runOf(started);
    if (started.failed || !mergeRun) throw new MergeRefused(`脚本合并运行开不起来：${refusalWords(started)}`, undefined, [], SYSEXITS.EX_DATAERR, undefined, undefined, started.envelope);
    return saveOp({ ...state, merge_run: mergeRun, opened_at: new Date().toISOString(), step: 'submit_merge' }, 'start_merge_run', 'submit_merge', { merge_run: mergeRun, workbook: state.workbook, xlsx: state.xlsx });
  }

  if (!state.merge_run || !state.workbook || !state.xlsx) throw new MergeRefused('合并状态不完整，缺少 merge_run 或工作簿路径', '另给一个新的输出目录重做脚本合并', [], SYSEXITS.EX_TEMPFAIL);
  const mergeRun = state.merge_run;
  const sent = await handIn(state, mergeRun);
  if ('done' in sent) return sent;
  const merged = judgedOf(sent.text, `脚本合并运行 ${mergeRun} 的自动化用例`, false);
  if (merged.refused.length) {
    const { refused } = merged;
    await writeJson(refusedPath, { schema: 'merge-refused@1', plan_run: planRun, merge_run: mergeRun, cases: refused });
    await writeJson(statePath, { ...state, refused: refusedPath });
    throw new MergeRefused(`脚本合并运行 ${mergeRun} 里 Hub 没有判正确的有 ${casesIn(merged.refused)} 条；脚本编写运行 ${judged} 已被这次脚本合并运行取代，不能再交`, `按 ${refusedPath} 的拒收明细重开编写（reopen）后再试`, refused, SYSEXITS.EX_DATAERR, refusedPath);
  }
  if (merged.unjudged.length || merged.said !== undefined) return notJudged(state, mergeRun, sent.itemsCount, merged);
  const items = merged.items.length;
  const record = { schema: 'open-merge@1', plan_run: planRun, ...(state.batch_plan_run ? { batch: state.batch, batch_plan_run: state.batch_plan_run } : {}), merge_run: mergeRun, workbook: state.workbook, xlsx: state.xlsx, items, ...(state.without?.length ? { without: state.without } : {}), ...(state.plans === undefined ? {} : { plans: state.plans }), ...(state.opened_at === undefined ? {} : { opened_at: state.opened_at }) };
  await writeJson(recordPath, record);
  await writeJson(statePath, { ...settledStep(state), step: 'done', items });
  return { name: opName, done: true, metadata: { schema: 'open-merge-operation@1', plan_run: planRun, merge_run: mergeRun, step: 'done' }, response: record };
}

export async function openMerge(call: CallTool, options: { hub: string; open: Record<string, unknown>; openFile: string; plans: string; model: string; out: string; token: string; batch?: number }, deps: OpenMergeDeps = {}): Promise<Merged> {
  const origin = parseHubOrigin(options.hub);
  while (true) {
    const op = await openMergeStep(call, { ...options, origin }, deps);
    if (op.done && op.response) return { planRun: String(op.response.plan_run), mergeRun: String(op.response.merge_run), workbook: String(op.response.workbook), xlsx: String(op.response.xlsx), items: Number(op.response.items) };
  }
}

export async function main(argv: string[], readStdin: () => Promise<string[]> = readStdinLines, connect: (origin: string, bearer: string) => CallTool = hubTools, deps: OpenMergeDeps = {}): Promise<number> {
  let planRun = '';
  try {
    const args = parseCliOptions(launchOf(argv), { hub: true, open: true, plans: true, model: true, out: true, batch: false, without: false, 'after-sec': false }, USAGE) as Record<string, string>;
    // What a launch hands in that has lost the folder to another would run beside the workbook of that one.
    await ownLaunch();
    const after = Number(args['after-sec'] ?? 0);
    if (!Number.isInteger(after) || after < 0 || after > 300) throw new MergeRefused(`--after-sec 写 0 到 300 的整数秒（看到 ${args['after-sec']!.slice(0, 20)}）`, '改成提交前要等的秒数后重试', [], SYSEXITS.EX_USAGE);
    let batch: number | undefined;
    if (args.batch !== undefined) {
      if (!/^[1-9][0-9]*$/.test(args.batch)) throw new MergeRefused('--batch 必须是从 1 开始的整数批号', '请传合法 --batch 后重试', [], SYSEXITS.EX_USAGE);
      batch = Number(args.batch);
    }
    const without = (args.without ?? '').split(',').map((one) => one.trim()).filter(Boolean);
    if (args.without !== undefined && (batch === undefined || !without.length)) throw new MergeRefused('--without 写这一批里不执行的用例编号，用逗号分开，并和 --batch 一起写', '补上 --batch 和用例编号，或不写 --without', [], SYSEXITS.EX_USAGE);
    if (!existsSync(resolve(args.plans))) throw new MergeRefused(`--plans ${args.plans} 不存在`, '先由流水线收集就绪的自动化用例后重试');
    let open: unknown;
    try { open = JSON.parse(readFileSync(resolve(args.open), 'utf8')); }
    catch { throw new MergeRefused(`--open ${args.open} 读不出 JSON`, '使用 open-compile.ts 写出的文件重试'); }
    if (!isRecord(open)) throw new MergeRefused(`--open ${args.open} 不是 open-compile.ts 写的文件`);
    if (typeof open.plan_run === 'string') planRun = open.plan_run;
    const origin = parseHubOrigin(args.hub), lines = await readStdin();
    const token = await requireBearerToken(async () => lines[0] ?? '');
    // A workflow has no clock of its own: the pause before the same plans go in once more is taken here.
    if (after > 0) { process.stderr.write(`等待：${after} 秒后原样重新提交\n`); await (deps.retry?.timing ?? DEFAULT_TIMING).pause(after * 1000); }
    const op = await openMergeStep(connect(origin, token), { hub: args.hub, origin, open, openFile: args.open, plans: args.plans, model: args.model, out: args.out, token, after, ...(batch !== undefined ? { batch } : {}), ...(without.length ? { without } : {}) }, deps);
    process.stdout.write(await answerLine(op, 'merge') + '\n');
    return SYSEXITS.EX_OK;
  } catch (error) {
    const exitCode = clientErrorExitCode(error), message = formatClientCallError(error), refused = error instanceof MergeRefused ? error : null, unjudged = error instanceof MergeUnjudged ? error.unjudgedPath : undefined;
    process.stderr.write(failedHandIn(error));
    process.stdout.write(kindLine(failureOf(error)));
    if (refused || unjudged !== undefined) {
      const op: OpenMergeOperation = {
        name: `operations/merge/${planRun || 'unknown'}`, done: true,
        metadata: { schema: 'open-merge-operation@1', ...(planRun ? { plan_run: planRun } : {}), ...(refused?.refusedPath ? { refused: refused.refusedPath } : {}) },
        error: { code: exitCode, message, ...(refused?.cases.length ? { cases: refused.cases } : {}), ...(refused?.refusedPath ? { refused: refused.refusedPath } : {}), ...(refused?.hubErrors ? { errors: refused.hubErrors } : {}), ...(refused?.turnedDown ? { turned_down: true } : {}), ...(unjudged === undefined ? {} : { unjudged }) },
      };
      // A refusal lists every requirement of the batch that was not met, with the Hub's words: it can be longer than a client hands back.
      process.stdout.write(await answerLine(op, 'merge') + '\n');
    }
    return exitCode;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
