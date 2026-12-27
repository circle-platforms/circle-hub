// What a submit_result answer says of each item. A call that preferred a minimal return (Prefer: return=minimal, which the
// tools of this pack send) gets the statuses of the items in the place of the whole result (item_statuses); a Hub that does
// not know the preference still sends the result, and the same rows are read from it.
import { isRecord } from './text.ts';

export interface AnswerStatus {
  item: string;
  /** The partition of the result the item is in. */
  disposition: string;
  /**
   * For each requirement its status and what its claims that did not pass state (their texts). `failed`: a check of it ran and found against the item. A requirement that is neither satisfied nor
   * failed was not judged: its checks came to no verdict (one broke, one ran out of time), and that says nothing of the item.
   */
  requirements: Array<{ requirement: string; status: string | null; failed: boolean; statements: string[]; /** The same for a model: the English that the check gives, else its code, each with its place. The minimal answer of a Hub of before 2026-12-25 has the codes alone. */ english: string[] }>;
}
/** The check that the workbook of a merge is the one its plans make. What it finds says nothing of a plan: this pack makes the workbook. */
export const WORKBOOK_CHECK = 'workbook_verified';

const rowsOf = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.filter(isRecord) : []);
const statusOf = (requirement: Record<string, unknown>): string | null => (typeof requirement.status === 'string' ? requirement.status : null);
/** Told by the registered status and verdicts, never by the words of a statement. A check that broke hides one that failed in the status, and not in the statements. */
const failedBy = (requirement: Record<string, unknown>, statements: ReadonlyArray<Record<string, unknown>>): boolean => requirement.status === 'unsatisfied' || statements.some((statement) => statement.verdict === 'fail');

const inEnglish = (statement: Record<string, unknown>, pointer?: unknown): string[] => {
  const place = typeof pointer === 'string' && pointer ? pointer : null, said = typeof statement.english === 'string' ? statement.english : isRecord(statement.data) && typeof statement.data.english === 'string' ? statement.data.english : null;
  return said !== null ? [place === null ? said : `${place}: ${said}`] : typeof statement.code === 'string' ? [place === null ? statement.code : `${statement.code} at ${place}`] : [];
};

/** The codes by which the Hub says of a hand-in it did not take that it could not check it, and nothing of what was handed in: a check broke, or the Hub did not read one of its own sources. */
const UNCHECKED: ReadonlySet<unknown> = new Set(['check_error', 'SOURCE_READ_FAILED', 'SOURCE_READ_LIMIT', 'SOURCE_RETRYABLE', 'SOURCE_UNAVAILABLE']);
/** Whether a hand-in was refused as a whole without a judgement of anything in it. On 2026-12-10 a batch of plans was: it was more than one check may read. */
export function uncheckedWhole(envelope: Record<string, unknown> | null): boolean {
  const errors = rowsOf(envelope?.errors);
  return envelope !== null && envelope.acceptance !== 'accepted' && errors.length > 0 && errors.every((error) => UNCHECKED.has(error.code));
}

/** The registered codes of a refusal for what stands in the content that was handed over, and the places of that content in a call: the items of a hand-in, the file of an upload, and of a start the subject, the plans and the workbook, and the parameters that choose the cases. */
const OF_CONTENT: ReadonlySet<unknown> = new Set(['SUBMISSION_SCHEMA_VIOLATION', 'REFERENCE_UNRESOLVED', 'REFERENCE_AMBIGUOUS', 'QUOTE_MISMATCH', 'SOURCE_UNPARSEABLE', 'CREDENTIAL_IN_UPLOAD']), AT_CONTENT = /^\/(?:items|file_path|parameters|inputs\/(?:subject|plan_result|workbook))(?:\/|$)/;
/**
 * Whether the Hub refused a call for the content it was given, which the same call will not change. Every other refusal is of what is around it and is over with its cause: a lease that has ended or that somebody else holds, a source that is
 * being read again, a document of the environment, a run that another one has taken the place of.
 */
export function refusedContent(envelope: Record<string, unknown> | null | undefined): boolean {
  const errors = rowsOf(envelope?.errors);
  return errors.length > 0 && errors.every((error) => (OF_CONTENT.has(error.code) || /^(?:case-compile|recompose)\./.test(String(error.code))) && AT_CONTENT.test(String(error.path ?? '')));
}

/** Whether the answer has the English of every statement that speaks against an item. The minimal answer of a Hub of before 2026-12-25 has none, and an older check gives none. */
export function saysInEnglish(envelope: Record<string, unknown> | null | undefined): boolean {
  const spoken = (statements: ReadonlyArray<Record<string, unknown>>): boolean => statements.every((statement) => statement.verdict === 'pass' || typeof statement.english === 'string' || isRecord(statement.data) && typeof statement.data.english === 'string');
  if (Array.isArray(envelope?.item_statuses)) return rowsOf(envelope.item_statuses).every((row) => rowsOf(row.requirements).every((requirement) => spoken(rowsOf(requirement.statements))));
  const partitions = isRecord(envelope?.result) && isRecord(envelope.result.partitions) ? envelope.result.partitions : {};
  return Object.values(partitions).every((rows) => rowsOf(rows).every((row) => rowsOf(row.requirements).every((requirement) => spoken(rowsOf(requirement.claims).map((claim) => claim.statement).filter(isRecord)))));
}

export function answerStatuses(envelope: Record<string, unknown> | null): AnswerStatus[] {
  if (!envelope) return [];
  if (Array.isArray(envelope.item_statuses)) {
    return rowsOf(envelope.item_statuses).map((row) => ({
      item: String(row.item), disposition: String(row.disposition),
      requirements: rowsOf(row.requirements).map((requirement) => ({
        requirement: String(requirement.requirement), status: statusOf(requirement), failed: failedBy(requirement, rowsOf(requirement.statements)),
        statements: rowsOf(requirement.statements).flatMap((statement) => (typeof statement.text === 'string' ? [statement.text] : [])), english: rowsOf(requirement.statements).flatMap((statement) => inEnglish(statement, statement.pointer)),
      })),
    }));
  }
  const partitions = isRecord(envelope.result) && isRecord(envelope.result.partitions) ? envelope.result.partitions : {};
  return Object.entries(partitions).flatMap(([disposition, rows]) => rowsOf(rows).map((row) => ({
    item: String(row.item), disposition,
    requirements: rowsOf(row.requirements).map((requirement) => ({
      requirement: String(requirement.requirement), status: statusOf(requirement), failed: failedBy(requirement, rowsOf(requirement.claims).map((claim) => claim.statement).filter(isRecord)),
      statements: rowsOf(requirement.claims).flatMap((claim) => (isRecord(claim.statement) && typeof claim.statement.text === 'string' && claim.statement.verdict !== 'pass' ? [claim.statement.text] : [])),
      english: rowsOf(requirement.claims).flatMap((claim) => (isRecord(claim.statement) && claim.statement.verdict !== 'pass' ? inEnglish(claim.statement, claim.pointer) : [])),
    })),
  })));
}
