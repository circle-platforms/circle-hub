// What the author of a mind map wrote once for all the cases of a branch (BranchNote of the skill mindmap-format), on its way from the frozen item of a case to whoever works on that
// case. The reader of the map finds it. Nothing is made of it here: it goes on in the author's words, with the text of the level of the path it stands under.
import { sameWords } from './specification-quote.ts';
import { isRecord } from './text.ts';

/** What the item of a case carries of it. An item without any has no such field, and neither has one that was frozen before there was one. */
export function branchNotesOf(fields: unknown): Array<{ below: string; text: string; reference: string }> {
  const { branch_notes: rows, path } = isRecord(fields) ? fields : {}, levels: unknown[] = Array.isArray(path) ? path : [];
  return (Array.isArray(rows) ? rows : []).flatMap((row: unknown) => (isRecord(row) && typeof row.text === 'string' && typeof row.reference === 'string' ? [{ below: String(levels[Number(row.depth)] ?? ''), text: row.text, reference: row.reference }] : []));
}

/** Every text of the author that the item of a case holds: his sentences, the levels of the path above them, and what he wrote for its branches. */
export function authorTexts(fields: unknown): string[] {
  const { atoms, path } = isRecord(fields) ? fields : {}, texts = (values: unknown): string[] => (Array.isArray(values) ? values : []).filter((value): value is string => typeof value === 'string');
  return [...texts(Array.isArray(atoms) ? atoms.map((atom) => (isRecord(atom) ? atom.text : null)) : []), ...texts(path), ...branchNotesOf(fields).map((note) => note.text)];
}

/** The lines of a task, below the one with the path of the case: one for each. `cite`: how that task writes a reference. */
export function branchNoteLines(fields: unknown, cite: (reference: string) => string = (reference) => reference): string[] {
  return branchNotesOf(fields).map(({ below, text, reference }) => `- Written by the author for every case below ${JSON.stringify(below)}: ${JSON.stringify(text)} (${cite(reference)})`);
}

/** The lines of a note as the author broke it. One without words, by the rule that a quote goes by, is none. */
export const linesOfNote = (text: string): string[] => text.split(/\r\n|\n|\r/).map((line) => line.trim()).filter((line) => !sameWords(line, ''));
/** The lines of all notes of a case, in the order of the author, with the level each stands below and the reference of its note. Each is a condition of the case, as if it stood in it. */
export const branchLinesOf = (fields: unknown): Array<{ line: string; below: string; reference: string }> =>
  branchNotesOf(fields).flatMap(({ below, text, reference }) => linesOfNote(text).map((line) => ({ line, below, reference })));

/** What a record says of one of these lines (branch_conditions): quote is a sentence of a source, summary the recomposer's own, replaced_by a sentence of the case that says otherwise. What that one does not speak of still holds. */
export interface BranchCondition { line: string; summary: string; quote?: string; source_refs?: string[]; replaced_by?: string }
/** Where the quote of such a row is from, the author's own mind map (`map`, its reference) left out: his words are no source on his line. Empty where the row has no sentence of a source. */
export function quotedFrom({ quote, source_refs }: { quote?: unknown; source_refs?: unknown }, map: unknown): string[] {
  return typeof quote === 'string' && Array.isArray(source_refs) ? source_refs.filter((reference): reference is string => typeof reference === 'string' && !reference.startsWith(`${String(map)}/`)) : [];
}
/** The rows of a record for a line of a note. One that was accepted before there was this list has none. */
export function conditionsOf(record: unknown, line: string): BranchCondition[] {
  const rows: unknown = isRecord(record) ? record.branch_conditions : undefined;
  return (Array.isArray(rows) ? rows : []).filter((row): row is BranchCondition => isRecord(row) && typeof row.line === 'string' && sameWords(row.line, line));
}
/** Of the lines of these notes, each once, those of which a record says something, with what it says. */
export const saidOfLines = (notes: ReadonlyArray<{ text: string }>, record: unknown): Array<{ line: string; rows: BranchCondition[] }> =>
  [...new Set(notes.flatMap(({ text }) => linesOfNote(text)))].flatMap((line) => { const rows = conditionsOf(record, line); return rows.length ? [{ line, rows }] : []; });
/** The same in a task: the author's line, and below it each sentence, marked by whose it is. `cite`: how that task writes a reference. Without rows there is nothing to say. */
export function branchConditionLines(said: ReturnType<typeof saidOfLines>, cite: (reference: string) => string): string[] {
  const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
  const told = ({ summary, quote, source_refs = [], replaced_by }: BranchCondition): string[] => [
    `  Its reading: ${oneLine(summary)}`,
    ...(quote === undefined ? [] : [`  From a source, word for word: “${oneLine(quote)}” (${source_refs.map(cite).join(', ')})`]),
    ...(replaced_by === undefined ? [] : [`  It judges that ${replaced_by} says otherwise`]),
  ];
  return said.length ? ['The author\'s conditions for every case of the branch, line by line:', ...said.flatMap(({ line, rows }) => [`- “${line}”`, ...rows.flatMap(told)])] : [];
}
