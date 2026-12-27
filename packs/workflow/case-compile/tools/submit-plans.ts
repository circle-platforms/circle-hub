import { formatClientCallError } from '../functions/client-cli.ts';
import { recompositionRecordOf, type RunLate } from '../functions/late.ts';
import { fetchLate } from '../functions/refresh-late.ts';
import { SYSEXITS, ExitFailure, clientErrorExitCode } from '../functions/sysexits.ts';
import { CallFailure, englishCallError, inEnglish, isRecord, parseCliOptions, jsonSyntaxFact } from '../functions/text.ts';
import { failureOf, kindLine } from '../functions/failure.ts';
import { launchOf, ownLaunch } from '../functions/launch.ts';
import { planStateOf } from '../functions/plan-state.ts';
import { realpathSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { earlierBriefDigest, fidelityScope, type EarlierBrief, type FidelityScope, fidelityBrief, fidelityProblems, type FidelityCode, type FidelityProblem } from '../functions/fidelity.ts';
import { describeExpansions, expandValue } from '../functions/length-literals.ts';
import { isPlanIr, lowerIrPlansForSubmit, placeholderRefused, PlanNotLowered } from '../functions/plan-ir.ts';
import { planDataOf } from '../functions/subject.ts';
import { replaceFile } from '../functions/whole-file.ts';
import { keepUnsent, sendingOf } from '../functions/sending.ts';
import { envelopeOf } from '../functions/envelope.ts';
import { DEFAULT_TIMING, readSubmittedItemFiles, readTokenFromStdin, requireBearerToken, getRetrying, submitResultRetrying, type RetryControl } from '../functions/hub-retry.ts';
import { hubOrigin, RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';

export async function planItems(directory: string): Promise<Array<{ [key: string]: unknown }>> {
  return readSubmittedItemFiles(directory, {
    flag: 'plans',
    itemKind: '自动化用例',
    repairHint: '再做脚本合并',
    validateItem: (value, fileName) => {
      if (!isRecord(value) || typeof value.item !== 'string' || !value.item || typeof value.handling !== 'string') {
        throw new CallFailure('invalid_parameters', `${fileName} 不是一个条目；写 {"item":"<编号>","handling":"handled","slots":{"plan":[…]}}`, "请依据本次错误的位置和说明修正自动化用例或参数，再重试 submit-plans.ts");
      }
      // What its writer could not settle stays in the file, for the next writer of the case. The Hub knows no such field, and refuses the whole call for one plan that has it.
      const { unsettled: _said, ...item } = value;
      return item;
    },
  });
}

const SHOWN_CHARS = 12_000;

export const SKIPPED_NOTE = (items: string[]): string => items.map((item) => `测试用例 ${item}，还没有完成脚本编写，状态未知。原因缺资料，下一步由编写模型按测试用例继续编写；声明跳过不是已验证的不可编写结论；已有具名缺失事实出口时按出口处理，否则继续编写或补齐证据；计数只陈述已记录尝试，不证明失败原因。决定者程序。`).join('\n') + '\n';

/** kind: a plan is read back to the writer who wrote it, with the text around the fault; of any other record only the place is told. */
export function parsedPlanFile(name: string, bytes: Uint8Array, kind: 'plan' | 'record' = 'plan'): unknown {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new CallFailure('invalid_parameters', `${name} 不是合法的 UTF-8 文本`, '请把此文件重新写为 UTF-8 JSON 后重试脚本合并', { path: name, ...inEnglish(`${name} is not valid UTF-8`, 'Write the file again as UTF-8 JSON') }); }
  try { return JSON.parse(text); }
  catch {
    const fault = jsonSyntaxFact(text, kind === 'plan');
    throw new CallFailure('invalid_parameters', `${name} 不是合法的 JSON：${fault}`, '请修复此处的 JSON 结构后重试；引号内的双引号和反斜杠要转义' + (kind === 'plan' ? '，长脚本改用 file 字段' : ''), { path: name,
      ...inEnglish(`${name} is not valid JSON: ${fault}`, 'Correct the JSON there. A double quote or a backslash inside a string is escaped' + (kind === 'plan' ? '; a program stands as it is in a file beside the plan' : '')) });
  }
}

export async function expandPlanFiles(directory: string): Promise<string[]> {
  let names: string[];
  try { names = (await readdir(directory)).filter((name) => name.endsWith('.json')).sort(); } catch { return []; }
  const lines: string[] = [];
  for (const name of names) {
    const path = join(directory, name);
    const value = parsedPlanFile(name, await readFile(path));
    if (isPlanIr(value)) continue;
    const text = JSON.stringify(value);
    if (!text.includes('{{')) continue;
    let expanded: ReturnType<typeof expandValue>;
    try { expanded = expandValue(value); } catch (error) { throw placeholderRefused(name, error); }
    if (!expanded.expansions.length) continue;
    await replaceFile(path, JSON.stringify(expanded.value, null, 2) + '\n');
    lines.push(...describeExpansions(name, expanded.expansions));
  }
  return lines;
}

export interface HeldRunItem { label: string; recomposition: unknown; scope?: FidelityScope }
const LOCAL_FIDELITY_BLOCKS = new Set<FidelityCode>(['fidelity_missing', 'fidelity_stale', 'fidelity_shape']);

export function localFidelityBlocks(
  items: readonly Record<string, unknown>[],
  held: ReadonlyMap<string, HeldRunItem>,
): Array<{ item: string; label: string; problem: FidelityProblem }> {
  const blocks: Array<{ item: string; label: string; problem: FidelityProblem }> = [];
  for (const record of items) {
    if (!planStateOf(record).process) continue;
    const id = String(record.item);
    const info = held.get(id);
    if (!info) continue;
    const data = planDataOf(record);
    const { fidelity, ...plan } = isRecord(data) ? data : {};
    const brief = fidelityBrief(id, info.recomposition, plan, info.scope);
    if (!brief) continue;
    const { problems } = fidelityProblems(brief, fidelity);
    for (const problem of problems) {
      if (LOCAL_FIDELITY_BLOCKS.has(problem.code)) blocks.push({ item: id, label: info.label, problem });
    }
  }
  return blocks;
}

export function parseRunPackVersion(pack: unknown): string | null {
  if (typeof pack !== 'string') return null;
  const at = pack.lastIndexOf('@');
  if (at < 0) return null;
  const version = pack.slice(at + 1).trim();
  return /^\d+\.\d+\.\d+/.test(version) ? version : null;
}

/**
 * The brief that the pack of a run makes of a plan, where it is an earlier one: a compile whose pack was updated under way hands in to a run of the pack before, and that
 * run compares the digest with its own. The releases from 3.31 to 3.38 had other rule texts, which are not kept.
 */
function earlierBriefOf(version: string | null): EarlierBrief | null {
  const [major, minor] = (/^(\d+)\.(\d+)\.\d+/.exec(version ?? '') ?? []).slice(1).map(Number);
  if (major === undefined || minor === undefined) return null;
  if (major < 3 || (major === 3 && minor < 31)) return '@2';
  return major === 3 ? ({ 39: '1.3.0', 40: '1.4.0', 41: '1.5.0', 42: '1.6.0', 43: '1.7.0', 44: '1.7.0', 45: '1.7.0', 46: '1.8.0', 47: '1.9.0' } as const)[minor] ?? null : null;
}

function applyPre331FidelityMarkers(fidelity: Record<string, unknown>): void {
  if (isRecord(fidelity.model_disclosure)) {
    if (fidelity.model_disclosure.status === 'unconfirmed') fidelity.model_disclosure.status = '未确认';
    if (fidelity.model_disclosure.decided_by === 'model') fidelity.model_disclosure.decided_by = '模型';
  }
  if (Array.isArray(fidelity.steps)) {
    for (const step of fidelity.steps) {
      if (!isRecord(step) || !isRecord(step.model_judgment)) continue;
      if (step.model_judgment.status === 'unconfirmed') step.model_judgment.status = '未确认';
      if (step.model_judgment.decided_by === 'model') step.model_judgment.decided_by = '模型';
    }
  }
}

export function formatFidelityForRunPack(
  items: readonly Record<string, unknown>[],
  held: ReadonlyMap<string, HeldRunItem>,
  packVersion: string | null,
  digestOf: typeof earlierBriefDigest = earlierBriefDigest,
): Array<Record<string, unknown>> {
  const form = earlierBriefOf(packVersion);
  if (form === null) return items as Array<Record<string, unknown>>;
  const cloned = structuredClone(items) as Array<Record<string, unknown>>;
  for (const record of cloned) {
    if (!planStateOf(record).process) continue;
    const data = planDataOf(record);
    if (!isRecord(data) || !isRecord(data.fidelity)) continue;
    const id = String(record.item);
    const info = held.get(id);
    if (info) {
      const { fidelity: _ignored, ...plan } = data;
      const digest = digestOf(form, id, info.recomposition, plan, info.scope);
      if (digest) data.fidelity.brief_sha256 = digest;
    }
    if (form === '@2') applyPre331FidelityMarkers(data.fidelity);
  }
  return cloned;
}

async function runItems(
  origin: string,
  bearer: string,
  run: string,
  retry?: RetryControl,
): Promise<{ held: Map<string, HeldRunItem>; packVersion: string | null; frozen: Record<string, unknown>; late: RunLate | null }> {
  const value: unknown = JSON.parse(new TextDecoder('utf-8').decode(await getRetrying(`${origin}/run-export/${run}/run`, bearer, retry)));
  if (!isRecord(value) || value.schema !== 'run-export@1' || !isRecord(value.run) || value.run.run !== run || !Array.isArray(value.run.items)) throw new CallFailure('invalid_parameters', 'Hub 返回的测试用例不完整或与本次脚本编写不符', "请依据本次错误的位置和说明修正自动化用例或参数，再重试 submit-plans.ts");
  const late = await fetchLate(origin, bearer, run, retry), frozen = value.run;
  const held = new Map(value.run.items.filter(isRecord).map((item) => {
    const fields = isRecord(item.fields) ? item.fields : {};
    const label = [fields.autoid, fields.title].filter((text) => typeof text === 'string' && text).join(' ') || '编号和标题未知';
    const recomposition = recompositionRecordOf(item, late);
    return [String(item.id), { label, recomposition, scope: fidelityScope(fields, frozen) }];
  }));
  return { held, packVersion: parseRunPackVersion(value.run.pack), frozen, late };
}

export interface SubmitPlansResult {
  expanded: string[];
  itemsCount: number;
  leftCount: number;
  skippedLabels: string[];
  text: string;
  failed: boolean;
  answerPath: string;
}

export async function submitPlansDir(
  input: { hub: string; bearer: string; run: string; model: string; plans: string; timeoutSec?: number },
  retry?: RetryControl,
): Promise<SubmitPlansResult> {
  if (!RUN_ID.test(input.run)) throw new CallFailure('invalid_parameters', '--run 请使用本次脚本编写的编号', "请依据本次错误的位置和说明修正自动化用例或参数，再重试 submit-plans.ts");
  if (input.timeoutSec !== undefined) {
    if (!Number.isInteger(input.timeoutSec) || input.timeoutSec < 60 || input.timeoutSec > 3600) throw new CallFailure('invalid_parameters', `--timeout-sec 写 60 到 3600 的整数秒（看到 ${String(input.timeoutSec).slice(0, 20)}）`, '改成等 Hub 答复的秒数后重试 submit-plans.ts');
    retry = { ...(retry ?? {}), timeoutMs: input.timeoutSec * 1000 };
  }
  let origin: string;
  try { origin = hubOrigin(input.hub); }
  catch { throw new ExitFailure('invalid_parameters', '--hub 不是可用的 HTTP(S) Hub 地址', '检查 Hub 地址并重试；令牌仅从标准输入传入', { path: '--hub', legal_form: '--hub <HTTP(S) Hub 地址>', exitCode: SYSEXITS.EX_USAGE }); }
  const expanded = await expandPlanFiles(input.plans);
  const files = await planItems(input.plans);
  const { held, packVersion, frozen, late } = await runItems(origin, input.bearer, input.run, retry);
  const items = files.filter((item) => held.has(String(item.item))), left = files.filter((item) => !held.has(String(item.item)));
  if (!items.length) throw new CallFailure('invalid_parameters', `--plans 目录里没有本次脚本编写的自动化用例，本次共有 ${held.size} 条测试用例；请使用下载的测试用例继续编写`, "请依据本次错误的位置和说明修正自动化用例或参数，再重试 submit-plans.ts");
  await lowerIrPlansForSubmit(origin, input.bearer, input.run, items, frozen, late, retry);
  const fidelityBlocks = localFidelityBlocks(items, held);
  if (fidelityBlocks.length) {
    const detail = fidelityBlocks.map((b) => `- ${b.label}（${b.item}）：${b.problem.message}`).join('\n');
    throw new CallFailure('invalid_parameters', `以下 ${fidelityBlocks.length} 份自动化用例尚未完成场景保真审计，未发往 Hub（不占修复次数；Hub 的检查结论仍为准）：\n`
      + `${detail}。\n`
      + '请经流水线 `pipeline.ts` 走完场景保真检查并将 `.verdict.json` 并入自动化用例（`data.fidelity`）后再重跑 `submit-plans.ts`',
      "请先由流水线完成保真简报计算、独立审计和 data.fidelity 并入，再重试 submit-plans.ts");
  }
  const outboundItems = formatFidelityForRunPack(items, held, packVersion);
  const { text, failed } = await submitResultRetrying(origin, input.bearer, { run: input.run, model: input.model, items: outboundItems }, retry);
  const answerPath = join(input.plans, `answer-${Date.now()}.txt`);
  await writeFile(answerPath, Buffer.from(text), { flag: 'wx', mode: 0o600 });
  const skippedLabels = items.filter((item) => item.handling === 'skipped').map((item) => held.get(String(item.item))!.label);
  return { expanded, itemsCount: items.length, leftCount: left.length, skippedLabels, text, failed, answerPath };
}

/**
 * Whether the Hub lists this job of the run, asked once and in the half minute that a command has left after the longest hand-in. Its list leaves out the job of a hand-in that it refused before it had a workbook to send, and nobody can fetch
 * that one. Where the list cannot be read, the job is taken for one that is there: the next wait finds out.
 */
async function lists(hub: string, bearer: string, run: string, job: string, retry?: RetryControl): Promise<boolean> {
  try {
    const listed: unknown = JSON.parse(new TextDecoder('utf-8').decode(await getRetrying(`${hubOrigin(hub)}/run-export/${run}/jobs`, bearer, { ...retry, maxWaitMs: 0, timeoutMs: 20_000 })));
    return !isRecord(listed) || !Array.isArray(listed.jobs) || listed.jobs.some((one) => isRecord(one) && one.job === job);
  } catch { return true; }
}

/** What a tool that hands plans in prints of a failure: the line for people and, of a plan that cannot be lowered, what is wrong with it, which is there in English alone. */
export const failedHandIn = (error: unknown): string => `${formatClientCallError(error)}\n${error instanceof PlanNotLowered ? `${englishCallError(error)}\n` : ''}`;

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, retry?: RetryControl): Promise<number> {
  try {
    const parsedArgs = parseCliOptions(launchOf(argv), { hub: true, run: true, model: true, plans: true, 'timeout-sec': false, 'after-sec': false, returns: false, beside: false }, 'node <skill目录>/tools/submit-plans.ts --hub <hub> --run <run> --model <model> --plans <plans> [--timeout-sec <秒>] [--after-sec <秒>] [--returns <没有发出去时记下答复的回传目录> [--beside <这个运行上一次的回传目录>]]');
    // What a launch hands in that has lost the folder to another would run beside the workbook of that one.
    await ownLaunch();
    const args = { hub: parsedArgs.hub!, run: parsedArgs.run!, model: parsedArgs.model!, plans: parsedArgs.plans! };
    let timeoutSec: number | undefined;
    if (parsedArgs['timeout-sec'] !== undefined) {
      timeoutSec = Number(parsedArgs['timeout-sec']);
      if (!Number.isInteger(timeoutSec) || timeoutSec < 60 || timeoutSec > 3600) throw new ExitFailure('invalid_parameters', `--timeout-sec 写 60 到 3600 的整数秒（看到 ${String(parsedArgs['timeout-sec']).slice(0, 20)}）`, '改成等 Hub 答复的秒数后重试 submit-plans.ts', { exitCode: SYSEXITS.EX_USAGE });
    }
    const afterSec = Number(parsedArgs['after-sec'] ?? 0);
    if (!Number.isInteger(afterSec) || afterSec < 0 || afterSec > 300) throw new ExitFailure('invalid_parameters', `--after-sec 写 0 到 300 的整数秒（看到 ${String(parsedArgs['after-sec']).slice(0, 20)}）`, '改成提交前要等的秒数后重试 submit-plans.ts', { exitCode: SYSEXITS.EX_USAGE });
    const bearer = await requireBearerToken(readToken);
    // A workflow has no clock of its own: the pause before it hands the same plans in again is taken here.
    if (afterSec > 0) { process.stderr.write(`等待：${afterSec} 秒后原样重新提交\n`); await (retry?.timing ?? DEFAULT_TIMING).pause(afterSec * 1000); }
    const out = await submitPlansDir({ hub: args.hub, bearer, run: args.run, model: args.model, plans: args.plans, ...(timeoutSec !== undefined ? { timeoutSec } : {}) }, retry);
    if (out.expanded.length) process.stdout.write(`自动化用例的具体取值已写回文件：\n${out.expanded.join('\n')}\n`);
    if (out.leftCount) process.stdout.write(`另有 ${out.leftCount} 份自动化用例不属于本次脚本编写，未做脚本合并\n`);
    const clipped = out.text.length > SHOWN_CHARS;
    process.stdout.write(`${out.itemsCount} 份自动化用例已交给 Hub 做脚本合并\n${out.text.slice(0, SHOWN_CHARS)}\n${clipped ? `Hub 答复共 ${out.text.length} 字符，全文在 ${out.answerPath}，请分段读完\n` : `全文在 ${out.answerPath}\n`}`);
    if (out.skippedLabels.length) process.stdout.write(SKIPPED_NOTE(out.skippedLabels));
    // The workflow reads it in fields, as the last line.
    let sending = sendingOf(envelopeOf(out.text));
    const keep = async (): Promise<boolean> => parsedArgs.returns !== undefined && await keepUnsent(sending, { run: args.run, returns: parsedArgs.returns, ...(parsedArgs.beside === undefined ? {} : { beside: parsedArgs.beside }) });
    let kept = await keep();
    // A job that has not come back before, and never will where the list does not have it: the hand-in is kept as one that made none.
    if (!kept && parsedArgs.returns !== undefined && sending?.job !== undefined && !await lists(args.hub, bearer, args.run, sending.job, retry)) {
      const { job: _job, last_check: _last, ...refused } = sending;
      sending = refused; kept = await keep();
    }
    if (sending) process.stdout.write(`${JSON.stringify({ ...sending, ...(kept ? { returns: parsedArgs.returns } : {}) })}\n`);
    if (out.failed) process.stdout.write(kindLine({ kind: 'hub_refused' }));
    return out.failed ? SYSEXITS.EX_DATAERR : SYSEXITS.EX_OK;
  } catch (error) { process.stderr.write(failedHandIn(error)); process.stdout.write(kindLine(failureOf(error))); return clientErrorExitCode(error); }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
