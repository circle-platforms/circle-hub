// A bounded sync resumes its recorded observations and pending pages under the same pack and options.
import {MAX_GENERATED_INPUTS,canonicalBytes,sha256Hex,type SourceArtifact} from '../records/api.ts';
import type {KnowledgeContext} from './context.ts';
import {evidenceBytes} from './problem-journal.ts';
import type {SourceLoader} from './sources.ts';
import {ACTION,COMPONENTS} from './store.ts';
export interface SyncCheckpoint {pending:string[];required_builds:string[];captured:Array<{id:string;artifact:string;revision:string|null;manifest:string|null}>}
export const syncCheckpointKey=(product:string,pack:string,options:Record<string,unknown>)=>`${product}/${sha256Hex(evidenceBytes({pack,options}))}`;
export async function loadSyncCheckpoint(context:KnowledgeContext,key:string,loader:SourceLoader):Promise<SyncCheckpoint|null>{
 const row=await context.store.newest<any>({key:'knowledge.sync.checkpoint',value:key,kind:'action'});
 if(!row||row.body.detail.done)return null;
 const bytes=await context.records.objects.get(row.body.detail.sha256);if(!bytes||sha256Hex(bytes)!==row.body.detail.sha256)throw new Error('同步检查点原件缺失或摘要不符；恢复检查点后重试');
 const saved=JSON.parse(Buffer.from(bytes).toString('utf8')) as SyncCheckpoint;
 for(const page of saved.captured){const artifact=await context.records.store.get(page.artifact);if(artifact?.kind!=='source_artifact')throw new Error('同步检查点缺少已读页面的原件；恢复原件后重试');loader.restore(page.id,artifact as SourceArtifact,page.revision,page.manifest);}
 return saved;
}
const CHECKPOINT_VISIBILITY={readers:[],admins:true,packs:[],shareable:false};
export async function saveSyncCheckpoint(context:KnowledgeContext,key:string,loader:SourceLoader,options:{pending:string[];required_builds:string[];done:boolean;sync:string}):Promise<void>{
 const captured=await loader.captured();
 // What the checkpoint was made from is every page read. An origin names a bounded number of inputs, and a sync of a large
 // listing reads more pages than that (a build site and a manual store are several hundred): the pages are then named by
 // lists of that many, each an artifact made from its pages, and the checkpoint is made from the lists. Its own bytes list
 // every page either way, which is what a resumed sync reads.
 let inputs=captured.map(page=>`rec:${page.artifact}`);
 if(inputs.length>MAX_GENERATED_INPUTS){
  const lists:string[]=[];
  for(let at=0;at<captured.length;at+=MAX_GENERATED_INPUTS){
   const pages=captured.slice(at,at+MAX_GENERATED_INPUTS);
   const list=await context.records.artifacts.ingest({bytes:evidenceBytes({pages:pages.map(page=>({id:page.id,artifact:page.artifact}))}),mediaType:'application/json',origin:{generated:{generator:COMPONENTS.sync,inputs:pages.map(page=>`rec:${page.artifact}`)}},author:{user:null},provenanceType:'projected',visibility:CHECKPOINT_VISIBILITY,name:'knowledge-sync-pages.json'});
   lists.push(`src:${list.body.sha256}`);
  }
  inputs=lists;
 }
 const artifact=await context.records.artifacts.ingest({bytes:evidenceBytes({pending:options.pending,required_builds:options.required_builds,captured}),mediaType:'application/json',origin:{generated:{generator:COMPONENTS.sync,inputs}},author:{user:null},provenanceType:'projected',visibility:CHECKPOINT_VISIBILITY,name:'knowledge-sync-checkpoint.json'});
 const now=context.now().toISOString();
 await context.store.putAction({action:ACTION.parse,run:null,item:null,inputs:[`src:${artifact.body.sha256}`],component:COMPONENTS.sync,lease:null,started_at:now,ended_at:now,result:'completed',error_code:null,acceptance:null,codes:[],detail:{sync:options.sync,done:options.done,pending:options.pending.length,required_builds:options.required_builds.length,sha256:artifact.body.sha256,artifact:artifact.digest}},[{key:'knowledge.sync.checkpoint',value:key}]);
}
