// What a deployment declares to run once before the first case of a workbook (runtime-profile@1 preparation): the generator opens the
// first case with those calls, the independent reader holds the workbook to them, and the history of a case does not count them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import check, { readWorkbook } from './workbook.ts';
import { generateWorkbookSet, type GenerationInput } from './generate.ts';
import { parseProfile, type RuntimeProfile } from './profile.ts';
import { stepCommands } from './device-history.ts';
import { generationFixture } from '../testing/workbook.ts';
import { coreModel, workbookCheckInput, digest } from '../testing/workbook-model.ts';
import { AUTOID, PROFILE_DOC, contractOf, bedsOf, withSubjectDocs } from './test-support.ts';
import FORMAT from '../tables/workbook-format.json' with { type: 'json' };

const SECOND = '990000000000000032';
const CALLS = [{ object: 'widget-seat', method: 'configure', args: ['widget reset stored'] }, { object: 'widget-seat', method: 'configure', args: ['widget save'] }];
const PREPARED_DOC = { ...PROFILE_DOC, preparation: CALLS };
function profileOf(doc: unknown): RuntimeProfile { const parsed = parseProfile(doc, contractOf(), bedsOf()); if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems)); return parsed.profile; }
function twoCases(profile: RuntimeProfile): GenerationInput[] {
  const first = { ...generationFixture(), profile }, second = { ...generationFixture(), profile };
  second.fields = { ...second.fields, autoid: SECOND, title: '合成用例二', path: ['合成文档', '合成用例二'] };
  return [first, second];
}
const cellsOf = (bytes: Uint8Array, row: number): Record<string, string> => Object.fromEntries((coreModel(bytes).sheets[0].rows.find((value) => value.number === row)?.cells ?? []).map((cell) => [cell.reference.replace(/[0-9]+$/, ''), cell.text]));

test('the calls a profile declares before the first case open that case, once, and its own steps keep their numbers', () => {
  const inputs = twoCases(profileOf(PREPARED_DOC)); const bytes = generateWorkbookSet(inputs); const read = readWorkbook(coreModel(bytes), inputs);
  assert.ok(read.ok, JSON.stringify(read)); if (!read.ok) return;
  assert.deepEqual(read.autoids, [AUTOID, SECOND]);
  assert.deepEqual(read.executions.map((value) => value.row), [8, 9, 10, 11, 12, 13, 15, 16, 17, 18], 'two rows before the first case, none before the second');
  assert.deepEqual(read.executions.slice(0, 2).map((value) => [value.object, value.method, value.args]), CALLS.map((call) => [call.object, call.method, call.args]));
  const opening = cellsOf(bytes, 8), saving = cellsOf(bytes, 9), own = cellsOf(bytes, 10);
  assert.deepEqual([opening.A, opening.C, opening.D], [AUTOID, String(FORMAT.preparation_statement), FORMAT.preparation_description], 'the first declared call carries the case identity and a statement of the preparation range');
  assert.deepEqual([saving.A ?? '', saving.C, saving.D], ['', String(FORMAT.preparation_statement + 1), FORMAT.preparation_description]);
  assert.deepEqual([own.A ?? '', own.C], ['', String(FORMAT.statement_type)], 'the case\'s first step is numbered as without the declared calls');
  assert.ok(own.D.startsWith('合成文档>合成分组>合成用例'), 'and still shows where the case stands in the mind map');
  assert.equal(cellsOf(bytes, 15).A, SECOND);
});

test('a single case written alone carries the declared calls too: every workbook that goes to the devices begins with them', () => {
  const [only] = twoCases(profileOf(PREPARED_DOC)); const bytes = generateWorkbookSet([only]); const read = readWorkbook(coreModel(bytes), [only]);
  assert.ok(read.ok, JSON.stringify(read)); if (read.ok) assert.deepEqual(read.executions.map((value) => value.row), [8, 9, 10, 11, 12, 13]);
});

test('the Hub check regenerates the workbook with the declared calls and accepts it; without them in the profile the same bytes are refused', () => {
  const [only] = twoCases(profileOf(PREPARED_DOC)); const bytes = generateWorkbookSet([only]);
  const accepted = check(withSubjectDocs(workbookCheckInput(bytes), { profile: PREPARED_DOC }));
  assert.equal(accepted.length, 1); assert.equal(accepted[0].verdict, 'pass', JSON.stringify(accepted)); assert.equal(accepted[0].data!.sha256, digest(bytes));
  const refused = check(workbookCheckInput(bytes));
  assert.ok(refused.some((row) => row.verdict === 'fail'), JSON.stringify(refused));
});

test('a workbook is held to the profile: rows the profile does not declare, a missing row, or another command are refused', () => {
  const prepared = twoCases(profileOf(PREPARED_DOC)), plain = twoCases(profileOf(PROFILE_DOC));
  assert.equal(readWorkbook(coreModel(generateWorkbookSet(prepared)), plain).ok, false, 'declared rows read against a profile without them');
  assert.equal(readWorkbook(coreModel(generateWorkbookSet(plain)), prepared).ok, false, 'no rows read against a profile that declares them');
  const other = twoCases(profileOf({ ...PROFILE_DOC, preparation: [CALLS[0], { ...CALLS[1], args: ['widget save all'] }] }));
  const read = readWorkbook(coreModel(generateWorkbookSet(other)), prepared);
  assert.equal(read.ok, false); if (!read.ok) assert.ok(read.problems.some((problem) => problem.rule === 'preparation'), JSON.stringify(read.problems));
});

test('a profile may declare only allowed device calls on a seat, with single-line arguments', () => {
  const refusedAt = (preparation: unknown): string[] => { const parsed = parseProfile({ ...PROFILE_DOC, preparation }, contractOf(), bedsOf()); return parsed.ok ? [] : parsed.problems.map((problem) => problem.pointer); };
  assert.deepEqual(refusedAt([{ object: 'widget-host', method: 'shell', args: ['echo 1'] }]), ['/preparation/0'], 'a host shell is not a device call on a seat');
  assert.deepEqual(refusedAt([{ object: 'widget-seat', method: 'hidden', args: ['x'] }]), ['/preparation/0'], 'a call the profile does not allow');
  assert.deepEqual(refusedAt([{ object: 'widget-seat', method: 'configure', args: ['one\ntwo'] }]), ['/preparation/0'], 'an argument of two lines');
  assert.deepEqual(refusedAt([{ object: 'widget-seat', method: 'configure', args: ['widget save'], note: 'x' }]), ['/preparation/0'], 'a field the shape does not have');
  assert.deepEqual(refusedAt([]), ['/preparation'], 'an empty list says nothing: the field is left out instead');
  assert.equal(profileOf(PROFILE_DOC).preparation, undefined);
});

test('the commands of a case read from its log do not include the declared calls before it', () => {
  const log = [
    `####### step${FORMAT.preparation_statement}: ${FORMAT.preparation_description}`,
    'widget-seat - sends command in config: widget reset stored',
    `####### step${FORMAT.preparation_statement + 1}: ${FORMAT.preparation_description}`,
    'widget-seat - sends command in config: widget save',
    '####### step2: 合成文档>合成分组>合成用例',
    'widget-seat - sends command in config: widget health interval 60',
  ].join('\n');
  assert.deepEqual(stepCommands(log), [{ step: 2, by: 'widget-seat', mode: 'config', command: 'widget health interval 60' }]);
});
