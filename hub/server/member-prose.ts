// What a member may read in a sentence the Hub writes: not the Hub's own identifiers (the owner's wording rules: no item id, hash,
// run_..., rec:/src:/tree:, usr_..., field name). They stay in the machine-readable answer (structuredContent and the block of
// references for the model). The shapes are registered grammars: a lowercase prefix, `_` and a 26 character ULID
// (contracts/src/common.ts idOf), a reference scheme of the vocabulary followed by a SHA-256, a bare SHA-256 and a JSON pointer
// into a stored record. No word is read: a sentence without such a shape comes back as it was, and what a reader quotes from a
// source is never given to this function.
import { REFERENCE_SCHEME } from '../../contracts/generated/vocabulary.ts';

const ENTITY = '(?<![A-Za-z0-9_])[a-z]{2,8}_[0-7][0-9a-hjkmnp-tv-z]{25}(?![A-Za-z0-9_])';
const REFERENCE = `(?<![A-Za-z0-9_])(?:${REFERENCE_SCHEME.join('|')}):[0-9a-f]{64}(?:[#/@][^\\s，。；、：）)」”"'<>]*)?`;
const DIGEST = '(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])';
const POINTER = '#(?:/[A-Za-z0-9_~.-]+)+';
const IDENTIFIER = `(?:${REFERENCE}|${ENTITY}|${DIGEST}|${POINTER})`;

/** The kinds of object a Hub refusal names with an identifier, each with the words that say which one when the identifier is left out. */
const NAMED_OBJECT: Readonly<Record<string, string>> = { 预订运行: '这次预订', 知识树根: '这个知识树根', 运行: '这次运行', 原件: '这份原件', 记录: '这条记录' };
const NAMED = new RegExp(`(?<![这每个])(${Object.keys(NAMED_OBJECT).join('|')})\\s*${IDENTIFIER}[ \\u3000]?`, 'g');
const QUOTED = /(["“「])([^"”」\n]{0,400})(["”」])/g;
const ANY = new RegExp(`[ \\u3000]?${IDENTIFIER}`, 'g');
const HAS_IDENTIFIER = new RegExp(IDENTIFIER);

/**
 * The sentence as a member may read it: the Hub's identifiers left out, and an object they named said as "this run", "this record".
 * An object the sentence already tells apart (后续的运行) keeps its own words.
 */
export function memberProse(text: string): string {
  if (!HAS_IDENTIFIER.test(text)) return text;
  return text
    .replace(NAMED, (_all, noun: string, offset: number, whole: string) => (whole[offset - 1] === '的' ? noun : NAMED_OBJECT[noun]!))
    .replace(QUOTED, (all, open: string, inner: string, close: string) => (HAS_IDENTIFIER.test(inner) ? `${open}…${close}` : all))
    .replace(ANY, '')
    .replace(/[（(]\s*[）)]/g, '')
    .replace(/([，、；])\1+/g, '$1');
}
