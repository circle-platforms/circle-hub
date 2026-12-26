import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkPlanObject,writerTerms} from './check-plan.ts';
import {lowerPlanIrRecord} from '../functions/plan-ir.ts';
import {caseGroup,frozenRun} from '../testing/frozen-run.ts';
import {lockedTreeOf,type FlatCatalog} from '../testing/locked-tree.ts';
import {cellFixture,cellPlan,fixture,plan as blockPlan,call as blockCall,assertion,quote as blockQuote} from '../testing/blocks.ts';
import {COMMAND_CATALOG,CONTRACT_DOC,MANIFEST_DOC,QUOTE,goodData} from '../functions/test-support.ts';
import {assertEnglish} from '../testing/english.ts';
import {lookupField} from '../functions/contract-lookup.ts';
import {readSlots} from '../functions/slots.ts';
import {generateWorkbook} from '../functions/generate.ts';
import {readWorkbook} from '../functions/workbook.ts';
import {coreModel} from '../testing/workbook-model.ts';

const LEASES={now:'2026-10-23T02:00:00.000Z',entries:[]};
const baseGroup=caseGroup({},{leases:LEASES});
const flatRun=()=>frozenRun({groups:[baseGroup.group],sources:baseGroup.sources,items:[{id:'doc:case-1',label:'合成用例',location:QUOTE.reference,fields:{}}],root:(COMMAND_CATALOG as {root:string}).root,command_policy:(COMMAND_CATALOG as {policy:unknown}).policy});
const flatPlan=(data=goodData(),claim:Record<string,unknown>={})=>({item:'doc:case-1',handling:'handled',slots:{plan:[{text:'合成计划',quotes:[QUOTE],data,...claim}]}});
const check=(value:unknown,run:Record<string,unknown>=flatRun(),catalog:FlatCatalog=COMMAND_CATALOG as FlatCatalog,objects=baseGroup.objects)=>checkPlanObject('plan.json',value,run,lockedTreeOf(catalog),undefined,undefined,objects);

test('a plan the Hub accepts passes, and says which Hub checks ran and which did not',()=>{
 const result=check(flatPlan());
 assert.equal(result.ok,true,JSON.stringify(result.problems));assert.equal(result.structure_ok,true);assert.equal(result.authority_checked,true);
 const ran=Object.fromEntries((result.hub_checks??[]).map(row=>[row.check,row.ran]));
 assert.deepEqual(ran,{contract_shape:true,bed_addresses:true,commands_catalog:true,expected_sources:true,expected_quotes:false,author_step_coverage:true,scenario_fidelity:false,workbook_verified:false,dispatch_policy:false});
 for(const row of result.hub_checks!.filter(item=>!item.ran))assert.ok(row.why&&row.why.length>8,`${row.check} says why it did not run`);
 assert.match(result.disclosure!,/expected_quotes/);assert.match(result.disclosure!,/scenario_fidelity/);
});

test('a claim without its text is refused here as the Hub refuses it (run 33)',()=>{
 const value=flatPlan();delete (value.slots.plan[0] as Record<string,unknown>).text;
 const result=check(value);
 assert.equal(result.ok,false);assert.equal(result.structure_ok,false);
 const problem=result.problems.find(row=>row.pointer==='/slots/plan/0/text')!;assert.ok(problem,JSON.stringify(result.problems));
 assert.equal(problem.code,'SUBMISSION_SCHEMA_VIOLATION');assert.equal(problem.message,'missing; expected a string');
 assert.ok(result.hub_checks!.every(row=>!row.ran),'the Hub runs no check on an item whose slot record has a structure problem');
});

test('a claim with a field it does not have, a text of the wrong type, a bad count or a bad data field is refused with its pointer',()=>{
 const extra=flatPlan(goodData(),{extra:1});assert.deepEqual(check(extra).problems.map(row=>row.pointer),['/slots/plan/0/extra']);
 const number=flatPlan(goodData(),{text:7});assert.deepEqual(check(number).problems.map(row=>row.pointer),['/slots/plan/0/text']);
 const none=flatPlan();none.slots.plan=[];assert.ok(check(none).problems.some(row=>row.pointer==='/slots/plan'));
 const data=goodData() as unknown as Record<string,unknown>;delete data.bucket;assert.deepEqual(check(flatPlan(data as unknown as ReturnType<typeof goodData>)).problems.map(row=>row.pointer),['/slots/plan/0/data/bucket']);
});

test('effect call count above contract declared budget is no longer refused',()=>{
 const data=goodData();data.steps=[...Array.from({length:11},(_,index)=>({object:'widget-seat',method:'configure',args:['widget health interval '+(60+index%2)],keywords:{}})),...data.steps.slice(1)];
 const result=check(flatPlan(data));
 assert.equal(result.ok,true,JSON.stringify(result.problems));
 assert.deepEqual(result.problems.filter(row=>row.message.includes('超过声明预算')),[]);
});

test('the checks of the Hub that need no upload run here: addresses, commands and expected sources',()=>{
 const address=goodData();address.replacements=[{case:'192.0.2.200',bed:'192.0.2.91'}];
 assert.ok(check(flatPlan(address)).problems.some(row=>row.code==='case-compile.replacement_invalid'));
 const command=goodData();command.steps[0].args=['widget unknown command 5'];
 assert.ok(check(flatPlan(command)).problems.some(row=>row.pointer==='/steps/0/args/0'));
 const expected=goodData();expected.expects[0].text='完全不同的文字';
 assert.ok(check(flatPlan(expected)).problems.some(row=>row.code==='case-compile.expect_not_in_quote'));
});

test('without the frozen run only the shape is checked and the answer says so',()=>{
 const result=checkPlanObject('plan.json',flatPlan(),undefined);
 assert.equal(result.ok,false);assert.equal(result.authority_checked,false);assert.deepEqual(result.problems.map(row=>row.code),['missing_input']);assert.match(result.disclosure!,/frozen run/);
});

test('what is wrong with the contract or the inventory of a frozen run is told to the writer in English, at its place in the document',()=>{
 for(const [docs,document,pointer] of [[{contract:{...CONTRACT_DOC,complete:false}},'contract','/complete'],[{contract:'x'},'contract',''],[{manifest:{...MANIFEST_DOC,beds:[]}},'inventory','/beds']] as const){
  const broken=caseGroup(docs,{leases:LEASES}),result=check(flatPlan(),{...flatRun(),groups:[broken.group],sources:broken.sources},undefined,broken.objects);
  assert.equal(result.ok,false);
  const own=(result.problems as Array<{document?:string;pointer:string;message:string}>).filter(row=>row.document===document);
  assert.ok(own.some(row=>row.pointer===pointer),JSON.stringify(result.problems));
  for(const row of own)assertEnglish(row.message,row.pointer);
 }
});

test('a frozen run without the slot schema is refused instead of passing the plan unchecked',()=>{
 const run=flatRun();delete run.slots;
 const result=check(flatPlan(),run);assert.equal(result.ok,false);assert.ok(result.problems.some(row=>row.code==='SUBMISSION_SCHEMA_VIOLATION'&&row.message.includes('run.slots.schema')),JSON.stringify(result.problems));
});

function blockRun(f:ReturnType<typeof cellFixture>){
 const cg=caseGroup({contract:f.contractDoc,profile:f.profileDoc,manifest:f.inventory},{leases:LEASES});
 return {objects:cg.objects,run:frozenRun({groups:[cg.group],sources:cg.sources,items:[{id:'synthetic-case',label:'合成取格用例',location:'src:'+'a'.repeat(64)+'/kityminder@1/n/expected',fields:f.fields}],root:f.catalog.root,command_policy:(f.catalog as {policy:unknown}).policy})};
}
const blockItem=(data:unknown)=>({item:'synthetic-case',handling:'handled',slots:{plan:[{text:'合成块计划',quotes:[blockQuote()],data}]}});

test('the refusal of a one-space separator reaches the writer here with its field, value and rule (item 1)',()=>{
 const f=cellFixture(),data=cellPlan(),built=blockRun(f);data.blocks[1].table={format:'delimited',separator:' ',columns:2,header:false};data.blocks[1].column=2;data.blocks[1].select={row:1};
 const result=check(blockItem(data),built.run,f.catalog,built.objects);
 const own=result.problems.filter(row=>row.pointer==='/blocks/1/table/separator');assert.equal(own.length,1,JSON.stringify(result.problems));
 assert.ok(own[0].message.includes('" "')&&own[0].message.includes('it has a blank at an end'),own[0].message);assert.ok(!own[0].message.includes('begin with ='));
});

test('a responder output that is a saved name is refused here with the observation ids and the block id (item 2)',()=>{
 const f=fixture(),built=blockRun(f as ReturnType<typeof cellFixture>),data=blockPlan([{kind:'CAPTURE',id:'b_show',call:blockCall(),register:'show_raw'},{kind:'OBSERVE_ASSERT',id:'b_probe',call:{object:'client',method:'shell',args:['echo SYNTHETIC_READY'],keywords:{}},assertions:[assertion('a_ready','b_probe')]}]);
 data.block_context!.responders=[{output:'show_raw',kind:'device',ref:'dut0',quote:blockQuote()},{output:'b_probe',kind:'device',ref:'dut0',quote:blockQuote()}];
 const result=check(blockItem(data),built.run,f.catalog,built.objects);
 const own=result.problems.find(row=>row.pointer==='/block_context/responders/0/output')!;assert.ok(own,JSON.stringify(result.problems));
 assert.ok(own.message.includes('"show_raw"')&&own.message.includes('write the id of the block, b_show')&&own.message.includes('b_probe'),own.message);
});

test('a failure of an undo step that the program added names the block of the file it undoes, with its code and verdict as they were', () => {
  const f = fixture(), cg = caseGroup({ contract: f.contractDoc, profile: f.profileDoc, manifest: f.inventory });
  const item = { id: 'synthetic-case', fields: f.fields };
  const policy = { ...f.catalog.policy, inverse_alternatives: [], inverse_rules: [{ source_prefix: '/commands/demo', inverse_prefix: '/commands/no/demo', leading_parameters: 1 }] };
  const run = frozenRun({ groups: [cg.group], sources: cg.sources, items: [item], root: f.catalog.root, command_policy: policy });
  // Only two of the four inverses exceed the narrower range of the cleanup method.
  const integer = f.catalog.entries[1].signatures[0].params[0] as Record<string, unknown>;
  f.catalog.entries[2].signatures[0].params = [{ ...integer, maximum: 10 }];
  const locator = { reference: blockQuote().reference };
  const { quote: _, ...checkRow } = assertion('verify', 'last');
  const writes = new Map([[0,'first'],[5,'second'],[7,'third'],[14,'fourth']]);
  const blocks = Array.from({ length: 16 }, (_, i) => {
    const id = writes.get(i);
    if (id) return { kind: 'CONFIG', id, call: blockCall(i === 5 ? 'demo set 20' : i === 14 ? 'demo set 21' : 'demo set 5'), description: 'private-source-description' };
    if (i === 15) return { kind: 'OBSERVE_ASSERT', id: 'last', call: blockCall(), assertions: [{ ...checkRow, locator }] };
    return { kind: 'OBSERVE_ONLY', id: 'read_' + i, call: blockCall() };
  });
  const { block_context, obligations } = blockPlan(blocks);
  block_context!.causal_links = [...writes.values()].map(from => ({ from, to: 'last', locator }));
  const ir = { schema: 'plan-ir@1', item: item.id, handling: 'handled', blocks, block_context, obligations };
  for (const complete of [true, false]) {
    const catalog = { ...f.catalog, complete };
    // A new compile refuses an invalid inverse at its source, before emitting any cleanup.
    const blocked = check(ir, run, catalog, cg.objects);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.counts, null);
    assert.deepEqual(blocked.problems.map(p => [p.code, p.pointer]), [
      ['cleanup_inverse_unknown', '/blocks/14'], ['cleanup_inverse_unknown', '/blocks/5'],
    ]);

    // Recheck an existing 20-block plan against the narrower grammar. Its generated blocks
    // still need the original locations even though a new compile would no longer emit them.
    const prior = structuredClone(catalog);
    prior.entries[2].signatures[0].params = [{ ...integer }];
    const accepted = check(ir, run, prior, cg.objects);
    assert.equal(accepted.ok, true);
    assert.equal(accepted.counts?.blocks, 20);
    assert.equal(accepted.counts?.cleanup_steps, 4);
    const lowered = lowerPlanIrRecord(ir, { run, item, catalog: lockedTreeOf(prior), objects: cg.objects });
    assert.ok(lowered.ok);
    const result = check(lowered.value, run, catalog, cg.objects);
    assert.equal(result.ok, false);
    assert.equal(result.counts?.blocks, 20);
    assert.equal(result.counts?.cleanup_steps, 4);
    assert.deepEqual(result.problems.map(p => p.pointer), ['/blocks/16/call/args/0', '/blocks/18/call/args/0']);
    const told = writerTerms(lowered.value, null)!.problems(result.problems);
    assert.deepEqual(told.map(({ pointer, code, verdict }) => ({ pointer, code, verdict })), [14, 5].map(source =>
      ({ pointer: `/blocks/${source}/call/args/0`, code: complete ? 'case-compile.method_forbidden' : 'missing_input', verdict: complete ? 'fail' : 'inconc' })));
    assert.deepEqual(told.map(p => p.message), result.problems.map((p, n) => `In the step no demo set ${n ? 20 : 21}, which the program added to undo this command: ${p.message}`));
  }
});

test('a count of plan-ir@1 passes, is told what the echo of its command adds, and becomes a row with the pattern in G, H blank and the count in I', () => {
  const f = fixture(), cg = caseGroup({ contract: f.contractDoc, profile: f.profileDoc, manifest: f.inventory }), reference = blockQuote().reference;
  // As in the cases that need it: the author wrote a sentence with a number, and the writer chooses the text that stands once in a row.
  const item = { id: 'synthetic-case', fields: { ...f.fields, expected_nodes: [{ reference, text: '显示 2 行' }] } };
  const run = frozenRun({ groups: [cg.group], sources: cg.sources, items: [item], root: f.catalog.root, command_policy: { ...f.catalog.policy, inverse_alternatives: [] } });
  const ir = (count: number) => { const row = { literal: 'demo', count, expectation: reference, locator: { reference } }; return {
    schema: 'plan-ir@1', item: item.id, handling: 'handled',
    blocks: [{ kind: 'OBSERVE_ASSERT', id: 'list', call: blockCall(), description: '列出全部', assertions: [{ id: 'rows', output: 'list', op: 'found_times', criterion: 'each_row', ...row }] }],
    block_context: { preconditions: [], causal_links: [], responders: [] }, criteria: [{ id: 'each_row', kind: 'count', operator: 'found_times', rationale: '每行一次', ...row }],
    obligations: [{ expectation: reference, status: 'asserted', assertions: ['rows'] }],
  }; };
  const passed = check(ir(3), run, f.catalog, cg.objects);
  assert.equal(passed.ok, true, JSON.stringify(passed.problems)); assert.equal(passed.authority_checked, true);
  assert.deepEqual(passed.advice, ['The output of list begins with the echo of its command, and the command holds "demo" 1 time(s): with count 3 the check passes when the rest of the output holds it 2 time(s).']);
  assert.deepEqual(check(ir(1), run, f.catalog, cg.objects).problems.map((row) => [row.code, row.pointer]), [['case-compile.assertion_in_command', '/blocks/0/assertions/0/count']]);

  // An output that is checked for nothing but an absent text: the plan is taken, and its writer is told what such a check holds for.
  const absent = (more: unknown[] = []) => { const plan = ir(3), [block] = plan.blocks; block!.assertions = [...more as typeof block.assertions, { id: 'none', output: 'list', op: 'not_found', literal: 'refused', expectation: reference, locator: { reference } } as never]; plan.obligations[0]!.assertions = block!.assertions.map((row) => row.id); if (!more.length) plan.criteria = []; return plan; };
  const alone = check(absent(), run, f.catalog, cg.objects), told = /^Of the output of ".*" on \S+ it is only checked that a text is not there, which holds for an empty output too\.$/;
  assert.deepEqual([alone.ok, alone.problems, (alone.advice ?? []).filter((line) => told.test(line)).length], [true, [], 1], JSON.stringify(alone));
  const beside = check(absent(ir(3).blocks[0]!.assertions), run, f.catalog, cg.objects);
  assert.deepEqual([beside.ok, (beside.advice ?? []).filter((line) => told.test(line))], [true, []]);

  const lowered = lowerPlanIrRecord(ir(3), { run, item, catalog: lockedTreeOf(f.catalog), objects: cg.objects }); assert.ok(lowered.ok);
  const read = readSlots(lowered.value.slots!.plan[0].data); assert.ok(read.ok);
  const recipe = { slots: read.slots, fields: { ...item.fields, steps: f.fields.steps }, contract: f.contract, profile: f.profile, plan_run: 'run_00000000000000000000000000', build: 'SYN_ORBIT_10_8_1' };
  const model = coreModel(generateWorkbook(recipe)), back = readWorkbook(model, recipe); assert.ok(back.ok, JSON.stringify(back));
  const cells = model.sheets[0].rows.map((row) => ['E', 'F', 'G', 'H', 'I'].map((column) => row.cells.find((cell) => cell.reference.startsWith(column))?.text ?? ''));
  assert.deepEqual(cells.filter((row) => row[0] === 'check'), [['check', 'found_times', 'demo', '', '3']]);
});

test('the writer is told that the claim of a plan carries a text, the field run 33 left out',()=>{
 assert.match(lookupField('text'),/text: string \(non-empty\) — One Chinese sentence: what this plan does/);
});
