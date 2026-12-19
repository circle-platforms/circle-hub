// Building blocks of the console pages in the design canvas's vocabulary of classes: chips, cards, figures, the command
// dialog and the charts. Nothing here reads data; the pages pass what they show. Charts are SVG whose geometry lives in
// attributes, because the Content-Security-Policy refuses style attributes; every value is escaped by `html`.
import {banner as designBanner} from 'circle-design/components/banner';
import type { Verdict } from '../../../contracts/generated/vocabulary.ts';
import { html, href, icon, asChild, fromDesign, table, Html, type EmptyState, type ICONS, type TableColumn } from './html.ts';
import { linkButton } from 'circle-design/components/button';
import { chipLinks } from 'circle-design/components/filter-chip';
import { sectionHead as designSectionHead } from 'circle-design/components/section';
import { foldRow as designFoldRow, list as designList, listRow as designListRow, rowChev as designRowChev, type ListRowItem } from 'circle-design/components/list-row';
import { stepper as designStepper } from 'circle-design/components/stepper';
import { dot as designDot, statusClass } from 'circle-design/components/badge';
import { h } from 'circle-design/markup';
import { boardClass, card as designCard, tile as designTile } from 'circle-design/components/card';
import { tagClass } from 'circle-design/components/tag';

import {time,fullTime,localMinute} from './format.ts';
import {count} from './numbers.ts';
import {figure} from './components.ts';
import {tooltip,panel, badge, facts, commandLink as sharedCommandLink,commandModal as sharedCommandModal} from './presentation.ts';

/** The colour families of states for console badges and indicators. */
export type Tone = Extract<Verdict, 'pass' | 'fail'> | 'judgment' | 'unchecked' | 'incomplete' | 'unknown';
export type DotState = 'ok' | 'warn' | 'down' | 'idle' | 'info' | 'unknown';

export const chip=badge;

/** A state's dot (the library's dot()). */
export function dot(state: DotState): Html {
 const kind=state==='ok'?'pass':state==='down'?'fail':state==='warn'?'warn':state==='info'?'info':'pending';
 return fromDesign(designDot({ tone: kind }));
}

/** How something came out, in a line of facts or at the end of a row (the library's compact state): its dot and the words. */
export const stateText = (text: unknown, tone: Tone): Html =>
  fromDesign(h('span', { class: statusClass({ tone: STATE_TONE[tone] }) }, designDot({ tone: STATE_TONE[tone] }), asChild(text)));
const STATE_TONE: Readonly<Record<Tone, Parameters<typeof designDot>[0]['tone']>> = { pass: 'pass', fail: 'fail', judgment: 'info', incomplete: 'warn', unchecked: 'pending', unknown: 'pending' };

/** A row of a list (the library's list row): what it is about and where it leads, its facts, its state and its time. */
export interface Row { title: unknown; href?: string; lead?: unknown; facts?: readonly unknown[]; state?: unknown; owed?: unknown; time?: unknown; selected?: boolean; id?: string; attrs?: Readonly<Record<string, string>> }
const optional = (value: unknown) => (value === undefined ? undefined : asChild(value));
const designRow = (row: Row): ListRowItem => ({ title: asChild(row.title), href: row.href, lead: optional(row.lead), facts: row.facts?.map(asChild), state: optional(row.state), owed: optional(row.owed), time: optional(row.time), selected: row.selected, id: row.id, attrs: row.attrs });
/**
 * A list of rows. The console's titles wrap, never cut; lined: hairlines between the rows, for a list that fills a card;
 * flush: the list is the whole body of a card (box() with flush), its rows at the card's inset.
 */
export function rowList(rows: readonly (Row | Html)[], options: { lined?: boolean; flush?: boolean; label?: string; id?: string } = {}): Html {
  return fromDesign(designList({ ...options, wrap: true, children: rows.map((row) => (row instanceof Html ? asChild(row) : designListRow(designRow(row)))) }));
}
/**
 * A row whose more opens in place under it without script (the library's fold row): the row is the summary, its title
 * text followed by the arrow that turns down while it is open, the more lined up with the title. open: from the start.
 */
export const foldedRow = (row: Omit<Row, 'href'> & { more: unknown; open?: boolean }): Html =>
  fromDesign(designFoldRow({ ...designRow(row), more: asChild(row.more), open: row.open }));
/** The arrow after the title of a row that opens (the library's row chevron), for a row that opens on its own page. */
export const rowChevron = (): Html => fromDesign(designRowChev());

export interface CardHead {
  title: unknown;
  meta?: unknown;
  /** Before the title: a dot or an avatar. */
  lead?: unknown;
  /** After the title (a chip), pushed to the right when there is no meta. */
  tail?: unknown;
  /** How to read the card: shown on hover over the title, never inline (factual notes stay in meta). */
  hint?: string;
  /** In the detail pane or a dialog: the 12-pixel label instead of the main area's title. */
  label?: boolean;
}

export const card=panel;
/**
 * A bordered block of the reorganized pages (decision 151; the library's card()): an optional head, a body and an
 * optional foot. The title carries the hint as its tooltip.
 */
export function box(head:{title:unknown;hint?:string;meta?:unknown;tail?:unknown}|null,body:unknown,options:{flush?:boolean;foot?:unknown}={}):Html{
 return fromDesign(designCard({
  head: head ? { title: asChild(head.hint ? tooltip(head.title, head.hint) : head.title), meta: optional(head.meta), tail: optional(head.tail) } : undefined,
  children: asChild(body),
  flush: options.flush,
  foot: optional(options.foot),
 }));
}
/**
 * One figure of a page's summary row (the library's tile()). A figure that leads to the list it counts carries a link over
 * the whole tile, named by `to`: the label, value and note stay separate texts instead of running together as one link text.
 */
export function tile(figure:Html,path?:string,to?:string):Html{
 return fromDesign(designTile({ children: asChild(figure), link: path === undefined ? undefined : { href: path, label: to ?? '' } }));
}
export function kpi(label:unknown,value:unknown,options:{unit?:unknown;note?:unknown;state?:DotState;tone?:'bad'|'unk';hint?:string}={}):Html{
 return figure(label,value,{unit:options.unit,note:options.note,hint:options.hint,lead:options.state?dot(options.state):undefined,tip:tooltip});
}
export function callout(tone:'info'|'warn'|'unknown',body:unknown):Html{
 return fromDesign(designBanner({tone:tone==='unknown'?'neutral':tone,text:asChild(body),role:'status'}));
}
export function sectionHead(title:unknown,sub?:unknown,extra?:unknown,id?:string,hint?:string):Html{
 return fromDesign(designSectionHead({ title: asChild(hint?tooltip(title,hint):title), count: sub ? asChild(sub) : undefined, actions: extra === undefined || extra === null ? undefined : asChild(extra), ...(id ? { id } : {}) }));
}

const empty = (part: unknown): boolean => part === undefined || part === null || part === '' || (part instanceof Html && part.text.trim() === '');
/** A page's cards in two columns (the library's board): the main ones, and beside them what a reader needs less often. Nothing beside: one column. */
export function board(main: unknown, side: readonly unknown[]): Html {
  const beside = side.filter((part) => !empty(part));
  return beside.length === 0 ? html`<div class="hub-column">${main}</div>` : html`<div class="${boardClass()}"><div class="hub-column">${main}</div><div class="hub-column">${beside}</div></div>`;
}
/** Whether the rows differ in a value: a column that says the same in every row says nothing and is left out. */
export const differ = <T>(rows: readonly T[], of: (row: T) => unknown): boolean => new Set(rows.map(of)).size > 1;

/** A column of a list: what it says of a row. skip: no row has anything of its own to say in it, so it is left out. */
export interface ListColumn<T> extends TableColumn { head: string | Html; cell: (row: T) => unknown; skip?: boolean }
/** Things as a table that fills its card, a row each; the whole row leads where `to` says. */
export function listTable<T>(rows: readonly T[], columns: readonly ListColumn<T>[], { to, selected, empty = '没有记录', name }: { to?: (row: T) => string; selected?: number; empty?: string | EmptyState; name?: string } = {}): Html {
  const own = columns.filter((column) => column.skip !== true);
  return table(own.map(({ head }) => head), rows.map((row) => own.map(({ cell }) => cell(row))), empty, name, to === undefined ? undefined : { selected, hrefs: rows.map(to) },
    { fill: true, flush: true, fold: true, columns: own.map(({ head: _head, cell: _cell, skip: _skip, ...column }, index) => ({ ...(index === 0 ? { primary: true } : {}), ...column })) });
}

/** A link styled as a button. */
export function button(path: string, text: unknown, options: { primary?: boolean; icon?: keyof typeof ICONS; params?: Record<string, string | number | null | undefined>; hint?: string } = {}): Html {
  return fromDesign(linkButton({
    href: href(path, options.params),
    variant: options.primary ? 'primary' : 'secondary',
    title: options.hint,
    children: [options.icon === undefined ? null : asChild(icon(options.icon)), asChild(text)],
  }));
}

/** A step the backend does not have yet: the library's tag. */
const planned=(text='规划中')=>html`<span class="${tagClass()}">${text}</span>`;
export const kv=facts;

export interface Pill {
  label: unknown;
  count?: number;
  path: string;
  params?: Record<string, string | number | null | undefined>;
  on: boolean;
}

/** Filters as links: the current one is marked, each with its count. */
export function pills(items: readonly Pill[], label: string): Html {
  return fromDesign(chipLinks({ label, items: items.map((p) => ({ href: href(p.path, p.params), label: asChild(p.label), count: p.count === undefined ? undefined : count(p.count), current: p.on })) }));
}

/** What a screen reader hears after each step's name: the library's state words. */
const STEP_WORDS = { done: '已完成', current: '进行中', pending: '未开始', failed: '失败' } as const;
/**
 * The steps of an operation (the library's stepper): an ordered list, the steps before the current one done (a tick), the
 * current one marked, the rest numbered, each step's state also in words for screen readers; a step the backend does not
 * have yet is marked as planned. current at the end (names.length): every step is done. failed: the current step is the
 * one that failed (a cross), the steps after it not begun.
 */
export function stepper(names: readonly (string | readonly [string, true])[], current: number, { failed = false }: { failed?: boolean } = {}): Html {
  return fromDesign(designStepper({ label: '步骤', words: STEP_WORDS, steps: names.map((step, i) => {
    const [name, later] = typeof step === 'string' ? [step, false] : step;
    return { title: later ? [name, ' ', asChild(planned())] : name, state: i < current ? 'done' : i === current ? (failed ? 'failed' : 'current') : 'pending' };
  }) }));
}

// ---------------------------------------------------------------- the command dialog

/**
 * An operation the console does not run (proposal decision 6 of 2026-10-31): its command, to be run by the administrator's
 * Circle on the Hub's host. The dialog opens on its fragment (`:target`), closes on another, and needs no script.
 */
export interface CommandDialog {
  id: string;
  title: string;
  text: unknown;
  command: string;
  choices?: ReadonlyArray<{ label: string; command: string }>;
}

export const commandLink=sharedCommandLink;
export const commandModal=sharedCommandModal;

/** Milliseconds as the design writes durations: 毫秒 below a second, 秒 below a minute, then 分 and 小时. */
export function duration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '未知';
  if (Math.round(ms) < 1000) return `${Math.round(ms)} 毫秒`;
  // Rounded before it is split, so that no part reaches 60: 59.96 seconds are 1 分 0 秒, not 60.0 秒.
  if (Math.round(ms / 100) < 600) return `${(ms / 1000).toFixed(1)} 秒`;
  const seconds = Math.round(ms / 1000), minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分 ${seconds % 60} 秒`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} 小时 ${minutes % 60} 分`;
  return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
}

/** A compact display time whose full instant remains available in its tooltip and datetime. */
export const when=time;
export {fullTime, localMinute};

/** The time of day only, for axes and today's lists. */
export function clock(iso: string | number): string {
  const d = new Date(typeof iso === 'number' ? iso : Date.parse(iso));
  if (Number.isNaN(d.getTime())) return '未知';
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

export { count, icon };
