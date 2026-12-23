// What the author of a mind map wrote once for all the cases of a branch (BranchNote of the skill mindmap-format), on its way from the frozen item of a case to whoever works on that
// case. The reader finds the notes. Here nothing is made of them: each goes on in the author's words, with the level of the path it stands under.
import type { BranchNote } from './generated/skills/mindmap-format/case-structure/index.ts';
import { isRecord } from './text.ts';

/** The notes in the item of a case. An item without any has no such field, and neither has one that was frozen before there was one. */
export function branchNotesOf(fields: unknown): BranchNote[] {
  const rows: unknown[] = isRecord(fields) && Array.isArray(fields.branch_notes) ? fields.branch_notes : [];
  return rows.filter((row): row is BranchNote & Record<string, unknown> => isRecord(row) && typeof row.text === 'string' && typeof row.reference === 'string' && typeof row.depth === 'number');
}

/** The same without references: the text of the level a note stands under, and the note. */
export function notesBelow(fields: unknown): Array<{ below: string; text: string }> {
  const path: unknown[] = isRecord(fields) && Array.isArray(fields.path) ? fields.path : [];
  return branchNotesOf(fields).map(({ depth, text }) => ({ below: String(path[depth] ?? ''), text }));
}

/** The lines of a task, below the one with the path of the case. */
export function branchNoteLines(fields: unknown): string[] {
  const notes = branchNotesOf(fields), rows = notesBelow(fields);
  return notes.length ? ['- Written once by the author for every case below a level of that path:', ...notes.map(({ reference }, i) => `  - below ${JSON.stringify(rows[i]!.below)}: ${JSON.stringify(rows[i]!.text)} (${reference})`)] : [];
}
