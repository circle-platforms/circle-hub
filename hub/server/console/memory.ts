import {personalLocal,personalSync,checkPersonalFormEpoch,syncSelected} from './personal-sync.ts';
import {capacitySize} from './capacity.ts';
// Memory uses the existing password session and form boundary, independently of knowledge grants.
import {uiLabelOf,KnowledgeGranteeSchema,isKnowledgeGrantAction,type KnowledgeSearchScope,type MemoryAction,type KnowledgeSpaceKind} from '../../../contracts/generated/vocabulary.ts';
import {MemoryShareBody} from '../../../contracts/src/memory.ts';
import {Sha256} from '../../../contracts/src/common.ts';
import {KnowledgeError} from '../../knowledge/api.ts';
import {newId,AccessError} from '../../records/api.ts';
import {asChild,fromDesign,html,link,page,pageLayout,pre,emptyAction,emptyBlock,type EmptyState,type Html} from './html.ts';
import {board,box,button,count,differ,listTable} from './ui.ts';
import {evidence,facts,panel as card,field as inputField,actionLink,confirmation,dialog,versionList} from './presentation.ts';
import { fieldGrid, postForm, selectControl, submitButton, wideField } from './components.ts';
import {exactSize,memoryState,number,timestamp,versionLabel} from './knowledge-display.ts';
import { type PageContext, type PageResult, neutralPage } from './context.ts';
import {currentAudience,knowledgeHint,knowledgeTabs,selectedScope,spaceLayout} from './space-layout.ts';
import {MARKDOWN_FIELD} from './form-recovery.ts';
import {containsDirectory,directoryName} from './audience.ts';
import {grantDialog,checkTable,grantPreviewLocation} from './grant-dialog.ts';
import { FORM_PARTS } from 'circle-design/components/form';
import { INSPECTOR_PARTS, inspectorHead } from 'circle-design/components/inspector';

type MemoryItem=Awaited<ReturnType<NonNullable<PageContext['deps']['knowledge']['memory']>['items']>>[number];

const location=(parameters:Record<string,string|undefined>={})=>'/console/knowledge?'+new URLSearchParams({view:'memory',...Object.fromEntries(Object.entries(parameters).filter((pair):pair is [string,string]=>pair[1]!==undefined))});
function form(ctx: PageContext, action: string, fields: Html, label: string, disabled = false, danger = false, back?: string): Html {
  const isDanger = danger || action === 'revoke';
  if (back) {
    return postForm({
      action: `/console/knowledge/do/memory-${action}`,
      csrf: ctx.csrf ?? '',
      fields,
      personalEpoch: ctx.personalEpoch,
      extra: ' data-memory-editor',
      actions: html`<div class="${FORM_PARTS.actions}">${actionLink(back, '取消并返回')}${submitButton(label, { danger: isDanger, disabled })}</div>`,
    });
  }
  return postForm({
    action: `/console/knowledge/do/memory-${action}`,
    csrf: ctx.csrf ?? '',
    fields,
    submit: label,
    disabled,
    danger: isDanger,
    personalEpoch: ctx.personalEpoch,
  });
}
const field=inputField;
const memoryLabel=()=>uiLabelOf('knowledge_view','memory');
const actionLabel=(action:MemoryAction)=>uiLabelOf('memory_action',action);

export async function memoryPage(ctx:PageContext):Promise<PageResult>{
 ctx.personalEpoch=(await ctx.deps.records.personalSync?.state(ctx.principal))?.epoch;
 const memory=ctx.deps.knowledge.memory;if(!memory)return neutralPage(ctx);
 const local=await personalLocal(ctx);
 const scope=selectedScope(ctx),document=ctx.url.searchParams.get('document'),version=ctx.url.searchParams.get('version');
 if(document&&!Sha256.safeParse(document).success||version&&!Sha256.safeParse(version).success)return neutralPage(ctx);
 const tabs=knowledgeTabs(ctx);
 let result=html``;
 const receipt=ctx.url.searchParams.get('receipt');
 if(receipt){
  const record=Sha256.safeParse(receipt).success?await ctx.deps.records.store.get(receipt):null;
  const parsed=record?.kind==='memory_share'?MemoryShareBody.safeParse(record.body):null;
  if(!parsed?.success||parsed.data.by!==ctx.principal.id&&!ctx.admin)return neutralPage(ctx);
  const body=parsed.data;
  result=card({title:uiLabelOf('knowledge_share_status',body.status),hint:'私人原文与分享保留；确认时重新检查，检查记录保留实际结果'},html`<p>${body.code??''} ${evidence(body.message)}</p>${body.team_document?link(location({scope:'team',document:body.team_document}),memoryLabel()+' · '+actionLabel('share')):''}`);
 }
 let content:Html;
 if(document){
  const doc=await memory.read(ctx.principal,document,version??undefined),own=doc.space===ctx.principal.id,editable=(own||doc.space==='team'&&ctx.admin)&&doc.version===doc.current_version;
  if(editable&&ctx.url.searchParams.get('edit')==='1')return {status:200,body:page(ctx.chrome('编辑记忆',{active:'knowledge'}),await spaceLayout(ctx,pageLayout(memoryEditor(ctx,doc.space==='team'?'team':'personal',doc),{inspector:null})))};
  const audience=await currentAudience(ctx,doc.space,doc.path,false,undefined,true);
  const toggleForm=form(ctx,'write',html`<input type="hidden" name="space" value="${doc.space==='team'?'team':'personal'}"><input type="hidden" name="document" value="${document}"><input type="hidden" name="expected_version" value="${doc.current_version}"><input type="hidden" name="enabled" value="${doc.state==='enabled'?'false':'true'}"><input type="hidden" name="client_key" value="${newId('evt')}">`,actionLabel(doc.state==='enabled'?'disable_memory':'enable_memory'),false,doc.state==='enabled');
  const manage=html`<footer class="${INSPECTOR_PARTS.foot}">${own||doc.space==='team'&&ctx.admin?actionLink('#memory-versions','版本记录','ghost'):''}${editable?actionLink('#memory-toggle',doc.state==='enabled'?'停用…':'启用…',doc.state==='enabled'?'danger':'secondary'):''}${own?actionLink(location({scope,document,share:'1'}),'分享到公共空间…'):''}${editable?actionLink(location({scope,document,edit:'1'}),'编辑','primary'):''}</footer>${editable?confirmation('memory-toggle',doc.state==='enabled'?'停用记忆':'启用记忆',html`<p>${doc.state==='enabled'?'停用后不再用于新会话；已有版本保留。':'启用后可用于符合读取权限的会话。'}</p>`,toggleForm,{tone:doc.state==='enabled'?'danger':undefined}):''}`;
  const history=doc.current_version!==null&&(own||doc.space==='team'&&ctx.admin)?await memory.history(ctx.principal,document,ctx.url.searchParams.get('history_cursor')??undefined):null;
  const versions=history?card({title:actionLabel('history'),hint:'仅本人或管理员可浏览版本记录；切换版本不修改正文'},history.items.length===0?emptyBlock('没有记录'):versionList(actionLabel('history'),await Promise.all(history.items.map(async (row,index)=>({href:location({scope,document,version:row.version}),what:versionLabel('记忆版本',row.at,undefined,history.next?undefined:history.items.length-index),state:memoryState(row.state as typeof doc.state),who:html`${row.title} · ${exactSize(row.bytes)} · ${timestamp(row.at)} · 记录人 ${await ctx.userName(row.by)}`}))),{current:!ctx.url.searchParams.get('history_cursor'),older:history.next?{href:location({scope,document,history_cursor:history.next}),label:'更早的版本'}:undefined})):html``;
  let sharing=html``;
  if(own&&ctx.url.searchParams.get('share')==='1'){
   const target=ctx.url.searchParams.get('team_path')??doc.path,key=ctx.url.searchParams.get('client_key')??newId('evt');
   const plan=await memory.share(ctx.principal,{document,version:doc.current_version,team_path:target,client_key:key,check_only:true});
   sharing=card({title:actionLabel('share_preview'),hint:'私人原文和分享设置保留；公共空间副本独立。预检不写记录，确认时重查管理员停用、大小、凭据和公共空间修改'},html`${plan.effect?html`<p>${uiLabelOf('memory_share_effect',plan.effect).replace('{title}',plan.title)}</p>`:''}<p>我的：保留不变 · ${audience.text}</p><p>公共空间：${uiLabelOf('audience_scope','team')}</p><form method="get" action="/console/knowledge"><input type="hidden" name="view" value="memory"><input type="hidden" name="document" value="${document}"><input type="hidden" name="share" value="1"><input type="hidden" name="client_key" value="${key}">${field('公共空间文件夹',html`<input name="team_path" value="${plan.target_path??''}" maxlength="2000">`)}${submitButton('重新预检', { secondary: true })}</form>${checkTable(plan.checks)}${form(ctx,'share',html`<input type="hidden" name="document" value="${document}"><input type="hidden" name="version" value="${doc.current_version}"><input type="hidden" name="team_path" value="${plan.target_path??''}"><input type="hidden" name="client_key" value="${key}">`,'确认分享到公共空间',!plan.ok)}`);
  }
  const editor=editable&&ctx.url.searchParams.get('edit')==='1'?memoryEditor(ctx,doc.space==='team'?'team':'personal',doc):html``;
  const head=fromDesign(inspectorHead({kind:memoryLabel(),state:asChild(memoryState(doc.state)),title:asChild(evidence(doc.title)),facts:asChild(html`${directoryName(doc.path)} · ${timestamp(doc.updated_at)}`)}));
  const body=html`${result}${head}${facts([['分享范围',html`${audience.text}${audience.inherited.map(path=>html` · 同文件夹设置 · ${directoryName(path)}`)}`],['大小',exactSize(doc.bytes)]])}${pre(doc.markdown)}${editor}${sharing}${history?dialog('memory-versions','版本记录',versions):''}${manage}`;
  const docs=await memory.items(ctx.principal,scope);
  content=pageLayout(html`${tabs}${await memoryList(ctx,scope,docs,document)}`,{inspector:html`<div class="hub-stack" data-area-content data-inspector-content>${body}</div>`,detail:true,back:{href:location({scope}),label:'返回列表'}});
 }else{
  const owner=ctx.url.searchParams.get('space'),path=ctx.url.searchParams.get('path')??'/';
  const documents=(await memory.items(ctx.principal,scope)).filter(doc=>(!owner||doc.space===owner)&&containsDirectory(path,doc.path));
  const team=scope==='team',canWrite=!local&&(scope==='personal'||scope==='all')||team&&ctx.admin;
  const usage=scope==='personal'||team&&ctx.admin?await memory.usage(ctx.principal,team?'team':ctx.principal.id):null;
  if(canWrite&&ctx.url.searchParams.get('edit')==='1')return {status:200,body:page(ctx.chrome('新建记忆',{active:'knowledge'}),await spaceLayout(ctx,pageLayout(memoryEditor(ctx,team?'team':'personal'),{inspector:null})))};
  const controls=canWrite?button(location({scope:team?'team':'personal',edit:'1'}),actionLabel('create'),{primary:true}):html``;
  let grant=html``;
  if(scope==='personal'&&!local){
   const audience=await currentAudience(ctx,ctx.principal.id,path,false,undefined,true);
   grant=await grantDialog(ctx,{id:'memory-grants',trigger:false,current:audience.text,content:directoryName(path)+' · 只读，含全部子文件夹',checks:await memory.precheckGrant(ctx.principal,path),grants:(await memory.grants(ctx.principal)).filter(g=>containsDirectory(g.path,path)),fields:html`<input type="hidden" name="path" value="${path}">`,form:(action,fields,label,disabled)=>form(ctx,action,fields,label,disabled)});
  }
  const sync=scope==='personal'||scope==='all'?await personalSync(ctx):null,selectedSync=syncSelected(ctx)&&sync!==null;
  const create:EmptyState={title:'还没有记忆',text:'客户端会话写入的和在这里新建的记忆列在这里；启用的记忆可用于新会话。',...(canWrite?{action:emptyAction(location({scope:team?'team':'personal',edit:'1'}),actionLabel('create'))}:{})};
  const room=usage?[[uiLabelOf('memory_field','active_documents'),html`${number(usage.activeDocuments)} / ${number(usage.limits.spaceDocuments)} 篇`],[uiLabelOf('memory_field','active_content'),html`${capacitySize(usage.active)} / ${capacitySize(usage.limits.spaceBytes)}`]] as const:[];
  const beside=selectedSync||room.length+(scope==='personal'&&sync?1:0)===0?'':box({title:team?'空间':'我的空间',hint:'只有启用的记忆占用这里的额度；停用的和旧版本计入私人空间的容量。'},facts([...room,...(sync&&scope==='personal'?sync.facts:[])]),sync&&scope==='personal'?{foot:html`<a href="${sync.settings}">更改同步方式</a>`}:{});
  const list=documents.length===0?box(null,emptyBlock(create,{card:true})):await memoryList(ctx,scope,documents);
  content=pageLayout(html`${tabs}${board(html`${result}${selectedSync||!sync?'':sync.attention}${canWrite&&ctx.url.searchParams.get('edit')==='1'?memoryEditor(ctx,team?'team':'personal'):''}${list}`,[beside])}${grant}`,{...(selectedSync?{inspector:sync.pane,detail:true,back:{href:location({scope}),label:'返回记忆'}}:{}),actions:html`${scope==='personal'&&!local?actionLink('#memory-grants','分享…'):''}${controls}`});
 }
 // The three views are tabs of one place: the place's name is the title, the tab says which view.
 return {status:200,body:page(ctx.chrome('知识库',{active:'knowledge',hint:knowledgeHint()}),await spaceLayout(ctx,content))};
}

async function memoryList(ctx:PageContext,scope:KnowledgeSearchScope,documents:readonly MemoryItem[],selected?:string):Promise<Html>{
 const rows=await Promise.all(documents.map(async doc=>({doc,audience:(await currentAudience(ctx,doc.space,doc.path,false,undefined,true)).text,to:location({scope,document:doc.document})})));
 return box({title:memoryLabel(),meta:`${count(rows.length)} 篇`,hint:'分享给其他账户的记忆只能查看，不自动加载到其会话。'},listTable(rows,[
  {head:'标题',min:'sm',cell:({doc,to})=>html`<a href="${to}">${evidence(doc.title)}</a>`},
  {head:'位置',cell:({doc})=>directoryName(doc.path),skip:rows.every(({doc})=>doc.path==='/')},
  {head:'分享范围',nowrap:true,cell:({audience})=>audience,skip:!differ(rows,({audience})=>audience)&&rows.every(({doc})=>doc.space===ctx.principal.id)},
  {head:'状态',nowrap:true,cell:({doc})=>memoryState(doc.state)},
  {head:'更新',nowrap:true,cell:({doc})=>timestamp(doc.updated_at)},
 ],{to:({to})=>to,selected:rows.findIndex(({doc})=>doc.document===selected)}),{flush:true});
}

function memoryEditor(ctx:PageContext,space:KnowledgeSpaceKind,doc?:{document:string;current_version:string;title:string;path:string;markdown:string;state:string}):Html{
 const back=location({scope:ctx.url.searchParams.get('scope')??(space==='team'?'team':'personal'),document:doc?.document,version:ctx.url.searchParams.get('version')??undefined,path:ctx.url.searchParams.get('path')??undefined});
 return html`<section data-editor-foreground>${card({title:actionLabel(doc?'edit':'create'),hint:'正文可使用 Markdown 标记，按原文保存，页面不渲染也不转换格式；保存时检查大小，版本变化时拒绝覆盖'},form(ctx,'write',fieldGrid(html`<input type="hidden" name="space" value="${space}"><input type="hidden" name="document" value="${doc?.document??''}"><input type="hidden" name="expected_version" value="${doc?.current_version??''}"><input type="hidden" name="client_key" value="${newId('evt')}">${field('标题',html`<input name="title" value="${doc?.title??''}" required maxlength="300">`)}${field('文件夹',html`<input name="path" value="${doc?.path??ctx.url.searchParams.get('path')??'/'}" required maxlength="2000">`)}${field('状态',selectControl('enabled',[{value:'true',label:uiLabelOf('memory_status','enabled'),selected:doc?.state!=='disabled'},{value:'false',label:uiLabelOf('memory_status','disabled'),selected:doc?.state==='disabled'}]))}${wideField(field(MARKDOWN_FIELD.label,html`<textarea name="markdown" rows="8" required>${doc?.markdown??''}</textarea>`,MARKDOWN_FIELD.hint))}`,{single:true}),actionLabel('save'),false,false,back))}</section>`;
}

export async function performMemoryAction(ctx:PageContext,action:string,values:{get(key:string):string|null|undefined}):Promise<string>{
 const memory=ctx.deps.knowledge.memory;if(!memory)throw new AccessError('对象不存在或无权读取');
 const get=(key:string)=>values.get(key)??'';
 if(get('space')!=='team')await checkPersonalFormEpoch(ctx,get('personal_epoch'));
 if(action==='write'){
  const document=get('document'),enabled=get('enabled');
  const saved=await memory.write(ctx.principal,{space:get('space')||'personal',...(document?{document}:{}),expected_version:get('expected_version')||null,...Object.fromEntries(['title','path','markdown'].filter(key=>values.get(key)!==null&&values.get(key)!==undefined).map(key=>[key,get(key)])),...(enabled?{enabled:enabled==='true'}:{}),client_key:get('client_key')});
  return location({scope:saved.space==='team'?'team':'personal',document:saved.document});
 }
 if(isKnowledgeGrantAction(action)){
  if(action==='grant'&&get('preview_grant')==='1')return grantPreviewLocation('/console/knowledge',{view:'memory',scope:'personal',path:get('path')},'memory-grants',values);
  const audience=KnowledgeGranteeSchema.parse(get('audience')),member=get('member_id')||(get('member')?(await ctx.deps.records.principals.findByName(get('member')))?.id:null);
  if(audience==='member'&&!member)throw new KnowledgeError('对象不存在或无权读取',{code:'SOURCE_UNAVAILABLE'});
  await memory.grant(ctx.principal,{path:get('path'),audience,member:audience==='member'?member:null,revoke:action==='revoke'});
  return location({scope:'personal',path:get('path')});
 }
 if(action==='share'){
  const shared=await memory.share(ctx.principal,{document:get('document'),version:get('version'),...(get('team_path')?{team_path:get('team_path')}:{}),client_key:get('client_key')});
  return location({scope:'personal',document:get('document'),receipt:shared.record});
 }
 throw new AccessError('对象不存在或无权读取');
}
