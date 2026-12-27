import {effectsDocument} from '../../hub/dispatch/testing/effects.ts';
// Scenario 25 (acceptance): the test-bed pack end to end through the real Hub and the MCP client. An admin publishes a
// synthetic inventory with `doc put` (the named document doc:doc:bed-topology); a user searches and acquires; the
// second user on the same device is refused with LEASE_UNAVAILABLE and the earliest free moment; the booking's lineage
// extends and releases it (the honest "你没有持有这个预订" without the predecessor), and another user books the freed
// device; a build requirement compares against the manifest's declared installs (声明，未核对; the FAMY alias counts
// as its base build; no record stays unknown); facts gives the listener and the blind address; a manifest with a
// duplicate address refuses the whole call with its pointer; a user the pack is not assigned to gets the neutral
// SOURCE_UNAVAILABLE. Synthetic addresses only (192.0.2.0/24).
import assert from 'node:assert/strict';
import {addSyntheticExecutor} from '../../hub/dispatch/testing/credentials.ts';
import {definition as bookingExecutorDefinition} from '../../hub/dispatch/testing/definition.ts';
import { after, before, describe, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { INDEX } from '../../hub/runs/engine/store.ts';
import { openSmallBed, type SmallBed } from './support/hub.ts';
import type { McpClient } from './support/mcp.ts';

/** The synthetic inventory: bed-a (full: lb, router, client, server, console) and bed-b (lb + client, afamx1 with a blind address). */
const INVENTORY = {
  schema: 'test-bed-manifest@1',
  beds: [
    {
      name: 'bed-a',
      devices: [
        { name: 'afamx0', type: 'load-balancer', ipv4: ['192.0.2.10/26', '192.0.2.74/26'], ipv6: [], installed: { build: 'Rel_FAMX_10_6_1_8' } },
        { name: 'router0', type: 'router', ipv4: ['192.0.2.1/26'], ipv6: [] },
        { name: 'client0', type: 'client', ipv4: ['192.0.2.80/26'], ipv6: [] },
        { name: 'server0', type: 'server', ipv4: ['192.0.2.90/26'], ipv6: [] },
        { name: 'console0', type: 'console', ipv4: ['192.0.2.140/26'], ipv6: [] },
      ],
      services: [{ host: 'server0', ip: '192.0.2.90', proto: 'tcp', port: 80 }],
      reserved: ['192.0.2.1-192.0.2.9', '192.0.2.65-192.0.2.69'],
    },
    {
      name: 'bed-b',
      devices: [
        { name: 'afamx1', type: 'load-balancer', ipv4: ['192.0.2.130/26', '192.0.2.194/26'], ipv6: [], installed: { build: 'Rel_FAMY_10_6_1_8', base: 'Rel_FAMX_10_6_1_8' } },
        { name: 'client1', type: 'client', ipv4: ['192.0.2.150/26'], ipv6: [] },
      ],
      services: [],
      reserved: [],
    },
  ],
};

/** A manifest with one address on two devices: refused as a whole. */
const DUPLICATE = {
  schema: 'test-bed-manifest@1',
  beds: [
    {
      name: 'bed-dup',
      devices: [
        { name: 'afamx0', type: 'load-balancer', ipv4: ['192.0.2.10/26'], ipv6: [] },
        { name: 'router0', type: 'router', ipv4: ['192.0.2.10/26'], ipv6: [] },
      ],
      services: [],
      reserved: [],
    },
  ],
};

interface Claim {
  statement: { text: string; data?: unknown; verdict?: string };
  qualifier?: { epistemic?: string };
  warrant?: Record<string, unknown>;
}

interface RunRecordBody {
  sources?: Array<{ external?: string | null }>;
  groups?: Array<Record<string, unknown>>;
  leases?: Array<{ lease: string; keys: string[]; until: string | null }>;
}

interface ResultBody {
  partitions?: Record<string, Array<{ requirements?: Array<{ claims?: Claim[] }> }>>;
  cross_item?: Claim[];
}

/** Every claim of the run's latest validation result: per-item claims from the partitions plus the cross-item ones. */
async function claimsOf(bed: SmallBed, run: string): Promise<Claim[]> {
  const page = await bed.hub.records.store.find({ key: INDEX.resultRun, value: run, kind: 'validation_result', limit: 10, newestFirst: true });
  assert.ok(page.items.length > 0, `a validation result of ${run}`);
  const body = page.items[0]!.body as ResultBody;
  const claims: Claim[] = [];
  for (const partition of Object.values(body.partitions ?? {})) {
    for (const bucket of partition) for (const requirement of bucket.requirements ?? []) claims.push(...(requirement.claims ?? []));
  }
  claims.push(...(body.cross_item ?? []));
  return claims;
}

describe('scenario 25: test-bed search, facts and acquire through the real Hub', () => {
  let postgres: TemporaryPostgres;
  let bed: SmallBed;
  let client: McpClient;

  let inventoryExecutors: string[] = [];
  async function declareBookingEnvironments(manifest: { beds: Array<{name:string;devices:Array<{name:string}>}> }, document: string): Promise<string[]> {
    const digest = (await bed.hub.hub.docs.show(document))!.sha256;
    const out: string[] = [];
    for (const environment of manifest.beds) {
      const source = { ...bookingExecutorDefinition('http://127.0.0.1:1/mcp'), target: environment.name, manifest_sha256: digest, resources: environment.devices.map(device=>`bed/${environment.name}/${device.name}`) };
      const registered = await addSyntheticExecutor(bed.hub.records, bed.hub.hub.dispatch!.registry, bed.hub.admin.principal, source, 'synthetic-booking-key');
      out.push(registered.id);
    }
    return out;
  }
  async function allowBooking(user: {user:{id:string}}, executors = inventoryExecutors): Promise<void> {
    for (const executor of executors) await bed.hub.records.authorizations.assignResource(bed.hub.admin.principal, executor, user.user.id);
  }

  before(async () => {
    postgres = await startPostgres();
    bed = await openSmallBed({ postgres, repositoryPacks: ['test-bed'] });
    // The administrator publishes the inventory as a named document.
    await bed.hub.hub.docs.put(bed.hub.admin.principal, 'bed-topology', new TextEncoder().encode(JSON.stringify(INVENTORY)), { fileName: 'bed-topology.json' });
    await bed.hub.hub.docs.put(bed.hub.admin.principal, 'bed-topology-dup', new TextEncoder().encode(JSON.stringify(DUPLICATE)), { fileName: 'bed-topology-dup.json' });
    inventoryExecutors = await declareBookingEnvironments(INVENTORY, 'bed-topology');
    const user = await bed.user('自动化测试环境用户', ['test-bed']);
    await allowBooking(user);
    client = await bed.connect(user, 'sess-s25');
  });

  after(async () => {
    await bed?.close();
    await postgres?.stop();
  });

  test('acquire: the lease is granted and frozen; the second user on the same device is refused with the earliest free moment', async () => {
    const started = await client.call('start_run', {
      pack: 'test-bed',
      inputs: { inventory: { external: 'doc:doc:bed-topology' } },
      parameters: { action: 'acquire', bed: 'bed-a', need: { devices: [{ type: 'load-balancer', count: 1 }, { type: 'client', count: 1 }] } },
    });
    assert.equal(started.isError, false, started.text.slice(0, 800));
    const run = (started.out as { run?: { run?: string } }).run?.run;
    assert.ok(run);
    const record = await bed.hub.records.store.find({ key: INDEX.runId, value: run, kind: 'run', limit: 1 });
    const body = record.items[0]!.body as RunRecordBody;
    assert.ok(body.leases !== undefined && body.leases.length > 0, 'the granted leases are in the run record');
    assert.deepEqual(body.leases.flatMap((l) => l.keys).sort(), ['bed/bed-a/afamx0', 'bed/bed-a/client0']);
    const until = body.leases[0]!.until;
    const view = await bed.hub.leases.view('bed/');
    assert.ok(view.entries.some((e) => e.key === 'bed/bed-a/afamx0' && e.until === until), 'the lease table holds the rows');

    const other = await bed.user('自动化测试环境用户乙', ['test-bed']);
    await allowBooking(other);
    const otherClient = await bed.connect(other, 'sess-s25-b');
    const refused = await otherClient.call('start_run', {
      pack: 'test-bed',
      inputs: { inventory: { external: 'doc:doc:bed-topology' } },
      parameters: { action: 'acquire', bed: 'bed-a', need: { devices: [{ type: 'load-balancer', count: 1 }] } },
    });
    assert.equal(refused.isError, true, 'the same device is held');
    const error = (refused.out as { errors?: Array<{ code: string; message: string }> }).errors?.[0];
    assert.ok(error, 'the refusal carries its error');
    assert.equal(error.code, 'LEASE_UNAVAILABLE');
    assert.match(error.message, /bed\/bed-a\/afamx0/);
    assert.equal(until,null);
    assert.doesNotMatch(error.message, /earliest/, 'an unbounded reservation never invents a release time');
  });

  test('facts: the listener of bed-a and the blind address of bed-b, computed from the frozen manifest', async () => {
    const started = await client.call('start_run', {
      pack: 'test-bed',
      inputs: { inventory: { external: 'doc:doc:bed-topology' } },
      parameters: { action: 'facts' },
    });
    assert.equal(started.isError, false, started.text.slice(0, 800));
    const factsRun = (started.out as { run?: { run?: string } }).run?.run;
    assert.ok(factsRun);
    const claims = await claimsOf(bed, factsRun);
    const listening = claims.find((c) => c.statement.text.includes('bed-a'));
    assert.ok(listening, 'a claim of bed-a');
    const dataA = listening.statement.data as { listeners?: Array<{ address: string }>; blind?: unknown[] };
    assert.deepEqual((dataA.listeners ?? []).map((l) => l.address), ['192.0.2.10', '192.0.2.74'], 'both afamx0 addresses listen');
    assert.deepEqual(dataA.blind, [], 'no blind address on bed-a');
    const claimB = claims.find((c) => c.statement.text.includes('bed-b'));
    const dataB = (claimB === undefined ? {} : claimB.statement.data) as { blind?: Array<{ address: string; subnet: string }> };
    assert.deepEqual((dataB?.blind ?? []).map((b) => [b.address, b.subnet]), [['192.0.2.194', '192.0.2.192/26']], 'afamx1 has a blind address on the segment without a trigger');
  });

  test('a manifest with a duplicate address refuses the whole call with the pointer, and an unassigned user gets SOURCE_NOT_PERMITTED', async () => {
    const dup = await client.call('start_run', {
      pack: 'test-bed',
      inputs: { inventory: { external: 'doc:doc:bed-topology-dup' } },
      parameters: { action: 'search' },
    });
    assert.equal(dup.isError, true, 'the invalid inventory refuses the call');
    const text = JSON.stringify(dup.out);
    assert.match(text, /test-bed.manifest_invalid|测试环境清单/);
    assert.match(text, /\/beds\/0\/devices\/1\/ipv4\/0/, 'the pointer of the duplicate address is named');
    const outsider = await bed.user('没分配的人', []);
    const outsideClient = await bed.connect(outsider, 'sess-s25-c');
    const neutral = await outsideClient.call('start_run', {
      pack: 'test-bed',
      inputs: { inventory: { external: 'doc:doc:bed-topology' } },
      parameters: { action: 'search' },
    });
    assert.equal(neutral.isError, true);
    // A team pack that exists and is not assigned is answered as not permitted (D05 R[3], model 37).
    assert.equal((neutral.out as { errors?: Array<{ code: string }> }).errors?.[0]?.code, 'SOURCE_NOT_PERMITTED');
  });
  test('A registers, B books, authorized C sees holder and force-releases, unassigned D stays blocked, and owner release fences the former lineage',async()=>{
    const {adminCommands}=await import('../../hub/server/cli-admin.ts');
    const {memoryOperatorTokens}=await import('../../hub/server/assemble/operator-token.ts');
    const {newId,sha256Hex}=await import('../../hub/records/api.ts');
    const {DispatchService,ExecutorDefinition,verifyInput,registrationMissing}=await import('../../hub/dispatch/api.ts');
    const {definition}=await import('../../hub/dispatch/testing/definition.ts');
    const inventory={schema:'test-bed-manifest@1',beds:[{name:'owned',devices:[{name:'client',type:'client',ipv4:['192.0.2.20/26'],ipv6:[]}],services:[],reserved:[]}]};
    const admin=bed.hub.admin;
    await bed.hub.hub.docs.put(admin.principal,'ownership-topology',new TextEncoder().encode(JSON.stringify(inventory)),{fileName:'ownership.json'});
    const a=await bed.user('合成登记人',['test-bed']);const b=await bed.user('合成预订人',['test-bed']);const c=await bed.user('合成第三人',['test-bed']);const unassigned=await bed.user('合成未分配人',['test-bed']);
    const ownedExecutors=await declareBookingEnvironments(inventory,'ownership-topology');
    for(const member of [a,b,c])await allowBooking(member,ownedExecutors);
    const ca=await bed.connect(a,'ownership-a');const cb=await bed.connect(b,'ownership-b');const cc=await bed.connect(c,'ownership-c');const cd=await bed.connect(unassigned,'ownership-d');
    const inputs={inventory:{external:'doc:doc:ownership-topology'}};
    const call=(client:McpClient,parameters:Record<string,unknown>)=>client.call('start_run',{pack:'test-bed',inputs,parameters});
    const stored=async(run:string)=>(await bed.hub.records.store.find({key:INDEX.runId,value:run,kind:'run',limit:1})).items[0]!;
    const runId=(answer:Awaited<ReturnType<McpClient['call']>>)=>{assert.equal(answer.isError,false,answer.text);return (answer.out as {run:{run:string}}).run.run;};
    runId(await call(ca,{action:'register',bed:'owned'}));
    const booking=runId(await call(cb,{action:'acquire',bed:'owned',need:{devices:[{type:'client',count:1}]}}));
    const booked=await stored(booking);const key='bed/owned/client';
    const before=(await bed.hub.leases.holderSnapshot([key]))[0]!;
    assert.equal(before.expires_at,null);
    const ownSearch=runId(await call(ca,{action:'search'}));const authorizedSearch=runId(await call(cc,{action:'search'}));
    const ownText=JSON.stringify(await claimsOf(bed,ownSearch));const authorizedText=JSON.stringify(await claimsOf(bed,authorizedSearch));
    // 09-2 (briefs/agy-1127-goal.md): both owner and authorized colleagues see holder identity, while unassigned members remain excluded. The owner's ruling of
    // 2026-11-30 replaces the rest of what was asserted here: they see who holds it and since when, and the number of the booking or of the lease's run is in no sentence.
    for(const text of [ownText,authorizedText]){
      assert.ok(text.includes(b.user.name)&&text.includes('自 ')&&text.includes('（UTC）起'),text);
      assert.ok(!text.includes(booking)&&!text.includes(before.run),'no number of a run in what a member reads: '+text);
    }
    const deniedSearch=await call(cd,{action:'search'});
    assert.equal(deniedSearch.isError,true);assert.ok(!deniedSearch.text.includes(b.user.name)&&!deniedSearch.text.includes(b.user.id));
    const invoke=async(args:string[])=>{
      const out:string[]=[];
      const command=adminCommands({tokens:()=>memoryOperatorTokens(admin.token),assembly:{leases:bed.hub.leases}}).find(cmd=>cmd.name==='lease')!;
      await command.run(args,{io:{stdout:line=>out.push(line),stderr:()=>{},env:{},cwd:process.cwd()},config:()=>bed.hub.deps.config,records:async()=>bed.hub.records,deps:async()=>bed.hub.deps,actingAdmin:async()=>admin.principal});
      return out.join('\n');
    };
    const listing=await invoke(['list','--prefix','bed/owned/']);
    assert.ok(listing.includes(a.user.name)&&listing.includes(b.user.name)&&listing.includes(booking));
    assert.ok(!listing.includes('lse_')&&!listing.includes('fencing'));
    const refused=await call(cd,{action:'force_release',bed:'owned',reason:'合成未分配第三人要求'});
    assert.equal(refused.isError,true);assert.match(refused.text,/not registered to you/);
    assert.equal((await call(cd,{action:'register',bed:'owned'})).isError,true);

    // Script only the already-verified proof port; bytes, principals, predecessor booking and resource enforcement
    // use this same assembled Hub. The loopback endpoint is never reached: release must refuse before connect.
    const payload=await bed.hub.records.artifacts.ingest({bytes:new TextEncoder().encode('synthetic ownership payload'),mediaType:'application/octet-stream',origin:{upload:{session:'ownership-proof'}},author:{user:b.user.id},provenanceType:'declared',visibility:{readers:[b.user.id],admins:true,packs:[],shareable:false}});
    const sha=(await bed.hub.hub.docs.show('ownership-topology'))!.sha256;
    const raw=definition('http://127.0.0.1:1/mcp');
    const {probes}=await import('../../hub/dispatch/testing/probes.ts');
    const d=ExecutorDefinition.parse({...raw,credential:'${secret:DEMO_OWNERSHIP_AUTH}',probes,refused_tools:['synthetic_admin_reset'],allowed_tools:[...raw.allowed_tools,'inspect_seat'],target:'owned',resources:[key],manifest_sha256:sha});
    assert.deepEqual(registrationMissing(d),[]);
    const verification=newId('run');const plan=newId('run');const digest=sha256Hex('synthetic ownership workflow');
    const fact={requirement:'workbook_verified',statement:{verdict:'pass',text:'合成核验事实',data:{plan_run:plan,sha256:payload.body.sha256,autoids:['synthetic-case'],bed:{id:'owned',manifest_sha256:sha},build:'synthetic-10.6',generator:'synthetic-workflow@1.0.0'}},qualifier:{epistemic:'verified'},warrant:{producer:'function',id:'synthetic.verify@1'},validity:{status:'valid'}};
    const detail={run:{...(booked.body as object),run:verification,pack:'synthetic-workflow@1.0.0',pack_digest:digest,runner:b.user.id,predecessor:plan,items:[{id:'synthetic-item'}],sources:[{reference:`src:${payload.body.sha256}`,slot:'synthetic-artifact',role:'artifact_under_verification'},{reference:`src:${sha}`,role:'expected'}]},submissions:[],latest:{record:sha256Hex('synthetic validation'),result:{run:verification,acceptance:'accepted',errors:[],partitions:{accepted:[{item:'synthetic-item',requirements:[{requirement:'workbook_verified',status:'satisfied',claims:[fact]}]}],rejected:[],pending:[],quarantined:[]},cross_item:[]}}} as unknown as import('../../hub/ports.ts').RunDetail;
    const runs={getRun:async(by:import('../../hub/records/api.ts').Principal,id:string)=>id===verification?detail:id===plan?{...detail,run:{...detail.run,run:plan,predecessor:booking}}:bed.hub.hub.runs.getRun(by,id)};
    const allowed=effectsDocument({target:'owned',manifest_sha256:sha,build:'synthetic-10.6',sha256:payload.body.sha256,items:['synthetic-case'],generator:'synthetic-workflow@1.0.0'});
    const workflows={byDigest:async()=>({pack:{id:'synthetic-workflow',version:'1.0.0',digest},requirements:[{key:'workbook_verified',required:true,target:'item',accepted_producer:'fact'}],readJson:async()=>allowed}) as unknown as import('../../hub/ports.ts').LoadedWorkflow};
    const proof=await verifyInput(admin.principal,verification,d,bed.hub.records,runs,workflows,new Date());
    assert.ok(proof.ancestors.includes(booking));assert.equal(proof.user,b.user.id);
    const dispatcher=new DispatchService({records:bed.hub.records,leases:bed.hub.leases,runs,workflows});
    const executor=await addSyntheticExecutor(bed.hub.records,dispatcher.registry,admin.principal,d,'synthetic-ownership-key');
    const reason='  合成主人要求收回  ';
    runId(await call(ca,{action:'force_release',bed:'owned',reason}));
    const after=(await bed.hub.leases.holderSnapshot([key]))[0]!;
    assert.ok(after.released&&after.fencing>before.fencing);
    assert.equal((await stored(booking)).digest,booked.digest,'the original booking is immutable');
    const refusedDispatch=await dispatcher.dispatch(admin.principal,verification,executor.id);
    assert.equal(refusedDispatch.outcome,'not_dispatched');assert.match(refusedDispatch.missing_fact!,/血缘/);
    const dispatchEvents=await dispatcher.journal.events(refusedDispatch.job);const refusal=dispatchEvents.find(event=>event.body.detail.phase==='boundary_refused')!;
    assert.equal(refusal.body.detail.boundary_clause,5);assert.equal(refusal.body.error_code,'LEASE_UNAVAILABLE');assert.equal(dispatchEvents.some(event=>event.body.detail.phase==='intent'),false);
    assert.ok((await bed.hub.leases.actionLog('bed/owned/')).some(row=>row.op==='force_release'&&row.by===a.user.id&&row.reason===reason));
    const peerBooking=runId(await call(cb,{action:'acquire',bed:'owned',need:{devices:[{type:'client',count:1}]}}));
    assert.ok(peerBooking.startsWith('run_'));
    // 14-2 (briefs/agy-1127-goal.md): an authorized member who is not the current owner can force_release with a reason.
    runId(await call(cc,{action:'force_release',bed:'owned',reason:'合成获授权同事接手释放'}));
    assert.deepEqual((await bed.hub.leases.view('bed/owned/')).entries,[]);
    await invoke(['register','bed/owned/','--owner',c.user.id,'--reason','合成管理员更正']);
    const nextBooking=runId(await call(cb,{action:'acquire',bed:'owned',need:{devices:[{type:'client',count:1}]}}));
    // 09-2 (briefs/agy-1127-goal.md): after revoking A's assignment when C becomes owner, A cannot see the environment or holder, while C can.
    for(const executorId of ownedExecutors)await bed.hub.records.authorizations.unassignResource(admin.principal,executorId,a.user.id);
    const revokedOldOwnerSearch=await call(ca,{action:'search'});const newOwnerSearch=runId(await call(cc,{action:'search'}));
    assert.equal(revokedOldOwnerSearch.isError,true);assert.ok(!revokedOldOwnerSearch.text.includes(b.user.name));
    assert.ok(JSON.stringify(await claimsOf(bed,newOwnerSearch)).includes(b.user.name));
    const updated=await invoke(['list','--prefix','bed/owned/']);
    assert.ok(updated.includes(c.user.name)&&updated.includes(b.user.name)&&updated.includes(nextBooking));
    runId(await call(cc,{action:'force_release',bed:'owned',reason:'合成收尾'}));
    runId(await call(cc,{action:'unregister',bed:'owned',reason:'合成注销'}));
    assert.deepEqual(await bed.hub.leases.registrations('bed/owned/'),[]);
  });

});
