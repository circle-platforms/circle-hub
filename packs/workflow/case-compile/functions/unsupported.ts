// A case the specification says is unsupported (the owner's answer of 2026-12-20, item 8).
//
// The case is recomposed, written and executed once like any other. What the specification says is recorded at recomposition by registered
// fields of the record, never by words: an open_issues row with specification_unsupported: true, the reference of the specification and the sentence
// of it that says so, which the check of the record compares with the document (the shape of the record, gen-recompose.ts). The round after the device has run the case stops it at once and keeps the fact when the device confirms what the specification says, and a program
// decides that on registered data only, never on the words of a device reply:
//  - the case ran and failed (the verdict of its row in the round),
//  - none of its commands was refused with a caret (a spelling the device did not take says nothing about the function),
//  - the failure analysis of the round attributes the failure to the target side, the registered cause in which the target explicitly refuses
//    and a target observation is cited (V04, attribution target_side), with no defect candidate and no conflict with the manual; one with a specification says of the case what the record says,
//  - the evidence of that analysis, the lines of the device output the program took for it, stands in the device output of the case word for word.
// Whether those lines mean that the function is unsupported is the analysis's judgment: it stays a model's judgment in every report.
import { deviceQuoteMatches, quotesSpecification, syntaxRejections, type CaseNote } from './generated/skills/failure-attribution/attribution/index.ts';
import { openIssuesOf } from './open-issues.ts';

export const SPECIFICATION_UNSUPPORTED = 'specification_unsupported';

const word = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
/**
 *
 * Whether a line of a specification says that something is not supported. Such a line ends a case with the refusal of the device alone, by the rule above, and is not taken for the second quote of a conflict: it
 * often tells what was before the change it specifies. The three cases of one compile whose analyses quoted one against the test case all passed later. Told by the words, and only ever to keep a case running.
 */
export const saysUnsupported = (text: string): boolean => /不\s*支持|\bunsupported\b|\bnot\s+(?:be\s+)?support(?:ed)?\b|n['’]t\s+support/i.test(text);

/** The rows of the record that carry the registered mark with the place it cites. A mark without one, as records made before recompose 1.5.12 have it, does not count:
 * nothing had compared it, and of the seven in one compile three were wrong.
 */
export const unsupportedRows = (record: unknown): Record<string, unknown>[] => openIssuesOf(record).filter((row) => row[SPECIFICATION_UNSUPPORTED] === true && word(row.source_ref) && word(row.quote));

/** Whether the recomposition record says that the specification states the function of the case unsupported. */
export const markedUnsupported = (record: unknown): boolean => unsupportedRows(record).length > 0;

/** For a report: the sentences of the specification, compared with it word for word when the record was checked, and what the recomposer wrote beside them. */
export interface UnsupportedStatement { quotes: string[]; statement: string }
export function statedUnsupported(record: unknown): UnsupportedStatement {
  const each = (field: string): string[] => [...new Set(unsupportedRows(record).flatMap((row) => (word(row[field]) ? [row[field].trim()] : [])))];
  return { quotes: each('quote'), statement: each('missing').join('；') };
}

export interface UnsupportedCase {
  /** The recomposition record of the case (the compact one the Hub accepted, or the full record of the plan run). */
  record: unknown;
  /** The verdict of the case in the round and whether it ran on a device at all. */
  verdict: string;
  ran: boolean;
  /** The failure analysis of the same round for the case, as the pipeline kept it. */
  note: CaseNote | undefined;
  /** The log and the sessions of the case in that round's returns. */
  deviceTexts: readonly string[];
  /** The device-session syntax classification when available (download-returns or the Hub's named sessions). Older records use the evidence text. */
  syntaxRejected?: boolean;
}

/** Whether the device confirmed what the specification says of the case: the case stops, with its fact kept. */
export function confirmedUnsupported(input: UnsupportedCase): boolean {
  const { note } = input;
  if (!markedUnsupported(input.record) || !input.ran || input.verdict !== 'fail') return false;
  if (input.syntaxRejected ?? input.deviceTexts.some((text) => syntaxRejections(text).length > 0)) return false;
  if (note === undefined || note.absent === true || note.attribution !== 'target_side' || note.defect_candidate !== undefined || (note.author_conflict !== undefined && !quotesSpecification(note.author_conflict.reference))) return false;
  return typeof note.evidence === 'string' && note.evidence !== '' && input.deviceTexts.some((text) => deviceQuoteMatches(text, note.evidence!));
}
