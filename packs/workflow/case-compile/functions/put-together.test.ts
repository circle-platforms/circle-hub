import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTOIDS, recipe } from '../testing/channels.ts';
import { fixture, other } from '../testing/managed.ts';
import { generateWorkbookSet, type GenerationInput } from './generate.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { asTheyRan, passVolumeOf, putTogether, putTogetherLine, type Delivered, type PassedWorkbook } from './put-together.ts';

const [A, B, C, D, E] = AUTOIDS, SHOW = 'show pool';
const RUN = (k: number): string => `run_${String(k).padStart(26, '0')}`;
/** The workbook of one test execution. */
function ranOf(k: number, made: GenerationInput[]): PassedWorkbook {
  const recipes = made.map((one) => ({ ...one, plan_run: RUN(k + 10) }));
  const bytes = generateWorkbookSet(recipes), items = recipes.map(({ fields }) => fields.autoid);
  return { bytes, recipes, dispatch: { run: RUN(k), job: String(k).repeat(64), plan_run: RUN(k + 10), sha256: sha256(bytes), items, rows: items.map((item) => ({ item, verdict: 'pass' })) } };
}
/** Its cases have as many lines as told. */
const ran = (k: number, cases: Array<[string, number]>): PassedWorkbook => ranOf(k, cases.map(([autoid, lines]) => recipe(autoid, Array(lines).fill(SHOW))));
/** Its one case runs in the partition of the first session of the environment, or in that of the other. */
function inPartition(k: number, autoid: string, elsewhere = false): PassedWorkbook {
  const { recipe: made } = fixture(), [first, ...rest] = made.slots.steps;
  const slots = elsewhere ? { ...made.slots, steps: [{ ...first!, keywords: { ...first!.keywords, context: other.id } }, ...rest] } : made.slots;
  return ranOf(k, [{ ...made, slots, fields: { ...made.fields, autoid, ...(elsewhere ? { execution_context: { segment: other.segment, identity: other.identity } } : {}) } }]);
}
const shape = ({ workbooks }: Delivered) => workbooks.map(({ file, items, from }) => [file, items, from.map(({ run }) => run)]);

test('workbooks that passed apart are one case.xlsx in the order of the mind map, and the record names each of them with its test execution', () => {
  const parts = [ran(1, [[C, 1], [A, 1]]), ran(2, [[B, 1]])], made = putTogether(parts, [A, B, C]);
  assert.deepEqual([shape(made), made.apart, made.refused], [[['case.xlsx', [A, B, C], [RUN(1), RUN(2)]]], {}, undefined]);
  assert.equal(sha256(made.workbooks[0]!.bytes), made.workbooks[0]!.sha256);
  assert.equal(putTogetherLine(made), '- case.xlsx：通过的 3 条用例，由 2 份分别执行通过的 Excel 合成，合成后没有再执行。');
  const one = (k: number) => ({ in: 'case.xlsx', sha256: parts[k - 1]!.dispatch.sha256, run: RUN(k), job: String(k).repeat(64), plan_run: RUN(k + 10), items: parts[k - 1]!.dispatch.items });
  assert.deepEqual(passVolumeOf(made, [A, B, C], new Map([[RUN(2), 'deliver-1/merge-1/case.xlsx']])), { file: 'case.xlsx', sha256: made.workbooks[0]!.sha256, items: [A, B, C], executed_as_whole: false, composed_of: [one(1), { ...one(2), executed: 'deliver-1/merge-1/case.xlsx' }] });
});

test('the one workbook that ran, and those of a scope that is one of several, stay the bytes that ran', () => {
  const single = ran(1, [[A, 1], [B, 1]]), alone = putTogether([single], [A, B]);
  assert.ok(Buffer.from(alone.workbooks[0]!.bytes).equals(single.bytes));
  assert.deepEqual([putTogetherLine(alone), passVolumeOf(alone, [A, B], new Map())], [undefined, { file: 'case.xlsx', sha256: single.dispatch.sha256, run: RUN(1), job: '1'.repeat(64), plan_run: RUN(11), items: [A, B] }]);
  const parts = [ran(1, [[A, 1]]), ran(2, [[B, 1], [C, 1]])], kept = asTheyRan(parts);
  assert.deepEqual(shape(kept), [['case.xlsx', [B, C], [RUN(2)]], ['case-1.xlsx', [A], [RUN(1)]]]);
  assert.deepEqual([putTogetherLine(kept), (passVolumeOf(kept, [A, B, C], new Map()) as { workbooks: Array<{ file: string; sha256: string }> }).workbooks.map(({ file, sha256: digest }) => [file, digest])], [undefined, [['case.xlsx', parts[1]!.dispatch.sha256], ['case-1.xlsx', parts[0]!.dispatch.sha256]]]);
  assert.deepEqual([putTogether([], []), passVolumeOf(putTogether([], []), [], new Map())], [{ workbooks: [], apart: {} }, null]);
});

test('cases that need another partition stay apart, and the line says why and which file has not run', () => {
  const made = putTogether([inPartition(1, A), inPartition(2, B, true), inPartition(3, C)], [A, B, C]);
  assert.deepEqual([shape(made), made.apart], [[['case.xlsx', [A, C], [RUN(1), RUN(3)]], ['case-1.xlsx', [B], [RUN(2)]]], { identity: true }]);
  assert.equal(putTogetherLine(made), '- case.xlsx（2 条）、case-1.xlsx（1 条）：通过的 3 条用例分在这 2 份里，因为执行时用的账号、分区或服务不同。case.xlsx（2 条）由 2 份分别执行通过的 Excel 合成，合成后没有再执行；其余的就是执行通过的文件。');
  const volume = passVolumeOf(made, [A, B, C], new Map()) as { files: Array<{ file: string; executed_as_whole: boolean }>; composed_of: Array<{ in: string; run: string }>; executed_as_whole: boolean };
  assert.deepEqual([volume.files.map((one) => [one.file, one.executed_as_whole]), volume.composed_of.map((one) => [one.in, one.run]), volume.executed_as_whole], [[['case.xlsx', false], ['case-1.xlsx', true]], [['case.xlsx', RUN(1)], ['case.xlsx', RUN(3)], ['case-1.xlsx', RUN(2)]], false]);
  const two = putTogether([inPartition(1, A), inPartition(2, B, true)], [A, B]);
  assert.equal(putTogetherLine(two), '- case.xlsx（1 条）、case-1.xlsx（1 条）：通过的 2 条用例分在这 2 份里，因为执行时用的账号、分区或服务不同，就是执行通过的文件。');
});

test('what one file cannot hold goes into the next, a workbook that ran as a whole at a time', () => {
  const made = putTogether([ran(1, [[A, 30]]), ran(2, [[B, 30]]), ran(3, [[C, 30], [D, 1]]), ran(4, [[E, 1]])], [A, B, C, D, E]);
  assert.deepEqual([shape(made), made.apart, made.refused], [[['case.xlsx', [C, D, E], [RUN(3), RUN(4)]], ['case-1.xlsx', [A, B], [RUN(1), RUN(2)]]], { rows: true }, undefined]);
  assert.equal(putTogetherLine(made), '- case.xlsx（3 条）、case-1.xlsx（2 条）：通过的 5 条用例分在这 2 份里，因为一份放不下。由 4 份分别执行通过的 Excel 合成，合成后没有再执行。');
});

test('workbooks that the generator does not put together for another reason are delivered as they ran, and the record says what it said', () => {
  const made = putTogether([ran(1, [[A, 1]]), ran(2, [[A, 1]])], [A]);
  assert.deepEqual([shape(made), made.apart, made.refused?.length], [[['case.xlsx', [A], [RUN(1)]], ['case-1.xlsx', [A], [RUN(2)]]], {}, 1]);
  assert.equal(putTogetherLine(made), undefined);
  assert.deepEqual((passVolumeOf(made, [A], new Map()) as { refused: string[] }).refused, made.refused);
});
