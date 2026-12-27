// The specifications of a mind map where the user names none: by the numbers of its requirements first, and by titles where these lead to no file. Until 3.53.0 a compile without a path had none: the title of one
// mind map had two numbers, each stood in one specification of 1,090, and neither was bound. The list of them is 118,000 characters long; it stays in a file, and only a subagent that has nothing but grep looks at it.
import { basename } from 'node:path';
import type { SubagentRoleSpec } from './subagent-roles.ts';
import { isRecord } from './text.ts';

/** The folder of the search in the work folder: the list, one path a line, what was found, and the file that the opener binds the specifications from. People keep files of their own in a work folder, and a folder "specifications" would be one of them. */
export const SEARCH_DIRECTORY = 'specification-search', LIST_FILE = 'list.txt', SEARCH_FILE = 'search.json', SPEC_FILE_NAME = 'spec.json';
/** How many paths the subagent hands back. The program reads them. */
export const MAX_PICKED = 6;

/** What the Hub takes for the name of an object has no white space, no control or format character, and "@" begins a revision in it: of 1,090 real paths 317 have a blank, and it refused each of them. */
const NOT_RAW = /[%@\p{Cc}\p{Cf}\p{Z}]/gu, STORE = 'manual:file:';
/** The name of a file of the store at the Hub, by its path in the list. */
export const externalOf = (path: string): string => STORE + path.replace(NOT_RAW, encodeURIComponent);
/** The same for a file that the user names. He writes its path as he reads it, or as the Hub has it already. */
export function externalNamed(file: string): string {
  const [, prefix, path] = /^(\w+:file:)(.*)$/su.exec(file)!;
  return prefix! + (/[\p{Cc}\p{Cf}\p{Z}]/u.test(path!) ? path!.replace(NOT_RAW, encodeURIComponent) : path!.replace(/%(?![0-9A-Fa-f]{2})/g, '%25'));
}
/** The path in such a name as people read it. */
export function pathOfExternal(external: string): string { const path = external.replace(/^\w+:file:/u, ''); try { return decodeURIComponent(path); } catch { return path; } }

/**
 * How a file was found. name: a number stands in the name of the file. title: it has the title of the requirement, and the number stands in its text. head: it was picked by its title, and the number stands at the head of its text, where
 * a specification has its own. text: the same, and the number stands further down, where it can be that of another requirement. pick: by its title alone.
 */
export type FoundBy = 'name' | 'title' | 'head' | 'text' | 'pick';
export interface FoundSpecification { path: string; name: string; /** Its bytes, as the Hub names them: a copy under another name is the same file. */ reference?: string; by: FoundBy; /** Those of the requirements that stand in its name or at the head of its text, and of one that was picked also those further down. */ numbers: string[]; /** Others that stand further down in its text. */ mentions?: string[] }
export interface Requirement {
  number: string; title?: string; /** What it is called where it stands. */ kind?: 'story' | 'defect';
  /** The requirement system was asked for its title and did not give it. */
  unread?: true;
  /** What was found for it is among the files that are told as left out, or as not read. */
  told?: true;
  /** There are a story and a defect with this number, and the title of the mind map does not tell which of them it is. */
  both?: true;
}
export interface SpecificationSearch {
  schema: 'specification-search@1'; subject: string;
  /** The user's words that it went by, as their digest: with others it begins anew. */
  words: string;
  /** Nothing is left that somebody who reads titles could find. */
  done: boolean;
  titles: string[]; numbers: Requirement[];
  /** Numbers in the title of the mind map or in the words of the user that nothing calls that of a requirement, and that lead to nothing that has a word of the title of the mind map. */
  unknown?: string[];
  /** How many paths the list has; `unread`: why there is none, or not all of them. */
  listed: number; unread?: string;
  /** The Hub gave no answer in the course of it, or could not read something this time, and some of it was not looked at. */
  broken?: true;
  /** Those that the compile is bound to, of all that were found (`candidates`). */
  found: FoundSpecification[]; candidates: FoundSpecification[];
  /** Found, and the Hub could not read them. */
  unreadable?: string[];
  /** Found by a title, and none of the numbers stands in them. */
  without?: string[];
  /** Picked by their titles, which have no word of the title of the mind map that tells something, where there is no number to go by. */
  apart?: string[];
  /** Picked by their titles and not read, for there were enough before them. */
  unasked?: string[];
  /** In their names one of the numbers is that of a defect, and the user or the mind map speaks of a story, or the other way round. */
  other?: string[];
  /** Older revisions of files that were found, and files found beyond what a compile can be bound to. */
  older?: string[]; over?: string[];
}
export const isSearch = (value: unknown): value is SpecificationSearch => isRecord(value) && value.schema === 'specification-search@1' && typeof value.done === 'boolean' && typeof value.words === 'string' && Array.isArray(value.found) && Array.isArray(value.candidates) && Array.isArray(value.numbers);
/** What people and the workflow are told of a search. `missing`: the numbers for which there is no specification. */
export type SearchResult = Omit<SpecificationSearch, 'schema' | 'subject' | 'words' | 'titles' | 'candidates'> & { schema: 'specification-search-result@1'; missing: string[] };
export const missingOf = ({ numbers, found }: Pick<SpecificationSearch, 'numbers' | 'found'>): string[] => numbers.map(({ number }) => number).filter((number) => !found.some((one) => one.numbers.includes(number)));
export function searchResult({ schema: _schema, subject: _subject, words: _words, titles: _titles, candidates, ...search }: SpecificationSearch): SearchResult {
  const missing = missingOf(search), told = (number: string): boolean => candidates.some((one) => one.numbers.includes(number)) || [...search.unreadable ?? [], ...search.other ?? []].some((name) => hasNumber(name, number));
  return { ...search, found: search.found.map(({ reference: _reference, ...one }) => one), numbers: search.numbers.map((row) => (missing.includes(row.number) && told(row.number) ? { ...row, told: true as const } : row)), schema: 'specification-search-result@1', missing };
}
const RANK: readonly FoundBy[] = ['name', 'title', 'head', 'text', 'pick'];
/**
 * Of all candidates those that a compile is bound to: the best of each number first, which is one that has it in its name, then the others by how sure they are. One in which a number only stands further down is that of
 * another requirement where a file has the number as its own.
 */
export function boundOf({ numbers, candidates }: Pick<SpecificationSearch, 'numbers' | 'candidates'>, most: number): { found: FoundSpecification[]; over: string[] } {
  const own = (number: string): boolean => candidates.some((one) => one.by !== 'text' && one.numbers.includes(number));
  const rated = candidates.filter((one) => one.by !== 'text' || !one.numbers.every(own)).map((one, at) => ({ one, at })).sort((a, b) => RANK.indexOf(a.one.by) - RANK.indexOf(b.one.by) || a.at - b.at).map(({ one }) => one);
  const all = [...new Set([...numbers.flatMap(({ number }) => { const having = rated.filter((one) => one.numbers.includes(number)); return having.find((one) => hasNumber(one.name, number)) ?? having[0] ?? []; }), ...rated])];
  return { found: all.slice(0, most), over: all.slice(most).map(({ name }) => name) };
}
/** The result of the search that a compile was opened with, by its open record. Null where the user named the specifications, or that there be none, and where the search is not that of this mind map. */
export function resultOfBound(search: unknown, record: unknown): SearchResult | null {
  if (!isRecord(record) || record.specifications_searched !== true || !isSearch(search) || search.subject !== record.subject) return null;
  const files = search.found.map(({ path }) => externalOf(path)), bound = Array.isArray(record.spec) ? record.spec : [];
  return files.length === bound.length && files.every((file) => bound.includes(file)) ? searchResult(search) : null;
}

/** Whether a number stands in a text by itself and not as a part of a longer one. What is written before it differs: Bug 90638, Story#90638, PLM90638. */
export const hasNumber = (text: string, number: string): boolean => new RegExp(`(?<!\\d)${number}(?!\\d)`).test(text);
const HEAD_LINES = 40;
/** Whether it stands at the head of a text, where a specification has the table of its own numbers. */
export const headNumber = (text: string, number: string): boolean => hasNumber(text.split('\n').filter((line) => line.trim()).slice(0, HEAD_LINES).join('\n'), number);

// A number of five to eight digits; the shortest that a specification has in its name as that of a requirement has five. One with a dot is that of a version or an address. The gaps have an end, for a text can have a line of
// thousands of signs.
const NUMBER = String.raw`(\d{5,8})(?!\d|\.\d)`, GAP = String.raw`[\s#:：._（(【\[/-]{0,8}`, CALLED = String.raw`${GAP}(?:ID|编号|单号|单|号)?(?:是|为)?${GAP}`, JOINED = String.raw`[)）】\]]?[ \t]{0,8}[、/和及与跟或&+][ \t]{0,8}`;
const MARKED = new RegExp(String.raw`((?<![A-Za-z])(?:PLM|STORY|BUG|ISSUE|REQ)|需求|缺陷|规格书|#)${CALLED}${NUMBER}`, 'giu'), NEXT = new RegExp(String.raw`^${JOINED}${NUMBER}`, 'iu'), BARE = new RegExp(String.raw`(?<![\d.A-Za-z])${NUMBER}`, 'gu');
// Where the word has a number behind it, it speaks of that one.
const BEHIND = new RegExp(String.raw`(?<![\d.A-Za-z])${NUMBER}[ \t]{0,8}(?:号|这个|那个|这条|那条|的)?[ \t]{0,8}(需求|缺陷|规格书)(?!${CALLED}\d)`, 'gu');
// What can be the unit of an amount and just as well the beginning of the name of a function, as in the words for log, route and page. A number before it is not taken for that of a requirement until what it leads to shows it.
const UNIT = /^\s{0,8}(?:[年月日条个位次份秒台路倍字行页元万亿%]|并发|连接|会话|端口|用户|[KMGT]?B\b|(?:[KMGT]?[BP]|[QCTR])ps\b|[mu]?s\b|conn|session)/iu, DATE = /^(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:[0-2]\d|3[01])?$/;
const MAP = String.raw`(?:脑图|mind\s?maps?)`, ROW = String.raw`\d{5,8}(?:${JOINED}\d{5,8}){0,20}(?!\d)`, OF_MAP = [new RegExp(String.raw`${MAP}${CALLED}(${ROW})`, 'giu'), new RegExp(String.raw`(?<!\d)(${ROW})[ \t]{0,8}(?:号|的|[这那]?[两几二三四五六七八九十]{0,2}[份个张]|[这那]){0,3}[ \t]{0,8}${MAP}(?!${CALLED}\d)`, 'giu')];
/** `kind`: what the word beside it calls it. Stories and defects are numbered each by themselves, so that one number can be that of both. */
export interface Numbered { number: string; from: 'marked' | 'title' | 'words'; kind?: 'story' | 'defect'; /** What stands behind it can be its unit. */ amount?: true }
/**
 * The numbers in the title of a mind map and in the words of the user. marked: one that stands there as the number of a requirement, PLM90638 or 需求 90638, also a second one joined to such a one. title and words: another one
 * there, which can be that of a requirement ("90554-...") and just as well a port or a build: what it leads to has to show that. `without`: those that are known to be something else, as that of the mind map. The user can name
 * a mind map too, this one or others: they are numbered in the same range as requirements, and what he calls that of a mind map is none of a requirement.
 */
export function requirementNumbers(titles: readonly string[], words: string, without: readonly string[] = []): Numbered[] {
  const kindOf = (word: string): Numbered['kind'] => (/^(?:bug|缺陷)$/i.test(word) ? 'defect' : /^(?:story|req|需求)$/i.test(word) ? 'story' : undefined), maps = OF_MAP.flatMap((of) => [...words.matchAll(of)].flatMap((hit) => hit[1]!.match(/\d+/g)!));
  // "#" and a word behind the number say less than what is directly beside it, and before a unit only PLM, Story and the like are plain.
  const markedIn = (text: string, own: readonly string[]) => [
    ...[...text.matchAll(MARKED)].flatMap((hit) => {
      const word = hit[1]!, all: Array<{ number: string; kind: Numbered['kind']; weak?: boolean }> = [];
      let rest = text.slice(hit.index + hit[0].length);
      all.push({ number: hit[2]!, kind: kindOf(word), weak: !/^[a-z]/i.test(word) && UNIT.test(rest) });
      for (let next = NEXT.exec(rest); next; next = NEXT.exec(rest)) { rest = rest.slice(next[0].length); if (!UNIT.test(rest) && !DATE.test(next[1]!)) all.push({ number: next[1]!, kind: kindOf(word) }); }
      return word === '#' ? all.filter(({ number }) => !own.includes(number)) : all;
    }), ...[...text.matchAll(BEHIND)].map((hit) => ({ number: hit[1]!, kind: kindOf(hit[2]!), weak: false })).filter(({ number }) => !own.includes(number))].filter(({ number }) => number.length !== 8 || !DATE.test(number));
  const marked = [...titles.flatMap((title) => markedIn(title, [])), ...markedIn(words, maps)];
  const bare = (texts: readonly string[]) => texts.flatMap((text) => [...text.matchAll(BARE)].map((hit) => ({ number: hit[1]!, amount: UNIT.test(text.slice(hit.index + hit[0].length)) }))).filter(({ number }) => !DATE.test(number)), inTitle = bare(titles), inWords = bare([words]).filter(({ number }) => !maps.includes(number));
  return [...new Set([...marked, ...inTitle, ...inWords].map(({ number }) => number))].filter((number) => !without.includes(number)).map((number) => {
    const said = marked.filter((one) => one.number === number), called = said.some(({ weak }) => !weak), [kind, second] = new Set(said.flatMap((one) => one.kind ?? [])), plain = [...inTitle, ...inWords].filter((one) => one.number === number);
    return { number, from: called ? 'marked' : inTitle.some((one) => one.number === number) ? 'title' : 'words', ...(kind !== undefined && second === undefined ? { kind } : {}), ...(!said.length && plain.every(({ amount }) => amount) ? { amount: true as const } : {}) };
  });
}
/** Whether the name of a file calls a number that of the other kind: a story where a defect is meant, or a defect where a story is. */
export const namesOther = (name: string, number: string, kind: Numbered['kind']): boolean => kind !== undefined && new RegExp(String.raw`(?:${kind === 'defect' ? String.raw`(?<![A-Za-z])st(?:or|ro)y|需求` : String.raw`(?<![A-Za-z])bug|缺陷`})${CALLED}${number}(?!\d)`, 'iu').test(name);

/** The name of a specification as people know it: that of its file. */
export const titleOf = (path: string): string => basename(path.replaceAll('\\', '/')).replace(/\.[A-Za-z0-9]{1,5}$/, '');
/** The letters and digits of a text, in one form. */
export const letters = (text: string): string => [...text.normalize('NFKC').toLowerCase()].filter((c) => /[\p{L}\p{N}]/u.test(c)).join('');
/** The length of the longest run of letters that two texts share. */
function shared(a: string, b: string): number {
  let row = new Array<number>(b.length + 1).fill(0), longest = 0;
  for (const c of a) { const next = [0]; for (let j = 0; j < b.length; j++) { const n = c === b[j] ? row[j]! + 1 : 0; next.push(n); if (n > longest) longest = n; } row = next; }
  return longest;
}
const SAME_LEAST = 8, SAME_PART = 0.8, FUNCTION_LEAST = 4;
/** Whether a text has one of these titles as good as whole, without the numbers and what calls them so. The words of a title can all be those of any requirement, as "支持显示XY状态", and the title itself is that of a function all the same. */
export const sameFunction = (titles: readonly string[], text: string): boolean => titles.some((title) => { const own = letters(title.replace(/(?<![A-Za-z])(?:PLM|STORY|BUG|ISSUE|REQ)(?![A-Za-z])|\d{5,}/giu, ' ')); return own.length >= FUNCTION_LEAST && shared(own, letters(text)) >= (own.length < SAME_LEAST ? 1 : SAME_PART) * own.length; });
/** The paths whose name has the title of a requirement. A title begins with a mark of its customer in brackets, and a name with that of its folder; both are left out of the comparison by its length. */
export function samePaths(title: string, paths: readonly string[]): string[] {
  const words = letters(title.replace(/^\s*(?:[【\[(（][^】\])）]*[】\])）]\s*)+/, ''));
  if (words.length < SAME_LEAST) return [];
  const rated = paths.map((path) => ({ path, length: shared(words, letters(titleOf(path))) })), best = Math.max(0, ...rated.map((one) => one.length));
  return best >= Math.max(SAME_LEAST, SAME_PART * words.length) ? rated.filter((one) => one.length === best).map((one) => one.path) : [];
}


const REVISION = /[\s._-]*(?<![A-Za-z])v(\d+(?:[._]\d+)*)[\s._-]*$/i;
/** Of files that differ in nothing but the revision at the end of their names, the newest: "... .v1.3" before "... .v1.1" and before the one without. */
export function newestOf(paths: readonly string[]): { newest: string[]; older: string[] } {
  const rows = [...new Set(paths)].map((path) => { const name = titleOf(path), revision = REVISION.exec(name)?.[1]?.split(/[._]/).map(Number) ?? []; return { path, base: path.slice(0, path.length - basename(path).length) + letters(name.replace(REVISION, '')), revision }; });
  const newer = (a: readonly number[], b: readonly number[]): boolean => { for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? -1) !== (b[i] ?? -1)) return (a[i] ?? -1) > (b[i] ?? -1); return false; };
  const older = rows.filter((row) => rows.some((other) => other.base === row.base && newer(other.revision, row.revision))).map(({ path }) => path);
  return { newest: rows.map(({ path }) => path).filter((path) => !older.includes(path)), older };
}

const plainPath = (path: string): string => path.normalize('NFKC').replace(/\s+/gu, ' ').trim();
/** The path of the list that somebody copied from it. Some have two blanks in a row, or one that is no plain blank and cannot be told from it, and grep puts the number of the line in front. */
export function asListed(given: string, paths: ReadonlySet<string>): string | undefined {
  const copied = given.split('\t')[0]!;
  if (paths.has(copied)) return copied;
  const plain = plainPath(copied.trim().replace(/^(?:\S*\.txt:)?(?:\d+:)?(?:\.?\/)*/, '')), alike = [...paths].filter((path) => plainPath(path) === plain);
  return alike.length === 1 ? alike[0] : undefined;
}

/** The files of the list that the Hub gives of the folders of specifications, and whether it has them all. */
export function listedPaths(content: string): { paths: Array<{ path: string; title?: string }>; complete: boolean } | null {
  let value: unknown;
  try { value = JSON.parse(content); } catch { return null; }
  if (!isRecord(value) || !Array.isArray(value.files)) return null;
  return { paths: value.files.filter(isRecord).flatMap((row) => (typeof row.path === 'string' && row.path && !/[\r\n]/.test(row.path) ? [{ path: row.path, ...(typeof row.title === 'string' && row.title.trim() && row.title.trim() !== row.name ? { title: row.title.replace(/\s+/g, ' ').trim() } : {}) }] : [])), complete: value.complete !== false };
}

/** Words that tell nothing of a function: those of the systems of requirements, and of any sentence. */
const NO_WORDS = new Set(['plm', 'story', 'bug', 'issue', 'req', 'and', 'for', 'new', 'the', 'with', 'from', 'not']), NO_HAN = /支持|需要|需求|功能|主线|优化|新增|配置|显示|基于|通过|根据|模块|设备/g;
/** `COMMON`: an English word in so many of all paths, and in more than `COMMON_LEAST`, is one of every name there, as "spec" is. */
const HOLDING_LINES = 30, HAN = 4, COMMON = 0.1, COMMON_LEAST = 20;
/** What a line of the list has for a title. */
const titleText = (line: string): string => { const [path = '', title = ''] = line.split('\t'); return `${titleOf(path)} ${title}`.normalize('NFKC').toLowerCase(); };
/** How an English word stands in a text as a word of its own: "cli" is no word of "client". Behind a digit another word can begin. */
const asWord = (word: string): RegExp => new RegExp(`(?<![a-z])${word}${/[a-z]$/.test(word) ? 's?(?![a-z])' : ''}`);
/** The words of these titles by which a specification can be known: English ones of three letters and more, in any capitals, and every four Chinese characters in a row. `lines`: the list, which shows what is in every name. */
export function wordsOf(titles: readonly string[], lines: readonly string[]): { english: string[]; han: string[] } {
  const texts = lines.map(titleText), plain = titles.map((title) => title.normalize('NFKC').toLowerCase()), most = Math.max(COMMON_LEAST, COMMON * lines.length);
  const english = [...new Set(plain.flatMap((title) => title.match(/[a-z][a-z0-9]{2,}/g) ?? []))].filter((word) => !NO_WORDS.has(word.replace(/\d+$/, '')) && texts.filter((text) => asWord(word).test(text)).length < most);
  const runs = plain.flatMap((title) => title.replace(NO_HAN, ' ').match(new RegExp(`\\p{Script=Han}{${HAN},}`, 'gu')) ?? []);
  return { english, han: [...new Set(runs.flatMap((run) => { const signs = [...run]; return signs.slice(HAN - 1).map((_, at) => signs.slice(at, at + HAN).join('')); }))] };
}
/** The lines of the list that hold one of these English words, those with the most of them first. A name has Quill where the title has QUILL, and grep finds neither by the other. */
export function linesHolding(english: readonly string[], lines: readonly string[]): string[] {
  const words = english.map(asWord);
  return lines.map((line) => { const text = titleText(line); return { line, held: words.filter((word) => word.test(text)).length }; }).filter(({ held }) => held).sort((a, b) => b.held - a.held).map(({ line }) => line);
}
/** Whether a title has one of these words. */
function holdsWord({ english, han }: ReturnType<typeof wordsOf>, title: string): boolean {
  const text = title.normalize('NFKC').toLowerCase(), signs = text.replace(NO_HAN, ' ');
  return english.some((word) => asWord(word).test(text)) || han.some((four) => signs.includes(four));
}
/**
 * Whether the title in this line has one of these words. A specification that was picked by its title alone is bound only then: for a title that has none, a subagent handed back two to four that had nothing to do with it,
 * and one that does not belong to the mind map is worse than none.
 */
export const sharesWord = (words: ReturnType<typeof wordsOf>, line: string): boolean => holdsWord(words, titleText(line));
/** The same of the title of a requirement. */
export const titleShares = (words: ReturnType<typeof wordsOf>, title: string): boolean => holdsWord(words, title);
/**
 * The title that a number stands for, of those that the requirement system gives to it (`given`: that of the story and that of the defect). `words`: those of the title of the mind map. Stories and defects are numbered each by
 * themselves: where both have the number under different titles, the one with a word of the mind map is meant, and neither where that does not tell them apart.
 */
export function titleOfNumber(given: readonly string[], words: ReturnType<typeof wordsOf>): { title?: string; both?: true } {
  const titles = given.filter((title, at) => given.findIndex((other) => letters(other) === letters(title)) === at), alike = titles.filter((title) => holdsWord(words, title));
  return titles.length > 1 ? alike.length === 1 ? { title: alike[0]! } : { both: true } : titles.length ? { title: titles[0]! } : {};
}

export const SPECIFICATION_FINDER: Pick<SubagentRoleSpec, 'agentName' | 'description' | 'tools' | 'maxTurns' | 'body'> = {
  agentName: 'specification-finder',
  description: 'Pick the specifications of what a test mind map tests by their titles, out of a list of paths. Dispatched once by compile-flow (workflows/compile-flow.js) where the user names none and the numbers do not lead to them all.',
  tools: ['grep'],
  maxTurns: 15,
  body: `You are specification-finder. Your task names a file with the paths of all specifications, one a line, which lie in the store of the manuals and not in your work folder, and gives the title of a test mind map, the titles of its requirements where they are known, and what the user asked for. You pick the specifications that describe what the mind map tests.

The name of the file at the end of a path is the title of the specification. It is in Chinese or in English, and it can name the function in other words than the mind map does. grep finds lines in the file; it tells capitals from small letters, and prints a part of the lines where there are many.

You hand back up to ${MAX_PICKED} paths, each copied from the list as it stands there, the likeliest first, and none where no title names what the mind map tests. The task says what becomes of them. You read no other file and run no command, and nobody answers a question here.`,
};
/** The task of the subagent. `words`: what the user asked for. `lines`: the list. `most`: how many a compile is bound to. */
export function finderTask(search: Pick<SpecificationSearch, 'titles' | 'numbers' | 'listed' | 'found' | 'unknown'>, words: string, lines: readonly string[], most: number): string {
  const missing = missingOf(search), open = search.numbers.filter(({ number }) => missing.includes(number)), { english } = wordsOf([...search.titles, ...open.flatMap(({ title }) => title ?? [])], lines), holding = linesHolding(english, lines);
  return [`The list: ${SEARCH_DIRECTORY}/${LIST_FILE}, ${search.listed} lines.`, `The title of the mind map: ${search.titles.join(' / ') || 'not known'}`,
    ...(open.length ? ['Its requirements for which no specification is found yet:', ...open.map(({ number, title }) => `- ${number}${title === undefined ? '' : `: ${title}`}`)] : []),
    ...(words.trim() ? ['What the user asked for:', words.trim()] : []),
    ...(holding.length ? [`Paths that hold a word of these titles, capitals or not (${holding.length} in all, those with the most first${holding.length > HOLDING_LINES ? `; the first ${HOLDING_LINES}` : ''}):`, ...holding.slice(0, HOLDING_LINES)] : [english.length ? `No path holds a word of these titles, capitals or not: ${english.join(', ')}.` : 'These titles have no English word that is rare enough in the list to go by.']),
    open.length ? `What becomes of the paths that you hand back: a program reads each file, and the compile is bound to those in whose text one of these numbers stands: ${missing.join(', ')}.`
      : `What becomes of the paths that you hand back: ${search.unknown?.length ? `where one of these numbers stands in the name or at the head of a file, the compile is bound to such files alone: ${search.unknown.join(', ')}. Nothing has shown that they are numbers of requirements. Where none does, the first` : 'there is no number to check them by. The first'} ${most} that can be read and share a word with the title of the mind map are bound to the compile as they are, and what they say counts more than the manual.`].join('\n');
}
