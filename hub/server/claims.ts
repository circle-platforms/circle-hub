import { ATTRIBUTION, PRODUCER_KIND } from '../../contracts/generated/vocabulary.ts';
import { DISPLAY_ORDER } from '../../contracts/generated/protocol.ts';
import { LAYER, VERDICT, axisLabel, axisUiLabel, labelOf, uiLabelOf, type Attribution, type Epistemic, type ExitAction, type Layer, type ProducerKind, type Reason, type Verdict } from '../../contracts/generated/vocabulary.ts';
import type { Claim } from '../../contracts/src/claim.ts';
import type { Coverage } from '../../contracts/src/common.ts';
import { EXIT_NOT_RECORDED, isUnknownVerdict, type LayerResult, type RequirementResult } from '../../contracts/src/validation.ts';
import { toolLocalMinute } from '../telemetry/api.ts';

type DisplayLabel = (typeof DISPLAY_ORDER)[number];

/** Where the words of a display come from: the model's labels, or the console's interface terms. */
export interface Labels {
  of: typeof labelOf;
  axis: typeof axisLabel;
}

export const MODEL_LABELS: Labels = { of: labelOf, axis: axisLabel };
/** The interface terms of the console (display rule 20); a value without one shows its label. */
export const INTERFACE_LABELS: Labels = { of: uiLabelOf, axis: axisUiLabel };

const join = (parts: (string | null | undefined | false)[], separator = '，'): string =>
  parts.filter((p): p is string => typeof p === 'string' && p.length > 0).join(separator);

export function coverageText(coverage: Coverage | undefined): string | null {
  if (coverage === undefined) return null;
  const total = coverage.total === undefined ? '' : `，共 ${coverage.total}`;
  return `${coverage.complete ? '完整' : '不完整'}：已查 ${coverage.examined}${total}${coverage.note ? `（${coverage.note}）` : ''}`;
}

/** One renderer per display field; a field added to DISPLAY_ORDER without one fails to compile. */
const fieldsOf = ({ of: labelOf }: Labels) => ({
  位置: (c) => join([c.item && `条目 ${c.item}`, c.requirement && `要求项 ${c.requirement}`, c.pointer]),
  陈述: (c) =>
    join([
      c.statement.text,
      c.statement.verdict && labelOf('verdict', c.statement.verdict),
      c.statement.code,
      c.statement.rank,
      c.statement.reason && labelOf('reason', c.statement.reason),
    ]),
  认知性质与依据等级: (c) => join([labelOf('epistemic', c.qualifier.epistemic), c.qualifier.basis_rank && labelOf('basis_rank', c.qualifier.basis_rank)]),
  限定: (c) =>
    join([
      labelOf('provenance_type', c.qualifier.provenance),
      c.qualifier.source_role && labelOf('source_role', c.qualifier.source_role),
      ...c.qualifier.marks.map((mark) => labelOf('qualifier_mark', mark)),
      coverageText(c.qualifier.coverage),
      c.qualifier.collected_at && `采集于 ${toolLocalMinute(c.qualifier.collected_at)}`,
      c.qualifier.control && labelOf('control', c.qualifier.control),
      c.qualifier.discriminating_power && labelOf('discriminating_power', c.qualifier.discriminating_power),
    ]),
  根据: (c) => join(c.grounds, ' '),
  生产者: (c) => join([labelOf('producer_kind', c.warrant.producer), c.warrant.id, c.warrant.independence && labelOf('independence', c.warrant.independence)]),
  解析状态: (c) =>
    join(
      [
        c.resolution && labelOf('resolution', c.resolution),
        ...(c.resolutions ?? []).map((r) => `${r.text} → ${labelOf('resolution', r.resolution)}${r.references.length > 0 ? ` ${r.references.join(' ')}` : ''}`),
      ],
      '；',
    ),
  有效条件: (c) =>
    join([
      labelOf('validity_status', c.validity.status),
      c.validity.expires_at && `到 ${c.validity.expires_at} 为止`,
      c.validity.bound.length > 0 && `绑定 ${c.validity.bound.length} 个摘要`,
      c.validity.premises.length > 0 && `前提 ${c.validity.premises.join(' ')}`,
    ]),
}) satisfies Record<DisplayLabel, (claim: Claim) => string>;

const FIELDS = new Map<Labels, ReturnType<typeof fieldsOf>>();

/** The fields of a claim in display order, as [label, text]; empty fields are left out. */
export function claimFields(claim: Claim, ruleWithdrawn = false, labels: Labels = MODEL_LABELS): [DisplayLabel, string][] {
  let fields = FIELDS.get(labels);
  if (fields === undefined) FIELDS.set(labels, (fields = fieldsOf(labels)));
  const out: [DisplayLabel, string][] = [];
  for (const label of DISPLAY_ORDER) {
    const recorded = fields[label](claim);
    const text = label === '有效条件' && ruleWithdrawn ? `${labels.of('validity_status','rule_withdrawn')}（版本已退役）；记录时：${recorded}` : recorded;
    if (text.length > 0) out.push([label, text]);
  }
  return out;
}

/**
 * Symbols of terminal states: success, failure, judgment, unknown (its own) and not complete. A dynamic layer that never
 * ran is an unknown too, with the unknown's colour, but it has a mark of its own (issue 241): the question mark says that
 * something was looked at and no conclusion came of it, and is not used for what was not run at all.
 */
export const SYMBOL = { pass: '✓', failure: '✗', judgment: '◇', unknown: '？', not_run: '○', incomplete: '…' } as const satisfies Record<'pass' | 'failure' | 'judgment' | 'unknown' | 'not_run' | 'incomplete', string>;

/** What a terminal is for display: the key of its symbol, and of its colour on the console (display rule 5). */
export type TerminalKind = Exclude<keyof typeof SYMBOL, 'not_run'>;

/** A layer and one of its terminals, as a layer result or an item cell carries them. */
export type LayerTerminal = Pick<LayerResult, 'layer' | 'verdict' | 'confirmed'>;

export function terminalKind(layer: LayerTerminal): TerminalKind {
  if (isUnknownVerdict(layer as LayerResult)) return 'unknown';
  if (layer.verdict === 'pass' && layer.confirmed === false) return 'judgment';
  if (layer.verdict === 'pass') return 'pass';
  return 'failure';
}

export function terminalSymbol(layer: LayerTerminal): string {
  return layer.layer === 'dynamic' && layer.verdict === 'none' ? SYMBOL.not_run : SYMBOL[terminalKind(layer)];
}

/**
 * The label of a layer's terminal state. A dynamic layer that carries its rounds also shows the observed distribution
 * beside the label (V07 R[3], display rule 16): “通过（3/3 次未见失败）”, “不通过（间歇：3 次里 1 次失败（第 2 次））”.
 */
export function terminalLabel(layer: LayerTerminal & { observation?: string }, { of: labelOf }: Labels = MODEL_LABELS): string {
  const base = labelOf('verdict', layer.verdict);
  const label = layer.verdict === 'pass' && layer.confirmed === false ? `${base}（${labelOf('epistemic', 'model_judgment')}）` : base;
  return layer.layer === 'dynamic' && typeof layer.observation === 'string' && layer.observation !== '' ? `${label}（${layer.observation}）` : label;
}

/** One layer's cell of an item (hub/runs itemCell, V03 R[3]): the conjunction's verdict and the counts of non-pass values. */
export interface CellOfLayer {
  verdict: Verdict;
  counts: Partial<Record<Verdict, number>>;
}

/**
 * The item cell of one layer as text (display rule 4): symbol, layer and the conjunction's verdict, then how many of the
 * item's requirements show each non-pass value, that verdict first and the rest in vocabulary order, so an unknown is
 * never hidden behind a pass or a failure.
 */
export function cellText(layer: Layer, cell: CellOfLayer, labels: Labels = MODEL_LABELS): string {
  const shown: LayerTerminal = { layer, verdict: cell.verdict };
  const counted = VERDICT.filter((verdict) => (cell.counts[verdict] ?? 0) > 0).sort((a, b) => (a === cell.verdict ? -1 : b === cell.verdict ? 1 : 0));
  const head = `${terminalSymbol(shown)} ${labels.of('layer', layer)}：${terminalLabel(shown, labels)}`;
  if (counted.length === 0) return head;
  return `${head}（${counted.map((verdict) => `${terminalLabel({ layer, verdict }, labels)} ${cell.counts[verdict]}`).join('，')}）`;
}

/** A layer terminal with its symbol, label, code, tier, reason and attribution. */
export function terminalText(layer: LayerResult, labels: Labels = MODEL_LABELS): string {
  const { of: labelOf, axis: axisLabel } = labels;
  return join([
    `${terminalSymbol(layer)} ${labelOf('layer', layer.layer)}：${terminalLabel(layer, labels)}`,
    layer.code,
    layer.tier && labelOf('check_tier', layer.tier),
    layer.reason && labelOf('reason', layer.reason),
    layer.reason && layer.exit === undefined && EXIT_NOT_RECORDED,
    layer.attribution && `${axisLabel('attribution')} ${labelOf('attribution', layer.attribution)}`,
  ]);
}

/** Shown for a layer a requirement does not declare (V03 R[0], display rule 4): this layer is not applicable. */
export const NOT_APPLICABLE = '本层不适用';

/** The satisfaction status of a requirement, with the reason when it is unsatisfied. */
export function statusText(r: Pick<RequirementResult, 'status' | 'unsatisfied_reason'> & Partial<Pick<RequirementResult,'claims'>>, { of: labelOf }: Labels = MODEL_LABELS): string {
  const judged=r.status==='satisfied'&&r.claims?.some(claim=>claim.qualifier.epistemic==='model_judgment'&&claim.warrant.producer==='model'&&claim.statement.data?.judgment_source!==undefined);
  return `${labelOf('requirement_status', r.status)}${judged?'（'+labelOf('epistemic','model_judgment')+'）':''}${r.unsatisfied_reason ? `（${labelOf('unsatisfied_reason', r.unsatisfied_reason)}）` : ''}`;
}

/** One requirement of an item: every declared layer's terminal, 本层不适用 for the others (display rule 4), then the status. */
export function requirementText(r: RequirementResult, labels: Labels = MODEL_LABELS): string {
  const declared = r.layers.map((layer) => terminalText(layer, labels));
  const others = LAYER.filter((layer) => !r.layers.some((l) => l.layer === layer)).map((layer) => `${labels.of('layer', layer)}：${NOT_APPLICABLE}`);
  return `${r.requirement}：${[...declared, ...others].join('；')}；${statusText(r, labels)}`;
}

export const USER_REASON = Object.fromEntries(ATTRIBUTION.map(code => [code, uiLabelOf('attribution', code)])) as Record<Attribution, string>;

export const USER_DECIDER = Object.fromEntries(PRODUCER_KIND.map(code => [code, uiLabelOf('producer_kind', code)])) as Record<ProducerKind, string>;

export const USER_VERDICT = { pass: '正确', fail: '错误', inconc: null, error: null, none: null } as const satisfies Record<Verdict, string | null>;

export function userVerdict(verdict: Verdict | undefined): string | null | undefined {
  return verdict === undefined ? undefined : USER_VERDICT[verdict];
}

const REASON_ATTRIBUTION = {
  no_check: 'data_gap', check_error: 'unattributed', timeout: 'transient', missing_input: 'data_gap',
  declared_skip: 'unattributed', not_covered: 'data_gap', awaiting_step: 'data_gap', output_failed: 'unattributed',
  repair_exhausted: 'unattributed', budget_exhausted: 'unattributed', integrity_unproven: 'data_gap',
} as const satisfies Record<Reason, Attribution>;

/**
 * What a workflow's items are called when it declares no word of its own (workflow.json item_label): the model's term for
 * the smallest unit of work (W01). The Hub's answers say it wherever they name the items of a run.
 */
export const DEFAULT_ITEM_LABEL = '条目';

const NEXT_STEP = {
  reread: '程序重新读取资料', reconcile: '程序重新核对资料', observe: '程序重新观察',
  request: '使用者补齐资料', rerun: (item: string) => `使用者重新核对${item}`, reevaluate: '程序重新核对结论',
} as const satisfies Record<ExitAction, string | ((item: string) => string)>;

export function userReason(layer: Pick<LayerResult, 'attribution' | 'reason'>): string {
  return USER_REASON[layer.attribution ?? (layer.reason !== undefined ? REASON_ATTRIBUTION[layer.reason] : 'unattributed')];
}

export function userNextStep(layer: Pick<LayerResult, 'exit'>, item: string = DEFAULT_ITEM_LABEL): string {
  if (layer.exit === undefined) return '使用者核对资料后重新交给 Hub 检查';
  const step = NEXT_STEP[layer.exit.action];
  return typeof step === 'function' ? step(item) : step;
}

/** One claim as a sentence for a member; `item` is what the run's workflow calls its items. */
export function userClaimText(claim: Claim, item: string = DEFAULT_ITEM_LABEL): string {
  const verdict = userVerdict(claim.statement.verdict);
  const partial = claim.qualifier.coverage?.complete === false || claim.qualifier.marks.includes('partial');
  const unknown = partial || claim.validity.status !== 'valid' || verdict === null;
  const status = unknown ? '未知' : claim.qualifier.epistemic === 'model_judgment' || claim.warrant.producer === 'model' ? '未确认' : '已确认';
  const judgment = unknown ? undefined : verdict;
  const parts = [claim.statement.text, `状态${status}`, judgment === undefined ? undefined : `判断${judgment}`];
  if (unknown || judgment === '错误') {
    parts.push(`原因${USER_REASON[partial ? 'data_gap' : claim.statement.reason === undefined ? 'unattributed' : REASON_ATTRIBUTION[claim.statement.reason]]}`, `下一步由使用者核对${item}和资料`);
  }
  const quotes = claim.resolutions?.filter(value => !value.references.includes(value.text)).map(value => value.text) ?? [];
  if (quotes.length) parts.push(`证据${quotes.join('；')}`);
  parts.push(`决定者${USER_DECIDER[claim.warrant.producer]}`);
  return join(parts, '；');
}
