import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coreModel, digest, workbookCheckInput } from '../testing/workbook-model.ts';
import { AUTOID, bedsOf, contractOf, goodData, MANIFEST_DOC, MINDMAP_MODEL } from './test-support.ts';
import { parseProfile } from './profile.ts';
import { authoringBrief, buildCompileBrief, renderCompileBriefMd, type BriefKnowledge } from './authoring-brief.ts';
import { executionContextGaps, executionContextProof, formatUnmatchedClaim, managedSession, requiredContext, unmatchedClaim, unmatchedClaimDetail, verifiedContext } from './managed-sessions.ts';
import { checkCommandsKnown, checkContractShape } from './checks.ts';
import { generateWorkbook, generateWorkbookSet, executionVolumes } from './generate.ts';
import { projectItems } from './project.ts';
import { planSubject } from './subject.ts';
import check, { frozenWorkbook, readWorkbook } from './workbook.ts';

import { required, session, other, everywhere, documents, fixture } from '../testing/managed.ts';
import { saidToBoth } from '../testing/both-readers.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';

test('one physical seat may serve a second explicitly bound managed object without increasing capacity', () => {
  const { contractDoc, profileDoc } = documents();
  const link = { object: 'area-reader', seat: session.object, ordinal: 0 };
  const routing = { ...session, object: link.object };
  const extended = structuredClone(contractDoc);
  extended.objects.push({ ...extended.objects[0]!, name: link.object });
  extended.entries.push({ ...extended.entries.find(e => e.f === session.method)!, e: link.object });
  const signed = signTypedRuntime({ ...extended, certification: { ...extended.certification,
    managed_seats: [link], execution_contexts: [routing] } });
  const entry = { ...profileDoc.allowed.find(pair => pair.method === session.method)!, object: link.object };
  const profile = { ...profileDoc, device_count: 1, managed_seats: [link], allowed: [...profileDoc.allowed, entry],
    execution_contexts: [...profileDoc.execution_contexts, routing] };
  const parse = (patch: Record<string, unknown> = {}) => parseProfile({ ...profile, ...patch }, contractOf(signed), bedsOf());
  const ok = parse();
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.equal(ok.profile.device_count, 1);
  assert.deepEqual(ok.profile.seats.find(s => s.object === link.object), { object: link.object, device: 'dut0', ordinal: 0 });
  for (const managed_seats of [[], [link, link], [{ ...link, ordinal: 1 }], [{ ...link, seat: link.object }]]) {
    assert.equal(parse({ managed_seats }).ok, false);
  }
  assert.equal(parse({ execution_contexts: profileDoc.execution_contexts }).ok, false);
  assert.equal(parse({ execution_contexts: [...profileDoc.execution_contexts, { ...routing, segment: null }] }).ok, false);
  assert.equal(parse({ seats: [...profileDoc.seats, { ...profileDoc.seats[0], object: link.object }] }).ok, false);
});

test('the seat exposes only registered contexts from its enabled method and declared enum', () => {
  const { contractDoc, profileDoc } = documents();
  const parse = (execution_contexts: unknown) => parseProfile({ ...profileDoc, execution_contexts }, contractOf(contractDoc), bedsOf());
  const result = parse(profileDoc.execution_contexts);
  assert.ok(result.ok, JSON.stringify(result));
  assert.deepEqual(managedSession(result.profile, session.object, session.method, session.id), session);
  assert.equal(managedSession(result.profile, session.object, 'configure', session.id), undefined);
  assert.equal(managedSession(result.profile, 'widget-host', session.method, session.id), undefined);
  for (const invalid of [null, [session, session], [{ ...session, id: 'other' }], [{ ...session, method: 'configure' }],
    [{ ...session, extra: 'unlisted' }], [session, { ...session, id: other.id }], [session, { ...other, id: session.id }]]) {
    assert.equal(parse(invalid).ok, false);
  }
  const preparation = [{ object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: session.id } }];
  assert.equal(parseProfile({ ...profileDoc, preparation }, contractOf(contractDoc), bedsOf()).ok, false);
});

test('a managed selector with an alias cannot bypass the profile by omitting the authorization list', () => {
  const { contractDoc, profileDoc } = documents('unbound');
  assert.equal(parseProfile({ ...profileDoc, execution_contexts: undefined }, contractOf(contractDoc), bedsOf()).ok, false);
});

test('a declared ancestor context is frozen for the case and is not selected from a plan', () => {
  const { contractDoc, profileDoc } = documents();
  const model = structuredClone(MINDMAP_MODEL);
  Object.assign(model.nodes[1].data, { execution_context: required });
  const run = projectItems({ inputs: [
    { slot: 'subject', parser: 'kityminder@1', sha256: 'a'.repeat(64), model },
    { slot: 'profile', model: profileDoc }, { slot: 'inventory', model: MANIFEST_DOC }, { slot: 'contract', model: contractDoc },
  ], parameters: { autoid: AUTOID }, context: { leases: { entries: [] } } }) as { items: unknown[]; groups: typeof profileDoc[] };
  assert.deepEqual(run.groups[0].execution_contexts, profileDoc.execution_contexts);
  assert.deepEqual(planSubject({ item: run.items[0], context: run, execution_context: other }).execution_context, required);
});

test('an interpretation needs citation fields and cannot overwrite an authored context', () => {
  const claim = { record: { execution_context: { ...required, depth: 1, quote: 'area-a / observer' } } };
  assert.deepEqual(requiredContext(undefined, claim), required);
  assert.equal(requiredContext(required, claim), null);
  assert.equal(requiredContext(null, claim), null);
  assert.equal(requiredContext(undefined, { record: { execution_context: required } }), null);
  assert.deepEqual(verifiedContext(undefined, required), { execution_context: required });
  assert.deepEqual(verifiedContext(required, undefined), { execution_context: null });
  assert.deepEqual(verifiedContext(required, { ...required, identity: 'other' }), { execution_context: null });
});

test('a managed command cannot fall back to the global method, another context or an unbound cleanup', () => {
  const { recipe, input } = fixture();
  const accepted = checkCommandsKnown(input);
  assert.deepEqual(accepted.map(row => row.verdict), ['pass']);
  assert.deepEqual(accepted[0].data?.execution_context, required);
  for (const change of ['global', 'different', 'missing', 'cleanup']) {
    const slots = structuredClone(recipe.slots);
    if (change === 'global') slots.steps[0] = goodData().steps[0];
    if (change === 'different') slots.steps[0].keywords.context = other.id;
    if (change === 'missing') delete slots.steps[0].keywords.context;
    if (change === 'cleanup') slots.steps.push({ ...goodData().steps[0], cleanup: true });
    const attempt = { ...input, subject: { ...input.subject, data: slots } };
    assert.ok(checkContractShape(attempt).some(row => row.verdict === 'fail'), change);
    assert.throws(() => generateWorkbook({ ...recipe, slots }));
  }
  for (const absent of [null, undefined, { ...required, identity: 'unknown' }]) {
    const attempt = { ...input, subject: { ...input.subject, execution_context: absent } };
    assert.deepEqual(checkCommandsKnown(attempt).map(row => row.verdict), ['inconc']);
  }
});

// The owner's answer of 2026-12-20 (item 8): a parameter the product declares as a credential is written like any other, in a managed method too.
test('a managed method accepts a command written with a parameter declared as a credential', () => {
  const { input } = fixture();
  const before = checkCommandsKnown(input).map(row => row.verdict);
  const catalog = input.subject.command_catalog as { policy: Record<string, unknown> };
  catalog.policy = { ...catalog.policy, credentials: [{ command_prefix: '/commands/widget/health/interval', parameter: 0, source: 'synthetic parameter' }] };
  const after = checkCommandsKnown(input);
  assert.deepEqual(after.map(row => row.verdict), before);
  assert.ok(!after.some(row => row.verdict === 'fail'));
});

test('an unrelated keyword on the global method is not disclosed as a managed context identifier', () => {
  const { input, recipe } = fixture();
  recipe.slots.steps[0] = { ...goodData().steps[0], keywords: { context: 'unrelated-value' } };
  const result = checkCommandsKnown(input);
  assert.ok(result.some(row => row.verdict === 'fail'));
  assert.ok(!JSON.stringify(result).includes('unrelated-value'));
});

test('the workbook check binds actual decoded row, case, context and command, with no inferred register content', () => {
  const { recipe, input } = fixture();
  const bytes = generateWorkbook(recipe), base = workbookCheckInput(bytes);
  const proof = { row: 8, object: session.object, method: session.method, context: session.id, ...required, command_sha256: digest(Buffer.from(recipe.slots.steps[0].args[0])) };
  const checked = check({ subject: { ...base.subject, ...input.subject, fields: recipe.fields }, objects: input.objects });
  assert.deepEqual(checked.map(r => r.verdict), ['pass'], JSON.stringify(checked));
  const contexts = checked[0].data?.execution_contexts as Record<string, unknown>;
  assert.deepEqual(contexts[AUTOID], [proof]);
  const otherCase = { ...recipe, fields: { ...recipe.fields, autoid: '990000000000000032' } };
  const model = coreModel(generateWorkbookSet([recipe, otherCase]));
  const read = readWorkbook(model, [recipe, otherCase]);
  assert.ok(read.ok, JSON.stringify(read));
  assert.deepEqual(read.execution_contexts?.[otherCase.fields.autoid], [{ ...proof, row: 13 }]);
  const row = read.executions[0], template = 'widget health interval {0}';
  assert.deepEqual(executionContextProof(recipe.profile, recipe.contract, { ...row, i: 'saved', args: [template] }),
    { ...proof, input_register: 'saved', command_sha256: digest(Buffer.from(template)) });
  const g = model.sheets[0].rows.flatMap(r => r.cells).find(c => c.reference === 'G8')!;
  g.text = g.text.replace(session.id, other.id);
  assert.equal(readWorkbook(model, [recipe, otherCase]).ok, false);
});

test('both parts of one original action are required and must be bound to separate sessions', () => {
  const { recipe } = fixture();
  const parts = [{ ...required, atom_id: 'a1' }, { identity: other.identity, segment: other.segment, atom_id: 'a1' }];
  const one = { ...recipe.slots.steps[0], author_step_refs: ['a1'] };
  const two = { ...one, keywords: { context: other.id } };
  assert.deepEqual(executionContextGaps(recipe.profile, [one, two], parts), []);
  for (const steps of [[one], [one, { ...two, cleanup: true }], [one, { ...two, author_step_refs: ['a2'] }], [one, goodData().steps[0]]])
    assert.ok(executionContextGaps(recipe.profile, steps, parts).length > 0);
  const second = { ...recipe, fields: { ...recipe.fields, autoid: 'case-two', execution_context: parts } };
  assert.deepEqual(executionVolumes([recipe, second]).map(book => book.length), [1, 1]);
  assert.throws(() => generateWorkbookSet([recipe, second]));
});

test('the run of all cases has those of two partitions and of the global context in one workbook, each row bound to the identity of its case, and a batch has not', () => {
  const { recipe } = fixture([session, other, everywhere]), [first, ...rest] = recipe.slots.steps;
  const cases = [session, everywhere, other].map((context, n) => ({ ...recipe, slots: { ...recipe.slots, steps: [{ ...first!, keywords: { ...first!.keywords, context: context.id } }, ...rest] },
    fields: { ...recipe.fields, autoid: `99000000000000004${n}`, execution_context: { segment: context.segment, identity: context.identity } } }));
  assert.throws(() => generateWorkbookSet(cases), /同一份工作簿的执行身份或资源要求不一致/);
  const whole = cases.map((one) => ({ ...one, whole: true as const })), bytes = generateWorkbookSet(whole), read = readWorkbook(coreModel(bytes), whole);
  assert.ok(read.ok, JSON.stringify(read));
  assert.deepEqual(cases.map(({ fields }) => read.execution_contexts?.[fields.autoid]?.map(({ context, segment, identity }) => [context, segment, identity])),
    [session, everywhere, other].map(({ id, segment, identity }) => [[id, segment, identity]]));
  // The Hub makes the workbook again from the plans that it accepted, when the run of the workbook is opened.
  const { contract, profile, plan_run, build, fields: { bed_services, manifest_sha256, criteria_review } } = recipe;
  const plans = cases.map(({ slots, fields }) => ({ item: fields.autoid, fields, plan: slots, command_catalog: fields.command_catalog, command_identities: fields.command_identities }));
  const judged = (of: { whole?: true }) => frozenWorkbook(coreModel(bytes), plans, { contract, profile, plan_run, build, ...of }, { bed_services, manifest_sha256, criteria_review }).judged;
  assert.deepEqual(judged({ whole: true }), { sha256: digest(bytes), autoids: cases.map(({ fields }) => fields.autoid), execution_contexts: read.execution_contexts });
  assert.ok('error' in judged({}), JSON.stringify(judged({})));
});

test('an environment with managed identities cannot take an uncited global fallback', () => {
  const { recipe } = fixture();
  assert.deepEqual(executionContextGaps(recipe.profile, goodData().steps, undefined).map(gap => gap.verdict), ['inconc']);
});

test('global scope is explicit and a verified multipart scope cannot be swapped or truncated',()=>{
  const {contractDoc,profileDoc} = documents();
  const global = {...session,segment:null,channel:'console'};
  const parsed = parseProfile({...profileDoc,execution_contexts:[global,other]},contractOf(contractDoc),bedsOf());
  assert.ok(parsed.ok);
  const first = {atom_id:'a1',segment:null,identity:global.identity};
  const second = {atom_id:'a2',segment:other.segment,identity:other.identity};
  assert.deepEqual(verifiedContext([first,second],[first,second]),{execution_context:[first,second]});
  assert.deepEqual(verifiedContext([first,second],[second,first]),{execution_context:null});
  assert.deepEqual(verifiedContext([first,second],first),{execution_context:null});
  const one = {...fixture().recipe.slots.steps[0],author_step_refs:['a1']};
  const two = {...one,keywords:{context:other.id},author_step_refs:['a2']};
  assert.deepEqual(executionContextGaps(parsed.profile,[one,two],[first,second]),[]);
  assert.ok(executionContextGaps(parsed.profile,[one,two,{...two,author_step_refs:['a1']}],[first,second]).length);
});

test('declared global and partitioned identities are assigned separate stable batches before exclusions',()=>{
  const {contractDoc, profileDoc} = documents(), model = structuredClone(MINDMAP_MODEL);
  const nodes = model.nodes.filter((n: any) => n.data.autoid);
  const scopes = [{...required,segment:null},required];
  nodes.forEach((node:any,i:number)=>{node.data.execution_context = scopes[i];});
  const project = (batch:number,exclude?:string[]) => projectItems({inputs:[
    {slot:'subject',parser:'kityminder@1',sha256:'a'.repeat(64),model},
    {slot:'profile',model:profileDoc},{slot:'inventory',model:MANIFEST_DOC},{slot:'contract',model:contractDoc},
  ],parameters:{batch,...(exclude?{exclude}:{})},context:{leases:{entries:[]}}}) as {
    items:{fields:{autoid:string;execution_context:unknown}}[];
    groups:{batches:{batch:number;total:number;count:number}[]}[];
  };
  const first=project(1), second=project(2);
  assert.equal(first.items.length,1);
  assert.equal(second.items.length,1);
  assert.deepEqual(first.items[0].fields.execution_context,scopes[0]);
  assert.deepEqual(second.items[0].fields.execution_context,scopes[1]);
  const remaining = project(2,[first.items[0].fields.autoid]);
  assert.deepEqual(remaining.groups[0].batches.map(b=>[b.batch,b.total,b.count]),[[2,2,1]]);
  assert.equal(remaining.items[0].fields.autoid,second.items[0].fields.autoid);
  for (const node of nodes) delete (node.data as Record<string,unknown>).execution_context;
  assert.equal(project(1).items.length,1);
  assert.equal(project(2).items[0].fields.autoid,second.items[0].fields.autoid);
});

test('an approved scope with no actor may bind only the sole authorized identity in that scope',()=>{
  const claim = {record:{execution_context:{segment:session.segment,quote:session.segment,depth:0}}};
  const global = {...session,segment:null};
  assert.equal(requiredContext(undefined,claim,[global]),null);
  assert.deepEqual(requiredContext(undefined,claim,[global,session,other]),required);
  assert.equal(requiredContext(undefined,claim,[session,{...session,identity:'another'}]),null);
  assert.equal(requiredContext(null,claim,[session]),null);
});

test('a script-selected identity requires an explicit matching managed call and cannot switch scope', () => {
  const global = { ...session, segment:null, id:'outside' };
  const claim = {segment:{named:false},identity:{from_plan:true},depth:1,quote:'inside an unnamed area'};
  const source = {record:{execution_context:claim}};
  const sessions = [global, session, other];
  const call = {object:session.object, method:session.method, keywords:{context:session.id}, args:[]};
  const outside = {...call,keywords:{context:global.id}};
  const second = {...call,keywords:{context:other.id}};
  assert.equal(requiredContext(undefined,source,sessions),null);
  assert.equal(requiredContext(required,source,sessions,[call]),null);
  assert.equal(requiredContext(undefined,source,sessions,[{...call,cleanup:true}]),null);
  assert.equal(requiredContext(undefined,source,sessions,[{...call,method:'another'}]),null);
  assert.equal(requiredContext(undefined,source,sessions,[outside]),null);
  assert.equal(requiredContext(undefined,source,sessions,[call,second]),null);
  assert.deepEqual(requiredContext(undefined,source,sessions,[call]),required);
  const named = {record:{execution_context:{...claim,segment:session.segment,quote:session.segment}}};
  assert.equal(requiredContext(undefined,named,sessions,[second]),null);
  const fixedActor = {record:{execution_context:{...claim,identity:'writer'}}};
  assert.equal(requiredContext(undefined,fixedActor,sessions,[call]),null);
  const unrestricted = {record:{execution_context:{...claim,segment:null,quote:'global'}}};
  assert.equal(requiredContext(undefined,unrestricted,sessions,[call]),null);
  assert.deepEqual(requiredContext(undefined,unrestricted,sessions,[outside]),{segment:null,identity:global.identity});
  assert.equal(requiredContext(undefined,{record:{execution_context:{...claim,identity:{from_plan:false}}}},sessions,[call]),null);
});

test('a case whose author names no level may configure and then run at two levels of one scope, each bound to its action', () => {
  const setup = { ...session, segment:null, id:'outside-setup', identity:'setup' };
  const run = { ...session, segment:null, id:'outside-run', identity:'run' };
  const sessions = [setup, run, session];
  const claim = {segment:null,identity:{from_plan:true},depth:1,quote:'outside any area'};
  const source = {record:{execution_context:claim}};
  const first = {object:session.object,method:session.method,keywords:{context:setup.id},args:[],author_step_refs:['a1']};
  const second = {...first,keywords:{context:run.id},author_step_refs:['a2']};
  const parts = [{atom_id:'a1',segment:null,identity:'setup'},{atom_id:'a2',segment:null,identity:'run'}];
  assert.deepEqual(requiredContext(undefined,source,sessions,[first,first,second,{...first,cleanup:true}]),parts);
  // One action that needs both levels keeps both.
  assert.deepEqual(requiredContext(undefined,source,sessions,[first,{...second,author_step_refs:['a1']}]),
    [{atom_id:'a1',segment:null,identity:'setup'},{atom_id:'a1',segment:null,identity:'run'}]);
  // A call that names no action cannot be bound, and a level the author names stays the only one.
  assert.equal(requiredContext(undefined,source,sessions,[first,{...second,author_step_refs:undefined}]),null);
  assert.deepEqual(requiredContext(undefined,{record:{execution_context:{...claim,identity:'run'}}},sessions,[first,second]),{segment:null,identity:'run'});
  // The plan still cannot leave the scope the author gave.
  assert.equal(requiredContext(undefined,source,sessions,[{...first,keywords:{context:session.id}}]),null);

  const {contractDoc,profileDoc} = documents();
  const parsed = parseProfile({...profileDoc,execution_contexts:[{...session,segment:null,identity:'setup',channel:'console'},{...other,segment:null,identity:'run'}]},contractOf(contractDoc),bedsOf());
  assert.ok(parsed.ok);
  const one = {...fixture().recipe.slots.steps[0],author_step_refs:['a1']};
  const two = {...one,keywords:{context:other.id},author_step_refs:['a2']};
  const scope = requiredContext(undefined,source,parsed.profile.execution_contexts,[one,two]);
  assert.ok(Array.isArray(scope));
  assert.deepEqual(executionContextGaps(parsed.profile,[one,two],scope),[]);
  assert.deepEqual(verifiedContext(undefined,scope),{execution_context:scope});
});

test('per-action selection keeps the console and partition distinct across cleanup and reads', () => {
  const global = { ...session, segment:null, id:'outside',identity:'writer' };
  const sources = {record:{execution_parts:[
    {atom_id:'setup',segment:null,depth:1,quote:'prepare',identity:{from_plan:true}},
    {atom_id:'read',segment:{named:false},depth:2,quote:'inside an area',identity:{from_plan:true}},
  ]}};
  const first = {object:session.object,method:session.method,keywords:{context:global.id},args:[],author_step_refs:['setup']};
  const later = {...first,keywords:{context:session.id},author_step_refs:['read']};
  assert.deepEqual(requiredContext(undefined,sources,[global,session],[first,later,{...first,cleanup:true}]),[
    {atom_id:'setup',segment:null,identity:'writer'},{atom_id:'read',...required},
  ]);
  assert.equal(requiredContext(undefined,sources,[global,session],[first,{...later,author_step_refs:['setup']}]),null);
  const reader = {...global,id:'global-reader',identity:'reader'};
  const extra = {...first,keywords:{context:reader.id}};
  assert.deepEqual(requiredContext(undefined,sources,[session,reader,global],[first,extra,later]),[
    {atom_id:'setup',segment:null,identity:global.identity},{atom_id:'setup',segment:null,identity:reader.identity},
    {atom_id:'read',...required},
  ]);
  assert.equal(requiredContext(undefined,sources,[session,reader,global],[first,extra]),null);
});

test('an unsupported source identity is distinct from an absent identity and from an unselected plan', () => {
  const first={segment:null,identity:'product-title',depth:0,quote:'product-title'};
  const allowed={...session,segment:null};
  assert.equal(unmatchedClaim({execution_context:first},[allowed]),'/execution_context');
  assert.equal(unmatchedClaim({execution_context:first},[]),undefined);
  assert.equal(unmatchedClaim({execution_context:{...first,identity:undefined}},[allowed]),undefined);
  const selected={...first,identity:{from_plan:true}};
  assert.equal(unmatchedClaim({execution_context:selected},[allowed]),undefined);
  assert.equal(unmatchedClaim({execution_parts:[selected,{...selected,segment:{named:false}}]},[allowed]),'/execution_parts/1');
  assert.equal(unmatchedClaim({execution_parts:[selected,{...selected,segment:{named:false}}]},[allowed,session]),undefined);
  const detail = unmatchedClaimDetail({ execution_context: { segment: null, identity: 'config权限', depth: 0, quote: 'config权限下执行' } }, [allowed, session]);
  assert.deepEqual(detail, {
    pointer: '/execution_context',
    segment: null,
    identity: 'config权限',
    allowed: [
      { segment: null, identity: allowed.identity },
      { segment: session.segment, identity: session.identity },
    ],
  });
  const text = formatUnmatchedClaim(detail!);
  assert.match(text, /\/execution_context/);
  assert.match(text, /"config权限"/);
  assert.match(text, new RegExp(`identity="${allowed.identity}"`));
  assert.match(text, new RegExp(`segment="${session.segment}"`));
});

test('missing runtime evidence cannot direct a script rewrite or erase a prior observation', async ()=>{
  const {assemble,failed,deliveryEvidence}=await import('./delivery.ts');
  const evidence={checked:true,observed:'inconc',source:'src:'+'a'.repeat(64)};
  const row={item:'a',verdict:'inconc',reported_verdict:'pass',execution_contexts:evidence,evidence:{log:'src:'+'b'.repeat(64)}};
  assert.equal(failed(row,new Set()),false);
  assert.equal(failed({...row,verdict:'fail',execution_contexts:{...evidence,observed:'fail'}},new Set()),true);
  const run={run:'run_sample',job:'job',plan_run:'run_plan',sha256:'c'.repeat(64),items:['a'],rows:[row]};
  const result=assemble(['a'],[run]);
  assert.deepEqual(result.cases[0].history[0].execution_contexts,evidence);
  assert.deepEqual(deliveryEvidence(result,['a'],[]),{original:1,compiled:1,executed:1,confirmed:0,runner_passed:1,delivered:0});
});

test('a later passing volume cannot cause an earlier overlapping workbook to be delivered twice or edited',async()=>{
  const {assemble,deliveryEvidence}=await import('./delivery.ts');
  const original = ['first','second','third'];
  const volume=(run:string,items:string[])=>({run,items,plan_run:'run_plan',job:run,sha256:'a'.repeat(64),
    rows:items.map(item=>({item,verdict:'pass'}))});
  const previous=volume('previous',original.slice(0,2)), latest=volume('latest',original.slice(1));
  const result=assemble(original,[previous,latest],{combineDisjointPasses:true});
  assert.deepEqual(result.pass?.items,latest.items);
  assert.equal(result.passRuns,undefined);
  assert.equal(result.cases[0].status,'unsettled');
  assert.equal(deliveryEvidence(result,original,[latest]).delivered,2);
});

function twoSeatManagedFixture(extraContexts: Array<Record<string, unknown>> = []) {
  const { contractDoc, profileDoc } = documents();
  const peerObj = 'widget-peer';
  const peerGlobal = { id: 'peer-global', object: peerObj, method: session.method, segment: null, identity: 'admin' };
  const peerSeg = { id: 'peer-seg-b', object: peerObj, method: session.method, segment: 'area-b', identity: 'observer' };
  const extended = structuredClone(contractDoc);
  extended.objects.push({ name: peerObj, status: 'enabled' });
  extended.types.context.values.push(peerGlobal.id, peerSeg.id, ...extraContexts.map(c => String(c.id)));
  extended.effects.effect_1.allowed_literals.push('echo 192.0.2.130');
  const managedEntry = extended.entries.find(e => e.e === session.object && e.f === session.method)!;
  const configureEntry = extended.entries.find(e => e.e === session.object && e.f === 'configure')!;
  extended.entries.push(
    { ...structuredClone(managedEntry), e: peerObj },
    { ...structuredClone(configureEntry), e: peerObj },
  );
  const signed = signTypedRuntime(extended);
  const managedAllowed = profileDoc.allowed.find(a => a.object === session.object && a.method === session.method)!;
  const configureAllowed = profileDoc.allowed.find(a => a.object === session.object && a.method === 'configure')!;
  const profDoc = {
    ...structuredClone(profileDoc),
    device_count: 2,
    seats: [...profileDoc.seats, { object: peerObj, device: 'dut1', ordinal: 1 }],
    allowed: [
      ...profileDoc.allowed,
      { ...structuredClone(managedAllowed), object: peerObj },
      { ...structuredClone(configureAllowed), object: peerObj },
    ],
    execution_contexts: [...profileDoc.execution_contexts, peerGlobal, peerSeg, ...extraContexts],
  };
  const contract = contractOf(signed);
  const parsed = parseProfile(profDoc, contract, bedsOf());
  assert.ok(parsed.ok, JSON.stringify(parsed));
  return { contractDoc: signed, profileDoc: profDoc, contract, profile: parsed.profile, peerObj, peerGlobal, peerSeg };
}

test('a provisioned_in_task responder on seat-1 may use seat-1 global session while seat-0 runs in a segment session', () => {
  const { contractDoc, profileDoc, contract, profile, peerObj, peerGlobal } = twoSeatManagedFixture();
  const responderService = {
    name: 'tls-small', application: 'https', host: 'dut1', ip: '192.0.2.130', proto: 'tcp' as const, port: 443,
    provisioned_in_task: true,
  };
  const responderSetup = { object: peerObj, method: session.method, args: ['widget health interval 60'], keywords: { context: peerGlobal.id } };
  const dutStep = { object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: session.id } };
  const responderCleanup = { ...responderSetup, cleanup: true };

  // Authorized via executionRequirements referencing svc.name (criterion === name or startsWith name + '@').
  assert.deepEqual(
    executionContextGaps(profile, [responderSetup, dutStep, responderCleanup], required, {
      bedServices: [responderService],
      executionRequirements: [{ criterion: 'tls-small@1', after: 2 }],
    }),
    [],
  );

  // Authorized via a plan step referencing svc.ip or temporary_tls_endpoint target_addresses.
  const hostProbe = { object: 'widget-host', method: 'shell', args: ['echo 192.0.2.130'], keywords: {} };
  assert.deepEqual(
    executionContextGaps(profile, [responderSetup, dutStep, hostProbe], required, {
      bedServices: [responderService],
    }),
    [],
  );
  assert.deepEqual(
    executionContextGaps(profile, [responderSetup, dutStep, hostProbe], required, {
      bedServices: [{
        name: 'ephemeral-tls', application: 'https', host: 'dut1', ip: '192.0.2.131', proto: 'tcp', port: 443,
        temporary_tls_endpoint: true, target_addresses: ['192.0.2.130'],
      }],
    }),
    [],
  );

  // Responder steps alone never satisfy the required DUT execution invariant.
  const responderOnly = executionContextGaps(profile, [responderSetup, { ...dutStep, cleanup: true }], required, {
    bedServices: [responderService],
    executionRequirements: [{ criterion: 'tls-small@1', after: 1 }],
  });
  assert.deepEqual(responderOnly.map(g => g.verdict), ['inconc']);

  // An unmanaged method or unknown context on the responder seat is still rejected.
  const unmanagedResponder = { object: peerObj, method: 'configure', args: ['widget health interval 60'], keywords: {} };
  assert.ok(executionContextGaps(profile, [unmanagedResponder, dutStep], required, {
    bedServices: [responderService],
    executionRequirements: [{ criterion: 'tls-small@1', after: 2 }],
  }).some(g => g.verdict === 'fail'));
  assert.ok(executionContextGaps(profile, [{ ...responderSetup, keywords: { context: 'unknown-ctx' } }, dutStep], required, {
    bedServices: [responderService],
    executionRequirements: [{ criterion: 'tls-small@1', after: 2 }],
  }).some(g => g.verdict === 'fail'));

  // End-to-end wiring through typed-authority (checkCommandsKnown) and workbook (generateWorkbook + readWorkbook).
  const base = fixture();
  const slots = structuredClone(base.recipe.slots);
  slots.steps = [responderSetup, dutStep, hostProbe];
  slots.expects[0].after = 2;
  const manifestDoc = structuredClone(MANIFEST_DOC);
  manifestDoc.beds[0].services.push(responderService as any);
  const input = {
    subject: { ...base.input.subject, data: slots, bed_services: manifestDoc.beds[0].services, execution_context: required },
    objects: base.input.objects,
  };
  const docs = withSubjectDocsForManaged(input, contractDoc, profileDoc, manifestDoc);
  const known = checkCommandsKnown(docs);
  assert.deepEqual(known.map(r => r.verdict), ['pass'], JSON.stringify(known));
  const recipe = {
    ...base.recipe, contract, profile, slots,
    fields: { ...base.recipe.fields, execution_context: required, bed_services: manifestDoc.beds[0].services },
  };
  const bytes = generateWorkbook(recipe);
  const read = readWorkbook(coreModel(bytes), recipe);
  assert.ok(read.ok, JSON.stringify(read));
  assert.equal(read.execution_contexts?.[AUTOID]?.length, 2);
});

test('seat-1 as segment DUT or without an active provisioned_in_task responder strictly rejects global commands on seat-1', () => {
  const { profile, peerObj, peerGlobal, peerSeg } = twoSeatManagedFixture([
    { id: 'peer-seg-a', object: 'widget-peer', method: session.method, segment: required.segment, identity: required.identity },
  ]);
  const peerGlobalStep = { object: peerObj, method: session.method, args: ['widget health interval 60'], keywords: { context: peerGlobal.id } };
  const seat0SegStep = { object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: session.id } };
  const peerSegStep = { object: peerObj, method: session.method, args: ['widget health interval 60'], keywords: { context: peerSeg.id } };
  const responderService = {
    name: 'tls-small', application: 'https', host: 'dut1', ip: '192.0.2.130', proto: 'tcp', port: 443,
    provisioned_in_task: true,
  };

  // Case 1: seat-1 IS the segment DUT (required = area-b on seat-1) — global command on seat-1 MUST be rejected even if a responder service names dut1.
  const seat1AsDut = executionContextGaps(profile, [peerGlobalStep, peerSegStep], { segment: peerSeg.segment, identity: peerSeg.identity }, {
    bedServices: [responderService],
    executionRequirements: [{ criterion: 'tls-small@1', after: 2 }],
  });
  assert.ok(seat1AsDut.some(g => g.verdict === 'fail' && g.pointer === '/steps/0/keywords/context'), JSON.stringify(seat1AsDut));

  // Case 2: HA two-DUT case where BOTH seat-0 and seat-1 carry sessions matching required (dutDevices contains dut0 and dut1) — global on seat-1 MUST be rejected.
  const haTwoDut = executionContextGaps(profile, [peerGlobalStep, seat0SegStep], required, {
    bedServices: [responderService],
    executionRequirements: [{ criterion: 'tls-small@1', after: 2 }],
  });
  assert.ok(haTwoDut.some(g => g.verdict === 'fail' && g.pointer === '/steps/0/keywords/context'), JSON.stringify(haTwoDut));

  // Case 3: seat-0 is sole segment DUT, but NO provisioned_in_task service is declared or active on seat-1 — global on seat-1 MUST be rejected.
  const singleDut = twoSeatManagedFixture();
  const noService = executionContextGaps(singleDut.profile, [peerGlobalStep, seat0SegStep], required);
  assert.ok(noService.some(g => g.verdict === 'fail' && g.pointer === '/steps/0/keywords/context'), JSON.stringify(noService));
  const staticService = executionContextGaps(singleDut.profile, [peerGlobalStep, seat0SegStep], required, {
    bedServices: [{ name: 'tls-small', application: 'https', host: 'dut1', ip: '192.0.2.130', proto: 'tcp', port: 443 }],
    executionRequirements: [{ criterion: 'tls-small@1', after: 2 }],
  });
  assert.ok(staticService.some(g => g.verdict === 'fail' && g.pointer === '/steps/0/keywords/context'), JSON.stringify(staticService));
  const unreferencedService = executionContextGaps(singleDut.profile, [peerGlobalStep, seat0SegStep], required, {
    bedServices: [responderService],
  });
  assert.ok(unreferencedService.some(g => g.verdict === 'fail' && g.pointer === '/steps/0/keywords/context'), JSON.stringify(unreferencedService));
  // IP boundary check: 192.0.2.13 must NOT match 192.0.2.130.
  const prefixBoundary = executionContextGaps(singleDut.profile, [
    peerGlobalStep,
    seat0SegStep,
    { object: 'widget-host', method: 'shell', args: ['echo 192.0.2.130'], keywords: {} },
  ], required, {
    bedServices: [{ ...responderService, ip: '192.0.2.13' }],
  });
  assert.ok(prefixBoundary.some(g => g.verdict === 'fail' && g.pointer === '/steps/0/keywords/context'), JSON.stringify(prefixBoundary));
});

function withSubjectDocsForManaged(
  input: { subject: Record<string, any>; objects: Record<string, unknown> },
  contract: unknown,
  profile: unknown,
  manifest: unknown,
) {
  const objects = { ...input.objects };
  const subject = { ...input.subject };
  for (const [key, doc] of [['contract', contract], ['profile', profile], ['manifest', manifest]] as const) {
    const sha = digest(Buffer.from(JSON.stringify(doc)));
    objects[sha] = doc;
    subject[key] = `${key === 'manifest' ? 'inventory' : key}@${sha}`;
  }
  return { subject, objects };
}

test('parseProfile validates optional responder_services and activeResponderHostDevices accepts profile responder_services without modifying inventory.json', () => {
  const { contractDoc, profileDoc, contract, peerObj, peerGlobal } = twoSeatManagedFixture();
  const beds = bedsOf();

  // Valid responder_services declaration on profile (e.g. executor-updated profile.json).
  const withResponderDoc = {
    ...structuredClone(profileDoc),
    responder_services: [
      { name: 'tls-small', host: 'dut1', ip: '192.0.2.130', temporary_tls_endpoint: true },
      { name: 'ftps-small', host: 'dut1', target_addresses: ['192.0.2.131'] },
    ],
  };
  const okProfile = parseProfile(withResponderDoc, contract, beds);
  assert.ok(okProfile.ok, JSON.stringify(okProfile));
  assert.equal(okProfile.profile.responder_services?.length, 2);

  // Invalid responder_services shapes are rejected by parseProfile.
  for (const bad of [
    'not-an-array',
    [{ name: '', host: 'dut1' }],
    [{ name: 'tls-small', host: 'unknown-device' }],
    [{ name: 'tls-small', host: 'dut1', ip: 'not-an-ip' }],
    [{ name: 'tls-small', host: 'dut1', target_addresses: [''] }],
    [{ name: 'tls-small', host: 'dut1', temporary_tls_endpoint: 'yes' }],
    [{ name: 'tls-small', host: 'dut1', extra: 1 }],
  ]) {
    assert.equal(parseProfile({ ...profileDoc, responder_services: bad }, contract, beds).ok, false, JSON.stringify(bad));
  }

  const responderSetup = { object: peerObj, method: session.method, args: ['widget health interval 60'], keywords: { context: peerGlobal.id } };
  const dutStep = { object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: session.id } };
  const hostProbe = { object: 'widget-host', method: 'shell', args: ['echo 192.0.2.130'], keywords: {} };

  // Active via profile.responder_services ip (inventory bedServices untouched!).
  assert.deepEqual(
    executionContextGaps(okProfile.profile, [responderSetup, dutStep, hostProbe], required),
    [],
  );

  // Active via profile.responder_services inheriting ip by name from frozen inventory bedServices (without provisioned_in_task on inventory).
  const nameOnlyDoc = {
    ...structuredClone(profileDoc),
    responder_services: [{ name: 'tls-small', host: 'dut1' }],
  };
  const nameOnlyProfile = parseProfile(nameOnlyDoc, contract, beds);
  assert.ok(nameOnlyProfile.ok, JSON.stringify(nameOnlyProfile));
  const frozenStaticService = { name: 'tls-small', application: 'https', host: 'dut1', ip: '192.0.2.130', proto: 'tcp' as const, port: 443 };
  assert.deepEqual(
    executionContextGaps(nameOnlyProfile.profile, [responderSetup, dutStep, hostProbe], required, {
      bedServices: [frozenStaticService],
    }),
    [],
  );

  // Unreferenced profile.responder_services still rejects peer global step.
  assert.ok(
    executionContextGaps(okProfile.profile, [responderSetup, dutStep], required).some(g => g.verdict === 'fail' && g.pointer === '/steps/0/keywords/context'),
  );

  // Responder-only plan still fails required DUT execution invariant.
  assert.deepEqual(
    executionContextGaps(okProfile.profile, [responderSetup, hostProbe, { ...dutStep, cleanup: true }], required).map(g => g.verdict),
    ['inconc'],
  );

  // End-to-end through checkCommandsKnown + generateWorkbook + readWorkbook with untouched MANIFEST_DOC.
  const base = fixture();
  const slots = structuredClone(base.recipe.slots);
  slots.steps = [responderSetup, dutStep, hostProbe];
  slots.expects[0].after = 2;
  const input = {
    subject: { ...base.input.subject, data: slots, bed_services: MANIFEST_DOC.beds[0].services, execution_context: required },
    objects: base.input.objects,
  };
  const docs = withSubjectDocsForManaged(input, contractDoc, withResponderDoc, MANIFEST_DOC);
  assert.deepEqual(checkCommandsKnown(docs).map(r => r.verdict), ['pass'], JSON.stringify(checkCommandsKnown(docs)));
  const recipe = {
    ...base.recipe, contract, profile: okProfile.profile, slots,
    fields: { ...base.recipe.fields, execution_context: required, bed_services: MANIFEST_DOC.beds[0].services },
  };
  const read = readWorkbook(coreModel(generateWorkbook(recipe)), recipe);
  assert.ok(read.ok, JSON.stringify(read));
});

test('authoringBrief and compile-brief disclose non-DUT task-provisioned responder seats and omit DUT-hosted services', () => {
  const { profileDoc, contract, peerObj } = twoSeatManagedFixture();
  const withResponders = parseProfile({
    ...structuredClone(profileDoc),
    responder_services: [
      { name: 'ftps-small', host: 'dut1', ip: '192.0.2.130', temporary_tls_endpoint: true },
      { name: 'dut-local', host: 'dut0', ip: '192.0.2.10' },
    ],
  }, contract, bedsOf());
  assert.ok(withResponders.ok, JSON.stringify(withResponders));

  const root = 'a'.repeat(64);
  const knowledge: BriefKnowledge = { root, nodes: new Map(), lines: new Map() };
  const item = {
    id: 'item-responder',
    fields: {
      autoid: AUTOID,
      title: '应答端分离用例',
      path: ['文档', '应答端分离用例'],
      execution_context: required,
      recomposition: {
        receipt: 'rec:synthetic',
        record: {
          test_case_identifier: { id: AUTOID },
          traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: '在应答端配置服务', quote_ref: `src:${root}/kityminder@1/n/1` }] },
          test_inputs: { actions: [] },
          expected_results: { slots: [] },
          preconditions: [],
          open_issues: [],
        },
      },
      expected_nodes: [{ reference: `src:${root}/kityminder@1/n/2`, text: 'ok' }],
    },
  };

  const text = authoringBrief(
    item, '01', knowledge, null, null, null,
    withResponders.profile.execution_contexts, undefined, undefined,
    { responderServices: withResponders.profile.responder_services, seats: withResponders.profile.seats },
  )?.text ?? '';
  assert.match(text, /ftps-small/);
  assert.match(text, new RegExp(peerObj));
  assert.match(text, /dut1/);
  assert.doesNotMatch(text, /dut-local/);

  const brief = buildCompileBrief({
    item, index: '01', round: 1, attemptLimit: 3, targetPlanPath: 'plans/case.json',
    knowledge, policy: null,
    sessions: withResponders.profile.execution_contexts,
    responderServices: withResponders.profile.responder_services,
    seats: withResponders.profile.seats,
  });
  assert.ok(brief);
  assert.equal(brief.materials.bed_facts.responder_services?.length, 1);
  assert.equal(brief.materials.bed_facts.responder_services?.[0]?.name, 'ftps-small');
  assert.deepEqual(brief.materials.bed_facts.responder_services?.[0]?.seat_objects, [peerObj]);
  const md = renderCompileBriefMd(brief);
  assert.match(md, /ftps-small/);
  assert.match(md, new RegExp(peerObj));
});

test('in a case whose one scope is a partition, what the product runs in the global session alone may stand there on the same device, whether it reads, configures or undoes: it is no call in the partition, and any other command is refused there', () => {
  const { contractDoc, profileDoc } = documents();
  const globalSess = { id: 'seat-global', object: session.object, method: session.method, segment: null, identity: 'admin' };
  const extended = structuredClone(contractDoc) as Record<string, any>;
  extended.types.context.values.push(globalSess.id);
  delete extended.effects.effect_0.commands;
  extended.effects.effect_0.command_scope = ['/commands/widget', '/commands/no/widget', '/commands/show'];
  const signed = signTypedRuntime(extended);
  const profDoc = { ...structuredClone(profileDoc), execution_contexts: [...profileDoc.execution_contexts, globalSess] };
  const contract = contractOf(signed);
  const parsed = parseProfile(profDoc, contract, bedsOf());
  assert.ok(parsed.ok, JSON.stringify(parsed));

  const readOnlyGlobalStep = { object: session.object, method: session.method, args: ['show widget global-info'], keywords: { context: globalSess.id } };
  const mutatingGlobalStep = { object: session.object, method: session.method, args: ['widget global-setup enable'], keywords: { context: globalSess.id } };
  const segStep = { object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: session.id } };
  const mutatingGlobalCleanup = { object: session.object, method: session.method, args: ['no widget global-setup enable'], keywords: { context: globalSess.id }, cleanup: true };
  const unmanagedGlobal = { object: session.object, method: 'configure', args: ['show widget global-info'], keywords: {} };

  // Direct executionContextGaps: allowed when step index is in globalOnlyStepIndexes AND a non-cleanup segment step exists.
  assert.deepEqual(
    executionContextGaps(parsed.profile, [readOnlyGlobalStep, segStep], required, {
      globalOnlyStepIndexes: new Set([0]),
    }),
    [],
  );

  // Without globalOnlyStepIndexes, same-DUT global step is strictly rejected.
  assert.ok(
    executionContextGaps(parsed.profile, [readOnlyGlobalStep, segStep], required).some(g => g.verdict === 'fail' && g.pointer === '/steps/0/keywords/context'),
  );

  // Global-only steps alone NEVER satisfy dutExecution (must still execute at least one non-cleanup segment step).
  assert.deepEqual(
    executionContextGaps(parsed.profile, [readOnlyGlobalStep, { ...segStep, cleanup: true }], required, {
      globalOnlyStepIndexes: new Set([0]),
    }).map(g => g.verdict),
    ['inconc'],
  );
  // Nor does one that configures, also where it names the action of the author. What undoes it stands in the same session (matrix row 616).
  assert.deepEqual(executionContextGaps(parsed.profile, [mutatingGlobalStep, segStep, mutatingGlobalCleanup], required, { globalOnlyChangeIndexes: new Set([0, 2]) }), []);
  assert.deepEqual(
    executionContextGaps(parsed.profile, [{ ...mutatingGlobalStep, author_step_refs: ['a1'] }, { ...segStep, cleanup: true }], required, { globalOnlyChangeIndexes: new Set([0]) }).map(g => g.verdict),
    ['inconc'],
  );

  // Unmanaged method on same DUT is NOT exempted even if index is in globalOnlyStepIndexes.
  assert.ok(
    executionContextGaps(parsed.profile, [unmanagedGlobal, segStep], required, {
      globalOnlyStepIndexes: new Set([0]),
    }).some(g => g.verdict === 'fail' && g.pointer === '/steps/0/method'),
  );

  // End-to-end wiring via checkCommandsKnown -> checkContractShape -> generateWorkbook -> readWorkbook!
  const base = fixture();
  const catalog = structuredClone(base.input.subject.command_catalog) as Record<string, any>;
  catalog.policy = {
    ...catalog.policy,
    read_only: ['/commands/widget/health', '/commands/show'],
    global_only_prefixes: ['/commands/show/widget/global-info', '/commands/widget/global-setup', '/commands/no/widget/global-setup'],
    inverse_rules: [
      { source_prefix: '/commands/widget/global-setup', inverse_prefix: '/commands/no/widget/global-setup', leading_parameters: 1 },
      { source_prefix: '/commands/no/widget/global-setup', inverse_prefix: '/commands/widget/global-setup', leading_parameters: 1 },
    ],
  };
  catalog.entries = [
    ...catalog.entries,
    {
      words: ['show', 'widget', 'global-info'],
      reference: `tree:${catalog.root}/commands/show/widget/global-info`,
      signatures: [{ id: 'sgi1', reference: `src:${catalog.root}/xml@1/x/sgi/arguments`, params: [] }],
    },
    {
      words: ['widget', 'global-setup'],
      reference: `tree:${catalog.root}/commands/widget/global-setup`,
      signatures: [{ id: 'gs1', reference: `src:${catalog.root}/xml@1/x/gs/arguments`, params: [{ name: 'mode', type: 'enum', values: ['enable'], native_type: { name: 'KW', declaration: `src:${catalog.root}/xml@1/x/gs/m`, grammar: 'synthetic-tree@1' } }] }],
    },
    {
      words: ['no', 'widget', 'global-setup'],
      reference: `tree:${catalog.root}/commands/no/widget/global-setup`,
      signatures: [{ id: 'ngs1', reference: `src:${catalog.root}/xml@1/x/ngs/arguments`, params: [{ name: 'mode', type: 'enum', values: ['enable'], native_type: { name: 'KW', declaration: `src:${catalog.root}/xml@1/x/ngs/m`, grammar: 'synthetic-tree@1' } }] }],
    },
  ];

  // Read-only global_only command on same-DUT global session passes end-to-end.
  const slots = structuredClone(base.recipe.slots);
  slots.steps = [readOnlyGlobalStep, segStep];
  slots.expects[0].after = 1;
  const input = {
    subject: { ...base.input.subject, data: slots, command_catalog: catalog, command_identities: undefined, execution_context: required },
    objects: base.input.objects,
  };
  const docs = withSubjectDocsForManaged(input, signed, profDoc, MANIFEST_DOC);
  assert.deepEqual(checkContractShape(docs).map(o => o.verdict), ['pass'], JSON.stringify(checkContractShape(docs)));
  assert.deepEqual(checkCommandsKnown(docs).map(o => o.verdict), ['pass'], JSON.stringify(checkCommandsKnown(docs)));
  const recipe = {
    ...base.recipe, contract, profile: parsed.profile, slots,
    fields: { ...base.recipe.fields, execution_context: required, command_catalog: catalog, command_identities: undefined },
  };
  const read = readWorkbook(coreModel(generateWorkbook(recipe)), recipe);
  assert.ok(read.ok, JSON.stringify(read));

  // A command that the product runs in the global session alone configures there, and is undone there. Until 3.44.1 it was refused in both sessions, and no plan of a case that needs one could pass.
  const mutatingSlots = structuredClone(slots);
  mutatingSlots.steps = [mutatingGlobalStep, segStep, mutatingGlobalCleanup];
  mutatingSlots.expects[0].after = 1;
  const mutatingDocs = withSubjectDocsForManaged({ subject: { ...input.subject, data: mutatingSlots }, objects: base.input.objects }, signed, profDoc, MANIFEST_DOC);
  assert.deepEqual([...checkContractShape(mutatingDocs), ...checkCommandsKnown(mutatingDocs)].map(o => o.verdict), ['pass', 'pass'], JSON.stringify(checkContractShape(mutatingDocs)));
  const mutatingRecipe = { ...recipe, slots: mutatingSlots }, mutatingRead = readWorkbook(coreModel(generateWorkbook(mutatingRecipe)), mutatingRecipe);
  assert.ok(mutatingRead.ok, JSON.stringify(mutatingRead));
  const inside = structuredClone(mutatingSlots);
  inside.steps = [mutatingGlobalStep, mutatingGlobalCleanup].map(step => ({ ...step, keywords: { context: session.id } }));
  assert.ok(checkCommandsKnown(withSubjectDocsForManaged({ subject: { ...input.subject, data: inside }, objects: base.input.objects }, signed, profDoc, MANIFEST_DOC)).some(o => o.verdict === 'fail'), 'the partition does not take it');

  // Read-only global_only command inside a segment session MUST still fail globalOnlyRefusal.
  const segGlobalQuerySlots = structuredClone(slots);
  segGlobalQuerySlots.steps = [{ object: session.object, method: session.method, args: ['show widget global-info'], keywords: { context: session.id } }, segStep];
  const segGlobalQueryDocs = withSubjectDocsForManaged({ subject: { ...input.subject, data: segGlobalQuerySlots }, objects: base.input.objects }, signed, profDoc, MANIFEST_DOC);
  assert.ok(checkCommandsKnown(segGlobalQueryDocs).some(o => o.verdict === 'fail'), JSON.stringify(checkCommandsKnown(segGlobalQueryDocs)));

  // Non-global_only command on the same global session MUST still fail end-to-end.
  const badSlots = structuredClone(slots);
  badSlots.steps = [{ object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: globalSess.id } }, segStep];
  const badDocs = withSubjectDocsForManaged({ subject: { ...input.subject, data: badSlots }, objects: base.input.objects }, signed, profDoc, MANIFEST_DOC);
  assert.ok(checkContractShape(badDocs).some(o => o.verdict === 'fail'), JSON.stringify(checkContractShape(badDocs)));
});

test('the global session of another device takes no command of a case in a partition, nor one that the product runs in the global session alone', () => {
  const { profile, peerObj, peerGlobal } = twoSeatManagedFixture();
  const foreign = { object: peerObj, method: session.method, args: ['widget global-setup enable'], keywords: { context: peerGlobal.id } }, segStep = { object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: session.id } };
  assert.deepEqual(executionContextGaps(profile, [foreign, segStep], required, { globalOnlyChangeIndexes: new Set([0]) }).map(g => [g.verdict, g.pointer]), [['fail', '/steps/0/keywords/context']]);
});

test('where every part of a case lies in one partition, what the product runs in the global session alone may stand there, whether the record has the parts or the program made them of one execution context; not where two partitions are named', () => {
  const second = { id: 'seat-a-2', object: session.object, method: session.method, segment: session.segment, identity: 'operator' };
  const { profile } = twoSeatManagedFixture([second, { id: 'dut0-global', object: session.object, method: session.method, segment: null, identity: 'admin' }]);
  const call = (context: string, line: string, atom?: string) => ({ object: session.object, method: session.method, args: [line], keywords: { context }, ...(atom === undefined ? { cleanup: true } : { author_step_refs: [atom] }) });
  const setup = call('dut0-global', 'widget global-setup enable', 'a1'), undo = call('dut0-global', 'no widget global-setup enable'), first = call(session.id, 'widget health interval 60', 'a1'), then = call(second.id, 'widget health interval 60', 'a2');
  const named = { segment: { named: false }, identity: { from_plan: true }, depth: 2, quote: '分区内测试' }, one = { record: { execution_context: named } }, recorded = { record: { execution_parts: ['a1', 'a2'].map(atom_id => ({ atom_id, ...named })) } };
  type Steps = Array<ReturnType<typeof call>>;
  const changes = (steps: Steps) => ({ globalOnlyChangeIndexes: new Set(steps.flatMap((step, n) => (step.args[0]!.includes('global-setup') ? [n] : []))) });
  const parts = [{ atom_id: 'a1', segment: session.segment, identity: session.identity }, { atom_id: 'a2', segment: second.segment, identity: second.identity }], steps = [setup, first, then, undo];
  for (const record of [one, recorded]) {
    const scope = requiredContext(undefined, record, profile.execution_contexts, steps);
    assert.deepEqual(scope, parts);
    assert.deepEqual(executionContextGaps(profile, steps, scope, changes(steps)), []);
    assert.deepEqual(executionContextGaps(profile, steps, scope).map(g => [g.verdict, g.pointer]), [['fail', '/steps/0']], 'any other command is refused there');
  }
  // It carries out no part, also where it names the action of one.
  assert.deepEqual(executionContextGaps(profile, [setup, then, undo], parts, changes([setup, then, undo])).map(g => g.verdict), ['inconc']);
  const elsewhere = [setup, first, call(other.id, 'widget health interval 60', 'a2'), undo], two = requiredContext(undefined, recorded, profile.execution_contexts, elsewhere);
  assert.deepEqual(two, [parts[0], { atom_id: 'a2', segment: other.segment, identity: other.identity }]);
  assert.deepEqual(executionContextGaps(profile, elsewhere, two, changes(elsewhere)).map(g => [g.verdict, g.pointer]), [['fail', '/steps/0']]);
});

test('multi-part execution_parts with segment: null and unnamed segment on the same atom_id resolves and verifies cleanly', () => {
  const { contract, profile, peerObj, peerGlobal } = twoSeatManagedFixture([
    { id: 'dut0-global', object: session.object, method: session.method, segment: null, identity: 'admin' },
  ]);
  const recomposition = {
    record: {
      execution_parts: [
        { atom_id: 'a1', segment: null, identity: 'admin', depth: 1, quote: '全局准备' },
        { atom_id: 'a1', segment: { named: false }, identity: { from_plan: true }, depth: 2, quote: '分区内验证' },
      ],
    },
  };
  const globalStep = { object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: 'dut0-global' }, author_step_refs: ['a1'] };
  const segStep = { object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: session.id }, author_step_refs: ['a1'] };
  const peerStep = { object: peerObj, method: session.method, args: ['widget health interval 60'], keywords: { context: peerGlobal.id } };
  const responderService = {
    name: 'tls-small', application: 'https', host: 'dut1', ip: '192.0.2.130', proto: 'tcp' as const, port: 443,
    provisioned_in_task: true,
  };

  const scope = requiredContext(undefined, recomposition, profile.execution_contexts, [globalStep, segStep]);
  assert.deepEqual(scope, [
    { atom_id: 'a1', segment: null, identity: 'admin' },
    { atom_id: 'a1', segment: required.segment, identity: required.identity },
  ]);

  // Both parts satisfied on DUT, plus optional active non-DUT responder seat allowed without counting toward part coverage.
  assert.deepEqual(
    executionContextGaps(profile, [peerStep, globalStep, segStep], scope, {
      bedServices: [responderService],
      executionRequirements: [{ criterion: 'tls-small@1', after: 2 }],
    }),
    [],
  );

  // Missing one of the two parts returns inconc.
  assert.deepEqual(
    executionContextGaps(profile, [globalStep], scope).map(g => g.verdict),
    ['inconc'],
  );
  // Responder seat alone cannot satisfy either part.
  assert.deepEqual(
    executionContextGaps(profile, [peerStep, globalStep], scope, {
      bedServices: [responderService],
      executionRequirements: [{ criterion: 'tls-small@1', after: 2 }],
    }).map(g => g.verdict),
    ['inconc'],
  );
  assert.ok(contract);
});

test('Fix A: plannedContexts ignores active responder host devices when non-responder DUT steps match claim', () => {
  const { contractDoc, profileDoc, contract, peerObj, peerGlobal } = twoSeatManagedFixture([
    { id: 'dut0-enable', object: session.object, method: session.method, segment: null, identity: 'enable' },
    { id: 'dut0-config', object: session.object, method: session.method, segment: null, identity: 'admin' },
  ]);
  const withResponderDoc = {
    ...structuredClone(profileDoc),
    responder_services: [{ name: 'ftps-small', host: 'dut1', ip: '192.0.2.130', temporary_tls_endpoint: true }],
  };
  const parsed = parseProfile(withResponderDoc, contract, bedsOf());
  assert.ok(parsed.ok, JSON.stringify(parsed));

  const recomposition = {
    receipt: 'rec:synthetic-fix-a',
    record: {
      test_case_identifier: { id: AUTOID },
      execution_context: { segment: null, identity: { from_plan: true }, depth: 2, quote: '全局下测试支持的协议' },
      expected_results: { slots: [] },
      test_inputs: { actions: [] },
    },
  };
  const responderStep = { object: peerObj, method: session.method, args: ['widget health interval 60'], keywords: { context: peerGlobal.id } };
  const dutEnableStep = { object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: 'dut0-enable' } };
  const dutConfigStep = { object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: 'dut0-config' } };
  const hostProbe = { object: 'widget-host', method: 'shell', args: ['echo 192.0.2.130'], keywords: {} };

  // With responder exclusion active via profile.responder_services, APV_1 (dut1, admin) does NOT pollute DUT (dut0, enable).
  const resolved = requiredContext(undefined, recomposition, parsed.profile.execution_contexts, [responderStep, dutEnableStep, hostProbe], {
    profile: parsed.profile,
    bedServices: MANIFEST_DOC.beds[0].services,
  });
  assert.deepEqual(resolved, { segment: null, identity: 'enable' });
  assert.deepEqual(
    executionContextGaps(parsed.profile, [responderStep, dutEnableStep, hostProbe], resolved, {
      bedServices: MANIFEST_DOC.beds[0].services,
    }),
    [],
  );

  // If DUT itself mixes two identities (dut0-config + dut0-enable), single-context requiredContext STILL returns null.
  assert.equal(
    requiredContext(undefined, recomposition, parsed.profile.execution_contexts, [responderStep, dutConfigStep, dutEnableStep, hostProbe], {
      profile: parsed.profile,
      bedServices: MANIFEST_DOC.beds[0].services,
    }),
    null,
  );

  // End-to-end through checkContractShape, checkCommandsKnown, generateWorkbook, readWorkbook without manual execution_context!
  const base = fixture();
  const slots = structuredClone(base.recipe.slots);
  slots.steps = [responderStep, dutEnableStep, hostProbe];
  slots.expects[0].after = 2;
  slots.recomposition = { receipt: recomposition.receipt, case_id: AUTOID, slots: [], rebindings: [] };
  const input = {
    subject: {
      ...base.input.subject,
      data: slots,
      bed_services: MANIFEST_DOC.beds[0].services,
      execution_context: undefined,
      recomposition,
    },
    objects: base.input.objects,
  };
  const docs = withSubjectDocsForManaged(input, contractDoc, withResponderDoc, MANIFEST_DOC);
  assert.deepEqual(checkContractShape(docs).map(r => r.verdict), ['pass'], JSON.stringify(checkContractShape(docs)));
  const known = checkCommandsKnown(docs);
  assert.deepEqual(known.map(r => r.verdict), ['pass'], JSON.stringify(known));
  assert.deepEqual(known[0]?.data?.execution_context, { segment: null, identity: 'enable' });
  const recipe = {
    ...base.recipe, contract, profile: parsed.profile, slots,
    fields: { ...base.recipe.fields, execution_context: { segment: null, identity: 'enable' }, bed_services: MANIFEST_DOC.beds[0].services },
  };
  const read = readWorkbook(coreModel(generateWorkbook(recipe)), recipe);
  assert.ok(read.ok, JSON.stringify(read));
});

test('execution_parts same-DUT global config + segment part with optional read-only global query passes end-to-end', () => {
  const { contractDoc, profileDoc } = twoSeatManagedFixture([
    { id: 'dut0-global', object: session.object, method: session.method, segment: null, identity: 'admin' },
    { id: 'dut0-eng', object: session.object, method: session.method, segment: null, identity: 'eng' },
  ]);
  const extended = structuredClone(contractDoc) as Record<string, any>;
  delete extended.effects.effect_0.commands;
  extended.effects.effect_0.command_scope = ['/commands/widget', '/commands/no/widget', '/commands/show'];
  const signed = signTypedRuntime(extended);
  const signedContract = contractOf(signed);
  const parsed = parseProfile(profileDoc, signedContract, bedsOf());
  assert.ok(parsed.ok, JSON.stringify(parsed));

  const recomposition = {
    receipt: 'rec:synthetic-same-dut-parts',
    record: {
      test_case_identifier: { id: AUTOID },
      execution_parts: [
        { atom_id: 'a1', segment: null, identity: { from_plan: true }, depth: 0, quote: '全局配置' },
        { atom_id: 'a2', segment: { named: false }, identity: { from_plan: true }, depth: 2, quote: '分区内测试' },
      ],
      expected_results: { slots: [] },
      test_inputs: { actions: [] },
    },
  };
  const globalSetupStep = { object: session.object, method: session.method, args: ['widget global-setup enable'], keywords: { context: 'dut0-global' }, author_step_refs: ['a1'] };
  const dutSegStep = { object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: session.id }, author_step_refs: ['a2'] };
  const readOnlyGlobalStep = { object: session.object, method: session.method, args: ['show widget global-info'], keywords: { context: 'dut0-eng' } };
  const globalCleanupStep = { object: session.object, method: session.method, args: ['no widget global-setup enable'], keywords: { context: 'dut0-global' }, cleanup: true };

  const scope = requiredContext(undefined, recomposition, parsed.profile.execution_contexts, [globalSetupStep, dutSegStep, readOnlyGlobalStep, globalCleanupStep], {
    profile: parsed.profile,
    bedServices: MANIFEST_DOC.beds[0].services,
  });
  assert.deepEqual(scope, [
    { atom_id: 'a1', segment: null, identity: 'admin' },
    { atom_id: 'a2', segment: required.segment, identity: required.identity },
  ]);
  assert.deepEqual(
    executionContextGaps(parsed.profile, [globalSetupStep, dutSegStep, readOnlyGlobalStep, globalCleanupStep], scope, {
      bedServices: MANIFEST_DOC.beds[0].services,
      globalOnlyStepIndexes: new Set([2]),
    }),
    [],
  );

  const base = fixture();
  const catalog = structuredClone(base.input.subject.command_catalog) as Record<string, any>;
  catalog.policy = {
    ...catalog.policy,
    read_only: ['/commands/widget/health', '/commands/show'],
    global_only_prefixes: ['/commands/show/widget/global-info', '/commands/widget/global-setup', '/commands/no/widget/global-setup'],
    inverse_rules: [
      { source_prefix: '/commands/widget/global-setup', inverse_prefix: '/commands/no/widget/global-setup', leading_parameters: 1 },
      { source_prefix: '/commands/no/widget/global-setup', inverse_prefix: '/commands/widget/global-setup', leading_parameters: 1 },
    ],
  };
  catalog.entries = [
    ...catalog.entries,
    {
      words: ['show', 'widget', 'global-info'],
      reference: `tree:${catalog.root}/commands/show/widget/global-info`,
      signatures: [{ id: 'sgi1', reference: `src:${catalog.root}/xml@1/x/sgi/arguments`, params: [] }],
    },
    {
      words: ['widget', 'global-setup'],
      reference: `tree:${catalog.root}/commands/widget/global-setup`,
      signatures: [{ id: 'gs1', reference: `src:${catalog.root}/xml@1/x/gs/arguments`, params: [{ name: 'mode', type: 'enum', values: ['enable'], native_type: { name: 'KW', declaration: `src:${catalog.root}/xml@1/x/gs/m`, grammar: 'synthetic-tree@1' } }] }],
    },
    {
      words: ['no', 'widget', 'global-setup'],
      reference: `tree:${catalog.root}/commands/no/widget/global-setup`,
      signatures: [{ id: 'ngs1', reference: `src:${catalog.root}/xml@1/x/ngs/arguments`, params: [{ name: 'mode', type: 'enum', values: ['enable'], native_type: { name: 'KW', declaration: `src:${catalog.root}/xml@1/x/ngs/m`, grammar: 'synthetic-tree@1' } }] }],
    },
  ];
  const slots = structuredClone(base.recipe.slots);
  slots.steps = [globalSetupStep, dutSegStep, readOnlyGlobalStep, globalCleanupStep];
  slots.expects[0].after = 2;
  slots.recomposition = { receipt: recomposition.receipt, case_id: AUTOID, slots: [], rebindings: [] };
  const input = {
    subject: {
      ...base.input.subject,
      data: slots,
      command_catalog: catalog,
      command_identities: undefined,
      bed_services: MANIFEST_DOC.beds[0].services,
      execution_context: undefined,
      recomposition,
    },
    objects: base.input.objects,
  };
  const docs = withSubjectDocsForManaged(input, signed, profileDoc, MANIFEST_DOC);
  assert.deepEqual(checkContractShape(docs).map(o => o.verdict), ['pass'], JSON.stringify(checkContractShape(docs)));
  assert.deepEqual(checkCommandsKnown(docs).map(o => o.verdict), ['pass'], JSON.stringify(checkCommandsKnown(docs)));
  const recipe = {
    ...base.recipe, contract: signedContract, profile: parsed.profile, slots,
    fields: { ...base.recipe.fields, execution_context: scope, command_catalog: catalog, command_identities: undefined, bed_services: MANIFEST_DOC.beds[0].services },
  };
  const read = readWorkbook(coreModel(generateWorkbook(recipe)), recipe);
  assert.ok(read.ok, JSON.stringify(read));
});

test('execution_parts responder global part + DUT segment part allows read-only same-DUT global query and refuses mutating setup or cross-seat part piggybacking', () => {
  const { contractDoc, profileDoc, peerObj, peerGlobal } = twoSeatManagedFixture([
    { id: 'dut0-global', object: session.object, method: session.method, segment: null, identity: 'admin' },
    { id: 'dut0-eng', object: session.object, method: session.method, segment: null, identity: 'eng' },
  ]);
  const extended = structuredClone(contractDoc) as Record<string, any>;
  delete extended.effects.effect_0.commands;
  extended.effects.effect_0.command_scope = ['/commands/widget', '/commands/no/widget', '/commands/show'];
  const signed = signTypedRuntime(extended);
  const withResponderDoc = {
    ...structuredClone(profileDoc),
    responder_services: [{ name: 'https-small', host: 'dut1', ip: '192.0.2.130', temporary_tls_endpoint: true }],
  };
  const signedContract = contractOf(signed);
  const parsed = parseProfile(withResponderDoc, signedContract, bedsOf());
  assert.ok(parsed.ok, JSON.stringify(parsed));

  const recomposition = {
    receipt: 'rec:synthetic-fix-b',
    record: {
      test_case_identifier: { id: AUTOID },
      execution_parts: [
        { atom_id: 'a2', segment: null, identity: { from_plan: true }, depth: 0, quote: '全局配置' },
        { atom_id: 'a3', segment: { named: false }, identity: { from_plan: true }, depth: 2, quote: '分区内测试' },
      ],
      expected_results: { slots: [] },
      test_inputs: { actions: [] },
    },
  };
  const readOnlyGlobalStep = { object: session.object, method: session.method, args: ['show widget global-info'], keywords: { context: 'dut0-eng' }, author_step_refs: ['a3'] };
  const responderPartStep = { object: peerObj, method: session.method, args: ['widget health interval 60'], keywords: { context: peerGlobal.id }, author_step_refs: ['a2'] };
  const dutSegStep = { object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: session.id }, author_step_refs: ['a3'] };
  const hostProbe = { object: 'widget-host', method: 'shell', args: ['echo 192.0.2.130'], keywords: {} };
  const unboundMutatingStep = { object: session.object, method: session.method, args: ['widget global-setup enable'], keywords: { context: 'dut0-global' }, author_step_refs: ['a3'] };
  const piggybackMutatingStep = { object: session.object, method: session.method, args: ['widget global-setup enable'], keywords: { context: 'dut0-global' }, author_step_refs: ['a2'] };
  const globalCleanupStep = { object: session.object, method: session.method, args: ['no widget global-setup enable'], keywords: { context: 'dut0-global' }, cleanup: true };

  // Fix A fallback preserves part a2 when a2 runs exclusively on responder dut1.
  const scope = requiredContext(undefined, recomposition, parsed.profile.execution_contexts, [readOnlyGlobalStep, responderPartStep, dutSegStep, hostProbe], {
    profile: parsed.profile,
    bedServices: MANIFEST_DOC.beds[0].services,
  });
  assert.deepEqual(scope, [
    { atom_id: 'a2', segment: null, identity: 'admin' },
    { atom_id: 'a3', segment: required.segment, identity: required.identity },
  ]);

  // Clean responder-global + DUT-segment plan passes with 0 gaps.
  assert.deepEqual(
    executionContextGaps(parsed.profile, [responderPartStep, dutSegStep, hostProbe], scope, {
      bedServices: MANIFEST_DOC.beds[0].services,
    }),
    [],
  );

  // Read-only global_only query on same DUT is allowed when step index 0 is in globalOnlyStepIndexes.
  assert.deepEqual(
    executionContextGaps(parsed.profile, [readOnlyGlobalStep, responderPartStep, dutSegStep, hostProbe], scope, {
      bedServices: MANIFEST_DOC.beds[0].services,
      globalOnlyStepIndexes: new Set([0]),
    }),
    [],
  );

  // Without globalOnlyStepIndexes, unbound step on DUT global session fails.
  assert.ok(
    executionContextGaps(parsed.profile, [readOnlyGlobalStep, responderPartStep, dutSegStep, hostProbe], scope, {
      bedServices: MANIFEST_DOC.beds[0].services,
    }).some(g => g.verdict === 'fail' && g.pointer === '/steps/0'),
  );

  // Read-only global_only step NEVER satisfies coverage of part a2 on its own.
  assert.deepEqual(
    executionContextGaps(parsed.profile, [readOnlyGlobalStep, dutSegStep, hostProbe], scope, {
      bedServices: MANIFEST_DOC.beds[0].services,
      globalOnlyStepIndexes: new Set([0]),
    }).map(g => g.verdict),
    ['inconc'],
  );

  // Piggybacking a DUT global step onto responder part a2 MUST be refused in either step order.
  const withoutMessage = (gaps: Array<{ message?: string; english?: string }>) => gaps.map(({ message: _message, english: _english, ...rest }) => rest);
  assert.deepEqual(
    withoutMessage(executionContextGaps(parsed.profile, [piggybackMutatingStep, responderPartStep, dutSegStep, hostProbe], scope, {
      bedServices: MANIFEST_DOC.beds[0].services,
    })),
    [{ document: 'profile', pointer: '/steps/1', verdict: 'fail' }],
  );
  assert.deepEqual(
    withoutMessage(executionContextGaps(parsed.profile, [responderPartStep, piggybackMutatingStep, dutSegStep, hostProbe], scope, {
      bedServices: MANIFEST_DOC.beds[0].services,
    })),
    [{ document: 'profile', pointer: '/steps/1', verdict: 'fail' }],
  );

  // End-to-end wiring via checkContractShape, checkCommandsKnown, generateWorkbook, readWorkbook!
  const base = fixture();
  const catalog = structuredClone(base.input.subject.command_catalog) as Record<string, any>;
  catalog.policy = {
    ...catalog.policy,
    read_only: ['/commands/widget/health', '/commands/show'],
    global_only_prefixes: ['/commands/show/widget/global-info', '/commands/widget/global-setup', '/commands/no/widget/global-setup'],
    inverse_rules: [
      { source_prefix: '/commands/widget/global-setup', inverse_prefix: '/commands/no/widget/global-setup', leading_parameters: 1 },
      { source_prefix: '/commands/no/widget/global-setup', inverse_prefix: '/commands/widget/global-setup', leading_parameters: 1 },
    ],
  };
  catalog.entries = [
    ...catalog.entries,
    {
      words: ['show', 'widget', 'global-info'],
      reference: `tree:${catalog.root}/commands/show/widget/global-info`,
      signatures: [{ id: 'sgi1', reference: `src:${catalog.root}/xml@1/x/sgi/arguments`, params: [] }],
    },
    {
      words: ['widget', 'global-setup'],
      reference: `tree:${catalog.root}/commands/widget/global-setup`,
      signatures: [{ id: 'gs1', reference: `src:${catalog.root}/xml@1/x/gs/arguments`, params: [{ name: 'mode', type: 'enum', values: ['enable'], native_type: { name: 'KW', declaration: `src:${catalog.root}/xml@1/x/gs/m`, grammar: 'synthetic-tree@1' } }] }],
    },
    {
      words: ['no', 'widget', 'global-setup'],
      reference: `tree:${catalog.root}/commands/no/widget/global-setup`,
      signatures: [{ id: 'ngs1', reference: `src:${catalog.root}/xml@1/x/ngs/arguments`, params: [{ name: 'mode', type: 'enum', values: ['enable'], native_type: { name: 'KW', declaration: `src:${catalog.root}/xml@1/x/ngs/m`, grammar: 'synthetic-tree@1' } }] }],
    },
  ];
  const makeDocs = (steps: unknown[]) => {
    const slots = structuredClone(base.recipe.slots);
    slots.steps = steps as typeof slots.steps;
    slots.expects[0].after = Math.min(2, steps.length - 1);
    slots.recomposition = { receipt: recomposition.receipt, case_id: AUTOID, slots: [], rebindings: [] };
    const input = {
      subject: {
        ...base.input.subject,
        data: slots,
        command_catalog: catalog,
        command_identities: undefined,
        bed_services: MANIFEST_DOC.beds[0].services,
        execution_context: undefined,
        recomposition,
      },
      objects: base.input.objects,
    };
    return { slots, docs: withSubjectDocsForManaged(input, signed, withResponderDoc, MANIFEST_DOC) };
  };

  // End-to-end 1: clean responder global + DUT segment + optional read-only global query passes.
  const clean = makeDocs([readOnlyGlobalStep, responderPartStep, dutSegStep, hostProbe]);
  assert.deepEqual(checkContractShape(clean.docs).map(o => o.verdict), ['pass'], JSON.stringify(checkContractShape(clean.docs)));
  assert.deepEqual(checkCommandsKnown(clean.docs).map(o => o.verdict), ['pass'], JSON.stringify(checkCommandsKnown(clean.docs)));
  const cleanRecipe = {
    ...base.recipe, contract: signedContract, profile: parsed.profile, slots: clean.slots,
    fields: { ...base.recipe.fields, execution_context: scope, command_catalog: catalog, command_identities: undefined, bed_services: MANIFEST_DOC.beds[0].services },
  };
  assert.ok(readWorkbook(coreModel(generateWorkbook(cleanRecipe)), cleanRecipe).ok);

  // End-to-end 2: unbound mutating global_only setup on DUT MUST fail (not in read_only).
  const unboundMut = makeDocs([unboundMutatingStep, responderPartStep, dutSegStep, hostProbe, globalCleanupStep]);
  assert.ok(checkContractShape(unboundMut.docs).some(o => o.verdict === 'fail'), JSON.stringify(checkContractShape(unboundMut.docs)));
  assert.throws(() => generateWorkbook({ ...cleanRecipe, slots: unboundMut.slots }), /第 \d+ 步：/u);

  // End-to-end 3: piggybacking mutating DUT global setup onto responder part a2 MUST fail.
  const piggyback = makeDocs([piggybackMutatingStep, responderPartStep, dutSegStep, hostProbe, globalCleanupStep]);
  assert.ok(checkContractShape(piggyback.docs).some(o => o.verdict === 'fail'), JSON.stringify(checkContractShape(piggyback.docs)));
  assert.throws(() => generateWorkbook({ ...cleanRecipe, slots: piggyback.slots }), /第 \d+ 步：/u);
});

test('pure responder seat covers segment-labeled responder setup execution_parts while forbidding cross-seat material split', () => {
  const { profile, peerObj, peerGlobal } = twoSeatManagedFixture();
  // Add a non-CLI seat method (analogous to importKey/importCert) on peerObj
  const withMaterial: typeof profile = {
    ...profile,
    allowed: [
      ...profile.allowed,
      { object: peerObj, method: 'importKey', parameters: { host: 'runner_option', asset: 'runner_option' } },
    ],
    responder_services: [
      { name: 'tls-small', host: 'dut1', ip: '192.0.2.130', target_addresses: ['192.0.2.130', '192.0.2.131'], temporary_tls_endpoint: true },
    ],
  };
  const recomposition = {
    record: {
      execution_parts: [
        { atom_id: 'a2', segment: { named: false }, depth: 2, quote: 'segment下测试支持的协议', identity: { from_plan: true } },
        { atom_id: 'a3', segment: { named: false }, depth: 2, quote: 'segment下测试支持的协议', identity: { from_plan: true } },
      ],
    },
  };
  const responderCfg = { object: peerObj, method: session.method, args: ['widget health interval 60 192.0.2.130'], keywords: { context: peerGlobal.id }, author_step_refs: ['a2'] };
  const responderMat = { object: peerObj, method: 'importKey', args: ['tls_h1', 'cert/k.key'], keywords: {}, author_step_refs: ['a2'] };
  const dutSegReq = { object: session.object, method: session.method, args: ['echo 192.0.2.130'], keywords: { context: session.id }, author_step_refs: ['a3'] };
  const opts = { profile: withMaterial, executionRequirements: [{ criterion: 'tls-small@1', after: 3 }] };

  // 1. Responder setup (a2) on peerObj global + DUT action (a3) on segment passes cleanly.
  const scope = requiredContext(undefined, recomposition, withMaterial.execution_contexts, [responderCfg, responderMat, dutSegReq], opts);
  assert.deepEqual(scope, [
    { atom_id: 'a2', segment: null, identity: peerGlobal.identity },
    { atom_id: 'a3', segment: session.segment, identity: session.identity },
  ]);
  assert.deepEqual(executionContextGaps(withMaterial, [responderCfg, responderMat, dutSegReq], scope, opts), []);

  // 2. Splitting peerObj.importKey('tls_h1') with DUT CLI referencing 'tls_h1' and NO peerObj CLI MUST fail.
  const dutWrongCfg = { object: session.object, method: session.method, args: ['ssl host virtual tls_h1 vs1'], keywords: { context: session.id }, author_step_refs: ['a2'] };
  const splitScope = requiredContext(undefined, recomposition, withMaterial.execution_contexts, [dutWrongCfg, responderMat, dutSegReq], opts);
  const splitGaps = executionContextGaps(withMaterial, [dutWrongCfg, responderMat, dutSegReq], splitScope, opts);
  assert.ok(splitGaps.some(g => g.verdict === 'fail' && g.pointer === '/steps/1'), JSON.stringify(splitGaps));
  const split = 'received the responder-seat call widget-peer.importKey(tls_h1), but the matching configuration step is not on the same responder seat dut1; allowed on that seat: ', onSeat = [`${peerObj}.${session.method} context=peer-global`, `${peerObj}.${session.method} context=peer-seg-b`];
  saidToBoth(splitGaps, [`第 2 步 widget-peer.importKey（tls_h1） 在应答一侧的设备 dut1 上执行，和它配套的配置步骤不在这台设备上；这台设备上可以用：${onSeat.join('、')}`]);
  assert.equal(splitGaps[0]!.english, split + onSeat.join(', '));

  // 3. Downgrading the DUT segment action (a3) to DUT global MUST still fail (scope null).
  const globalProfile = { ...withMaterial, execution_contexts: [...(withMaterial.execution_contexts ?? []), { ...session, id: 'dut-global', segment: null, identity: 'observer' }] };
  const dutWrongGlobal = { object: session.object, method: session.method, args: ['echo 192.0.2.130'], keywords: { context: 'dut-global' }, author_step_refs: ['a3'] };
  assert.equal(requiredContext(undefined, recomposition, globalProfile.execution_contexts, [responderCfg, responderMat, dutWrongGlobal], { ...opts, profile: globalProfile }), null);
});

test('a call under another execution context is said to both readers, with the context that is missing named as missing', () => {
  const { recipe } = fixture();
  const step = (keywords: Record<string, string>) => ({ object: session.object, method: session.method, args: ['widget health interval 60'], keywords });
  const head = `the execution context does not match: received ${session.object}.${session.method}`, allowed = `${session.object}.${session.method} context=${session.id}`;
  const received = `执行身份不一致：收到 ${session.object}.${session.method}`;
  saidToBoth(executionContextGaps(recipe.profile, [step({ context: other.id })], required), [`${received} context="${other.id}"；可以用：${allowed}`]);
  const missing = executionContextGaps(recipe.profile, [step({})], required);
  saidToBoth(missing, [`${received}，没有写 context；可以用：${allowed}`]);
  assert.equal(missing[0]!.english, `${head} without context, allowed ${allowed}`);
  const text = formatUnmatchedClaim({ pointer: '/execution_context', segment: undefined, identity: 'x', allowed: [{ segment: null, identity: 'a' }, { segment: 'b', identity: 'c' }] });
  assert.ok(text.includes('received segment=nothing, identity="x"') && text.includes('(segment=null, identity="a", segment="b", identity="c")'), text);
});

test('what is wrong with a declared execution context is said to both readers', () => {
  const { contractDoc, profileDoc } = documents();
  const problemsOf = (execution_contexts: unknown) => { const read = parseProfile({ ...profileDoc, execution_contexts }, contractOf(contractDoc), bedsOf()); return read.ok ? [] : read.problems; };
  saidToBoth(problemsOf('x'), ['执行上下文须为列表']);
  saidToBoth(problemsOf([session, { ...other, extra: 1 }]), ['执行上下文含 id、object、method、segment、identity 和可选的 channel，全局身份的 segment 为 null']);
  saidToBoth(problemsOf([session, { ...other, method: 'configure' }]), ['执行上下文需要启用的设备方法、唯一必填设备命令和枚举包含该 id 的必填关键字 context（角色 execution_context）']);
  saidToBoth(problemsOf([session, { ...session, id: other.id }]), ['同一对象方法的上下文标识与分区身份组合须一一对应']);
});
