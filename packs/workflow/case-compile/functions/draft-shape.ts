// The form of a draft (plan-ir@1), checked by the schema that tools/plan-ir.md is made from. The lowering takes the fields it knows, and until 2026-12-23 every other one was
// dropped without a word: a count became a mere "found", a binding without a role took the address of some host, and a gap written at the top of the file reached nobody.
import { BASE_IR_SCHEMA, type PlanLoweringProblem } from './generated/skills/command-tools/plan-lowering/index.ts';
import { shapeProblems } from './slot-record.ts';
import { isRecord } from './text.ts';

const problemsOf = shapeProblems(BASE_IR_SCHEMA), TOP = BASE_IR_SCHEMA.properties;
const isEmpty = (value: unknown): boolean => value === null || value === '' || (Array.isArray(value) ? !value.length : isRecord(value) && !Object.keys(value).length);

/**
 * An expected result that the plan does not show. The Hub leaves a case with one undecided, the audit sends it back, and no report reads the entry, so such a plan went
 * from writer to writer. The one end that people hear of is a case its writer declares skipped: it stops there, and the reason stands in the report.
 */
function unmetProblem(row: Record<string, unknown>, at: number, item: unknown): PlanLoweringProblem {
  const words = [row.missing, row.next_action].filter((text) => typeof text === 'string' && text.trim()).map((text) => String(text).trim());
  const skipped = JSON.stringify({ schema: 'plan-ir@1', item, handling: 'skipped', reason: words.join('；') || '<in Chinese: what is missing, and what would settle it>' });
  return { code: 'expected_result_unmet', pointer: `/obligations/${at}/status`, message: `status received "unmet"; it takes "asserted", with the ids of the assertions that show this expected result. A case goes to the devices only when each of its expected results is shown. Where nothing can show this one, the file of the case is ${skipped}: the case ends with that reason, which people read in the report` };
}

/** What is wrong with the form of a draft, each at its place with what stands there and what is taken. */
export function draftProblems(draft: Record<string, unknown>): PlanLoweringProblem[] {
  // An unknown field without anything in it loses nothing: one plan that passed on the devices had "unmet": [].
  const given = Object.fromEntries(Object.entries(draft).filter(([key, value]) => Object.hasOwn(TOP, key) || !isEmpty(value)));
  const rows = Array.isArray(given.obligations) ? given.obligations : [], unmet = rows.map((row) => isRecord(row) && row.status === 'unmet');
  if (unmet.includes(true)) given.obligations = rows.map((row, i) => (unmet[i] ? { expectation: '-', status: 'asserted', assertions: ['-'] } : row));
  return [...rows.flatMap((row, i) => (unmet[i] ? [unmetProblem(row as Record<string, unknown>, i, draft.item)] : [])), ...problemsOf(given).map((row) => ({ code: 'invalid_ir', ...row }))];
}
