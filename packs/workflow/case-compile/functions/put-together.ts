// The workbooks that passed apart, a batch or a part of a compile each, put together into one case.xlsx: "最终合并成一份" (decision 376), and the file put together is not run again (decision 383). The report says so, and
// delivery.json names each workbook that ran, by its run, its job and its digest.
//
// One file it is as long as one can hold them. Cases that need another account, another partition or another registered service cannot run in one workbook (executionVolumes of generate.ts), and a workbook has
// the rows of its template: the 143 cases that one compile of 2026-12-24 delivered in seven workbooks take 6,117 of them, and the template has 5,000. Then there are as many files as that takes. What the
// generator refuses to put together for any other reason stays as it ran: a workbook that has passed is delivered in any case.
import { volumeOrder, type MovedCase } from './channels.ts';
import type { Dispatch } from './delivery.ts';
import { executionVolumes, GenerationError, generateWorkbookSet, type GenerationInput } from './generate.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { CallFailure } from './text.ts';

/** A workbook that passed as a whole: its test execution, the bytes that ran, and the recipes they are made of. */
export interface PassedWorkbook { dispatch: Dispatch; bytes: Uint8Array; recipes: readonly GenerationInput[] }
/** A workbook of the delivery. `from`: the test executions it is put together from; where that is one, the file is the workbook that ran. */
export interface DeliveredWorkbook { file: string; bytes: Uint8Array; sha256: string; items: string[]; moved: MovedCase[]; from: Dispatch[] }
/** `apart`: why there is more than one file. `refused`: what the generator said where it did not put two together for another reason than the rows. */
export interface Delivered { workbooks: DeliveredWorkbook[]; apart: { identity?: true; rows?: true }; refused?: string[] }

/** Where the generator says that a workbook has more rows than this pack writes, or than its template has. Each of the workbooks fitted the same template alone. */
const TOO_LONG: ReadonlySet<string> = new Set(['/rows', '/profile/workbook/template']);
type Joined = Omit<DeliveredWorkbook, 'file'> & { parts: PassedWorkbook[] };
const itemsOf = (recipes: readonly GenerationInput[]): string[] => recipes.map(({ fields }) => fields.autoid);
const asItRan = (part: PassedWorkbook): Joined => ({ parts: [part], bytes: part.bytes, sha256: part.dispatch.sha256, items: itemsOf(part.recipes), moved: volumeOrder(part.recipes).moved, from: [part.dispatch] });

/** The file with the most cases comes first and is case.xlsx, and the others are numbered. */
const numbered = (files: readonly Joined[]): DeliveredWorkbook[] => {
  const first = files.toSorted((a, b) => b.items.length - a.items.length)[0];
  return files.toSorted((a, b) => Number(b === first) - Number(a === first)).map(({ parts: _parts, ...one }, at) => ({ file: at === 0 ? 'case.xlsx' : `case-${at}.xlsx`, ...one }));
};
/** Each workbook as it ran: what the final step over several scopes puts together itself. */
export const asTheyRan = (passed: readonly PassedWorkbook[]): Delivered => ({ workbooks: numbered(passed.map(asItRan)), apart: {} });
/** `order`: the cases of the compile in the order of the mind map, which is that of the cases in a file. */
export function putTogether(passed: readonly PassedWorkbook[], order: readonly string[]): Delivered {
  const place = new Map(order.map((autoid, at) => [autoid, at] as const)), partOf = new Map(passed.flatMap((part) => part.recipes.map((recipe) => [recipe, part] as const)));
  const inOrder = (recipes: readonly GenerationInput[]): GenerationInput[] => [...recipes].sort((a, b) => (place.get(a.fields.autoid) ?? order.length) - (place.get(b.fields.autoid) ?? order.length));
  const files: Joined[] = [], refused = new Set<string>(), volumes = passed.length > 1 ? executionVolumes(inOrder([...partOf.keys()])) : [[...partOf.keys()]];
  let full = false;
  const join = (parts: PassedWorkbook[]): Joined | null => {
    const recipes = inOrder(parts.flatMap((part) => [...part.recipes]));
    try { const bytes = generateWorkbookSet(recipes, { merged: true }); return { parts, bytes, sha256: sha256(bytes), items: itemsOf(recipes), moved: volumeOrder(recipes).moved, from: parts.map((part) => part.dispatch) }; }
    catch (error) {
      if (!(error instanceof CallFailure)) throw error;
      if (error instanceof GenerationError && TOO_LONG.has(error.pointer)) full = true; else refused.add(error.fact);
      return null;
    }
  };
  for (const volume of volumes) {
    // A workbook that ran is never cut: its cases passed together, and each file says of which it is made.
    const parts = [...new Set(volume.map((recipe) => partOf.get(recipe)!))], all = parts.length > 1 ? join(parts) : null;
    let open: Joined | undefined = all ?? undefined;
    if (all === null) for (const part of parts) {
      const more = open === undefined ? null : join([...open.parts, part]);
      if (open !== undefined && more === null) files.push(open);
      open = more ?? asItRan(part);
    }
    if (open !== undefined) files.push(open);
  }
  return { workbooks: numbered(files), apart: { ...(volumes.length > 1 ? { identity: true as const } : {}), ...(full ? { rows: true as const } : {}) }, ...(refused.size ? { refused: [...refused] } : {}) };
}

/** The names of the files that are put together and have not run as a whole. */
export const composedFiles = ({ workbooks }: Delivered): string[] => workbooks.flatMap(({ file, from }) => (from.length > 1 ? [file] : []));
const named = (files: readonly DeliveredWorkbook[]): string => files.map(({ file, items }) => `${file}（${items.length} 条）`).join('、');
/** The line on these files in the report, in place of the one on workbooks that are the ones that ran. Undefined where they are, and there is nothing to say of why there are several. */
export function putTogetherLine({ workbooks, apart }: Delivered): string | undefined {
  const made = workbooks.filter(({ from }) => from.length > 1), n = workbooks.length, cases = workbooks.reduce((sum, { items }) => sum + items.length, 0);
  const why = apart.identity ? `，因为执行时用的账号、分区或服务不同${apart.rows ? '，而且一份放不下' : ''}` : apart.rows ? '，因为一份放不下' : '', ran = '就是执行通过的文件。';
  if (!made.length && !why) return undefined;
  const how = `由 ${made.reduce((sum, { from }) => sum + from.length, 0)} 份分别执行通过的 Excel 合成，合成后没有再执行`;
  if (n === 1) return `- case.xlsx：通过的 ${cases} 条用例，${how}。`;
  const files = n > 3 ? `case.xlsx、case-1.xlsx 到 case-${n - 1}.xlsx` : named(workbooks);
  return `- ${files}：通过的 ${cases} 条用例分在这 ${n} 份里${why}${made.length ? `。${made.length === n ? '' : named(made)}${how}${made.length === n ? '。' : `；其余的${ran}`}` : `，${ran}`}`;
}

/**
 * pass_volume of delivery.json. Every workbook that ran is in it with its test execution (run, job, plan_run), its digest and its cases, so that each delivered case can be proved at the Hub whatever file holds
 * it. `kept`: where the work folder keeps the workbooks that went to the devices, by test execution. A file that is put together is told by `composed_of`, each entry `in` the file that has its cases.
 */
export function passVolumeOf(delivered: Delivered, items: readonly string[], kept: ReadonlyMap<string, string>): Record<string, unknown> | null {
  const { workbooks, refused } = delivered, only = workbooks.length === 1 ? workbooks[0]! : undefined, more = { ...(refused ? { refused } : {}) };
  const ran = ({ run, job, plan_run, sha256: digest, items: cases }: Dispatch) => ({ sha256: digest, run, job, plan_run, items: cases }), moved = (one: DeliveredWorkbook) => (one.moved.length ? { moved_tail: one.moved } : {});
  if (!workbooks.length) return null;
  if (only?.from.length === 1) return { file: only.file, ...ran(only.from[0]!), items, ...moved(only) };
  if (!composedFiles(delivered).length) return { workbooks: workbooks.map(({ file, from }) => ({ file, ...ran(from[0]!) })), runs: workbooks.map(({ from }) => from[0]!.run), items, ...more };
  return {
    ...(only ? { file: only.file, sha256: only.sha256, ...moved(only) } : { files: workbooks.map((one) => ({ file: one.file, sha256: one.sha256, items: one.items, executed_as_whole: one.from.length === 1, ...moved(one) })) }), items, executed_as_whole: false,
    composed_of: workbooks.flatMap(({ file, from }) => from.map((one) => ({ in: file, ...ran(one), ...(kept.has(one.run) ? { executed: kept.get(one.run)! } : {}) }))), ...more,
  };
}
