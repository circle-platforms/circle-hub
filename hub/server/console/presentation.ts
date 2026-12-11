import {codeBlock as designCodeBlock} from 'circle-design/components/code-block';
import {personalOriginCleared,clearedPersonalFolder} from './personal-origin.ts';
// Shared component compositions for knowledge and workflow pages. No business decisions or writes.
import { html, href, link, code, page, pageLayout, nameTables, section as titledSection, Html, asChild, fromDesign, tipId, type PageChrome } from './html.ts';
import { badge as designBadge } from 'circle-design/components/badge';
import { linkButton } from 'circle-design/components/button';
import { fragmentDialog, dialogLink } from 'circle-design/components/dialog';
import { radioGroupClass } from 'circle-design/components/radio';
import { source as designSource, sources as designSources } from 'circle-design/components/source-block';
import { feed as designFeed } from 'circle-design/components/activity-feed';
import { descriptionList } from 'circle-design/components/description-list';
import { field as designField, FIELD_PARTS } from 'circle-design/components/text-field';
import { h } from 'circle-design/markup';
import { tip } from 'circle-design/components/tooltip';
import { section as designSection } from 'circle-design/components/section';
import type { CardHead, CommandDialog, Tone } from './ui.ts';
import type { PageContext } from './context.ts';
import { parseReference } from '../../refs/api.ts';
import {uiLabelOf} from '../../../contracts/generated/vocabulary.ts';
import { figure, radio, SelectBox } from './components.ts';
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

export function technical(body: unknown, label = '查看技术信息'): Html {
  return html`<details class="hub-stack" data-technical><summary>${label}</summary>${body}</details>`;
}

/** A technical value behind a disclosure that says what it opens (wording table, W25): never the bare word 查看. */
export const technicalCode=(value:unknown)=>technical(code(value),'查看编号');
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
  if (control instanceof SelectBox) return fromDesign(h('label', { class: FIELD_PARTS.field, title: hint || undefined }, h('span', { class: FIELD_PARTS.label }, name), asChild(control), asChild(error)));
  return fromDesign(designField({ title: hint, label: name, control: asChild(control), error: asChild(error) }));
}

export function commandLink(dialog:CommandDialog,label:unknown='查看命令…',cls='ch-btn ch-btn--secondary'):Html{
  return fromDesign(dialogLink({ target: dialog.id, className: cls, children: asChild(label) }));
}
export function commandModal(dialog:CommandDialog):Html{
  const body = dialog.choices !== undefined && dialog.choices.length > 0
    ? html`<p>${dialog.text}</p><fieldset class="${radioGroupClass()}" data-command-choices><legend>持有的键</legend>${dialog.choices.map((choice, index) => html`<div class="hub-stack">${radio({ name: `${dialog.id}-key`, label: choice.label, checked: index === 0 })}${commandBlock(choice.command)}</div>`)}</fieldset>`
    : html`<p>${dialog.text}</p>${commandBlock(dialog.command)}`;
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
  return fromDesign(designSource({ wrap: true, file: asChild(evidence(name)), at, state: state === undefined ? undefined : asChild(state), open: open && { ...open, name: at === undefined ? name : `${name} · ${at}` }, unavailable: open ? undefined : '无法打开', quote, more: asChild(technical(code(reference), '查看引用')) }));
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
export function actionLink(url:string,label:unknown,kind:'ghost'|'danger'|'secondary'|'primary'='secondary',options:{download?:boolean}={}):Html{
 return fromDesign(linkButton({ href: url, variant: kind, download: options.download, children: asChild(label) }));
}

/** Text a person copies as it is (a command, a configuration entry), as the design library writes a code block; a long line
 * wraps, so the whole command is read before it is run. */
export function commandBlock(code:string):Html{return fromDesign(designCodeBlock({code,wrap:true}));}
