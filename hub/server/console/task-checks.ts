// The result of a task as the Hub knows it: how every check came out and which items have a result, read from recorded fields and
// said in registered words (a pass is a pass, whoever judged it). What a workflow's check or a model wrote in its own words opens under
// its check, and for one item beside the page; only the conclusions of a run of facts are its result and stand on the page.
import { DELIVERY_DISPOSITION, VerdictSchema, axisUiLabel, uiLabelOf, type DeliveryDisposition, type Verdict } from '../../../contracts/generated/vocabulary.ts';
import type { Claim } from '../../../contracts/src/claim.ts';
import type { RunRecord } from '../../../contracts/src/run.ts';
import { EXIT_NOT_RECORDED, type ItemResult, type RequirementResult, type ValidationResult } from '../../../contracts/src/validation.ts';
import type { RunDetail } from '../../ports.ts';
import { claimBlocks } from './claim-blocks.ts';
import { pager } from './components.ts';
import type { PageContext } from './context.ts';
import { asChild, code, definitions, emptyBlock, fromDesign, href, html, pre, type Html } from './html.ts';
import { param } from './params.ts';
import { fold, numbers, panel } from './presentation.ts';
import { runPath } from './routes.ts';
import { factOnly } from './status.ts';
import { withoutNumbers } from './task-result.ts';
import { box, chip, count, dot, foldedRow, pills, rowList, stateText, when, type DotState, type Tone } from './ui.ts';
import { partsBox } from 'circle-design/components/chart-parts';
import { inspectorHead } from 'circle-design/components/inspector';
import { REQUIREMENT_PARTS, requirements, type RequirementMark, type RequirementRow } from 'circle-design/components/requirement-row';
import { tagClass } from 'circle-design/components/tag';

type Run = RunDetail['run'];
type Requirement = Pick<RunRecord['requirements'][number], 'key' | 'name' | 'description' | 'accepted_producer' | 'repair_rounds'>;

const ITEMS_PER_PAGE = 100, NAMED_CHECKS = 2, OPEN_FACTS = 20;

// ---------------------------------------------------------------- how a check came out

type Judged = Extract<Verdict, 'pass' | 'fail'> | 'unknown';
/** why: the registered reason something is unknown for, or the registered cause it failed by. */
interface Outcome { mark: Judged | 'unasked'; why?: string }

const MARKS: Readonly<Record<Judged, { text: string; tone: Tone; dot: DotState; mark: RequirementMark; s: string }>> = {
  pass: { text: uiLabelOf('verdict', 'pass'), tone: 'pass', dot: 'ok', mark: 'pass', s: 'pass' },
  fail: { text: uiLabelOf('verdict', 'fail'), tone: 'fail', dot: 'down', mark: 'fail', s: 'fail' },
  unknown: { text: uiLabelOf('confirmation_status', 'unknown'), tone: 'unknown', dot: 'unknown', mark: 'none', s: 'muted' },
};
/** The fixed order of the bar, and the order a reader looks for them in. */
const DRAWN = Object.keys(MARKS) as Judged[], [PASS, FAIL, UNKNOWN] = DRAWN, GRAVEST = [FAIL, UNKNOWN, PASS];

/** A check that was not asked of an item says nothing of it, which is no unknown. */
function outcomeOf(result: RequirementResult | undefined): Outcome {
  if (result === undefined) return { mark: 'unasked' };
  const cause = result.layers.find((layer) => layer.attribution !== undefined)?.attribution, reason = result.layers.find((layer) => layer.reason !== undefined)?.reason;
  if (result.status === 'unsatisfied') return { mark: 'fail', ...(cause === undefined ? {} : { why: uiLabelOf('attribution', cause) }) };
  if (result.status === 'satisfied') return { mark: 'pass' };
  return { mark: 'unknown', ...(reason === undefined ? {} : { why: uiLabelOf('reason', reason) }) };
}

/** A check of the whole has no status of its own on record, only its conclusions. */
function outcomeOfClaims(claims: readonly Claim[]): Judged {
  const { fail, pass } = VerdictSchema.enum, said = claims.map((claim) => claim.statement.verdict);
  return said.includes(fail) ? 'fail' : claims.length === 0 || said.some((verdict) => verdict !== undefined && verdict !== pass) ? 'unknown' : 'pass';
}

/** How grave or how good a model called it, from the closed set the workflow declares. */
const ranksOf = (claims: readonly Claim[]): string[] => [...new Set(claims.flatMap(({ statement }) => statement.rank ?? []))];
const tags = (ranks: readonly string[]): Html[] => ranks.map((rank) => html`<span class="${tagClass({ size: 'sm' })}">${rank}</span>`);
const note = (text: unknown): Html => html`<p class="${REQUIREMENT_PARTS.note}">${text}</p>`;

const JUDGE: Readonly<Record<Requirement['accepted_producer'], string>> = {
  fact: `由${uiLabelOf('producer_kind', 'function')}判定`, judgment: `由${uiLabelOf('producer_kind', 'model')}判断`, independent_judgment: uiLabelOf('accepted_producer', 'independent_judgment'),
};
/** What a check looks at, in the words of its workflow. */
const about = ({ description, accepted_producer, repair_rounds }: Requirement): Html =>
  html`${note(description)}${note(`${JUDGE[accepted_producer]}${repair_rounds > 0 ? `，不符合时最多修复 ${count(repair_rounds)} 轮` : ''}`)}`;

const checkRows = (label: string, rows: readonly RequirementRow[]): Html => fromDesign(requirements({ label, flush: true, rows }));

// ---------------------------------------------------------------- the items

interface Entry {
  /** Its place in the task, counted from 1: what an address names it by. */
  at: number;
  disposition: DeliveryDisposition;
  item: ItemResult;
  outcomes: readonly Outcome[];
}

function entriesOf(run: Run, result: ValidationResult, checks: readonly Requirement[]): Entry[] {
  const place = new Map(run.items.map((item, index) => [item.id, index])), last = run.items.length;
  return DELIVERY_DISPOSITION.flatMap((disposition) => result.partitions[disposition].map((item) => ({ disposition, item })))
    .sort((a, b) => (place.get(a.item.item) ?? last) - (place.get(b.item.item) ?? last))
    .map((entry, index) => ({ ...entry, at: index + 1, outcomes: checks.map(({ key }) => outcomeOf(entry.item.requirements.find((row) => row.requirement === key))) }));
}

const hasResult = ({ disposition }: Entry): boolean => disposition === 'accepted';
const nameOf = ({ item }: Entry): string => withoutNumbers(item.label) || item.item;
const whyWithout = ({ item }: Entry): string => item.skip_reason !== undefined ? `跳过：${item.skip_reason}` : 'reason' in item ? uiLabelOf('reason', item.reason) : '';
/** An item without a result says which way it was left; one with a result says nothing, for that is what a task is for. */
const standing = (entry: Entry): Html | undefined => hasResult(entry) ? undefined : entry.disposition === 'pending' ? chip('没有结果', 'unknown') : chip(uiLabelOf('delivery_disposition', entry.disposition), entry.disposition === 'rejected' ? 'fail' : 'unknown');

/** The checks of one item in a line: those that failed or are unknown by name where they are few. */
function outcomesLine({ outcomes, item }: Entry, checks: readonly Requirement[]): Html[] {
  const states = GRAVEST.flatMap((mark) => {
    const own = checks.filter((_, index) => outcomes[index].mark === mark);
    return own.length === 0 ? [] : [html`${dot(MARKS[mark].dot)}<span>${MARKS[mark].text}${mark !== 'pass' && own.length <= NAMED_CHECKS ? `：${own.map(({ name }) => name).join('、')}` : ` ${count(own.length)} 项`}</span>`];
  });
  const ranks = checks.flatMap(({ key, name }) => { const own = ranksOf(item.requirements.find((row) => row.requirement === key)?.claims ?? []); return own.length === 0 ? [] : [html`${name}${tags(own)}`]; });
  return [...states, ...ranks];
}

// ---------------------------------------------------------------- the checks over all items

/** Equal reasons with how often each occurs, the most frequent first: 缺少输入 4，模型声明跳过 4. A reason alone needs no number. */
function reasonsOf(outcomes: readonly Outcome[]): string {
  const groups = [...Map.groupBy(outcomes.flatMap(({ why }) => why ?? []), (why) => why)].sort(([, a], [, b]) => b.length - a.length);
  return groups.length === 1 && groups[0][1].length === outcomes.length ? groups[0][0] : groups.map(([why, of]) => `${why} ${count(of.length)}`).join('，');
}

function itemCheck(requirement: Requirement, outcomes: readonly Outcome[]): RequirementRow {
  const came = DRAWN.map((mark) => ({ mark, own: outcomes.filter((one) => one.mark === mark) })).filter(({ own }) => own.length > 0), number = outcomes.length > 1;
  const why = came.map(({ mark, own }) => ({ mark, n: own.length, reasons: reasonsOf(own) })).filter(({ reasons }) => reasons !== '');
  return {
    name: requirement.name, mark: MARKS[GRAVEST.find((mark) => came.some((one) => one.mark === mark)) ?? 'unknown'].mark,
    state: came.map(({ mark, own }) => asChild(stateText(`${MARKS[mark].text}${number ? ` ${count(own.length)}` : ''}`, MARKS[mark].tone))),
    more: asChild(html`${why.length === 0 ? '' : html`<ul class="${REQUIREMENT_PARTS.layers}">${why.map(({ mark, n, reasons }) => html`<li data-kind="${MARKS[mark].mark}">${MARKS[mark].text}${number ? ` ${count(n)}` : ''}：${reasons}</li>`)}</ul>`}${about(requirement)}`),
  };
}

/** A check that judges the whole at once; what was concluded opens under it. */
function wholeCheck(name: string, claims: readonly Claim[], ruleWithdrawn: boolean, requirement?: Requirement): RequirementRow {
  const mark = outcomeOfClaims(claims);
  return { name, mark: MARKS[mark].mark, state: asChild(html`${tags(ranksOf(claims))}${stateText(MARKS[mark].text, MARKS[mark].tone)}`), more: asChild(html`${claimBlocks(claims, { ruleWithdrawn })}${requirement === undefined ? '' : about(requirement)}`) };
}

function checksCard(run: Run, result: ValidationResult, entries: readonly Entry[], checks: readonly Requirement[], ruleWithdrawn: boolean): Html | '' {
  const outcomes = entries.flatMap((entry) => entry.outcomes).filter(({ mark }) => mark !== 'unasked'), of = Map.groupBy(result.cross_item, (claim) => claim.requirement ?? '');
  // A program that worked everything out and found it in order has nothing to add to its own conclusions below.
  if (factOnly({ run }) && of.size === 0 && entries.every(hasResult) && outcomes.every(({ mark }) => mark === 'pass')) return '';
  const rows = run.requirements.map((requirement) => {
    const at = checks.findIndex(({ key }) => key === requirement.key);
    return at < 0 ? wholeCheck(requirement.name, of.get(requirement.key) ?? [], ruleWithdrawn, requirement) : itemCheck(requirement, entries.map((entry) => entry.outcomes[at]).filter(({ mark }) => mark !== 'unasked'));
  });
  const known = new Set(run.requirements.map(({ key }) => key)), rest = [...of].filter(([key]) => !known.has(key)).flatMap(([, claims]) => claims);
  if (rest.length > 0) rows.push(wholeCheck('其他', rest, ruleWithdrawn));
  if (rows.length === 0) return '';
  const drawn = DRAWN.map((mark) => ({ name: MARKS[mark].text, value: outcomes.filter((one) => one.mark === mark).length, s: MARKS[mark].s, hollow: mark === 'unknown' }));
  const bar = outcomes.length < 2 ? '' : fromDesign(partsBox({ title: `检查结果：${drawn.map(({ name, value }) => `${name} ${count(value)}`).join('，')}`, rows: drawn, format: count }));
  return box({ title: '检查结果' }, html`<div class="hub-stack" data-task-checks>${bar}${checkRows('检查项', rows)}</div>`);
}

// ---------------------------------------------------------------- one item, beside the page

/** Who has to do something by when, so that an unknown gets an answer. */
async function waitsFor(ctx: PageContext, exit: { due: string; audience: { user: string } | object } | undefined): Promise<Html> {
  if (exit === undefined) return note(EXIT_NOT_RECORDED);
  return note(html`等 ${'user' in exit.audience ? await ctx.userName(exit.audience.user) : uiLabelOf('execution_host', 'hub')} 在 ${when(exit.due)} 前处理`);
}

async function checksOf(ctx: PageContext, run: Run, item: ItemResult, ruleWithdrawn: boolean, facts = false): Promise<Html> {
  const rows = await Promise.all(run.requirements.flatMap((requirement) => {
    const result = item.requirements.find((row) => row.requirement === requirement.key);
    return result === undefined ? [] : [(async (): Promise<RequirementRow> => {
      const open = result.layers.flatMap((layer) => [...(layer.reason === undefined ? [] : [layer.exit]), ...(layer.gaps ?? []).map((gap) => gap.exit)]);
      const { mark, why } = outcomeOf(result), { text, tone, mark: sign } = MARKS[mark === 'unasked' ? 'unknown' : mark];
      return {
        name: requirement.name, mark: sign, open: facts || mark === 'fail',
        state: asChild(html`${tags(ranksOf(result.claims))}${stateText(why === undefined ? text : `${text}（${why}）`, tone)}`),
        more: asChild(html`${await Promise.all(open.map((exit) => waitsFor(ctx, exit)))}${claimBlocks(result.claims, { ruleWithdrawn, lines: facts })}${about(requirement)}`),
      };
    })()];
  }));
  return checkRows('检查项', rows);
}

/** The criteria of an item that a member changed and another accepted: the old beside the new, and who reviewed it. */
const replacedCriteria = (item: ItemResult): Html[] => (item.replaced_criteria ?? []).map((change) => fold('被取代的判据', definitions([['位置', code(change.criterion)], ['旧值', pre(change.old)], ['新值', pre(change.new)], ['声明', code(change.declaration)], ['复核结果', code(change.review)], ['复核人', code(change.reviewer)]]), { compact: true }));
/** Whether nothing of an item waits: no layer says why it has no result. */
const settled = (item: ItemResult): boolean => item.requirements.every(({ layers }) => layers.every(({ reason, gaps }) => reason === undefined && (gaps ?? []).length === 0));

async function itemPanel(ctx: PageContext, run: Run, entry: Entry, word: string, ruleWithdrawn: boolean): Promise<Html> {
  const { item } = entry, why = whyWithout(entry), state = standing(entry);
  const layers = item.requirements.flatMap((result) => result.layers), codes = [...new Set([...('code' in item ? [item.code] : []), ...layers.flatMap((layer) => layer.code ?? [])])], tiers = [...new Set(layers.flatMap((layer) => (layer.tier === undefined ? [] : [uiLabelOf('check_tier', layer.tier)])))];
  return html`<div data-inspector-content>${fromDesign(inspectorHead({ kind: word, ...(state === undefined ? {} : { state: asChild(state) }), title: nameOf(entry), titleAttrs: { 'data-evidence': true }, ...(hasResult(entry) || why === '' ? {} : { facts: why }) }))}${panel({ title: '检查项', label: true }, await checksOf(ctx, run, item, ruleWithdrawn))}${replacedCriteria(item)}${numbers([['条目', item.item], ['位置', item.location], ['沿用', item.carried_over], ['检查编码', codes.join('、')], [axisUiLabel('check_tier'), tiers.join('、')]])}</div>`;
}

// ---------------------------------------------------------------- the items as a list

const FILTERS = [
  { key: 'without', label: '没有结果', of: (entry: Entry): boolean => !hasResult(entry) },
  { key: 'failed', label: `有${MARKS.fail.text}`, of: (entry: Entry): boolean => entry.outcomes.some(({ mark }) => mark === 'fail') },
  { key: 'unknown', label: `有${MARKS.unknown.text}`, of: (entry: Entry): boolean => entry.outcomes.some(({ mark }) => mark === 'unknown') },
] as const;

/** A page of something counted from 1, with the way to the pages beside it. at: what has to be on it. */
function paged<T>(ctx: PageContext, all: readonly T[], to: (page: number) => string, at = 0): { page: number; shown: readonly T[]; foot?: Html } {
  const pages = Math.max(1, Math.ceil(all.length / ITEMS_PER_PAGE)), page = Math.min(pages, Math.max(1, Math.trunc(Number(param(ctx, 'page') ?? Math.floor(at / ITEMS_PER_PAGE) + 1)) || 1)), first = (page - 1) * ITEMS_PER_PAGE, shown = all.slice(first, first + ITEMS_PER_PAGE);
  if (pages === 1) return { page, shown };
  return { page, shown, foot: pager({ info: `第 ${count(first + 1)}–${count(first + shown.length)} 个，共 ${count(all.length)} 个`, ...(page > 1 ? { previous: { href: to(page - 1), label: '上一页' } } : {}), ...(page < pages ? { next: { href: to(page + 1), label: '下一页' } } : {}) }) };
}

async function itemsCard(ctx: PageContext, run: Run, entries: readonly Entry[], checks: readonly Requirement[], word: string, ruleWithdrawn: boolean): Promise<{ list: Html; item: Html | null; back: string }> {
  const facts = factOnly({ run }), base = runPath(run.run), filter = FILTERS.find(({ key }) => key === param(ctx, 'show')), show = filter?.key;
  const own = filter === undefined ? entries : entries.filter(filter.of), chosen = facts ? undefined : entries.find(({ at }) => String(at) === param(ctx, 'item'));
  // A filter that takes every item or none changes nothing.
  const offered = FILTERS.map((one) => ({ ...one, n: entries.filter(one.of).length })).filter(({ key, n }) => key === show || (n > 0 && n < entries.length));
  const chips = offered.length === 0 ? undefined : pills([{ label: '全部', count: entries.length, path: base, params: {}, on: filter === undefined }, ...offered.map(({ key, label, n }) => ({ label, count: n, path: base, params: { show: key }, on: key === show }))], `按结果筛选${word}`);
  const { page, shown, foot } = paged(ctx, own, (turn) => href(base, { show, page: turn }), chosen === undefined ? 0 : Math.max(0, own.indexOf(chosen)));
  const to = (item?: number): string => href(base, { show, page: page === 1 ? undefined : page, item });
  const rows = await Promise.all(shown.map(async (entry) => {
    const why = hasResult(entry) ? '' : whyWithout(entry), state = standing(entry), name = html`<span data-evidence>${nameOf(entry)}</span>`;
    if (!facts) return { title: name, href: to(entry.at), selected: entry === chosen, ...(state === undefined ? {} : { state }), facts: [...(why === '' ? [] : [why]), ...outcomesLine(entry, checks)], attrs: { 'data-row-href': to(entry.at) } };
    // What a program established is the result itself: it stands open on the page, the checks by name only where they are several.
    return foldedRow({
      title: name, open: shown.length <= OPEN_FACTS, ...(why === '' ? {} : { facts: [why] }), ...(state === undefined ? {} : { state }),
      more: html`${checks.length === 1 && settled(entry.item) ? html`<div class="hub-stack">${claimBlocks(entry.item.requirements.flatMap(({ claims }) => claims), { ruleWithdrawn, lines: true })}</div>` : await checksOf(ctx, run, entry.item, ruleWithdrawn, true)}${replacedCriteria(entry.item)}`,
    });
  }));
  const having = entries.filter(hasResult).length, meta = `${count(entries.length)} 个${having === entries.length ? '' : having === 0 ? '，都没有结果' : `，${count(having)} 个有结果`}`;
  return {
    list: box({ title: word, meta, ...(chips === undefined ? {} : { tail: chips }) }, rowList(rows, { label: word, lined: true, flush: true }), { flush: true, ...(foot === undefined ? {} : { foot }) }),
    item: chosen === undefined ? null : await itemPanel(ctx, run, chosen, word, ruleWithdrawn), back: to(),
  };
}

// ---------------------------------------------------------------- the whole

export interface ResultPart {
  run: Run;
  result: ValidationResult | null;
  /** What the workflow calls its items. */
  word: string;
  ruleWithdrawn: boolean;
}
export interface ResultView {
  main: Html;
  /** The item the address names, for the detail column, and where the page goes back to without it. */
  item?: { panel: Html; back: string };
}

/** An open task: what will be checked, and the items it works on. */
function waiting(ctx: PageContext, run: Run, word: string): Html {
  if (run.requirements.length + run.items.length === 0) return box(null, emptyBlock({ title: '还没有结果', text: '客户端交回结果后显示在这里。' }, { card: true }));
  const { shown, foot } = paged(ctx, run.items, (turn) => href(runPath(run.run), { page: turn }));
  return html`${run.requirements.length === 0 ? '' : box({ title: '检查项', meta: `${count(run.requirements.length)} 项` }, checkRows('检查项', run.requirements.map((requirement) => ({ name: requirement.name, mark: 'none', more: asChild(about(requirement)) }))))}
${run.items.length === 0 ? '' : box({ title: word, meta: `${count(run.items.length)} 个` }, rowList(shown.map((item) => ({ title: html`<span data-evidence>${withoutNumbers(item.label) || item.id}</span>` })), { label: word, lined: true, flush: true }), { flush: true, ...(foot === undefined ? {} : { foot }) })}`;
}

export async function resultPart(ctx: PageContext, { run, result, word, ruleWithdrawn }: ResultPart): Promise<ResultView> {
  if (result === null) return { main: waiting(ctx, run, word) };
  const all = DELIVERY_DISPOSITION.flatMap((disposition) => result.partitions[disposition]), checks = run.requirements.filter(({ key }) => all.some((item) => item.requirements.some((row) => row.requirement === key)));
  const entries = entriesOf(run, result, checks), summary = checksCard(run, result, entries, checks, ruleWithdrawn);
  if (entries.length === 0) return { main: html`${summary}` };
  const { list, item, back } = await itemsCard(ctx, run, entries, checks, word, ruleWithdrawn);
  return { main: html`${summary}${list}`, ...(item === null ? {} : { item: { panel: item, back } }) };
}
