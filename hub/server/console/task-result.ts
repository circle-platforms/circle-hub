// What a task was about and what came of it, in the words every page uses: the object's own name, how many of its items have a
// result, what the checks said, what a lookup found. Recorded facts only; what they mean for the conversation the task was done
// in is not the Hub's to say, so nothing here is a warning.
import type { RunStatistics } from '../../ports.ts';
import { SOURCE_ABSENCE_GENERATOR } from '../../records/api.ts';
import { DEFAULT_ITEM_LABEL } from '../claims.ts';
import { itemLabelOf } from '../item-label.ts';
import type { PageContext } from './context.ts';
import { taskState } from './status.ts';
import { taskTitle, type TaskRow } from './tasks.ts';
import { count } from './ui.ts';

type Run = TaskRow['run'];
const NAMES_SHOWN = 2, MAX_KNOWN = 4096;

// ---------------------------------------------------------------- what it was about

/** A number of the Hub's own inside recorded words says nothing to a reader. */
export const withoutNumbers = (text: string): string => text.replace(/\s*\b(?:run|res|usr|job)_[0-9a-z]{20,}/g, '').trim();
export const named = (names: readonly string[]): string => names.length > NAMES_SHOWN ? `${names.slice(0, NAMES_SHOWN).join('、')} 等 ${count(names.length)} 项` : names.join('、');

/** What an unknown lacks, without the numbers of its item and its check in front: a page says those by their names. */
export function lacking({ item, requirement, missing }: { item?: string; requirement?: string; missing: string }): string {
  const head = `${item} / ${requirement}：`;
  return missing.startsWith(head) ? missing.slice(head.length) : missing;
}

/** A run that judges nothing: it only read what it was asked for. */
export const isLookup = (run: Pick<Run, 'requirements' | 'items'>): boolean => run.requirements.length === 0 && run.items.length === 0;

/** A source's own name and its identity in the system it came from. A label that only quotes the identity is no name. */
export function sourceNames(source: Run['sources'][number]): { name?: string; at?: string } {
  const identity = source.external?.replace(/@[0-9a-f]{64}$/, '');
  return source.label !== undefined && (identity === undefined || !source.label.includes(identity)) ? { name: source.label, ...(identity === undefined ? {} : { at: identity }) } : { name: identity };
}

/** The objects a run was given, by their own names. A document of the Hub's own is not what the run was about. */
function objectsOf(run: Run): string[] {
  const given = run.sources.filter((source) => source.slot !== undefined && source.external?.startsWith('doc:') !== true);
  const subjects = given.filter((source) => source.role === 'subject');
  const names = (subjects.length > 0 ? subjects : given).map((source) => sourceNames(source).name);
  return [...new Set(names.filter((name): name is string => name !== undefined && name !== ''))];
}

const itemsOf = (run: Run): string[] => [...new Set(run.items.map((item) => withoutNumbers(item.label)).filter(Boolean))];

/** What a task was about and what was done to it. The kind is left out where the workflow's name is all there is to say. */
export function taskNames(run: Run, titles: ReadonlyMap<string, string>): { name: string; kind?: string } {
  const workflow = taskTitle(run, titles), objects = objectsOf(run), names = objects.length > 0 ? objects : itemsOf(run);
  return names.length === 0 ? { name: workflow } : { name: named(names), kind: workflow };
}

/** Several tasks in one phrase, for a title that stands alone: items without an object need their workflow's name before them, and it is said once. */
export function tasksPhrase(runs: readonly Run[], titles: ReadonlyMap<string, string>): string {
  const groups = Map.groupBy(runs, (run) => (objectsOf(run).length > 0 ? '' : taskTitle(run, titles)));
  return [...groups].map(([workflow, own]) => {
    const names = [...new Set(own.flatMap((run) => (workflow === '' ? objectsOf(run) : itemsOf(run))))];
    return workflow === '' ? named(names) : names.length === 0 ? workflow : `${workflow}：${named(names)}`;
  }).join('；');
}

// ---------------------------------------------------------------- what came of it

const CHECKED_ABSENT = new Map<string, boolean>();

/** Which of these bound originals record that the object does not exist in its system. A record never changes, so each is read once. */
export async function absentOf(ctx: PageContext, digests: readonly string[]): Promise<ReadonlySet<string>> {
  if (CHECKED_ABSENT.size > MAX_KNOWN) CHECKED_ABSENT.clear();
  const unread = [...new Set(digests)].filter((digest) => !CHECKED_ABSENT.has(digest));
  if (unread.length > 0) {
    const records = await ctx.deps.records.store.getMany<{ origin?: { generated?: { generator?: string } } }>(unread);
    for (const [digest, record] of records) CHECKED_ABSENT.set(digest, record.body.origin?.generated?.generator === SOURCE_ABSENCE_GENERATOR);
  }
  return new Set(digests.filter((digest) => CHECKED_ABSENT.get(digest) === true));
}

export const NO_SUCH = '来源里没有这份资料';

/** What the workflow of a run calls its items, else 条目. */
export const itemWord = async (ctx: PageContext, run: Pick<Run, 'pack_digest' | 'pack_space'>): Promise<string> => await itemLabelOf(ctx.deps, run, () => {}) ?? DEFAULT_ITEM_LABEL;

/** An open task whose submission did not come in time. */
export const isLate = (run: Pick<Run, 'submission_due'>, statistics: RunStatistics, now: number): boolean =>
  taskState(statistics) === 'running' && run.submission_due !== undefined && Date.parse(run.submission_due) < now;
