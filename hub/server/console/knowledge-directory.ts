import {personalOriginCleared,clearedPersonalFolder} from './personal-origin.ts';
// Directory selection keeps immutable source addresses; every confirmation uses the normal sharing writer again.
import {z} from 'zod';
import {Sha256} from '../../../contracts/src/common.ts';
import {TreePath} from '../../../contracts/src/reference.ts';
import {uiLabelOf} from '../../../contracts/generated/vocabulary.ts';
import type {SpaceVersion} from '../../knowledge/api.ts';
import type {NodesPage} from '../../ports.ts';
import {KnowledgeError} from '../../knowledge/api.ts';
import {parseReference} from '../../refs/api.ts';
import {html,href,link,page,emptyAction,emptyBlock,type Html} from './html.ts';
import { checkedBar, nextPage, postForm, submitButton } from './components.ts';
import {shareFeedback} from './feedback.ts';
import {box,count,differ,icon,listTable,rowList} from './ui.ts';
import {evidence,panel as card} from './presentation.ts';
import {knowledgeState,timestamp} from './knowledge-display.ts';
import {containsDirectory} from './audience.ts';
import {productKnowledge,spaceLayout} from './space-layout.ts';
import {checkTable} from './grant-dialog.ts';
import { warmUsers, type PageContext, type PageResult, neutralPage } from './context.ts';
import { TABLE_PARTS } from 'circle-design/components/data-table';
import { controlClass } from 'circle-design/components/text-field';

export function existingTeamLink(reference:string):Html{
 const ref=parseReference(reference);
 return ref.scheme==='tree'?link('/console/knowledge/space','已有公共空间条目',{space:'team',root:ref.root,path:ref.path,entry:ref.entry}):html``;
}

/** A folder of the knowledge: the folders in it, then its own entries. */
export async function knowledgeDirectory(ctx:PageContext,nodes:NodesPage,version:SpaceVersion,space:string,own:boolean,showCitations:boolean):Promise<Html>{
 const spaces=ctx.deps.knowledge.spaces!,here=ctx.url.searchParams.get('path')??nodes.nodes[0]?.path??'/',scope=ctx.url.searchParams.get('scope');
 const node=nodes.nodes.find(({path})=>path===here)??nodes.nodes[0];
 if(node===undefined)return box(null,emptyBlock({title:'这个文件夹里没有可读的知识'},{card:true}));
 const product=version.body.products.some(mount=>containsDirectory(mount.path,node.path));
 const inside=(path:string)=>version.body.entries.filter(row=>containsDirectory(path,row.path)).length;
 const named=new Map((await productKnowledge(ctx)).flatMap(({path,title,line})=>[[path,line??'不分版本'],[path.split('/').slice(0,-1).join('/'),title]] as const));
 const folders=node.children.length===0?'':box({title:'文件夹',meta:`${count(node.children.length)} 个`},rowList(node.children.map(child=>{const n=inside(child.path),within=version.body.products.some(mount=>containsDirectory(mount.path,child.path)||containsDirectory(child.path,mount.path));
  return {lead:icon('pack'),title:evidence(named.get(child.path)??child.name),href:href('/console/knowledge/space',{space,root:ctx.url.searchParams.get('root')??undefined,path:child.path,scope}),facts:within&&n===0?[]:[`${count(n)} 条`]};}),{label:'文件夹',lined:true,flush:true}),{flush:true});
 const views=space==='team'&&!product?await spaces.entries(ctx.principal,version.root,node.entries.map(({entry})=>({path:node.path,entry}))):[];
 await warmUsers(ctx,views.map(view=>view?.body.by));
 const rows=await Promise.all(node.entries.map(async(entry,index)=>{
  const view=views[index]??null,shared=view?.body.shared_from;
  return {entry,to:href('/console/knowledge/space',{space,path:node.path,root:version.root,entry:entry.entry,scope,node_cursor:ctx.url.searchParams.get('node_cursor')}),
   by:view===null?'':await ctx.userName(view.body.by),at:view?.body.at,
   source:shared?await personalOriginCleared(ctx,shared.root)?clearedPersonalFolder():uiLabelOf('knowledge_origin','personal_entry'):view?uiLabelOf('knowledge_origin','team_import'):''};
 }));
 const offered=own&&rows.some(({entry})=>entry.status==='verified');
 const boxOf=({entry}:typeof rows[number]):Html=>entry.status==='verified'?html`<input type="checkbox" class="${TABLE_PARTS.checkbox}" name="selected_entry" value="${entry.entry}" aria-label="选择条目">`:html`<input type="checkbox" class="${TABLE_PARTS.checkbox}" disabled aria-label="无法选择条目" title="只有本人的已验证条目可以分享到公共空间">`;
 if(rows.length===0&&folders!=='')return folders;
 if(rows.length===0)return box(null,emptyBlock(own?{title:'这个文件夹里还没有知识',text:'新建一条，或导入文件后从中摘录；有来源时附上逐字引文。',action:emptyAction('/console/knowledge/space','新建',{space,path:node.path,edit:'1',scope})}:{title:'这个文件夹里还没有知识'},{card:true}));
 const listing=listTable(rows,[
  {head:'选择',check:true,primary:false,cell:boxOf,skip:!offered},
  {head:'条目',primary:true,min:'md',cell:({entry,to})=>html`<span data-statement><a href="${to}">${evidence(entry.statement)}</a></span>`},
  {head:'类型',nowrap:true,cell:({entry})=>uiLabelOf('entry_kind',entry.kind)},
  {head:'状态',nowrap:true,cell:({entry})=>entry.status?knowledgeState(entry.status):'未记录',skip:rows.every(({entry})=>entry.status===undefined)},
  {head:'被引用',num:true,cell:({entry})=>entry.cited_count==null?'':count(entry.cited_count),skip:!showCitations||rows.every(({entry})=>!entry.cited_count)},
  {head:'提交人',nowrap:true,cell:({by})=>by,skip:rows.every(({by})=>by==='')},
  {head:'来自',nowrap:true,cell:({source})=>source,skip:rows.every(({source})=>source==='')||!differ(rows,({source})=>String(source))},
  {head:'更新',nowrap:true,cell:({at})=>at===undefined?'':timestamp(at),skip:rows.every(({at})=>at===undefined)},
 ],{to:({to})=>to,selected:rows.findIndex(({entry})=>entry.entry===ctx.url.searchParams.get('entry')),name:'knowledge-entries'});
 const selectable=offered?html`<form data-knowledge-selection method="get" action="/console/knowledge/share-batch"><input type="hidden" name="root" value="${version.root}"><input type="hidden" name="path" value="${node.path}">${checkedBar(html`<span data-bulk-count>已选条目</span>`,submitButton('分享到公共空间…',{small:true}))}${listing}</form>`:listing;
 return html`${folders}${box({title:'条目',meta:`${count(rows.length)} 条${nodes.next||ctx.url.searchParams.has('node_cursor')?'，本页':''}`},selectable,{flush:true,...(nodes.next?{foot:nextPage('/console/knowledge/space',{space,root:version.root,path:here,scope,node_cursor:nodes.next})}:{})})}`;
}

const Batch=z.strictObject({root:Sha256,path:TreePath,entries:z.array(Sha256).min(1).max(100),team_path:TreePath.optional()});
export function batchInput(values:URLSearchParams|Map<string,string>){
 const entries=values instanceof URLSearchParams?values.getAll('selected_entry'):[values.get('selected_entry')??''];
 return Batch.parse({root:values.get('root'),path:values.get('path')??'/',entries:[...new Set(entries)],...(values.get('team_path')?{team_path:values.get('team_path')}:{})});
}
export async function batchSharePage(ctx:PageContext):Promise<PageResult>{
 const spaces=ctx.deps.knowledge.spaces;if(!spaces)return neutralPage(ctx);
 let input:ReturnType<typeof batchInput>;try{input=batchInput(ctx.url.searchParams);}catch(error){if(error instanceof z.ZodError)return neutralPage(ctx);throw error;}
 const plans=[];
 for(const entry of input.entries){
  const view=await spaces.entry(ctx.principal,input.root,input.path,entry);if(!view||view.body.space!==ctx.principal.id)return neutralPage(ctx);
  const result=await spaces.precheckShare(ctx.principal,{root:input.root,path:input.path,entry,team_path:input.team_path});
  plans.push({entry,title:view.body.content.statement,result});
 }
 const fields=html`<input type="hidden" name="root" value="${input.root}"><input type="hidden" name="path" value="${input.path}">${input.entries.map(entry=>html`<input type="hidden" name="selected_entry" value="${entry}">`)}`;
 const safe=plans.every(plan=>plan.result.ok),target=plans[0]?.result.target_path??'';
 const confirm=postForm({action:'/console/knowledge/do/share-batch',csrf:ctx.csrf??'',fields:html`${fields}<input type="hidden" name="team_path" value="${target}">`,submit:'确认分享到公共空间',disabled:!safe});
 const body=html`<p>我的：保留不变 · ${uiLabelOf('knowledge_space_kind','personal')}</p><p>公共空间：${uiLabelOf('audience_scope','team')}</p><form method="get" action="/console/knowledge/share-batch">${fields}<label>公共空间文件夹<input class="${controlClass()}" name="team_path" value="${target}" maxlength="2000"></label>${submitButton('重新预检', { secondary: true })}</form>${plans.map(plan=>card({title:plan.title,hint:'检查停止后，其余项目保持未检查；确认时逐条重查并分别记录实际结果'},html`${checkTable(plan.result.checks)}${plan.result.duplicate?existingTeamLink(plan.result.duplicate):''}`))}${confirm}`;
 return {status:200,body:page(ctx.chrome('分享到公共空间预检',{active:'knowledge',hint:'预检不写入知识或核对记录；我的原条目保留，确认结果逐条进入分享到公共空间记录'}),await spaceLayout(ctx,body))};
}
export async function shareBatch(ctx:PageContext,values:URLSearchParams|Map<string,string>):Promise<string>{
 const spaces=ctx.deps.knowledge.spaces;if(!spaces)throw new KnowledgeError('对象不存在或无权读取',{code:'SOURCE_UNAVAILABLE'});
 const input=batchInput(values);
 const receipts=[];for(const entry of input.entries)receipts.push(await spaces.share(ctx.principal,{root:input.root,path:input.path,entry,team_path:input.team_path}));
 ctx.feedback=shareFeedback(receipts);
 return '/console/knowledge/submissions';
}
