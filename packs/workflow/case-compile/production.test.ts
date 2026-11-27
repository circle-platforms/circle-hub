import { CallFailure } from './functions/text.ts';
import {createTestParserRegistry as createDefaultRegistry} from '../../../hub/testing/parsers.ts';
import {readAddress} from './functions/bed.ts';
import {bedsOf} from './functions/test-support.ts';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleRunExport } from '../../../hub/server/run-export.ts';
import { INDEX } from '../../../hub/runs/engine/store.ts';
import { downloadRunRetrying } from './functions/hub-retry.ts';
import { satisfiedRecipe, satisfiedRecipes } from './functions/generate-workbook.ts';
import { generateWorkbook, generateWorkbookSet, GENERATOR } from './functions/generate.ts';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { StartRunOutput, SubmitResultOutput } from '../../../contracts/src/tools.ts';
import { ValidationResult } from '../../../contracts/src/validation.ts';
import { osIsolationAvailable } from '../../../hub/rules/api.ts';
import { parserKey, recognize } from '../../../hub/refs/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import { temporaryDirectory } from '../../../hub/runs/api.ts';
import { stage as stageBed } from '../test-bed/pack-files.ts';
import { CONTRACT_DOC, PROFILE_DOC, MANIFEST_DOC, AUTOID, COMMAND_IDENTITIES, goodData, packObjectRef } from './functions/test-support.ts';
import { checkAddresses } from './functions/checks.ts';
import { planSubject } from './functions/subject.ts';
import {parseRuntimeContract,runtimeDigest,stripAdditions} from './functions/runtime-contract.ts';
import {profileDocument} from './testing/runtime.ts';
import { call, openHub, sha, ROOT, type Hub } from './testing/hub.ts';
import { attachRecompositionFields, runSyntheticRecomposition } from './testing/recompose-hub-helper.ts';
import { TEMPLATE_HEADER_ROW, templateDocument } from './testing/template.ts';
const skip = (await osIsolationAvailable()) ? false : 'no OS network isolation on this machine (sandbox-exec)';
let postgres: TemporaryPostgres; let hub: Hub;
const map = (duplicate = false) => ({ root: { data: { id: 'doc-1', text: '合成文档' }, children: [
  { data: { id: 'c-1', text: '健康检查间隔配置测试', resource: ['功能'], priority: 2, autoid: AUTOID, auto: '1' }, children: [{ data: { id: 'step', text: 'widget health interval 60' }, children: [{ data: { id: 'expected', text: '健康检查间隔设置成功' } }] }] },
  ...(duplicate ? [{ data: { id: 'c-2', text: '合成重复编号', resource: ['功能'], priority: 2, autoid: AUTOID }, children: [{ data: { text: '健康检查间隔设置成功' } }] }] : []),
] } });
const MINDMAP_JSON = JSON.stringify(map());
function leafReference(): string {
  const parsed = recognize(createDefaultRegistry(), new TextEncoder().encode(MINDMAP_JSON), 'application/json');
  assert.ok(parsed && parserKey(parsed.parser) === 'kityminder@1');
  const node = (parsed.document.model as { nodes: Array<{ text: string; selector: string }> }).nodes.find((n) => n.text === '健康检查间隔设置成功')!;
  return `src:${sha(MINDMAP_JSON)}/kityminder@1/${node.selector}`;
}
const CASE_INDEX='knowledge:index:widget:Fixture_Build_A?kind=case&key=document';
const start = () => ({ pack: 'case-compile', product: 'widget', build: 'Fixture_Build_A', inputs: {case_index:{external:CASE_INDEX}, subject: { external: 'agile:mindmap:doc-1' }, contract: { external: 'doc:doc:fixture-runtime-contract' }, profile: { external: 'doc:doc:fixture-runtime-profile' }, inventory: { external: 'doc:doc:fixture-bed' } }, parameters: { autoid: AUTOID } });
function submission(run: string, mutate?: (data: ReturnType<typeof goodData>) => void) {
  const data = goodData(); data.expects[0].quote.reference = leafReference(); mutate?.(data);
  return { run, model: 'synthetic-model', items: [{ item: 'doc-1:c-1', handling: 'handled' as const, slots: { plan: [{ text: '合成计划槽位', quotes: data.expects.map((v) => v.quote), data }] } }] };
}
before(async () => {
  postgres = await startPostgres(); if (skip) return;
  hub = await openHub(postgres);
  const put = (id: string, value: unknown) => hub.external.put(id, { bytes: new TextEncoder().encode(JSON.stringify(value)), mediaType: 'application/json' });
  put(CASE_INDEX,{schema:'index-view@1',kind:'case',key:'document',product:'widget',build:{root:ROOT,build:'Fixture_Build_A'},keys:{'doc-1':['c'.repeat(64)]},entries:{['c'.repeat(64)]:{entry:'c'.repeat(64),reference:'tree:'+ROOT+'/commands/widget/health/interval@'+'c'.repeat(64),kind:'case',statement:'合成冻结命令身份',data:{document:'doc-1',node:'c-1',command_identities:COMMAND_IDENTITIES,command_tree_root:ROOT}}},total_keys:1,total_entries:1,truncated:false,skipped:0,notes:[]});
  put('agile:mindmap:doc-1', map()); put('agile:mindmap:duplicate', map(true));
  put('doc:doc:fixture-runtime-contract', CONTRACT_DOC); put('doc:doc:fixture-runtime-profile', PROFILE_DOC); put('doc:doc:fixture-bed', MANIFEST_DOC);
});
after(async () => { await hub?.close(); await postgres?.stop(); });
describe('case-compile 2.0 against the real engine', { skip }, () => {
  it('accepts one textual autoid, verifies original identity and stores qualified receipts without generating content', async () => {
    const detail = await hub.service.startRunDetailed(hub.alice, start(), call()); assert.equal(detail.answer.call_result, 'ok', JSON.stringify(detail.answer.errors));
    assert.ok(StartRunOutput.safeParse({ ...detail.answer, trace: 'a'.repeat(32) }).success);
    const run = detail.answer.run!; assert.deepEqual(run.items.map((v) => v.id), ['doc-1:c-1']);
    assert.deepEqual([run.items[0].fields.autoid, run.items[0].fields.auto, run.items[0].fields.priority], [AUTOID, '1', '2']);
    assert.deepEqual(run.requirements.map((v) => v.key), ['plan', 'contract_methods', 'bed_addresses', 'commands_known', 'expected_grounded', 'scenario_kept', 'workbook_verified']);
    const answer = await hub.service.submitResult(hub.alice, submission(run.run), call());
    assert.ok(SubmitResultOutput.safeParse({ ...answer, trace: 'a'.repeat(32) }).success, JSON.stringify(answer));
    assert.equal(answer.acceptance, 'accepted', JSON.stringify(answer.errors)); const result = ValidationResult.parse(answer.result);
    const requirements = result.partitions.delivered[0].requirements;
    assert.ok(requirements.filter((v) => v.requirement !== 'workbook_verified').every((v) => v.status === 'satisfied'), JSON.stringify(requirements));
    const pending = requirements.find((v) => v.requirement === 'workbook_verified')!; assert.notEqual(pending.status, 'satisfied'); assert.ok(pending.claims.some((v) => v.statement.verdict === 'unknown' && v.statement.reason === 'missing_input'));
    const claims = requirements.flatMap((v) => v.claims);
    const own = requirements.filter((v) => v.requirement !== 'workbook_verified').flatMap((v) => v.claims).filter((v) => v.warrant.id.startsWith('case-compile.'));
    assert.ok(own.length); for (const claim of own) { assert.equal(claim.statement.verdict, 'support'); assert.match(claim.statement.text, /按合成合约核对/); assert.match(claim.statement.text, /不证明在真实设备上跑得通/); }
    const receipt = own.find((v) => v.statement.data?.contract_sha256 === CONTRACT_DOC.original.contract_sha256)!;
    assert.equal(receipt.statement.data?.runtime_version, CONTRACT_DOC.runtime.minimum_version);
    assert.ok(!JSON.stringify(result).includes('exec-plan@1')); assert.ok(!JSON.stringify(result).includes('"plan_json"'));
  });
  it('binds the preserved previous example ids and quotations without treating undeclared commands as verified',async()=>{
    const bytes=(name:string)=>readFileSync(new URL('./examples/'+name,import.meta.url));
    const json=(name:string)=>JSON.parse(bytes(name).toString());const example=json('start-run.json').arguments;
    const previous=JSON.parse(readFileSync(new URL('./testing/undeclared-example.json',import.meta.url),'utf8')) as {subject:string;submission:string};
    const inputBytes={contract:bytes('runtime-contract-v2.json'),profile:bytes('runtime-profile-v2.json'),inventory:bytes('bed-topology.json')};
    const inputs:Record<string,{reference:string}|{external:string}>={};for(const [slot,source] of Object.entries(inputBytes)){
      const external='doc:doc:synthetic-example-'+slot;hub.external.put(external,{bytes:source,mediaType:'application/json'});inputs[slot]={external};
    }
    const subject=await hub.kit.artifacts.ingest({bytes:Buffer.from(previous.subject),mediaType:'application/json',origin:{read:{object:'fixture:example:subject'}},author:{user:null},provenanceType:'observed',visibility:{readers:[hub.alice.id],admins:true,packs:[],shareable:false}});inputs.subject={reference:'src:'+subject.body.sha256};
    assert.deepEqual(inputs.subject,{reference:'src:'+sha(previous.subject)});
    const args={...example,product:'widget',build:'Fixture_Build_A',inputs};
    const first=await hub.service.startRunDetailed(hub.alice,args,call());assert.equal(first.answer.call_result,'ok',JSON.stringify(first.answer.errors));const plan=first.answer.run!;
    const submitted={...JSON.parse(previous.submission),run:plan.run};assert.deepEqual(submitted.items.map((item:{item:string})=>item.item),plan.items.map(item=>item.id));
    const answer=await hub.service.submitResult(hub.alice,submitted,call());assert.equal(answer.acceptance,'accepted',JSON.stringify(answer.errors));
    const rows=Object.values(answer.result!.partitions).flat();assert.equal(rows.length,1);
    const contractRequirement=rows[0].requirements.find(row=>row.requirement==='contract_methods')!;assert.equal(contractRequirement.status,'unsatisfied');
    const problems=contractRequirement.claims.flatMap(claim=>(claim.statement.data?.problems??[]) as Array<{document:string;pointer:string}>);
    assert.deepEqual(problems.map(problem=>[problem.document,problem.pointer]),[0,2,3,4].map(index=>['catalog',`/steps/${index}/args/0`]));
    assert.throws(()=>satisfiedRecipes({run:first.answer,result:answer,submission:submitted,...inputBytes}),(error: unknown) => error instanceof CallFailure && error.category === 'invalid_parameters' && error.fact.includes('case-compile.method_forbidden'));
    const quotes=submitted.items.flatMap((item:{slots:{plan:Array<{quotes:Array<{reference:string;text:string}>}>}})=>item.slots.plan.flatMap(claim=>claim.quotes));
    for(const quote of quotes){const resolved=await hub.service.resolveReference(hub.alice,{run:plan.run,text:quote.text,expect:'quotation'},call());assert.equal(resolved.resolution,'resolved',JSON.stringify(resolved));assert.ok(JSON.stringify(resolved).includes(quote.reference));}
  });
  async function verifyWholeWorkbook(cases: number, repeats: number, size: {min: number; max: number}): Promise<void> {
    const contract=structuredClone(CONTRACT_DOC);contract.entries[0].h_semantics='synthetic contract documentation '.repeat(repeats);
    const original=stripAdditions(contract)!;contract.original.contract_sha256=runtimeDigest(original);original.contract_sha256=contract.original.contract_sha256;
    contract.original.sha256=sha(JSON.stringify(original));contract.contract_sha256=runtimeDigest(contract);
    const parsedContract=parseRuntimeContract(contract);assert.ok(parsedContract.ok,JSON.stringify(parsedContract));
    const profile=profileDocument(contract);
    const book=profile.workbook;
    const templateRows=Math.max(80, TEMPLATE_HEADER_ROW + 1 + cases * 6 + 8);
    profile.workbook={...book,template:templateDocument({sheet:book.sheet,header:book.header,identity_marker:book.identity_marker,range_name:book.range_name},contract.runtime.minimum_version,contract.original?.contract_sha256??contract.contract_sha256,TEMPLATE_HEADER_ROW,templateRows)};
    const contractBytes=Buffer.from(JSON.stringify(contract));assert.ok(contractBytes.length>size.min&&contractBytes.length<size.max,String(contractBytes.length));
    const document=map();document.root.data.id='batch-doc';document.root.children=Array.from({length:cases},(_,i)=>{
      const node=structuredClone(map().root.children[0]);node.data.id='case-'+i;node.data.autoid=String(BigInt(AUTOID)+BigInt(i));
      const step=node.children[0];assert.ok('children' in step);step.data.id='step-'+i;step.children[0].data.id='expected-'+i;return node;
    });
    const sourceBytes=Buffer.from(JSON.stringify(document));const parsed=recognize(createDefaultRegistry(),sourceBytes,'application/json')!;
    const nodes=(parsed.document.model as {nodes:Array<{data:{id?:string};selector:string}>}).nodes;
    const put=(external:string,bytes:Uint8Array)=>hub.external.put(external,{bytes,mediaType:'application/json'});
    put('agile:mindmap:synthetic-batch',sourceBytes);put('doc:doc:synthetic-large-contract',contractBytes);put('doc:doc:synthetic-large-profile',Buffer.from(JSON.stringify(profile)));
    const recomp=await runSyntheticRecomposition(hub,{product:'widget',build:'Fixture_Build_A',subject:{external:'agile:mindmap:synthetic-batch'}});
    const started=start();delete (started.inputs as Partial<typeof started.inputs>).case_index;
    started.inputs.subject.external='agile:mindmap:synthetic-batch';started.inputs.contract.external='doc:doc:synthetic-large-contract';started.inputs.profile.external='doc:doc:synthetic-large-profile';
    const args={...started,inputs:{...started.inputs,recomposition_run:{reference:recomp.runRef},recomposition_result:{reference:recomp.resultRef}},parameters:{}};
    const first=await hub.service.startRunDetailed(hub.alice,args,call());assert.equal(first.answer.call_result,'ok',JSON.stringify(first.answer.errors));const plan=first.answer.run!;assert.equal(plan.items.length,cases);
    const send=(targetRun:typeof plan)=>({run:targetRun.run,model:'synthetic-model',items:targetRun.items.map((item,i)=>{
      const data=goodData(),leaf=nodes.find(node=>node.data.id==='expected-'+i)!;assert.ok(leaf);data.expects[0].quote.reference=`src:${sha(sourceBytes.toString())}/kityminder@1/${leaf.selector}`;
      attachRecompositionFields(item,recomp.resultRef,data);
      return {item:item.id,handling:'handled' as const,slots:{plan:[{text:'合成整卷计划',quotes:data.expects.map(row=>row.quote),data}]}};
    })});
    const submitted=send(plan),answer=await hub.service.submitResult(hub.alice,submitted,call());assert.equal(answer.acceptance,'accepted',JSON.stringify(answer.errors));
    const rows=Object.values(answer.result!.partitions).flat();assert.equal(rows.length,cases);
    for(const row of rows)for(const requirement of row.requirements.filter(value=>value.requirement!=='workbook_verified'))assert.equal(requirement.status,'satisfied',JSON.stringify(requirement));
    const recipes=satisfiedRecipes({run:first.answer,result:answer,submission:submitted,contract:contractBytes,profile:Buffer.from(JSON.stringify(profile)),inventory:Buffer.from(JSON.stringify(MANIFEST_DOC))});assert.equal(recipes.length,cases);
    const workbook=generateWorkbookSet(recipes);const artifact=await hub.kit.artifacts.ingest({bytes:workbook,mediaType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',origin:{read:{object:'fixture:workbook:four-cases'}},author:{user:null},provenanceType:'observed',visibility:{readers:[hub.alice.id],admins:true,packs:[],shareable:false}});
    const second=await hub.service.startRunDetailed(hub.alice,{...args,predecessor:plan.run,parameters:{plan_run:plan.run},inputs:{...args.inputs,plan_result:{run:plan.run},workbook:{reference:'src:'+artifact.body.sha256}}},call());assert.equal(second.answer.call_result,'ok',JSON.stringify(second.answer.errors));
    const verified=await hub.service.submitResult(hub.alice,send(second.answer.run!),call());assert.equal(verified.acceptance,'accepted',JSON.stringify(verified.errors));
    const verifiedRows=Object.values(verified.result!.partitions).flat();assert.equal(verifiedRows.length,cases);
    for(const row of verifiedRows){assert.ok(row.requirements.every(requirement=>requirement.status==='satisfied'),JSON.stringify(row.requirements));const proofs=row.requirements.filter(requirement=>requirement.requirement==='workbook_verified').flatMap(requirement=>requirement.claims).filter(claim=>claim.statement.data?.sha256);assert.ok(proofs.length);for(const proof of proofs){assert.equal(proof.statement.data!.sha256,artifact.body.sha256);assert.equal((proof.statement.data!.autoids as string[]).length,cases);}}
  }
  it('verifies a complete four-case workbook with one three-MiB frozen contract', {timeout:180_000}, async () => {
    await verifyWholeWorkbook(4, 110_000, {min: 3*1024*1024, max: Infinity});
  });
  // The incident's scale (issue 189): 34 cases and a contract of about 1.2 MiB, end to end through plan, workbook and second verification.
  // Per-read charging is covered by read-budget.test.ts; this is the whole path at the reported size, where charging the contract once per
  // case would cost about 40 MiB against the 16 MiB budget. A mutation that makes the budget charge every read in full does not fail it,
  // so it guards the reported scenario, not that one mechanism (the four-case test above stays under the budget either way, about 12 MiB).
  it('verifies a whole 34-case workbook with one 1.2-MiB frozen contract inside the read budget', {timeout:420_000}, async () => {
    await verifyWholeWorkbook(34, 36_000, {min: 1.1*1024*1024, max: 1.4*1024*1024});
  });
  it('resolves complete plan commands for a natural-language case without authored identities', async () => {
    const document = map(); document.root.children[0].children[0].data.text = '开启合成服务，同时添加合成监听';
    const bytes = JSON.stringify(document), external = 'agile:mindmap:synthetic-natural';
    hub.external.put(external, {bytes:new TextEncoder().encode(bytes),mediaType:'application/json'});
    const parsed = recognize(createDefaultRegistry(),new TextEncoder().encode(bytes),'application/json')!;
    const expected = (parsed.document.model as {nodes:Array<{text:string;selector:string}>}).nodes.find(node=>node.text==='健康检查间隔设置成功')!;
    const args=start(); delete (args.inputs as Partial<typeof args.inputs>).case_index; args.inputs.subject.external=external;
    const started=await hub.service.startRunDetailed(hub.alice,args,call());assert.equal(started.answer.call_result,'ok',JSON.stringify(started.answer.errors));
    const run=started.answer.run!, sent=submission(run.run,data=>{delete data.command_identities;data.expects[0].quote.reference=`src:${sha(bytes)}/kityminder@1/${expected.selector}`;});
    sent.items[0].item=run.items[0].id;
    const beforeFull=hub.knowledge.fullCatalogReads,beforeSelected=hub.knowledge.selectedCatalogReads,beforeTree=hub.knowledge.treeReads.length;
    const accepted=await hub.service.submitResult(hub.alice,sent,call());
    assert.equal(hub.knowledge.fullCatalogReads,beforeFull,'submission must not load the complete catalog');
    assert.equal(hub.knowledge.selectedCatalogReads-beforeSelected,1,'all checks share one selected grammar read');
    assert.ok(hub.knowledge.treeReads.length-beforeTree<=1,'only the single selected command can become a tree source');assert.equal(accepted.acceptance,'accepted',JSON.stringify(accepted.errors));
    const requirements=Object.values(accepted.result!.partitions).flat().flatMap(item=>item.requirements);
    for(const key of ['commands_known','contract_methods','bed_addresses','expected_grounded'])assert.equal(requirements.find(row=>row.requirement===key)?.status,'satisfied',JSON.stringify(requirements));
    sent.items[0].slots.plan[0].data.steps[0].args=['widget unknown 60'];
    const rejected=await hub.service.submitResult(hub.alice,sent,call());
    const unknown=Object.values(rejected.result!.partitions).flat().flatMap(item=>item.requirements).find(row=>row.requirement==='commands_known')!;
    assert.notEqual(unknown.status,'satisfied');assert.ok(unknown.claims.some(claim=>claim.statement.verdict==='refute'),JSON.stringify(unknown));
  });
  it('repairs a rejected value within two rounds without changing the frozen original contract', async () => {
    const detail = await hub.service.startRunDetailed(hub.alice, start(), call()); const run = detail.answer.run!;
    const first = await hub.service.submitResult(hub.alice, submission(run.run, (v) => { v.steps[0].args = ['=fixture']; }), call());
    const error = first.errors.find((v) => v.code === 'case-compile.method_forbidden'); assert.ok(error, JSON.stringify(first)); assert.equal(error.rounds_left, 2);
    const fixed = await hub.service.submitResult(hub.alice, submission(run.run), call()); assert.equal(fixed.acceptance, 'accepted');
    const stored = (await hub.service.getRun(hub.alice, run.run))!;
    assert.equal(String(stored.run.groups?.[0].contract).split('@')[1], packObjectRef('contract', CONTRACT_DOC).sha256);
    assert.equal(String(stored.run.groups?.[0].manifest).split('@')[1], packObjectRef('inventory', MANIFEST_DOC).sha256);
  });
  it('returns slot-shape repair instructions from the complete published schema', async () => {
    const detail = await hub.service.startRunDetailed(hub.alice, start(), call());
    const answer = await hub.service.submitResult(hub.alice, submission(detail.answer.run!.run, (v) => { v.steps[0].args = 'not-an-array' as unknown as string[]; }), call());
    assert.notEqual(answer.acceptance, 'accepted');
    const repairs = answer.errors.map((v) => `${v.path ?? ''} ${v.message} ${v.fix}`).join('\n');
    assert.match(repairs, /args/); assert.match(repairs, /数组|array/);
  });
  it('exhausts exactly two repair rounds and preserves the failed requirement', async () => {
    const detail = await hub.service.startRunDetailed(hub.alice, start(), call()); const run = detail.answer.run!;
    let last;
    for (const value of ['=fixture-one', '=fixture-two', '=fixture-three']) last = await hub.service.submitResult(hub.alice, submission(run.run, (v) => { v.steps[0].args = [value]; }), call());
    const result = ValidationResult.parse(last!.result); assert.equal(result.rounds.used, 2); assert.equal(result.rounds.max, 2); assert.ok(result.partitions.incomplete.some((v) => v.item === 'doc-1:c-1'));
  });
  it('refuses missing or duplicate automation ids before accepting a run', async () => {
    const missing = start(); missing.parameters.autoid = '990000000000000032'; const miss = await hub.service.startRunDetailed(hub.alice, missing, call()); assert.equal(miss.answer.call_result, 'error'); assert.equal(miss.answer.run, undefined);
    const duplicate = start(); duplicate.inputs.subject.external = 'agile:mindmap:duplicate'; const dup = await hub.service.startRunDetailed(hub.alice, duplicate, call()); assert.equal(dup.answer.call_result, 'error'); assert.equal(dup.answer.run, undefined);
  });
  it('inherits addresses actually allocated by test-bed through its reservation predecessor', async () => {
    const temp = await temporaryDirectory('fixture-bed-pack-');
    try {
      const published = await hub.registry.publish(hub.alice, await stageBed(join(temp.path, 'bed'))); assert.equal(published.ok, true, JSON.stringify(published));
      await hub.registry.assign(hub.admin, hub.alice.id, 'test-bed');
      const booking = await hub.service.startRunDetailed(hub.alice, { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:fixture-bed' } }, parameters: { action: 'acquire', bed: 'bed-a', need: { devices: [{ type: 'load-balancer', count: 2 }, { type: 'router', count: 1 }, { type: 'client', count: 1 }, { type: 'server', count: 1 }, { type: 'console', count: 1 }] }, addresses: { segment: '192.0.2.0/26', count: 1 } } }, call());
      assert.equal(booking.answer.call_result, 'ok', JSON.stringify(booking.answer.errors));
      const compiled = await hub.service.startRunDetailed(hub.alice, { ...start(), predecessor: booking.answer.run!.run }, call()); assert.equal(compiled.answer.call_result, 'ok', JSON.stringify(compiled.answer.errors));
      const stored = (await hub.service.getRun(hub.alice, compiled.answer.run!.run))!;
      const group = stored.run.groups![0]; const leases = (group.leases as { entries: Array<{ key: string; until:string|null;mine?: boolean }> }).entries;
      const allocated = leases.find((v) => v.mine && v.key.startsWith('bed/bed-a/ip/')); assert.ok(allocated, JSON.stringify(group.leases));
      const address = allocated.key.slice('bed/bed-a/ip/'.length); assert.ok(/^192\.0\.2\./.test(address));
      assert.equal(readAddress(bedsOf()[0],leases,'2026-10-23T02:00:00.000Z',address).kind,'allocated');
      const unrelated = await hub.service.startRunDetailed(hub.alice, start(), call()); assert.equal(unrelated.answer.call_result, 'ok');
      const other = (await hub.service.getRun(hub.alice, unrelated.answer.run!.run))!;
      const noLineage=(other.run.groups![0].leases as {entries:typeof leases}).entries;
      assert.equal(readAddress(bedsOf()[0],noLineage,'2026-10-23T02:00:00.000Z',address).kind,'off_bed');
    } finally { await temp.remove(); }
  });
  it('satisfies every requirement through generation and successor verification without source or model command declarations', async () => {
    const args=start();delete (args.inputs as Partial<typeof args.inputs>).case_index;
    const first = await hub.service.startRunDetailed(hub.alice, args, call()); const planRun = first.answer.run!;
    const sent = submission(planRun.run);assert.equal(Object.hasOwn(sent.items[0].slots.plan[0].data,'command_identities'),false);assert.equal(Object.hasOwn(planRun.items[0].fields,'command_identities'),false); const answer = await hub.service.submitResult(hub.alice, sent, call()); assert.equal(answer.acceptance, 'accepted');
    const contract = Buffer.from(JSON.stringify(CONTRACT_DOC)); const profile = Buffer.from(JSON.stringify(PROFILE_DOC)); const inventory = Buffer.from(JSON.stringify(MANIFEST_DOC));
    const recipe = satisfiedRecipe({ run: first.answer, result: answer, submission: sent, contract, profile, inventory });
    const bytes = generateWorkbook(recipe);
    await hub.kit.artifacts.ingest({ bytes, mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', origin: { read: { object: 'fixture:workbook:synthetic' } }, author: { user: null }, provenanceType: 'observed', visibility: { readers: [hub.alice.id], admins: true, packs: [], shareable: false }, name: 'fixture.xlsx' });
    const second = await hub.service.startRunDetailed(hub.alice, { ...args, predecessor: planRun.run, parameters: { ...args.parameters, plan_run: planRun.run }, inputs: { ...args.inputs, workbook: { reference: `src:${createHash('sha256').update(bytes).digest('hex')}` } } }, call());
    assert.equal(second.answer.call_result, 'ok', JSON.stringify(second.answer.errors));
    const verified = await hub.service.submitResult(hub.alice, submission(second.answer.run!.run), call()); assert.equal(verified.acceptance, 'accepted', JSON.stringify(verified.errors));
    const result = ValidationResult.parse(verified.result); const requirements = result.partitions.delivered[0].requirements; assert.ok(requirements.every((v) => v.status === 'satisfied'), JSON.stringify(requirements));
    const receipt = requirements.find((v) => v.requirement === 'workbook_verified')!.claims.find((v) => v.statement.data?.sha256)!;
    assert.deepEqual(receipt.statement.data, { sha256: createHash('sha256').update(bytes).digest('hex'), autoids: [AUTOID], bed: { id: 'bed-a', manifest_sha256: sha(JSON.stringify(MANIFEST_DOC)) }, build: 'Fixture_Build_A', generator: GENERATOR, plan_run: planRun.run });
  });
  it('accepts descriptive model-grounded expectations, generates observable literals and preserves native judgment identity',async()=>{
    const description='[check1]合成配置添加成功',observable='service enabled',document=map();const step=document.root.children[0].children[0];assert.ok('children' in step);step.children[0].data.text=description;
    const bytes=JSON.stringify(document),external='agile:mindmap:synthetic-model-expected';hub.external.put(external,{bytes:new TextEncoder().encode(bytes),mediaType:'application/json'});
    const parsed=recognize(createDefaultRegistry(),new TextEncoder().encode(bytes),'application/json')!;
    const leaf=(parsed.document.model as {nodes:Array<{text:string;selector:string}>}).nodes.find(node=>node.text===description)!;
    const args=start();delete (args.inputs as Partial<typeof args.inputs>).case_index;args.inputs.subject.external=external;
    const first=await hub.service.startRunDetailed(hub.alice,args,call());assert.equal(first.answer.call_result,'ok',JSON.stringify(first.answer.errors));const plan=first.answer.run!;
    const send=(run:typeof plan)=>{const value=submission(run.run,data=>{data.expects[0]={text:observable,quote:{text:description,reference:`src:${sha(bytes)}/kityminder@1/${leaf.selector}`},after:1,basis:'model_judgment',rationale:'合成运行器输出此状态行，模型据此选择观察文字；语义不由 Hub 断言'};});value.items[0].item=run.items[0].id;return value;};
    const submitted=send(plan),answer=await hub.service.submitResult(hub.alice,submitted,call());assert.equal(answer.acceptance,'accepted',JSON.stringify(answer.errors));
    const expected=Object.values(answer.result!.partitions).flat().flatMap(item=>item.requirements).find(row=>row.requirement==='expected_grounded')!;
    assert.equal(expected.status,'satisfied');const model=expected.claims.find(claim=>claim.warrant.producer==='model')!;
    assert.ok(model);assert.equal(model.warrant.id,'synthetic-model');assert.equal(model.statement.data?.basis,'model_judgment');assert.ok(model.statement.data?.rationale);assert.deepEqual(model.statement.data?.quote,submitted.items[0].slots.plan[0].data.expects[0].quote);assert.ok(model.qualifier.marks.includes('conditional_on_judgment'));assert.ok(model.validity.premises.some(pointer=>pointer.endsWith('/data/expects/0')));
    const {statusText}=await import('../../../hub/server/claims.ts');assert.equal(statusText(expected),'满足（判断）');
    const recipe=satisfiedRecipe({run:first.answer,result:answer,submission:submitted,contract:Buffer.from(JSON.stringify(CONTRACT_DOC)),profile:Buffer.from(JSON.stringify(PROFILE_DOC)),inventory:Buffer.from(JSON.stringify(MANIFEST_DOC))});const workbook=generateWorkbook(recipe);
    assert.ok(Buffer.from(workbook).includes(Buffer.from(observable)));assert.ok(!Buffer.from(workbook).includes(Buffer.from(description)));
    await hub.kit.artifacts.ingest({bytes:workbook,mediaType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',origin:{read:{object:'fixture:workbook:model-grounded'}},author:{user:null},provenanceType:'observed',visibility:{readers:[hub.alice.id],admins:true,packs:[],shareable:false}});
    const second=await hub.service.startRunDetailed(hub.alice,{...args,predecessor:plan.run,parameters:{...args.parameters,plan_run:plan.run},inputs:{...args.inputs,workbook:{reference:'src:'+createHash('sha256').update(workbook).digest('hex')}}},call());assert.equal(second.answer.call_result,'ok',JSON.stringify(second.answer.errors));
    const verified=await hub.service.submitResult(hub.alice,send(second.answer.run!),call());assert.equal(verified.acceptance,'accepted',JSON.stringify(verified.errors));
    const requirements=Object.values(verified.result!.partitions).flat().flatMap(item=>item.requirements);assert.ok(requirements.every(row=>row.status==='satisfied'),JSON.stringify(requirements));
    const proof=requirements.find(row=>row.requirement==='workbook_verified')!;assert.ok(proof.claims.some(claim=>claim.warrant.producer==='function'&&claim.statement.verdict==='support'));assert.ok(requirements.find(row=>row.requirement==='expected_grounded')!.claims.some(claim=>claim.warrant.producer==='model'&&claim.qualifier.marks.includes('conditional_on_judgment')));
  });
  it('points workbook start_run refusals at /parameters/plan_run rather than /inputs/subject', async () => {
    const args = start(); delete (args.inputs as Partial<typeof args.inputs>).case_index;
    const first = await hub.service.startRunDetailed(hub.alice, args, call()); const planRun = first.answer.run!;
    const sent = submission(planRun.run); const answer = await hub.service.submitResult(hub.alice, sent, call()); assert.equal(answer.acceptance, 'accepted');
    const recipe = satisfiedRecipe({ run: first.answer, result: answer, submission: sent, contract: Buffer.from(JSON.stringify(CONTRACT_DOC)), profile: Buffer.from(JSON.stringify(PROFILE_DOC)), inventory: Buffer.from(JSON.stringify(MANIFEST_DOC)) });
    const bytes = generateWorkbook(recipe);
    const artifact = await hub.kit.artifacts.ingest({ bytes, mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', origin: { read: { object: 'fixture:workbook:missing-plan-run' } }, author: { user: null }, provenanceType: 'observed', visibility: { readers: [hub.alice.id], admins: true, packs: [], shareable: false }, name: 'missing-plan-run.xlsx' });
    const missingPlanRun = await hub.service.startRunDetailed(hub.alice, { ...args, predecessor: planRun.run, inputs: { ...args.inputs, workbook: { reference: `src:${artifact.body.sha256}` } } }, call());
    assert.equal(missingPlanRun.answer.call_result, 'error');
    const err = missingPlanRun.answer.errors[0];
    assert.equal(err?.code, 'case-compile.workbook_context');
    assert.equal(err?.path, '/parameters/plan_run');
    assert.match(err?.fix ?? '', /parameters\.plan_run/);
    assert.match(err?.fix ?? '', /predecessor/);
    assert.match(err?.fix ?? '', /inputs\.plan_result/);
  });
  it('keeps the pack unavailable to an unassigned user', async () => { const result = await hub.service.startRunDetailed(hub.bob, start(), call()); assert.equal(result.answer.call_result, 'error'); });
  it('downloads /knowledge once across initial + 2 rework + merge compiles and shrinks run_started bytes with identical verdicts', async (t) => {
    const tmp = await mkdtemp(join(tmpdir(), 'cc-t2-e2e-'));
    const cacheDir = join(tmp, 'cache');
    const knowledgeDir = Object.assign(Object.create(hub.knowledge), {
      subtree: async () => [{
        path: '/commands/widget', reference: `tree:${ROOT}/commands/widget`, name: 'widget', level: 'leaf', digest: sha('node'), children: [],
        entries: [{ entry: sha('entry'), kind: 'definition', statement: 'widget health interval', reference: `tree:${ROOT}/commands/widget@${sha('entry')}`, data: { words: ['widget', 'health', 'interval'] } }],
      }],
    });
    let knowledgeGets = 0; let sourceGets = 0;
    const server = createServer((req, res) => {
      if (/\/knowledge$/.test(req.url ?? '')) knowledgeGets++;
      if (/\/sources\/[0-9a-f]{64}$/.test(req.url ?? '')) sourceGets++;
      void handleRunExport(req, res, { records: hub.kit, runs: hub.service, knowledge: knowledgeDir } as never, () => {});
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
      const tok = await hub.kit.principals.issueToken(hub.alice, hub.alice.id, 't2-proof');
      const args = start(); delete (args.inputs as Partial<typeof args.inputs>).case_index;
      const first = await hub.service.startRunDetailed(hub.alice, args, call());
      assert.equal(first.answer.call_result, 'ok', JSON.stringify(first.answer.errors));
      const planRun = first.answer.run!;
      const storedRecord = (await hub.kit.store.find({ kind: 'run', key: INDEX.runId, value: planRun.run })).items[0]!;
      const refOnlyBytes = Buffer.byteLength(JSON.stringify(storedRecord.body), 'utf8');
      const g0 = (storedRecord.body as { groups: Array<Record<string, unknown>> }).groups[0]!;
      assert.equal(g0.contract, `${String(g0.contract).split('@')[0]}@${sha(JSON.stringify(CONTRACT_DOC))}`);
      assert.equal(g0.profile, `${String(g0.profile).split('@')[0]}@${sha(JSON.stringify(PROFILE_DOC))}`);
      assert.equal(g0.manifest, `${String(g0.manifest).split('@')[0]}@${sha(JSON.stringify(MANIFEST_DOC))}`);
      assert.match(String(g0.contract), /^fixture-runtime-contract(?:_\d+)?@[0-9a-f]{64}$/);
      assert.match(String(g0.profile), /^fixture-runtime-profile(?:_\d+)?@[0-9a-f]{64}$/);
      assert.match(String(g0.manifest), /^fixture-bed(?:_\d+)?@[0-9a-f]{64}$/);
      const embeddedBytes = Buffer.byteLength(JSON.stringify({ ...storedRecord.body as object, groups: [{ ...g0, contract: CONTRACT_DOC, profile: PROFILE_DOC, manifest: MANIFEST_DOC }] }), 'utf8');
      assert.ok(refOnlyBytes < embeddedBytes, `expected ${refOnlyBytes} < ${embeddedBytes}`);
      t.diagnostic(`run_started bytes: ref-only=${refOnlyBytes} vs embedded=${embeddedBytes} (-${embeddedBytes - refOnlyBytes} bytes)`);

      await downloadRunRetrying(origin, tok.token, planRun.run, join(tmp, 'd1'), { sourceCacheDirectory: cacheDir });
      assert.equal(knowledgeGets, 1);

      const rework1 = await hub.service.submitResult(hub.alice, submission(planRun.run, (v) => { v.steps[0].args = ['=bad-rework-1']; }), call());
      assert.equal(rework1.errors.find((e) => e.code === 'case-compile.method_forbidden')?.rounds_left, 2);
      await downloadRunRetrying(origin, tok.token, planRun.run, join(tmp, 'd2'), { sourceCacheDirectory: cacheDir });
      assert.equal(knowledgeGets, 1);

      const rework2Sent = submission(planRun.run);
      const rework2 = await hub.service.submitResult(hub.alice, rework2Sent, call());
      assert.equal(rework2.acceptance, 'accepted', JSON.stringify(rework2.errors));
      const reqs2 = ValidationResult.parse(rework2.result).partitions.delivered[0].requirements;
      assert.ok(reqs2.filter((r) => r.requirement !== 'workbook_verified').every((r) => r.status === 'satisfied'));
      await downloadRunRetrying(origin, tok.token, planRun.run, join(tmp, 'd3'), { sourceCacheDirectory: cacheDir });
      assert.equal(knowledgeGets, 1);

      const recipe = satisfiedRecipe({ run: first.answer, result: rework2, submission: rework2Sent, contract: Buffer.from(JSON.stringify(CONTRACT_DOC)), profile: Buffer.from(JSON.stringify(PROFILE_DOC)), inventory: Buffer.from(JSON.stringify(MANIFEST_DOC)) });
      const workbook = generateWorkbook(recipe);
      const wbSha = createHash('sha256').update(workbook).digest('hex');
      await hub.kit.artifacts.ingest({ bytes: workbook, mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', origin: { read: { object: 'fixture:workbook:t2' } }, author: { user: null }, provenanceType: 'observed', visibility: { readers: [hub.alice.id], admins: true, packs: [], shareable: false }, name: 't2.xlsx' });
      const merge = await hub.service.startRunDetailed(hub.alice, { ...args, predecessor: planRun.run, parameters: { ...args.parameters, plan_run: planRun.run }, inputs: { ...args.inputs, workbook: { reference: `src:${wbSha}` } } }, call());
      assert.equal(merge.answer.call_result, 'ok', JSON.stringify(merge.answer.errors));
      const merged = await hub.service.submitResult(hub.alice, submission(merge.answer.run!.run), call());
      assert.equal(merged.acceptance, 'accepted', JSON.stringify(merged.errors));
      assert.ok(ValidationResult.parse(merged.result).partitions.delivered[0].requirements.every((r) => r.status === 'satisfied'));
      await downloadRunRetrying(origin, tok.token, merge.answer.run!.run, join(tmp, 'd4'), { sourceCacheDirectory: cacheDir });
      assert.equal(knowledgeGets, 1, '4 downloads across initial + 2 reworks + merge fetch /knowledge only once');
      assert.ok(sourceGets <= 5, `sources deduplicated across 4 runs: sourceGets=${sourceGets}`);
      t.diagnostic(`4 downloads: knowledgeGets=${knowledgeGets}, sourceGets=${sourceGets}`);
    } finally {
      server.close();
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
it('closure 02 prerequisite pointers survive both requirements and repaired submissions resume catalog and quote checks',{skip},async()=>{
 const started=await hub.service.startRunDetailed(hub.alice,start(),call());assert.ok(started.answer.run);const id=started.answer.run.run;
 const blocked=await hub.service.submitResult(hub.alice,submission(id,data=>{data.steps[0].args=['widget health interval "60'];}),call());
 const requirements=Object.values(blocked.result!.partitions).flat().flatMap(item=>item.requirements);
 for(const key of ['commands_known','workbook_verified'])assert.ok(requirements.find(r=>r.requirement===key)!.claims.some(c=>c.statement.verdict==='unknown'||c.statement.verdict==='refute'));
 const typed=requirements.find(r=>r.requirement==='contract_methods')!.claims;assert.ok(typed.some(c=>Array.isArray(c.statement.data?.problems)&&(c.statement.data.problems as Array<{pointer:string}>).some(p=>p.pointer==='/steps/0/args/0')));
 const fixed=await hub.service.submitResult(hub.alice,submission(id),call());const claims=Object.values(fixed.result!.partitions).flat().flatMap(item=>item.requirements).flatMap(r=>r.claims);
 assert.ok(claims.some(c=>c.warrant.id.startsWith('case-compile.commands_catalog@')&&c.statement.verdict==='support'));assert.ok(claims.some(c=>c.warrant.id==='quote@1'&&c.statement.verdict==='support'));
});
