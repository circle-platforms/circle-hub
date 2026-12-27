// The English of sentences that a program writes in Chinese (decision 407), as message catalogues have it: the Chinese sentence is the key,
// with {0}, {1} … for what is filled in, in the order of the source. The Hub has one for its own sentences (hub/server/english/), a pack
// one for those of its functions (tables/english.json). A catalogue is for showing: nothing is decided on a sentence, Chinese or English.
// Pure.
import { z } from 'zod';
import { AXES } from '../generated/vocabulary.ts';
import { isEnglish, quoted } from './english.ts';

/** The English of each sentence, by the sentence. */
export type Catalogue = Readonly<Record<string, string>>;

/** Where a pack keeps the English of what its functions say. */
export const PACK_ENGLISH = 'tables/english.json';
export const PackEnglish = z.strictObject({ schema: z.literal('english@1'), sentences: z.record(z.string().min(1), z.string().min(1)) });

const HAN = /[\u3400-\u9fff]/gu;
const han = (text: string): number => text.match(HAN)?.length ?? 0;
/** What a program fills in; two that stand side by side are one insertion, since nothing in the text tells them apart. */
const HOLES = /(?:\{\d+\})+/g;
/** A sentence is short; a longer text is somebody's document. */
const LONGEST = 4000;
/** A frame with less fixed text than this fits anybody's words; inside another sentence of the program one character is enough. */
const LEAST_FIXED = 2;
/**
 * A frame with little fixed text, as “{0} 和 {1}”, stands in what anybody writes too: it counts only where nothing in it is left to a
 * quotation. From NAMING on that may be a name, from STRONG on anything. A mark or a word in Latin letters counts as two characters.
 */
const NAMING = 3, STRONG = 4;
const strength = (fixed: string): number => han(fixed) + 2 * (fixed.match(/[，；：。（）“”→]|[A-Za-z]{3,}/g)?.length ?? 0);
const isName = (text: string): boolean => text.length <= 20 && !/[，；：。、]/.test(text);
/** So many entries that fit a text are compared. */
const COMPARED = 6;
/** Outside an error or a note, a text is a sentence of the program only when this much of it is: a word like 未知 may be anybody's. */
const OWN_CHARACTERS = 6;
/** One that begins with somebody's title, or holds a sentence that is not known, is the program's when so many of its characters are for each that is not. */
const MOSTLY = 2;
/** So many sentences that a program joined are tried as one entry: an entry may hold a semicolon itself. */
const PARTS_OF_ONE = 6;
/** So many places from the end of a text are tried as the beginning of a piece that stands behind another. */
const PIECES = 24;
/** So many places are tried for the fixed pieces of one frame in one text. */
const PLACES = 64;
/** A text that needs more lookups than this is nobody's sentence: what is found by then stands. */
const LOOKUPS = 2000;
/** What was found is kept for the next text, since an answer says the same of many items; so much of it, then it starts again. */
const KEPT = 20_000;

interface Template {
  /** The fixed pieces of the Chinese, before, between and after what is filled in. */
  readonly pieces: readonly string[];
  readonly holes: readonly string[];
  readonly english: string;
  readonly weight: number;
  readonly strength: number;
}

/** The two characters side by side in a text that begin at a place, or the one that stands alone at its end. */
const pairsOf = (text: string): string[] => Array.from({ length: Math.max(1, text.length - 1) }, (_, i) => text.slice(i, i + 2));

/** The templates of a catalogue by the pair of characters of their fixed text that the fewest others have: a text is compared with those whose pair it has. */
function templatesOf(entries: Catalogue): ReadonlyMap<string, readonly Template[]> {
  const templates: Template[] = [], held = new Map<string, number>();
  for (const [chinese, english] of Object.entries(entries)) {
    const holes = chinese.match(HOLES);
    if (holes === null) continue;
    const pieces = chinese.split(HOLES), fixed = pieces.join('');
    if (han(fixed) === 0) continue;
    templates.push({ pieces, holes, english, weight: han(fixed), strength: strength(fixed) });
    for (const pair of new Set(pieces.filter((piece) => piece !== '').flatMap(pairsOf))) held.set(pair, (held.get(pair) ?? 0) + 1);
  }
  const byPair = new Map<string, Template[]>();
  for (const template of templates) {
    const pair = template.pieces.filter((piece) => piece !== '').flatMap(pairsOf).reduce((rarest, other) => (held.get(other)! < held.get(rarest)! ? other : rarest));
    const list = byPair.get(pair);
    if (list === undefined) byPair.set(pair, [template]); else list.push(template);
  }
  return byPair;
}

/** The words of the vocabulary, as they are filled into a sentence: the code of a value or of an axis, read as words. */
const WORDS: ReadonlyMap<string, string> = (() => {
  const words = new Map<string, string>();
  const add = (name: string | undefined, code: string): void => { if (name !== undefined && !words.has(name)) words.set(name, code.replaceAll('_', ' ')); };
  const axes = Object.entries(AXES) as ReadonlyArray<[string, { label: string; ui?: string; values: ReadonlyArray<{ code: string; label: string; ui?: string }> }]>;
  for (const [, axis] of axes) for (const { code, label, ui } of axis.values) { add(label, code); add(ui, code); }
  for (const [name, axis] of axes) { add(axis.label, name); add(axis.ui, name); }
  return words;
})();

/** The word of a category that a refusal begins with (formatCallError), as formatCallErrorEnglish says it. */
const CATEGORIES: Catalogue = Object.fromEntries(AXES.call_error_category.values.map(({ code, label }) => [`${label}：{0}`, `${code[0]!.toUpperCase()}${code.slice(1).replaceAll('_', ' ')}: {0}`]));

const MARKS: Readonly<Record<string, string>> = { '、': ', ', '，': ', ', '；': '; ', '：': ': ', '。': '. ', '（': ' (', '）': ')', '｜': ' | ', '・': ' · ' };
const SENTENCE_ENDS = '。；';
/** Where only the marks are Chinese: a list of names, a path in brackets. */
const plain = (value: string): string => value.replace(/[、，；：。（）｜・]/g, (mark) => MARKS[mark]!).trimEnd();

/** Whether a value closes each bracket that it opens, and no other. */
function closes(value: string): boolean {
  let depth = 0;
  for (const character of value) if (character === '（') depth++; else if (character === '）' && --depth < 0) return false;
  return depth === 0;
}

/** What stands in the holes of a template, or null when the text is not this sentence. A name with brackets of its own keeps them: “a（b）（c）” is “{0}（{1}）” with “a（b）” and “c”. */
function filled({ pieces }: Template, text: string): string[] | null {
  const first = pieces[0]!, last = pieces.at(-1)!;
  const end = text.length - last.length;
  if (end < first.length || !text.startsWith(first) || !text.endsWith(last)) return null;
  let tries = PLACES;
  /** The values from a place on, before the i-th piece and those behind it: each piece at its first place, or where `closed` at the first that lets every value close its brackets. */
  const from = (at: number, i: number, closed: boolean): string[] | null => {
    const piece = pieces[i]!, fits = (value: string): boolean => !closed || closes(value);
    if (i === pieces.length - 1) return fits(text.slice(at, end)) ? [text.slice(at, end)] : null;
    for (let next = text.indexOf(piece, at); next >= 0 && next + piece.length <= end && tries-- > 0; next = text.indexOf(piece, next + 1)) {
      const value = text.slice(at, next), rest = fits(value) ? from(next + piece.length, i + 1, closed) : null;
      if (rest !== null) return [value, ...rest];
      if (!closed) break;
    }
    return null;
  };
  const values = from(first.length, 1, false);
  return values === null || values.every(closes) ? values : from(first.length, 1, true) ?? values;
}

/** Where one of the marks stands outside the quotations and the brackets of a text. Where the brackets do not close, only the quotations count. */
function placesOf(text: string, marks: string, brackets = true): number[] {
  const places: number[] = [];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const character = text[i]!;
    if (character === '”' || (brackets && character === '）')) depth = Math.max(0, depth - 1);
    else if (depth === 0 && marks.includes(character)) places.push(i);
    if (character === '“' || (brackets && character === '（')) depth++;
  }
  return depth > 0 && brackets ? placesOf(text, marks, false) : places;
}

/** The parts of a text between such marks: the start and the end of each. */
function cuts(text: string, marks: string): Array<readonly [number, number]> {
  const ends = [...placesOf(text, marks), text.length];
  return ends.map((end, i) => [i === 0 ? 0 : ends[i - 1]! + 1, end] as const).filter(([from, to]) => text.slice(from, to).trim() !== '');
}

/** `weight`: the Chinese characters that are the program's. `foreign`: those that are left as a quotation. `whole`: it is made of sentences of the program alone. */
interface Found { readonly english: string; readonly weight: number; readonly foreign: number; readonly whole: boolean }

const foreign = (text: string): Found => ({ english: quoted(text), weight: 0, foreign: han(text), whole: false });
const isQuotation = (found: Found): boolean => found.weight === 0 && found.foreign > 0;
/** A value without a Chinese word: as it is, with the marks of English. */
const isPlain = (text: string): boolean => han(text) === 0 || isEnglish(text);
const asIs = (text: string): Found => ({ english: isEnglish(text) ? text : plain(text), weight: 0, foreign: 0, whole: true });
const sumOf = (parts: readonly Found[]): { weight: number; foreign: number } => ({ weight: parts.reduce((sum, part) => sum + part.weight, 0), foreign: parts.reduce((sum, part) => sum + part.foreign, 0) });
/** The one that knows the most and leaves the least to a quotation; the earlier one where two are alike. */
const better = (a: Found | null, b: Found | null): Found | null => (a === null ? b : b === null || a.weight - a.foreign >= b.weight - b.foreign ? a : b);
const best = (ways: ReadonlyArray<Found | null>): Found | null => ways.reduce(better, null);
/** The first way that leaves nothing to a quotation, else the best of them: the later ones cost more. */
function first(...ways: ReadonlyArray<() => Found | null>): Found | null {
  let found: Found | null = null;
  for (const way of ways) {
    found = better(found, way());
    if (found !== null && found.foreign === 0 && found.whole) break;
  }
  return found;
}

/** With a capital letter, as a sentence begins, unless its first word is a name: an id, a field, a word that the Chinese has too. */
function begun(english: string, chinese: string): string {
  const first = /^[a-z][\w@/-]*(?:\.[\w@/-]+)*/.exec(english)?.[0];
  return first === undefined || !/^[a-z]+$/.test(first) || new RegExp(`(?<![\\w-])${first}(?![\\w-])`).test(chinese) ? english : english[0]!.toUpperCase() + english.slice(1);
}

/**
 * The English of a text by a catalogue, or undefined when the text is not in it. `own` says that the field holds a sentence of the
 * program whatever it is, as the message of an error does; anywhere else the text must be the program's, and more than a word.
 */
export type InEnglish = (text: string, own?: boolean) => string | undefined;

const CATEGORY = new RegExp(`^(?:${AXES.call_error_category.values.map(({ label }) => label).join('|')})：`);

/** An entry that begins or ends with the mark that joins it to another is found without this mark too: a text is cut at its marks. So is one without the category it begins with, which an answer says for itself. */
function withoutMarks(catalogue: Catalogue): Catalogue {
  const out: Record<string, string> = {};
  for (const [chinese, english] of Object.entries(catalogue)) {
    if (CATEGORY.test(chinese)) out[chinese.replace(CATEGORY, '')] = begun(english.replace(/^[A-Z][a-z]+(?: [a-z]+)*: /, ''), chinese);
    const bare = chinese.replace(/^[。；，]/, '').replace(/[。；，]$/, '');
    if (bare === chinese || bare === '') continue;
    const said = english.replace(chinese.startsWith(bare) ? /^$/ : /^[.;,]\s*/, '').replace(chinese.endsWith(bare) ? /^$/ : /[.;,:]?\s*$/, '');
    if (said !== '') out[bare] = said;
  }
  return out;
}

export function sentencesOf(catalogue: Catalogue): InEnglish {
  const ENTRIES: Catalogue = { ...CATEGORIES, ...withoutMarks(catalogue), ...catalogue };
  const TEMPLATES = templatesOf(ENTRIES);
  const kept = new Map<string, Found | null>();
  let lookups = 0;

  const once = (key: string, find: () => Found | null): Found | null => {
    if (!kept.has(key)) { kept.set(key, null); kept.set(key, find()); }
    return kept.get(key)!;
  };
  const exact = (part: string): Found | null => (Object.hasOwn(ENTRIES, part) ? { english: ENTRIES[part]!, weight: han(part), foreign: 0, whole: true } : null);
  const word = (part: string): Found | null => { const own = WORDS.get(part); return own === undefined ? null : { english: own, weight: 0, foreign: 0, whole: true }; };

  /** One sentence with what was filled in. `inside`: it stands in another sentence of the program; `field`: it is one of the fields of a line. */
  const sentence = (part: string, inside = false, field = false): Found | null => exact(part) ?? once(`${field ? 'f' : inside ? 'i' : 's'}${part}`, () => {
    if (++lookups > LOOKUPS) return null;
    const ways: Array<{ template: Template; values: string[]; reaches: boolean }> = [], seen = new Set<string>();
    for (let at = 0; at < part.length; at++) for (const key of [part.slice(at, at + 2), part[at]!]) {
      const templates = TEMPLATES.get(key);
      if (templates === undefined || seen.has(key)) continue;
      seen.add(key);
      for (const template of templates) {
        const values = template.weight < (inside ? 1 : LEAST_FIXED) ? null : filled(template, part);
        // A frame that begins with what is filled in reaches back over the sentence before it: any other goes first.
        if (values !== null) ways.push({ template, values, reaches: template.pieces[0] === '' && placesOf(values[0]!, '：；。').length > 0 });
      }
    }
    return first(...ways.sort((a, b) => Number(a.reaches) - Number(b.reaches) || b.template.weight - a.template.weight || a.values.length - b.values.length).slice(0, COMPARED).map(({ template, values }) => () => written(template, values, field)));
  });

  /** A template with its values, or null when it says too little for what it leaves. From the last hole to the first, so that what was filled in is not read again. */
  function written(template: Template, values: readonly string[], field = false): Found | null {
    // “ 次” is the end of what somebody wrote, and not “{0} 次” with nothing in it.
    if (template.strength < STRONG && values.every((value) => value === '')) return null;
    // The field of a line that begins with the program's word holds a name: “标签 登录”.
    const naming = field && template.pieces[0] !== '' ? LEAST_FIXED : NAMING;
    let english = template.english, weight = template.weight, left = 0, open = english.length;
    for (const [hole, value] of template.holes.map((hole, i) => [hole, values[i]!] as const).sort((a, b) => template.english.lastIndexOf(b[0]) - template.english.lastIndexOf(a[0]))) {
      const at = english.slice(0, open).lastIndexOf(hole);
      if (at < 0) continue;
      open = at;
      const after = english.slice(at + hole.length);
      // Where nothing is filled in between two words, one space of the two goes.
      const before = value === '' && / $/.test(english.slice(0, at)) && /^(?:$|[ .,;:)])/.test(after) ? english.slice(0, at - 1) : english.slice(0, at);
      // A value does not begin with the colon behind the frame: another entry has it.
      if (value.startsWith('：') && sentence(value, true) === null) return null;
      const said = before.endsWith('“') && after.startsWith('”') ? { english: value, weight: 0, foreign: 0 } : insertion(value);
      if (said.foreign > 0 && template.strength < STRONG && !(template.strength >= naming && isName(value))) return null;
      weight += said.weight; left += said.foreign;
      english = before + (after === '' || /^[.,;:]/.test(after) ? said.english.replace(/[.,;:]\s*$/, '') : said.english) + after;
    }
    return { english, weight, foreign: left, whole: true };
  }

  /** Sentences that a program joined with 。 or ；: the way to part them that knows the most, since an entry may hold such a mark itself. */
  const joined = (whole: string): Found | null => {
    const parts = cuts(whole, SENTENCE_ENDS), n = parts.length;
    if (n === 0 || SENTENCE_ENDS.includes(whole[0]!) || (n === 1 && parts[0]![1] === whole.length)) return null;
    const slice = (from: number, to: number): string => whole.slice(parts[from]![0], parts[to - 1]![1]).trim();
    /** An entry that is written with the mark before it says itself how it goes on: “；身份 {0}” is “; identity {0}”. */
    const tied = (from: number, to: number): Found | null => {
      const found = from === 0 ? null : sentence(whole.slice(parts[from]![0] - 1, parts[to - 1]![1]).trim(), true);
      return found !== null && /^[.;,] /.test(found.english) ? found : null;
    };
    const ways: Array<{ score: number; to: number; found: Found }> = [];
    const scoreFrom = (at: number): number => (at === n ? 0 : ways[at]!.score);
    for (let at = n - 1; at >= 0; at--) {
      const one = slice(at, at + 1);
      const alone = isPlain(one) ? asIs(one) : first(() => tied(at, at + 1), () => sentence(one), () => led(one), () => pieced(one), () => word(one), () => listed(one)) ?? foreign(one);
      ways[at] = { score: scoreFrom(at + 1) + alone.weight - alone.foreign, to: at + 1, found: alone };
      for (let to = at + 2; to <= Math.min(n, at + PARTS_OF_ONE); to++) {
        const part = slice(at, to);
        // An entry that is exactly these words goes before its sentences one by one; a frame over them has to know more than they do.
        const own = isPlain(part) ? asIs(part) : exact(part);
        const found = own ?? (alone.foreign === 0 && alone.whole ? first(() => tied(at, to), () => sentence(part)) : first(() => tied(at, to), () => sentence(part), () => pieced(part)));
        if (found === null) continue;
        const score = scoreFrom(to) + found.weight - found.foreign + (own === null ? 0 : 0.5);
        if (score > ways[at].score) ways[at] = { score, to, found };
      }
    }
    const said: Array<{ from: number; to: number; found: Found }> = [];
    for (let at = 0; at < n; at = ways[at]!.to) {
      const { to, found } = ways[at]!, last = said.at(-1);
      // What somebody wrote stays in one quotation, with its own marks.
      if (last !== undefined && isQuotation(last.found) && isQuotation(found)) said[said.length - 1] = { from: last.from, to, found: foreign(slice(last.from, to)) };
      else said.push({ from: at, to, found });
    }
    const sum = sumOf(said.map(({ found }) => found));
    if (sum.weight === 0) return null;
    const english = said.reduce((before, { from, to, found }) => (/^[.;,] /.test(found.english) ? `${before.replace(/[.;,]$/, '')}${found.english}`
      : `${before === '' || /[.:?!]$/.test(before) ? before : `${before}.`}${before === '' ? '' : ' '}${begun(found.english, slice(from, to))}`), '');
    return { english: english.replace(/\.$/, ''), ...sum, whole: said.every(({ found }) => found.whole) };
  };

  /** An entry that is written with its colon, before a list of its own. */
  const header = (before: string): Found | null => { const found = sentence(`${before}：`, true); return found === null ? null : { ...found, english: found.english.replace(/:\s*$/, '') }; };

  /** A sentence after what it is about: “/items/0 …”, “parser@1：…”, “…：…”. */
  const led = (part: string): Found | null => once(`l${part}`, () => {
    const spaced = /^(“[^”]*”|"[^"]*"|[^\s\u3000-\u9fff\uff00-\uffef]+) (?=\S)/u.exec(part);
    if (spaced !== null) {
      const after = sentence(part.slice(spaced[0].length), true);
      if (after !== null) return { ...after, english: `${spaced[1]!} ${after.english}` };
    }
    const [head] = cuts(part, '：');
    if (head === undefined || head[1] >= part.length - 1) return null;
    const before = part.slice(...head).trim(), rest = part.slice(head[1] + 1).trim();
    const lead = isPlain(before) ? asIs(before) : first(() => sentence(before, true), () => word(before), () => header(before), () => pieced(before));
    const after = lead === null ? null : known(rest) ?? (lead.weight >= STRONG ? insertion(rest) : null);
    return after === null ? null : { english: `${lead!.english}: ${after.english}`, ...sumOf([lead!, after]), whole: lead!.whole && after.whole };
  });

  /** Pieces that a program put one after the other, each beginning with a mark or a space of its own: “，…”, “（…）”, “ 等”. Null when the later ones are not the program's. */
  const pieced = (part: string): Found | null => once(`p${part}`, () => {
    const starts = placesOf(part, '，；（。・ ').filter((at) => at > 0 && (part[at] !== ' ' || han(part[at + 1] ?? '') === 1)).reverse().slice(0, PIECES);
    const behind: Array<{ at: number; next: Found }> = [];
    /** What stands before a later piece, with that piece and all behind it. */
    const before = (from: number): Found | null => best(behind.map(({ at, next }) => {
      const text = part.slice(from, at), own = isPlain(text) ? asIs(text) : first(() => sentence(text, true), () => marked(text), () => word(text)) ?? foreign(text);
      // A piece behind a space stands behind one in English too.
      const between = part[at] === ' ' && !/^[ .,;:]/.test(next.english) ? ' ' : '';
      return { english: own.english + between + next.english, ...sumOf([own, next]), whole: own.whole && next.whole };
    }));
    for (const at of starts) {
      const rest = part.slice(at), next = first(() => sentence(rest, true), () => marked(rest), () => before(at));
      if (next !== null) behind.push({ at, next });
    }
    return before(0);
  });

  /** A sentence of the program behind a mark, or in brackets. */
  const marked = (part: string): Found | null => {
    const brackets = part.startsWith('（') && part.endsWith('）'), mark = MARKS[part[0]!];
    if (!brackets && (mark === undefined || part[0] === '）' || part[0] === '（')) return null;
    const inner = brackets ? part.slice(1, -1) : part.slice(1), after = known(inner);
    return after === null ? null : { ...after, english: brackets ? ` (${after.english})` : SENTENCE_ENDS.includes(part[0]!) ? `. ${begun(after.english, inner)}` : `${mark!}${after.english}` };
  };

  /** A text of the program: one sentence, or several that it put together. */
  const known = (part: string): Found | null => exact(part) ?? once(`k${part}`, () => first(() => joined(part), () => sentence(part), () => led(part), () => pieced(part)));

  /** A list, two ways to choose from, or what something was and is. Null where none of it is the program's: the mark may stand in a sentence that somebody wrote. */
  const listed = (value: string): Found | null => {
    const ways: ReadonlyArray<readonly [items: string[], between: string]> = [[cuts(value, '、').map(([from, to]) => value.slice(from, to)), ', '], [value.split(/ 或 |，或/), ' or '], [value.split(' → '), ' → '], [value.split(' / '), ' / ']];
    const [items, between] = ways.find(([parts]) => parts.length > 1) ?? [[], ''];
    const each = items.map((item) => insertion(item.trim())), sum = sumOf(each);
    return items.length === 0 || (sum.weight === 0 && sum.foreign > 0) ? null : { english: each.map((item) => item.english).join(between), ...sum, whole: true };
  };

  /** What a program filled in: another sentence, a word of the vocabulary, a list of either, or something somebody wrote, which is quoted. */
  function insertion(value: string): Found {
    if (isPlain(value)) return asIs(value);
    return exact(value) ?? word(value) ?? once(`v${value}`, () => first(
      () => sentence(value, true),
      () => {
        // What is filled in before another sentence ends with the mark between the two.
        const end = value.at(-1)!;
        if (!'；。，'.includes(end)) return known(value);
        const before = insertion(value.slice(0, -1));
        return { ...before, english: `${before.english.replace(/[.,;]$/, '')}${end === '，' ? ', ' : '. '}` };
      },
      () => marked(value), () => listed(value), () => foreign(value),
    )) ?? foreign(value);
  }

  /** Lines, or the fields of one line, that a program put one after the other: each is read on its own, and what somebody wrote is quoted. */
  const apart = (whole: string, mark: '\n' | '｜'): Found | null => {
    const rows = whole.split(mark);
    if (rows.length === 1) return mark === '\n' ? apart(whole, '｜') : null;
    const each: Found[] = [];
    for (const [i, row] of rows.entries()) {
      const own = row.trim();
      // The title of a line is its first field, or the last one where the first is the program's. A title of one word stays the title, whatever else the word is.
      const title = mark === '｜' && (i === 0 || (i === rows.length - 1 && each[0]!.weight > 0)) && han(own) < OWN_CHARACTERS && (exact(own) ?? word(own)) !== null;
      const found = isPlain(own) ? asIs(own) : title ? foreign(own) : (mark === '\n' ? apart(own, '｜') : null) ?? first(() => known(own), () => sentence(own, true, mark === '｜'), () => word(own)) ?? foreign(own);
      each.push({ ...found, english: `${mark === '\n' ? /^\s*/.exec(row)![0] : ''}${found.english}` });
    }
    return { english: each.map((row) => row.english).join(mark === '\n' ? '\n' : ' | '), ...sumOf(each), whole: mark === '｜' || each.every((row) => row.whole) };
  };

  return (text, own = false) => {
    if (text.length > LONGEST || isEnglish(text)) return undefined;
    lookups = 0;
    const found = first(() => known(text), () => apart(text, '\n'));
    // What was not looked up any more is not known to be nobody's.
    if (lookups > LOOKUPS || kept.size > KEPT) kept.clear();
    return found !== null && found.weight > 0 && (own || (found.weight >= OWN_CHARACTERS && (found.whole || found.weight >= MOSTLY * found.foreign))) ? found.english.trimEnd() : undefined;
  };
}
