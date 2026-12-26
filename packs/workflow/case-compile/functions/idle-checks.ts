// Checks of a plan that pass whether or not what the author expects holds. Eleven of 115 delivered cases of one compile passed on such a check.
import { configures, ownText, type SentCommand } from './generated/skills/case-fidelity/fidelity-audit/index.ts';
import { escapedLiteral } from './blocks.ts';
import { isNumberOp, numberCheck, numberSaidEnglish } from './number-check.ts';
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

/**
 * A number that a check holds against a range alone, although the plan reads the same command before and uses nowhere what it got. A number that only grows stood in such a range before the case
 * as well: a device had counted 55,641 streams when a case of one compile asked for 1 or more, and the check would have passed had it counted none. The case beside it, with the same expected
 * result, takes the number out of both readings and compares them. A check for one number alone needs no reading before it, and what the device had counted before a command that changes it, such
 * as one that clears its statistics, says nothing of the number after it.
 */
export function unusedReadings(expects: readonly PlanExpect[], steps: ReadonlyArray<Pick<PlanStep, 'object' | 'method' | 'args' | 'id' | 'save_as' | 'input_register' | 'output'>>): Array<{ expect: number; message: string }> {
  const taken = new Set([...steps.map((step) => step.input_register), ...expects.flatMap((expect) => [expect.register, expect.actual_register])]), looked = new Set(expects.map((expect) => expect.after - 1));
  const used = (step: (typeof steps)[number]): boolean => step.save_as !== undefined && taken.has(step.save_as);
  return expects.flatMap((expect, index) => {
    const read = steps[expect.after - 1], check = numberCheck(expect);
    if (!read || !check || check.min === check.max || used(read)) return [];
    // A step without an output to read is one that changes something; a cell is taken from an output that is there already.
    const changed = steps.findLastIndex((step, at) => at < expect.after - 1 && step.output !== true && step.input_register === undefined && (step.object === read.object || configures(step.method)));
    const before = steps.find((step, at) => at > changed && at < expect.after - 1 && step.output === true && step.object === read.object && step.args[0] === read.args[0] && !looked.has(at) && !used(step));
    return before === undefined ? [] : [{ expect: index, message: `${before.id ?? 'An earlier step'} and ${read.id ?? 'the step of this check'} both read ${JSON.stringify(read.args[0])}, and nothing in the plan uses what the first of them got. This check holds the number against a range alone: ${numberSaidEnglish(check, JSON.stringify(expect.text))}. It passes whether or not the number changed between the two` }];
  });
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
