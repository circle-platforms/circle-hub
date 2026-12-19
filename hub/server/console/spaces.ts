import {randomUUID} from 'node:crypto';
import {personalLocal,personalSync,checkPersonalFormEpoch} from './personal-sync.ts';
import {personalOriginCleared,clearedPersonalFolder} from './personal-origin.ts';
import {capacityMeter,capacityError} from './capacity.ts';
import {parseCapacity} from '../capacity.ts';
// Space pages and owner actions. Services enforce the same boundaries for browser forms and MCP calls.
import {grantDialog,checkTable,grantPreviewLocation} from './grant-dialog.ts';
import {spaceLayout,currentAudience,knowledgeTabs} from './space-layout.ts';
import {APPLICABILITY_FIELD,DATA_FIELD,FIELD_PROBLEM} from './form-recovery.ts';
import {directoryName} from './audience.ts';
import {knowledgeDirectory,batchSharePage,shareBatch,existingTeamLink} from './knowledge-directory.ts';
import { BASE } from 'circle-design/base';
import { FORM_PARTS } from 'circle-design/components/form';
import { INSPECTOR_PARTS, inspectorHead } from 'circle-design/components/inspector';
import { sectionClass } from 'circle-design/components/section';
import { controlClass } from 'circle-design/components/text-field';
export {batchSharePage};
import { z } from 'zod';
import { SyncModeSchema, ENTRY_KIND, KnowledgeGranteeSchema, isKnowledgeGrantAction, isKnowledgeSearchScope, uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import { Sha256 } from '../../../contracts/src/common.ts';
import { KnowledgeError, type SpaceEntryView } from '../../knowledge/api.ts';
import { RecordsError } from '../../records/api.ts';
import { PROTOCOL_CODES } from '../../../contracts/generated/protocol.ts';
import { asChild, code, emptyBlock, fromDesign, href, html, link, page, pageLayout, pre, table, type Html } from './html.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import { treePage } from './pages.ts';
import {board,box,button,count,icon,listTable,rowList} from './ui.ts';
import {evidence,panel as card,badge as chip,facts as kv,technical,sourceBlock,sourceList,recordFeed,field as inputField,actionLink,formDialog,versionList,versionCompare,confirmation} from './presentation.ts';
import { emptyLine, errorLine, fieldFold, fieldGrid, notice, postForm, selectControl, submitButton, wideField } from './components.ts';
import {knowledgeSearchScopeLabel,knowledgeSpaceKindLabel,knowledgeState,size,timestamp,versionName,versionLabel} from './knowledge-display.ts';
import {shareLines} from './sharing-history.ts';
import {entryProvenance,entryClientName} from './client-provenance.ts';
import {shareFeedback,NO_TEAM_SHARES} from './feedback.ts';
const field = inputField;
function form(ctx: PageContext, action: string, fields: Html, label: string, multipart = false, disabled=false, back?:string): Html {
  const danger = action === 'revoke' || action === 'withdraw';
  if (back) {
    return postForm({
      action: `/console/knowledge/do/${action}`,
      csrf: ctx.csrf ?? '',
      fields: fieldGrid(fields, { single: true }),
      multipart,
      personalEpoch: ctx.personalEpoch,
      extra: ' data-entry-editor',
      actions: html`<div class="${FORM_PARTS.actions}">${actionLink(back, '取消并返回')}${submitButton(label, { danger, disabled })}</div>`,
    });
  }
  return postForm({
    action: `/console/knowledge/do/${action}`,
    csrf: ctx.csrf ?? '',
    fields: fieldGrid(fields),
    submit: label,
    multipart,
    disabled,
    danger,
    personalEpoch: ctx.personalEpoch,
  });
}
const spaceContent = (content: Html) => html `<div class="hub-stack" data-area-content>${content}</div>`;
const spaceLink = (space: string, root?: string, path = '/') => ({ space, ...(root ? { root } : {}), path });
export async function spaceOverview(ctx: PageContext): Promise<Html> {
  const spaces = ctx.deps.knowledge.spaces;
  if (!spaces)
    return html ``;
  const visible = await spaces.visible(ctx.principal);
  const own = visible.find(s => s.space === ctx.principal.id)!;
  const team = visible.find(s => s.space === 'team')!;
  const shared = visible.filter(s => s.space !== 'team' && s.space !== ctx.principal.id);
  const sharedRows = await Promise.all(shared.map(async (s) => [await ctx.userName(s.space), html `${s.paths.map(path => html `<div>${link('/console/knowledge/space', path, spaceLink(s.space, undefined, path))}</div>`)}`]));
  return html `<div class="knowledge-spaces ${sectionClass()}" data-columns="3">
${card({ title: uiLabelOf('knowledge_search_scope', 'personal'), hint: '默认仅本人可读；可按空间或文件夹分享。内容保存在 Hub 的服务器数据库中，并包含在服务器备份中。' }, html `${kv([['知识版本', technical(code(own.version.root),'查看版本编号')]])}${capacityMeter(await spaces.usage(ctx.principal), 'personal')}<div class="${BASE.actions}">${button('/console/knowledge/space', '浏览文件夹', { params: spaceLink(own.space) })}${button('/console/knowledge/submissions', '分享到公共空间记录')}${button('/console/knowledge/space', '新建', { params: { space: own.space, edit: '1' } })}${button('/console/knowledge/space', '导入我的知识', { params: { space: own.space, import: '1' }, hint: '上传本人文件到私人空间，原文仅本人及获分享权限者可读；条目由客户端起草，Hub 不生成内容' })}</div>`)}
${card({ title: knowledgeSearchScopeLabel('team'), hint: '公共空间条目全体用户可读；产品文件夹沿用产品线读取权限。由管理员导入或产品知识来源同步写入。' }, html `${kv([['知识版本', technical(code(team.version.root),'查看版本编号')]])}<div class="${BASE.actions}">${button('/console/knowledge/space', '浏览文件夹', { params: spaceLink('team') })}${ctx.admin ? button('/console/operations/knowledge', '导入公共知识', { hint: '从产品知识来源导入公共知识；也可在公共空间文件夹导入有公共空间读取权限的原文的条目' }) : ''}</div>`)}
${card({ title: knowledgeSearchScopeLabel('shared'), hint: '只列出当前分享给本账户或全体管理员的私人文件夹。收回分享后不能继续读取；已读或已引用的内容无法追回。' }, shared.length ? table(['来自', '可读文件夹'], sharedRows) : html `${emptyLine(html`没有获分享权限的私人文件夹`)}`)}
</div>`;
}
/** The originals of this folder, by name, for choosing the first source instead of typing its reference (issue 213). */
async function sourceChoices(ctx: PageContext, space: string, path: string): Promise<Array<{ reference: string; name: string }>> {
  const spaces = ctx.deps.knowledge.spaces!;
  const rows = (await spaces.sources(ctx.principal, space)).filter((source) => source.path === path).slice(0, 50);
  return Promise.all(rows.map(async (source) => ({ reference: 'src:' + source.sha256, name: (await spaces.source(ctx.principal, source.sha256, undefined, 'model', source.artifact))?.artifact.body.name ?? '原文' })));
}
/** What writing an entry means: the hint of the editor's title. */
const editorHint = (space: string): string => space === 'team' ? '只有管理员可以导入；条目和来源原文全体用户都能读。来源须是公共空间能读的，或管理员本人上传的。' : '没有来源的条目记为待验证；有来源时 Hub 逐字验证引文，这不代表陈述已被确认为事实。修改会写成新条目，取代旧的。';
async function editor(ctx: PageContext, space: string, path: string, draft?: SpaceEntryView): Promise<Html> {
  const content = draft?.body.content, grounds = draft?.body.grounds ?? [];
  const choices = await sourceChoices(ctx, space, path), picked = choices.find((choice) => choice.reference === grounds[0]?.reference);
  // The first source: an original of this folder chosen by its name, or any reference typed below it. A typed reference wins.
  const picker = choices.length === 0 ? '' : field('来源 1（从这个文件夹的原文中选）', selectControl('source_pick_0', choices.map((choice) => ({ value: choice.reference, label: choice.name, selected: choice === picked })), { value: '', label: '不从原文中选' }), '选一份已上传到这个文件夹的原文作为来源；也可以在“来源引用 1”里填写别的引用，两处都填时以填写的引用为准');

  const back='/console/knowledge/space?'+new URLSearchParams({...spaceLink(space,draft?.root,path),...(draft?{entry:draft.row.entry}:{}),scope:ctx.url.searchParams.get('scope')??(space==='team'?'team':'personal')});
  const ground=(i:number)=>wideField(fieldGrid(html`${i===0?picker:''}${field(`来源引用 ${i+1}`,html`<input name="ground_${i}" value="${i===0&&picked?'':grounds[i]?.reference??''}"${space==='team'&&i===0&&choices.length===0?html` required`:''}>`,i===0?'原文、知识条目或记录的引用；从上面选了原文时可留空':undefined)}${field(`逐字引文 ${i+1}`,html`<textarea name="quotation_${i}" rows="2"${space==='team'&&i===0?html` required`:''}>${grounds[i]?.quotation??''}</textarea>`)}`));
  return html`<section class="hub-stack" data-editor-foreground>${box(null, form(ctx, 'entry', html `
<input type="hidden" name="space" value="${space}">
${draft ? html `<input type="hidden" name="replaces" value="${draft.row.entry}"><input type="hidden" name="expected_version" value="${draft.root}">` : ''}
${field('陈述', html `<textarea name="statement" required maxlength="262144" rows="5">${content?.statement ?? ''}</textarea>`)}
${field('类型', selectControl('kind', ENTRY_KIND.map((kind) => ({ value: kind, label: uiLabelOf('entry_kind', kind), selected: kind === (content?.kind ?? 'observation') }))))}
${field('文件夹路径', html `<input name="path" value="${path}" required maxlength="2000">`)}
${fieldFold('结构化数据与适用条件',fieldGrid(html`${field(DATA_FIELD.label, html `<textarea name="data" rows="2" placeholder="{}" data-json-object="${FIELD_PROBLEM.data}">${content ? JSON.stringify(content.data, null, 2) : ''}</textarea>`, DATA_FIELD.hint)}
${field(APPLICABILITY_FIELD.label, html `<textarea name="applicability" rows="2" placeholder="留空表示未声明" data-json-object="${FIELD_PROBLEM.applicability}">${content?.applicability ? JSON.stringify(content.applicability, null, 2) : ''}</textarea>`, APPLICABILITY_FIELD.hint)}`),{open:!!content&&(Object.keys(content.data).length>0||!!content.applicability),attrs:{'data-editor-advanced':true}})}
${ground(0)}
${fieldFold('更多来源与逐字引文',fieldGrid(Array.from({length:Math.min(100,Math.max(3,grounds.length+1))-1},(_,i)=>ground(i+1))),{open:grounds.length>1,attrs:{'data-editor-sources':true}})}
${draft ? field('修改原因', html `<input name="reason" maxlength="1000" value="修订知识条目" required>`) : html`<input type="hidden" name="reason" value="${space === 'team' ? '公共知识导入' : '我的条目写入'}">`}
`, draft ? '保存修改' : space === 'team' ? '导入条目' : '保存条目',false,false,back))}</section>`;
}
export async function spacePage(ctx: PageContext): Promise<PageResult> {
  ctx.personalEpoch=(await ctx.deps.records.personalSync?.state(ctx.principal))?.epoch;
  const spaces = ctx.deps.knowledge.spaces;
  if (!spaces)
    return neutralPage(ctx);
  const space = ctx.url.searchParams.get('space') ?? ctx.principal.id;
  if(space===ctx.principal.id&&!ctx.url.searchParams.has('root')&&await personalLocal(ctx))return {status:200,body:page(ctx.chrome('知识库',{active:'knowledge'}),await spaceLayout(ctx,html`${(await personalSync(ctx))?.attention??''}`))};
  const paths = await spaces.paths(ctx.principal, space);
  if (!paths.length)
    return neutralPage(ctx);
  const own = space === ctx.principal.id;
  const selected = ctx.url.searchParams.get('root');
  if (selected && !Sha256.safeParse(selected).success)
    return neutralPage(ctx);
  const version = selected ? await spaces.version(selected) : own || space === 'team' ? await spaces.ensure(ctx.principal, space) : await spaces.current(space);
  if (!version || version.body.space !== space)
    return neutralPage(ctx);
  const path = ctx.url.searchParams.get('path') ?? paths[0];
  if (!(await spaces.mayRead(ctx.principal, space, path)))
    return neutralPage(ctx);
  const showCitations=own||space==='team';
  const title = space === 'team' ? knowledgeSpaceKindLabel('team') : own ? knowledgeSpaceKindLabel('personal') : knowledgeSearchScopeLabel('shared');
  const parts=path.split('/').filter(Boolean),parentParts=parts.slice(0,-1);
  const chrome = ctx.chrome(parts.at(-1)??'知识库', { active: 'knowledge', crumbs: [{href:href('/console/knowledge'),label:'知识库'},{href:href('/console/knowledge/space',{space,path:'/'}),label:title},...parentParts.map((name,index)=>({href:href('/console/knowledge/space',{space,path:'/'+parentParts.slice(0,index+1).join('/')}),label:name}))] });
  const audience=await currentAudience(ctx,space,path,version.body.products.some(p=>path===p.path||path.startsWith(p.path+'/')));
  const audienceText=html`${audience.text}${own&&audience.members.length?'（'+audience.members.join('、')+'）':''}${audience.inherited.map(parent=>html`<span title="文件夹分享包含全部子文件夹"> · 同文件夹设置 · ${directoryName(parent)}</span>`)}`;
  const digest = ctx.url.searchParams.get('entry');
  if (digest) {
    const entry = await spaces.entry(ctx.principal, version.root, path, digest);
    if (!entry) {
      const mount = version.body.products.find(p => path === p.path || path.startsWith(p.path + '/'));
      if (mount) {
        const visible = await ctx.deps.knowledge.getNodes({ root: version.root, paths: [path], depth: 0 }, ctx.principal);
        if (visible?.nodes.some(n => n.entries.some(e => e.entry === digest))) {
          const url = new URL('/console/knowledge/tree', ctx.url);
          url.searchParams.set('root', mount.root);
          url.searchParams.set('path', path.slice(mount.path.length) || '/');
          return treePage({ ...ctx, url });
        }
      }
      return neutralPage(ctx);
    }
    const canEdit = (own || space === 'team' && ctx.admin) && (entry.row.status === 'verified' || entry.row.status === 'unverified');
    if(canEdit&&ctx.url.searchParams.get('edit')==='1')return {status:200,body:page({...chrome,title:'编辑知识条目',hint:editorHint(space)},await spaceLayout(ctx,pageLayout(await editor(ctx,space,path,entry),{inspector:null})))};
    const canWithdraw=canEdit||space==='team'&&entry.body.by===ctx.principal.id&&entry.body.shared_from!==undefined;
    const shared=entry.body.shared_from;
    const provenance:Array<readonly [string,unknown]>=shared?[['提交人',await ctx.userName(entry.body.by)],['来自',await personalOriginCleared(ctx,shared.root)?clearedPersonalFolder():technical(code('tree:'+shared.root+shared.path+'@'+shared.entry),'查看来源引用')]]:[];
    const withdrawNotice=entry.grounds_withdrawn.length||entry.grounds_withdrawn_hidden_count?html`${notice(html`${uiLabelOf('validity_status','grounds_withdrawn')}${entry.grounds_withdrawn_hidden_count?`；另有 ${entry.grounds_withdrawn_hidden_count} 项来源不可读取`:''}`)}`:html``;
    let share=html``;
    if(own&&entry.row.status==='verified'){
      const target=ctx.url.searchParams.get('team_path')??path;
      const preview=ctx.url.searchParams.get('share')==='1'?await spaces.precheckShare(ctx.principal,{root:entry.root,path,entry:digest,team_path:target}):null;
      const destination=preview?preview.target_path??'':target;
      share=preview?card({title:'分享到公共空间预检',hint:'分享到公共空间是提交一份独立的公共空间副本，不是开放我的条目的访问权限。我的原条目与分享保留；公共空间条目标明提交人，本人和管理员可撤回，撤回不能追回已读内容。确认时重新执行全部检查。'},html`<p>我的：保留不变 · ${audience.text}</p><p>公共空间：新写入一条 · ${uiLabelOf('audience_scope','team')}</p><form method="get" action="/console/knowledge/space"><input type="hidden" name="space" value="${space}"><input type="hidden" name="root" value="${entry.root}"><input type="hidden" name="path" value="${path}"><input type="hidden" name="entry" value="${digest}"><input type="hidden" name="share" value="1"><label>公共空间文件夹<input class="${controlClass()}" name="team_path" value="${destination}"></label>${submitButton('重新预检', { secondary: true })}</form>${checkTable(preview.checks)}${preview.duplicate?existingTeamLink(preview.duplicate):''}${form(ctx,'share',html`<input type="hidden" name="root" value="${entry.root}"><input type="hidden" name="path" value="${path}"><input type="hidden" name="entry" value="${digest}"><input type="hidden" name="team_path" value="${destination}">`,'确认分享到公共空间',false,!preview.ok)}`):html``;
    }
    const attributions=await spaces.entryAttributions(ctx.principal,entry.root,path,digest);
    const sources:Html[]=[];for(const [groundIndex,ground] of entry.body.grounds.entries()){const pinned=attributions.find(row=>ground.reference==='src:'+row.sha256);sources.push(await sourceBlock(ctx,ground.reference,ground.quotation,pinned?.artifact,{root:entry.root,path,entry:digest,ground:groundIndex}));}
    // Provenance the Hub already recorded, for the author and administrators only.
    const origin=entry.body.by===ctx.principal.id||ctx.admin?await entryProvenance(ctx,entry.body):null;
    // Like the space's own version records, a shared reader does not see the history of the owner's entries.
    const versionLines=own||space==='team'?await entryVersionLines(ctx,spaces,entry):[];
    const replacement=entry.row.status==='superseded'?await replacementOf(ctx,spaces,version,digest):null;
    const supersededNotice=entry.row.status==='superseded'?html`${notice(html`${uiLabelOf('knowledge_entry_status','superseded')} · ${replacement?link('/console/knowledge/space','查看取代它的条目',{...spaceLink(space,version.root,replacement.path),entry:replacement.entry,scope:ctx.url.searchParams.get('scope')}):'取代它的条目暂不可读'}`)}`:html``;
    const signatures=attributions.length?card({title:'来源确认',meta:attributions.length,label:true},recordFeed(await Promise.all(attributions.map(async row=>{const owner=await ctx.deps.records.principals.get(row.by);return {text:html`${uiLabelOf('provenance_type','declared')} · 确认人 ${evidence(await ctx.userName(row.by))}${owner?.disabled&&!owner?.deleted_at?html` · ${chip(uiLabelOf('account_status','disabled'),'plain')}`:''}`,time:timestamp(row.at)};})))):'';
    const cited=showCitations&&entry.cited_count!=null?[['被引用',`${count(entry.cited_count)} 次`] as const]:[];
    const head=fromDesign(inspectorHead({kind:uiLabelOf('entry_kind',entry.body.content.kind),state:asChild(knowledgeState(entry.row.status)),title:asChild(evidence(entry.body.content.statement)),facts:asChild(html`${directoryName(path)} · ${timestamp(entry.body.at)}`)}));
    const details=html`<div class="hub-stack" data-area-content data-inspector-content>${head}${supersededNotice}${withdrawNotice}
${kv([['分享范围',audienceText],...cited,...provenance])}
${card({title:'来源',meta:entry.body.grounds.length,label:true},sources.length?sourceList(sources):html`<p class="${BASE.meta}">没有来源</p>`)}
${signatures}${versionLines.length?card({title:'版本记录',meta:versionLines.length,label:true},recordFeed(versionLines,{'data-entry-versions':''})):''}
${technical(html`${kv([['引用',code(entry.reference)],['作者',await ctx.userName(entry.body.by)],...(origin?[...origin.rows.map(([k,v])=>[k,k==='写入时间'?timestamp(String(v)):v] as const),...origin.technical]:[])])}${pre(JSON.stringify(entry.body.content.data,null,2))}${pre(JSON.stringify(entry.body.content.applicability??null,null,2))}`)}
${share}
<footer class="${INSPECTOR_PARTS.foot}">${own||space==='team'&&ctx.admin?actionLink('/console/knowledge/space?'+new URLSearchParams({...spaceLink(space,version.root,path),history:'1'})+'#knowledge-history','知识版本记录','ghost'):''}${canWithdraw?actionLink('#withdraw-entry','撤回…','danger'):''}${own&&entry.row.status==='verified'?actionLink('/console/knowledge/space?'+new URLSearchParams({...spaceLink(space,entry.root,path),entry:digest,share:'1'}),'分享到公共空间…'):''}${canEdit?actionLink('/console/knowledge/space?'+new URLSearchParams({...spaceLink(space,version.root,path),entry:digest,edit:'1'}),'编辑','primary'):''}</footer>
${canWithdraw?confirmation('withdraw-entry','撤回条目',html`<p>撤回后这个条目不能再作为新结果的来源。已经引用它的结果保持原样，并标明“${uiLabelOf('validity_status','grounds_withdrawn')}”；条目的版本记录仍保留，已读内容无法追回。</p>`,form(ctx,'withdraw',html`<input type="hidden" name="entry" value="${digest}"><input type="hidden" name="space" value="${space}"><input type="hidden" name="path" value="${path}">`,'撤回条目'),{tone:'danger'}):''}</div>`;
    const nodes=await ctx.deps.knowledge.getNodes({root:version.root,paths:[path],depth:0,cursor:ctx.url.searchParams.get('node_cursor')},ctx.principal);
    if(!nodes)return neutralPage(ctx);
    const listing=await knowledgeDirectory(ctx,nodes,version,space,own,showCitations);
    return {status:200,body:page(chrome,await spaceLayout(ctx,pageLayout(html`${knowledgeTabs(ctx)}${listing}`,{inspector:details,detail:true,back:{href:href('/console/knowledge/space',{...spaceLink(space,version.root,path),scope:ctx.url.searchParams.get('scope'),node_cursor:ctx.url.searchParams.get('node_cursor')}),label:'返回列表'}})))};
  }
  if((own||space==='team'&&ctx.admin)&&ctx.url.searchParams.get('edit')==='1')return {status:200,body:page({...chrome,title:space==='team'?'导入公共知识条目':'新建知识条目',hint:editorHint(space)},await spaceLayout(ctx,pageLayout(await editor(ctx,space,path),{inspector:null})))};
  const nodes = await ctx.deps.knowledge.getNodes({ root: version.root, paths: [path], depth: 0, cursor: ctx.url.searchParams.get('node_cursor') }, ctx.principal);
  if (!nodes)
    return neutralPage(ctx);
  const writable=own||space==='team'&&ctx.admin,scope=ctx.url.searchParams.get('scope'),allVersions=ctx.url.searchParams.get('history')==='1';
  const history=writable||space==='team'?await spaces.history(ctx.principal,space,ctx.url.searchParams.get('history_cursor')):{items:[],next:null};
  const ordinal=(index:number)=>history.next?undefined:history.items.length-index;
  const names=new Map(history.items.map((item,index)=>[item.root,versionName('知识版本',item.body.at,item.body.reason,ordinal(index))]));
  const by=async(id:string|null)=>id===null?uiLabelOf('execution_host','hub'):await ctx.userName(id);
  // All versions with the comparison where they are asked for; beside the folder only the latest few.
  const versions=allVersions&&history.items.length>0?box({title:'知识版本记录',hint:'知识版本是整个空间在某个时刻的内容；产品版本是条目的适用条件，两者是两回事。'},html`<div id="knowledge-history">${versionList('知识版本记录',await Promise.all(history.items.map(async(item,index)=>({href:href('/console/knowledge/space',spaceLink(space,item.root,path)),what:versionLabel('知识版本',item.body.at,item.body.reason,ordinal(index)),who:html`记录人 ${await by(item.body.by)}`}))),{current:!ctx.url.searchParams.get('history_cursor'),older:history.next?{href:href('/console/knowledge/space',{...spaceLink(space,undefined,path),history:'1',history_cursor:history.next}),label:'更早的版本'}:undefined,compare:history.items.length<2?undefined:versionCompare({action:'/console/knowledge/space-diff',hidden:{space},from:{label:'从',name:'from',options:history.items.map((item,index)=>({value:item.root,label:names.get(item.root)!,selected:index===1}))},to:{label:'到',name:'to',options:history.items.map((item)=>({value:item.root,label:names.get(item.root)!}))},submit:'比较知识版本'})})}</div>`):'';
  const latest=allVersions||history.items.length===0?'':box({title:'知识版本记录'},recordFeed(await Promise.all(history.items.slice(0,VERSIONS_BESIDE).map(async item=>({text:html`${item.body.reason??'更新'}`,detail:await by(item.body.by),time:timestamp(item.body.at)})))),{foot:link('/console/knowledge/space','查看全部版本',{space,path,scope,history:'1'})});
  const dialogs=!writable?'':html`${own?formDialog('import-knowledge','导入我的知识',{...spaceForm(ctx,'import'),multipart:true,submit:'导入',text:'原文保存在我的空间，不会自动生成条目；之后在客户端中按引用读取并起草，或手动新建带逐字引文的条目。',fields:html`${field('文件',html`<input name="archive" type="file" required>`)}${field('放到文件夹',html`<input name="path" value="${path}" required>`)}`}):''}${formDialog('new-folder','新建文件夹',{...spaceForm(ctx,'directory'),submit:'新建',fields:html`<input type="hidden" name="space" value="${space}">${field('文件夹',html`<input name="path" required value="${path==='/'?'/新文件夹':path+'/新文件夹'}">`)}`})}`;
  const controls=!writable?html``:html`<div class="${BASE.actions}">${own?html`${actionLink('#import-knowledge','导入我的知识…')}${actionLink('#grant-knowledge','分享…')}`:''}${actionLink('#new-folder','新建文件夹…')}${own?button('/console/knowledge/space','新建',{primary:true,params:{space,path,edit:'1'}}):button('/console/operations/knowledge','导入公共知识',{primary:true})}</div>`;
  const grants=own?await spaces.grants(ctx.principal):[];
  const authorization=own?await grantDialog(ctx,{id:'grant-knowledge',trigger:false,content:directoryName(path)+'（含全部子文件夹）· 只读',current:audience.text,checks:await spaces.precheckGrant(ctx.principal,path),grants:grants.filter(grant=>grant.path===path),fields:html`<input type="hidden" name="path" value="${path}">`,form:(action,fields,label,disabled)=>form(ctx,action,fields,label,false,disabled)}):html``;
  const pathSources=(await spaces.sources(ctx.principal,space)).filter(source=>source.path===path);
  const folderEntries=pathSources.length?await spaces.entries(ctx.principal,version.root,version.body.entries.filter(row=>row.path===path)):[];
  const originals=pathSources.length===0?'':box({title:'原文',meta:`${count(pathSources.length)} 份`},rowList(await Promise.all(pathSources.map(async source=>{const file=await spaces.source(ctx.principal,source.sha256,undefined,'model',source.artifact),cited=folderEntries.filter(entry=>entry?.body.grounds.some(ground=>ground.reference==='src:'+source.sha256)).length;
   return {lead:icon('rec'),title:evidence(file?.artifact.body.name??'原文'),href:href('/console/knowledge/source',{sha256:source.sha256,artifact:source.artifact}),facts:[size(source.size),...(cited?[`被 ${count(cited)} 个条目引用`]:[])]};})),{label:'原文',lined:true,flush:true}),{flush:true});
  const directory=await knowledgeDirectory(ctx,nodes,version,space,own,showCitations);
  const body=html`${knowledgeTabs(ctx)}${board(html`${directory}${versions}`,[originals,latest])}${dialogs}${authorization}`;
  return {status:200,body:page({...chrome,facts:[audienceText,...(selected?[html`${names.get(selected)??'较早的知识版本'}`]:[])]},await spaceLayout(ctx,pageLayout(body,{inspector:null,actions:controls})))};
}
const VERSIONS_BESIDE=5;
/** Where a form of this page posts to, for a dialog. */
const spaceForm=(ctx:PageContext,action:string)=>({action:`/console/knowledge/do/${action}`,csrf:ctx.csrf??'',personalEpoch:ctx.personalEpoch});
export async function spaceDiffPage(ctx: PageContext): Promise<PageResult> {
  const spaces = ctx.deps.knowledge.spaces;
  if (!spaces)
    return neutralPage(ctx);
  const from = ctx.url.searchParams.get('from') ?? '', to = ctx.url.searchParams.get('to') ?? '';
  if (!Sha256.safeParse(from).success || !Sha256.safeParse(to).success)
    return neutralPage(ctx);
  const diff = await spaces.diff(ctx.principal, from, to);
  if (!diff)
    return neutralPage(ctx);
  const rows = [...diff.added.map(path => [uiLabelOf('change_kind', 'added'), directoryName(path)]), ...diff.modified.map(path => [uiLabelOf('change_kind', 'modified'), directoryName(path)]), ...diff.removed.map(path => [uiLabelOf('change_kind', 'removed'), directoryName(path)])];
  return { status: 200, body: page(ctx.chrome('知识版本差异', { active: 'knowledge' }), spaceContent(html`${technical(html`从 ${code(from)} 到 ${code(to)}`)}${card({title:'条目与路径变化'},table(['变化','路径'],rows,'没有条目变化'))}`)) };
}
export {originalPage as spaceSourcePage} from './source-archive.ts';
/** What the search page shows of the knowledge: the entries found in the chosen scope; nothing found, nothing shown. */
export async function spaceSearch(ctx: PageContext, text: string): Promise<{ card: Html | ''; notes: Html | '' }> {
  const spaces = ctx.deps.knowledge.spaces, requested = ctx.url.searchParams.get('scope') ?? 'all';
  if (!isKnowledgeSearchScope(requested)) throw new KnowledgeError('搜索范围不正确', { code: 'SPACE_ENTRY_INVALID' });
  if (!spaces || text === '') return { card: '', notes: '' };
  let found: Awaited<ReturnType<typeof spaces.search>>, restarted = false;
  // A link to a further page binds the knowledge and the reader's access as they were when its page was made. When either
  // changed since (someone wrote an entry, a share was withdrawn), the link no longer fits: the search starts again at its
  // first page and says so, instead of an error page that loses the search.
  const cursor = ctx.url.searchParams.get('knowledge_cursor');
  try {
    try { found = await spaces.search(ctx.principal, text, requested, cursor); }
    catch (error) {
      if (cursor === null || !(error instanceof KnowledgeError || error instanceof RecordsError) || error.code !== 'SPACE_ENTRY_INVALID') throw error;
      found = await spaces.search(ctx.principal, text, requested, null); restarted = true;
    }
  } catch (error) {
    if (!(error instanceof KnowledgeError || error instanceof RecordsError) || error.code !== 'SPACE_INDEX_LIMIT') throw error;
    return { card: '', notes: html`${notice(html`知识没有搜索：${error.message}；${error.fix}`)}` };
  }
  const notes = html`${restarted ? notice(html`知识或分享范围在翻页期间有变化，已从第一页重新搜索。`, { role: 'status' }) : ''}${(found.warnings ?? []).map((warning) => notice(html`${warning.message}；${warning.fix}`))}`;
  if (found.matches.length === 0) return { card: '', notes };
  const rows = await Promise.all(found.matches.map(async (hit) => ({ hit, to: href('/console/knowledge/space', { ...spaceLink(hit.space, hit.root, hit.path), entry: hit.entry }), place: [hit.space === 'team' ? knowledgeSpaceKindLabel('team') : hit.space === ctx.principal.id ? knowledgeSpaceKindLabel('personal') : `${knowledgeSearchScopeLabel('shared')} › ${await ctx.userName(hit.space)}`, ...(hit.path === '/' ? [] : [directoryName(hit.path)])].join(' › ') })));
  const only = requested === 'all' ? undefined : knowledgeSearchScopeLabel(requested);
  return { notes, card: box({ title: uiLabelOf('knowledge_view', 'knowledge'), meta: `${count(rows.length)} 条${found.next || cursor ? '，本页' : ''}${only === undefined ? '' : ` · 只在${only}`}` }, listTable(rows, [
    { head: '条目', min: 'md', cell: ({ hit, to }) => html`<a href="${to}">${evidence([...hit.statement].length > 240 ? [...hit.statement].slice(0, 240).join('') + '…' : hit.statement)}</a>` },
    { head: '位置', cell: ({ place }) => evidence(place) },
    { head: '类型', nowrap: true, cell: ({ hit }) => uiLabelOf('entry_kind', hit.kind) },
    { head: '状态', nowrap: true, cell: ({ hit }) => knowledgeState(hit.status) },
  ], { to: ({ to }) => to }), { flush: true, ...(found.next ? { foot: link('/console/search', '更多知识', { q: text, scope: requested, knowledge_cursor: found.next }) } : {}) }) };
}
/** A successful owner/admin operation returns a local URL for post/redirect/get. */
export async function performSpaceAction(ctx: PageContext, action: string, values: URLSearchParams | Map<string, string>, upload?: {
  bytes: Buffer;
  name: string;
  mediaType: string;
}): Promise<string> {
  const spaces = ctx.deps.knowledge.spaces;
  if (!spaces)
    throw new KnowledgeError('对象不存在或无权读取', { code: 'SOURCE_UNAVAILABLE' });
  if(action==='sync-confirm-purge'){
    const api=ctx.deps.records.personalSync;if(!api)throw new KnowledgeError('对象不存在或无权读取',{code:'SOURCE_UNAVAILABLE'});
    if(values.get('confirm_purge')!=='true')throw new KnowledgeError(PROTOCOL_CODES.SYNC_PURGE_CONFIRMATION_REQUIRED.when,{code:'SYNC_PURGE_CONFIRMATION_REQUIRED'});
    await checkPersonalFormEpoch(ctx,values.get('epoch'));
    try{await api.confirmPurge(ctx.principal,values.get('record')??'');}
    catch(error){if(error instanceof RecordsError&&error.code)throw new KnowledgeError(error.message,{code:error.code});throw error;}
    return '/console/knowledge?scope=personal&sync=settings';
  }
  if(action==='sync-resume'||action==='sync-mode'){
    const api=ctx.deps.knowledge.personalSync;if(!api)throw new KnowledgeError('对象不存在或无权读取',{code:'SOURCE_UNAVAILABLE'});
    try{await api.changeMode(ctx.principal,{epoch:values.get('epoch')??'',expected_state:values.get('expected_state')??'',mode:action==='sync-resume'?SyncModeSchema.enum.hub:values.get('mode'),operation_id:values.get('operation_id')||randomUUID(),check:values.get('check')||null,confirm_purge:values.get('confirm_purge')==='true'});}
    catch(error){if(error instanceof RecordsError&&error.code)throw new KnowledgeError(error.message,{code:error.code});throw error;}
    return '/console/knowledge?scope=personal&sync=settings';
  }
  if((values.get('space')||ctx.principal.id)!=='team')await checkPersonalFormEpoch(ctx,values.get('personal_epoch'));
  if(action==='share-batch')return shareBatch(ctx,values);
  const get = (name: string) => values.get(name) ?? '', space = get('space') || ctx.principal.id, path = get('path') || '/';
  if(action==='grant'&&get('preview_grant')==='1')return grantPreviewLocation('/console/knowledge/space',{space:ctx.principal.id,path},'grant-knowledge',values);
  if (action === 'entry') {
    const grounds: Array<{
      reference: string;
      quotation: string;
    }> = [];
    const addGround = (reference: string, quotation: string) => { reference = reference.trim(); if (!!reference !== !!quotation)
      throw new KnowledgeError('来源引用和逐字引文须同时填写', { code: 'SPACE_ENTRY_INVALID' }); if (reference)
      grounds.push({ reference, quotation }); };
    // The first source may be an original picked by name; a reference typed beside it wins (issue 213).
    for (let i = 0; i < 100; i++)
      addGround(get('ground_' + i) || (i === 0 ? get('source_pick_0') : ''), get('quotation_' + i));
    if (!values.has('ground_0'))
      addGround(get('ground'), get('quotation'));
    await spaces.write(ctx.principal, { path, kind: get('kind'), statement: get('statement'), data: get('data') ? JSON.parse(get('data')) : {}, applicability: get('applicability') ? JSON.parse(get('applicability')) : null, grounds, ...(get('expected_version') ? { expected_version: get('expected_version') } : {}), ...(get('replaces') ? { replaces: get('replaces') } : {}), reason: get('reason') || '我的条目写入' }, null, space);
  }
  else if(action==='import-source'){if(!upload)throw new TypeError('original required');const artifact=await spaces.importFile(ctx.principal,upload.bytes,upload.mediaType,upload.name,get('path')||'/');const originals=await spaces.archive(ctx.principal,{scope:'personal',path:get('path')||'/'});const selected=originals.items.find(row=>row.body.artifact===artifact.digest);return '/console/knowledge?'+new URLSearchParams({view:'sources',scope:'personal',space:ctx.principal.id,path:get('path')||'/',...(selected?{source:selected.record}:{})});}
  else if(action==='save-source'){const saved=await spaces.archiveSource(ctx.principal,{artifact:get('artifact'),space:get('space'),path:get('path')||'/',message:get('message')});return '/console/knowledge?'+new URLSearchParams({view:'sources',scope:saved.space==='team'?'team':'personal',space:saved.space,path:saved.path,source:saved.record});}
  else if(action==='attribute-source'){const result=await spaces.attributeSource(ctx.principal,get('source'),get('artifact'));return '/console/knowledge/source?'+new URLSearchParams({sha256:result.sha256,artifact:result.artifact});}
  else if(action==='share'){ctx.feedback=shareFeedback([await spaces.share(ctx.principal,{root:get('root'),path,entry:get('entry'),...(get('team_path')?{team_path:get('team_path')}:{})},null)]);return '/console/knowledge/submissions';}
  else if (action === 'directory')
    await spaces.directory(ctx.principal, path, space);
  else if (isKnowledgeGrantAction(action)) {
    const audience = KnowledgeGranteeSchema.parse(get('audience'));
    const member = get('member_id') || (get('member') ? (await ctx.deps.records.principals.findByName(get('member')))?.id : null);
    await spaces.grant(ctx.principal, { path, audience, member: member ?? null, revoke: action === 'revoke' });
  }
  else if (action === 'withdraw')
    await spaces.withdraw(ctx.principal, get('entry'), space);
  else if (action === 'import') {
    if (!upload)
      throw new KnowledgeError('请选择原文文件', { code: 'SPACE_ENTRY_INVALID' });
    await spaces.importFile(ctx.principal, upload.bytes, upload.mediaType, upload.name, path);
  }
  else if (action === 'quota') {
    if (!ctx.admin)
      throw new KnowledgeError('对象不存在或无权读取', { code: 'SOURCE_UNAVAILABLE' });
    let bytes:number;try{bytes=parseCapacity(get('amount'),get('unit'));}catch(error){throw new KnowledgeError(error instanceof Error?error.message:'容量格式不正确',{code:'SPACE_ENTRY_INVALID'});}
    await spaces.setCapacity(ctx.principal, get('space'), bytes);
    return get('space')==='team'?'/console/team':'/console/team/' + encodeURIComponent(get('space'));
  }
  else
    throw new KnowledgeError('对象不存在或无权读取', { code: 'SOURCE_UNAVAILABLE' });
  return '/console/knowledge/space?' + new URLSearchParams({ space: isKnowledgeGrantAction(action) || action === 'import' ? ctx.principal.id : space, path });
}
/** What changed from one entry version to the next, in the design system's words. */
function changeText(body:SpaceEntryView['body'],previous:SpaceEntryView['body']|null):string{
  if(!previous)return body.shared_from?'分享到公共空间':'新建了条目';
  const changed=[...(body.content.statement!==previous.content.statement||body.content.kind!==previous.content.kind?['内容']:[]),...(JSON.stringify(body.grounds)!==JSON.stringify(previous.grounds)?['来源']:[]),...(JSON.stringify(body.content.data)!==JSON.stringify(previous.content.data)||JSON.stringify(body.content.applicability)!==JSON.stringify(previous.content.applicability)?['适用条件']:[])];
  return changed.length?'更新了'+changed.join('和'):'重新保存了条目';
}
const VERSION_LINES=20;
/**
 * One line per version of an entry, newest first, following `replaces` back through the same snapshot: who, which client
 * (as recorded, shown to the writer and administrators like the provenance card), when, and what changed.
 */
async function entryVersionLines(ctx:PageContext,spaces:NonNullable<PageContext['deps']['knowledge']['spaces']>,entry:SpaceEntryView):Promise<{text:Html;time:Html}[]>{
  const chain:SpaceEntryView['body'][]=[entry.body];
  const rows=(await spaces.version(entry.root))?.body.entries??[];
  for(let replaced=entry.body.replaces;replaced&&chain.length<VERSION_LINES;){
    const row=rows.find(candidate=>candidate.entry===replaced);if(!row)break;
    const older=await spaces.entry(ctx.principal,entry.root,row.path,row.entry);if(!older)break;
    chain.push(older.body);replaced=older.body.replaces;
  }
  return Promise.all(chain.map(async(body,index)=>{
    const client=body.by===ctx.principal.id||ctx.admin?html` · ${evidence(await entryClientName(ctx,body))}`:html``;
    return {text:html`<b>${evidence(await ctx.userName(body.by))}</b>${client} ${changeText(body,chain[index+1]??null)}`,time:timestamp(body.at)};
  }));
}
const REPLACEMENT_SCAN=1000;
/** The entry that replaced `digest`: the one whose `replaces` names it, looked for in its folder first. */
async function replacementOf(ctx:PageContext,spaces:NonNullable<PageContext['deps']['knowledge']['spaces']>,version:{root:string;body:{entries:readonly {path:string;entry:string}[]}},digest:string):Promise<{path:string;entry:string}|null>{
  const others=version.body.entries.filter(row=>row.entry!==digest);
  const own=others.filter(row=>(version.body.entries.find(r=>r.entry===digest)?.path??'')===row.path);
  for(const rows of [own,others.filter(row=>!own.includes(row)).slice(0,REPLACEMENT_SCAN)]){
    const views=await spaces.entries(ctx.principal,version.root,rows.map(row=>({path:row.path,entry:row.entry})));
    const found=views.find(view=>view?.body.replaces===digest);
    if(found)return {path:found.row.path,entry:found.row.entry};
  }
  return null;
}
export function spaceActionFailure(ctx: PageContext, error: unknown): PageResult {
  if (error instanceof KnowledgeError && error.code === 'SOURCE_UNAVAILABLE')
    return neutralPage(ctx);
  const message = error instanceof KnowledgeError || error instanceof RecordsError&&(error.code==='SYNC_MODE_LOCAL'||error.code==='SYNC_EPOCH_CHANGED'||error.code==='SYNC_VERSION_CONFLICT') ? error.message : error instanceof z.ZodError || error instanceof SyntaxError ? '条目或表单格式不正确' : null;
  if (message === null)
    throw error;
  return { status: 400, body: page(ctx.chrome('知识操作未完成', { active: 'knowledge' }), html`${capacityError(error) ?? errorLine(message)}<p>${link('/console/knowledge', '返回知识库')}</p>`) };
}

export async function shareHistoryPage(ctx:PageContext):Promise<PageResult>{
 const spaces=ctx.deps.knowledge.spaces;if(!spaces)return neutralPage(ctx);const history=await spaces.shareHistory(ctx.principal,ctx.url.searchParams.get('cursor'));
 const lines=await shareLines(ctx,history.items);
 const list=lines.length===0?box(null,emptyBlock(NO_TEAM_SHARES,{card:true})):box(null,listTable(lines,[
  {head:'条目',min:'md',cell:({title,href})=>href===undefined?title:html`<a href="${href}">${title}</a>`},
  {head:'结果',nowrap:true,cell:({status})=>status},
  {head:'公共空间文件夹或原因',cell:({place})=>place},
  {head:'提交时间',nowrap:true,cell:({at})=>timestamp(at)},
 ]),{flush:true,...(history.next?{foot:link('/console/knowledge/submissions','更早的记录',{cursor:history.next})}:{})});
 return {status:200,body:page(ctx.chrome('分享到公共空间记录',{active:'knowledge',crumbs:[{href:'/console/knowledge',label:'知识库'}],hint:'每次提交的检查结果；没有通过时原条目保留，可以改好再提交。'}),await spaceLayout(ctx,pageLayout(list,{inspector:null})))};
}
