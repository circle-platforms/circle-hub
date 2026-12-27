// A synthetic world for workflows/compile-flow.js using the real pipeline.ts and delivery tools in a scratch directory.
import '../../../../hub/testing/own-folder.ts';
import type { EffectOutcome } from '../../../../contracts/generated/vocabulary.ts';
import { RETURNS_FORMAT } from '../functions/returns-format.ts';
import { keepUnsent } from '../functions/sending.ts';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { SYSEXITS } from '../functions/sysexits.ts';
import { COMMAND_CATALOG, QUOTE } from '../functions/test-support.ts';
import { caseGroup, frozenRun, writeDownload } from './frozen-run.ts';
import { assertStepName, commandOf, stageOf, taskOf } from './step-names.ts';
import { assertScreen, assertStop } from './screen-lines.ts';
import { parseRunJobs } from '../functions/delivery.ts';
import { finalNotes } from '../tools/assemble-delivery.ts';
import type { Failure } from '../functions/failure.ts';
import { hostsUnread } from '../tools/open-compile.ts';
import { main as pipelineMain, type RunTool, type ToolRun } from '../tools/pipeline.ts';
import { readOpeningBatchRuns, writeBatchRuns } from '../functions/batch-runs.ts';
import type { PassedCase, WholePlan } from '../functions/whole-run.ts';

// The worlds made here are written for six subagents at once, said the way Circle is told (decision 265).
process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = '6';
export const FLOW = new URL('../workflows/compile-flow.js', import.meta.url);
export const SKILL = process.platform === 'win32' ? 'C:/synthetic skills/case-compile' : '/synthetic skills/case-compile';
export const SECRETS = ['synthetic-token-1234'];
export const RECOMPOSE_RUN = 'run_01recomposerecompose00', WHOLE_RECOMPOSE_RUN = 'run_01wholerecomposewhole00', BOOKING = 'run_01bookingbookingbooking0';
/** How long a job may run on the executor of the bench: its profile says nothing of it. */
const JOB_SECONDS = 2400;
const REFERENCE = 'rec:' + 'a'.repeat(64), DOCS = { contract: 'doc:doc:runner-contract@' + '1'.repeat(64), inventory: 'doc:doc:bed-topology@' + '2'.repeat(64), profile: 'doc:doc:runtime-profile@' + '3'.repeat(64) };
export const LOG_LINE = '% Unknown command: widget init';
/** What the Hub says of a check that broke, in the form it said it on 2026-12-23 for the 24 cases of a batch. */
export const UNJUDGED = '未知（检查 workbook_verified 的被判对象没有构建出来）：包内函数的输出超过了大小上限，已被终止';
export const autoidOf = (n: number): string => '99000000000000' + String(1000 + n);
const two = (n: number): string => String(n).padStart(2, '0');
const planOf = (k: string, how: string, ir = false) => (ir ? { schema: 'plan-ir@1', item: 'doc:' + k, handling: 'handled', text: '合成计划', steps: [{ object: 'dut0', method: 'exec', args: ['widget init ' + how], keywords: {} }], expects: [] } : { item: 'doc:' + k, handling: 'handled', slots: { plan: [{ text: '合成计划', data: { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [{ object: 'dut0', method: 'exec', args: ['widget init ' + how], keywords: {}, description: '一步' }] } }] } });
const ok = (stdout = '{"ok":true}'): ToolRun => ({ code: 0, stdout, stderr: '' });
const OVER: Failure = { kind: 'booking_over' };
/** What the readers of the jobs say of a workbook that the executor turned down, where the Hub gives no fact. */
const turnedDown = (outcome: string): { fact: string; next_action: string } => parseRunJobs({ schema: 'run-jobs@1', run: 'x', jobs: [{ job: 'j', verification_run: 'run_01' + 'a'.repeat(24), plan_run: 'run_01' + 'b'.repeat(24), items: ['x'], sha256: 'c'.repeat(64), frozen: false, ended: 'done', outcome, rows: null }] }, 'x')[0]!.missing_facts![0]!;
/** The recomposition run that a renewal opens, where the manuals or the recomposition pack are new. */
const renewedRecomposeRunOf = (n: number): string => 'run_01recomposerecompose' + two(n);
const planRunOf = (n: number, width = 2): string => 'run_01planplanplanplanplan' + String(n).padStart(width, '0');
const mergeRunOf = (n: number, width = 2): string => 'run_01mergemergemergemerge' + String(n).padStart(width, '0');
const batchPlanRunOf = (n: number, width = 2): string => 'run_01batchplanbatchplanba' + String(n).padStart(width, '0');
/**
 * What a command of the flow writes: 'state' the state of the compile, 'alone' the state with the run or the round it points at, a tool by its name its own files, and 'reads' nothing that another command writes.
 */
function kindOf(command: string): string {
  const [tool, sub] = commandOf(command).split(' ');
  if (tool !== 'pipeline.ts') return tool === 'download-returns.ts' || tool === 'open-merge.ts' ? tool : 'reads';
  return ['resume', 'next', 'stop-case'].includes(sub!) ? 'state' : ['init', 'rework', 'apart', 'whole', 'reopen', 'renew', 'rebook', 'set-aside', 'finish-scope'].includes(sub!) ? 'alone' : sub === 'checkpoint' ? sub : 'reads';
}

/** A downloaded plan run of `count` cases that a writer's draft is checked against. */
export async function draftRun(run: string, count = 1) {
  const group = caseGroup();
  const items = Array.from({ length: count }, (_, n) => ({
    id: 'doc:' + two(n), label: '合成', location: QUOTE.reference,
    fields: { autoid: autoidOf(n), node: 'n/' + two(n), expected_nodes: [QUOTE] },
  }));
  await writeDownload('plan-run', frozenRun({ run, items, groups: [group.group], sources: group.sources,
    root: COMMAND_CATALOG.root, command_policy: COMMAND_CATALOG.policy }), COMMAND_CATALOG, group.objects);
}

export const draftPlan = (index: string, interval = 60) => JSON.stringify({
  schema: 'plan-ir@1', item: 'doc:' + index, handling: 'handled', text: '合成草稿',
  steps: [{ object: 'widget-seat', method: 'configure', args: ['widget health interval ' + interval], keywords: {} }],
  expects: [{ after: 1, locator: { reference: QUOTE.reference, span: [0, QUOTE.text.length] } }],
}, null, 2) + '\r\n';

export interface Out { code: number; output: string }
export interface Options {
  cases?: number; batchSize?: number; hubUrl?: string; slices?: number | ((run: number) => number); card?: boolean;
  /** `run` counts the runs that are read, and one that is read again after a cut counts once more. `merge` is the run itself. */
  verdict?: (run: number, autoid: string, plan: string, merge: string) => string;
  /** The runs whose results the Hub cannot prove: each of their rows keeps what the runner had reported, has no verdict, and names the fact that is missing for one. */
  unproven?: (run: number) => boolean;
  /** A run that puts nothing on a device: the Hub does not send it, with the fact it gives, or the executor turns the whole workbook down, of which the Hub gives none (`outcome`). */
  unsent?: (asked: number, cases: readonly string[]) => string | { fact: string; next_action?: string } | { outcome: EffectOutcome } | undefined; abortedRun?: boolean;
  /** A hand-in that the Hub refuses to send without a job of it, as where another job has the test environment: its list of jobs has nothing of it, and the answer to the hand-in says why. */
  noJob?: (asked: number, cases: readonly string[]) => { fact: string; next_action?: string } | undefined;
  /** A run of which the Hub does not know what came of it, as long as this says so ('unknown'), and one that an administrator has settled without a result ('settled'). */
  lost?: (run: string, asked: number) => 'unknown' | 'settled' | undefined;
  cleanupProbe?: { device: string; bed?: string; command: string };
  intercept?: (tool: string, words: string[], count: number) => Out | Promise<Out | undefined> | undefined;
  gate?: (tool: string, args: string[]) => ToolRun | undefined;
  /** The launch before had this command of the pipeline carried out and was stopped before it had the answer: it is carried out once more, and the flow has the second answer alone. */
  twice?: (words: string[]) => boolean;
  /** How long a tool that the pipeline calls takes, in milliseconds of the bench's clock. None takes any time unless a test says so. */
  takes?: (tool: string, args: string[]) => number;
  writes?: (label: string, start: number) => boolean; ends?: (label: string, start: number, options: { prompt: string; model?: string; maxDurationMs?: number; schema?: object }) => boolean | Promise<boolean>;
  writerResult?: (label: string, start: number, written: boolean) => unknown;
  /** What Circle says when it has no subagent of this type: the call is refused, it does not run and fail. */
  refuses?: (agentType: string, label: string) => string | undefined;
  /** What the reader of a plan answers to the last question before its case ends as a defect of the device. Nobody answers unless a test says so. */
  reader?: (call: { prompt: string; autoid: string }) => unknown;
  attributor?: (call: { prompt: string; autoid: string; run: number; attempt: number; schema: object; maxDurationMs?: number }) => unknown;
  assemble?: (call: { words: string[]; notes: Record<string, unknown> }) => { out: string; code: number } | undefined;
  submitPlans?: (call: { run: string; model: string; plans: string }) => Out | undefined;
  openDecision?: (argv: string[]) => Out | undefined;
  /** What the subagent that picks specifications by their titles hands back. */
  finder?: (call: { prompt: string; schema: object }) => unknown;
  /** What the open tool says to stderr before its answer when it had to wait for the Hub: Circle puts stderr and stdout into one output, so these lines come first. */
  openNotes?: () => string[];
  deviceRead?: (call: { booking: string; device: string; line: string; out: string; bed?: string; inventory?: string }) => Out | undefined;
  /** The cases of a hand-in that the Hub judges wrong, at the check of the plans or at that of their workbook (`stage`). `plans`: what is handed in, by case. */
  refuse?: (attempt: number, handIn: { cases: string[]; stage: 'plan' | 'merge'; plans: Record<string, string> }) => { kind: 'plan' | 'merge'; cases: Array<{ item: string; requirement: string; words: string; english?: string }> } | undefined;
  /** Of the cases of one hand-in to the Hub (the plans of a merge, then its workbook), those the Hub gives no judgement of. Kept as tools/open-merge.ts keeps it: asked once more, then in unjudged.json. */
  unjudged?: (handIn: { cases: string[]; stage: 'plan' | 'merge'; n: number }) => string[] | undefined;
  /** The jobs of the compiles set aside, as the Hub has them now. */
  previousJobs?: () => { active?: number; lost?: number };
  /** The runs of these that the Hub does not let go. */
  previousLeft?: () => Array<{ run: string; reason: string }>;
  /** What the Hub answers when a launch asks whether the inputs of the folder's compile are the same now; by default, that nothing changed. */
  inputs?: (asked: number) => { changed?: string[]; unknown?: string[]; fails?: string } | undefined;
  /** The bookings that are over, by their runs: the Hub opens no plan run of a round under one of them, reads no device for it, and sends no workbook to the devices that was merged under it. */
  over?: ReadonlySet<string>;
  /** What the open tool finds of the booking of a launch for the round. By default the round's is over where the launch has another, unless `over` is given and does not name it, and the other one holds its devices with its build. */
  booked?: (before: string, booking: string) => { over?: boolean; documents?: true; refused?: { fact: string; next_action: string } } | Failure | undefined;
  /** The rules of the executor and the configuration of the environment, by what they say, as they are registered now. A run is bound to those of its opening, or to the revisions that it is opened with. */
  documents?: () => { contract: Record<string, unknown>; profile: Record<string, unknown> };
  /**
   * Batches go to the devices while others are still written, as they do where a writer takes minutes. The writers of the bench end at once, and what came first would be chance: without this a batch waits for the
   * end of the writing, and a test that sets it holds a writer back with `ends`.
   */
  meanwhile?: true;
  /** The carried plans whose release does not count under the pack of now: they are audited again. */
  stripped?: (autoid: string) => boolean;
  /** What the Hub says of the test hosts of the booking that it did not read when a run is opened. */
  unread?: () => string | undefined;
  /** The digest of the contract of the executor that a plan run freezes, by the directory it is downloaded into. */
  rules?: (dir: string) => string;
  /** The version of the pack that runs are opened under now, as the Hub writes it into run.json. */
  pack?: () => string;
  /** The group of a plan run, with the contract, the profile and the inventory it is bound to now: what the executor carries out is read from it. */
  bound?: () => Record<string, unknown>;
  /**
   * Every test case as its author wrote it, and the entries of the manual that a plan run locks: both stand in the run directories and in what the Hub exports (`exported`), so a quote of either can be checked. The
   * plans are written in the form writers use, and the runs have numbers of full length, which such a check asks for. `specification`: the text of a file that the recomposition run is bound to (specificationOf).
   */
  quoted?: { author: string; root: string; entries: Array<{ reference: string; statement: string }>; specification?: string };
  /** The line a device answers a case with, in its log and its session. LOG_LINE where nothing is given. */
  says?: (autoid: string) => string | undefined;
  /** The session of the device, where it is to hold what the steps of the plan were answered, as a real one does. */
  session?: (autoid: string) => string | undefined;
  /**
   * Which batches go into one workbook for the run of all cases (tools/pipeline.ts, openWhole), by their numbers. Unless a test says so, no two fit into one: then each batch runs as a whole and is delivered, and what a test is about ends
   * with that.
   */
  whole?: (batches: number[], asked: number) => WholePlan;
  /** The executor ends this run at its time limit after so many of its cases: the others have no output. */
  cutAfter?: (run: number, merge: string) => number | undefined;
  /** The cases of a workbook that the Hub was given for the devices, and the rows of a run that is back. */
  handedIn?: (cases: readonly string[], run: string) => void; ran?: (rows: ReadonlyArray<{ item: string; verdict: string }>, run: string) => void;
}

/** The reference of a bound specification: the digest of its bytes. */
export const specificationOf = (text: string): string => 'src:' + createHash('sha256').update(text).digest('hex');
export async function makeWorld(options: Options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'compile-flow-'));
  process.chdir(dir);
  const count = options.cases ?? 1;
  // Downloads keep all item indices at one width. A pipeline label still has a minimum width of two.
  const indexOf = (n: number) => two(n).padStart(String(count - 1).length, '0');
  const commands: string[] = [], labels: string[] = [], logs: string[] = [], phases: string[] = [], stages: string[] = [], totals: Record<string, number> = {}, pipelineCalls: string[] = [], tasks: Array<{ words: string[] }> = [], started: string[] = [];
  const merges = new Map<string, { plan: string; cases: string[]; booking: string }>(), delivered: Array<{ notes: Record<string, unknown>; words: string[] }> = [];
  const resubmits: Array<{ run: string; model: string; plans: string }> = [], deviceReads: Array<{ booking: string; device: string; line: string; out: string; bed?: string; inventory?: string }> = [];
  const asked = new Map<string, number>(), tally = (key: string): number => { const n = (asked.get(key) ?? 0) + 1; asked.set(key, n); return n; };
  const short = new Set<string>(), deviceRuns = { n: 0 }, sliceLeft = { n: -1 }, digits = options.quoted ? 4 : 2, planTexts = new Map<string, Record<string, string>>(), built = new Map<string, Record<string, string>>(), jobsOf = new Map<string, unknown>(), outputs = new Map<string, string>(), refusedNow = new Map<string, { fact: string; next_action?: string } | undefined>(), unread = new Set<string>(), rounds = new Map<string, string>();
  let opens = 0, batchPlanRuns = 0, now = Date.UTC(2026, 10, 26, 4, 0, 0), working = 0, most = 0;
  const running: string[] = [];
  const wordsOf = (line: string): string[] => [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
  const at = (words: string[], name: string): string | undefined => { const i = words.indexOf(name); return i < 0 ? undefined : words[i + 1]; };
  const expand = (word: string): string => (word === '%HUB_URL%' ? (options.hubUrl ?? 'http://127.0.0.1:9/mcp') : word);
  const allAutoids = Array.from({ length: count }, (_, n) => autoidOf(n));
  const batchSize = options.batchSize ?? 64;
  const totalBatches = Math.max(1, Math.ceil(allAutoids.length / batchSize));
  const batches = Array.from({ length: totalBatches }, (_, idx) => {
    const slice = allAutoids.slice(idx * batchSize, (idx + 1) * batchSize);
    return { batch: idx + 1, total: totalBatches, count: slice.length, cases: slice };
  });
  const estimated_minutes = Math.max(1, Math.ceil(count * 0.5));
  /** The documents as the Hub names them: each revision by the digest of its text. */
  const texts = new Map<string, string>(), boundTo = new Map<string, Record<string, unknown>>();
  const registered = (): Record<string, string> => Object.fromEntries(Object.entries(options.documents?.() ?? {}).map(([slot, value]) => { const text = JSON.stringify(value), name = DOCS[slot as 'contract' | 'profile'].split('@')[0] + '@' + createHash('sha256').update(text).digest('hex'); texts.set(name, text); return [slot, name]; }));
  const openOf = (): string => (JSON.parse(readFileSync('pipeline.json', 'utf8')) as { open?: string }).open ?? 'open-compile.json';
  /** Of a booking that is over the Hub names no documents. */
  const newerThan = (openFile: string, booking?: string) => { const open = JSON.parse(readFileSync(openFile, 'utf8')) as Record<string, unknown>; return options.over?.has(booking ?? String(open.booking)) ? [] : Object.entries(registered()).flatMap(([slot, document]) => (open[slot] === document ? [] : [{ slot, document }])); };
  const record = (extra: Record<string, unknown> = {}, args: readonly string[] = []) => {
    const named = Object.fromEntries(Object.keys(DOCS).flatMap((slot) => (args.includes('--' + slot) ? [[slot, at([...args], '--' + slot)]] : [])));
    const made: Record<string, unknown> = { schema: 'open-compile@1', ready: true, subject: 'agile:mindmap:900001', product: 'widget', build: 'Fixture_Build_A', booking: BOOKING, recompose_run: RECOMPOSE_RUN, recompose_record: REFERENCE, items: count, estimated_minutes, batches, ...DOCS, ...registered(), ...named, ...extra };
    boundTo.set(String(made.plan_run), made);
    return made;
  };
  const writeJson = async (path: string, value: unknown) => { await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, JSON.stringify(value)); };
  const lroOut = (name: string, done: boolean, meta: Record<string, unknown>, key: 'response' | 'error', body: Record<string, unknown>) => JSON.stringify({ name, done, metadata: meta, [key]: body });

  const nodesOf = (run: string): string => [{ schema: 'run-knowledge@1', run, root: options.quoted!.root, nodes: 1 }, { path: '/manual/synthetic', entries: options.quoted!.entries }].map((row) => JSON.stringify(row)).join('\n');
  /** What the Hub exports of a run under this path, as far as the check of two quotes reads it. */
  const exported = (path: string): string | undefined => {
    const [, run, file, digest] = /^\/run-export\/(run_[a-z0-9]+)\/(run|knowledge|jobs|sources)(?:\/([0-9a-f]+))?$/.exec(path) ?? [];
    if (run === undefined || !options.quoted) return undefined;
    const { specification } = options.quoted, bound = specification === undefined ? undefined : specificationOf(specification);
    if (file === 'sources') return bound === 'src:' + digest ? specification : outputs.get(digest!);
    if (file === 'jobs') return jobsOf.has(run) ? JSON.stringify(jobsOf.get(run)) : undefined;
    return file === 'knowledge' ? nodesOf(run) : JSON.stringify({ schema: 'run-export@1', run: { run, root: options.quoted.root, ...(bound === undefined ? {} : { sources: [{ slot: 'evidence', reference: bound }] }), items: allAutoids.map((autoid, n) => ({ id: 'doc:' + indexOf(n), fields: { autoid, title: '合成用例', steps: [{ text: options.quoted!.author, expected: ['合成'] }] } })) } });
  };
  const downloadRun = async (out: string, run: string, kind: 'recompose' | 'plan') => {
    await mkdir(join(out, 'items'), { recursive: true }); await mkdir(join(out, 'briefs'), { recursive: true });
    for (let n = 0; n < count; n++) {
      const i = indexOf(n);
      if (kind === 'recompose') await writeJson(join(out, 'items', i + '.json'), { id: 'n/r' + i, fields: { case_id: autoidOf(n), node: 'n/' + i } });
      else { await writeJson(join(out, 'items', i + '.json'), { id: 'doc:' + i, fields: { autoid: autoidOf(n), title: '合成用例 ' + i, ...(options.quoted ? { steps: [{ text: options.quoted.author, expected: ['合成'] }] } : {}) }, location: { selector: 'n/' + i } }); await writeFile(join(out, 'briefs', i + '.md'), '合成简报'); }
    }
    if (kind === 'plan' && options.cleanupProbe) {
      await writeJson(join(out, 'sources', 'profile.json'), { ...(options.cleanupProbe.bed ? { bed: options.cleanupProbe.bed } : {}), seats: [{ object: 'dut0', device: options.cleanupProbe.device }] });
      await writeJson(join(out, 'sources', 'contract.json'), { cleanup: { objects: ['dut0'], rules: [{ prefixes: ['widget'], line: 1, probe: { command: options.cleanupProbe.command, reference: 'tree:' + 'a'.repeat(64) + '/commands/show', read_only: true } }] } });
    }
    if (kind === 'plan' && options.documents) for (const slot of ['contract', 'profile']) await writeJson(join(out, 'sources', slot + '.json'), JSON.parse(texts.get(String(boundTo.get(run)?.[slot]))!));
    if (options.quoted) { await mkdir(join(out, 'knowledge'), { recursive: true }); await writeFile(join(out, 'knowledge', 'nodes.jsonl'), nodesOf(run)); }
    const specification = options.quoted?.specification;
    if (specification !== undefined && kind === 'recompose') {
      await mkdir(join(out, 'sources'), { recursive: true }); await writeFile(join(out, 'sources', 'evidence'), specification);
      await writeJson(join(out, 'references.json'), { run_reference: REFERENCE }); await writeJson(join(out, 'sources.json'), [{ slot: 'evidence', reference: specificationOf(specification), file: 'sources/evidence', media_type: 'text/markdown' }]);
    } else if (kind === 'plan' && (specification !== undefined || options.rules)) await writeJson(join(out, 'sources.json'), [...(specification === undefined ? [] : [{ slot: 'recomposition_run', reference: REFERENCE, file: null }]), ...(options.rules ? [{ slot: 'contract', reference: 'src:' + options.rules(out), file: null, sha256: options.rules(out) }] : [])]);
    await writeJson(join(out, 'run.json'), { run, ...(options.pack ? { pack: options.pack() } : {}), ...(options.bound && kind === 'plan' ? { groups: [options.bound()] } : {}), ...(options.quoted ? { root: options.quoted.root } : options.documents ? { root: 'a'.repeat(64) } : {}), sources: Object.entries(DOCS).map(([slot, external]) => ({ slot, external, reference: 'src:' + external.split('@')[1] })) });
  };

  const recordsAnswer = ok('合成答复\n供模型引用\n' + JSON.stringify({ call_result: 'ok', acceptance: 'accepted', result: { partitions: { accepted: Array.from({ length: count }, (_, n) => ({ item: 'n/r' + indexOf(n), requirements: [{ requirement: 'record', status: 'satisfied', claims: [] }] })) } } }));
  const inner: RunTool = async (skill, tool, args) => {
    const word = (name: string) => at(args, name)!;
    pipelineCalls.push(skill + '/' + tool + ' ' + args.join(' '));
    now += options.takes?.(tool, args) ?? 0;
    const gated = options.gate?.(tool, args);
    if (gated) return gated;
    if (tool === 'task-brief.ts') return ok('派发提示 ' + word('--role') + ' ' + word('--case'));
    if (tool === 'submit-records.ts') return recordsAnswer;
    if (tool === 'round-booking.ts') {
      const before = String((JSON.parse(readFileSync(word('--open'), 'utf8')) as { booking: string }).booking), given = word('--booking'), found = options.booked?.(before, given);
      const failure = found !== undefined && 'kind' in found ? found : options.over?.has(before) && options.over.has(given) ? OVER : undefined;
      const over = options.over?.has(before) ?? given !== before, newer = newerThan(word('--open'), over ? given : before);
      return failure === undefined ? ok(JSON.stringify({ schema: 'round-booking@1', over, ...(newer.length ? { newer } : {}), ...found })) : { code: SYSEXITS.EX_DATAERR, stdout: '', stderr: '合成：这次启动给的预订不能用', failure };
    }
    if (tool === 'open-compile.ts') {
      if (options.over?.has(word('--booking'))) return { code: SYSEXITS.EX_DATAERR, stdout: '', stderr: '合成：这次预订没有当前账户持有的有效租约', failure: OVER };
      opens++;
      const planRun = planRunOf(opens, digits);
      await writeJson(word('--out'), record({ booking: word('--booking'), ...(args.includes('--booking-acquired') ? { booking_acquired: true } : {}), builds_unread: options.unread?.(), plan_run: planRun, plan_record: 'rec:' + 'b'.repeat(64), ...(args.includes('--recompose-run') ? { recompose_run: word('--recompose-run'), recompose_record: word('--recompose-record') } : { recompose_run: renewedRecomposeRunOf(opens) }), ...(args.includes('--whole') ? { batches: [{ batch: 1, total: 1, count, cases: allAutoids }] } : {}), ...(args.includes('--autoid') ? { autoid: word('--autoid') } : {}), ...(args.includes('--judge') ? { judge: word('--judge') } : {}), ...(args.includes('--exclude') ? { exclude: word('--exclude').split(',') } : {}) }, args));
      return ok('就绪：用例重组运行 ' + RECOMPOSE_RUN + '、脚本编写运行 ' + planRun + '，共 ' + count + ' 条用例');
    }
    if (tool === 'download-run.ts') { await downloadRun(word('--out'), word('--run'), skill === 'recompose' ? 'recompose' : 'plan'); return ok(); }
    if (tool === 'whole-workbooks.ts') { const batches = [...new Set((JSON.parse(word('--cases')) as PassedCase[]).map((one) => one.batch))]; return ok(JSON.stringify(options.whole?.(batches, tally('whole')) ?? { workbooks: batches.map((one) => ({ batches: [one], seconds: 60 })), apart: { rows: true } })); }
    if (tool === 'open-batch.ts' && args.includes('--whole')) return ok(JSON.stringify({ recompose_run: WHOLE_RECOMPOSE_RUN, recompose_record: 'rec:' + 'e'.repeat(64) }));
    // The two runs a batch has of its own from the second batch on: the real tool opens them at the Hub and keeps them beside the open-compile file.
    if (tool === 'open-batch.ts') {
      const openFile = word('--open'), batch = Number(word('--batch')), known = readOpeningBatchRuns(openFile);
      known.set(batch, { plan_run: String((JSON.parse(readFileSync(openFile, 'utf8')) as { plan_run: string }).plan_run), recompose_run: 'run_01batchrecomposebatch' + two(batch), recompose_record: 'rec:' + 'c'.repeat(64), late_run: 'run_01batchplanbatchplan0' + two(batch) });
      await writeBatchRuns(openFile, known);
      return ok(JSON.stringify({ batch, opened: true }));
    }
    if (tool === 'carry-plans.ts') {
      mkdirSync(word('--plans'), { recursive: true });
      const again = (args.includes('--rework') ? word('--rework') : args.includes('--exclude') ? word('--exclude') : '').split(',').filter(Boolean);
      const carried = readdirSync(word('--source-plans')).filter((name) => name.endsWith('.json')).map((name) => {
        const k = name.slice(0, -5), autoid = autoidOf(Number(k)), file = join(word('--plans'), name), text = readFileSync(join(word('--source-plans'), name), 'utf8');
        if (again.includes(autoid)) return null;
        writeFileSync(file, text);
        return { autoid, file, sha256: createHash('sha256').update(text).digest('hex'), ...(options.stripped?.(autoid) ? { fidelity: 'stripped' } : {}) };
      }).filter((row) => row !== null);
      return ok(JSON.stringify({ schema: 'carry-plans@1', carried, needs_recheck: [], skipped: { rework: again } }));
    }
    return ok();
  };

  const execute = async (command: string, opts: { timeout?: number; label?: string; phase?: string } = {}): Promise<Out> => {
    // The state of a compile has no lock. The commands of the writers' loop come one after another, and a batch may be merged and waited for beside them, by commands that do not write it; one that opens a run or
    // a round anew has nothing beside it. The checkpoint, a merge and a wait are files of their own, each written by one command at a time.
    const name = kindOf(command.split('\n')[0]!);
    assert.ok(!running.includes('alone') && (name !== 'alone' || running.length === 0) && (name === 'reads' || !running.includes(name)), 'commands side by side that write the same: ' + [...running, name].join(', '));
    running.push(name);
    try {
      // As the client does it: a command that names no stage belongs to the one that was entered last.
      commands.push(command); labels.push(opts.label ?? ''); stages.push(opts.phase === undefined ? phases.at(-1) ?? '' : stageOf(opts.phase));
      assert.ok(opts.timeout !== undefined && opts.timeout <= 600 && opts.label, 'each command names itself and takes at most what a command may');
      assertStepName(opts.label);
      const [first, ...rest] = command.split('\n'), heredoc = first!.endsWith(" <<'EOF'");
      const line = first!.replace(/^\(echo [^)]*\) \| /, '');
      const words = wordsOf(heredoc ? line.slice(0, -" <<'EOF'".length) : line);
      assert.equal(words[0], 'node');
      const tool = basename(words[1]!), argv = words.slice(2);
      const piped = first!.includes('(echo ');
      const stdin = heredoc ? rest.slice(0, rest.indexOf('EOF')).map((l) => (l === '%HUB_TOKEN%' ? SECRETS[0]! : l)) : piped ? SECRETS.filter(() => first!.includes('%HUB_TOKEN%')) : [];
      const overridden = await options.intercept?.(tool, argv, tally(tool + ' ' + (tool === 'pipeline.ts' ? argv[0] : '')));
      if (overridden) return overridden;
      // The Hub of the bench keeps no runs: what became of those of a compile that was set aside is what the test says.
      if (tool === 'pipeline.ts' && argv[0] === 'end-previous') return { code: 0, output: JSON.stringify({ schema: 'previous-ended@1', ended: 0, left: options.previousLeft?.() ?? [] }) };
      if (tool === 'pipeline.ts' && argv[0] === 'previous-jobs') return { code: 0, output: JSON.stringify({ schema: 'previous-jobs@1', active: 0, lost: 0, ...options.previousJobs?.() }) };
      if (tool === 'pipeline.ts' && argv[0] === 'inputs') {
        const said = options.inputs?.(tally('inputs asked')) ?? {};
        if (said.fails !== undefined) return { code: SYSEXITS.EX_UNAVAILABLE, output: said.fails };
        // Asked of the plan run that the state is at, as the tool does: a run that a renewal opened and did not keep is none of the compile's.
        const at = existsSync('pipeline.json') ? (JSON.parse(readFileSync('pipeline.json', 'utf8')) as { plan_run: string }).plan_run : planRunOf(opens, digits), rows = (list: string[] | undefined) => (list ?? []).map((what) => ({ run: at, what }));
        return { code: 0, output: JSON.stringify({ schema: 'compile-inputs@1', changed: rows(said.changed), unknown: rows(said.unknown), ...(existsSync('pipeline.json') && !said.changed?.length && newerThan(openOf()).length ? { documents: newerThan(openOf()) } : {}) }) };
      }
      if (tool === 'pipeline.ts') {
        const carryOut = (): Promise<Out> => capturing(() => pipelineMain(argv.map(expand), async () => stdin, inner, undefined, () => now, async (ms) => { now += ms; }));
        if (options.twice?.(argv)) await carryOut();
        const said = await carryOut();
        return options.meanwhile ? said : { ...said, output: said.output.replace(/,"(?:settled|partly)":\[[\d,]*\]/g, '') };
      }
      // A Hub that has nothing to say of the test environment: the tool prints this and the launch goes on.
      if (tool === 'update-environment.ts') return { code: 0, output: JSON.stringify({ schema: 'environment-update@1' }) };
      if (tool === 'open-compile.ts') {
        const out = at(argv, '--out')!, decided = options.openDecision?.(argv);
        if (decided) return decided;
        if (existsSync(out)) return { code: SYSEXITS.EX_TEMPFAIL, output: '已被占用：--out ' + out + ' 已经存在，不覆盖。另给一个新文件名' };
        opens++;
        const booking = at(argv, '--booking') ?? BOOKING, product = at(argv, '--product') ?? 'widget', build = at(argv, '--build') ?? 'Fixture_Build_A';
        const unread = options.unread?.();
        await writeJson(out, record({ ...(at(argv, '--spec') ? { spec: (JSON.parse(readFileSync(at(argv, '--spec')!, 'utf8')) as Array<{ file: string }>).map((one) => one.file) } : {}), ...(at(argv, '--searched') ? { specifications_searched: true, subject: at(argv, '--subject') } : {}), ...(at(argv, '--begun-anew') ? { begun_anew: true } : {}), ...(at(argv, '--install-run') ? { install_run: at(argv, '--install-run') } : {}), builds_unread: unread, product, build, booking, plan_run: planRunOf(opens, digits), ...(at(argv, '--autoid') ? { autoid: at(argv, '--autoid') } : {}), ...(at(argv, '--booking-acquired') ? { booking_acquired: true } : {}), ...(at(argv, '--exclude') ? { exclude: at(argv, '--exclude')!.split(',') } : {}) }));
        const readySignal = JSON.stringify({ schema: 'open-compile-ready@1', recompose_run: RECOMPOSE_RUN, plan_run: planRunOf(opens, digits), cases: count, batches: totalBatches, ...(unread === undefined ? {} : { notes: [hostsUnread(unread)] }) });
        return { code: 0, output: [...(options.openNotes?.() ?? []), '就绪：用例重组运行 ' + RECOMPOSE_RUN + '、脚本编写运行 ' + planRunOf(opens, digits) + '，共 ' + count + ' 条用例。\n' + readFileSync(out, 'utf8') + '\n' + readySignal].join('\n') };
      }
      if (tool === 'download-run.ts') { await downloadRun(at(argv, '--out')!, at(argv, '--run')!, words[1]!.includes('/recompose/') ? 'recompose' : 'plan'); return { code: 0, output: JSON.stringify({ run: at(argv, '--run'), written: 3 }) }; }
      if (tool === 'open-merge.ts') {
        const plans = at(argv, '--plans')!, out = at(argv, '--out')!, batchNo = at(argv, '--batch'), opened = JSON.parse(readFileSync(at(argv, '--open')!, 'utf8')) as { plan_run: string; booking: string; plan_booking?: string; batches?: Array<{ batch: number; cases: string[] }> }, statePath = join(out, 'merge-state.json'), op = 'operations/merge/' + opened.plan_run;
        await mkdir(out, { recursive: true });
        let st = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) as { step: string; asked?: true; batch_plan_run?: string; merge_run?: string; opened_at?: string; xlsx?: string; workbook?: string; without?: string[]; plans?: string } : null;
        const allCases = readdirSync(plans).filter((name) => name.endsWith('.json')).map((name) => autoidOf(Number(name.slice(0, -5))));
        const matchedBatch = batchNo ? opened.batches?.find((b) => String(b.batch) === batchNo) : undefined;
        const without = at(argv, '--without')?.split(',') ?? [], cases = matchedBatch ? allCases.filter((id) => matchedBatch.cases.includes(id) && !without.includes(id)) : allCases;
        const plansOf = (): Record<string, string> => Object.fromEntries(readdirSync(plans).filter((name) => name.endsWith('.json')).map((name) => [autoidOf(Number(name.slice(0, -5))), readFileSync(join(plans, name), 'utf8')]));
        // The workbook has the plans as they were when it was built, whatever a later step names.
        const inWorkbook = (): Record<string, string> => built.get(out) ?? plansOf();
        const notJudged = async (stage: 'plan' | 'merge'): Promise<Out | undefined> => {
          const left = options.unjudged?.({ cases, stage, n: tally('hand-in') }) ?? [], step = stage === 'plan' ? 'submit_plan' : 'submit_merge';
          const { asked: before, ...at } = st ?? { step };
          st = at;
          if (!left.length) return undefined;
          if (!before) {
            await writeJson(statePath, { schema: 'open-merge-state@1', plan_run: opened.plan_run, ...at, step, asked: true });
            return { code: 0, output: JSON.stringify({ name: op, done: false, metadata: { schema: 'open-merge-operation@1', plan_run: opened.plan_run, step, next_step: step, unjudged: left.length, said: UNJUDGED, poll_interval_seconds: 0 } }) };
          }
          const file = join(out, 'unjudged.json'), msg = '暂时不可用：' + left.length + ' 条自动化用例交给 Hub 检查了两次，都没有得到结论：' + UNJUDGED + '。';
          await writeJson(file, { schema: 'merge-unjudged@1', plan_run: opened.plan_run, run: at.merge_run ?? at.batch_plan_run ?? opened.plan_run, ...(batchNo ? { batch: Number(batchNo) } : {}), cases: left.map((id) => ({ item: 'doc:' + indexOf(allAutoids.indexOf(id)), requirement: stage === 'plan' ? 'commands_known' : 'workbook_verified', words: UNJUDGED })), said: UNJUDGED });
          return { code: SYSEXITS.EX_UNAVAILABLE, output: msg + '\n' + lroOut(op, true, {}, 'error', { code: SYSEXITS.EX_UNAVAILABLE, message: msg, unjudged: file }) };
        };
        // A batch of a compile is judged in a plan run of its own, opened by the merge tool's first step. So are the plans of a round that goes on under another booking than it was opened under.
        const ofBatch = batchNo === undefined ? {} : { batch: Number(batchNo) };
        // And so are those of a workbook that is merged anew behind a merge run that follows the plan run already.
        const followed = (run: string): boolean => [...merges.values()].some((one) => one.plan === run);
        if (!st && (batchNo !== undefined || opened.plan_booking !== undefined || existsSync(join(dirname(out), 'merge-1')) && followed(opened.plan_run))) {
          const batchPlanRun = batchPlanRunOf(++batchPlanRuns, digits);
          await writeJson(statePath, { schema: 'open-merge-state@1', plan_run: opened.plan_run, ...ofBatch, batch_plan_run: batchPlanRun, step: 'submit_plan', ...(without.length ? { without } : {}), plans });
          return { code: 0, output: JSON.stringify({ name: op, done: false, metadata: { schema: 'open-merge-operation@1', plan_run: opened.plan_run, step: 'start_plan_run', next_step: 'submit_plan', batch_plan_run: batchPlanRun, poll_interval_seconds: 0 } }) };
        }
        if (!st || st.step === 'submit_plan') {
          const judged = st?.batch_plan_run ?? opened.plan_run;
          // The Hub takes no plans for a run that another follows.
          if (followed(judged)) { const msg = '参数无效：这次运行已有后续的运行，不再接受提交（位置 /run）'; return { code: SYSEXITS.EX_DATAERR, output: msg + '\n' + lroOut(op, true, {}, 'error', { code: SYSEXITS.EX_DATAERR, message: msg }) }; }
          const refusal = options.refuse?.(tally('merge attempt'), { cases, stage: 'plan', plans: plansOf() });
          if (refusal?.kind === 'plan') {
            const msg = '参数无效：Hub 没有判正确的自动化用例有 ' + refusal.cases.length + ' 条，不能合并';
            return { code: SYSEXITS.EX_DATAERR, output: msg + '\n' + lroOut(op, true, {}, 'error', { code: SYSEXITS.EX_DATAERR, message: msg, cases: refusal.cases }) };
          }
          const open = await notJudged('plan');
          if (open) return open;
          await writeJson(statePath, { schema: 'open-merge-state@1', plan_run: opened.plan_run, plans, ...(st ?? {}), step: 'build_and_upload_workbook', plan_submitted: true });
          return { code: 0, output: JSON.stringify({ name: op, done: false, metadata: { schema: 'open-merge-operation@1', plan_run: opened.plan_run, step: 'submit_plan', next_step: 'build_and_upload_workbook', poll_interval_seconds: 0 } }) };
        }
        if (st.step === 'build_and_upload_workbook') {
          built.set(out, plansOf());
          await writeJson(statePath, { schema: 'open-merge-state@1', plan_run: opened.plan_run, ...st, step: 'start_merge_run', workbook: 'src:' + 'c'.repeat(64), xlsx: join(out, 'case.xlsx') });
          return { code: 0, output: JSON.stringify({ name: op, done: false, metadata: { schema: 'open-merge-operation@1', plan_run: opened.plan_run, step: 'build_and_upload_workbook', next_step: 'start_merge_run', poll_interval_seconds: 0 } }) };
        }
        if (st.step === 'start_merge_run') {
          const merge = st.merge_run ?? mergeRunOf(merges.size + 1, digits);
          planTexts.set(merge, inWorkbook());
          if (!merges.has(merge)) merges.set(merge, { plan: st.batch_plan_run ?? opened.plan_run, cases, booking: opened.booking });
          rounds.set(merge, opened.plan_run + ' ' + opened.booking);
          const twice = [...unread].find((run) => run !== merge && rounds.get(run) === rounds.get(merge) && merges.get(run)!.cases.some((autoid) => cases.includes(autoid)));
          assert.equal(twice, undefined, 'the cases of ' + merge + ' go to the devices once more, and nobody has read what came of ' + twice);
          await writeJson(statePath, { schema: 'open-merge-state@1', plan_run: opened.plan_run, ...st, step: 'submit_merge', merge_run: merge, opened_at: new Date().toISOString() });
          return { code: 0, output: JSON.stringify({ name: op, done: false, metadata: { schema: 'open-merge-operation@1', plan_run: opened.plan_run, merge_run: merge, step: 'start_merge_run', next_step: 'submit_merge', poll_interval_seconds: 0 } }) };
        }
        const merge = st.merge_run!, refusal = options.refuse?.(tally('merge submit'), { cases, stage: 'merge', plans: inWorkbook() });
        if (refusal?.kind === 'merge') {
          const refusedPath = join(out, 'refused.json');
          await writeJson(refusedPath, { schema: 'merge-refused@1', plan_run: opened.plan_run, merge_run: merge, cases: refusal.cases });
          await writeJson(statePath, { schema: 'open-merge-state@1', plan_run: opened.plan_run, ...st, refused: refusedPath });
          const msg = '参数无效：脚本合并运行 ' + merge + ' 里 Hub 没有判正确的有 ' + refusal.cases.length + ' 条';
          return { code: SYSEXITS.EX_DATAERR, output: msg + '\n' + lroOut(op, true, { refused: refusedPath }, 'error', { code: SYSEXITS.EX_DATAERR, message: msg, cases: refusal.cases, refused: refusedPath }) };
        }
        const open = await notJudged('merge');
        if (open) return open;
        unread.add(merge);
        const made = { schema: 'open-merge@1', plan_run: opened.plan_run, ...(st.opened_at === undefined ? {} : { opened_at: st.opened_at }), ...(st.batch_plan_run ? { ...ofBatch, batch_plan_run: st.batch_plan_run } : {}), merge_run: merge, workbook: st.workbook!, xlsx: st.xlsx!, items: cases.length, ...(st.without ? { without: st.without } : {}), ...(st.plans === undefined ? {} : { plans: st.plans }) };
        await writeJson(join(out, 'open-merge.json'), made);
        options.handedIn?.(cases, merge);
        await writeJson(statePath, { schema: 'open-merge-state@1', plan_run: opened.plan_run, ...st, step: 'done' });
        return { code: 0, output: lroOut(op, true, { schema: 'open-merge-operation@1', plan_run: opened.plan_run, merge_run: merge, step: 'done' }, 'response', made) };
      }
      if (tool === 'download-returns.ts') {
        const run = at(argv, '--run')!, out = at(argv, '--out')!, merge = merges.get(run), op = 'operations/device-run/' + run;
        assert.ok(merge, 'the run waited for is a merge run the world opened: ' + run);
        // The first hand-in is that of the merge tool. What became of a later one its answer has said (submit-plans.ts).
        if (options.noJob && !refusedNow.has(run)) refusedNow.set(run, options.noJob(tally('hand-in without a job'), merge.cases));
        if (refusedNow.get(run) !== undefined) return { code: SYSEXITS.EX_TEMPFAIL, output: '暂时不可用：Hub 还没有这次测试执行的作业。\n' + lroOut(op, false, { schema: 'device-returns-operation@1', run, ended: [], poll_interval_seconds: 20 }, 'error', { code: SYSEXITS.EX_TEMPFAIL, message: '没有作业' }) };
        if (sliceLeft.n < 0) { const total = options.slices ?? 0; sliceLeft.n = typeof total === 'function' ? total(deviceRuns.n + 1) : total; }
        if (sliceLeft.n > 0) {
          sliceLeft.n--;
          const msg = '暂时不可用：等了 ' + at(argv, '--wait') + ' 秒，上机验证还没有结束，设备输出尚未保存。用同一命令继续等待。';
          return { code: SYSEXITS.EX_TEMPFAIL, output: msg + '\n' + lroOut(op, false, { schema: 'device-returns-operation@1', run, ended: ['running'], poll_interval_seconds: 20 }, 'error', { code: SYSEXITS.EX_TEMPFAIL, message: msg }) };
        }
        sliceLeft.n = -1;
        unread.delete(run);
        const lost = options.lost?.(run, tally('lost ' + run));
        if (lost !== undefined) {
          const job = 'c'.repeat(62) + run.slice(-2);
          if (lost === 'unknown') {
            unread.add(run);
            const msg = '测试执行的结果未知，设备输出没有取回';
            return { code: SYSEXITS.EX_TEMPFAIL, output: '暂时不可用：' + msg + '。请管理员在 Hub 上处置这次测试执行，处置后用同一命令读取。\n' + lroOut(op, false, { schema: 'device-returns-operation@1', run, ended: ['unknown'], outcome_unknown: [job], poll_interval_seconds: 20 }, 'error', { code: SYSEXITS.EX_TEMPFAIL, message: msg }) };
          }
          const binding = { job, plan_run: merge.plan, ended: 'done', outcome: 'unknown' };
          jobsOf.set(run, { schema: 'run-jobs@1', run, jobs: [{ ...binding, verification_run: run, items: merge.cases, sha256: 'c'.repeat(64), frozen: false, rows: null }] });
          await writeJson(join(out, 'jobs.json'), jobsOf.get(run));
          const rows = merge.cases.map((item) => ({ item, verdict: 'none', log: null, sessions: {} }));
          await writeJson(join(out, 'index.json'), { schema: 'device-returns@1', format: RETURNS_FORMAT, run, jobs: [{ ...binding, workbook_sha256: 'c'.repeat(64), missing_facts: [], rows }] });
          options.ran?.(rows, run);
          return { code: 0, output: lroOut(op, true, { schema: 'device-returns-operation@1', run, out, jobs: 1, ended: ['done'], outcomes: { unknown: 1 } }, 'response', { outcomes: { unknown: 1 }, missing_facts: [], run, out, jobs: 1, ended: ['done'], verdicts: { none: merge.cases.length } }) };
        }
        const missingRaw = options.over?.has(merge.booking) ? { fact: '合成：这次预订没有占着测试环境', next_action: '合成：重新预订测试环境' } : short.has(run) ? { fact: '合成：重新交来的自动化用例比这份 Excel 少', next_action: '合成：重新合并' } : options.unsent?.(tally('device run asked for'), merge.cases);
        if (missingRaw !== undefined) {
          const outcome = typeof missingRaw === 'object' && 'outcome' in missingRaw ? missingRaw.outcome : 'not_dispatched';
          const mf = typeof missingRaw === 'string' ? { fact: missingRaw, next_action: '合成：补齐后重交' } : 'outcome' in missingRaw ? turnedDown(missingRaw.outcome) : { fact: missingRaw.fact, next_action: missingRaw.next_action ?? '合成：补齐后重交' };
          // The Hub keeps a refused job for every submission of the plans of a run (the merge itself, then each submit-plans.ts) and lists them all; here each carries the facts of this read.
          const refused = 1 + resubmits.filter((call) => call.run === run).length, facts = Array.from({ length: refused }, () => mf);
          await writeJson(join(out, 'index.json'), { schema: 'device-returns@1', format: RETURNS_FORMAT, run, jobs: facts.map((fact, k) => ({ outcome, missing_facts: [fact], job: 'bbbb' + (k ? String(k) : ''), plan_run: merge.plan, ended: 'done', rows: [] })) });
          jobsOf.set(run, { schema: 'run-jobs@1', run, jobs: facts.map((fact) => ({ job: 'bbbb', verification_run: run, plan_run: merge.plan, items: merge.cases, sha256: 'c'.repeat(64), frozen: false, ended: 'done', outcome, missing_facts: [fact], rows: null })) });
          const resp = { outcomes: { [outcome]: refused }, unsent: refused, missing_facts: facts, message: 'Jobs that did not reach a device: ' + refused + '. This is no round of test execution, and no plan is written again for it', run, out, jobs: refused, ended: facts.map(() => 'done'), verdicts: {} };
          return { code: 0, output: lroOut(op, true, { schema: 'device-returns-operation@1', run, out, jobs: refused, ended: resp.ended, outcomes: resp.outcomes }, 'response', resp) };
        }
        const runNumber = ++deviceRuns.n, folder = 'a'.repeat(12), ended = options.cutAfter?.(runNumber, run), rows = merge.cases.map((autoid, n) => (ended !== undefined && n >= ended ? { item: autoid, verdict: 'none', log: null, sessions: {} } : { item: autoid, verdict: options.verdict?.(runNumber, autoid, planTexts.get(run)?.[autoid] ?? '', run) ?? 'pass', log: join(folder, 'cases', autoid, 'log.txt'), sessions: { 'dut0.txt': join(folder, 'cases', autoid, 'dut0.txt') } }));
        // The logs of a run that was ended have the times of their lines, from which the end at the limit is told.
        const stamp = (second: number): string => (ended === undefined ? '' : new Date(Date.UTC(2026, 11, 24) + second * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' ')
        const job = folder + String(runNumber).padStart(52, '0'), sha256 = 'c'.repeat(64);
        const said = (autoid: string): string => options.says?.(autoid) ?? LOG_LINE, logOf = (autoid: string): string => stamp(0) + '步骤 1：widget init\n' + said(autoid) + '\n' + stamp(JOB_SECONDS) + '运行 ' + runNumber + '\n', sessionOf = (autoid: string): string => options.session?.(autoid) ?? 'dut0# widget init\n' + said(autoid) + '\n';
        const source = (text: string) => { const digest = createHash('sha256').update(text).digest('hex'); outputs.set(digest, text); return 'src:' + digest; };
        const lacking = new Map(options.unproven?.(runNumber) ? rows.filter((row) => row.log !== null).map((row) => [row.item, { runner_verdict: row.verdict, unproven: ['continuity'] }]) : []);
        for (const row of rows) if (lacking.has(row.item)) Object.assign(row, { verdict: 'inconc', ...lacking.get(row.item) });
        for (const row of rows) {
          if (row.log === null) continue;
          await mkdir(join(out, folder, 'cases', row.item), { recursive: true });
          await writeFile(join(out, row.log), logOf(row.item));
          await writeFile(join(out, row.sessions['dut0.txt']!), sessionOf(row.item));
        }
        const sealed = rows.map(({ item, verdict, log }) => ({ item, verdict, ...(lacking.has(item) ? { reported_verdict: lacking.get(item)!.runner_verdict, missing_facts: lacking.get(item)!.unproven } : {}), ...(log === null ? {} : { evidence: { log: source(logOf(item)), sessions: { 'dut0.txt': source(sessionOf(item)) } } }) }));
        const binding = { job, plan_run: merge.plan, ended: 'done', outcome: 'effective' };
        jobsOf.set(run, { schema: 'run-jobs@1', run, jobs: [{ ...binding, verification_run: run, items: merge.cases, sha256, frozen: false, rows: sealed }] });
        await writeJson(join(out, 'jobs.json'), jobsOf.get(run));
        const aborted = options.abortedRun ? { by: { item: merge.cases[0], step: 1 }, reason: '运行器断开', next_action: '核对设备残留后重试' } : undefined;
        await writeJson(join(out, 'index.json'), { schema: 'device-returns@1', format: RETURNS_FORMAT, run, jobs: [{ ...binding, workbook_sha256: sha256, missing_facts: [], ...(aborted ? { aborted } : {}), rows }] });
        options.ran?.(rows, run);
        const verdicts: Record<string, number> = {}; for (const row of rows) verdicts[row.verdict] = (verdicts[row.verdict] ?? 0) + 1;
        const resp = { outcomes: { effective: 1 }, missing_facts: [], run, out, jobs: 1, ended: ['done'], verdicts, files: rows.length * 2 + 2, withheld: [], syntax_rejected: 0, execution_refused: 0 };
        return { code: 0, output: lroOut(op, true, { schema: 'device-returns-operation@1', run, out, jobs: 1, ended: ['done'], outcomes: resp.outcomes }, 'response', resp) };
      }
      if (tool === 'submit-plans.ts') {
        const call = { run: at(argv, '--run')!, model: at(argv, '--model')!, plans: at(argv, '--plans')! };
        resubmits.push(call);
        // The Hub takes a hand-in that lacks a case of the workbook, and sends nothing from then on.
        const given = readdirSync(call.plans).filter((name) => /^\d+\.json$/.test(name)).map((name) => autoidOf(Number(name.slice(0, -5))));
        if (merges.get(call.run)?.cases.some((autoid) => !given.includes(autoid))) short.add(call.run);
        unread.add(call.run);
        const fact = options.noJob?.(tally('hand-in without a job'), merges.get(call.run)?.cases ?? []);
        if (options.noJob) refusedNow.set(call.run, fact);
        const answer = options.submitPlans?.(call) ?? { code: 0, output: '1 份自动化用例已交给 Hub 做脚本合并\n全文在 ' + join(call.plans, 'answer-resubmit.txt') + (fact === undefined ? '' : '\n' + JSON.stringify({ sending: 'refused', missing_facts: [{ next_action: '', ...fact }] })) };
        // What the Hub did not send without a new job is kept by the tool as the returns of this hand-in.
        const said = /\n?(\{"sending":.*\})$/.exec(answer.output)?.[1], returns = at(argv, '--returns'), beside = at(argv, '--beside');
        if (said === undefined || returns === undefined || !await keepUnsent(JSON.parse(said), { run: call.run, returns, ...(beside === undefined ? {} : { beside }) })) return answer;
        unread.delete(call.run);
        return { ...answer, output: answer.output.slice(0, -said.length) + JSON.stringify({ ...JSON.parse(said), returns }) };
      }
      if (tool === 'device-read.ts') {
        const call = { booking: at(argv, '--booking')!, device: at(argv, '--device')!, line: at(argv, '--line')!, out: at(argv, '--out')!, ...(at(argv, '--bed') ? { bed: at(argv, '--bed')! } : {}), ...(at(argv, '--inventory') ? { inventory: at(argv, '--inventory')! } : {}) };
        deviceReads.push(call);
        if (options.over?.has(call.booking)) return { code: SYSEXITS.EX_DATAERR, output: '合成：这次预订没有占着测试环境' };
        const custom = options.deviceRead?.(call);
        if (custom) return custom;
        await writeJson(call.out, { device: call.device, line: call.line, clean: true });
        return { code: 0, output: JSON.stringify({ read: true, file: call.out, line: call.line, device: call.device, lines: 1, chars: 20, truncated: false }) };
      }
      if (tool === 'task-brief.ts') { tasks.push({ words: argv }); const path = at(argv, '--task-file'); if (path) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, 'synthetic'); } return { code: 0, output: '派发提示 ' + at(argv, '--role') + ' ' + at(argv, '--case') }; }
      if (tool === 'assemble-delivery.ts') {
        const notes = at(argv, '--notes') ? (JSON.parse(readFileSync(at(argv, '--notes')!, 'utf8')) as Record<string, unknown>) : (await finalNotes({ state: at(argv, '--state')!, ...(at(argv, '--returns') ? { returns: at(argv, '--returns') } : {}) })).notes as unknown as Record<string, unknown>;
        delivered.push({ notes, words: argv });
        const made = options.assemble?.({ words: argv, notes }), out = at(argv, '--out')!;
        if (made === undefined || made.code === 0) await mkdir(out, { recursive: true });
        if (made) return { code: made.code, output: made.out };
        return { code: 0, output: JSON.stringify({ out, totals: { cases: count, accepted: count, failed: 0, unsettled: 0, unrun: 0 }, counts: `通过 ${count} 条，没有通过 0 条`, files: { 'case.xlsx': 'd'.repeat(64), 'delivery_report.md': 'e'.repeat(64) }, runs: argv[argv.indexOf('--runs') + 1]!.split(','), added_runs: [], hints: [], booking: { run: BOOKING, state: 'released' }, reply: '测试脑图共 ' + count + ' 条测试用例：通过 ' + count + ' 条，没有通过 0 条。\n自动化用例 Excel：' + out + '/case.xlsx\n交付报告：' + out + '/delivery_report.md\n测试环境的预订已释放。', message: '交付已完成：报告和自动化用例 Excel 已写好', cases: Array.from({ length: count }, (_, n) => ({ autoid: autoidOf(n), status: 'accepted', label: '交付' })) }) };
      }
      throw new Error('the world has no tool ' + tool);
    } finally { running.splice(running.indexOf(name), 1); }
  };

  const agent = async (prompt: string, opts: { agentType?: string; label?: string; phase?: string; schema?: object; model?: string; maxDurationMs?: number }): Promise<unknown> => {
    if (opts.agentType === 'case-compile:specification-finder') { started.push('找规格书'); assert.ok(opts.schema, 'the answer comes through a schema'); return options.finder?.({ prompt, schema: opts.schema }) ?? null; }
    const label = taskOf(opts.label!);
    const refusal = options.refuses?.(opts.agentType ?? '', label);
    if (refusal !== undefined) throw new Error(refusal);
    if (opts.agentType === 'failure-attribution:failure-attributor') {
      const autoid = autoidOf(Number(label.split(' ')[1])), attempt = tally('analysis ' + autoid + ' run ' + deviceRuns.n);
      started.push(label); assert.ok(opts.schema, 'the answer of the failure analysis comes through a schema');
      const conclusion = options.attributor?.({ prompt, autoid, run: deviceRuns.n, attempt, schema: opts.schema, maxDurationMs: opts.maxDurationMs });
      return conclusion === undefined ? { judged: '无结论：设备不认这条命令（模型的判断，未经确认）', cause: '设备回答未知命令，命令写法与设备不符', root_cause: '合成的命令在这个版本里没有。', remedy: '改用手册里的写法后再上机', evidence: LOG_LINE, attribution: 'producer_error' } : conclusion;
    }
    if (opts.agentType === 'case-compile:plan-fault-reader') { started.push(label); assert.ok(opts.schema, 'the answer comes through a schema'); return options.reader?.({ prompt, autoid: autoidOf(Number(label.split(' ')[1])) }) ?? null; }
    const [kind, k] = label.split(' ') as [string, string];
    assert.equal(opts.agentType, kind === '重组' ? 'case-compile:compile-recomposer' : kind === '编写' ? 'case-compile:compile-writer' : 'case-fidelity:fidelity-auditor');
    assert.equal(stageOf(opts.phase!), kind); started.push(label);
    const start = started.filter((name) => name === label).length;
    working++; most = Math.max(most, working);
    await new Promise((done) => setTimeout(done, 1));
    if (!(await (options.ends?.(label, start, { ...opts, prompt }) ?? true))) { working--; return null; }
    const written = options.writes?.(label, start) ?? true;
    if (written) {
      const index = indexOf(Number(k));
      // The bench schedules answers in launch order unless ends() delays one. Do not let filesystem callback order schedule batch 3 ahead of 2.
      if (kind === '重组') { mkdirSync('records', { recursive: true }); writeFileSync(join('records', index + '.json'), '{}'); }
      // At one go: a writer of a launch that has just ended and the one of the next launch must not write one file through each other.
      else if (kind === '编写') { mkdirSync(join('cases', k, 'plan'), { recursive: true }); writeFileSync(join('cases', k, 'plan', index + '.json'), JSON.stringify(planOf(index, start === 1 ? 'written' : 'written again ' + start, options.quoted !== undefined))); }
    }
    working--;
    if (kind === '编写' && options.writerResult) return options.writerResult(label, start, written);
    if (kind === '编写' && opts.schema) return written ? { outcome: 'written', reason: '' } : { outcome: 'blocked', reason: '合成阻断' };
    return 'done';
  };

  await mkdir('records', { recursive: true });
  if (options.card !== false) await writeFile('scope.md', '# 使用者原话，由主会话记录\n\n整份脑图。\n');
  const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (...names: string[]) => (...values: unknown[]) => Promise<unknown>;
  const source = readFileSync(FLOW, 'utf8'), titles = new Set([...source.slice(0, source.indexOf('\n}\n')).matchAll(/\{ title: '([^']+)' \}/g)].map((m) => m[1]!)), body = new AsyncFunction('agent', 'execute', 'args', 'log', 'phase', source.replace(/^export const meta = /, 'const meta = '));
  return { dir, run: async (args: Record<string, unknown>) => {
    const before = logs.length, result = (await body(agent, execute, args, (line: string) => logs.push(line), (title: string, said?: { total?: number }) => { assert.ok(titles.has(title), title); const stage = stageOf(title); phases.push(stage); if (said?.total !== undefined) totals[stage] = said.total; })) as Record<string, unknown>;
    assertScreen(logs.slice(before));
    if (result.status === 'stopped') { assertStop(result); assert.ok(logs.at(-1)!.endsWith(String(result.reason)), 'the screen ends with what the user is told'); }
    return result;
  }, commands, labels, logs, phases, stages, totals, pipelineCalls, tasks, started, merges, delivered, resubmits, deviceReads, deviceRuns, exported, most: () => most, source };
}

/** Two commands can run side by side in the one process of a test, and each has an output of its own. */
const printed = new AsyncLocalStorage<string[]>();
export async function capturing(call: () => Promise<number>): Promise<Out> {
  const out: string[] = [];
  return { code: await printed.run(out, call), output: out.join('').trimEnd() };
}
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream) as (...given: unknown[]) => boolean;
  stream.write = ((...given: unknown[]) => { const own = printed.getStore(); if (!own) return write(...given); own.push(String(given[0])); return true; }) as typeof stream.write;
}

/** Names that there be no specification, so that a compile of the bench does not look for one. */
export const startArgs = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ skill: SKILL, subject: 'agile:mindmap:900001', product: 'widget', build: 'Fixture_Build_A', booking: BOOKING, booking_acquired: true, model: 'synthetic-model', spec: 'none', ...extra });
export const readJsonFile = async (path: string): Promise<any> => JSON.parse(await readFile(path, 'utf8'));
export type { Out as BenchOut };
