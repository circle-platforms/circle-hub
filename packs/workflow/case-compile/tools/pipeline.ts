import { CLAIMS_DIR, ENDS_FILE, HOOK_FILE, assignmentKey, durationStop, endedRows, giveUp, handBack, kindOf, pauseOf, pending, permitsRestart, reasonFor, recordAnalysisRefusal, recordEnd, recordWave, sayFor, shouldBlockStart, structuralEnd, type AgentStage, type Assignment, type Returned } from '../functions/agent-ends.ts';
import { claimReturn, loadEnds, readHook, returnClaimed, saveEnds } from '../functions/agent-end-files.ts';
import { evidenceOf } from '../functions/failure-packet.ts';
import { NOTE_MAX } from '../functions/generated/skills/failure-attribution/attribution/core.ts';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, open, readFile, readdir, writeFile, rename, rm, stat } from 'node:fs/promises';
import { constants, existsSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, isAbsolute, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ExitFailure, SYSEXITS, clientErrorExitCode, type SysExitCode } from '../functions/sysexits.ts';
import { CallFailure, isRecord, parseCliOptions } from '../functions/text.ts';
import { answerLine, answerPart } from '../functions/answer.ts';
import { answerStatuses } from '../functions/answer-statuses.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { buildFidelityBriefs } from '../functions/fidelity-brief.ts';
import { applyFidelityBriefs } from '../functions/fidelity-apply.ts';
import { ATTRIBUTION, isAttribution, isVerdict, labelOf as vocabLabel, type Attribution } from '../functions/generated/vocabulary.ts';
import { runCmdVerifyPlumb } from '../functions/cmd-verify-plumb.ts';
import { runFidelityPlumb } from '../functions/fidelity-plumb.ts';
import { refreshLateDir } from '../functions/refresh-late.ts';
import { batchOfCase, batchRunsPath, readBatchRuns, readOpeningBatchRuns, writeBatchRuns, type BatchRuns } from '../functions/batch-runs.ts';
import { openBatchRunsToFile } from '../functions/open-batch.ts';
import { carryPlansRun } from '../functions/carry-plans.ts';
import { isPlanIr, resolvePlanWithRunDir } from '../functions/plan-ir.ts';
import { commandLevels, extractPriorDeviceRejections, findRepeatedDeviceRejection, rejectedAdaptations, repeatedRejectionNote, repeatedRejectionReason, type CallTarget, type PriorDeviceRejection } from '../functions/rework-history.ts';
import { reworkConflicts } from '../functions/rework-conflicts.ts';
import { readOwnedRegularFile } from '../functions/source-cache.ts';
import { policyOf } from '../functions/authoring-brief.ts';
import { readBriefCommands } from './authoring-brief.ts';
import { writeTaskBrief } from './task-brief.ts';
import { checkPlanObject, downloadedTree, frozenConfig, loadRunObjects, priorRejectionsBeside, runCheckPlan } from './check-plan.ts';
import { formatUnmatchedClaim, unmatchedClaimDetail, type UnmatchedClaimDetail } from '../functions/managed-sessions.ts';
import { readLateFile, recompositionRecordOf } from '../functions/late.ts';
import { resolveCwdRoots, resolveInsideCwd, resolveRun } from './workspace-path.ts';
import { envelopeOf, givenBookingOf, hubTools, NotReady, openCompileToFile, openedBooking, releaseBooking, plumbProblems, type GivenBooking, type Settled } from './open-compile.ts';
import { agentsAtOnce } from '../functions/agents-at-once.ts';
import { CHECKPOINT_FILE, bookingLines, bookingsToSettle, carryOut, decide, holdAll, inventoryOrDefault, isReleased, recordReleased, releasedBookings, unionReleased, type BookingRole, type SettledBooking } from '../functions/booking.ts';
import { downloadRunToDir } from './download-run.ts';
import { JEV_STATE_BUDGET_EST_TOKENS, parsePlumbGateError } from '../functions/plumb-cli.ts';
import { collapseJsonText } from '../functions/length-literals.ts';
import { chooseSiblings, neededShapes, planCommandLines, siblingNote, type SiblingPlan } from '../functions/sibling-reference.ts';
import { deviceReadNote, HOST_ENV_PROBE_LINE, HOST_READS_DIRECTORY, hostReadNote, readableLines, readFileName, READ_LINES_PER_CASE, READS_DIRECTORY } from '../functions/device-read-lines.ts';
import { HISTORY_DIRECTORY } from '../functions/device-history.ts';
import { confirmedUnsupported, markedUnsupported } from '../functions/unsupported.ts';
import { recordedSessionSyntaxRejected } from '../functions/session-rejections.ts';
import { AttributionCallError, CLOSING, culprits, deviceOutputs, evidenceProblems, failed as failedRow, MAX_ROUNDS, MAX_VOLUMES, parseRunJobs, parseSuccessors, ranJob, readNotesForModel, unjudged, type CaseNote } from '../functions/delivery.ts';
import { COMPILE_DIRECTORIES, ROUND_PREFIXES, SET_ASIDE_PREFIX, judgedPlanRun, position, roundDirectories, roundUnsentBatches, rowsOfRound, judgeRefusedStop, JEV_KEY_STOP, JEV_KEY_LOCAL_STOP, PLUMB_REFUSED_STOP } from '../functions/round-position.ts';
import { SCOPES, FINAL_DELIVERY, activeScope, finishScope, readSchedule, scopePaths, scopeSummary, subjectOf, type Schedule } from '../functions/compile-schedule.ts';
import { getRetrying, readSubmittedFileBytes, type RetryControl } from '../functions/hub-retry.ts';
import { MAX_BYTES, RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';

export type Stage = 'queued' | 'recomposing' | 'accepted' | 'writing' | 'auditing' | 'ready' | 'stopped' | 'excluded';
export interface CaseState {
  k: string; autoid: string; title: string;
  recompose: { index: string; item: string }; plan: { index: string; item: string };
  stage: Stage; attempts: { recompose: number; write: number };
  stopped?: string; stop_kind?: 'judge_refused'; review?: string[];
  device_passed?: boolean;
  /** The batch the case is in, for a compile of more than one batch: from the second batch on its recomposition goes to the batch's own runs (functions/batch-runs.ts). */
  batch?: number;
  record_accepted?: boolean; regated?: boolean;
  /** The checked bytes of a recomposer that has ended, kept until the records of its batch are handed in together (`next --defer yes`, then one `next` without it). */
  deferred_record?: { sha256: string; local?: string };
  decision?: string;
  retried?: string;
  run_index?: string;
  carry?: string;
  device_rounds?: number;
  /** One entry a device round: its plans, its returns, the failure note kept for it and the cause that note registered. */
  prior?: Array<{ plans: string; returns: string; notes?: string; attribution?: Attribution }>;
  prior_rejections?: PriorDeviceRejection[];
  /** What the plan file held when the writer was dispatched (null: nothing yet), so that a draft the writer left behind can be told from the plan it started with. */
  writer_input?: { binding: string; sha256: string | null };
  gave_up?: string;
  excluded?: string;
  action?: Action;
  pending?: string;
  /** Ended without a hand-back in this job. Only a later launch can assign it again. */
  ended?: true;
  ready_sha256?: string;
  audits?: number;
  /** The blind audit of the case is due and no subagent has been given it yet (stage 'auditing'): fill gives it a place after the cases that wait for a recomposition or for a writer. */
  audit_waits?: boolean;
  /** Jev only: how many times in a row its gates were left unanswered (暂时不可用); a pass of both gates that got its answers starts the count over. */
  jev_unanswered?: number;
  /** Jev only: the earliest time the case is asked again after an unanswered ask (milliseconds, by the pipeline's clock). */
  jev_not_before?: number;
}
export interface PipelineState {
  schema: 'compile-pipeline@1';
  /** How many subagents work at once: Circle's number when the state was last read (agentsAtOnce), or the one init was given. */
  width: number;
  /** Set only when init was given --width: that number stands instead of Circle's. */
  width_given?: number;
  max_attempts: number; model: string;
  recompose_run: string; plan_run: string; recompose_dir: string; plan_dir: string; records_dir: string;
  cases: CaseState[];
  open?: string;
  judge?: 'model' | 'jev';
  plan_history?: Array<{ run: string; dir: string }>;
  /** How many of the plan runs in plan_history were opened under an earlier version of the pack (renew): what they merged is not this compile's to deliver. */
  renewed?: number;
  volume?: { n: number; result?: 'passed' | 'failed' };
  device_reads?: { booking: string; inventory: string; device: string; bed?: string; lines: Record<string, string>; asked: Record<string, number> };
  host_reads?: { booking: string; inventory: string; bed?: string; hosts: string[]; files: Record<string, string>; asked: Record<string, number> };
}
/** `autoid`: the mind map's id of the case the task is for; a display names the subagent by it. */
export interface Action { label: string; subagent_type: string; description: string; autoid?: string; key?: string; at?: number }
export interface Step {
  actions: Action[]; running: string[]; ready: string[]; stopped: Array<{ label: string; reason: string; retried?: true }>; queued: number; all_done: boolean; message: string;
  /** By stage, the cases that will still be handed a task of that stage: those not there yet. The tasks in `actions` and those at work are not counted. */
  pending: { recompose: number; write: number; audit: number };
  /** A checked draft kept for a writer that is dispatched again: the label of the assignment and the copy's path. */
  drafts?: Record<string, string>;
  waiting?: Array<{ label: string; reason: string }>;
  excluded?: Array<{ label: string; reason: string }>;
}
export interface ToolRun { code: number; stdout: string; stderr: string }
export type RunTool = (skill: string, tool: string, args: string[], stdin?: string) => Promise<ToolRun>;

const RECOMPOSER = 'case-compile:compile-recomposer', WRITER = 'case-compile:compile-writer', AUDITOR = 'case-fidelity:fidelity-auditor';
const NOTE_CHARS = 1500;
const label = (stage: 'recompose' | 'write' | 'audit', k: string) => `${stage === 'recompose' ? '重组' : stage === 'write' ? '编写' : '审计'} ${k}`;
const taskFor = (c: CaseState, stage: 'recompose' | 'write' | 'audit', subagent_type: string, description: string): Action => ({ label: label(stage, c.k), subagent_type, description, ...(c.autoid ? { autoid: c.autoid } : {}) });
const RUNNING: Stage[] = ['recomposing', 'writing', 'auditing'];
export const words = (run: ToolRun) => `${run.stderr.trim()}\n${run.stdout.trim()}`.trim().slice(0, NOTE_CHARS);

export function spawnTool(skillsRoot: string): RunTool {
  return (skill, tool, args, stdin) => new Promise((done) => {
    const child = spawn(process.execPath, [join(skillsRoot, skill, 'tools', tool), ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (c) => { stdout += c; }); child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (error) => done({ code: 1, stdout, stderr: stderr + error.message }));
    child.on('close', (code) => done({ code: code ?? 1, stdout, stderr }));
    // A tool that ends before it has read its input is judged by its exit code and its output, not by the failed write.
    child.stdin.on('error', () => undefined);
    child.stdin.end(stdin ?? '');
  });
}

export function startTool(skillsRoot: string): StartTool {
  return (skill, tool, args, stdin) => {
    const child = spawn(process.execPath, [join(skillsRoot, skill, 'tools', tool), ...args], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('error', () => undefined); child.stdin.on('error', () => undefined);
    child.stdin.end(stdin ?? '');
    child.unref();
  };
}

function optValue(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}
const pickOpts = (args: readonly string[], map: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(map).flatMap(([flag, key]) => { const v = optValue(args, `--${flag}`); return v !== undefined ? [[key, v]] : []; }));
const splitCsv = (v: string | undefined): string[] | undefined => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined);

function stdinLinesByPosition(stdin: string | undefined): string[] {
  const lines = (stdin ?? '').split(/\r?\n/).map((line) => line.trim());
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

function defaultRunner(skillsRoot: string): RunTool {
  const external = spawnTool(skillsRoot);
  return async (skill, tool, args, stdin) => {
    if (skill !== 'case-compile') return external(skill, tool, args, stdin);
    const val = (name: string) => optValue(args, name), lines = stdinLinesByPosition(stdin);
    try {
      if (tool === 'check-plan.ts') return runCheckPlan(args);
      if (tool === 'cmd-verify-plumb.ts') return runCmdVerifyPlumb(args, { stdinText: stdin ?? '' });
      if (tool === 'fidelity-plumb.ts') return runFidelityPlumb(args, { stdinText: stdin ?? '' });
      if (tool === 'task-brief.ts') {
        const res = await writeTaskBrief({ role: val('--role')!, caseRef: val('--case')!, briefPath: val('--brief')!, outPath: val('--out')!, taskFilePath: val('--task-file')!, ...pickOpts(args, { scope: 'scopePath', note: 'note', round: 'round', run: 'runDir', 'prior-plans': 'priorPlans', 'prior-returns': 'priorReturns', 'prior-notes': 'priorNotes' }) });
        return { code: 0, stdout: `${res.dispatchPrompt}\n`, stderr: '' };
      }
      if (tool === 'refresh-late.ts') {
        const item = val('--item'), index = val('--index'), from = val('--from');
        await refreshLateDir({ origin: parseHubOrigin(val('--hub')!), bearer: lines[0] ?? '', run: val('--run')!, dir: val('--dir')!, ...(from ? { from } : {}), ...(item ? { items: [item] } : {}), ...(index ? { indices: [index] } : {}) });
        return { code: 0, stdout: '{}\n', stderr: '' };
      }
      if (tool === 'open-batch.ts') return { code: 0, stdout: JSON.stringify(await openBatchRunsToFile({ hub: val('--hub')!, bearer: lines[0] ?? '', openFile: val('--open')!, batch: Number(val('--batch')) })) + '\n', stderr: '' };
      if (tool === 'fidelity-brief.ts') return { code: 0, stdout: JSON.stringify(await buildFidelityBriefs({ run: val('--run')!, plans: val('--plans')!, out: val('--out')! })) + '\n', stderr: '' };
      if (tool === 'fidelity-apply.ts') return { code: 0, stdout: JSON.stringify(await applyFidelityBriefs({ run: val('--run')!, plans: val('--plans')!, briefs: val('--briefs')! })) + '\n', stderr: '' };
      if (tool === 'download-run.ts') return { code: 0, stdout: JSON.stringify(await downloadRunToDir({ hub: val('--hub')!, bearer: lines[0] ?? '', run: val('--run')!, out: val('--out')!, ...pickOpts(args, { 'history-reuse': 'historyReuse' }) })) + '\n', stderr: '' };
      if (tool === 'carry-plans.ts') {
        const exclude = splitCsv(val('--exclude')), rework = splitCsv(val('--rework'));
        return { code: 0, stdout: JSON.stringify(await carryPlansRun({ source: val('--source')!, target: val('--target')!, plans: val('--plans')!, sourcePlans: val('--source-plans')!, ...(exclude ? { exclude } : {}), ...(rework ? { rework } : {}) })) + '\n', stderr: '' };
      }
      if (tool === 'open-compile.ts') {
        const j = val('--judge'), scopePath = val('--scope'), exclude = splitCsv(val('--exclude')), reuseRun = val('--recompose-run'), reuseRec = val('--recompose-record');
        const scope = scopePath !== undefined ? JSON.parse(await readFile(resolve(scopePath), 'utf8')) as { words: string; cases: string[] } : undefined;
        const res = await openCompileToFile({ hub: val('--hub')!, bearer: lines[0] ?? '', plumbUrl: val('--plumb'), plumbKey: lines[1] ?? '', jevKey: lines[2] ?? '', judge: j === 'jev' || j === 'model' ? j : 'plumb', subject: val('--subject')!, product: val('--product')!, build: val('--build')!, booking: val('--booking')!, installRun: val('--install-run'), bookingAcquired: val('--booking-acquired') === 'yes', bookingFallback: val('--booking-fallback') === 'yes', previousPlan: val('--previous-plan'), out: val('--out')!, ...pickOpts(args, { version: 'version', autoid: 'autoid', contract: 'contract', inventory: 'inventory', profile: 'profile' }), ...(scope ? { scope } : {}), ...(exclude ? { exclude } : {}), ...(reuseRun && reuseRec ? { reuse: { run: reuseRun, record: reuseRec } } : {}) }, undefined, skillsRoot);
        return { code: 0, stdout: JSON.stringify(res.record) + '\n', stderr: '' };
      }
      throw new CallFailure('invalid_parameters', `未知内部工具 ${tool}`, '请检查流水线调用的工具名');
    } catch (error) {
      // A NotReady carries the words of the tool that threw it (what was not opened and what the Hub answered) and its exit code, as the
      // tool prints them when it is run as a command. It is no CallFailure: formatted as one, its words were lost and every one of them
      // read as an outage, so a start the Hub had refused was asked again without end.
      return { code: error instanceof NotReady ? error.exitCode : clientErrorExitCode(error), stdout: '', stderr: (error instanceof NotReady ? error.message : formatClientCallError(error)) + '\n' };
    }
  };
}

export function recordStatus(envelope: Record<string, unknown> | null, item: string): { satisfied: boolean; seen: string } {
  if (!envelope) return { satisfied: false, seen: 'Hub 的答复里没有机器可读部分' };
  if (envelope.acceptance !== 'accepted') {
    const errors = Array.isArray(envelope.errors) ? envelope.errors.filter(isRecord) : [];
    return { satisfied: false, seen: `整份提交没有被受理：${errors.map((e) => `${String(e.message ?? e.code)}${e.path ? `（${String(e.path)}）` : ''}${e.fix ? `；下一步：${String(e.fix)}` : ''}`).join('；') || '没有说明'}` };
  }
  const row = answerStatuses(envelope).find((one) => one.item === item);
  if (row === undefined) return { satisfied: false, seen: '这一条不在 Hub 这次的结果里' };
  const requirement = row.requirements.find((r) => r.requirement === 'record');
  if (requirement?.status === 'satisfied') return { satisfied: true, seen: 'record 要求已满足' };
  const said = (requirement?.statements ?? []).slice(0, 8);
  return { satisfied: false, seen: `这一条在分区 ${row.disposition}，record 要求为 ${requirement?.status ?? '没有得出结论'}${said.length ? `：${said.join('；')}` : ''}` };
}

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'));
/** The prefixes the product declares read-only: `command_policy.read_only` of the run's run.json, the policy the brief was written from. */
const declaredReadOnly = (run: unknown): string[] => policyOf(isRecord(run) ? run.command_policy : null)?.read_only ?? [];
async function itemFiles(dir: string): Promise<Array<{ index: string; value: Record<string, unknown> }>> {
  const names = (await readdir(join(dir, 'items'))).filter((n) => n.endsWith('.json')).sort();
  const out = [];
  for (const name of names) { const value = await readJson(join(dir, 'items', name)); if (isRecord(value)) out.push({ index: name.slice(0, -5), value }); }
  return out;
}
const fieldsOf = (item: Record<string, unknown>) => (isRecord(item.fields) ? item.fields : {});
const autoidOf = (item: Record<string, unknown>) => { const f = fieldsOf(item); return typeof f.autoid === 'string' ? f.autoid : typeof f.case_id === 'string' ? f.case_id : ''; };
const nodeOf = (item: Record<string, unknown>) => {
  const f = fieldsOf(item), late = isRecord(f.recomposition_late) ? f.recomposition_late : {};
  if (typeof f.node === 'string') return f.node;
  if (typeof late.node === 'string') return late.node;
  if (isRecord(item.location) && typeof item.location.selector === 'string') return item.location.selector;
  const tail = typeof item.location === 'string' ? /\/(n\/[^/]+)$/.exec(item.location) : null;
  return tail ? tail[1]! : '';
};

/** A state as it is read: the number of subagents at once is Circle's now, not the one of the launch that wrote the file. */
const withWidth = (state: PipelineState): PipelineState => { state.width = state.width_given ?? agentsAtOnce(); return state; };
/**
 * The folder the rounds of this compile are kept in (its rework-, reopen-, renew- and deliver- directories, and what it reads from the devices): the work folder
 * for a compile that is not cut into scopes and for scope 1, the folder of the scope (compile-scopes/<n>) for the others. It is the folder of the first plan run.
 */
export const workRoot = (state: Pick<PipelineState, 'plan_dir' | 'plan_history'>): string => dirname(state.plan_history?.[0]?.dir ?? state.plan_dir);

export async function initState(recomposeDir: string, planDir: string, open: Record<string, unknown>, model: string, width?: number, maxAttempts = 5): Promise<PipelineState> {
  const recompose = await itemFiles(recomposeDir), plan = await itemFiles(planDir);
  if (typeof open.recompose_run !== 'string' || typeof open.plan_run !== 'string') throw new Error('open-compile.json 里没有 recompose_run 和 plan_run；先跑 open-compile.ts');
  const cases: CaseState[] = [];
  // A scope of a compile cut into scopes keys its cases by their place in the whole selection (its record says how many cases come before it), so that the
  // work folder's cases/<k>, tasks/<k> and the labels of the subagents are one case's own and never another scope's.
  const offset = typeof open.scope_offset === 'number' ? open.scope_offset : 0;
  for (const [n, p] of plan.entries()) {
    const node = nodeOf(p.value);
    const r = recompose.find((row) => nodeOf(row.value) === node);
    if (!r) throw new Error(`脚本编写运行的条目 ${String(p.value.id)}（节点 ${node}）在重组运行里找不到同一节点；两个运行不是同一份脑图，重跑 open-compile.ts`);
    cases.push({ k: String(n + offset).padStart(2, '0'), autoid: autoidOf(p.value) || autoidOf(r.value), title: String(fieldsOf(p.value).title ?? p.value.label ?? ''), recompose: { index: r.index, item: String(r.value.id) }, plan: { index: p.index, item: String(p.value.id) }, stage: 'queued', attempts: { recompose: 0, write: 0 } });
  }
  for (const c of cases) { const batch = batchOfCase(open, c.autoid); if (batch !== null) c.batch = batch; }
  const reads = await deviceReadsOf(planDir, open);
  const hostReads = await hostReadsOf(planDir, open);
  return { schema: 'compile-pipeline@1', width: width ?? agentsAtOnce(), ...(width === undefined ? {} : { width_given: width }), max_attempts: maxAttempts, model, recompose_run: open.recompose_run, plan_run: open.plan_run, recompose_dir: recomposeDir, plan_dir: planDir, records_dir: join(dirname(planDir), 'records'), cases, ...(open.judge === 'model' || open.judge === 'jev' ? { judge: open.judge } : {}), ...(reads ? { device_reads: reads } : {}), ...(hostReads ? { host_reads: hostReads } : {}) };
}
async function deviceReadsOf(planDir: string, open: Record<string, unknown>): Promise<PipelineState['device_reads']> {
  if (typeof open.booking !== 'string' || !open.booking || typeof open.inventory !== 'string' || !open.inventory) return undefined;
  try {
    const profile: unknown = JSON.parse(await readFile(join(planDir, 'sources', 'profile.json'), 'utf8'));
    const seat = isRecord(profile) && Array.isArray(profile.seats) ? profile.seats.find(isRecord) : undefined;
    if (!isRecord(profile) || !seat || typeof seat.device !== 'string' || !seat.device) return undefined;
    return { booking: open.booking, inventory: open.inventory, device: seat.device, ...(typeof profile.bed === 'string' && profile.bed ? { bed: profile.bed } : {}), lines: {}, asked: {} };
  } catch { return undefined; }
}
async function hostReadsOf(planDir: string, open: Record<string, unknown>): Promise<PipelineState['host_reads']> {
  if (typeof open.booking !== 'string' || !open.booking || typeof open.inventory !== 'string' || !open.inventory) return undefined;
  try {
    const rawInventory: unknown = JSON.parse(await readFile(join(planDir, 'sources', 'inventory.json'), 'utf8'));
    if (!isRecord(rawInventory) || !Array.isArray(rawInventory.beds)) return undefined;
    const rawProfile: unknown = await readFile(join(planDir, 'sources', 'profile.json'), 'utf8').then((text) => JSON.parse(text)).catch(() => null);
    const bedName = isRecord(rawProfile) && typeof rawProfile.bed === 'string' && rawProfile.bed ? rawProfile.bed : undefined;
    const beds = rawInventory.beds.filter(isRecord);
    const selected = bedName ? beds.find((row) => row.name === bedName) : (beds.length === 1 ? beds[0] : undefined);
    if (!selected || !Array.isArray(selected.devices)) return undefined;
    const devices = selected.devices.filter((row): row is Record<string, unknown> => isRecord(row) && typeof row.name === 'string' && row.name.length > 0 && typeof row.type === 'string');
    const clients = devices.filter((row) => row.type === 'client').slice(0, 1).map((row) => row.name as string);
    const servers = devices.filter((row) => row.type === 'server').slice(0, 2).map((row) => row.name as string);
    const hosts = [...new Set([...clients, ...servers])];
    if (hosts.length === 0) return undefined;
    const effectiveBed = typeof selected.name === 'string' && selected.name ? selected.name : bedName;
    return { booking: open.booking, inventory: open.inventory, ...(effectiveBed ? { bed: effectiveBed } : {}), hosts, files: {}, asked: {} };
  } catch { return undefined; }
}

export type StartTool = (skill: string, tool: string, args: string[], stdin?: string) => void;
export interface Gates { run: RunTool; hub: string; plumb: string; token: string; plumbKey: string; jevKey: string; start?: StartTool; /** Writes the state file now, so that a restart sees the hand-in that is about to be made (set by the command line only). */ save?: () => Promise<void>; /** The pipeline's clock, in milliseconds (Date.now unless a test gives its own). */ now?: () => number }

async function dispatchRecompose(state: PipelineState, c: CaseState, gates: Pick<Gates, 'run'>, note?: string): Promise<Action> {
  c.stage = 'recomposing'; c.attempts.recompose += 1; note = noteFor(c, note); delete c.pending;
  const brief = await gates.run('case-compile', 'task-brief.ts', ['--role', 'recompose', '--case', c.autoid, '--brief', join(state.recompose_dir, 'items', `${c.recompose.index}.json`), '--out', join(state.records_dir, `${c.recompose.index}.json`), '--task-file', join('tasks', 'recompose', `${c.k}-${c.attempts.recompose}.md`), '--run', state.recompose_dir, ...(note ? ['--note', note] : [])]);
  if (brief.code !== 0) throw new Error(`生成重组任务失败（${c.autoid}）：${words(brief)}`);
  return (c.action = taskFor(c, 'recompose', RECOMPOSER, brief.stdout.trim()));
}
/** A case's plan directory holds its one plan file. A scratch file a writer leaves beside it (a probe.json, say) is read as a plan by the gates that scan the directory, which then refuse the case every time. */
export async function pruneStrayPlanFiles(plansDir: string, expectedFile: string): Promise<void> {
  for (const name of await readdir(plansDir).catch(() => [] as string[])) {
    if (name.endsWith('.json') && name !== expectedFile) await rm(join(plansDir, name), { force: true }).catch(() => undefined);
  }
}
const digestOf = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const decodeOutput = (bytes: Uint8Array): string => new TextDecoder('utf-8', { fatal: true }).decode(bytes);

function writerFile(c: CaseState): string {
  const path = `cases/${c.k}/plan/${c.plan.index}.json`;
  if (!/^cases\/\d+\/plan\/\d+\.json$/.test(path)) throw new CallFailure('invalid_parameters', `--state 里的编写目标为 ${path}`, '用例序号和计划序号只能是数字');
  const file = resolveInsideCwd(resolveCwdRoots(), path, '--state');
  if (file.lexical !== file.canonical) throw new CallFailure('invalid_parameters', `--state 里的编写目标 ${path} 经过符号链接`, '编写目标须为工作目录内的普通文件，路径中不能有符号链接');
  return path;
}

async function writerBytes(path: string): Promise<Buffer | null> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
  });
  if (!file) return null;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid!() || (info.mode & 0o022) || info.size > MAX_BYTES)
      throw new CallFailure('invalid_parameters', `--state 里的编写目标 ${path} 不符合文件要求`, '目标须为当前用户独有写权限的普通文件，只有一个硬链接，大小不超过 Hub 客户端读取文件的上限');
    return await file.readFile();
  } finally { await file.close(); }
}

const writerBinding = (state: PipelineState, c: CaseState, sha256: string | null) => digestOf(JSON.stringify([
  process.cwd(), state.plan_dir, state.plan_run, state.recompose_run, c.k, c.autoid, c.plan.item, c.plan.index, runIndex(c),
  c.attempts.write, c.prior?.length ?? 0, c.retried, c.action?.description, sha256,
]));

/**
 * What a writer left in its plan file before it was dispatched again, kept as a copy when the file is a new plan that passes the local checks:
 * the structure, the frozen authority and the commands a device refused in an earlier round. The normal gates still run on what the next writer returns.
 */
async function keepDraft(state: PipelineState, c: CaseState): Promise<string | undefined> {
  const before = c.writer_input;
  if (!before || (before.sha256 !== null && !/^[a-f0-9]{64}$/.test(before.sha256)) ||
      c.action?.subagent_type !== WRITER || before.binding !== writerBinding(state, c, before.sha256)) return;
  const path = writerFile(c), bytes = await writerBytes(path);
  if (!bytes) return;
  const sha256 = digestOf(bytes);
  if (sha256 === before.sha256) return;
  let plan: unknown;
  try { plan = JSON.parse(decodeOutput(bytes)); } catch { return; }
  if (!isRecord(plan) || plan.item !== c.plan.item || plan.handling !== 'handled' ||
      (plan.run !== undefined && plan.run !== state.plan_run)) return;
  const frozen = resolveRun(state.plan_dir, resolveCwdRoots());
  if (frozen.file.lexical !== frozen.file.canonical) return;
  const run = await readJson(frozen.file.lexical);
  if (!isRecord(run) || run.run !== state.plan_run || !Array.isArray(run.items)) return;
  const items = run.items.filter(isRecord).filter(item => item.id === c.plan.item);
  if (items.length !== 1 || autoidOf(items[0]!) !== c.autoid) return;
  const dir = frozen.directory.canonical;
  const tree = await downloadedTree(dir, run), late = readLateFile(dir, state.plan_run), objects = await loadRunObjects(dir, run);
  const prior = await priorRejectionsBeside(path, c.plan.item);
  try {
    const checked = checkPlanObject(path, plan, run, tree, late, [], objects, prior);
    if (!checked.ok || !checked.structure_ok || !checked.authority_checked) return;
  } catch { return; }
  const copy = join('cases', c.k, `draft-${sha256}.json`);
  const target = resolveInsideCwd(resolveCwdRoots(), copy, '--state');
  if (target.lexical !== target.canonical) throw new CallFailure('invalid_parameters', `草稿副本 ${copy} 经过符号链接`, '草稿副本须为本条用例目录里的普通文件');
  try { await writeFile(copy, bytes, { flag: 'wx', mode: 0o400 }); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || !(await readOwnedRegularFile(copy, MAX_BYTES))?.equals(bytes)) throw e;
  }
  return copy;
}
async function dispatchWrite(state: PipelineState, c: CaseState, gates: Pick<Gates, 'run'> & Partial<Gates>, note?: string): Promise<Action> {
  const file = writerFile(c);
  await pruneStrayPlanFiles(join('cases', c.k, 'plan'), `${c.plan.index}.json`);
  const audits = join('cases', c.k, 'audit');
  if (existsSync(audits)) await rename(audits, join('cases', c.k, `audit-${c.attempts.write}-${Date.now()}`)).catch(() => undefined);
  c.stage = 'writing'; c.attempts.write += 1; note = noteFor(c, note); delete c.pending; c.audits = 0;
  note = [note, await siblingReference(state, c)].filter(Boolean).join('；') || undefined;
  note = [note, await deviceReadReference(state, c, gates).catch(() => undefined)].filter(Boolean).join('；') || undefined;
  const prior = c.prior ?? [];
  const history = prior.length ? ['--round', String(prior.length + 1), '--prior-plans', prior.map((p) => p.plans).join(','), '--prior-returns', prior.map((p) => p.returns).join(','), ...(prior.every((p) => p.notes) ? ['--prior-notes', prior.map((p) => p.notes!).join(',')] : [])] : [];
  const task = join('tasks', 'write', prior.length ? `${c.k}-r${prior.length + 1}-${c.attempts.write}.md` : `${c.k}-${c.attempts.write}.md`);
  const brief = await gates.run('case-compile', 'task-brief.ts', ['--role', 'write', '--case', c.autoid, '--brief', join(state.plan_dir, 'briefs', `${runIndex(c)}.md`), '--out', join('cases', c.k, 'plan', `${c.plan.index}.json`), '--task-file', task, '--run', state.plan_dir, ...history, ...(note ? ['--note', note] : [])]);
  if (brief.code !== 0) throw new Error(`生成编写任务失败（${c.autoid}）：${words(brief)}`);
  const before = await writerBytes(file), sha256 = before ? digestOf(before) : null;
  c.action = taskFor(c, 'write', WRITER, brief.stdout.trim());
  c.writer_input = { binding: writerBinding(state, c, sha256), sha256 };
  return c.action;
}
const READS_PER_COMPILE = 40, READ_WAIT_MS = 180_000, READ_MISSES_END = 3;
async function hostReadReference(state: PipelineState, gates: Pick<Gates, 'run'> & Partial<Gates>): Promise<string | undefined> {
  const reads = state.host_reads, hostReads = join(workRoot(state), HOST_READS_DIRECTORY);
  const now = Date.now();
  const have: Array<{ host: string; file: string; lines: number }> = [];
  const coming: Array<{ host: string; file: string }> = [];
  const seenFiles = new Set<string>();
  if (reads) {
    const asked = reads.asked ?? (reads.asked = {});
    const overdue = Object.values(asked).filter((at) => now - at > READ_WAIT_MS).length;
    const none = overdue >= READ_MISSES_END && !Object.values(reads.files).some((kept) => existsSync(kept));
    for (const host of reads.hosts) {
      const kept = reads.files[host];
      if (kept === undefined) {
        if (none || !gates.start || !gates.hub || !gates.token) continue;
        const target = join(hostReads, `env-${readFileName(host)}`);
        try {
          await mkdir(hostReads, { recursive: true });
          await rm(target, { force: true });
          gates.start('case-compile', 'host-read.ts', ['--hub', gates.hub, '--booking', reads.booking, '--inventory', reads.inventory, '--host', host, '--line', HOST_ENV_PROBE_LINE, '--out', target, ...(reads.bed ? ['--bed', reads.bed] : [])], `${gates.token}\n`);
          reads.files[host] = target; asked[host] = now; coming.push({ host, file: target }); seenFiles.add(target);
        } catch { continue; }
        continue;
      }
      seenFiles.add(kept);
      const text = await readFile(kept, 'utf8').catch(() => null);
      if (text !== null) have.push({ host, file: kept, lines: Math.max(0, text.replace(/\r?\n$/, '').split(/\r?\n/).length - 2) });
      else if (now - (asked[host] ?? 0) <= READ_WAIT_MS) coming.push({ host, file: kept });
    }
  }
  const extra = (await readdir(hostReads).catch(() => [] as string[])).filter((name) => name.endsWith('.txt')).sort();
  for (const name of extra) {
    const file = join(hostReads, name);
    if (seenFiles.has(file)) continue;
    const text = await readFile(file, 'utf8').catch(() => null);
    if (text === null) continue;
    seenFiles.add(file);
    have.push({ host: name.replace(/^env-/, '').replace(/\.txt$/, ''), file, lines: Math.max(0, text.replace(/\r?\n$/, '').split(/\r?\n/).length - 2) });
  }
  return hostReadNote(have, coming);
}
async function deviceReadReference(state: PipelineState, c: CaseState, gates: Pick<Gates, 'run'> & Partial<Gates>): Promise<string | undefined> {
  const hostNote = await hostReadReference(state, gates).catch(() => undefined);
  const reads = state.device_reads;
  let deviceNote: string | undefined;
  if (reads) {
    const brief = await readFile(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`), 'utf8').catch(() => null);
    if (brief !== null) {
      const now = Date.now(), asked = reads.asked ?? (reads.asked = {});
      const overdue = Object.values(asked).filter((at) => now - at > READ_WAIT_MS).length;
      const none = overdue >= READ_MISSES_END && !Object.values(reads.lines).some((kept) => existsSync(kept));
      const have: Array<{ line: string; file: string; lines: number }> = [], coming: Array<{ line: string; file: string }> = [];
      const prefixes = declaredReadOnly(await readJson(join(state.plan_dir, 'run.json')).catch(() => null));
      for (const line of readableLines(brief, prefixes, 12)) {
        if (have.length + coming.length >= READ_LINES_PER_CASE) break;
        const kept = reads.lines[line];
        if (kept === undefined) {
          if (none || !gates.start || !gates.hub || !gates.token || Object.keys(reads.lines).length >= READS_PER_COMPILE) continue;
          const target = join(workRoot(state), READS_DIRECTORY, readFileName(line));
          await mkdir(dirname(target), { recursive: true }); await rm(target, { force: true });
          gates.start('case-compile', 'device-read.ts', ['--hub', gates.hub, '--booking', reads.booking, '--inventory', reads.inventory, '--device', reads.device, '--line', line, '--out', target, ...(reads.bed ? ['--bed', reads.bed] : [])], `${gates.token}\n`);
          reads.lines[line] = target; asked[line] = now; coming.push({ line, file: target });
          continue;
        }
        const text = await readFile(kept, 'utf8').catch(() => null);
        if (text !== null) have.push({ line, file: kept, lines: Math.max(0, text.replace(/\r?\n$/, '').split(/\r?\n/).length - 2) });
        else if (now - (asked[line] ?? 0) <= READ_WAIT_MS) coming.push({ line, file: kept });
      }
      deviceNote = deviceReadNote(reads.device, have, coming);
    }
  }
  return [deviceNote, hostNote].filter(Boolean).join('；') || undefined;
}
export async function siblingReference(state: PipelineState, c: CaseState): Promise<string | undefined> {
  const text = (path: string) => readFile(path, 'utf8').catch(() => null);
  let record: unknown = null;
  try { record = JSON.parse((await text(join(state.plan_dir, 'records', `${runIndex(c)}.json`))) ?? 'null'); } catch { record = null; }
  // A rejected command that traces to an adapted command of the frozen recomposition is named by its position, so the writer need not guess where it came from.
  const latest = c.prior?.at(-1);
  const origins = latest && latest.attribution !== 'target_side' && c.prior_rejections?.length
    ? rejectedAdaptations(record, state.recompose_run, c.autoid, c.prior_rejections) : [];
  const origin = origins.length
    ? `The recomposition record ${join(state.plan_dir, 'records', runIndex(c) + '.json')} holds ${origins.length} adapted command(s) that match a command the device rejected: ${origins.map((o) => `${o.pointer} (round ${o.round})`).join(', ')}`
    : undefined;
  const needed = neededShapes(await readBriefCommands(state.plan_dir, runIndex(c)), record);
  if (needed.size === 0) return origin;
  const siblings: SiblingPlan[] = [];
  for (const other of state.cases) {
    if (other === c || other.stage !== 'ready') continue;
    const path = join('cases', other.k, 'plan', `${other.plan.index}.json`);
    try { siblings.push({ path, lines: planCommandLines(JSON.parse((await text(path)) ?? 'null')), devicePassed: other.device_passed === true }); } catch { }
  }
  return [origin, siblingNote(chooseSiblings(needed, siblings))].filter(Boolean).join('；') || undefined;
}
const noteFor = (c: CaseState, note?: string) => {
  const failed = note ?? (c.carry ? `Prior stop note: ${c.carry}` : '');
  delete c.carry;
  const decision = c.decision ? (/^(?:(?:模型|用户|使用者)决定[：:]|(?:Model|User) decision:\s*)/.test(c.decision) ? c.decision : `Rework basis: ${c.decision}`) : '';
  return [decision, failed].filter(Boolean).join('; ').slice(0, 2 * NOTE_CHARS) || undefined;
};
const runIndex = (c: CaseState) => c.run_index ?? c.plan.index;
function stop(c: CaseState, reason: string, kind?: CaseState['stop_kind']) {
  c.stage = 'stopped'; c.stopped = reason.slice(0, NOTE_CHARS); delete c.pending; delete c.ended;
  if (kind === undefined) delete c.stop_kind; else c.stop_kind = kind;
}
const gateError = (run: ToolRun) => (run.code !== 0 ? parsePlumbGateError(run.stderr) : null);
const gateText = (run: ToolRun) => { const err = gateError(run); return (err ? err.message : words(run)).slice(0, NOTE_CHARS); };
// A gate says an outage in a structured error (plumb-gate-error@1) and the tools of this pack in their exit class (SYSEXITS). submit-records of the recomposition pack exits 1
// for every failure: its failure line, the first thing on its standard error, is the only place that says the Hub is down. A report, a plan or a case title that says
// the same words is no outage of a service, and the same holds for a refusal that quotes them.
export const unavailable = (run: ToolRun) => {
  if (run.code === 0) return false;
  const err = gateError(run);
  if (err) return err.code === 'temporarily_unavailable';
  return run.code === SYSEXITS.EX_UNAVAILABLE || /^暂时不可用：/u.test(run.stderr.trim());
};
function wait(c: CaseState, reason: string): null { c.pending = reason.slice(0, NOTE_CHARS); return null; }
const sha256File = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex');
const PLUMB_WAKE_SECONDS = 240;
// The user chose judge=model for this compile: Plumb is not asked. The program's command tree check stands alone and the
// scenario audit goes to the blind auditor; every case says so in its review notes, which collect hands to the final report.
const MODEL_JUDGE_NOTE = '判断方式：这次按用户选定的方式不经 Plumb。命令验证只做了命令树的程序检查；场景保真由独立盲审（通用模型）判断，状态未确认，由测试执行的设备输出裁定';
function noteOnce(c: CaseState, note: string): void { if (!c.review?.includes(note)) (c.review ??= []).push(note); }
function unsettledCommands(verified: ToolRun): number {
  try { const value: unknown = JSON.parse(verified.stdout); return isRecord(value) && typeof value.review_required_count === 'number' ? value.review_required_count : 0; } catch { return 0; }
}
// The tree-only check passes a plan it looked at no command of (skipped, or without a device command) with exit 0 and says so.
function noCommandChecked(verified: ToolRun): { skipped: boolean } | null {
  try { const value: unknown = JSON.parse(verified.stdout); return isRecord(value) && value.steps_checked === 0 ? { skipped: value.checked === 0 } : null; } catch { return null; }
}
const MISSING_HUB_TOKEN = '缺 Hub 令牌（HUB_TOKEN）';
const KEY_PLACEHOLDER = /^%[A-Z][A-Z0-9_]*%$/;
// What each judge needs of this call: Plumb its address and key, Jev its key (a placeholder the client did not expand is no key), the model nothing.
function needJudge(state: PipelineState, plumb: string | undefined, plumbKey: string | undefined, jevKey: string | undefined): void {
  if (state.judge === 'model') return;
  if (state.judge === 'jev') {
    if (!jevKey || KEY_PLACEHOLDER.test(jevKey)) throw new ExitFailure('permission_denied', 'Jev 服务未配置（缺密钥 JEV_API_KEY）', '向管理员申请并保存为客户端密钥 JEV_API_KEY 后再启动 compile-flow', { exitCode: SYSEXITS.EX_CONFIG });
    return;
  }
  const problems = plumbProblems({ url: plumb, key: plumbKey });
  if (problems.length) throw new ExitFailure('permission_denied', problems.join('；'), '补齐 Plumb 配置后再启动 compile-flow', { exitCode: SYSEXITS.EX_CONFIG });
}
// The user chose Jev for this compile (Jev's answers are 未确认 advice: nothing passes or fails on one). The same two gates run with the
// Jev judge, without a wake, and every case says so in its review notes.
const JEV_JUDGE_NOTE = '判断方式：这次按用户选定的方式由 Jev（TypeSafe 的线上判断服务）判断命令验证和场景保真，这条用例的测试用例步骤、写出的命令和手册片段发给 TypeSafe（从第一次问 Jev 起）；Jev 的回答是模型的判断，未经确认，一律只作参考，不放行也不拒绝：命令验证每一步标需人工复核，命令树检查未通过的照样挡住；场景保真逐条交独立盲审，由测试执行的设备输出裁定';
const JEV_LOG_STOP = 'Jev 的请求记录没有写成，计划没有改：';
// Jev bills every request, and one that timed out or lost its connection may have been billed already, so waiting for it is capped and spaced.
// A case that Jev left unanswered this many times in a row stops, and between two asks of the same case at least this long passes, whoever
// would ask (a resume, or the next gate of another case: with several cases in parallel that happens all the time). Plumb's waiting is neither.
export const JEV_UNANSWERED_LIMIT = 5;
export const JEV_ASK_SPACING_MS = 60_000;
const jevAnswered = (c: CaseState): void => { delete c.jev_unanswered; delete c.jev_not_before; };
// The time the reports write to the minute (a deadline), here to the second: the spacing is a minute.
function localSecond(ms: number): string {
  const d = new Date(ms), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const JEV_SILENCE_STOP = '暂时不可用：Jev 连续 ';
// What Jev said the last time, as the fact the client reported: without the category word, the service's name for itself and the next steps.
function lastReason(run: ToolRun): string {
  const fact = gateText(run).replace(/^暂时不可用：/u, '').split('。')[0] ?? '';
  return (fact.replace(/^Jev 暂时不可用（[^）]*）：/u, '').trim() || '没有说明原因').slice(0, 200);
}
const jevSilence = (times: number, run: ToolRun): string => `${JEV_SILENCE_STOP}${times} 次没有给出答复（${lastReason(run)}）。稍后对这条用例执行 retry（每次脚本编写运行里只能执行一次），或者换一种判断方式重新开编译。`;
// The three lines a child that declares them reads (the Hub token, the Plumb key, the Jev key): the key the recorded judge uses, and the literal
// placeholder in the place of each of the others, which a tool already takes for no key. A stored key of a judge this compile does not use goes nowhere.
const standardInput = (state: PipelineState, g: Gates): string => `${g.token}\n${state.judge === undefined ? g.plumbKey : '%PLUMB_API_KEY%'}\n${state.judge === 'jev' ? g.jevKey : '%JEV_API_KEY%'}\n`;
const jevGate = (g: Gates, tool: string, args: string[]): Promise<ToolRun> => g.run('case-compile', tool, [...args, '--judge', 'jev', '--key-stdin'], `${g.jevKey}\n`);
const keyRefused = (run: ToolRun): boolean => {
  if (run.code === 0) return false;
  const err = gateError(run);
  if (err) return err.code === 'jev_key_refused' || err.code === 'jev_key_unusable';
  return run.code === SYSEXITS.EX_NOPERM;
};
const keyUnusable = (run: ToolRun): boolean => gateError(run)?.code === 'jev_key_unusable';
// A refusal of the judge call (EX_NOPERM) or certificate configuration (EX_CONFIG), as the tool classifies it.
const callRefused = (run: ToolRun): boolean => run.code === SYSEXITS.EX_NOPERM || run.code === SYSEXITS.EX_CONFIG;
// What the failure line states before its first full stop, without the next steps it goes on to give.
const factOf = (run: ToolRun): string => gateText(run).split('。')[0]!.trim();
// The tool names in its structured error that the request log could not be written, whatever the category of the failure (the client words it as a
// refusal before it sends and as an outage after it was answered).
const logFailed = (run: ToolRun): boolean => gateError(run)?.code === 'jev_log_failed';
const invalidGateParams = (run: ToolRun): boolean => {
  if (run.code === 0) return false;
  const err = gateError(run);
  if (err) return err.code === 'invalid_parameters';
  return run.code === SYSEXITS.EX_USAGE || run.code === SYSEXITS.EX_DATAERR;
};
// The units of the command check that Jev's service turned down are in its report, one step each; the steps of the audit that it turned down are in its summary.
function commandsWithoutJev(run: ToolRun): { count: number; reason: string; undecided: number } | null {
  try {
    const report: unknown = JSON.parse(run.stdout);
    const steps = isRecord(report) && Array.isArray(report.results) ? report.results.filter(isRecord).flatMap((row) => (Array.isArray(row.steps) ? row.steps.filter(isRecord) : [])) : [];
    const gone = steps.filter((step) => isRecord(step.jev_no_opinion));
    if (gone.length === 0) return null;
    const first = gone[0]!.jev_no_opinion as Record<string, unknown>;
    return { count: gone.length, reason: String(first.reason ?? '没有说明原因').slice(0, 200), undecided: gone.filter((step) => step.review_required === true).length };
  } catch { return null; }
}
function stepsWithoutJev(run: ToolRun): { steps: string; reason: string } | null {
  try {
    const summary: unknown = JSON.parse(run.stdout);
    const cases = isRecord(summary) && Array.isArray(summary.jev_no_opinion) ? summary.jev_no_opinion.filter(isRecord) : [];
    const steps = cases.flatMap((row) => (Array.isArray(row.steps) ? row.steps.filter(isRecord) : []));
    if (steps.length === 0) return null;
    return { steps: [...new Set(steps.map((step) => String(step.n)))].join('、'), reason: String(steps[0]!.reason ?? '没有说明原因').slice(0, 200) };
  } catch { return null; }
}
// A case whose fidelity state is over the budget of a Jev state was not put to Jev at all: the largest step of it, as the tool measured it (after the
// repeated long literals were replaced by names, where that was tried).
function overJevBudget(run: ToolRun): { largest: number } | null {
  try {
    const summary: unknown = JSON.parse(run.stdout);
    const cases = isRecord(summary) && Array.isArray(summary.over_budget) ? summary.over_budget.filter(isRecord) : [];
    const sizes = cases.flatMap((row) => (Array.isArray(row.steps) ? row.steps.filter(isRecord) : [])).map((step) => (typeof step.reduced_est_tokens === 'number' ? step.reduced_est_tokens : step.est_tokens)).filter((size): size is number => typeof size === 'number');
    return sizes.length ? { largest: Math.max(...sizes) } : null;
  } catch { return null; }
}
// What a verdict that was held back for the blind audit is saved as, and what the note about it says.
const reviewSuffix = (state: PipelineState): string => (state.judge === 'jev' ? '.jev-review.json' : '.plumb-review.json');
function reviewNote(state: PipelineState, c: CaseState, kept: string): string {
  return state.judge === 'jev'
    ? `场景保真：第 ${c.attempts.write} 版计划的 Jev 判断（未确认）一律只作参考，逐条交独立盲审；本次无人值守，由独立盲审给出结论（Jev 的原判断保存在 ${kept}）`
    : `场景保真：第 ${c.attempts.write} 版计划里有 Plumb 拿不准、标为“待人工复核”的步骤；本次无人值守，改由独立盲审给出结论（Plumb 的原判断保存在 ${kept}）`;
}
function plumbRefused(c: CaseState, what: string, run: ToolRun): null { stop(c, `${PLUMB_REFUSED_STOP}${what}：${factOf(run)}`, 'judge_refused'); return null; }
async function plumbGate(g: Gates, tool: string, args: string[]): Promise<ToolRun> {
  const first = await g.run('case-compile', tool, args, `${g.plumbKey}\n`);
  if (!unavailable(first)) return first;
  await g.run('plumb', 'plumb.ts', ['wake', '--wait', '--timeout-sec', String(PLUMB_WAKE_SECONDS), '--base-url', g.plumb, '--key-stdin'], `${g.plumbKey}\n`);
  return g.run('case-compile', tool, args, `${g.plumbKey}\n`);
}

// submit-records prints only the start of the Hub's answer and names the file that holds all of it.
export async function hubAnswer(sent: ToolRun): Promise<Record<string, unknown> | null> {
  const named = /全文在 (.+?\.txt)/.exec(sent.stdout);
  if (named && existsSync(named[1]!)) { const whole = envelopeOf(await readFile(named[1]!, 'utf8'), { marked: true }); if (whole) return whole; }
  return envelopeOf(sent.stdout, { marked: true });
}

export function onlyUnknown(run: ToolRun): boolean {
  for (const text of [run.stdout, run.stderr]) {
    const start = text.indexOf('{"ok"');
    if (start < 0) continue;
    try {
      const value = JSON.parse(text.slice(start, text.lastIndexOf('}') + 1));
      const problems = isRecord(value) && Array.isArray(value.problems) ? value.problems.filter(isRecord) : [];
      return problems.length > 0 && problems.every((p) => p.verdict === 'inconc');
    } catch { return false; }
  }
  return false;
}

/** The newest answer of each recomposition run this compile hands in to: the compile's own, and one for each batch that has a run of its own. */
async function latestAnswers(state: PipelineState): Promise<Array<Record<string, unknown>>> {
  const base = submitDir(state), parent = dirname(base), groups: string[][] = [[state.records_dir, base]];
  for (const name of await readdir(parent).catch(() => [] as string[])) if (name.startsWith(`${basename(base)}-b`) && /^\d+$/.test(name.slice(basename(base).length + 2))) groups.push([join(parent, name)]);
  const out: Array<Record<string, unknown>> = [];
  for (const dirs of groups) {
    const files: Array<{ path: string; at: number }> = [];
    for (const dir of dirs)
      for (const n of (await readdir(dir).catch(() => [] as string[])).filter((n) => /^answer-\d+-\d+\.txt$/.test(n))) files.push({ path: join(dir, n), at: Number(n.split('-')[1]) });
    files.sort((a, b) => b.at - a.at);
    for (const f of files) { const value = envelopeOf(await readFile(f.path, 'utf8'), { marked: true }); if (value) { out.push(value); break; } }
  }
  return out;
}

const openFileOf = (state: PipelineState) => state.open ?? 'open-compile.json';
/** The batch whose recomposition run the case is handed in to: its own from the second batch on, otherwise the first (the run the compile was opened with). */
const handInBatch = (c: CaseState) => (c.batch !== undefined && c.batch >= 2 ? c.batch : 1);
/** The runs of the case's batch when the batch has runs of its own and they are open; null for the first batch and for a compile of one batch. */
const batchRunsOf = (state: PipelineState, c: CaseState): BatchRuns | null => (handInBatch(c) === 1 ? null : readBatchRuns(openFileOf(state)).get(handInBatch(c)) ?? null);
const submitDir = (state: PipelineState, c?: CaseState) => `${state.records_dir.replace(/\/+$/, '')}-submit${c !== undefined && handInBatch(c) > 1 ? `-b${handInBatch(c)}` : ''}`;
// The records the Hub held satisfied, kept as the bytes it judged: a late recomposer may rewrite records/<index>.json.
const acceptedDir = (state: PipelineState) => `${state.records_dir.replace(/\/+$/, '')}-accepted`;
async function keepAccepted(state: PipelineState, c: CaseState): Promise<void> {
  const name = `${c.recompose.index}.json`, kept = join(acceptedDir(state), name);
  if (existsSync(kept)) return;
  const judged = existsSync(join(submitDir(state, c), name)) ? join(submitDir(state, c), name) : join(state.records_dir, name);
  if (!existsSync(judged)) return;
  await mkdir(acceptedDir(state), { recursive: true });
  await copyFile(judged, kept);
}
const recordAccepted = (c: CaseState) => c.record_accepted === true || c.stage === 'accepted' || c.stage === 'writing' || c.stage === 'ready' || (c.stage === 'stopped' && c.attempts.write > 0);
const toolFailure = (c: CaseState) => c.stage === 'stopped' && c.attempts.write === 0 && !c.regated && /Hub 的答复里没有机器可读部分|submit-records 没有交上去/.test(c.stopped ?? '');

/** Opens the runs of the case's batch when the batch has runs of its own and they are not open yet; the tool's failure, or null. */
async function openBatchOf(state: PipelineState, c: CaseState, g: Gates): Promise<ToolRun | null> {
  if (handInBatch(c) === 1 || batchRunsOf(state, c) !== null) return null;
  const opened = await g.run('case-compile', 'open-batch.ts', ['--hub', g.hub, '--open', openFileOf(state), '--batch', String(c.batch)], `${g.token}\n`);
  return opened.code === 0 && batchRunsOf(state, c) !== null ? null : opened;
}

const deferredFile = (state: PipelineState, c: CaseState) => join(submitDir(state), 'deferred', `${c.recompose.index}.json`);

/** One hand-in of the records of cases of one batch. A case given with bytes is handed in with those bytes (the ones its check saw), any other with its record file. */
async function submitCases(state: PipelineState, cases: ReadonlyMap<CaseState, Buffer | undefined>, g: Gates): Promise<ToolRun> {
  const first = cases.keys().next().value!;
  // One hand-in carries every accepted case of the same recomposition run: of the cases' batch, when the batch has a run of its own.
  const own = batchRunsOf(state, first);
  // A case of a later batch is never handed in to the run the compile was opened with: the batch's plans are judged against the batch's own run.
  if (handInBatch(first) > 1 && own === null) throw new Error(`batch ${handInBatch(first)} has no runs of its own yet (open-batch.ts opens them before a case of the batch is handed in)`);
  const dir = submitDir(state, first), run = own?.recompose_run ?? state.recompose_run, together = (row: CaseState) => handInBatch(row) === handInBatch(first);
  await mkdir(dir, { recursive: true });
  for (const n of await readdir(dir)) if (n.endsWith('.json')) await rm(join(dir, n));
  const take = async (row: CaseState, accepted = false) => {
    const name = `${row.recompose.index}.json`, kept = join(acceptedDir(state), name);
    const from = accepted && existsSync(kept) ? kept : join(state.records_dir, name);
    if (existsSync(from)) await copyFile(from, join(dir, name));
  };
  for (const row of state.cases) if (!cases.has(row) && recordAccepted(row) && together(row)) await take(row, true);
  for (const row of state.cases.filter((one) => toolFailure(one) && together(one))) {
    row.regated = true;
    const record = join(state.records_dir, `${row.recompose.index}.json`);
    if (!existsSync(record)) continue;
    const checked = await g.run('recompose', 'check-record.ts', ['--file', record, '--run', state.recompose_dir]);
    if (checked.code === 0 || onlyUnknown(checked)) await take(row);
  }
  for (const [c, bytes] of cases) {
    if (bytes) await writeFile(join(dir, `${c.recompose.index}.json`), bytes, { flag: 'wx', mode: 0o600 });
    else await take(c);
  }
  return g.run('recompose', 'submit-records.ts', ['--hub', g.hub, '--run', run, '--model', state.model, '--records', dir, '--partial', 'yes'], `${g.token}\n`);
}

async function promoteAccepted(state: PipelineState, envelope: Record<string, unknown> | null): Promise<void> {
  if (!envelope) return;
  for (const c of state.cases) {
    const draft = join(state.records_dir, `${c.recompose.index}.json`);
    if (c.stage === 'stopped' && c.attempts.write === 0 && existsSync(draft) && recordStatus(envelope, c.recompose.item).satisfied && !(await incompatibleScope(state, c, draft))) { c.stage = 'accepted'; c.record_accepted = true; delete c.stopped; delete c.stop_kind; await keepAccepted(state, c); }
  }
}

async function incompatibleScope(state: PipelineState, c: CaseState, draft?: string): Promise<UnmatchedClaimDetail | undefined> {
  const file = join(state.plan_dir, 'run.json');
  if (!existsSync(file)) return;
  const run = await readJson(file);
  if (!isRecord(run) || run.run !== state.plan_run || !Array.isArray(run.items)) return;
  const item = run.items.find((i: unknown) => isRecord(i) && i.id === c.plan.item);
  if (!isRecord(item) || fieldsOf(item).execution_context !== undefined) return;
  const record = draft ? await readJson(draft) : recompositionRecordOf(item, readLateFile(state.plan_dir, state.plan_run));
  if (!isRecord(record) || (record.execution_context === undefined && record.execution_parts === undefined)) return;
  const cfg = frozenConfig(run, await loadRunObjects(state.plan_dir, run));
  return cfg?.valid ? unmatchedClaimDetail(record, cfg.profile.execution_contexts) : undefined;
}

export function onlyMissingSession(result: ToolRun): boolean {
  let value: unknown;
  try { value = JSON.parse(result.stdout); } catch { return false; }
  return result.code !== 0 && isRecord(value) && value.mode === 'plan' && value.ok === false &&
    Array.isArray(value.problems) && value.problems.length > 0 && value.problems.every(p => isRecord(p) &&
      p.document === 'profile' && p.pointer === '/execution_contexts' && p.verdict === 'inconc' && p.code === 'missing_input');
}

async function recomposeAgain(state: PipelineState, c: CaseState, g: Gates, reason: string, forWriter = reason): Promise<Action | null> {
  if (c.attempts.recompose >= state.max_attempts) { stop(c, `用例重组 ${c.attempts.recompose} 次仍未通过：${reason}`); return null; }
  return dispatchRecompose(state, c, g, `Previous attempt failed: ${forWriter}`);
}

/** Hands in the records of cases of one batch together and settles each of them by what the Hub answered for it. */
async function submitRecomposed(state: PipelineState, cases: ReadonlyMap<CaseState, Buffer | undefined>, g: Gates, actions: Action[], local?: string): Promise<void> {
  const unopened = await openBatchOf(state, cases.keys().next().value!, g);
  if (unopened !== null) {
    for (const c of cases.keys()) {
      if (unavailable(unopened)) wait(c, `Hub 暂时开不出第 ${c.batch} 批的运行：${words(unopened)}`);
      else { delete c.deferred_record; stop(c, `第 ${c.batch} 批的用例重组运行和脚本编写运行没有开成：${words(unopened) || '没有输出'}`); }
    }
    return;
  }
  const sent = await submitCases(state, cases, g);
  if (unavailable(sent)) {
    for (const c of cases.keys()) wait(c, `Hub 暂时收不到这一条的重组记录：${words(sent)}`);
    return;
  }
  const answer = await hubAnswer(sent);
  await promoteAccepted(state, answer);
  for (const c of cases.keys()) {
    const uncertain = c.deferred_record?.local ?? local;
    delete c.deferred_record;
    const status = recordStatus(answer, c.recompose.item);
    if (!status.satisfied) {
      const reason = answer ? `Hub 检查这一条没有通过：${status.seen}${uncertain ? `；本地自检另有读不到的引用：${uncertain}` : ''}` : `submit-records 没有交上去：${words(sent) || '没有输出'}`;
      const forWriter = answer ? `Hub check failed: ${status.seen}${uncertain ? `; local check also found unreadable refs: ${uncertain}` : ''}` : `submit-records did not submit: ${words(sent) || 'no output'}`;
      const action = await recomposeAgain(state, c, g, reason, forWriter);
      if (action) actions.push(action);
      continue;
    }
    c.record_accepted = true; delete c.pending;
    await keepAccepted(state, c);
    // Decision 264: the case waits for a writer; fill gives the place it leaves to a case that is not recomposed yet, when there is one.
    c.stage = 'accepted';
  }
}

/**
 * A recomposer that has ended is handed in now (defer false), or only checked and its bytes kept (defer true) until the others that ended are handed in with it:
 * one hand-in for the records of a batch instead of one for each case. The bytes the check saw are the bytes handed in; the file may be rewritten meanwhile.
 */
async function recomposeEnded(state: PipelineState, c: CaseState, g: Gates, finished: boolean, defer = false): Promise<Action | null> {
  const record = join(state.records_dir, `${c.recompose.index}.json`);
  if (!existsSync(record)) return finished ? recomposeAgain(state, c, g, `没有写出 ${record}`, `Did not write ${record}`) : null;
  let file = record, snapshot: Buffer | undefined;
  if (defer) {
    file = deferredFile(state, c);
    try { snapshot = await readSubmittedFileBytes(record, 'file'); }
    catch (error) { if (!(error instanceof CallFailure)) throw error; return recomposeAgain(state, c, g, `本地重组自检没有通过：${error.fact}`, `Local recomposition check failed: ${error.fact}`); }
    await mkdir(dirname(file), { recursive: true });
    await rm(file, { force: true });
    await writeFile(file, snapshot, { flag: 'wx', mode: 0o600 });
  }
  const checked = await g.run('recompose', 'check-record.ts', ['--file', file, '--run', state.recompose_dir]);
  if (checked.code !== 0 && !onlyUnknown(checked)) return recomposeAgain(state, c, g, `本地重组自检没有通过：${words(checked)}`, `Local recomposition check failed: ${words(checked)}`);
  const local = checked.code !== 0 ? words(checked) : undefined;
  if (c.attempts.recompose === 1 && state.max_attempts > 1 && !c.record_accepted) {
    const detail = await incompatibleScope(state, c, file);
    if (detail) return recomposeAgain(state, c, g, formatUnmatchedClaim(detail));
  }
  if (snapshot) {
    // A file valid for another case of the run must not stand in for this case's record, or it displaces that case's own record in the hand-in.
    let item: unknown;
    try { item = (JSON.parse(snapshot.toString('utf8')) as { item?: unknown } | null)?.item; } catch { return recomposeAgain(state, c, g, `${record} 不是合法的 JSON`, `${record} is not valid JSON`); }
    if (item !== undefined && item !== c.recompose.item) return recomposeAgain(state, c, g, `${record} 的 item 收到 ${String(item)}，应为 ${c.recompose.item}`, `item in ${record} is ${String(item)}, expected ${c.recompose.item}`);
    c.deferred_record = { sha256: digestOf(snapshot), ...(local ? { local } : {}) };
    return null;
  }
  const actions: Action[] = [];
  await submitRecomposed(state, new Map([[c, undefined]]), g, actions, local);
  return actions[0] ?? null;
}

/** Hands in what `next --defer yes` kept, one hand-in for each batch; a file that no longer has the checked bytes sends its case back to its recomposer. */
async function flushRecomposed(state: PipelineState, g: Gates, actions: Action[]): Promise<void> {
  const batches = new Map<number, Map<CaseState, Buffer>>();
  for (const c of state.cases) {
    if (c.stage !== 'recomposing' || !c.deferred_record) continue;
    const file = deferredFile(state, c), bytes = await readSubmittedFileBytes(file, 'file').catch(() => null);
    if (bytes && digestOf(bytes) === c.deferred_record.sha256) {
      if (!batches.has(handInBatch(c))) batches.set(handInBatch(c), new Map());
      batches.get(handInBatch(c))!.set(c, bytes);
      continue;
    }
    delete c.deferred_record;
    const action = await recomposeAgain(state, c, g, `${file} 不再是重组自检时的那份文件`, `${file} is no longer the file the local check read`);
    if (action) actions.push(action);
  }
  for (const frozen of batches.values()) {
    // A restart on either side of the Hub call finds the kept bytes, or what the Hub answered for each of them.
    await g.save?.();
    await submitRecomposed(state, frozen, g, actions);
    await g.save?.();
  }
}

async function toWriter(state: PipelineState, c: CaseState, g: Pick<Gates, 'run'> & Partial<Gates>): Promise<Action | null> {
  if (!existsSync(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`))) {
    c.stage = 'accepted';
    if (!g.hub || !g.token) return null;
    const own = batchRunsOf(state, c);
    const refreshed = await g.run('case-compile', 'refresh-late.ts', ['--hub', g.hub, '--run', state.plan_run, '--dir', state.plan_dir, ...(own ? ['--from', own.late_run] : []), '--item', c.plan.item, '--index', runIndex(c)], `${g.token}\n`);
    if (unavailable(refreshed)) return wait(c, `Hub 暂时取不到这一条的重组结果：${words(refreshed)}`);
    if (refreshed.code !== 0 || !existsSync(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`))) { stop(c, `重组已被 Hub 受理，但脚本编写运行刷新不到这一条：${words(refreshed) || '没有写出编写简报'}`); return null; }
  }
  return dispatchWrite(state, c, g);
}

/**
 * The rejections of a case with the calls that sent them. A rejection recorded by Hub 0.5.34 or earlier holds no call (the first real compile on 0.5.34 was
 * under way when the field was added): it is read again from the returns and the plan of every round the state keeps, by the same extraction that records
 * it now, so that a compile under way is judged by the rule of one begun now. What cannot be read stays as recorded and is compared by its command alone.
 */
async function rejectionsWithCalls(c: CaseState): Promise<PriorDeviceRejection[]> {
  const recorded = c.prior_rejections ?? [];
  if (recorded.every((r) => r.sent_through)) return recorded;
  const caseIds = new Set([c.autoid, c.plan.item, c.recompose.item].filter(Boolean)), again: PriorDeviceRejection[] = [];
  for (const [at, p] of (c.prior ?? []).entries()) {
    const ran = (await deviceRows(p.returns).catch(() => null))?.get(c.autoid), plan = await readJson(join(p.plans, `${c.plan.index}.json`)).catch(() => null);
    if (ran && plan) again.push(...extractPriorDeviceRejections({ returnsIndex: ran.index, caseIds, priorPlanRaw: plan, round: at + 1 }));
  }
  return recorded.map((r) => {
    if (r.sent_through) return r;
    const calls = new Map<string, CallTarget>();
    for (const same of again) if (same.source === r.source && same.normalized_command === r.normalized_command) for (const call of same.sent_through ?? []) calls.set(`${call.object}\u0000${call.method}`, call);
    return calls.size ? { ...r, sent_through: [...calls.values()] } : r;
  });
}
/** The levels the locked command tree of the plan run gives a command; none where the run keeps no tree or does not know the command. */
async function treeLevels(planDir: string, command: string): Promise<string[]> {
  try {
    const tree = await downloadedTree(planDir, await readJson(join(planDir, 'run.json')));
    return tree ? commandLevels(tree, command) : [];
  } catch { return []; }
}

async function writeEnded(state: PipelineState, c: CaseState, g: Gates, finished: boolean): Promise<Action | null> {
  delete c.writer_input;
  const plans = join('cases', c.k, 'plan'), plan = join(plans, `${c.plan.index}.json`), audits = join('cases', c.k, 'audit');
  // A plan sent back to its writer is a new plan: whatever Jev's silence had counted for the old one is gone. The writer reads `forWriter` (English), the person who is told why the case stopped reads `reason` (Chinese).
  const again = async (reason: string, forWriter = reason) => { jevAnswered(c); return c.attempts.write >= state.max_attempts ? (stop(c, `脚本编写 ${c.attempts.write} 次仍未通过：${reason}`), null) : dispatchWrite(state, c, g, `Previous attempt failed: ${forWriter}`); };
  if (!existsSync(plan)) return finished ? again(`没有写出 ${plan}`, `Did not write ${plan}`) : null;
  // Remove stray sibling *.json scratch files before directory-scanning gates (cmd-verify-plumb.ts --plans).
  await pruneStrayPlanFiles(plans, `${c.plan.index}.json`);
  const checked = await g.run('case-compile', 'check-plan.ts', ['--file', plan, '--run', state.plan_dir]);
  if (onlyMissingSession(checked) && await incompatibleScope(state, c)) {
    stop(c, `重组记录要求的分区和身份没有对应的受管会话，保留本次计划。\n${words(checked)}`);
    return null;
  }
  if (checked.code !== 0) return again(`计划自检没有通过：${words(checked)}`, `Local plan check failed: ${words(checked)}`);
  // Decision 227: a plan its writer declared skipped is not handed to the merge, where it refused the merge of every case. The case stops with
  // the writer's reason, is written once more, and is left out of the next plan run if it stops again; the other cases go on.
  const declared = await readJson(plan).catch(() => null);
  if (isRecord(declared) && declared.handling === 'skipped') { stop(c, `编写模型声明跳过：${String(declared.reason ?? '')}`); return null; }
  // Decision 218: a failure the kept analysis attributes to the device is confirmed on the device, so the command it refused may be sent again;
  // any other cause leaves the refused command for the writer to change.
  if (c.prior_rejections?.length && c.prior?.at(-1)?.attribution !== 'target_side') {
    const rawPlan = await readJson(plan).catch(() => null);
    const lowered = rawPlan && isPlanIr(rawPlan) ? await resolvePlanWithRunDir(rawPlan, state.plan_dir).catch(() => null) : null;
    const hit = findRepeatedDeviceRejection(lowered && lowered.ok ? lowered.value : rawPlan, await rejectionsWithCalls(c));
    if (hit) { const levels = await treeLevels(state.plan_dir, hit.normalized_command); return again(repeatedRejectionReason(hit, levels), repeatedRejectionNote(hit, levels)); }
  }
  if (state.judge === 'model') {
    const treeOnly = await g.run('case-compile', 'cmd-verify-plumb.ts', ['--plans', plans, '--run', state.plan_dir, '--tree-only']);
    if (treeOnly.code !== 0) return again(`命令验证没有通过：${gateText(treeOnly)}`, `Command verification failed: ${gateText(treeOnly)}`);
    noteOnce(c, MODEL_JUDGE_NOTE);
    // Each note is written once for a plan version, however often a later gate sends the case through this check again.
    const unsettled = unsettledCommands(treeOnly);
    if (unsettled) noteOnce(c, `命令验证：第 ${c.attempts.write} 版计划有 ${unsettled} 步命令树检查没有得出结论，这次不经 Plumb，这些步骤没有判断，状态未知；下一步由用户对照同构建的手册和命令树复核`);
    const bare = noCommandChecked(treeOnly);
    if (bare) noteOnce(c, `命令验证：第 ${c.attempts.write} 版计划没有检查任何命令（${bare.skipped ? '计划标为跳过' : '计划里没有一步下发设备命令'}），命令树检查一步也没有做，这次不经 Plumb，状态未知；下一步由用户确认这条用例本来就不下发设备命令`);
    await mkdir(audits, { recursive: true });
    const briefed = await g.run('case-compile', 'fidelity-brief.ts', ['--run', state.plan_dir, '--plans', plans, '--out', audits]);
    if (briefed.code !== 0) return again(`场景保真简报没有生成：${words(briefed)}`, `Failed to generate scenario fidelity brief: ${words(briefed)}`);
    return auditApplied(state, c, g, false);
  }
  if (state.judge === 'jev') {
    await mkdir(audits, { recursive: true });
    // Said before the first request of the case is made, whatever comes of the gates: from here on the text of the case is on its way to TypeSafe.
    noteOnce(c, JEV_JUDGE_NOTE);
    const stopWith = (head: string, kind?: CaseState['stop_kind']) => (what: string, run: ToolRun): null => { stop(c, `${head}${what}：${gateText(run)}`, kind); return null; };
    const stopKey = stopWith(JEV_KEY_STOP, 'judge_refused'), stopLocalKey = stopWith(JEV_KEY_LOCAL_STOP, 'judge_refused'), logStopped = stopWith(JEV_LOG_STOP);
    const stopped = (what: string, run: ToolRun): null => (keyUnusable(run) ? stopLocalKey(what, run) : stopKey(what, run));
    // One count for the whole pass of the two gates: the command check answering does not start it over when the audit is then left unanswered,
    // since the next pass asks the commands again. Any other end of a pass (a refusal, a stop, a plan sent back, both answers) does.
    const unanswered = (what: string, run: ToolRun): null => {
      const times = c.jev_unanswered = (c.jev_unanswered ?? 0) + 1;
      if (times >= JEV_UNANSWERED_LIMIT) { delete c.jev_not_before; stop(c, jevSilence(times, run)); return null; }
      // Not asked again before the spacing has passed, counted from the moment this ask came back: retryWaiting leaves the case alone till then.
      const until = c.jev_not_before = (g.now ?? Date.now)() + JEV_ASK_SPACING_MS;
      return wait(c, `${what}暂时做不了：${gateText(run).slice(0, 1200)}（Jev 连续第 ${times} 次没有答复；${localSecond(until)} 之前不再问；满 ${JEV_UNANSWERED_LIMIT} 次这条用例停下）`);
    };
    const checked = await jevGate(g, 'cmd-verify-plumb.ts', ['--plans', plans, '--run', state.plan_dir, '--audit-out', join(audits, 'jev-commands.jsonl')]);
    // A request log that cannot be written is neither an outage of Jev nor a fault of the plan: the case stops, its plan as it is.
    if (logFailed(checked)) { jevAnswered(c); return logStopped('命令验证', checked); }
    if (unavailable(checked)) return unanswered('命令验证', checked);
    if (keyRefused(checked)) { jevAnswered(c); return stopped('命令验证', checked); }
    const withoutJev = commandsWithoutJev(checked);
    if (withoutJev) noteOnce(c, `命令验证：第 ${c.attempts.write} 版计划有 ${withoutJev.count} 步 Jev 没有给出答复（${withoutJev.reason}），这些步骤只有命令树检查的结论，没有 Jev 的判断`);
    if (checked.code !== 0) return again(`命令验证没有通过：${gateText(checked)}`, `Command verification failed: ${gateText(checked)}`);
    const advised = unsettledCommands(checked) - (withoutJev?.undecided ?? 0);
    if (advised > 0) noteOnce(c, `命令验证：第 ${c.attempts.write} 版计划有 ${advised} 步命令由 Jev 判断，一律只作参考，报告里每一步标需人工复核并带 Jev 给的概率；命令树检查未通过的已经挡住`);
    const audited = await jevGate(g, 'fidelity-plumb.ts', ['--run', state.plan_dir, '--plans', plans, '--briefs', audits]);
    if (logFailed(audited)) { jevAnswered(c); return logStopped('场景保真审计', audited); }
    if (unavailable(audited)) return unanswered('场景保真审计', audited);
    jevAnswered(c);
    if (keyRefused(audited)) return stopped('场景保真审计', audited);
    const auditWithoutJev = stepsWithoutJev(audited);
    if (auditWithoutJev) noteOnce(c, `场景保真：第 ${c.attempts.write} 版计划的步骤 ${auditWithoutJev.steps} 没有 Jev 的答复（${auditWithoutJev.reason}）；Jev 对它们没有给出判断，这条用例整个交独立盲审给出结论`);
    const overBudget = overJevBudget(audited);
    if (overBudget) noteOnce(c, `场景保真：第 ${c.attempts.write} 版计划的题面约 ${overBudget.largest} 个估算 token，超过给 Jev 的题面预算（${JEV_STATE_BUDGET_EST_TOKENS}），没有问 Jev；这条用例整个交独立盲审给出结论`);
    if (audited.code !== 0) {
      if ((await pendingBriefs(audits)).length) return auditDue(c);
      if (invalidGateParams(audited)) return again(`场景保真审计做不了：${gateText(audited)}`, `Scenario fidelity audit failed: ${gateText(audited)}`);
      stop(c, `场景保真审计没有做完（Jev）：${gateText(audited)}`); return null;
    }
    return auditApplied(state, c, g, false);
  }
  const verified = await plumbGate(g, 'cmd-verify-plumb.ts', ['--plans', plans, '--run', state.plan_dir, '--base-url', g.plumb, '--key-stdin']);
  if (unavailable(verified)) return wait(c, `命令验证暂时做不了：${gateText(verified)}`);
  if (callRefused(verified)) return plumbRefused(c, '命令验证', verified);
  if (verified.code !== 0) return again(`命令验证没有通过：${gateText(verified)}`, `Command verification failed: ${gateText(verified)}`);
  await mkdir(audits, { recursive: true });
  const audited = await plumbGate(g, 'fidelity-plumb.ts', ['--run', state.plan_dir, '--plans', plans, '--briefs', audits, '--base-url', g.plumb, '--key-stdin']);
  if (unavailable(audited)) return wait(c, `场景保真审计暂时做不了：${gateText(audited)}`);
  if (callRefused(audited)) return plumbRefused(c, '场景保真审计', audited);
  if (audited.code !== 0) {
    if ((await pendingBriefs(audits)).length) return auditDue(c);
    if (invalidGateParams(audited)) return again(`场景保真审计做不了：${gateText(audited)}`, `Scenario fidelity audit failed: ${gateText(audited)}`);
    stop(c, `场景保真审计没有做完（Plumb）：${gateText(audited)}`); return null;
  }
  return auditApplied(state, c, g, false);
}

async function pendingBriefs(audits: string): Promise<string[]> {
  const names = await readdir(audits).catch(() => [] as string[]);
  return names.filter((n) => n.endsWith('.brief.json') && !names.includes(n.replace(/\.brief\.json$/, '.verdict.json'))).sort();
}

/** The case is due a blind audit. It waits for a place (decision 264): fill hands the audit out when no case waits for a recomposition or for a writer. */
function auditDue(c: CaseState): null { c.stage = 'auditing'; c.audit_waits = true; delete c.pending; return null; }
const auditWaits = (c: CaseState) => c.stage === 'auditing' && c.audit_waits === true;

async function dispatchAudit(c: CaseState, g: Pick<Gates, 'run'>): Promise<Action> {
  const audits = join('cases', c.k, 'audit'), brief = (await pendingBriefs(audits))[0]!;
  c.stage = 'auditing'; c.audits = (c.audits ?? 0) + 1; delete c.pending; delete c.audit_waits;
  const task = join('tasks', 'audit', `${c.k}-${c.attempts.write}-${c.audits}.md`);
  const made = await g.run('case-compile', 'task-brief.ts', ['--role', 'fidelity', '--case', `${c.plan.index}.json`, '--brief', join(audits, brief), '--out', join(audits, brief.replace(/\.brief\.json$/, '.verdict.json')), '--task-file', task, ...(c.decision ? ['--note', c.decision] : [])]);
  if (made.code !== 0) throw new Error(`生成保真盲审任务失败（${c.autoid}）：${words(made)}`);
  return (c.action = taskFor(c, 'audit', AUDITOR, made.stdout.trim()));
}

async function reviewZoneVerdicts(audits: string): Promise<string[]> {
  const out: string[] = [];
  for (const name of (await readdir(audits).catch(() => [] as string[])).filter((n) => n.endsWith('.verdict.json')).sort()) {
    let value: unknown;
    try { value = JSON.parse(await readFile(join(audits, name), 'utf8')); } catch { continue; }
    const failing = (isRecord(value) && Array.isArray(value.steps) ? value.steps.filter(isRecord) : []).filter((row) => row.verdict !== 'preserved');
    if (failing.length && failing.every((row) => isRecord(row.model_judgment) && isRecord(row.model_judgment.gate) && row.model_judgment.gate.action === 'review')) out.push(name);
  }
  return out;
}

export function auditRefusal(applied: ToolRun): string {
  try {
    const value = JSON.parse(applied.stdout.slice(applied.stdout.indexOf('{'), applied.stdout.lastIndexOf('}') + 1));
    if (!isRecord(value) || value.ready !== false) return '';
    const attention = Array.isArray(value.attention) ? value.attention.filter(isRecord) : [];
    return attention.map((row) => String(row.message ?? '')).filter(Boolean).join('；') || '检查结果没有并入';
  } catch { return ''; }
}

export function auditRefusalForModel(applied: ToolRun): string {
  try {
    const value = JSON.parse(applied.stdout.slice(applied.stdout.indexOf('{'), applied.stdout.lastIndexOf('}') + 1));
    if (!isRecord(value) || value.ready !== false) return '';
    const attention = Array.isArray(value.attention) ? value.attention.filter(isRecord) : [];
    const fromAttention = attention.map((row) => (typeof row.model_message === 'string' ? row.model_message.trim() : '')).filter(Boolean);
    if (fromAttention.length) return fromAttention.join('; ');
    const rows = Array.isArray(value.rows) ? value.rows.filter(isRecord) : [];
    const fromRows = rows.flatMap((row) => {
      const n = String(row.n ?? '');
      const rationale = String(row.rationale ?? '');
      if (row.verdict === 'changed') return [`Step ${n} marked changed by fidelity auditor: review cited evidence, preserve test case constraints, revise the plan, or stop with verified obstacle. Auditor rationale: ${rationale}`];
      if (row.verdict === 'unrealized') return [`Step ${n} has no implementing plan step: add plan steps implementing it or stop with verified obstacle. Auditor rationale: ${rationale}`];
      if (row.verdict === 'preserved' && (!Array.isArray(row.step_indices) || row.step_indices.length === 0)) return [`Step ${n} marked preserved without step_indices; every preserved step requires step_indices.`];
      return [];
    });
    if (fromRows.length) return fromRows.join('; ');
    return attention.map((row) => String(row.message ?? '')).filter(Boolean).join('; ') || 'Fidelity verdict was not merged';
  } catch { return ''; }
}

async function auditApplied(state: PipelineState, c: CaseState, g: Pick<Gates, 'run'> & Partial<Gates>, afterAudit: boolean): Promise<Action | null> {
  const plans = join('cases', c.k, 'plan'), plan = join(plans, `${c.plan.index}.json`), audits = join('cases', c.k, 'audit');
  const again = async (userReason: string, modelReason: string = userReason) => c.attempts.write >= state.max_attempts ? (stop(c, `脚本编写 ${c.attempts.write} 次仍未通过：${userReason}`), null) : dispatchWrite(state, c, g, `Previous attempt failed: ${modelReason}`);
  if ((await pendingBriefs(audits)).length) {
    if (!afterAudit) return auditDue(c);
    if ((c.audits ?? 0) >= state.max_attempts) { stop(c, `保真盲审 ${c.audits} 次都没有写出判断`); return null; }
    return auditDue(c);
  }
  const applied = await g.run('case-compile', 'fidelity-apply.ts', ['--run', state.plan_dir, '--plans', plans, '--briefs', audits]);
  if (applied.code !== 0) return again(`场景保真审计没有通过：${words(applied)}`, `Scenario fidelity audit failed: ${words(applied)}`);
  const refused = auditRefusal(applied);
  if (refused) {
    const unsure = await reviewZoneVerdicts(audits);
    if (unsure.length && (c.audits ?? 0) < state.max_attempts) {
      const kept = (name: string) => join(audits, name.replace(/\.verdict\.json$/, reviewSuffix(state)));
      for (const name of unsure) await rename(join(audits, name), kept(name));
      (c.review ??= []).push(reviewNote(state, c, kept(unsure[0]!)));
      return auditDue(c);
    }
    // Decision 218: a plan that changed what the original case demands goes back to its writer; the flow does not stop to ask a person.
    return again(
      `场景保真审计没有通过：${refused}。落实预置条件状态句的每条预置条件命令都要带 precondition_source（手册逐字引文）并挂在那条测试步骤上，保真检查才按有来源的预置条件豁免`,
      `Scenario fidelity audit failed: ${auditRefusalForModel(applied)}. Every prerequisite command realizing a precondition state clause requires precondition_source (verbatim manual quote) linked to that test step to qualify for sourced-precondition exemption`,
    );
  }
  const kept = join('cases', c.k, 'ready', `${c.plan.index}.json`);
  await mkdir(join('cases', c.k, 'ready'), { recursive: true });
  await copyFile(plan, kept);
  c.ready_sha256 = await sha256File(kept);
  c.stage = 'ready'; delete c.pending;
  return null;
}

async function retryWaiting(state: PipelineState, current: CaseState | null, g: Gates, actions: Action[]): Promise<void> {
  let tried = 0;
  for (const row of state.cases) {
    if (row === current || row.ended || row.deferred_record || !row.pending || tried >= 2 || !RUNNING.includes(row.stage)) continue;
    // A case Jev left unanswered is not asked before its time: an early pass neither asks nor counts, nor uses up one of this call's two tries.
    if (row.jev_not_before !== undefined && (g.now ?? Date.now)() < row.jev_not_before) continue;
    tried++;
    const action = await advanceGate(state, row, g, false);
    if (action) actions.push(action);
  }
}

// The places are given stage by stage (decision 264): while a case waits for its recomposition a free place goes to it, then to a case that waits for a
// writer, then to one whose blind audit is due. Until then a place a recomposition left went to that case's own writer, so the cases went through in groups of the width.
async function fill(state: PipelineState, g: Pick<Gates, 'run'> & Partial<Gates>, actions: Action[], failed?: (c: CaseState, error: unknown) => void): Promise<void> {
  if (state.host_reads && g.start && g.hub && g.token) await hostReadReference(state, g).catch(() => undefined);
  const running = () => state.cases.filter((c) => RUNNING.includes(c.stage) && !c.ended && !auditWaits(c)).length;
  for (const c of state.cases) {
    if (running() >= state.width) break;
    if (c.stage === 'queued') actions.push(await dispatchRecompose(state, c, g));
  }
  for (const c of state.cases) {
    if (running() >= state.width) break;
    if (c.stage !== 'accepted') continue;
    let action: Action | null = null;
    // A case whose writer task cannot be made stops with what the brief tool said, wherever the pipeline was about to send it: thrown on, the same words ended the whole call without a reason
    // and without saving the state, so every launch after it stopped at the same place (a real compile, 2026-12-14).
    try { action = await toWriter(state, c, g); } catch (error) { (failed ?? taskNotMade)(c, error); }
    if (action) actions.push(action);
  }
  for (const c of state.cases) {
    if (running() >= state.width) break;
    if (auditWaits(c)) actions.push(await dispatchAudit(c, g));
  }
}

const taskNotMade = (c: CaseState, error: unknown): void => stop(c, `编写任务没有生成：${error instanceof Error ? error.message : String(error)}`);

export function summary(state: PipelineState, actions: Action[], now: () => number = Date.now): Step {
  actions = actions.map(action => {
    const c = state.cases.find(row => row.action?.label === action.label);
    if (!c) return action;
    const stage = agentStageOf(c.stage);
    if (stage === null) return action;
    return { ...action, key: assignmentKey(assignmentOf(state, c, stage, 1, 'pipeline.json')), at: now() };
  });
  const running = state.cases.filter((c) => RUNNING.includes(c.stage) && !c.ended && !auditWaits(c)).map((c) => label(c.stage === 'recomposing' ? 'recompose' : c.stage === 'writing' ? 'write' : 'audit', c.k));
  const ready = state.cases.filter((c) => c.stage === 'ready').map((c) => c.k);
  const stopped = state.cases.filter((c) => c.stage === 'stopped').map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.stopped ?? '', ...(c.retried === state.plan_run ? { retried: true as const } : {}) }));
  const queued = state.cases.filter((c) => c.stage === 'queued' || c.stage === 'accepted' || auditWaits(c)).length;
  const excluded = state.cases.filter((c) => c.stage === 'excluded').map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.excluded ?? '' }));
  const allDone = !running.length && !queued && !actions.length && !state.cases.some(c => c.ended);
  // A case is handed its stages in order, so one that has not reached a stage will still be handed it
  const before = (...stages: Stage[]) => state.cases.filter((c) => stages.includes(c.stage)).length;
  const pending = { recompose: before('queued'), write: before('queued', 'recomposing', 'accepted'), audit: before('queued', 'recomposing', 'accepted', 'writing') + state.cases.filter(auditWaits).length };
  const waiting = state.cases.filter((c) => c.pending && c.stage !== 'stopped' && c.stage !== 'ready').map((c) => ({ label: c.stage === 'accepted' ? c.k : label(c.stage === 'recomposing' ? 'recompose' : c.stage === 'writing' ? 'write' : 'audit', c.k), reason: c.pending! }));
  const retried = stopped.filter((row) => row.retried).length;
  const message = [
    actions.length ? `待派 ${actions.length} 个子代理` : '',
    running.length ? `在跑 ${running.length} 个` : '',
    queued ? `排队 ${queued} 条` : '',
    `就绪 ${ready.length} 条`,
    stopped.length ? `停下 ${stopped.length} 条${retried ? `（${retried} 条已重试）` : ''}` : '',
    excluded.length ? `${excluded.length} 条不放进自动化用例 Excel` : '',
    waiting.length ? `等待 ${waiting.length} 条` : '',
  ].filter(Boolean).join('，');
  return { actions, running, ready, stopped, queued, all_done: allDone, message, pending, ...(waiting.length ? { waiting } : {}), ...(excluded.length ? { excluded } : {}) };
}

async function saveState(path: string, state: PipelineState) {
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  await rename(temporary, path);
}

const agentStageOf = (stage: Stage): AgentStage | null => stage === 'recomposing' ? 'recompose' : stage === 'writing' ? 'write' : stage === 'auditing' ? 'audit' : null;
const ANALYST = 'failure-attribution:failure-attributor';
function assignmentOf(state: PipelineState, c: CaseState, stage: AgentStage, slot: number, statePath: string): Assignment {
  const round = (c.prior?.length ?? 0) + 1;
  const attempt = stage === 'recompose' ? c.attempts.recompose : stage === 'write' ? c.attempts.write : stage === 'audit' ? (c.audits ?? 0) : round;
  return { plan_run: state.plan_run, case: c.k, scope: slot, stage, attempt, round, retried: stage === 'analysis' ? null : c.retried ?? null,
    label: stage === 'analysis' ? '失败分析 ' + c.k : label(stage, c.k), type: stage === 'analysis' ? ANALYST : c.action!.subagent_type, state: statePath };
}

function localStatePath(path: string): string {
  const name = normalize(path);
  if (isAbsolute(name) || name === '.' || name.split(/[\\/]/)[0] === '..') throw new CallFailure('invalid_parameters', '--state 收到 ' + path, '写工作目录里的状态文件相对路径');
  return name;
}

async function agentEnd(statePath: string, slot: number, value: unknown, now: () => number): Promise<unknown> {
  if (!isRecord(value) || typeof value.label !== 'string' || typeof value.key !== 'string' || typeof value.model !== 'string' ||
      (value.started !== null && (typeof value.started !== 'number' || !Number.isFinite(value.started))) || typeof value.rejected !== 'boolean' ||
      (value.limit_s !== null && (typeof value.limit_s !== 'number' || !Number.isFinite(value.limit_s) || value.limit_s <= 0))) {
    throw new CallFailure('invalid_parameters', '--result 没有给出完整的子代理结束状态', '写 label、key、model、started、limit_s 和 rejected 字段');
  }
  const path = localStatePath(statePath), state = await readJson(path) as PipelineState;
  const c = state.cases.find(c => c.k === String(value.label).split(' ')[1]);
  const stage = String(value.label).startsWith('失败分析 ') ? 'analysis' : c && agentStageOf(c.stage);
  if (!c || !stage || (stage !== 'analysis' && !c.action)) throw new CallFailure('invalid_parameters', '--result.label 收到 ' + value.label, '写本次流水线的子代理标签');
  const a = assignmentOf(state, c, stage, slot, path);
  if (a.label !== value.label || assignmentKey(a) !== value.key) throw new CallFailure('invalid_parameters', '--result.key 收到 ' + value.key, '写本次子代理的 key');
  let started = value.started as number | null;
  if (stage === 'analysis' && typeof value.task_file === 'string' && value.task_file.startsWith('tasks/analysis/') &&
      /^tasks\/analysis\/\d+-\d+-\d+\.md$/.test(value.task_file)) started = (await stat(value.task_file)).mtimeMs;
  if (started === null) throw new CallFailure('invalid_parameters', '--result.started 没有本次子代理的开始时间', '给出本次任务的时间或失败分析的任务文件');
  const elapsed_s = Math.max(0, (now() - started) / 1000), limit_s = value.limit_s as number | null;
  const ends = await loadEnds(), kind = kindOf(value.rejected, elapsed_s, limit_s);
  const row = recordEnd(ends, a, { kind, model: value.model, elapsed_s, limit_s, ...(typeof value.said === 'string' ? { said: value.said.slice(0, 200) } : {}) });
  await saveEnds(ends);
  if (stage !== 'analysis') { c.ended = true; await saveState(path, state); }
  return { n: row.ends.length, kind };
}

async function agentRound(statePath: string, event: string, token: string | undefined, value: unknown, returned: string | undefined, stopRequested: boolean, sleep: (ms: number) => Promise<void>): Promise<unknown> {
  const path = localStatePath(statePath), ends = await loadEnds();
  if (event === 'start') {
    const continuing = token !== undefined && !stopRequested;
    const hook = await readHook().catch(() => ({ user_seq: 0, told_returns: 0 }));
    if (!continuing && shouldBlockStart(ends, hook, stopRequested)) {
      const canUseToken = ends.returned === 'redispatch' && !await returnClaimed(ends.returns);
      const allowed = (canUseToken ? '填写上次工作流 next.args.redispatch 的值 ' + ends.returns + '，或' : '') + '在用户发来新消息后启动，或明确停止编译';
      throw new CallFailure('invalid_parameters', '--redispatch 未填写，流水线仍处于 ' + ends.returned, allowed);
    }
    if (continuing && (!/^[1-9][0-9]*$/.test(token) || !permitsRestart(ends, Number(token)))) {
      throw new CallFailure('invalid_parameters', '--redispatch 收到 ' + token, '允许 ' + (ends.returned === 'redispatch' ? ends.returns : '不写这个参数'));
    }
    if (continuing && !await claimReturn(Number(token))) throw new CallFailure('invalid_parameters', '--redispatch 收到 ' + token + '，已经启动过一次', '等待该工作流结束，或使用用户要求的新启动');
    const pause = continuing ? pauseOf(ends.waves) : 0;
    if (!continuing) ends.waves = 0;
    ends.returned = null;
    ends.stop = null;
    await saveEnds(ends);
    const paths = new Set([path, ...pending(ends).map(a => a.state)]);
    for (const name of paths) {
      const local = localStatePath(name);
      if (!existsSync(local)) continue;
      const state = await readJson(local) as PipelineState;
      if (!state.cases.some(c => c.ended)) continue;
      for (const c of state.cases) delete c.ended;
      await saveState(local, state);
    }
    if (pause) await sleep(pause * 1000);
    return { continuing, pause, assignments: ends.assignments, handbacks: ends.handbacks };
  }
  if (event === 'end') {
    if (!['redispatch', 'stopped', 'done', 'needs_decision'].includes(returned ?? '')) throw new CallFailure('invalid_parameters', '--returned 收到 ' + returned, '允许 redispatch、stopped、done、needs_decision');
    ends.returned = returned as Returned;
    if (returned !== 'stopped') ends.stop = null;
    await saveEnds(ends);
    return { returned };
  }
  if (event === 'analysis-refused') {
    if (!isRecord(value) || typeof value.label !== 'string' || typeof value.key !== 'string' || typeof value.reason !== 'string' ||
        typeof value.slot !== 'number' || !Number.isSafeInteger(value.slot) || value.slot < 1)
      throw new CallFailure('invalid_parameters', '--result 不是一次被拒绝的失败分析结论', '写 label、key、reason、slot 字段');
    const state = await readJson(path) as PipelineState;
    const c = state.cases.find(c => c.k === String(value.label).split(' ')[1]);
    const a = c ? assignmentOf(state, c, 'analysis', value.slot, path) : null;
    if (!a || a.label !== value.label || assignmentKey(a) !== value.key)
      throw new CallFailure('invalid_parameters', '--result.key 收到 ' + value.key, '写本次失败分析子代理的 key');
    const assignment = recordAnalysisRefusal(ends, a, value.reason);
    await saveEnds(ends);
    return { assignment, handbacks: ends.handbacks };
  }
  if (event !== 'settle') throw new CallFailure('invalid_parameters', '--event 收到 ' + event, '允许 start、settle、analysis-refused、end');
  if (!isRecord(value) || !Array.isArray(value.handbacks) || !Array.isArray(value.stages) || typeof value.progress !== 'number' || !Number.isSafeInteger(value.progress) || value.progress < 0) throw new CallFailure('invalid_parameters', '--result 收到的不是子代理结束状态', '写 handbacks 和 stages 数组');
  for (const row of value.handbacks) {
    if (!isRecord(row) || typeof row.key !== 'string' || typeof row.type !== 'string') throw new CallFailure('invalid_parameters', '--result.handbacks 不是有效的子代理结果', '写 key 和 type');
    handBack(ends, row.key, row.type);
  }
  const state = await readJson(path) as PipelineState;
  const stages = value.stages as unknown[];
  const candidates = pending(ends).filter(a => a.state === path && stages.includes(a.stage));
  const rows = candidates.filter(a => a.plan_run === state.plan_run && state.cases.some(c => c.k === a.case &&
    (a.stage === 'analysis' ? a.round === (c.prior?.length ?? 0) + 1 : !!c.ended && agentStageOf(c.stage) === a.stage && assignmentKey(assignmentOf(state, c, a.stage, a.scope, path)) === assignmentKey(a))));
  for (const obsolete of candidates.filter(a => !rows.includes(a))) obsolete.open = false;
  if (rows.length === 0) {
    if (value.handbacks.length) ends.waves = 0;
    await saveEnds(ends);
    return { status: 'continue', assignments: ends.assignments, handbacks: ends.handbacks };
  }
  const structural = structuralEnd(ends, rows);
  const empty = recordWave(ends, value.progress);
  const kind = structural ? 'structural' : empty ? 'no_progress' : null;
  if (kind) {
    const ended = endedRows(rows);
    ends.returned = 'stopped';
    ends.stop = { kind, user_seq: (await readHook().catch(() => ({ user_seq: 0 }))).user_seq };
    await saveEnds(ends);
    return { status: 'stopped', kind, ended, reason: reasonFor(kind, ends, ended, structural) };
  }
  let changed = false;
  for (const row of rows.filter(giveUp)) {
    row.given_up = true;
    row.open = false;
    if (row.stage === 'write') {
      const c = state.cases.find(c => c.k === row.case)!;
      stop(c, durationStop(row)); changed = true;
    }
  }
  if (changed) await saveState(path, state);
  const remaining = rows.filter(row => row.open);
  if (!remaining.length) {
    await saveEnds(ends);
    return { status: 'continue', assignments: ends.assignments, handbacks: ends.handbacks, changed };
  }
  ends.returned = 'redispatch'; ends.returns += 1;
  ends.return_user_seq = (await readHook().catch(() => ({ user_seq: 0 }))).user_seq;
  const ended = endedRows(remaining);
  await saveEnds(ends);
  return { status: 'redispatch', token: ends.returns, ended, say: sayFor(ended) };
}

function advanceGate(state: PipelineState, c: CaseState, g: Gates, finished: boolean): Promise<Action | null> {
  if (c.stage === 'recomposing') return recomposeEnded(state, c, g, finished);
  if (c.stage === 'writing') return writeEnded(state, c, g, finished);
  return auditApplied(state, c, g, true);
}

/**
 * A finished subagent's label. With defer a recomposer that ended is only checked and its bytes kept: the workflow gives the labels of the recomposers that ended
 * together, all but the last with defer, and the last label without it hands the records of every batch in once (and what the others kept with it).
 */
export async function next(state: PipelineState, finished: string, g: Gates, defer = false): Promise<Step> {
  const match = /^(重组|编写|审计) (\d+)$/.exec(finished.trim());
  if (!match) throw new ExitFailure('invalid_parameters', `--finished 写派发时的标签，形如“重组 03”“编写 03”或“审计 03”（看到 ${finished.slice(0, 40)}）`, '传入正确标签后重试', { exitCode: SYSEXITS.EX_USAGE });
  const c = state.cases.find((row) => row.k === match[2]);
  const expected: Stage = match[1] === '重组' ? 'recomposing' : match[1] === '编写' ? 'writing' : 'auditing';
  if (!c || c.ended || c.stage !== expected || c.deferred_record) throw new CallFailure('invalid_parameters', `标签 ${finished} 对不上：${c ? `这一条现在是 ${c.stage}${c.deferred_record ? '，它的重组记录已经收下' : ''}` : '没有这一条'}`, '检查状态文件里的阶段和序号后重试');
  if (defer && expected !== 'recomposing') throw new CallFailure('invalid_parameters', `--defer yes 收到 --finished ${finished}，只适用于重组标签`, '写重组标签（如“重组 03”），或不写 --defer');
  const actions: Action[] = [];
  const grouped = defer || state.cases.some((row) => row.deferred_record);
  const action = grouped && expected === 'recomposing' ? await recomposeEnded(state, c, g, true, true) : await advanceGate(state, c, g, true);
  if (action) actions.push(action);
  if (defer) return summary(state, actions, g.now);
  if (grouped) await flushRecomposed(state, g, actions);
  await retryWaiting(state, c, g, actions);
  for (const answer of await latestAnswers(state)) await promoteAccepted(state, answer);
  await fill(state, g, actions);
  return summary(state, actions, g.now);
}

const labelOf = (c: CaseState) => label(c.stage === 'recomposing' ? 'recompose' : c.stage === 'writing' ? 'write' : 'audit', c.k);

export async function resume(state: PipelineState, g: Gates, reassign?: string): Promise<Step> {
  // A plain status read can overlap active writers. Only the workflow knows which assignments it will relaunch.
  const writers = state.cases.filter((c) => c.stage === 'writing' && !c.pending && !c.ended);
  const selected = reassign === 'all' ? writers.map((c) => c.k) : reassign?.split(',') ?? [];
  if (new Set(selected).size !== selected.length || selected.some((k) => !/^\d+$/.test(k) || !writers.some((c) => c.k === k)))
    throw new CallFailure('invalid_parameters', `resume --case 收到 ${JSON.stringify(reassign)}`, `只允许 all 或本次重派的编写序号（${writers.map((c) => c.k).join('、') || '无'}），多个序号用逗号分隔，不能重复`);
  const fresh: Action[] = [];
  // An explicit retry of a writer only needs the existing assignments and their local files.
  if (reassign === undefined || reassign === 'all') {
    // A launch that ended between `next --defer yes` and the hand-in finds the kept bytes here and hands in only those.
    await flushRecomposed(state, g, fresh);
    await retryWaiting(state, null, g, fresh);
    for (const answer of await latestAnswers(state)) await promoteAccepted(state, answer);
    await fill(state, g, fresh);
  }
  const running = state.cases.filter((c) => RUNNING.includes(c.stage) && !c.pending && !c.ended && !auditWaits(c));
  const lost = running.filter((c) => c.action?.label !== labelOf(c));
  if (lost.length) throw new CallFailure('invalid_parameters', `这份状态没有记下 ${lost.map(labelOf).join('、')} 派出的任务：不能接着派，从 init 重新开始`, '用 pipeline.ts init 重新建状态文件后重试');
  const step = summary(state, running.map((c) => c.action!), g.now);
  for (const c of running) {
    if (!selected.includes(c.k) || fresh.includes(c.action!)) continue;
    const draft = await keepDraft(state, c);
    if (draft) (step.drafts ??= {})[c.action!.label] = draft;
  }
  return step;
}

export async function retry(state: PipelineState, which: string, decision: string, g: Pick<Gates, 'run'> & Partial<Gates>): Promise<Step> {
  const key = which.trim(), c = state.cases.find((row) => row.k === key || row.autoid === key || row.plan.item === key);
  if (!c) throw new ExitFailure('invalid_parameters', `--case 写状态文件里的序号、autoid 或 Hub 答复里的 item（看到 ${which.slice(0, 40)}）`, '传入状态文件里的条目编号后重试', { exitCode: SYSEXITS.EX_USAGE });
  if (c.stage === 'excluded') throw new CallFailure('invalid_parameters', `${c.k} 不在交付用的自动化用例 Excel 里（${c.excluded ?? '没有通过测试执行'}），不再重写；它照实进报告`, '继续后续步骤');
  if (c.stage !== 'stopped' && c.stage !== 'ready') throw new CallFailure('invalid_parameters', `${c.k} 现在是 ${c.stage}，子代理还在做；只有停下的和已就绪的条目能 retry`, '等待当前步骤结束后再试');
  if (c.stage === 'stopped' && c.retried === state.plan_run && !judgeRefusedStop(c)) throw new CallFailure('invalid_parameters', `${c.k} 在这次脚本编写运行里 retry 过一次又停下，不再 retry`, '等待其余条目结束后由 reopen 排除这一条');
  if (!decision.trim()) throw new ExitFailure('invalid_parameters', '--note 写对这一条的决定或 Hub 退回它的原话', '补充 --note 内容后重试', { exitCode: SYSEXITS.EX_USAGE });
  // A state written before decision 218 may hold a case that waited for a person's ruling. Nobody rules any more: it is retried as any stopped
  // case, and its writer is told what the audit found instead of being promised a ruling.
  const stored = c as CaseState & { conflict?: unknown; user_ruling?: unknown }, waitedForRuling = stored.conflict !== undefined;
  delete stored.conflict; delete stored.user_ruling;
  if (c.stage === 'ready') {
    c.decision = decision.trim().slice(0, NOTE_CHARS); c.stage = 'accepted'; c.attempts.write = 0; delete c.ready_sha256; delete c.pending;
    const again: Action[] = [];
    await fill(state, g, again);
    return summary(state, again);
  }
  const atAudit = (c.stopped ?? '').startsWith('场景保真审计没有做完') && existsSync(join('cases', c.k, 'plan', `${c.plan.index}.json`));
  // A case that Jev's refused key, Jev's silence, a request log that could not be written or a call Plumb refused stopped has a plan that is not at fault: it goes back to its gates, which the next resume
  // runs again (with the new key, or when Jev answers), and its count of unanswered asks starts over.
  const kept = existsSync(join('cases', c.k, 'plan', `${c.plan.index}.json`));
  const atKey = state.judge === 'jev' && judgeRefusedStop(c) && kept, atSilence = (c.stopped ?? '').startsWith(JEV_SILENCE_STOP) && kept, atLog = (c.stopped ?? '').startsWith(JEV_LOG_STOP) && kept, atPlumb = state.judge === undefined && judgeRefusedStop(c) && kept;
  const scopeMismatch = c.record_accepted ? await incompatibleScope(state, c) : undefined;
  if (!atKey && !atPlumb) c.decision = decision.trim().slice(0, NOTE_CHARS);
  c.carry = scopeMismatch ? formatUnmatchedClaim(scopeMismatch) : waitedForRuling ? 'Previous plan altered a test case requirement and failed scenario fidelity audit; rewrite to match the test case without altering author conditions.' : c.stopped; delete c.stopped; delete c.stop_kind; c.regated = false; c.retried = state.plan_run; jevAnswered(c);
  if (atKey || atSilence || atLog || atPlumb) { delete c.carry; c.stage = 'writing'; c.pending = atPlumb ? 'Plumb 再试一次：命令验证和场景保真审计重做，计划没有改' : atKey ? 'Jev 再试一次：命令验证和场景保真审计重做，计划没有改' : atLog ? 'Jev 的请求记录已能写：命令验证和场景保真审计重做，计划没有改' : 'Jev 再问一次：命令验证和场景保真审计重做，计划没有改'; return summary(state, []); }
  const actions: Action[] = [];
  if (atAudit) {
    const action = await auditApplied(state, c, g, false);
    if (action) actions.push(action);
    await fill(state, g, actions);
    return summary(state, actions);
  }
  if (scopeMismatch) {
    c.stage = 'queued'; c.record_accepted = false; c.attempts.recompose = 0; c.attempts.write = 0; delete c.ready_sha256;
    await rm(join(state.records_dir, `${c.recompose.index}.json`), { force: true });
    await rm(join(acceptedDir(state), `${c.recompose.index}.json`), { force: true });
    if (handInBatch(c) > 1) await rm(submitDir(state, c), { recursive: true, force: true });
    await rm(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`), { force: true });
    await rm(join(state.plan_dir, 'records', `${runIndex(c)}.json`), { force: true });
    await rm(join('cases', c.k, 'plan', `${c.plan.index}.json`), { force: true });
  } else if (c.attempts.write === 0 && !c.record_accepted) { c.stage = 'queued'; c.attempts.recompose = 0; } else { c.stage = 'accepted'; c.attempts.write = 0; }
  await fill(state, g, actions);
  return summary(state, actions);
}

export interface Reworked extends Step { round: number; carried: string[]; reworked: string[]; gave_up: Array<{ label: string; reason: string }> }

/** The rows of the device round a returns directory belongs to, by case: those of the directory given and of the other batches of the same round beside it. */
async function deviceRows(returnsDir: string): Promise<NonNullable<Awaited<ReturnType<typeof rowsOfRound>>>> {
  let index: unknown;
  try { index = JSON.parse(await readFile(join(returnsDir, 'index.json'), 'utf8')); } catch { throw new CallFailure('not_found', `--returns ${returnsDir} 里没有 index.json；写 download-returns.ts 存回传的那个目录`, '传入有效回传目录后重试'); }
  const jobs = isRecord(index) && Array.isArray(index.jobs) ? index.jobs.filter(isRecord) : [];
  const ran = ranJob(jobs);
  if (!ran) {
    const last = jobs.at(-1);
    const why = last && Array.isArray(last.missing_facts) ? last.missing_facts.filter(isRecord).map((f) => String(f.fact ?? '')).filter(Boolean).join('；') : '';
    throw new CallFailure('invalid_parameters', `${returnsDir} 里没有一轮测试执行的结果：这次测试执行没有发到设备${why ? `（${why.slice(0, 400)}）` : ''}，不算一轮测试执行，也不返工`, '按 missing_facts 处理后再重新提交或重开');
  }
  return (await rowsOfRound(returnsDir))!;
}

type Carried = Map<string, { autoid?: string; file?: string; sha256?: string; fidelity?: string }>;

function recordedAutoid(open: Record<string, unknown>): string | undefined {
  if (open.autoid === undefined) return undefined;
  if (typeof open.autoid !== 'string' || !open.autoid.trim()) throw new CallFailure('invalid_parameters', '--open 里的 autoid 不能为空；--open 写 open-compile.ts 写的文件，不手改', '重新运行 open-compile.ts 生成创建运行记录');
  return open.autoid.trim();
}

function stepFailure(what: string, run: ToolRun): CallFailure {
  const code = (run.code >= 64 ? run.code : SYSEXITS.EX_DATAERR) as SysExitCode;
  return new ExitFailure(code === SYSEXITS.EX_UNAVAILABLE ? 'temporarily_unavailable' : code === SYSEXITS.EX_NOPERM || code === SYSEXITS.EX_CONFIG ? 'permission_denied' : code === SYSEXITS.EX_TEMPFAIL ? 'occupied' : 'invalid_parameters', `${what}：${words(run) || '没有输出'}`, '按错误信息处理后重试', { exitCode: code });
}

async function newPlanRun(state: PipelineState, open: Record<string, unknown>, base: string, exclude: string[], what: string, g: Gates, anew?: { exclude: string[]; booking?: string; bookingAcquired?: boolean }, previousPlan?: string): Promise<{ target: string; planDir: string; openFile: string; booking?: string }> {
  const planDir = join(base, 'plan-run'), openFile = join(base, 'open-compile.json'), scopeFile = join(base, 'compile-scope.json');
  const autoid = recordedAutoid(open);
  // anew (renew): the cases the open record leaves out were left out by the flow under the pack before; only the launch's own stay out.
  const scope = recordedScope(open), left = [...new Set([...(anew ? anew.exclude : recordedExclude(open)), ...exclude])];
  if (autoid && (scope || left.length)) throw new CallFailure('invalid_parameters', '--open 里的 autoid 与 scope/exclude 互斥；--open 写 open-compile.ts 写的文件，不手改', '重新生成单一模式创建运行记录');
  if (scope) { await mkdir(base, { recursive: true }); await writeFile(scopeFile, JSON.stringify(scope, null, 2) + '\n'); }
  const anotherBooking = anew?.booking !== undefined && anew.booking !== open.booking;
  const names = anotherBooking ? (typeof open.version === 'string' && open.version ? ['--version', open.version] : []) : recordedNames(open);
  const opened = await g.run('case-compile', 'open-compile.ts', ['--hub', g.hub, ...(state.judge === 'model' || state.judge === 'jev' ? ['--judge', state.judge] : ['--plumb', g.plumb]), '--subject', subjectOf(open), '--product', String(open.product), '--build', String(open.build), ...(anew?.booking !== undefined ? ['--booking', anew.booking, ...(anew.bookingAcquired ? ['--booking-acquired', 'yes'] : [])] : ['--booking', String(open.booking), ...(typeof open.install_run === 'string' ? ['--install-run', open.install_run] : []), ...recordedBooking(open), ...(anew ? ['--booking-fallback', 'yes'] : [])]), ...names, ...(autoid ? ['--autoid', autoid] : [...(scope ? ['--scope', scopeFile] : []), ...(left.length ? ['--exclude', left.join(',')] : [])]), '--recompose-run', String(open.recompose_run), '--recompose-record', String(open.recompose_record), ...(previousPlan === undefined ? [] : ['--previous-plan', previousPlan]), '--out', openFile], standardInput(state, g));
  if (opened.code !== 0 || !existsSync(openFile)) throw stepFailure(`${what}没有开成`, opened);
  const newOpen = (await readJson(openFile)) as Record<string, unknown>;
  const target = String(newOpen.plan_run ?? '');
  const booking = typeof newOpen.booking === 'string' && newOpen.booking ? newOpen.booking : undefined;
  if (!target || target === state.plan_run) throw new CallFailure('invalid_parameters', `open-compile.ts 没有给出新的脚本编写运行（看到 ${target || '空'}）`, '检查创建运行记录后重试');
  const history = join(dirname(state.plan_history?.[0]?.dir ?? state.plan_dir), HISTORY_DIRECTORY);
  const got = await g.run('case-compile', 'download-run.ts', ['--hub', g.hub, '--run', target, '--out', planDir, '--history-reuse', history], `${g.token}\n`);
  if (got.code !== 0 || !existsSync(join(planDir, 'run.json'))) throw stepFailure(`${what} ${target} 没有下载下来`, got);
  // The batches keep the runs they have of their own (their numbers do not change: functions/project.ts), and the new run sees
  // their cases as not handed in: what each batch's plan run holds of them is taken into the new run directory.
  // A batch whose recomposition run is open and whose plan run is not goes along as it is: its plan run is opened on the new run.
  const opening = readOpeningBatchRuns(openFileOf(state)), batches = readBatchRuns(openFileOf(state));
  if (opening.size > 0) {
    await writeBatchRuns(openFile, opening);
    for (const [batch, runs] of batches) {
      const taken = await g.run('case-compile', 'refresh-late.ts', ['--hub', g.hub, '--run', target, '--dir', planDir, '--from', runs.late_run], `${g.token}\n`);
      if (taken.code !== 0) throw stepFailure(`${what} ${target} 取不到第 ${batch} 批重组后的用例`, taken);
    }
  }
  return { target, planDir, openFile, ...(booking ? { booking } : {}) };
}

async function carryPlans(state: PipelineState, base: string, planDir: string, which: string[], g: Pick<Gates, 'run'>, from: { source: string; plans: string; into: string } = { source: state.plan_dir, plans: join(base, 'source-plans'), into: join(base, 'carried') }): Promise<Carried> {
  const carry = await g.run('case-compile', 'carry-plans.ts', ['--source', from.source, '--target', planDir, '--plans', from.into, '--source-plans', from.plans, ...which]);
  if (carry.code !== 0) throw new CallFailure('invalid_parameters', `结转没有做成：${words(carry)}`, '修正结转条件后重试');
  const manifest = JSON.parse(carry.stdout.slice(carry.stdout.indexOf('{'))) as { carried?: Array<{ autoid?: string; file?: string; sha256?: string; fidelity?: string }> };
  return new Map((manifest.carried ?? []).map((row) => [String(row.autoid), row]));
}

async function switchRun(state: PipelineState, target: string, planDir: string, openFile: string): Promise<void> {
  (state.plan_history ??= []).push({ run: state.plan_run, dir: state.plan_dir });
  state.plan_run = target; state.plan_dir = planDir; state.open = openFile;
  const at = new Map((await itemFiles(planDir).catch((): Array<{ index: string; value: Record<string, unknown> }> => [])).map((row) => [String(row.value.id), row.index]));
  for (const c of state.cases) {
    const index = at.get(c.plan.item);
    if (index === undefined || index === c.plan.index) delete c.run_index; else c.run_index = index;
  }
}

function checkOpen(state: PipelineState, open: Record<string, unknown>): void {
  const recorded = open.judge === 'model' || open.judge === 'jev' ? open.judge : 'plumb', chosen = state.judge ?? 'plumb';
  if (recorded !== chosen) throw new CallFailure('invalid_parameters', `--open 记的判断方式是 ${recorded}，这次编译的状态文件里是 ${chosen}；--open 写这一轮用的 open-compile 文件，不手改`, '使用本次运行匹配的创建运行记录');
  if (open.plan_run !== state.plan_run) throw new CallFailure('invalid_parameters', `--open 写这一轮用的 open-compile 文件（它的脚本编写运行应是 ${state.plan_run}）；新的那个由本工具开`, '传入当前轮次的创建运行记录');
  for (const field of ['subject', 'product', 'build', 'booking', 'recompose_run', 'recompose_record']) if (typeof open[field] !== 'string' || !open[field]) throw new CallFailure('invalid_parameters', `--open 不是 open-compile.ts 写的文件（缺 ${field}）`, '使用 open-compile.ts 写出的创建运行记录');
  const autoid = recordedAutoid(open);
  const scope = recordedScope(open);
  const left = recordedExclude(open);
  if (autoid && (scope || left.length)) throw new CallFailure('invalid_parameters', '--open 里的 autoid 不能和 scope 或 exclude 一起写；--open 写 open-compile.ts 写的文件，不手改', '重新生成单条创建运行记录');
  recordedNames(open); recordedBooking(open);
}

// Carry the original scope and exclusions into the next round.
function recordedScope(open: Record<string, unknown>): { words: string; cases: string[] } | null {
  const scope = open.scope;
  if (scope === undefined) return null;
  if (!isRecord(scope) || typeof scope.words !== 'string' || !Array.isArray(scope.cases) || scope.cases.some((v) => typeof v !== 'string')) throw new CallFailure('invalid_parameters', '--open 里的 scope 不是 {"words":"…","cases":[…]} 的形状；--open 写 open-compile.ts 写的文件，不手改', '重新生成创建运行记录');
  return { words: scope.words, cases: scope.cases as string[] };
}
const RECORDED_NAMES = ['version', 'contract', 'inventory', 'profile'] as const;
function recordedNames(open: Record<string, unknown>): string[] {
  const options: string[] = [];
  for (const name of RECORDED_NAMES) {
    const value = open[name];
    if (name === 'version' && value === undefined) continue;
    if (name !== 'version' && (typeof value !== 'string' || !/^doc:doc:[a-z][a-z0-9-]{0,63}@[0-9a-f]{64}$/.test(value))) throw new CallFailure('invalid_parameters', `--open 里的 ${name} 缺少冻结的文档修订，请使用本次开编译记录`, '重新开编译记录后重试');
    if (typeof value !== 'string' || !value) throw new CallFailure('invalid_parameters', `--open 里的 ${name} 不是版本线的名字；--open 写 open-compile.ts 写的文件，不手改`, '使用创建运行记录原件');
    options.push(`--${name}`, value);
  }
  return options;
}
function recordedBooking(open: Record<string, unknown>): string[] {
  const acquired = open.booking_acquired;
  if (acquired === undefined) return [];
  if (acquired !== true) throw new CallFailure('invalid_parameters', '--open 里的 booking_acquired 不是 true；--open 写 open-compile.ts 写的文件，不手改', '使用 open-compile.ts 写出的创建运行记录');
  return ['--booking-acquired', 'yes'];
}
function recordedExclude(open: Record<string, unknown>): string[] {
  const left = open.exclude;
  if (left === undefined) return [];
  if (!Array.isArray(left) || left.some((v) => typeof v !== 'string')) throw new CallFailure('invalid_parameters', '--open 里的 exclude 不是 autoid 的列表；--open 写 open-compile.ts 写的文件，不手改', '使用 open-compile.ts 写出的创建运行记录');
  return left as string[];
}

async function takeCarried(state: PipelineState, cases: CaseState[], carriedBy: Carried, g: Gates, actions: Action[]): Promise<{ carried: string[]; regated: number }> {
  const carried: string[] = [], regate: CaseState[] = [];
  for (const c of cases) {
    const row = carriedBy.get(c.autoid);
    if (row?.file && row.sha256) {
      await copyFile(row.file, join('cases', c.k, 'plan', `${c.plan.index}.json`));
      if (row.fidelity === 'stripped') { regate.push(c); continue; }
      const kept = join('cases', c.k, 'ready', `${c.plan.index}.json`);
      await copyFile(row.file, kept);
      c.ready_sha256 = await sha256File(kept); carried.push(c.k);
    } else regate.push(c);
  }
  for (const c of regate) { c.stage = 'writing'; delete c.ready_sha256; const action = await writeEnded(state, c, g, true); if (action) actions.push(action); }
  return { carried, regated: regate.length };
}

const exclude = (c: CaseState, why: string) => { c.stage = 'excluded'; c.excluded = why; delete c.pending; };

async function stageCarriedRun(
  state: PipelineState, open: Record<string, unknown>, base: string, exclude: string[], label: string,
  members: CaseState[], carryArgs: string[], g: Gates, prepareExtra?: () => Promise<void>, previousPlan?: string,
): Promise<{ opened: { target: string; planDir: string; openFile: string }; carriedBy: Carried }> {
  await mkdir(base, { recursive: true });
  try {
    const opened = await newPlanRun(state, open, base, exclude, label, g, undefined, previousPlan);
    await mkdir(join(base, 'source-plans'), { recursive: true });
    for (const c of members) await copyFile(join('cases', c.k, 'ready', `${c.plan.index}.json`), join(base, 'source-plans', `${c.plan.index}.json`));
    if (prepareExtra) await prepareExtra();
    return { opened, carriedBy: await carryPlans(state, base, opened.planDir, carryArgs, g) };
  } catch (error) {
    await rm(base, { recursive: true, force: true });
    throw error;
  }
}

async function openVolume(state: PipelineState, open: Record<string, unknown>, inPlay: CaseState[], out: CaseState[], why: (c: CaseState) => string, g: Gates, done: (message: string) => Reworked, _unsettled = false): Promise<Reworked> {
  const members = inPlay.filter((c) => !out.includes(c));
  if (!members.length) { for (const c of out) exclude(c, why(c)); return done(`共有 ${state.cases.length} 条，全部未通过测试执行，没有可交付的自动化用例`); }
  // The directory is the first that is free, as a rework and a reopen take theirs: a compile that went on under a newer pack has the volumes of the pack before.
  const n = (state.volume?.n ?? 0) + 1;
  let at = n;
  while (existsSync(join(workRoot(state), `deliver-${at}`))) at++;
  const base = join(workRoot(state), `deliver-${at}`);
  const excluded = [...state.cases.filter((c) => c.stage === 'excluded'), ...out].map((c) => c.autoid);
  const { opened, carriedBy } = await stageCarriedRun(state, open, base, excluded, '交付用的测试执行的脚本编写运行', members, ['--exclude', excluded.join(',')], g);
  await switchRun(state, opened.target, opened.planDir, opened.openFile);
  state.volume = { n };
  for (const c of out) exclude(c, why(c));
  const actions: Action[] = [];
  const { carried, regated } = await takeCarried(state, members, carriedBy, g, actions);
  const step = summary(state, actions);
  const message = `第 ${n} 次交付用的测试执行：${out.length} 条不放进自动化用例 Excel（${out.map((c) => c.k).join('、')}），${carried.length} 条已原样结转到新开的脚本编写运行 ${opened.target}（${opened.openFile}）${regated ? `，${regated} 条重新过关口` : ''}。${step.message}`;
  return { ...step, message, round: n, carried, reworked: [], gave_up: out.filter((c) => c.gave_up).map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.gave_up! })) };
}

/**
 * The failed cases the device has confirmed what the specification says of (functions/unsupported.ts; the owner's answer of 2026-12-20, item 8): the mark is
 * read from the recomposition record the Hub accepted, kept as it judged it; the analysis is the note this round kept for the case; the device output is the
 * one of the case in the round's returns. A case without an accepted note of this round is not one of them and goes to the rework as any other.
 */
async function confirmedUnsupportedCases(state: PipelineState, failed: readonly CaseState[], ran: Awaited<ReturnType<typeof deviceRows>>, notesDir: string | undefined): Promise<CaseState[]> {
  const stopped: CaseState[] = [];
  if (!notesDir) return stopped;
  for (const c of failed) {
    const name = `${c.recompose.index}.json`;
    const record = await readJson(existsSync(join(acceptedDir(state), name)) ? join(acceptedDir(state), name) : join(state.records_dir, name)).catch(() => null);
    if (!markedUnsupported(record)) continue;
    const found = ran.get(c.autoid)!, round = (c.prior?.length ?? 0) + 1;
    let note: CaseNote | undefined;
    try {
      const read = readNotesForModel(JSON.parse(await readFile(join(notesDir, `${c.plan.index}.json`), 'utf8')), [c.autoid]);
      if (read.round === round && read.cases[c.autoid]?.round === round) note = read.cases[c.autoid];
    } catch { /* no accepted note of this round for the case */ }
    const deviceTexts = await deviceOutputs(found.dir, c.autoid);
    const syntaxRejected = recordedSessionSyntaxRejected(found.row, deviceTexts.length);
    if (confirmedUnsupported({ record, verdict: String(found.row.verdict), ran: !found.row.not_executed, note, deviceTexts, syntaxRejected })) stopped.push(c);
  }
  return stopped;
}

export async function rework(state: PipelineState, open: Record<string, unknown>, returnsDir: string, notesDir: string | undefined, g: Gates): Promise<Reworked> {
  const inPlay = state.cases.filter((c) => c.stage !== 'excluded');
  const unfinished = inPlay.filter((c) => c.stage !== 'ready');
  if (unfinished.length) throw new CallFailure('invalid_parameters', `还有 ${unfinished.length} 条不是就绪（${unfinished.map((c) => c.k).join('、')}）；返工在一轮测试执行回来之后做`, '等待所有条目完成后重试');
  if (state.volume?.result) throw new CallFailure('invalid_parameters', state.volume.result === 'passed' ? `交付用的自动化用例 Excel 已经整份测试执行正确，不再返工：共有 ${state.cases.length} 条（其中 ${state.cases.length - inPlay.length} 条不放进这份 Excel）` : `交付用的自动化用例 Excel ${state.volume.n} 次测试执行都没有整份正确，测试执行到此为止（共 ${state.cases.length} 条）`, '直接组装交付目录');
  checkOpen(state, open);
  const ran = await deviceRows(returnsDir);
  const rows = new Map([...ran].map(([autoid, found]) => [autoid, found.row]));
  const unsentBatches = await roundUnsentBatches(dirname(returnsDir));
  const unsentByCase = new Map<string, string>();
  if (unsentBatches.size && Array.isArray(open.batches)) {
    for (const batchRow of open.batches.filter(isRecord)) {
      const info = unsentBatches.get(Number(batchRow.batch));
      if (!info || !Array.isArray(batchRow.cases)) continue;
      for (const id of batchRow.cases) unsentByCase.set(String(id), info.reason);
    }
  }
  const unsentOut = inPlay.filter((c) => !rows.has(c.autoid) && unsentByCase.has(c.autoid));
  const reachedInPlay = inPlay.filter((c) => !unsentOut.includes(c));
  const unsentWhy = (c: CaseState) => `测试执行没有发到设备（${unsentByCase.get(c.autoid) ?? '环境条件未满足'}）`.slice(0, NOTE_CHARS);
  const blamed = culprits(rows.values());
  const failed: CaseState[] = [];
  for (const c of reachedInPlay) {
    const row = rows.get(c.autoid);
    if (!row) throw new CallFailure('invalid_parameters', `${returnsDir} 的这一轮测试执行里没有条目 ${c.autoid}；写这次合并运行的回传目录`, '检查回传目录与当前编译运行后重试');
    if (!state.volume && (!unjudged(row) || blamed.has(c.autoid))) c.device_rounds = (c.device_rounds ?? 0) + 1;
    c.device_passed = row.verdict === 'pass';
    if (failedRow(row, blamed)) failed.push(c);
  }
  {
    for (const c of failed) {
      const returnsIndex = ran.get(c.autoid)!.index;
      const pReady = join('cases', c.k, 'ready', `${c.plan.index}.json`), pPlan = join('cases', c.k, 'plan', `${c.plan.index}.json`);
      const rawPlan = await readJson(existsSync(pReady) ? pReady : pPlan).catch(() => null);
      const lowered = rawPlan && isPlanIr(rawPlan) ? await resolvePlanWithRunDir(rawPlan, state.plan_dir).catch(() => null) : null;
      const rejections = extractPriorDeviceRejections({ returnsIndex, caseIds: new Set([c.autoid, c.plan.item, c.recompose.item].filter(Boolean)), priorPlanRaw: lowered && lowered.ok ? lowered.value : rawPlan, round: c.device_rounds ?? 1 });
      for (const r of rejections) {
        const list = (c.prior_rejections ??= []);
        if (!list.some((x) => x.round === r.round && x.source === r.source && x.normalized_command === r.normalized_command)) list.push(r);
      }
    }
  }
  // A case the specification says is unsupported that the device has confirmed so is not given another round: it leaves the compile with its fact kept, as a conflict with the manual does.
  const unsupported = state.volume ? [] : await confirmedUnsupportedCases(state, failed, ran, notesDir);
  const reworkable = failed.filter((c) => !unsupported.includes(c));
  const round = Math.max(1, ...state.cases.map((c) => c.device_rounds ?? 0)) + 1;
  const verdictOf = (c: CaseState) => String(rows.get(c.autoid)!.verdict);
  const verdictLabel = (v: string) => (isVerdict(v) ? vocabLabel('verdict', v) : v);
  const gaveUp = reworkable.filter((c) => (c.device_rounds ?? 0) >= MAX_ROUNDS);
  for (const c of gaveUp) c.gave_up = `测试执行 ${c.device_rounds} 轮仍未通过（最后一轮判定：${verdictLabel(verdictOf(c))}）`;
  const done = (message: string): Reworked => ({ ...summary(state, []), message, round, carried: [], reworked: [], gave_up: gaveUp.map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.gave_up! })) });
  if (state.volume) {
    const notPassed = reachedInPlay.filter((c) => verdictOf(c) !== 'pass');
    const outAll = [...notPassed, ...unsentOut];
    if (!outAll.length) {
      state.volume.result = 'passed';
      return done(`交付用的自动化用例 Excel 整份测试执行正确：${inPlay.length} 条在同一次测试执行里逐条正确${state.cases.length - inPlay.length ? `（另有 ${state.cases.length - inPlay.length} 条不放进这份 Excel）` : ''}`);
    }
    if (state.volume.n >= MAX_VOLUMES) {
      state.volume.result = 'failed';
      return done(`第 ${state.volume.n} 次交付用的测试执行仍有 ${outAll.length} 条没有通过（${outAll.map((c) => c.k).join('、')}），测试执行到此为止：没有整份检查正确的交付用自动化用例 Excel`);
    }
    const out = failed.length ? [...failed, ...unsentOut] : outAll, verified = state.volume.n;
    return openVolume(state, open, inPlay, out, (c) => unsentByCase.has(c.autoid) ? unsentWhy(c) : `交付用的测试执行第 ${verified} 次${failed.length ? '没有通过' : '的报告不完整、没有得出结论'}（判定：${verdictLabel(verdictOf(c))}）`, g, done, !failed.length);
  }
  if (!failed.length) {
    const unsettled = reachedInPlay.filter((c) => verdictOf(c) !== 'pass');
    const out = [...unsettled, ...unsentOut];
    if (!out.length) return done(`这一轮测试执行 ${inPlay.length} 条全部通过${state.cases.length - inPlay.length ? `（另有 ${state.cases.length - inPlay.length} 条不放进自动化用例 Excel）` : ''}，没有要返工的`);
    return openVolume(state, open, inPlay, out, (c) => unsentByCase.has(c.autoid) ? unsentWhy(c) : `测试执行第 ${round - 1} 轮的报告不完整、没有得出结论（判定：${verdictLabel(verdictOf(c))}）`, g, done, true);
  }
  if (gaveUp.length) return openVolume(state, open, inPlay, [...failed, ...unsentOut], (c) => unsentByCase.has(c.autoid) ? unsentWhy(c) : unsupported.includes(c) ? CLOSING.unsupported : c.gave_up ?? `测试执行第 ${c.device_rounds} 轮没有通过（判定：${verdictLabel(verdictOf(c))}），同一轮已有条目用完 ${MAX_ROUNDS} 轮，不再开返工轮`, g, done);
  let at = round;
  while (existsSync(join(workRoot(state), `rework-${at}`))) at++;
  const failedForConflict = await Promise.all(reworkable.map(async (c) => {
    const batch = ran.get(c.autoid)!, mergeRun = typeof batch.index.run === 'string' ? batch.index.run : null;
    const judged = (mergeRun === null ? null : await judgedPlanRun(dirname(batch.dir), state.plan_run, mergeRun)) ?? state.plan_run;
    return { autoid: c.autoid, index: c.plan.index, round: (c.prior?.length ?? 0) + 1, planRun: judged, returns: batch.index };
  }));
  const pending = await reworkConflicts({
    hub: g.hub, token: g.token, planRun: state.plan_run, notesDir,
    failed: failedForConflict,
  });
  const conflicts = reworkable.filter((c) => pending.has(c.autoid));
  const rewrite = reworkable.filter((c) => !pending.has(c.autoid));
  const closedWhy = (c: CaseState) => unsentByCase.has(c.autoid) ? unsentWhy(c) : unsupported.includes(c) ? CLOSING.unsupported : CLOSING.author_conflict;
  if (!rewrite.length) return openVolume(state, open, inPlay, [...conflicts, ...unsupported, ...unsentOut], closedWhy, g, done);
  const remaining = reachedInPlay.filter((c) => !pending.has(c.autoid) && !unsupported.includes(c));
  const base = join(workRoot(state), `rework-${at}`), priorPlans = join(base, 'prior-plans'), ranIn = ran;
  const noticed = new Map<CaseState, string[]>();
  const nextExcluded = [...state.cases.filter((c) => c.stage === 'excluded'), ...unsentOut, ...conflicts, ...unsupported].map((c) => c.autoid);
  const carryArgs = [...(unsentOut.length || conflicts.length || unsupported.length ? ['--exclude', nextExcluded.join(',')] : []), '--rework', rewrite.map((c) => c.autoid).join(',')];
  const { opened, carriedBy } = await stageCarriedRun(state, open, base, nextExcluded, '新的脚本编写运行', remaining, carryArgs, g, async () => {
    await mkdir(priorPlans, { recursive: true });
    // The writer reads the plan that ran with its long names as the length placeholders they were made from: a name read from expanded text is copied by hand, and a hand-copied length goes wrong unnoticed. The other copies keep their bytes.
    for (const c of rewrite) {
      // The plan is stamped with the run it was judged in before it went to the devices, which is the run its job names: the plan run of the case's batch when the round
      // ran in batches, by the round's own merge record. The brief of the next round pairs the plan with the device returns by this run and refuses a pair that differs.
      const batch = ranIn.get(c.autoid)!, mergeRun = typeof batch.index.run === 'string' ? batch.index.run : null;
      const judged = (mergeRun === null ? null : await judgedPlanRun(dirname(batch.dir), state.plan_run, mergeRun)) ?? state.plan_run;
      await writeFile(join(priorPlans, `${c.plan.index}.json`), collapseJsonText(JSON.stringify({ ...((await readJson(join('cases', c.k, 'ready', `${c.plan.index}.json`))) as Record<string, unknown>), plan_run: judged }, null, 1) + '\n'));
      const ran = await g.run('case-compile', 'check-plan.ts', ['--file', join('cases', c.k, 'plan', `${c.plan.index}.json`), '--run', state.plan_dir]).catch(() => null);
      try { const said: unknown = JSON.parse(ran?.stdout.trim().split(/\r?\n/).pop() ?? 'null'); if (isRecord(said) && Array.isArray(said.advice)) noticed.set(c, said.advice.filter((line): line is string => typeof line === 'string').slice(0, 4)); } catch { }
    }
  });
  await switchRun(state, opened.target, opened.planDir, opened.openFile);
  for (const c of unsentOut) exclude(c, unsentWhy(c));
  for (const c of conflicts) exclude(c, CLOSING.author_conflict);
  for (const c of unsupported) exclude(c, CLOSING.unsupported);
  for (const c of rewrite) {
    const notes = notesDir && existsSync(join(notesDir, `${c.plan.index}.json`)) ? notesDir : undefined;
    const kept = notes ? await readJson(join(notes, `${c.plan.index}.json`)).catch(() => null) : null;
    const cause = isRecord(kept) && isRecord(kept.cases) && isRecord(kept.cases[c.autoid]) ? (kept.cases[c.autoid] as Record<string, unknown>).attribution : undefined;
    (c.prior ??= []).push({ plans: priorPlans, returns: ran.get(c.autoid)!.dir, ...(notes ? { notes } : {}), ...(isAttribution(cause) ? { attribution: cause } : {}) });
    c.stage = 'accepted'; c.attempts.write = 0; delete c.ready_sha256; delete c.pending;
    const facts = noticed.get(c) ?? [];
    c.carry = `Device test execution round ${c.device_rounds} did not pass (verdict: ${String(rows.get(c.autoid)!.verdict)}); see the task file for this round's plan, device returns, and failure analysis${facts.length ? `. Plan check observations: ${facts.join('; ')}` : ''}`.slice(0, NOTE_CHARS);
  }
  const actions: Action[] = [];
  const { carried } = await takeCarried(state, remaining.filter((c) => !rewrite.includes(c)), carriedBy, g, actions);
  await fill(state, g, actions, (c, error) => stop(c, `第 ${round} 轮的编写任务没有生成：${error instanceof Error ? error.message : String(error)}`));
  const step = summary(state, actions);
  const message = `第 ${round} 轮返工：新开脚本编写运行 ${opened.target}（${opened.openFile}），${carried.length} 条通过的已结转，${rewrite.length} 条没通过的带着上一轮计划和设备回传重新派编写${conflicts.length ? `，${conflicts.length} 条因测试用例与手册冲突移出返工（待作者或用户裁定）` : ''}${unsupported.length ? `，${unsupported.length} 条规格书写明不支持、设备输出与此一致，不再返工（待用户裁定）` : ''}。${step.message}`;
  return { ...step, message, round, carried, reworked: rewrite.map((c) => c.k), gave_up: [] };
}

async function refusedCases(state: PipelineState, path: string): Promise<Map<CaseState, string>> {
  let value: unknown;
  try { value = await readJson(path); } catch { throw new CallFailure('invalid_parameters', `--refused ${path} 读不出 JSON；写合并工具在它的输出目录里写的 refused.json`, '传入有效的 refused.json 后重试'); }
  if (!isRecord(value) || value.plan_run !== state.plan_run || !Array.isArray(value.cases)) throw new CallFailure('invalid_parameters', `--refused ${path} 不是这一轮合并写的（它的脚本编写运行应是 ${state.plan_run}）`, '传入与当前脚本编写运行匹配的 refused.json');
  const named = new Map<CaseState, string>();
  for (const row of value.cases.filter(isRecord)) {
    const c = state.cases.find((x) => x.plan.item === String(row.item));
    if (!c || c.stage !== 'ready') throw new CallFailure('invalid_parameters', `--refused 里的条目 ${String(row.item)}${c ? ` 现在是 ${c.stage}，不是就绪的` : ' 不在这次编译里'}`, '检查 refused.json 中的条目编号后重试');
    named.set(c, [named.get(c), String(row.words ?? '')].filter(Boolean).join('；'));
  }
  if (!named.size) throw new CallFailure('invalid_parameters', `--refused ${path} 里没有被拒的条目`, '传入包含被拒条目的 refused.json 后重试');
  return named;
}

export async function reopen(state: PipelineState, open: Record<string, unknown>, refusedFile: string | undefined, g: Gates): Promise<Step> {
  if (state.volume?.result) throw new CallFailure('invalid_parameters', `交付用的测试执行已经结束，不再重开`, '直接组装交付目录');
  checkOpen(state, open);
  const busy = state.cases.filter((c) => c.stage !== 'ready' && c.stage !== 'stopped' && c.stage !== 'excluded');
  if (busy.length) throw new CallFailure('invalid_parameters', `还有 ${busy.length} 条没走完流水线（${busy.map((c) => c.k).join('、')}）；等它们结束再新开`, '等待所有条目走完流水线后再试');
  const untried = state.cases.filter((c) => c.stage === 'stopped' && c.retried !== state.plan_run);
  if (untried.length) throw new CallFailure('invalid_parameters', `${untried.map((c) => c.k).join('、')} 停下后还没有 retry 过`, '对停下条目先执行 retry 再重试');
  const refused = refusedFile === undefined ? new Map<CaseState, string>() : await refusedCases(state, refusedFile);
  const out = state.cases.filter((c) => c.stage === 'stopped'), members = state.cases.filter((c) => c.stage === 'ready');
  const why = (c: CaseState) => `retry 后仍停下：${c.stopped ?? ''}`.slice(0, NOTE_CHARS);
  if (!members.length) {
    for (const c of out) exclude(c, why(c));
    return { ...summary(state, []), message: `retry 后又停下的 ${out.length} 条（${out.map((c) => c.k).join('、')}）不进这次编译，没有就绪的计划可以合并` };
  }
  let n = 1;
  while (existsSync(join(workRoot(state), `reopen-${n}`))) n++;
  const base = join(workRoot(state), `reopen-${n}`), excluded = [...state.cases.filter((c) => c.stage === 'excluded'), ...out].map((c) => c.autoid);
  const carryArgs = [...(excluded.length ? ['--exclude', excluded.join(',')] : []), ...(refused.size ? ['--rework', [...refused.keys()].map((c) => c.autoid).join(',')] : [])];
  // Reopening after a write or gate stopped replaces a possibly unsubmitted plan. Name its successor while the
  // booking still stands, so an ended compile does not keep its workflow pack active (M16, 2026-12-20).
  const { opened, carriedBy } = await stageCarriedRun(state, open, base, excluded, '新的脚本编写运行', members, carryArgs, g, undefined, state.plan_run);
  await switchRun(state, opened.target, opened.planDir, opened.openFile);
  for (const c of out) exclude(c, why(c));
  for (const [c, words] of refused) { c.decision = `Hub merge refusal: ${words}`.slice(0, NOTE_CHARS); c.stage = 'accepted'; c.attempts.write = 0; delete c.ready_sha256; delete c.pending; }
  const actions: Action[] = [];
  const { carried, regated } = await takeCarried(state, members.filter((c) => !refused.has(c)), carriedBy, g, actions);
  await fill(state, g, actions, (c, error) => stop(c, `重新创建运行后的编写任务没有生成：${error instanceof Error ? error.message : String(error)}`));
  const step = summary(state, actions);
  const message = `新开脚本编写运行 ${opened.target}（${opened.openFile}）：${carried.length} 条就绪的计划已原样结转${regated ? `，${regated} 条重新过关口` : ''}${refused.size ? `，${refused.size} 条带着 Hub 的原话重新派编写` : ''}${out.length ? `；retry 后又停下的 ${out.length} 条不进这次编译（${out.map((c) => c.k).join('、')}）` : ''}。${step.message}`;
  return { ...step, message };
}

/**
 * Goes on with the compile of this folder under the pack that is installed now (decision 261): what the folder holds is kept, and the Hub
 * judges it again. A plan run is opened anew on the recomposition the compile has, by the tools and the checks of the pack as it is now;
 * every plan that was ready is carried into it from the plan run it was written in, as it is, and is judged at the merge like any other.
 * A case the flow had stopped or left out under the pack before is taken in again: with its ready plan where it has one, else to be
 * written (a fix of the pack reaches it). A case a writer was at work on is written again. Nothing is set aside and nothing is deleted.
 */
export async function renew(state: PipelineState, open: Record<string, unknown>, launch: { booking?: string; bookingAcquired?: boolean }, g: Gates): Promise<Step> {
  checkOpen(state, open);
  const ready = (c: CaseState): string => join('cases', c.k, 'ready', `${c.plan.index}.json`);
  const back: CaseState[] = [];
  for (const c of state.cases) {
    if (c.stage === 'stopped' || c.stage === 'excluded') {
      // its verdict was the earlier pack's: the reason and the retry mark go with it, and it has its tries again
      delete c.stopped; delete c.stop_kind; delete c.excluded; delete c.retried; delete c.decision; delete c.regated;
      c.stage = existsSync(ready(c)) ? 'ready' : c.record_accepted ? 'accepted' : 'queued';
      c.attempts = { recompose: c.record_accepted ? c.attempts.recompose : 0, write: 0 };
      back.push(c);
    } else if (c.stage === 'writing' || c.stage === 'auditing') { c.stage = 'accepted'; c.attempts.write = 0; }
    else if (c.stage === 'recomposing') { c.stage = 'queued'; c.attempts.recompose = 0; }
    if (c.stage !== 'ready') { delete c.ready_sha256; delete c.action; }
    delete c.pending;
    jevAnswered(c);
    // What the devices said was said of the workbooks of the runs before: under the new run every case is verified again, with its rounds.
    delete c.device_rounds; delete c.device_passed; delete c.gave_up;
  }
  delete state.volume;
  // Left out by whoever launched the compile, not by the flow: the cases the open record leaves out that the pipeline never had.
  const had = new Set(state.cases.map((c) => c.autoid)), leftOut = recordedExclude(open).filter((autoid) => !had.has(autoid));
  const members = state.cases.filter((c) => c.stage === 'ready');
  // The plan run a ready plan was written in: the newest of the compile's plan runs that has the case. Its record of the case is what the
  // carry compares with the new run's.
  const dirs = [state.plan_dir, ...(state.plan_history ?? []).map((row) => row.dir).reverse()], held = new Map<string, Set<string>>();
  for (const dir of dirs) if (!held.has(dir)) held.set(dir, new Set((await itemFiles(dir).catch((err: NodeJS.ErrnoException): Array<{ index: string; value: Record<string, unknown> }> => { if (err.code === 'ENOENT') return []; throw err; })).map((row) => String(row.value.id))));
  const bySource = new Map<string, CaseState[]>();
  for (const c of members) {
    const dir = dirs.find((one) => held.get(one)!.has(c.plan.item)) ?? state.plan_dir;
    bySource.set(dir, [...(bySource.get(dir) ?? []), c]);
  }
  let n = 1;
  while (existsSync(join(workRoot(state), `renew-${n}`))) n++;
  const base = join(workRoot(state), `renew-${n}`);
  await mkdir(base, { recursive: true });
  let opened: { target: string; planDir: string; openFile: string; booking?: string };
  const carriedBy: Carried = new Map();
  try {
    opened = await newPlanRun(state, open, base, [], '新的脚本编写运行', g, { exclude: leftOut, ...launch });
    for (const [index, [source, cases]] of [...bySource].entries()) {
      const plans = join(base, `source-plans-${index + 1}`), into = join(base, `carried-${index + 1}`);
      await mkdir(plans, { recursive: true });
      for (const c of cases) await copyFile(ready(c), join(plans, `${c.plan.index}.json`));
      for (const [autoid, row] of await carryPlans(state, base, opened.planDir, [], g, { source, plans, into })) carriedBy.set(autoid, row);
    }
  } catch (error) {
    await rm(base, { recursive: true, force: true });
    throw error;
  }
  await switchRun(state, opened.target, opened.planDir, opened.openFile);
  state.renewed = state.plan_history!.length;
  // the lines read from the devices for the writers are read under the booking the compile is on now
  if (opened.booking !== undefined && state.device_reads) state.device_reads.booking = opened.booking;
  const actions: Action[] = [];
  const { carried, regated } = await takeCarried(state, members, carriedBy, g, actions);
  await fill(state, g, actions, (c, error) => stop(c, `重新创建运行后的编写任务没有生成：${error instanceof Error ? error.message : String(error)}`));
  const step = summary(state, actions), again = state.cases.filter((c) => c.stage !== 'ready' && c.stage !== 'stopped' && c.stage !== 'excluded').length;
  const message = `工作流包有了新版本：新开脚本编写运行 ${opened.target}（${opened.openFile}），${carried.length} 条写好的计划原样结转、由 Hub 重新检查${regated ? `，${regated} 条重新过关口` : ''}${back.length ? `；此前停下或没有放进编译的 ${back.length} 条重新放进来` : ''}${again ? `；${again} 条要编写` : ''}。${step.message}`;
  return { ...step, message };
}

export async function collect(state: PipelineState, out: string): Promise<{ copied: number; stopped: Array<{ autoid: string; reason: string }>; not_done: string[]; reviewed?: Array<{ autoid: string; notes: string[] }>; excluded?: Array<{ autoid: string; reason: string }> }> {
  const notDone = state.cases.filter((c) => c.stage !== 'ready' && c.stage !== 'stopped' && c.stage !== 'excluded').map((c) => c.k);
  if (notDone.length) throw new CallFailure('invalid_parameters', `还有 ${notDone.length} 条没走完流水线（${notDone.join('、')}）；等它们结束再收拢`, '等待所有条目走完流水线后重试');
  await mkdir(out, { recursive: true });
  let copied = 0;
  for (const c of state.cases.filter((row) => row.stage === 'ready')) {
    const kept = join('cases', c.k, 'ready', `${c.plan.index}.json`), from = existsSync(kept) ? kept : join('cases', c.k, 'plan', `${c.plan.index}.json`);
    if (c.ready_sha256 && (await sha256File(from)) !== c.ready_sha256) throw new CallFailure('invalid_parameters', `${c.k} 就绪时留下的计划 ${from} 被改过（摘要对不上）`, `用 pipeline.ts retry --case ${c.k} 重新过关口`);
    await copyFile(from, join(out, `${c.plan.index}.json`), 1 ); copied++;
  }
  const reviewed = state.cases.filter((c) => c.stage !== 'excluded' && c.review?.length).map((c) => ({ autoid: c.autoid, notes: c.review! }));
  const excluded = state.cases.filter((c) => c.stage === 'excluded').map((c) => ({ autoid: c.autoid, reason: c.excluded ?? '' }));
  return { copied, stopped: state.cases.filter((c) => c.stage === 'stopped').map((c) => ({ autoid: c.autoid, reason: c.stopped ?? '' })), not_done: [], ...(reviewed.length ? { reviewed } : {}), ...(excluded.length ? { excluded } : {}) };
}

/**
 * Sets the compile of this work folder aside: its open record, its state with the checkpoint, its two downloaded runs and the directories of its pipeline and of its rounds move
 * into the next previous-compile-<n>. Nothing is deleted and nothing the compile did not write is moved, so the folder holds what it held before the compile was opened, and the
 * deliveries made in it; the next launch opens a compile as in a folder that never held one.
 */
export async function setAside(input: { state: string; open: string; recomposeDir: string; planDir: string }): Promise<{ schema: 'compile-set-aside@1'; into: string | null; moved: string[] }> {
  const state = await readJson(input.state).catch(() => null);
  const records = isRecord(state) && typeof state.records_dir === 'string' && state.records_dir ? state.records_dir : 'records';
  const rounds = (await readdir('.')).filter((name) => ROUND_PREFIXES.some((prefix) => name.startsWith(prefix) && /^[1-9][0-9]*(-b[1-9][0-9]*)?$/.test(name.slice(prefix.length))));
  // What a compile of several batches keeps for the batches that have runs of their own: their register beside the open record, and the records handed in to each.
  const beside = dirname(records), submitted = `${basename(records)}-submit-b`;
  const batchSubmits = (await readdir(beside).catch(() => [] as string[])).filter((name) => name.startsWith(submitted) && /^[1-9][0-9]*$/.test(name.slice(submitted.length))).map((name) => join(beside, name));
  // A compile cut into scopes keeps every scope after the first in compile-scopes/. Its first delivery and final directory must
  // move with that index to preserve its relative references. Deliveries from other launches stay where they were made.
  const schedule = existsSync(SCOPES) ? await readSchedule(input.open) : null;
  const firstDelivery = schedule?.scopes[0]?.delivery;
  const named = [ENDS_FILE, HOOK_FILE, CLAIMS_DIR, ...(schedule !== null ? [SCOPES, FINAL_DELIVERY, ...(typeof firstDelivery === 'string' ? [firstDelivery] : [])] : []), input.open, batchRunsPath(input.open), input.state, join(dirname(input.state), CHECKPOINT_FILE), input.recomposeDir, input.planDir, records, `${records}-submit`, ...batchSubmits, `${records}-accepted`, ...COMPILE_DIRECTORIES, ...rounds].map((name) => normalize(name).replace(/\/+$/, ''));
  const outside = named.find((name) => isAbsolute(name) || name === '.' || name.split(/[\\/]/)[0] === '..');
  if (outside !== undefined) throw new CallFailure('invalid_parameters', `${outside} 不在工作目录里`, '--state、--open、--recompose-run 和 --plan-run 写工作目录里的相对路径');
  const present = [...new Set(named)].filter((name) => existsSync(name));
  if (!present.length) return { schema: 'compile-set-aside@1', into: null, moved: [] };
  let n = 1;
  while (existsSync(`${SET_ASIDE_PREFIX}${n}`)) n++;
  const into = `${SET_ASIDE_PREFIX}${n}`;
  for (const name of present) { await mkdir(dirname(join(into, name)), { recursive: true }); await rename(name, join(into, name)); }
  return { schema: 'compile-set-aside@1', into, moved: present };
}

/** The slots that hold the documents of the bed: a compile keeps the revisions it was opened with, so these are not asked about. */
const KEPT_REVISIONS = new Set(['contract', 'inventory', 'profile']);
export interface CompileInputs { schema: 'compile-inputs@1'; changed: Array<{ run: string; what: string }>; unknown: Array<{ run: string; what: string; reason?: string }> }
/**
 * Which runs a launch asks the Hub about, and what of each counts. A compile's own runs are the recomposition run and the plan run its state is at: all that
 * they sealed counts. A compile cut into scopes passes the runs of the scope that is next the same way, and asks about those of its first scope when that is
 * delivered: the mind map and the specification the later scopes follow, and the build on the devices. For those everything but the workflow pack counts, since
 * a pack published since is the business of the scope that is at work (decision 261). The plan run of every delivered scope is read for access alone: the
 * final step reads them all.
 */
export function inputRuns(input: { open: unknown; state: unknown; index?: Schedule }): { asked: Array<{ run: string; pack: boolean }>; delivered: string[] } {
  const { open, state, index } = input, asked = new Map<string, boolean>();
  const add = (run: unknown, pack: boolean): void => { if (typeof run === 'string' && RUN_ID.test(run)) asked.set(run, pack || asked.get(run) === true); };
  // Once every scope is recorded even the last one is no longer active. Renewing just that plan would orphan its new run.
  add(isRecord(open) ? open.recompose_run : null, !index?.complete);
  add(isRecord(state) ? state.plan_run : isRecord(open) ? open.plan_run : null, !index?.complete);
  const delivered: string[] = [];
  if (index !== undefined) {
    const first = index.scopes[0]!;
    if (first.delivery !== undefined) { add(first.recompose_run, false); add(first.plan_run, false); }
    for (const row of index.scopes) if (typeof row.delivery === 'string' && row.plan_run !== undefined && !delivered.includes(row.plan_run)) delivered.push(row.plan_run);
  }
  return { asked: [...asked].map(([run, pack]) => ({ run, pack })), delivered };
}
/**
 * Whether the runs of this folder's compile would seal the same inputs if they were opened now (decision 232). The Hub answers for each run
 * (/run-export/<run>/inputs); what counts for a compile is decided here: its workflow pack, its knowledge (one that is being read again has
 * changed originals), and every source but the bed's documents. What the Hub cannot tell, or a Hub that has no such answer, is unknown, not changed.
 * `openPath` and `statePath` are those of the work folder (scope 1); a compile cut into scopes answers for the scope that is next (inputRuns), and when
 * nothing has changed reads every delivered scope's plan run once more, so that a run the final step could not read is found now and not at the end.
 */
export async function compileInputs(input: { statePath: string; openPath: string; hub: string; token: string }, retry?: RetryControl): Promise<CompileInputs> {
  const root = await readJson(input.openPath).catch(() => null);
  const index = isRecord(root) && isRecord(root.selection) ? await readSchedule(input.openPath) : null;
  if (index !== null) await scopeSummary(index);
  const here = index === null ? { open: input.openPath, state: input.statePath } : scopePaths(index, { open: input.openPath, state: input.statePath, planDir: '', recomposeDir: '' });
  const open = await readJson(here.open).catch(() => null), state = await readJson(here.state).catch(() => null);
  const { asked, delivered } = inputRuns({ open, state, ...(index === null ? {} : { index }) });
  const origin = parseHubOrigin(input.hub), out: CompileInputs = { schema: 'compile-inputs@1', changed: [], unknown: [] };
  for (const { run, pack } of asked) {
    let answer: unknown;
    try { answer = JSON.parse(new TextDecoder('utf-8').decode(await getRetrying(`${origin}/run-export/${encodeURIComponent(run)}/inputs`, input.token, retry))); }
    catch (error) { out.unknown.push({ run, what: 'hub', reason: (error instanceof Error ? error.message : String(error)).split('\n')[0]!.slice(0, 200) }); continue; }
    if (!isRecord(answer) || answer.schema !== 'run-inputs@1' || answer.run !== run) { out.unknown.push({ run, what: 'hub', reason: 'Hub 的答复不是这个运行的 run-inputs@1' }); continue; }
    const tell = (what: string, row: unknown): void => {
      if (!isRecord(row)) return;
      if (row.changed === true || row.pending === true) out.changed.push({ run, what });
      else if (row.changed !== false) out.unknown.push({ run, what, ...(typeof row.reason === 'string' ? { reason: row.reason.slice(0, 200) } : {}) });
    };
    if (pack) tell('pack', answer.pack);
    tell('knowledge', answer.knowledge); tell('devices', answer.devices);
    for (const source of Array.isArray(answer.sources) ? answer.sources : []) if (isRecord(source) && typeof source.slot === 'string' && !KEPT_REVISIONS.has(source.slot)) tell(`source:${source.slot}`, source);
  }
  // Whatever of this fails is the Hub's own error, said as it is: the compile cannot be assembled without these runs.
  if (!out.changed.length) for (const run of delivered) await getRetrying(`${origin}/run-export/${encodeURIComponent(run)}/run`, input.token, retry);
  return out;
}

/** A refusal of the failure analysis' conclusion: the analysing model reads it in English, so it carries its own text beside the registered category. */
class NoteValidationError extends ExitFailure {
  readonly english: string;
  constructor(fact: string, nextAction: string, exitCode: SysExitCode = SYSEXITS.EX_DATAERR) {
    super('invalid_parameters', fact, nextAction, { exitCode });
    this.english = `Invalid parameters: ${fact}${nextAction ? ` Next: ${nextAction}` : ''}`;
  }
}

export async function recordNote(input: { dir: string; autoid: string; index: string; round: number; result: unknown; returns?: string }): Promise<{ file: string; note: CaseNote }> {
  if (!/^[0-9]{1,4}$/.test(input.index)) throw new NoteValidationError(`Invalid --index "${String(input.index).slice(0, 40)}": expected a 1-4 digit plan index.`, 'Pass the plan index from pipeline state (e.g. 00).', SYSEXITS.EX_USAGE);
  if (!Number.isInteger(input.round) || input.round < 1) throw new NoteValidationError(`Invalid --round "${String(input.round)}": expected an integer >= 1.`, 'Pass the 1-based test execution round.', SYSEXITS.EX_USAGE);
  if (!isRecord(input.result)) throw new NoteValidationError('Conclusion must be a JSON object.', 'Return judged, remedy, and optional cause, evidence, attribution, defect_candidate, author_conflict.');
  // Decision 263. The conclusion names its evidence (lines of an excerpt of the task file, or of a device output file of the case) and the program
  // takes the text from the material packet of this analysis, so what is kept is the device's own words. Two fields are not part of the note:
  // the commands the next writing round should be given, and what was read besides the task file; they are kept beside the packet.
  const { commands_to_check: commandsToCheck, read_beyond_packet: readBeyond, ...given } = input.result;
  if (isRecord(given.evidence)) {
    const packet: unknown = await readFile(join(dirname(input.dir), 'analysis', `${input.index}.packet.json`), 'utf8').then((text) => JSON.parse(text)).catch(() => null);
    const got = evidenceOf(packet, given.evidence, NOTE_MAX);
    if ('problem' in got) throw new NoteValidationError(got.problem, got.next);
    given.evidence = got.text;
  }
  let note: CaseNote;
  try { note = readNotesForModel({ cases: { [input.autoid]: { ...given, round: input.round } } }, [input.autoid]).cases[input.autoid]!; } catch (error) { throw error instanceof AttributionCallError ? new NoteValidationError(error.fact, error.next_action) : error; }
  if (input.returns !== undefined) {
    const problems = evidenceProblems({ cases: { [input.autoid]: note } }, { [input.autoid]: await deviceOutputs(input.returns, input.autoid) }, { audience: 'model' });
    if (problems.length) throw new NoteValidationError(problems.join('; '), 'Hand back, as evidence, one contiguous passage copied from the log.txt or one device session of the latest test execution of this case.');
  }
  await mkdir(input.dir, { recursive: true });
  if (Array.isArray(commandsToCheck) || Array.isArray(readBeyond)) {
    const hints = join(dirname(input.dir), 'analysis', `${input.index}.hints.json`);
    await mkdir(dirname(hints), { recursive: true });
    await writeFile(hints, JSON.stringify({ commands_to_check: Array.isArray(commandsToCheck) ? commandsToCheck.filter((c) => typeof c === 'string') : [], read_beyond_packet: Array.isArray(readBeyond) ? readBeyond.filter((f) => typeof f === 'string') : [] }, null, 1) + '\n', { mode: 0o600 });
  }
  const file = join(input.dir, `${input.index}.json`);
  await writeFile(file, JSON.stringify({ round: input.round, cases: { [input.autoid]: note } }, null, 2) + '\n', { mode: 0o600 });
  return { file, note };
}

const STOP_STEP_NAMES: Record<string, string> = {
  open_compile: '创建运行',
  download_and_init: '下载运行与初始化',
  load_position: '检查编译位置',
  write_cases: '用例重组与脚本编写',
  retry_stopped: '重试停下条目',
  reopen_stopped: '重开脚本编写运行',
  reopen_refused: '合并被拒后重新创建运行',
  renew: '工作流包更新后续跑编译',
  merge_step: '分段合并与提交',
  wait_returns: '等待设备测试执行',
  residue_check: '核查设备残留',
  handle_unsent: '处理未下发测试执行作业',
  analyze_and_rework: '失败分析与返工',
  deliver: '组装交付目录',
};

export interface ActiveRemoteJob { run: string; job: string; items: string[] }
type BookingJson = { run: string; state: Settled['state']; asked?: boolean; reason?: string };
const bookingFacts = (settled: Settled): BookingJson => ({ run: settled.run, state: settled.state, ...('asked' in settled ? { asked: settled.asked } : {}), ...('reason' in settled && settled.reason ? { reason: settled.reason } : {}) });
const bookingsJson = (outcomes: readonly SettledBooking[]): Array<BookingJson & { role: BookingRole }> => outcomes.map(({ role, settled }) => ({ role, ...bookingFacts(settled) }));
export interface StopCompileResult {
  schema: 'compile-stop@1';
  stopped: true;
  stopped_by_user: true;
  stopped_at_step: string;
  active_remote_jobs: ActiveRemoteJob[];
  active_remote_jobs_unknown?: true;
  /** True when every booking the stop settled is released now, by the stop or before it. */
  environment_released: boolean;
  /** The booking of this launch (the one it was given when that is another than the compile's own), or the compile's, or none. */
  booking: BookingJson | null;
  /** Every booking the stop settled: the one the compile ran on first, then the one the launch was given when it is another. */
  bookings: Array<BookingJson & { role: BookingRole }>;
  message: string;
}
/** How a launch that ends without a delivery closes: the compile opened and found nothing to deliver, or it never opened at all. */
export type SettleEnd = 'nothing_delivered' | 'not_opened';
export interface SettleCompileResult {
  schema: 'compile-settle@1';
  end: SettleEnd;
  active_remote_jobs: ActiveRemoteJob[];
  active_remote_jobs_unknown?: true;
  environment_released: boolean;
  booking: BookingJson | null;
  bookings: Array<BookingJson & { role: BookingRole }>;
  /** What the user reads about the bookings, one sentence each, without run numbers. */
  lines: string[];
  message: string;
}
interface Closing { origin: string; state: PipelineState | null; openRecord: unknown; existingCp: unknown }
interface ClosingInput { statePath: string; hub: string; openPath?: string; runs?: string[]; keepBooking?: boolean; releaseBooking?: boolean; booking?: GivenBooking; token: string }
interface ClosingDeps { retry?: RetryControl; release?: (run: string, inventory: string) => Promise<Settled> }

async function readClosing(input: ClosingInput): Promise<Closing> {
  const origin = parseHubOrigin(input.hub);
  const state = existsSync(input.statePath) ? withWidth((await readJson(input.statePath)) as PipelineState) : null;
  const openFile = input.openPath ?? state?.open ?? 'open-compile.json';
  const openRecord = existsSync(openFile) ? await readJson(openFile).catch(() => null) : null;
  const cpPath = join(dirname(input.statePath), CHECKPOINT_FILE);
  const existingCp = existsSync(cpPath) ? await readJson(cpPath).catch(() => null) : null;
  return { origin, state, openRecord, existingCp };
}

/** The device jobs of the compile that have not ended, from the merge runs it kept and the ones the Hub names as successors of its plan runs. */
async function remoteJobsOf(input: ClosingInput, { origin, state, openRecord }: Closing, retry?: RetryControl): Promise<{ active: ActiveRemoteJob[]; unknown: boolean }> {
  const mergeRuns = new Set<string>(input.runs ?? []);
  for (const r of mergeRuns) {
    if (!RUN_ID.test(r)) throw new ExitFailure('invalid_parameters', `--runs 里的 ${r} 不是运行编号`, '只传有效的 merge run 编号后重试', { exitCode: SYSEXITS.EX_USAGE });
  }
  const roundDirs = state ? roundDirectories(state) : [dirname(input.statePath)];
  for (const dir of roundDirs) {
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      if (!name.startsWith('merge-')) continue;
      for (const file of ['open-merge.json', 'merge-state.json']) {
        const doc = await readJson(join(dir, name, file)).catch(() => null);
        if (isRecord(doc) && typeof doc.merge_run === 'string' && RUN_ID.test(doc.merge_run)) mergeRuns.add(doc.merge_run);
      }
    }
  }

  const planRuns = new Set<string>();
  for (const row of state?.plan_history ?? []) if (typeof row.run === 'string' && RUN_ID.test(row.run)) planRuns.add(row.run);
  if (typeof state?.plan_run === 'string' && RUN_ID.test(state.plan_run)) planRuns.add(state.plan_run);
  if (isRecord(openRecord) && typeof openRecord.plan_run === 'string' && RUN_ID.test(openRecord.plan_run)) planRuns.add(openRecord.plan_run);

  let unknown = false;
  for (const planRun of planRuns) {
    try {
      const raw = JSON.parse(new TextDecoder('utf-8').decode(await getRetrying(`${origin}/run-export/${encodeURIComponent(planRun)}/successors`, input.token, retry)));
      for (const succ of parseSuccessors(raw, planRun)) {
        if (succ.pack.split('@')[0] === 'case-compile' && Array.isArray(succ.sources) && succ.sources.some((s) => isRecord(s) && s.slot === 'workbook')) {
          mergeRuns.add(succ.run);
        }
      }
    } catch {
      unknown = true;
    }
  }

  const active: ActiveRemoteJob[] = [];
  for (const run of mergeRuns) {
    try {
      const raw = JSON.parse(new TextDecoder('utf-8').decode(await getRetrying(`${origin}/run-export/${encodeURIComponent(run)}/jobs`, input.token, retry)));
      for (const job of parseRunJobs(raw, run)) {
        if (job.verification_run === run && job.ended === null) active.push({ run, job: job.job, items: [...job.items] });
      }
    } catch {
      unknown = true;
    }
  }
  return { active, unknown };
}

const jobsReason = (jobs: { active: ActiveRemoteJob[]; unknown: boolean }): string | undefined => (jobs.active.length > 0 ? '设备上仍有没做完的测试执行' : jobs.unknown ? '查不清设备上还有没有没做完的测试执行' : undefined);

/**
 * Settles the bookings of the launch by the rules of booking.ts: the one the compile ran on and the one this launch was given when that is another, each released only
 * when this compile took it itself (or the user asked), none while a device job runs or cannot be told to have ended, none the flow state records as released already.
 */
async function settleBookings(input: ClosingInput, { origin, openRecord }: Closing, held: string | undefined, deps: ClosingDeps): Promise<SettledBooking[]> {
  const toSettle = bookingsToSettle(openedBooking(openRecord), input.booking ?? null);
  let decisions = decide(toSettle, { keep: input.keepBooking === true, release: input.releaseBooking === true }, await releasedBookings(input.statePath));
  if (held !== undefined) decisions = holdAll(decisions, held);
  const release = deps.release ?? ((run: string, inventory: string) => releaseBooking(hubTools(origin, input.token, 60_000), run, inventory));
  return carryOut(decisions, release, inventoryOrDefault);
}

const releasedRuns = (outcomes: readonly SettledBooking[]): string[] => outcomes.filter(({ settled }) => settled.state === 'released').map(({ settled }) => settled.run);
const allReleased = (outcomes: readonly SettledBooking[]): boolean => outcomes.length > 0 && outcomes.every(({ settled }) => isReleased(settled));
/** What a settled booking comes to, for the machine part of an answer that names its run. */
function environmentLine(settled: Settled): string {
  if (settled.state === 'released') return `测试环境预订 ${settled.run} 已自动释放`;
  if (settled.state === 'released_before') return `测试环境预订 ${settled.run} 在此前已释放，这次没有再释放`;
  if (settled.state === 'kept') return settled.reason !== undefined ? `测试环境预订 ${settled.run} 暂未释放（${settled.reason}）` : settled.asked ? `测试环境预订 ${settled.run} 按要求保留` : `测试环境预订 ${settled.run} 仍保留（不是本次编译预订的，不再使用时可要求释放）`;
  return `测试环境预订 ${settled.run} ${settled.state === 'unknown' ? '是否已释放未知' : '未释放'}（${settled.reason}）`;
}
const environmentLines = (outcomes: readonly SettledBooking[]): string => (outcomes.length ? outcomes.map(({ settled }) => environmentLine(settled)).join('；') : '本次编译未登记测试环境预订');

export async function stopCompile(input: ClosingInput, deps: ClosingDeps = {}): Promise<StopCompileResult> {
  const closing = await readClosing(input);
  const { state, openRecord, existingCp } = closing;

  let stoppedAtStep = '创建运行前';
  if (isRecord(existingCp) && typeof existingCp.node === 'string' && STOP_STEP_NAMES[existingCp.node] && existingCp.node !== 'load_position') {
    stoppedAtStep = STOP_STEP_NAMES[existingCp.node]!;
  } else if (state) {
    stoppedAtStep = state.cases.some((c) => RUNNING.includes(c.stage)) ? '用例重组与脚本编写' : '编写后待合并或交付';
  } else if (isRecord(openRecord)) {
    stoppedAtStep = '创建运行后等待下一步';
  }

  const jobs = await remoteJobsOf(input, closing, deps.retry);
  // The bookings this stop settles are the one the compile ran on and the one it was given when that is another: the open record names the booking of the launch that opened the compile.
  const outcomes = await settleBookings(input, closing, jobsReason(jobs), deps);
  const environmentReleased = allReleased(outcomes);

  const jobLine = jobs.active.length > 0
    ? `设备上仍有 ${jobs.active.length} 个没做完的测试执行（${jobs.active.map((j) => `${j.run}/${j.job}`).join('、')}），跑完后可用该运行继续组装交付，或确认不再使用后释放测试环境`
    : jobs.unknown
      ? '暂时无法从 Hub 查清设备上是否还有没做完的测试执行'
      : '设备上没有正在做的测试执行';
  const message = `已按要求停在“${stoppedAtStep}”步骤，之后不再继续发起测试执行。${jobLine}；${environmentLines(outcomes)}。`;
  const last = outcomes.at(-1);
  const bookingJson = last ? bookingFacts(last.settled) : null;
  const result: StopCompileResult = {
    schema: 'compile-stop@1',
    stopped: true,
    stopped_by_user: true,
    stopped_at_step: stoppedAtStep,
    active_remote_jobs: jobs.active,
    ...(jobs.unknown ? { active_remote_jobs_unknown: true } : {}),
    environment_released: environmentReleased,
    booking: bookingJson,
    bookings: bookingsJson(outcomes),
    message,
  };
  if (state || isRecord(openRecord)) {
    await recordReleased(input.statePath, releasedRuns(outcomes), {
      stopped_by_user: true,
      stopped_at_step: stoppedAtStep,
      active_remote_jobs: jobs.active,
      ...(jobs.unknown ? { active_remote_jobs_unknown: true } : {}),
      environment_released: environmentReleased,
      booking: bookingJson,
    });
  }
  return result;
}

/**
 * The end of a launch that delivers nothing, and is not a stop the user asked for. A compile that opened and has no case to deliver is over: the bookings of the
 * launch are settled as a stop settles them, the user's word to keep or release counting. A launch that did not get to open its compile has no runs under its
 * booking and nothing to go on with: the booking this launch took itself is released, and no other (a compile that is open is not over, so none is released then).
 */
export async function settleCompile(input: ClosingInput & { end: SettleEnd }, deps: ClosingDeps = {}): Promise<SettleCompileResult> {
  const closing = await readClosing(input);
  const { state, openRecord } = closing;
  const notOpened = input.end === 'not_opened';
  const jobs = await remoteJobsOf(input, closing, deps.retry);
  const held = notOpened && isRecord(openRecord) ? '这次编译已经开出运行，还要接着做' : jobsReason(jobs);
  const outcomes = await settleBookings(notOpened ? { ...input, releaseBooking: false } : input, closing, held, deps);
  const environmentReleased = allReleased(outcomes);
  const last = outcomes.at(-1);
  if (state || isRecord(openRecord)) await recordReleased(input.statePath, releasedRuns(outcomes));
  return {
    schema: 'compile-settle@1',
    end: input.end,
    active_remote_jobs: jobs.active,
    ...(jobs.unknown ? { active_remote_jobs_unknown: true } : {}),
    environment_released: environmentReleased,
    booking: last ? bookingFacts(last.settled) : null,
    bookings: bookingsJson(outcomes),
    lines: bookingLines(outcomes),
    message: `${notOpened ? '这次编译没有开成' : '没有一条用例可以交付，编译到此结束'}：${environmentLines(outcomes)}。`,
  };
}

/**
 * The state and the open record a stop is about. A stop is asked with the paths of the work folder; a compile cut into scopes is at its scope that is next, and its
 * jobs, its checkpoint and its booking are that scope's. A scope that is not opened yet has nothing running: the paths of the work folder stand then.
 */
export async function closingPaths(paths: { state: string; open?: string }): Promise<{ state: string; open?: string }> {
  const index = paths.open === undefined ? null : await readSchedule(paths.open);
  if (index === null) return paths;
  const at = scopePaths(index, { open: paths.open!, state: paths.state, planDir: '', recomposeDir: '' });
  return existsSync(at.open) ? { state: at.state, open: at.open } : paths;
}

/** What a launch sees of a compile cut into scopes beside the position of the scope that is next: where that scope is, and how far the compile is. */
export interface ScheduleView { number: number; total: number; state: string; open: string; planDir: string; recomposeDir: string; dir: string; complete: boolean; summary?: Awaited<ReturnType<typeof scopeSummary>>; nothing_delivered?: boolean; final?: unknown }

/**
 * Where the compile of the work folder stands (functions/round-position.ts) given the paths of its first scope, which are the ones a launch always has. A compile cut into
 * scopes (compile-scopes/index.json) is read at the scope that is next, the first without a delivery, with the paths of that scope and the answer of the schedule beside it.
 * What the launch names is compared with what the first launch named (selection.asked), and only once the compile is delivered, the final step recorded: a compile that is
 * not delivered is gone on with whatever the launch names (decision 244).
 */
type LaunchPosition = Awaited<ReturnType<typeof position>> & { schedule?: ScheduleView; launch?: { subject: string; build: string; booking: string; install_run?: string } };
export async function positionOf(root: { state: string; open: string; recomposeDir: string; planDir: string }, asks: { scope?: string; autoid?: string; exclude?: string }): Promise<LaunchPosition> {
  const index = await readSchedule(root.open);
  if (index === null) return position({ ...root, asks });
  const now = activeScope(index), paths = scopePaths(index, root);
  const first = await readJson(root.open) as { selection?: { asked?: unknown }; install_run?: string };
  const empty = now.complete && index.scopes.every(row => row.delivery === null);
  const current: LaunchPosition = await position({ ...paths, dir: now.dir, ...(index.final || empty ? { asks } : {}), ...(typeof first.selection?.asked === 'string' ? { asked: first.selection.asked } : {}) });
  if (empty && index.final === undefined && !(isRecord(current.checkpoint?.idempotency) && current.checkpoint.idempotency['compile:deliver:nothing'] === 'done')) delete current.opened.other_cases;
  // There may be no open file at the next position yet. A new launch still has to compare its arguments with the original request.
  current.launch = { subject: index.subject, build: index.build, booking: index.booking, ...(first.install_run ? { install_run: first.install_run } : {}) };
  // The first record holds every case of the selection and how it was cut: the position says where the scope is, and the index is where that is read.
  if (current.opened.record !== null) delete current.opened.record.selection;
  current.schedule = { number: now.number, total: now.total, state: paths.state, open: paths.open, planDir: paths.planDir, recomposeDir: paths.recomposeDir, dir: now.dir, complete: now.complete,
    ...(now.complete ? { summary: await scopeSummary(index), nothing_delivered: empty } : {}),
    ...(index.final === undefined ? {} : { final: index.final }) };
  return current;
}

// The three stdin lines are read by position (token, Plumb key, Jev key): a blank line stays a line, so a key that expands to
// nothing is "no key" and does not move the next one up.
export async function readStdinLines(): Promise<string[]> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const lines = Buffer.concat(chunks).toString('utf8').split(/\r?\n/).map((l) => l.trim());
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

const NOTE_USAGE = 'pipeline.ts note --dir <dir> --autoid <autoid> --index <index> --round <round> --result <base64> [--returns <returns_dir>]';

export async function main(argv: string[], readStdin = readStdinLines, run?: RunTool, skillsRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), now: () => number = Date.now, sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))): Promise<number> {
  const [command, ...rest] = argv, tools = run ?? defaultRunner(skillsRoot), starts = run ? undefined : startTool(skillsRoot);
  const serviceState = async (a: Record<string, string>) => {
    const [token, plumbKey, jevKey] = await readStdin();
    if (!token) throw new ExitFailure('permission_denied', MISSING_HUB_TOKEN, '配置客户端密钥 HUB_TOKEN 后重试', { exitCode: SYSEXITS.EX_CONFIG });
    const state = withWidth((await readJson(a.state!)) as PipelineState);
    needJudge(state, a.plumb, plumbKey, jevKey);
    return { state, gates: { run: tools, hub: a.hub!, plumb: a.plumb ?? '', token, plumbKey: plumbKey ?? '', jevKey: jevKey ?? '', start: starts, save: () => saveState(a.state!, state), now } };
  };
  const decodeJson = (raw: string, what: string) => {
    try { return JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as unknown; }
    catch { throw new ExitFailure('invalid_parameters', `--result 不是 base64 编码的 JSON`, `把${what}编成 JSON 再取 base64 交给 --result`, { exitCode: SYSEXITS.EX_USAGE }); }
  };
  // Every answer that grows with the number of cases goes through answerLine: longer than a client hands back, it is kept in parts (functions/answer.ts).
  const reply = async (path: string, state: PipelineState, out: unknown) => { await saveState(path, state); process.stdout.write(await answerLine(out, command) + '\n'); return SYSEXITS.EX_OK; };
  try {
    if (command === 'agent-end') {
      const a = parseCliOptions(rest, { state: true, slot: true, result: true }, 'pipeline.ts agent-end --state <文件> --slot <编译范围> --result <base64>') as Record<string, string>;
      const slot = Number(a.slot);
      if (!Number.isSafeInteger(slot) || slot < 1) throw new CallFailure('invalid_parameters', '--slot 收到 ' + a.slot, '写编译范围的正整数编号');
      process.stdout.write(await answerLine(await agentEnd(a.state, slot, decodeJson(a.result, '子代理结束记录'), now), command) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'agent-round') {
      const a = parseCliOptions(rest, { state: true, event: true, redispatch: false, result: false, returned: false, stop: false }, 'pipeline.ts agent-round --state <文件> --event start|settle|analysis-refused|end [--redispatch <编号>] [--result <base64>] [--returned <状态>] [--stop yes]') as Record<string, string>;
      if (a.stop !== undefined && (a.stop !== 'yes' || a.event !== 'start')) throw new CallFailure('invalid_parameters', '--stop 收到 ' + a.stop, '只允许 agent-round --event start --stop yes，或省略 --stop');
      process.stdout.write(await answerLine(await agentRound(a.state, a.event, a.redispatch, a.result === undefined ? null : decodeJson(a.result, '子代理结束记录'), a.returned, a.stop === 'yes', sleep), command) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'init') {
      const a = parseCliOptions(rest, { 'recompose-run': true, 'plan-run': true, open: true, model: true, state: true, width: false }, 'pipeline.ts init --recompose-run <目录> --plan-run <目录> --open open-compile.json --model <模型> --state <新文件>') as Record<string, string>;
      if (existsSync(a.state)) throw new ExitFailure('occupied', `--state ${a.state} 已经存在，不覆盖`, '使用新文件名或从已有状态恢复', { exitCode: SYSEXITS.EX_TEMPFAIL });
      const width = a.width === undefined ? undefined : Number(a.width);
      if (width !== undefined && (!Number.isInteger(width) || width < 1 || width > 256)) throw new ExitFailure('invalid_parameters', `--width 写 1 到 256 的整数（看到 ${String(a.width).slice(0, 20)}）`, '修改 --width 为 1 到 256 的整数后重试，或不写它', { exitCode: SYSEXITS.EX_USAGE });
      const state = await initState(a['recompose-run'], a['plan-run'], (await readJson(a.open)) as Record<string, unknown>, a.model, width);
      state.open = a.open;
      const actions: Action[] = [];
      await fill(state, { run: tools }, actions);
      return reply(a.state, state, summary(state, actions));
    }
    if (command === 'resume') {
      const a = parseCliOptions(rest, { state: true, hub: true, plumb: false, pause: false, case: false }, 'pipeline.ts resume --state <文件> --hub <MCP地址> --plumb <Plumb地址> [--pause <秒>] [--case <重派的编写序号列表或 all>]') as Record<string, string>;
      const pause = a.pause === undefined ? 0 : Number(a.pause);
      if (!Number.isInteger(pause) || pause < 0 || pause > 300) throw new ExitFailure('invalid_parameters', '--pause 写 0 到 300 的整数（先等这么多秒再看）', '修改 --pause 后重试', { exitCode: SYSEXITS.EX_USAGE });
      const { state, gates } = await serviceState(a);
      if (pause) await new Promise((done) => setTimeout(done, pause * 1000));
      return reply(a.state, state, await resume(state, gates, a.case));
    }
    if (command === 'next') {
      const a = parseCliOptions(rest, { state: true, finished: true, hub: true, plumb: false, defer: false }, "pipeline.ts next --state <文件> --finished '<标签>' [--defer yes] --hub <MCP地址> --plumb <Plumb地址>") as Record<string, string>;
      if (a.defer !== undefined && a.defer !== 'yes') throw new CallFailure('invalid_parameters', `--defer 收到 ${a.defer.slice(0, 40)}，只能写 yes`, '写 --defer yes，或不写这个选项');
      const { state, gates } = await serviceState(a);
      return reply(a.state, state, await next(state, a.finished, gates, a.defer === 'yes'));
    }
    if (command === 'collect') {
      const a = parseCliOptions(rest, { state: true, out: true }, 'pipeline.ts collect --state <文件> --out <计划目录>') as Record<string, string>;
      process.stdout.write(await answerLine(await collect((await readJson(a.state)) as PipelineState, a.out), 'collect') + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'retry') {
      const a = parseCliOptions(rest, { state: true, case: true, note: true }, "pipeline.ts retry --state <文件> --case <序号> --note '<决定或退回的原话>'") as Record<string, string>;
      const state = withWidth((await readJson(a.state)) as PipelineState);
      return reply(a.state, state, await retry(state, a.case, a.note, { run: tools }));
    }
    if (command === 'rework') {
      const a = parseCliOptions(rest, { state: true, open: true, returns: true, notes: false, hub: true, plumb: false }, "pipeline.ts rework --state <文件> --open <这一轮的 open-compile 文件> --returns <测试执行回传目录> [--notes <失败分析目录>] --hub <MCP地址> --plumb <Plumb地址>") as Record<string, string>;
      const { state, gates } = await serviceState(a);
      return reply(a.state, state, await rework(state, (await readJson(a.open)) as Record<string, unknown>, a.returns, a.notes, gates));
    }
    if (command === 'reopen') {
      const a = parseCliOptions(rest, { state: true, open: true, refused: false, hub: true, plumb: false }, "pipeline.ts reopen --state <文件> --open <这一轮的 open-compile 文件> [--refused <合并工具写的 refused.json>] --hub <MCP地址> --plumb <Plumb地址>") as Record<string, string>;
      const { state, gates } = await serviceState(a);
      return reply(a.state, state, await reopen(state, (await readJson(a.open)) as Record<string, unknown>, a.refused, gates));
    }
    if (command === 'renew') {
      const a = parseCliOptions(rest, { state: true, open: true, booking: false, 'booking-acquired': false, hub: true, plumb: false }, "pipeline.ts renew --state <文件> --open <这一轮的 open-compile 文件> [--booking <test-bed 运行号> [--booking-acquired yes]] --hub <MCP地址> --plumb <Plumb地址>") as Record<string, string | undefined>;
      const { state, gates } = await serviceState(a as Record<string, string>);
      return reply(a.state!, state, await renew(state, (await readJson(a.open!)) as Record<string, unknown>, a.booking ? { booking: a.booking, bookingAcquired: a['booking-acquired'] === 'yes' } : {}, gates));
    }
    if (command === 'position') {
      const a = parseCliOptions(rest, { state: true, open: true, 'recompose-run': false, 'plan-run': false, scope: false, autoid: false, exclude: false }, 'pipeline.ts position --state <文件> --open <open-compile 文件> [--recompose-run <目录>] [--plan-run <目录>] [--scope <范围文件>] [--autoid <autoid>] [--exclude <autoid,...>]') as Record<string, string | undefined>;
      process.stdout.write(await answerLine(await positionOf({ state: a.state!, open: a.open!, recomposeDir: a['recompose-run'] ?? 'recompose-run', planDir: a['plan-run'] ?? 'plan-run' }, { scope: a.scope, autoid: a.autoid, exclude: a.exclude }), 'position') + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'finish-scope') {
      const a = parseCliOptions(rest, { state: true, open: true, out: false, result: false }, 'pipeline.ts finish-scope --state <这个编译范围的状态文件> --open <工作目录里首个 open-compile 文件> [--out <交付目录> --result <交付目录里 delivery.json 的摘要>]') as Record<string, string | undefined>;
      process.stdout.write(await answerLine(await finishScope({ state: a.state!, open: a.open!, delivery: a.out, sha256: a.result }), 'finish-scope') + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'set-aside') {
      const a = parseCliOptions(rest, { state: true, open: true, 'recompose-run': false, 'plan-run': false }, 'pipeline.ts set-aside --state <文件> --open <open-compile 文件> [--recompose-run <目录>] [--plan-run <目录>]') as Record<string, string>;
      process.stdout.write(JSON.stringify(await setAside({ state: a.state, open: a.open, recomposeDir: a['recompose-run'] ?? 'recompose-run', planDir: a['plan-run'] ?? 'plan-run' })) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'inputs') {
      const a = parseCliOptions(rest, { state: true, open: true, hub: true }, 'pipeline.ts inputs --state <文件> --open <open-compile 文件> --hub <MCP地址>') as Record<string, string>;
      const [token] = await readStdin();
      if (!token) throw new ExitFailure('permission_denied', MISSING_HUB_TOKEN, '配置客户端密钥 HUB_TOKEN 后重试', { exitCode: SYSEXITS.EX_CONFIG });
      process.stdout.write(JSON.stringify(await compileInputs({ statePath: a.state, openPath: a.open, hub: a.hub, token })) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'note') {
      const a = parseCliOptions(rest, { dir: true, autoid: true, index: true, round: true, result: true, returns: false }, NOTE_USAGE) as Record<string, string>;
      if (!/^[1-9][0-9]{0,2}$/.test(a.round)) throw new NoteValidationError(`Invalid --round "${a.round}": expected an integer >= 1.`, `Usage: ${NOTE_USAGE}`, SYSEXITS.EX_USAGE);
      let decoded: unknown;
      try { decoded = JSON.parse(Buffer.from(a.result, 'base64').toString('utf8')) as unknown; }
      catch { throw new NoteValidationError('--result is not valid base64-encoded JSON.', 'Encode the conclusion JSON object as base64.', SYSEXITS.EX_USAGE); }
      const written = await recordNote({ dir: a.dir, autoid: a.autoid, index: a.index, round: Number(a.round), result: decoded, ...(a.returns === undefined ? {} : { returns: a.returns }) });
      process.stdout.write(JSON.stringify({ written: written.file, autoid: a.autoid, round: Number(a.round) }) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'checkpoint') {
      const a = parseCliOptions(rest, { state: true, result: true }, 'pipeline.ts checkpoint --state <文件> --result <base64>') as Record<string, string>;
      const checkpoint = decodeJson(a.result, '检查点状态');
      if (!isRecord(checkpoint) || checkpoint.schema !== 'compile-checkpoint@1') throw new ExitFailure('invalid_parameters', '--result 不是 compile-checkpoint@1 检查点 JSON', '使用有效的 compile-checkpoint@1 检查点重试', { exitCode: SYSEXITS.EX_DATAERR });
      const target = join(dirname(a.state), CHECKPOINT_FILE);
      // The flow keeps the checkpoint it read and writes it whole; the bookings a closing tool recorded as released since are not in it and are not lost by it.
      const recorded = await readJson(target).catch(() => null);
      const released = unionReleased(isRecord(recorded) ? recorded.released_bookings : undefined, checkpoint.released_bookings);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, JSON.stringify(released.length ? { ...checkpoint, released_bookings: released } : checkpoint, null, 2) + '\n', { mode: 0o600 });
      process.stdout.write(JSON.stringify({ schema: 'compile-checkpoint@1', written: target, node: checkpoint.node }) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'stop') {
      // Without --end this stops the compile as the user asked; with it, it closes the launch of a compile that ends without a delivery (settleCompile).
      const a = parseCliOptions(rest, { state: true, hub: true, end: false, open: false, runs: false, 'keep-booking': false, 'release-booking': false, booking: false, 'booking-acquired': false }, 'pipeline.ts stop --state <文件> --hub <MCP地址> [--end nothing_delivered|not_opened] [--open <open-compile 文件>] [--runs <运行,...>] [--keep-booking yes|--release-booking yes] [--booking <test-bed 预订号> [--booking-acquired yes]]') as Record<string, string>;
      if (a.end !== undefined && a.end !== 'nothing_delivered' && a.end !== 'not_opened') throw new ExitFailure('invalid_parameters', `--end 只能写 nothing_delivered 或 not_opened（收到 ${a.end.slice(0, 40)}）`, '改写 --end 后重试，或不写它（用户要求停下）', { exitCode: SYSEXITS.EX_USAGE });
      if (a['keep-booking'] !== undefined && a['release-booking'] !== undefined) throw new ExitFailure('invalid_parameters', '--keep-booking 和 --release-booking 不能一起写', '只写其中一个或都不写后重试', { exitCode: SYSEXITS.EX_USAGE });
      if (a['keep-booking'] !== undefined && a['keep-booking'] !== 'yes') throw new ExitFailure('invalid_parameters', '--keep-booking 只能写 yes', '写 --keep-booking yes 或省略该选项后重试', { exitCode: SYSEXITS.EX_USAGE });
      if (a['release-booking'] !== undefined && a['release-booking'] !== 'yes') throw new ExitFailure('invalid_parameters', '--release-booking 只能写 yes', '写 --release-booking yes 或省略该选项后重试', { exitCode: SYSEXITS.EX_USAGE });
      if (a.end === 'not_opened' && a['release-booking'] !== undefined) throw new ExitFailure('invalid_parameters', '--release-booking 不能和 --end not_opened 一起写：没有开成的编译只释放这次启动自己预订的那一份', '去掉 --release-booking 后重试', { exitCode: SYSEXITS.EX_USAGE });
      const booking = givenBookingOf(a);
      if ('problem' in booking) throw new ExitFailure('invalid_parameters', booking.problem, booking.fix, { exitCode: SYSEXITS.EX_USAGE });
      const [token] = await readStdin();
      if (!token) throw new ExitFailure('permission_denied', MISSING_HUB_TOKEN, '配置客户端密钥 HUB_TOKEN 后重试', { exitCode: SYSEXITS.EX_CONFIG });
      if (a.end === undefined) Object.assign(a, await closingPaths({ state: a.state!, open: a.open }));
      const closing = { statePath: a.state!, hub: a.hub!, openPath: a.open, runs: splitCsv(a.runs), keepBooking: a['keep-booking'] === 'yes', releaseBooking: a['release-booking'] === 'yes', ...(booking.given ? { booking: booking.given } : {}), token };
      const out = a.end === undefined ? await stopCompile(closing) : await settleCompile({ ...closing, end: a.end as SettleEnd });
      process.stdout.write(JSON.stringify(out) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'answer') {
      const a = parseCliOptions(rest, { file: true, part: true }, 'pipeline.ts answer --file tool-answers/<名字> --part <第几段>') as Record<string, string>;
      process.stdout.write(await answerPart(a.file, a.part) + '\n');
      return SYSEXITS.EX_OK;
    }
    throw new ExitFailure('invalid_parameters', '子命令只有 agent-round、agent-end、init、resume、next、collect、retry、rework、reopen、renew、position、finish-scope、inputs、set-aside、note、checkpoint、stop、answer', '请使用合法子命令重试', { exitCode: SYSEXITS.EX_USAGE });
  } catch (error) {
    if (error instanceof NoteValidationError) {
      process.stderr.write(error.english + '\n');
      return error.exitCode!;
    }
    const code = error instanceof NotReady ? error.exitCode : clientErrorExitCode(error);
    process.stderr.write(formatClientCallError(error) + '\n');
    return code;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
