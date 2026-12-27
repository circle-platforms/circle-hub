// The mind map that a user names by its title. The platform numbers its documents, people know them by their titles, and the directory that has both is longer than what a model reads: a program reads it, and a model only what it finds.
import { letters, sameFunction } from './specification-search.ts';
import { isRecord } from './text.ts';

/** The object of the agile platform that has every document of the directories that the Hub is set up for, with its title and the folders above it. */
export const DIRECTORY = 'agile:tree:roots';
/** What was found for a title stays in the work folder: a compile that was opened for it goes on with that mind map, whatever the directory has by then. */
export const MIND_MAP_FILE = 'mind-map.json';
/** How many mind maps are named where none is taken. */
export const MOST_OFFERED = 10;
export interface ListedMap { subject: string; title: string; folders: string[] }
export interface TitleSearch {
  schema: 'mind-map-search@1'; title: string;
  /** The one that has the title, where the directory was read whole and no other has it. */
  found?: ListedMap;
  /** Where that is not so: those that have the title, or, where none has it, those with similar ones (`alike`), the closest first. `count`: how many there are in all. */
  offered: ListedMap[]; count: number; alike?: true;
  /** The Hub could not read all of the directory: another one can have the title. */
  partly?: true;
}
const ID = /^[0-9A-Za-z_-]{1,64}$/;

/** The documents of the directory, and whether it has them all; null where it has another form. A folder without a document is listed too, and says so. */
export function listedMaps(content: string): { maps: ListedMap[]; complete: boolean } | null {
  let value: unknown;
  try { value = JSON.parse(content); } catch { return null; }
  if (!isRecord(value) || !Array.isArray(value.documents)) return null;
  const maps = value.documents.filter(isRecord).flatMap(({ id, title, ancestors, listed }) => (typeof id === 'string' && ID.test(id) && typeof title === 'string' && title.trim() && listed !== false
    ? [{ subject: `agile:mindmap:${id}`, title: title.replace(/\s+/g, ' ').trim(), folders: (Array.isArray(ancestors) ? ancestors : []).filter((one): one is string => typeof one === 'string') }] : []));
  return { maps, complete: value.complete === true };
}
/** A title as it is compared. Two are the same where they differ in nothing but capitals, the width of their signs, and blanks beside a sign that is no letter or digit of a Latin word. */
const plain = (title: string): string => title.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim().replace(/(?<![a-z0-9]) | (?![a-z0-9])/g, '');
export const sameTitle = (a: string, b: string): boolean => plain(a) === plain(b);
/** What the directory has for a title. A mind map that only has a similar one is never taken for it: to compile another than the user means costs hours, and a question a minute. The one that has it is taken also where not all of the directory was read, which is said (`partly`): of thousands of documents some always lack a title. */
export function searchTitle(title: string, { maps, complete }: { maps: readonly ListedMap[]; complete: boolean }): TitleSearch {
  const head = { schema: 'mind-map-search@1' as const, title, ...(complete ? {} : { partly: true as const }) }, same = maps.filter((one) => sameTitle(one.title, title));
  if (same.length) return { ...head, ...(same.length === 1 ? { found: same[0]!, offered: [] } : { offered: same.slice(0, MOST_OFFERED) }), count: same.length };
  const own = letters(title), apart = (one: ListedMap): number => Math.abs(letters(one.title).length - own.length);
  const alike = maps.filter((one) => own && letters(one.title).includes(own) || sameFunction([title], one.title) || sameFunction([one.title], title)).sort((a, b) => apart(a) - apart(b));
  return { ...head, offered: alike.slice(0, MOST_OFFERED), count: alike.length, ...(alike.length ? { alike: true as const } : {}) };
}
/** What was found for this title before, where the compile of the work folder was opened for it. */
export function foundBefore(kept: unknown, title: string, opened: unknown): TitleSearch | null {
  if (!isRecord(kept) || kept.schema !== 'mind-map-search@1' || typeof kept.title !== 'string' || !isRecord(kept.found) || !isRecord(opened)) return null;
  return sameTitle(kept.title, title) && kept.found.subject === opened.subject ? kept as unknown as TitleSearch : null;
}
