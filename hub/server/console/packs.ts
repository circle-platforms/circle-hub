import {packPurpose,packPath,PACK_PLACES,PERSONAL_PUBLISH,type PlaceKind} from './pack-display.ts';
import {memoReadPort} from '../../records/api.ts';
import {currentAudience,spaceLayout,selectedScope,inScope} from './space-layout.ts';
import {personalPackControls} from './personal-packs.ts';
// 任务包 (the design canvas's Workflows board): the packs the reader may use (administrators: every pack, with who may use
// it), and one pack's requirements, checks, versions and permissions. Publishing runs in the console (the publish
// operation); changing who may use or maintain a pack, retiring a version and switching a product pack are commands for the
// administrator's Circle (proposal decision 6 of 2026-10-31).
// A place is one table, and a pack is a page of its own: what a workflow checks, beside it who may use it and its versions.
import { axisUiLabel, uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import type { LoadedWorkflow, PackListing } from '../../ports.ts';
import {KnowledgeSearchScopeSchema,type KnowledgeSearchScope} from '../../../contracts/generated/vocabulary.ts';
import {timestamp} from './knowledge-display.ts';
import {actionLink,badge as chip,commandLink,commandModal,confirmation,evidence,facts as kv,field,fold,formDialog,recordFeed,technical} from './presentation.ts';
import { byId, shownVersion, stateOf, teamWorkflowTitles } from './pack-listing.ts';
import { commands } from './commands.ts';
import { code, emptyBlock, html, href, link, liveModule, page, pageLayout, table, type Html } from './html.ts';
import { hereOf, neutralPage, type PageContext, type PageResult } from './context.ts';
import { board, box, button, differ, foldedRow, listTable, rowList, type Tone } from './ui.ts';
import { isBundledSkillId } from '../bundled-skills.ts';
import { count, selectControl, postForm, submitButton } from './components.ts';
import { connectionsPath, knowledgePath, knowledgeProductsPath, operationsPackPath, runsPath } from './routes.ts';
import { runsSince } from './runs-since.ts';
import { packIdOf } from './tasks.ts';
import { tasksOf, unread } from './work.ts';

export { teamWorkflowTitles };


async function usageAudience(ctx:PageContext,pack:PackListing):Promise<string>{
  if(pack.space&&pack.space!=='team')return (await currentAudience(ctx,pack.space,'/',false,pack.id)).text;
  if(pack.kind!=='workflow')return uiLabelOf('audience_scope','team');
  if(!ctx.admin){
    const teams=await ctx.deps.records.teams.memberships(ctx.principal);
    return teams.length?`团队 ${teams.map(({name})=>name).join('、')}`:`已分配给当前账户（${ctx.principal.name}）`;
  }
  const of=await ctx.deps.records.authorizations.teamsOf(ctx.principal,'pack',pack.id);
  if(of.teams.length)return `团队 ${of.teams.map(({name})=>name).join('、')}`;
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
    actions:html`${button(PERSONAL_PUBLISH,`发布我的${noun === 'skill' ? ' skill' : noun}`,{icon:'upload'})}${canPublish?button(operationsPackPath(), '发布到团队', {primary:true,icon:'upload',...(kind==='workflow'?{}:{params:{kind}})}):html`<span title="没有发布权。可以先把我的${noun === 'skill' ? ' skill' : noun}分享给指定用户使用；发布权由管理员在团队页设置">${submitButton('发布到团队', { secondary: true, disabled: true })}</span>`}`,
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

/** How many tasks each workflow had in the last DAYS days, by the reader's own visibility; more: the period holds runs this did not read. */
const DAYS = 30, RUNS_COUNTED = 500;
const usedKey = (space: string | undefined, id: string): string => `${space ?? 'team'}/${id}`;
async function tasksByPack(ctx: PageContext): Promise<(pack: PackListing) => string> {
  const since = (ctx.deps.now?.() ?? new Date()).getTime() - DAYS * 86_400_000, { runs, more } = await runsSince(ctx, since, RUNS_COUNTED), counts = new Map<string, number>();
  for (const { lead: { run } } of tasksOf(runs.map(unread))) { const key = usedKey(run.pack_space, packIdOf(run.pack)); counts.set(key, (counts.get(key) ?? 0) + 1); }
  return (pack) => { const n = counts.get(usedKey(pack.space, pack.id)) ?? 0; return n === 0 ? '' : `${more ? '至少 ' : ''}${count(n)} 个任务`; };
}

/** One table for the place: the reader's own first, then what is shared with them, then the team's. A column that would say the same in every row is left out. */
async function packList(ctx:PageContext,listings:readonly PackListing[],scope:KnowledgeSearchScope,place:PlaceKind):Promise<Html>{
  const groups=byId(listings.filter(pack=>inScope(scope,pack.space??'team',ctx.principal.id)));
  const values=KnowledgeSearchScopeSchema.enum,noun=uiLabelOf('pack_kind',place);
  // A team skill is usable only while installed: its row says that, not merely that it was published.
  const [installed,tasks]=await Promise.all([place==='skill'?installedSkillVersions(ctx):null,place==='workflow'?tasksByPack(ctx).catch(()=>null):null]);
  const rows:{pack:PackListing;to:string;group:KnowledgeSearchScope;audience:string;used:string;state:{text:string;tone:Tone|'plain'}}[]=[];
  for(const group of [values.personal,values.shared,values.team])for(const versions of groups.values()){
    const pack=shownVersion(versions);
    if(pack.kind!==place||scopeOf(ctx,pack)!==group)continue;
    rows.push({pack,to:href(packPath(pack),{space:pack.space,scope}),group,audience:await usageAudience(ctx,pack),used:tasks?.(pack)??'',state:skillInstallation(pack,installed).label??stateOf(pack)});
  }
  if(rows.length===0)return box(null,emptyBlock({title:`还没有${noun === 'skill' ? ' skill' : noun}`,text:scope===values.personal?`发布我的${noun === 'skill' ? ' skill' : noun}后只有本人可用，之后可以分享给用户或发布到团队。`:scope===values.shared?`其他用户分享的${noun === 'skill' ? ' skill' : noun}列在这里。`:`发布或分配后列在这里。`},{card:true}));
  return box(null,listTable(rows,[
    {head:'名称',min:'sm',cell:({pack,to})=>html`<a href="${to}">${pack.title}</a>`},
    {head:'所属',nowrap:true,cell:({group})=>html`<span data-pack-scope="${group}">${uiLabelOf('knowledge_search_scope',group)}</span>`,skip:!differ(rows,({group})=>group)&&rows[0].group!==values.shared},
    {head:'谁能用',cell:({audience})=>html`<span data-pack-audience>${audience}</span>`,skip:place==='skill'&&rows.every(({group})=>group===values.team)},
    {head:`近 ${DAYS} 天`,nowrap:true,cell:({used})=>used,skip:rows.every(({used})=>used==='')},
    {head:'状态',nowrap:true,cell:({state})=>chip(state.text,state.tone),skip:!differ(rows,({state})=>state.text)},
    {head:'发布时间',nowrap:true,cell:({pack})=>timestamp(pack.published_at)},
  ],{to:({to})=>to,name:'packs'}),{flush:true});
}

/** What a pack without acceptance says it is for, from its own declaration; null where it cannot be read. */
async function declaredPurpose(ctx:PageContext,pack:PackListing):Promise<string|null>{
  if(pack.space&&pack.space!=='team')return null;
  try{
    const info=await ctx.deps.registry?.byDigest(pack.digest),record=info?await ctx.deps.records.store.get<{manifest?:{description?:string}}>(info.record):null;
    return record?.body.manifest?.description||null;
  }catch{return null;}
}

/** What a workflow checks, a row each: its name and who judges it; what it asks and the checks behind it open on demand. */
function requirementsCard(loaded:LoadedWorkflow):Html{
  const checkOf=(id:string)=>loaded.checks.find(check=>check.id===id);
  return box({title:'检查项',meta:`${count(loaded.requirements.length)} 项`},rowList(loaded.requirements.map(r=>foldedRow({title:r.name,facts:[r.accepted_producer==='fact'?'程序判断':r.accepted_producer==='judgment'?'模型判断':'另一个模型独立判断',...(r.required?[]:['可以不做'])],
    more:html`<p>${r.description}</p>${kv([[axisUiLabel('done_rule'),uiLabelOf('done_rule',r.done_rule)],...(r.checks.length===0?[]:[['程序检查',r.checks.map(id=>checkOf(id)?.title??'没有名称的检查').join('、')] as const])])}`})),{label:'检查项',lined:true,flush:true}),{flush:true});
}

/** The versions, the newest first; the shown one and the installed one say so only where there are several. */
function versionsCard(versions:readonly PackListing[],installed:string|null,beside:boolean):Html{
  const line=(version:PackListing)=>{const marks=[version.withdrawn?stateOf(version).text:'',version.version===installed&&versions.length>1?'已安装':''].filter(Boolean);return {text:html`${version.version}`,...(marks.length?{detail:marks.join(' · ')}:{}),time:timestamp(version.published_at)};};
  const shown=beside?versions.slice(0,VERSIONS_BESIDE):versions,rest=versions.slice(shown.length);
  return box({title:'版本',meta:`${count(versions.length)} 个`},html`${recordFeed(shown.map(line))}${rest.length===0?'':fold(`更早的 ${count(rest.length)} 个版本`,recordFeed(rest.map(line)),{compact:true})}`);
}
const VERSIONS_BESIDE=5;

export async function packPage(ctx: PageContext, id: string): Promise<PageResult> {
  if (!PACK_ID.test(id)) return neutralPage(ctx);
  const space=ctx.url.searchParams.get('space');
  const listings=await ctx.deps.packs.list(ctx.principal);
  const versions = byId(listings).get(space&&space!=='team'?space+'/'+id:id);
  if (versions === undefined) return neutralPage(ctx);
  const pack=shownVersion(versions),workflow=pack.kind==='workflow',kindTitle=uiLabelOf('pack_kind',pack.kind);
  const [loaded,tasks,personal]=await Promise.all([workflow?ctx.deps.workflows.byDigest(pack.digest,pack.space).catch(()=>null):null,workflow?tasksByPack(ctx).catch(()=>null):null,personalPackControls(ctx,pack)]);
  const installed = skillInstallation(pack, pack.kind === 'skill' ? await installedSkillVersions(ctx) : null);
  const csrf = ctx.csrf ?? '', stay = hereOf(ctx), manage = ctx.admin && !pack.space;

  // Who may use it, and the administrator's way to let a team use it.
  const teams = manage && workflow && !pack.withdrawn ? (await ctx.deps.records.teams?.list(ctx.principal) ?? []).filter((row) => row.id !== 'team' && row.deleted_at === null) : [];
  const assign = teams.length === 0 ? '' : formDialog('assign-team', '分配给团队', { action: '/console/admin/do/pack-assign-team', csrf, stay, submit: '分配', fields: html`<input type="hidden" name="pack" value="${pack.id}">${field('团队', selectControl('team', teams.map((row) => ({ value: row.id, label: row.name })), undefined, { required: true }))}` });
  const audience = box({ title: '谁能用' }, html`<p data-pack-audience>${personal.audience ?? await usageAudience(ctx, pack)}</p>`, assign === '' ? {} : { foot: html`<a href="#assign-team">分配给团队…</a>` });

  // The administrator's actions on exactly this pack: the page's title row holds them.
  const maintainer = manage ? commands.packMaintainer(pack.id) : null, actions: Html[] = [], dialogs: Html[] = [];
  if (maintainer !== null) { actions.push(commandLink(maintainer, '调整维护人…')); dialogs.push(commandModal(maintainer)); }
  if (manage && installed.state !== null && installed.state !== 'bundled') {
    // Installing is the one primary action while this version is not the installed one; uninstalling asks first and says what it changes.
    if (installed.state !== 'none') {
      actions.push(actionLink('#skill-uninstall', '卸载…', 'danger'));
      dialogs.push(confirmation('skill-uninstall', `卸载${kindTitle}：${pack.title}`, html`<p>卸载后，客户端不再列出这个 skill；已有的任务仍按当时冻结的内容复核。</p><p>卸载只收回安装，已发布的版本保留，可以重新安装。</p>`, postForm({ action: '/console/admin/do/pack-uninstall', csrf, stay, fields: html`<input type="hidden" name="pack" value="${pack.id}">`, submit: '卸载', danger: true }), { tone: 'danger' }));
    }
    if (installed.state !== 'installed') actions.push(postForm({ action: '/console/admin/do/pack-install', csrf, stay, fields: html`<input type="hidden" name="pack" value="${pack.id}@${pack.version}">`, submit: installed.state === 'other' ? '安装这个版本' : '安装', primary: true }));
  }
  if (manage && pack.kind === 'product' && !pack.withdrawn) actions.push(postForm({ action: `/console/admin/do/${pack.active ? 'pack-deactivate' : 'pack-activate'}`, csrf, stay, fields: html`<input type="hidden" name="pack" value="${pack.id}">`, submit: pack.active ? '停用' : '启用', primary: !pack.active }));
  if (manage) actions.push(button(operationsPackPath(), '发布新版本…', { primary: installed.state === null || installed.state === 'installed' || installed.state === 'bundled', params: { kind: pack.kind } }));

  const used = tasks?.(pack) ?? '', state = installed.label ?? (workflow && !pack.withdrawn ? null : stateOf(pack));
  const facts = [uiLabelOf('knowledge_search_scope', scopeOf(ctx, pack)), html`${await ctx.userName(pack.owner)} 发布于 ${timestamp(pack.published_at)}`, ...(used === '' ? [] : [html`近 ${DAYS} 天 ${link(runsPath(), used, { pack: pack.id })}`])];
  // The values nobody reads stand at the end, folded: identifiers, digests and check scripts.
  const technicalRows = technical(html`<div class="hub-column" data-technical>${kv([['标识',code(`${pack.id}@${pack.version}`)],['内容哈希',code(pack.digest)]])}${loaded === null ? '' : html`${table(['要求项', '键'], loaded.requirements.map((r) => [r.name, code(r.key)]), '没有要求项')}${table(['检查', '标识', '脚本'], loaded.checks.map((c) => [c.title ?? '没有名称的检查', code(c.id), c.function ? html`${code(c.function.module)} · ${code(c.function.export ?? 'default')}` : code(c.interpreter ?? '未声明')]), '没有检查')}`}</div>`);
  const content = !workflow ? '' : loaded === null ? box(null, emptyBlock({ title: '这个版本的内容暂时读不出', text: '版本和使用范围照常显示。' }, { card: true })) : requirementsCard(loaded);
  const purpose = loaded?.manifest.description ?? await declaredPurpose(ctx, pack);
  const about = purpose === null ? '' : box({ title: '做什么' }, html`<p>${evidence(purpose)}</p>`);
  const body = html`<div class="hub-column" data-pack-page>${workflow ? board(html`${content}${technicalRows}`, [about, audience, versionsCard(versions, installed.version, true)]) : board(html`${about}${versionsCard(versions, installed.version, false)}${technicalRows}`, [audience])}${assign}${dialogs}${personal.dialogs}</div>`;
  // Where the kind is listed: a section of the knowledge page, a tab of the connections page, or a place of its own.
  const home = pack.kind === 'product' ? {active:'knowledge' as const,title:'知识库',path:knowledgePath(),list:knowledgeProductsPath()}
    : pack.kind === 'system' ? {active:'connections' as const,title:'连接',path:connectionsPath(),list:connectionsPath()}
    : {...PACK_PLACES[pack.kind],list:PACK_PLACES[pack.kind].path};
  // The page itself, the pack's title, is the last place of the trail: page() adds it.
  const breadcrumb = [{href:href(home.path),label:home.title},...(pack.kind==='product'||pack.kind==='system'?[{href:href(home.list),label:kindTitle}]:[])];
  const controls = html`${personal.actions}${actions}`, layout = pageLayout(body, { inspector: null });
  return { status: 200, body: page(ctx.chrome(pack.title, { active: home.active, crumbs: breadcrumb, facts, ...(state === null ? {} : { state: chip(state.text, state.tone) }), ...(controls.text ? { actions: controls } : {}) }), workflow || pack.kind === 'skill' ? await spaceLayout(ctx, layout, listings, pack.kind as PlaceKind) : layout) };
}
