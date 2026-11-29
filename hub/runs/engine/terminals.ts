import { labelOf } from '../../../contracts/generated/vocabulary.ts';
import type {
  AcceptedProducer,
  Attribution,
  CheckTier,
  Epistemic,
  ErrorHandling,
  Independence,
  ItemHandling,
  Reason,
  RequirementStatus,
  SourceRole,
  UnsatisfiedReason,
  Verdict,
} from '../../../contracts/generated/vocabulary.ts';
import type { ErrorHandlingRow, RequirementTemplate } from '../../../contracts/src/pack.ts';
import {
  UnknownExit,
  ieee1044ForAttribution,
  isUnknownVerdict,
  summarizeVerdicts,
  worseVerdict,
  type DeliveryDispositions,
  type LayerResult,
  type RequirementResult,
  type VerdictSummary,
} from '../../../contracts/src/validation.ts';
import type { CheckOutcome } from '../../rules/api.ts';
import { valueAt } from './util.ts';

/** One outcome of one check, with the role of what that check judges (A03, checks.json `judges`). */
export interface JudgedOutcome {
  outcome: CheckOutcome;
  check: string;
  judges: SourceRole;
}

export function isSandboxFailure(outcome: CheckOutcome): boolean {
  return (outcome.verdict === 'inconc' || outcome.verdict === 'error') && typeof outcome.data?.sandbox === 'string';
}

/**
 * V01 R[2]: execution errors and exhausted budgets map to `error`; missing inputs, timeouts, unbuilt checks and
 * transitional waiting causes map to `inconc`.
 */
const REASON_VERDICT = {
  no_check: 'inconc',
  check_error: 'error',
  timeout: 'inconc',
  missing_input: 'inconc',
  integrity_unproven: 'inconc',
  budget_exhausted: 'error',
  declared_skip: 'inconc',
  not_covered: 'inconc',
  awaiting_step: 'inconc',
  output_failed: 'error',
  repair_exhausted: 'inconc',
} as const satisfies Record<Reason, Extract<Verdict, 'inconc' | 'error'>>;

/** V05 R[3]: transitional/waiting reasons that place a required item into `pending`. */
export const PENDING_REASONS = {
  declared_skip: true,
  not_covered: true,
  awaiting_step: true,
  output_failed: true,
  repair_exhausted: true,
} as const satisfies Partial<Record<Reason, true>>;

export function isPendingReason(reason: Reason | undefined): boolean {
  return reason !== undefined && Object.hasOwn(PENDING_REASONS, reason);
}

/**
 * Reasons that make a requirement incomplete at every layer it declares: a skipped item (W07 R[2]), an item the submission
 * did not cover (W07 R[3]), used-up repair rounds (W02 R[5]) and a used-up budget (P11 R[3]).
 */
const EVERY_LAYER = { declared_skip: true, not_covered: true, repair_exhausted: true, budget_exhausted: true } as const satisfies Partial<Record<Reason, true>>;

function everyLayer(reason: Reason | undefined): reason is keyof typeof EVERY_LAYER {
  return reason !== undefined && Object.hasOwn(EVERY_LAYER, reason);
}

/** What a submission said about an item, for requirements that accept judgments. */
export type Handling = ItemHandling | Extract<Reason, 'not_covered'>;

/** What the check contract expects for one (item, requirement): pass, or a failure with one of some codes. */
export interface Expectation {
  outcome: Extract<Verdict, 'pass' | 'fail'>;
  codes: string[];
}

/** RequirementTemplate.expected: a negative case whose item field matches an override expects that failure. */
export function expectationFor(template: RequirementTemplate, fields: Record<string, unknown>): Expectation {
  for (const override of template.expected?.overrides ?? []) {
    if (valueAt(fields, override.when.pointer) === override.when.equals) return { outcome: 'fail', codes: [...override.codes] };
  }
  return { outcome: 'pass', codes: [] };
}

export interface StaticInput {
  producer: AcceptedProducer;
  /** A judgment requirement without a slot to fill has no producer (W02 R[4]). Fact requirements always have the Hub. */
  hasProducer: boolean;
  /** Checks the requirement declares. */
  checks: number;
  /** Every outcome of those checks for this item (or for the run). */
  outcomes: JudgedOutcome[];
  /** For requirements that accept judgments; null for facts. */
  handling: Handling | null;
  expectation: Expectation;
}

/** The static terminal before the error handling table is applied. */
export interface RawStatic {
  verdict: Verdict;
  confirmed?: boolean;
  pending: boolean;
  code?: string;
  tier?: CheckTier;
  reason?: Reason;
  /** The failure the verdict shows when it is fail. */
  primary?: JudgedOutcome;
  /** Failures that do not meet the expectation (all of them when pass is expected). */
  unexpected: JudgedOutcome[];
  /** Every failure is one the expectation names. */
  expectedFailure: boolean;
}

const firstReason = (outcomes: readonly JudgedOutcome[]): Reason => outcomes.find((o) => o.outcome.reason !== undefined)?.outcome.reason ?? 'check_error';

/** V01 R[5], V01 R[6], V03 R[1], W07 R[2]-R[3]: the static terminal of one (item, requirement) from its check outcomes. */
export function staticTerminal(input: StaticInput): RawStatic {
  const none = { unexpected: [], expectedFailure: false };
  // W07 R[2]-R[3]: skip and not covered are declarations about the item. They cover every requirement, including one
  // with no producer, before any check.
  if (input.handling === 'skipped') return { verdict: 'inconc', reason: 'declared_skip', pending: true, ...none };
  if (input.handling === 'not_covered') return { verdict: 'inconc', reason: 'not_covered', pending: true, ...none };
  if (!input.hasProducer) return { verdict: 'inconc', reason: 'no_check', pending: false, ...none };
  const judgment = input.producer !== 'fact';
  if (!judgment && (input.checks === 0 || input.outcomes.length === 0)) {
    const reason: Reason = input.checks === 0 ? 'no_check' : 'check_error';
    return { verdict: REASON_VERDICT[reason], reason, pending: false, ...none };
  }
  const fails = input.outcomes.filter((o) => o.outcome.verdict === 'fail');
  const expected = (o: JudgedOutcome): boolean => input.expectation.outcome === 'fail' && o.outcome.code !== undefined && input.expectation.codes.includes(o.outcome.code);
  const unexpected = fails.filter((o) => !expected(o));
  const pool = unexpected.length > 0 ? unexpected : fails;
  const primary = pool.find((o) => o.outcome.tier === 'blocking') ?? pool[0];
  const expectedFailure = fails.length > 0 && unexpected.length === 0;
  // TTCN-3 lattice (V01 R[5]): none < pass < inconc < fail < error (monotone, never downgrades).
  const errors = input.outcomes.filter((o) => o.outcome.verdict === 'error');
  if (errors.length > 0) {
    const outputFailed = errors.find((o) => o.outcome.reason === 'output_failed');
    const reason = outputFailed !== undefined ? 'output_failed' : firstReason(errors);
    return { verdict: 'error', reason, pending: isPendingReason(reason), unexpected, expectedFailure };
  }
  if (fails.length > 0) {
    return { verdict: 'fail', code: primary.outcome.code ?? 'check_error', tier: primary.outcome.tier, primary, unexpected, expectedFailure, pending: false };
  }
  const inconcs = input.outcomes.filter((o) => o.outcome.verdict === 'inconc');
  if (inconcs.length > 0) {
    const waiting = inconcs.find((o) => isPendingReason(o.outcome.reason));
    const reason = waiting !== undefined ? waiting.outcome.reason! : firstReason(inconcs);
    return { verdict: 'inconc', reason, pending: isPendingReason(reason), ...none };
  }
  return { verdict: 'pass', ...(judgment ? { confirmed: false } : {}), pending: false, ...none };
}

/** Selector priority: exact code, then generated cause, then wildcard (W02 F[7]). */
export function routeOf(rows: readonly ErrorHandlingRow[], code?: string, reason?: Reason, outcome?: JudgedOutcome): ErrorHandlingRow | undefined {
  if (outcome) rows = rows.filter((row) => rowApplies(row, outcome));
  const exact = code === undefined || code === '*' ? undefined : rows.find((row) => row.code === code);
  const cause = reason === undefined ? undefined : rows.find((row) => row.reason === reason);
  return exact ?? cause ?? rows.find((row) => row.code === '*');
}

/** Repair rounds of a requirement: the largest max_rounds of its repair rows, 0 without one (RequirementSummary.repair_rounds). */
export function repairRounds(template: RequirementTemplate): number {
  return template.error_handling.reduce((max, row) => (row.action === 'repair' ? Math.max(max, row.max_rounds ?? 0) : max), 0);
}

/** A failure routed through the error handling table, for the errors of the result. */
export interface Routed {
  outcome: JudgedOutcome;
  action: ErrorHandling;
  /** Rounds left after this submission (repair rows only). */
  roundsLeft?: number;
}

export interface RoutedStatic {
  verdict: Verdict;
  confirmed?: boolean;
  pending: boolean;
  code?: string;
  tier?: CheckTier;
  reason?: Reason;
  primary?: JudgedOutcome;
  routed: Routed[];
  /** The action applied to the layer, from the row of the leading routed failure. */
  action: ErrorHandling | null;
  /** The routed failure whose row decided the action (the primary one when its row applies). */
  lead?: JudgedOutcome;
  expectedFailure: boolean;
}

/**
 * Whether an error handling row applies to a failure, by the role of what the failing check judges (A03): repair only to
 * the statements of the artifact under verification (T03 R[4]: only a statement that disagrees with what it cites goes back
 * to its producer; nobody can repair the target through a submission), reject only to a blocking check on it (W02 F[7]);
 * request and unknown to any. A row that does not apply leaves the failure as it is, accepted content (V05 R[1]).
 */
export function rowApplies(row: ErrorHandlingRow, o: JudgedOutcome): boolean {
  if (row.action === 'repair') return o.judges === 'artifact_under_verification';
  if (row.action === 'reject') return row.code !== undefined && o.outcome.verdict === 'fail' && o.outcome.code !== undefined && o.judges === 'artifact_under_verification' && o.outcome.tier === 'blocking';
  return true;
}

/**
 * T03 R[4], W02 F[7], W02 R[5]: unexpected failures are routed by the error table where the row applies (rowApplies).
 * The primary failure leads when it is routed, else the first routed one: repair keeps the failure until the rounds are
 * used up (then inconc, repair_exhausted, pending), request waits (inconc, awaiting_step, pending), unknown records
 * unknown (keeps fail, unattributed), reject keeps fail and lets the disposition decide. An expected failure is never routed.
 */
export function applyRouting(raw: RawStatic, template: RequirementTemplate, roundsUsed: number, outcomes: readonly JudgedOutcome[] = []): RoutedStatic {
  const rounds = repairRounds(template);
  const roundsLeft = Math.max(0, rounds - roundsUsed);
  const exhausted = roundsUsed >= rounds;
  const routed: Routed[] = [];
  for (const o of [...raw.unexpected, ...outcomes.filter((o) => o.outcome.verdict === 'inconc' || o.outcome.verdict === 'error')]) {
    const row = routeOf(template.error_handling, o.outcome.code, o.outcome.reason, o);
    if (row === undefined || !rowApplies(row, o)) continue;
    routed.push(row.action === 'repair' ? { outcome: o, action: 'repair', roundsLeft } : { outcome: o, action: row.action });
  }
  const base: RoutedStatic = {
    verdict: raw.verdict,
    ...(raw.confirmed !== undefined ? { confirmed: raw.confirmed } : {}),
    pending: raw.pending,
    code: raw.code,
    tier: raw.tier,
    reason: raw.reason,
    primary: raw.primary,
    routed,
    action: null,
    expectedFailure: raw.expectedFailure,
  };
  if (raw.verdict !== 'fail' || raw.primary === undefined || raw.expectedFailure) {
    const unresolved = routed.find((r) => r.outcome.outcome.verdict === 'inconc' || r.outcome.outcome.verdict === 'error');
    if (unresolved?.action === 'repair' && exhausted) {
      return { ...base, verdict: raw.verdict === 'error' ? 'error' : 'inconc', reason: 'repair_exhausted', pending: true, action: 'repair', lead: unresolved.outcome };
    }
    return base;
  }
  const lead = routed.find((r) => r.outcome === raw.primary) ?? routed[0];
  if (lead === undefined) return base;
  base.action = lead.action;
  base.lead = lead.outcome;
  // A verdict the lead changes shows the lead's failure.
  const shown = { code: lead.outcome.outcome.code ?? raw.code, tier: lead.outcome.outcome.tier, primary: lead.outcome };
  if (lead.action === 'repair' && exhausted) return { ...base, ...shown, verdict: 'inconc', reason: 'repair_exhausted', pending: true };
  if (lead.action === 'request') return { ...base, ...shown, verdict: 'inconc', reason: 'awaiting_step', pending: true };
  return base;
}

/** V04: attributions given by rule for an inconc or error verdict, by its reason. */
const BY_REASON = {
  no_check: 'unattributed',
  check_error: 'producer_error',
  timeout: 'transient',
  missing_input: 'data_gap',
  declared_skip: 'unattributed',
  not_covered: 'producer_error',
  awaiting_step: 'transient',
  output_failed: 'producer_error',
  repair_exhausted: 'producer_error',
  budget_exhausted: 'transient',
  integrity_unproven: 'data_gap',
} as const satisfies Record<Reason, Attribution>;

export { bindRecovery, EXIT_BY_REASON, type NamedRecoveryContext as RecoveryContext } from './recovery.ts';

/** V04: attribution of a failure by the role of what the failing check judges (A03). */
const BY_ROLE = {
  expected: 'data_gap',
  subject: 'author_input',
  artifact_under_verification: 'producer_error',
  reported_actual: 'unattributed',
  republished: 'unattributed',
  hint: 'data_gap',
  request_text: 'author_input',
} as const satisfies Record<SourceRole, Attribution>;

export function attributionByReason(reason: Reason): Attribution {
  return BY_REASON[reason];
}

export function attributionByRole(role: SourceRole): Attribution {
  return BY_ROLE[role];
}

// ---------------------------------------------------------------- layers & summaries

export function layerVerdictEntry(layer: Pick<LayerResult, 'verdict' | 'confirmed'>): { verdict: Verdict; epistemic?: Epistemic } {
  if (layer.confirmed === false) return { verdict: layer.verdict, epistemic: 'model_judgment' };
  if (layer.verdict === 'pass' || layer.verdict === 'fail') return { verdict: layer.verdict, epistemic: 'verified' };
  return { verdict: layer.verdict };
}

export function summarizeLayerVerdicts(layers: readonly Pick<LayerResult, 'verdict' | 'confirmed'>[]): VerdictSummary {
  return summarizeVerdicts(layers.map(layerVerdictEntry));
}

export function summarizeRequirementVerdicts(requirements: readonly Pick<RequirementResult, 'layers'>[]): VerdictSummary {
  return summarizeLayerVerdicts(requirements.flatMap((r) => r.layers));
}

export function summarizePartitionsVerdicts(partitions: DeliveryDispositions): VerdictSummary {
  return summarizeRequirementVerdicts(Object.values(partitions).flatMap((items) => items.flatMap((it) => it.requirements)));
}

/** Verdicts that leave a requirement undecided (V03 F[2]: pending). */
export function isUnsettled(layer: Pick<LayerResult, 'verdict'>): boolean {
  return isUnknownVerdict(layer);
}

/** Whether a settled verdict meets the expectation; a static fail meets a fail expectation only when every failure is expected. */
export function meets(layer: LayerResult, expectation: Expectation, expectedFailure: boolean, producer?: AcceptedProducer): boolean {
  if (layer.verdict === 'pass') {
    if (layer.confirmed === false) return producer !== 'fact' && expectation.outcome === 'pass';
    return expectation.outcome === 'pass';
  }
  if (layer.verdict === 'fail') {
    if (layer.layer === 'static') return expectation.outcome === 'fail' && expectedFailure;
    return expectation.outcome === 'fail' && layer.code !== undefined && expectation.codes.includes(layer.code);
  }
  return false;
}

/** The static layer result: verdict with its code, tier, reason and, when it misses the expectation, its attribution. */
export function staticLayer(routed: RoutedStatic, expectation: Expectation): LayerResult {
  const layer: LayerResult = {
    layer: 'static',
    verdict: routed.verdict,
    ...(routed.verdict === 'pass' && routed.confirmed === false ? { confirmed: false } : {}),
  };
  if (routed.code !== undefined && routed.verdict !== 'pass') layer.code = routed.code;
  if (routed.tier !== undefined && routed.verdict !== 'pass' && routed.code !== undefined) layer.tier = routed.tier;
  if (routed.reason !== undefined && routed.verdict !== 'pass' && routed.verdict !== 'fail') layer.reason = routed.reason;
  if (routed.verdict === 'pass' || routed.verdict === 'none') return layer;
  if (routed.verdict === 'fail') {
    if (meets(layer, expectation, routed.expectedFailure)) return layer;
    const attribution = routed.action === 'unknown' ? 'unattributed' : attributionByRole(routed.primary?.judges ?? 'subject');
    return { ...layer, ...ieee1044ForAttribution(attribution) };
  }
  return { ...layer, ...ieee1044ForAttribution(attributionByReason(routed.reason ?? 'check_error')) };
}

/**
 * The dynamic layer of a requirement that declares it. Milestone 1 has no dynamic checks: `none` (`no_check`), unless
 * `output_failed` (`none`, `output_failed`) or the requirement is pending at every layer it declares (`EVERY_LAYER`).
 */
export function dynamicLayer(statics?: Pick<RoutedStatic, 'verdict' | 'reason' | 'pending'>): LayerResult {
  if (statics?.reason === 'output_failed') return { layer: 'dynamic', verdict: 'none', reason: 'output_failed' };
  if (statics !== undefined && (statics.verdict === 'inconc' || statics.verdict === 'error') && statics.pending && everyLayer(statics.reason)) {
    return {
      layer: 'dynamic',
      verdict: REASON_VERDICT[statics.reason],
      reason: statics.reason,
      ...ieee1044ForAttribution(attributionByReason(statics.reason)),
    };
  }
  return { layer: 'dynamic', verdict: 'none', reason: 'no_check' };
}

// ---------------------------------------------------------------- status

/** Independence of a judgment from the predecessor run (A04), as far as the Hub can tell. */
export type IndependenceFinding = 'independent' | Extract<Independence, 'not_independent' | 'unknown'>;

export interface StatusInput {
  producer?: AcceptedProducer;
  layers: LayerResult[];
  hasProducer: boolean;
  expectation: Expectation;
  expectedRefutation: boolean;
  /** For requirements independent of the predecessor; null otherwise. */
  independence: IndependenceFinding | null;
  /** The template accepts the independence the client declares (A04 R[4]). */
  acceptsDeclared: boolean;
  accountVerified?: boolean;
}

/**
 * V03 F[2], R[2]: pending while any declared layer is unsettled; unsatisfied (outcome_mismatch) when a settled verdict
 * misses the expected outcome; an independent judgment is satisfied only when its independence is established and the
 * template accepts the declared independence it rests on (A04 R[4], R[5]); a requirement without a producer is unsatisfied
 * (no_producer, W02 R[4]).
 */
export function requirementStatus(input: StatusInput): { status: RequirementStatus; unsatisfied_reason?: UnsatisfiedReason } {
  if (!input.hasProducer) return { status: 'unsatisfied', unsatisfied_reason: 'no_producer' };
  if (input.layers.some((layer) => !isUnsettled(layer) && !meets(layer, input.expectation, input.expectedRefutation, input.producer))) {
    return { status: 'unsatisfied', unsatisfied_reason: 'outcome_mismatch' };
  }
  if (input.layers.some(isUnsettled)) return { status: 'pending' };
  if (!input.layers.every((l) => meets(l, input.expectation, input.expectedRefutation, input.producer))) {
    return { status: 'unsatisfied', unsatisfied_reason: 'outcome_mismatch' };
  }
  if (input.independence !== null && !(input.independence === 'independent' && (input.accountVerified || input.acceptsDeclared))) {
    return { status: 'unsatisfied', unsatisfied_reason: 'independence_unknown' };
  }
  return { status: 'satisfied' };
}

// ---------------------------------------------------------------- item cell (V03 R[3])

/** Strength of each verdict in the item cell, strongest first in the projection order. */
const VERDICT_STRENGTH = { error: 5, fail: 4, inconc: 3, none: 2, pass: 1 } as const satisfies Record<Verdict, number>;

export interface CellLayer<T extends string = Verdict> {
  /** The strongest verdict of the layer over the item's requirements. */
  verdict: T;
  /** How many requirements show each non-pass verdict, so an unknown is never hidden behind a pass or a failure. */
  counts: Partial<Record<T, number>>;
}

export interface ItemCell {
  static?: CellLayer<Verdict>;
  dynamic?: CellLayer<Verdict>;
}

/** The item's two cells: the conjunction over its requirements per layer; a layer no requirement declares has no cell. */
export function itemCell(requirements: readonly RequirementResult[]): ItemCell {
  const cell: ItemCell = {};
  for (const r of requirements) {
    for (const layer of r.layers) {
      const target = layer.layer;
      const current = cell[target];
      if (current === undefined || VERDICT_STRENGTH[layer.verdict] > VERDICT_STRENGTH[current.verdict]) {
        cell[target] = { verdict: layer.verdict, counts: current?.counts ?? {} };
      }
      if (layer.verdict !== 'pass') cell[target]!.counts[layer.verdict] = (cell[target]!.counts[layer.verdict] ?? 0) + 1;
    }
  }
  return cell;
}

/** Explicit premise paths only: a dependency is never inferred from prose or a shared word. */
export function waitForRepairs(results: RequirementResult[], repairs: Array<{ requirement: string; pointer: string; exit: UnknownExit }>): void {
  const boundary = (premise: string, pointer: string) => premise === pointer || premise.startsWith(pointer + '/');
  for (const result of results) {
    const waits = repairs.filter((repair) => repair.requirement !== result.requirement && result.claims.some((claim) => claim.validity.premises.some((p) => p.startsWith('/') && boundary(p, repair.pointer))));
    if (!waits.length) continue;
    let changed = false;
    result.layers = result.layers.map((layer) => {
      if (!isUnsettled(layer)) return layer;
      changed = true;
      const waiting = waits.map((repair) => `等待要求项 ${repair.requirement} 的修复（${repair.pointer}）`).join('；');
      const gaps = [...(layer.gaps ?? []), ...(layer.reason && layer.missing && layer.exit ? [{ reason: layer.reason, missing: layer.missing, exit: layer.exit }] : [])];
      const original = layer.reason ? `原原因 ${labelOf('reason', layer.reason)}：${layer.missing ?? ''}；` : layer.code ? `原判定 ${layer.code}；` : '';
      return {
        ...layer,
        verdict: 'inconc' as const,
        reason: 'awaiting_step' as const,
        missing: original + waiting,
        exit: waits[0].exit,
        ...ieee1044ForAttribution('transient'),
        ...(gaps.length ? { gaps } : {}),
      };
    });
    if (changed) {
      if (result.status !== 'unsatisfied') {
        result.status = 'pending';
        delete result.unsatisfied_reason;
      }
      result.verdict_summary = summarizeLayerVerdicts(result.layers);
    }
  }
}
