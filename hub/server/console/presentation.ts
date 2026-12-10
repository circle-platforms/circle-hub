import {personalOriginCleared,clearedPersonalFolder} from './personal-origin.ts';
// Shared component compositions for knowledge and workflow pages. No business decisions or writes.
import { html, link, code, page, pageLayout, nameTables, section as titledSection, Html, asChild, fromDesign, type PageChrome } from './html.ts';
import { badge as designBadge } from 'circle-design/components/badge';
import { linkButton } from 'circle-design/components/button';
import { fragmentDialog, dialogLink } from 'circle-design/components/dialog';
import { descriptionList } from 'circle-design/components/description-list';
import { field as designField } from 'circle-design/components/text-field';
import { tip } from 'circle-design/components/tooltip';
import { section as designSection } from 'circle-design/components/section';
import type { CardHead, CommandDialog, Tone } from './ui.ts';
import type { PageContext } from './context.ts';
import { parseReference } from '../../refs/api.ts';
import {uiLabelOf} from '../../../contracts/generated/vocabulary.ts';
import { figure } from './components.ts';
import { knowledgeSourcePath, knowledgeSpacePath } from './routes.ts';

/** Original names, quotations and returned diagnostics are data, not editable interface copy. */
export const evidence=(value:unknown)=>html`<span data-evidence>${value}</span>`;

/** The visible label remains the accessible name; the explanation is a focusable description, never raw HTML. */
export function tooltip(label:unknown,description:string):Html{
 return fromDesign(tip({ start: true, label: asChild(label), text: description }));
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
  return fromDesign(designField({ title: hint, label: asChild(hint ? tooltip(label, hint) : label), control: asChild(control), error: asChild(error) }));
}

export function commandLink(dialog:CommandDialog,label:unknown='查看命令…',cls='ch-btn ch-btn--secondary'):Html{
  return fromDesign(dialogLink({ target: dialog.id, className: cls, children: asChild(label) }));
}
export function commandModal(dialog:CommandDialog):Html{
  const body = dialog.choices !== undefined && dialog.choices.length > 0
    ? html`<p>${dialog.text}</p><fieldset data-command-choices><legend>持有的键</legend>${dialog.choices.map((choice, index) => html`<label class="ch-field"><span class="ch-field-label"><input type="radio" name="${dialog.id}-key"${index === 0 ? html` checked` : ''}> ${choice.label}</span><pre class="ch-quote"><code>${choice.command}</code></pre></label>`)}</fieldset>`
    : html`<p>${dialog.text}</p><pre class="ch-quote"><code>${dialog.command}</code></pre>`;
  return fromDesign(fragmentDialog({ id: dialog.id, label: dialog.title, level: 3, title: asChild(tooltip(dialog.title,'请在运行 Hub 的服务器上执行下面的命令。')), body: asChild(body), close: '关闭' }));
}

/** Resolve only through the existing read boundary; missing and forbidden names remain indistinguishable. */
export async function sourceBlock(ctx: PageContext, reference: string, quotation?: string, capture?:string,location?:{root:string;path:string;entry:string;ground:number}): Promise<Html> {
  let title = '来源', action: Html | undefined,state:Html|undefined;
  try {
    const ref = parseReference(reference);
    if (ref.scheme === 'tree' && await personalOriginCleared(ctx, ref.root)) {
      return html`<div class="ch-source"><div class="ch-source-head"><span>${clearedPersonalFolder()}</span></div>${quotation ? html`<p class="ch-quote" data-evidence>${quotation}</p>` : ''}</div>`;
    }
    if (ref.scheme === 'src') {
      const source = await ctx.deps.knowledge.spaces?.source(ctx.principal, ref.sha256,undefined,'model',capture);
      if (source) {
        title = source.artifact.body.name || '原文';
        const view=location?await ctx.deps.knowledge.spaces!.original(ctx.principal,{sha256:ref.sha256,artifact:source.artifact.digest,...location}):null;
        if(view?.status==='resolved'&&view.selected)title+=' · '+(view.parsed?'片段内第':'第')+' '+view.selected.line+' 行';
        if(view?.status&&view.status!=='resolved')state=badge(uiLabelOf('source_location_status',view.status),view.status==='ambiguous'?'incomplete':'plain');
        const params=new URLSearchParams(Object.entries({sha256:ref.sha256,artifact:source.artifact.digest,...location}).map(([key,value])=>[key,String(value)]));
        // Several sources on a page carry this link: to a screen reader each says which original it opens.
        action = link(knowledgeSourcePath()+'?'+params+(view?.status==='resolved'?'#quoted-text':''),html`${view?.status==='ambiguous'?'选择位置':'打开原文'}<span class="ch-visually-hidden">：${title}</span>`);
      }
    } else if (ref.scheme === 'tree' && ref.entry) {
      const entry = await ctx.deps.knowledge.spaces?.entry(ctx.principal, ref.root, ref.path, ref.entry);
      if (entry) { title = entry.body.content.statement; action = link(knowledgeSpacePath(), html`查看条目<span class="ch-visually-hidden">：${title}</span>`, { space: entry.body.space, root: ref.root, path: ref.path, entry: ref.entry }); }
    }
  } catch { /* Reference diagnostics remain behind the explicit technical disclosure. */ }
  return html`<div class="ch-source"><div class="ch-source-head"><span data-evidence>${title}</span>${state??''}${action ?? html`<span class="ch-meta">无法打开</span>`}</div>${quotation ? html`<p class="ch-quote" data-evidence>${quotation}</p>` : ''}${technical(code(reference), '查看引用')}</div>`;
}

/** Native fragment dialogs preserve the existing confirmation form without running a write on open. */
export function dialog(id:string,title:string,body:Html,actions:Html=html``,form?:{action:string;multipart?:boolean}):Html{
 return fromDesign(fragmentDialog({ id, label: title, title, body: asChild(body), actions: asChild(actions), close: '关闭', form }));
}
export function actionLink(url:string,label:unknown,kind:'ghost'|'danger'|'secondary'|'primary'='secondary',options:{download?:boolean}={}):Html{
 return fromDesign(linkButton({ href: url, variant: kind, download: options.download, children: asChild(label) }));
}
