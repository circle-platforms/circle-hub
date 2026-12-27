// The one place where an answer gets its language (decision 407): what a tool says to a model is English. The Hub stores and throws
// Chinese, for the people who read it in the console, on the command line and in the log. The English stands beside it (`english` of an
// object holds one text for each field it stands beside, `data.english` of a claim's statement the English of its text) or in the
// catalogue, which has the English of the sentences of the Hub by the sentence itself (english/catalogue.ts). forModel puts the English
// in the place of the Chinese. What has none stays as it was written, and a sentence of the Hub that holds it quotes it (said): it may
// be a name, a source, or what an older record says. Showing is all this does: no program decides on a sentence.
import { AXES } from '../../contracts/generated/vocabulary.ts';
import { CORE_VIOLATION_CODES, PROTOCOL_CODES } from '../../contracts/generated/protocol.ts';
import { EnglishTexts } from '../../contracts/src/common.ts';
import { isEnglish, said } from '../../contracts/src/english.ts';
import { inEnglish } from './english/catalogue.ts';

export { isEnglish, said };

type Row = Record<string, unknown>;
interface Registered { readonly when: string; readonly fix: string; readonly english: { readonly when: string; readonly fix: string } }

const REGISTERED: ReadonlyMap<string, Registered> = new Map<string, Registered>([...Object.entries(PROTOCOL_CODES), ...Object.entries(CORE_VIOLATION_CODES)]);
/** What an author, a parser or a caller wrote: its keys are theirs, and nothing in it is a sentence of the Hub. The parameters of a run are of this kind, those a pack declares are a list. */
const NOT_OURS = new Set(['fields', 'slots', 'parameters', 'structure', 'schema', 'skill_file', 'memory_document']);
/** The fields that hold a sentence of the Hub, or somebody's words: they are English when the whole text is in the catalogue. */
const SENTENCES = new Set(['message', 'fix', 'missing', 'note', 'reason', 'next_action', 'nextAction', 'fact', 'missing_fact', 'why', 'detail', 'summary', 'label', 'description']);
/** What a run on the devices left open, and what to do about it. */
const FACTS = new Set(['fact', 'missing_fact', 'next_action']);
/** Those of them that only a program writes: a short one is English too, and one that holds somebody's words, with those words quoted. */
const WRITTEN_HERE = new Set([...FACTS, 'note']);
/** The same by the object that holds it: the note on a run on the devices, and the line that a pack makes of an item from what its author wrote. */
const WRITTEN_IN: Readonly<Record<string, string>> = { text: 'dispatch', summary: 'items' };
/** `text` is a sentence of the Hub in a claim and in a note on the run on the devices; anywhere else it is a source. */
const HOLDS_TEXT = new Set(['statement', 'statements', 'dispatch']);
/** Lists of sentences that a program wrote. */
const LISTS_OF_SENTENCES = new Set(['notices', 'done', 'diagnostics', 'notes', 'premises', 'missing']);
/** The word of its category that a refusal begins with: the answer to a model says it by the code. */
const CATEGORY = new RegExp(`^(?:${AXES.call_error_category.values.map((value) => value.label).join('|')})：`);

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The English that a thrown error carries beside its Chinese message and fix, its message after `lead`. */
export function englishOf(error: unknown, lead = ''): { english?: EnglishTexts } {
  const parsed = EnglishTexts.safeParse((error as { english?: unknown } | null)?.english);
  return parsed.success ? { english: { ...parsed.data, message: `${lead}${parsed.data.message}` } } : {};
}

/** An error whose English does not stand beside it: that of the catalogue, or what its code means and then its own words as a quotation. */
function byCode(row: Row, registered: Registered | undefined): Row {
  const message = row.message as string, own = message.replace(CATEGORY, '');
  const step = (text: unknown): string | undefined => (typeof text !== 'string' ? undefined : text === registered?.fix ? registered.english.fix : inEnglish(text, true));
  const told = isEnglish(message) ? undefined
    : registered !== undefined && message === registered.when ? registered.english.when
    : inEnglish(own, true) ?? (registered === undefined ? undefined : `${registered.english.when}: ${said(message)}`);
  const fix = step(row.fix), missing = step(row.missing);
  return told === undefined && fix === undefined && missing === undefined ? row
    : { ...row, ...(told === undefined ? {} : { message: told }), ...(fix === undefined ? {} : { fix }), ...(missing === undefined ? {} : { missing }) };
}

/** An object with its English in the place of the Chinese; the same object where there is none. */
function ownEnglish(row: Row): Row {
  if (isRow(row.english)) {
    const { english, ...rest } = row;
    const texts = Object.entries(english as Row).filter(([key, text]) => typeof text === 'string' && (rest[key] === undefined || typeof rest[key] === 'string'));
    if (texts.length > 0) return ownEnglish({ ...rest, ...Object.fromEntries(texts) });
  }
  if (typeof row.code === 'string' && typeof row.message === 'string') return byCode(row, REGISTERED.get(row.code));
  if (typeof row.text === 'string' && isRow(row.data)) {
    const { english: text, ...data } = row.data;
    if (typeof text === 'string' && text !== '') {
      const { data: _data, ...statement } = row;
      return { ...statement, text, ...(Object.keys(data).length > 0 ? { data } : {}) };
    }
  }
  return row;
}

/** The findings a check lists in the data of its statement, each with its English in the place of its Chinese message. */
function problemsInEnglish(data: Row): Row {
  if (!Array.isArray(data.problems)) return data;
  const problems = data.problems.map((problem: unknown) => {
    if (!isRow(problem)) return problem;
    const { english, ...rest } = problem;
    if (typeof english === 'string') return { ...rest, message: english };
    const message = typeof problem.message === 'string' ? spoken(problem.message) : problem.message;
    return message === problem.message ? problem : { ...problem, message };
  });
  return problems.some((problem, i) => problem !== (data.problems as unknown[])[i]) ? { ...data, problems } : data;
}

/** A sentence of a field that holds the Hub's or somebody's: the Hub's own in English, any other as it was written. */
const spoken = (text: string, own = false): string => inEnglish(text, own) ?? text;

function walk(value: unknown, within: string): unknown {
  if (Array.isArray(value)) {
    const rows = value.map((row: unknown) => (typeof row === 'string' && LISTS_OF_SENTENCES.has(within) ? spoken(row, true) : walk(row, within)));
    return rows.some((row, i) => row !== value[i]) ? rows : value;
  }
  if (!isRow(value)) return value;
  const own = ownEnglish(value);
  let changed = own !== value;
  const out: Row = {};
  for (const [key, field] of Object.entries(own)) {
    const next = typeof field === 'string' ? (SENTENCES.has(key) || (key === 'text' && HOLDS_TEXT.has(within)) ? spoken(field, WRITTEN_HERE.has(key) || WRITTEN_IN[key] === within) : field)
      : NOT_OURS.has(key) && !(key === 'parameters' && Array.isArray(field)) ? field
      : key === 'data' ? (isRow(field) ? problemsInEnglish(field) : field)
      : walk(field, key);
    if (next !== field) changed = true;
    out[key] = next;
  }
  return changed ? out : value;
}

/** An answer as a model reads it: every text that has English in English, and the rest as it was written. */
export const forModel = <T>(value: T): T => walk(value, '') as T;

/** What a program is handed that tells people and a model: beside each fact and next step its English, in `english` of the same object, as an error has it. */
export function withEnglish(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withEnglish);
  if (!isRow(value)) return value;
  const english = Object.fromEntries(Object.entries(value).flatMap(([key, field]) => { const told = typeof field === 'string' && FACTS.has(key) ? inEnglish(field, true) : undefined; return told === undefined ? [] : [[key, told]]; }));
  const row = Object.fromEntries(Object.entries(value).map(([key, field]) => [key, withEnglish(field)]));
  return Object.keys(english).length === 0 ? row : { ...row, english };
}
