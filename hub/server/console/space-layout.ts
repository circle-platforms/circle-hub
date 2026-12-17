// Both knowledge views and workflows derive navigation solely from currently readable content.
import {memoReadPort} from '../../records/api.ts';
import {KnowledgeSearchScopeSchema,KnowledgeViewSchema,isKnowledgeSearchScope,uiLabelOf,type KnowledgeSearchScope} from '../../../contracts/generated/vocabulary.ts';
import type {PackListing} from '../../ports.ts';
import {PACK_PLACES,type PlaceKind} from './pack-display.ts';
import type { PageContext } from './context.ts';
import {html,href,pageLayout,fromDesign,asChild,type Html} from './html.ts';
import { navSub, navTree, type NavFolder } from 'circle-design/components/sidebar';
import { count, segments } from './components.ts';
import {containsDirectory,directoryName,describeAudience} from './audience.ts';
import {knowledgeSearchScopeLabel} from './knowledge-display.ts';

export function selectedScope(ctx:PageContext):KnowledgeSearchScope{
 const scope=ctx.url.searchParams.get('scope');if(isKnowledgeSearchScope(scope))return scope;
 const space=ctx.url.searchParams.get('space');return space?space==='team'?'team':space===ctx.principal.id?'personal':'shared':'all';
}
export const inScope=(scope:KnowledgeSearchScope,space:string,viewer:string)=>scope==='all'||(scope==='team'?space==='team':scope==='personal'?space===viewer:space!=='team'&&space!==viewer);
/** Where the product knowledge sources are listed: a page of the knowledge place, beside its three views. */
export const PRODUCT_SOURCES_PATH='/console/knowledge/products';
/** Where an administrator sees the knowledge bases the members built and decides who may use them (administrators only). */
export const FLOWS_PATH='/console/knowledge/flows';
/** What the three kinds of content are: the hint of the place's title on each of them. */
export const knowledgeHint=():string=>`${uiLabelOf('knowledge_view','knowledge')}是带来源的陈述，可以分享到公共空间，供任务引用。${uiLabelOf('knowledge_view','memory')}是客户端会话用的偏好和习惯，不作为任务的来源。${uiLabelOf('knowledge_view','sources')}是上传或读取到的文件，供${uiLabelOf('knowledge_view','knowledge')}逐字引用。我的内容保存在 Hub 的数据库和服务器备份里，只有本人和获得分享的人能读。`;
/** The tabs of the knowledge place: its three kinds of content. */
export function knowledgeTabs(ctx:PageContext):Html{
 const scope=selectedScope(ctx),current=ctx.url.pathname.endsWith('/sources')?'sources':KnowledgeViewSchema.safeParse(ctx.url.searchParams.get('view')).data??'knowledge';
 return segments('知识库内容',KnowledgeViewSchema.options.map((view)=>({href:'/console/knowledge?'+new URLSearchParams({scope,...(view==='knowledge'?{}:{view})}),label:uiLabelOf('knowledge_view',view),current:current===view})));
}
export interface ProductKnowledge {product:string;title:string;line:string|null;path:string}
/** The product knowledge of the public space the reader may read, a version each, the newest version line first. */
export async function productKnowledge(ctx:PageContext):Promise<ProductKnowledge[]>{
 const [visible,readable,products]=await Promise.all([ctx.deps.knowledge.spaces?.visible(ctx.principal,'all',undefined,{initialize:false})??[],ctx.deps.products?.readableProducts(ctx.principal)??new Set<string>(),ctx.deps.products?.products?.()??[]]);
 const titles=new Map(products.map(({product})=>[product.id,product.title]));
 return (visible.find(v=>v.space==='team')?.version.body.products??[]).filter(mount=>readable.has(mount.product)).map(mount=>({product:mount.product,title:titles.get(mount.product)??mount.product,line:mount.line,path:mount.path}))
  .sort((a,b)=>a.title.localeCompare(b.title,'zh')||(b.line??'').localeCompare(a.line??'','en',{numeric:true}));
}
export async function currentAudience(ctx:PageContext,space:string,path='/',product=false,pack?:string,memory=false){
 const own=space===ctx.principal.id;
 const grants=own?(memory?await ctx.deps.knowledge.memory?.grants(ctx.principal)??[]:pack?await ctx.deps.registry?.personal?.grants(ctx.principal,pack)??[]:await (ctx.deps.knowledge.spaces?memoReadPort(ctx.deps.knowledge.spaces,['grants']).grants(ctx.principal):[])??[]):[];
 return describeAudience({owner:space,viewer:ctx.principal.id,ownerName:await ctx.userName(space),path,product,grants,users:own?await memoReadPort(ctx.deps.records.principals,['get','list']).list():[]});
}
/**
 * The folders under `path`, three levels deep, for the library's navTree(): a list of links with the folders inside a
 * folder as a list inside its item (accessibility guide, lists). Every folder is always shown, so nothing in it is a
 * disclosure, and a link stands alone instead of inside a `summary`, where a click beside it would have closed the
 * folder and a screen reader's reading is not defined.
 */
function directoryFolders(directories:readonly string[],url:(path:string)=>string,path='/',label=(path:string)=>directoryName(path).split(' › ').at(-1)!,levels=3,selected?:string):NavFolder[]{
 if(levels<=0)return [];
 const depth=path.split('/').filter(Boolean).length;
 const children=directories.filter(p=>p!==path&&containsDirectory(path,p)&&p.split('/').filter(Boolean).length===depth+1);
 return children.map(child=>({href:url(child),label:label(child),title:label(child),current:child===selected,folders:directoryFolders(directories,url,child,label,levels-1,selected)}));
}
export function directoryTree(directories:readonly string[],url:(path:string)=>string,path='/',label=(path:string)=>directoryName(path).split(' › ').at(-1)!,levels=3,selected?:string):Html{
 const tree=navTree(directoryFolders(directories,url,path,label,levels,selected));
 return tree?fromDesign(tree):html``;
}
function ancestors(paths:readonly string[]):string[]{
 const directories=new Set<string>(['/']);for(const path of paths){const parts=path.split('/').filter(Boolean);for(let n=1;n<=parts.length;n++)directories.add('/'+parts.slice(0,n).join('/'));}return [...directories].sort();
}
/** `packs` with the kind of the place that shows them (workflows or skills): counts, the summary and its links stay inside that kind. */
export async function spaceLayout(ctx:PageContext,content:Html,packs?:readonly PackListing[],place:PlaceKind='workflow'):Promise<Html>{
 const scope=selectedScope(ctx),memory=ctx.url.searchParams.get('view')==='memory',sources=ctx.url.searchParams.get('view')==='sources'||ctx.url.pathname.endsWith('/sources'),base=packs?PACK_PLACES[place].path:'/console/knowledge';
 const needProducts=!packs&&!memory&&scope!=='all';
 const [memories,visible,archive,readable,products]=await Promise.all([
  memory?ctx.deps.knowledge.memory?.items(ctx.principal)??[]:[],
  packs||memory?[]:ctx.deps.knowledge.spaces?.visible(ctx.principal,'all',undefined,{initialize:false})??[],
  !packs&&sources?ctx.deps.knowledge.spaces?.archive(ctx.principal,{scope:'all',limit:1}):null,
  needProducts?ctx.deps.products?.readableProducts(ctx.principal)??new Set<string>():new Set<string>(),
  needProducts?ctx.deps.products?.products?.()??[]:[],
 ]);
 const ownerIds=!packs&&scope!=='all'?[...new Set([...visible,...memories].map(v=>v.space).filter(space=>space!=='team'&&space!==ctx.principal.id))]:[];
 const names=new Map(await Promise.all(ownerIds.map(async space=>[space,await ctx.userName(space)] as const)));
 const productNames=new Map(products.filter(value=>readable.has(value.product.id)).map(value=>[value.product.id,value.product.title]));
 const shared=packs?packs.some(p=>p.space&&p.space!=='team'&&p.space!==ctx.principal.id):memory?memories.some(v=>v.space!=='team'&&v.space!==ctx.principal.id):visible.some(v=>v.space!=='team'&&v.space!==ctx.principal.id);
 const values=KnowledgeSearchScopeSchema.enum,scopes=[values.all,values.personal,values.shared,values.team];
 const nav=fromDesign(navSub({label:'空间',spaces:scopes.filter(s=>s!=='shared'||shared).map(s=>{
  const subset=packs?.filter(p=>inScope(s,p.space??'team',ctx.principal.id));
  const packCount=(kind:PackListing['kind'])=>new Set(subset?.filter(p=>p.kind===kind).map(p=>(p.space??'team')+':'+p.id)).size;
  const memoryOwners=[...new Set(memories.filter(v=>inScope(s,v.space,ctx.principal.id)).map(v=>v.space))];
  const memoryGroups=memory&&s!=='all'?memoryOwners.map(owner=>{
   const paths=ancestors(memories.filter(v=>v.space===owner).map(v=>v.path));
   const url=(path:string)=>base+'?'+new URLSearchParams({view:'memory',scope:s,space:owner,path});
   const tree=directoryFolders(paths,url,'/',undefined,3,ctx.url.searchParams.get('space')===owner?ctx.url.searchParams.get('path')??'/':undefined);
   return owner===ctx.principal.id||owner==='team'?tree:[{label:names.get(owner)??'',folders:tree} satisfies NavFolder];
  }):[];
  const knowledgeGroups=packs||s==='all'||memory?[]:visible.filter(v=>inScope(s,v.space,ctx.principal.id)).map(v=>{
   const mounts=v.version.body.products;
   const allowed=v.version.body.directories.filter(path=>{const related=mounts.filter(m=>containsDirectory(m.path,path)||containsDirectory(path,m.path));return v.paths.some(parent=>containsDirectory(parent,path))&&(!related.length||related.some(m=>readable.has(m.product)));});
   const labels=new Map<string,string>();
   for(const mount of mounts.filter(m=>readable.has(m.product))){const parts=mount.path.split('/').filter(Boolean);labels.set('/'+parts[0],uiLabelOf('knowledge_directory','products'));labels.set('/'+parts.slice(0,-1).join('/'),productNames.get(mount.product)??mount.product);labels.set(mount.path,mount.line??'不分版本');}
   const url=(path:string)=>(sources?'/console/knowledge?':'/console/knowledge/space?')+new URLSearchParams({...(sources?{view:'sources'}:{}),space:v.space,path,scope:s});
   const label=(path:string)=>labels.get(path)??directoryName(path).split(' › ').at(-1)!;
   const roots=allowed.filter(path=>!allowed.some(parent=>parent!==path&&containsDirectory(parent,path)));
   const selected=ctx.url.searchParams.get('space')===v.space?ctx.url.searchParams.get('path')??'/':undefined;
   const tree=allowed.includes('/')?directoryFolders(allowed,url,'/',label,3,selected):roots.map(root=>({href:url(root),label:label(root),title:label(root),current:root===selected,folders:directoryFolders(allowed,url,root,label,2,selected)}) satisfies NavFolder);
   return v.space===ctx.principal.id||v.space==='team'?tree:[{href:href(sources?'/console/knowledge':'/console/knowledge/space',{...(sources?{view:'sources'}:{}),space:v.space,path:v.paths[0],scope:s}),label:names.get(v.space)??'',folders:tree} satisfies NavFolder];
  });
  // Product knowledge stands in folders of the public space and has no count of its own there: a number without it would be untrue.
  const uncounted=!packs&&!memory&&!sources&&(s==='all'||s==='team')&&visible.some(v=>v.space==='team'&&v.version.body.products.length>0);
  const total=sources?archive?.counts[s]??0:memory?memories.filter(item=>inScope(s,item.space,ctx.principal.id)).length:visible.filter(v=>inScope(s,v.space,ctx.principal.id)).reduce((sum,v)=>sum+v.version.body.entries.filter(row=>v.paths.some(path=>containsDirectory(path,row.path))).length,0);
  const link=base+'?'+new URLSearchParams({scope:s,...(memory?{view:'memory'}:sources?{view:'sources'}:{})});
  const folders=[...memoryGroups,...knowledgeGroups].flat();
  return {href:link,label:asChild(knowledgeSearchScopeLabel(s)),...(uncounted?{}:{count:count(subset?packCount(place):total)}),current:scope===s,tree:folders.length?navTree(folders):undefined};
 })}));
 // Decision 151: a place's list is not repeated in a side pane. A page that selects one thing passes its own pane.
 return pageLayout(html`<div class="hub-column" data-page-content data-area-content>${content}</div>`,{...content.layout,sidebar:nav,inspector:content.layout.inspector??null});
}
