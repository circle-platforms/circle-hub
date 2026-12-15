import {packPurpose,packPath,PACK_PLACES,PERSONAL_PUBLISH,type PlaceKind} from './pack-display.ts';
import {memoReadPort} from '../../records/api.ts';
import {currentAudience,spaceLayout,selectedScope,inScope} from './space-layout.ts';
import {personalPackControls} from './personal-packs.ts';
// 任务包 (the design canvas's Workflows board): the packs the reader may use (administrators: every pack, with who may use
// it), and one pack's requirements, checks, versions and permissions. Publishing runs in the console (the publish
// operation); changing who may use or maintain a pack, retiring a version and switching a product pack are commands for the
// administrator's Circle (proposal decision 6 of 2026-10-31).
// Decision 151, step 6: a place is one table, and a pack is a page of its own with its content in tabs. It used to open in a
// pane beside the list, where the requirement table was cut off at the pane's edge.
import { axisUiLabel, uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import { acceptedProducerHead, doneRuleHead } from './pack-display.ts';
import type { LoadedWorkflow, PackListing } from '../../ports.ts';
import {KnowledgeSearchScopeSchema,type KnowledgeSearchScope} from '../../../contracts/generated/vocabulary.ts';
import {timestamp} from './knowledge-display.ts';
import {badge as chip,facts as kv,commandModal,tooltip} from './presentation.ts';
import { compareVersions } from '../../runs/api.ts';
import { commands } from './commands.ts';
import { code, html, href, link, liveModule, page, pageLayout, table, type Html } from './html.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import { box, button, card, type CommandDialog, type Tone } from './ui.ts';
import { registeredActionForm } from './command-form.ts';
import { isBundledSkillId } from '../bundled-skills.ts';
import { confirmation, dialog } from './presentation.ts';
import { field } from './presentation.ts';
import { notice, selectControl, postForm, segments, submitButton } from './components.ts';
import { connectionsPath, knowledgePath, knowledgeProductsPath, operationsPackPath } from './routes.ts';
import { BASE } from 'circle-design/base';
import { btnClass } from 'circle-design/components/button';
import { toolbarClass, TOOLBAR_PARTS } from 'circle-design/components/toolbar';

export function stateOf(pack: PackListing): { text: string; tone: Tone | 'plain' } {
  if (pack.withdrawn) return { text: uiLabelOf('pack_status', 'retired'), tone: 'unchecked' };
  if (pack.kind === 'product') return pack.active ? { text: uiLabelOf('pack_status', 'enabled'), tone: 'pass' } : { text: uiLabelOf('pack_status', 'inactive'), tone: 'plain' };
  return { text: uiLabelOf('pack_status', 'published'), tone: 'pass' };
}

export const packIdentity=(pack:PackListing)=>pack.space&&pack.space!=='team'?pack.space+'/'+pack.id:pack.id;

/** Every version of each pack id, newest version first. */
export function byId(listings: readonly PackListing[]): Map<string, PackListing[]> {
  const out = new Map<string, PackListing[]>();
  for (const listing of listings) out.set(packIdentity(listing), [...(out.get(packIdentity(listing)) ?? []), listing]);
  for (const versions of out.values()) versions.sort((a, b) => compareVersions(b.version, a.version));
  return out;
}

/** The version a card shows: the newest one still published, else the newest. */
export const shownVersion = (versions: readonly PackListing[]): PackListing => versions.find((v) => !v.withdrawn) ?? versions[0];

/**
 * The title of each team workflow by its id, in the version shown. A warrant names a team workflow by its id alone, so a
 * personal copy under the same id, or a pack of another kind, gives it no name.
 */
export function teamWorkflowTitles(listings: readonly PackListing[]): Map<string, string> {
  return new Map([...byId(listings.filter((pack) => pack.kind === 'workflow' && (!pack.space || pack.space === 'team'))).values()].map(shownVersion).map((pack) => [pack.id, pack.title]));
}

async function assignedNames(ctx: PageContext, pack: PackListing): Promise<string[] | null> {
  if (pack.assigned_to === undefined) return null;
  return Promise.all(pack.assigned_to.map((user) => ctx.userName(user)));
}

async function usageAudience(ctx:PageContext,pack:PackListing):Promise<string>{
  if(pack.space&&pack.space!=='team')return (await currentAudience(ctx,pack.space,'/',false,pack.id)).text;
  if(pack.kind!=='workflow')return uiLabelOf('audience_scope','team');
  if(!ctx.admin){
    const teams=await ctx.deps.records.teams.memberships(ctx.principal);
    return teams.length?teams.map((team)=>`团队 ${team.name}`).join('、'):`已分配给当前账户（${ctx.principal.name}）`;
  }
  const of=await ctx.deps.records.authorizations.teamsOf(ctx.principal,'pack',pack.id);
  if(of.teams.length)return of.teams.map((team)=>`团队 ${team.name}`).join('、');
  const users=(await memoReadPort(ctx.deps.records.principals,['get','list']).list()).filter(user=>!user.disabled);
  const assigned=new Set(pack.assigned_to??await ctx.deps.records.authorizations.usersOf(pack.id));
  const eligible=users.filter(user=>assigned.has(user.id));
  if(!eligible.length)return uiLabelOf('audience_scope','team_unassigned');
  return eligible.map(user=>user.name).join('、');
}

/** The list of one place: workflows, or skills (decision 151). Each place lists only its own kind. */
export async function packsPage(ctx: PageContext, kind: PlaceKind = 'workflow'): Promise<PageResult> {
  const listings=await ctx.deps.packs.list(ctx.principal),scope=selectedScope(ctx),place=PACK_PLACES[kind],noun=uiLabelOf('pack_kind',kind);
  const canPublish=await ctx.deps.records.authorizations.canPublish(ctx.principal.id);
  const body=await spaceLayout(ctx,liveModule('packs',['pack.published'],await packList(ctx,listings,scope,kind)),listings,kind);
  return { status: 200, body: page(ctx.chrome(place.title, {
    active: place.active, hint: packPurpose(kind)+'这里只列出当前账户可用的内容；发布时可传单包或一次带齐依赖的组合包。',
    actions:html`${button(PERSONAL_PUBLISH,`发布我的${noun}`,{icon:'upload'})}${canPublish?button(operationsPackPath(), '发布到团队', {primary:true,icon:'upload',...(kind==='workflow'?{}:{params:{kind}})}):html`<span title="没有发布权。可以先把我的${noun}分享给指定成员使用；发布权由管理员在团队页设置">${submitButton('发布到团队', { secondary: true, disabled: true })}</span>`}`,
  }), body) };
}

export const PACK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * Whether a team skill can be used now. A published skill is usable once one exact version of it is installed on the Hub
 * (installation is Hub-wide), and the skills the Hub brings itself are always there. Nothing for another kind of pack, a
 * personal skill, or a retired version: the registry counts no retired version as installed and none can be installed.
 */
export interface SkillInstallation { state: 'installed' | 'other' | 'none' | 'bundled' | 'unknown' | null; version: string | null; label: { text: string; tone: Tone | 'plain' } | null }

/** The installed version of each team skill by its id, read once for a page; null when the registry cannot be read. */
export async function installedSkillVersions(ctx: PageContext): Promise<Map<string, string> | null> {
  if (ctx.deps.registry === undefined) return null;
  try {
    return new Map((await ctx.deps.registry.installedSkills()).map((entry) => [entry.info.id, entry.info.version]));
  } catch {
    return null;
  }
}

export function skillInstallation(pack: PackListing, installed: ReadonlyMap<string, string> | null): SkillInstallation {
  if (pack.kind !== 'skill' || (pack.space && pack.space !== 'team') || pack.withdrawn) return { state: null, version: null, label: null };
  if (isBundledSkillId(pack.id)) return { state: 'bundled', version: null, label: { text: '随 Hub 提供', tone: 'pass' } };
  if (installed === null) return { state: 'unknown', version: null, label: { text: '安装状态暂不可读', tone: 'unknown' } };
  const version = installed.get(pack.id) ?? null;
  if (version === null) return { state: 'none', version, label: { text: '未安装', tone: 'plain' } };
  return version === pack.version ? { state: 'installed', version, label: { text: '已安装', tone: 'pass' } } : { state: 'other', version, label: { text: '已安装其他版本', tone: 'judgment' } };
}

/** Whose a pack is, as the scope it is listed under: the reader's own, shared with the reader, or the team's. */
const scopeOf=(ctx:PageContext,pack:PackListing):KnowledgeSearchScope=>{
  const values=KnowledgeSearchScopeSchema.enum;
  return !pack.space||pack.space==='team'?values.team:pack.space===ctx.principal.id?values.personal:values.shared;
};

/**
 * One table for the place: the reader's own first, then what is shared with them, then the team's. Under 全部 a column says
 * which of the three a row is; a group with nothing in it takes no room (it used to be a titled empty card above the list).
 */
async function packList(ctx:PageContext,listings:readonly PackListing[],scope:KnowledgeSearchScope,place:PlaceKind):Promise<Html>{
  const groups=byId(listings.filter(pack=>inScope(scope,pack.space??'team',ctx.principal.id)));
  const values=KnowledgeSearchScopeSchema.enum,noun=uiLabelOf('pack_kind',place),every=scope===values.all;
  // A team skill is usable only while installed: its row says that, not merely that it was published.
  const installed=place==='skill'?await installedSkillVersions(ctx):null;
  const rows:unknown[][]=[],hrefs:string[]=[];
  for(const group of [values.personal,values.shared,values.team])for(const versions of groups.values()){
    const pack=shownVersion(versions);
    if(pack.kind!==place||scopeOf(ctx,pack)!==group)continue;
    const state=skillInstallation(pack,installed).label??stateOf(pack),url=href(packPath(pack),{space:pack.space,scope});
    rows.push([html`<a href="${url}">${pack.title}</a>`,...(every?[html`<span data-pack-scope="${group}">${uiLabelOf('knowledge_search_scope',group)}</span>`]:[]),html`<span data-pack-audience>${await usageAudience(ctx,pack)}</span>`,timestamp(pack.published_at),chip(state.text,state.tone)]);
    hrefs.push(url);
  }
  const empty={title:`尚无可用的${noun}`,text:scope===values.personal?`发布我的${noun}后只有本人可用，之后可以分享给成员或发布到团队。`:scope===values.shared?`其他成员分享的${noun}在此列出。`:`发布或获得分配后在此列出。`};
  return html`<section class="hub-stack" id="${place}" aria-label="${noun}" data-area-content>${box(null,table(['名称',...(every?['所属']:[]),'使用范围','发布时间','状态'],rows,empty,'packs',{hrefs},{flush:true}),{flush:true})}</section>`;
}

/** The tabs of one pack's page: a workflow has all four, every other kind the last two (it declares no acceptance). */
const PACK_TABS = ['requirements', 'checks', 'versions', 'technical'] as const;
type PackTab = typeof PACK_TABS[number];
const PACK_TAB_LABEL: Record<PackTab, string> = { requirements: '验收要求', checks: '检查项', versions: '版本记录', technical: '技术信息' };

export async function packPage(ctx: PageContext, id: string): Promise<PageResult> {
  if (!PACK_ID.test(id)) return neutralPage(ctx);
  const space=ctx.url.searchParams.get('space');
  const listings=await ctx.deps.packs.list(ctx.principal);
  const versions = byId(listings).get(space&&space!=='team'?space+'/'+id:id);
  if (versions === undefined) return neutralPage(ctx);
  const pack=shownVersion(versions);
  const state = stateOf(pack), path = packPath(pack);
  const dialogs: CommandDialog[] = [];
  let loaded: LoadedWorkflow | null = null;
  if (pack.kind === 'workflow') {
    try {
      loaded = await ctx.deps.workflows.byDigest(pack.digest,pack.space);
    } catch {
      loaded = null;
    }
  }
  // Every link of the page keeps the space and the list's scope.
  const kept = { space: pack.space, scope: ctx.url.searchParams.get('scope') };
  const tabsOf: readonly PackTab[] = pack.kind === 'workflow' ? PACK_TABS : PACK_TABS.filter((key) => key === 'versions' || key === 'technical');
  const asked = ctx.url.searchParams.get('tab'), tab = tabsOf.find((key) => key === asked) ?? tabsOf[0];
  const counts: Partial<Record<PackTab, number>> = { ...(loaded === null ? {} : { requirements: loaded.requirements.length, checks: loaded.checks.length }), versions: versions.length };
  const kindTitle=uiLabelOf('pack_kind',pack.kind);
  const installed = skillInstallation(pack, pack.kind === 'skill' ? await installedSkillVersions(ctx) : null);
  const tabs = segments(`${kindTitle}内容`, tabsOf.map((key) => ({
    href: href(path, { ...kept, ...(key === tabsOf[0] ? {} : { tab: key }) }),
    label: PACK_TAB_LABEL[key],
    count: counts[key],
    current: key === tab,
  })), 'data-pack-tabs');
  const unreadable = box(null, html`${notice(html`该版本的验收要求与检查项暂不可读；版本记录照常显示。`)}`);
  let content: Html;
  if (tab === 'requirements') {
    content = loaded === null ? unreadable : box(null, table(
      ['要求项', '说明', axisUiLabel('layer'), doneRuleHead(), acceptedProducerHead(), '必需', '检查项'],
      loaded.requirements.map((r) => [html`<b>${r.name}</b>`, r.description, r.layers.map((layer) => uiLabelOf('layer', layer)).join('、'), uiLabelOf('done_rule', r.done_rule), uiLabelOf('accepted_producer', r.accepted_producer), r.required ? '必需' : '可选', r.checks.length === 0 ? '未配置检查' : r.checks.map(id=>loaded?.checks.find(check=>check.id===id)?.title??'检查项').join('、')]),
      '没有要求项', 'pack-requirements', undefined, { fill: true, flush: true, columns: [{ nowrap: true }, { min: 'lg' }, { nowrap: true }, { nowrap: true }, { nowrap: true }, { nowrap: true }, { min: 'sm' }] }), { flush: true });
  } else if (tab === 'checks') {
    content = loaded === null ? unreadable : box(null, table(
      ['检查项', tooltip(axisUiLabel('check_tier'), '阻断项为错误时结果不可用；提示项仅作标记'), axisUiLabel('source_role'), '用于要求项'],
      loaded.checks.map((c) => [html`<b>${c.title ?? '检查项'}</b>`, c.tier === undefined ? '未声明' : chip(uiLabelOf('check_tier', c.tier), c.tier === 'blocking' ? 'fail' : 'plain'), uiLabelOf('source_role', c.judges), loaded?.requirements.filter((r) => r.checks.includes(c.id)).map((r) => r.name).join('、') || '无']),
      '没有检查项', undefined, undefined, { flush: true }), { flush: true });
  } else if (tab === 'versions') {
    // Every listed version with its number: a version is what an administrator installs, assigns or retires.
    const workflow = pack.kind === 'workflow';
    content = box(null, table(
      ['版本', '发布时间', '状态', ...(workflow ? ['样例'] : []), '说明'],
      versions.map((version) => { const versionState = stateOf(version); return [version.version, timestamp(version.published_at), chip(versionState.text, versionState.tone), ...(workflow ? [Object.values(version.samples).reduce((sum,n)=>sum+n,0)] : []), [version === pack ? '当前显示' : '', installed.version === version.version ? '已安装' : ''].filter(Boolean).join(' · ')]; }),
      '没有版本记录', undefined, undefined, { flush: true }), { flush: true });
  } else {
    // The values a person does not read stand on this tab alone: identifiers, digests and check scripts.
    content = box({ title: '技术信息', meta: '供排查和对账使用' }, html`<div class="hub-column" data-technical>${kv([['标识',code(`${pack.id}@${pack.version}`)],['内容哈希',code(pack.digest)]])}
${loaded === null ? '' : html`${table(['要求项', '键'], loaded.requirements.map((r) => [r.name, code(r.key)]), '没有要求项')}
${table(['检查项', '标识', '检查脚本'], loaded.checks.map((c) => [c.title ?? '检查项', code(c.id), c.function ? html`${code(c.function.module)} · ${code(c.function.export ?? 'default')}` : code(c.interpreter ?? '未声明')]), '没有检查项')}`}
${table(['发布时间', '版本', '内容哈希'], [[timestamp(pack.published_at), code(pack.version), code(pack.digest)]], '没有版本记录')}</div>`);
  }
  // What the page opens with: the state, whose it is, who may use it, and the actions on exactly that.
  const personalControls=await personalPackControls(ctx,pack);
  const csrf = ctx.csrf ?? '';
  const accessForms: Html[] = [], confirmations: Html[] = [];
  if (ctx.admin&&!pack.space) {
    if (pack.kind === 'workflow' && !pack.withdrawn) {
      const teamsApi = (ctx.deps.records as { teams?: { list(by: typeof ctx.principal): Promise<Array<{ id: string; name: string; deleted_at: string | null }>> } }).teams;
      const teams = teamsApi === undefined ? [] : (await teamsApi.list(ctx.principal)).filter((row) => row.id !== 'team' && row.deleted_at === null);
      accessForms.push(card({ title: '分配给团队' }, teams.length === 0
        ? html`<p class="${BASE.meta}">尚无团队。</p>`
        : postForm({
          action: '/console/admin/do/pack-assign-team',
          csrf,
          fields: html`<input type="hidden" name="pack" value="${pack.id}">${field('团队', selectControl('team', teams.map((row) => ({ value: row.id, label: row.name })), undefined, { required: true }))}`,
          submit: '分配',
          primary: true,
        })));
    }
    if (installed.state !== null && installed.state !== 'bundled') {
      // The two actions act on this skill only: its id and version are fixed, nothing is typed. Installing is the one primary
      // action while this version is not the installed one; uninstalling asks first and says what it changes.
      const install = installed.state === 'installed' ? '' : postForm({ action: '/console/admin/do/pack-install', csrf, fields: html`<input type="hidden" name="pack" value="${pack.id}@${pack.version}">`, submit: installed.state === 'other' ? '安装这个版本' : '安装', primary: true });
      const uninstallId = 'skill-uninstall';
      const uninstall = installed.state === 'none' ? '' : html`<a class="${btnClass({ variant: 'danger' })}" href="#${uninstallId}">卸载…</a>`;
      accessForms.push(html`<div class="${BASE.actions}" data-skill-install>${install}${uninstall}</div>`);
      if (installed.state !== 'none') confirmations.push(confirmation(uninstallId, `卸载${kindTitle}：${pack.title}`, html`<p>卸载后，客户端不再列出这个技能；已有的任务仍按当时冻结的内容复核。</p><p>卸载只收回安装，已发布的版本保留，可以重新安装。</p>`, postForm({ action: '/console/admin/do/pack-uninstall', csrf, fields: html`<input type="hidden" name="pack" value="${pack.id}">`, submit: '卸载', danger: true }), { tone: 'danger' }));
    }
    if (pack.kind === 'product' && !pack.withdrawn) {
      accessForms.push(card({ title: pack.active ? '停用产品知识来源' : '启用产品知识来源' },
        registeredActionForm(pack.active ? 'pack-deactivate' : 'pack-activate', csrf, pack.active ? '停用' : '启用', { values: { pack: pack.id }, primary: !pack.active })));
    }
    const d = commands.packMaintainer(pack.id); dialogs.push(d); accessForms.push(html`<p class="${BASE.meta}"><a href="#${d.id}">调整维护人…</a></p>`);
  }
  const head = html`<section class="hub-stack" data-pack-head><p class="${BASE.meta}" data-pack-facts>${chip(state.text, state.tone)}${installed.label ? html` ${chip(installed.label.text, installed.label.tone)}` : ''} ${uiLabelOf('knowledge_search_scope', scopeOf(ctx, pack))} · 所有者 ${await ctx.userName(pack.owner)} · 发布于 ${timestamp(pack.published_at)}</p>
<div class="${toolbarClass()}"><div class="${TOOLBAR_PARTS.row}">${personalControls.body.text ? personalControls.body : html`<p>使用范围：${await usageAudience(ctx, pack)}</p>`}</div></div>
${accessForms.length === 0 ? '' : html`<div class="hub-column" data-pack-admin>${accessForms}</div>`}
</section>`;
  // Publishing a new version is the page's primary action except on a skill that waits to be installed: there installing is.
  const actions = html`${personalControls.actions}${ctx.admin&&!pack.space?button(operationsPackPath(),'发布新版本…',{primary:installed.state===null||installed.state==='installed'||installed.state==='bundled',params:{kind:pack.kind}}):''}`;
  const body = html`<div class="hub-column" data-pack-page>${head}${tabs}<div data-pack-tab="${tab}">${content}</div>${dialogs.map(commandModal)}${confirmations}</div>`;
  // Where the kind is listed: a section of the knowledge page, a tab of the connections page, or a place of its own.
  const home = pack.kind === 'product' ? {active:'knowledge' as const,title:'知识库',path:knowledgePath(),list:knowledgeProductsPath()}
    : pack.kind === 'system' ? {active:'connections' as const,title:'连接',path:connectionsPath(),list:connectionsPath()+'?tab=packs'}
    : {...PACK_PLACES[pack.kind],list:PACK_PLACES[pack.kind].path};
  // A place that lists one kind is not followed by that kind's name again.
  // The page itself, the pack's title, is the last place of the trail: page() adds it.
  const breadcrumb = [{href:href(home.path),label:home.title},...(home.title===kindTitle||pack.kind==='skill'?[]:[{href:href(home.list),label:kindTitle}])];
  const layout=pageLayout(body,{inspector:null});
  return { status: 200, body: page(ctx.chrome(pack.title, { active: home.active, crumbs:breadcrumb, ...(actions.text ? { actions } : {}) }),pack.kind==='workflow'||pack.kind==='skill'?await spaceLayout(ctx,layout,listings,pack.kind):layout) };
}
