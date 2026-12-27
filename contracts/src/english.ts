// The language of a sentence for a model (D05 R[10]): it is English, and what somebody else wrote stands in it as a quotation.

/** Chinese characters, and the punctuation and the full width forms that are written with them. */
const CHINESE = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/;

/** A text without what it quotes: “…”, which may hold another quotation, and "…". */
function unquoted(text: string): string {
  let out = '', depth = 0;
  for (const character of text) {
    if (character === '“') depth++;
    else if (character === '”') depth = Math.max(0, depth - 1);
    else if (depth === 0) out += character;
  }
  return out.replace(/"(?:[^"\\]|\\.)*"/g, '');
}

/** Whether a text is a sentence for a model as it stands: no Chinese outside what it quotes. */
export function isEnglish(text: string): boolean {
  return !CHINESE.test(text) || (/[“"]/.test(text) && !CHINESE.test(unquoted(text)));
}

/** A name or a passage that somebody wrote. */
export const quoted = (text: string): string => `“${text}”`;

/** A text as an English sentence may hold it: as it is when it is English, else quoted word for word. */
export const said = (text: string): string => (isEnglish(text) ? text : quoted(text));

/** What an error or a refusal says to a model: the English beside its message, or the message as a sentence may hold it. */
export const englishMessage = (reason: { message: string; english?: { message?: string } }): string => reason.english?.message ?? said(reason.message);

/** A number with its noun: 1 device, 2 devices. */
export const countOf = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
