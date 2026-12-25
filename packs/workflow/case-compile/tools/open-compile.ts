import { parseSuccessors } from '../functions/delivery.ts';
import { installBinding, readingsOf, sameBuild, unreadOf, verifiedInstallJob, verifyInstalledBuild } from '../functions/install-readiness.ts';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get as hubGet, HubReplyError, RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { refusedContent } from '../functions/answer-statuses.ts';
import { DEFAULT_TIMING, requireBearerToken, type RetryTiming } from '../functions/hub-retry.ts';
import { createFile } from '../functions/whole-file.ts';
import { parseHubOrigin } from '../functions/client-cli.ts';
import { ExitFailure, SYSEXITS, clientErrorExitCode, httpStatusExitCode, type SysExitCode } from '../functions/sysexits.ts';
import { CallFailure, failCall, formatCallError, isRecord, isScopeFile, localMinute, parseCliOptions } from '../functions/text.ts';
import { failureOf, failureOfRefusal, failureOfStatus, kindLine, ofKind, type Failure } from '../functions/failure.ts';
import { agentsAtOnce } from '../functions/agents-at-once.ts';
import { DOCUMENT_SLOTS, type DocumentSlot } from '../functions/bed-documents.ts';
import { compileScopes, readerNeeded, refuse, type ScopeFile } from '../functions/compile-scopes.ts';
import { SCOPES, activeScope, initialSchedule, readSchedule, saveSchedule, scopeFiles, selectionOf, type Selection } from '../functions/compile-schedule.ts';
import { namedCases } from '../functions/round-position.ts';
import { parseManifest } from '../functions/manifest.ts';

export const DEFAULT_DOCS = { contract: 'doc:doc:runner-contract', inventory: 'doc:doc:bed-topology', profile: 'doc:doc:runtime-profile' } as const;
const CALL_TIMEOUT_MS = 180_000, PLUMB_KEY_PLACEHOLDER = /^%[A-Z][A-Z0-9_]*%$/;
type CompileDocuments = Record<'contract' | 'inventory' | 'profile', string>;
const USAGE = "open-compile.ts --hub <MCP地址> [--plumb <Plumb地址>] --subject <脑图外部标识或 src: 引用> --out <新文件> [--schedule <首个创建运行记录>] [--product <产品>] [--build <构建>] [--booking <test-bed 预订号>] [--install-run <装构建运行号>] [--booking-acquired yes] [--version <版本线>] [--autoid <autoid>] [--scope <范围文件>] [--exclude <autoid,...>] [--contract <doc:doc:名字>] [--inventory <doc:doc:名字>] [--profile <doc:doc:名字>] [--recompose-run <重组运行编号> --recompose-record <rec:引用> [--previous-plan <同次编译的脚本编写运行号>]] [--spec <规格书绑定 JSON 文件>] [--judge plumb|jev|model]";
const compact = <T extends Record<string, unknown>>(obj: T) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;

export class NotReady extends Error {
  readonly exitCode: SysExitCode;
  /** 'turned_down': the Hub refused the content of the call (refusedContent). */
  readonly code?: string;
  /** What did not happen, for a model that called the tool itself: the message is for people. */
  readonly english?: string;
  constructor(message: string, exitCode: SysExitCode = SYSEXITS.EX_UNAVAILABLE, code?: string, english?: string) {
    super(message);
    this.exitCode = exitCode;
    if (code !== undefined) this.code = code;
    if (english !== undefined) this.english = english;
  }
}
/** The Hub itself did not carry a call out: a status from 500 on, its internal error, no connection, or no answer in time. That is no refusal of the call, which may go through a moment later as it is. */
class HubFailed extends NotReady { failure: Failure = { kind: 'hub_failed' }; }
/** The code of JSON-RPC for an internal error, which the Hub gives where a call failed for a reason that has no registered code (internalError of hub/server/tools.ts). */
const INTERNAL_ERROR = -32603;
class BookingRefusal extends CallFailure {}
/** A refusal of what the launch asks of the cut into scopes (--schedule, --out of a scope, the cases it names): said in full, with its position, the value received and the values allowed. */
class ScheduleRefusal extends CallFailure {}
class BuildNotReady extends NotReady {
  readonly booking: string;
  readonly failure: Failure;
  constructor(booking: string, cause: unknown) {
    super(cause instanceof CallFailure ? formatCallError(cause) : cause instanceof NotReady ? cause.message : 'Hub 未能提供本次装构建的完整记录',
      cause instanceof NotReady ? cause.exitCode : SYSEXITS.EX_UNAVAILABLE);
    this.booking = booking;
    // Whatever is wrong with the record of an installation, it does not show that the build is on the devices.
    const failure = failureOf(cause), named = cause instanceof BookingRefusal && Object.hasOwn(cause, 'failure');
    this.failure = cause instanceof CallFailure && !named && (cause instanceof BookingRefusal || failure.kind === 'fault') ? { kind: 'install_unproven' } : failure;
  }
}
/** What the user chooses by. The workflow puts the question and the options into words for people. */
type DecisionOption = { product: string } | { booking: string; beds: string[]; devices: string[]; builds: string[] };
export class OpenDecision extends Error {
  readonly payload: { schema: 'open-compile-decision@1'; decision: 'booking' | 'product'; question: string; options: DecisionOption[]; pass_back: string };
  constructor(decision: 'booking' | 'product', question: string, options: DecisionOption[], pass_back: string) { super(question); this.payload = { schema: 'open-compile-decision@1', decision, question, options, pass_back }; }
}
/** The tool waited as long as its budget allows and the Hub is still reading the manuals and the command tree of the build: nothing was opened or written, and the reading goes on there, so the same command asked again joins it. */
export class OpenWait extends NotReady {
  readonly payload: { schema: 'open-compile-wait@1'; waiting_for: 'version_knowledge'; waited_seconds: number; said: string };
  constructor(waitedSeconds: number, said: string) {
    super(`Hub 还在读取这个构建的资料（手册、命令树），这次等了 ${waitedSeconds} 秒还没有读完；${said}`, SYSEXITS.EX_TEMPFAIL);
    this.payload = { schema: 'open-compile-wait@1', waiting_for: 'version_knowledge', waited_seconds: waitedSeconds, said };
  }
}
export interface ToolAnswer { failed: boolean; text: string; envelope: Record<string, unknown> | null }
export type CallTool = (name: string, args: Record<string, unknown>) => Promise<ToolAnswer>;
export type ReadRun = (runId: string) => Promise<Record<string, unknown> | null>;
type ReadInputs = (runId: string, workflow?: string) => Promise<Record<string, unknown> | null>;
export interface PlumbJudge { url: string; key: string }
export interface OpenOptions { subject: string; source?: string; product?: string; build?: string; booking?: string; bookingFallback?: boolean; installRun?: string; version?: string; autoid?: string; scope?: { words: string; cases: string[] }; exclude?: string[]; contract?: string; inventory?: string; profile?: string; reuse?: { run: string; record: string }; previousPlan?: string; spec?: SpecBinding[];
  /** The plan run of all cases that are to stand in one workbook (openVolume of tools/pipeline.ts): the plan run that it comes after. */
  whole?: string;
  /** The specification files an earlier open of this compile bound and checked, for a new recomposition run of the same compile. */
  evidence?: string[];
  /**
   * The open of a scope after the first of a compile cut into scopes: every run of it is opened on the frozen mind map (`source`, a src: reference) and the
   * recomposition run follows the first plan run of the compile for its knowledge (`knowledgeOf`, decision 258); `spec` is the specification files the first
   * open bound, which are not checked again. The documents of the bed stay as the first open pinned them, as they do for a rework.
   */
  later?: { source: string; knowledgeOf: string; spec: string[] };
  /** What the Hub answers about the booking now (/run-export/<booking>/inputs): its devices read at this moment. Absent, or answering nothing, the build is the one the Hub kept from the booking. */
  inputsNow?: ReadInputs;
  readSuccessors?: (runId: string) => Promise<unknown>;
  readJobs?: (runId: string) => Promise<unknown> }
/**
 * A specification bound to the recomposition of a compile (decision 229): the manual-store file, the requirement number that ties it to
 * the mind map, and one verbatim line of each that carries that number. The model proposes it; open-compile checks the quotes against
 * the texts the Hub reads and binds the file to the recomposition run only when both hold the number as a whole number.
 */
export interface SpecBinding { file: string; requirement: string; spec_quote: string; subject_quote: string }
export const MAX_SPECS = 3;
const SPEC_FILE = /^(?:manual|openkm):file:\S/u;
/** The --spec file: a JSON list of one to MAX_SPECS bindings. A refusal names the position, the value received and the values allowed. */
export function parseSpecBindings(text: string): SpecBinding[] {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new NotReady('--spec 文件不是 JSON；写法：[{"file":"manual:file:<路径>","requirement":"<需求号>","spec_quote":"<规格书里含需求号的一行原文>","subject_quote":"<脑图里含需求号的一段原文>"}]', SYSEXITS.EX_USAGE); }
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_SPECS) throw new NotReady(`--spec 文件要是 1 到 ${MAX_SPECS} 项的列表，收到 ${Array.isArray(value) ? `${value.length} 项` : typeof value}`, SYSEXITS.EX_USAGE);
  return value.map((row, index) => {
    const at = `--spec 第 ${index + 1} 项`;
    if (!isRecord(row)) throw new NotReady(`${at}不是对象`, SYSEXITS.EX_USAGE);
    for (const key of ['file', 'requirement', 'spec_quote', 'subject_quote'] as const) if (typeof row[key] !== 'string' || !(row[key] as string).trim()) throw new NotReady(`${at}的 ${key} 要写成非空文字（带引号），收到 ${row[key] === undefined ? '没有这一项' : JSON.stringify(row[key]).slice(0, 60)}`, SYSEXITS.EX_USAGE);
    const binding = { file: (row.file as string).trim(), requirement: (row.requirement as string).trim(), spec_quote: row.spec_quote as string, subject_quote: row.subject_quote as string };
    if (!SPEC_FILE.test(binding.file)) throw new NotReady(`${at} file“${binding.file.slice(0, 200)}”不是 manual:file:<路径> 或 openkm:file:<路径>`, SYSEXITS.EX_USAGE);
    if (!/^[0-9]{1,12}$/u.test(binding.requirement)) throw new NotReady(`${at} requirement“${binding.requirement.slice(0, 40)}”不是 1 到 12 位数字`, SYSEXITS.EX_USAGE);
    return binding;
  });
}
/** The two KityMinder encodings carry the same author text. Never join adjacent nodes or match JSON metadata. */
function mindMapPassages(text: string): string[] {
  const source = text.trimStart();
  if (!source.startsWith('{') && !source.startsWith('"')) return [text];
  let document: unknown;
  try {
    document = JSON.parse(source);
    if (typeof document === 'string') document = JSON.parse(document);
  } catch { return []; }
  if (!isRecord(document) || !isRecord(document.root)) return [];
  const pending: unknown[] = [document.root], passages: string[] = [];
  while (pending.length) {
    const node = pending.pop();
    if (!isRecord(node)) return [];
    if (isRecord(node.data)) {
      for (const value of [node.data.text, node.data.note]) if (typeof value === 'string') passages.push(value);
    }
    if (node.children != null) {
      if (!Array.isArray(node.children)) return [];
      for (const child of node.children) pending.push(child);
    }
  }
  return passages;
}

/** What keeps one binding from tying its file to the mind map: each quote must stand verbatim in its text and hold the number whole. */
export function specBindingProblems(binding: SpecBinding, index: number, texts: { spec: string | null; subject: string | null }): string[] {
  const at = `--spec 第 ${index + 1} 项`, number = binding.requirement, out: string[] = [];
  const digit = (text: string, place: number) => place >= 0 && place < text.length && text.charCodeAt(place) >= 48 && text.charCodeAt(place) <= 57;
  // Whole in the text, not only in the quote: a quote cut inside a longer number does not hold it.
  const holds = (quote: string, text: string): boolean => {
    for (let found = text.indexOf(quote); found >= 0; found = text.indexOf(quote, found + 1))
      for (let inner = quote.indexOf(number); inner >= 0; inner = quote.indexOf(number, inner + 1))
        if (!digit(text, found + inner - 1) && !digit(text, found + inner + number.length)) return true;
    return false;
  };
  const check = (quote: string, passages: string[] | null, field: string, source: string) => {
    if (passages === null) out.push(`${at}的${source}读不到原文，${field} 无从检查`);
    else if (!passages.some(text => text.includes(quote))) out.push(`${at}的 ${field} 不在${source}原文里，要逐字复制`);
    else if (!passages.some(text => holds(quote, text))) out.push(`${at}的 ${field} 里没有完整的需求号 ${number}`);
  };
  check(binding.spec_quote, texts.spec === null ? null : [texts.spec], 'spec_quote', `规格书 ${binding.file} `);
  check(binding.subject_quote, texts.subject === null ? null : mindMapPassages(texts.subject), 'subject_quote', '脑图');
  return out;
}
export interface CompileBatch { batch: number; total: number; count: number; cases: string[] }
interface InstallReceipt { run: string; job: string; build: string }
export interface Opened { installation?: InstallReceipt; booking: string; product: string; build: string; version?: string; documents: CompileDocuments; recomposeRun: string; recomposeRecord: string; planRun: string; planRecord: string | null; items: number; batches: CompileBatch[]; /** Whether the batches are the ones the Hub's record of the plan run names (the record was read). */ batchesRead: boolean; /** What the Hub says of the devices of the booking that it did not read, none of them under test. */ unread?: string }
/**
 * The machine-readable part of an answer of the Hub that was kept as text (a saved answer file, the output of a tool that printed the answer):
 * the JSON after the last heading of the block the Hub writes for the model. `marked` refuses a text without that heading, for a file that
 * may not be an answer at all. A live call does not come here: it reads the result's structuredContent (hubTools).
 */
export function envelopeOf(text: string, need: { marked?: boolean } = {}): Record<string, unknown> | null {
  const marker = text.lastIndexOf('供模型引用');
  if (marker < 0 && need.marked === true) return null;
  const start = text.indexOf('{', marker < 0 ? 0 : marker), end = text.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try { const value = JSON.parse(text.slice(start, end + 1)); return isRecord(value) ? value : null; } catch { return null; }
}
export function hubTools(origin: string, bearer: string, timeoutMs = CALL_TIMEOUT_MS): CallTool {
  return async (name, args) => {
    let reply: Response, body: string;
    try { reply = await fetch(`${origin}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }), signal: AbortSignal.timeout(timeoutMs) }); body = await reply.text(); }
    catch (error) {
      const seconds = timeoutMs / 1000, cause = error instanceof Error ? error.message.slice(0, 120) : undefined;
      throw ofKind({ kind: 'hub_silent' }, error instanceof Error && error.name === 'TimeoutError' ? new HubFailed(`Hub ${seconds} 秒内没有答复 ${name}；读运行列表确认有没有创建运行，再重跑本工具`, undefined, undefined, `the Hub did not answer within ${seconds} seconds`)
        : new HubFailed(`Hub 不可达（${cause ?? '未知原因'}）；检查 --hub 和网络后重跑本工具`, undefined, undefined, `the Hub could not be reached (${cause ?? 'no reason given'})`));
    }
    if (!reply.ok) throw ofKind(failureOfStatus(reply.status), new (reply.status >= 500 ? HubFailed : NotReady)(`Hub 答复 ${reply.status}：${body.trim().slice(0, 300)}`, httpStatusExitCode(reply.status), undefined, `the Hub answered with the HTTP status ${reply.status}`));
    let answer: unknown; try { answer = JSON.parse(body); } catch { throw new NotReady('Hub 的答复不是 JSON', SYSEXITS.EX_SOFTWARE, undefined, 'the answer of the Hub is no JSON'); }
    if (isRecord(answer) && isRecord(answer.error)) {
      const said = String(answer.error.message), failed = answer.error.code === INTERNAL_ERROR;
      throw new (failed ? HubFailed : NotReady)(`Hub ${failed ? '没有做成' : '拒绝了'} ${name} 调用：${said.slice(0, 500)}`, SYSEXITS.EX_DATAERR, undefined, `the Hub ${failed ? 'failed to carry out' : 'refused'} the call: ${JSON.stringify(said.slice(0, 200))}`);
    }
    const result = isRecord(answer) && isRecord(answer.result) ? answer.result : null, text = (Array.isArray(result?.content) ? result.content : []).flatMap((p) => (isRecord(p) && typeof p.text === 'string' ? [p.text] : [])).join('\n');
    if (result === null || !text) throw new NotReady(`Hub 对 ${name} 的答复没有文字内容`, SYSEXITS.EX_SOFTWARE, undefined, 'the answer of the Hub has no text');
    // The machine-readable answer is the result's structuredContent, which the Hub's tools declare (outputSchema): the text is written for a
    // reader and is not parsed here, so its wording can change without the compile losing the answer.
    return { failed: result.isError === true, text, envelope: isRecord(result.structuredContent) ? result.structuredContent : null };
  };
}
/** The Hub's answer about a run's inputs as they are now; null where the Hub has no such answer, the run is not the caller's, or it cannot be asked. */
export function hubInputsReader(origin: string, bearer: string): ReadInputs {
  return async (runId, workflow) => {
    const query = workflow === undefined ? '' : '?workflow=' + encodeURIComponent(workflow);
    try { const parsed = JSON.parse(Buffer.from(await hubGet(`${origin}/run-export/${encodeURIComponent(runId)}/inputs${query}`, bearer)).toString('utf8')); return isRecord(parsed) && parsed.schema === 'run-inputs@1' && parsed.run === runId ? parsed : null; }
    catch { return null; }
  };
}
/**
 * The build the devices of the booking run now, as the Hub just read it from them (decision 232): one name when every device answered the same,
 * nothing when the Hub could not read them all (the caller then takes what the Hub kept from the booking), and a refusal when they differ.
 */
export function buildReadNow(answer: Record<string, unknown> | null): string | undefined {
  const now = isRecord(answer?.devices) && Array.isArray(answer.devices.now) ? answer.devices.now.filter(isRecord) : [];
  return buildOfRows(now);
}
function buildOfRows(now: Record<string, unknown>[]): string | undefined {
  if (!now.length || now.some((row) => typeof row.build !== 'string' || !row.build)) return undefined;
  const distinct = [...new Set(now.map((row) => String(row.build)))];
  if (distinct.length > 1) throw ofKind({ kind: 'builds_differ', builds: now.map((row) => ({ device: String(row.label), build: String(row.build) })) }, new BookingRefusal('invalid_parameters', `当前预订内不同设备上报的构建版本不一致（${now.map((row) => `${String(row.label)}=${String(row.build)}`).join('、')}）`, '先在 test-bed 检查或统一设备版本，或在确认后显式指定 build 重试'));
  return distinct[0]!;
}
export function hubRunReader(origin: string, bearer: string): ReadRun {
  return async (runId) => {
    try { const parsed = JSON.parse(Buffer.from(await hubGet(`${origin}/run-export/${encodeURIComponent(runId)}/run`, bearer)).toString('utf8')); return isRecord(parsed) && isRecord(parsed.run) ? parsed.run : null; }
    catch (error) {
      if (error instanceof HubReplyError && (error.status === 403 || error.status === 404)) return null;
      throw ofKind(failureOf(error), new NotReady(error instanceof Error ? error.message : String(error), error instanceof HubReplyError ? httpStatusExitCode(error.status) : SYSEXITS.EX_UNAVAILABLE));
    }
  };
}
export function refusalWords(answer: ToolAnswer): string {
  const errors = Array.isArray(answer.envelope?.errors) ? answer.envelope.errors.filter(isRecord) : [];
  return errors.length ? errors.map((e) => `${String(e.message ?? e.code ?? '未说明')}${typeof e.path === 'string' && e.path ? `（位置 ${e.path}）` : ''}${typeof e.fix === 'string' && e.fix ? `；下一步：${e.fix}` : ''}`).join('；另：') : answer.text.split('\n')[0]!.slice(0, 600);
}
// What the client adds to its own words when the Hub does not answer: it tells to run the opening tool again, which is not what a release needs.
export const CLIENT_ADVICE = /；(?:读运行列表确认有没有创建运行，再重跑本工具|检查 --hub 和网络后重跑本工具)$/u;
export interface OpenedBooking { run: string; acquired: boolean; inventory: unknown }
/** The booking the open record names and whether this compile took it itself; a record that names no booking says nothing about one. */
export function openedBooking(record: unknown): OpenedBooking | null {
  if (!isRecord(record)) return null;
  const acquired = record.booking_acquired;
  if (acquired !== undefined && acquired !== true) failCall('invalid_parameters', `--open 里的 booking_acquired 是 ${JSON.stringify(acquired).slice(0, 40)}，只能是 true（没有这一项就是这次编译没有自己预订测试环境）`, '--open 写 open-compile.ts 写的文件，不手改');
  if (typeof record.booking === 'string' && RUN_ID.test(record.booking)) {
    return { run: record.booking, acquired: acquired === true, inventory: record.inventory };
  }
  if (acquired === true) failCall('invalid_parameters', '--open 说这次编译自己预订了测试环境，却没有写预订的运行编号（booking）', '--open 写 open-compile.ts 写的文件，不手改');
  return null;
}
/** What a launch of the flow was given to settle when it ends: the booking it names, and whether it took that booking itself. */
export interface GivenBooking { run: string; acquired: boolean }
/** The booking the options of a closing tool name (--booking, and with it --booking-acquired yes), or what is wrong with them. */
export function givenBookingOf(values: { booking?: string; 'booking-acquired'?: string }): { given: GivenBooking | null } | { problem: string; fix: string } {
  const acquired = values['booking-acquired'];
  if (acquired !== undefined && acquired !== 'yes') return { problem: '--booking-acquired 只能写 yes', fix: '这次启动自己预订了 --booking 的测试环境才写 --booking-acquired yes，不是就不写这个选项' };
  if (values.booking === undefined) return acquired === undefined ? { given: null } : { problem: '--booking-acquired 要和 --booking 一起写：它说的是 --booking 那份预订', fix: '写上 --booking，或不写 --booking-acquired' };
  if (!RUN_ID.test(values.booking)) return { problem: '--booking 不是运行编号', fix: '--booking 写这次启动给的 test-bed 预订运行的编号（run_ 开头）' };
  return { given: { run: values.booking, acquired: acquired === 'yes' } };
}
/**
 * The booking a launch settles when it ends. The open record names the booking the compile was opened under, which is the earlier launch's when a later launch
 * is given another one, and that one was settled when the earlier launch ended. A launch settles the booking it was given: when that is the record's, the record
 * says whether the compile took it itself; when it is another, the launch says so, and the inventory of the release is the default one, as in the release
 * request the test-bed skill gives. A launch given no booking settles the record's.
 */
export function settledBooking(recorded: OpenedBooking | null, given: GivenBooking | null): OpenedBooking | null {
  if (given === null || given.run === recorded?.run) return recorded;
  return { run: given.run, acquired: given.acquired, inventory: DEFAULT_DOCS.inventory };
}
/** `released_before`: the flow state already records the booking as released, so nothing was asked of the Hub. */
export type Settled = { run: string; state: 'released'; reason?: string } | { run: string; state: 'released_before' } | { run: string; state: 'kept'; asked: boolean; reason?: string } | { run: string; state: 'not_released'; reason: string } | { run: string; state: 'unknown'; reason: string };
/** What this account's view of the leases says about the booking: 'held' while a row of it is held by anyone, 'free' when the bed leases are listed and none is, null when the view cannot tell. */
async function bookingHeld(call: CallTool, run: string): Promise<'held' | 'free' | null> {
  let answer: ToolAnswer;
  try { answer = await call('list_task_packs', {}); } catch { return null; }
  if (answer.failed) return null;
  const context = isRecord(answer.envelope?.context) ? answer.envelope.context : null;
  const beds = (Array.isArray(context?.leases) ? context.leases.filter(isRecord) : []).filter((lease) => typeof lease.prefix === 'string' && lease.prefix.startsWith('bed/'));
  if (!beds.length) return null;
  const ended = (row: Record<string, unknown>) => typeof row.until === 'string' && Number.isFinite(Date.parse(row.until)) && Date.parse(row.until) <= Date.now();
  return beds.some((lease) => Array.isArray(lease.held) && lease.held.some((row) => isRecord(row) && row.run === run && !ended(row))) ? 'held' : 'free';
}
const withNote = (words: string, note: string) => words.length + note.length + 1 <= 300 ? `${words}；${note}` : `${words.slice(0, 300 - note.length - 2)}…；${note}`;
/** One start_run of the test-bed release action as the test-bed skill gives it: the booking is the predecessor and the booking released, with the inventory the compile was opened with. */
export async function releaseBooking(call: CallTool, run: string, inventory: string): Promise<Settled> {
  try {
    const answer = await call('start_run', { pack: 'test-bed', inputs: { inventory: { external: inventory } }, predecessor: run, parameters: { action: 'release', booking: run } });
    if (!answer.failed) return { run, state: 'released' };
    const words = refusalWords(answer).slice(0, 300);
    const errors = Array.isArray(answer.envelope?.errors) ? answer.envelope.errors.filter(isRecord) : [];
    if (!errors.some((error) => error.code === 'test-bed.not_holder')) return { run, state: 'not_released', reason: words };
    // test-bed says "not the holder" both of a booking that holds nothing any more (nothing is left to release) and of one that somebody else still
    // holds (an administrator or another member who names it): the answer does not tell them apart, so the Hub's lease view does, or nothing is claimed.
    const held = await bookingHeld(call, run);
    if (held === 'free') return { run, state: 'released', reason: words };
    return held === 'held'
      ? { run, state: 'not_released', reason: withNote(words, 'Hub 的租约视图里这个预订的设备仍被持有，没有释放') }
      : { run, state: 'unknown', reason: withNote(words, '这个账户读不到这个预订的设备在 Hub 里还被不被持有') };
  } catch (error) {
    // No answer to go by (no reply in time, no connection, an HTTP error, a broken body): whether the Hub released the booking is not known.
    return { run, state: 'unknown', reason: (error instanceof NotReady ? error.message.replace(CLIENT_ADVICE, '') : `释放没有做成：${error instanceof Error ? error.message : String(error)}`).slice(0, 300) };
  }
}
const readStdinRaw = async (): Promise<string[]> => { const chunks: Buffer[] = []; for await (const c of process.stdin) chunks.push(c as Buffer); return Buffer.concat(chunks).toString('utf8').split(/\r?\n/).map((l) => l.trim()); };
export const readStdinLines = async (): Promise<string[]> => (await readStdinRaw()).filter(Boolean);
// The three stdin lines are read by position (token, Plumb key, Jev key): a blank line stays a line, so an empty key does not move the next one up.
export async function readStdinByPosition(): Promise<string[]> { const lines = await readStdinRaw(); if (lines.at(-1) === '') lines.pop(); return lines; }

function installedVersion(skillsRoot: string, pack: string): string | null {
  const file = join(skillsRoot, pack, 'pack.json');
  try { const value = JSON.parse(readFileSync(file, 'utf8')); return isRecord(value) && typeof value.version === 'string' ? value.version : null; } catch { return null; }
}
/** The lowest version of another pack that the installed case-compile works with (tables/needed-packs.json, raised by hand: pack-files.ts); null when it names none. */
function neededVersion(skillsRoot: string, pack: string): string | null {
  try { const value = JSON.parse(readFileSync(join(skillsRoot, 'case-compile', 'tables', 'needed-packs.json'), 'utf8')); return isRecord(value) && typeof value[pack] === 'string' ? value[pack] : null; } catch { return null; }
}
const subjectInput = (subject: string) => (subject.startsWith('src:') ? { reference: subject } : { external: subject });
const runOf = (answer: ToolAnswer) => (isRecord(answer.envelope?.run) && typeof answer.envelope.run.run === 'string' ? (answer.envelope.run as Record<string, unknown>) : null);
const parseBedDevice = (key: string) => { const p = key.split('/'); return p.length === 3 && p[0] === 'bed' && p[1] && p[2] ? { bed: p[1], device: p[2], label: `${p[1]}/${p[2]}` } : null; };
const listFailure = (answer: ToolAnswer) => {
  const err = Array.isArray(answer.envelope?.errors) ? answer.envelope.errors.find(isRecord) : undefined;
  return ofKind(failureOfRefusal(answer.envelope?.errors), new BookingRefusal(err?.code === 'SOURCE_NOT_PERMITTED' ? 'permission_denied' : err?.code === 'SOURCE_ABSENT' ? 'not_found' : err?.code === 'SOURCE_READ_FAILED' && err.path === '/booking/run' ? 'invalid_parameters' : 'temporarily_unavailable', String(err?.message ?? '未能读取当前账户预订的工作流文档'), String(err?.fix ?? '请检查预订编号和工作流分配')));
};
// A judging service needs its configured inputs (Plumb's address and key on line 2, Jev's key on line 3), decision 262: whether it answers is found where a judgment is asked of it, and how it
// reports its own state is its own business. Until 2026-12-18 a compile also asked Plumb for its status and read the model list of the answer: Plumb 0.6.0 reported a
// ready service in other fields, and no compile with the default judge could be opened.
export function plumbProblems(plumb: { url?: string; key?: string }): string[] {
  const missing = [
    ...(!plumb.key?.trim() || PLUMB_KEY_PLACEHOLDER.test(plumb.key) ? ['缺密钥 PLUMB_API_KEY'] : []),
    ...(!plumb.url?.trim() || PLUMB_KEY_PLACEHOLDER.test(plumb.url) ? ['缺地址 PLUMB_URL'] : []),
  ];
  return missing.length ? [`Plumb 模型未配置（${missing.join('、')}）`] : [];
}
/** What of the settings of a judge is missing first, for people. */
export const missingSetting = (judge: 'plumb' | 'jev', plumb?: { url?: string; key?: string }): Failure => ({ kind: 'key_missing', key: judge === 'jev' ? 'JEV_API_KEY' : !plumb?.key?.trim() || PLUMB_KEY_PLACEHOLDER.test(plumb.key) ? 'PLUMB_API_KEY' : 'PLUMB_URL' });
export const jevProblems = (jev: { key: string }): string[] => (jev.key === '' || PLUMB_KEY_PLACEHOLDER.test(jev.key) ? ['Jev 服务未配置（缺密钥 JEV_API_KEY）；向管理员申请并保存为客户端密钥 JEV_API_KEY 后重跑'] : []);
async function checkReadiness(packs: Array<Record<string, unknown>>, skillsRoot: string, plumb?: PlumbJudge, jev?: { key: string }): Promise<void> {
  const workflow: string[] = [], kinds: Failure[] = [];
  for (const pack of ['recompose', 'case-compile']) {
    const pub = packs.find((row) => row.id === pack);
    if (!pub) { workflow.push(`当前账户没有分配 ${pack} 工作流；下一步：请管理员为该账户或所在团队分配 ${pack}（Hub 上还没有发布时先发布）`); kinds.push({ kind: 'workflow_missing', workflow: pack }); continue; }
    const needed = neededVersion(skillsRoot, pack);
    if (needed !== null && String(pub.version).localeCompare(needed, 'en', { numeric: true }) < 0) { workflow.push(`Hub 发布的 ${pack} 是 ${String(pub.version)}，本机 case-compile ${installedVersion(skillsRoot, 'case-compile')} 至少需要 ${pack} ${needed}；下一步：请管理员在 Hub 上发布 ${pack} ${needed} 或更新的版本，重装 ${pack} skill 后再开编译`); kinds.push({ kind: 'workflow_old', workflow: pack, version: String(pub.version), needed }); continue; }
    const local = installedVersion(skillsRoot, pack);
    if (local === null) workflow.push(`本机没有装 ${pack} skill（${join(skillsRoot, pack)}）；下一步：用户用客户端的 skill 安装从 Hub 装上 ${pack} skill ${String(pub.version)}（Hub 发布的版本），再开编译`);
    else if (local !== pub.version) workflow.push(`本机 ${pack} skill 是 ${local}，Hub 发布的是 ${String(pub.version)}；下一步：重装 ${String(pub.version)} 再开编译`);
    if (local !== pub.version) kinds.push({ kind: 'skill_other', workflow: pack, needed: String(pub.version), ...(local === null ? {} : { version: local }) });
  }
  const plumbCheck = plumb ? plumbProblems(plumb) : [], jevCheck = jev ? jevProblems(jev) : [], problems = [...workflow, ...plumbCheck, ...jevCheck];
  if (!problems.length) return;
  throw ofKind(kinds[0] ?? missingSetting(plumbCheck.length ? 'plumb' : 'jev', plumb), new NotReady(problems.join('；另：'), workflow.length ? SYSEXITS.EX_UNAVAILABLE : SYSEXITS.EX_CONFIG, workflow.length ? 'not_ready' : 'missing_key'));
}
function bookingDocuments(value: unknown, options: Partial<OpenOptions>, bookingRun?: Record<string, unknown> | null, environments: readonly string[] = []): CompileDocuments {
  if (value === undefined) {
    for (const slot of ['contract', 'inventory', 'profile'] as const) {
      const requested = options[slot];
      if (requested !== undefined && !/^doc:doc:[a-z][a-z0-9-]{0,63}(@[0-9a-f]{64})?$/.test(requested)) {
        throw new NotReady(`--${slot} 不是命名文档；写 doc:doc:<名字>`, SYSEXITS.EX_USAGE);
      }
    }
    return {
      contract: options.contract ?? DEFAULT_DOCS.contract,
      inventory: options.inventory ?? DEFAULT_DOCS.inventory,
      profile: options.profile ?? DEFAULT_DOCS.profile,
    };
  }
  const unset: Failure = { kind: 'executor_unset', ...(environments.length ? { bed: environments.join('、') } : {}) };
  if (!Array.isArray(value) || !value.length) throw ofKind(unset, new BookingRefusal('temporarily_unavailable', '没有找到覆盖本次预订资源的启用执行器', '请确认预订仍有效，并请管理员检查执行器登记'));
  if (value.length !== 1) throw ofKind(unset, new BookingRefusal('temporarily_unavailable', '覆盖本次预订的执行器声明了不同的文档', '请管理员检查这些登记后再开编译'));
  const row = value[0], labels = { contract: '执行器规则', inventory: '设备清单', profile: '测试环境配置' };
  // A member's model cannot register the documents of an executor: the refusal names the environment and says who does what where, in the words of the command the administrator runs.
  const unregistered = (['contract', 'profile'] as const).filter((slot) => typeof row?.inputs?.[slot] !== 'string');
  if (unregistered.length) throw ofKind(unset, new BookingRefusal('temporarily_unavailable', `${environments.length ? `测试环境 ${environments.join('、')}` : '这次预订的测试环境'}的执行器没有登记${unregistered.map((slot) => labels[slot]).join('和')}的文档`, '请管理员在 Hub 所在的机器上运行 circle-hub executor documents <执行器> contract=<文档名> profile=<文档名>（<执行器> 写覆盖这套测试环境的执行器的名字），或在控制台的“连接”页填写，再开编译'));
  const bookedInv = Array.isArray(bookingRun?.sources) ? bookingRun.sources.find((s) => isRecord(s) && s.slot === 'inventory' && typeof s.external === 'string')?.external : undefined;
  const read = (slot: keyof CompileDocuments): string => {
    const ref = slot === 'inventory' ? (row?.manifest ?? row?.inputs?.inventory ?? (typeof bookedInv === 'string' ? bookedInv : undefined)) : row?.inputs?.[slot];
    if (typeof ref !== 'string') throw ofKind(unset, new BookingRefusal('temporarily_unavailable', '预订绑定的命名文档与执行器登记的清单摘要无法唯一对应', '请管理员检查清单登记，再用相应清单预订'));
    const [name, revision] = ref.split('@');
    if (!revision) throw ofKind(unset, new BookingRefusal('not_found', `${labels[slot]}文档 ${name} 没有已发布的修订`, `请管理员发布 ${name} 后再开编译`));
    const requested = options[slot];
    if ((options.reuse || options.later) && slot !== 'inventory' && requested?.match(/^(.+)@[0-9a-f]{64}$/)?.[1] === name) return requested;
    if (requested !== undefined && requested !== name && requested !== ref) throw ofKind({ kind: 'arguments' }, new BookingRefusal('invalid_parameters', `--${slot} 与本次预订的${labels[slot]}文档不符`, `请使用 ${ref}，或省略该参数`));
    return ref;
  };
  return { contract: read('contract'), inventory: read('inventory'), profile: read('profile') };
}
function ownBedRows(envelope: Record<string, unknown> | null): Array<{ run: string; key: string }> {
  const rows: Array<{ run: string; key: string }> = [], ctx = isRecord(envelope?.context) ? envelope.context : null;
  for (const lease of Array.isArray(ctx?.leases) ? ctx.leases.filter(isRecord) : []) if (typeof lease.prefix !== 'string' || lease.prefix.startsWith('bed/')) {
    for (const row of Array.isArray(lease.held) ? lease.held.filter(isRecord) : []) {
      if (row.mine !== true || typeof row.run !== 'string' || !RUN_ID.test(row.run) || typeof row.key !== 'string' || !row.key.startsWith('bed/')) continue;
      if (typeof row.until === 'string' && Number.isFinite(Date.parse(row.until)) && Date.parse(row.until) <= Date.now()) continue;
      rows.push({ run: row.run, key: row.key });
    }
  }
  return rows;
}
function activeBookingsOf(envelope: Record<string, unknown> | null) {
  const byRun = new Map<string, { beds: Set<string>; devices: Set<string> }>();
  for (const row of ownBedRows(envelope)) {
    const dev = parseBedDevice(row.key), bed = dev?.bed ?? /^bed\/([^/]+)$/.exec(row.key)?.[1];
    if (!bed) continue;
    const g = byRun.get(row.run) ?? { beds: new Set<string>(), devices: new Set<string>() };
    g.beds.add(bed);
    if (dev) g.devices.add(dev.label);
    byRun.set(row.run, g);
  }
  return byRun;
}

/** A booking's frozen test-bed manifest identifies its devices under test by type. Undefined means no role proof; an empty list refuses an inconsistent booking. */
function bookedTargets(booking: string, envelope: Record<string, unknown> | null, run: Record<string, unknown> | null): string[] | undefined {
  if (run && (run.run !== undefined && run.run !== booking || typeof run.pack === 'string' && run.pack.split('@')[0] !== 'test-bed')) return [];
  const documents = envelope?.booking_documents;
  const document = Array.isArray(documents) && documents.length === 1 && isRecord(documents[0]) ? documents[0].manifest : undefined;
  const inventory = typeof document === 'string' ? /^doc:doc:[a-z][a-z0-9-]{0,63}@([a-f0-9]{64})$/.exec(document)?.[1] : undefined;
  const groups = Array.isArray(run?.groups) ? run.groups : [];
  if (!groups.some(g => isRecord(g) && isRecord(g.manifest) && g.manifest.schema !== undefined)) return;
  const group = groups.length === 1 && isRecord(groups[0]) ? groups[0] : null;
  const bindings = Array.isArray(run?.sources) ? run.sources.filter(s => isRecord(s) && s.slot === 'inventory') : [];
  if (!inventory || run?.run !== booking || typeof run.pack !== 'string' || run.pack.split('@')[0] !== 'test-bed' ||
      group?.action !== 'acquire' || group.inventory !== inventory || bindings.length !== 1 ||
      bindings[0].external !== document || bindings[0].reference !== 'src:' + inventory) return [];
  const manifest = parseManifest(group.manifest);
  if (!manifest.ok) return [];
  const held = activeBookingsOf(envelope).get(booking);
  if (held?.beds.size !== 1) return [];
  const bed = manifest.beds.find(b => held.beds.has(b.name));
  if (!bed || (typeof group.bed === 'string' && group.bed !== bed.name)) return [];
  const targets = bed.devices.filter(device => device.type === 'load-balancer').map(device => `${bed.name}/${device.name}`);
  const grants = new Set((Array.isArray(run.leases) ? run.leases.filter(isRecord) : []).flatMap(grant =>
    (grant.op === undefined || grant.op === 'acquire') && Array.isArray(grant.keys) ? grant.keys : []));
  return targets.every(label => grants.has('bed/' + label)) ? targets : [];
}

/** What the Hub has just read of the devices under test of a booking: the build of each, or the names of those (`missing`) that it read none of. None is named where the answer is not of this booking and its devices. `unread`: what the Hub says of the devices that it did not read. */
export type TargetBuilds = ({ builds: Array<{ label: string; build: string }> } | { builds: null; missing: string[] }) & { unread?: string };
/** Use only observations of the current booking, with a reading of every declared target. */
export function currentTargetBuilds(booking: string, envelope: Record<string, unknown> | null, fresh: Record<string, unknown>, bookingRun: Record<string, unknown> | null): TargetBuilds {
  return buildReadings(booking, envelope, fresh, bookedTargets(booking, envelope, bookingRun));
}
function buildReadings(booking: string, envelope: Record<string, unknown> | null, fresh: Record<string, unknown>, targets: string[] | undefined): TargetBuilds {
  const held = activeBookingsOf(envelope).get(booking)?.devices, read = held === undefined ? null : readingsOf(fresh, booking, held), said = unreadOf(fresh), unread = said === undefined ? {} : { unread: said };
  const none = { builds: null, missing: [], ...unread };
  if (read === null || held === undefined) return none;
  const of = (labels: readonly string[]): TargetBuilds => {
    const missing = labels.filter((label) => typeof read.get(label) !== 'string');
    return missing.length ? { builds: null, missing, ...unread } : { builds: labels.map((label) => ({ label, build: read.get(label)! })), ...unread };
  };
  // Older runs may not contain the typed manifest. Which devices are under test is not known then, so their original complete-reading requirement still applies.
  if (targets === undefined) { const all = of([...read.keys()]); return read.size && said === undefined && isRecord(fresh.devices) && typeof fresh.devices.changed === 'boolean' && all.builds ? all : none; }
  // A test host that was not read is no question of the build. Until 3.43.1 one that was switched off kept a compile from being opened, although both devices under test had been read.
  return targets.length && targets.every((label) => held.has(label)) ? of(targets) : none;
}
/** Names the devices under test that have no build, with what the Hub says of those it did not read. `targets`: all of them, for where it is not known which were not read. */
const targetsUnread = ({ missing, unread }: { missing: string[]; unread?: string }, targets: readonly string[]): BookingRefusal =>
  ofKind({ kind: 'build_unread', devices: missing.length ? missing : [...targets] }, new BookingRefusal('temporarily_unavailable', `${missing.length ? `没有读到被测设备 ${missing.join('、')} 的构建` : '未读到本次预订下所有被测设备的构建'}${unread === undefined ? '' : `：${unread}`}`, '检查设备读取通道'));
/** What people are told of the devices that the Hub did not read where the compile goes on: they are none under test. */
export const hostsUnread = (said: string): string => `测试主机没有都读到：${said}`;

const observationMap = (envelope: Record<string, unknown> | null) => new Map(
  (isRecord(envelope?.context) && Array.isArray(envelope.context.observations) ? envelope.context.observations.filter(isRecord) : [])
    .filter((r) => typeof r.label === 'string' && typeof r.build === 'string' && r.build)
    .map((r) => [String(r.label), { build: String(r.build), at: typeof r.observed_at === 'string' ? r.observed_at : '' }] as const),
);
function resolveBookedBuild(booking: string, listed: Record<string, unknown> | null, runRecord: Record<string, unknown> | null): string {
  const labels = new Set(activeBookingsOf(listed).get(booking)?.devices ?? []), ptrToLabel = new Map<string, string>();
  const group = Array.isArray(runRecord?.groups) && isRecord(runRecord.groups[0]) ? runRecord.groups[0] : null;
  const beds = isRecord(group?.manifest) && Array.isArray(group.manifest.beds) ? group.manifest.beds : [], manifestInv = typeof group?.inventory === 'string' ? group.inventory : undefined;
  for (const lease of Array.isArray(runRecord?.leases) ? runRecord.leases.filter(isRecord) : []) if (lease.op !== 'release') for (const key of Array.isArray(lease.keys) ? lease.keys : []) {
    const dev = typeof key === 'string' ? parseBedDevice(key) : null;
    if (!dev) continue;
    labels.add(dev.label);
    const bi = beds.findIndex((b) => isRecord(b) && b.name === dev.bed), devs = bi >= 0 && isRecord(beds[bi]) && Array.isArray((beds[bi] as Record<string, unknown>).devices) ? (beds[bi] as Record<string, unknown>).devices as unknown[] : [];
    const di = devs.findIndex((d) => isRecord(d) && d.name === dev.device);
    if (bi >= 0 && di >= 0) ptrToLabel.set(`/beds/${bi}/devices/${di}`, dev.label);
  }
  const perDevice = new Map<string, { build: string; at: string }>(), obs = observationMap(listed);
  for (const c of Array.isArray(runRecord?.device_observations) ? runRecord.device_observations.filter(isRecord) : []) {
    const q = isRecord(c.qualifier) ? c.qualifier : null, st = isRecord(c.statement) && isRecord(c.statement.data) ? c.statement.data : null;
    if (q?.provenance !== 'observed' || !st || typeof st.build !== 'string' || !st.build || (manifestInv && typeof st.inventory === 'string' && st.inventory !== manifestInv)) continue;
    const label = typeof st.label === 'string' && st.label ? st.label : (typeof st.device === 'string' ? ptrToLabel.get(st.device) : undefined);
    if (label && (!labels.size || labels.has(label))) perDevice.set(label, { build: st.build, at: typeof st.observed_at === 'string' ? st.observed_at : typeof q.collected_at === 'string' ? q.collected_at : '' });
  }
  for (const l of labels) if (!perDevice.has(l) && obs.has(l)) perDevice.set(l, obs.get(l)!);
  const distinct = [...new Set([...perDevice.values()].map((v) => v.build))];
  if (!distinct.length) throw ofKind({ kind: 'build_unread', devices: [...labels] }, new BookingRefusal('temporarily_unavailable', '当前预订下的设备还没有上报在装构建版本', '先用 test-bed 对该预订做一次设备版本探测，或确认设备可达后重试'));
  if (distinct.length > 1) throw ofKind({ kind: 'builds_differ', builds: [...perDevice].map(([device, { build }]) => ({ device, build })) }, new BookingRefusal('invalid_parameters', `当前预订内不同设备上报的构建版本不一致（${[...perDevice.entries()].map(([l, v]) => `${l}=${v.build}${v.at ? `（${v.at}）` : ''}`).join('、')}）`, '先在 test-bed 检查或统一设备版本，或在确认后显式指定 build 重试'));
  return distinct[0]!;
}
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const firstStr = (...vs: unknown[]) => vs.map(str).find((x): x is string => x !== undefined);
async function readSubjectBinding(call: CallTool, subject: string, packs: Array<Record<string, unknown>>) {
  const labels: string[] = []; let boundProduct: string | undefined, version: string | undefined;
  const inspectNode = async (reference: string) => {
    const got = await call('get_nodes', { reference });
    if (got.failed) { const err = Array.isArray(got.envelope?.errors) ? got.envelope.errors.find(isRecord) : undefined; if (err?.code === 'SOURCE_NOT_PERMITTED') throw ofKind({ kind: 'mind_map_unreadable' }, new BookingRefusal('permission_denied', String(err.message ?? '当前账户无权读取该脑图来源'), String(err.fix ?? '请检查脑图来源权限后重试'))); return; }
    const c = isRecord(got.envelope?.content) ? got.envelope.content : null, st = isRecord(c?.structure) ? c.structure : null;
    const doc = typeof c?.text === 'string' && c.text.trim().startsWith('{') ? (() => { try { const v = JSON.parse(c.text); return isRecord(v) ? v : null; } catch { return null; } })() : null;
    const rd = isRecord(doc?.root) && isRecord(doc.root.data) ? doc.root.data : null;
    // The product line and the version line of a source are what the Hub says of it (the binding it keeps for the source). Members
    // of the document's own JSON are not: a mind map file's top-level `version` is the version of its file format.
    boundProduct ??= firstStr(c?.product, st?.product);
    version ??= firstStr(c?.version, st?.version);
    const meta = isRecord(st?.meta) ? st.meta : isRecord(c?.meta) ? c.meta : null, root = isRecord(meta?.root) ? meta.root : null;
    labels.push(...[root?.title, root?.id, meta?.title, st?.title, rd?.text].map(str).filter((x): x is string => x !== undefined));
  };
  if (subject.startsWith('src:')) await inspectNode(subject);
  else if (subject.startsWith('agile:mindmap:') && packs.some((p) => p.id === 'source-read')) {
    const read = await call('start_run', { pack: 'source-read', inputs: { mindmap: { external: subject } } });
    const src = Array.isArray(runOf(read)?.sources) ? (runOf(read)!.sources as unknown[]).filter(isRecord).find((s) => s.slot === 'mindmap' || s.role === 'subject') : undefined;
    if (!read.failed && src) { boundProduct ??= str(src.product); if (str(src.label)) labels.push(str(src.label)!); if (typeof src.reference === 'string' && src.reference.startsWith('src:')) await inspectNode(src.reference); }
  }
  return { boundProduct, version, labels };
}
async function resolveProductAndVersion(call: CallTool, packs: Array<Record<string, unknown>>, options: OpenOptions, reuseRun: Record<string, unknown> | null): Promise<{ product?: string; version?: string; undecided?: string[] }> {
  const reuseVer = str(reuseRun?.version);
  if (options.product !== undefined) return { product: options.product, version: options.version ?? reuseVer };
  if (str(reuseRun?.product)) return { product: str(reuseRun!.product)!, version: options.version ?? reuseVer };
  const prodList = (id: string) => { const p = packs.find((row) => row.id === id); return Array.isArray(p?.products) ? p.products.filter((x): x is string => typeof x === 'string' && x.length > 0) : []; };
  const cc = prodList('case-compile'), rc = prodList('recompose'), aliases = new Map<string, string[]>();
  let candidates = cc.length && rc.length ? cc.filter((p) => rc.includes(p)) : (cc.length ? cc : rc);
  if (!candidates.length) candidates = [...new Set(packs.filter((p) => p.kind === 'product' && typeof p.id === 'string').map((p) => String(p.id)))];
  for (const id of candidates) { const p = packs.find((row) => row.kind === 'product' && row.id === id); aliases.set(id, [id, ...(typeof p?.title === 'string' ? [p.title] : []), ...(Array.isArray(p?.names) ? p.names.filter((x): x is string => typeof x === 'string') : [])]); }
  const hint = await readSubjectBinding(call, options.later?.source ?? options.source ?? options.subject, packs), version = options.version ?? hint.version ?? reuseVer;
  if (hint.boundProduct) {
    if (candidates.length && !candidates.includes(hint.boundProduct)) throw ofKind({ kind: 'product_none' }, new BookingRefusal('permission_denied', `脑图来源绑定产品 ${hint.boundProduct}，当前账户名下未分配该产品线的工作流`, '请联系管理员为账户或团队分配对应产品线后重试'));
    return { product: hint.boundProduct, version };
  }
  if (!candidates.length) throw ofKind({ kind: 'product_none' }, new BookingRefusal('permission_denied', '当前账户名下没有绑定可用产品线，无法确定这次编译的产品', '请管理员为工作流或账户分配产品线，或在启动时明确指定产品后重试'));
  const matched = candidates.filter((id) => hint.labels.some((label) => (aliases.get(id) ?? [id]).some((a) => new RegExp('^' + a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=$|[^A-Za-z0-9_-])', 'i').test(label))));
  if (matched.length === 1) return { product: matched[0]!, version };
  // Several names and nothing in the source to choose by: the Hub is asked before the user. The names may all be one line's, and a
  // build belongs to the lines that have it, so start_run settles the line whenever one line is left (openCompile); only when it
  // answers that the line is not settled does the user choose.
  if (candidates.length > 1) return { version, undecided: candidates };
  return { product: candidates[0]!, version };
}
/** The question for the user when neither the source nor the Hub settles the product line of a compile. */
const productDecision = (candidates: readonly string[]): OpenDecision => new OpenDecision('product', 'The mind map and the build do not tell which product this compile is for. Which one is it?', candidates.map((p) => ({ product: p })), 'Start compile-flow again with product set to the product that the user chose. The other arguments stay the same');
/** The Hub's answer that the product line of a run is not settled: start_run's refusal at /product. */
const lineUnsettled = (answer: ToolAnswer): boolean => Boolean(answer.failed) && Array.isArray(answer.envelope?.errors) && answer.envelope.errors.some((error) => isRecord(error) && error.path === '/product');
async function requireInstaller(call: CallTool, booking: string) {
  const install = await call('list_task_packs', { booking: { run: booking, workflow: 'bed-install' } });
  if (install.failed) throw listFailure(install);
  const docs = install.envelope?.booking_documents;
  if (Array.isArray(docs) && !docs.length) {
    throw new BookingRefusal('temporarily_unavailable', '没有覆盖本次预订的已启用装构建执行器，未能确认版本切换', '等管理员登记执行器');
  }
  if (!Array.isArray(docs) || docs.length !== 1 || !isRecord(docs[0]) || typeof docs[0].manifest !== 'string') {
    throw new BookingRefusal('temporarily_unavailable', '本次预订没有唯一可用的装构建执行器清单', '请管理员检查 bed-install 执行器的清单和预订覆盖范围');
  }
}

/** Look only at install runs of this booking. A continuation never submits an install request. `unread`: what the Hub says of the devices of the booking that it did not read, none of them under test. */
async function checkTargetBuild(call: CallTool, options: Partial<OpenOptions>, booking: string, listed: ToolAnswer, readRun: ReadRun): Promise<{ installation?: InstallReceipt; unread?: string }> {
  if (options.installRun !== undefined && (!options.build || !options.booking || !RUN_ID.test(options.installRun))) {
    throw new NotReady('--install-run 需要装构建运行号和同次的 --booking、--build', SYSEXITS.EX_USAGE);
  }
  const held = activeBookingsOf(listed.envelope).get(booking);
  let run = options.installRun;
  if (!run && options.readSuccessors) {
    const installs = parseSuccessors(await options.readSuccessors(booking), booking)
      .filter(row => row.pack.split('@')[0] === 'bed-install');
    if (installs.length > 1) throw ofKind({ kind: 'arguments' }, new BookingRefusal('invalid_parameters', '本次预订下有多次装构建运行', '在 install_run 写明本次目标构建对应的运行号'));
    run = installs[0]?.run;
  }
  if (run) {
    const record = await readRun(run);
    const group = Array.isArray(record?.groups) ? record.groups[0] : null;
    const request = isRecord(group) && isRecord(group.request) ? group.request : undefined;
    const target = options.build ?? str(request?.build);
    if (!target) throw new BookingRefusal('temporarily_unavailable', '本次装构建运行缺少目标构建', '检查原安装请求和运行号');
    const binding = installBinding(run, booking, target, record);
    if (!held || !binding.devices.every(device => held.devices.has(binding.bed + '/' + device))) {
      throw new BookingRefusal('not_found', '原预订没有持有装构建清单里的全部设备', '检查原预订和装构建运行');
    }
    const jobs = await options.readJobs?.(run);
    if (isRecord(jobs) && jobs.schema === 'run-jobs@1' && jobs.run === run && Array.isArray(jobs.jobs) && !jobs.jobs.length) {
      await requireInstaller(call, booking);
    }
    const job = verifiedInstallJob(binding, jobs);
    const fresh = await options.inputsNow?.(booking) ?? null, unread = unreadOf(fresh);
    verifyInstalledBuild(binding, fresh);
    const rows = listed.envelope?.booking_documents;
    if (!Array.isArray(rows) || rows.length !== 1 || !isRecord(rows[0]) || typeof rows[0].manifest !== 'string' ||
        !rows[0].manifest.endsWith('@' + binding.inventory)) {
      throw ofKind({ kind: 'executor_unset' }, new BookingRefusal('temporarily_unavailable', '没有唯一的用例执行器绑定到装构建时的清单', '请管理员检查用例执行器覆盖的设备和清单修订'));
    }
    return { installation: { run, job, build: target }, ...(unread === undefined ? {} : { unread }) };
  }
  const build = options.build;
  if (!build || !options.inputsNow) return {};
  const fresh = await options.inputsNow(booking);
  if (!isRecord(fresh?.devices)) {
    if (Array.isArray(listed.envelope?.booking_documents) && !listed.envelope.booking_documents.length) {
      throw ofKind({ kind: 'executor_unset' }, new BookingRefusal('temporarily_unavailable', '没有覆盖本次预订的已启用用例执行器，未取得设备构建读数', '等管理员登记执行器'));
    }
    throw ofKind({ kind: 'build_unread', devices: [...held?.devices ?? []] }, new BookingRefusal('temporarily_unavailable', '无法确认预订设备当前的构建', '请检查预订和设备读取通道'));
  }
  const bookingRun = await readRun(booking);
  const read = currentTargetBuilds(booking, listed.envelope, fresh, bookingRun);
  if (read.builds === null) throw targetsUnread(read, bookedTargets(booking, listed.envelope, bookingRun) ?? [...held?.devices ?? []]);
  if (read.builds.every(row => sameBuild(row.build, build))) return read.unread === undefined ? {} : { unread: read.unread };
  await requireInstaller(call, booking);
  throw ofKind({ kind: 'build_other', build }, new BookingRefusal('temporarily_unavailable', `设备构建与目标 ${build} 不同`, '沿用本次预订，通过 bed-install 安装目标构建，再带 install_run 启动编译'));
}

/**
 * What the booking of a launch is to the round that is under way, where it is another one than the round's. `over`: the round's is not held any more, released or past its time, and the other holds every device that it held, with the build of the
 * compile on those under test. As long as the round's is held, nothing is asked about the other. `documents`: an administrator has registered other documents for these devices since. The Hub sends them no workbook of a run that is
 * bound to the ones before (2026-12-20), so the round needs runs of its own under the new ones.
 * `newer`: the documents of the devices of the booking that is held of which the Hub has another revision than the round is bound to. `refused`: why the Hub gives none for the round's booking although that is held. The device list is that of the
 * booking, and no executor may be registered on it any more: the Hub says in its own words which of the two is behind and who can put it right, and sends no workbook for the booking until then.
 */
export interface RoundBooking { schema: 'round-booking@1'; over: boolean; documents?: true; newer?: NewerDocument[]; refused?: { fact: string; next_action: string }; /** What people are told beside this, a line each. */ notes?: string[] }
export interface NewerDocument { slot: DocumentSlot; document: string }
/** The documents of the devices of a booking that is held, where the Hub names one for each slot and it is another revision than that of the round. */
function newerDocuments(listed: ToolAnswer, open: Record<string, unknown>): NewerDocument[] {
  const rows = listed.envelope?.booking_documents, inputs = Array.isArray(rows) && rows.length === 1 && isRecord(rows[0]) ? rows[0].inputs : undefined;
  return DOCUMENT_SLOTS.flatMap((slot) => { const document = isRecord(inputs) ? inputs[slot] : undefined; return typeof document === 'string' && document.includes('@') && typeof open[slot] === 'string' && document !== open[slot] ? [{ slot, document }] : []; });
}
/** The devices that a booking took, by its run, and an environment that was taken as a whole. */
const taken = (run: Record<string, unknown> | null): Set<string> => new Set((Array.isArray(run?.leases) ? run.leases.filter(isRecord) : []).flatMap((grant) => ((grant.op === undefined || grant.op === 'acquire') && Array.isArray(grant.keys) ? grant.keys.flatMap((key) => /^bed\/([^/]+(?:\/[^/]+)?)$/.exec(String(key))?.[1] ?? []) : [])));
export async function roundBooking(call: CallTool, open: Record<string, unknown>, booking: string, readRun: ReadRun, inputsNow: ReadInputs): Promise<RoundBooking> {
  const schema = 'round-booking@1' as const, before = String(open.booking), listed = (run: string): Promise<ToolAnswer> => call('list_task_packs', { booking: { run, workflow: 'case-compile' } });
  const old = await listed(before), said = Array.isArray(old.envelope?.errors) ? old.envelope.errors.filter(isRecord).find((error) => error.path === '/booking/run') : undefined;
  if (old.failed && said === undefined) throw listFailure(old);
  const newer = (listed: ToolAnswer): Pick<RoundBooking, 'newer'> => { const rows = newerDocuments(listed, open); return rows.length ? { newer: rows } : {}; };
  if (said === undefined) return { schema, over: false, ...newer(old) };
  if (said.code !== 'SOURCE_ABSENT') return { schema, over: false, refused: { fact: String(said.message ?? ''), next_action: String(said.fix ?? '') } };
  const now = await listed(booking);
  if (now.failed) throw listFailure(now);
  const run = await readRun(booking), had = [...taken(await readRun(before))], has = taken(run), missing = had.filter((label) => !has.has(label)), beds = [...new Set(had.map((label) => label.split('/')[0]!))];
  if (!had.length || missing.length) throw ofKind({ kind: 'booking_other', bed: beds.join('、'), ...([...has].some((label) => beds.includes(label.split('/')[0]!)) ? { devices: missing } : {}) }, new BookingRefusal('invalid_parameters', `--booking ${booking} 没有占着这次编译用的设备 ${missing.join('、')}`, '预订同一套测试环境后重试'));
  const { unread } = await checkTargetBuild(call, { build: String(open.build), inputsNow }, booking, now, readRun);
  const bindings = now.envelope?.booking_documents, documents = bindings === undefined ? open : bookingDocuments(bindings, {}, run, beds), named = (ref: unknown): string => String(ref).split('@')[0]!;
  const others = documents.inventory !== open.inventory || named(documents.contract) !== named(open.contract) || named(documents.profile) !== named(open.profile);
  return { schema, over: true, ...(others ? { documents: true as const } : newer(now)), ...(unread === undefined ? {} : { notes: [hostsUnread(unread)] }) };
}
/** The documents that the Hub has now for the devices of the booking that a round is under, where they are not those of the round. Empty where the booking is over, or the Hub does not say. */
export async function newerDocumentsOf(input: { hub: string; bearer: string; open: Record<string, unknown> }): Promise<NewerDocument[]> {
  const listed = await hubTools(parseHubOrigin(input.hub), input.bearer)('list_task_packs', { booking: { run: String(input.open.booking), workflow: 'case-compile' } });
  return listed.failed ? [] : newerDocuments(listed, input.open);
}
export async function roundBookingOf(input: { hub: string; bearer: string; open: Record<string, unknown>; booking: string }): Promise<RoundBooking> {
  const origin = parseHubOrigin(input.hub);
  return roundBooking(hubTools(origin, input.bearer), input.open, input.booking, hubRunReader(origin, input.bearer), hubInputsReader(origin, input.bearer));
}

export async function resolveCompileContext(call: CallTool, options: OpenOptions, skillsRoot: string, plumb?: PlumbJudge, jev?: { key: string }, readRun: ReadRun = async () => null): Promise<{ installation?: InstallReceipt; booking: string; product?: string; build: string; version?: string; documents: CompileDocuments; undecided?: string[]; unread?: string }> {
  const pickActiveBooking = async (): Promise<string> => {
    const overview = await call('list_task_packs', {});
    if (overview.failed) throw listFailure(overview);
    const active = activeBookingsOf(overview.envelope);
    if (!active.size) { await checkReadiness(Array.isArray(overview.envelope?.packs) ? overview.envelope.packs.filter(isRecord) : [], skillsRoot); throw ofKind({ kind: 'booking_none' }, new BookingRefusal('not_found', '当前账户名下没有生效的测试环境预订', '请先用 test-bed 预订一套测试环境，或在启动时写明预订号')); }
    if (active.size > 1) { const obs = observationMap(overview.envelope); throw new OpenDecision('booking', 'This account holds several bookings of test environments. Which one is this compile to use?', [...active.entries()].map(([run, g]) => { const builds = [...new Set([...g.devices].map((d) => obs.get(d)?.build).filter((b): b is string => Boolean(b)))], devices = [...g.devices].map((d) => (g.beds.size > 1 ? d : d.split('/').at(-1)!)); return { booking: run, beds: [...g.beds], devices, builds }; }), 'Start compile-flow again with booking set to the booking of the option that the user chose. The other arguments stay the same'); }
    return [...active.keys()][0]!;
  };
  let booking = options.booking;
  let fellBack = false;
  if (booking === undefined) booking = await pickActiveBooking();
  let listedAnswer = await call('list_task_packs', { booking: { run: booking, workflow: 'case-compile' } });
  if (
    listedAnswer.failed && options.bookingFallback && options.booking !== undefined &&
    Array.isArray(listedAnswer.envelope?.errors) &&
    listedAnswer.envelope.errors.some((error) => isRecord(error) && error.code === 'SOURCE_ABSENT' && error.path === '/booking/run')
  ) {
    booking = await pickActiveBooking();
    fellBack = booking !== options.booking;
    listedAnswer = await call('list_task_packs', { booking: { run: booking, workflow: 'case-compile' } });
  }
  if (listedAnswer.failed) throw listFailure(listedAnswer);
  if (Array.isArray(listedAnswer.envelope?.booking_documents) && !listedAnswer.envelope.booking_documents.length) {
    const active = activeBookingsOf(listedAnswer.envelope);
    const addressRows = ownBedRows(listedAnswer.envelope).filter(row => row.run === booking);
    if (addressRows.length && !active.has(booking)) {
      const beds = [...new Set(addressRows.map(row => row.key.split('/')[1]!).filter(Boolean))];
      throw ofKind({ kind: 'booking_no_device', bed: beds.join('、') }, new BookingRefusal('invalid_parameters', `--booking 收到 ${booking}，只占着测试环境 ${beds.join('、')} 的资源，没有占设备`, active.size ? `可填持有设备的预订 ${[...active.keys()].join('、')}` : '当前没有持有设备的预订，请先预订测试环境'));
    }
  }
  const packs = Array.isArray(listedAnswer.envelope?.packs) ? listedAnswer.envelope.packs.filter(isRecord) : [];
  let frozenBooking: Promise<Record<string, unknown> | null> | undefined;
  const readContextRun: ReadRun = run => run === booking ? (frozenBooking ??= readRun(run)) : readRun(run);
  let installation: InstallReceipt | undefined, unread: string | undefined;
  try { ({ installation, unread } = await checkTargetBuild(call, options, booking, listedAnswer, readContextRun)); }
  catch (cause) { throw new BuildNotReady(booking, cause); }
  await checkReadiness(packs, skillsRoot, plumb, jev);
  if (options.autoid !== undefined && (options.scope !== undefined || options.exclude?.length)) throw new NotReady('--autoid 只编译单条用例，不能和 --scope 或 --exclude 一起用', SYSEXITS.EX_USAGE);
  const docOptions = fellBack ? { ...options, contract: undefined, inventory: undefined, profile: undefined } : options;
  const needsRun = docOptions.build === undefined || (docOptions.inventory === undefined && Array.isArray(listedAnswer.envelope?.booking_documents) && !(isRecord(listedAnswer.envelope.booking_documents[0]) && typeof listedAnswer.envelope.booking_documents[0].manifest === 'string'));
  const bookingRun = needsRun ? await readContextRun(booking) : null;
  const bindings = listedAnswer.envelope?.booking_documents;
  const documents = bookingDocuments(bindings, docOptions, bookingRun, [...(activeBookingsOf(listedAnswer.envelope).get(booking)?.beds ?? [])]);
  const identity = Array.isArray(bindings) ? bindings[0]?.document_identity : undefined;
  const current = identity !== undefined || (options.build === undefined && installation?.build === undefined)
    ? await options.inputsNow?.(booking, identity === undefined ? undefined : 'case-compile') ?? null : null;
  if (identity !== undefined) {
    const reading = current?.document_identity;
    if (!isRecord(identity) || typeof identity.slot !== 'string' || !Object.hasOwn(documents, identity.slot)
        || !isRecord(reading) || reading.slot !== identity.slot || reading.document !== documents[identity.slot as keyof CompileDocuments]
        || typeof reading.matched !== 'boolean' || typeof reading.reference !== 'string' || !/^src:[0-9a-f]{64}$/.test(reading.reference)) {
      throw ofKind({ kind: 'executor_unset' }, new NotReady('未取得本次预订和绑定文档的执行器规则身份检查结果，未开编译'));
    }
    if (!reading.matched) throw ofKind({ kind: 'executor_differs' }, new NotReady('执行器报告的规则身份与本次预订绑定的文档不一致，未开编译', SYSEXITS.EX_DATAERR));
  }
  let build = options.build ?? installation?.build;
  if (build === undefined) {
    const targets = bookedTargets(booking, listedAnswer.envelope, bookingRun);
    if (targets !== undefined && options.inputsNow) {
      const observed = buildReadings(booking, listedAnswer.envelope, current ?? {}, targets);
      if (observed.builds === null) throw new BuildNotReady(booking, targetsUnread(observed, targets));
      build = buildOfRows(observed.builds)!; unread = observed.unread;
    } else build = buildReadNow(current) ?? resolveBookedBuild(booking, listedAnswer.envelope, bookingRun);
  }
  const reuseRun = options.reuse !== undefined && options.product === undefined ? await readRun(options.reuse.run) : null, { product, version, undecided } = await resolveProductAndVersion(call, packs, options, reuseRun);
  return { booking, ...(installation ? { installation } : {}), ...(product !== undefined ? { product } : {}), build, ...(version ? { version } : {}), documents, ...(undecided ? { undecided } : {}), ...(unread === undefined ? {} : { unread }) };
}
// What the tool says to stderr each time it asks the Hub again. Circle puts stderr and stdout into one output, so the flow leaves the lines that begin with it out of what it reads.
const WAIT_NOTE = '等待：';
/** The Hub's answer that it is still reading the manuals and the command tree of the build from the source systems: start_run's SOURCE_RETRYABLE at the build, the version line or the product line. Structure only, never the words. */
const READING_PATHS: ReadonlySet<string> = new Set(['/build', '/version', '/product']);
export function versionBeingRead(answer: ToolAnswer): boolean {
  const errors = Array.isArray(answer.envelope?.errors) ? answer.envelope.errors : [];
  return answer.failed && errors.some((error) => isRecord(error) && error.code === 'SOURCE_RETRYABLE' && typeof error.path === 'string' && READING_PATHS.has(error.path));
}
/**
 * What the Hub answers where it did not come to read a source this time. A function of a system pack that ran out of its time is answered with SOURCE_READ_FAILED too, as a fault that stays: on 2026-12-24 one
 * did, a compile of 156 cases stopped, and a minute later the same subject was read. A refused ask has opened nothing, so it is put again, after so many milliseconds each time.
 */
const UNREAD: ReadonlySet<unknown> = new Set(['SOURCE_RETRYABLE', 'SOURCE_READ_FAILED']), READ_AGAIN_MS = [5_000, 15_000];
const sourceUnread = (answer: ToolAnswer): boolean => answer.failed && Array.isArray(answer.envelope?.errors) && answer.envelope.errors.some((error) => isRecord(error) && UNREAD.has(error.code));
/** How the tool waits for the Hub to read a build; each member can be given, so that a test runs without a real clock or sleep. */
export interface WaitOptions {
  /** Milliseconds between two asks; 30 s. */
  everyMs?: number;
  /** Milliseconds the tool waits in all, over both runs it opens; 420 s, which leaves the rest of the 600 s the flow gives one command to the calls the tool makes before and after. */
  budgetMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Where the one line per ask goes; stderr. */
  say?: (line: string) => void;
}
export type StartRun = (args: Record<string, unknown>) => Promise<ToolAnswer>;
/** The pauses before a start_run that the Hub failed to carry out is sent again. On 2026-12-24 its database had no free connection for some seconds, and a compile stopped as it opened the runs of its second batch. */
const START_AGAIN_MS = [5_000, 15_000, 45_000];
/** How long after its first start_run a tool sends one again: the flow gives a command 600 s, and a call without an answer takes CALL_TIMEOUT_MS of them. */
const START_AGAIN_WITHIN_MS = 300_000;
/**
 * start_run with a client key: where the Hub itself failed (HubFailed) the same call is sent again, and by its key the Hub answers with the run that the one before may have opened. When the pauses are used up it fails as something
 * that passes. What the Hub answers is returned at once, a refusal too. A call without a key is sent once, for a second one could open another run.
 */
export function startRunKeyed(call: CallTool, { now, pause }: RetryTiming = DEFAULT_TIMING): StartRun {
  let since: number | undefined;
  return async (args) => {
    since ??= now();
    for (let again = 0;; again++) {
      try { return await call('start_run', args); }
      catch (error) {
        if (!(error instanceof HubFailed) || args.client_key === undefined) throw error;
        const wait = START_AGAIN_MS[again];
        if (wait === undefined || now() - since + wait > START_AGAIN_WITHIN_MS) throw new ExitFailure('temporarily_unavailable', error.message.replace(CLIENT_ADVICE, ''), '请等 Hub 恢复后重试', { exitCode: SYSEXITS.EX_UNAVAILABLE, failure: error.failure });
        await pause(wait);
      }
    }
  };
}
/**
 * start_run for the two runs a compile opens, which waits while the Hub reads the manuals and the command tree of a build it has not read yet (minutes, the first time a compile is opened on a build).
 * The Hub answers within a bounded time with the refusal versionBeingRead tells, the reading goes on there, and the same arguments asked again join it: they are asked again every `everyMs` until the
 * answer is another one or the budget is used up. The budget is the tool's, counted from the first ask that was answered so, whichever of its two runs waits; an ask that waits opens and writes nothing.
 * Where the Hub did not come to read a source, the ask is put again as often as READ_AGAIN_MS says.
 */
export function startRunWaiting(call: CallTool, wait: WaitOptions = {}): StartRun {
  const { everyMs = 30_000, budgetMs = 420_000, now = Date.now, sleep = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); }), say = (line: string) => { process.stderr.write(`${line}\n`); } } = wait;
  const start = startRunKeyed(call, { now, pause: sleep });
  let since: number | undefined;
  return async (args) => {
    for (let again = 0;;) {
      const asked = now(), answer = await start(args);
      if (!versionBeingRead(answer)) {
        const pause = sourceUnread(answer) ? READ_AGAIN_MS[again++] : undefined;
        if (pause === undefined) return answer;
        say(`${WAIT_NOTE}Hub 这次没有读到来源，${pause / 1000} 秒后再问`);
        await sleep(pause);
        continue;
      }
      since ??= asked;
      const waited = now() - since, seconds = Math.round(waited / 1000);
      if (waited + everyMs > budgetMs) throw new OpenWait(seconds, refusalWords(answer));
      say(`${WAIT_NOTE}Hub 正在读取资料（手册、命令树），已等 ${seconds} 秒`);
      await sleep(everyMs);
    }
  };
}
/** The text the Hub gives for a source read through source-read (one slot), or null when it gives none. */
async function sourceText(call: CallTool, slot: 'mindmap' | 'manual_file', external: string): Promise<string | null> {
  let reference = external;
  if (!external.startsWith('src:')) {
    const read = await call('start_run', { pack: 'source-read', inputs: { [slot]: { external } } });
    const src = Array.isArray(runOf(read)?.sources) ? (runOf(read)!.sources as unknown[]).filter(isRecord).find((s) => s.slot === slot) : undefined;
    if (read.failed || typeof src?.reference !== 'string') return null;
    reference = src.reference;
  }
  const got = await call('get_nodes', { reference });
  const content = isRecord(got.envelope?.content) ? got.envelope.content : null;
  return !got.failed && typeof content?.text === 'string' ? content.text : null;
}
/** Decision 229: every --spec binding is checked against the texts the Hub reads before the recomposition run is opened with it. */
async function checkSpecs(call: CallTool, subject: string, specs: readonly SpecBinding[]): Promise<void> {
  const subjectText = await sourceText(call, 'mindmap', subject), problems: string[] = [];
  for (const [index, binding] of specs.entries()) problems.push(...specBindingProblems(binding, index, { spec: await sourceText(call, 'manual_file', binding.file), subject: subjectText }));
  if (problems.length) throw ofKind({ kind: 'spec_unbound' }, new NotReady(`规格书没有绑定，用例重组运行没有开：${problems.join('；')}`, SYSEXITS.EX_DATAERR));
}
/**
 * A reopen replaces the current plan of this compile without releasing its booking. The same recomposition and the old
 * plan's frozen lease lineage identify that revision; an unrelated plan must not become a predecessor merely to end it.
 */
async function planPredecessor(options: OpenOptions, booking: string, readRun?: ReadRun): Promise<string> {
  const previous = options.previousPlan;
  if (previous === undefined) return booking;
  const allowed = '允许值为沿用同一次用例重组、且同一已预订测试环境下当前被替换的脚本编写运行号';
  if (!RUN_ID.test(previous) || options.reuse === undefined || options.booking !== booking) {
    throw new NotReady(`--previous-plan 收到 ${previous}，${allowed}`, SYSEXITS.EX_USAGE);
  }
  const run = await readRun?.(previous);
  if (!run) throw new NotReady(`无法读取 --previous-plan 指定的脚本编写运行 ${previous}`);
  const sameRecomposition = Array.isArray(run.sources) && run.sources.some(s => isRecord(s) && s.slot === 'recomposition_run' && s.reference === options.reuse!.record);
  const sameBooking = Array.isArray(run.lease_context) && run.lease_context.some(row => isRecord(row) && row.mine === true && row.run === booking);
  if (run.run !== previous || typeof run.pack !== 'string' || run.pack.split('@')[0] !== 'case-compile' || !sameRecomposition || !sameBooking) {
    throw new NotReady(`--previous-plan 收到 ${previous}，与本次用例重组或预订不符。${allowed}`, SYSEXITS.EX_DATAERR);
  }
  return previous;
}
export async function openCompile(call: CallTool, options: OpenOptions, skillsRoot: string, plumb?: PlumbJudge, jev?: { key: string }, readRun?: ReadRun, wait?: WaitOptions): Promise<Opened> {
  const context = await resolveCompileContext(call, options, skillsRoot, plumb, jev, readRun);
  const { booking, build, version, documents, undecided } = context;
  const predecessor = await planPredecessor(options, booking, readRun);
  const startRun = startRunWaiting(call, wait);
  // Not known yet when the tool could not tell the line: the first run the Hub opens names it, and the later calls use that.
  let product = context.product;
  const top = () => compact({ product, build, version });
  // Every scope reads the same bytes the cut of the selection read. The launch's subject remains the name in the open record.
  const runSubject = options.later?.source ?? options.source ?? options.subject;
  const recomposeParameters = options.autoid !== undefined ? { scope: { words: `单条测试用例 ${options.autoid}`, cases: [options.autoid] } } : (options.scope ? { scope: options.scope } : {});
  const parameters = compact({ autoid: options.autoid, scope: options.scope });
  let recomposeRun: Record<string, unknown>, recomposeRecord: string;
  if (options.reuse && options.spec?.length) throw new NotReady('--spec 只在开新的用例重组时绑定；沿用已有重组（--recompose-run）时不写 --spec', SYSEXITS.EX_USAGE);
  if (options.reuse) { recomposeRun = { run: options.reuse.run }; recomposeRecord = options.reuse.record; }
  else {
    if (options.spec?.length) await checkSpecs(call, runSubject, options.spec);
    const evidence = options.spec?.length ? options.spec.map((binding) => binding.file) : options.later?.spec ?? options.evidence ?? [];
    const recompose = await startRun({ pack: 'recompose', ...top(), ...(options.later ? { knowledge_of: options.later.knowledgeOf } : {}), inputs: { subject: subjectInput(runSubject), ...(evidence.length ? { evidence: evidence.map((file) => ({ external: file })) } : {}) }, ...(Object.keys(recomposeParameters).length ? { parameters: recomposeParameters } : {}) });
    if (product === undefined && lineUnsettled(recompose)) throw productDecision(undecided ?? []);
    const opened = runOf(recompose);
    if (recompose.failed || !opened || typeof recompose.envelope?.record !== 'string') throw ofKind(failureOfRefusal(recompose.envelope?.errors), new NotReady(`用例重组运行开不起来：${refusalWords(recompose)}`, SYSEXITS.EX_DATAERR));
    recomposeRun = opened; recomposeRecord = recompose.envelope.record;
    product ??= str(opened.product);
  }
  // knowledge_of: the plan run reads the knowledge the recomposition run of the compile locked (K01 R[6]), also when it is opened for a
  // later round, hours or a day after it, so that the runs of a compile read one tree.
  const planArgs = {
    pack: 'case-compile', ...top(), predecessor, knowledge_of: recomposeRun.run,
    inputs: { subject: subjectInput(runSubject), contract: { external: documents.contract }, inventory: { external: documents.inventory }, profile: { external: documents.profile }, recomposition_run: { reference: recomposeRecord }, recomposition_result: { run: recomposeRun.run } },
    parameters: { ...parameters, ...(options.exclude?.length ? { exclude: options.exclude } : {}), ...(options.whole === undefined ? {} : { whole: true }) },
  };
  // A retry after an unanswered replacement must retrieve that revision instead of leaving another active run.
  // So must one of a run of all cases. Two such runs of a compile can have the same arguments, and are told apart by the plan run that each comes after.
  const keyOf = (name: string, args: unknown): string => `case-compile.${name}.${createHash('sha256').update(JSON.stringify(args)).digest('hex')}`;
  const plan = await startRun(options.whole !== undefined ? { ...planArgs, client_key: keyOf('whole', { args: planArgs, after: options.whole }) } : options.previousPlan !== undefined ? { ...planArgs, client_key: keyOf('reopen', planArgs) } : planArgs);
  if (product === undefined && lineUnsettled(plan)) throw productDecision(undecided ?? []);
  const planRun = runOf(plan);
  if (plan.failed || !planRun) throw ofKind(failureOfRefusal(plan.envelope?.errors), new NotReady(`${refusalWords(plan)}${options.reuse ? '' : `。已开的用例重组运行 ${String(recomposeRun.run)} 没有用到，不影响下一次`}`, SYSEXITS.EX_DATAERR, refusedContent(plan.envelope) ? 'turned_down' : undefined));
  product ??= str(planRun.product);
  if (product === undefined) throw new NotReady('Hub 开出的运行没有写明产品线，这次编译不能继续；请带上 --product 写明产品后重试', SYSEXITS.EX_DATAERR);
  const planItems = Array.isArray(planRun.items) ? planRun.items : [];
  const itemCount = planItems.length || (typeof planRun.item_count === 'number' ? planRun.item_count : 0);
  // How the cases are split into batches is the Hub's to say, and it says so in the run's record: the start answer leaves the groups of a run out.
  // A compile that took its batches from a size of its own would merge other batches than the Hub judges.
  // Both runs are open by now, so one failed read is not the end of it: the record is asked for up to three times.
  let frozen: Record<string, unknown> | null = null;
  for (let asked = 0; readRun !== undefined && frozen === null && asked < 3; asked++) {
    if (asked > 0) await (wait?.sleep ?? ((ms: number) => new Promise<void>((done) => { setTimeout(done, ms); })))(2_000);
    frozen = await readRun(String(planRun.run));
  }
  const groupOf = (run: Record<string, unknown> | null) => (Array.isArray(run?.groups) && isRecord(run.groups[0]) ? run.groups[0] : null);
  const planGroup = groupOf(frozen) ?? groupOf(planRun);
  const batches: CompileBatch[] = Array.isArray(planGroup?.batches)
    ? (planGroup.batches as CompileBatch[])
    : [{ batch: 1, total: 1, count: itemCount, cases: planItems.map((item) => (isRecord(item) && isRecord(item.fields) && typeof item.fields.autoid === 'string' ? item.fields.autoid : '')).filter(Boolean) }];
  return { booking, product, build, ...(context.installation ? { installation: context.installation } : {}), ...(version ? { version } : {}), documents, recomposeRun: String(recomposeRun.run), recomposeRecord, planRun: String(planRun.run), planRecord: typeof plan.envelope?.record === 'string' ? plan.envelope.record : null, items: itemCount, batches, batchesRead: frozen !== null, ...(context.unread === undefined ? {} : { unread: context.unread }) };
}

function scopeFrom(path: string | undefined): OpenOptions['scope'] {
  if (path === undefined) return undefined;
  if (path.trimStart().startsWith('{')) throw new NotReady('--scope 收到的是范围的内容，这里要一个文件的路径；把内容存成工作目录里的 JSON 文件，--scope 写这个文件名', SYSEXITS.EX_USAGE);
  let value: unknown;
  try { value = JSON.parse(readFileSync(resolve(path), 'utf8')); } catch { throw ofKind({ kind: 'arguments' }, new NotReady(`--scope 文件 ${path} 读不出 JSON；写成 {"words":"<范围原话>","cases":["<autoid>",...]}`, SYSEXITS.EX_DATAERR)); }
  if (!isScopeFile(value)) throw ofKind({ kind: 'arguments' }, new NotReady(`--scope 文件 ${path} 的形状不对；写成 {"words":"<范围原话>","cases":["<autoid>",...]}`, SYSEXITS.EX_DATAERR));
  return { words: value.words, cases: value.cases };
}
function validateOpenInput(input: { hub: string; plumbUrl?: string; judge?: string; booking?: string; out: string; autoid?: string; scope?: unknown; exclude?: string[]; reuse?: { run: string; record: string }; previousPlan?: string }): { origin: string; judge: 'plumb' | 'jev' | 'model'; autoid?: string } {
  const judge = input.judge ?? 'plumb';
  if (judge !== 'plumb' && judge !== 'jev' && judge !== 'model') throw new NotReady('--judge 只能写 plumb、jev 或 model；不写就是 plumb', SYSEXITS.EX_USAGE);
  if (judge === 'plumb' && !input.plumbUrl) throw new NotReady('缺 --plumb <Plumb地址>；只有用户明确说这次不经 Plumb 时才写 --judge model 或 --judge jev', SYSEXITS.EX_USAGE);
  if (input.booking !== undefined && !RUN_ID.test(input.booking)) throw new NotReady('--booking 不是运行编号；写 test-bed 预订运行的编号（run_ 开头）', SYSEXITS.EX_USAGE);
  if (input.reuse !== undefined && (!RUN_ID.test(input.reuse.run) || !/^rec:[0-9a-f]{64}$/.test(input.reuse.record))) throw new NotReady('--recompose-run 或 --recompose-record 格式不对', SYSEXITS.EX_USAGE);
  if (input.previousPlan !== undefined && (!RUN_ID.test(input.previousPlan) || input.reuse === undefined || input.booking === undefined)) throw new NotReady(`--previous-plan 收到 ${input.previousPlan}；允许值为同一次用例重组、同一 --booking 下的脚本编写运行号，同时给出 --recompose-run 和 --recompose-record`, SYSEXITS.EX_USAGE);
  if (existsSync(resolve(input.out))) throw new NotReady(`--out ${input.out} 已经存在，不覆盖；另给一个新文件名`, SYSEXITS.EX_TEMPFAIL);
  const autoid = input.autoid === undefined ? undefined : input.autoid.trim();
  if (autoid !== undefined && !autoid) throw new NotReady('--autoid 不能为空；填要单条编译的测试用例 autoid', SYSEXITS.EX_USAGE);
  if (autoid !== undefined && (input.scope !== undefined || input.exclude?.length)) throw new NotReady('--autoid 只编译单条用例，不能和 --scope 或 --exclude 一起用', SYSEXITS.EX_USAGE);
  return { origin: parseHubOrigin(input.hub), judge, autoid };
}

export async function openCompileToFile(input: { hub: string; bearer: string; plumbUrl?: string; plumbKey?: string; jevKey?: string; judge?: 'plumb' | 'jev' | 'model'; subject: string; product?: string; build?: string; booking?: string; installRun?: string; bookingAcquired?: boolean; bookingFallback?: boolean; out: string; version?: string; autoid?: string; scope?: OpenOptions['scope']; exclude?: string[]; contract?: string; inventory?: string; profile?: string; reuse?: { run: string; record: string }; previousPlan?: string; whole?: string; spec?: SpecBinding[]; evidence?: string[];
  /** The cut of a compile that is cut into scopes, at its first open: the record freezes it and the index of the scopes is written beside it. */
  selection?: Selection;
  /** The frozen mind map of a compile cut into scopes (what the later scopes are opened on); the first open names it for the record. */
  source?: string;
  /** The open of a scope after the first: what it follows, and how many cases of the selection come before it. */
  later?: NonNullable<OpenOptions['later']> & { offset: number } }, connect: (origin: string, bearer: string) => CallTool = hubTools, skillsRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), readRun?: ReadRun, wait?: WaitOptions): Promise<{ opened: Opened; record: Record<string, unknown>; judge?: string }> {
  const { origin, judge, autoid } = validateOpenInput(input), reader = readRun ?? (connect === hubTools ? hubRunReader(origin, input.bearer) : undefined);
  const opts: OpenOptions = compact({ subject: input.subject, source: input.source, product: input.product, build: input.build, booking: input.booking, installRun: input.installRun, bookingFallback: input.bookingFallback || undefined, version: input.version, autoid, scope: input.scope, exclude: input.exclude?.length ? input.exclude : undefined, contract: input.contract, inventory: input.inventory, profile: input.profile, reuse: input.reuse, previousPlan: input.previousPlan, whole: input.whole, spec: input.spec?.length ? input.spec : undefined, evidence: input.evidence?.length ? input.evidence : undefined, later: input.later === undefined ? undefined : { source: input.later.source, knowledgeOf: input.later.knowledgeOf, spec: input.later.spec }, inputsNow: connect === hubTools ? hubInputsReader(origin, input.bearer) : undefined,
    readSuccessors: connect === hubTools ? async (id: string) => JSON.parse(Buffer.from(await hubGet(`${origin}/run-export/${encodeURIComponent(id)}/successors`, input.bearer)).toString('utf8')) : undefined,
    readJobs: connect === hubTools ? async (id: string) => JSON.parse(Buffer.from(await hubGet(`${origin}/run-export/${encodeURIComponent(id)}/jobs`, input.bearer)).toString('utf8')) : undefined,
  }) as OpenOptions;
  const opened = await openCompile(connect(origin, input.bearer), opts, skillsRoot, judge === 'plumb' ? { url: input.plumbUrl!, key: input.plumbKey ?? '' } : undefined, judge === 'jev' ? { key: input.jevKey ?? '' } : undefined, reader, wait);
  // Against a Hub the batches have to be the Hub's: a compile that guessed them would merge other batches than the Hub judges, and find out after every case is written.
  if (connect === hubTools && !opened.batchesRead) throw ofKind({ kind: 'hub_failed' }, new NotReady(`脚本编写运行 ${opened.planRun} 已经开出，但读不到它的记录，不知道这些用例分几批，创建运行记录没有写。重跑本工具`, SYSEXITS.EX_UNAVAILABLE));
  const bookingAcquired = Boolean(input.bookingAcquired) && (input.booking === undefined || opened.booking === input.booking);
  const record = compact({ schema: 'open-compile@1', ready: true, subject: input.subject, product: opened.product, build: opened.build, booking: opened.booking, install_run: opened.installation?.run, install_job: opened.installation?.job, booking_acquired: bookingAcquired || undefined, recompose_run: opened.recomposeRun, recompose_record: opened.recomposeRecord, plan_run: opened.planRun, plan_record: opened.planRecord, items: opened.items, batches: opened.batches, version: opened.version, ...opened.documents, autoid, scope: input.scope, exclude: opts.exclude, spec: opts.spec?.map((binding) => binding.file) ?? (input.later?.spec.length ? input.later.spec : opts.evidence), judge: judge === 'model' || judge === 'jev' ? judge : undefined, source: input.later?.source ?? input.source, scope_offset: input.later?.offset || undefined, builds_unread: opened.unread, selection: input.selection });
  if (input.later !== undefined) await mkdir(dirname(resolve(input.out)), { recursive: true, mode: 0o700 });
  await createFile(resolve(input.out), JSON.stringify(record, null, 2) + '\n');
  // The record is written first and the index second: a launch killed between the two is told from a plain compile by the record's selection (readSchedule builds the index again from it).
  if (input.selection !== undefined) await saveSchedule(initialSchedule(record, input.selection));
  return { opened, record, judge };
}

export interface AutomationCaseRequirement {
  autoid: string;
  devices?: Record<string, number>;
  licenses?: string[];
  labels?: Record<string, string>;
}

/** Who holds an environment and since when, as the component's list and match give it; `held_by_caller` and the booking number are given only for the caller's own booking. */
export interface AutomationOccupancy { holder: string; since: string; duration_seconds: number; held_by_caller?: boolean; booking_id?: string }

/** A booking the caller already holds (`own_bookings` of bed/match): its number, since when, and whether the environment fits what was asked. */
export interface AutomationOwnBooking { bed_id: string; booking_id: string; since: string; eligible: boolean }

export interface AutomationMatchResponse {
  schema: 'automation-bed-match-output@1';
  available_count: number;
  beds: Array<{
    bed_id: string;
    owner?: string;
    owner_display?: string;
    ips: string[];
    installed_builds: string[];
    licenses: string[];
    capability_labels?: Record<string, string>;
    eligible: boolean;
    occupancy: AutomationOccupancy | null;
  }>;
  occupied_beds?: Array<{ bed_id: string } & AutomationOccupancy>;
  /** The bookings the caller holds. A component that does not give them says nothing of any; the occupancy of a bed then still says whose it is. */
  own_bookings?: AutomationOwnBooking[];
  capability_gaps: Array<{
    bed_id: string;
    missing_devices: string[];
    missing_licenses: string[];
    blocked_autoids: string[];
    compileable_autoids?: string[];
  }>;
}

export interface AutomationPrecheckResponse {
  schema: 'env-precheck-contract@1';
  bed_id: string;
  layer: 'pre_compile_19' | 'pre_dispatch_bed_6' | 'pre_dispatch_workbook_4';
  ready: boolean;
  findings: Array<{
    key: string;
    title_zh: string;
    severity: '正常' | '提示' | '警告' | '严重问题';
    unknown_from_checker_error?: boolean;
    evidence: string;
    next_action: string;
  }>;
}

export interface AutomationRecheckResponse {
  bed_id: string;
  rules_changed: boolean;
  rules_identity_sha256: string | null;
  diffs: Array<{ device: string; kind?: string; field: string; before: string; after: string }>;
}

export interface AutomationEnvironmentClient {
  match(input: { target_build?: string; case_requirements?: AutomationCaseRequirement[] }): Promise<AutomationMatchResponse | { permission_denied: true; message: string }>;
  precheck?(bedId: string, layer: 'pre_compile_19' | 'pre_dispatch_bed_6'): Promise<AutomationPrecheckResponse>;
  recheck?(bedId: string): Promise<AutomationRecheckResponse>;
}

export interface AutomationPreflightOptions {
  targetBuild?: string;
  caseRequirements?: AutomationCaseRequirement[];
  precheckLayer?: 'pre_compile_19' | 'pre_dispatch_bed_6';
  expectedRulesIdentitySha256?: string;
}

export interface AutomationPreflightResult {
  ready: boolean;
  reason?: 'no_authorized_environments' | 'all_occupied' | 'capability_gap' | 'precheck_failed' | 'rules_identity_mismatch' | 'several_own_bookings';
  selected_bed_id?: string;
  /** The booking of the environment selected when it is the caller's own (`selection_mode` own_booking): the compile goes on under it, and it is his, never one this launch took. */
  booking_id?: string;
  selection_mode?: 'model_auto_select' | 'own_booking';
  message: string;
  /** The fitting bookings the caller holds, when there are several and he is to say which one is used. */
  own_bookings?: AutomationOwnBooking[];
  capability_gaps?: AutomationMatchResponse['capability_gaps'];
  occupied_beds?: Array<{ bed_id: string } & AutomationOccupancy>;
  precheck?: AutomationPrecheckResponse;
  recheck?: AutomationRecheckResponse;
}

/** The bookings the caller holds, as the component marks them: its own list, and the occupancy of each environment that says the booking is his and the list left out. */
function ownBookingsOf(matched: AutomationMatchResponse): AutomationOwnBooking[] {
  const listed = matched.own_bookings ?? [];
  const marked = matched.beds.flatMap((bed) => (bed.occupancy?.held_by_caller === true && typeof bed.occupancy.booking_id === 'string' && !listed.some((own) => own.bed_id === bed.bed_id) ? [{ bed_id: bed.bed_id, booking_id: bed.occupancy.booking_id, since: bed.occupancy.since, eligible: bed.eligible }] : []));
  return [...listed, ...marked];
}

/** An instant as the member reads it: the local time to the minute; what is not a time is returned as it came. */
const minuteOf = (iso: string): string => { const at = new Date(iso); return Number.isNaN(at.getTime()) ? iso : localMinute(at); };

/**
 * Self-contained read-only planning preflight helper aligning case-compile with automation-platform
 * (09-1, 09-2, 09-4, 11-3, 13-2/T13) without introducing device side effects into start_run (D06 F[2]).
 *
 * A booking the member already holds is his environment: when exactly one of the bookings he holds fits what was asked, that one is used, whether
 * or not another environment is free, without a question and without a second booking; when several fit, which one is his to say. His own booking
 * is never counted as taken by somebody else, so nothing here suggests forcing another member's environment free while he holds a fitting one.
 */
export async function preflightAutomationEnvironment(
  client: AutomationEnvironmentClient,
  options: AutomationPreflightOptions = {},
): Promise<AutomationPreflightResult> {
  const matched = await client.match({
    ...(options.targetBuild ? { target_build: options.targetBuild } : {}),
    ...(options.caseRequirements ? { case_requirements: options.caseRequirements } : {}),
  });
  if ('permission_denied' in matched || matched.beds.length === 0) {
    return {
      ready: false,
      reason: 'no_authorized_environments',
      message: '未找到当前账号可用的测试环境：可选择接入指定地址的现有测试环境、按搭建指南新建测试环境，或请管理员分配已有测试环境。',
    };
  }

  const fitting = ownBookingsOf(matched).filter((own) => own.eligible);
  if (fitting.length > 1) {
    return {
      ready: false,
      reason: 'several_own_bookings',
      own_bookings: fitting,
      message: `当前账户同时预订着 ${fitting.length} 套符合这次需求的测试环境：${fitting.map((own) => `${own.bed_id}（自 ${minuteOf(own.since)} 起）`).join('、')}。请用户选这次用哪一套，不替他选；选定后把那一套的预订号写入启动参数 booking。`,
    };
  }
  const own = fitting[0];

  let selectedBedId: string;
  if (own !== undefined) {
    selectedBedId = own.bed_id;
  } else {
    const freeEligible = matched.beds.filter((b) => b.eligible && b.occupancy === null);
    if (matched.available_count === 0 || freeEligible.length === 0) {
      // What he holds himself is not taken by somebody else, whether it fits or not.
      const busyEligible = matched.beds.filter((b) => b.eligible && b.occupancy !== null && b.occupancy.held_by_caller !== true);
      if (busyEligible.length > 0) {
        const occupiedList = busyEligible.map((b) => ({ bed_id: b.bed_id, ...b.occupancy! }));
        const desc = occupiedList.map((o) => `${o.bed_id}（${o.holder} 自 ${minuteOf(o.since)} 起，已占 ${o.duration_seconds} 秒）`).join('；');
        return {
          ready: false,
          reason: 'all_occupied',
          occupied_beds: occupiedList,
          message: `可用测试环境当前均被占用（无排队）：${desc}。可等待释放、经用户确认强制释放或另接测试环境。`,
        };
      }
      return {
        ready: false,
        reason: 'capability_gap',
        capability_gaps: matched.capability_gaps,
        message: `测试环境能力或版本不满足当前用例需求（${matched.capability_gaps.map((g) => `${g.bed_id}: 缺设备[${g.missing_devices.join('、')}] 缺许可[${g.missing_licenses.join('、')}] 受阻用例[${g.blocked_autoids.join('、')}]`).join('；')}）。`,
      };
    }
    selectedBedId = freeEligible[0]!.bed_id;
  }

  let recheck: AutomationRecheckResponse | undefined;
  if (client.recheck) {
    recheck = await client.recheck(selectedBedId);
    const idMismatch = Boolean(
      options.expectedRulesIdentitySha256 &&
        recheck.rules_identity_sha256 &&
        recheck.rules_identity_sha256 !== options.expectedRulesIdentitySha256,
    );
    if (recheck.rules_changed || idMismatch) {
      return {
        ready: false,
        reason: 'rules_identity_mismatch',
        selected_bed_id: selectedBedId,
        recheck,
        message: `测试环境 ${selectedBedId} 编译前重新检查发现网关规则或设备拓扑变化，请确认更新后再编译。`,
      };
    }
  }

  let precheck: AutomationPrecheckResponse | undefined;
  if (client.precheck) {
    precheck = await client.precheck(selectedBedId, options.precheckLayer ?? 'pre_compile_19');
    const bad = precheck.findings.filter((f) => f.severity === '严重问题' || f.unknown_from_checker_error);
    if (!precheck.ready || bad.length > 0) {
      return {
        ready: false,
        reason: 'precheck_failed',
        selected_bed_id: selectedBedId,
        precheck,
        message: `环境 ${selectedBedId} 预检查未放行：${bad.map((b) => `${b.title_zh}（${b.evidence}）`).join('；') || '存在阻断项'}`,
      };
    }
  }

  return {
    ready: true,
    selected_bed_id: selectedBedId,
    ...(own !== undefined
      ? { selection_mode: 'own_booking' as const, booking_id: own.booking_id, message: `当前账户已预订着符合需求的环境 ${selectedBedId}（自 ${minuteOf(own.since)} 起）：沿用这份预订，不再订别的环境，也不用问用户；已通过编译前检查` }
      : { selection_mode: 'model_auto_select' as const, message: `已自动选定空闲环境 ${selectedBedId} 并通过编译前检查` }),
    ...(precheck ? { precheck } : {}),
    ...(recheck ? { recheck } : {}),
  };
}

/** The report of the mind map reader for the whole mind map (mindmap-format, read-mindmap.ts): the cases a compile can be cut into scopes from. It is read from the bytes the Hub holds. */
async function readSelection(skillsRoot: string, hub: string, subject: string, bearer: string): Promise<unknown> {
  const tool = join(skillsRoot, 'mindmap-format', 'tools', 'read-mindmap.ts');
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [tool, 'hub', '--hub', hub, '--subject', subject], { stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let errors = '';
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => { errors += chunk; });
    child.on('error', fail); child.stdin.on('error', fail);
    child.on('close', (code) => {
      if (code !== 0) return fail(ofKind({ kind: 'source_unread', what: 'subject' }, new NotReady(errors.trim().slice(0, 600) || '脑图读取没有完成')));
      try { done(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { fail(new NotReady('脑图读取结果不是完整的 JSON', SYSEXITS.EX_SOFTWARE)); }
    });
    child.stdin.end(bearer + '\n');
  });
}

type OpenInput = Parameters<typeof openCompileToFile>[0];
/** What `--schedule` adds to the open: the arguments it overrides, and where the scope is in the compile when it is one of several. */
export interface ScheduledOpen { given: Partial<OpenInput>; plan?: { number: number; total: number; cases: number } }
type ReadMindmap = (skillsRoot: string, hub: string, subject: string, bearer: string) => Promise<unknown>;
/**
 * What a compile that may be cut into scopes adds to the open of a plain one. `--schedule` names the first record of the compile (the compile's open-compile.json).
 * The same file as `--out` opens the compile: the mind map is read when the selection can be more than one scope holds (the number of subagents Circle runs at once,
 * agentsAtOnce, taken here once; a scope file that names no more cases than that does not start the reader), the cases are cut in mind-map order, and the first scope is
 * opened as a plain compile with its slice as the scope. Any other file opens the scope that is next: everything the compile was opened with (the product, the build,
 * the booking, the documents of the bed, the judge, the specification) is taken from the first record and the index and not found again, the mind map is the frozen one,
 * and the first plan run of the compile is the knowledge it follows. A selection that fits one scope is a plain compile, and so is one of a single case or of a
 * recomposition that is gone on with (the caller does not ask for a schedule then).
 */
export async function scheduledOpen(input: { schedule: string; out: string; hub: string; bearer: string; scope?: ScopeFile; exclude?: string[]; subject: string; skillsRoot: string; booking?: string; bookingAcquired?: boolean }, read: ReadMindmap = readSelection): Promise<ScheduledOpen> {
  try { return await scheduledOpenOf(input, read); } catch (error) {
    if (error instanceof CallFailure) throw ofKind(error.path === '--scope' ? { kind: 'arguments' } : failureOf(error), new ScheduleRefusal(error.category, error.fact, error.next_action, { ...(error.path === undefined ? {} : { path: error.path }), ...(error.legal_form === undefined ? {} : { legal_form: error.legal_form }) }));
    throw error;
  }
}
async function scheduledOpenOf(input: Parameters<typeof scheduledOpen>[0], read: ReadMindmap): Promise<ScheduledOpen> {
  if (resolve(input.schedule) === resolve(input.out)) {
    if (existsSync(SCOPES)) throw new NotReady(`${SCOPES} 已经存在，不覆盖`, SYSEXITS.EX_TEMPFAIL);
    const size = agentsAtOnce();
    if (!readerNeeded({ scope: input.scope, size })) return { given: {} };
    const cut = compileScopes({ report: await read(input.skillsRoot, input.hub, input.subject, input.bearer), scope: input.scope, exclude: input.exclude, size });
    if (cut.scopes.length < 2) return { given: {} };
    const selection = selectionOf(cut, { scope: input.scope, exclude: input.exclude, asked: namedCases({ scope: input.scope, exclude: input.exclude }) });
    return { given: { selection, source: cut.source, scope: cut.scopes[0]!, exclude: undefined }, plan: { number: 1, total: cut.scopes.length, cases: cut.cases.length } };
  }
  const index = await readSchedule(input.schedule);
  if (index === null) return refuse('--schedule', input.schedule, '分成了几个编译范围的编译的首个创建运行记录');
  const now = activeScope(index), own = scopeFiles(now.slot).open;
  if (now.slot === 0 || resolve(input.out) !== resolve(own)) return refuse('--out', input.out, now.slot === 0 ? '和 --schedule 同一个文件（第 1 个编译范围用首个创建运行记录）' : `第 ${now.number} 个编译范围自己的创建运行记录 ${own}`);
  const first: unknown = JSON.parse(await readFile(resolve(input.schedule), 'utf8')), record = isRecord(first) ? first : {};
  const text = (key: string): string | undefined => (typeof record[key] === 'string' && record[key] !== '' ? record[key] : undefined);
  return {
    given: {
      // The booking of the first open is released when a pack is published; a launch after that names the one the compile is on now.
      subject: index.subject, product: index.product, build: index.build, booking: input.booking ?? index.booking, bookingAcquired: input.booking === undefined || input.booking === index.booking ? record.booking_acquired === true : input.bookingAcquired === true,
      version: text('version'), contract: text('contract'), inventory: text('inventory'), profile: text('profile'), judge: record.judge === 'model' || record.judge === 'jev' ? record.judge : 'plumb',
      // The installation the first open verified is the one the later scopes are opened on, as a rework names it (pipeline.ts newPlanRun): a booking can have more than one.
      scope: now.scope, exclude: undefined, spec: undefined, installRun: text('install_run'), bookingFallback: undefined,
      later: { source: index.source, knowledgeOf: index.first, spec: Array.isArray(record.spec) ? record.spec.filter((file): file is string => typeof file === 'string') : [], offset: now.offset },
    },
    plan: { number: now.number, total: now.total, cases: index.cases.length },
  };
}

export async function main(argv: string[], readStdin: () => Promise<string[]> = readStdinByPosition, connect: (origin: string, bearer: string) => CallTool = hubTools, skillsRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), readRun?: ReadRun, wait?: WaitOptions): Promise<number> {
  let args: Record<string, string>;
  try { args = parseCliOptions(argv, { hub: true, plumb: false, judge: false, subject: true, product: false, build: false, booking: false, 'install-run': false, 'booking-acquired': false, 'booking-fallback': false, out: true, schedule: false, version: false, autoid: false, scope: false, exclude: false, contract: false, inventory: false, profile: false, 'recompose-run': false, 'recompose-record': false, 'previous-plan': false, spec: false }, USAGE) as Record<string, string>; }
  catch (error) { process.stdout.write(`无法编译：创建运行工具的参数不对（${error instanceof Error ? error.message : String(error)}）；写法：${USAGE}\n${kindLine(failureOf(error))}`); return SYSEXITS.EX_USAGE; }
  try {
    if (args['booking-acquired'] !== undefined && args['booking-acquired'] !== 'yes') throw new NotReady('--booking-acquired 只能写 yes：这次编译自己预订了测试环境才写，沿用用户已有的预订就不写这个选项', SYSEXITS.EX_USAGE);
    if (args['booking-fallback'] !== undefined && args['booking-fallback'] !== 'yes') throw new NotReady(`--booking-fallback 只能写 yes，收到 ${args['booking-fallback'].slice(0, 40)}`, SYSEXITS.EX_USAGE);
    if ((args['recompose-run'] === undefined) !== (args['recompose-record'] === undefined)) throw new NotReady('--recompose-run 和 --recompose-record 要一起写（沿用已有重组时），或都不写', SYSEXITS.EX_USAGE);
    const exclude = args.exclude ? args.exclude.split(',').map((v) => v.trim()).filter(Boolean) : undefined, reuse = args['recompose-run'] ? { run: args['recompose-run'], record: args['recompose-record']! } : undefined;
    validateOpenInput({ hub: args.hub!, plumbUrl: args.plumb, judge: args.judge, booking: args.booking, out: args.out!, autoid: args.autoid, scope: args.scope, exclude, reuse, previousPlan: args['previous-plan'] });
    const spec = args.spec ? parseSpecBindings(await readFile(resolve(args.spec), 'utf8').catch(() => { throw new NotReady(`--spec 文件 ${args.spec} 读不到`, SYSEXITS.EX_USAGE); })) : undefined;
    const lines = await readStdin(), bearer = await requireBearerToken(async () => lines[0] ?? ''), scope = args.scope ? scopeFrom(args.scope) : undefined;
    // A single case and a recomposition that is gone on with are plain compiles, whatever --schedule says.
    const scheduled = args.schedule === undefined || args.autoid !== undefined || reuse !== undefined ? null : await scheduledOpen({ schedule: args.schedule, out: args.out!, hub: args.hub!, bearer, scope, exclude, subject: args.subject!, skillsRoot, ...(args.booking ? { booking: args.booking, bookingAcquired: args['booking-acquired'] === 'yes' } : {}) });
    const { opened, record, judge } = await openCompileToFile({ hub: args.hub!, bearer, plumbUrl: args.plumb, plumbKey: lines[1] ?? '', jevKey: lines[2] ?? '', judge: args.judge as 'plumb' | 'jev' | 'model' | undefined, subject: args.subject!, product: args.product, build: args.build, booking: args.booking, installRun: args['install-run'], bookingAcquired: args['booking-acquired'] === 'yes', bookingFallback: args['booking-fallback'] === 'yes', out: args.out!, version: args.version, autoid: args.autoid, scope, exclude, contract: args.contract, inventory: args.inventory, profile: args.profile, reuse, previousPlan: args['previous-plan'], spec, ...(scheduled?.given ?? {}) }, connect, skillsRoot, readRun, wait);
    const batchWords = `，预计时长未知${opened.batches.length > 1 ? `（超过单批上限，自动分 ${opened.batches.length} 批）` : ''}`;
    const scopeWords = scheduled?.plan === undefined ? '' : `；这是第 ${scheduled.plan.number} 个编译范围，共 ${scheduled.plan.total} 个，所选 ${scheduled.plan.cases} 条测试用例`;
    // The cut of the selection is kept in the record and the index; what is printed is the record of this scope.
    const { selection: _cut, ...shown } = record;
    const readySignal = { schema: 'open-compile-ready@1', recompose_run: opened.recomposeRun, plan_run: opened.planRun, cases: opened.items, batches: opened.batches.length, ...(scheduled?.plan === undefined ? {} : { part: { number: scheduled.plan.number, total: scheduled.plan.total } }), ...(opened.unread === undefined ? {} : { notes: [hostsUnread(opened.unread)] }) };
    process.stdout.write(`就绪：用例重组运行 ${opened.recomposeRun}、脚本编写运行 ${opened.planRun}，共 ${opened.items} 条用例，同时最多派 ${agentsAtOnce()} 个子代理${batchWords}${scopeWords}${judge === 'model' ? '；判断方式 model：这次不经 Plumb，命令验证只做命令树的程序检查，场景保真由独立审核判断，结论都要在最后报告里照实写' : judge === 'jev' ? '；判断方式 jev：命令验证和场景保真由 Jev（TypeSafe 的线上判断服务）判断，测试用例的步骤、写出的命令和手册片段会发到 TypeSafe；Jev 的回答是模型的判断，未经确认，一律只作参考、逐条进复核，结论都要在最后报告里照实写' : ''}\n${JSON.stringify(shown)}\n${JSON.stringify(readySignal)}\n`);
    return SYSEXITS.EX_OK;
  } catch (error) {
    const said = failureOf(error), kind = kindLine(said.kind === 'fault' && error instanceof NotReady && !('failure' in error) && error.exitCode === SYSEXITS.EX_USAGE ? { kind: 'arguments' } : said);
    if (error instanceof BuildNotReady) {
      process.stdout.write(`${error.message}\n${kind}${JSON.stringify({ booking: error.booking, keep_booking: true })}\n`);
      return error.exitCode;
    }
    if (error instanceof OpenDecision) { process.stdout.write(`${error.payload.question} ${error.payload.pass_back}\n${JSON.stringify(error.payload)}\n`); return SYSEXITS.EX_DATAERR; }
    // The Hub is still reading: the payload is the last line, as for a decision. Nothing was written to --out, so the same command can be run again.
    if (error instanceof OpenWait) { process.stdout.write(`暂时不可用：${error.message}\n${JSON.stringify(error.payload)}\n`); return error.exitCode; }
    const words = error instanceof NotReady ? error.message : `创建运行工具出错：${error instanceof Error ? error.message : String(error)}`;
    // A refusal that has a registered kind (not_ready: a workflow is not assigned or installed in the version the Hub publishes; missing_key: a judge's key is missing) says it in a last structured line,
    // for a caller that decides on the kind and not on the words. What the flow tells people goes by the line before it (functions/failure.ts).
    if (error instanceof NotReady && error.code) {
      process.stdout.write(`无法编译：${words}\n${kind}${JSON.stringify({ schema: 'open-compile-error@1', code: error.code, message: error.message })}\n`);
      return error.exitCode;
    }
    process.stdout.write(`${error instanceof BookingRefusal || error instanceof ScheduleRefusal ? formatCallError(error) : '无法编译：' + words}\n${kind}`);
    return error instanceof NotReady ? error.exitCode : clientErrorExitCode(error);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
