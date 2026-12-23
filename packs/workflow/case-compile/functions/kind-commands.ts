// What the plans of one compile that ran say of a command a failed plan did not send: how the cases of its kind did with it, and how they did without it. An analyst has the material of one case alone.
// 16 cases of one kind failed up to three rounds in a row for want of one command, nearly every plan of that kind that sent it passed, and their analysts laid the failure on the device.
// Nothing here knows a product or a command: these are counts, said only where chance is no likely reason for them.
import { commandPath, type BriefKnowledge, type BriefPolicy } from './authoring-brief.ts';
import { readPlaces, type CaseRun } from './device-runs.ts';
import { commandPassages } from './specification.ts';

/** How many cases ran, and how many of them passed. */
export interface Tally { passed: number; of: number }
/** A command the author of a case names, or one value given to it: `value.at` is its place behind the command, counted from 1. */
export interface Kind { command: string; value?: { at: number; text: string } }
/** A command that the last plan of a case did not send, with the cases of one kind that ran with it and without it; a case that ran both ways is in both. `passed`: a run of each case that passed with it, newest first. */
export interface KindCommand { command: string; kind: Kind; sent: Tally; not_sent: Tally; passed: Array<{ case: string; plan: string }> }

/**
 * A command is named where at least so many cases passed with it, at least half of those that sent it and at most a quarter of those that did not, and where the difference is less likely by chance than this.
 * In 644 failures of three compiles that was so 33 times, for 20 cases: 13 passed in a later round with the command, and the other seven have not run again. With one in a hundred, nine cases were given
 * three commands that had nothing to do with their failure; with any command of the plan as a kind, and not only those the author names, a case was given one that it later passed without.
 */
const PASSED = 3, CHANCE = 0.001, SHOWN = 3, PLANS = 3;

const factorials = [0];
const logFactorial = (n: number): number => { for (let i = factorials.length; i <= n; i++) factorials.push(factorials[i - 1]! + Math.log(i)); return factorials[n]!; };
/** How likely it is by chance that so many or more of the cases that passed are among those that sent the command: one side of Fisher's exact test. */
export function chance(sent: Tally, not_sent: Tally): number {
  const a = sent.passed, b = not_sent.passed, c = sent.of - a, d = not_sent.of - b, fixed = logFactorial(a + b) + logFactorial(c + d) + logFactorial(a + c) + logFactorial(b + d) - logFactorial(a + b + c + d);
  let sum = 0;
  for (let x = 0; x <= Math.min(b, c); x++) sum += Math.exp(fixed - logFactorial(a + x) - logFactorial(b - x) - logFactorial(c - x) - logFactorial(d + x));
  return sum;
}

/** The commands a plan sends, by their place in the tree, and the kinds the plan is of. */
interface Sent { places: Set<string>; kinds: Map<string, Kind> }
const said = (place: string): string => place.split('/').slice(2).map(decodeURIComponent).join(' ');
function sentBy(lines: readonly string[], named: ReadonlySet<string>, placeOf: (line: string) => string | null): Sent {
  const places: Sent['places'] = new Set(), kinds: Sent['kinds'] = new Map();
  for (const line of lines) {
    const place = placeOf(line);
    if (place === null) continue;
    places.add(place);
    if (!named.has(place)) continue;
    kinds.set(place, { command: said(place) });
    const values = (line.trim().match(/"[^"]*"|\S+/g) ?? []).slice(place.split('/').length - 2).map((word) => word.replace(/^"|"$/g, ''));
    values.forEach((text, i) => { if (text) kinds.set(JSON.stringify([place, i, text]), { command: said(place), value: { at: i + 1, text } }); });
  }
  return { places, kinds };
}

/** Of the cases with these runs, how many passed in one of them: a case counts once however often it ran. */
const tally = (runs: ReadonlyArray<{ run: CaseRun }>): Tally => ({ passed: new Set(runs.filter(({ run }) => run.verdict === 'pass').map(({ run }) => run.case)).size, of: new Set(runs.map(({ run }) => run.case)).size });

/**
 * The commands that the last plan of the case `own` did not send and cases of its kind passed with, the least likely by chance first. `runs` is every run of the compile, newest first, each with what its
 * plan sends; a run whose verdict is neither pass nor fail says nothing. `authored`: what the author of the case wrote. Commands that only read are not compared.
 */
export function kindCommands(runs: readonly CaseRun[], own: string, ground: { authored: readonly string[]; knowledge: BriefKnowledge; policy: BriefPolicy | null }): KindCommand[] {
  const { authored, knowledge, policy } = ground, newest = runs.find((run) => run.case === own), named = new Set(commandPassages(authored.join('\n'), knowledge).keys());
  if (!newest?.sent || newest.verdict === 'pass' || !named.size) return [];
  const known = new Map<string, string | null>(), reads = readPlaces(knowledge, policy), placeOf = (line: string): string | null => { if (!known.has(line)) known.set(line, reads(line) === null ? commandPath(knowledge, line) : null); return known.get(line)!; };
  const last = sentBy(newest.sent, named, placeOf), judged = runs.flatMap((run) => (run.sent && (run.verdict === 'pass' || run.verdict === 'fail') ? [{ run, ...sentBy(run.sent, named, placeOf) }] : []));
  const found = new Map<string, KindCommand & { chance: number }>();
  for (const [key, kind] of last.kinds) {
    const alike = judged.filter(({ kinds }) => kinds.has(key));
    for (const place of new Set(alike.flatMap(({ run, places }) => (run.verdict === 'pass' ? [...places] : [])))) {
      if (last.places.has(place)) continue;
      const withIt = alike.filter(({ places }) => places.has(place)), sent = tally(withIt), not_sent = tally(alike.filter(({ places }) => !places.has(place)));
      if (sent.passed < PASSED || sent.passed * 2 < sent.of || not_sent.passed * 4 > not_sent.of) continue;
      const likely = chance(sent, not_sent), before = found.get(place), plans = new Map<string, { case: string; plan: string }>();
      if (likely >= CHANCE || before && before.chance <= likely) continue;
      for (const { run } of withIt) if (run.verdict === 'pass' && !plans.has(run.case)) plans.set(run.case, { case: run.case, plan: run.plan });
      found.set(place, { command: said(place), kind, sent, not_sent, passed: [...plans.values()], chance: likely });
    }
  }
  return [...found.values()].sort((a, b) => a.chance - b.chance).slice(0, SHOWN).map(({ chance: _likely, ...one }) => one);
}

/** The section of a task with what kindCommands found, and nothing where it found nothing. */
export function kindCommandLines(found: readonly KindCommand[]): string[] {
  if (!found.length) return [];
  const kindOf = ({ command, value }: Kind): string => `\`${command}\`${value ? ` whose value ${value.at} is \`${value.text}\`` : ''}`, count = ({ passed, of }: Tally): string => `${passed} of ${of}`;
  return ['## Commands that cases of the same kind sent when they passed and the last plan of this case did not',
    'The program counted this by case, over the plans that ran in this compile and their verdicts. Cases are of one kind where their plans send a command the author of this case names, or send it with the same value. Compared are the commands the plans send to the devices, without those that only read and without cleanup.',
    ...found.flatMap((one) => [`- \`${one.command}\`: of the cases with ${kindOf(one.kind)}, ${count(one.sent)} passed with it and ${count(one.not_sent)} without it.`, ...one.passed.slice(0, PLANS).map((run) => `  · passed with it: case ${run.case}, plan ${run.plan}`)])];
}
