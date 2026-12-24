// Checks of a plan that pass whether or not what the author expects holds. Eleven of 115 delivered cases of one compile passed on such a check.
import { configures, ownText, type SentCommand } from './generated/skills/case-fidelity/fidelity-audit/index.ts';
import { escapedLiteral } from './blocks.ts';
import { isNumberOp } from './number-check.ts';
import type { PlanExpect, PlanStep } from './slots.ts';

/**
 * An assertion on a device's output that finds only what the plan wrote itself, a marker in a log format or a name in a request, passes for every
 * request the device handles. Five delivered cases, whose authors expect the log to show whether a rule matched, had no other check of the log.
 */
export function ownTextAdvice(expects: readonly PlanExpect[], steps: ReadonlyArray<Pick<PlanStep, 'object' | 'method' | 'args' | 'id'>>): string[] {
  const sent = steps.map((step, index): SentCommand => ({ block: index + 1, object: step.object, configures: configures(step.method), text: step.args.join('\n') }));
  const named = (block: number): string => steps[block - 1]?.id ?? `/steps/${block - 1}`;
  // The number beside a text is the device's own, also where the plan wrote the text.
  const looked = (op: string): boolean => !['not_found', 'equals'].includes(op) && !isNumberOp(op);
  const rows = expects.map((expect) => ({ expect, own: looked(expect.operator ?? expect.op ?? '') ? ownText(expect.text, expect.after, sent) : [] }));
  return rows.filter(({ expect, own }) => own.length > 0 && rows.every((other) => other.expect.after !== expect.after || other.own.length > 0)).map(({ expect, own }) =>
    `The assertion ${JSON.stringify(expect.text)} on the output of ${named(expect.after)} finds only what this plan wrote itself: ${own.map(({ word, block }) => `"${word}" in ${named(block)}`).join(', ')}. The device prints that for every request it handles, matched by a rule or not.`);
}

/** A run of blanks as the program writes it into the pattern of a search, and as the log of the runner shows it. */
const BLANKS = /\[ (?:\t|\\t)\]\+/g;
/** The text behind a pattern the program made, or null for a text that is no such pattern. */
const unescaped = (pattern: string): string | null => {
  const text = pattern.replace(BLANKS, ' ').replace(/\\([\\^$.*+?()[\]{}|])/g, '$1');
  return text !== pattern && escapedLiteral(text) === pattern.replace(BLANKS, '[ \\t]+') ? text : null;
};
/**
 * A text that holds the program's own sign for a run of blanks. The log of the runner shows every text as the pattern it searched for, and the program
 * makes that pattern from the text: one that already is the pattern is escaped a second time and finds nothing. Four of the five plans of one compile
 * were written after such a log and could not pass on any answer. A text that a command of the plan carries too can be printed as it stands.
 */
export function escapedTexts(expects: readonly PlanExpect[], steps: ReadonlyArray<Pick<PlanStep, 'args'>>, escapes: (expect: PlanExpect) => boolean): Array<{ expect: number; message: string }> {
  const said = new Set<string>();
  return expects.flatMap((expect, index) => {
    if (expect.register || said.has(expect.text) || !expect.text.match(BLANKS) || !escapes(expect) || steps.some((step) => step.args.some((arg) => arg.includes(expect.text)))) return [];
    said.add(expect.text);
    const text = unescaped(expect.text);
    return [{ expect: index, message: `The program escapes the signs of a text before the search, so ${expect.text} finds nothing. ${text === null ? 'A text is written as the output prints it and has no wildcards' : `Written as the output prints it, the text is ${text}`}` }];
  });
}
