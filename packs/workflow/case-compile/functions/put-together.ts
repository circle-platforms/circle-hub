// Which batches go into one workbook for the run of all cases (functions/whole-run.ts), and the workbooks of a delivery. What is delivered is a workbook that ran, byte for byte: no file is put together that has not run.
//
// A workbook has the rows of its template: the 143 cases that one compile of 2026-12-24 delivered in seven workbooks take 6,117 of them, and the template has 5,000. Cases of several accounts and partitions go into one: every
// row names the identity it is run in (executionVolumes of generate.ts).
import DISPATCH from '../policies/dispatch.json' with { type: 'json' };
import { volumeOrder, type MovedCase } from './channels.ts';
import type { Dispatch } from './delivery.ts';
import type { GenerationInput } from './generate.ts';

/** A workbook that passed as a whole: its test execution, the bytes that ran, and the recipes they are made of. */
export interface PassedWorkbook { dispatch: Dispatch; bytes: Uint8Array; recipes: readonly GenerationInput[] }
/** A batch, or a part of one, by its number, with how many cases it has and how many rows they take. */
export interface BatchSize { batch: number; cases: number; rows: number }
/** The batches by the workbook they go into, each in the first that has room for it (`room`: roomForCases of generate.ts). A batch is not cut: where its cases run without the others, they run in a workbook of their own. */
export function inFewest(batches: readonly BatchSize[], room: number): number[][] {
  const books: Array<{ batches: number[]; cases: number; rows: number }> = [];
  for (const { batch, cases, rows } of batches) {
    const book = books.find((one) => one.rows + rows <= room && one.cases + cases <= DISPATCH.max_items);
    if (book) { book.batches.push(batch); book.cases += cases; book.rows += rows; } else books.push({ batches: [batch], cases, rows });
  }
  return books.map((one) => one.batches);
}

/** A workbook of the delivery: the bytes that ran, with the cases in the order they have in it. */
export interface DeliveredWorkbook { file: string; bytes: Uint8Array; items: string[]; moved: MovedCase[]; dispatch: Dispatch }
/** Each workbook as it ran. The one with the most cases comes first and is case.xlsx, and the others are numbered. */
export function asTheyRan(passed: readonly PassedWorkbook[]): DeliveredWorkbook[] {
  const files = passed.map(({ dispatch, bytes, recipes }) => ({ bytes, dispatch, items: recipes.map(({ fields }) => fields.autoid), moved: volumeOrder(recipes).moved })), first = files.toSorted((a, b) => b.items.length - a.items.length)[0];
  return files.toSorted((a, b) => Number(b === first) - Number(a === first)).map((one, at) => ({ file: at === 0 ? 'case.xlsx' : `case-${at}.xlsx`, ...one }));
}
/** pass_volume of delivery.json: each workbook with its test execution (run, job, plan_run), its digest and its cases, so that each delivered case can be proved at the Hub. */
export function passVolumeOf(workbooks: readonly DeliveredWorkbook[], items: readonly string[]): Record<string, unknown> | null {
  const ran = ({ run, job, plan_run, sha256, items: cases }: Dispatch) => ({ sha256, run, job, plan_run, items: cases }), [only, ...more] = workbooks;
  if (!only) return null;
  if (!more.length) return { file: only.file, ...ran(only.dispatch), items, ...(only.moved.length ? { moved_tail: only.moved } : {}) };
  return { workbooks: workbooks.map(({ file, dispatch }) => ({ file, ...ran(dispatch) })), runs: workbooks.map(({ dispatch }) => dispatch.run), items };
}
