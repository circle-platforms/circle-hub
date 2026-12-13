import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { getRetrying, requireBearerToken, type RetryControl } from '../functions/hub-retry.ts';
import { canonicalJson } from '../functions/canonical-json.ts';
import { parseSuccessors } from '../functions/delivery.ts';
import { GENERATOR } from '../functions/generate.ts';
import { isPlanIr, lowerIrPlansForSubmit } from '../functions/plan-ir.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { fetchRunToDir } from '../functions/fetch-run.ts';
import { generateWorkbookFile } from '../functions/generate-workbook.ts';
import { ExitFailure, SYSEXITS, clientErrorExitCode, type SysExitCode } from '../functions/sysexits.ts';
import { isRecord, parseCliOptions } from '../functions/text.ts';
import { readLateFile } from '../functions/late.ts';
import { envelopeOf, hubTools, readStdinLines, refusalWords, type CallTool, type ToolAnswer } from './open-compile.ts';
import { expandPlanFiles, planItems, submitPlansDir } from './submit-plans.ts';

const USAGE = "open-merge.ts --hub <MCP地址> --open <open-compile.json> --plans <收拢的计划目录> --model <模型> --out <工作目录> [--batch <批号>]";
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const SUBMIT_SECONDS = 480;
const WORKBOOK = 'workbook_verified';
export const MERGE_STATE_SCHEMA = 'open-merge-state@1';

export class MergeRefused extends ExitFailure {
  readonly cases: Array<{ item: string; requirement: string; words: string }>;
  readonly refusedPath?: string;
  constructor(fact: string, nextAction = '按返回信息修正后重新合并', cases: Array<{ item: string; requirement: string; words: string }> = [], exitCode: SysExitCode = SYSEXITS.EX_DATAERR, refusedPath?: string) {
    super(exitCode === SYSEXITS.EX_TEMPFAIL ? 'occupied' : 'invalid_parameters', fact, nextAction, { exitCode });
    this.cases = cases;
    this.refusedPath = refusedPath;
  }
}

export interface Merged { planRun: string; mergeRun: string; workbook: string; xlsx: string; items: number }
export type MergeStep = 'submit_plan' | 'build_and_upload_workbook' | 'start_merge_run' | 'submit_merge' | 'done';
export interface OpenMergeState { schema: typeof MERGE_STATE_SCHEMA; plan_run: string; recompose_run: string; product: string; build: string; batch?: number; step: MergeStep; plan_submitted?: boolean; plan_result?: string; client_key?: string; xlsx?: string; workbook?: string; merge_run?: string; items?: number; refused?: string }
export interface OpenMergeOperation { name: string; done: boolean; metadata: Record<string, unknown>; response?: Record<string, unknown>; error?: Record<string, unknown> }
export interface OpenMergeDeps { submitPlans?: typeof submitPlansDir; fetchRun?: typeof fetchRunToDir; generateWorkbook?: typeof generateWorkbookFile; retry?: RetryControl }

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const writeJson = (path: string, value: unknown) => writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
const runOf = (answer: ToolAnswer) => isRecord(answer.envelope?.run) && typeof answer.envelope.run.run === 'string' ? answer.envelope.run.run : null;

export function unsatisfied(envelope: Record<string, unknown>, except: string[] = []): { items: number; rows: Array<{ item: string; requirement: string; words: string }> } {
  const partitions = isRecord(envelope.result) && isRecord(envelope.result.partitions) ? envelope.result.partitions : {};
  const rows: Array<{ item: string; requirement: string; words: string }> = [];
  let items = 0;
  for (const list of Object.values(partitions)) {
    for (const row of Array.isArray(list) ? list.filter(isRecord) : []) {
      items++;
      for (const req of Array.isArray(row.requirements) ? row.requirements.filter(isRecord) : []) {
        if (req.status === 'satisfied' || except.includes(String(req.requirement))) continue;
        const said = (Array.isArray(req.claims) ? req.claims.filter(isRecord) : []).flatMap((c) => isRecord(c.statement) && typeof c.statement.text === 'string' && c.statement.verdict !== 'pass' ? [c.statement.text] : []);
        rows.push({ item: String(row.item), requirement: String(req.requirement), words: [...new Set(said)].slice(0, 3).join('；').slice(0, 900) || `状态 ${String(req.status ?? '没有结论')}` });
      }
    }
  }
  return { items, rows };
}

function envelopeRefusal(text: string, what: string): Record<string, unknown> {
  const envelope = envelopeOf(text);
  if (!envelope) throw new MergeRefused(`${what}没有交上去：${text.trim().slice(0, 600) || '没有输出'}`);
  if (envelope.acceptance !== 'accepted') {
    const errors = Array.isArray(envelope.errors) ? envelope.errors.filter(isRecord) : [];
    throw new MergeRefused(`${what}整份没有被 Hub 受理：${errors.map((e) => `${String(e.message ?? e.code)}${e.path ? `（位置 ${String(e.path)}）` : ''}${e.fix ? `；下一步：${String(e.fix)}` : ''}`).slice(0, 6).join('；另：') || '没有说明'}`);
  }
  return envelope;
}

function inputOf(sources: Array<Record<string, unknown>>, slot: string): Record<string, string> {
  const source = sources.find((row) => row.slot === slot);
  if (!source) throw new MergeRefused(`脚本编写运行没有输入槽 ${slot}，开不了脚本合并运行`, '重新下载这个运行核对');
  if (typeof source.external === 'string' && source.external) return { external: slot === 'subject' ? source.external.replace(/@[0-9a-f]{64}$/, '') : source.external };
  if (typeof source.reference === 'string' && source.reference) return { reference: source.reference };
  throw new MergeRefused(`脚本编写运行的输入槽 ${slot} 没有外部名字也没有引用`);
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
  if (!existsSync(join(out, 'open-merge.json')) && (await readdir(out).catch(() => [] as string[])).length) throw new MergeRefused(`--out ${out} 已经存在且不是可恢复的合并目录，不覆盖`, '另给一个新的输出目录重试', [], SYSEXITS.EX_TEMPFAIL);
  return null;
}

export function checkMergeBatch(batch: number | undefined, saved: unknown): void {
  if (batch !== saved) throw new MergeRefused(`--batch 收到 ${batch ?? '未指定'}，--out 的合并记录绑定的是 ${saved ?? '未指定'}`, '使用该目录原来的批号', [], SYSEXITS.EX_TEMPFAIL);
}

function batchCasesOf(open: Record<string, unknown>, batch: number | undefined): { batch?: number; cases?: string[] } {
  const batches = Array.isArray(open.batches) ? open.batches.filter(isRecord) : [];
  if (batch === undefined) {
    if (batches.length > 1) throw new MergeRefused(`本次编译自动分成 ${batches.length} 批，请用 --batch 1..${batches.length} 指定当前批次`);
    return {};
  }
  if (!Number.isInteger(batch) || batch < 1 || batch > 64) throw new MergeRefused('--batch 必须是从 1 开始的整数批号', '请传合法 --batch 后重试', [], SYSEXITS.EX_USAGE);
  if (!batches.length) return { batch };
  const found = batches.find((b) => b.batch === batch);
  if (!found || !Array.isArray(found.cases) || !found.cases.every((v) => typeof v === 'string')) throw new MergeRefused(`--batch ${batch} 超出本次编译总批数（共 ${batches.length} 批）`, `请传 1 至 ${batches.length} 的批号`);
  return { batch, cases: [...(found.cases as string[])] };
}

// A merge is a successor of the plan run. From then on W06 R[1] forbids another submission to that plan.
export function earlierBatchResult(successors: ReturnType<typeof parseSuccessors>, planRun: string, batch: number): string | undefined {
  let prior: string | undefined;
  for (const next of successors) {
    if (next.pack !== GENERATOR || next.parameters.plan_run !== planRun || !Number.isInteger(next.parameters.batch)) continue;
    if (next.parameters.batch === batch) throw new MergeRefused(`--batch ${batch} 已有合并运行 ${next.run}`, '使用该批原来的 --out 目录', [], SYSEXITS.EX_TEMPFAIL);
    const refs = Array.isArray(next.sources) ? next.sources.filter(isRecord).filter(s => s.slot === 'plan_result') : [];
    const ref = refs.length === 1 ? refs[0].reference : null;
    if (typeof ref !== 'string' || !/^rec:[0-9a-f]{64}$/.test(ref) || (prior !== undefined && prior !== ref)) {
      throw new MergeRefused(`--batch ${batch} 的前序批次没有绑定同一份已受理的计划`);
    }
    prior = ref;
  }
  return prior;
}

async function preparePlan(input: Parameters<typeof submitPlansDir>[0] & { batch?: number }, retry?: RetryControl) {
  if (input.batch !== undefined) {
    const raw = await getRetrying(`${parseHubOrigin(input.hub)}/run-export/${input.run}/successors`, input.bearer, retry);
    const prior = earlierBatchResult(parseSuccessors(JSON.parse(Buffer.from(raw).toString('utf8')), input.run), input.run, input.batch);
    if (prior) return { prior };
  }
  return submitPlansDir(input, retry);
}

export async function openMergeStep(
  call: CallTool,
  options: { hub: string; origin: string; open: Record<string, unknown>; openFile: string; plans: string; model: string; out: string; token: string; batch?: number },
  deps: OpenMergeDeps = {},
): Promise<OpenMergeOperation> {
  const { open } = options;
  const planRun = String(open.plan_run ?? ''), recomposeRun = String(open.recompose_run ?? '');
  if (!RUN_ID.test(planRun) || !RUN_ID.test(recomposeRun) || typeof open.product !== 'string' || typeof open.build !== 'string') {
    throw new MergeRefused('--open 不是 open-compile.ts 写的文件（缺 plan_run、recompose_run、product 或 build）');
  }
  const resolvedBatch = batchCasesOf(open, options.batch);
  const opName = `operations/merge/${planRun}`, statePath = join(options.out, 'merge-state.json'), recordPath = join(options.out, 'open-merge.json'), refusedPath = join(options.out, 'refused.json');
  const saveOp = async (next: OpenMergeState, step: MergeStep, next_step: MergeStep, extra: Record<string, unknown> = {}): Promise<OpenMergeOperation> => {
    await writeJson(statePath, next);
    return { name: opName, done: false, metadata: { schema: 'open-merge-operation@1', plan_run: planRun, step, next_step, ...extra, poll_interval_seconds: 0 } };
  };

  const state = await readMergeState(options.out, planRun);
  if (state) checkMergeBatch(options.batch, state.batch);
  if (existsSync(recordPath)) {
    let existing: unknown;
    try { existing = JSON.parse(await readFile(recordPath, 'utf8')); }
    catch { throw new MergeRefused(`--out ${options.out} 里的 open-merge.json 损坏`, '另给一个新的输出目录重试', [], SYSEXITS.EX_TEMPFAIL); }
    if (!isRecord(existing) || existing.schema !== 'open-merge@1' || existing.plan_run !== planRun) throw new MergeRefused(`--out ${options.out} 属于另一个脚本编写运行，不覆盖`, '另给一个新的输出目录重试', [], SYSEXITS.EX_TEMPFAIL);
    checkMergeBatch(options.batch, existing.batch ?? state?.batch);
    if (typeof existing.merge_run !== 'string' || !RUN_ID.test(existing.merge_run) || (state && state.merge_run !== existing.merge_run)) {
      throw new MergeRefused(`--out ${options.out} 的合并运行编号不一致`, '使用该批原来的合并记录', [], SYSEXITS.EX_TEMPFAIL);
    }
    return { name: opName, done: true, metadata: { schema: 'open-merge-operation@1', plan_run: planRun, merge_run: existing.merge_run, step: 'done', resumed: true }, response: existing };
  }

  if (state?.refused) {
    let refusedDoc: unknown = null;
    try { refusedDoc = JSON.parse(await readFile(refusedPath, 'utf8')); } catch { refusedDoc = null; }
    const cases = isRecord(refusedDoc) && Array.isArray(refusedDoc.cases) ? refusedDoc.cases as Array<{ item: string; requirement: string; words: string }> : [];
    throw new MergeRefused(`脚本合并运行 ${state.merge_run ?? ''} 之前已被 Hub 拒绝，记录在 ${refusedPath}`, `用 ${refusedPath} 重开编写（reopen）后再试`, cases, SYSEXITS.EX_DATAERR, refusedPath);
  }

  const fetchRun = deps.fetchRun ?? fetchRunToDir;
  const generateWorkbook = deps.generateWorkbook ?? generateWorkbookFile;

  if (!state || state.step === 'submit_plan') {
    const held = (await readdir(options.plans)).filter((name) => name.endsWith('.json')).length;
    if (typeof open.items === 'number' && held !== open.items) throw new MergeRefused(`${options.plans} 里有 ${held} 份计划，这次编译有 ${open.items} 条，没有提交`, '按缺失条目的编写状态补齐计划并重新收拢后重试');
    const sent = await (deps.submitPlans ?? preparePlan)({ hub: options.hub, bearer: options.token, run: planRun, model: options.model, plans: options.plans, timeoutSec: SUBMIT_SECONDS, batch: options.batch }, deps.retry);
    let planResult: string | undefined;
    if ('prior' in sent) planResult = sent.prior;
    else {
      const envelope = envelopeRefusal(sent.text, '计划');
      const planned = unsatisfied(envelope, [WORKBOOK]);
      if (planned.rows.length) throw new MergeRefused(`Hub 没有判正确的计划有 ${new Set(planned.rows.map((row) => row.item)).size} 条，不能合并`, '按返回的 cases 修正计划并重新收拢后重试', planned.rows);
      if (options.batch !== undefined && typeof envelope.record === 'string') planResult = envelope.record;
    }
    await mkdir(options.out, { recursive: true, mode: 0o700 });
    return saveOp({ schema: MERGE_STATE_SCHEMA, plan_run: planRun, recompose_run: recomposeRun, product: open.product, build: open.build, ...(resolvedBatch.batch ? { batch: resolvedBatch.batch } : {}), ...(planResult ? { plan_result: planResult } : {}), step: 'build_and_upload_workbook', plan_submitted: true }, 'submit_plan', 'build_and_upload_workbook');
  }

  if (state.step === 'build_and_upload_workbook') {
    const fetched = join(options.out, 'plan-run'), xlsx = join(options.out, 'case.xlsx');
    await rm(fetched, { recursive: true, force: true });
    await rm(xlsx, { force: true });
    const receipt = await fetchRun({ origin: options.origin, bearer: options.token, run: planRun, out: fetched }, deps.retry);
    if (state.plan_result) {
      await expandPlanFiles(options.plans);
      const items = await planItems(options.plans);
      if (items.some(isPlanIr)) await lowerIrPlansForSubmit(options.origin, options.token, planRun, items, deps.retry);
      const submission = JSON.parse(await readFile(join(fetched, 'submission.json'), 'utf8'));
      if (receipt.accepted_result_reference !== state.plan_result || canonicalJson(submission) !== canonicalJson({ run: planRun, model: options.model, items })) {
        throw new MergeRefused(`--plans ${options.plans} 与本批绑定的计划 ${state.plan_result} 不一致`);
      }
    }
    await generateWorkbook({ runDir: fetched, resultPath: join(fetched, 'result.json'), submissionPath: join(fetched, 'submission.json'), outPath: xlsx, downloaded: receipt.files, ...(resolvedBatch.cases?.length ? { casesFilter: resolvedBatch.cases } : {}) });
    const bytes = await readFile(xlsx), digest = sha256(bytes);
    const uploaded = await call('upload_file', { file_path: bytes.toString('base64'), name: 'case.xlsx', media_type: XLSX, provenance_type: 'declared' });
    const reference = typeof uploaded.envelope?.reference === 'string' ? uploaded.envelope.reference : '';
    if (uploaded.failed || reference !== `src:${digest}`) throw new MergeRefused(`自动化用例 Excel 没有传上去：${uploaded.failed ? refusalWords(uploaded) : `Hub 记下的是 ${reference || '（没有引用）'}，本地生成的是 src:${digest}`}`);
    // One key per start attempt, persisted before the call so a lost answer can be recovered in the Hub's idempotency window.
    return saveOp({ ...state, xlsx, workbook: reference, client_key: randomUUID(), step: 'start_merge_run' }, 'build_and_upload_workbook', 'start_merge_run', { workbook: reference, xlsx });
  }

  if (state.step === 'start_merge_run') {
    if (state.merge_run) return saveOp({ ...state, step: 'submit_merge' }, 'start_merge_run', 'submit_merge', { merge_run: state.merge_run, workbook: state.workbook, xlsx: state.xlsx, resumed: true });
    const frozen = JSON.parse(await readFile(join(options.out, 'plan-run', 'run.json'), 'utf8')) as Record<string, unknown>;
    const sources = Array.isArray(frozen.sources) ? frozen.sources.filter(isRecord) : [];
    const lateResult = readLateFile(join(options.out, 'plan-run'), planRun)?.late.inputs.find((row) => row.slot === 'recomposition_result' && row.run === recomposeRun && row.reference !== undefined);
    const sourceResult = sources.find((row) => row.slot === 'recomposition_result' && row.reference !== undefined);
    const boundResult = lateResult?.reference ?? sourceResult?.reference;
    const record = sources.find((row) => row.slot === 'recomposition_run');
    if (typeof record?.reference !== 'string') throw new MergeRefused('脚本编写运行没有绑定用例重组运行的记录，开不了脚本合并运行');
    if (!state.workbook) throw new MergeRefused('合并状态缺少已上传的工作簿引用');
    const started = await call('start_run', {
      pack: 'case-compile', product: state.product, build: state.build, predecessor: planRun,
      ...(state.client_key ? { client_key: state.client_key } : {}),
      parameters: { ...(isRecord(frozen.parameters) ? frozen.parameters : {}), plan_run: planRun, ...(resolvedBatch.batch ? { batch: resolvedBatch.batch } : {}) },
      inputs: {
        subject: inputOf(sources, 'subject'), contract: inputOf(sources, 'contract'), inventory: inputOf(sources, 'inventory'), profile: inputOf(sources, 'profile'),
        recomposition_run: { reference: record.reference }, recomposition_result: boundResult ? { reference: boundResult } : { run: recomposeRun }, plan_result: state.plan_result ? { reference: state.plan_result } : { run: planRun }, workbook: { reference: state.workbook },
      },
    });
    const mergeRun = runOf(started);
    if (started.failed || !mergeRun) throw new MergeRefused(`脚本合并运行开不起来：${refusalWords(started)}`);
    return saveOp({ ...state, merge_run: mergeRun, step: 'submit_merge' }, 'start_merge_run', 'submit_merge', { merge_run: mergeRun, workbook: state.workbook, xlsx: state.xlsx });
  }

  if (state.step !== 'submit_merge' || !state.merge_run || !state.workbook || !state.xlsx) throw new MergeRefused(`--out ${options.out} 的合并记录不完整，未提交`, '使用该批原来的合并记录', [], SYSEXITS.EX_TEMPFAIL);
  const mergeRun = state.merge_run;
  const sent = await (deps.submitPlans ?? submitPlansDir)({ hub: options.hub, bearer: options.token, run: mergeRun, model: options.model, plans: options.plans, timeoutSec: SUBMIT_SECONDS }, deps.retry);
  const merged = unsatisfied(envelopeRefusal(sent.text, `脚本合并运行 ${mergeRun} 的计划`));
  if (merged.rows.length) {
    await writeJson(refusedPath, { schema: 'merge-refused@1', plan_run: planRun, merge_run: mergeRun, cases: merged.rows });
    await writeJson(statePath, { ...state, refused: refusedPath });
    throw new MergeRefused(`脚本合并运行 ${mergeRun} 里 Hub 没有判正确的有 ${new Set(merged.rows.map((row) => row.item)).size} 条；脚本编写运行 ${planRun} 已被这次脚本合并运行取代，不能再交`, `按 ${refusedPath} 的拒收明细重开编写（reopen）后再试`, merged.rows, SYSEXITS.EX_DATAERR, refusedPath);
  }
  const record = { schema: 'open-merge@1', plan_run: planRun, ...(state.batch ? { batch: state.batch } : {}), merge_run: mergeRun, workbook: state.workbook, xlsx: state.xlsx, items: merged.items };
  await writeJson(recordPath, record);
  await writeJson(statePath, { ...state, step: 'done', items: merged.items });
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
    const args = parseCliOptions(argv, { hub: true, open: true, plans: true, model: true, out: true, batch: false }, USAGE) as Record<string, string>;
    let batch: number | undefined;
    if (args.batch !== undefined) {
      if (!/^[1-9][0-9]*$/.test(args.batch)) throw new MergeRefused('--batch 必须是从 1 开始的整数批号', '请传合法 --batch 后重试', [], SYSEXITS.EX_USAGE);
      batch = Number(args.batch);
    }
    if (!existsSync(resolve(args.plans))) throw new MergeRefused(`--plans ${args.plans} 不存在`, '先由流水线收拢就绪的计划后重试');
    let open: unknown;
    try { open = JSON.parse(readFileSync(resolve(args.open), 'utf8')); }
    catch { throw new MergeRefused(`--open ${args.open} 读不出 JSON`, '使用 open-compile.ts 写出的文件重试'); }
    if (!isRecord(open)) throw new MergeRefused(`--open ${args.open} 不是 open-compile.ts 写的文件`);
    if (typeof open.plan_run === 'string') planRun = open.plan_run;
    const origin = parseHubOrigin(args.hub), lines = await readStdin();
    const token = await requireBearerToken(async () => lines[0] ?? '');
    const op = await openMergeStep(connect(origin, token), { hub: args.hub, origin, open, openFile: args.open, plans: args.plans, model: args.model, out: args.out, token, ...(batch !== undefined ? { batch } : {}) }, deps);
    process.stdout.write(JSON.stringify(op) + '\n');
    return SYSEXITS.EX_OK;
  } catch (error) {
    const exitCode = clientErrorExitCode(error), message = formatClientCallError(error), refused = error instanceof MergeRefused ? error : null;
    process.stderr.write(message + '\n');
    if (refused) {
      const op: OpenMergeOperation = {
        name: `operations/merge/${planRun || 'unknown'}`, done: true,
        metadata: { schema: 'open-merge-operation@1', ...(planRun ? { plan_run: planRun } : {}), ...(refused.refusedPath ? { refused: refused.refusedPath } : {}) },
        error: { code: exitCode, message, ...(refused.cases.length ? { cases: refused.cases } : {}), ...(refused.refusedPath ? { refused: refused.refusedPath } : {}) },
      };
      process.stdout.write(JSON.stringify(op) + '\n');
    }
    return exitCode;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
