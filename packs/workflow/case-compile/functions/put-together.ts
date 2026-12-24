// The workbooks that passed apart, a batch or a part of a compile each, and how few workbooks can hold their cases: those run once more as a whole before the delivery (functions/whole-run.ts). What is delivered is a workbook
// that ran, byte for byte: no file is put together that has not run.
//
// Cases that need another account, another partition or another registered service cannot run in one workbook (executionVolumes of generate.ts), and a workbook has the rows of its template: the 143 cases that one compile of
// 2026-12-24 delivered in seven workbooks take 6,117 of them, and the template has 5,000. A workbook that has passed is never cut: its cases passed together.
import DISPATCH from '../policies/dispatch.json' with { type: 'json' };
import { volumeOrder, type MovedCase } from './channels.ts';
import type { Dispatch } from './delivery.ts';
import { executionVolumes, GenerationError, generateWorkbookSet, type GenerationInput } from './generate.ts';
import { CallFailure } from './text.ts';

/** A workbook that passed as a whole: its test execution, the bytes that ran, and the recipes they are made of. */
export interface PassedWorkbook { dispatch: Dispatch; bytes: Uint8Array; recipes: readonly GenerationInput[] }
/** `workbooks`: those of the given ones that go into one, each group in their order. `apart`: why there is more than one group. `refused`: what the generator said where it did not put two together for another reason than the rows. */
export interface Together<T> { workbooks: T[][]; apart: { identity?: true; rows?: true }; refused?: string[] }

/** Where the generator says that a workbook has more rows than this pack writes, or than its template has. Each of the workbooks fitted the same template alone. */
const TOO_LONG: ReadonlySet<string> = new Set(['/rows', '/profile/workbook/template']);
/** `order`: the cases of the compile in the order of the mind map, which is that of the cases in a workbook. */
export function inFewest<T extends { recipes: readonly GenerationInput[] }>(passed: readonly T[], order: readonly string[]): Together<T> {
  const place = new Map(order.map((autoid, at) => [autoid, at] as const)), partOf = new Map(passed.flatMap((part) => part.recipes.map((recipe) => [recipe, part] as const)));
  const inOrder = (recipes: readonly GenerationInput[]): GenerationInput[] => [...recipes].sort((a, b) => (place.get(a.fields.autoid) ?? order.length) - (place.get(b.fields.autoid) ?? order.length));
  const out: T[][] = [], refused = new Set<string>(), volumes = passed.length > 1 ? executionVolumes(inOrder([...partOf.keys()])) : [[...partOf.keys()]];
  let full = false;
  const fits = (parts: readonly T[]): boolean => {
    const recipes = inOrder(parts.flatMap((part) => [...part.recipes]));
    if (recipes.length > DISPATCH.max_items) { full = true; return false; }
    try { generateWorkbookSet(recipes, { merged: true }); return true; }
    catch (error) {
      if (!(error instanceof CallFailure)) throw error;
      if (error instanceof GenerationError && TOO_LONG.has(error.pointer)) full = true; else refused.add(error.fact);
      return false;
    }
  };
  for (const volume of volumes) {
    const parts = [...new Set(volume.map((recipe) => partOf.get(recipe)!))];
    if (parts.length > 1 && fits(parts)) { out.push(parts); continue; }
    let open: T[] = [];
    for (const part of parts) {
      if (open.length && !fits([...open, part])) { out.push(open); open = []; }
      open.push(part);
    }
    if (open.length) out.push(open);
  }
  return { workbooks: out, apart: { ...(volumes.length > 1 ? { identity: true as const } : {}), ...(full ? { rows: true as const } : {}) }, ...(refused.size ? { refused: [...refused] } : {}) };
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
