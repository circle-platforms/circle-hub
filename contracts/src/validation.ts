import { FeedingOffsetSchema } from '../generated/feeding-offset.ts';
// Validation result (W08, validation@1): what the Hub's boundary validation produces for one submission.
import { z } from 'zod';
import { SkillLocks } from './skills.ts';
import { ReplacedCriterion } from './criterion.ts';
import {
  AcceptanceSchema,
  AttributionSchema,
  CheckTierSchema,
  DELIVERY_DISPOSITION,
  ReasonSchema,
  RequirementStatusSchema,
  UnsatisfiedReasonSchema,
  VERDICT,
  VerdictSchema,
  type Attribution,
  type DeliveryDisposition,
  type Epistemic,
  type Layer,
  type Reason,
  type Verdict,
} from '../generated/vocabulary.ts';
import {
  ATTRIBUTION_TO_IEEE1044,
  IEEE1044_ANOMALY_CODES,
  IEEE1044_DETAILS,
  IEEE1044_DETAIL_TO_ATTRIBUTION,
  type Ieee1044AnomalyCode,
  type Ieee1044Detail,
} from '../generated/protocol.ts';
import { Claim } from './claim.ts';
import { Coverage, IsoTime, UserId, ItemId, ProtocolError, RunId, Sha256, TraceId } from './common.ts';
import { Ground, ReferenceUri, referenceUriOf } from './reference.ts';

/**
 * What a reader is told of an unknown in a result stored before every unknown had to say what is missing and what happens
 * next (its exit): the two facts were not written then and are not filled in afterwards.
 */
export const EXIT_NOT_RECORDED = '下一步处理安排未记录';
export const MISSING_NOT_RECORDED = '未写明缺少什么';

export { MissingFact, MappedIdentity, ExitAudience, UnknownExit, RecoveryGap, recoveryCondition } from './recovery.ts';
import { MissingFact, UnknownExit, RecoveryGap, recoveryCondition } from './recovery.ts';

export const Ieee1044AnomalyCodeSchema = z.enum(IEEE1044_ANOMALY_CODES);
export const Ieee1044DetailSchema = z.enum(IEEE1044_DETAILS);

/** Resolves the IEEE 1044-2009 internal classification fields matching a V04 attribution code. */
export function ieee1044ForAttribution(
  attribution: Attribution,
  detail?: Ieee1044Detail,
): { attribution: Attribution; anomaly_code: Ieee1044AnomalyCode; ieee1044_detail?: Ieee1044Detail } {
  if (detail !== undefined && IEEE1044_DETAIL_TO_ATTRIBUTION[detail] !== attribution) {
    throw new Error(`IEEE 1044 detail ${detail} does not belong to attribution ${attribution}`);
  }
  return {
    attribution,
    anomaly_code: ATTRIBUTION_TO_IEEE1044[attribution].anomalyCode,
    ...(detail === undefined ? {} : { ieee1044_detail: detail }),
  };
}

/** ETSI ES 201 873-1 clause 24 overriding lattice: none < pass < inconc < fail < error. */
export const VERDICT_PRECEDENCE = {
  none: 0,
  pass: 1,
  inconc: 2,
  fail: 3,
  error: 4,
} as const satisfies Record<Verdict, number>;

/** Monotone worst-wins join on the TTCN-3 verdict lattice; verdicts never downgrade. */
export function worseVerdict(a: Verdict, b: Verdict): Verdict {
  return VERDICT_PRECEDENCE[a] >= VERDICT_PRECEDENCE[b] ? a : b;
}

const count = z.number().int().nonnegative();

export const VerdictCounts = z.strictObject({
  none: count,
  pass: count,
  inconc: count,
  fail: count,
  error: count,
});
export type VerdictCounts = z.infer<typeof VerdictCounts>;

/**
 * Non-masking TTCN-3 verdict rollup (V03 R[3]): worst-wins primary verdict alongside full five-value distribution and
 * confirmation flag (`true` only when pass/fail with zero inconc/none/error and zero unconfirmed model judgments).
 */
export const VerdictSummary = z
  .strictObject({
    verdict: VerdictSchema,
    counts: VerdictCounts,
    confirmed: z.boolean(),
    unconfirmed_judgments: count,
  })
  .superRefine((summary, ctx) => {
    const expectedVerdict = VERDICT.reduce<Verdict>(
      (worst, code) => (summary.counts[code] > 0 ? worseVerdict(worst, code) : worst),
      'none',
    );
    if (summary.verdict !== expectedVerdict) {
      ctx.addIssue({ code: 'custom', path: ['verdict'], message: `TTCN-3 verdict ${summary.verdict} must match counts reduction (${expectedVerdict})` });
    }
    const expectedConfirmed =
      (expectedVerdict === 'pass' || expectedVerdict === 'fail') &&
      summary.counts.inconc === 0 &&
      summary.counts.none === 0 &&
      summary.counts.error === 0 &&
      summary.unconfirmed_judgments === 0;
    if (summary.confirmed !== expectedConfirmed) {
      ctx.addIssue({ code: 'custom', path: ['confirmed'], message: `confirmed must be ${expectedConfirmed} so unknown or model judgments are never masked` });
    }
  });
export type VerdictSummary = z.infer<typeof VerdictSummary>;

/** Aggregates checked entries into a non-masking TTCN-3 VerdictSummary. */
export function summarizeVerdicts(entries: ReadonlyArray<{ verdict: Verdict; epistemic?: Epistemic }>): VerdictSummary {
  const counts: Record<Verdict, number> = { none: 0, pass: 0, inconc: 0, fail: 0, error: 0 };
  let verdict: Verdict = 'none';
  let unconfirmed_judgments = 0;
  for (const entry of entries) {
    counts[entry.verdict] += 1;
    verdict = worseVerdict(verdict, entry.verdict);
    if (entry.epistemic === 'model_judgment') unconfirmed_judgments += 1;
  }
  const confirmed =
    (verdict === 'pass' || verdict === 'fail') &&
    counts.inconc === 0 &&
    counts.none === 0 &&
    counts.error === 0 &&
    unconfirmed_judgments === 0;
  return { verdict, counts, confirmed, unconfirmed_judgments };
}

/**
 * V01 R[2], V03 R[1]: execution faults and exhausted budgets map to `error`; input, timeout, integrity and wait causes map to
 * `inconc`. One table for the engine and for the read-time conversion of older records (stored-vocabulary.ts), so that the two
 * cannot decide the same reason differently.
 */
export const REASON_VERDICT = {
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

type Presence = 'required' | 'optional' | 'forbidden';
interface VerdictRule {
  code: Presence;
  reason: Presence;
  attribution: boolean;
  unknown: boolean;
  requireExit: boolean;
}

const VERDICT_RULES = {
  none: { code: 'optional', reason: 'optional', attribution: false, unknown: true, requireExit: false },
  pass: { code: 'forbidden', reason: 'forbidden', attribution: false, unknown: false, requireExit: false },
  inconc: { code: 'optional', reason: 'required', attribution: true, unknown: true, requireExit: true },
  fail: { code: 'optional', reason: 'optional', attribution: true, unknown: false, requireExit: false },
  error: { code: 'optional', reason: 'required', attribution: true, unknown: true, requireExit: true },
} as const satisfies Record<Verdict, VerdictRule>;

type LayerFields = {
  layer: Layer;
  verdict: Verdict;
  confirmed?: boolean;
  code?: string;
  reason?: string;
  attribution?: Attribution;
  anomaly_code?: Ieee1044AnomalyCode;
  ieee1044_detail?: Ieee1044Detail;
  missing?: string;
  exit?: unknown;
};

function checkLayer(r: LayerFields, ctx: z.core.$RefinementCtx<LayerFields>, requireExit = true): void {
  const rule = VERDICT_RULES[r.verdict];
  if (rule === undefined) return;
  const codePresence: Presence = r.layer === 'static' && r.verdict === 'fail' ? 'required' : rule.code;
  if (codePresence === 'required' && r.code === undefined) ctx.addIssue({ code: 'custom', path: ['code'], message: `a ${r.verdict} ${r.layer} verdict needs a code` });
  if (codePresence === 'forbidden' && r.code !== undefined) ctx.addIssue({ code: 'custom', path: ['code'], message: `a ${r.verdict} verdict carries no code` });
  if (rule.reason === 'required' && r.reason === undefined) ctx.addIssue({ code: 'custom', path: ['reason'], message: `a ${r.verdict} verdict needs a reason` });
  if (rule.reason === 'forbidden' && r.reason !== undefined) ctx.addIssue({ code: 'custom', path: ['reason'], message: `a ${r.verdict} verdict carries no reason` });
  if (requireExit && rule.requireExit) {
    for (const field of ['missing', 'exit'] as const) {
      if (r[field] === undefined) ctx.addIssue({ code: 'custom', path: [field], message: `a transitional verdict needs ${field}` });
    }
  }
  if (!rule.attribution && r.attribution !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['attribution'], message: 'attribution hangs only on fail, inconc, or error verdicts (V04 R[1])' });
  }
  if (r.attribution === undefined) {
    if (r.anomaly_code !== undefined) ctx.addIssue({ code: 'custom', path: ['anomaly_code'], message: 'anomaly_code requires attribution (V04)' });
    if (r.ieee1044_detail !== undefined) ctx.addIssue({ code: 'custom', path: ['ieee1044_detail'], message: 'ieee1044_detail requires attribution (V04)' });
    return;
  }
  const expectedAnomaly = ATTRIBUTION_TO_IEEE1044[r.attribution].anomalyCode;
  if (r.anomaly_code !== undefined && r.anomaly_code !== expectedAnomaly) {
    ctx.addIssue({ code: 'custom', path: ['anomaly_code'], message: `anomaly_code ${r.anomaly_code} must match ${r.attribution} (${expectedAnomaly})` });
  }
  if (r.ieee1044_detail !== undefined && IEEE1044_DETAIL_TO_ATTRIBUTION[r.ieee1044_detail] !== r.attribution) {
    ctx.addIssue({ code: 'custom', path: ['ieee1044_detail'], message: `ieee1044_detail ${r.ieee1044_detail} does not belong to ${r.attribution}` });
  }
}

const layerFields = {
  confirmed: z.boolean().optional(),
  missing: MissingFact.optional(),
  exit: UnknownExit.optional(),
  gaps: z.array(RecoveryGap).min(1).optional().describe('Additional independent causes, each with its own missing fact and exit; never replace them with a primary reason'),
  code: z.string().min(1).optional().describe('violation code; required for a static fail, optional for dynamic fail'),
  tier: CheckTierSchema.optional(),
  reason: ReasonSchema.optional().describe('why; required when the verdict is inconc or error'),
  attribution: AttributionSchema.optional().describe("only on a non-pass verdict that misses the check contract's expected outcome (V04)"),
  anomaly_code: Ieee1044AnomalyCodeSchema.optional().describe('IEEE 1044-2009 internal classification code paired 1-to-1 with attribution (V04)'),
  ieee1044_detail: Ieee1044DetailSchema.optional().describe('Optional fine-grained IEEE 1044-2009 detail code under attribution (V04)'),
};

const RECOVERY_VERDICTS = VERDICT.filter((v) => VERDICT_RULES[v].requireExit);

/** Verdict state of the static layer of one (item, requirement). */
export const StaticLayerResult = z
  .strictObject({ layer: z.literal('static' satisfies Layer), verdict: VerdictSchema, ...layerFields })
  .superRefine((r, ctx) => checkLayer(r, ctx))
  .meta(recoveryCondition('verdict', RECOVERY_VERDICTS, ['missing', 'exit', 'reason']));

/**
 * V07 R[3]: what the rounds of the dynamic layer showed. Every round stays listed with its own TTCN-3 verdict, code and
 * whether it met the expectation; `intermittent` is the determined mix of meeting and missing rounds (V07 R[0]) — an
 * observation, not an attribution (V04 R[0]).
 */
export const RoundObservation = z.strictObject({
  round: z.number().int().min(1),
  verdict: VerdictSchema,
  code: z.string().min(1).optional(),
  meets: z.boolean().nullable().describe('null when the round has no judgment'),
});
export type RoundObservation = z.infer<typeof RoundObservation>;

export const ObservationDistribution = z.strictObject({
  count: z.number().int().min(1).describe('the frozen round count, whether or not every round ran'),
  by_verdict: z.record(VerdictSchema, z.number().int().min(0)),
  early_stop: z.number().int().min(0).optional().describe('rounds not run because the policy stopped at the first pass'),
});
export type ObservationDistribution = z.infer<typeof ObservationDistribution>;

const repetitionFields = {
  rounds: z.array(RoundObservation).optional(),
  distribution: ObservationDistribution.optional(),
  intermittent: z.boolean().optional(),
  observation: z.string().min(1).optional().describe('display rule 16: the observed distribution in one sentence'),
};

/** Verdict state of the dynamic layer of one (item, requirement). */
export const DynamicLayerResult = z
  .strictObject({ layer: z.literal('dynamic' satisfies Layer), verdict: VerdictSchema, ...layerFields, ...repetitionFields })
  .superRefine((r, ctx) => checkLayer(r, ctx))
  .meta(recoveryCondition('verdict', RECOVERY_VERDICTS, ['missing', 'exit', 'reason']));

/** Verdict state of one (item, requirement, layer). A layer the requirement does not declare has no entry. */
export const LayerResult = z.discriminatedUnion('layer', [StaticLayerResult, DynamicLayerResult]);
export type LayerResult = z.infer<typeof LayerResult>;

/** Inconclusive, errored, or unrun/none verdicts remain unknown/unsettled (V03 R[4]). */
export function isUnknownVerdict(layer: Pick<LayerResult, 'verdict'>): boolean {
  return VERDICT_RULES[layer.verdict].unknown;
}

export const RequirementResult = z
  .strictObject({
    requirement: z.string().min(1),
    layers: z.array(LayerResult).describe('one entry per declared layer'),
    status: RequirementStatusSchema,
    unsatisfied_reason: UnsatisfiedReasonSchema.optional().describe('given exactly when the status is unsatisfied (V03 F[2])'),
    verdict_summary: VerdictSummary.optional(),
    claims: z.array(Claim).describe('in display order: position, statement, epistemic and basis rank, qualifier, grounds, producer, resolution, validity'),
  })
  .superRefine((r, ctx) => {
    const seen = new Set<string>();
    r.layers.forEach((l, i) => {
      if (seen.has(l.layer)) ctx.addIssue({ code: 'custom', path: ['layers', i, 'layer'], message: `the ${l.layer} layer has one verdict state, listed once` });
      seen.add(l.layer);
    });
    if ((r.status === 'unsatisfied') !== (r.unsatisfied_reason !== undefined)) {
      ctx.addIssue({ code: 'custom', path: ['unsatisfied_reason'], message: 'an unsatisfied requirement names its reason, and only an unsatisfied one does' });
    }
  });
export type RequirementResult = z.infer<typeof RequirementResult>;

/** One item result: common fields plus what its delivery disposition adds. Requirement keys are unique per item. */
function itemResult<const E extends z.ZodRawShape>(extra: E) {
  return z.strictObject({
    item: ItemId,
    replaced_criteria: z.array(ReplacedCriterion).optional(),
    label: z.string(),
    skip_reason: MissingFact.optional().describe('The submitted skipped-item reason preserved verbatim in the result; never inferred from a generic reason code'),
    location: ReferenceUri.describe('reference URI of the item in the judged source'),
    ...extra,
    carried_over: referenceUriOf('rec')
      .optional()
      .describe('the predecessor run fragment this item was carried over from; set only after the Hub checked that the item and the cited content are unchanged (C08 R[4])'),
    verdict_summary: VerdictSummary.optional(),
    requirements: z.array(RequirementResult),
  });
}

/** The items of each delivery disposition bucket and what they carry (V05 F[0]-F[3]); keyed by delivery_disposition. */
export const DeliveryDispositionItem = {
  accepted: itemResult({}),
  rejected: itemResult({ code: z.string().min(1).describe('the code that put the item here (V05 F[1], R[2])') }),
  quarantined: itemResult({ reason: ReasonSchema.describe('why the item is held (V05 F[2])') }),
  pending: itemResult({ reason: ReasonSchema.describe('why the item is awaiting completion, for example not_covered or declared_skip (V05 F[3])') }),
} satisfies Record<DeliveryDisposition, z.ZodType>;
export type ItemResult = z.infer<(typeof DeliveryDispositionItem)[DeliveryDisposition]>;

type DispositionArrays = { [D in DeliveryDisposition]: z.ZodArray<(typeof DeliveryDispositionItem)[D]> };
const dispositionArrays = Object.fromEntries(
  DELIVERY_DISPOSITION.map((d) => {
    if (!Object.hasOwn(DeliveryDispositionItem, d)) throw new Error(`delivery_disposition ${d} has no item shape in contracts/src/validation.ts`);
    return [d, z.array(DeliveryDispositionItem[d])];
  }),
) as DispositionArrays;

/**
 * The disjoint delivery-disposition buckets (V05): one array per delivery disposition. An item sits in at most one
 * bucket (`rec:<digest>#/partitions/<disposition>/<n>`).
 */
export const DeliveryDispositions = z.strictObject(dispositionArrays).superRefine((parts, ctx) => {
  const first = new Map<string, string>();
  for (const d of DELIVERY_DISPOSITION) {
    (parts[d] ?? []).forEach((it, i) => {
      const seen = first.get(it.item);
      if (seen === undefined) first.set(it.item, `${d}/${i}`);
      else ctx.addIssue({ code: 'custom', path: [d, i, 'item'], message: `item ${it.item} is already listed at ${seen}: every item is in exactly one disposition (V05 R[0])` });
      const keys = new Set<string>();
      it.requirements.forEach((r, j) => {
        if (keys.has(r.requirement)) ctx.addIssue({ code: 'custom', path: [d, i, 'requirements', j, 'requirement'], message: `requirement ${r.requirement} is listed twice for this item` });
        keys.add(r.requirement);
      });
    });
  }
});
export type DeliveryDispositions = z.infer<typeof DeliveryDispositions>;

export const LateInputRow = z.strictObject({
  slot: z.string().regex(/^[a-z][a-z0-9_]*$/, 'lowercase letters, digits and underscores'),
  run: RunId,
  reference: referenceUriOf('rec').refine((reference) => !reference.includes('#'), 'a complete validation record is required').optional(),
  missing: MissingFact.optional().describe('why no record was read, in Chinese (D05 R[3] words for a record the runner may not read)'),
}).refine((row) => row.reference === undefined || row.missing === undefined, 'a late input carries a reference or a missing fact, not both');
export type LateInputRow = z.infer<typeof LateInputRow>;

export const LateLocks = z.strictObject({
  inputs: z.array(LateInputRow).min(1),
  refresh: Sha256.nullable().describe('SHA-256 of the RFC 8785 canonical JSON of the refresh output; null when the refresh function gave no usable output'),
});
export type LateLocks = z.infer<typeof LateLocks>;

export const Locks = z.strictObject({
  late: LateLocks.optional().describe('inputs bound after the start (W06 R[7]): the result references used and the overlay digest; a replay recomputes from these references, never from the latest'),
  skills: SkillLocks.optional(),
  feeding_offset: FeedingOffsetSchema.optional(),
  pack: z.string().describe('pack id@version'),
  pack_digest: Sha256,
  unversioned_root: Sha256.optional().describe('product-wide knowledge root locked for this run'),
  root: Sha256.optional().describe('knowledge root digest locked at start_run'),
  policy: z.string().optional(),
});

/** Repair rounds of the requirements of the run: used so far and the maximum (W02 R[5]). */
export const Rounds = z.strictObject({ used: count, max: count }).refine((r) => r.used <= r.max, { message: 'used rounds cannot exceed the maximum', path: ['used'] });

export const ValidationResult = z
  .strictObject({
    schema: z.literal('validation@1'),
    unavailable_references: z.array(Ground).optional().describe('Hub-observed references unavailable to the submitter at validation time; diagnostic identities, not reads or evidence. Never supplied by clients.'),
    contributions: z.strictObject({
      submitted: z.number().int().nonnegative(),
      stored: z.array(z.strictObject({ item: z.string(), record: Sha256 })),
      not_stored: z.array(z.strictObject({ item: z.string(), reason: z.string() })),
    }).optional().describe('Dedicated contribution run receipt; ordinary submissions never write the knowledge layer'),
    run: RunId,
    submission: Sha256.describe('Digest of the received user submission; with system_input, digest of that action detail.input instead; legacy production uses the run record digest'),
    system_input: referenceUriOf('rec').optional().describe('System-delivery input action; detail.input contains the exact canonical input whose digest is submission; never a user receipt'),
    acceptance: AcceptanceSchema,
    errors: z.array(ProtocolError).describe('every code that kept the submission from being accepted, item-level refutations with their fixes and rounds left, and items the submission did not cover'),
    rounds: Rounds,
    partitions: DeliveryDispositions,
    cross_item: z.array(Claim).describe('claims over several items, listed apart and not counted in any disposition'),
    verdict_summary: VerdictSummary.optional(),
    coverage: Coverage,
    locks: Locks,
    trace: TraceId.describe('trace id of the call that produced this result'),
  })
  .superRefine((v, ctx) => {
    if (v.contributions !== undefined) {
      const c = v.contributions;
      if (c.submitted !== c.stored.length + c.not_stored.length) ctx.addIssue({ code: 'custom', path: ['contributions'], message: 'contribution receipt counts agree' });
      if (v.acceptance === 'not_accepted' && c.stored.length > 0) ctx.addIssue({ code: 'custom', path: ['contributions', 'stored'], message: 'a refused submission admits no contribution' });
    }
    if (v.acceptance !== 'not_accepted') return;
    if (v.errors.length === 0) ctx.addIssue({ code: 'custom', path: ['errors'], message: 'a submission that is not accepted names its codes (W08 R[1])' });
    for (const d of DELIVERY_DISPOSITION) {
      if ((v.partitions[d] ?? []).length > 0) ctx.addIssue({ code: 'custom', path: ['partitions', d], message: 'a submission that is not accepted produces no dispositions (V05 R[5], W08 R[1])' });
    }
    if (v.cross_item.length > 0) ctx.addIssue({ code: 'custom', path: ['cross_item'], message: 'a submission that is not accepted produces no cross-item claims (W08 R[1])' });
  });
export type ValidationResult = z.infer<typeof ValidationResult>;

const dispositionCountShape = Object.fromEntries(DELIVERY_DISPOSITION.map((d) => [d, count])) as Record<DeliveryDisposition, typeof count>;

/** Counts derived from the dispositions of a validation result, never stored with it (W08 R[0]). */
export const DeliveryCounts = z.strictObject({
  ...dispositionCountShape,
  unknown: count.describe('items with at least one layer verdict that is inconc, error, or none (V03 R[4])'),
  pending_unknown: count.optional().describe('Additional count, not a disposition: items whose layers retain unresolved unknown gaps beside their primary verdict'),
});
export type DeliveryCounts = z.infer<typeof DeliveryCounts>;

/** The counts of a manifest: items per delivery disposition, and items with an unknown layer verdict. */
export function deliveryCountsOf(partitions: DeliveryDispositions): DeliveryCounts {
  const counts = Object.fromEntries(DELIVERY_DISPOSITION.map((d) => [d, partitions[d].length])) as Record<DeliveryDisposition, number>;
  let unknown = 0;
  for (const d of DELIVERY_DISPOSITION) {
    for (const it of partitions[d]) if (it.requirements.some((r) => r.layers.some(isUnknownVerdict))) unknown++;
  }
  const pending_unknown = DELIVERY_DISPOSITION.reduce(
    (sum, d) => sum + partitions[d].filter((it) => it.requirements.some((r) => r.layers.some((l) => (l.gaps?.length ?? 0) > 0))).length,
    0,
  );
  return { ...counts, unknown, ...(pending_unknown > 0 ? { pending_unknown } : {}) };
}

/** Read-only historical shape: omissions are preserved, not backfilled into old append-only records. */
export const StoredLayerResult = z.discriminatedUnion('layer', [
  z.strictObject({ layer: z.literal('static' satisfies Layer), verdict: VerdictSchema, ...layerFields }).superRefine((r, ctx) => checkLayer(r, ctx, false)),
  z.strictObject({ layer: z.literal('dynamic' satisfies Layer), verdict: VerdictSchema, ...layerFields, ...repetitionFields }).superRefine((r, ctx) => checkLayer(r, ctx, false)),
]);
const StoredRequirementResult = RequirementResult.safeExtend({ layers: z.array(StoredLayerResult) });
const storedRequirementFields = { requirements: z.array(StoredRequirementResult) };
export const StoredPartitionItem = {
  accepted: DeliveryDispositionItem.accepted.safeExtend(storedRequirementFields),
  rejected: DeliveryDispositionItem.rejected.safeExtend(storedRequirementFields),
  quarantined: DeliveryDispositionItem.quarantined.safeExtend(storedRequirementFields),
  pending: DeliveryDispositionItem.pending.safeExtend(storedRequirementFields),
} satisfies Record<DeliveryDisposition, z.ZodType>;
const storedArrays = Object.fromEntries(DELIVERY_DISPOSITION.map((d) => [d, z.array(StoredPartitionItem[d])])) as DispositionArrays;
export const StoredValidationResult = ValidationResult.safeExtend({ partitions: DeliveryDispositions.safeExtend(storedArrays) });

/** Missing recovery facts on one immutable historical item; paths are relative to the supplied prefix. */
export function storedItemNotices(item: Pick<z.infer<typeof StoredPartitionItem.accepted>, 'requirements'>, prefix = '') {
  const notices: Array<{ path: string; message: string }> = [];
  item.requirements.forEach((requirement, j) => requirement.layers.forEach((layer, k) => {
    if (!VERDICT_RULES[layer.verdict]?.requireExit) return;
    const path = `${prefix}/requirements/${j}/layers/${k}`;
    if (layer.exit === undefined) notices.push({ path: `${path}/exit`, message: EXIT_NOT_RECORDED });
    if (layer.missing === undefined) notices.push({ path: `${path}/missing`, message: MISSING_NOT_RECORDED });
  }));
  return notices;
}
export function readStoredValidationResult(value: unknown) {
  const result = StoredValidationResult.parse(value);
  const notices: Array<{ path: string; message: string }> = [];
  for (const d of DELIVERY_DISPOSITION) {
    result.partitions[d].forEach((item, i) => notices.push(...storedItemNotices(item, `/partitions/${d}/${i}`)));
  }
  return { result, notices };
}
