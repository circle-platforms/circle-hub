import { spawn } from 'node:child_process';
import { copyFile, mkdir, open, readFile, readdir, writeFile, rename, rm } from 'node:fs/promises';
import { constants, existsSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { ExitFailure, SYSEXITS, clientErrorExitCode, type SysExitCode } from '../functions/sysexits.ts';
import { CallFailure, isRecord, parseCliOptions } from '../functions/text.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { buildFidelityBriefs } from '../functions/fidelity-brief.ts';
import { applyFidelityBriefs } from '../functions/fidelity-apply.ts';
import { isAttribution, type Attribution } from '../functions/generated/vocabulary.ts';
import { runCmdVerifyPlumb } from '../functions/cmd-verify-plumb.ts';
import { runFidelityPlumb } from '../functions/fidelity-plumb.ts';
import { refreshLateDir } from '../functions/refresh-late.ts';
import { carryPlansRun } from '../functions/carry-plans.ts';
import { isPlanIr, resolvePlanWithRunDir } from '../functions/plan-ir.ts';
import { runnerLoggedCommands, clippedReplyRange, sessionRefusalRange, rejectedAdaptations, extractPriorDeviceRejections, findRepeatedDeviceRejection, type PriorDeviceRejection } from '../functions/rework-history.ts';
import { writeTaskBrief } from './task-brief.ts';
import { resolveCwdRoots, resolveExistingDirInsideCwd, resolveExistingFileInsideCwd, resolveInsideCwd, resolveRun } from './workspace-path.ts';
import { checkPlanObject, downloadedTree, loadRunObjects, runCheckPlan } from './check-plan.ts';
import { bindReworkCheck, reworkCheck } from './rework-check.ts';
import { readLateFile } from '../functions/late.ts';
import { readOwnedRegularFile } from '../functions/source-cache.ts';
import { envelopeOf, givenBookingOf, hubTools, NotReady, openCompileToFile, openedBooking, releaseBooking, scopeFrom, parseSpecBindings, type GivenBooking, type Settled } from './open-compile.ts';
import { CHECKPOINT_FILE, bookingLines, bookingsToSettle, carryOut, decide, holdAll, inventoryOrDefault, isReleased, recordReleased, releasedBookings, unionReleased, type BookingRole, type SettledBooking } from '../functions/booking.ts';
import { downloadRunToDir } from './download-run.ts';
import { JEV_LOG_FAILED, JEV_STATE_BUDGET_EST_TOKENS } from '../functions/plumb-cli.ts';
import { collapseJsonText } from '../functions/length-literals.ts';
import { chooseSiblings, neededShapes, planCommandLines, siblingNote, type SiblingPlan } from '../functions/sibling-reference.ts';
import { deviceReadNote, readableLines, readFileName, READ_LINES_PER_CASE, READS_DIRECTORY } from '../functions/device-read-lines.ts';
import { HISTORY_DIRECTORY } from '../functions/device-history.ts';
import { reworkConflicts } from '../functions/rework-conflicts.ts';
import { CLOSING, LEADING_PROMPT, LOG_STAMP, syntaxRejections, culprits, evidenceProblems, failed as failedRow, MAX_ROUNDS, MAX_VOLUMES, parseRunJobs, parseSuccessors, ranJob, readNotes, reportableProse, unjudged, type CaseNote, type JobRow } from '../functions/delivery.ts';
import { assessPlannedScopes } from '../functions/compile-capacity.ts';
import { activeScope, initialSchedule, readSchedule, scopePaths, scopeSummary, requestKey, digest, previousExclusions, capacityReason, type RetainedPlan, type ExclusionSource, verifyScopeSource, verifyRunIdentity, finishScope, splitScope, saveSchedule, validateSchedule, SCOPES, INDEX, type Selection } from '../functions/compile-schedule.ts';
import { COMPILE_DIRECTORIES, ROUND_PREFIXES, SET_ASIDE_PREFIX, indexBatchReturns, position, readBatchReturns, roundDirectories } from '../functions/round-position.ts';
import { getRetrying, readSubmittedFileBytes, type RetryControl } from '../functions/hub-retry.ts';
import { HubReplyError, MAX_BYTES, RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';

export type Stage = 'queued' | 'recomposing' | 'accepted' | 'writing' | 'auditing' | 'ready' | 'stopped' | 'excluded';
export interface CaseState {
  k: string; autoid: string; title: string;
  recompose: { index: string; item: string }; plan: { index: string; item: string };
  stage: Stage; attempts: { recompose: number; write: number };
  stopped?: string; review?: string[];
  device_passed?: boolean;
  record_accepted?: boolean; regated?: boolean;
  /** A completed recomposer's checked bytes, pending a cumulative submission with its peers. */
  deferred_record?: { sha256: string; local?: string };
  decision?: string;
  retried?: string;
  run_index?: string;
  carry?: string;
  oversized?: RetainedPlan;
  device_rounds?: number;
  /** One entry a device round: its plans, its returns, the failure note kept for it and the cause that note registered. */
  prior?: Array<{ plans: string; returns: string; notes?: string; attribution?: Attribution }>;
  prior_rejections?: PriorDeviceRejection[];
  gave_up?: string;
  excluded?: string;
  action?: Action;
  /** A missing target is recorded as null. Older states without a baseline cannot identify a new draft. */
  writer_input?: { binding: string; sha256: string | null };
  pending?: string;
  ready_sha256?: string;
  audits?: number;
  /** Jev only: how many times in a row its gates were left unanswered (暂时不可用); a pass of both gates that got its answers starts the count over. */
  jev_unanswered?: number;
  /** Jev only: the earliest time the case is asked again after an unanswered ask (milliseconds, by the pipeline's clock). */
  jev_not_before?: number;
}
export interface PipelineState {
  schema: 'compile-pipeline@1'; width: number; max_attempts: number; model: string;
  recompose_run: string; plan_run: string; recompose_dir: string; plan_dir: string; records_dir: string;
  cases: CaseState[];
  open?: string;
  judge?: 'model' | 'jev';
  plan_history?: Array<{ run: string; dir: string }>;
  capacity_check?: { root: string; plans: string };
  volume?: { n: number; result?: 'passed' | 'failed' };
  device_reads?: { booking: string; inventory: string; device: string; bed?: string; lines: Record<string, string>; asked: Record<string, number> };
}
export interface Action { label: string; subagent_type: string; description: string }
export interface Step {
  actions: Action[]; running: string[]; ready: string[]; stopped: Array<{ label: string; reason: string; retried?: true }>; queued: number; all_done: boolean; message: string;
  drafts?: Record<string, string>;
  waiting?: Array<{ label: string; reason: string }>;
  excluded?: Array<{ label: string; reason: string }>;
}
export interface ToolRun { code: number; stdout: string; stderr: string }
export type RunTool = (skill: string, tool: string, args: string[], stdin?: string) => Promise<ToolRun>;

const RECOMPOSER = 'case-compile:compile-recomposer', WRITER = 'case-compile:compile-writer', AUDITOR = 'case-fidelity:fidelity-auditor';
const NOTE_CHARS = 1500;
const label = (stage: 'recompose' | 'write' | 'audit', k: string) => `${stage === 'recompose' ? '重组' : stage === 'write' ? '编写' : '审计'} ${k}`;
const RUNNING: Stage[] = ['recomposing', 'writing', 'auditing'];
export const words = (run: ToolRun) => `${run.stderr.trim()}\n${run.stdout.trim()}`.trim().slice(0, NOTE_CHARS);

export function spawnTool(skillsRoot: string): RunTool {
  return (skill, tool, args, stdin) => new Promise((done) => {
    const child = spawn(process.execPath, [join(skillsRoot, skill, 'tools', tool), ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (c) => { stdout += c; }); child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (error) => done({ code: 1, stdout, stderr: stderr + error.message }));
    child.on('close', (code) => done({ code: code ?? 1, stdout, stderr }));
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
        const item = val('--item'), index = val('--index');
        await refreshLateDir({ origin: parseHubOrigin(val('--hub')!), bearer: lines[0] ?? '', run: val('--run')!, dir: val('--dir')!, ...(item ? { items: [item] } : {}), ...(index ? { indices: [index] } : {}) });
        return { code: 0, stdout: '{}\n', stderr: '' };
      }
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
        const res = await openCompileToFile({ hub: val('--hub')!, bearer: lines[0] ?? '', plumbUrl: val('--plumb'), plumbKey: lines[1] ?? '', jevKey: lines[2] ?? '', judge: j === 'jev' || j === 'model' ? j : 'plumb', subject: val('--subject')!, product: val('--product')!, build: val('--build')!, booking: val('--booking')!, bookingAcquired: val('--booking-acquired') === 'yes', out: val('--out')!, ...pickOpts(args, { version: 'version', autoid: 'autoid', contract: 'contract', inventory: 'inventory', profile: 'profile' }), ...(scope ? { scope } : {}), ...(exclude ? { exclude } : {}), ...(reuseRun && reuseRec ? { reuse: { run: reuseRun, record: reuseRec } } : {}) }, undefined, skillsRoot);
        return { code: 0, stdout: JSON.stringify(res.record) + '\n', stderr: '' };
      }
      throw new CallFailure('invalid_parameters', `未知内部工具 ${tool}`, '请检查流水线调用的工具名');
    } catch (error) {
      return { code: error instanceof NotReady ? error.exitCode : clientErrorExitCode(error), stdout: '', stderr: formatClientCallError(error) + '\n' };
    }
  };
}

export function recordStatus(envelope: Record<string, unknown> | null, item: string): { satisfied: boolean; seen: string } {
  if (!envelope) return { satisfied: false, seen: 'Hub 的答复里没有机器可读部分' };
  if (envelope.acceptance !== 'accepted') {
    const errors = Array.isArray(envelope.errors) ? envelope.errors.filter(isRecord) : [];
    return { satisfied: false, seen: `整份提交没有被受理：${errors.map((e) => `${String(e.message ?? e.code)}${e.path ? `（${String(e.path)}）` : ''}${e.fix ? `；下一步：${String(e.fix)}` : ''}`).join('；') || '没有说明'}` };
  }
  const result = isRecord(envelope.result) ? envelope.result : {};
  const partitions = isRecord(result.partitions) ? result.partitions : {};
  for (const [partition, rows] of Object.entries(partitions)) {
    for (const row of Array.isArray(rows) ? rows.filter(isRecord) : []) {
      if (row.item !== item) continue;
      const requirement = (Array.isArray(row.requirements) ? row.requirements.filter(isRecord) : []).find((r) => r.requirement === 'record');
      if (requirement?.status === 'satisfied') return { satisfied: true, seen: 'record 要求项已满足' };
      const claims = Array.isArray(requirement?.claims) ? requirement.claims.filter(isRecord) : [];
      const said = claims.flatMap((c) => isRecord(c.statement) && typeof c.statement.text === 'string' && c.statement.verdict !== 'pass' ? [c.statement.text] : []).slice(0, 8);
      return { satisfied: false, seen: `这一条在分区 ${partition}，record 要求项为 ${String(requirement?.status ?? '没有结论')}${said.length ? `：${said.join('；')}` : ''}` };
    }
  }
  return { satisfied: false, seen: '这一条不在 Hub 这次的结果里' };
}

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'));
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

export async function initState(recomposeDir: string, planDir: string, open: Record<string, unknown>, model: string, width = 6, maxAttempts = 5): Promise<PipelineState> {
  const recompose = await itemFiles(recomposeDir), plan = await itemFiles(planDir);
  if (typeof open.recompose_run !== 'string' || typeof open.plan_run !== 'string') throw new Error('open-compile.json 里没有 recompose_run 和 plan_run；先跑 open-compile.ts');
  const cases: CaseState[] = [];
  const offset = typeof open.scope_offset === 'number' ? open.scope_offset : 0;
  for (const [n, p] of plan.entries()) {
    const node = nodeOf(p.value);
    const r = recompose.find((row) => nodeOf(row.value) === node);
    if (!r) throw new Error(`脚本编写运行的条目 ${String(p.value.id)}（节点 ${node}）在重组运行里找不到同一节点；两个运行不是同一份脑图，重跑 open-compile.ts`);
    cases.push({ k: String(n + offset).padStart(2, '0'), autoid: autoidOf(p.value) || autoidOf(r.value), title: String(fieldsOf(p.value).title ?? p.value.label ?? ''), recompose: { index: r.index, item: String(r.value.id) }, plan: { index: p.index, item: String(p.value.id) }, stage: 'queued', attempts: { recompose: 0, write: 0 } });
  }
  if (open.scope_source) {
    const run = await readJson(join(planDir, 'run.json')), recomposeRun = await readJson(join(recomposeDir, 'run.json'));
    verifyScopeSource(open, run, recomposeRun, cases.map(c => c.autoid));
    if (isRecord(open.scope_exclusions)) {
      const scope = recordedScope(open);
      if (!scope) throw new CallFailure('invalid_parameters', '缺少原始范围', '核对本次编译的原件、范围和交付记录');
      const retained = await previousExclusions(open.scope_exclusions as ExclusionSource, scope.cases) as unknown as CaseState[];
      const byId = new Map([...cases, ...retained].map(c => [c.autoid, c]));
      if (!isRecord(run) || !isRecord(run.parameters) || !isRecord(run.parameters.scope) ||
          JSON.stringify(run.parameters.scope.cases) !== JSON.stringify(scope.cases) ||
          JSON.stringify(run.parameters.exclude) !== JSON.stringify(retained.map(c => c.autoid)) ||
          byId.size !== scope.cases.length || !scope.cases.every(id => byId.has(id))) {
        throw new CallFailure('invalid_parameters', '计划排除项与保留的记录不一致', '核对本次编译的原件、范围和交付记录');
      }
      cases.splice(0, cases.length, ...scope.cases.map(id => byId.get(id)!));
    }
    if (offset > 0) {
      verifyRunIdentity(await readJson(join('plan-run', 'run.json')), run);
      verifyRunIdentity(await readJson(join('recompose-run', 'run.json')), recomposeRun);
    }
  }
  const reads = await deviceReadsOf(planDir, open);
  return { schema: 'compile-pipeline@1', width, max_attempts: maxAttempts, model, recompose_run: open.recompose_run, plan_run: open.plan_run, recompose_dir: recomposeDir, plan_dir: planDir, records_dir: join(dirname(planDir), 'records'), cases, ...(open.judge === 'model' || open.judge === 'jev' ? { judge: open.judge } : {}), ...(reads ? { device_reads: reads } : {}) };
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

export type StartTool = (skill: string, tool: string, args: string[], stdin?: string) => void;
export interface Gates { run: RunTool; hub: string; plumb: string; token: string; plumbKey: string; jevKey: string; start?: StartTool; save?: () => Promise<void>; /** The pipeline's clock, in milliseconds (Date.now unless a test gives its own). */ now?: () => number }

const workRoot = (state: PipelineState) => dirname(state.plan_history?.[0]?.dir ?? state.plan_dir);

async function dispatchRecompose(state: PipelineState, c: CaseState, gates: Pick<Gates, 'run'>, note?: string): Promise<Action> {
  c.stage = 'recomposing'; c.attempts.recompose += 1; note = noteFor(c, note); delete c.pending;
  const brief = await gates.run('case-compile', 'task-brief.ts', ['--role', '用例重组', '--case', c.autoid, '--brief', join(state.recompose_dir, 'items', `${c.recompose.index}.json`), '--out', join(state.records_dir, `${c.recompose.index}.json`), '--task-file', join('tasks', 'recompose', `${c.k}-${c.attempts.recompose}.md`), '--run', state.recompose_dir, ...(note ? ['--note', note] : [])]);
  if (brief.code !== 0) throw new Error(`生成重组任务失败（${c.autoid}）：${words(brief)}`);
  return (c.action = { label: label('recompose', c.k), subagent_type: RECOMPOSER, description: brief.stdout.trim() });
}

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
      throw new CallFailure('invalid_parameters', `--state 里的编写目标 ${path} 不符合文件要求`, '目标须为当前用户独有写权限的普通文件，只有一个硬链接，大小至多 16 MiB');
    return await file.readFile();
  } finally { await file.close(); }
}

const writerBinding = (state: PipelineState, c: CaseState, sha256: string | null) => digest(JSON.stringify([
  process.cwd(), state.plan_dir, state.plan_run, state.recompose_run, c.k, c.autoid, c.plan.item, c.plan.index, runIndex(c),
  c.attempts.write, c.prior?.length ?? 0, c.retried, c.action?.description, sha256,
]));

async function keepDraft(state: PipelineState, c: CaseState): Promise<string | undefined> {
  const before = c.writer_input;
  if (!before || (before.sha256 !== null && !/^[a-f0-9]{64}$/.test(before.sha256)) ||
      c.action?.subagent_type !== WRITER || before.binding !== writerBinding(state, c, before.sha256)) return;
  const path = writerFile(c), bytes = await writerBytes(path);
  if (!bytes) return;
  const sha256 = digest(bytes);
  if (sha256 === before.sha256) return;
  // Check these exact bytes in memory. The normal gates run on the writer's actual output after it returns.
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
  const prior = await reworkCheck(dir, path, run, plan);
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
  const audits = join('cases', c.k, 'audit');
  if (existsSync(audits)) await rename(audits, join('cases', c.k, `audit-${c.attempts.write}-${Date.now()}`)).catch(() => undefined);
  c.stage = 'writing'; c.attempts.write += 1; note = noteFor(c, note); delete c.pending; c.audits = 0;
  note = [note, await writerReferences(state, c)].filter(Boolean).join('；') || undefined;
  note = [note, await deviceReadReference(state, c, gates).catch(() => undefined)].filter(Boolean).join('；') || undefined;
  const prior = c.prior ?? [];
  const history = prior.length ? ['--round', String(prior.length + 1), '--prior-plans', prior.map((p) => p.plans).join(','), '--prior-returns', prior.map((p) => p.returns).join(','), ...(prior.every((p) => p.notes) ? ['--prior-notes', prior.map((p) => p.notes!).join(',')] : [])] : [];
  const task = join('tasks', 'write', prior.length ? `${c.k}-r${prior.length + 1}-${c.attempts.write}.md` : `${c.k}-${c.attempts.write}.md`);
  const brief = await gates.run('case-compile', 'task-brief.ts', ['--role', '脚本编写', '--case', c.autoid, '--brief', join(state.plan_dir, 'briefs', `${runIndex(c)}.md`), '--out', file, '--task-file', task, '--run', state.plan_dir, ...history, ...(note ? ['--note', note] : [])]);
  if (brief.code !== 0) throw new Error(`生成编写任务失败（${c.autoid}）：${words(brief)}`);
  // The independent gate in writeEnded still checks the pipeline's own history even if the local hint could not be saved.
  await bindReworkCheck(state, c).catch(() => {});
  const before = await writerBytes(file), sha256 = before ? digest(before) : null;
  c.action = { label: label('write', c.k), subagent_type: WRITER, description: brief.stdout.trim() };
  c.writer_input = { binding: writerBinding(state, c, sha256), sha256 };
  return c.action;
}
const READS_PER_COMPILE = 40, READ_WAIT_MS = 180_000, READ_MISSES_END = 3;
async function deviceReadReference(state: PipelineState, c: CaseState, gates: Pick<Gates, 'run'> & Partial<Gates>): Promise<string | undefined> {
  const reads = state.device_reads;
  if (!reads) return undefined;
  const brief = await readFile(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`), 'utf8').catch(() => null);
  if (brief === null) return undefined;
  const now = Date.now(), asked = reads.asked ?? (reads.asked = {});
  const overdue = Object.values(asked).filter((at) => now - at > READ_WAIT_MS).length;
  const none = overdue >= READ_MISSES_END && !Object.values(reads.lines).some((kept) => existsSync(kept));
  const have: Array<{ line: string; file: string; lines: number }> = [], coming: Array<{ line: string; file: string }> = [];
  for (const line of readableLines(brief, 12)) {
    if (have.length + coming.length >= READ_LINES_PER_CASE) break;
    const kept = reads.lines[line];
    if (kept === undefined) {
      if (none || !gates.start || !gates.hub || !gates.token || Object.keys(reads.lines).length >= READS_PER_COMPILE) continue;
      const target = join(workRoot(state), READS_DIRECTORY, readFileName(line));
      await mkdir(READS_DIRECTORY, { recursive: true }); await rm(target, { force: true });
      gates.start('case-compile', 'device-read.ts', ['--hub', gates.hub, '--booking', reads.booking, '--inventory', reads.inventory, '--device', reads.device, '--line', line, '--out', target, ...(reads.bed ? ['--bed', reads.bed] : [])], `${gates.token}\n`);
      reads.lines[line] = target; asked[line] = now; coming.push({ line, file: target });
      continue;
    }
    const text = await readFile(kept, 'utf8').catch(() => null);
    if (text !== null) have.push({ line, file: kept, lines: Math.max(0, text.replace(/\r?\n$/, '').split(/\r?\n/).length - 2) });
    else if (now - (asked[line] ?? 0) <= READ_WAIT_MS) coming.push({ line, file: kept });
  }
  return deviceReadNote(reads.device, have, coming);
}
async function writerReferences(state: PipelineState, c: CaseState): Promise<string | undefined> {
  const text = (path: string) => readFile(path, 'utf8').catch(() => null);
  const brief = await text(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`));
  if (brief === null) return undefined;
  let record: unknown = null;
  try { record = JSON.parse((await text(join(state.plan_dir, 'records', `${runIndex(c)}.json`))) ?? 'null'); } catch { record = null; }
  const prior = c.prior?.at(-1);
  const origins = prior && prior.attribution !== 'target_side' && c.prior_rejections?.length
    ? rejectedAdaptations(record, state.recompose_run, c.autoid, c.prior_rejections) : [];
  const conflict = origins.length
    ? '重组记录 ' + join(state.plan_dir, 'records', runIndex(c) + '.json') + ' 中有 ' + origins.length + ' 处与设备拒收记录匹配：' +
      origins.slice(0, 10).map(o => o.pointer + '（第 ' + o.round + ' 轮）').join('、') + (origins.length > 10 ? '（仅列前 10 处）' : '')
    : undefined;
  const needed = neededShapes(brief, record);
  if (needed.size === 0) return conflict;
  const siblings: SiblingPlan[] = [];
  for (const other of state.cases) {
    if (other === c || other.stage !== 'ready') continue;
    const path = join('cases', other.k, 'plan', `${other.plan.index}.json`);
    try { siblings.push({ path, lines: planCommandLines(JSON.parse((await text(path)) ?? 'null')), devicePassed: other.device_passed === true }); } catch { }
  }
  return [conflict, siblingNote(chooseSiblings(needed, siblings))].filter(Boolean).join('；') || undefined;
}
const noteFor = (c: CaseState, note?: string) => {
  const failed = note ?? (c.carry ? `停下前最后一次没有通过：${c.carry}` : '');
  delete c.carry;
  const decision = c.decision ? (/^(模型|使用者)决定[：:]/.test(c.decision) ? c.decision : `重做这一条的依据：${c.decision}`) : '';
  return [decision, failed].filter(Boolean).join('；').slice(0, 2 * NOTE_CHARS) || undefined;
};
const runIndex = (c: CaseState) => c.run_index ?? c.plan.index;
function stop(c: CaseState, reason: string) { c.stage = 'stopped'; c.stopped = reason.slice(0, NOTE_CHARS); delete c.pending; }
// The tool's own failure line is the first thing on its standard error. A report, a plan or a case title that says the same words is no outage
// of a service, and the same holds for a refusal that quotes them.
export const unavailable = (run: ToolRun) => run.code !== 0 && (run.code === SYSEXITS.EX_UNAVAILABLE || /^暂时不可用：/u.test(run.stderr.trim()));
function wait(c: CaseState, reason: string): null { c.pending = reason.slice(0, NOTE_CHARS); return null; }
const sha256File = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex');
const PLUMB_WAKE_SECONDS = 240;
// The user chose judge=model for this compile: Plumb is not asked. The program's command tree check stands alone and the
// scenario audit goes to the blind auditor; every case says so in its review notes, which collect hands to the final report.
const MODEL_JUDGE_NOTE = '判断方式：这次按使用者选定的方式不经 Plumb。命令核验只做了命令树的程序核对；场景保真由独立盲审（通用模型）判断，状态未确认，由上机验证的设备输出裁定';
function noteOnce(c: CaseState, note: string): void { if (!c.review?.includes(note)) (c.review ??= []).push(note); }
function unsettledCommands(verified: ToolRun): number {
  try { const value: unknown = JSON.parse(verified.stdout); return isRecord(value) && typeof value.review_required_count === 'number' ? value.review_required_count : 0; } catch { return 0; }
}
// The tree-only check passes a plan it looked at no command of (skipped, or without a device command) with exit 0 and says so.
function noCommandChecked(verified: ToolRun): { skipped: boolean } | null {
  try { const value: unknown = JSON.parse(verified.stdout); return isRecord(value) && value.steps_checked === 0 ? { skipped: value.checked === 0 } : null; } catch { return null; }
}
const STDIN_LINES = '标准输入要三行：第一行 %HUB_TOKEN%、第二行 %PLUMB_API_KEY%、第三行 %JEV_API_KEY%';
const KEY_PLACEHOLDER = /^%[A-Z][A-Z0-9_]*%$/;
// What each judge needs of this call: Plumb its address and key, Jev its key (a placeholder the client did not expand is no key), the model nothing.
function needJudge(state: PipelineState, plumb: string | undefined, plumbKey: string | undefined, jevKey: string | undefined): void {
  if (state.judge === 'model') return;
  if (state.judge === 'jev') {
    if (!jevKey || KEY_PLACEHOLDER.test(jevKey)) throw new ExitFailure('permission_denied', '缺 Jev 密钥：标准输入第三行要是 %JEV_API_KEY% 展开后的密钥（这次编译的判断方式是 Jev）', '还没有 Jev 密钥时向管理员申请，保存为客户端密钥 JEV_API_KEY 后再启动 compile-flow', { exitCode: SYSEXITS.EX_CONFIG });
    return;
  }
  if (!plumb) throw new ExitFailure('invalid_parameters', '缺 --plumb <Plumb地址>（这次编译的判断方式是 Plumb）', '传入 --plumb <Plumb地址> 后重试', { exitCode: SYSEXITS.EX_USAGE });
  if (!plumbKey || KEY_PLACEHOLDER.test(plumbKey)) throw new ExitFailure('permission_denied', '缺 Plumb 密钥：标准输入第二行要是 %PLUMB_API_KEY% 展开后的密钥，现在它是客户端没有展开的占位符或空行（这次编译的判断方式是 Plumb）', '还没有 Plumb 密钥时向管理员申请，保存为客户端密钥 PLUMB_API_KEY 后再启动 compile-flow', { exitCode: SYSEXITS.EX_CONFIG });
}
// The user chose Jev for this compile (Jev's answers are 未确认 advice: nothing passes or fails on one). The same two gates run with the
// Jev judge, without a wake, and every case says so in its review notes.
const JEV_JUDGE_NOTE = '判断方式：这次按使用者选定的方式由 Jev（TypeSafe 的线上判断服务）判断命令核验和场景保真，这条用例的原始用例步骤、写出的命令和手册片段发给 TypeSafe（从第一次问 Jev 起）；Jev 的回答是模型的判断，未经确认，一律只作参考，不放行也不拒绝：命令核验每一步标需人工复核，命令树核对不通过的照样挡住；场景保真逐条交独立盲审，由上机验证的设备输出裁定';
const JEV_KEY_STOP = 'Jev 没有接受密钥，计划没有改：';
// A key the client itself finds unusable (empty, too long, characters it does not allow) was never sent: that is not a refusal by the service.
const JEV_KEY_LOCAL_STOP = 'Jev 密钥没有通过本地检查，没有发出任何请求，计划没有改：';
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
  const fact = words(run).replace(/^暂时不可用：/u, '').split('。')[0] ?? '';
  return (fact.replace(/^Jev 暂时不可用（[^）]*）：/u, '').trim() || '没有说明原因').slice(0, 200);
}
const jevSilence = (times: number, run: ToolRun): string => `${JEV_SILENCE_STOP}${times} 次没有给出答复（${lastReason(run)}）。稍后对这条用例执行 retry（每次脚本编写运行里只能执行一次），或者换一种判断方式重新开编译。`;
// The three lines a child that declares them reads (the Hub token, the Plumb key, the Jev key): the key the recorded judge uses, and the literal
// placeholder in the place of each of the others, which a tool already takes for no key. A stored key of a judge this compile does not use goes nowhere.
const standardInput = (state: PipelineState, g: Gates): string => `${g.token}\n${state.judge === undefined ? g.plumbKey : '%PLUMB_API_KEY%'}\n${state.judge === 'jev' ? g.jevKey : '%JEV_API_KEY%'}\n`;
const jevGate = (g: Gates, tool: string, args: string[]): Promise<ToolRun> => g.run('case-compile', tool, [...args, '--judge', 'jev', '--key-stdin'], `${g.jevKey}\n`);
const keyRefused = (run: ToolRun): boolean => run.code !== 0 && /^无权限：Jev /.test(words(run));
const keyUnusable = (run: ToolRun): boolean => run.code !== 0 && /^无权限：Jev 密钥照现在的写法用不了/.test(words(run));
// The tool says in its own failure line that the request log could not be written, whatever the category word before it (the client words it as a
// refusal before it sends and as an outage after it was answered).
const logFailed = (run: ToolRun): boolean => run.code !== 0 && new RegExp(`^(?:参数无效|暂时不可用)：${JEV_LOG_FAILED}`, 'u').test(run.stderr.trim());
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

async function latestAnswer(state: PipelineState): Promise<Record<string, unknown> | null> {
  const files: Array<{ path: string; at: number }> = [];
  for (const dir of [state.records_dir, submitDir(state)])
    for (const n of (await readdir(dir).catch(() => [] as string[])).filter((n) => /^answer-\d+-\d+\.txt$/.test(n))) files.push({ path: join(dir, n), at: Number(n.split('-')[1]) });
  files.sort((a, b) => b.at - a.at);
  for (const f of files) { const value = envelopeOf(await readFile(f.path, 'utf8'), { marked: true }); if (value) return value; }
  return null;
}

const submitDir = (state: PipelineState) => `${state.records_dir.replace(/\/+$/, '')}-submit`;
// The records the Hub held satisfied, kept as the bytes it judged: a late recomposer may rewrite records/<index>.json.
const acceptedDir = (state: PipelineState) => `${state.records_dir.replace(/\/+$/, '')}-accepted`;
async function keepAccepted(state: PipelineState, c: CaseState): Promise<void> {
  const name = `${c.recompose.index}.json`, kept = join(acceptedDir(state), name);
  if (existsSync(kept)) return;
  const judged = existsSync(join(submitDir(state), name)) ? join(submitDir(state), name) : join(state.records_dir, name);
  if (!existsSync(judged)) return;
  await mkdir(acceptedDir(state), { recursive: true });
  await copyFile(judged, kept);
}
const recordAccepted = (c: CaseState) => c.record_accepted === true || c.stage === 'accepted' || c.stage === 'writing' || c.stage === 'ready' || (c.stage === 'stopped' && c.attempts.write > 0);
const toolFailure = (c: CaseState) => c.stage === 'stopped' && c.attempts.write === 0 && !c.regated && /Hub 的答复里没有机器可读部分|submit-records 没有交上去/.test(c.stopped ?? '');

const deferredFile = (state: PipelineState, c: CaseState) => join(submitDir(state), 'deferred', `${c.recompose.index}.json`);

async function submitCases(state: PipelineState, cases: ReadonlyMap<CaseState, Buffer | undefined>, g: Gates): Promise<ToolRun> {
  const dir = submitDir(state);
  await mkdir(dir, { recursive: true });
  for (const n of await readdir(dir)) if (n.endsWith('.json')) await rm(join(dir, n));
  const take = async (row: CaseState, accepted = false) => {
    const name = `${row.recompose.index}.json`, kept = join(acceptedDir(state), name);
    const from = accepted && existsSync(kept) ? kept : join(state.records_dir, name);
    if (existsSync(from)) await copyFile(from, join(dir, name));
  };
  for (const row of state.cases) if (!cases.has(row) && recordAccepted(row)) await take(row, true);
  for (const row of state.cases.filter(toolFailure)) {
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
  return g.run('recompose', 'submit-records.ts', ['--hub', g.hub, '--run', state.recompose_run, '--model', state.model, '--records', dir, '--partial', 'yes'], `${g.token}\n`);
}

async function promoteAccepted(state: PipelineState, envelope: Record<string, unknown> | null): Promise<void> {
  if (!envelope) return;
  for (const c of state.cases)
    if (c.stage === 'stopped' && c.attempts.write === 0 && existsSync(join(state.records_dir, `${c.recompose.index}.json`)) && recordStatus(envelope, c.recompose.item).satisfied) { c.stage = 'accepted'; c.record_accepted = true; delete c.stopped; await keepAccepted(state, c); }
}

async function recomposeAgain(state: PipelineState, c: CaseState, g: Gates, reason: string): Promise<Action | null> {
  if (c.attempts.recompose >= state.max_attempts) { stop(c, `用例重组 ${c.attempts.recompose} 次仍未通过：${reason}`); return null; }
  return dispatchRecompose(state, c, g, `上一次没有通过：${reason}`);
}

async function submitRecomposed(state: PipelineState, cases: ReadonlyMap<CaseState, Buffer | undefined>, g: Gates, actions: Action[], local?: string): Promise<void> {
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
      const reason = !answer ? `submit-records 没有交上去：${words(sent) || '没有输出'}` : `Hub 核对这一条没有通过：${status.seen}${uncertain ? `；本地自检另有读不到的引用：${uncertain}` : ''}`;
      const action = await recomposeAgain(state, c, g, reason);
      if (action) actions.push(action);
      continue;
    }
    await keepAccepted(state, c);
    c.record_accepted = true; c.stage = 'accepted'; delete c.pending;
  }
}

async function recomposeEnded(state: PipelineState, c: CaseState, g: Gates, finished: boolean, defer = false): Promise<Action | null> {
  const record = join(state.records_dir, `${c.recompose.index}.json`);
  if (!existsSync(record)) return finished ? recomposeAgain(state, c, g, `没有写出 ${record}`) : null;
  let file = record, snapshot: Buffer | undefined;
  if (defer) {
    // Check the snapshot itself. The original can be overwritten before the next label is consumed.
    file = deferredFile(state, c);
    try { snapshot = await readSubmittedFileBytes(record, 'file'); }
    catch (error) { if (!(error instanceof CallFailure)) throw error; return recomposeAgain(state, c, g, `本地重组自检没有通过：${error.fact}`); }
    await mkdir(dirname(file), { recursive: true });
    await rm(file, { force: true });
    await writeFile(file, snapshot, { flag: 'wx', mode: 0o600 });
  }
  const checked = await g.run('recompose', 'check-record.ts', ['--file', file, '--run', state.recompose_dir]);
  if (checked.code !== 0 && !onlyUnknown(checked)) return recomposeAgain(state, c, g, `本地重组自检没有通过：${words(checked)}`);
  const local = checked.code !== 0 ? words(checked) : undefined;
  if (snapshot) {
    // A file may be valid for a different case of the same run. It must not displace a peer's own record.
    const row: unknown = JSON.parse(snapshot.toString('utf8'));
    if (isRecord(row) && row.item !== undefined && row.item !== c.recompose.item) return recomposeAgain(state, c, g, `${record} 的 item 收到 ${String(row.item)}，应为 ${c.recompose.item}`);
    c.deferred_record = { sha256: createHash('sha256').update(snapshot).digest('hex'), ...(local ? { local } : {}) };
    return null;
  }
  const actions: Action[] = [];
  await submitRecomposed(state, new Map([[c, undefined]]), g, actions, local);
  return c.record_accepted && !c.pending ? toWriter(state, c, g) : actions[0] ?? null;
}

async function flushRecomposed(state: PipelineState, g: Gates, actions: Action[]): Promise<void> {
  const frozen = new Map<CaseState, Buffer>();
  for (const c of state.cases) {
    if (c.stage !== 'recomposing' || !c.deferred_record) continue;
    const file = deferredFile(state, c), bytes = await readSubmittedFileBytes(file, 'file').catch(() => null);
    if (bytes && createHash('sha256').update(bytes).digest('hex') === c.deferred_record.sha256) { frozen.set(c, bytes); continue; }
    delete c.deferred_record;
    const action = await recomposeAgain(state, c, g, `无法核对 ${file} 与重组自检时的摘要`);
    if (action) actions.push(action);
  }
  if (!frozen.size) return;
  // A resume on either side of the Hub call sees the frozen inputs or their individual outcomes.
  await g.save?.();
  await submitRecomposed(state, frozen, g, actions);
  await g.save?.();
}

async function toWriter(state: PipelineState, c: CaseState, g: Pick<Gates, 'run'> & Partial<Gates>): Promise<Action | null> {
  if (!existsSync(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`))) {
    c.stage = 'accepted';
    if (!g.hub || !g.token) return null;
    const refreshed = await g.run('case-compile', 'refresh-late.ts', ['--hub', g.hub, '--run', state.plan_run, '--dir', state.plan_dir, '--item', c.plan.item, '--index', runIndex(c)], `${g.token}\n`);
    if (unavailable(refreshed)) return wait(c, `Hub 暂时取不到这一条的重组结果：${words(refreshed)}`);
    if (refreshed.code !== 0 || !existsSync(join(state.plan_dir, 'briefs', `${runIndex(c)}.md`))) { stop(c, `重组已被 Hub 受理，但脚本编写运行刷新不到这一条：${words(refreshed) || '没有写出编写简报'}`); return null; }
  }
  return dispatchWrite(state, c, g);
}

async function writeEnded(state: PipelineState, c: CaseState, g: Gates, finished: boolean): Promise<Action | null> {
  delete c.writer_input;
  const plans = join('cases', c.k, 'plan'), plan = join(plans, `${c.plan.index}.json`), audits = join('cases', c.k, 'audit');
  // A plan sent back to its writer is a new plan: whatever Jev's silence had counted for the old one is gone.
  const again = async (reason: string) => { jevAnswered(c); return c.attempts.write >= state.max_attempts ? (stop(c, `脚本编写 ${c.attempts.write} 次仍未通过：${reason}`), null) : dispatchWrite(state, c, g, `上一次没有通过：${reason}`); };
  if (!existsSync(plan)) return finished ? again(`没有写出 ${plan}`) : null;
  const checked = await g.run('case-compile', 'check-plan.ts', ['--file', plan, '--run', state.plan_dir]);
  if (checked.code !== 0) return again(`计划自检没有通过：${words(checked)}`);
  // Decision 227: a plan its writer declared skipped is not handed to the merge, where it refused the merge of every case. The case stops with
  // the writer's reason, is written once more, and is left out of the next plan run if it stops again; the other cases go on.
  const declared = await readJson(plan).catch(() => null);
  if (isRecord(declared) && declared.handling === 'skipped') { stop(c, `编写模型声明跳过：${String(declared.reason ?? '')}`); return null; }
  // Decision 218: a failure the kept analysis attributes to the device is confirmed on the device, so the command it refused may be sent again;
  // any other cause leaves the refused command for the writer to change.
  if (c.prior_rejections?.length && c.prior?.at(-1)?.attribution !== 'target_side') {
    const rawPlan = await readJson(plan).catch(() => null);
    const lowered = rawPlan && isPlanIr(rawPlan) ? await resolvePlanWithRunDir(rawPlan, state.plan_dir).catch(() => null) : null;
    const hit = findRepeatedDeviceRejection(lowered && lowered.ok ? lowered.value : rawPlan, c.prior_rejections);
    if (hit) return again(`重复第 ${hit.round} 轮已遭设备拒收的命令“${hit.command}”（设备回复：${hit.device_reply}）；禁止未改写命令直接重发`);
  }
  if (state.judge === 'model') {
    const treeOnly = await g.run('case-compile', 'cmd-verify-plumb.ts', ['--plans', plans, '--run', state.plan_dir, '--tree-only']);
    if (treeOnly.code !== 0) return again(`命令核验没有通过：${words(treeOnly)}`);
    noteOnce(c, MODEL_JUDGE_NOTE);
    // Each note is written once for a plan version, however often a later gate sends the case through this check again.
    const unsettled = unsettledCommands(treeOnly);
    if (unsettled) noteOnce(c, `命令核验：第 ${c.attempts.write} 版计划有 ${unsettled} 步命令树核对没有结论，这次不经 Plumb，这些步骤没有判断，状态未知；下一步由使用者对照同构建的手册和命令树复核`);
    const bare = noCommandChecked(treeOnly);
    if (bare) noteOnce(c, `命令核验：第 ${c.attempts.write} 版计划没有核对任何命令（${bare.skipped ? '计划标为跳过' : '计划里没有一步下发设备命令'}），命令树核对一步也没有做，这次不经 Plumb，状态未知；下一步由使用者确认这条用例本来就不下发设备命令`);
    await mkdir(audits, { recursive: true });
    const briefed = await g.run('case-compile', 'fidelity-brief.ts', ['--run', state.plan_dir, '--plans', plans, '--out', audits]);
    if (briefed.code !== 0) return again(`场景保真简报没有生成：${words(briefed)}`);
    return auditApplied(state, c, g, false);
  }
  if (state.judge === 'jev') {
    await mkdir(audits, { recursive: true });
    // Said before the first request of the case is made, whatever comes of the gates: from here on the text of the case is on its way to TypeSafe.
    noteOnce(c, JEV_JUDGE_NOTE);
    const stopWith = (head: string) => (what: string, run: ToolRun): null => { stop(c, `${head}${what}：${words(run)}`); return null; };
    const stopKey = stopWith(JEV_KEY_STOP), stopLocalKey = stopWith(JEV_KEY_LOCAL_STOP), logStopped = stopWith(JEV_LOG_STOP);
    const stopped = (what: string, run: ToolRun): null => (keyUnusable(run) ? stopLocalKey(what, run) : stopKey(what, run));
    // One count for the whole pass of the two gates: the command check answering does not start it over when the audit is then left unanswered,
    // since the next pass asks the commands again. Any other end of a pass (a refusal, a stop, a plan sent back, both answers) does.
    const unanswered = (what: string, run: ToolRun): null => {
      const times = c.jev_unanswered = (c.jev_unanswered ?? 0) + 1;
      if (times >= JEV_UNANSWERED_LIMIT) { delete c.jev_not_before; stop(c, jevSilence(times, run)); return null; }
      // Not asked again before the spacing has passed, counted from the moment this ask came back: retryWaiting leaves the case alone till then.
      const until = c.jev_not_before = (g.now ?? Date.now)() + JEV_ASK_SPACING_MS;
      return wait(c, `${what}暂时做不了：${words(run).slice(0, 1200)}（Jev 连续第 ${times} 次没有答复；${localSecond(until)} 之前不再问；满 ${JEV_UNANSWERED_LIMIT} 次这条用例停下）`);
    };
    const checked = await jevGate(g, 'cmd-verify-plumb.ts', ['--plans', plans, '--run', state.plan_dir, '--audit-out', join(audits, 'jev-commands.jsonl')]);
    // A request log that cannot be written is neither an outage of Jev nor a fault of the plan: the case stops, its plan as it is.
    if (logFailed(checked)) { jevAnswered(c); return logStopped('命令核验', checked); }
    if (unavailable(checked)) return unanswered('命令核验', checked);
    if (keyRefused(checked)) { jevAnswered(c); return stopped('命令核验', checked); }
    const withoutJev = commandsWithoutJev(checked);
    if (withoutJev) noteOnce(c, `命令核验：第 ${c.attempts.write} 版计划有 ${withoutJev.count} 步 Jev 没有给出答复（${withoutJev.reason}），这些步骤只有命令树核对的结论，没有 Jev 的判断`);
    if (checked.code !== 0) return again(`命令核验没有通过：${words(checked)}`);
    const advised = unsettledCommands(checked) - (withoutJev?.undecided ?? 0);
    if (advised > 0) noteOnce(c, `命令核验：第 ${c.attempts.write} 版计划有 ${advised} 步命令由 Jev 判断，一律只作参考，报告里每一步标需人工复核并带 Jev 给的概率；命令树核对不通过的已经挡住`);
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
      if ((await pendingBriefs(audits)).length) return dispatchAudit(c, g);
      if (/^参数无效/.test(words(audited))) return again(`场景保真审计做不了：${words(audited)}`);
      stop(c, `场景保真审计没有做完（Jev）：${words(audited)}`); return null;
    }
    return auditApplied(state, c, g, false);
  }
  const verified = await plumbGate(g, 'cmd-verify-plumb.ts', ['--plans', plans, '--run', state.plan_dir, '--base-url', g.plumb, '--key-stdin']);
  if (unavailable(verified)) return wait(c, `命令核验暂时做不了：${words(verified)}`);
  if (verified.code !== 0) return again(`命令核验没有通过：${words(verified)}`);
  await mkdir(audits, { recursive: true });
  const audited = await plumbGate(g, 'fidelity-plumb.ts', ['--run', state.plan_dir, '--plans', plans, '--briefs', audits, '--base-url', g.plumb, '--key-stdin']);
  if (unavailable(audited)) return wait(c, `场景保真审计暂时做不了：${words(audited)}`);
  if (audited.code !== 0) {
    if ((await pendingBriefs(audits)).length) return dispatchAudit(c, g);
    if (/^参数无效/.test(words(audited))) return again(`场景保真审计做不了：${words(audited)}`);
    stop(c, `场景保真审计没有做完（Plumb）：${words(audited)}`); return null;
  }
  return auditApplied(state, c, g, false);
}

async function pendingBriefs(audits: string): Promise<string[]> {
  const names = await readdir(audits).catch(() => [] as string[]);
  return names.filter((n) => n.endsWith('.brief.json') && !names.includes(n.replace(/\.brief\.json$/, '.verdict.json'))).sort();
}

async function dispatchAudit(c: CaseState, g: Pick<Gates, 'run'>): Promise<Action> {
  const audits = join('cases', c.k, 'audit'), brief = (await pendingBriefs(audits))[0]!;
  c.stage = 'auditing'; c.audits = (c.audits ?? 0) + 1; delete c.pending;
  const task = join('tasks', 'audit', `${c.k}-${c.attempts.write}-${c.audits}.md`);
  const made = await g.run('case-compile', 'task-brief.ts', ['--role', '保真核对', '--case', `${c.plan.index}.json`, '--brief', join(audits, brief), '--out', join(audits, brief.replace(/\.brief\.json$/, '.verdict.json')), '--task-file', task, ...(c.decision ? ['--note', c.decision] : [])]);
  if (made.code !== 0) throw new Error(`生成保真盲审任务失败（${c.autoid}）：${words(made)}`);
  return (c.action = { label: label('audit', c.k), subagent_type: AUDITOR, description: made.stdout.trim() });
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
    return attention.map((row) => String(row.message ?? '')).filter(Boolean).join('；') || '核对结果没有并入';
  } catch { return ''; }
}

async function auditApplied(state: PipelineState, c: CaseState, g: Pick<Gates, 'run'> & Partial<Gates>, afterAudit: boolean): Promise<Action | null> {
  const plans = join('cases', c.k, 'plan'), plan = join(plans, `${c.plan.index}.json`), audits = join('cases', c.k, 'audit');
  const again = async (reason: string) => c.attempts.write >= state.max_attempts ? (stop(c, `脚本编写 ${c.attempts.write} 次仍未通过：${reason}`), null) : dispatchWrite(state, c, g, `上一次没有通过：${reason}`);
  if ((await pendingBriefs(audits)).length) {
    if (!afterAudit) return dispatchAudit(c, g);
    if ((c.audits ?? 0) >= state.max_attempts) { stop(c, `保真盲审 ${c.audits} 次都没有写出判断`); return null; }
    return dispatchAudit(c, g);
  }
  const applied = await g.run('case-compile', 'fidelity-apply.ts', ['--run', state.plan_dir, '--plans', plans, '--briefs', audits]);
  if (applied.code !== 0) return again(`场景保真审计没有通过：${words(applied)}`);
  const refused = auditRefusal(applied);
  if (refused) {
    const unsure = await reviewZoneVerdicts(audits);
    if (unsure.length && (c.audits ?? 0) < state.max_attempts) {
      const kept = (name: string) => join(audits, name.replace(/\.verdict\.json$/, reviewSuffix(state)));
      for (const name of unsure) await rename(join(audits, name), kept(name));
      (c.review ??= []).push(reviewNote(state, c, kept(unsure[0]!)));
      return dispatchAudit(c, g);
    }
    // Decision 218: a plan that changed what the original case demands goes back to its writer; the flow does not stop to ask a person.
    return again(`场景保真审计没有通过：${refused}。落实作者前置状态句的每条前置命令都要带 precondition_source（手册逐字引文）并挂在那条作者步骤上，保真核对才按有来源的前置豁免`);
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
    if (row === current || row.deferred_record || !row.pending || tried >= 2 || !RUNNING.includes(row.stage)) continue;
    // A case Jev left unanswered is not asked before its time: an early pass neither asks nor counts, nor uses up one of this call's two tries.
    if (row.jev_not_before !== undefined && (g.now ?? Date.now)() < row.jev_not_before) continue;
    tried++;
    const action = await advanceGate(state, row, g, false);
    if (action) actions.push(action);
  }
}

async function fill(state: PipelineState, g: Pick<Gates, 'run'> & Partial<Gates>, actions: Action[], failed?: (c: CaseState, error: unknown) => void): Promise<void> {
  const running = () => state.cases.filter((c) => RUNNING.includes(c.stage)).length;
  for (const c of state.cases) {
    if (running() >= state.width) break;
    if (c.stage !== 'accepted') continue;
    let action: Action | null = null;
    try { action = await toWriter(state, c, g); } catch (error) { if (!failed) throw error; failed(c, error); }
    if (action) actions.push(action);
  }
  for (const c of state.cases) {
    if (running() >= state.width) break;
    if (c.stage === 'queued') actions.push(await dispatchRecompose(state, c, g));
  }
}

export function summary(state: PipelineState, actions: Action[]): Step {
  const running = state.cases.filter((c) => RUNNING.includes(c.stage)).map((c) => label(c.stage === 'recomposing' ? 'recompose' : c.stage === 'writing' ? 'write' : 'audit', c.k));
  const ready = state.cases.filter((c) => c.stage === 'ready').map((c) => c.k);
  const stopped = state.cases.filter((c) => c.stage === 'stopped').map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.stopped ?? '', ...(c.retried === state.plan_run ? { retried: true as const } : {}) }));
  const queued = state.cases.filter((c) => c.stage === 'queued' || c.stage === 'accepted').length;
  const excluded = state.cases.filter((c) => c.stage === 'excluded').map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.excluded ?? '' }));
  const allDone = !running.length && !queued && !actions.length;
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
  return { actions, running, ready, stopped, queued, all_done: allDone, message, ...(waiting.length ? { waiting } : {}), ...(excluded.length ? { excluded } : {}) };
}

async function saveState(path: string, state: PipelineState) {
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  await rename(temporary, path);
}

function advanceGate(state: PipelineState, c: CaseState, g: Gates, finished: boolean): Promise<Action | null> {
  if (c.stage === 'recomposing') return recomposeEnded(state, c, g, finished);
  if (c.stage === 'writing') return writeEnded(state, c, g, finished);
  return auditApplied(state, c, g, true);
}

export async function next(state: PipelineState, finished: string, g: Gates, defer = false): Promise<Step> {
  const match = /^(重组|编写|审计) (\d+)$/.exec(finished.trim());
  if (!match) throw new ExitFailure('invalid_parameters', `--finished 写派发时的标签，形如“重组 03”“编写 03”或“审计 03”（看到 ${finished.slice(0, 40)}）`, '传入正确标签后重试', { exitCode: SYSEXITS.EX_USAGE });
  const c = state.cases.find((row) => row.k === match[2]);
  const expected: Stage = match[1] === '重组' ? 'recomposing' : match[1] === '编写' ? 'writing' : 'auditing';
  if (!c || c.stage !== expected || c.deferred_record) throw new CallFailure('invalid_parameters', `标签 ${finished} 对不上：${c ? `这一条现在是 ${c.stage}` : '没有这一条'}`, '核对状态文件里的阶段和序号后重试');
  if (defer && expected !== 'recomposing') throw new CallFailure('invalid_parameters', `--defer yes 收到 --finished ${finished}，只适用于重组标签`, '核对状态文件里的阶段和序号后重试');
  const actions: Action[] = [];
  const grouped = defer || state.cases.some(row => row.deferred_record);
  const action = grouped && expected === 'recomposing' ? await recomposeEnded(state, c, g, true, true) : await advanceGate(state, c, g, true);
  if (action) actions.push(action);
  if (defer) return summary(state, actions);
  if (grouped) await flushRecomposed(state, g, actions);
  await retryWaiting(state, c, g, actions);
  await promoteAccepted(state, await latestAnswer(state));
  await fill(state, g, actions);
  return summary(state, actions);
}

const labelOf = (c: CaseState) => label(c.stage === 'recomposing' ? 'recompose' : c.stage === 'writing' ? 'write' : 'audit', c.k);

export async function resume(state: PipelineState, g: Gates, reassign?: string): Promise<Step> {
  // A plain status read can overlap active writers. Only the workflow knows which assignments it will relaunch.
  const writers = state.cases.filter(c => c.stage === 'writing' && !c.pending);
  const selected = reassign === 'all' ? writers.map(c => c.k) : reassign?.split(',') ?? [];
  if (new Set(selected).size !== selected.length || selected.some(k => !/^\d+$/.test(k) || !writers.some(c => c.k === k)))
    throw new CallFailure('invalid_parameters', `resume --case 收到 ${JSON.stringify(reassign)}`, `只允许 all 或本次重派的编写序号（${writers.map(c => c.k).join('、') || '无'}），多个序号用逗号分隔，不能重复`);
  const fresh: Action[] = [];
  // An explicit retry of a writer only needs the existing assignments and their local files.
  if (reassign === undefined || reassign === 'all') {
    await flushRecomposed(state, g, fresh);
    await retryWaiting(state, null, g, fresh);
    await promoteAccepted(state, await latestAnswer(state));
    await fill(state, g, fresh);
  }
  const running = state.cases.filter((c) => RUNNING.includes(c.stage) && !c.pending);
  const lost = running.filter((c) => c.action?.label !== labelOf(c));
  if (lost.length) throw new CallFailure('invalid_parameters', `这份状态没有记下 ${lost.map(labelOf).join('、')} 派出的任务：不能接着派，从 init 重新开始`, '用 pipeline.ts init 重新建状态文件后重试');
  const step = summary(state, running.map((c) => c.action!));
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
  if (c.stage === 'excluded') throw new CallFailure('invalid_parameters', `${c.k} 不在交付用的自动化用例 Excel 里（${c.excluded ?? '没有通过上机'}），不再重写；它照实进报告`, '继续后续步骤');
  if (c.stage !== 'stopped' && c.stage !== 'ready') throw new CallFailure('invalid_parameters', `${c.k} 现在是 ${c.stage}，子代理还在做；只有停下的和已就绪的条目能 retry`, '等待当前步骤结束后再试');
  if (c.stage === 'stopped' && c.retried === state.plan_run) throw new CallFailure('invalid_parameters', `${c.k} 在这次脚本编写运行里 retry 过一次又停下，不再 retry`, '等待其余条目结束后由 reopen 排除这一条');
  if (!decision.trim()) throw new ExitFailure('invalid_parameters', '--note 写对这一条的决定或 Hub 退回它的原话', '补充 --note 内容后重试', { exitCode: SYSEXITS.EX_USAGE });
  // A state written before decision 218 may hold a case that waited for a person's ruling. Nobody rules any more: it is retried as any stopped
  // case, and its writer is told what the audit found instead of being promised a ruling.
  const legacy = c as CaseState & { conflict?: unknown; user_ruling?: unknown }, waitedForRuling = legacy.conflict !== undefined;
  delete legacy.conflict; delete legacy.user_ruling;
  if (c.stage === 'ready') {
    c.decision = decision.trim().slice(0, NOTE_CHARS); c.stage = 'accepted'; c.attempts.write = 0; delete c.ready_sha256; delete c.pending;
    const again: Action[] = [];
    await fill(state, g, again);
    return summary(state, again);
  }
  const atAudit = (c.stopped ?? '').startsWith('场景保真审计没有做完') && existsSync(join('cases', c.k, 'plan', `${c.plan.index}.json`));
  // A case that Jev's refused key, Jev's silence or a request log that could not be written stopped has a plan that is not at fault: it goes back to its gates, which the next resume
  // runs again (with the new key, or when Jev answers), and its count of unanswered asks starts over.
  const kept = existsSync(join('cases', c.k, 'plan', `${c.plan.index}.json`));
  const atKey = ((c.stopped ?? '').startsWith(JEV_KEY_STOP) || (c.stopped ?? '').startsWith(JEV_KEY_LOCAL_STOP)) && kept, atSilence = (c.stopped ?? '').startsWith(JEV_SILENCE_STOP) && kept, atLog = (c.stopped ?? '').startsWith(JEV_LOG_STOP) && kept;
  c.decision = decision.trim().slice(0, NOTE_CHARS); c.carry = waitedForRuling ? '上一版计划改了原始用例要求的做法，场景保真审计没有通过；照原始用例的要求重写，不改作者的条件' : c.stopped; delete c.stopped; c.regated = false; c.retried = state.plan_run; jevAnswered(c);
  if (atKey || atSilence || atLog) { delete c.carry; c.stage = 'writing'; c.pending = atKey ? 'Jev 的密钥已换过：命令核验和场景保真审计重做，计划没有改' : atLog ? 'Jev 的请求记录已能写：命令核验和场景保真审计重做，计划没有改' : 'Jev 再问一次：命令核验和场景保真审计重做，计划没有改'; return summary(state, []); }
  const actions: Action[] = [];
  if (atAudit) {
    const action = await auditApplied(state, c, g, false);
    if (action) actions.push(action);
    await fill(state, g, actions);
    return summary(state, actions);
  }
  if (c.attempts.write === 0 && !c.record_accepted) { c.stage = 'queued'; c.attempts.recompose = 0; } else { c.stage = 'accepted'; c.attempts.write = 0; }
  await fill(state, g, actions);
  return summary(state, actions);
}

export interface Reworked extends Step { round: number; carried: string[]; reworked: string[]; gave_up: Array<{ label: string; reason: string }> }

async function deviceRows(returnsDir: string, planRun?: string) {
  let index: unknown;
  try { index = JSON.parse(await readFile(join(returnsDir, 'index.json'), 'utf8')); } catch { throw new CallFailure('not_found', `--returns ${returnsDir} 里没有 index.json；写 download-returns.ts 存回传的那个目录`, '传入有效回传目录后重试'); }
  const jobs = isRecord(index) && Array.isArray(index.jobs) ? index.jobs.filter(isRecord) : [];
  const ran = ranJob(jobs);
  if (!ran) {
    const last = jobs.at(-1);
    const why = last && Array.isArray(last.missing_facts) ? last.missing_facts.filter(isRecord).map((f) => String(f.fact ?? '')).filter(Boolean).join('；') : '';
    throw new CallFailure('invalid_parameters', `${returnsDir} 里没有一轮上机的结果：这次上机没有发到设备${why ? `（${why.slice(0, 400)}）` : ''}，不算一轮上机，也不返工`, '按 missing_facts 处理后再重交或重开');
  }
  return readBatchReturns(returnsDir, planRun, index);
}

const missingReturn = (dir: string, autoid: string) => new CallFailure('invalid_parameters', `${dir} 的这一轮上机里没有唯一条目 ${autoid}`, '核对回传目录与当前编译运行后重试');

type Carried = Map<string, { autoid?: string; file?: string; sha256?: string }>;

function recordedAutoid(open: Record<string, unknown>): string | undefined {
  if (open.autoid === undefined) return undefined;
  if (typeof open.autoid !== 'string' || !open.autoid.trim()) throw new CallFailure('invalid_parameters', '--open 里的 autoid 不能为空；--open 写 open-compile.ts 写的文件，不手改', '重新运行 open-compile.ts 生成开运行记录');
  return open.autoid.trim();
}

function stepFailure(what: string, run: ToolRun): CallFailure {
  const code = (run.code >= 64 ? run.code : SYSEXITS.EX_DATAERR) as SysExitCode;
  return new ExitFailure(code === SYSEXITS.EX_UNAVAILABLE ? 'temporarily_unavailable' : code === SYSEXITS.EX_NOPERM || code === SYSEXITS.EX_CONFIG ? 'permission_denied' : code === SYSEXITS.EX_TEMPFAIL ? 'occupied' : 'invalid_parameters', `${what}：${words(run) || '没有输出'}`, '按错误信息处理后重试', { exitCode: code });
}

async function newPlanRun(state: PipelineState, open: Record<string, unknown>, base: string, exclude: string[], what: string, g: Gates): Promise<{ target: string; planDir: string; openFile: string }> {
  const planDir = join(base, 'plan-run'), openFile = join(base, 'open-compile.json'), scopeFile = join(base, 'compile-scope.json');
  const autoid = recordedAutoid(open);
  const scope = recordedScope(open), left = [...new Set([...recordedExclude(open), ...exclude])];
  if (autoid && (scope || left.length)) throw new CallFailure('invalid_parameters', '--open 里的 autoid 与 scope/exclude 互斥；--open 写 open-compile.ts 写的文件，不手改', '重新生成单一模式开运行记录');
  if (scope) { await mkdir(base, { recursive: true }); await writeFile(scopeFile, JSON.stringify(scope, null, 2) + '\n'); }
  const names = recordedNames(open);
  const opened = await g.run('case-compile', 'open-compile.ts', ['--hub', g.hub, ...(state.judge === 'model' || state.judge === 'jev' ? ['--judge', state.judge] : ['--plumb', g.plumb]), '--subject', String(open.subject), '--product', String(open.product), '--build', String(open.build), '--booking', String(open.booking), ...recordedBooking(open), ...names, ...(autoid ? ['--autoid', autoid] : [...(scope ? ['--scope', scopeFile] : []), ...(left.length ? ['--exclude', left.join(',')] : [])]), '--recompose-run', String(open.recompose_run), '--recompose-record', String(open.recompose_record), '--out', openFile], standardInput(state, g));
  if (opened.code !== 0 || !existsSync(openFile)) throw stepFailure(`${what}没有开成`, opened);
  const target = String(((await readJson(openFile)) as Record<string, unknown>).plan_run ?? '');
  if (!target || target === state.plan_run) throw new CallFailure('invalid_parameters', `open-compile.ts 没有给出新的脚本编写运行（看到 ${target || '空'}）`, '核对开运行记录后重试');
  const history = join(dirname(state.plan_history?.[0]?.dir ?? state.plan_dir), HISTORY_DIRECTORY);
  const got = await g.run('case-compile', 'download-run.ts', ['--hub', g.hub, '--run', target, '--out', planDir, '--history-reuse', history], `${g.token}\n`);
  if (got.code !== 0 || !existsSync(join(planDir, 'run.json'))) throw stepFailure(`${what} ${target} 没有下载下来`, got);
  return { target, planDir, openFile };
}

async function carryPlans(state: PipelineState, base: string, planDir: string, which: string[], g: Pick<Gates, 'run'>): Promise<Carried> {
  const carry = await g.run('case-compile', 'carry-plans.ts', ['--source', state.plan_dir, '--target', planDir, '--plans', join(base, 'carried'), '--source-plans', join(base, 'source-plans'), ...which]);
  if (carry.code !== 0) throw new CallFailure('invalid_parameters', `结转没有做成：${words(carry)}`, '修正结转条件后重试');
  const manifest = JSON.parse(carry.stdout.slice(carry.stdout.indexOf('{'))) as { carried?: Array<{ autoid?: string; file?: string; sha256?: string }> };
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
  if (recorded !== chosen) throw new CallFailure('invalid_parameters', `--open 记的判断方式是 ${recorded}，这次编译的状态文件里是 ${chosen}；--open 写这一轮用的 open-compile 文件，不手改`, '使用本次运行匹配的开运行记录');
  if (open.plan_run !== state.plan_run) throw new CallFailure('invalid_parameters', `--open 写这一轮用的 open-compile 文件（它的脚本编写运行应是 ${state.plan_run}）；新的那个由本工具开`, '传入当前轮次的开运行记录');
  for (const field of ['subject', 'product', 'build', 'booking', 'recompose_run', 'recompose_record']) if (typeof open[field] !== 'string' || !open[field]) throw new CallFailure('invalid_parameters', `--open 不是 open-compile.ts 写的文件（缺 ${field}）`, '使用 open-compile.ts 写出的开运行记录');
  const autoid = recordedAutoid(open);
  const scope = recordedScope(open);
  const left = recordedExclude(open);
  if (autoid && (scope || left.length)) throw new CallFailure('invalid_parameters', '--open 里的 autoid 不能和 scope 或 exclude 一起写；--open 写 open-compile.ts 写的文件，不手改', '重新生成单条开运行记录');
  recordedNames(open); recordedBooking(open);
}

// Carry the original scope and exclusions into the next round.
function recordedScope(open: Record<string, unknown>): { words: string; cases: string[] } | null {
  const scope = open.scope;
  if (scope === undefined) return null;
  if (!isRecord(scope) || typeof scope.words !== 'string' || !Array.isArray(scope.cases) || scope.cases.some((v) => typeof v !== 'string')) throw new CallFailure('invalid_parameters', '--open 里的 scope 不是 {"words":"…","cases":[…]} 的形状；--open 写 open-compile.ts 写的文件，不手改', '重新生成开运行记录');
  return { words: scope.words, cases: scope.cases as string[] };
}
const RECORDED_NAMES = ['version', 'contract', 'inventory', 'profile'] as const;
function recordedNames(open: Record<string, unknown>): string[] {
  const options: string[] = [];
  for (const name of RECORDED_NAMES) {
    const value = open[name];
    if (name === 'version' && value === undefined) continue;
    if (name !== 'version' && (typeof value !== 'string' || !/^doc:doc:[a-z][a-z0-9-]{0,63}@[0-9a-f]{64}$/.test(value))) throw new CallFailure('invalid_parameters', `--open 里的 ${name} 缺少冻结的文档修订，请使用本次开编译记录`, '重新开编译记录后重试');
    if (typeof value !== 'string' || !value) throw new CallFailure('invalid_parameters', `--open 里的 ${name} 不是版本线的名字；--open 写 open-compile.ts 写的文件，不手改`, '使用开运行记录原件');
    options.push(`--${name}`, value);
  }
  return options;
}
function recordedBooking(open: Record<string, unknown>): string[] {
  const acquired = open.booking_acquired;
  if (acquired === undefined) return [];
  if (acquired !== true) throw new CallFailure('invalid_parameters', '--open 里的 booking_acquired 不是 true；--open 写 open-compile.ts 写的文件，不手改', '使用 open-compile.ts 写出的开运行记录');
  return ['--booking-acquired', 'yes'];
}
function recordedExclude(open: Record<string, unknown>): string[] {
  const left = open.exclude;
  if (left === undefined) return [];
  if (!Array.isArray(left) || left.some((v) => typeof v !== 'string')) throw new CallFailure('invalid_parameters', '--open 里的 exclude 不是 autoid 的列表；--open 写 open-compile.ts 写的文件，不手改', '使用 open-compile.ts 写出的开运行记录');
  return left as string[];
}

async function takeCarried(state: PipelineState, cases: CaseState[], carriedBy: Carried, g: Gates, actions: Action[]): Promise<{ carried: string[]; regated: number }> {
  const carried: string[] = [], regate: CaseState[] = [];
  for (const c of cases) {
    const row = carriedBy.get(c.autoid);
    if (row?.file && row.sha256) {
      const kept = join('cases', c.k, 'ready', `${c.plan.index}.json`);
      await copyFile(row.file, kept); await copyFile(row.file, join('cases', c.k, 'plan', `${c.plan.index}.json`));
      c.ready_sha256 = await sha256File(kept); carried.push(c.k);
    } else regate.push(c);
  }
  for (const c of regate) { c.stage = 'writing'; delete c.ready_sha256; const action = await writeEnded(state, c, g, true); if (action) actions.push(action); }
  return { carried, regated: regate.length };
}

const exclude = (c: CaseState, why: string) => { c.stage = 'excluded'; c.excluded = why; delete c.pending; };

async function stageCarriedRun(
  state: PipelineState, open: Record<string, unknown>, base: string, exclude: string[], label: string,
  members: CaseState[], carryArgs: string[], g: Gates, prepareExtra?: () => Promise<void>,
): Promise<{ opened: { target: string; planDir: string; openFile: string }; carriedBy: Carried }> {
  await mkdir(base, { recursive: true });
  try {
    const opened = await newPlanRun(state, open, base, exclude, label, g);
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
  if (!members.length) { for (const c of out) exclude(c, why(c)); return done(`共有 ${state.cases.length} 条，全部未通过上机验证，没有可交付的自动化用例`); }
  const n = (state.volume?.n ?? 0) + 1, base = join(workRoot(state), `deliver-${n}`);
  if (existsSync(base)) throw new ExitFailure('occupied', `${base} 已经存在：第 ${n} 次交付用的上机验证已经开过`, '继续未完成的交付用的上机验证步骤', { exitCode: SYSEXITS.EX_TEMPFAIL });
  const excluded = [...state.cases.filter((c) => c.stage === 'excluded'), ...out].map((c) => c.autoid);
  const { opened, carriedBy } = await stageCarriedRun(state, open, base, excluded, '交付用的上机验证的脚本编写运行', members, ['--exclude', excluded.join(',')], g);
  await switchRun(state, opened.target, opened.planDir, opened.openFile);
  state.volume = { n };
  for (const c of out) exclude(c, why(c));
  const actions: Action[] = [];
  const { carried, regated } = await takeCarried(state, members, carriedBy, g, actions);
  const step = summary(state, actions);
  const message = `第 ${n} 次交付用的上机验证：${out.length} 条不放进自动化用例 Excel（${out.map((c) => c.k).join('、')}），${carried.length} 条已原样结转到新开的脚本编写运行 ${opened.target}（${opened.openFile}）${regated ? `，${regated} 条重新过关口` : ''}。${step.message}`;
  return { ...step, message, round: n, carried, reworked: [], gave_up: out.filter((c) => c.gave_up).map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.gave_up! })) };
}

export async function rework(state: PipelineState, open: Record<string, unknown>, returnsDir: string, notesDir: string | undefined, g: Gates): Promise<Reworked> {
  const inPlay = state.cases.filter((c) => c.stage !== 'excluded');
  const unfinished = inPlay.filter((c) => c.stage !== 'ready');
  if (unfinished.length) throw new CallFailure('invalid_parameters', `还有 ${unfinished.length} 条不是就绪（${unfinished.map((c) => c.k).join('、')}）；返工在一轮上机回来之后做`, '等待所有条目完成后重试');
  if (state.volume?.result) throw new CallFailure('invalid_parameters', state.volume.result === 'passed' ? `交付用的自动化用例 Excel 已经整份上机验证正确，不再返工：共有 ${state.cases.length} 条（其中 ${state.cases.length - inPlay.length} 条不放进这份 Excel）` : `交付用的自动化用例 Excel 两次上机验证都没有整份正确，上机验证到此为止（共 ${state.cases.length} 条）`, '直接组装交付目录');
  checkOpen(state, open);
  const rows = await deviceRows(returnsDir, state.plan_run);
  // Check coverage before charging any case for this round.
  for (const c of inPlay) if (!rows.has(c.autoid)) throw missingReturn(returnsDir, c.autoid);
  const blamed = culprits([...rows.values()].map(({ row }) => row));
  const failed: CaseState[] = [];
  for (const c of inPlay) {
    const { row } = rows.get(c.autoid)!;
    if (!state.volume && (!unjudged(row) || blamed.has(c.autoid))) c.device_rounds = (c.device_rounds ?? 0) + 1;
    c.device_passed = row.verdict === 'pass';
    if (failedRow(row, blamed)) failed.push(c);
  }
  for (const c of failed) {
    const pReady = join('cases', c.k, 'ready', `${c.plan.index}.json`), pPlan = join('cases', c.k, 'plan', `${c.plan.index}.json`);
    const rawPlan = await readJson(existsSync(pReady) ? pReady : pPlan).catch(() => null);
    const lowered = rawPlan && isPlanIr(rawPlan) ? await resolvePlanWithRunDir(rawPlan, state.plan_dir).catch(() => null) : null;
    const rejections = extractPriorDeviceRejections({ returnsIndex: rows.get(c.autoid)!.index, caseIds: new Set([c.autoid, c.plan.item, c.recompose.item].filter(Boolean)), priorPlanRaw: lowered && lowered.ok ? lowered.value : rawPlan, round: c.device_rounds ?? 1 });
    for (const r of rejections) {
      const list = (c.prior_rejections ??= []);
      if (!list.some((x) => x.round === r.round && x.source === r.source && x.normalized_command === r.normalized_command)) list.push(r);
    }
  }
  const round = Math.max(1, ...state.cases.map((c) => c.device_rounds ?? 0)) + 1;
  const gaveUp = failed.filter((c) => (c.device_rounds ?? 0) >= MAX_ROUNDS);
  const verdictOf = (c: CaseState) => String(rows.get(c.autoid)!.row.verdict);
  for (const c of gaveUp) c.gave_up = `上机 ${c.device_rounds} 轮仍未通过（最后一轮判定 ${verdictOf(c)}）`;
  const done = (message: string): Reworked => ({ ...summary(state, []), message, round, carried: [], reworked: [], gave_up: gaveUp.map((c) => ({ label: `${c.k} ${c.autoid}`, reason: c.gave_up! })) });
  if (state.volume) {
    const notPassed = inPlay.filter((c) => verdictOf(c) !== 'pass');
    if (!notPassed.length) {
      state.volume.result = 'passed';
      return done(`交付用的自动化用例 Excel 整份上机验证正确：${inPlay.length} 条在同一次上机验证里逐条正确${state.cases.length - inPlay.length ? `（另有 ${state.cases.length - inPlay.length} 条不放进这份 Excel）` : ''}`);
    }
    if (state.volume.n >= MAX_VOLUMES) {
      state.volume.result = 'failed';
      return done(`第 ${state.volume.n} 次交付用的上机验证仍有 ${notPassed.length} 条没有通过（${notPassed.map((c) => c.k).join('、')}），上机验证到此为止：没有整份核对正确的交付用自动化用例 Excel`);
    }
    const out = failed.length ? failed : notPassed, verified = state.volume.n;
    return openVolume(state, open, inPlay, out, (c) => `交付用的上机验证第 ${verified} 次${failed.length ? '没有通过' : '的报告不完整、没有结论'}（判定 ${verdictOf(c)}）`, g, done, !failed.length);
  }
  if (!failed.length) {
    const unsettled = inPlay.filter((c) => verdictOf(c) !== 'pass');
    if (!unsettled.length) return done(`这一轮上机验证 ${inPlay.length} 条全部通过${state.cases.length - inPlay.length ? `（另有 ${state.cases.length - inPlay.length} 条不放进自动化用例 Excel）` : ''}，没有要返工的`);
    return openVolume(state, open, inPlay, unsettled, (c) => `上机第 ${round - 1} 轮的报告不完整、没有结论（判定 ${verdictOf(c)}）`, g, done, true);
  }
  if (gaveUp.length) return openVolume(state, open, inPlay, failed, (c) => c.gave_up ?? `上机第 ${c.device_rounds} 轮没有通过（判定 ${verdictOf(c)}），同一轮已有条目用完 ${MAX_ROUNDS} 轮，不再开返工轮`, g, done);
  const pending = await reworkConflicts({
    hub: g.hub, token: g.token, planRun: state.plan_run, notesDir,
    failed: failed.map(c => ({ autoid: c.autoid, index: c.plan.index, round: (c.prior?.length ?? 0) + 1, returns: rows.get(c.autoid)!.index })),
  });
  const conflicts = failed.filter(c => pending.has(c.autoid));
  const rewrite = failed.filter(c => !pending.has(c.autoid));
  if (!rewrite.length) return openVolume(state, open, inPlay, conflicts, () => CLOSING.author_conflict, g, done);
  const remaining = inPlay.filter(c => !pending.has(c.autoid));
  const excluded = state.cases.filter(c => c.stage === 'excluded' || pending.has(c.autoid)).map(c => c.autoid);
  const base = join(workRoot(state), `rework-${round}`), priorPlans = join(base, 'prior-plans');
  if (existsSync(base)) throw new ExitFailure('occupied', `${base} 已经存在：第 ${round} 轮返工已经开过`, '从当前返工目录继续', { exitCode: SYSEXITS.EX_TEMPFAIL });
  const noticed = new Map<CaseState, string[]>();
  const { opened, carriedBy } = await stageCarriedRun(state, open, base, excluded, '新的脚本编写运行', remaining, ['--rework', rewrite.map((c) => c.autoid).join(',')], g, async () => {
    await mkdir(priorPlans, { recursive: true });
    // The writer reads the plan that ran with its long names as the length placeholders they were made from: a name read from expanded text is copied by hand, and a hand-copied length goes wrong unnoticed. The other copies keep their bytes.
    for (const c of rewrite) {
      await writeFile(join(priorPlans, `${c.plan.index}.json`), collapseJsonText(JSON.stringify({ ...((await readJson(join('cases', c.k, 'ready', `${c.plan.index}.json`))) as Record<string, unknown>), plan_run: state.plan_run }, null, 1) + '\n'));
      const ran = await g.run('case-compile', 'check-plan.ts', ['--file', join('cases', c.k, 'plan', `${c.plan.index}.json`), '--run', state.plan_dir]).catch(() => null);
      try { const said: unknown = JSON.parse(ran?.stdout.trim().split(/\r?\n/).pop() ?? 'null'); if (isRecord(said) && Array.isArray(said.advice)) noticed.set(c, said.advice.filter((line): line is string => typeof line === 'string').slice(0, 4)); } catch { }
    }
  });
  await switchRun(state, opened.target, opened.planDir, opened.openFile);
  for (const c of conflicts) exclude(c, CLOSING.author_conflict);
  for (const c of rewrite) {
    const notes = notesDir && existsSync(join(notesDir, `${c.plan.index}.json`)) ? notesDir : undefined;
    const kept = notes ? await readJson(join(notes, `${c.plan.index}.json`)).catch(() => null) : null;
    const cause = isRecord(kept) && isRecord(kept.cases) && isRecord(kept.cases[c.autoid]) ? (kept.cases[c.autoid] as Record<string, unknown>).attribution : undefined;
    (c.prior ??= []).push({ plans: priorPlans, returns: rows.get(c.autoid)!.dir, ...(notes ? { notes } : {}), ...(isAttribution(cause) ? { attribution: cause } : {}) });
    c.stage = 'accepted'; c.attempts.write = 0; delete c.ready_sha256; delete c.pending;
    const facts = noticed.get(c) ?? [];
    c.carry = `上机第 ${c.device_rounds} 轮没有通过（判定 ${verdictOf(c)}）；这一轮跑的计划、设备回传和失败分析见任务文件${facts.length ? `。这份计划自检时看到的事实：${facts.join('；')}` : ''}`.slice(0, NOTE_CHARS);
  }
  const actions: Action[] = [];
  const { carried } = await takeCarried(state, remaining.filter((c) => !rewrite.includes(c)), carriedBy, g, actions);
  await fill(state, g, actions, (c, error) => stop(c, `第 ${round} 轮的编写任务没有生成：${error instanceof Error ? error.message : String(error)}`));
  const step = summary(state, actions);
  const message = `第 ${round} 轮返工：新开脚本编写运行 ${opened.target}（${opened.openFile}），${carried.length} 条通过的已结转，${rewrite.length} 条没通过的带着上一轮计划和设备回传重新派编写。${step.message}`;
  return { ...step, message, round, carried, reworked: rewrite.map((c) => c.k), gave_up: [] };
}

async function refusedCases(state: PipelineState, path: string): Promise<Map<CaseState, string>> {
  let value: unknown;
  try { value = await readJson(path); } catch { throw new CallFailure('invalid_parameters', `--refused ${path} 读不出 JSON；写合并工具在它的输出目录里写的 refused.json`, '传入有效的 refused.json 后重试'); }
  if (!isRecord(value) || value.plan_run !== state.plan_run || !Array.isArray(value.cases)) throw new CallFailure('invalid_parameters', `--refused ${path} 不是这一轮合并写的（它的脚本编写运行应是 ${state.plan_run}）`, '传入与当前脚本编写运行匹配的 refused.json');
  const named = new Map<CaseState, string>();
  for (const row of value.cases.filter(isRecord)) {
    const c = state.cases.find((x) => x.plan.item === String(row.item));
    if (!c || c.stage !== 'ready') throw new CallFailure('invalid_parameters', `--refused 里的条目 ${String(row.item)}${c ? ` 现在是 ${c.stage}，不是就绪的` : ' 不在这次编译里'}`, '核对 refused.json 中的条目编号后重试');
    named.set(c, [named.get(c), String(row.words ?? '')].filter(Boolean).join('；'));
  }
  if (!named.size) throw new CallFailure('invalid_parameters', `--refused ${path} 里没有被拒的条目`, '传入包含被拒条目的 refused.json 后重试');
  return named;
}

/** A reopen after a writer stopped is still pre-dispatch. A rework or a lost merge receipt is not. */
async function resizeScope(state: PipelineState, statePath: string, g: Gates): Promise<boolean> {
  const { root: rootFile, plans } = state.capacity_check!;
  const root = await readJson(rootFile);
  const refuse = () => new CallFailure('invalid_parameters', '无法确认这份计划尚未进入脚本合并，不能重分范围', '核对已提交的计划和上机记录');
  if (!isRecord(root) || !isRecord(root.selection) || state.volume ||
      state.cases.some(c => c.device_rounds || c.prior?.length || (c.stage !== 'ready' && c.stage !== 'excluded'))) throw refuse();
  for (const dir of roundDirectories(state)) if ((await readdir(dir)).some(name => name.startsWith('merge-') || name.startsWith('returns-'))) throw refuse();
  const selection = root.selection as Selection;
  const index = await readSchedule(rootFile) ?? initialSchedule(root, selection);
  if (JSON.stringify(activeScope(index).scope.cases) !== JSON.stringify(state.cases.map(c => c.autoid))) throw refuse();
  const origin = parseHubOrigin(g.hub);
  for (const run of [state.plan_run, ...(state.plan_history ?? []).map(p => p.run)]) {
    if (!RUN_ID.test(run)) throw refuse();
    const base = origin + '/run-export/' + run;
    const get = async (suffix: string) => JSON.parse(Buffer.from(await getRetrying(base + suffix, g.token)).toString('utf8'));
    const exported = await get('/run');
    if (exported?.schema !== 'run-export@1' || exported.run?.run !== run || !String(exported.run.pack).startsWith('case-compile@') ||
        exported.run.predecessor !== index.booking || exported.run.product !== index.product || exported.run.build !== index.build ||
        !exported.run.sources?.some((s: unknown) => isRecord(s) && s.slot === 'subject' && s.reference === index.source)) throw refuse();
    if (run === state.plan_run) {
      const remaining = state.cases.filter(c => c.stage === 'ready').map(c => c.autoid);
      const omitted = state.cases.filter(c => c.stage === 'excluded');
      if (!Array.isArray(exported.run.items) || JSON.stringify(exported.run.items.map((item: { fields?: { autoid?: string } }) => item.fields?.autoid)) !== JSON.stringify(remaining) ||
          omitted.some(c => !exported.run.parameters?.exclude?.includes(c.autoid))) throw refuse();
    }
    // An authorized full export has a distinct 409 only when no submission was accepted.
    try { await getRetrying(base, g.token); throw refuse(); }
    catch (e) { if (!(e instanceof HubReplyError && e.status === 409)) throw e; }
    if (parseSuccessors(await get('/successors'), run).length || parseRunJobs(await get('/jobs'), run).length) throw refuse();
  }
  const ready = state.cases.filter(c => c.stage === 'ready');
  for (const c of ready) if (!c.ready_sha256 || c.ready_sha256 !== await sha256File(join(plans, c.plan.index + '.json'))) throw refuse();
  const { groups, oversized } = await assessPlannedScopes({ planDir: state.plan_dir, planRun: state.plan_run, plans, cases: ready.map(c => c.autoid) });
  delete state.capacity_check;
  if (oversized.length) {
    for (const item of oversized) {
      const c = ready.find(c => c.autoid === item.autoid)!;
      c.oversized = { ...item, plan_run: state.plan_run, sha256: c.ready_sha256!, file: join('cases', c.k, 'ready', c.plan.index + '.json') };
    }
    return false;
  }
  if (groups.length < 2) throw refuse();
  const occupied = new Set(existsSync(SCOPES) ? await readdir(SCOPES) : []);
  const excluded = new Set(state.cases.filter(c => c.stage === 'excluded').map(c => c.autoid));
  const source = { state: statePath, sha256: digest(await readFile(statePath)), plan_run: state.plan_run, recompose_run: state.recompose_run };
  splitScope(index, groups, selection.groups.length, occupied, excluded.size ? { source, excluded } : undefined);
  validateSchedule(index, root);
  await saveSchedule(index);
  return true;
}

export async function reopen(state: PipelineState, open: Record<string, unknown>, refusedFile: string | undefined, g: Gates): Promise<Step> {
  if (state.volume?.result) throw new CallFailure('invalid_parameters', `交付用的上机验证已经结束，不再重开`, '直接组装交付目录');
  checkOpen(state, open);
  const busy = state.cases.filter((c) => c.stage !== 'ready' && c.stage !== 'stopped' && c.stage !== 'excluded');
  if (busy.length) throw new CallFailure('invalid_parameters', `还有 ${busy.length} 条没走完流水线（${busy.map((c) => c.k).join('、')}）；等它们结束再新开`, '等待所有条目走完流水线后再试');
  const untried = state.cases.filter((c) => c.stage === 'stopped' && c.retried !== state.plan_run);
  if (untried.length) throw new CallFailure('invalid_parameters', `${untried.map((c) => c.k).join('、')} 停下后还没有 retry 过`, '对停下条目先执行 retry 再重试');
  const refused = refusedFile === undefined ? new Map<CaseState, string>() : await refusedCases(state, refusedFile);
  const out = state.cases.filter((c) => c.stage === 'stopped' || (c.stage === 'ready' && c.oversized)), members = state.cases.filter((c) => c.stage === 'ready' && !c.oversized);
  const why = (c: CaseState) => c.oversized ? capacityReason(c.oversized) : `retry 后仍停下：${c.stopped ?? ''}`.slice(0, NOTE_CHARS);
  if (!members.length) {
    for (const c of out) exclude(c, why(c));
    if (out.some(c => c.oversized)) return summary(state, []);
    return { ...summary(state, []), message: `retry 后又停下的 ${out.length} 条（${out.map((c) => c.k).join('、')}）不进这次编译，没有就绪的计划可以合并` };
  }
  let n = 1;
  while (existsSync(join(workRoot(state), `reopen-${n}`))) n++;
  const base = join(workRoot(state), `reopen-${n}`), excluded = [...state.cases.filter((c) => c.stage === 'excluded'), ...out].map((c) => c.autoid);
  const carryArgs = [...(excluded.length ? ['--exclude', excluded.join(',')] : []), ...(refused.size ? ['--rework', [...refused.keys()].map((c) => c.autoid).join(',')] : [])];
  const { opened, carriedBy } = await stageCarriedRun(state, open, base, excluded, '新的脚本编写运行', members, carryArgs, g);
  await switchRun(state, opened.target, opened.planDir, opened.openFile);
  for (const c of out) exclude(c, why(c));
  for (const [c, words] of refused) { c.decision = `Hub 在脚本合并运行里的原话：${words}`.slice(0, NOTE_CHARS); c.stage = 'accepted'; c.attempts.write = 0; delete c.ready_sha256; delete c.pending; }
  const actions: Action[] = [];
  const { carried, regated } = await takeCarried(state, members.filter((c) => !refused.has(c)), carriedBy, g, actions);
  await fill(state, g, actions, (c, error) => stop(c, `新开运行后的编写任务没有生成：${error instanceof Error ? error.message : String(error)}`));
  const step = summary(state, actions);
  const message = `新开脚本编写运行 ${opened.target}（${opened.openFile}）：${carried.length} 条就绪的计划已原样结转${regated ? `，${regated} 条重新过关口` : ''}${refused.size ? `，${refused.size} 条带着 Hub 的原话重新派编写` : ''}${out.length ? `；retry 后又停下的 ${out.length} 条不进这次编译（${out.map((c) => c.k).join('、')}）` : ''}。${step.message}`;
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
  const rootOpen = await readJson(input.open).catch(() => null);
  const scheduled = existsSync(INDEX) && isRecord(rootOpen) && isRecord(rootOpen.selection);
  const named = [...(scheduled ? [SCOPES] : []), input.open, input.state, join(dirname(input.state), CHECKPOINT_FILE), input.recomposeDir, input.planDir, records, `${records}-submit`, `${records}-accepted`, ...COMPILE_DIRECTORIES, ...rounds].map((name) => normalize(name).replace(/\/+$/, ''));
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
 * Whether the runs of this folder's compile would seal the same inputs if they were opened now (decision 232). The Hub answers for each run
 * (/run-export/<run>/inputs); what counts for a compile is decided here: its workflow pack, its knowledge (one that is being read again has
 * changed originals), and every source but the bed's documents. What the Hub cannot tell, or a Hub that has no such answer, is unknown, not changed.
 */
export async function compileInputs(input: { statePath: string; openPath: string; hub: string; token: string }, retry?: RetryControl): Promise<CompileInputs> {
  const open = await readJson(input.openPath).catch(() => null), state = await readJson(input.statePath).catch(() => null);
  const runs = [...new Set([isRecord(open) ? open.recompose_run : null, isRecord(state) ? state.plan_run : isRecord(open) ? open.plan_run : null].filter((run): run is string => typeof run === 'string' && RUN_ID.test(run)))];
  const origin = parseHubOrigin(input.hub), out: CompileInputs = { schema: 'compile-inputs@1', changed: [], unknown: [] };
  // Check access to every completed scope, including its producing run. A local receipt alone
  // cannot establish that the reader can still access that run.
  const index = isRecord(open) && open.selection ? await readSchedule(input.openPath) : null;
  if (index) {
    const ids = new Set<string>(runs);
    for (const row of index.scopes) if (row.delivery !== undefined) {
      ids.add(row.recompose_run!);
      ids.add(row.plan_run!);
    }
    for (const row of index.scopes) if (row.exclusions) {
      await previousExclusions(row.exclusions, row.cases);
      ids.add(row.exclusions.plan_run); ids.add(row.exclusions.recompose_run);
    }
    const part = scopePaths(index, {open: input.openPath, state: input.statePath, planDir: '', recomposeDir: ''});
    if (existsSync(part.open)) {
      const current = await readJson(part.open);
      if (isRecord(current)) { ids.add(String(current.plan_run)); ids.add(String(current.recompose_run)); }
    }
    for (const id of ids) {
      if (!RUN_ID.test(id)) throw new CallFailure('invalid_parameters', '编译范围里的运行编号不完整', '核对本次编译的原件、范围和交付记录');
      const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await getRetrying(`${origin}/run-export/${id}/run`, input.token, retry)));
      if (!isRecord(value) || !isRecord(value.run) || value.run.run !== id || value.run.product !== index.product || value.run.build !== index.build ||
          !Array.isArray(value.run.sources) || !value.run.sources.some(s => isRecord(s) && s.slot === 'subject' && s.reference === index.source)) {
        throw new CallFailure('invalid_parameters', '运行记录与本次编译的范围或原件不一致', '核对本次编译的原件、范围和交付记录');
      }
    }
  }
  for (const run of runs) {
    let answer: unknown;
    try { answer = JSON.parse(new TextDecoder('utf-8').decode(await getRetrying(`${origin}/run-export/${encodeURIComponent(run)}/inputs`, input.token, retry))); }
    catch (error) { out.unknown.push({ run, what: 'hub', reason: (error instanceof Error ? error.message : String(error)).split('\n')[0]!.slice(0, 200) }); continue; }
    if (!isRecord(answer) || answer.schema !== 'run-inputs@1' || answer.run !== run) { out.unknown.push({ run, what: 'hub', reason: 'Hub 的答复不是这个运行的 run-inputs@1' }); continue; }
    const tell = (what: string, row: unknown): void => {
      if (!isRecord(row)) return;
      if (row.changed === true || row.pending === true) out.changed.push({ run, what });
      else if (row.changed !== false) out.unknown.push({ run, what, ...(typeof row.reason === 'string' ? { reason: row.reason.slice(0, 200) } : {}) });
    };
    tell('pack', answer.pack); tell('knowledge', answer.knowledge); tell('devices', answer.devices);
    for (const source of Array.isArray(answer.sources) ? answer.sources : []) if (isRecord(source) && typeof source.slot === 'string' && !KEPT_REVISIONS.has(source.slot)) tell(`source:${source.slot}`, source);
  }
  return out;
}

function invalidEvidence(field: string, value: unknown, allowed: string): never {
  const path = '/evidence' + (field ? '/' + field : '');
  const shown = value === undefined ? '未提供' : typeof value === 'string' && (isAbsolute(value) || !/^[A-Za-z0-9._/-]{1,220}$/.test(value))
    ? `字符串（${value.length} 字符）` : Array.isArray(value) ? '数组' : isRecord(value) ? '对象' : JSON.stringify(value);
  throw new CallFailure('invalid_parameters', `${path} 收到${shown}`, allowed, { path });
}

// LF numbers physical lines. Leave CRs intact for the existing device-quote reader and verifier.
function evidenceLines(text: string, first: number, last: number): string {
  let line = 0, start = 0;
  for (let pos = 0; pos < text.length;) {
    const end = text.indexOf('\n', pos);
    if (++line === first) start = pos;
    if (line === last) return text.slice(start, end < 0 ? text.length : end);
    if (end < 0) break;
    pos = end + 1;
  }
  return invalidEvidence(first > line ? 'first_line' : 'last_line', first > line ? first : last,
    line === 0 ? '设备输出为空，没有可引用的行' : `行号只能取 ${first > line ? 1 : first} 到 ${line} 的整数`);
}

type LineChoice = { source: string; lines: number; replies?: Array<{ first_line: number; last_line: number }> };
class EvidenceMismatch extends CallFailure {
  readonly detail: { path: '/evidence'; autoid: string; index: string; round: number; sources: LineChoice[] };
  constructor(fact: string, input: { autoid: string; index: string; round: number }, sources: LineChoice[]) {
    super('invalid_parameters', fact, '从本条列出的文件中选择 source，first_line 和 last_line 从 1 起，含首尾两行', { path: '/evidence' });
    this.detail = { path: '/evidence', autoid: input.autoid, index: input.index, round: input.round, sources };
  }
}

const decodeOutput = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);

function relativeOutput(name: string): boolean {
  return !!name && !isAbsolute(name) && normalize(name) === name && !/[\\\u0000-\u001f\u007f]/.test(name) &&
    !name.split('/').some(part => !part || part === '.' || part === '..');
}

function outputPath(dir: string) {
  const folder = resolveExistingDirInsideCwd(resolveCwdRoots(), dir, '--returns');
  if (folder.canonical !== folder.lexical) return;
  const root = resolveCwdRoots(folder.canonical);
  return (name: string) => {
    if (!relativeOutput(name)) return;
    const file = resolveExistingFileInsideCwd(root, name, 'evidence.source');
    return file.relative === name && file.canonical === file.lexical ? file.canonical : undefined;
  };
}

async function noteIndex(dir: string): Promise<unknown> {
  try {
    const path = outputPath(dir)?.('index.json');
    return path ? JSON.parse(decodeOutput(await readFile(path))) : null;
  } catch { return null; }
}

async function noteFiles(dir: string, autoid: string) {
  const index = await noteIndex(dir);
  if (!index) throw missingReturn(dir, autoid);
  const entry = (await readBatchReturns(dir, undefined, index, noteIndex)).get(autoid);
  if (!entry) throw missingReturn(dir, autoid);
  const file = outputPath(entry.dir);
  if (!file) throw missingReturn(dir, autoid);
  const { log, sessions } = entry.row;
  const names = [log, ...Object.values(isRecord(sessions) ? sessions : {})].filter((name): name is string => typeof name === 'string' && !!name);
  const reached = Array.isArray(entry.index.jobs) ? ranJob(entry.index.jobs.filter(isRecord)) : undefined;
  const job = reached?.job;
  const prefix = typeof job === 'string' && /^[a-f0-9]{64}$/.test(job) ? join(job.slice(0, 12), 'cases', autoid) + '/' : null;
  const files = new Map<string, Buffer>();
  // Retain the bytes once. Only a mismatch needs the job digests and line counts.
  for (const name of new Set(names)) {
    if (prefix && (!name.startsWith(prefix) || name.split('/').length !== 4)) continue;
    try {
      const path = file(name);
      if (path) files.set(name, await readFile(path));
    } catch { continue; }
  }
  if (names.length && !files.size) throw missingReturn(dir, autoid);
  return { entry, files };
}

// The verdict comes from the Hub. A selected passage cannot establish a failure.
function resolvedFailure(row: Record<string, unknown>, job: JobRow, count: number): boolean {
  const check = row.report_check;
  if (!isRecord(check) || typeof check.pointer !== 'string') return false;
  // The pointer indexes the original report. Jobs are projected in frozen item order.
  const pointer = /^\/cases\/(0|[1-9]\d*)\/result$/.exec(check.pointer);
  if (!pointer || Number(pointer[1]) >= count) return false;
  const clear = (v: unknown) => Array.isArray(v) && !v.length;
  const sha = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
  return row.verdict === 'fail' && job.verdict === 'fail' && (job.reported_verdict === undefined || job.reported_verdict === 'fail') &&
    row.pass_review === undefined && row.runner_verdict === undefined && clear(row.syntax_rejected) && Array.isArray(row.execution_refused) &&
    check.condition === 'result.resolved' && check.resolved === true && check.present === true && check.mapped_verdict === 'fail' &&
    check.missing_fact === undefined && check.next_action === undefined &&
    check.declared_pointer === '/result' &&
    sha(check.actual_sha256) && sha(check.result_definition_sha256) && isDeepStrictEqual(job.report_check, check);
}

// The same binding controls the choices on retry and the eventual extraction. An index alone is not proof.
async function outputReferences(dir: string, autoid: string, file: NonNullable<ReturnType<typeof outputPath>>, loaded?: unknown) {
  const refs = new Map<string, { reference: string; failedLog: boolean; replies?: unknown[] }>();
  const indexPath = file('index.json'), jobsPath = file('jobs.json');
  if (!indexPath || !jobsPath) return refs;
  const index: unknown = loaded ?? JSON.parse(decodeOutput(await readFile(indexPath)));
  const entry = indexBatchReturns([{ dir, index }]).get(autoid);
  if (!entry || !isRecord(index) || typeof index.run !== 'string' || !Array.isArray(index.jobs)) return refs;
  const reached = ranJob(index.jobs.filter(isRecord));
  const jobs = parseRunJobs(JSON.parse(decodeOutput(await readFile(jobsPath))), index.run).filter(j => j.verification_run === index.run);
  const job = ranJob(jobs);
  if (!reached || !job || reached.job !== job.job || reached.plan_run !== job.plan_run || reached.workbook_sha256 !== job.sha256 ||
      reached.ended !== 'done' || job.ended !== 'done' || job.frozen || job.outcome !== 'effective' || reached.outcome !== job.outcome ||
      index.jobs.filter(j => isRecord(j) && j.job === job.job).length !== 1 ||
      jobs.filter(j => j.job === job.job).length !== 1 || job.items.filter(id => id === autoid).length !== 1 ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(autoid) || !/^[a-f0-9]{64}$/.test(job.job)) return refs;
  const rows = job.rows!.filter(row => row.item === autoid);
  if (rows.length !== 1 || !rows[0].evidence || rows[0].not_executed || entry.row.not_executed) return refs;
  const evidence = rows[0].evidence, seen = new Set<string>(), prefix = join(job.job.slice(0, 12), 'cases', autoid) + '/';
  const failed = resolvedFailure(entry.row, rows[0], job.items.length);
  const add = (row: Record<string, unknown>, source: unknown, reference?: string) => {
    if (typeof source !== 'string') return;
    if (seen.has(source)) { refs.delete(source); return; }
    seen.add(source);
    if (row !== entry.row || !source.startsWith(prefix) || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(source.slice(prefix.length)) ||
        typeof reference !== 'string' || !/^src:[a-f0-9]{64}$/.test(reference)) return;
    const refusals = row.execution_refused, sessions = row.sessions;
    const replies = failed && source !== row.log && Array.isArray(refusals) && isRecord(sessions)
      ? refusals.slice(0, 3).filter(r => isRecord(r) && r.echo_cut === true && typeof r.session === 'string' && sessions[r.session] === source) : [];
    refs.set(source, { reference, failedLog: failed && source === row.log && Array.isArray(refusals) && !refusals.length, ...(replies.length ? { replies } : {}) });
  };
  for (const row of (reached.rows as unknown[]).filter(isRecord)) {
    add(row, row.log, evidence.log);
    if (isRecord(row.sessions)) for (const [key, path] of Object.entries(row.sessions)) add(row, path, evidence.sessions?.[key]);
  }
  return refs;
}

async function noteEvidence(value: unknown, dir: string | undefined, autoid: string) {
  if (!isRecord(value)) return invalidEvidence('', value, '只接受设备原文或含 source、first_line、last_line 的对象');
  const extra = Object.keys(value).find(key => !['source', 'first_line', 'last_line'].includes(key));
  if (extra !== undefined) return invalidEvidence('', extra, '只允许 source、first_line、last_line 三个字段');
  const { source, first_line: first, last_line: last } = value;
  if (typeof first !== 'number' || !Number.isSafeInteger(first) || first < 1) return invalidEvidence('first_line', first, '起始行号只能是从 1 开始的整数');
  if (typeof last !== 'number' || !Number.isSafeInteger(last) || last < first) return invalidEvidence('last_line', last, `结束行号只能是大于或等于 ${first} 的整数`);
  if (!dir) return invalidEvidence('source', source, '按行引用需要 --returns 指定本轮的设备回传目录');
  const missing = () => invalidEvidence('source', source, '只允许本轮本条 index.json 的 log 或 sessions 中唯一、可读且与作业摘要一致的相对路径');
  if (typeof source !== 'string' || !relativeOutput(source)) return missing();
  try {
    const file = outputPath(dir);
    if (!file) return missing();
    const reference = (await outputReferences(dir, autoid, file)).get(source)?.reference;
    if (!reference) return missing();
    const path = file(source);
    if (!path) return missing();
    const bytes = await readFile(path);
    if ('src:' + digest(bytes) !== reference) return missing();
    const text = decodeOutput(bytes);
    return { text, quote: evidenceLines(text, first, last) };
  } catch (error) {
    if (error instanceof CallFailure && error.path?.startsWith('/evidence/')) throw error;
    return missing();
  }
}

async function lineChoices(dir: string, autoid: string, index: unknown, files: Map<string, Buffer>) {
  const choices: LineChoice[] = [];
  let failedLog: string | undefined;
  try {
    const file = outputPath(dir);
    if (!file) return { choices, failedLog };
    for (const [source, binding] of await outputReferences(dir, autoid, file, index)) {
      const bytes = files.get(source);
      if (!bytes || 'src:' + digest(bytes) !== binding.reference) continue;
      try {
        if (!file(source) || !decodeOutput(bytes).trim()) continue;
      } catch { continue; }
      let lines = bytes.at(-1) === 10 ? 0 : 1;
      for (const byte of bytes) if (byte === 10) lines++;
      const choice: LineChoice = { source, lines };
      if (binding.replies) {
        const seen = decodeOutput(bytes).split('\n');
        for (const refusal of binding.replies) {
          const range = clippedReplyRange(seen, refusal);
          if (range) (choice.replies ??= []).push(range);
        }
      }
      choices.push(choice);
      if (binding.failedLog) failedLog = source;
    }
  } catch { return { choices: [], failedLog: undefined }; } // A legacy or unverifiable directory can still accept a literal quote.
  return { choices, failedLog };
}

// A literal always gets the first check. Only a rejected literal can be a serialized line selection.
function encodedSelection(raw: string, choices: LineChoice[]) {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return; }
  // These three fields have no whitespace in their values. A second spelling (duplicate key, escape,
  // decimal rounded to an integer, etc.) cannot round-trip through this restricted representation.
  if (!isRecord(value) || Object.keys(value).length !== 3 || JSON.stringify(value) !== raw.replace(/[ \t\r\n]/g, '')) return;
  const { source, first_line: first, last_line: last } = value;
  const choice = choices.find(c => c.source === source);
  if (!choice || typeof first !== 'number' || !Number.isSafeInteger(first) || first < 1 ||
      typeof last !== 'number' || !Number.isSafeInteger(last) || last < first || last > choice.lines) return;
  return { source: choice.source, first, last };
}

function sessionRefusal(text: string, prompt: string, command: string, reply: string[]): boolean {
  return sessionRefusalRange(text.split('\n'), prompt, command, reply) !== null;
}

function loggedRefusal(text: string, command: string, reply: string[]): boolean {
  const lines = text.split('\n').map(line => LOG_STAMP.test(line) ? line.replace(LOG_STAMP, '').trimEnd() : null);
  return lines.some((sent, i) => !!sent && sent.endsWith(': ' + command) && runnerLoggedCommands(sent)[0] === command &&
    /^####\s+Fail Num\s+\d+\s*:/.test(lines[i + 1] ?? '') && lines[i + 2] === command && lines[i + 3] === '' &&
    reply.every((line, n) => lines[i + 4 + n] === line));
}

function loggedHostAssertion(quote: string): boolean {
  const lines = quote.split('\n').map(line => line.trimEnd());
  if (lines.length !== 5 || lines.some(line => !LOG_STAMP.test(line) || line.includes('\r'))) return false;
  const [sent, failure, echo, response, prompt] = lines.map(line => line.replace(LOG_STAMP, ''));
  const host = /^(\S+) executes command: (\S.*)$/.exec(sent);
  return !!host && host[2] === echo && runnerLoggedCommands(sent)[0] === echo &&
    /^#### Fail Num [1-9]\d*: fail to find \S.* in:$/.test(failure) &&
    !!response && response !== echo && !LEADING_PROMPT.test(response) && !response.startsWith('####') && !runnerLoggedCommands(response).length &&
    prompt === host[1] + '#';
}

function coversRejection(row: Record<string, unknown>, source: string, quote: string, choices: LineChoice[], files: Map<string, Buffer>): boolean {
  const log = source === row.log, review = isRecord(row.pass_review) ? row.pass_review.line : undefined;
  if (log && typeof review === 'string' && review && quote.split('\n').some(line => line.trim() === review)) return true;
  const sessions = isRecord(row.sessions) ? row.sessions : {};
  if (!log && Array.isArray(row.syntax_rejected) && quote.split('\n').every(line => !line.trimEnd().includes('\r'))) {
    const parsed = syntaxRejections(quote);
    for (const r of row.syntax_rejected) if (isRecord(r) && typeof r.session === 'string' && sessions[r.session] === source &&
      parsed.some(p => p.command === r.command && p.prompt === r.prompt && p.token === r.token)) return true;
  }
  if (!Array.isArray(row.execution_refused)) return false;
  for (const r of row.execution_refused) {
    if (!isRecord(r) || r.echo_cut || typeof r.command !== 'string' || !r.command || typeof r.prompt !== 'string' ||
        typeof r.session !== 'string' || !Array.isArray(r.reply) || !r.reply.length || !r.reply.every(line => typeof line === 'string' && line)) continue;
    const session = sessions[r.session];
    if (session === source && sessionRefusal(quote, r.prompt, r.command, r.reply)) return true;
    if (log && typeof session === 'string' && choices.some(c => c.source === session) &&
        loggedRefusal(quote, r.command, r.reply) && sessionRefusal(decodeOutput(files.get(session)!), r.prompt, r.command, r.reply)) return true;
  }
  return false;
}

export async function recordNote(input: { dir: string; autoid: string; index: string; round: number; result: unknown; returns?: string }): Promise<{ file: string; note: CaseNote }> {
  if (!/^[0-9]{1,4}$/.test(input.index)) throw new CallFailure('invalid_parameters', '--index 不是计划序号', '写状态文件里的计划序号（如 00）');
  if (!Number.isInteger(input.round) || input.round < 1) throw new CallFailure('invalid_parameters', '--round 要写大于等于 1 的整数', '写这次上机验证是这条用例的第几轮');
  if (!isRecord(input.result)) throw new CallFailure('invalid_parameters', '失败分析的结论不是一个对象', '按交付说明的字段交回：judged、remedy，可带 cause、evidence、attribution、defect_candidate、author_conflict');
  const raw = input.result.evidence;
  const selected = raw !== undefined && typeof raw !== 'string' ? await noteEvidence(raw, input.returns, input.autoid) : null;
  const result = input.result;
  const checked = (evidence: unknown) => readNotes({ cases: { [input.autoid]: { ...result, evidence, round: input.round } } }, [input.autoid]).cases[input.autoid]!;
  let note = checked(selected ? selected.quote : raw);
  if (!reportableProse(note.judged) || !reportableProse(note.remedy)) throw new CallFailure('invalid_parameters', `用例 ${input.autoid} 的结论或下一步含内部引用（运行号、来源引用）`, 'judged 和 remedy 改写成人能阅读的解释，运行号和来源引用不写进去');
  if (input.returns !== undefined) {
    const literal = selected ? null : await noteFiles(input.returns, input.autoid);
    const texts = selected ? [selected.text] : [...literal!.files.values()].map(bytes => bytes.toString('utf8'));
    const problems = evidenceProblems({ cases: { [input.autoid]: note } }, { [input.autoid]: texts });
    let recovered: CaseNote | undefined;
    if (problems.length && typeof raw === 'string' && literal && resolve(input.returns) === resolve(literal.entry.dir)) {
      const { choices: sources, failedLog } = await lineChoices(literal.entry.dir, input.autoid, literal.entry.index, literal.files);
      const range = encodedSelection(raw, sources);
      if (range) {
        const text = decodeOutput(literal.files.get(range.source)!);
        const quote = evidenceLines(text, range.first, range.last);
        try {
          const proposed = checked(quote);
          if (!evidenceProblems({ cases: { [input.autoid]: proposed } }, { [input.autoid]: [text] }).length &&
              (coversRejection(literal.entry.row, range.source, quote, sources, literal.files) ||
               (range.source === failedLog && loggedHostAssertion(quote)) ||
               sources.find(s => s.source === range.source)?.replies?.some(r => r.first_line === range.first && r.last_line === range.last))) recovered = proposed;
        } catch (error) { if (!(error instanceof CallFailure)) throw error; }
      }
      if (!recovered && sources.length) throw new EvidenceMismatch(problems.join('；'), input, sources);
    }
    if (recovered) note = recovered;
    else if (problems.length) throw new CallFailure('invalid_parameters', problems.join('；'), '从这条用例最近一次上机验证的 log.txt 或一份设备会话里，连续复制一段原句交回 evidence');
  }
  await mkdir(input.dir, { recursive: true });
  const file = join(input.dir, `${input.index}.json`);
  await writeFile(file, JSON.stringify({ round: input.round, cases: { [input.autoid]: note } }, null, 2) + '\n', { mode: 0o600 });
  return { file, note };
}

const STOP_STEP_NAMES: Record<string, string> = {
  open_compile: '开运行',
  download_and_init: '下载运行与初始化',
  load_position: '检查编译位置',
  write_cases: '用例重组与脚本编写',
  retry_stopped: '重试停下条目',
  reopen_stopped: '重开脚本编写运行',
  reopen_refused: '合并被拒后重开运行',
  merge_step: '分段合并与提交',
  wait_returns: '等待设备上机验证',
  residue_check: '核查设备残留',
  handle_unsent: '处理未下发上机作业',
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
  const state = existsSync(input.statePath) ? ((await readJson(input.statePath)) as PipelineState) : null;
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

const jobsReason = (jobs: { active: ActiveRemoteJob[]; unknown: boolean }): string | undefined => (jobs.active.length > 0 ? '设备上仍有没做完的上机验证' : jobs.unknown ? '查不清设备上还有没有没做完的上机验证' : undefined);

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

  let stoppedAtStep = '开运行前';
  if (isRecord(existingCp) && typeof existingCp.node === 'string' && STOP_STEP_NAMES[existingCp.node] && existingCp.node !== 'load_position') {
    stoppedAtStep = STOP_STEP_NAMES[existingCp.node]!;
  } else if (state) {
    stoppedAtStep = state.cases.some((c) => RUNNING.includes(c.stage)) ? '用例重组与脚本编写' : '编写后待合并或交付';
  } else if (isRecord(openRecord)) {
    stoppedAtStep = '开运行后等待下一步';
  }

  const jobs = await remoteJobsOf(input, closing, deps.retry);
  // The bookings this stop settles are the one the compile ran on and the one it was given when that is another: the open record names the booking of the launch that opened the compile.
  const outcomes = await settleBookings(input, closing, jobsReason(jobs), deps);
  const environmentReleased = allReleased(outcomes);

  const jobLine = jobs.active.length > 0
    ? `设备上仍有 ${jobs.active.length} 个没做完的上机验证（${jobs.active.map((j) => `${j.run}/${j.job}`).join('、')}），跑完后可用该运行继续组装交付，或确认不再使用后释放测试环境`
    : jobs.unknown
      ? '暂时无法从 Hub 查清设备上是否还有没做完的上机验证'
      : '设备上没有正在做的上机验证';
  const message = `已按要求停在「${stoppedAtStep}」步骤，之后不再继续发起上机验证。${jobLine}；${environmentLines(outcomes)}。`;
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

// The three stdin lines are read by position (token, Plumb key, Jev key): a blank line stays a line, so a key that expands to
// nothing is "no key" and does not move the next one up.
export async function readStdinLines(): Promise<string[]> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const lines = Buffer.concat(chunks).toString('utf8').split(/\r?\n/).map((l) => l.trim());
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

const NOTE_USAGE = 'pipeline.ts note --dir <目录> --autoid <autoid> --index <序号> --round <轮次> --result <base64> [--returns <回传目录>]';

export async function main(argv: string[], readStdin = readStdinLines, run?: RunTool, skillsRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), now: () => number = Date.now): Promise<number> {
  const [command, ...rest] = argv, tools = run ?? defaultRunner(skillsRoot), starts = run ? undefined : startTool(skillsRoot);
  const serviceState = async (a: Record<string, string>) => {
    const [token, plumbKey, jevKey] = await readStdin();
    if (!token) throw new ExitFailure('permission_denied', STDIN_LINES, '从标准输入传入展开后的 %HUB_TOKEN%、%PLUMB_API_KEY%、%JEV_API_KEY%', { exitCode: SYSEXITS.EX_CONFIG });
    const state = (await readJson(a.state!)) as PipelineState;
    needJudge(state, a.plumb, plumbKey, jevKey);
    return { state, gates: { run: tools, hub: a.hub!, plumb: a.plumb ?? '', token, plumbKey: plumbKey ?? '', jevKey: jevKey ?? '', start: starts, now, save: () => saveState(a.state, state) } };
  };
  const decodeJson = (raw: string, what: string) => {
    try { return JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as unknown; }
    catch { throw new ExitFailure('invalid_parameters', `--result 不是 base64 编码的 JSON`, `把${what}编成 JSON 再取 base64 交给 --result`, { exitCode: SYSEXITS.EX_USAGE }); }
  };
  const reply = async (path: string, state: PipelineState, out: unknown) => { await saveState(path, state); process.stdout.write(JSON.stringify(out) + '\n'); return SYSEXITS.EX_OK; };
  try {
    if (command === 'init') {
      const a = parseCliOptions(rest, { 'recompose-run': true, 'plan-run': true, open: true, model: true, state: true, width: false }, 'pipeline.ts init --recompose-run <目录> --plan-run <目录> --open open-compile.json --model <模型> --state <新文件>') as Record<string, string>;
      if (existsSync(a.state)) throw new ExitFailure('occupied', `--state ${a.state} 已经存在，不覆盖`, '使用新文件名或从已有状态恢复', { exitCode: SYSEXITS.EX_TEMPFAIL });
      const width = a.width === undefined ? 6 : Number(a.width);
      if (!Number.isInteger(width) || width < 1 || width > 20) throw new ExitFailure('invalid_parameters', '--width 写 1 到 20 的整数', '修改 --width 为 1 到 20 的整数后重试', { exitCode: SYSEXITS.EX_USAGE });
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
      if (a.defer !== undefined && a.defer !== 'yes') throw new CallFailure('invalid_parameters', `--defer 收到 ${a.defer}，只能写 yes`, '传入正确标签后重试');
      const { state, gates } = await serviceState(a);
      return reply(a.state, state, await next(state, a.finished, gates, a.defer === 'yes'));
    }
    if (command === 'collect') {
      const a = parseCliOptions(rest, { state: true, out: true, open: false }, 'pipeline.ts collect --state <文件> --out <计划目录> [--open <开运行记录>]') as Record<string, string>;
      const state = await readJson(a.state!) as PipelineState;
      const collected = await collect(state, a.out!);
      if (a.open) {
        const cases = state.cases.filter(row => row.stage === 'ready').map(row => row.autoid);
        const measured = await assessPlannedScopes({ planDir: state.plan_dir, planRun: state.plan_run, plans: a.out!, cases });
        if (measured.groups.length > 1 || measured.oversized.length) {
          // Only the authenticated reopen operation can verify the absence of earlier work on the Hub.
          state.capacity_check = { root: a.open, plans: a.out! };
          await saveState(a.state!, state);
          Object.assign(collected, { split: true });
        }
      }
      process.stdout.write(JSON.stringify(collected) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'retry') {
      const a = parseCliOptions(rest, { state: true, case: true, note: true }, "pipeline.ts retry --state <文件> --case <序号> --note '<决定或退回的原话>'") as Record<string, string>;
      const state = (await readJson(a.state)) as PipelineState;
      return reply(a.state, state, await retry(state, a.case, a.note, { run: tools }));
    }
    if (command === 'rework') {
      const a = parseCliOptions(rest, { state: true, open: true, returns: true, notes: false, hub: true, plumb: false }, "pipeline.ts rework --state <文件> --open <这一轮的 open-compile 文件> --returns <上机回传目录> [--notes <失败分析目录>] --hub <MCP地址> --plumb <Plumb地址>") as Record<string, string>;
      const { state, gates } = await serviceState(a);
      return reply(a.state, state, await rework(state, (await readJson(a.open)) as Record<string, unknown>, a.returns, a.notes, gates));
    }
    if (command === 'reopen') {
      const a = parseCliOptions(rest, { state: true, open: true, refused: false, hub: true, plumb: false }, "pipeline.ts reopen --state <文件> --open <这一轮的 open-compile 文件> [--refused <合并工具写的 refused.json>] --hub <MCP地址> --plumb <Plumb地址>") as Record<string, string>;
      const { state, gates } = await serviceState(a);
      if (state.capacity_check && !a.refused && await resizeScope(state, a.state!, gates)) {
        process.stdout.write(JSON.stringify({ split: true }) + '\n');
        return SYSEXITS.EX_OK;
      }
      return reply(a.state, state, await reopen(state, (await readJson(a.open)) as Record<string, unknown>, a.refused, gates));
    }
    if (command === 'finish-scope') {
      const a = parseCliOptions(rest, { state: true, open: true, out: false, result: false }, 'pipeline.ts finish-scope --state <状态> --open <开运行记录> [--out <交付目录> --result <摘要>]') as Record<string, string>;
      process.stdout.write(JSON.stringify(await finishScope({ state: a.state!, open: a.open!, delivery: a.out, sha256: a.result })) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'position') {
      const a = parseCliOptions(rest, { state: true, open: true, 'recompose-run': false, 'plan-run': false }, 'pipeline.ts position --state <文件> --open <open-compile 文件> [--recompose-run <目录>] [--plan-run <目录>]') as Record<string, string>;
      const root = { state: a.state!, open: a.open!, recomposeDir: a['recompose-run'] ?? 'recompose-run', planDir: a['plan-run'] ?? 'plan-run' };
      const index = await readSchedule(root.open);
      const paths = index ? scopePaths(index, root) : root;
      const current = await position(paths);
      if (index) {
        const { number, total, complete } = activeScope(index);
        Object.assign(current, { schedule: { number, total, ...paths, ...(complete ? { summary: await scopeSummary(index) } : {}) } });
      }
      if (current.opened.record?.selection) delete current.opened.record.selection;
      process.stdout.write(JSON.stringify(current) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'set-aside') {
      const a = parseCliOptions(rest, { state: true, open: true, 'recompose-run': false, 'plan-run': false }, 'pipeline.ts set-aside --state <文件> --open <open-compile 文件> [--recompose-run <目录>] [--plan-run <目录>]') as Record<string, string>;
      process.stdout.write(JSON.stringify(await setAside({ state: a.state, open: a.open, recomposeDir: a['recompose-run'] ?? 'recompose-run', planDir: a['plan-run'] ?? 'plan-run' })) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'inputs') {
      const a = parseCliOptions(rest, { state: true, open: true, hub: true, scope: false, spec: false, exclude: false, autoid: false }, 'pipeline.ts inputs --state <文件> --open <open-compile 文件> --hub <MCP地址>') as Record<string, string>;
      const [token] = await readStdin();
      if (!token) throw new ExitFailure('permission_denied', '标准输入第一行必须传 %HUB_TOKEN%', '从标准输入传入展开后的 %HUB_TOKEN% 后重试', { exitCode: SYSEXITS.EX_CONFIG });
      const inputs = await compileInputs({ statePath: a.state, openPath: a.open, hub: a.hub, token });
      const root = await readJson(a.open).catch(() => null);
      if (isRecord(root) && isRecord(root.selection)) {
        const spec = a.spec ? parseSpecBindings(await readFile(a.spec, 'utf8')) : undefined;
        const key = requestKey({ subject: String(root.subject), card: await readFile('scope.md', 'utf8'), scope: scopeFrom(a.scope), exclude: splitCsv(a.exclude), spec });
        if (a.autoid || key !== root.selection.request) inputs.changed.push({ run: String(root.plan_run), what: 'scope' });
      }
      process.stdout.write(JSON.stringify(inputs) + '\n');
      return SYSEXITS.EX_OK;
    }
    if (command === 'note') {
      const a = parseCliOptions(rest, { dir: true, autoid: true, index: true, round: true, result: true, returns: false }, NOTE_USAGE) as Record<string, string>;
      if (!/^[1-9][0-9]{0,2}$/.test(a.round)) throw new ExitFailure('invalid_parameters', '--round 要写大于等于 1 的整数', `请按 ${NOTE_USAGE} 重试`, { exitCode: SYSEXITS.EX_USAGE });
      const written = await recordNote({ dir: a.dir, autoid: a.autoid, index: a.index, round: Number(a.round), result: decodeJson(a.result, '失败分析的结论整个'), ...(a.returns === undefined ? {} : { returns: a.returns }) });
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
      if (a.end !== undefined && a.end !== 'nothing_delivered' && a.end !== 'not_opened') throw new ExitFailure('invalid_parameters', `--end 只能写 nothing_delivered 或 not_opened（收到 ${a.end.slice(0, 40)}）`, '改写 --end 后重试，或不写它（使用者要求停下）', { exitCode: SYSEXITS.EX_USAGE });
      if (a['keep-booking'] !== undefined && a['release-booking'] !== undefined) throw new ExitFailure('invalid_parameters', '--keep-booking 和 --release-booking 不能一起写', '只写其中一个或都不写后重试', { exitCode: SYSEXITS.EX_USAGE });
      if (a['keep-booking'] !== undefined && a['keep-booking'] !== 'yes') throw new ExitFailure('invalid_parameters', '--keep-booking 只能写 yes', '写 --keep-booking yes 或省略该选项后重试', { exitCode: SYSEXITS.EX_USAGE });
      if (a['release-booking'] !== undefined && a['release-booking'] !== 'yes') throw new ExitFailure('invalid_parameters', '--release-booking 只能写 yes', '写 --release-booking yes 或省略该选项后重试', { exitCode: SYSEXITS.EX_USAGE });
      if (a.end === 'not_opened' && a['release-booking'] !== undefined) throw new ExitFailure('invalid_parameters', '--release-booking 不能和 --end not_opened 一起写：没有开成的编译只释放这次启动自己预订的那一份', '去掉 --release-booking 后重试', { exitCode: SYSEXITS.EX_USAGE });
      const booking = givenBookingOf(a);
      if ('problem' in booking) throw new ExitFailure('invalid_parameters', booking.problem, booking.fix, { exitCode: SYSEXITS.EX_USAGE });
      const [token] = await readStdin();
      if (!token) throw new ExitFailure('permission_denied', '标准输入第一行必须传 %HUB_TOKEN%', '从标准输入传入展开后的 %HUB_TOKEN% 后重试', { exitCode: SYSEXITS.EX_CONFIG });
      const index = a.open && a.end === undefined ? await readSchedule(a.open) : null;
      if (index) {
        const { dir } = activeScope(index);
        if (dir && existsSync(join(dir, 'open-compile.json'))) {
          a.state = join(dir, 'pipeline.json');
          a.open = join(dir, 'open-compile.json');
        }
      }
      const closing = { statePath: a.state!, hub: a.hub!, openPath: a.open, runs: splitCsv(a.runs), keepBooking: a['keep-booking'] === 'yes', releaseBooking: a['release-booking'] === 'yes', ...(booking.given ? { booking: booking.given } : {}), token };
      const out = a.end === undefined ? await stopCompile(closing) : await settleCompile({ ...closing, end: a.end as SettleEnd });
      process.stdout.write(JSON.stringify(out) + '\n');
      return SYSEXITS.EX_OK;
    }
    throw new ExitFailure('invalid_parameters', '子命令只有 init、resume、next、collect、retry、rework、reopen、position、finish-scope、inputs、set-aside、note、checkpoint、stop', '请使用合法子命令重试', { exitCode: SYSEXITS.EX_USAGE });
  } catch (error) {
    const code = error instanceof NotReady ? error.exitCode : clientErrorExitCode(error);
    process.stderr.write(formatClientCallError(error) + '\n');
    if (error instanceof EvidenceMismatch) process.stdout.write(JSON.stringify(error.detail) + '\n');
    return code;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
