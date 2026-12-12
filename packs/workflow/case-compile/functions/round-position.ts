// Where a compile stands, read from the files it keeps and from nothing else: the open record, the two downloaded runs, the pipeline
// state, and what has been produced for the plan run the state points at (the collected plans, the merge attempts, the device returns
// and the failure notes), all of which live in the directory of that plan run. A script that drives the compile asks this after every
// step and acts on the answer, so a rerun after an interruption continues where the files say it stopped.
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { MAX_ROUNDS, MAX_VOLUMES, culprits, failed as failedRow, ranJob, unjudged } from './delivery.ts';
import { readFileName, READS_DIRECTORY } from './device-read-lines.ts';
import { HISTORY_DIRECTORY } from './device-history.ts';
import { CHECKPOINT_FILE } from './booking.ts';
import { CallFailure, isRecord } from './text.ts';
import { ATTRIBUTION, labelOf } from './generated/vocabulary.ts';
import { checkReturnsFormat } from './returns-format.ts';

/** The names the artifacts of a plan run carry inside its directory ('.' for the first run, rework-<n>, reopen-<n>, deliver-<n> after it). */
export const PLANS_PREFIX = 'plans-';
export const NOTES_DIRECTORY = 'notes';
export const MERGE_PREFIX = 'merge-';
export const RETURNS_PREFIX = 'returns-';
export const DELIVERY_PREFIX = 'delivery-';
/**
 * What a compile keeps in its work folder beside its open record, its state with the checkpoint and its two downloaded runs: the directories of the
 * pipeline by name, and those of its rounds by prefix. A delivery is not among them: it is what the member was handed, and it stays where it was made.
 */
export const COMPILE_DIRECTORIES = ['cases', 'tasks', NOTES_DIRECTORY, READS_DIRECTORY, HISTORY_DIRECTORY];
export const ROUND_PREFIXES = [PLANS_PREFIX, MERGE_PREFIX, RETURNS_PREFIX, 'rework-', 'reopen-', 'deliver-'];
/** Where a compile that is no longer gone on with is kept, numbered from 1. */
export const SET_ASIDE_PREFIX = 'previous-compile-';

/** What this module reads of a pipeline state; the types of tools/pipeline.ts satisfy it. */
export interface CaseView {
  k: string; autoid: string; title: string; plan: { index: string; item: string }; stage: string;
  stopped?: string; excluded?: string; retried?: string; run_index?: string; device_rounds?: number; review?: string[];
  prior?: Array<{ plans: string; returns: string; notes?: string }>;
}
export interface StateView {
  schema: string; recompose_run: string; plan_run: string; plan_dir: string; open?: string; width?: number; judge?: 'model' | 'jev';
  volume?: { n: number; result?: 'passed' | 'failed' }; plan_history?: Array<{ run: string; dir: string }>; cases: CaseView[];
}

export interface ReturnRow {
  k: string; autoid: string; /** The plan index: the name of the case's plan file and of its notes file. */ index: string;
  verdict: string; failed: boolean; unjudged: boolean;
  /** Whether the row has device output to read (a log or a session), which a failure note has to quote. */ output: boolean;
  /** A later batch has its own index and device outputs. The log is relative to that directory. */
  returns_dir?: string;
  log: string | null;
  /** The item file of the case in the plan run these returns belong to: it names the item the case's plans are filed under. */ item_file: string;
  prior: Array<{ plans: string; returns: string; notes?: string }>;
}
export interface ResidueCheck { device: string; line: string; out: string }
type UnsentFact = { fact: string; next_action: string };
export interface BatchPosition {
  batch: number; dir: string; merge_run: string | null; returns_dir: string;
  effective: boolean; unsent?: true; unsent_facts?: UnsentFact[]; incomplete?: true;
}
export interface Position {
  schema: 'compile-position@1';
  /** Whether the card of the user's words (scope.md) is in the working directory: no task file is written without it. */
  scope_card: boolean;
  opened: { exists: boolean; record: Record<string, unknown> | null };
  downloads: { recompose: boolean; plan: boolean };
  checkpoint?: Record<string, unknown>;
  state: null | {
    judge: 'plumb' | 'jev' | 'model'; width?: number;
    recompose_run: string; plan_run: string; plan_dir: string; open: string; round_dir: string;
    limits: { device_rounds: number; volumes: number };
    volume: { n: number; result?: 'passed' | 'failed' } | null;
    counts: { cases: number; in_play: number; ready: number; stopped: number; excluded: number; unfinished: number };
    device_rounds: number;
    stopped: Array<{ k: string; autoid: string; reason: string; retried: boolean }>;
    /** The registered causes of a failure with their labels: the hand-back of a failure analysis takes one of these codes. */
    attribution_codes: Array<{ code: string; label: string }>;
    /** The cases that are out of the compile, with the reason each was left out. */
    excluded: Array<{ autoid: string; title: string; reason: string }>;
    /** The review notes of the cases still in play (collect puts them in the final report). */
    reviewed: Array<{ autoid: string; notes: string[] }>;
    /** Where the plans are collected to next: a collection never goes into a directory that holds one. */
    plans: { dir: string; latest?: string };
    merge: { dir: string; run: string | null; refused: string | null; in_progress?: boolean };
    /** The active batches in this plan, each with its own merge and returns directory. */
    batches?: BatchPosition[];
    /** The merge run of every round that has one, oldest first. */
    merge_runs: string[];
    delivery: { dir: string };
    returns: { dir: string; done: string | null; unsent?: boolean; unsent_facts?: UnsentFact[]; passed: number; all_passed: boolean; rows: ReturnRow[] };
    residue_checks?: { booking: string; inventory: string; bed?: string; checks: ResidueCheck[] };
    notes: { dir: string; have: string[] };
  };
}

const RUNNING = new Set(['queued', 'recomposing', 'accepted', 'writing', 'auditing']);

async function readJson(path: string): Promise<unknown> {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; }
}
async function numbered(directory: string, prefix: string): Promise<Array<{ n: number; dir: string }>> {
  const names = await readdir(directory).catch(() => [] as string[]);
  return names.flatMap((name) => {
    const found = name.startsWith(prefix) ? /^[1-9][0-9]*$/.exec(name.slice(prefix.length)) : null;
    return found ? [{ n: Number(found[0]), dir: join(directory, name) }] : [];
  }).sort((a, b) => a.n - b.n);
}

async function batchSiblings(round: string, baseName: string): Promise<string[]> {
  const names = await readdir(round).catch(() => [] as string[]);
  const prefix = `${baseName}-b`;
  const siblings = names.flatMap((name) => {
    const m = name.startsWith(prefix) ? /^[1-9][0-9]*$/.exec(name.slice(prefix.length)) : null;
    return m ? [{ b: Number(m[0]), dir: join(round, name) }] : [];
  }).sort((a, b) => a.b - b.b).map((row) => row.dir);
  return [join(round, baseName), ...siblings];
}

/** The merge runs a round directory kept for a plan run: the latest attempt's batch records that match that plan run, plus any unfinished checkpoint. */
async function mergeRunOf(round: string, planRun: string): Promise<{ run: string | null; runs: string[]; latest: { n: number; dir: string } | undefined; refused: string | null; inProgress: boolean }> {
  const attempts = await numbered(round, MERGE_PREFIX);
  let run: string | null = null;
  let runs: string[] = [];
  let refused: string | null = null;
  for (const attempt of attempts) {
    const dirs = await batchSiblings(round, `${MERGE_PREFIX}${attempt.n}`);
    const attemptRuns: string[] = [];
    for (const dir of dirs) {
      const made = await readJson(join(dir, 'open-merge.json'));
      if (isRecord(made) && made.schema === 'open-merge@1' && made.plan_run === planRun && typeof made.merge_run === 'string') {
        attemptRuns.push(made.merge_run);
        refused = null;
      } else if (existsSync(join(dir, 'refused.json'))) {
        refused = join(dir, 'refused.json');
      }
    }
    if (attemptRuns.length) {
      runs = attemptRuns;
      run = attemptRuns[0]!;
    }
  }
  const latest = attempts.at(-1);
  let inProgress = false;
  if (latest) {
    for (const dir of await batchSiblings(round, `${MERGE_PREFIX}${latest.n}`)) {
      if (!existsSync(join(dir, 'open-merge.json')) && !existsSync(join(dir, 'refused.json'))) {
        const state = await readJson(join(dir, 'merge-state.json'));
        if (isRecord(state) && state.schema === 'open-merge-state@1' && state.plan_run === planRun) inProgress = true;
      }
    }
  }
  return { run, runs, latest, refused, inProgress };
}

/** The directory the artifacts of a plan run are kept in: the one that holds its downloaded run. */
export const roundDirectory = (planDir: string): string => dirname(planDir);
/** Every round directory of a compile, oldest first: the earlier plan runs the state remembers, then the current one. */
export const roundDirectories = (state: Pick<StateView, 'plan_dir' | 'plan_history'>): string[] =>
  [...new Set([...(state.plan_history ?? []).map((row) => row.dir), state.plan_dir].map(roundDirectory))];

interface BatchReturn { dir: string; index: Record<string, unknown>; row: Record<string, unknown> }

function reachedJob(index: unknown, planRun?: string) {
  if (!isRecord(index) || index.schema !== 'device-returns@1' || !Array.isArray(index.jobs)) return;
  const job = ranJob(index.jobs.filter(isRecord));
  if (!job || job.outcome === 'not_dispatched' || (job.ended !== undefined && job.ended !== 'done')) return;
  if (planRun !== undefined && (index.format !== undefined || job.plan_run !== undefined) && job.plan_run !== planRun) return;
  return { index, job };
}

/** Each case belongs to a single batch. Ambiguous rows provide no verdict or evidence. */
export function indexBatchReturns(batches: readonly { dir: string; index: unknown }[], planRun?: string): Map<string, BatchReturn> {
  const out = new Map<string, BatchReturn>(), seen = new Set<string>();
  for (const [n, { dir, index }] of batches.entries()) {
    checkReturnsFormat(index, join(dir, 'index.json'));
    const reached = reachedJob(index, planRun);
    if (!reached) {
      if (n === 0) break;
      continue;
    }
    const { job } = reached;
    if (typeof job.plan_run === 'string') planRun ??= job.plan_run;
    for (const row of (job.rows as unknown[]).filter(isRecord)) {
      if (typeof row.item !== 'string') continue;
      if (seen.has(row.item)) out.delete(row.item);
      else out.set(row.item, { dir, index: reached.index, row });
      seen.add(row.item);
    }
  }
  return out;
}

/** Follow only the numbered siblings of this attempt, keeping the source index and its directory together. */
export async function readBatchReturns(attemptDir: string, planRun?: string, primary?: unknown, readIndex = (dir: string) => readJson(join(dir, 'index.json'))): Promise<Map<string, BatchReturn>> {
  const dirs = await batchSiblings(dirname(attemptDir), basename(attemptDir));
  const batches = [];
  for (const [n, dir] of dirs.entries()) {
    const index = n === 0 && primary !== undefined ? primary : await readIndex(dir);
    batches.push({ dir, index });
  }
  return indexBatchReturns(batches, planRun);
}

/** The latest device returns of a round directory that reached a device: an attempt counts when its index.json is there and a job of it has rows. */
export async function latestReturns(round: string, planRun?: string): Promise<{ dir: string; index: Record<string, unknown> } | null> {
  for (const attempt of (await numbered(round, RETURNS_PREFIX)).reverse()) {
    const index = await readJson(join(attempt.dir, 'index.json'));
    checkReturnsFormat(index, join(attempt.dir, 'index.json'));
    const reached = reachedJob(index, planRun);
    if (reached) return { dir: attempt.dir, index: reached.index };
  }
  return null;
}

function unsentFactsOf(jobs: Record<string, unknown>[]): UnsentFact[] {
  const facts: UnsentFact[] = [];
  for (const job of jobs) {
    if (job.outcome !== 'not_dispatched') continue;
    const rows = Array.isArray(job.member_missing_facts) ? job.member_missing_facts : Array.isArray(job.missing_facts) ? job.missing_facts : [];
    for (const row of rows) {
      if (isRecord(row) && typeof row.fact === 'string') facts.push({ fact: row.fact, next_action: typeof row.next_action === 'string' ? row.next_action : '' });
    }
  }
  return facts;
}

const invalidBatch = (where: string, fact: string) => new CallFailure('invalid_parameters', `${where}：${fact}`, '核对回传目录与当前编译运行后重试');

/** An earlier job with rows remains evidence when a later submission was never dispatched. */
export function batchOutcome(dir: string, index: unknown, plan: string, merge: string, cases: string[]): Pick<BatchPosition, 'effective' | 'unsent' | 'unsent_facts'> {
  checkReturnsFormat(index, join(dir, 'index.json'));
  if (!isRecord(index) || index.schema !== 'device-returns@1' || index.run !== merge || !Array.isArray(index.jobs) ||
    !index.jobs.length || !index.jobs.every(job => isRecord(job) && job.plan_run === plan)) {
    throw invalidBatch(dir, `回传不属于脚本编写运行 ${plan} 和脚本合并运行 ${merge}`);
  }
  const jobs = index.jobs.filter(isRecord);
  const reached = reachedJob(index, plan);
  if (!reached && !ranJob(jobs) && jobs.every(job => job.outcome === 'not_dispatched' && job.ended === 'done')) {
    return { effective: false, unsent: true, unsent_facts: unsentFactsOf(jobs) };
  }
  const rows = reached?.job.rows;
  const expected = new Set(cases);
  if (!Array.isArray(rows) || rows.length !== cases.length || !rows.every(row => isRecord(row) && typeof row.item === 'string' && expected.delete(row.item))) {
    throw invalidBatch(dir, '上机验证的逐条结果与本批原始用例清单不一致');
  }
  return { effective: true };
}

async function batchPositions(open: unknown, state: StateView, mergeDir: string, returnsDir: string): Promise<BatchPosition[] | undefined> {
  if (!isRecord(open) || !Array.isArray(open.batches) || open.batches.length <= 1) return;
  const plan = state.plan_run;
  if (open.plan_run !== plan) throw invalidBatch(state.open ?? 'open-compile.json', `分批记录不属于脚本编写运行 ${plan}`);
  const excluded = new Set(state.cases.filter(c => c.stage === 'excluded').map(c => c.autoid));
  const pending = new Set(state.cases.filter(c => c.stage !== 'excluded').map(c => c.autoid));
  const batches: BatchPosition[] = [];
  for (const [i, entry] of open.batches.entries()) {
    if (!isRecord(entry) || entry.batch !== i + 1 || !Array.isArray(entry.cases) || !entry.cases.every(id => typeof id === 'string' && (excluded.has(id) || pending.delete(id)))) {
      throw invalidBatch(state.open ?? 'open-compile.json', `第 ${i + 1} 批与脚本编写运行的用例清单不一致`);
    }
    const cases = entry.cases.filter(id => !excluded.has(id));
    if (!cases.length) continue;
    const batch = i + 1, suffix = batches.length ? `-b${batch}` : '';
    const dir = mergeDir + suffix, returns_dir = returnsDir + suffix;
    const made = await readJson(join(dir, 'open-merge.json'));
    let merge_run: string | null = null;
    if (made !== null || existsSync(join(dir, 'open-merge.json'))) {
      const saved = await readJson(join(dir, 'merge-state.json'));
      if (!isRecord(made) || made.schema !== 'open-merge@1' || made.plan_run !== plan || typeof made.merge_run !== 'string' ||
        (made.batch !== undefined && made.batch !== batch) || (isRecord(saved) && saved.batch !== undefined && saved.batch !== batch) ||
        batches.some(b => b.merge_run === null || b.merge_run === made.merge_run)) throw invalidBatch(dir, `第 ${batch} 批的合并记录不完整或与本轮不一致`);
      merge_run = made.merge_run;
    }
    const row: BatchPosition = { batch, dir, merge_run, returns_dir, effective: false };
    if (existsSync(returns_dir)) {
      if (!merge_run) throw invalidBatch(dir, `第 ${batch} 批有回传目录，缺少脚本合并运行的记录`);
      const index = await readJson(join(returns_dir, 'index.json'));
      if (index !== null) Object.assign(row, batchOutcome(returns_dir, index, plan, merge_run, cases));
      else if ((await readdir(returns_dir)).length) row.incomplete = true;
    }
    batches.push(row);
  }
  if (pending.size) throw invalidBatch(state.open ?? 'open-compile.json', `分批记录缺少 ${pending.size} 条用例`);
  return batches;
}

const itemFile = (state: StateView, c: CaseView): string => join(state.plan_dir, 'items', `${c.run_index ?? c.plan.index}.json`);

async function deterministicResidueChecks(input: {
  round: string;
  planDir: string;
  openRecord: Record<string, unknown> | null;
  done: { dir: string; index: Record<string, unknown> } | null;
  unsent: boolean;
  unsentFacts: Array<{ fact: string; next_action: string }>;
  allPassed: boolean;
}): Promise<{ booking: string; inventory: string; bed?: string; checks: ResidueCheck[] } | undefined> {
  const booking = typeof input.openRecord?.booking === 'string' && /^run_[0-9a-z]{16,32}$/.test(input.openRecord.booking) ? input.openRecord.booking : '';
  if (!booking) return undefined;
  const needResidue =
    (input.unsent && input.unsentFacts.some((f) => /残留/.test(`${f.fact} ${f.next_action}`))) ||
    (input.done !== null && (!input.allPassed || (Array.isArray(input.done.index.jobs) && input.done.index.jobs.some((j) => isRecord(j) && (j.aborted !== undefined || (Array.isArray(j.rows) && j.rows.some((r) => isRecord(r) && Array.isArray(r.execution_refused) && r.execution_refused.length > 0)))))));
  if (!needResidue) return undefined;
  const profile = await readJson(join(input.planDir, 'sources', 'profile.json'));
  const contract = await readJson(join(input.planDir, 'sources', 'contract.json'));
  const prof = isRecord(profile) ? profile : null;
  const seats = prof && Array.isArray(prof.seats) ? prof.seats.filter((s): s is Record<string, unknown> => isRecord(s) && typeof s.device === 'string' && s.device !== '') : [];
  const cleanup = isRecord(contract) && isRecord(contract.cleanup) && Array.isArray(contract.cleanup.rules) ? contract.cleanup : null;
  if (!prof || !seats.length || !cleanup) return undefined;
  const objects = Array.isArray(cleanup.objects) ? cleanup.objects.filter((v): v is string => typeof v === 'string') : [];
  const targetSeat = seats.find((s) => typeof s.object === 'string' && objects.includes(s.object)) ?? seats[0]!;
  const device = String(targetSeat.device);
  const bed = typeof prof.bed === 'string' && prof.bed ? prof.bed : undefined;
  const inventory = typeof input.openRecord?.inventory === 'string' && input.openRecord.inventory ? input.openRecord.inventory : 'doc:doc:bed-topology';
  const checks: ResidueCheck[] = [];
  const seen = new Set<string>();
  for (const rule of cleanup.rules as unknown[]) {
    const probe = isRecord(rule) && isRecord(rule.probe) ? rule.probe : null;
    if (!probe || probe.read_only !== true || typeof probe.command !== 'string' || !probe.command.trim()) continue;
    const line = probe.command.trim();
    const key = `${device}\0${line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const out = join(input.round, READS_DIRECTORY, `cleanup-${readFileName(`${device}-${line}`)}`);
    if (!existsSync(out)) checks.push({ device, line, out });
  }
  return checks.length ? { booking, inventory, ...(bed ? { bed } : {}), checks } : undefined;
}

export async function position(input: { state: string; open: string; recomposeDir: string; planDir: string }): Promise<Position> {
  const record = await readJson(input.open);
  const raw = await readJson(input.state);
  const cpRaw = await readJson(join(dirname(input.state), CHECKPOINT_FILE));  const checkpoint = isRecord(cpRaw) && cpRaw.schema === 'compile-checkpoint@1' ? cpRaw : undefined;
  const base = {
    schema: 'compile-position@1' as const,
    scope_card: existsSync('scope.md'),
    opened: { exists: existsSync(input.open), record: isRecord(record) ? record : null },
    downloads: { recompose: existsSync(join(input.recomposeDir, 'run.json')), plan: existsSync(join(input.planDir, 'run.json')) },
    ...(checkpoint ? { checkpoint } : {}),
  };
  if (raw === null) return { ...base, state: null };
  if (!isRecord(raw) || raw.schema !== 'compile-pipeline@1' || !Array.isArray(raw.cases)) throw new Error(`--state ${input.state} 不是流水线的状态文件；用 pipeline.ts init 建一份`);
  const state = raw as unknown as StateView;
  const round = roundDirectory(state.plan_dir);
  const inPlay = state.cases.filter((c) => c.stage !== 'excluded');

  const { run, runs: currentRuns, latest, refused, inProgress } = await mergeRunOf(round, state.plan_run);
  const everyRun: string[] = [];
  for (const row of [...(state.plan_history ?? []), { run: state.plan_run, dir: state.plan_dir }]) {
    const found = row.run === state.plan_run ? currentRuns : (await mergeRunOf(roundDirectory(row.dir), row.run)).runs;
    everyRun.push(...found);
  }

  const attempts = await numbered(round, RETURNS_PREFIX);
  const nextReturns = join(round, `${RETURNS_PREFIX}${(attempts.at(-1)?.n ?? 0) + 1}`);
  const nextMerge = join(round, `${MERGE_PREFIX}${(latest?.n ?? 0) + 1}`);
  const currentOpen = state.open && state.open !== input.open ? await readJson(state.open) : record;
  const batches = await batchPositions(currentOpen, state, latest?.dir ?? nextMerge, attempts.at(-1)?.dir ?? nextReturns);
  const incomplete = inProgress || Boolean(!refused && batches?.some(b => b.merge_run) && batches.some(b => !b.merge_run));
  const done = batches && (!batches.length || batches.some(b => !b.effective)) ? null : await latestReturns(round, state.plan_run);
  let unsent = batches?.some(b => b.unsent) ?? false;
  const unsentFacts = batches?.flatMap(b => b.unsent_facts ?? []) ?? [];
  if (!done && !batches) {
    for (const attempt of attempts.slice().reverse()) {
      const idx = await readJson(join(attempt.dir, 'index.json'));
      checkReturnsFormat(idx, join(attempt.dir, 'index.json'));
      if (!isRecord(idx) || idx.schema !== 'device-returns@1' || !Array.isArray(idx.jobs)) continue;
      const jobs = (idx.jobs as unknown[]).filter(isRecord);
      unsent = jobs.some((job) => job.outcome === 'not_dispatched') && ranJob(jobs) === undefined;
      if (unsent) unsentFacts.push(...unsentFactsOf(jobs));
      break;
    }
  }
  let passed = 0;
  const rows: ReturnRow[] = [];
  if (done) {
    const byCase = await readBatchReturns(done.dir, state.plan_run, done.index);
    const blamed = culprits([...byCase.values()].map(({ row }) => row));
    for (const c of state.cases.filter((row) => row.stage === 'ready')) {
      const entry = byCase.get(c.autoid);
      if (!entry) { rows.push({ k: c.k, autoid: c.autoid, index: c.plan.index, verdict: 'missing', failed: true, unjudged: false, output: false, log: null, item_file: itemFile(state, c), prior: (c.prior ?? []).map((p) => ({ ...p })) }); continue; }
      const { row, dir } = entry;
      if (row.verdict === 'pass') { passed++; continue; }
      rows.push({
        k: c.k, autoid: c.autoid, index: c.plan.index, verdict: String(row.verdict ?? ''), failed: failedRow(row, blamed), unjudged: unjudged(row),
        output: typeof row.log === 'string' || (isRecord(row.sessions) && Object.values(row.sessions).some((file) => typeof file === 'string')),
        ...(dir !== done.dir ? { returns_dir: dir } : {}),
        log: typeof row.log === 'string' ? row.log : null, item_file: itemFile(state, c), prior: (c.prior ?? []).map((p) => ({ ...p })),
      });
    }
  }
  const allPassed = done !== null && rows.length === 0;
  const residueChecks = await deterministicResidueChecks({ round, planDir: state.plan_dir, openRecord: isRecord(record) ? record : null, done, unsent, unsentFacts, allPassed });
  const notesDir = join(round, NOTES_DIRECTORY);
  const have = (await readdir(notesDir).catch(() => [] as string[])).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort();
  const count = (stage: string) => state.cases.filter((c) => c.stage === stage).length;
  const planDirs = await numbered(round, PLANS_PREFIX);
  const latestPlanDir = planDirs.at(-1)?.dir;
  return {
    ...base,
    state: {
      judge: state.judge === 'model' || state.judge === 'jev' ? state.judge : 'plumb',
      ...(state.width !== undefined && Number.isSafeInteger(state.width) && state.width >= 1 && state.width <= 20 ? { width: state.width } : {}),
      recompose_run: state.recompose_run, plan_run: state.plan_run, plan_dir: state.plan_dir, open: state.open ?? '', round_dir: round,
      limits: { device_rounds: MAX_ROUNDS, volumes: MAX_VOLUMES },
      volume: state.volume ? { ...state.volume } : null,
      counts: { cases: state.cases.length, in_play: inPlay.length, ready: count('ready'), stopped: count('stopped'), excluded: count('excluded'), unfinished: state.cases.filter((c) => RUNNING.has(c.stage)).length },
      device_rounds: Math.max(0, ...state.cases.map((c) => c.device_rounds ?? 0)),
      stopped: state.cases.filter((c) => c.stage === 'stopped').map((c) => ({ k: c.k, autoid: c.autoid, reason: c.stopped ?? '', retried: c.retried === state.plan_run })),
      attribution_codes: ATTRIBUTION.map((code) => ({ code, label: labelOf('attribution', code) })),
      excluded: state.cases.filter((c) => c.stage === 'excluded').map((c) => ({ autoid: c.autoid, title: c.title, reason: c.excluded ?? '' })),
      reviewed: inPlay.filter((c) => c.review?.length).map((c) => ({ autoid: c.autoid, notes: c.review! })),
      plans: { dir: join(round, `${PLANS_PREFIX}${(planDirs.at(-1)?.n ?? 0) + 1}`), ...(latestPlanDir ? { latest: latestPlanDir } : {}) },
      merge: { dir: incomplete ? latest!.dir : nextMerge, run, refused, ...(incomplete ? { in_progress: true } : {}) },
      ...(batches ? { batches } : {}),
      merge_runs: everyRun,
      delivery: { dir: `${DELIVERY_PREFIX}${((await numbered('.', DELIVERY_PREFIX)).at(-1)?.n ?? 0) + 1}` },
      returns: { dir: nextReturns, done: done?.dir ?? null, ...(unsent ? { unsent: true } : {}), ...(unsentFacts.length ? { unsent_facts: unsentFacts } : {}), passed, all_passed: allPassed, rows },
      ...(residueChecks ? { residue_checks: residueChecks } : {}),
      notes: { dir: notesDir, have },
    },
  };
}
