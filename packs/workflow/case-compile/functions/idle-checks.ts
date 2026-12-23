// Checks of a plan that pass whether or not what the author expects holds. Eleven of 115 delivered cases of one compile passed on such a check.
import { configures, ownText, type SentCommand } from './generated/skills/case-fidelity/fidelity-audit/index.ts';
import { searchPattern } from './block-runtime.ts';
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

const HAN = /\p{Script=Han}/u;
/**
 * The absence of the author's own Chinese sentence in what a device prints: the device writes another language, so the check passes whether or not the
 * thing happened. One plan looked for “匹配rpz防火墙” in a log whose line for a match is in English. A text that the plan itself put on the device
 * before the query can be printed there, and its absence is a real check.
 */
export function emptyAbsences(expects: readonly PlanExpect[], steps: ReadonlyArray<Pick<PlanStep, 'object' | 'method' | 'args'>>): Array<{ expect: number; message: string }> {
  const devices = new Set(steps.filter((step) => configures(step.method)).map((step) => step.object));
  return expects.flatMap((expect, index) => {
    const read = steps[expect.after - 1];
    if ((expect.operator ?? expect.op) !== 'not_found' || !HAN.test(expect.text) || !read || !devices.has(read.object)) return [];
    if (steps.slice(0, expect.after - 1).some((step) => devices.has(step.object) && step.args.some((arg) => arg.includes(expect.text)))) return [];
    return [{ expect: index, message: `The output of "${read.args.join(' ').slice(0, 80)}" never carries ${JSON.stringify(expect.text)}: it is a sentence of the author, and no command of this plan puts it on the device. This check passes whether or not the thing happened` }];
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

/** What dig prints for a lookup that failed: the server answered, and its answer is an error. */
const failedLookup = (command: string): string => `; <<>> DiG 9.18 <<>> ${command}
;; global options: +cmd
;; Got answer:
;; ->>HEADER<<- opcode: QUERY, status: SERVFAIL, id: 1
;; flags: qr rd ra; QUERY: 1, ANSWER: 0, AUTHORITY: 0, ADDITIONAL: 1

;; OPT PSEUDOSECTION:
; EDNS: version: 0, flags:; udp: 4096
;; QUESTION SECTION:
;${command}	IN	A

;; Query time: 4 msec
;; SERVER:
;; MSG SIZE  rcvd: 44`;
const passes = (expect: PlanExpect, output: string): boolean => {
  const { text, count } = expect, found = output.match(new RegExp(searchPattern({ ...expect, text: unescaped(text) ?? text }), 'g'))?.length ?? 0;
  return count === undefined ? found > 0 : found === count;
};

/**
 * A plan whose lookups are all checked by text that a failed answer carries as well. Three delivered cases, whose authors expect a recursive lookup to
 * succeed, passed on four and eight answers with status SERVFAIL each, because "Got answer:" was their only check. One lookup with a check that a failed
 * answer does not pass is enough: a lookup before the rule is set may show only that the device answers. A check that names SERVFAIL expects the failure.
 */
export function lookupsThatMayFail(expects: readonly PlanExpect[], steps: ReadonlyArray<Pick<PlanStep, 'args' | 'origin'>>): { step: number; message: string } | null {
  const lookups = steps.flatMap((step, index) => {
    const command = /(?:^|[\s;&|(])dig\s+([^;&|]+)/.exec(step.args[0] ?? '')?.[1]?.trim();
    const checks = expects.filter((expect) => expect.after === index + 1 && !['not_found', 'equals'].includes(expect.operator ?? expect.op ?? ''));
    return command === undefined || !checks.length ? [] : [{ step: index, failed: `${step.args[0]}\n${failedLookup(command)}`, checks }];
  });
  const [first] = lookups;
  if (first === undefined || lookups.some(({ failed, checks }) => checks.some((check) => check.text.includes('SERVFAIL') || !passes(check, failed)))) return null;
  return { step: first.step, message: `Every lookup of this plan is checked only by text that dig prints for a failed answer (status SERVFAIL) too: ${[...new Set(lookups.flatMap(({ checks }) => checks.map((check) => check.text)))].slice(0, 6).map((text) => JSON.stringify(text)).join(', ')}` };
}
