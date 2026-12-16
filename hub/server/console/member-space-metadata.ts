import {capacityMeter} from './capacity.ts';
import type {Html} from './html.ts';
// Administrator metadata excludes document titles, content counts and personal version activity.
import {SpaceGrantBody} from '../../../contracts/src/spaces.ts';
import {MemoryGrantBody} from '../../../contracts/src/memory.ts';
import {PersonalPackGrantBody} from '../../../contracts/src/sharing.ts';
import {KnowledgeGranteeSchema,KnowledgeGrantActionSchema,uiLabelOf} from '../../../contracts/generated/vocabulary.ts';
import {timestamp} from './knowledge-display.ts';
import {axisUiLabel} from '../../../contracts/generated/vocabulary.ts';
import type {User} from '../../records/api.ts';
import type { PageContext } from './context.ts';

/** What an administrator sees of a member's space: its fields, and its capacity as a meter (null when it cannot be read). */
export async function memberSpaceMetadata(ctx:PageContext,user:User):Promise<{rows:Array<[string,unknown]>;capacity:Html|null}>{
 const spaces=ctx.deps.knowledge?.spaces;if(!ctx.admin||!spaces)return {rows:[],capacity:null};
 let usage:Awaited<ReturnType<NonNullable<typeof spaces>['usage']>>|null=null;
 try{usage=await spaces.usage(ctx.principal,user.id);}catch{usage=null;}
 const counts=[];
 for(const source of [
  {kind:'knowledge_space_grant',key:'knowledge.space.grantee',schema:SpaceGrantBody,label:uiLabelOf('knowledge_view','knowledge')},
  {kind:'memory_grant',key:'memory.grant.grantee',schema:MemoryGrantBody,label:uiLabelOf('knowledge_view','memory')},
  {kind:'personal_pack_grant',key:'personal.pack.grantee',schema:PersonalPackGrantBody,label:uiLabelOf('pack_kind','workflow')+'与'+uiLabelOf('pack_kind','skill')},
 ] as const){
  const latest=new Map<string,boolean>();
  for(const record of await ctx.deps.records.store.findMany({kind:source.kind,key:source.key,values:[KnowledgeGranteeSchema.enum.administrators]})){
   const parsed=source.schema.safeParse(record.body);if(!parsed.success)continue;const body=parsed.data;
   if(body.space!==user.id||body.by!==user.id||body.audience!==KnowledgeGranteeSchema.enum.administrators||body.member!==null)continue;
   latest.set('pack' in body?body.pack:body.path,body.action===KnowledgeGrantActionSchema.enum.grant);
  }
  const n=user.disabled?0:[...latest.values()].filter(Boolean).length;if(n>0)counts.push(source.label+' '+n);
 }
 const sync=await ctx.deps.records.personalSync?.memberMetadata(ctx.principal,user.id);
 return {rows:[...(sync?[[axisUiLabel('sync_mode'),uiLabelOf('sync_mode',sync.mode)],[uiLabelOf('sync_field','last_synced_at'),sync.last_synced_at?timestamp(sync.last_synced_at):'尚未同步']] as Array<[string,unknown]>:[]),['分享给管理员',counts.join(' · ')||'没有']],capacity:usage?capacityMeter(usage,'personal'):null};
}
