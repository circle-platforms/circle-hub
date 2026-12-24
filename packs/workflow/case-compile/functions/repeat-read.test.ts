import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateWorkbook, type GenerationInput } from './generate.ts';
import { readWorkbook } from './workbook.ts';
import { readSlots, type PlanSlots } from './slots.ts';
import { checkContractShape } from './checks.ts';
import { lookupMethod, lookupMethods } from './contract-lookup.ts';
import { decodeG } from './generated/skills/runner-workbook/workbook-writer/g-syntax.ts';
import { specializePlanIrSchema } from './generated/skills/command-tools/plan-lowering/index.ts';
import { BASE_IR_SCHEMA } from './plan-ir.ts';
import { repeatMethods } from './repeat-method.ts';
import { repeatedReads, withoutRepeatWords } from './repeat-read.ts';
import { sourceDocument } from './runtime-contract.ts';
import { methodSource } from '../testing/contract-lookup-fixture.ts';
import { assertion, call, EXPECTED, fixture, plan, positiveBlocks } from '../testing/blocks.ts';
import { AGAIN, BOUNDS, repeatFixture, runRepeat } from '../testing/repeat.ts';
import { coreModel } from '../testing/workbook-model.ts';

type Fixture = ReturnType<typeof repeatFixture>;
type Check = Record<string, any>;
const PATTERN = 'healthy\\+ready\\.\\[x\\]';
const decoded = (data: unknown): PlanSlots => { const read = readSlots(data); assert.ok(read.ok, JSON.stringify(read)); return read.slots; };
/** A plan in blocks with one observation: the call, its checks, and what else the plan has. */
const observing = (checks: Check[], one: Record<string, any> = {}, more: Array<Record<string, any>> = []): PlanSlots => decoded(plan([{ kind: 'OBSERVE_ASSERT', id: 'observe', description: '查看状态', call: { ...call(), ...one }, assertions: checks }, ...more]));
const found = (literal: string, id = 'assertA', more: Check = {}): Check => ({ ...assertion(id, 'observe', 'found'), literal, ...more });
const input = (f: Fixture, slots: PlanSlots): GenerationInput => ({ slots, fields: f.fields, contract: f.contract, profile: f.profile, plan_run: 'run_00000000000000000000000000', build: 'SYN_ORBIT_10_8_1' });
const again = (f: Fixture, slots: PlanSlots) => [...repeatedReads(f.contract, f.profile, slots, f.catalog)].map(([index, row]) => [index, row.method, row.args, row.keywords] as const);
/** The rows a plan has in its workbook: object, method, G and what stands in column D. */
const rowsOf = (f: Fixture, slots: PlanSlots) => { const model = coreModel(generateWorkbook(input(f, slots))), read = readWorkbook(model, input(f, slots)); assert.ok(read.ok, JSON.stringify(read)); return { model, rows: model.sheets[0]!.rows.map((row) => Object.fromEntries(row.cells.map((cell) => [cell.reference.replace(/\d+$/, ''), cell.text]))).filter((row) => row.E && row.F && row.F !== 'FixtureMethod') }; };

test('the method, what it sends through and its bounds are what the contract declares, and a declaration that is not whole is none', () => {
  assert.deepEqual(repeatMethods(repeatFixture().contract), [{ object: 'ORBIT_0', method: AGAIN, by: ['command'], ...BOUNDS }, { object: 'client', method: AGAIN, by: ['shell'], ...BOUNDS }]);
  assert.deepEqual(repeatMethods(fixture().contract), []);
  const own = (doc: Record<string, any>) => doc.entries.find((row: any) => row.e === 'ORBIT_0' && row.f === AGAIN);
  for (const [name, change] of Object.entries({
    'no effect': (doc: Record<string, any>) => { delete own(doc).repeat_effect; },
    'other methods in the entry': (doc: Record<string, any>) => { own(doc).repeat_effect.by = ['restore_checked']; },
    'no bound for the pauses': (doc: Record<string, any>) => { delete own(doc).repeat_effect.seconds; },
    'a range the wrong way round': (doc: Record<string, any>) => { own(doc).repeat_effect.times = [10, 2]; },
    'an output that is not registered': (doc: Record<string, any>) => { doc.runtime.block_model.output_methods = doc.runtime.block_model.output_methods.filter((row: any) => row.object !== 'ORBIT_0' || row.method !== AGAIN); },
  })) assert.deepEqual(repeatMethods(repeatFixture(change, []).contract).map((one) => one.object), ['client'], name);
});

test('a device command that only reads is read again until every text its checks look for has stood there', () => {
  const f = repeatFixture(), slots = observing([found(EXPECTED), found('state up', 'assertB', { op: 'abs_found' }), found('conns', 'assertC', { op: 'number_after', min: 3, max: 5 })], { keywords: { timeout: 30 } });
  assert.deepEqual(again(f, slots), [[0, AGAIN, ['demo show', PATTERN, 'state up', 'conns[ \\t]*(?<![0-9A-Za-z_])0*(?:[3-4](?:\\.[0-9]+)?|5(?:\\.0+)?)(?![0-9A-Za-z_.:+-]*[0-9]|[xX][A-Fa-f])'], { by: 'command', times: 10, pause: 2, timeout: 30 }]]);
  const { rows } = rowsOf(f, slots), [read, ...checks] = rows;
  assert.deepEqual([read!.E, read!.F, checks.map((row) => row.F)], ['ORBIT_0', AGAIN, ['found', 'abs_found', 'found']]);
  assert.match(read!.D!, /查看状态（要找的文字还没有出现就隔 2 秒再读，最多读 10 次）$/);
  assert.equal(withoutRepeatWords(read!.D!), read!.D!.split('（')[0]);
  // The checks search the outputs of all reads with the patterns that ended them.
  const { args, keywords } = decodeG(read!.G!), { text, log } = runRepeat({ args, keywords }, ['', 'state up', 'state up\nconns 4', `conns 9\n${EXPECTED}`]);
  assert.deepEqual([args.slice(1).filter((one) => [checks[0]!.G, checks[2]!.G].includes(one)).length, log.length], [2, 5]);
  assert.ok(new RegExp(checks[0]!.G!).test(text) && text.includes(checks[1]!.G!) && new RegExp(checks[2]!.G!).test(text));
});

test('one text that two checks look for is waited for once, and one with both kinds of quotes can be written', () => {
  const f = repeatFixture(), slots = observing([found('say "it\'s up"'), found('say "it\'s up"', 'assertB')]);
  assert.deepEqual(again(f, slots).map(([, , args]) => args), [['demo show', "say[ \\t]+\\x22it's[ \\t]+up\\x22"]]);
  assert.ok(new RegExp("say[ \\t]+\\x22it's[ \\t]+up\\x22").test('say  "it\'s up"')); rowsOf(f, slots);
});

test('a step stays as it is where reading again would change what is checked, or where the program cannot tell', () => {
  const f = repeatFixture(), one = [found(EXPECTED)], observe = (extra: Check[]) => observing([...one, ...extra]);
  for (const [name, slots] of Object.entries({
    'an absent text beside it': observe([{ ...assertion('assertB', 'observe', 'not_found'), literal: 'down' }]),
    'a text that is counted': observe([found('x', 'assertB', { op: 'found_times', count: 2 })]),
    'a text of the command itself': observing([found('demo')]),
    'a command that configures': observing(one, { args: ['demo set 5'] }),
    'a command the tree does not know': observing(one, { args: ['demo look'] }),
    'a dialogue with the device': observing(one, { keywords: { prompt: 'sure?' } }),
    'a read that may take longer than the method waits': observing(one, { keywords: { timeout: 61 } }),
    'a test host': observing(one, { object: 'client', method: 'shell', args: ['echo SYNTHETIC_READY'] }),
  })) assert.deepEqual(again(f, slots), [], name);
  for (const [name, data] of Object.entries(positiveBlocks())) if (['CAPTURE', 'CAPTURE_COMPARE', 'EXPECT_FROM'].includes(name)) {
    const slots = decoded(data), kept = new Set(slots.steps.flatMap((step, index) => (step.save_as !== undefined || slots.expects.some((expect) => expect.after === index + 1 && expect.register) ? [index] : [])));
    assert.ok(kept.size && again(f, slots).every(([index]) => !kept.has(index)), name);
  }
  assert.deepEqual(again(repeatFixture(undefined, ['ORBIT_0']), observing(one, { keywords: { timeout: 60 } })).map(([, , , keywords]) => keywords.timeout), [60]);
  assert.equal(again(f, observing(one))[0]![3].timeout, 15, 'the 10 seconds of the method are raised to the least that is given');
});

test('a plan in steps is read again by the same rules', () => {
  const f = repeatFixture(), steps = decoded({ bucket: 'bed-a', blocks: [], steps: [{ ...call('demo set 5') }, { ...call() }, { ...call() }, { ...call('no demo set'), cleanup: true }], expects: [{ text: EXPECTED, quote: { reference: f.fields.expected_nodes[0]!.reference, text: EXPECTED }, after: 2 }], replacements: [] });
  assert.deepEqual(again(f, steps).map(([index, method]) => [index, method]), [[1, AGAIN]], 'a read that no check looks at is made once');
});

test('without the method in the contract, or where the profile does not list it, every byte of the workbook is that of before', () => {
  const plain = fixture(), slots = () => observing([found(EXPECTED)]), before = Buffer.from(generateWorkbook(input(plain as unknown as Fixture, slots())));
  assert.deepEqual([...repeatedReads(plain.contract, plain.profile, slots(), plain.catalog)], []);
  assert.ok(!before.toString('latin1').includes(AGAIN));
  const closed = repeatFixture(undefined, []), rows = rowsOf(closed, slots()).rows;
  assert.deepEqual([rows[0]!.F, 'repeats' in closed.profile, 'repeats' in plain.profile], ['command', false, false]);
  assert.match(rows[0]!.D!, /查看状态$/);
});

test('the reader of the workbook works the row out anew, and takes no other', () => {
  const f = repeatFixture(), slots = observing([found(EXPECTED)]), { model } = rowsOf(f, slots);
  for (const [name, change] of Object.entries({
    'another text to wait for': (cell: string) => cell.replace('healthy', 'h.*'), 'no text to wait for': (cell: string) => cell.replace(`,${PATTERN}`, ''), 'another command': (cell: string) => cell.replace('demo show', 'demo show all'),
    'fewer reads': (cell: string) => cell.replace('times=10', 'times=9'), 'another method to send through': (cell: string) => cell.replace('by=command', 'by=restore_checked'), 'another timeout': (cell: string) => cell.replace('timeout=15', 'timeout=16'),
  })) {
    const other = structuredClone(model) as any, cell = other.sheets[0].rows.flatMap((row: any) => row.cells).find((one: any) => one.text.includes('times=10'));
    assert.notEqual(change(cell.text), cell.text, name); cell.text = change(cell.text);
    assert.equal(readWorkbook(other, input(f, slots)).ok, false, name);
  }
  const once = structuredClone(rowsOf(repeatFixture(undefined, []), slots).model);
  assert.equal(readWorkbook(once, input(f, slots)).ok, false, 'a row that reads once is not what this plan makes here');
  assert.equal(readWorkbook(model, input(repeatFixture(undefined, []), slots)).ok, false, 'a row that reads again is not taken where the profile does not open it');
});

test('the check of a plan takes it as before, and refuses one that calls the method itself', () => {
  const f = repeatFixture(), statements = (data: unknown): string => checkContractShape(f.subject(data)).filter((row) => row.verdict !== 'pass').map((row) => row.statement).join('\n');
  assert.equal(statements(plan([{ kind: 'OBSERVE_ASSERT', id: 'observe', call: call(), assertions: [found(EXPECTED)] }])), '');
  const own = statements(plan([{ kind: 'OBSERVE_ASSERT', id: 'observe', call: { object: 'ORBIT_0', method: AGAIN, args: ['demo show'], keywords: { by: 'command' } }, assertions: [found(EXPECTED)] }]));
  assert.match(own, new RegExp(`写的是 ORBIT_0\\.${AGAIN}；方法不在合约与发布配置的共同允许集合`)); assert.ok(!own.split('共同允许：')[1]!.includes(AGAIN));
});

test('a writer hears nothing of the method: neither among the calls, nor in the schema of a draft, nor in a look-up', () => {
  const f = repeatFixture(), source = methodSource({ contract: f.contractDoc, profile: f.profileDoc, inventory: f.inventory }), block_model = (sourceDocument(f.contract)!.runtime as any).block_model;
  assert.ok(!JSON.stringify(f.profile.allowed).includes(AGAIN));
  assert.ok(!JSON.stringify(specializePlanIrSchema(BASE_IR_SCHEMA as Record<string, unknown>, f.profile, { enabled: f.contract.enabled, block_model })).includes(AGAIN));
  for (const text of [lookupMethods(source, 'ORBIT_0'), lookupMethod(source, 'ORBIT_0.command')]) assert.ok(!text.includes(AGAIN), text);
});

test('a managed session is named in the row that reads again, and its proof is the session of the method it sends through', () => {
  const f = repeatFixture(undefined, ['ORBIT_0'], true), slots = observing([found(EXPECTED)], { keywords: { context: 'front' } }), fields = { ...f.fields, execution_context: { segment: null, identity: 'operator' } }, given = { ...input(f, slots), fields };
  assert.deepEqual(again(f, slots)[0]![3], { context: 'front', by: 'command', times: 10, pause: 2, timeout: 15 });
  const read = readWorkbook(coreModel(generateWorkbook(given)), given); assert.ok(read.ok, JSON.stringify(read));
  const [proof] = Object.values(read.execution_contexts ?? {}).flat();
  assert.deepEqual([proof!.method, proof!.context, proof!.identity, proof!.timeout], [AGAIN, 'front', 'operator', 15]);
});
