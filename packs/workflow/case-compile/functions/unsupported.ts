// A case the specification or the manual says is unsupported (the owner's answer of 2026-12-20, item 8, and of 2026-12-24 for the manual). There are two ways to know it. The analysis of a failed run quotes the manual or a
// specification and the device, and both say so (shownUnsupported). Or the recomposition has marked the case, as below.
//
// The case is recomposed, written and executed once like any other. What the specification says is recorded at recomposition by one registered
// field of the record, never by words: an open_issues row with specification_unsupported: true (the shape of the record, gen-recompose.ts). The
// round after the device has run the case stops it at once and keeps the fact when the device confirms what the specification says, and a program
// decides that on registered data only, never on the words of a device reply:
//  - the case ran and failed (the verdict of its row in the round),
//  - none of its commands was refused with a caret (a spelling the device did not take says nothing about the function),
//  - the failure analysis of the round attributes the failure to the target side, the registered cause in which the target explicitly refuses
//    and a target observation is cited (V04, attribution target_side), with no defect candidate and no conflict with the manual; one with a specification says of the case what the record says,
//  - the evidence of that analysis, the lines of the device output the program took for it, stands in the device output of the case word for word.
// Whether those lines mean that the function is unsupported is the analysis's judgment: it stays a model's judgment in every report.
import { deviceQuoteMatches, quotesSpecification, syntaxRejections, type AuthorConflict, type CaseNote } from './generated/skills/failure-attribution/attribution/index.ts';
import { isRecord } from './text.ts';

export const SPECIFICATION_UNSUPPORTED = 'specification_unsupported';
/**
 * The mark counts with the place that it cites, source_ref and quote: the check of the record compares them with the specification (recompose-check.ts). Records made before recompose 1.5.12 have the mark alone.
 * Nothing had compared it, and of the seven in one compile three were wrong.
 */
const cites = (row: Record<string, unknown>): boolean => [row.source_ref, row.quote].every((words) => typeof words === 'string' && words.trim() !== '');

/** The open_issues rows of a recomposition record, compact or full: they are the same rows. */
const rowsOf = (record: unknown): Record<string, unknown>[] =>
  isRecord(record) && Array.isArray(record.open_issues) ? record.open_issues.filter(isRecord) : [];

/**
 * Whether a sentence says that something is not supported, told by its words. A line of a specification that does is not taken for the second quote of a conflict by itself: it often tells what was before the change it
 * specifies. The three cases of one compile whose analyses quoted one against the test case all passed later.
 */
export const saysUnsupported = (text: string): boolean => /不\s*支持|\bunsupported\b|\bnot\s+(?:be\s+)?support(?:ed)?\b|n['’]t\s+support/i.test(text);

/**
 * Whether the analysis of a failed run shows that what the test case asks for is not supported: it sets a sentence of the test case against one of the manual or a bound specification that says so, and quotes the device saying
 * so too. It lays the failure on the test case or on the device; where the plan is the cause, another plan may find a way that is supported. That the quotes stand where they are said to is checked by whoever asks.
 * The words alone name no product, protocol or command. Of 73 failed runs of one compile this ends the six cases that ask for what the device refuses, each after its first run, and none of the 599 of two others. Both quotes
 * are needed: the manual's alone would have ended two cases that passed later.
 */
export const shownUnsupported = (note: CaseNote | undefined): note is CaseNote & { author_conflict: AuthorConflict; evidence: string } =>
  note?.author_conflict !== undefined && note.evidence !== undefined && note.defect_candidate === undefined && (note.attribution === 'author_input' || note.attribution === 'target_side') &&
  saysUnsupported(note.author_conflict.manual) && saysUnsupported(note.evidence);

/** The rows of the record that carry the registered mark. */
export const unsupportedRows = (record: unknown): Record<string, unknown>[] => rowsOf(record).filter((row) => row[SPECIFICATION_UNSUPPORTED] === true && cites(row));

/** Whether the recomposition record says that the specification states the function of the case unsupported. */
export const markedUnsupported = (record: unknown): boolean => unsupportedRows(record).length > 0;

/** What the recomposer wrote in the marked rows, one text, for a report: the model's words, not checked against the specification. */
export function statedUnsupported(record: unknown): string {
  return [...new Set(unsupportedRows(record).flatMap((row) => (typeof row.missing === 'string' && row.missing.trim() ? [row.missing.trim()] : [])))].join('；');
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
