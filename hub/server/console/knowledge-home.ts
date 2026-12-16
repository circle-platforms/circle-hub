// The knowledge place: what is readable in the chosen scope, and beside it the product knowledge, the reader's own space with
// its room and its sync, the knowledge bases the reader built, and what became of his shares.
import type {KnowledgeSearchScope,KnowledgeEntryStatus} from '../../../contracts/generated/vocabulary.ts';
import {flowKindLabel} from '../../knowledge/api.ts';
import {capacityMeter} from './capacity.ts';
import {filterField,filterForm} from './components.ts';
import {warmUsers,type PageContext} from './context.ts';
import {emptyAction,emptyBlock,html,href,link,pageLayout,type EmptyState,type Html} from './html.ts';
import {knowledgeSearchScopeLabel,knowledgeState,timestamp} from './knowledge-display.ts';
import {PRODUCT_SOURCES_PATH,currentAudience,knowledgeTabs,productKnowledge,selectedScope,spaceLayout,type ProductKnowledge} from './space-layout.ts';
import {directoryName} from './audience.ts';
import {personalLocal,personalSync,syncSelected,type PersonalSync} from './personal-sync.ts';
import {actionLink,evidence,facts} from './presentation.ts';
import {shareLines} from './sharing-history.ts';
import {spaceCapacityDialog} from './space-capacity.ts';
import {board,box,button,count,differ,icon,listTable,rowList,when} from './ui.ts';
import { BASE } from 'circle-design/base';
import { controlClass } from 'circle-design/components/text-field';
import { toolbarClass, TOOLBAR_PARTS } from 'circle-design/components/toolbar';

const BESIDE=6;
const productName=({title,line}:ProductKnowledge):string=>line===null?title:`${title} ${line}`;
const productHref=({path}:ProductKnowledge):string=>href('/console/knowledge/space',{space:'team',path,scope:'team'});

/** What appears in an empty scope, and the one action that fills it (none for a reader who cannot write there). */
function noEntries(ctx:PageContext,scope:KnowledgeSearchScope,local:boolean):EmptyState{
 const create=emptyAction('/console/knowledge/space','新建',{space:ctx.principal.id,path:'/',edit:'1',scope:'personal'});
 if(scope==='team')return {title:'公共空间还没有知识',text:'成员分享的条目和管理员导入的知识列在这里。',action:ctx.admin?emptyAction('/console/operations/knowledge','导入公共知识'):emptyAction('/console/knowledge','打开我的知识',{scope:'personal'})};
 if(scope==='shared')return {title:'还没有与我共享的知识',text:'其他成员把文件夹分享给我后，其中的条目列在这里。'};
 if(scope==='personal')return {title:'我的知识还没有条目',text:'新建一条知识，或导入文件后从中摘录；每条知识都附带来源。',...(local?{}:{action:create})};
 return {title:'还没有可读的知识',text:'我的、公共空间和别人分享给我的知识都列在这里。',...(local?{}:{action:create})};
}

interface Entry {statement:string;to:string;place:string;audience:string;status:KnowledgeEntryStatus;at:string}
async function entries(ctx:PageContext,scope:KnowledgeSearchScope):Promise<{rows:Entry[];total:number}>{
 const recent=await ctx.deps.knowledge.spaces!.recent(ctx.principal,scope,100),memo=new Map<string,ReturnType<typeof currentAudience>>();
 const audienceOf=(space:string,path:string)=>{const key=`${space}\0${path}`;return memo.get(key)??memo.set(key,currentAudience(ctx,space,path)).get(key)!;};
 await warmUsers(ctx,recent.items.filter(({body})=>body.space!==ctx.principal.id&&body.space!=='team').map(({body})=>body.space));
 const rows=await Promise.all(recent.items.map(async({body,row})=>{
  const space=body.space,group=space===ctx.principal.id?'personal':space==='team'?'team':'shared';
  return {statement:body.content.statement,to:href('/console/knowledge/space',{space,path:row.path,entry:row.entry,scope}),status:row.status,at:body.at,audience:(await audienceOf(space,row.path)).text,
   place:[...(group===scope?[]:[knowledgeSearchScopeLabel(group)]),...(group==='shared'?[await ctx.userName(space)]:[]),...(row.path==='/'?[]:[directoryName(row.path)])].join(' › ')};
 }));
 return {rows,total:recent.total};
}

const entriesCard=(title:string,{rows,total}:{rows:readonly Entry[];total:number}):Html=>box({title,meta:`${count(total)} 条`},listTable(rows,[
 {head:'条目',min:'md',cell:({statement,to})=>html`<a href="${to}">${evidence(statement)}</a>`},
 {head:'位置',cell:({place})=>evidence(place),skip:rows.every(({place})=>place==='')},
 {head:'分享范围',nowrap:true,cell:({audience})=>audience,skip:!differ(rows,({audience})=>audience)},
 {head:'状态',nowrap:true,cell:({status})=>knowledgeState(status)},
 {head:'更新',nowrap:true,cell:({at})=>timestamp(at)},
],{to:({to})=>to,name:'knowledge'}),{flush:true});

/** The product knowledge by version, in the main column with the build it was made from and since when. */
async function productsCard(ctx:PageContext,products:readonly ProductKnowledge[]):Promise<Html>{
 const rows=await Promise.all(products.map(async product=>{
  const current=product.line===null?null:await ctx.deps.knowledge.currentRoot(product.product,product.line);
  return {lead:icon('book'),title:productName(product),href:productHref(product),facts:current===null?[]:[`构建 ${current.build.name}`],...(current===null?{}:{time:when(current.produced_at)})};
 }));
 return box({title:'产品知识',meta:`${count(products.length)} 个版本`},rowList(rows,{label:'产品知识',lined:true,flush:true}),{flush:true,...(ctx.admin?{foot:link(PRODUCT_SOURCES_PATH,'产品知识来源')}:{})});
}

function productsBeside(products:readonly ProductKnowledge[]):Html|''{
 if(products.length===0)return '';
 return box({title:'产品知识',meta:`${count(products.length)} 个版本`},rowList(products.slice(0,BESIDE).map(product=>({lead:icon('book'),title:productName(product),href:productHref(product)})),{label:'产品知识',lined:true,flush:true}),
  {flush:true,...(products.length>BESIDE?{foot:link('/console/knowledge','查看全部产品知识',{scope:'team'})}:{})});
}

async function sharesBeside(ctx:PageContext):Promise<Html|''>{
 const history=await ctx.deps.knowledge.spaces!.shareHistory(ctx.principal);
 if(history.items.length===0)return '';
 const rows=(await shareLines(ctx,history.items.slice(0,BESIDE))).map(({title,href:to,at,status,place})=>({title,...(to===undefined?{}:{href:to}),facts:[place,timestamp(at)],state:status}));
 return box({title:'分享到公共空间记录'},rowList(rows,{label:'分享到公共空间记录',lined:true,flush:true}),{flush:true,foot:link('/console/knowledge/submissions','查看全部记录')});
}

/** The knowledge bases the reader built with a workflow: his own only, whoever else may use them. */
async function basesBeside(ctx:PageContext):Promise<Html|''>{
 const own=(await ctx.deps.knowledge.flows?.list(ctx.principal)??[]).filter(({flow})=>flow.maintainer===ctx.principal.id);
 if(own.length===0)return '';
 return box({title:'我建的知识库',meta:`${count(own.length)} 个`},rowList(own.map(({flow,visibility})=>({lead:icon('book'),title:evidence(flow.title),facts:[flowKindLabel(flow.source.kind),visibility==='public'?'大家都能用':'只有自己能用']})),{label:'我建的知识库',lined:true,flush:true}),{flush:true});
}

/** The reader's own space: its room, how it is synced. */
async function spaceCard(ctx:PageContext,sync:PersonalSync|null):Promise<Html>{
 const usage=await ctx.deps.knowledge.spaces!.usage(ctx.principal);
 return box({title:'我的空间'},html`<div class="hub-stack">${capacityMeter(usage,'personal')}${sync===null?'':facts(sync.facts)}</div>`,sync===null?{}:{foot:html`<a href="${sync.settings}">更改同步方式</a>`});
}

async function teamRoom(ctx:PageContext):Promise<Html|''>{
 if(!ctx.admin)return '';
 const usage=await ctx.deps.knowledge.spaces!.usage(ctx.principal,'team').catch(()=>null);
 return usage===null?'':html`${box({title:'空间'},capacityMeter(usage,'team'),{foot:html`<a href="#adjust-team-capacity">调整容量…</a>`})}${await spaceCapacityDialog(ctx,'team',usage)}`;
}

/** The knowledge home: the entries readable in the chosen scope. */
export async function knowledgeHome(ctx:PageContext):Promise<Html>{
 const scope=selectedScope(ctx),own=scope==='personal',mine=own||scope==='all',team=scope==='team';
 const [local,sync,list,products]=await Promise.all([personalLocal(ctx),mine?personalSync(ctx):null,entries(ctx,scope),scope==='all'||team?productKnowledge(ctx):[]]);
 const selected=syncSelected(ctx)&&mine&&sync!==null;
 const title=team?'成员分享的知识':scope==='all'?'最近更新':knowledgeSearchScopeLabel(scope);
 const main=html`${selected||sync===null?'':sync.attention}${team&&products.length>0?await productsCard(ctx,products):''}${list.rows.length>0?entriesCard(title,list):team&&products.length>0?'':box(null,emptyBlock(noEntries(ctx,scope,local),{card:true}))}`;
 const side=selected?[]:own?[await spaceCard(ctx,sync),await basesBeside(ctx),await sharesBeside(ctx)]:team?[await teamRoom(ctx)]:scope==='all'?[productsBeside(products),await sharesBeside(ctx)]:[];
 const search=filterForm('/console/search',html`<input type="hidden" name="scope" value="${scope}">${filterField('关键词',html`<input class="${controlClass()}" name="q" required maxlength="200">`,{grow:true})}`,'搜索');
 const at={space:ctx.principal.id,path:'/',scope};
 const actions=own&&!local?html`<div class="${BASE.actions}">${actionLink(href('/console/knowledge/space',at)+'#import-knowledge','导入我的知识…')}${actionLink(href('/console/knowledge/space',at)+'#grant-knowledge','分享…')}${button('/console/knowledge/space','新建',{primary:true,params:{...at,edit:'1'}})}</div>`:team&&ctx.admin?button('/console/operations/knowledge','导入公共知识',{primary:true}):html``;
 const content=html`<div class="${toolbarClass()}"><div class="${TOOLBAR_PARTS.row}">${knowledgeTabs(ctx)}${search}</div></div>${board(main,side)}`;
 return spaceLayout(ctx,pageLayout(content,{inspector:selected?sync.pane:null,actions,detail:selected,back:{href:href('/console/knowledge',{scope}),label:'返回知识库'}}));
}
