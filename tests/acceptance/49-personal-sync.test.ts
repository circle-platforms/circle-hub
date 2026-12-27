import {REQUIRED_FILES} from '../../contracts/src/pack.ts';
// Real Hub HTTP/MCP sync over synthetic resources and a temporary PostgreSQL.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import {readFileSync} from 'node:fs';
import {decodePersonalSyncObject} from '../../contracts/src/sync-canonical.ts';
import {PersonalSyncResult,PersonalSyncState,PersonalSyncSessionReply,PersonalSyncShareResult,PERSONAL_SYNC_HTTP_ROUTES,PERSONAL_SYNC_CAPABILITY_ROUTES} from '../../contracts/src/sync.ts';
import {requestHttp} from './support/console.ts';
import {createTestHub,type TestHub} from '../../hub/server/testing-real.ts';
import {encodePersonalSyncObject} from '../../contracts/src/sync-canonical.ts';
import {SyncObjectKindSchema} from '../../contracts/generated/vocabulary.ts';
import {sha256Hex,canonicalize} from '../../hub/records/api.ts';
import {connect} from './support/mcp.ts';

// One Hub for the file: sync state belongs to an account, and every test has accounts of its own.
let hub:TestHub;
before(async()=>{hub=await createTestHub({repositoryPacks:false,stubs:false,mindmapSkill:false,workbookSkill:false,xmlSkill:false,htmlSkill:false});});
after(()=>hub?.close());

test('two clients resume one account transport without publishing staged memory or bypassing six-tool and purge boundaries',async t=>{
 const owner=await hub.createUser('合成同步作者'),other=await hub.createUser('合成同步其他成员'),api=hub.records.personalSync!;
 const client=await connect(hub,owner.token),reader=await connect(hub,other.token);t.after(()=>client.close());t.after(()=>reader.close());
 const sdk=await hub.client(owner.token);t.after(()=>sdk.close());assert.equal((await sdk.listTools()).tools.length,6);
 const saved=await client.call('upload_file',{personal_entry:{kind:'observation',statement:'合成既有个人条目',path:'/notes'}});assert.equal(saved.isError,false,saved.text);
 const original=saved.out.personal_entry!;
 const principal=await hub.records.principals.authenticate('Bearer '+owner.token);assert.ok(principal);assert.equal(principal.id,owner.user.id);
 const initial=await api.state(principal),sessions=[];
 for(let n=0;n<2;n++){const client_id=randomUUID();await api.registerClient(principal,{client_id,name:'合成同步设备'+n});sessions.push(await api.openSession(principal,{client_id,epoch:initial.epoch,known_state:initial.state_version,base_snapshot:null}));}
 const bytes=encodePersonalSyncObject({schema:'personal-sync-object@1',kind:SyncObjectKindSchema.enum.memory_revision,body:{item_id:randomUUID(),parents:[],directory_id:randomUUID(),title:'合成尚未提交的记忆',markdown:'合成仅在同步暂存的偏好',state:'enabled'}}),id=sha256Hex(bytes);
 const batch={schema:'personal-sync-upload@1',epoch:initial.epoch,operation_id:randomUUID(),objects:[{id,bytes_base64:Buffer.from(bytes).toString('base64')}]};
 const receipt=await api.upload(principal,sessions[0].session_id,batch);assert.equal(receipt.counts.accepted,1);assert.deepEqual(await api.upload(principal,sessions[0].session_id,batch),receipt);
 assert.deepEqual(await api.missing(principal,sessions[1].session_id,{epoch:initial.epoch,objects:[id]}),{missing:[]});
 assert.deepEqual((await api.download(principal,sessions[1].session_id,{epoch:initial.epoch,objects:[id]})).objects,batch.objects);
 assert.equal((await api.state(principal)).state_version,initial.state_version);assert.equal((await api.state(principal)).last_synced_at,null);
 const memories=await client.call('get_nodes',{memory:{scope:'personal'}});assert.equal(memories.isError,false,memories.text);assert.ok(!memories.text.includes('合成仅在同步暂存'));
 assert.equal((await client.call('get_nodes',{reference:'src:'+id})).isError,true);
 assert.equal((await reader.call('get_nodes',{reference:original.reference})).isError,true);
 for(const by of [other.principal,hub.admin.principal]){
  const state=await api.state(by),client_id=randomUUID();await api.registerClient(by,{client_id,name:'合成隔离设备'});const own=await api.openSession(by,{client_id,epoch:state.epoch,known_state:null,base_snapshot:null});
  assert.deepEqual(await api.download(by,own.session_id,{epoch:state.epoch,objects:[id]}),{objects:[],missing:[id]});
  await assert.rejects(api.inventory(by,sessions[0].session_id,state.epoch),{code:'SOURCE_UNAVAILABLE'});
 }
 await hub.records.personalPayloads!.purge(principal,initial.epoch);
 await assert.rejects(api.download(principal,sessions[1].session_id,{epoch:initial.epoch,objects:[id]}),{code:'SYNC_MODE_LOCAL'});
 const read=await client.call('get_nodes',{reference:original.reference});assert.equal(read.isError,true);assert.ok(!read.text.includes('合成既有个人条目'));
 assert.equal((await api.state(principal)).used_bytes,0);
});

test('console and MCP edits participate in sync CAS; manifest-only sync cannot install or execute a personal workflow',async t=>{
 const owner=await hub.createUser('合成同步编辑者'),client=await connect(hub,owner.token);t.after(()=>client.close());
 const sync=hub.hub.knowledge.personalSync!,api=sync.transport,{openConsole}=await import('./support/console.ts'),browser=await openConsole(hub,owner.token);
 const written=await client.call('upload_file',{memory:{space:'personal',expected_version:null,title:'合成初始偏好',markdown:'合成 MCP 写入',client_key:'sync-native'}});assert.equal(written.isError,false,written.text);const memory=written.out.memory_write!;
 const state=await sync.state(owner.principal),client_id=randomUUID();await api.registerClient(owner.principal,{client_id,name:'合成同步客户端'});const session=await sync.openSession(owner.principal,{client_id,epoch:state.epoch,known_state:state.state_version,base_snapshot:state.snapshot});
 const page=await browser.get('/console/knowledge?view=memory&scope=personal'),csrf=/name="csrf" value="([^"]+)"/.exec(page.body)?.[1]??'';
 const changed=await browser.post('/console/knowledge/do/memory-write',{csrf,space:'personal',document:memory.document,expected_version:memory.version,markdown:'合成控制台更新',client_key:'sync-console'});assert.equal(changed.status,303,changed.body);
 await assert.rejects(sync.commit(owner.principal,session.session_id,{schema:'personal-sync-commit@1',epoch:state.epoch,operation_id:randomUUID(),expected_state:state.state_version,base_snapshot:state.snapshot,snapshot:state.snapshot}),{code:'SYNC_VERSION_CONFLICT'});
 const fresh=await sync.state(owner.principal);assert.notEqual(fresh.state_version,state.state_version);assert.equal(fresh.last_synced_at,null);
 const object=(kind:string,body:unknown)=>({schema:'personal-sync-object@1',kind,body}),make=(value:unknown)=>{const bytes=encodePersonalSyncObject(value);return {id:sha256Hex(bytes),bytes_base64:Buffer.from(bytes).toString('base64')};};
 const snapshot=await api.object(owner.principal,fresh.epoch,fresh.snapshot!);assert.equal(snapshot?.kind,'snapshot');const items=[];
 if(snapshot?.kind==='snapshot')for(const id of snapshot.body.pages){const page=await api.object(owner.principal,fresh.epoch,id);if(page?.kind==='inventory_page')items.push(...page.body.items);}
 const manifest=object('pack_manifest',{item_id:randomUUID(),parents:[],manifest:{schema:'pack@1',id:'synthetic-manifest-only',version:'1.0.0',kind:'workflow',title:'合成仅清单',description:'合成文件元数据，不含实现',files:[...REQUIRED_FILES.workflow].sort().map(path=>({path,sha256:'1'.repeat(64),size:1}))}}),manifestId=make(manifest).id;
 items.push({kind:'pack_manifest',item_id:(manifest.body as {item_id:string}).item_id,heads:[manifestId]});items.sort((a,b)=>(a.kind+':'+a.item_id)<(b.kind+':'+b.item_id)?-1:1);
 const inventory=object('inventory_page',{items}),candidate=object('snapshot',{parents:[fresh.snapshot!],pages:[make(inventory).id]});await api.upload(owner.principal,session.session_id,{schema:'personal-sync-upload@1',epoch:fresh.epoch,operation_id:randomUUID(),objects:[manifest,inventory,candidate].map(make)});
 const result=await sync.commit(owner.principal,session.session_id,{schema:'personal-sync-commit@1',epoch:fresh.epoch,operation_id:randomUUID(),expected_state:fresh.state_version,base_snapshot:fresh.snapshot,snapshot:make(candidate).id});assert.equal(result.projections!.find(p=>p.object===manifestId)?.installed,false);
 const listed=await client.call('list_task_packs',{});assert.doesNotMatch(listed.text,/synthetic-manifest-only/);const start=await client.call('start_run',{pack:'synthetic-manifest-only',pack_space:owner.user.id,inputs:{}});assert.equal(start.isError,true);assert.equal((await hub.hub.knowledge.memory.items(owner.principal,'personal')).length,1);
});

test('rendered personal forms cannot restore purged text after resuming a new epoch',async()=>{
 const owner=await hub.createUser('合成旧表单作者'),{openConsole}=await import('./support/console.ts'),browser=await openConsole(hub,owner.token),api=hub.records.personalSync!;
 const hidden=(body:string,name:string)=>new RegExp('name="'+name+'" value="([^"]+)"').exec(body)?.[1]??'';
 const knowledge=await browser.get('/console/knowledge/space?space='+owner.user.id+'&edit=1'),memory=await browser.get('/console/knowledge?view=memory&scope=personal&edit=1');assert.equal(knowledge.status,200,knowledge.body);assert.equal(memory.status,200,memory.body);
 const state=await api.state(owner.principal);assert.equal(hidden(knowledge.body,'personal_epoch'),state.epoch);assert.equal(hidden(memory.body,'personal_epoch'),state.epoch);
 await hub.records.personalPayloads!.purge(owner.principal,state.epoch);const local=await api.state(owner.principal);await api.resume(owner.principal,local.epoch,local.state_version);
 for(const [url,body] of [['entry',{space:owner.user.id,path:'/old',kind:'observation',statement:'合成不得恢复旧文',reason:'synthetic'}],['memory-write',{space:'personal',title:'合成不得恢复旧记忆',markdown:'合成旧文',expected_version:'',client_key:'stale'}]] as const){
  const result=await browser.post('/console/knowledge/do/'+url,{csrf:hidden(knowledge.body,'csrf'),personal_epoch:state.epoch,...body});assert.equal(result.status,400,result.body);assert.doesNotMatch(result.body,/内部错误/);
 }
 assert.equal((await hub.hub.knowledge.memory.items(owner.principal,'personal')).length,0);assert.equal((await hub.hub.knowledge.spaces!.search(owner.principal,'合成不得恢复','personal')).matches.length,0);
});

test('a purge also removes the personal original a run cited; the run shows its grounds as unavailable with the reason',async t=>{
 const owner=await hub.createUser('合成运行原件作者'),other=await hub.createUser('合成无关原件成员'),client=await connect(hub,owner.token);t.after(()=>client.close());
 const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{writePack,workflowPack}=await import('../../hub/runs/packs/testing/builder.ts');const directory=await mkdtemp(join(tmpdir(),'synthetic-run-originals-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const pack=workflowPack({id:'synthetic-run-original',product:{catalogs:[]}});pack.files['knowledge.json']={schema:'knowledge@1',requires:[]};const written=await writePack(join(directory,'review'),pack);assert.ok((await hub.hub.registry.personal!.publish(owner.principal,written.dir)).ok);
 const bytes=Buffer.from(JSON.stringify({items:[{id:'a',fields:{title:'合成运行独立持有'}}]})),source=await hub.hub.knowledge.spaces!.importFile(owner.principal,bytes,'application/json','synthetic-run.json','/private'),initial=await hub.records.personalSync!.state(owner.principal);
 assert.equal(await hub.records.artifacts.mayDeclareUpload(owner.principal,source.digest),false);const run=await client.call('start_run',{pack:pack.id,pack_space:owner.user.id,inputs:{target:{reference:'src:'+source.body.sha256,artifact:source.digest}}});assert.equal(run.isError,false,run.text);
 const stored=(await hub.records.store.find<{sources:Array<{artifact?:string;upload_declaration?:{by:string}}>}>({kind:'run',key:'runs.id',value:run.out.run!.run,limit:1})).items[0];assert.equal(stored.body.sources.find(s=>s.artifact===source.digest)?.upload_declaration,undefined);
 // Owner ruling 3 (issue 141): the pre-check and the console confirmation name the run-held copy and the affected run.
 const impact=await hub.hub.knowledge.personalSync!.modeCheck(owner.principal,{mode:'local'});assert.equal(impact.run_held_originals,1);assert.equal(impact.affected_runs,1);
 const {openConsole}=await import('./support/console.ts'),browser=await openConsole(hub,owner.token),confirm=await browser.get('/console/knowledge?scope=personal&sync=local');assert.equal(confirm.status,200);
 assert.match(confirm.body.replace(/<[^>]+>/g,''),/任务引用过的 1 份私人原文一并清除；1 个任务的根据将标为“根据不可用”，原因：运行引用的私人原文已随所有者清除 Hub 上的私人空间而清除/);assert.match(confirm.body,/data-purge-run-citations/);
 await hub.records.personalPayloads!.purge(owner.principal,initial.epoch);assert.equal(await hub.hub.knowledge.spaces!.current(owner.user.id),null);
 assert.equal(await hub.records.artifacts.sourceForRun(owner.principal,source.body.sha256,run.out.run!.run,{record:source.digest}),null,'the run-held copy is gone');assert.equal(await hub.records.objects.get(source.body.sha256),null);
 const detail=await hub.hub.runs.getRun(owner.principal,run.out.run!.run);assert.deepEqual(detail?.grounds_purged?.map(row=>row.reference),['src:'+source.body.sha256]);
 assert.deepEqual((await hub.records.store.get(stored.digest))?.body,stored.body,'the run record is unchanged');
 const page=await browser.task(run.out.run!.run);assert.equal(page.status,200);assert.match(page.body,/data-grounds-purged>.*?<span class="ch-banner-text"><strong>根据不可用<\/strong>；运行引用的私人原文已随所有者清除 Hub 上的私人空间而清除（1 项来源）/s);
 assert.equal(await hub.hub.runs.getRun(hub.admin.principal,run.out.run!.run),null);assert.equal(await hub.records.artifacts.sourceForRun(other.principal,source.body.sha256,run.out.run!.run,{record:source.digest}),null);assert.equal(await hub.records.artifacts.mayDeclareUpload(owner.principal,source.digest),false);
});

test('HTTP sync commits personal memory for six-tool readers and mode receipts survive purge and a fresh epoch',async t=>{
 const owner=await hub.createUser('合成 HTTP 同步作者'),other=await hub.createUser('合成 HTTP 同步隔离');
 const {requestHttp}=await import('./support/console.ts');const call=async(token:string,path:string,body?:unknown)=>{const reply=await requestHttp(hub.port,'/api/sync/v1'+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+token,...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {...reply,json:JSON.parse(reply.body)};};
 const initial=(await call(owner.token,'/state')).json,sessions=[];
 for(let n=0;n<2;n++){const client_id=randomUUID();assert.equal((await call(owner.token,'/clients',{client_id,name:'synthetic HTTP client '+n})).status,200);const session=await call(owner.token,'/sessions',{client_id,epoch:initial.epoch,known_state:initial.state_version,base_snapshot:initial.snapshot});assert.equal(session.status,200,session.body);sessions.push(session.json);}
 const object=(kind:string,body:unknown)=>({schema:'personal-sync-object@1',kind,body}),encoded=(value:unknown)=>{const bytes=encodePersonalSyncObject(value);return {id:sha256Hex(bytes),bytes_base64:Buffer.from(bytes).toString('base64')};},directory=randomUUID(),item=randomUUID();
 const root=object('directory_revision',{item_id:directory,parents:[],parent_directory:null,name:''}),memo=object('memory_revision',{item_id:item,parents:[],directory_id:directory,title:'合成 HTTP 偏好',markdown:'synthetic HTTP preference',state:'enabled'}),rows=[{kind:'directory_revision',item_id:directory,heads:[encoded(root).id]},{kind:'memory_revision',item_id:item,heads:[encoded(memo).id]}];
 const page=object('inventory_page',{items:rows}),snapshot=object('snapshot',{parents:initial.snapshot?[initial.snapshot]:[],pages:[encoded(page).id]}),objects=[root,memo,page,snapshot].map(encoded);
 const upload=await call(owner.token,'/sessions/'+sessions[0].session_id+'/upload',{schema:'personal-sync-upload@1',epoch:initial.epoch,operation_id:randomUUID(),objects});assert.equal(upload.status,200,upload.body);
 const request={schema:'personal-sync-commit@1',epoch:initial.epoch,operation_id:randomUUID(),expected_state:initial.state_version,base_snapshot:initial.snapshot,snapshot:encoded(snapshot).id};const committed=await call(owner.token,'/sessions/'+sessions[0].session_id+'/commit',request);assert.equal(committed.status,200,committed.body);assert.ok(committed.json.state.last_synced_at);
 assert.equal((await call(owner.token,'/sessions/'+sessions[1].session_id+'/commit',{...request,operation_id:randomUUID()})).status,409);assert.deepEqual((await call(owner.token,'/operations/'+request.operation_id+'?epoch='+initial.epoch)).json,committed.json);
 const reader=await connect(hub,owner.token);t.after(()=>reader.close());const memories=await reader.call('get_nodes',{memory:{scope:'personal'}});assert.equal(memories.isError,false,memories.text);assert.match(memories.text,/合成 HTTP 偏好/);
 const foreign=await call(other.token,'/operations/'+request.operation_id+'?epoch='+initial.epoch),absent=await call(other.token,'/operations/'+randomUUID()+'?epoch='+initial.epoch);assert.equal(foreign.status,404);assert.deepEqual(foreign.json,absent.json);
 const check=(await call(owner.token,'/mode/check',{mode:'local'})).json,purge={epoch:initial.epoch,expected_state:check.expected_state,operation_id:randomUUID(),mode:'local',check:check.check,confirm_purge:true};
 // Decision 137: the token alone is refused; the owner confirms the recorded request (console path in hub/server/sync-neutral.test.ts) and the identical retry replays it.
 const refused=await call(owner.token,'/mode',purge);assert.equal(refused.status,403,refused.body);assert.equal(refused.json.code,'SYNC_PURGE_CONFIRMATION_REQUIRED');assert.equal((await call(owner.token,'/state')).json.mode,'hub');
 const pending=await hub.records.personalSync!.purgeRequests(owner.principal);assert.equal(pending.length,1);await hub.records.personalSync!.confirmPurge(owner.principal,pending[0].digest);
 const local=await call(owner.token,'/mode',purge);assert.equal(local.status,200,local.body);assert.equal(local.json.state.mode,'local');assert.equal(local.json.state.used_bytes,0);
 // What the owner keeps on the devices is not told as an empty space.
 for(const asked of [{paths:['/']},{search:'合成',scope:'personal'},{memory:{scope:'personal'}}]){const kept=await reader.call('get_nodes',asked);assert.deepEqual(kept.out.warnings?.map(warning=>warning.code),['SOURCE_UNAVAILABLE'],kept.text);assert.notEqual(kept.out.coverage?.complete,true,kept.text);}
 assert.equal((await call(owner.token,'/sessions/'+sessions[0].session_id+'/download',{epoch:initial.epoch,objects:[encoded(memo).id]})).status,409);
 const resumed=await call(owner.token,'/mode',{epoch:initial.epoch,expected_state:local.json.state.state_version,operation_id:randomUUID(),mode:'hub',check:null,confirm_purge:false});assert.equal(resumed.status,200,resumed.body);assert.notEqual(resumed.json.state.epoch,initial.epoch);assert.deepEqual((await call(owner.token,'/operations/'+purge.operation_id+'?epoch='+initial.epoch)).json,local.json);assert.equal((await hub.hub.knowledge.memory.items(owner.principal,'personal')).length,0);
});

const exchange=JSON.parse(readFileSync(new URL('../../contracts/test-fixtures/sync/v1/exchange.json',import.meta.url),'utf8'));
const shared=JSON.parse(readFileSync(new URL('../../contracts/test-fixtures/sync/v1/scenarios.json',import.meta.url),'utf8'));
const golden=new Map<string,{id:string;canonical:string}>([...shared.objects,...Object.values(exchange.objects) as {id:string;canonical:string}[]].map(row=>[row.id,row]));
async function exchangeHub(){
 const owner=await hub.createUser('合成冻结样例作者'+randomUUID().slice(0,8));
 const call=async(path:string,body?:unknown,token=owner.token)=>{const reply=await requestHttp(hub.port,'/api/sync/v1'+path,{method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+token,...(body===undefined?{}:{'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {...reply,json:JSON.parse(reply.body)};};
 const state=async()=>{const reply=await call('/state');assert.equal(reply.status,200,reply.body);return PersonalSyncState.parse(reply.json);};
 const open=async(index:number,current:ReturnType<typeof PersonalSyncState.parse>)=>{const client_id=exchange.clients[index];assert.equal((await call('/clients',{client_id,name:'synthetic frozen client '+index})).status,200);const reply=await call('/sessions',{client_id,epoch:current.epoch,known_state:current.state_version,base_snapshot:current.snapshot});assert.equal(reply.status,200,reply.body);return PersonalSyncSessionReply.parse(reply.json);};
 const upload=async(session:string,epoch:string,ids:string[])=>{const objects=ids.map(id=>{const row=golden.get(id);assert.ok(row,id);return {id,bytes_base64:Buffer.from(row.canonical).toString('base64')};});const request={schema:'personal-sync-upload@1',epoch,operation_id:randomUUID(),objects};const reply=await call('/sessions/'+session+'/upload',request);assert.equal(reply.status,200,reply.body);return request;};
 const commit=(session:string,current:ReturnType<typeof PersonalSyncState.parse>,snapshot:string,base:string|null=current.snapshot,operation_id:string=randomUUID())=>call('/sessions/'+session+'/commit',{schema:'personal-sync-commit@1',epoch:current.epoch,operation_id,expected_state:current.state_version,base_snapshot:base,snapshot});
 const id=(name:string):string=>exchange.objects[name].id;
 return {hub,owner,call,state,open,upload,commit,id};
}

test('frozen two-client HTTP vectors retain both offline memory revisions until an explicit resolution',async t=>{
 const w=await exchangeHub(),initial=await w.state();assert.equal(initial.snapshot,null);const bootstrap=await w.open(0,initial);
 await w.upload(bootstrap.session_id,initial.epoch,[w.id('directory'),exchange.memory.base,w.id('memory-base-page'),w.id('memory-base')]);
 const committed=randomUUID(),baseReply=await w.commit(bootstrap.session_id,initial,w.id('memory-base'),initial.snapshot,committed);assert.equal(baseReply.status,200,baseReply.body);const base=PersonalSyncResult.parse(baseReply.json);
 // The receipt of a commit is its answer; for another member it is as absent as a commit nobody made.
 const receipt=(operation:string,token?:string)=>w.call('/operations/'+operation+'?epoch='+initial.epoch,undefined,token),other=await hub.createUser('合成冻结样例旁人');
 assert.deepEqual((await receipt(committed)).json,baseReply.json);const foreign=await receipt(committed,other.token),absent=await receipt(randomUUID(),other.token);assert.equal(foreign.status,404);assert.deepEqual(foreign.json,absent.json);
 const a=await w.open(0,base.state),b=await w.open(1,base.state);
 await w.upload(a.session_id,initial.epoch,[exchange.memory.left,w.id('memory-left-page'),w.id('memory-left')]);await w.upload(b.session_id,initial.epoch,[exchange.memory.right,w.id('memory-right-page'),w.id('memory-right')]);
 const leftReply=await w.commit(a.session_id,base.state,w.id('memory-left'));assert.equal(leftReply.status,200,leftReply.body);const left=PersonalSyncResult.parse(leftReply.json);
 const refused=await w.commit(b.session_id,base.state,w.id('memory-right'));assert.equal(refused.status,409,refused.body);assert.equal(refused.json.code,exchange.memory.stale_code);assert.equal(refused.json.state.snapshot,left.state.snapshot);
 await w.upload(b.session_id,initial.epoch,[w.id('memory-conflict-page'),w.id('memory-conflict')]);const conflictReply=await w.commit(b.session_id,left.state,w.id('memory-conflict'),base.state.snapshot);assert.equal(conflictReply.status,200,conflictReply.body);const conflict=PersonalSyncResult.parse(conflictReply.json);assert.equal(conflict.state.status,'conflicted');assert.equal(conflict.conflicts.length,1);assert.deepEqual(conflict.conflicts[0].heads,exchange.memory.expected_heads);
 const reader=await connect(w.hub,w.owner.token);t.after(()=>reader.close());const waiting=await reader.call('get_nodes',{memory:{scope:'personal',for_session:true}});assert.equal(waiting.isError,false,waiting.text);assert.equal(waiting.out.memory_page?.conflict_count,1);assert.equal(waiting.out.memory_page?.items.length,0);
 await w.upload(a.session_id,initial.epoch,[exchange.memory.resolved,w.id('memory-resolved-page'),w.id('memory-resolved')]);const resolvedReply=await w.commit(a.session_id,conflict.state,w.id('memory-resolved'));assert.equal(resolvedReply.status,200,resolvedReply.body);const resolved=PersonalSyncResult.parse(resolvedReply.json);assert.equal(resolved.conflicts.length,0);
 const loaded=await reader.call('get_nodes',{memory:{scope:'personal',for_session:true}});assert.equal(loaded.isError,false,loaded.text);assert.equal(loaded.out.memory_page?.items.length,1);const document=loaded.out.memory_page!.items[0];assert.equal((await w.hub.hub.knowledge.memory.read(w.owner.principal,document.document,document.version)).markdown,exchange.memory.expected_markdown);
});

test('frozen HTTP source vectors preserve original bytes and reverify a fabricated quote as unverified',async()=>{
 const w=await exchangeHub(),initial=await w.state(),session=await w.open(0,initial);
 const batch=await w.upload(session.session_id,initial.epoch,['directory','source-bytes','quotation','source','verified-entry','knowledge-verified-page','knowledge-verified'].map(w.id));
 const retried=await w.call('/sessions/'+session.session_id+'/upload',batch);assert.equal(retried.status,200,retried.body);assert.equal(retried.json.counts.accepted,batch.objects.length,'a lost response recovers the original receipt');
 const goodReply=await w.commit(session.session_id,initial,w.id('knowledge-verified'));assert.equal(goodReply.status,200,goodReply.body);const good=PersonalSyncResult.parse(goodReply.json);
 {const current=await w.hub.hub.knowledge.spaces!.current(w.owner.user.id),record=(await w.hub.records.store.get<{session:string|null;sync_private?:boolean}>(current!.body.entries[0].record))!;const audit=(await w.hub.records.store.find<{token:string;route:string}>({kind:'action',key:'personal.sync.http.request',value:record.body.session??'',limit:2})).items;assert.ok(record.body.sync_private!==undefined);assert.equal(audit.length,2,'a projected entry names its audited sync request');assert.ok(audit.every(row=>row.body.route===PERSONAL_SYNC_HTTP_ROUTES.commit.path));}assert.equal(good.verification.find(row=>row.object===w.id('verified-entry'))?.status,exchange.knowledge.verified_status);
 const spaces=w.hub.hub.knowledge.spaces!,source=await spaces.source(w.owner.principal,exchange.knowledge.raw_sha256);assert.deepEqual(Buffer.from(source!.bytes!),Buffer.from(exchange.knowledge.raw_base64,'base64'));
 const current=await spaces.current(w.owner.user.id);assert.ok(current);const admitted=await spaces.entry(w.owner.principal,current.root,'/',current.body.entries[0].entry);assert.equal(admitted?.body.content.statement,exchange.knowledge.statement);assert.equal(admitted?.row.status,exchange.knowledge.verified_status);
 await w.upload(session.session_id,initial.epoch,['wrong-quotation','unverified-entry','knowledge-unverified-page','knowledge-unverified'].map(w.id));const badReply=await w.commit(session.session_id,good.state,w.id('knowledge-unverified'));assert.equal(badReply.status,200,badReply.body);const bad=PersonalSyncResult.parse(badReply.json),observed=bad.verification.find(row=>row.object===w.id('unverified-entry'));assert.equal(observed?.status,exchange.knowledge.wrong_quote_status);assert.ok(observed?.codes.includes(exchange.knowledge.wrong_quote_code));
 const latest=await spaces.current(w.owner.user.id);assert.ok(latest);assert.equal(latest.body.entries.length,1);const rechecked=await spaces.entry(w.owner.principal,latest.root,'/',latest.body.entries[0].entry);assert.equal(rechecked?.row.status,exchange.knowledge.wrong_quote_status);
 const downloaded=await w.call('/sessions/'+session.session_id+'/download',{epoch:initial.epoch,objects:[w.id('source-bytes')]});assert.equal(downloaded.status,200,downloaded.body);const raw=decodePersonalSyncObject(Buffer.from(downloaded.json.objects[0].bytes_base64,'base64'),w.id('source-bytes'));assert.equal(raw.kind,'bytes');if(raw.kind==='bytes')assert.equal(raw.body.bytes_base64,exchange.knowledge.raw_base64);
});

test('the frozen single-item share vectors hold against a real Hub: identity, merged and rejected receipts, the identical repeat, and never_synced unchanged by a share',async()=>{
 const w=await exchangeHub(),vectors=JSON.parse(readFileSync(new URL('../../contracts/test-fixtures/sync/v1-capabilities/share.json',import.meta.url),'utf8')),states=JSON.parse(readFileSync(new URL('../../contracts/test-fixtures/sync/v1-capabilities/state.json',import.meta.url),'utf8'));
 const initial=await w.state();assert.equal(initial.never_synced,states.states[0].body.never_synced,'a fresh account has never synced');
 const answers=new Map<string,string>();
 for(const row of vectors.cases){
  // The vectors carry a synthetic epoch; the account's own epoch takes its place and the identity follows the formula.
  const request={...row.request,epoch:initial.epoch},identity=sha256Hex(canonicalize({path:PERSONAL_SYNC_CAPABILITY_ROUTES.share.path,request}));
  assert.equal(sha256Hex(canonicalize({path:vectors.identity.path,request:row.request})),row.request_identity,row.name+': the vector identity is the formula of the server');
  const reply=await w.call('/share',request);assert.equal(reply.status,200,reply.body);const answer=PersonalSyncShareResult.parse(reply.json);
  assert.equal(answer.request,identity,row.name);
  for(const key of ['operation_id','item_id','object','status','code','message'] as const)assert.deepEqual(answer[key],row.answer[key],row.name+': '+key);
  assert.equal(answer.reference===null,row.answer.reference===null);assert.equal(answer.team_root===null,row.answer.team_root===null);
  if(row.repeats)assert.equal(reply.body,answers.get(row.repeats),'the identical request returns the original answer byte for byte');else answers.set(row.name,reply.body);
 }
 const after=await w.state();assert.equal(after.never_synced,true,'a single-item share is not a sync of the personal space');assert.equal(after.state_version,initial.state_version);
});
