import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assertEnglish } from '../testing/english.ts';
import { englishCallError } from './text.ts';
import { LATE_FILE, readLate, readLateFile, recompositionOf, recompositionRecordOf, withLate } from './late.ts';
import { buildCaseIdSet } from './rework-history.ts';
import { planShell } from './authoring-brief.ts';
import { planCases } from './fidelity-brief.ts';

const RUN = 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', RECOMPOSE = 'run_01bbbbbbbbbbbbbbbbbbbbbbbb';
const record = { schema: 'recompose-record@2', test_case_identifier: { id: 'synthetic-case-7' }, test_objective: { text: 'Configure interval', verbatim: true }, traceability: { source_atoms: [{ id: 'A1', kind: 'action', text: 'Configure interval 60' }, { id: 'E1', kind: 'expectation', text: 'Interval is 60' }] }, expected_results: { statement: { text: 'Interval is 60', verbatim: true }, method: null, slots: [{ slot_id: 'e1', atom_id: 'E1' }] }, test_inputs: { actions: [{ atom_id: 'A1', text: 'Configure interval 60', parameter_bindings: [] }] }, preconditions: [], open_issues: [] };
const proof = { record, receipt: 'rec:' + 'd'.repeat(64), late: true, record_sha256: 'f'.repeat(64) };
const late = (items: unknown[], over: Record<string, unknown> = {}) => ({ schema: 'run-late@1', run: RUN, run_reference: 'rec:' + 'c'.repeat(64), resolved_at: '2026-11-17T00:00:00.000Z', late: { inputs: [{ slot: 'recomposition_result', run: RECOMPOSE, reference: 'rec:' + 'd'.repeat(64) }], refresh: 'e'.repeat(64) }, items, ...over });
const lateItem = { id: 'doc:a', label: '合成', fields: { autoid: '990000000000000101', recomposition_late: { slot: 'recomposition_result', run: RECOMPOSE, source: 'src:' + 'a'.repeat(64), node: 'n/a' } } };

test('a run-late@1 answer is read whole or refused with the reason', () => {
  const good = late([{ id: 'doc:a', late: { recomposition: proof } }]);
  assert.deepEqual(readLate(good, RUN), good);
  assert.match(readLate(good, 'run_01zzzzzzzzzzzzzzzzzzzzzzzz') as string, /不是运行 run_01zzzzzzzzzzzzzzzzzzzzzzzz 的/);
  assert.match(readLate({ ...good, schema: 'run-late@2' }) as string, /schema/);
  assert.match(readLate(late([{ id: 'doc:a', late: {} }, { id: 'doc:a', late: {} }])) as string, /出现了两次/);
  assert.match(readLate(late([], { late: { inputs: [{ slot: 'recomposition_result', run: RECOMPOSE, reference: 'rec:' + 'd'.repeat(64) + '#/body' }], refresh: null } })) as string, /不带片段的 rec:/);
  assert.match(readLate(late([], { late: { inputs: [], refresh: 'x' } })) as string, /late 不是/);
});

test('late.json beside run.json: absent is no late binding, present is read, broken is refused with the way to get it again', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cc-late-'));
  assert.equal(readLateFile(directory, RUN), null);
  await writeFile(join(directory, LATE_FILE), JSON.stringify(late([])));
  assert.equal(readLateFile(directory, RUN)?.run, RUN);
  const refused = (pattern: RegExp) => (error: any) => pattern.test(error.message) && /refresh-late\.ts/.test(error.next_action);
  assert.throws(() => readLateFile(directory, 'run_01zzzzzzzzzzzzzzzzzzzzzzzz'), refused(/不是运行 run_01zzzzzzzzzzzzzzzzzzzzzzzz 的 run-late@1 答复/));
  await writeFile(join(directory, LATE_FILE), '{');
  assert.throws(() => readLateFile(directory, RUN), refused(/不是完整的 JSON/));
});

test('every reason why late.json is not read is told to the writer of a plan in English, and the Chinese ones stay as they were', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cc-late-words-')), OTHER = 'run_01zzzzzzzzzzzzzzzzzzzzzzzz', row = { slot: 's', run: RECOMPOSE };
  const said = async (value: unknown, run: string | undefined = RUN): Promise<{ chinese: string; english: string }> => {
    await writeFile(join(directory, LATE_FILE), typeof value === 'string' ? value : JSON.stringify(value));
    try { readLateFile(directory, run); } catch (error) { return { chinese: (error as Error).message, english: englishCallError(error) }; }
    throw new Error('late.json was read');
  };
  const cases: Array<[unknown, string, string]> = [
    [[], '顶层不是 JSON 对象', 'top level'], [late([], { schema: 'x' }), 'schema 是 "x"，应是 run-late@1', '"x"'], [{}, 'schema 是 没有，应是 run-late@1', 'missing'], [late([], { run: 'x' }), 'run 不是运行编号', 'run id'],
    [late([], { run: OTHER }), `它是运行 ${OTHER} 的，不是运行 ${RUN} 的`, OTHER], [late([], { run_reference: 'x' }), 'run_reference 不是 rec: 引用', 'run_reference'], [late([], { resolved_at: '' }), '缺 resolved_at', 'resolved_at'],
    [late([], { late: null }), 'late 不是 {inputs, refresh}', '{inputs, refresh}'], [late([], { late: { inputs: [{}], refresh: null } }), 'late.inputs[0] 不是 {slot, run}', 'late.inputs[0]'],
    [late([], { late: { inputs: [{ ...row, reference: 'x' }], refresh: null } }), 'late.inputs[0].reference 不是不带片段的 rec: 引用', 'without a fragment'], [late([], { late: { inputs: [{ ...row, missing: ' ' }], refresh: null } }), 'late.inputs[0].missing 是空的', 'is empty'],
    [late([], { items: null }), '缺 items', 'items is missing'], [late([{ id: 'a' }]), 'items[0] 不是 {id, late}', 'items[0]'], [late([{ id: 'a', late: {} }, { id: 'a', late: {} }]), 'items 里条目 a 出现了两次', 'twice'],
  ];
  for (const [value, chinese, english] of cases) {
    const got = await said(value);
    assert.equal(got.chinese, `运行目录里的 late.json 不是运行 ${RUN} 的 run-late@1 答复：${chinese}`);
    assert.equal(readLate(value, RUN), chinese);
    assertEnglish(got.english, chinese); assert.ok(got.english.includes(english) && got.english.includes('refresh-late.ts'), got.english);
  }
  const broken = await said('{'); assert.equal(broken.chinese, '运行目录里的 late.json 不是完整的 JSON'); assertEnglish(broken.english);
});

test('the recomposition of an item is the late overlay\'s when there is one, else the frozen field', () => {
  const doc = readLate(late([{ id: 'doc:a', late: { recomposition: proof } }, { id: 'doc:b', late: { recomposition_waiting: { state: 'no_result' } } }]), RUN);
  assert.ok(typeof doc !== 'string');
  assert.deepEqual(recompositionOf(lateItem, doc), proof);
  assert.deepEqual(recompositionRecordOf(withLate(lateItem, doc)), record, 'withLate attaches the overlay as the Hub does (SubjectItem.late)');
  assert.equal(recompositionOf({ ...lateItem, id: 'doc:b' }, doc), undefined, 'a waiting case has no record yet');
  const frozen = { id: 'doc:c', fields: { recomposition: { record: { case: { id: 'frozen' } }, receipt: 'rec:' + '1'.repeat(64) } } };
  assert.deepEqual(recompositionRecordOf(frozen, doc), { case: { id: 'frozen' } });
  assert.equal(withLate(frozen, doc), frozen, 'an item without an overlay is left as it is');
  assert.equal(recompositionOf(lateItem, null), undefined);
});

test('the tools that read a case\'s record read the late one: case ids, the shell of the draft and the fidelity brief', async () => {
  const doc = readLate(late([{ id: 'doc:a', late: { recomposition: proof } }]), RUN);
  assert.ok(typeof doc !== 'string');
  const item = withLate(lateItem, doc);
  assert.ok(buildCaseIdSet('', item).has('synthetic-case-7'));
  assert.deepEqual(planShell(item)!.slot_bindings, [{ slot: 'e1', assertions: [] }]);
  assert.equal(planShell(lateItem)!.slot_bindings, undefined);
  const run = join(await mkdtemp(join(tmpdir(), 'cc-late-brief-')), 'run'), plans = join(run, '..', 'plans');
  await mkdir(run, { recursive: true }); await mkdir(plans, { recursive: true });
  await writeFile(join(run, 'run.json'), JSON.stringify({ run: RUN, items: [lateItem] }));
  const plan = { bucket: 'bed-0', blocks: [], steps: [{ object: 'Device_0', method: 'cli', args: ['interval 60'], keywords: {} }], expects: [{ text: '60', quote: { text: 'Interval is 60', reference: 'doc:a#1' }, after: 1 }], replacements: [] };
  await writeFile(join(plans, '01.json'), JSON.stringify({ item: 'doc:a', handling: 'handled', slots: { plan: [{ text: 'p', quotes: [], data: plan }] } }));
  const waiting = await planCases(run, plans);
  assert.deepEqual([waiting.cases.length, waiting.skipped.length], [0, 1], 'without late.json the case has no record to brief yet');
  await writeFile(join(run, LATE_FILE), JSON.stringify(doc));
  const briefed = await planCases(run, plans);
  assert.deepEqual(briefed.cases.map((row) => [row.item, row.brief.author_steps.map((step) => step.n)]), [['doc:a', ['A1']]]);
});
