import assert from 'node:assert/strict';
import { test } from 'node:test';
import DISPATCH from '../policies/dispatch.json' with { type: 'json' };
import { AUTOIDS, recipe } from '../testing/channels.ts';
import { fixture, other } from '../testing/managed.ts';
import { generateWorkbookSet, type GenerationInput } from './generate.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { asTheyRan, inFewest, passVolumeOf, type PassedWorkbook } from './put-together.ts';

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
/** The runs whose workbooks go into one, and why there is more than one. */
const joined = (passed: PassedWorkbook[], order: string[]) => { const { workbooks, ...why } = inFewest(passed, order); return { ...why, runs: workbooks.map((parts) => parts.map(({ dispatch }) => Number(dispatch.run.slice(4)))) }; };

test('workbooks that passed apart go into one where it can hold them', () => {
  assert.deepEqual(joined([ran(1, [[C, 1], [A, 1]]), ran(2, [[B, 1]])], [A, B, C]), { runs: [[1, 2]], apart: {} });
  assert.deepEqual([joined([ran(1, [[A, 1], [B, 1]])], [A, B]), joined([], [])], [{ runs: [[1]], apart: {} }, { runs: [], apart: {} }]);
});

test('cases that need another partition stay apart', () => {
  assert.deepEqual(joined([inPartition(1, A), inPartition(2, B, true), inPartition(3, C)], [A, B, C]), { runs: [[1, 3], [2]], apart: { identity: true } });
});

test('what one workbook cannot hold goes into the next, a workbook that passed at a time: by its rows, and by the cases that one run takes', () => {
  assert.deepEqual(joined([ran(1, [[A, 30]]), ran(2, [[B, 30]]), ran(3, [[C, 30], [D, 1]]), ran(4, [[E, 1]])], [A, B, C, D, E]), { runs: [[1, 2], [3, 4]], apart: { rows: true } });
  const half = DISPATCH.max_items / 2, ids = Array.from({ length: DISPATCH.max_items + 1 }, (_, n) => String(990000000000001000n + BigInt(n)));
  const books = [ran(1, ids.slice(0, half).map((id) => [id, 1])), ran(2, ids.slice(half, 2 * half).map((id) => [id, 1])), ran(3, [[ids.at(-1)!, 1]])];
  assert.deepEqual(joined(books, ids).runs, [[1, 2], [3]]);
});

test('workbooks that the generator does not put together for another reason stay apart, with what it said', () => {
  const { runs, apart, refused } = joined([ran(1, [[A, 1]]), ran(2, [[A, 1]])], [A]);
  assert.deepEqual([runs, apart, refused?.length], [[[1], [2]], {}, 1]);
});

test('each workbook is delivered with the bytes that ran, and the record names its test execution', () => {
  const single = ran(1, [[A, 1], [B, 1]]), [alone, ...none] = asTheyRan([single]);
  assert.ok(none.length === 0 && Buffer.from(alone!.bytes).equals(single.bytes));
  assert.deepEqual(passVolumeOf([alone!], [A, B]), { file: 'case.xlsx', sha256: single.dispatch.sha256, run: RUN(1), job: '1'.repeat(64), plan_run: RUN(11), items: [A, B] });
  const parts = [ran(1, [[A, 1]]), ran(2, [[B, 1], [C, 1]])], both = asTheyRan(parts);
  assert.deepEqual(both.map(({ file, items, dispatch }) => [file, items, dispatch.run]), [['case.xlsx', [B, C], RUN(2)], ['case-1.xlsx', [A], RUN(1)]]);
  assert.deepEqual((passVolumeOf(both, [A, B, C]) as { workbooks: Array<{ file: string; sha256: string }> }).workbooks.map(({ file, sha256: digest }) => [file, digest]), [['case.xlsx', parts[1]!.dispatch.sha256], ['case-1.xlsx', parts[0]!.dispatch.sha256]]);
  assert.equal(passVolumeOf(asTheyRan([]), []), null);
});
