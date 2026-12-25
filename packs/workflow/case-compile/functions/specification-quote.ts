// A quote of a specification against the file the compile is bound to: the words have to be those of the file, and what is kept is the passage as the file has it.

/** What a copy of a sentence leaves out or writes in another way: the end of a line in a wrapped paragraph, blanks and signs that print nothing, the marks of the markup, and quotation marks. */
const LEFT_OUT = /[\s\p{Cf}*`\\"“”]/u;
function wordsOf(text: string): { words: string; at: number[] } {
  let words = '', begins = true;
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const sign = text[i]!;
    if (sign === '\n' || sign === '\r') begins = true;
    if (LEFT_OUT.test(sign) || (begins && sign === '>')) continue;
    begins = false; words += sign; at.push(i);
  }
  return { words, at };
}

/** The passage of a specification whose words a quote has, as it stands in the file; null where the file does not have them one after the other. */
export function quotedIn(text: string, quote: string): string | null {
  const said = wordsOf(quote).words, source = wordsOf(text), from = said === '' ? -1 : source.words.indexOf(said);
  return from < 0 ? null : text.slice(source.at[from]!, source.at[from + said.length - 1]! + 1);
}

/** Whether two texts are the same by the rule that a quote goes by. */
export const sameWords = (one: string, other: string): boolean => wordsOf(one).words === wordsOf(other).words;

/** Where a passage begins in its file: the line, counted from 1, and the heading it stands under. A sentence on the problem that a specification solves says something else than one on what it asks for. */
export interface QuotePlace { line: number; heading?: string }
export function placeIn(text: string, passage: string): QuotePlace | null {
  const at = text.indexOf(passage);
  if (at < 0) return null;
  const before = text.slice(0, at).split(/\r\n|\n|\r/), heading = before.slice(0, -1).findLast((line) => /^#{1,6}\s+\S/.test(line))?.replace(/^#+\s+/, '').trim();
  return { line: before.length, ...(heading ? { heading } : {}) };
}
