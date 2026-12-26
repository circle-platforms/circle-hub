import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTOIDS, recipe } from '../testing/channels.ts';
import { generateWorkbookSet, roomForCases, rowsOfCase, type GenerationInput } from './generate.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { asTheyRan, inFewest, passVolumeOf, type PassedWorkbook } from './put-together.ts';
import { readSlots } from './slots.ts';

const [A, B, C] = AUTOIDS, SHOW = 'show pool';
const RUN = (k: number): string => `run_${String(k).padStart(26, '0')}`;
/** The workbook of one test execution. */
function ranOf(k: number, made: GenerationInput[]): PassedWorkbook {
  const recipes = made.map((one) => ({ ...one, plan_run: RUN(k + 10) }));
  const bytes = generateWorkbookSet(recipes), items = recipes.map(({ fields }) => fields.autoid);
  return { bytes, recipes, dispatch: { run: RUN(k), job: String(k).repeat(64), plan_run: RUN(k + 10), sha256: sha256(bytes), items, rows: items.map((item) => ({ item, verdict: 'pass' })) } };
}
/** Its cases have as many lines as told. */
const ran = (k: number, cases: Array<[string, number]>): PassedWorkbook => ranOf(k, cases.map(([autoid, lines]) => recipe(autoid, Array(lines).fill(SHOW))));
test('batches go into one workbook as long as it has room for their rows, bytes and cases, and else into the first that has', () => {
  const batch = (n: number, rows: number, cases = 1, bytes = 1) => ({ batch: n, cases, rows, bytes }), room = { rows: 100, bytes: 1_000 };
  assert.deepEqual([inFewest([batch(1, 40), batch(2, 60)], room), inFewest([], room), inFewest([batch(1, 200)], room)], [[[1, 2]], [], [[1]]]);
  assert.deepEqual(inFewest([batch(1, 60), batch(2, 60), batch(3, 40), batch(4, 40)], room), [[1, 3], [2, 4]]);
  assert.deepEqual(inFewest([batch(1, 1, 1, 600), batch(2, 1, 1, 600), batch(3, 1, 1, 400), batch(4, 1, 1, 400)], room), [[1, 3], [2, 4]]);
  assert.deepEqual(inFewest([batch(1, 1, 150), batch(2, 1, 60), batch(3, 1, 50)], room), [[1, 3], [2]]);
});

test('the rows that a workbook has room for are those with which the generator still makes it', () => {
  const { profile } = recipe(A, [SHOW]), room = roomForCases(profile), rows = (lines: number): number => { const read = readSlots(recipe(A, Array(lines).fill(SHOW)).slots); return read.ok ? rowsOfCase(read.slots) : NaN; };
  const lines = Array.from({ length: room }, (_, n) => n + 1).findLast((n) => rows(n) + rows(1) <= room)!;
  const made = (n: number) => generateWorkbookSet([recipe(A, Array(n).fill(SHOW)), recipe(B, [SHOW])]);
  assert.ok(made(lines).length > 0 && rows(lines) + rows(1) === room);
  assert.throws(() => made(lines + 1), /行/);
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
