// What the author of a mind map wrote once for all the cases of a branch (BranchNote of the skill mindmap-format), on its way from the frozen item of a case to whoever works on that
// case. The reader of the map finds it. Nothing is made of it here: it goes on in the author's words, with the text of the level of the path it stands under.
import { isRecord } from './text.ts';

/** What the item of a case carries of it. An item without any has no such field, and neither has one that was frozen before there was one. */
export function branchNotesOf(fields: unknown): Array<{ below: string; text: string; reference: string }> {
  const { branch_notes: rows, path } = isRecord(fields) ? fields : {}, levels: unknown[] = Array.isArray(path) ? path : [];
  return (Array.isArray(rows) ? rows : []).flatMap((row: unknown) => (isRecord(row) && typeof row.text === 'string' && typeof row.reference === 'string' ? [{ below: String(levels[Number(row.depth)] ?? ''), text: row.text, reference: row.reference }] : []));
}

/** The lines of a task, below the one with the path of the case. */
export function branchNoteLines(fields: unknown): string[] {
  const notes = branchNotesOf(fields);
  return notes.length ? ['- Written once by the author for every case below a level of that path:', ...notes.map(({ below, text, reference }) => `  - below ${JSON.stringify(below)}: ${JSON.stringify(text)} (${reference})`)] : [];
}
