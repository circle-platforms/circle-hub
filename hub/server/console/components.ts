import { csrfField, emptyBlock, html, href, link, Html, asChild, fromDesign, type EmptyState } from './html.ts';
import { button as designButton, linkButton } from 'circle-design/components/button';
import { pageTabs } from 'circle-design/components/tabs';
import { stat as designStat } from 'circle-design/components/stat';
import { checkClass, CHECK_MARKS, CHECK_PARTS } from 'circle-design/components/checkbox';
import { radioClass, RADIO_PARTS } from 'circle-design/components/radio';
import { selectBox as designSelectBox } from 'circle-design/components/text-field';
import { toolbarClass, toolbarField, toolbarFilters, TOOLBAR_PARTS } from 'circle-design/components/toolbar';
import { banner as designBanner } from 'circle-design/components/banner';
import { bulkBar } from 'circle-design/components/bulk-bar';
import { emptyState } from 'circle-design/components/empty-state';
import { errorClass, ERROR_PARTS } from 'circle-design/components/error-state';
import { formFold, formGrid, formWide } from 'circle-design/components/form';
import { h, icon as designIcon } from 'circle-design/markup';
import { ChevronLeft, ChevronRight, CircleAlert, type Icon } from 'circle-design/icons';
import { count } from './numbers.ts';

export { csrfField, emptyBlock, type EmptyState };
export { count };

export function postForm(input: {
  action: string;
  csrf: string;
  fields: unknown;
  submit?: string;
  actions?: Html;
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
  multipart?: boolean;
  personalEpoch?: string;
  extra?: string;
  formClass?: string;
}): Html {
  const button = input.actions ?? submitButton(input.submit ?? '提交', {
    danger: input.danger,
    secondary: input.primary === false,
    disabled: input.disabled,
  });
  return html`<form method="post" action="${input.action}"${input.formClass ? html` class="${input.formClass}"` : ''}${input.multipart ? html` enctype="multipart/form-data"` : ''}${input.extra ? new Html(input.extra) : ''}>${csrfField(input.csrf)}${input.personalEpoch === undefined ? '' : html`<input type="hidden" name="personal_epoch" value="${input.personalEpoch}">`}${input.fields}${button}</form>`;
}

/**
 * Paging (the library's pager): what this page shows, then the step back and the step on, each a small secondary button
 * with its chevron. A step that does not exist is left out, as the console's lists page by cursor and only know whether
 * there is more.
 */
export function pager(input: { info?: unknown; previous?: { href: string; label: string }; next?: { href: string; label: string } }): Html {
  const step = (to: { href: string; label: string }, chevron: Icon, after: boolean) => linkButton({ href: to.href, variant: 'secondary', size: 'sm', children: after ? [to.label, designIcon(chevron.inner, { size: 14 })] : [designIcon(chevron.inner, { size: 14 }), to.label] });
  return fromDesign(h('nav', { class: 'ch-pager', 'aria-label': '分页' },
    input.info === undefined ? null : h('span', { class: 'ch-pager-info' }, asChild(input.info)),
    input.previous === undefined && input.next === undefined ? null : h('div', { class: 'ch-pager-pages' },
      input.previous === undefined ? null : step(input.previous, ChevronLeft, false),
      input.next === undefined ? null : step(input.next, ChevronRight, true))));
}

/** The step to the next page of a list read by cursor (the library's pager), with what this page shows when given. */
export function nextPage(
  path: string,
  params: Record<string, string | number | null | undefined> = {},
  label = '下一页',
  info?: unknown,
): Html {
  return pager({ info, next: { href: href(path, params), label } });
}

/** The row of a list's filters (the library's toolbar) for a page that has nothing else in that row. */
export function toolbar(...parts: unknown[]): Html {
  return html`<div class="${toolbarClass()}"><div class="${TOOLBAR_PARTS.row}">${parts}</div></div>`;
}

/**
 * The filters of a list a person fills in (the library's toolbar filters, a GET form that needs no script): each filter
 * with its name beside it (filterField()), then the button that applies them. After the row's other parts it takes the
 * row's end. data-filters: the console's script reads the result into the page in place.
 */
export function filterForm(action: string, fields: unknown, submit = '筛选', label?: string): Html {
  return fromDesign(toolbarFilters({ action, label, attrs: { 'data-filters': true }, children: [asChild(fields), asChild(submitButton(submit, { secondary: true }))] }));
}

/** One filter with its visible name beside it (the library's toolbar field); grow: it takes the room left in the row. */
export function filterField(label: unknown, control: Html, options: { grow?: boolean } = {}): Html {
  return fromDesign(toolbarField({ label: asChild(label), control: asChild(control), grow: options.grow }));
}

export interface SegmentItem {
  href: string;
  label: unknown;
  /** A number is formatted; text ("1 项，共 3 条") is written as it is. */
  count?: number | string;
  current?: boolean;
}

/** The tabs or the periods of a page, each a link to its own address: the design library's page tab strip. */
export function segments(ariaLabel: string, items: readonly SegmentItem[], dataName?: string): Html {
  return fromDesign(pageTabs({
    label: ariaLabel,
    attrs: dataName ? { [dataName]: true } : undefined,
    items: items.map((item) => ({ href: item.href, label: asChild(item.label), count: typeof item.count === 'number' ? count(item.count) : item.count, current: item.current })),
  }));
}

export function submitButton(
  label: unknown,
  options: {
    primary?: boolean;
    danger?: boolean;
    secondary?: boolean;
    disabled?: boolean;
    type?: 'submit' | 'button';
    name?: string;
    value?: string;
    title?: string;
    formaction?: string;
    formnovalidate?: boolean;
    /** The small button (30px), for a bar of actions. */
    small?: boolean;
  } = {},
): Html {
  const variant = options.danger ? 'danger' : options.secondary || options.primary === false ? 'secondary' : 'primary';
  return fromDesign(designButton({
    type: options.type ?? 'submit',
    variant,
    size: options.small ? 'sm' : undefined,
    name: options.name || undefined,
    value: options.value,
    title: options.title || undefined,
    formaction: options.formaction || undefined,
    formnovalidate: options.formnovalidate,
    disabled: options.disabled,
    children: asChild(label),
  }));
}

/**
 * The bar of a list's checked rows (the library's bulk bar, in its form without script): what is checked, then the
 * actions at its end. It stands above the list in the form that holds the list's checkboxes and shows only while one of
 * them is checked.
 */
export function checkedBar(count: unknown, actions: unknown): Html {
  return fromDesign(bulkBar({ auto: true, count: asChild(count), actions: asChild(actions) }));
}

/** What could not be done, in one line (the library's error state, inline): the icon (circle-alert), then the fact. */
export function errorLine(message: unknown): Html {
  return fromDesign(h('div', { class: errorClass({ inline: true }) },
    designIcon(CircleAlert.inner, { size: 16, className: ERROR_PARTS.icon }),
    h('div', { class: ERROR_PARTS.body }, h('p', { class: ERROR_PARTS.title }, asChild(message)))));
}

/**
 * A line in the page that says what state something is in (the library's banner). It carries no tone: the console's notes
 * never had one, and the words say what they are. role: only for a line that comes after the page has loaded.
 */
export function notice(body: unknown, options: { role?: 'status'; attrs?: Readonly<Record<string, string | true>> } = {}): Html {
  return fromDesign(designBanner({ text: asChild(body), role: options.role, attrs: options.attrs }));
}

/** Nothing to show in a part of a page (the library's empty state, compact): the one fact. card: inside a card (box()). */
export function emptyLine(title: unknown, options: { card?: boolean } = {}): Html {
  return fromDesign(emptyState({ title: asChild(title), compact: true, card: options.card }));
}

export interface SelectOption {
  value: string;
  label: unknown;
  selected?: boolean;
  evidence?: boolean;
}

/**
 * A native select in the text field's select box (the library's selectBox(): the box, the select, and the chevron that
 * lets clicks through to it). The library's own select draws its arrow with an image the console's content security
 * policy refuses. The class marks the box for field(), which holds it as it is instead of boxing it a second time.
 */
export class SelectBox extends Html {}
export function selectBox(select: Html): SelectBox {
  return new SelectBox(fromDesign(designSelectBox({ select: asChild(select) })).text);
}

export function selectControl(
  name: string,
  options: readonly SelectOption[],
  blank?: SelectOption,
  attrs?: { required?: boolean; disabled?: boolean },
): SelectBox {
  const list = blank === undefined ? options : [blank, ...options];
  return selectBox(html`<select name="${name}"${attrs?.required ? html` required` : ''}${attrs?.disabled ? html` disabled` : ''}>${list.map((option) => html`<option value="${option.value}"${option.selected ? html` selected` : ''}${option.evidence ? html` data-evidence` : ''}>${option.label}</option>`)}</select>`);
}

/**
 * The fields of a form (the library's form grid): two to a row where two columns of 240px fit, one to a row otherwise.
 * single: one to a row whatever the width (an editor read from top to bottom, a dialog). attrs: the page's own.
 */
export function fieldGrid(fields: unknown, options: { single?: boolean; attrs?: Readonly<Record<string, string | true>> } = {}): Html {
  return fromDesign(formGrid({ children: asChild(fields), single: options.single, attrs: options.attrs }));
}

/** A field, or anything else, across the whole row of the form grid (the library's formWide()). */
export const wideField = (child: unknown): Html => fromDesign(formWide(asChild(child)));

/**
 * A part of a form most people skip, folded away (the library's form fold): the arrow and the title, its fields under it
 * once open, without script. open: from the start, when a field in it holds a value.
 */
export function fieldFold(title: string, fields: unknown, options: { open?: boolean; attrs?: Readonly<Record<string, string | true>> } = {}): Html {
  return fromDesign(formFold({ title, open: options.open, attrs: options.attrs, children: asChild(fields) }));
}

/**
 * A checkbox row (the library's checkbox): the box with the marks drawn over it, then the words; the whole row is the
 * label. wide: the row spans the form grid's two columns. A hint under the words says what goes with it.
 */
export function checkbox(input: { name: string; value: string; label: unknown; hint?: unknown; checked?: boolean; required?: boolean; form?: string; wide?: boolean }): Html {
  const row = h('label', { class: checkClass() },
    h('span', { class: CHECK_PARTS.box },
      h('input', { type: 'checkbox', name: input.name, value: input.value, checked: input.checked || undefined, required: input.required || undefined, form: input.form }),
      h('svg', { viewBox: CHECK_MARKS.viewBox, 'aria-hidden': 'true' }, h('path', { class: CHECK_PARTS.tick, d: CHECK_MARKS.tick }), h('path', { class: CHECK_PARTS.dash, d: CHECK_MARKS.dash }))),
    h('span', { class: CHECK_PARTS.text }, asChild(input.label), input.hint === undefined ? null : h('span', { class: CHECK_PARTS.hint }, asChild(input.hint))));
  return fromDesign(input.wide ? formWide(row) : row);
}

/** A radio row (the library's radio): the circle, then the words; the whole row is the label. */
export function radio(input: { name: string; value?: string; label: unknown; checked?: boolean }): Html {
  return fromDesign(h('label', { class: radioClass() },
    h('input', { type: 'radio', name: input.name, value: input.value, checked: input.checked || undefined }),
    h('span', { class: RADIO_PARTS.text }, asChild(input.label))));
}

export function figure(
  label: unknown,
  value: unknown,
  options: { unit?: unknown; note?: unknown; lead?: unknown; hint?: string; tip?: (label: unknown, description: string) => Html } = {},
): Html {
  const named = options.hint && options.tip ? options.tip(label, options.hint) : label;
  const shown = typeof value === 'number' ? count(value) : value;
  // A lead (a state's dot) goes before the name, which the library then lines up with it.
  return fromDesign(designStat({ lead: options.lead === undefined ? undefined : asChild(options.lead), label: asChild(named), value: asChild(shown), unit: options.unit ? asChild(options.unit) : undefined, note: options.note ? asChild(options.note) : undefined }));
}

export function actionHref(path: string, params: Record<string, string | number | null | undefined> = {}): string {
  return href(path, params);
}
