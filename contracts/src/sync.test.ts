import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {encodePersonalSyncObject,decodePersonalSyncObject,personalSyncObjectId} from './sync-canonical.ts';
import {PersonalSyncObject,PersonalSyncShare,PersonalSyncShareResult,PersonalSyncState,PERSONAL_SYNC_CAPABILITY_ROUTES,PersonalSyncCommit,PersonalSyncUpload,PersonalSyncModeChange,PERSONAL_SYNC_HTTP_ROUTES,PersonalSyncError,KnowledgeSyncDiscovery,PERSONAL_SYNC_CAPABILITIES,KNOWLEDGE_MCP_CAPABILITIES,personalSyncErrorDetail,personalSyncErrorStatus} from './sync.ts';
import {TOOLS,UploadFileInput,GetNodesInput} from './tools.ts';
const fixtures=JSON.parse(readFileSync(new URL('../test-fixtures/sync/v1/encoding.json',import.meta.url),'utf8'));
test('the shared client encoding vectors fix canonical bytes and identities independently of storage',()=>{
 for(const fixture of fixtures.cases){
  assert.equal(Buffer.from(encodePersonalSyncObject(fixture.input)).toString(),fixture.canonical,fixture.name);
  assert.equal(personalSyncObjectId(fixture.input),fixture.sha256,fixture.name);
  assert.ok(PersonalSyncObject.safeParse(decodePersonalSyncObject(Buffer.from(fixture.canonical),fixture.sha256)).success);
 }
 const raw=Buffer.from(fixtures.cases[4].input.body.bytes_base64,'base64');
 assert.equal(createHash('sha256').update(raw).digest('hex'),fixtures.raw_source_sha256);
 assert.equal(raw.toString(),'\uFEFF证据\r\ne\u0301\r\n');
});
test('wire encoding rejects alternate spellings, malformed text, collisions and changed identities',()=>{
 const f=fixtures.cases[0],bytes=Buffer.from(f.canonical);
 for(const input of [Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),bytes]),Buffer.from(' '+f.canonical),Buffer.from(f.canonical.replace('"body":','"body":{},"body":')),Buffer.from([0xff])])assert.throws(()=>decodePersonalSyncObject(input,f.sha256));
 assert.throws(()=>decodePersonalSyncObject(bytes,'f'.repeat(64)));
 assert.throws(()=>encodePersonalSyncObject({...f.input,body:{...f.input.body,markdown:'\ud800'}}));
 const entry={schema:'personal-sync-object@1',kind:'entry_revision',body:{item_id:f.input.body.item_id,parents:[],directory_id:f.input.body.directory_id,content:{kind:'definition',statement:'合成',data:{'é':1,'e\u0301':2},applicability:null},grounds:[]}};
 assert.throws(()=>encodePersonalSyncObject(entry),/collision/);
 for(const encoded of ['YQ','YR==','YQ==\n'])assert.equal(PersonalSyncObject.safeParse({schema:'personal-sync-object@1',kind:'bytes',body:{bytes_base64:encoded}}).success,false);
});
test('strict HTTP payloads require CAS, namespace and explicit purge intent without entering MCP',()=>{
 const epoch='11111111-1111-4111-8111-111111111111',hash='a'.repeat(64);
 const commit={schema:'personal-sync-commit@1',epoch,operation_id:'synthetic-1',expected_state:hash,base_snapshot:null,snapshot:hash};
 assert.ok(PersonalSyncCommit.safeParse(commit).success);
 for(const field of ['epoch','expected_state','operation_id']){const input={...commit} as Record<string,unknown>;delete input[field];assert.equal(PersonalSyncCommit.safeParse(input).success,false);}
 assert.equal(PersonalSyncCommit.safeParse({...commit,owner:'another-member'}).success,false);
 assert.equal(PersonalSyncUpload.safeParse({schema:'personal-sync-upload@1',epoch,operation_id:'upload',objects:[{id:hash,bytes_base64:''},{id:hash,bytes_base64:''}]}).success,false);
 const mode={epoch,operation_id:'mode',mode:'local',expected_state:hash,check:hash,confirm_purge:true};
 assert.ok(PersonalSyncModeChange.safeParse(mode).success);assert.equal(PersonalSyncModeChange.safeParse({...mode,confirm_purge:false}).success,false);
 assert.equal(TOOLS.length,6);assert.equal(Object.keys(PERSONAL_SYNC_HTTP_ROUTES).length,12);
 assert.equal(UploadFileInput.safeParse({sync:commit}).success,false);assert.equal(GetNodesInput.safeParse({sync:commit}).success,false);
});
test('shared synthetic scenarios contain typed knowledge and memory with valid content identities',()=>{
 const scenarios=JSON.parse(readFileSync(new URL('../test-fixtures/sync/v1/scenarios.json',import.meta.url),'utf8'));
 for(const object of scenarios.objects)assert.ok(PersonalSyncObject.safeParse(decodePersonalSyncObject(Buffer.from(object.canonical),object.id)).success);
 const ids=new Set(scenarios.objects.map((v:{id:string})=>v.id));
 for(const scenario of scenarios.merges)for(const id of [...scenario.base,...scenario.left,...scenario.right,...scenario.expected_heads])assert.ok(ids.has(id));
 assert.equal(scenarios.transfers[1].expected_missing[0],scenarios.transfers[1].foreign_owned[0]);
 // Live HTTP exchange coverage is separate; parsing these fixtures proves coherence only.
});
test('byte chunks are bounded and object identities never silently acquire content defaults',()=>{
 assert.equal(PersonalSyncObject.safeParse({schema:'personal-sync-object@1',kind:'bytes',body:{bytes_base64:Buffer.alloc(1024*1024+1).toString('base64')}}).success,false);
 const f=fixtures.cases[0];
 const entry={schema:'personal-sync-object@1',kind:'entry_revision',body:{item_id:f.input.body.item_id,directory_id:f.input.body.directory_id,parents:[],content:{kind:'definition',statement:'合成'},grounds:[]}};
 assert.equal(PersonalSyncObject.safeParse(entry).success,false);
});
test('the shared HTTP route manifest is separate from the model tool protocol',()=>{
 const http=JSON.parse(readFileSync(new URL('../test-fixtures/sync/v1/http.json',import.meta.url),'utf8'));
 assert.deepEqual(http.routes,PERSONAL_SYNC_HTTP_ROUTES);
 assert.ok(Object.values(PERSONAL_SYNC_HTTP_ROUTES).every(route=>route.path.startsWith('/api/sync/v1/')));
});

test('frozen HTTP exchanges use closed typed object graphs and the existing portable memory revisions',()=>{
 const exchange=JSON.parse(readFileSync(new URL('../test-fixtures/sync/v1/exchange.json',import.meta.url),'utf8')),shared=JSON.parse(readFileSync(new URL('../test-fixtures/sync/v1/scenarios.json',import.meta.url),'utf8'));
 const rows=[...shared.objects,...Object.values(exchange.objects) as {id:string;canonical:string}[]],ids=new Set(rows.map(row=>row.id));
 for(const row of rows){
  const object=decodePersonalSyncObject(Buffer.from(row.canonical),row.id);assert.equal(Buffer.from(encodePersonalSyncObject(object)).toString(),row.canonical);
  const body=object.body,links=[...('parents'in body?body.parents:[])];
  if(object.kind==='source_revision')links.push(...object.body.chunks);
  if(object.kind==='entry_revision')for(const ground of object.body.grounds){links.push(ground.quotation);if('source'in ground)links.push(ground.source);if('entry'in ground)links.push(ground.entry);}
  if(object.kind==='snapshot')links.push(...object.body.pages);
  if(object.kind==='inventory_page')for(const item of object.body.items)links.push(...item.heads);
  for(const link of links)assert.ok(ids.has(link),link);
 }
 assert.deepEqual(exchange.memory.expected_heads,[exchange.memory.left,exchange.memory.right].sort());
 const resolved=rows.find(row=>row.id===exchange.memory.resolved);assert.ok(resolved);const revision=decodePersonalSyncObject(Buffer.from(resolved.canonical),resolved.id);assert.equal(revision.kind,'memory_revision');if(revision.kind==='memory_revision'){assert.deepEqual(revision.body.parents,exchange.memory.expected_heads);assert.equal(revision.body.markdown,exchange.memory.expected_markdown);}
 const raw=decodePersonalSyncObject(Buffer.from(exchange.objects['source-bytes'].canonical),exchange.objects['source-bytes'].id);assert.equal(raw.kind,'bytes');if(raw.kind==='bytes'){assert.equal(raw.body.bytes_base64,exchange.knowledge.raw_base64);assert.match(Buffer.from(raw.body.bytes_base64,'base64').toString(),/^\uFEFF.*\r\n/);}
});

test('additive v1 capability vectors: discovery and error detail parse, the frozen v1 error shape stays valid',()=>{
 const vectors=(name:string)=>JSON.parse(readFileSync(new URL('../test-fixtures/sync/v1-capabilities/'+name,import.meta.url),'utf8'));
 const discovery=KnowledgeSyncDiscovery.parse(vectors('discovery.json'));
 assert.deepEqual(discovery.sync.versions[0].capabilities,Object.values(PERSONAL_SYNC_CAPABILITIES).sort());
 assert.equal(new URL(discovery.sync.versions[0].base_url).pathname+'/state',PERSONAL_SYNC_HTTP_ROUTES.state.path,'route templates stay fixed relative to the base');
 assert.deepEqual(Object.keys(discovery.mcp!.capabilities).sort(),Object.values(KNOWLEDGE_MCP_CAPABILITIES).sort());
 for(const row of vectors('errors.json').errors as Array<{body:{code:string;detail?:string};status:number;server_output:boolean}>){
  if(!row.server_output){assert.equal(PersonalSyncError.safeParse(row.body).success,false,'a newer code is not a v1 server output');assert.ok(row.body.detail);continue;}
  const body=PersonalSyncError.parse(row.body);
  assert.equal(personalSyncErrorStatus(body.code),row.status);
  if(body.detail!==undefined)assert.equal(body.detail,personalSyncErrorDetail(body.code as Parameters<typeof personalSyncErrorDetail>[0]));
 }
 assert.equal(PersonalSyncError.safeParse({code:'SYNC_OBJECT_INVALID',detail:''}).success,false,'detail is never empty');
 const baseDiscovery = vectors('discovery.json');
 assert.ok(KnowledgeSyncDiscovery.safeParse({ ...baseDiscovery, min_circle_version: '1.18.1' }).success);
 for (const bad of ['>=1.18.1', '^1.18.0', '1.18', '01.18.1', '']) {
  assert.equal(KnowledgeSyncDiscovery.safeParse({ ...baseDiscovery, min_circle_version: bad }).success, false, bad);
 }
});

test('discovery lists the components a Hub hosts: id, title and an endpoint on the origin of the issuer; the field is absent when the Hub hosts none (D06 R[8])',()=>{
 const vector=(name:string)=>JSON.parse(readFileSync(new URL('../test-fixtures/sync/v1-capabilities/'+name,import.meta.url),'utf8'));
 const plain=vector('discovery.json'),hosting=vector('discovery-components.json');
 assert.equal('components' in plain,false,'a Hub that hosts nothing serves the document it always did');
 assert.deepEqual(KnowledgeSyncDiscovery.parse(plain),plain);
 const parsed=KnowledgeSyncDiscovery.parse(hosting);
 assert.deepEqual(parsed.components,[{id:'automation-platform',title:'自动化环境管理',endpoint:'https://192.0.2.10/components/automation-platform/mcp'}]);
 const {components:_listed,...rest}=hosting;
 assert.deepEqual(rest,plain,'the component vector differs from the plain one by the components member alone');
 assert.deepEqual(Object.keys(parsed).slice(-2),['mcp','components'],'components follows every member a Hub without components serves');
 const entry=hosting.components[0];
 const valid=(components:unknown)=>KnowledgeSyncDiscovery.safeParse({...plain,components}).success;
 assert.equal(valid([entry]),true);
 assert.equal(valid([entry,{...entry,id:'other-one',endpoint:'https://192.0.2.10/components/other-one/mcp'}]),true);
 assert.equal(valid([]),false,'no components is the absence of the field');
 for(const id of ['','Automation','-start','has space','under_score','a'.repeat(65)])assert.equal(valid([{...entry,id}]),false,'id '+JSON.stringify(id));
 assert.equal(valid([{...entry,id:'a'.repeat(64)}]),true,'64 characters are allowed');
 assert.equal(valid([{...entry,title:''}]),false);
 assert.equal(valid([{...entry,title:'一'.repeat(121)}]),false);
 assert.equal(valid([{...entry,title:'一'.repeat(120)}]),true);
 assert.equal(valid([entry,{...entry,endpoint:'https://192.0.2.10/components/automation-platform/other'}]),false,'the same id twice is refused');
 assert.equal(valid([{...entry,endpoint:'https://192.0.2.99/components/automation-platform/mcp'}]),false,'an endpoint on another host');
 assert.equal(valid([{...entry,endpoint:'http://192.0.2.10/components/automation-platform/mcp'}]),false,'an endpoint on another scheme is another origin');
 assert.equal(valid([{...entry,endpoint:'https://192.0.2.10:8443/components/automation-platform/mcp'}]),false,'an endpoint on another port');
 assert.equal(valid([{...entry,endpoint:'ftp://192.0.2.10/components/automation-platform/mcp'}]),false);
 assert.equal(valid([{...entry,endpoint:'/components/automation-platform/mcp'}]),false,'the endpoint is an absolute URL');
 assert.equal(valid([{...entry,extra:true}]),false,'a component entry has exactly id, title and endpoint');
 assert.equal(valid(Array.from({length:65},(_,at)=>({id:'c'+at,title:'t',endpoint:'https://192.0.2.10/components/c'+at+'/mcp'}))),false,'at most 64 components');
});

// RFC 8785 for the members these vectors hold (strings, booleans, null, arrays, objects; no numbers): sorted keys, no
// whitespace, strings as JSON.stringify writes them. The client side computes the identity the same way.
const jcs=(value:unknown):string=>Array.isArray(value)?'['+value.map(jcs).join(',')+']':value!==null&&typeof value==='object'?'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+jcs((value as Record<string,unknown>)[key])).join(',')+'}':JSON.stringify(value);
test('single-item share vectors: the request carries the item and only its own sources, the answer names the request by its identity, and the identical repeat answers the same receipt',()=>{
 const vectors=JSON.parse(readFileSync(new URL('../test-fixtures/sync/v1-capabilities/share.json',import.meta.url),'utf8')),exchange=JSON.parse(readFileSync(new URL('../test-fixtures/sync/v1/exchange.json',import.meta.url),'utf8'));
 assert.equal(vectors.identity.path,PERSONAL_SYNC_CAPABILITY_ROUTES.share.path);
 const byName=new Map<string,any>(vectors.cases.map((row:{name:string})=>[row.name,row]));
 assert.deepEqual([...byName.keys()],['merged','repeat','rejected']);
 for(const row of vectors.cases){
  const request=PersonalSyncShare.parse(row.request);
  assert.deepEqual(request,row.request,row.name+': the request is a valid personal-sync-share@1 as it stands');
  assert.equal(createHash('sha256').update(jcs({path:PERSONAL_SYNC_CAPABILITY_ROUTES.share.path,request:row.request})).digest('hex'),row.request_identity,row.name+': identity');
  const answer=PersonalSyncShareResult.parse(row.answer);
  assert.equal(answer.request,row.request_identity);assert.equal(answer.operation_id,request.operation_id);assert.equal(answer.epoch,request.epoch);assert.equal(answer.object,request.item);
  // The objects are byte for byte the frozen exchange objects, and exactly the closure of the item: the entry revision,
  // its quotation bytes, the source revisions its source grounds name and their chunks.
  const names:string[]=row.objects??byName.get(row.repeats).objects;
  assert.deepEqual(request.objects,names.map(name=>({id:exchange.objects[name].id,bytes_base64:Buffer.from(exchange.objects[name].canonical).toString('base64')})));
  const decoded=new Map(request.objects.map(o=>[o.id,decodePersonalSyncObject(Buffer.from(o.bytes_base64,'base64'),o.id)]));
  const entry=decoded.get(request.item);assert.equal(entry?.kind,'entry_revision');
  const closure=new Set([request.item]);
  if(entry?.kind==='entry_revision'){assert.equal(answer.item_id,entry.body.item_id);for(const ground of entry.body.grounds){closure.add(ground.quotation);if('source'in ground){closure.add(ground.source);const source=decoded.get(ground.source);assert.equal(source?.kind,'source_revision');if(source?.kind==='source_revision')for(const chunk of source.body.chunks)closure.add(chunk);}}}
  assert.deepEqual(new Set(decoded.keys()),closure,row.name+': only the item and its own sources travel');
 }
 const merged=byName.get('merged'),repeat=byName.get('repeat'),rejected=byName.get('rejected');
 assert.equal(merged.answer.status,'merged');assert.equal(merged.answer.code,null);assert.ok(merged.answer.reference.startsWith('tree:'+merged.answer.team_root+'/'));
 assert.deepEqual(repeat.request,merged.request);assert.deepEqual(repeat.answer,merged.answer,'the identical request returns the original answer');
 assert.equal(rejected.answer.status,'rejected');assert.equal(rejected.answer.code,'SHARE_QUOTE_MISMATCH');assert.equal(rejected.answer.team_root,null);assert.equal(rejected.answer.reference,null);
 assert.notEqual(rejected.request_identity,merged.request_identity);
 assert.equal(PersonalSyncShareResult.safeParse({...merged.answer,code:'SHARE_DUPLICATE'}).success,false,'a merged receipt has no code');
 assert.equal(PersonalSyncShare.safeParse({...merged.request,team_mark:false}).success,false,'team_mark is always true');
});
test('first-sync-notice state vectors: never_synced is reported by servers that advertise the capability and absent otherwise',()=>{
 const vectors=JSON.parse(readFileSync(new URL('../test-fixtures/sync/v1-capabilities/state.json',import.meta.url),'utf8'));
 const [notice,plain]=vectors.states;
 assert.equal(notice.capability,PERSONAL_SYNC_CAPABILITIES.firstSyncNotice);
 assert.deepEqual(PersonalSyncState.parse(notice.body),notice.body);assert.equal(notice.body.never_synced,true);
 assert.equal(plain.capability,null);assert.deepEqual(PersonalSyncState.parse(plain.body),plain.body);assert.equal('never_synced' in plain.body,false);
 const {never_synced:_notice,...rest}=notice.body;assert.deepEqual(rest,plain.body,'the two states differ by never_synced alone');
});
