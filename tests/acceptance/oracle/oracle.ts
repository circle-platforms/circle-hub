// Independent reference implementation of the Hub's verdict rules, derived from the model elements V01 V03 V04 V05 V06
// W02 W07 W08 T03 and from the shapes in contracts/src, never from hub/runs/engine or hub/rules. `expected` is pure: small
// plain descriptions in, the TTCN-3 layer verdicts, requirement status, attribution, IEEE 1044 anomaly code, cell projection,
// VerdictSummary, delivery disposition, counts and errors of one submission out. Where the model leaves a detail open the
// rule is marked CHOICE-<n>; README.md lists every choice and everything the scenarios do not cover.
import type { Ieee1044AnomalyCode, ProtocolCode } from '../../../contracts/generated/protocol.ts';
import {
  DELIVERY_DISPOSITION,
  LAYER,
  UNSATISFIED_REASON,
  type Acceptance,
  type AcceptedProducer,
  type Attribution,
  type CheckTier,
  type DeliveryDisposition,
  type Epistemic,
  type ErrorHandling,
  type Layer,
  type Reason,
  type RequirementStatus,
  type SourceRole,
  type UnsatisfiedReason,
  type Verdict,
} from '../../../contracts/generated/vocabulary.ts';
import {
  ieee1044ForAttribution,
  summarizeVerdicts,
  type VerdictSummary,
} from '../../../contracts/src/validation.ts';

// ---------------------------------------------------------------- descriptions (input)

/** The reasons an inconclusive or errored check verdict carries (V01 R[2]: timeout, missing input, check error). */
export const CHECK_INCONC_REASONS = ['timeout', 'missing_input'] as const satisfies readonly Reason[];
export type CheckInconcReason = (typeof CHECK_INCONC_REASONS)[number];

export const CHECK_ERROR_REASONS = ['check_error'] as const satisfies readonly Reason[];
export type CheckErrorReason = (typeof CHECK_ERROR_REASONS)[number];

export const CHECK_UNKNOWN_REASONS = [...CHECK_INCONC_REASONS, ...CHECK_ERROR_REASONS] as const satisfies readonly Reason[];
export type CheckUnknownReason = (typeof CHECK_UNKNOWN_REASONS)[number];

/** One outcome a check returned about one item (V01): pass, fail with a code at a tier, inconc, or error with a reason. */
export type Outcome =
  | { verdict: Extract<Verdict, 'pass'> }
  | { verdict: Extract<Verdict, 'fail'>; code: string; tier: CheckTier }
  | { verdict: Extract<Verdict, 'inconc'>; reason: CheckInconcReason }
  | { verdict: Extract<Verdict, 'error'>; reason: CheckErrorReason };

export interface CheckDescription {
  id: string;
  /** What the check judges (A03): only failures of the artifact under verification may send an item to rejected (W02 F[7]). */
  judges: Extract<SourceRole, 'subject' | 'artifact_under_verification'>;
  /** A declared tier replaces the tier of every outcome of the check (checks.json `tier`). */
  tier: CheckTier | null;
}

export interface ErrorRow {
  /** A failure code, or * for any other code. */
  code: string;
  action: ErrorHandling;
  /** Repair rounds of the whole requirement; given exactly on a repair row. */
  maxRounds?: number;
}

/** An item-level requirement as frozen at start_run (W02). */
export interface RequirementDescription {
  key: string;
  /** A required requirement that stops awaiting completion at a declared layer puts the item into pending (V05 R[3] step 4). */
  required: boolean;
  /** The declared layers, a non-empty subset of the layer axis (V03 R[0]). */
  layers: Layer[];
  producer: AcceptedProducer;
  /** Only meaningful for an independent judgment: whether the client-declared independence is accepted (A04 R[4]). */
  acceptsDeclaredIndependence: boolean;
  /** Ids of the installed checks, in order; none means no check is installed (V01 R[1]). */
  checks: string[];
  /** The failure codes a negative item is expected to produce (an expected-outcome override); null when there is none. */
  negativeCodes: string[] | null;
  errorTable: ErrorRow[];
}

/** Who produced a submission: the session the Hub observed and the model the client declared. */
export interface Party {
  session: string | null;
  model: string;
}

export interface RunDescription {
  /** The items of the run in projection order; `negative` is the item field the expected-outcome override tests. */
  items: { id: string; negative: boolean }[];
  requirements: RequirementDescription[];
  /** Keys of run-level requirements (cross-item claims): they never appear in an item result (V05 R[4]). */
  runLevel: string[];
  checks: CheckDescription[];
  roundsUsed: number;
  chargedRounds?: Record<string, number>;
  repairHistory?: { current: string; earlier: Array<{ submission: string; requirements: string[] }> };
  /** The author an independent judgment must be independent of: the predecessor run's accepted submission; null when unknown. */
  author: Party | null;
}

/** The handling an item entry of the submission declares (W07 F[2]); an item without an entry is missing (W07 R[3]). */
export type HandlingDescription = { handling: 'handled' } | { handling: 'skipped' };

export interface SubmissionDescription {
  judge: Party;
  items: Record<string, HandlingDescription>;
  /** Defects that make the whole submission not accepted (T03 R[3]), by the protocol code each must produce. */
  defects: ProtocolCode[];
}

/** check id -> item id -> the outcomes that check returned about that item, in order. */
export type CheckOutcomes = Record<string, Record<string, Outcome[]>>;

// ---------------------------------------------------------------- expectations (output)

export interface ExpectedLayer {
  layer: Layer;
  verdict: Verdict;
  confirmed?: boolean;
  code?: string;
  tier?: CheckTier;
  reason?: Reason;
  attribution?: Attribution;
  anomaly_code?: Ieee1044AnomalyCode;
}

export interface ExpectedRequirement {
  requirement: string;
  layers: ExpectedLayer[];
  status: RequirementStatus;
  unsatisfied_reason?: UnsatisfiedReason;
  verdict_summary: VerdictSummary;
}

/** One cell of an item (V03 R[3]): the strongest verdict under VERDICT_STRENGTH and non-pass verdict counts at that layer. */
export interface Cell {
  verdict: Verdict;
  counts: Partial<Record<Verdict, number>>;
}

export interface ExpectedItem {
  item: string;
  partition: DeliveryDisposition;
  /** The code that put the item into rejected (V05 F[1]). */
  code?: string;
  /** Why the item is pending (V05 F[3]). */
  reason?: Reason;
  verdict_summary: VerdictSummary;
  requirements: ExpectedRequirement[];
  /** Null for a layer no requirement of the run declares: "not applicable". */
  cells: Record<Layer, Cell | null>;
}

/** The parts of an `errors` entry the rules fix. `kind` says which rule produced it. */
export interface ExpectedError {
  kind: 'protocol' | 'refutation' | 'not_covered' | 'unknown';
  code?: string;
  item?: string;
  requirement?: string;
  rounds_left?: number;
}

export interface Expected {
  acceptance: Acceptance;
  rounds: { used: number; max: number };
  /** Every item in projection order with its delivery disposition and verdicts; empty when not accepted (V05 R[5]). */
  items: ExpectedItem[];
  verdict_summary: VerdictSummary;
  counts: Record<DeliveryDisposition, number> & { unknown: number };
  errors: ExpectedError[];
}

// ---------------------------------------------------------------- vocabulary-derived tables

/** V03 R[3]: cell strength order, worst first: error > fail > inconc > none > pass. */
const VERDICT_STRENGTH = { error: 5, fail: 4, inconc: 3, none: 2, pass: 1 } as const satisfies Record<Verdict, number>;
/** V03 R[4]: inconc, error and none are unknown/unsettled; pass and fail are settled. */
const UNKNOWN_VERDICT = { none: true, pass: false, inconc: true, fail: false, error: true } as const satisfies Record<Verdict, boolean>;
/** Reasons mapped to TTCN-3 error; all remaining Reason codes map to inconc. */
const ERROR_REASONS = new Set<Reason>(['check_error', 'budget_exhausted', 'output_failed']);
/** V05 R[3] step 4: transitional stopping reasons on a required requirement move the item into pending. */
const PENDING_REASONS = new Set<Reason>(['declared_skip', 'not_covered', 'awaiting_step', 'output_failed', 'repair_exhausted']);

export function isUnknown(verdict: Verdict): boolean {
  return UNKNOWN_VERDICT[verdict];
}

function verdictOfReason(reason: Reason): Extract<Verdict, 'inconc' | 'error'> {
  return ERROR_REASONS.has(reason) ? 'error' : 'inconc';
}

function attributed(attribution: Attribution): { attribution: Attribution; anomaly_code: Ieee1044AnomalyCode } {
  const { attribution: attr, anomaly_code } = ieee1044ForAttribution(attribution);
  return { attribution: attr, anomaly_code };
}

function layerVerdictEntry(layer: ExpectedLayer): { verdict: Verdict; epistemic?: Epistemic } {
  if (layer.confirmed === false) return { verdict: layer.verdict, epistemic: 'model_judgment' };
  if (layer.verdict === 'pass' || layer.verdict === 'fail') return { verdict: layer.verdict, epistemic: 'verified' };
  return { verdict: layer.verdict };
}

// ---------------------------------------------------------------- helpers

/** The row of the error table that handles a code: the exact row, else the * row (requirements.json), else none. */
export function rowFor(r: RequirementDescription, code: string): ErrorRow | null {
  return r.errorTable.find((e) => e.code === code) ?? r.errorTable.find((e) => e.code === '*') ?? null;
}

/** Repair rounds named by one row (W02 F[7]: the code maps to repair of at most n rounds). 0 when the row is not a repair. */
export function rowRounds(row: ErrorRow | null): number {
  return row?.action === 'repair' ? (row.maxRounds ?? 0) : 0;
}

/** The run's repair budget (W02 R[5]): the largest repair row of its requirements, 0 when none repairs. */
export function repairRounds(r: RequirementDescription): number {
  return Math.max(0, ...r.errorTable.map((e) => rowRounds(e)));
}

/** CHOICE-14: the run's maximum is the largest repair budget of its requirements. */
export function runMaxRounds(run: RunDescription): number {
  return Math.max(0, ...run.requirements.map(repairRounds));
}

/**
 * V04: who answers for a non-pass verdict that misses the expectation. T03 R[4] reserves producer_error for a statement
 * that disagrees with the source it cites, which these scenarios do not carry, so a repair row does not itself name the
 * producer. A check of the subject is the author's input (V04 F[1]); a check of the artifact under verification is the
 * producer's (V04 F[2]). A request is waiting (V04 F[3]). The unknown action names no one (V04 F[5]).
 */
function attributionOf(row: ErrorRow | null, judges: CheckDescription['judges']): Attribution {
  if (row?.action === 'request') return 'transient';
  if (row?.action === 'unknown') return 'unattributed';
  if (judges === 'subject') return 'author_input';
  if (judges === 'artifact_under_verification') return 'producer_error';
  return 'unattributed';
}

/** CHOICE-8/9: attribution of an inconclusive or errored verdict by its reason (V04). */
function attributionOfReason(reason: Reason): Attribution {
  switch (reason) {
    case 'timeout':
    case 'awaiting_step':
    case 'budget_exhausted':
      return 'transient';
    case 'missing_input':
    case 'integrity_unproven':
      return 'data_gap';
    case 'check_error':
    case 'not_covered':
    case 'output_failed':
    case 'repair_exhausted':
      return 'producer_error';
    case 'no_check':
    case 'declared_skip':
      return 'unattributed';
  }
}

/**
 * Whether an independent-judgment requirement may count this judge (W02 F[4], V03 F[2]; the requirement template says it
 * is satisfied only by another session and another model than the predecessor, and only when declared independence is
 * accepted). Anything else leaves independence unknown.
 */
export function independent(r: RequirementDescription, author: Party | null, judge: Party): boolean {
  if (author === null) return false;
  if (author.session === null || judge.session === null || author.session === judge.session) return false;
  if (author.model === judge.model) return false;
  return r.acceptsDeclaredIndependence;
}

function firstReason(reasons: UnsatisfiedReason[]): UnsatisfiedReason | undefined {
  // CHOICE-11: V03 F[2] lists the reasons in one order and the result holds one of them. The earliest listed is named.
  return UNSATISFIED_REASON.find((u) => reasons.includes(u));
}

export function cellOf(verdicts: readonly Verdict[]): Cell | null {
  if (verdicts.length === 0) return null;
  let strongest: Verdict = verdicts[0];
  const counts: Partial<Record<Verdict, number>> = {};
  for (const v of verdicts) {
    if (VERDICT_STRENGTH[v] > VERDICT_STRENGTH[strongest]) strongest = v;
    if (v !== 'pass') counts[v] = (counts[v] ?? 0) + 1;
  }
  return { verdict: strongest, counts };
}

// ---------------------------------------------------------------- one (item, requirement)

interface Evaluation {
  result: ExpectedRequirement;
  /** A repair-routed failure listed in errors (W08 R[1], W02 R[5]). */
  repair: ExpectedError | null;
  /** The code that rejects the item (V05 R[3] step 5). */
  reject: string | null;
}

function allLayers(r: RequirementDescription, layer: Omit<ExpectedLayer, 'layer'>): ExpectedLayer[] {
  return LAYER.filter((l) => r.layers.includes(l)).map((l) => ({ layer: l, ...layer }));
}

function stoppedRequirement(r: RequirementDescription, reason: Reason, extra: Partial<ExpectedLayer> = {}): ExpectedRequirement {
  // W07 R[2]-R[3], W02 R[5]: every declared layer is inconclusive with the stopping reason; requirement stays pending.
  const layers = allLayers(r, { verdict: verdictOfReason(reason), reason, ...attributed(attributionOfReason(reason)), ...extra });
  return {
    requirement: r.key,
    layers,
    status: 'pending',
    verdict_summary: summarizeVerdicts(layers.map(layerVerdictEntry)),
  };
}

function usedFor(run: RunDescription, r: RequirementDescription): number {
  if (run.repairHistory) return new Set(run.repairHistory.earlier
    .filter((attempt) => attempt.submission !== run.repairHistory!.current && attempt.requirements.includes(r.key))
    .map((attempt) => attempt.submission)).size;
  return run.chargedRounds?.[r.key] ?? (r.checks.some((id) => run.checks.some((c) => c.id === id && c.judges === 'artifact_under_verification')) ? run.roundsUsed : 0);
}

function evaluate(run: RunDescription, submission: SubmissionDescription, r: RequirementDescription, item: RunDescription['items'][number], outcomes: CheckOutcomes): Evaluation {
  const handling = submission.items[item.id];
  const needsArtifact = r.producer !== 'fact' || r.checks.some((id) => run.checks.some((c) => c.id === id && c.judges === 'artifact_under_verification'));
  if (needsArtifact && handling === undefined) return { result: stoppedRequirement(r, usedFor(run, r) >= repairRounds(r) ? 'repair_exhausted' : 'not_covered'), repair: null, reject: null };
  if (needsArtifact && handling?.handling === 'skipped') return { result: stoppedRequirement(r, usedFor(run, r) >= repairRounds(r) ? 'repair_exhausted' : 'declared_skip'), repair: null, reject: null };

  const checks = new Map(run.checks.map((c) => [c.id, c]));
  const listed: { outcome: Outcome; check: CheckDescription }[] = [];
  for (const id of r.checks) {
    const check = checks.get(id);
    if (check === undefined) throw new Error(`requirement ${r.key} names the unknown check ${id}`);
    const got = outcomes[id]?.[item.id] ?? [];
    // This generator supplies explicit outcomes; dedicated engine tests pin silence to check_error under V03 R[11].
    if (got.length === 0) throw new Error(`check ${id} returned no outcome for item ${item.id}`);
    for (const o of got) listed.push({ outcome: o.verdict === 'fail' && check.tier !== null ? { ...o, tier: check.tier } : o, check });
  }
  const expectedCodes = item.negative && r.negativeCodes !== null ? new Set(r.negativeCodes) : null;
  const errors = listed.filter((x): x is { outcome: Extract<Outcome, { verdict: 'error' }>; check: CheckDescription } => x.outcome.verdict === 'error');
  const fails = listed.filter((x): x is { outcome: Extract<Outcome, { verdict: 'fail' }>; check: CheckDescription } => x.outcome.verdict === 'fail');
  const inconcs = listed.filter((x): x is { outcome: Extract<Outcome, { verdict: 'inconc' }>; check: CheckDescription } => x.outcome.verdict === 'inconc');
  // An expected failure meets the override; any other failure misses it (V03 R[2]). The raw verdict is kept either way.
  const unexpected = fails.filter((x) => expectedCodes === null || !expectedCodes.has(x.outcome.code));
  const judging = r.producer !== 'fact';
  const staticDeclared = r.layers.includes('static');

  let staticLayer: ExpectedLayer | null = null;
  let met: boolean | null = null; // whether the static verdict meets the expected outcome; null when that is not decided
  let noProducer = false;
  let repair: ExpectedError | null = null;
  let reject: string | null = null;

  if (staticDeclared && r.checks.length === 0) {
    // V01 R[1], V03 R[1]: a declared static layer with no check is inconc (no_check). An independent judgment with nothing
    // installed has no producer (W02 R[4]).
    staticLayer = { layer: 'static', verdict: 'inconc', reason: 'no_check', ...attributed(attributionOfReason('no_check')) };
    met = null;
    noProducer = r.producer === 'independent_judgment';
  } else if (staticDeclared && errors.length > 0) {
    // TTCN-3 precedence: error outranks fail, inconc, pass, none.
    const reason = errors[0].outcome.reason;
    staticLayer = { layer: 'static', verdict: 'error', reason, ...attributed(attributionOfReason(reason)) };
    met = null;
  } else if (staticDeclared && fails.length > 0) {
    // TTCN-3 precedence: fail outranks inconc and pass.
    if (unexpected.length === 0) {
      const first = fails[0].outcome;
      staticLayer = { layer: 'static', verdict: 'fail', code: first.code, tier: first.tier };
      met = true;
    } else {
      // CHOICE-2: the first failure that misses the expectation, in check order then outcome order, is named and routed (T03 R[4]).
      const u = unexpected[0];
      const row = rowFor(r, u.outcome.code);
      // T03 R[4], W02 F[7]: repair rows apply only to checks that judge the artifact under verification.
      const isRepair = row?.action === 'repair' && u.check.judges === 'artifact_under_verification';
      const budget = isRepair ? rowRounds(row) : 0;
      if (isRepair && usedFor(run, r) >= budget) {
        return {
          result: stoppedRequirement(r, 'repair_exhausted'),
          repair: { kind: 'refutation', code: u.outcome.code, item: item.id, requirement: r.key, rounds_left: 0 },
          reject: null,
        };
      }
      if (row?.action === 'request') {
        const result = stoppedRequirement(r, 'awaiting_step');
        for (const layer of result.layers) {
          layer.code = u.outcome.code;
          layer.tier = u.outcome.tier;
          Object.assign(layer, attributed('transient'));
        }
        result.verdict_summary = summarizeVerdicts(result.layers.map(layerVerdictEntry));
        return { result, repair: { kind: 'refutation', code: u.outcome.code, item: item.id, requirement: r.key }, reject: null };
      }
      staticLayer = { layer: 'static', verdict: 'fail', code: u.outcome.code, tier: u.outcome.tier, ...attributed(attributionOf(row, u.check.judges)) };
      met = false;
      if (row?.action === 'unknown') repair = { kind: 'refutation', code: u.outcome.code, item: item.id, requirement: r.key };
      if (isRepair) {
        repair = { kind: 'refutation', code: u.outcome.code, item: item.id, requirement: r.key, rounds_left: Math.max(0, budget - usedFor(run, r)) };
      }
      // W02 F[7], V05 R[2]: reject only a blocking code of a check that judges the artifact under verification.
      if (row?.action === 'reject' && u.outcome.tier === 'blocking' && u.check.judges === 'artifact_under_verification') reject = u.outcome.code;
    }
  } else if (staticDeclared && inconcs.length > 0) {
    // V01 R[2], R[6]: an inconclusive check outcome keeps its reason and attribution.
    const reason = inconcs[0].outcome.reason;
    staticLayer = { layer: 'static', verdict: 'inconc', reason, ...attributed(attributionOfReason(reason)) };
    met = null;
  } else if (staticDeclared) {
    // V01 R[6]: check passed; judgments set confirmed: false so VerdictSummary tracks unconfirmed model judgments.
    staticLayer = judging ? { layer: 'static', verdict: 'pass', confirmed: false } : { layer: 'static', verdict: 'pass' };
    met = expectedCodes === null;
  }

  const layers: ExpectedLayer[] = [];
  const reasons: UnsatisfiedReason[] = [];
  let pending = false;
  if (staticLayer !== null) {
    layers.push(staticLayer);
    if (noProducer) reasons.push('no_producer');
    else if (met === null) pending = true;
    else if (!met) reasons.push('outcome_mismatch');
  }
  if (r.layers.includes('dynamic')) {
    // V03 R[1], R[5], R[7]: declared dynamic layer with no integrity-proven observation stays none (no_check).
    layers.push({ layer: 'dynamic', verdict: 'none', reason: 'no_check' });
    pending = true;
  }
  if (!staticDeclared && r.producer === 'independent_judgment' && r.checks.length === 0) reasons.push('no_producer');
  // Independence is a property of a judgment actually returned. Inconc, error or fail does not satisfy it (V03 F[2]).
  if (r.producer === 'independent_judgment' && staticLayer?.verdict === 'pass' && !independent(r, run.author, submission.judge)) reasons.push('independence_unknown');

  const reason = firstReason(reasons);
  const verdict_summary = summarizeVerdicts(layers.map(layerVerdictEntry));
  const result: ExpectedRequirement =
    reason !== undefined
      ? { requirement: r.key, layers, status: 'unsatisfied', unsatisfied_reason: reason, verdict_summary }
      : { requirement: r.key, layers, status: pending ? 'pending' : 'satisfied', verdict_summary };
  return { result, repair, reject };
}

// ---------------------------------------------------------------- the validation of one submission

function validate(run: RunDescription): void {
  const ids = new Set<string>();
  for (const it of run.items) {
    if (ids.has(it.id)) throw new Error(`item ${it.id} is listed twice`);
    ids.add(it.id);
  }
  const keys = new Set<string>();
  for (const r of run.requirements) {
    if (keys.has(r.key) || run.runLevel.includes(r.key)) throw new Error(`requirement ${r.key} is listed twice`);
    keys.add(r.key);
    if (r.layers.length === 0) throw new Error(`requirement ${r.key} declares no layer`);
    for (const row of r.errorTable) if ((row.action === 'repair') !== (row.maxRounds !== undefined)) throw new Error(`requirement ${r.key}: a repair row names its rounds, and only a repair row`);
  }
}

export function expected(run: RunDescription, submission: SubmissionDescription, outcomes: CheckOutcomes): Expected {
  validate(run);
  const checks = new Map(run.checks.map((c) => [c.id, c]));
  const max = runMaxRounds(run);
  const used = Math.min(max, Math.max(0, ...run.requirements.map((r) => Math.min(usedFor(run, r), repairRounds(r)))));
  const rounds = { used, max };
  const zero = { ...(Object.fromEntries(DELIVERY_DISPOSITION.map((d) => [d, 0])) as Record<DeliveryDisposition, number>), unknown: 0 };

  if (submission.defects.length > 0) {
    // T03 R[3], W08 R[1]: not accepted; no partitions and no layer verdicts (V05 R[5]); errors list every code and item failures.
    const errors: ExpectedError[] = submission.defects.map((code) => ({ kind: 'protocol', code }));
    for (const item of run.items) {
      for (const r of run.requirements) {
        const e = evaluate(run, submission, r, item, outcomes);
        if (e.repair !== null) errors.push(e.repair);
        if (e.reject !== null) errors.push({ kind: 'refutation', code: e.reject, item: item.id, requirement: r.key });
      }
    }
    return { acceptance: 'not_accepted', rounds, items: [], verdict_summary: summarizeVerdicts([]), counts: zero, errors };
  }

  const items: ExpectedItem[] = [];
  const errors: ExpectedError[] = [];
  const counts = { ...zero };
  for (const item of run.items) {
    const evaluations = run.requirements.map((r) => evaluate(run, submission, r, item, outcomes));
    const requirements = evaluations.map((e) => e.result);
    for (let i = 0; i < evaluations.length; i++) {
      const e = evaluations[i];
      if (e.repair !== null && (e.repair.rounds_left === undefined || e.repair.rounds_left === 0)) errors.push(e.repair);
      if (e.reject !== null) errors.push({ kind: 'refutation', code: e.reject, item: item.id, requirement: run.requirements[i].key });
    }

    // V03 R[10] and W07 R[2]-R[3]: every unresolved fact and missing artifact is visible with its own budget.
    for (const [i, r] of run.requirements.entries()) {
      const left = Math.max(0, repairRounds(r) - usedFor(run, r));
      const handling = submission.items[item.id]?.handling;
      const needsArtifact = r.producer !== 'fact' || r.checks.some((id) => checks.get(id)?.judges === 'artifact_under_verification');
      for (const id of r.checks) {
        if (handling !== 'handled' && checks.get(id)?.judges === 'artifact_under_verification') continue;
        for (const outcome of outcomes[id]?.[item.id] ?? []) if (outcome.verdict === 'inconc' || outcome.verdict === 'error') errors.push({ kind: 'unknown', code: outcome.reason, item: item.id, requirement: r.key, rounds_left: left });
      }
      if (handling !== 'handled' && needsArtifact) errors.push({ kind: 'not_covered', code: left === 0 ? 'repair_exhausted' : handling === 'skipped' ? 'declared_skip' : 'not_covered', item: item.id, requirement: r.key, rounds_left: left });
      for (const layer of evaluations[i].result.layers) {
        if (!layer.reason || !isUnknown(layer.verdict)) continue;
        const existing = errors.find((e) => e.item === item.id && e.requirement === r.key && (e.code === layer.reason || (layer.code !== undefined && e.code === layer.code)));
        if (existing) existing.rounds_left ??= left;
        else errors.push({ kind: 'unknown', code: layer.reason, item: item.id, requirement: r.key, rounds_left: left });
      }
    }

    // V05 R[3] in its order (steps 1-3 need effects and dispositions, which these scenarios do not carry).
    let partition: DeliveryDisposition = 'accepted';
    let code: string | undefined;
    let reason: Reason | undefined;
    const omitted = submission.items[item.id] === undefined && run.requirements.some((r) => r.producer !== 'fact' || r.checks.some((id) => run.checks.some((c) => c.id === id && c.judges === 'artifact_under_verification')));
    if (omitted) {
      const judgments = run.requirements.filter((r) => r.producer !== 'fact' && r.checks.length > 0);
      errors.push({ kind: 'not_covered', code: 'core.coverage.shortfall', item: item.id, rounds_left: judgments.length ? Math.min(...judgments.map((r) => Math.max(0, repairRounds(r) - usedFor(run, r)))) : 0 });
    }
    if (submission.items[item.id] === undefined && run.requirements.some((r) => r.required && (r.producer !== 'fact' || r.checks.some((id) => run.checks.some((c) => c.id === id && c.judges === 'artifact_under_verification'))))) {
      // Step 4 and W07 R[3]: the submission does not cover the item.
      partition = 'pending';
      reason = run.requirements.some((r, i) => r.required && requirements[i].layers.some((l) => l.reason === 'repair_exhausted')) ? 'repair_exhausted' : 'not_covered';
    } else {
      const stopped = run.requirements
        .map((r, i) => ({ r, layers: requirements[i].layers }))
        .find((x) => x.r.required && x.layers.some((l) => l.reason !== undefined && PENDING_REASONS.has(l.reason)));
      const rejecting = evaluations.find((e) => e.reject !== null);
      if (stopped !== undefined) {
        // Step 4: a required requirement stops awaiting completion at a declared layer.
        partition = 'pending';
        reason = stopped.layers.find((l) => l.reason !== undefined && PENDING_REASONS.has(l.reason))?.reason;
      } else if (rejecting !== undefined && rejecting.reject !== null) {
        // Step 5: the artifact under verification is refused by a blocking check. The code is already in errors.
        partition = 'rejected';
        code = rejecting.reject;
      }
    }

    const cells = Object.fromEntries(
      LAYER.map((layer) => [layer, cellOf(requirements.flatMap((q) => q.layers.filter((l) => l.layer === layer).map((l) => l.verdict)))]),
    ) as Record<Layer, Cell | null>;
    const entry: ExpectedItem = {
      item: item.id,
      partition,
      verdict_summary: summarizeVerdicts(requirements.flatMap((q) => q.layers).map(layerVerdictEntry)),
      requirements,
      cells,
    };
    if (code !== undefined) entry.code = code;
    if (reason !== undefined) entry.reason = reason;
    items.push(entry);
    counts[partition]++;
    if (requirements.some((q) => q.layers.some((l) => isUnknown(l.verdict)))) counts.unknown++;
  }
  const verdict_summary = summarizeVerdicts(items.flatMap((it) => it.requirements.flatMap((r) => r.layers)).map(layerVerdictEntry));
  return { acceptance: 'accepted', rounds, items, verdict_summary, counts, errors };
}
