// Source archive and original inspectors use the ordinary read/write boundaries; GET never saves a source.
import {Sha256} from '../../../contracts/src/common.ts';
import {uiLabelOf} from '../../../contracts/generated/vocabulary.ts';
import {asChild,fromDesign,html,href,link,code,emptyBlock,table,page,pageLayout,type Html} from './html.ts';
import { SOURCE_PARTS } from 'circle-design/components/source-block';
import { BASE } from 'circle-design/base';
import { INSPECTOR_PARTS, inspectorHead } from 'circle-design/components/inspector';
import {actionLink,badge,confirmation,dialog,evidence,facts,technical,tooltip,field} from './presentation.ts';
import { count, csrfField, fieldGrid, postForm, selectControl, submitButton } from './components.ts';
import { board, box, differ, listTable } from './ui.ts';
import {attributionBadge,knowledgeSearchScopeLabel,sourceTypeLabel} from './knowledge-display.ts';
import {selectedScope,spaceLayout,knowledgeHint,knowledgeTabs} from './space-layout.ts';
import {size as bytes,time} from './format.ts';
import {directoryName} from './audience.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import {KnowledgeError,PRODUCTS_PATH,withinSpacePath} from '../../knowledge/api.ts';
import type {OriginalQuery} from '../../knowledge/api.ts';
const numberParam=(ctx:PageContext,name:string)=>{const value=ctx.url.searchParams.get(name);if(value===null)return undefined;if(!/^(?:0|[1-9]\d*)$/.test(value)||!Number.isSafeInteger(Number(value)))throw new TypeError('invalid source page');return Number(value);};
const queryOf=(ctx:PageContext,sha256:string,artifact:string):OriginalQuery=>({sha256,artifact,...Object.fromEntries(['root','path','entry'].filter(key=>ctx.url.searchParams.has(key)).map(key=>[key,ctx.url.searchParams.get(key)!])),ground:numberParam(ctx,'ground'),match:numberParam(ctx,'match'),matchesOffset:numberParam(ctx,'matchesOffset'),offset:numberParam(ctx,'offset'),whole:ctx.url.searchParams.get('whole')==='1'});
const locationUrl=(query:OriginalQuery,changes:Record<string,string|number|null|undefined>={})=>{const params=new URLSearchParams(Object.entries(query).filter(([,value])=>value!==undefined).map(([key,value])=>[key,typeof value==='boolean'?value?'1':'0':String(value)]));for(const [key,value]of Object.entries(changes)){if(value===null||value===undefined)params.delete(key);else params.set(key,String(value));}return '/console/knowledge/source?'+params;};
function sourceForm(ctx: PageContext, action: string, fields: Html, label: string, multipart = false) {
  return postForm({
    action: `/console/knowledge/do/${action}`,
    csrf: ctx.csrf ?? '',
    fields,
    submit: label,
    multipart,
  });
}
function sourceDialog(ctx:PageContext,id:string,title:string,consequence:string,action:string,fields:Html,label:string,multipart=false){
 return dialog(id,title,html`<p>${consequence}</p>${csrfField(ctx.csrf??'')}${fieldGrid(fields)}`,submitButton(label),{action:'/console/knowledge/do/'+action,multipart});
}
async function folderField(ctx:PageContext,space:string,selected='/'){
 const current=await ctx.deps.knowledge.spaces!.current(space),paths=(current?.body.directories??['/']).filter(path=>space!=='team'||!withinSpacePath(path,PRODUCTS_PATH));
 return field('文件夹', selectControl('path', paths.map((path) => ({
   value: path,
   label: path === '/' ? (space === 'team' ? '公共空间原文' : '我的原文') : directoryName(path),
   selected: path === selected,
   evidence: true,
 }))));
}
/** An original as the pages show it: what it is, its text, where a quotation stands in it, and what the reader can do with it. */
interface Original {title:Html;told:Html;preview:Html;locations:Html|'';technical:Html;actions:Html;dialogs:Html}
async function originalOf(ctx:PageContext,query:OriginalQuery):Promise<Original>{
 const spaces=ctx.deps.knowledge.spaces!,view=await spaces.original(ctx.principal,query),source=view.source,metadata=source.artifact.body;
 const attribution=await spaces.sourceAttribution(ctx.principal,query.sha256,query.artifact),eligible=await spaces.archiveEligibility(ctx.principal,query.artifact);
 const canSavePersonal=eligible.personal&&!await spaces.ownsSource(ctx.principal,query.artifact);
 const title=metadata.name||'原文',personalFolder=canSavePersonal?await folderField(ctx,ctx.principal.id):html``,teamFolder=eligible.team?await folderField(ctx,'team'):html``;
 const signer=attribution.by?await ctx.deps.records.principals.get(attribution.by):null;
 const [authorName,signerName]=await Promise.all([ctx.userName(metadata.author.user),attribution.by?ctx.userName(attribution.by):Promise.resolve('')]);
 const save=(space:string,id:string,label:string,consequence:string)=>sourceDialog(ctx,id,label,consequence,'save-source',html`<input type="hidden" name="artifact" value="${query.artifact}"><input type="hidden" name="message" value="${'archive:'+query.artifact}"><input type="hidden" name="space" value="${space}">${space==='team'?teamFolder:personalFolder}`,'确认'+label);
 const confirm=attribution.canAttribute?confirmation('attribute-source','确认为团队来源',html`<p>只有上传这份原文的人可以确认。确认后，引用这份原文的知识分享到公共空间时，全体用户可读取所需原文。原文仍保存在我的空间。确认本身不创建公共知识，也不表示内容已经验证。</p><p>公共空间已经取得的副本不会因收回文件夹分享而收回。</p>`,sourceForm(ctx,'attribute-source',html`<input type="hidden" name="source" value="${attribution.source}"><input type="hidden" name="artifact" value="${query.artifact}">`,'确认为团队来源'),{tone:'share'}):'';
 const windows=view.window,selected=view.selected;
 let preview:Html=source.bytes?html`<p>此原文没有可直接显示的文本，可下载后查看。</p>`:html`<p>原文暂不可读</p>`;
 if(windows){
  const data=Buffer.from(windows.text),hit=windows.highlight;
  preview=html`<pre class="${SOURCE_PARTS.preview}" data-evidence tabindex="0" role="region" aria-label="原文预览">${hit?html`${data.subarray(0,hit.from).toString('utf8')}<mark class="${SOURCE_PARTS.mark}" id="quoted-text" tabindex="-1">${data.subarray(hit.from,hit.to).toString('utf8')}</mark>${data.subarray(hit.to).toString('utf8')}`:windows.text}</pre><p class="${BASE.meta}">${windows.excerpt?'引用附近片段':windows.pages===1?'':`第 ${windows.page+1} 页，共 ${windows.pages} 页`}${view.parsed?html` · ${tooltip('引用片段','按引用指定的解析方式显示；片段内位置不代表原文件字节坐标。')}`:''}</p><nav class="${BASE.actions}" aria-label="原文分页">${windows.excerpt?link(locationUrl(query,{whole:'1',offset:windows.pageOffset,match:null}),'查看整页'):html`${windows.previous===null?'':link(locationUrl(query,{offset:windows.previous,match:null,whole:'1'}),'上一页')}${windows.next===null?'':link(locationUrl(query,{offset:windows.next,match:null,whole:'1'}),'下一页')}`}</nav>`;
 }
 const matches=view.matches;
 const locations=matches?box({title:'引文位置',meta:`${count(matches.total)} 处`},html`<div class="${BASE.actions}">${badge(uiLabelOf('source_location_status',view.status!),view.status==='ambiguous'?'incomplete':'plain')}</div>${matches.total===0?html`<p>没有找到可验证的位置。请检查原文与引文，并确认相应解析器可用。</p>`:html`${matches.total>1?html`<p class="${BASE.meta}">选择一处查看上下文</p>`:''}${table(['位置','匹配'],matches.matches.map(match=>[link(locationUrl(query,{match:match.ordinal,offset:null,whole:null})+'#quoted-text',`${view.parsed?'片段内第':'第'} ${match.line} 行`),`${match.ordinal+1} / ${matches.total}`]),'',undefined,{selected:matches.matches.findIndex(match=>match.ordinal===selected?.ordinal),hrefs:matches.matches.map(match=>locationUrl(query,{match:match.ordinal,offset:null,whole:null})+'#quoted-text')})}<nav class="${BASE.actions}" aria-label="匹配分页">${view.matchesOffset?link(locationUrl(query,{matchesOffset:Math.max(0,view.matchesOffset-32),match:null}),'上一组'):''}${view.matchesOffset+32<matches.total?link(locationUrl(query,{matchesOffset:view.matchesOffset+32,match:null}),'下一组'):''}</nav>`}`):'';
 if(query.root&&query.entry&&query.path!==undefined&&!await spaces.entry(ctx.principal,query.root,query.path,query.entry))throw new KnowledgeError('该内容不存在或无权查看',{code:'SOURCE_UNAVAILABLE'});
 const current=await spaces.source(ctx.principal,query.sha256,undefined,'model',query.artifact);if(!current||source.bytes&&!current.bytes)throw new KnowledgeError('该内容不存在或无权查看',{code:'SOURCE_UNAVAILABLE'});
 return {
  title:evidence(title),
  told:facts([['来源类型',sourceTypeLabel(metadata.provenance_type)],['upload'in metadata.origin?'上传人':'来源账号',evidence(authorName)],['采集时间',time(metadata.captured_at)],['大小',bytes(source.size)],...(metadata.masking?[[tooltip('遮盖','读入时按管理员配置的遮盖字典替换过。这里保存和显示的是替换后的内容，不是业务系统给出的原样内容；被替换的值 Hub 没有保存。'),`已替换 ${count(metadata.masking.rules.reduce((sum,row)=>sum+row.count,0))} 处`]as const]:[]),...(attribution.status?[['团队来源',attributionBadge(attribution.status)]as const]:[]),...(attribution.by?[['确认人',html`${evidence(signerName)}${signer?.disabled&&!signer.deleted_at?html` · ${badge(uiLabelOf('account_status','disabled'),'plain')}`:''}`]as const,['确认时间',time(attribution.at!)]as const]:[])]),
  preview,
  locations,
  technical:technical(facts([['引用',code(view.reference)],['采集',code(query.artifact)],['媒体类型',evidence(source.mediaType)],['来源信息',code(JSON.stringify(metadata.origin))]]),'查看来源信息'),
  actions:html`${source.bytes?actionLink('/console/knowledge/download?'+new URLSearchParams({sha256:query.sha256,artifact:query.artifact}),'下载原文','secondary',{download:true}):''}${source.bytes&&canSavePersonal?actionLink('#save-original','保存到我的原文…'):''}${source.bytes&&eligible.team?actionLink('#save-team-original','保存到公共空间原文…'):''}${attribution.canAttribute?actionLink('#attribute-source','确认为团队来源…','primary'):attribution.status==='unsigned'?submitButton('确认为团队来源…',{type:'button',disabled:true,title:'此原文暂不能确认为团队来源。请先保证原文可完整读取，并使用可检查的文本原文。'}):''}`,
  dialogs:html`${source.bytes&&canSavePersonal?save(ctx.principal.id,'save-original','保存到我的原文','保存到所选文件夹，并沿用该文件夹的分享设置。普通上传会建立独立私人副本，已有任务原文与权限保留。'):''}${source.bytes&&eligible.team?save('team','save-team-original','保存到公共空间原文','保存后，全体用户可以读取这份原文。私人连接读取的原文不能通过此动作保存到公共空间。'):''}${confirm}`,
 };
}
/** The same beside the list of originals. */
export async function originalInspector(ctx:PageContext,query:OriginalQuery):Promise<Html>{
 const one=await originalOf(ctx,query);
 return html`<div class="hub-stack" data-inspector-content>${fromDesign(inspectorHead({kind:uiLabelOf('knowledge_view','sources'),title:asChild(one.title)}))}${one.told}${one.locations}${one.preview}${one.technical}<footer class="${INSPECTOR_PARTS.foot}">${one.actions}</footer>${one.dialogs}</div>`;
}
export async function originalPage(ctx:PageContext):Promise<PageResult>{
 const spaces=ctx.deps.knowledge.spaces,sha=ctx.url.searchParams.get('sha256')??'',capture=ctx.url.searchParams.get('artifact')??undefined;
 if(!spaces||!Sha256.safeParse(sha).success||capture&&!Sha256.safeParse(capture).success)return neutralPage(ctx);
 const source=await spaces.source(ctx.principal,sha,undefined,'model',capture);if(!source)return neutralPage(ctx);
 const query=queryOf(ctx,sha,source.artifact.digest),one=await originalOf(ctx,query);
 // The way back names the space of the entry the original was opened from. Without it the folder page took the reader's own
 // space, and the way back from an original of a team entry or of an entry someone shared answered 404.
 let origin:Awaited<ReturnType<typeof spaces.entry>>|null=null;
 if(query.root&&query.entry&&query.path!==undefined)try{origin=await spaces.entry(ctx.principal,query.root,query.path,query.entry);}catch{origin=null;}
 const back=origin?{href:href('/console/knowledge/space',{space:origin.body.space,root:query.root,path:query.path,entry:query.entry})}:{href:href('/console/knowledge',{view:'sources',scope:selectedScope(ctx)})};
 const body=html`<div class="hub-column">${board(html`${box(null,one.preview)}${one.technical}`,[one.locations,box({title:'关于这份原文'},one.told)])}${one.dialogs}</div>`;
 return {status:200,body:page({...ctx.chrome(source.artifact.body.name||'原文',{active:'knowledge',crumbs:[{href:href('/console/knowledge'),label:'知识库'},{href:back.href,label:origin?evidence(origin.body.content.statement):uiLabelOf('knowledge_view','sources')}],actions:one.actions}),heading:one.title},pageLayout(body,{inspector:null}))};
}
export async function sourceArchivePage(ctx:PageContext):Promise<PageResult>{
 const spaces=ctx.deps.knowledge.spaces;if(!spaces)return neutralPage(ctx);const scope=selectedScope(ctx),space=ctx.url.searchParams.get('space')??undefined,path=ctx.url.searchParams.get('path')??undefined,root=ctx.url.searchParams.get('root')??undefined,cursor=ctx.url.searchParams.get('cursor')??undefined;
 const selection=ctx.url.searchParams.get('source'),result=await spaces.archive(ctx.principal,{scope,space,path,root,cursor,source:selection??undefined}),selected=result.items.find(row=>row.record===selection);
 if(selection&&!selected)return neutralPage(ctx);
 const params={view:'sources',scope,space,path,root,cursor},rowLinks=result.items.map(row=>'/console/knowledge?'+new URLSearchParams(Object.entries({...params,source:row.record}).filter(([,value])=>value!==undefined)as[string,string][]));
 const rows=await Promise.all(result.items.map(async (row,index)=>({to:rowLinks[index],name:row.metadata.name||'原文',type:row.metadata.provenance_type,size:row.body.size,at:row.metadata.captured_at,
  place:[...(scope!=='all'&&scope!=='shared'?[]:[row.body.space==='team'?knowledgeSearchScopeLabel('team'):row.body.space===ctx.principal.id?knowledgeSearchScopeLabel('personal'):await ctx.userName(row.body.space)]),...(row.body.path==='/'?[]:[directoryName(row.body.path)])].join(' › ')})));
 // Decision 151: no pane while nothing is selected. It repeated the scope and the count that stand beside the navigation.
 const inspector=selected?await originalInspector(ctx,{sha256:selected.body.sha256,artifact:selected.body.artifact}):null;
 const canImport=scope==='all'||scope==='personal',importFolder=canImport?await folderField(ctx,ctx.principal.id,space===ctx.principal.id?path??'/':'/'):html``,importer=canImport?sourceDialog(ctx,'import-original','导入我的原文','原文保存到我的文件夹，沿用文件夹的分享设置。不会自动生成知识。','import-source',html`${field('原文文件',html`<input name="archive" type="file" required>`)}${importFolder}`,'导入原文',true):'';
 const parts=path?.split('/').filter(Boolean)??[],crumbs=!parts.length?undefined:[{href:href('/console/knowledge'),label:'知识库'},{href:href('/console/knowledge',{view:'sources',scope}),label:uiLabelOf('knowledge_view','sources')},{href:href('/console/knowledge',{view:'sources',scope,space}),label:knowledgeSearchScopeLabel(scope)},...parts.slice(0,-1).map((part,index)=>({href:href('/console/knowledge',{view:'sources',scope,space,path:'/'+parts.slice(0,index+1).join('/')}),label:evidence(part)}))];
 const more=html`${cursor?link('/console/knowledge','返回第一页',{...params,source:null,cursor:null}):''} ${result.next?link('/console/knowledge','下一页',{...params,source:null,cursor:result.next}):''}`;
 const list=rows.length===0?box(null,emptyBlock({title:'还没有原文',text:'导入的文件和从来源里保存下来的原文列在这里，供知识逐字引用。',...(canImport?{action:actionLink('#import-original','导入原文…','primary')}:{})},{card:true})):box({title:uiLabelOf('knowledge_view','sources'),meta:`${count(rows.length)} 份${result.next||cursor?'，本页':''}`},listTable(rows,[
  {head:'名称',min:'sm',cell:({to,name})=>html`<a href="${to}">${evidence(name)}</a>`},
  {head:'位置',cell:({place})=>evidence(place),skip:rows.every(({place})=>place==='')},
  {head:'来源类型',nowrap:true,cell:({type})=>sourceTypeLabel(type),skip:!differ(rows,({type})=>type)},
  {head:'大小',num:true,cell:({size})=>bytes(size)},
  {head:'采集时间',nowrap:true,cell:({at})=>time(at)},
 ],{to:({to})=>to,selected:result.items.findIndex(row=>row.record===selection)}),{flush:true,...(result.next||cursor?{foot:more}:{})});
 const content=html`${knowledgeTabs(ctx)}${list}${importer}`;
 return {status:200,body:page(ctx.chrome(parts.length?directoryName(path!).split(' › ').at(-1)!:'知识库',{active:'knowledge',hint:knowledgeHint(),...(crumbs?{crumbs}:{})}),await spaceLayout(ctx,pageLayout(content,{inspector,actions:canImport?actionLink('#import-original','导入原文…','primary'):undefined,detail:!!selected,back:{href:href('/console/knowledge',params),label:'返回原文列表'}})))};
}
