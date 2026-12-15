// What a submit_result answer says of each item. A call that preferred a minimal return (Prefer: return=minimal, which the
// tools of this pack send) gets the statuses of the items in the place of the whole result (item_statuses); a Hub that does
// not know the preference still sends the result, and the same rows are read from it.
import { isRecord } from './text.ts';

export interface AnswerStatus {
  item: string;
  /** The partition of the result the item is in. */
  disposition: string;
  /** For each requirement its status and what its claims that did not pass state (their texts). */
  requirements: Array<{ requirement: string; status: string | null; statements: string[] }>;
}

const rowsOf = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.filter(isRecord) : []);
const statusOf = (requirement: Record<string, unknown>): string | null => (typeof requirement.status === 'string' ? requirement.status : null);

export function answerStatuses(envelope: Record<string, unknown> | null): AnswerStatus[] {
  if (!envelope) return [];
  if (Array.isArray(envelope.item_statuses)) {
    return rowsOf(envelope.item_statuses).map((row) => ({
      item: String(row.item), disposition: String(row.disposition),
      requirements: rowsOf(row.requirements).map((requirement) => ({
        requirement: String(requirement.requirement), status: statusOf(requirement),
        statements: rowsOf(requirement.statements).flatMap((statement) => (typeof statement.text === 'string' ? [statement.text] : [])),
      })),
    }));
  }
  const partitions = isRecord(envelope.result) && isRecord(envelope.result.partitions) ? envelope.result.partitions : {};
  return Object.entries(partitions).flatMap(([disposition, rows]) => rowsOf(rows).map((row) => ({
    item: String(row.item), disposition,
    requirements: rowsOf(row.requirements).map((requirement) => ({
      requirement: String(requirement.requirement), status: statusOf(requirement),
      statements: rowsOf(requirement.claims).flatMap((claim) => (isRecord(claim.statement) && typeof claim.statement.text === 'string' && claim.statement.verdict !== 'pass' ? [claim.statement.text] : [])),
    })),
  })));
}
