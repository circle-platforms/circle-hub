// The whole compile workflow as a member's client runs it, for the story bed: the workflow script of the staged pack
// (workflows/compile-flow.js) with every command it asks for run for real in a work folder (a shell, as Circle runs
// them, against the story's Hub) and with scripted subagents in the place of the models. Nothing of the pack is stood
// in for: the tools the flow starts, pipeline.ts and the tools it starts in turn (task-brief.ts, check-plan.ts, the
// audit and the brief of a rework), open-merge.ts, download-returns.ts and assemble-delivery.ts are the staged files.
//
// Why it exists: on 2026-12-14 the first compile of more than one batch reached the devices on production and stopped at
// the rework, on a pairing between two tools that every test had run with one of them stood in for. The stories called
// the tools without the flow and without pipeline.ts; the flow's own tests gave it stand-in tools.
//
// What it shows is that the flow and the tools fit together. The scripted subagents write one good record, one good plan
// and an audit that finds every step kept: it says nothing of what a model writes or of the gates that judge it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { activeScope, type Schedule } from '../../../packs/workflow/case-compile/functions/compile-schedule.ts';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { sha256Hex } from '../../../hub/records/api.ts';
import { goodData } from '../../../packs/workflow/case-compile/functions/test-support.ts';
import { attachRecompositionFields } from '../../../packs/workflow/case-compile/testing/recompose-hub-helper.ts';
import { assertStepName, commandOf, stageOf, taskOf } from '../../../packs/workflow/case-compile/testing/step-names.ts';
import { GOOD_EXPECTED, GOOD_STEP, SPEC_PAGE, mindmapOf, sleep, waitUntil, type CaseSpec, type CompileBed, type Submission } from './compile.ts';

/** A case that the devices fail: the one at `at` (from 0) of batch `batch` (from 1), the first `rounds` times it runs in this launch, or after it passed `passes` times. */
export interface CasePlace { scope?: number; batch: number; at: number }
export interface DeviceFailure extends CasePlace {
  rounds: number;
  /** The runs it passes before it fails: a plan that passes and, run again, does not. */
  passes?: number;
  /** A recorded CLI syntax rejection. The next writer changes the method, or sends the same call again. */
  rejected?: 'change_call' | 'repeat_call';
}
type AgentStage = 'recompose' | 'write' | 'audit' | 'analysis';
const AGENT_STAGES: Record<string, AgentStage> = { '重组': 'recompose', '编写': 'write', '审计': 'audit', '失败分析': 'analysis' };
export interface AgentFailure extends CasePlace {
  stage: AgentStage;
  kind: 'none' | 'rejected';
  times?: number;
  /** Wait for another subagent's result to have been recorded by the pipeline before ending. */
  afterHandback?: string;
}
export interface FlowOptions {
  cases: CaseSpec[];
  only?: string[];
  folder?: string;
  booking?: string;
  keepBooking?: boolean;
  /** The target is accessible at booking and plan opening, then refuses login at the merge. */
  refuseLoginAtMerge?: number;
  /** With refuseLoginAtMerge: that device takes logins again before the plans go in for this time after the refusal. */
  loginBackAtResubmission?: number;
  judge?: 'plumb' | 'model';
  /** The user names no specification, and the workflow looks for them: what the subagent picks from the list. */
  picks?: string[];
  /** The user names this specification, whose requirement the mind map does not name. */
  names?: string;
  /** The user wants to begin anew, in the words of the argument. */
  previous?: string;
  /** Omit to exercise the client's default. Legacy batch stories name their own width. */
  width?: number;
  /** Start with the records that an earlier version's scheduled opener would have created. */
  legacyScopes?: boolean;
  fail?: DeviceFailure[];
  /**
   * The analysis of each failure of these cases (by autoid) finds the test case in conflict: the step of the author against the entry of the manual that its plan cites, or against a line of the specification that this launch
   * then binds, both word for word. A later launch in the same folder names them too: the titles of the mind map name the requirement of the specification.
   */
  conflict?: Record<string, 'manual' | 'specification'>;
  /**
   * The analysis of a failure of these cases (by autoid) lays it on the device, with the line that shows that the function took effect. `fails`: the devices fail as `fail` says. `sometimes`: they fail in the first and in the fourth run alone.
   * `fault`: whoever is asked whether the plan has a fault of its own names its first step, and the next plan takes the setting away before that step.
   */
  defect?: Record<string, 'fails' | 'sometimes' | 'fault'>;
  skip?: { cases: string[]; reason: string; afterDeviceFailure?: boolean };
  weight?: { record?: number; plan?: number };
  slip?: CasePlace & { times: number };
  revision?: { batch: number };
  unsupported?: CasePlace[];
  ends?: AgentFailure[];
  /** A normal subagent hand-back that the corresponding real tool refuses. Later calls would be good. */
  businessFailures?: Record<string, 'invalid_record' | 'invalid_plan' | 'skipped' | 'missing_verdict' | 'changed_verdict' | 'invalid_analysis' | 'misquoted_analysis' | 'invalid_quote'>;
  /** Refuse a real command before it runs in this scope, as when a client loses its connection. */
  interrupt?: { scope: number; tool: string; command?: string; afterDeviceSubmission?: boolean };
  /** Circle rejects every attempt to dispatch this type before an agent starts. */
  missingAgentType?: string;
  /** Let these running agents finish only after the call of that one has ended. */
  hold?: { agents: string[]; untilEnded: string };
  /** An explicit stop by the user. */
  stop?: boolean;
  /** Told what each command runs (`commandOf`), before it does. */
  onCommand?: (ran: string) => void;
}
/** One submission to the devices: its cases, and those of them that the launch had the devices fail in it (`fail` and `unsupported` of its options). */
export interface DeviceRun { ids: string[]; failed: string[] }
export interface FlowRun {
  /** The member's work folder. */
  folder: string;
  /** The booking the launch was given. */
  booking: string;
  /** What the launch returned. */
  result: Record<string, unknown>;
  /** Every command the workflow ran: its name, what it ran (`commandOf`) and its exit code. */
  commands: Array<{ label: string; ran: string; code: number }>;
  /** Named refusals returned by the real merge tool, one entry per refused invocation. */
  mergeRefusals: Array<Array<{ item: string; requirement: string; words: string }>>;
  /** Every subagent the workflow started, by the pipeline's name of its task (`taskOf`). */
  agents: string[];
  /** What the workflow handed the agent interface and in which order those agents ended. */
  agentCalls: Array<{ label: string; model?: string; maxDurationMs?: number }>;
  agentEnds: string[];
  /** The gateway's exact submissions in this launch (the original file bytes). */
  sent: Submission[];
  args: Record<string, unknown>;
  schedule?: Schedule;
  /** By stage, the number of subagents the workflow last said the stage will run (`phase(title, { total })`). */
  totals: Record<string, number>;
  /** The number of cases in each submission the devices got during this launch, in order. */
  submissions: number[];
  /** The same submissions, with what failed in each. Which there are depends on how fast the writers are where a compile has several batches: support/runs.ts says what holds of them. */
  runs: DeviceRun[];
  /** The original cases the devices failed during this launch. */
  failed: string[];
  /** The most failure analyses that were at work at one moment during this launch. */
  analysing: number;
  /** The knowledge root of the build before and after the newer revision this launch was asked to have (`revision`). */
  roots?: { before: string; after: string };
  /** The knowledge roots the plans of this launch cited an entry of (a writer cites what the plan run it works in locked). */
  cited: string[];
  /** What people read while the launch ran, line by line. */
  said: string[];
}

/** `STORY_TIMINGS=<file>`: one JSON line per command of the flow (its label, its tool, its milliseconds) and one for the flow with the cases of each run, less those that failed, to see where a slow story spends its time. */
const TIMINGS = process.env.STORY_TIMINGS;
const WITHOUT_INTERVAL = 'no widget health interval pool-a';
const SAID = (id: string): string => 'synthetic interval was not applied on pool-a ' + id;
/**
 * What the devices say where the component runs and the interval does not take effect, in the form of the logs of 2026-12-25: the words of a step name what is to be seen, and what a check searched stands under it. That the component runs stands in another output than the one that the
 * failed check read, for what failed does not show the function at work.
 */
const RUNS = 'synthetic component is running', FAILS_IN_FORCE = (id: string, step: string, expected: string): string => [`#######   step2: 配置间隔，组件应在运行：${RUNS}`, `widget-seat - sends command in config: ${step}`, RUNS, `#### Fail Num 1: fail to find ${expected} in : `, step, SAID(id), 'DEMO(config)#',
  '################# The failed check point num:   1   ####', `#### Fail Num 1: fail to find: ${expected}`].map((line) => `2026-12-25 08:00:01 ${line}`).join('\n');
/** The sentence of the synthetic specification that a recomposer cites for a case the specification excludes. */
const SPEC_UNSUPPORTED = '不支持 telnet 协议。';
/** The line of it that an analysis sets against the interval of the author. */
const SPEC_RANGE = '合成健康检查的间隔只可取 1 到 30。';
/** A condition as a recomposer writes it that quotes an entry of the tree: the check of the record compares the words with the text the Hub reads there. */
const quotedCondition = (runDir: string, atoms: ReadonlyArray<{ id: string; kind: string }>): unknown[] => {
  const entry = citedEntry(runDir, GOOD_STEP)!;
  return [{ atom_id: atoms.find((atom) => atom.kind === 'expectation')!.id, adjudication_state: 'settled', quote: entry.text, summary: '合成：间隔的单位是秒', source_refs: [entry.reference] }];
};
/** What the client hands a workflow of a command's output: its first 80,000 bytes, then a line that says where the rest is (Circle 1.22.0). */
const HANDED_BACK = 80_000;
function handedBack(output: string): string {
  const bytes = Buffer.from(output);
  return bytes.length <= HANDED_BACK ? output : new TextDecoder().decode(bytes.subarray(0, HANDED_BACK)).replace(/\uFFFD+$/, '') + '\nOutput continues in /background_jobs/story/run.log';
}
const json = (path: string): any => JSON.parse(readFileSync(path, 'utf8'));
/** A call the client fails because the subagent ended without what it was to hand back: the workflow sees it, and it is not a fault of the story's stand-ins. */
class AgentEnded extends Error {}
/**
 * What a writer cites of the product's knowledge for a step: the entry of the command the step uses, by the reference the download of
 * the plan run it works in gives for it (`knowledge/nodes.jsonl`), with the first line of the entry word for word. A real plan
 * carries tens of them, among the quotes of its statement and inside its data (417 and 961 in the 24 plans of one batch on 2026-12-16).
 */
function citedEntry(planDir: string, step: string): { reference: string; text: string } | null {
  const file = join(planDir, 'knowledge', 'nodes.jsonl');
  if (!existsSync(file)) return null;
  const nodes = new Map<string, Array<{ reference?: unknown; statement?: unknown }>>();
  for (const line of readFileSync(file, 'utf8').split('\n').slice(1)) {
    if (line === '') continue;
    const node = JSON.parse(line) as { path: string; entries: Array<{ reference?: unknown; statement?: unknown }> };
    nodes.set(node.path, node.entries);
  }
  const words = step.split(' ');
  for (let length = words.length; length > 0; length--) {
    for (const entry of nodes.get('/commands/' + words.slice(0, length).map(encodeURIComponent).join('/')) ?? []) {
      const text = typeof entry.statement === 'string' ? entry.statement.split('\n')[0]!.trim() : '';
      if (typeof entry.reference === 'string' && /^tree:[0-9a-f]{64}\/.*@[0-9a-f]{64}$/.test(entry.reference) && text !== '') return { reference: entry.reference, text };
    }
  }
  return null;
}
/** Text of about this many bytes: what a real record or plan carries beyond the standard one of the story. */
const heavy = (bytes = 0): string => '；核对预期输出'.repeat(Math.ceil(bytes / 21));

/**
 * Launches the workflow once in a member's work folder, as the member's client does, and gives what it returned. `only` names
 * the cases of the mind map to compile (a scope file, as the main session writes one); without it the launch asks for all of them.
 * `folder` is a folder an earlier launch worked in, `booking` the booking a compile still under way holds, `skip` the cases whose writer
 * declares them skipped and the reason it gives (only after a device failure when afterDeviceFailure is set),
 * `keepBooking` keeps this booking through delivery, `weight` the bytes of text every recomposition record and every plan carries on top of the
 * standard one (the scripted ones are a few hundred bytes; those of a real mind map are tens of kilobytes each), `slip` the case (named like a
 * device failure) whose failure analyst ends without handing its conclusion back, the first `times` times it is asked in this launch (the client then fails that call),
 * `revision` the batch at whose first recomposition the product's command tree gets a newer revision and the Hub reads it (the runs of the batches before it are
 * open by then, those of this batch are not), `unsupported` the cases (named like a device failure) the specification says are unsupported: their recomposition record says so
 * in the registered field with a sentence of the specification, which this launch then binds (the titles of its cases name its requirement), and quotes the command tree beside a condition; the devices
 * refuse them in every round, and the failure analysis hands back that the target refuses (target_side) with the line the device said.
 */
export async function runCompileFlow(bed: CompileBed, options: FlowOptions): Promise<FlowRun> {
  const folder = options.folder ?? mkdtempSync(join(bed.scratch, 'flow-'));
  const skill = join(bed.scratch, 'case-compile'), commandTools = join(bed.scratch, 'command-tools');
  // the member's machine has the skills side by side; the bed stages the workflow and its recompose pack, the command skill comes from the repository
  if (!existsSync(commandTools)) cpSync(join(import.meta.dirname, '..', '..', '..', 'packs', 'skill', 'command-tools'), commandTools, { recursive: true });
  const reader = join(bed.scratch, 'mindmap-format');
  if (!existsSync(reader)) cpSync(join(import.meta.dirname, '..', '..', '..', 'packs', 'skill', 'mindmap-format'), reader, { recursive: true });
  const inConflict = Object.values(options.conflict ?? {}).includes('specification'), specified = inConflict || Boolean(options.unsupported?.length);
  if (inConflict) bed.rewriteSpec(`${SPEC_PAGE.body}\n${SPEC_RANGE}\n`);
  // A specification is bound to a mind map that names its requirement.
  const original = mindmapOf(specified ? options.cases.map((one) => ({ ...one, title: `合成需求 ${SPEC_PAGE.requirement} ${one.title ?? one.key}` })) : options.cases), token = bed.member.token, hubUrl = bed.world.hub.mcpUrl;
  // the member's words, kept as the main session keeps them: a later launch in the same folder adds its words below the earlier ones
  const words = options.only ? `把这份合成脑图里的这 ${options.only.length} 条用例编成自动化用例并上机验证：${options.only.join('、')}` : '把这份合成脑图的全部用例编成自动化用例并上机验证。';
  const card = join(folder, 'scope.md');
  writeFileSync(card, (existsSync(card) ? readFileSync(card, 'utf8') : '# 使用者原话，由主会话记录\n') + '\n' + words + '\n');
  const scopeFile = options.only ? `scope-${readdirSync(folder).filter((name) => /^scope-\d+\.json$/.test(name)).length + 1}.json` : undefined;
  if (scopeFile) writeFileSync(join(folder, scopeFile), JSON.stringify({ words, cases: options.only }));
  const subject = await (await bed.connect(bed.member)).upload(original, 'synthetic-cases.json');
  // a launch that goes on with a compile still under way gives the booking that compile holds
  const booking = options.booking ?? await (async () => { const booked = await bed.book(); assert.equal(booked.answer.isError, false, '预订：' + booked.answer.text); return booked.run; })();

  // The devices: a case named to fail does so each time it is sent, for its first rounds of this launch; the batches are known once the compile is open.
  const sentBefore = bed.gateway.submissions.length, sent = () => bed.gateway.submissions.slice(sentBefore);
  const failing = new Map<string, { passes: number; rounds: number }>(), failed = new Set<string>();
  /** Whether the nth run of a case in this launch fails. */
  const failsIn = (id: string, nth: number): boolean => { const place = failing.get(id); if (place !== undefined && options.defect?.[id] === 'sometimes') return nth === 1 || nth === 4; return place !== undefined && nth > place.passes && nth <= place.passes + place.rounds; };
  const indexFile = join(folder, 'compile-scopes', 'index.json');
  const schedule = (): Schedule | undefined => existsSync(indexFile) ? json(indexFile) : undefined;
  const currentScope = (): number => { const index = schedule(); return index ? activeScope(index).number : 1; };
  const scopeFolder = (scope: number) => scope === 1 ? folder : join(folder, 'compile-scopes', String(scope));
  class ByRound extends Map<string, 'good' | 'bad'> {
    override get(id: string): 'good' | 'bad' | undefined {
      if (!failing.has(id)) return super.get(id);
      if (!failsIn(id, sent().filter((one) => one.ids.includes(id)).length)) return 'good';
      failed.add(id);
      return 'bad';
    }
  }
  bed.gateway.behaviour.verdict = new ByRound();
  const idOf = (place: CasePlace): string | undefined => {
    const path = join(scopeFolder(place.scope ?? 1), 'open-compile.json');
    if (!existsSync(path)) return undefined;
    const batches = json(path).batches as Array<{ batch: number; cases: string[] }> | undefined;
    if (!Array.isArray(batches)) return undefined;
    const id = batches.find((batch) => batch.batch === place.batch)?.cases[place.at];
    assert.ok(id, 'case position in the story: ' + JSON.stringify(place));
    return id;
  };
  if (specified) writeFileSync(join(folder, 'spec.json'), JSON.stringify([{ file: SPEC_PAGE.file, requirement: SPEC_PAGE.requirement, spec_quote: SPEC_PAGE.header, subject_quote: '合成需求 ' + SPEC_PAGE.requirement }]));
  if (options.names !== undefined) writeFileSync(join(folder, 'spec.json'), JSON.stringify([{ file: options.names }]));
  /** The cases the specification says are unsupported: the devices refuse them in every round. */
  const refusedByDevice = (): Set<string> => new Set((options.unsupported ?? []).flatMap(place => idOf(place) ?? []));
  const chooseFailing = (): void => {
    // Each new scope has its own open record. Resolve its positions only when that record exists.
    for (const place of options.fail ?? []) {
      const id = idOf(place);
      if (id) {
        failing.set(id, { passes: place.passes ?? 0, rounds: place.rounds });
        const spec = options.cases.find((one) => one.autoid === id);
        bed.gateway.behaviour.log.set(id, options.defect?.[id] === undefined ? SAID(id) : FAILS_IN_FORCE(id, spec?.step ?? GOOD_STEP, spec?.expected ?? GOOD_EXPECTED));
        if (place.rejected !== undefined) {
          const command = options.cases.find(one => one.autoid === id)?.step ?? GOOD_STEP;
          // A prompt, echoed command and caret under the last token are the recorded device shape of M8.
          const session = ['DEMO(config)#' + command, command, ' '.repeat(command.lastIndexOf(' ') + 1) + '^', 'DEMO(config)#'].join('\n');
          (bed.gateway.behaviour.sessions ??= new Map()).set(id, { 'dut0.txt': session });
        }
      }
    }
    for (const id of refusedByDevice()) { failing.set(id, { passes: 0, rounds: Number.MAX_SAFE_INTEGER }); bed.gateway.behaviour.log.set(id, SAID(id)); }
  };

  // What a stand-in throws is this story's own failure. The workflow would report it as a tool or a subagent that did not run, so the
  // first one is kept and thrown once the launch has returned.
  let broken: unknown;
  const guarded = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => { try { return await run(...args); } catch (error) { if (!(error instanceof AgentEnded)) broken ??= error; throw error; } };
  const slipped = new Map<string, number>();

  const commands: FlowRun['commands'] = [], agents: string[] = [], cited = new Set<string>();
  const mergeRefusals: FlowRun['mergeRefusals'] = [];
  const agentCalls: FlowRun['agentCalls'] = [], agentEnds: string[] = [];
  const handbacks = new Set<string>(), handbackWaiters = new Map<string, Array<() => void>>();
  const endWaiters = new Map<string, Array<() => void>>();
  const faultsReturned = new Set<string>();
  function failsBusiness(autoid: string, kind: NonNullable<FlowOptions['businessFailures']>[string]): boolean {
    if (options.businessFailures?.[autoid] !== kind || faultsReturned.has(autoid)) return false;
    faultsReturned.add(autoid);
    return true;
  }
  function waitFor(table: Map<string, Array<() => void>>, label: string): Promise<void> {
    return new Promise(resolve => table.set(label, [...(table.get(label) ?? []), resolve]));
  }
  function releaseWaiters(table: Map<string, Array<() => void>>, label: string): void {
    for (const resolve of table.get(label) ?? []) resolve();
    table.delete(label);
  }
  const failures = new Map<AgentFailure, number>();
  const env: NodeJS.ProcessEnv = { ...process.env, TZ: 'UTC' };
  delete env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS;
  if (options.width !== undefined) env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = String(options.width);
  let analysing = 0, mostAnalysing = 0, resubmissions = 0, drafts = 0;
  let roots: FlowRun['roots'], revising: Promise<NonNullable<FlowRun['roots']>> | undefined;
  // The pause before the flow hands plans in again is minutes long; a story waits a second of it.
  const expand = (command: string): string => command.replace(/ --after-sec \d+/, ' --after-sec 1').replaceAll('%HUB_URL%', hubUrl).replaceAll('%HUB_TOKEN%', token);
  /**
   * The tool that waits for the devices reads the jobs of the run, pauses a second where none has ended, and reads them again. The devices of a story have ended after a fraction of that, so the tool is started when they
   * have: a compile of four rounds paused five seconds for nothing. A job that does not come, or does not end, is left to the tool after the second it would have paused. step-12-flow-on-devices has devices that are still at work.
   */
  const endsSoon = async (run: string): Promise<void> => {
    for (const until = Date.now() + 1_000; Date.now() < until; await sleep(25)) {
      const jobs = await bed.jobs(run).catch(() => []);
      if (jobs.length > 0 && jobs.every((job) => job.ended !== null)) return;
    }
  };
  const execute = async (command: string, opts: { timeout?: number; label?: string } = {}): Promise<{ code: number; output: string }> => {
    chooseFailing();
    const label = opts.label ?? '', ran = commandOf(command);
    assertStepName(label);
    options.onCommand?.(ran);
    if (options.refuseLoginAtMerge !== undefined && command.includes('/tools/open-merge.ts')) {
      bed.gateway.behaviour.loginRefused.add(options.refuseLoginAtMerge);
    }
    if (options.loginBackAtResubmission !== undefined && command.includes('/tools/submit-plans.ts') && ++resubmissions === options.loginBackAtResubmission) bed.gateway.behaviour.loginRefused.clear();
    const interruption = options.interrupt;
    if (interruption && currentScope() === interruption.scope && command.includes('/tools/' + interruption.tool) && (!interruption.command || command.includes(interruption.command))) {
      if (interruption.afterDeviceSubmission) {
        // start_run creates the merge before the Hub's dispatch worker sends the workbook.
        // Let that independent worker finish sending before losing the client's read of the returns.
        const cases = schedule()?.scopes[interruption.scope - 1]?.cases ?? options.cases.map(one => one.autoid);
        await waitUntil(() => sent().some(one => one.ids.some(id => cases.includes(id))), 'the current scope has reached the story gateway');
      }
      commands.push({ label, ran, code: 70 });
      return { code: 70, output: 'Synthetic client interruption' };
    }
    const began = Date.now(), awaited = /\/tools\/download-returns\.ts['"]? .*--run ['"]?(run_\w+)/.exec(command)?.[1];
    if (awaited !== undefined && !bed.gateway.behaviour.working) await endsSoon(awaited);
    return new Promise((done) => {
      // a process group of its own: at its limit the command ends with the tools it started
      const child = spawn('/bin/sh', ['-c', 'exec 2>&1\n' + expand(command) + '\n'], { cwd: folder, stdio: ['ignore', 'pipe', 'ignore'], env, detached: true });
      let out = '', timedOut = false, ended = false;
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => { out += chunk; });
      const timer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid!, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }, (opts.timeout ?? 600) * 1000);
      const end = (code: number, tail: string): void => {
        if (ended) return;
        ended = true; clearTimeout(timer);
        commands.push({ label, ran, code });
        if (code !== 0 && command.includes('/tools/open-merge.ts')) {
          const operation = out.split(/\r?\n/).reverse().flatMap(line => {
            try { return [JSON.parse(line)]; } catch { return []; }
          }).find(value => Array.isArray(value?.error?.cases));
          if (operation) mergeRefusals.push(operation.error.cases);
        }
        const finished = /--finished '([^']+)'/.exec(command)?.[1];
        if (code === 0 && finished) {
          handbacks.add(finished);
          releaseWaiters(handbackWaiters, finished);
        }
        if (TIMINGS) appendFileSync(TIMINGS, JSON.stringify({ label, ms: Date.now() - began, tool: (/tools\/([a-z-]+)\.ts/.exec(command) ?? [])[1] ?? 'other' }) + '\n');
        done({ code, output: (handedBack(out) + tail).trimEnd() });
      };
      child.on('error', (error) => end(127, '\n' + String(error)));
      child.on('close', (code, signal) => end(timedOut ? 124 : (code ?? 1), timedOut ? '\nCommand ended: timeout' : signal ? '\nCommand ended: ' + signal : ''));
    });
  };

  // The scripted subagents write where the pipeline reads: the record, the plan and the verdicts of a case have their places in the state.
  const state = (): any => json(join(scopeFolder(currentScope()), 'pipeline.json'));
  const caseOf = (k: string): any => { const found = state().cases.find((one: any) => one.k === k); assert.ok(found, '状态里有用例 ' + k); return found; };
  const put = (path: string, value: unknown): void => { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), JSON.stringify(value)); };
  const scriptedAgent = async (_prompt: string, opts: { agentType?: string; label?: string; model?: string; maxDurationMs?: number } = {}): Promise<unknown> => {
    const [kind, k] = taskOf(opts.label ?? '').split(' ') as [string, string];
    const label = kind + ' ' + k;
    if (options.hold?.agents.includes(label) && !agentEnds.includes(options.hold.untilEnded)) await waitFor(endWaiters, options.hold.untilEnded);
    if (options.missingAgentType !== undefined && opts.agentType === options.missingAgentType) {
      // Circle checks the type before starting the agent (runtime.workflowAgentType).
      throw new AgentEnded(`agentType ${opts.agentType} is not a subagent this session has; /agents lists them`);
    }
    const ended = options.ends?.find(one => one.stage === AGENT_STAGES[kind] && idOf(one) === caseOf(k).autoid && (failures.get(one) ?? 0) < (one.times ?? 1));
    if (ended) {
      failures.set(ended, (failures.get(ended) ?? 0) + 1);
      if (ended.afterHandback && !handbacks.has(ended.afterHandback)) await waitFor(handbackWaiters, ended.afterHandback);
      // A real writer may leave an unfinished draft when its call ends. The workflow must not accept it.
      if (kind === '编写') {
        const c = caseOf(k), path = join(folder, 'cases', k, 'plan', c.plan.index + '.json');
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, '{"item":');
      }
      if (ended.kind === 'rejected') throw new AgentEnded('agent stalled on all 6 attempts');
      return null;
    }
    if (kind === '重组') {
      // the subagents of a batch are asked side by side: the revision happens once, and each of them goes on when it is read
      if (options.revision !== undefined && caseOf(k).batch === options.revision.batch) roots = await (revising ??= bed.newerKnowledge());
      // the lite record the story's recomposition is made from (compile.ts startCompile)
      const c = caseOf(k), st = state(), item = json(join(folder, st.recompose_dir, 'items', c.recompose.index + '.json'));
      const atoms = Array.isArray(item.fields?.atoms) ? item.fields.atoms : [];
      if (failsBusiness(String(c.autoid), 'invalid_record')) {
        // This is a real invalid file, not a simulated refusal from the check-record tool.
        put(join(st.records_dir, c.recompose.index + '.json'), { item: item.id, method: { kind: 'declared', text: '合成重组记录没有依据', sources: [] } });
        return 'done';
      }
      put(join(st.records_dir, c.recompose.index + '.json'), {
        item: item.id, method: { kind: 'declared', text: '配置健康检查命令后核对预期输出' + heavy(options.weight?.record), sources: [atoms[0]?.reference ?? item.location], basis: '作者步骤已给出可执行命令和预期输出' },
        // what a recomposer writes when the specification says the function is unsupported: its own words, and beside them a sentence of the bound specification
        ...(refusedByDevice().has(String(c.autoid)) ? { preconditions: quotedCondition(join(folder, st.recompose_dir), atoms), open_issues: [{ missing: '合成规格书写明：这个组件不支持健康检查间隔', specification_unsupported: true, source_ref: json(join(folder, st.recompose_dir, 'sources.json')).find((one: any) => one.slot === 'evidence').reference, quote: SPEC_UNSUPPORTED }] } : {}),
      });
      return 'done';
    }
    if (kind === '编写') {
      // the plan the story hands in for a case (compile.ts planOf), with the recomposition the work folder holds for it
      const c = caseOf(k), st = state(), item = json(join(folder, st.plan_dir, 'items', (c.run_index ?? c.plan.index) + '.json'));
      const spec = options.cases.find((one) => one.autoid === item.fields?.autoid);
      assert.ok(spec, label + '：这条用例在脑图里');
      // a writer that declares the case skipped, each time it is asked, with the reason it gives
      if (failsBusiness(String(c.autoid), 'skipped')) {
        put(join('cases', k, 'plan', c.plan.index + '.json'), { item: item.id, handling: 'skipped', reason: '合成测试用例尚缺执行依据' });
        return 'done';
      }
      if (options.skip?.cases.includes(String(spec.autoid)) && (!options.skip.afterDeviceFailure || (c.prior?.length ?? 0) > 0)) { put(join('cases', k, 'plan', c.plan.index + '.json'), { item: item.id, handling: 'skipped', reason: options.skip.reason }); return 'done'; }
      const late = join(folder, st.plan_dir, 'late.json');
      const proof: any = item.fields?.recomposition ?? (existsSync(late) ? json(late).items?.find((row: any) => row.id === item.id)?.late?.recomposition : undefined);
      assert.ok(proof, label + '：工作目录里有这条用例的重组');
      const data: any = goodData(), step = spec.step ?? GOOD_STEP;
      data.steps[0].args = [step];
      const rejection = options.fail?.find(one => one.rejected !== undefined && idOf(one) === c.autoid)?.rejected;
      if (rejection === 'change_call' && c.prior?.length) data.steps[0].method = 'inspect';
      // The plan is well formed, but its first method is not in the frozen typed contract.
      if (failsBusiness(String(c.autoid), 'invalid_plan')) data.steps[0].method = 'synthetic-unregistered-method';
      data.steps.push({ object: 'widget-seat', method: 'configure', args: ['no ' + step.split(' ').slice(0, -1).join(' ')], keywords: {}, cleanup: true });
      const expectation = (proof.record?.traceability?.source_atoms ?? []).find((a: any) => a.kind === 'expectation');
      data.expects[0].text = spec.expected ?? GOOD_EXPECTED;
      data.expects[0].quote = expectation ? { reference: expectation.quote_ref, text: expectation.text } : { reference: 'src:' + sha256Hex(original) + '/kityminder@1/n/expected-' + spec.key, text: spec.expected ?? GOOD_EXPECTED };
      // the entry of the command the case configures, as the writer read it in the plan run of the compile: among the quotes of the
      // statement, which the Hub resolves when the plan is handed in, and as the source of a step the writer added (the pause after the
      // command), which the quote check of the pack reads: the two ways a reference of a real plan is read
      const entry = citedEntry(join(folder, st.plan_dir), step);
      if (entry !== null) { data.steps[2].precondition_source = entry; cited.add(entry.reference.slice(5, 69)); }
      if (options.defect?.[String(c.autoid)] === 'fault' && c.prior?.length) { data.steps.unshift({ object: 'widget-seat', method: 'configure', args: [WITHOUT_INTERVAL], keywords: {}, ...(entry === null ? {} : { precondition_source: entry }) }); data.expects[0].after += 1; }
      // The writer of a plan that an audit sent back, or that failed on the devices, writes another one: the same plan is not audited again and does not run again.
      const anew = options.businessFailures?.[String(c.autoid)] === 'changed_verdict' || c.prior?.length ? ' ' + ++drafts : '';
      const plan: any = { text: '合成计划' + anew + heavy(options.weight?.plan), quotes: [data.expects[0].quote, ...(entry === null ? [] : [entry])], data };
      // The local tool defers top-level claim quotation checks to the Hub. Keep the real reference but change its text.
      if (failsBusiness(String(c.autoid), 'invalid_quote')) plan.quotes.push({ reference: data.expects[0].quote.reference, text: '合成引文不在来源中' });
      attachRecompositionFields({ id: item.id, fields: { recomposition: proof } }, proof.receipt, plan.data);
      if (proof.late === true && plan.data.recomposition) plan.data.recomposition.record_sha256 = proof.record_sha256;
      delete plan.data.fidelity; // the fidelity audit writes it, never the writer
      put(join('cases', k, 'plan', c.plan.index + '.json'), { item: item.id, handling: 'handled', context: sha256Hex('context of ' + item.id + ' ' + JSON.stringify(plan.data)), slots: { plan: [plan] } });
      return 'done';
    }
    if (kind === '审计') {
      const autoid = String(caseOf(k).autoid);
      if (failsBusiness(autoid, 'missing_verdict')) return 'done';
      // A plan sent back is written and audited once more, and this auditor keeps to its verdict.
      const changed = options.businessFailures?.[autoid] === 'changed_verdict';
      const audits = join('cases', k, 'audit'), names = readdirSync(join(folder, audits));
      const pending = names.filter((name) => name.endsWith('.brief.json') && !names.includes(name.replace(/\.brief\.json$/, '.verdict.json'))).sort();
      assert.ok(pending.length, label + '：有一份还没有结论的审计简报');
      for (const name of pending) {
        const brief = json(join(folder, audits, name));
        put(join(audits, name.replace(/\.brief\.json$/, '.verdict.json')), { steps: (brief.author_steps as Array<{ n: string }>).map((one) => ({ n: one.n, verdict: changed ? 'changed' : 'preserved', step_indices: [brief.blocks[0].index], rationale: changed ? '合成审计：计划改变了作者这一步' : '合成审计：计划实现了作者这一步' })), disclosure: '合成审计：作者步骤逐条保住。' });
      }
      return 'done';
    }
    if (kind === '失败分析') {
      // a real analysis takes minutes: this one is at work until the turn after the one it was asked in, so the ones asked for together are seen together
      mostAnalysing = Math.max(mostAnalysing, ++analysing);
      try { await new Promise<void>((turn) => { setImmediate(turn); }); } finally { analysing--; }
      // the device output of the case's last run, where the returns of a round keep it: the evidence is the line the device said, word for word
      const autoid = String(caseOf(k).autoid);
      // what the client says when a subagent with a schema ends without its structured output (Circle 1.22.0)
      const slipping = options.slip === undefined ? undefined : idOf(options.slip);
      if (slipping === autoid && (slipped.get(autoid) ?? 0) < options.slip!.times) { slipped.set(autoid, (slipped.get(autoid) ?? 0) + 1); throw new AgentEnded("the agent's output did not fit its schema after 1 try: it ended without calling structured_output"); }
      const logs = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((path) => !path.startsWith('previous-compile-') && path.endsWith(join('cases', autoid, 'log.txt'))).map((path) => join(folder, path));
      const newest = logs.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
      assert.ok(newest, label + '：这条用例有设备输出');
      const at = readFileSync(newest, 'utf8').split('\n').findIndex((line) => line.includes(SAID(autoid)));
      assert.ok(at >= 0, label + '：设备输出里有这条用例没有通过的那一行');
      if (failsBusiness(autoid, 'invalid_analysis')) return { judged: '合成失败分析', remedy: ' ' };
      if (failsBusiness(autoid, 'misquoted_analysis')) {
        const beyond = readFileSync(newest, 'utf8').split('\n').length + 1;
        return { judged: '合成失败分析', cause: '合成原因', root_cause: '合成的根本原因。', remedy: '合成修正', evidence: { excerpt: 'log', from_line: beyond, to_line: beyond } };
      }
      // handed back as a real analysis does since decision 263: the line of the log by its number, and the program takes the text
      const against = options.conflict?.[autoid];
      if (against !== undefined) {
        const step = options.cases.find((one) => one.autoid === autoid)!.step ?? GOOD_STEP, source = against === 'manual' ? '手册' : '规格书';
        const line = against === 'manual' ? citedEntry(join(folder, state().plan_dir), step)! : { text: SPEC_RANGE, reference: json(join(folder, state().recompose_dir, 'sources.json')).find((one: any) => one.slot === 'evidence').reference };
        return { judged: `测试用例与${source}说法相反（模型的判断，未经确认）`, cause: `合成：作者的步骤和${source}不一致`, root_cause: `合成的${source}不允许这个取值。`, remedy: '由作者或用户裁定', attribution: 'author_input', evidence: { excerpt: 'log', from_line: at + 1, to_line: at + 1 }, author_conflict: { author: step, manual: line.text, reference: line.reference } };
      }
      if (options.defect?.[autoid] !== undefined) {
        const line = (n: number) => ({ excerpt: 'log', from_line: n, to_line: n }), spec = options.cases.find((one) => one.autoid === autoid);
        return { judged: '设备没有让间隔生效（模型的判断，未经确认）', cause: '间隔写进去以后没有生效', root_cause: '设备收下了合成的间隔，但没有生效。', remedy: '按作者写的步骤再执行一次', attribution: 'target_side', evidence: line(at + 1), defect_candidate: { repro: '配置合成的间隔后查看组件。', expected: spec?.expected ?? GOOD_EXPECTED, actual: line(at + 1), in_force: line(readFileSync(newest, 'utf8').split('\n').findIndex((one) => one.slice(20) === RUNS) + 1) } };
      }
      const refused = refusedByDevice().has(autoid);
      if (options.fail?.some(one => one.rejected !== undefined && idOf(one) === autoid)) return {
        judged: '设备拒绝了这一次命令调用（模型的判断，未经确认）', cause: '编写时选用的设备调用不符合命令的进入方式', root_cause: '合成的命令要先进入配置状态。',
        remedy: '重新编写该设备调用，保持原命令与检查目标', attribution: 'producer_error', evidence: { excerpt: 'log', from_line: at + 1, to_line: at + 1 },
      };
      if (refused) return { judged: '设备明确拒绝了这项功能，与规格书的说明一致（模型的判断，未经确认）', cause: '设备输出里这项功能被拒绝', root_cause: '设备不支持合成的健康检查间隔。', remedy: '由用户对照规格书和设备输出裁定这条测试用例是否保留', attribution: 'target_side', evidence: { excerpt: 'log', from_line: at + 1, to_line: at + 1 } };
      return { judged: '无结论：设备上这一条的健康检查间隔没有生效（模型的判断，未经确认）', cause: '设备输出里没有看到间隔生效', root_cause: '合成的间隔要重启组件后才生效。', remedy: '由编写模型改写自动化用例后重新上机', evidence: { excerpt: 'log', from_line: at + 1, to_line: at + 1 } };
    }
    // Whether the plan of a case has a fault of its own is asked before the case ends as a defect of the device.
    if (kind === '复核') {
      const { autoid } = caseOf(k);
      return options.defect?.[autoid] === 'fault' ? { step: '1', lines: [SAID(autoid)], why: 'The interval that the component had before is still set when step 1 sends the new one.', root_cause: '设置新的间隔以前没有删掉旧的。' }
        : { step: null, lines: [], why: 'The author asks for the interval to take effect, and the component is running.', root_cause: '' };
    }
    throw new Error('no script for the subagent ' + label);
  };

  const agent = async (prompt: string, opts: { agentType?: string; label?: string; model?: string; maxDurationMs?: number } = {}): Promise<unknown> => {
    if (opts.agentType === 'case-compile:specification-finder') return { paths: options.picks ?? [] };
    const label = taskOf(opts.label ?? '');
    agents.push(label);
    agentCalls.push({ label, ...(opts.model === undefined ? {} : { model: opts.model }), ...(opts.maxDurationMs === undefined ? {} : { maxDurationMs: opts.maxDurationMs }) });
    try { return await scriptedAgent(prompt, opts); }
    finally { const name = label.split(' ').slice(0, 2).join(' '); agentEnds.push(name); releaseWaiters(endWaiters, name); }
  };

  // the workflow script as the client loads it: one async function of what Circle gives it
  const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (...names: string[]) => (...values: unknown[]) => Promise<unknown>;
  const body = new AsyncFunction('agent', 'execute', 'args', 'log', 'phase', readFileSync(join(skill, 'workflows', 'compile-flow.js'), 'utf8').replace(/^export const meta = /, 'const meta = '));
  const args = { skill, subject, product: bed.product.names[0], build: bed.site.RELEASED, booking, booking_acquired: true,
    judge: options.judge ?? 'model', model: 'synthetic-scripted-model', ...(scopeFile ? { scope: scopeFile } : {}),
    // A story that is not about specifications does not look for them.
    ...(options.previous === undefined ? {} : { previous: options.previous }),
    ...(specified || options.names !== undefined ? { spec: 'spec.json' } : options.picks === undefined ? { spec: 'none' } : {}),
    ...(options.keepBooking ? { keep_booking: true } : {}), ...(options.stop ? { stop: true } : {}),
  };
  if (options.legacyScopes) {
    assert.ok(!existsSync(join(folder, 'open-compile.json')));
    const q = (value: string) => "'" + value + "'";
    const command = [
      'node', q(join(skill, 'tools', 'open-compile.ts')), '--hub %HUB_URL%',
      '--subject ' + q(subject), '--product ' + q(args.product!), '--build ' + q(args.build),
      '--booking ' + q(booking), '--booking-acquired yes', '--out open-compile.json',
      ...(scopeFile ? ['--scope ' + q(scopeFile)] : []), '--schedule open-compile.json',
    ].join(' ') + " <<'EOF'\n%HUB_TOKEN%\nEOF";
    const opened = await execute(command, { label: '正在创建旧版编译范围' });
    assert.equal(opened.code, 0, opened.output);
    assert.ok(schedule() && schedule()!.scopes.length > 1, 'the legacy opener recorded multiple scopes');
  }
  const flowBegan = Date.now();
  const totals: Record<string, number> = {}, said: string[] = [];
  const phase = (title: string, options?: { total?: number }): void => { if (options?.total !== undefined) totals[stageOf(title)] = options.total; };
  const result = (await body(guarded(agent), guarded(execute), args, (line: unknown) => { said.push(typeof line === 'string' ? line : JSON.stringify(line)); }, phase)) as Record<string, unknown>;
  const runs = sent().map(({ ids }, at): DeviceRun => ({ ids, failed: ids.filter((id) => failsIn(id, sent().slice(0, at + 1).filter((one) => one.ids.includes(id)).length)) }));
  if (TIMINGS) appendFileSync(TIMINGS, JSON.stringify({ label: 'FLOW', ms: Date.now() - flowBegan, agents: agents.length, runs: runs.map((run) => run.ids.length + (run.failed.length ? '-' + run.failed.length : '')) }) + '\n');
  if (broken !== undefined) throw broken;
  return { folder, booking, result, args, commands, mergeRefusals, agents, agentCalls, agentEnds, sent: sent(), schedule: schedule(), totals, submissions: runs.map((one) => one.ids.length), runs, failed: [...failed], analysing: mostAnalysing, ...(roots === undefined ? {} : { roots }), cited: [...cited], said };
}
