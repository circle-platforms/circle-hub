import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coreModel } from '../testing/workbook-model.ts';
import { fixture, session } from '../testing/managed.ts';
import { executionVolumes, generateWorkbook } from './generate.ts';
import { readWorkbook } from './workbook.ts';
import { coversOriginals, executionCriteria, PROTOCOL, unboundOriginals, validCertification, type Certification } from './runner-version.ts';
import { readSlots } from './slots.ts';

function v2() {
  const { recipe } = fixture();
  const first = '20260101-1';
  const cert: Certification = {
    protocol: PROTOCOL, runners: { '20260101-10': '7'.repeat(64) }, interface_sha256: recipe.contract.pinned.identity, minimum: first, recovery: '20260101-2',
    methods: [{
      object: session.object, method: session.method, minimum: first,
      parameters: { line: first, context: first }, contexts: { [session.id]: '20260101-9' },
      observations: [{ id: 'length@1', resource: 'document', minimum: '20260101-10', equals: { bytes: 18 } }],
    }],
  };
  recipe.profile.certification = cert;
  const quote = recipe.slots.expects[0].quote;
  recipe.fields.expected_nodes = [quote];
  recipe.fields.bed_services = [{name:'document',host:'server',ip:'192.0.2.12',port:80,application:'http'}];
  recipe.slots.expects = [];
  recipe.slots.steps = [recipe.slots.steps[0]];
  recipe.slots.execution_requirements = [{ after: 1, expectation: quote.reference, criterion: 'length@1' }];
  return { recipe, cert };
}

test('the independent reader checks every declaration and the greatest certified revision without adding checkpoint rows', () => {
  const { recipe, cert } = v2();
  assert.ok(validCertification(cert, recipe.contract));
  const bytes = generateWorkbook(recipe);
  const model = coreModel(bytes);
  const read = readWorkbook(model,recipe);
  assert.ok(read.ok, JSON.stringify(read));
  assert.equal(read.executions.length, 1);
  const marker = model.sheets[0].rows[0].cells;
  assert.equal(marker.find(c => c.reference === 'H1')?.text, '20260101-10');
  assert.equal(model.sheets[1].name,'执行要求');
  for (const change of ['lower','hidden','formula','omitted','unbound','duplicate']) {
    const m = structuredClone(model), sheet = m.sheets[1];
    if (change === 'lower') m.sheets[0].rows[0].cells.find(c => c.reference === 'H1')!.text = '20260101-9';
    if (change === 'hidden') sheet.state = 'hidden';
    if (change === 'formula') sheet.rows[1].cells[0].formula = true;
    if (change === 'omitted') m.sheets.pop();
    if (change === 'unbound') sheet.rows[1].cells[1].text = '999';
    if (change === 'duplicate') sheet.rows.push(sheet.rows[1]);
    assert.equal(readWorkbook(m,recipe).ok,false,change);
  }
  assert.deepEqual(bytes,generateWorkbook(recipe));
});

test('unlowered block plans use their declared resources when selecting a workbook', () => {
  const { recipe, cert } = v2();
  cert.methods[0].observations.push({ id: 'other@1', resource:'other', minimum:cert.minimum, equals:{ bytes:27 } });
  const call = recipe.slots.steps[0];
  const blocks = [{ id:'read', kind:'STEP', call, output:'read' }];
  const raw = { ...recipe.slots, steps:[], blocks, block_context:{preconditions:[],causal_links:[],responders:[]} };
  const left = { ...recipe, slots:raw };
  const right = { ...recipe, slots:{ ...raw, execution_requirements: [
    { ...raw.execution_requirements![0], criterion:'other@1' },
  ] } };
  assert.equal(executionVolumes([left,right]).length,2);
  assert.equal(executionVolumes([left,left]).length,1);
});

test('a captured configuration check cannot replace the subsequent structured expectation', () => {
  const { recipe } = v2();
  const {slots, fields, profile} = recipe;
  const call = slots.steps[0], node = (fields.expected_nodes as Array<{text:string;reference:string}>)[0]!;
  const parsed=readSlots({...slots,steps:[],blocks:[
    {kind:'CAPTURE',id:'read',call,register:'raw'},
    {kind:'SELECT_CELL',id:'pick',call:{object:call.object,method:'table_cell',args:[],keywords:{}},
     from:'raw',register:'selected',table:{format:'key_value',separator:':',columns:2,header:false},column:2,select:{row:1}},
    {kind:'CONFIG',id:'set',call:{...call,args:['set {}']},input_register:'selected'},
    {kind:'EXPECT_FROM',id:'check',call,output:'check',op:'abs_found',expected_from:'selected',
     quote:node,expectation:node.reference},
    {kind:'STEP',id:'request',call,output:'request'},
  ],block_context:{preconditions:[],causal_links:[],responders:[]},
  execution_requirements:[{...slots.execution_requirements![0],after:5}]});
  assert.ok(parsed.ok,JSON.stringify(parsed));
  const input=parsed.slots;
  const check = () => coversOriginals(input,profile,fields.expected_nodes,fields.bed_services);
  assert.equal(check(),true);
  input.execution_requirements![0].after=4;
  assert.equal(check(),false);
  input.execution_requirements![0].after=5;
  input.expects[0].register='raw';
  assert.equal(check(),false);
  input.expects[0].register='selected';
  input.steps[2].cleanup=true;
  assert.equal(check(),false);
});

// The refusal that eight hand-ins of four writers met in one compile on 2026-12-23 said only that something was not bound; one writer met it five times.
test('a criterion that does not stand for its expectation is told by the place, what is there and what is taken', () => {
  const { recipe } = v2(), nodes = recipe.fields.expected_nodes as Array<Record<string, unknown>>, reference = String(nodes[0]!.reference);
  const told = (change: (plan: typeof recipe.slots) => void) => { const plan = structuredClone(recipe.slots); change(plan); const found = unboundOriginals(plan, recipe.profile, nodes, recipe.fields.bed_services); return found && [found.path, found.message, found.english]; };
  assert.equal(told(() => undefined), null);
  const says = (change: Parameters<typeof told>[0], path: string, ...facts: string[]) => { const [at, ...texts] = told(change)!; assert.equal(at, path); for (const text of texts) for (const fact of facts) assert.ok(text!.includes(fact), `${fact}: ${text}`); };
  const row = (plan: typeof recipe.slots) => plan.execution_requirements![0]!;
  says((plan) => { row(plan).criterion = 'other@1'; }, '/execution_requirements/0/criterion', 'other@1', 'length@1', `${session.object}.${session.method}`);
  says((plan) => { row(plan).after = 7; }, '/execution_requirements/0/after', '7', String(recipe.slots.steps.length));
  says((plan) => { row(plan).expectation = 'src:other'; }, '/execution_requirements/0/expectation', 'src:other', reference);
  says((plan) => { plan.execution_requirements!.push({ ...row(plan) }); }, '/execution_requirements/1/expectation', reference);
  says((plan) => { plan.criteria = [{ id: 'one' }]; }, '/criteria', 'criteria');
  says((plan) => { plan.expects = [{ text: 'refused', quote: { reference, text: 'x' }, after: 1, op: 'not_found' }]; }, '/expects/0');
  says((plan) => { plan.steps[0]!.keywords = { context: 'elsewhere' }; }, '/steps/0/keywords/context', 'elsewhere', session.id);
});

// A brief that differed between the two sides would send back every audited plan with a bound criterion as audited for another plan.
test('the auditor and the Hub have the same brief of a plan with a bound criterion: one reads the criteria in the run, the other in the profile', async () => {
  const { recipe, cert } = v2(), { docs } = fixture(), node = (recipe.fields.expected_nodes as Array<{ text: string; reference: string }>)[0]!;
  const { subjectOf } = await import('./test-support.ts'), { embedFidelity, fidelityBrief, fidelityScope } = await import('./fidelity.ts'), { checkScenarioFidelity } = await import('./checks.ts');
  delete cert.methods[0].observations[0].resource;
  const input = subjectOf(recipe.slots, { ...docs, profileDoc: { ...docs.profileDoc, runtime: { ...docs.profileDoc.runtime, certification: cert } } }), subject = input.subject as unknown as Record<string, unknown>;
  const record = { traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: '合成动作' }, { id: 'a2', kind: 'expectation', text: node.text, quote_ref: node.reference }] } };
  subject.recomposition = { record };
  const run = JSON.parse(JSON.stringify({ groups: [{ kind: 'case-compile', execution_contexts: recipe.profile.execution_contexts, execution_criteria: executionCriteria({ certification: cert }) }] }));
  const brief = fidelityBrief(String(subject.item), record, recipe.slots, fidelityScope({}, run))!;
  assert.match(String((brief.blocks[0]!.asserts as string[])[0]), /^length@1.*bytes is 18/);
  const judged = (of: typeof brief) => { subject.data = { ...recipe.slots, fidelity: embedFidelity(of, { brief_sha256: of.brief_sha256, steps: [{ n: 'a1', verdict: 'preserved', step_indices: [1], rationale: '合成理由' }], disclosure: '合成说明。' }) }; return checkScenarioFidelity(input).map((one) => one.verdict); };
  assert.deepEqual(judged(brief), ['pass']);
  assert.deepEqual(judged(fidelityBrief(String(subject.item), record, recipe.slots, {})!), ['fail'], 'a brief that names no criterion is not the one of this plan');
});

test('an unspecified parameter floor or an uncovered expectation cannot be lowered', () => {
  const { recipe, cert } = v2();
  assert.equal(validCertification({...cert,recovery:'20260230-1'},recipe.contract),false);
  assert.equal(validCertification({...cert,interface_sha256:'0'.repeat(64)},recipe.contract),false);
  delete cert.methods[0].parameters.line;
  assert.throws(() => generateWorkbook(recipe));
  cert.methods[0].parameters.line = cert.minimum;
  (recipe.fields.expected_nodes as unknown[]).push({reference:'other',text:'another outcome'});
  assert.throws(() => generateWorkbook(recipe));
});

test('a registered file and the original explicit assertion cannot be replaced by a length claim', () => {
  const { recipe } = v2();
  const services = recipe.fields.bed_services as Record<string,unknown>[];
  services[0].file = {bytes:18,sha256:'f'.repeat(64)};
  assert.throws(()=>generateWorkbook(recipe));
  delete services[0].file;
  const [node] = recipe.fields.expected_nodes as Record<string,unknown>[];
  node.declaration = {op:'not_found',literal:'literal'};
  assert.throws(()=>generateWorkbook(recipe));
});

test('the workbook claim freezes the structured rule and runner identity without adding a guessed command',async()=>{
  const {recipe,cert}=v2();
  const {docs}=fixture();
  const {subjectOf}=await import('./test-support.ts');
  const {workbookCheckInput}=await import('../testing/workbook-model.ts');
  const {default:check}=await import('./workbook.ts');
  delete cert.methods[0].observations[0].resource;
  const input=subjectOf(recipe.slots,{...docs,profileDoc:{...docs.profileDoc,runtime:{...docs.profileDoc.runtime,certification:cert}}});
  const bytes=generateWorkbook(recipe), base=workbookCheckInput(bytes);
  const outcome=check({subject:{...base.subject,...input.subject,execution_context:recipe.fields.execution_context,
      expected_nodes:recipe.fields.expected_nodes,fields:recipe.fields},objects:input.objects});
  assert.equal(outcome[0].verdict,'pass',JSON.stringify(outcome));
  assert.ok(outcome[0].data?.execution_runtime);
  const proofs=outcome[0].data?.execution_contexts as Record<string, {observations?:unknown}[]>;
  assert.deepEqual(proofs[recipe.fields.autoid][0].observations,[{id:'length@1',equals:{bytes:18}}]);
});

test('certified initialization is bound once outside all selected cases without shifting physical commands', async () => {
  const {initializationDigest} = await import('./runner-version.ts');
  const {generateWorkbookSet} = await import('./generate.ts');
  const {recipe,cert} = v2();
  const prep = [{object:'widget-seat',method:'configure',args:['widget prepare'],keywords:{}}];
  recipe.profile.preparation=prep;
  cert.initialization='20260101-10';
  cert.initialization_sha256=initializationDigest(prep);
  cert.methods.push({object:'widget-seat',method:'configure',minimum:cert.minimum,
    parameters:{line:cert.minimum},contexts:{},observations:[]});
  const second={...recipe,fields:{...recipe.fields,autoid:'990000000000000032'}};
  const set=[recipe,second];
  const book=coreModel(generateWorkbookSet(set));
  const read=readWorkbook(book,set);
  assert.ok(read.ok,JSON.stringify(read));
  assert.deepEqual(read.executions.map(row=>row.row),[8,10]);
  assert.equal(read.execution_runtime?.initialization_sha256,cert.initialization_sha256);
  assert.equal(read.execution_contexts?.[second.fields.autoid]?.[0].runtime?.initialization_sha256,cert.initialization_sha256);
  assert.equal(book.sheets[1].rows.length,4);
  assert.ok(!book.sheets[0].rows.some(row=>row.cells.some(c=>c.text==='widget prepare')));
  book.sheets[1].rows[1].cells.find(c=>c.reference==='I2')!.text='[["other"],{}]';
  assert.equal(readWorkbook(book,set).ok,false);
  prep[0].args[0]='other';
  assert.throws(()=>generateWorkbookSet(set));
});
