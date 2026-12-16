import {codeBlock as designCodeBlock} from 'circle-design/components/code-block';
import {personalOriginCleared,clearedPersonalFolder} from './personal-origin.ts';
// Shared component compositions for knowledge and workflow pages. No business decisions or writes.
import { html, href, page, pageLayout, nameTables, section as titledSection, Html, asChild, fromDesign, tipId, type PageChrome } from './html.ts';
import { badge as designBadge } from 'circle-design/components/badge';
import { accordion } from 'circle-design/components/accordion';
import { linkButton, btnClass } from 'circle-design/components/button';
import { fragmentDialog, dialogLink } from 'circle-design/components/dialog';
import { confirmDialog } from 'circle-design/components/confirm-dialog';
import { radioGroupClass } from 'circle-design/components/radio';
import { source as designSource, sources as designSources } from 'circle-design/components/source-block';
import { feed as designFeed } from 'circle-design/components/activity-feed';
import { descriptionList } from 'circle-design/components/description-list';
import { field as designField } from 'circle-design/components/text-field';
import { h, icon as designIcon } from 'circle-design/markup';
import { ChevronRight } from 'circle-design/icons';
import { techClass, TECH_PARTS } from 'circle-design/components/tech-details';
import { secretField, secretOnce } from 'circle-design/components/secret-field';
import { tip } from 'circle-design/components/tooltip';
import { versionHistory, versionCompare as designVersionCompare } from 'circle-design/components/version-history';
import { section as designSection } from 'circle-design/components/section';
import type { CardHead, CommandDialog, Tone } from './ui.ts';
import type { PageContext } from './context.ts';
import { parseReference } from '../../refs/api.ts';
import {uiLabelOf} from '../../../contracts/generated/vocabulary.ts';
import { csrfField, fieldGrid, figure, radio, SelectBox, stayField, submitButton } from './components.ts';
import { knowledgeSourcePath, knowledgeSpacePath } from './routes.ts';

/** Original names, quotations and returned diagnostics are data, not editable interface copy. */
export const evidence=(value:unknown)=>html`<span data-evidence>${value}</span>`;

/** The visible label remains the accessible name; the explanation is a focusable description, never raw HTML. */
export function tooltip(label:unknown,description:string):Html{
 return fromDesign(tip({ start: true, id: tipId(description), label: asChild(label), text: description }));
}

/**
 * A titled part of a page (the library's section): the title with its count, a line of text under it when the meta is not a
 * count, the tail as its actions, then the body. In the detail pane or a dialog the head asks for the label instead.
 */
export function panel(head: CardHead | null, body: unknown, view = ''): Html {
  const counted=typeof head?.meta==='number'||typeof head?.meta==='string'&&/^[\d,]+(?:\s*[个项条人])?$/.test(head.meta);
  return fromDesign(designSection({
    head: head ? { title: asChild(html`${head.lead ?? ''}${head.hint?tooltip(head.title,head.hint):head.title}`), count: counted ? asChild(head.meta) : undefined, actions: head.tail === undefined ? undefined : asChild(head.tail), label: head.label } : undefined,
    text: head?.meta === undefined || counted ? undefined : asChild(head.meta),
    attrs: view ? { 'data-view': view } : undefined,
    children: asChild(typeof head?.title === 'string' ? nameTables(body, head.title) : body),
  }));
}

export function facts(pairs: readonly (readonly [unknown, unknown])[], options?: { wide?: boolean }): Html {
  return fromDesign(descriptionList({ wide: options?.wide, pairs: pairs.map(([key, value]) => [asChild(key), asChild(value)] as const) }));
}

export function badge(text: unknown, tone: Tone | 'plain' | null = null): Html {
  const kind = tone === 'pass' ? 'pass' : tone === 'fail' ? 'fail' : tone === 'incomplete' ? 'warn' : tone === 'judgment' ? 'info' : 'pending';
  return fromDesign(designBadge({ tone: kind, children: asChild(text) }));
}

/**
 * What only troubleshooting needs, folded away (the library's technical details): the summary says what it opens after
 * its chevron, the content is the body. data-technical marks it for the wording checks, which leave such content alone.
 */
export function technical(body: unknown, label = '查看技术信息', open = false): Html {
  return fromDesign(h('details', { class: techClass(), 'data-technical': true, open: open || undefined },
    h('summary', null, designIcon(ChevronRight.inner, { size: 12, className: TECH_PARTS.chev }), asChild(label)),
    h('div', { class: TECH_PARTS.body }, asChild(body))));
}

/** One raw value as the technical details show it: a block of text as it is. */
export const techText = (value: unknown): Html => fromDesign(h('pre', { class: TECH_PARTS.pre }, asChild(value)));

/** A technical value behind a disclosure that says what it opens (wording table, W25): never the bare word 查看. */
export const technicalCode=(value:unknown)=>technical(techText(value),'查看编号');

/** The numbers of a row, behind one disclosure: nobody reads them, whoever traces something copies them. */
export const numbers = (rows: readonly (readonly [string, string | null | undefined])[]): Html => technical(techText(rows.filter(([, value]) => value).map(([label, value]) => `${label} ${value}`).join('\n')), '查看编号');

/**
 * Versions from the newest down (the library's version history, without pick boxes): each a dot on the rail, what the
 * version is (a link to it, with its state when given) and who recorded it. The newest of the first page is the current
 * one. older: the link to the earlier versions; compare: what compares two versions (versionCompare()), under the list.
 */
export function versionList(label: string, items: readonly { href: string; what: unknown; state?: unknown; who: unknown }[], options: { current?: boolean; older?: { href: string; label: string }; compare?: Html } = {}): Html {
  return fromDesign(versionHistory({
    label,
    items: items.map((item, index) => ({ href: item.href, what: asChild(item.what), state: item.state === undefined ? undefined : asChild(item.state), who: asChild(item.who), current: options.current && index === 0 })),
    older: options.older,
    compare: options.compare === undefined ? undefined : asChild(options.compare),
  }));
}

/**
 * Comparing two versions without script (the library's version compare): a GET form with the address's own fields, from
 * and to as two selects named by the words beside them, and the button that compares them; the comparison is the page
 * the form goes to.
 */
export function versionCompare(input: { action: string; hidden: Readonly<Record<string, string>>; from: { label: string; name: string; options: readonly { value: string; label: string; selected?: boolean }[] }; to: { label: string; name: string; options: readonly { value: string; label: string; selected?: boolean }[] }; submit: string }): Html {
  return fromDesign(designVersionCompare(input));
}

/**
 * A part most readers do not need every time, folded away (the library's accordion(), one item): the title with its
 * arrow, the content under it. compact: the detail pane's or a table cell's size. summaryTitle: a hint on the title.
 */
export function fold(title: unknown, body: unknown, options: { open?: boolean; id?: string; attrs?: Readonly<Record<string, string | true>>; summaryTitle?: string; compact?: boolean } = {}): Html {
  return fromDesign(accordion({ title: asChild(title), children: asChild(body), sm: options.compact, open: options.open, id: options.id, attrs: options.attrs, summaryTitle: options.summaryTitle }));
}
export const section = titledSection;
export function areaPage(chrome:PageChrome,content:unknown,inspector?:Html):Html{
  const layout=content instanceof Html?content.layout:{};
  return page(chrome,pageLayout(html`<div class="hub-stack" data-area-content>${content}</div>`,{...layout,...(inspector?{inspector}:{})}));
}

export function stat(label: unknown, value: number | string): Html {
  return figure(label, value);
}

export function field(label: string, control: Html, hint?: string, error?: Html): Html {
  const name = asChild(hint ? tooltip(label, hint) : label);
  // A select already stands in its own box (selectBox): the field holds that box instead of wrapping it in a second one.
  // The library sees a box by its class, which the console's markup no longer shows it, so the field is told.
  return fromDesign(designField({ title: hint, label: name, control: asChild(control), error: asChild(error), boxed: control instanceof SelectBox }));
}

export function commandLink(dialog:CommandDialog,label:unknown='查看命令…',cls=btnClass({ variant: 'secondary' })):Html{
  return fromDesign(dialogLink({ target: dialog.id, className: cls, children: asChild(label) }));
}
export function commandModal(dialog:CommandDialog):Html{
  const body = dialog.choices !== undefined && dialog.choices.length > 0
    ? html`<p>${dialog.text}</p><fieldset class="${radioGroupClass()}" data-command-choices><legend>持有的键</legend>${dialog.choices.map((choice, index) => html`<div class="hub-stack">${radio({ name: `${dialog.id}-key`, label: choice.label, checked: index === 0 })}${commandBlock(choice.command, { selectAll: true })}</div>`)}</fieldset>`
    : html`<p>${dialog.text}</p>${commandBlock(dialog.command, { selectAll: true })}`;
  return fromDesign(fragmentDialog({ id: dialog.id, level: 3, title: asChild(tooltip(dialog.title,'请在运行 Hub 的服务器上执行下面的命令。')), body: asChild(body), close: '关闭' }));
}

/**
 * One source (the library's source block). Resolve only through the existing read boundary; missing and forbidden names
 * remain indistinguishable. The source's name and the quotation are data, not interface copy (data-evidence).
 */
export async function sourceBlock(ctx: PageContext, reference: string, quotation?: string, capture?:string,location?:{root:string;path:string;entry:string;ground:number}): Promise<Html> {
  let name = '来源', at: string | undefined, open: { href: string; label: string } | undefined, state: Html | undefined;
  const quote = quotation ? asChild(evidence(quotation)) : undefined;
  try {
    const ref = parseReference(reference);
    if (ref.scheme === 'tree' && await personalOriginCleared(ctx, ref.root)) return fromDesign(designSource({ wrap: true, file: asChild(clearedPersonalFolder()), quote }));
    if (ref.scheme === 'src') {
      const source = await ctx.deps.knowledge.spaces?.source(ctx.principal, ref.sha256,undefined,'model',capture);
      if (source) {
        name = source.artifact.body.name || '原文';
        const view=location?await ctx.deps.knowledge.spaces!.original(ctx.principal,{sha256:ref.sha256,artifact:source.artifact.digest,...location}):null;
        if(view?.status==='resolved'&&view.selected)at=(view.parsed?'片段内第':'第')+' '+view.selected.line+' 行';
        if(view?.status&&view.status!=='resolved')state=badge(uiLabelOf('source_location_status',view.status),view.status==='ambiguous'?'incomplete':'plain');
        const params=new URLSearchParams(Object.entries({sha256:ref.sha256,artifact:source.artifact.digest,...location}).map(([key,value])=>[key,String(value)]));
        open = { href: knowledgeSourcePath()+'?'+params+(view?.status==='resolved'?'#quoted-text':''), label: view?.status==='ambiguous'?'选择位置':'打开原文' };
      }
    } else if (ref.scheme === 'tree' && ref.entry) {
      const entry = await ctx.deps.knowledge.spaces?.entry(ctx.principal, ref.root, ref.path, ref.entry);
      if (entry) { name = entry.body.content.statement; open = { href: href(knowledgeSpacePath(), { space: entry.body.space, root: ref.root, path: ref.path, entry: ref.entry }), label: '查看条目' }; }
    }
  } catch { /* Reference diagnostics remain behind the explicit technical disclosure. */ }
  // Several sources on a page carry the same link: to a screen reader each says which source it opens.
  return fromDesign(designSource({ wrap: true, file: asChild(evidence(name)), at, state: state === undefined ? undefined : asChild(state), open: open && { ...open, name: at === undefined ? name : `${name} · ${at}` }, unavailable: open ? undefined : '无法打开', quote, more: asChild(technical(techText(reference), '查看引用')) }));
}

/** Where the reader may open a bound original; null where he may not, or where there is none to open. */
export async function originalHref(ctx: PageContext, reference: string, capture?: string): Promise<string | null> {
  try {
    const ref = parseReference(reference);
    const source = ref.scheme === 'src' ? await ctx.deps.knowledge.spaces?.source(ctx.principal, ref.sha256, undefined, 'model', capture) : null;
    return source && ref.scheme === 'src' ? `${knowledgeSourcePath()}?${new URLSearchParams({ sha256: ref.sha256, artifact: source.artifact.digest })}` : null;
  } catch { return null; }
}

/** The sources of one thing (the library's source list), one column. */
export const sourceList = (items: readonly Html[]): Html => fromDesign(designSources({ items: items.map(asChild) }));

/** Who did what and when (the library's activity record), in the detail pane's compact size; the time ends the line. */
export function recordFeed(items: readonly { text: unknown; detail?: unknown; time?: unknown }[], attrs?: Readonly<Record<string, string>>): Html {
  return fromDesign(designFeed({ compact: true, attrs, items: items.map((item) => ({ text: asChild(item.text), detail: item.detail === undefined ? undefined : asChild(item.detail), time: item.time === undefined ? undefined : asChild(item.time) })) }));
}

/** Native fragment dialogs preserve the existing confirmation form without running a write on open. */
export function dialog(id:string,title:string,body:Html,actions:Html=html``,form?:{action:string;multipart?:boolean}):Html{
 return fromDesign(fragmentDialog({ id, title, body: asChild(body), actions: asChild(actions), close: '关闭', form }));
}

/** A form in a dialog that a button opens (actionLink('#id')), so that no page carries a form nobody asked for. text: what it does, where the title does not say it. */
export function formDialog(id: string, title: string, form: { action: string; csrf: string; fields: unknown; submit: string; text?: unknown; danger?: boolean; multipart?: boolean; personalEpoch?: string; disabled?: boolean; stay?: string }): Html {
  return dialog(id, title, html`${form.text === undefined ? '' : html`<p>${form.text}</p>`}${csrfField(form.csrf)}${form.personalEpoch === undefined ? '' : html`<input type="hidden" name="personal_epoch" value="${form.personalEpoch}">`}${stayField(form.stay)}${fieldGrid(form.fields, { single: true })}`,
    submitButton(form.submit, { danger: form.danger, disabled: form.disabled }), { action: form.action, multipart: form.multipart });
}

/**
 * A confirmation before an action that affects others or cannot be undone, opened by its fragment without script (the
 * library's confirmation): the tone's icon beside the title, then what will happen (it describes the card), the rest of
 * the body (facts, a box that must be checked, the checks), and the foot with 关闭 and the action itself. tone: danger for
 * what cannot be undone or affects others, share for making something readable by everyone, none for the rest. size: sm
 * (420) by default, md (560) for one that holds its checks.
 */
export function confirmation(id:string,title:string,text:Html,actions:Html,options:{body?:Html;tone?:'danger'|'share';size?:'sm'|'md'}={}):Html{
 return fromDesign(confirmDialog({ id, title, text: asChild(text), body: options.body === undefined ? undefined : asChild(options.body), actions: asChild(actions), close: '关闭', tone: options.tone, size: options.size }));
}
/** small: the 30 px button of a row in a table. */
export function actionLink(url:string,label:unknown,kind:'ghost'|'danger'|'secondary'|'primary'='secondary',options:{download?:boolean;small?:boolean}={}):Html{
 return fromDesign(linkButton({ href: url, variant: kind, size: options.small ? 'sm' : undefined, download: options.download, children: asChild(label) }));
}

/**
 * A newly issued access token, on the one page that ever shows it (the library's secret field): what to do with it, then
 * the value, masked; the console's script shows it for a while and copies it. Without a script it stands as plain text.
 */
export function issuedToken(id: string, token: string, once: string): Html {
  return html`${fromDesign(secretOnce(once))}${fromDesign(secretField({ id, label: '访问令牌', value: token, show: '显示令牌', copy: '复制令牌', unscripted: asChild(commandBlock(token)) }))}`;
}

/** Text a person copies as it is (a command, a configuration entry), as the design library writes a code block; a long line
 * wraps, so the whole command is read before it is run. selectAll: a command in a dialog, which one click selects whole. */
export function commandBlock(code:string,options:{selectAll?:boolean}={}):Html{return fromDesign(designCodeBlock({code,wrap:true,selectAll:options.selectAll}));}
