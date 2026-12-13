import {personalLocal,personalSyncNotice,syncSelected} from './personal-sync.ts';
import {uiLabelOf} from '../../../contracts/generated/vocabulary.ts';
import {capacityMeter} from './capacity.ts';
import {html,href,link,table,pageLayout,emptyAction,type Html} from './html.ts';
import { count, filterField, filterForm } from './components.ts';
import { actionLink, evidence } from './presentation.ts';
import {box,button} from './ui.ts';
import {knowledgeSearchScopeLabel,knowledgeState,timestamp} from './knowledge-display.ts';
import {sharingRows} from './sharing-history.ts';
import {NO_TEAM_SHARES} from './feedback.ts';
import type {EmptyState} from './html.ts';
import { BASE } from 'circle-design/base';
import { controlClass } from 'circle-design/components/text-field';
import { toolbarClass, TOOLBAR_PARTS } from 'circle-design/components/toolbar';

/** What appears in an empty scope, and the one action that fills it (none for a reader who cannot write there). */
function noEntries(ctx:PageContext,scope:string,local:boolean):EmptyState{
 const create=emptyAction('/console/knowledge/space','新建',{space:ctx.principal.id,path:'/',edit:'1',scope:'personal'});
 if(scope==='team')return {title:'公共空间还没有知识',text:'成员分享到公共空间的条目和管理员导入的知识列在这里。',action:ctx.admin?emptyAction('/console/operations/knowledge','导入公共知识'):emptyAction('/console/knowledge','打开我的知识',{scope:'personal'})};
 if(scope==='shared')return {title:'还没有与我共享的知识',text:'其他成员把文件夹分享给我后，其中的条目列在这里。'};
 if(scope==='personal')return {title:'我的知识还没有条目',text:'新建一条知识，或导入文件后从中摘录；每条知识都附带来源。',...(local?{}:{action:create})};
 return {title:'还没有可读的知识',text:'我的、公共空间和别人分享给我的知识都列在这里。',...(local?{}:{action:create})};
}
import { warmUsers, type PageContext } from './context.ts';
import {currentAudience,inScope,knowledgeContext,knowledgeGuide,knowledgeTabs,selectedScope,spaceLayout} from './space-layout.ts';
import {containsDirectory,directoryName} from './audience.ts';
/** The knowledge home: the entries readable in the chosen scope, and under 全部 what the reader shared to the team. */
export async function knowledgeHome(ctx:PageContext):Promise<Html>{
 const spaces=ctx.deps.knowledge.spaces!; const scope=selectedScope(ctx);
 const [local,syncPanel,recent,history,capacity]=await Promise.all([
  personalLocal(ctx),
  scope==='personal'||scope==='all'?personalSyncNotice(ctx):Promise.resolve(html``),
  spaces.recent(ctx.principal,scope,100),
  spaces.shareHistory(ctx.principal),
  scope==='personal'?spaces.usage(ctx.principal):Promise.resolve(null),
 ]);
 const selectedSync=syncSelected(ctx)&&(scope==='personal'||scope==='all');
 const audienceMemo=new Map<string,ReturnType<typeof currentAudience>>();
 const audienceOf=(space:string,path:string)=>{const key=`${space}\0${path}`;return audienceMemo.get(key)??audienceMemo.set(key,currentAudience(ctx,space,path)).get(key)!;};
 await warmUsers(ctx,recent.items.filter(e=>e.body.space!==ctx.principal.id&&e.body.space!=='team').map(e=>e.body.space));
 const rows=await Promise.all(recent.items.map(async entry=>{
  const space=entry.body.space,path=entry.row.path;
  const audience=await audienceOf(space,path);
  const group=space===ctx.principal.id?'personal':space==='team'?'team':'shared';
  const location=[knowledgeSearchScopeLabel(group),...(group==='shared'?[await ctx.userName(space)]:[]),...(path==='/'?[]:[directoryName(path)])].join(' › ');
  return {at:entry.body.at,cells:[link('/console/knowledge/space',evidence(entry.body.content.statement),{space,path,entry:entry.row.entry,scope}),location,audience.text,knowledgeState(entry.row.status),timestamp(entry.body.at)]};
 }));
 const search=filterForm('/console/search', html`<input type="hidden" name="scope" value="${scope}">${filterField('关键词',html`<input class="${controlClass()}" name="q" required maxlength="200">`,{grow:true})}`, '搜索');
 const controls=scope==='personal'&&!local?html`<div class="${BASE.actions}">${button('/console/knowledge/space','导入我的知识',{params:{space:ctx.principal.id,path:'/',import:'1',scope},hint:'上传本人原文进入私人空间'})}${actionLink('/console/knowledge/space?'+new URLSearchParams({space:ctx.principal.id,path:'/',scope})+'#grant-knowledge','分享…')}${button('/console/knowledge/space','新建',{primary:true,params:{space:ctx.principal.id,path:'/',edit:'1',scope}})}</div>`:scope==='team'&&ctx.admin?button('/console/operations/knowledge','导入公共知识',{primary:true}):html``;
 const submissions=box({title:'分享到公共空间记录',hint:'显示本人提交的检查结果；我的原条目与分享保留'},table(['条目','提交时间','结果','公共空间位置或原因'],await sharingRows(ctx,history.items),NO_TEAM_SHARES,undefined,undefined,{flush:true}),{flush:history.items.length>0});
 // One list per page (decision 151): what is readable in this scope, newest change first, with its count in the head. No
 // side pane repeats the list; the pane is only the place where the sync setting opens.
 const list=box({title:scope==='all'?'最近变化':knowledgeSearchScopeLabel(scope),meta:`${count(recent.total)} 条`,hint:'按当前分享权限列出可读条目；时间为条目自身的写入时间'},table(['条目','位置','分享范围','状态','更新'],rows.map(row=>row.cells),noEntries(ctx,scope,local),'knowledge',undefined,{flush:true}),{flush:rows.length>0});
 const content=html`<div class="${toolbarClass()}"><div class="${TOOLBAR_PARTS.row}">${knowledgeTabs(ctx)}${search}</div></div>${knowledgeContext(ctx,uiLabelOf('knowledge_view','knowledge'))}${knowledgeGuide()}${selectedSync?'':syncPanel}${capacity?capacityMeter(capacity,'personal'):''}${list}${scope==='all'?submissions:''}`;
 return spaceLayout(ctx,pageLayout(content,{inspector:selectedSync?syncPanel:null,actions:controls,detail:selectedSync,back:{href:href('/console/knowledge',{scope}),label:'返回知识库'}}));
}
