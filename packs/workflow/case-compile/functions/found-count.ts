// What a failed check that counts, or that wants a number beside its text, had before it: how often the text stands in the output, counted as the executor counts, and which numbers stand there. The log of the
// runner says only that a text was not found 100 times. One analysis went through a table of 100 rows by hand to learn that 99 of them had it. The self-check counts with the same
// function (output-trial.ts). Of an output that did not come back nothing is said: told how often it can have had the text at most, writers took that for the number that was seen.
import { timesFound } from './block-runtime.ts';
import { escapedLiteral } from './blocks.ts';
import { numberCheck, numbersBeside } from './number-check.ts';
import { promptAlone } from './terminal-line.ts';

/** What a check reads of a step, word for word: the echo of the command, and the reply with the prompt that ends it. cut: its beginning did not come back. */
export interface StepAnswer { echo: string; reply: string; cut?: true }
/**
 * times: how often the text stands in the output, in_echo of them in the echo of the command. numbers: for a check that wants one of a range, those beside the text, the least first; of more than five, which
 * different counts, the least and the greatest. cut: this is so of the end of the output, for its beginning did not come back.
 */
export interface Found { times: number; in_echo?: number; numbers?: string[]; different?: number; cut?: true }
/** The part of a check that says what it looks for. */
export interface LooksFor { text: string; op?: string; count?: number; min?: number; max?: number }
/** Whether a check that failed leaves open how often its text was there, or beside which numbers. */
export const leavesOpen = (check: LooksFor): boolean => check.count !== undefined || numberCheck(check) !== null;

/** What the executor puts in the place of a part of an output that it does not hand back: within a line, on a line of its own, or in the place of what an earlier read of a repeated one printed. */
export const PART_LEFT_OUT = /\(\d+ characters left out\)/;
/** Such a part, or what the gateway puts in the place of a path, a home or a secret. A text may have stood there. */
const KEPT_BACK = new RegExp(String.raw`<internal-path>|<user-home>|<redacted>|(?<!\*)\*{4}(?!\*)|${PART_LEFT_OUT.source}`);
/** Whether a line begins as the echo of a command does, up to the first path in it. */
function isEcho(line: string, command: string): boolean {
  const bare = (text: string): string => text.replace(/\s+/g, ''), head = bare(command).split('/')[0]!.slice(0, 24);
  return head.length > 2 && bare(line).startsWith(head);
}
/** An answer by its two parts. An echo with something kept back is that of the command as it was sent. */
export const stepAnswer = (echo: string, reply: string, command: string, cut?: true): StepAnswer => ({ echo: KEPT_BACK.test(echo) ? command : echo, reply, ...(cut ? { cut } : {}) });

const STAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ?/, SEARCHED = /#{2,}\s*(?:Fail|Success) Num\s*\d+\s*:.*\bin\s*:\s*$/;
const ENTRY = /^(?:#{4,}\s*(?:(?:Fail|Success) Num|step\s*\d|The (?:failed|passed) check|(?:begin|end) case|FAIL|PASS)|\S+(?: - sends command in \w+|\s+executes command)\s*:|\*{8,}\s+case discription)/;
/**
 * What the log of the runner prints under the line of a check: all that the check searched, also where the session has more. Null where the log came back without it. line: the number of that line.
 * The output of a script has no echo.
 */
export function printedUnder(log: string, line: number, command = ''): StepAnswer | null {
  const lines = log.split(/\r\n|\n|\r/);
  if (!SEARCHED.test(lines[line - 1] ?? '')) return null;
  const said = lines.slice(line).map((text) => text.replace(STAMP, '')), end = said.findIndex((text) => ENTRY.test(text)), [first = '', ...rest] = said.slice(0, end < 0 ? undefined : end);
  if (!first.trim() && !rest.join('').trim()) return null;
  return isEcho(first, command) ? stepAnswer(first, ['', ...rest].join('\n'), command) : { echo: '', reply: [first, ...rest].join('\n') };
}

const LISTED = 5;
/** What stands in an answer of what a failed check looks for. Null where it cannot be known: a part was kept back, or the answer has what the check asks for, so that the check was given another text. */
export function foundIn({ echo, reply, cut }: StepAnswer, check: LooksFor): Found | null {
  const lines = reply.trimEnd().split('\n'), number = numberCheck(check), pattern = escapedLiteral(check.text), output = echo + reply;
  if (!leavesOpen(check) || KEPT_BACK.test([echo, ...(promptAlone(lines.at(-1)!) ? lines.slice(0, -1) : lines)].join('\n'))) return null;
  const times = timesFound(output, pattern), in_echo = timesFound(echo, pattern), numbers = number ? [...new Set(numbersBeside(number.op, pattern, output))].sort((a, b) => Number(a) - Number(b)) : undefined;
  // Nothing but the text itself says that the end of an answer is one of this command.
  if (cut ? !times : number === null && times === check.count) return null;
  if (number && numbers!.some((one) => Number(one) >= number.min && Number(one) <= number.max)) return null;
  return { times, ...(in_echo ? { in_echo } : {}), ...(!numbers ? {} : numbers.length > LISTED ? { numbers: [numbers[0]!, numbers.at(-1)!], different: numbers.length } : { numbers }), ...(cut ? { cut } : {}) };
}

/** The same as words behind what the check looks for: `"(w1)" 100 times: the output has it 99 times`. Model-facing. */
export function foundSaid({ times, in_echo, numbers, different, cut }: Found): string {
  const output = cut ? 'the end of the output, all that the session file has of it,' : 'the output', echo = !in_echo ? '' : `${in_echo === times ? '' : `, ${in_echo} of them`} in the echo of the command`;
  if (!times) return `the output does not have ${numbers ? 'that text' : 'it'}`;
  if (!numbers) return `${output} has it ${times} time${times === 1 ? '' : 's'}${echo}`;
  if (!numbers.length) return `${output} has that text${in_echo === times ? ` only${echo}` : ', and no number that stands alone there'}`;
  return `${output} has ${different === undefined ? numbers.join(', ').replace(/, ([^,]*)$/, ' and $1') : `${different} different numbers, from ${numbers.join(' to ')},`} there`;
}
