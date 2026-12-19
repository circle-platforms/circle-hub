import {badge,evidence} from './presentation.ts';
// A receipt keeps its source identity; display resolves the owner's readable statement instead of a digest.
import {uiLabelOf} from '../../../contracts/generated/vocabulary.ts';
import type {KnowledgeShareReceipt} from '../../../contracts/src/sharing.ts';
import {parseReference} from '../../refs/api.ts';
import {href,type Html} from './html.ts';
import {directoryName} from './audience.ts';
import type { PageContext } from './context.ts';

export interface ShareLine {title:Html|string;href?:string;at:string;status:Html;place:Html|string}
export async function shareLines(ctx:PageContext,items:readonly KnowledgeShareReceipt[]):Promise<ShareLine[]>{
 const spaces=ctx.deps.knowledge.spaces!;
 const byRoot=new Map<string,Array<{path:string;entry:string}>>();
 for(const row of items)if(row.source){const list=byRoot.get(row.source.root)??[];list.push({path:row.source.path,entry:row.source.entry});byRoot.set(row.source.root,list);}
 const viewMap=new Map<string,Awaited<ReturnType<typeof spaces.entry>>>();
 await Promise.all([...byRoot].map(async([root,wanted])=>{
  const views=await spaces.entries(ctx.principal,root,wanted);
  wanted.forEach((item,i)=>viewMap.set(`${root}\0${item.path}\0${item.entry}`,views[i]));
 }));
 return items.map(row=>{
  const view=row.source?(viewMap.get(`${row.source.root}\0${row.source.path}\0${row.source.entry}`)??null):null;
  const statement=view?.body.content.statement??'条目当前不可读',ref=row.reference?parseReference(row.reference):null;
  const there=ref?.scheme==='tree'?href('/console/knowledge/space',{space:'team',root:ref.root,path:ref.path,entry:ref.entry}):undefined;
  return {title:statement,...(there===undefined?{}:{href:there}),at:row.at,status:badge(uiLabelOf('knowledge_share_status',row.status),row.status==='merged'?'pass':'fail'),place:ref?.scheme==='tree'?directoryName(ref.path):evidence(row.message)};
 });
}
