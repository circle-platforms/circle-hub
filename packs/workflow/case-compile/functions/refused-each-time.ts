// Which commands of a plan the devices have refused each time so far. The first batch of a compile came back on 2026-12-26: the device had refused one command in all 19 cases whose records show what it answered, and 136 of the 139 finished
// plans that waited for the devices sent the same command. Nothing told them, and each would have lost a run of its own before its writer heard of it.
// It is told as a fact and refuses nothing: another plan can make other settings before the command. A plan that looks for the refusal, for its case is about that, is neither counted nor told.
// A run speaks for a command where its record has the answer to the end. Where the record is cut, or does not have the command, it says nothing either way: two of those cases had come back without the beginning of their sessions and with empty
// lists of refusals, although the device had refused the command there too. A run that passed comes back without sessions, and of most of its commands it is known that they were sent and not what came back. It ends the fact all the same, for that is
// the careful side, and no text says for it that the device took the command.
// Commands are compared by their place in the locked tree. That a value of one is fixed, as the version of a protocol is, the tree does not say, which has it as a text like a name, and the forms of sibling-reference.ts leave values out. So each
// answer is told with the command that got it.
import { escapedLiteral } from './blocks.ts';
import { commandTokens } from './generated/skills/command-tools/command-check/grammar.ts';
import type { Fact, PastRun } from './output-trial.ts';
import { deviceCommandLines } from './plan-commands.ts';
import type { RuntimeProfile } from './profile.ts';
import type { RuntimeContract } from './runtime-contract.ts';
import type { PlanSlots } from './slots.ts';

/** A command that the device carried out, with the prompt it was typed at, what it answered, line by line, and the file that has it. `echo_cut`: the terminal drew its echo over, and `command` is the beginning of it. */
export interface CarriedCommand { command: string; prompt?: string; reply: string[]; file: string; echo_cut?: true }
/** A command that the device refused, as the returns list it (execution_refused, or syntax_rejected with `syntax` and the word that the device stopped at, `token`). `reply`: the end of the answer. */
export interface RefusedCommand extends CarriedCommand { syntax?: true; token?: string }
/**
 * What a run says of the commands that its plan sends to a device at one place of the locked tree: whether it shows one carried out (`carried`: the first of them) or passed (`passed`, where it does not show the answer), those that the device refused, and
 * whether it refused one as the plan expects. With none of them the record does not show an answer.
 */
export interface AtPlace { place: string; carried?: CarriedCommand; passed?: true; refused?: RefusedCommand[]; expected?: true }
const bare = (command: string): string => command.replace(/"/g, '').replace(/\s+/g, ' ').trim();
/** Whether a plan looks for this refusal: a text that it looks for in the answer to the command stands there, and not in the command, whose echo has it whatever the device answers. */
function looksFor(text: string, line: string, { reply }: Pick<CarriedCommand, 'reply'>): boolean { const pattern = new RegExp(escapedLiteral(text)); return pattern.test(reply.join('\n')) && !pattern.test(line); }
/** The texts that a plan looks for in the output of each of its steps, by the index of the step. That a text must not stand there expects no refusal. */
export function looksOf(slots: PlanSlots): Map<number, string[]> {
  const looks = new Map<number, string[]>();
  for (const expect of slots.expects) if ((expect.operator ?? expect.op) !== 'not_found' && expect.comparison === undefined && !expect.register && expect.text) looks.set(expect.after - 1, [...looks.get(expect.after - 1) ?? [], expect.text]);
  return looks;
}

/**
 * That for each place at which the plan of a run sends a command, its cleanup included (`sent`), with the texts that the plan looks for in the answer (`looks`). `carried`: the commands whose answer the record has to its end, without a refusal. A command
 * at a place that the plan does not have is the executor's.
 */
export function commandsAt({ passed, sent, looks = [], refused, carried }: { passed: boolean; sent: readonly string[]; looks?: ReadonlyArray<{ line: string; text: string }>; refused: readonly RefusedCommand[]; carried: readonly CarriedCommand[] }, placeOf: (command: string) => string | null): AtPlace[] {
  const at = new Map<string, AtPlace>(), of = (command: string): AtPlace | undefined => at.get(placeOf(command) ?? '');
  for (const command of sent) { const place = placeOf(command); if (place !== null) at.set(place, { place }); }
  // Where an echo was cut short the plan has the whole of the command, as long as one alone begins so.
  const wholeOf = ({ command, echo_cut }: CarriedCommand): string | undefined => { if (!echo_cut) return command; const all = [...new Set(sent.filter((line) => bare(line).startsWith(bare(command))))]; return all.length === 1 ? all[0] : undefined; };
  const answered = new Set<string>();
  for (const refusal of refused) {
    const whole = wholeOf(refusal), one = whole === undefined ? undefined : of(whole);
    if (whole === undefined || one === undefined) continue;
    answered.add(bare(whole));
    if (looks.some(({ line, text }) => bare(line) === bare(whole) && looksFor(text, line, refusal))) one.expected = true; else (one.refused ??= []).push({ ...refusal, command: whole });
  }
  for (const command of carried) { const whole = wholeOf(command), one = whole === undefined ? undefined : of(whole); if (one) { one.carried ??= { ...command, command: whole! }; answered.add(bare(whole!)); } }
  // A case that is about a refusal and passes has shown that refusal, and nothing of a command carried out.
  if (passed) for (const command of sent) { const one = of(command); if (one && !one.carried && !answered.has(bare(command))) one.passed = true; }
  return [...at.values()];
}

/** A command that a plan sends, its place in the locked tree, and the texts that the plan looks for in the answer. */
export interface SentAt { line: string; place: string; looks?: readonly string[] }
/** The commands that a plan sends to the devices, without those of its cleanup. */
export function sentAt(slots: PlanSlots, contract: RuntimeContract, profile: RuntimeProfile, placeOf: (command: string) => string | null): SentAt[] {
  const looks = looksOf(slots);
  return deviceCommandLines(contract, profile, slots).flatMap(({ line, stepIndex }) => (slots.steps[stepIndex]!.cleanup ? [] : line.split('\n').flatMap((one) => { const place = placeOf(one), texts = looks.get(stepIndex); return place === null ? [] : [{ line: one.trim(), place, ...(texts ? { looks: texts } : {}) }]; })));
}

const ENOUGH = 2, SHOWN = 3, SAID_CHARS = 200, LINE_CHARS = 120, LEAST_CHARS = 40, REMARK_LINES = 3;
const wordsOf = (place: string): string => place.split('/').slice(2).map(decodeURIComponent).join(' ');
const clip = (text: string, chars: number): string => (text.length > chars ? `${text.slice(0, chars)}...` : text);
const several = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;
/** What was typed into a command, a key or a certificate, stands in the answer too and is none of the device's words. */
const TYPED_IN = /^(?:[A-Za-z0-9+/]{4,}={1,2}|[A-Za-z0-9+/]{40,}|\.+)$/, TYPED_FROM = /^-{5}BEGIN /, TYPED_TO = /^-{5}END /;
function ownWords(reply: readonly string[]): string[] {
  const lines = reply.map((line) => line.trim()), out: string[] = [];
  // Of a long answer the end alone is kept: then the lines before the last one of a key are of the key too.
  let typed = lines.findIndex((line) => TYPED_TO.test(line)) >= 0 && !lines.slice(0, lines.findIndex((line) => TYPED_TO.test(line))).some((line) => TYPED_FROM.test(line));
  for (const line of lines) { typed ||= TYPED_FROM.test(line); if (!typed && line !== '' && !TYPED_IN.test(line)) out.push(line); if (TYPED_TO.test(line)) typed = false; }
  return out;
}
/** The end of an answer in the device's own words, in whole lines as far as there is room: what is wrong it says there. */
function lastWords({ reply }: Pick<CarriedCommand, 'reply'>): string {
  const kept: string[] = [];
  let room = SAID_CHARS;
  for (const line of ownWords(reply).reverse()) {
    if (kept.length && line.length > room) { if (room > LEAST_CHARS) kept.unshift(clip(line, room)); break; }
    kept.unshift(clip(line, SAID_CHARS)); room -= line.length;
  }
  return kept.join(' / ');
}
const ADDRESS = /\b\d{1,3}(?:\.\d{1,3}){3}\b|(?<![\w:])[\da-fA-F]*:[\da-fA-F:]*:[\da-fA-F:]*/g;
/** A text without the values of a command, the longest first. */
function withoutValues(text: string, command: string, place: string): string {
  const given = (commandTokens(command)?.map((token) => token.value) ?? command.split(/\s+/)).slice(place.split('/').length - 2).filter((value) => value.length > 1).sort((a, b) => b.length - a.length);
  return given.reduce((said, value) => said.replaceAll(value, 'N'), text);
}
/** What a syntax error is about: which word of the command, and of a value how it is written. An address with a port and one without are two forms, and a device can refuse both. */
function markedIn({ command, token }: RefusedCommand, place: string): string {
  if (token === undefined) return '^';
  const words = commandTokens(command)?.map((one) => one.value) ?? command.split(/\s+/), at = words.indexOf(token);
  return `${at} ${at >= 0 && at < place.split('/').length - 2 ? token : token.replace(ADDRESS, 'N').replace(/[\p{L}\p{N}_.-]+/gu, 'N')}`;
}
/** An answer without what differs from case to case: the values of its own command, what stands in quotes, addresses and numbers. */
const formOf = (refusal: RefusedCommand, place: string): string => (refusal.syntax ? markedIn(refusal, place) : withoutValues(lastWords(refusal), refusal.command, place).replace(/"[^"]*"/g, 'N').replace(ADDRESS, 'N').replace(/\d+/g, '#'));
/** Whether a plan looks for a refusal that another case got: the text may have the plan's own names in it. */
const looksForLike = (text: string, line: string, refusal: RefusedCommand, place: string): boolean => looksFor(text, line, refusal) || looksFor(withoutValues(text, line, place), withoutValues(line, line, place), { reply: refusal.reply.map((one) => withoutValues(one, refusal.command, place)) });
/** A command as the session has it: the prompt in front of it says in which mode, and in which partition, it was sent. */
const sentAs = ({ prompt = '', command }: CarriedCommand): string => JSON.stringify(clip(prompt + command, LINE_CHARS));
/** One answer, with the command that got it, a file that has it, and how many more cases got the like. */
const saidOf = (refusal: RefusedCommand, cases: number): string => {
  const words = lastWords(refusal), to = sentAs(refusal);
  const how = refusal.syntax ? (refusal.token === undefined ? `refused ${to} as a syntax error` : `marked ${JSON.stringify(clip(refusal.token, LINE_CHARS))} in ${to} as a syntax error`) : words ? `said ${JSON.stringify(words)} to ${to}` : `refused ${to}`;
  return `${how} (${refusal.file})${cases > 1 ? `, and the like in ${several(cases - 1, 'more case')}` : ''}`;
};
/** A command that was carried out, and what the device remarked to it. A longer answer is the output that was asked for. */
const carriedAs = (one: CarriedCommand): string => { const words = ownWords(one.reply), said = words.length && words.length <= REMARK_LINES ? lastWords(one) : ''; return `it carried out ${sentAs(one)}${said ? ` and said ${JSON.stringify(said)}` : ''} (${one.file})`; };
const listed = (parts: readonly string[]): string => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}` : parts.join());

type Runs = ReadonlyArray<Pick<PastRun, 'case' | 'commands' | 'other_rules'>>;
/** A fact on the commands of a plan at one place of the locked tree. `each`: the device refused them in two other cases or more, and no run shows one carried out or has passed with one, those of the plan's own case included. */
export type RefusedFact = Fact & { place: string; each: boolean };
/**
 * One fact for each place at which a plan sends a command that the device refused in another case: in how many of the cases that ran with such a command that was so by now, in how many it carried one out, what it answered and to which command. `runs` are
 * those of the compile on this build, the newest first. A refusal that a plan looks for counts for none, and is no news to the plan that looks for it.
 */
export function refusedSoFar(lines: readonly SentAt[], runs: Runs, own: string | undefined): RefusedFact[] {
  return [...Map.groupBy(lines, ({ place }) => place)].flatMap(([place, all]) => {
    const ran = runs.flatMap((run) => (run.commands ?? []).filter((one) => one.place === place).map((one) => ({ run, ...one }))), others = ran.filter(({ run }) => run.case !== own), mine = ran.filter(({ run }) => run.case === own), refusals = others.filter((one) => one.refused);
    const casesOf = (some: typeof others, but: ReadonlyArray<ReadonlySet<string>> = []): Set<string> => new Set(some.map(({ run }) => run.case).filter((one) => !but.some((set) => set.has(one))));
    const cases = casesOf(others), refused = casesOf(refusals), carried = casesOf(others.filter((one) => one.carried)), passed = casesOf(others.filter((one) => one.passed), [refused, carried]), expected = casesOf(others.filter((one) => one.expected), [refused, carried, passed]);
    const again = casesOf(others.filter((one) => one.passed), [carried]), later = [...again].filter((one) => refused.has(one)).length, silent = [...cases].filter((one) => ![refused, carried, expected, passed].some((set) => set.has(one))).length;
    const sent = all.filter(({ line, looks = [] }) => !looks.some((text) => refusals.some((one) => one.refused!.some((refusal) => looksForLike(text, line, refusal, place)))));
    if (!refused.size || !sent.length) return [];
    const answers = new Map<string, { refusal: RefusedCommand; cases: Set<string> }>();
    for (const { run, refused: list } of refusals) for (const refusal of list!) { const form = formOf(refusal, place), same = answers.get(form); if (same) same.cases.add(run.case); else answers.set(form, { refusal, cases: new Set([run.case]) }); }
    const by = [...answers.values()].sort((a, b) => b.cases.size - a.cases.size), commands = [...new Set(sent.map(({ line }) => clip(line, LINE_CHARS)))], named = commands.slice(0, SHOWN).map((one) => JSON.stringify(one));
    const took = [...new Map(others.flatMap((one) => (one.carried ? [[one.carried.command, one.carried] as const] : []))).values()].slice(0, SHOWN - 1).map(carriedAs);
    // The executor may take a command now that it did not take then (executor-rules.ts).
    const since = [...refused].filter((one) => refusals.every(({ run }) => run.case !== one || run.other_rules)).length, words = JSON.stringify(wordsOf(place));
    const counts = [`the device refused it in ${refused.size}${later ? ` (${later} of these passed in another run with such a command, whose log does not show the answer)` : ''}`, ...(carried.size ? [`carried it out in ${carried.size}`] : []), ...(expected.size ? [`in ${expected.size} more the plan looks for the refusal`] : []), ...(passed.size ? [`in ${passed.size} more the case passed and its log does not show the answer`] : []),
      ...(silent ? [`the record${silent === 1 ? ' of the other one does' : `s of the other ${silent} do`} not show its answer`] : [])];
    const done = carried.size > 0 || again.size > 0, own_did = mine.some((one) => one.carried) ? 'A run of this case itself carried it out.' : mine.some((one) => one.passed) ? 'A run of this case itself passed with it.' : '';
    const [first, ...more] = by.slice(0, SHOWN).map((one, n) => `${n ? 'it' : 'The device'} ${saidOf(one.refusal, one.cases.size)}`);
    return [{
      place, each: refused.size >= ENOUGH && !done && own_did === '', at: named, heads: [`The plan sends ${named.join(', ')}${commands.length > SHOWN ? ` and ${commands.length - SHOWN} more like it` : ''}`],
      said: [counts.length > 1 || later ? `Of the ${cases.size} other cases of this compile that have run with ${words} on this build, ${listed(counts)}.` : `The device refused ${words} in ${cases.size === 1 ? 'the one other case' : `all ${cases.size} other cases`} of this compile that ${cases.size === 1 ? 'has' : 'have'} run with it on this build.`,
        ...(done ? [] : own_did ? [own_did] : ['No run on this build so far shows it carried out.']), ...(done && own_did ? [own_did] : []), ...(since ? [`The executor has published other rules since ${since === refused.size ? 'these cases' : `${since} of these cases`} ran.`] : []), ...(by.length > SHOWN ? [`It gave ${by.length} different answers.`] : [])].join(' '),
      first, lines: [...took.slice(0, 1), ...more, ...took.slice(1)],
    }];
  });
}
/** Those of them for which a finished plan that waits goes to its writer first. */
export const refusedEachTime = (lines: readonly SentAt[], runs: Runs, own: string | undefined): RefusedFact[] => refusedSoFar(lines, runs, own).filter((one) => one.each);
