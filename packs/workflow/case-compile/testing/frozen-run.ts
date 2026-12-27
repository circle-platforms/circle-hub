import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {slotSchemaOf} from '../../../../hub/runs/engine/slots.ts';
import type {LoadedWorkflow} from '../../../../hub/ports.ts';
import {sourceFileName} from '../functions/source-materials.ts';
import {objectRefSha256,readObjectByRef} from '../functions/text.ts';
import {projectItems} from '../functions/project.ts';
import type {LeaseRow} from '../functions/bed.ts';
import {AUTOID,CONTRACT_DOC,MANIFEST_DOC,MINDMAP_MODEL,PROFILE_DOC,QUOTE,packObjectRef} from '../functions/test-support.ts';
import {nodesText,type FlatCatalog} from './locked-tree.ts';

const read=(name:string)=>readFileSync(new URL('../'+name,import.meta.url));
export function slotWorkflow():LoadedWorkflow{
 const slots=JSON.parse(read('slots.schema.json').toString()),requirements=JSON.parse(read('requirements.json').toString()).requirements;
 return {slots,requirements,manifest:{files:[{path:'slots.schema.json',sha256:createHash('sha256').update(read('slots.schema.json')).digest('hex'),size:read('slots.schema.json').length}]}} as unknown as LoadedWorkflow;
}
export function frozenSlots():{schema:Record<string,unknown>;sha256:string}{
 const made=slotSchemaOf(slotWorkflow());if(made===undefined)throw new Error('the pack declares no slots');
 return made as {schema:Record<string,unknown>;sha256:string};
}
/** The mind map that the expected results of the synthetic cases stand in. Every run is bound to it, and a quote of an original that the run is not bound to is refused. */
const MINDMAP={slot:'subject',role:'subject',reference:QUOTE.reference.split('/')[0]!,label:'mindmap.json',media_type:'application/json'};
export function caseGroup(docs:{contract?:unknown;profile?:unknown;manifest?:unknown}={},extra:Record<string,unknown>={}){
 const contractDoc=docs.contract??CONTRACT_DOC,profileDoc=docs.profile??PROFILE_DOC,manifestDoc=docs.manifest??MANIFEST_DOC;
 const c=packObjectRef('contract',contractDoc),p=packObjectRef('profile',profileDoc),m=packObjectRef('inventory',manifestDoc);
 const bed=typeof (profileDoc as {bed?:unknown})?.bed==='string'?(profileDoc as {bed:string}).bed:'bed-a';
 return {
  group:{kind:'case-compile',contract:c.ref,profile:p.ref,manifest:m.ref,manifest_sha256:m.sha256,bed,...extra},
  sources:[
   MINDMAP,
   {slot:'contract',role:'expected',reference:`src:${c.sha256}`,label:'contract.json',media_type:'application/json'},
   {slot:'profile',role:'expected',reference:`src:${p.sha256}`,label:'profile.json',media_type:'application/json'},
   {slot:'inventory',role:'expected',reference:`src:${m.sha256}`,label:'inventory.json',media_type:'application/json'},
  ],
  objects:{[c.sha256]:contractDoc,[p.sha256]:profileDoc,[m.sha256]:manifestDoc} as Record<string,unknown>,
 };
}
/** The lease rows that the projection freezes into a run which starts under these documents, where the Hub has the rows `entries`. */
export function frozenLeases(docs:{contract:unknown;profile:Record<string,any>;manifest:unknown},entries:readonly LeaseRow[]):{now:string;entries:LeaseRow[]}{
 const profile={...docs.profile,workbook:{...docs.profile.workbook,autoid_pattern:'^\\d{18}$'}};
 const projected=projectItems({inputs:[{slot:'subject',sha256:'f'.repeat(64),parser:'kityminder@1',model:MINDMAP_MODEL},{slot:'contract',model:docs.contract},{slot:'profile',model:profile},{slot:'inventory',model:docs.manifest}],parameters:{autoid:AUTOID},context:{leases:{now:'2026-10-23T02:00:00.000Z',entries}}}) as {error?:unknown;groups?:Array<{leases:{now:string;entries:LeaseRow[]}}>};
 if(!projected.groups)throw new Error(JSON.stringify(projected.error));
 return projected.groups[0]!.leases;
}
export function groupFromSubject(input:{subject:Record<string,any>;objects:Record<string,unknown>},extra:Record<string,unknown>={}){
 const c=objectRefSha256(input.subject.contract),p=objectRefSha256(input.subject.profile),m=objectRefSha256(input.subject.manifest);
 const profileDoc=readObjectByRef(input.objects,input.subject.profile) as {bed?:unknown}|undefined;
 const group={kind:'case-compile',contract:input.subject.contract,profile:input.subject.profile,manifest:input.subject.manifest,...(m?{manifest_sha256:m}:{}),...(typeof profileDoc?.bed==='string'?{bed:profileDoc.bed}:{}),...extra};
 const sources=[MINDMAP,...([['contract',c],['profile',p],['inventory',m]] as Array<[string,string|null]>).filter(([,sha])=>sha!==null).map(([slot,sha])=>({slot,role:'expected',reference:`src:${sha}`,label:`${slot}.json`,media_type:'application/json'}))];
 return {group,sources,objects:input.objects};
}
export interface FrozenRunInput {groups:unknown[];items:Array<Record<string,unknown>>;root?:string;command_policy?:unknown;run?:string;sources?:unknown[];extra?:Record<string,unknown>}
export function frozenRun(input:FrozenRunInput):Record<string,unknown>{
 return {run:input.run??'run_synthetic',...(input.root!==undefined?{root:input.root}:{}),...(input.command_policy!==undefined?{command_policy:input.command_policy}:{}),groups:input.groups,items:input.items,slots:frozenSlots(),...(input.sources!==undefined?{sources:input.sources}:{}),...input.extra};
}

/** The sources of a run as they are downloaded. An object that is a text stands in its file as it is, any other as JSON. */
export async function writeSources(directory:string,sources:unknown,objects:Record<string,unknown>=caseGroup().objects):Promise<void>{
 if(!Array.isArray(sources))return;
 const {mkdir,writeFile}=await import('node:fs/promises'),{join}=await import('node:path');
 await mkdir(join(directory,'sources'),{recursive:true});
 const manifest:Array<Record<string,unknown>>=[];
 const seen=new Map<string,string>();
 const counts=new Map<string,number>();
 for(const row of sources as Array<Record<string,unknown>>){
  const ref=typeof row.reference==='string'?row.reference:'';
  const match=/^src:([0-9a-f]{64})$/.exec(ref);
  const sha=match?.[1]??null;
  let file:string|null=null;
  if(sha&&Object.hasOwn(objects,sha)){
   file=seen.get(sha)??null;
   if(!file){
    const slot=typeof row.slot==='string'?row.slot:'source';
    const ordinal=counts.get(slot)??0;counts.set(slot,ordinal+1);
    file=`sources/${sourceFileName(slot,row.media_type??'application/json',ordinal)}`;
    await writeFile(join(directory,file),typeof objects[sha]==='string'?objects[sha]:JSON.stringify(objects[sha]));
    seen.set(sha,file);
   }
  }
  manifest.push({slot:row.slot??null,role:row.role??null,reference:ref,label:row.label??null,media_type:row.media_type??'application/json',file,sha256:sha});
 }
 await writeFile(join(directory,'sources.json'),JSON.stringify(manifest));
}

export async function writeDownload(directory:string,run:Record<string,unknown>,catalog:FlatCatalog,objects:Record<string,unknown>=caseGroup().objects):Promise<string>{
 const {mkdir,writeFile}=await import('node:fs/promises'),{join}=await import('node:path');
 await mkdir(join(directory,'knowledge'),{recursive:true});
 await writeFile(join(directory,'knowledge','nodes.jsonl'),nodesText(catalog,String(run.run)));
 await writeSources(directory,run.sources,objects);
 const file=join(directory,'run.json');await writeFile(file,JSON.stringify(run));return file;
}
