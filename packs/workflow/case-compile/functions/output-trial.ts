// Tries what a plan looks for in the output of a read-only device command on what the devices printed for that command in the earlier runs of the compile, the way the executor does it.
// Plans were accepted and lost a round on the device over a text in a form, or with a value, that the command never prints, while the outputs that show it lay in the work folder.
// What is found is told as facts beside the accepted plan and refuses nothing: other cases have other names, addresses and numbers, and a new case may be the first to print something.
// Where the outputs have the form of a text and another value in it, the value is not told, nor a line that shows it: it is the one that lets the plan pass. A writer who read that 241 of 242
// outputs had 65535 in the place of the 32768 that its plan had set took the setting out and looked for 65535 (2026-12-24).
import { join } from 'node:path';
import { assertionTarget, timesFound, timesInCommand } from './block-runtime.ts';
import { escapedLiteral } from './blocks.ts';
import { cellSelectionPolicy } from './cell-method.ts';
import { cellRows, pickedRows, type CellSelection } from './cell-selection.ts';
import type { BriefKnowledge } from './authoring-brief.ts';
import { compileRuns, type CaseRun } from './device-runs.ts';
import { PART_LEFT_OUT } from './found-count.ts';
import { commandTokens } from './generated/skills/command-tools/command-check/grammar.ts';
import { hostFileTexts } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { numberCheck, numbersBeside, numberSaidEnglish, type NumberCheck } from './number-check.ts';
import { deviceCommandLines } from './plan-commands.ts';
import type { RuntimeProfile } from './profile.ts';
import type { AtPlace } from './refused-each-time.ts';
import type { RuntimeContract } from './runtime-contract.ts';
import type { PlanSlots } from './slots.ts';
import { readOwnedRegularFile, writeOwnedRegularFile } from './source-cache.ts';
import { promptAlone } from './terminal-line.ts';
import { isRecord } from './text.ts';

/** The values a device command was given behind its words, with the place of the command in the tree. */
type Given = [place: string, values: string[]];
/**
 * One run of a case: the values of its device commands, and the lines printed for those that only read, without the echo and the prompt. `cut`: a part of them was not kept. `returns`: the folder a reader who has no count of the rounds knows it by.
 * `commands`: what it says of the commands of its plan, at each place of the tree (refused-each-time.ts), and `other_rules`: the executor has published other rules since.
 */
export interface PastRun { case: string; round: number; returns?: string; given: Given[]; answers: Array<{ place: string; command: string; lines: string[]; cut?: true }>; commands?: AtPlace[]; other_rules?: true }
/** Where a command stands in the locked tree, and whether it only reads there. */
export interface Places { of(command: string): string | null; reads(place: string): boolean }

/** Where the earlier runs are kept, and how much of one answer: a plan may ask for a table of 20,000 lines, and a key or a certificate may stand in one line. */
const KEPT = { file: 'past-outputs.json', schema: 'past-outputs@1', bytes: 64 * 1024 * 1024, lines: 1_000, chars: 1_000 };

const wordsOf = (place: string): string => place.split('/').slice(2).map(decodeURIComponent).join(' ');
const givenBy = (command: string, place: string): Given => [place, (commandTokens(command)?.map((token) => token.value) ?? command.trim().split(/\s+/)).slice(place.split('/').length - 2)];

export const pastRunsOf = (runs: readonly CaseRun[], places: Places): PastRun[] => runs.map((run) => {
  const given: Given[] = [], answers: PastRun['answers'] = [];
  for (const step of run.steps) {
    const place = step.host ? null : places.of(step.command);
    if (place === null) continue;
    given.push(givenBy(step.command, place));
    if (!places.reads(place)) continue;
    // The answer to a command the device rejected is a caret under the echo.
    const words = wordsOf(place), lines = step.reply.split('\n').filter((line) => { const text = line.trim(); return text !== '' && text !== '^' && !text.startsWith(words) && !promptAlone(text) && PART_LEFT_OUT.exec(text)?.index !== 0; });
    if (lines.length) answers.push({ place, command: step.command, lines: lines.slice(0, KEPT.lines).map((line) => line.slice(0, KEPT.chars)), ...(step.cut || PART_LEFT_OUT.test(step.reply) || lines.length > KEPT.lines || lines.some((line) => line.length > KEPT.chars) ? { cut: true as const } : {}) });
  }
  return { case: run.case, round: run.round, given, answers, ...(run.commands ? { commands: run.commands } : {}), ...(run.other_rules ? { other_rules: true as const } : {}) };
});

/**
 * The earlier runs of the compile in the work folder `root`. Reading 775 of them took three to four seconds, and a dozen writers check their plans side by side: what was read is kept
 * beside the plan run `run`, under a key that names the returns and the code it was read from.
 */
export async function pastRunsIn(params: { root: string; run: string; key: string; knowledge: BriefKnowledge; places: Places }): Promise<PastRun[]> {
  const { root, run, key, knowledge, places } = params, file = join(run, KEPT.file);
  try {
    const kept: unknown = JSON.parse((await readOwnedRegularFile(file, KEPT.bytes))?.toString('utf8') ?? 'null');
    if (isRecord(kept) && kept.schema === KEPT.schema && kept.key === key && Array.isArray(kept.runs)) return kept.runs as PastRun[];
  } catch { /* Written at this moment by the check of another plan. */ }
  // Each with its plan, which says what was sent where a run came back without its sessions.
  const runs = pastRunsOf((await compileRuns({ root, run, knowledge, own: { has: () => true } })).runs, places);
  await writeOwnedRegularFile(file, JSON.stringify({ schema: KEPT.schema, key, runs })).catch(() => false);
  return runs;
}

/** The texts and the cells of a plan that come from the output of a read-only device command. `at` are the places of the plan that ask for them, `line` is the command where the number of rows matters. */
export interface Asked { given: Given[]; hosts: string; texts: Array<{ place: string; text: string; escaped: boolean; count?: number; line?: string; number?: NumberCheck; at: string[] }>; cells: Array<{ place: string; line: string; selection: CellSelection; policy: NonNullable<ReturnType<typeof cellSelectionPolicy>>; at: string }>; /** Texts that must not stand there. */ absent: Array<{ place: string; text: string; escaped: boolean }> }
export function askedOf(slots: PlanSlots, contract: RuntimeContract, profile: RuntimeProfile, places: Places): Asked {
  const device = deviceCommandLines(contract, profile, slots).flatMap(({ line, stepIndex }) => { const place = places.of(line); return place === null ? [] : [{ line, stepIndex, place }]; });
  const readAt = new Map(device.filter(({ place }) => places.reads(place)).map((read) => [read.stepIndex, read])), sent = new Set(device.map(({ stepIndex }) => stepIndex));
  const hosts = hostFileTexts(slots.steps.map((step, i) => ({ object: step.object, line: sent.has(i) ? '' : step.args.join(' ') })));
  const texts = new Map<string, Asked['texts'][number]>(), cells: Asked['cells'] = [], absent: Asked['absent'] = [];
  for (const [i, expect] of slots.expects.entries()) {
    const op = expect.operator ?? expect.op, step = slots.steps[expect.after - 1], read = readAt.get(expect.after - 1), matching = assertionTarget(contract, profile, expect)?.matching;
    // The absence of a text is not tried: "record1" stood in all 448 earlier outputs of one command, and the plan that expects it to be gone was right. Its auditor is told of it (absencesSeen).
    if (op === 'not_found' && read !== undefined && !expect.register && (matching === 'escaped_literal' || matching === 'literal') && !absent.some((one) => one.place === read.place && one.text === expect.text)) absent.push({ place: read.place, text: expect.text, escaped: matching === 'escaped_literal' });
    if (op === 'not_found' || !step || read === undefined || expect.register || matching !== 'escaped_literal' && matching !== 'literal' || timesInCommand(contract, profile, step, expect) > 0) continue;
    const { place, line } = read, number = numberCheck(expect), more = expect.count !== undefined ? { count: expect.count, line } : number ? { number } : {}, key = JSON.stringify([place, matching, expect.text, more]), row = texts.get(key) ?? { place, text: expect.text, escaped: matching === 'escaped_literal', ...more, at: [] };
    row.at.push(expect.origin ?? `/expects/${i}`); texts.set(key, row);
  }
  for (const step of slots.steps) {
    const block = step.block_kind === 'SELECT_CELL' ? slots.blocks.find((row) => row.id === step.id) : undefined, read = block && readAt.get(slots.steps.findIndex((row) => row.save_as !== undefined && row.save_as === block.from));
    const policy = read === undefined ? null : cellSelectionPolicy(contract, step.object, step.method);
    if (read !== undefined && policy) cells.push({ place: read.place, line: read.line, selection: block as CellSelection, policy, at: step.origin!.replace(/\/call$/, '') });
  }
  return { given: device.map(({ line, place }) => givenBy(line, place)), hosts: [...hosts, ...(slots.scripts ?? []).map((script) => script.program)].join('\n'), texts: [...texts.values()], cells, absent };
}

const quoted = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&'), inWord = (sign: string | undefined): boolean => sign !== undefined && /\w/.test(sign);
const ADDRESS = String.raw`(?:\d{1,3}(?:\.\d{1,3}){3}|(?=[\da-fA-F:]*::|(?:[\da-fA-F]{1,4}:){7})[\da-fA-F:]+)(?:/\d{1,3})?`, PARTS = String.raw`\s"'()\[\]{}<>,;|=:`;
/** A name or a value, which ends at the sign that follows it in the text: a line that holds a long path could else be parted in so many ways that the search took minutes. */
const nameBefore = (sign: string): string => `[^${PARTS}${sign.length === 1 ? quoted(sign) : ''}]+`;
const AT_ADDRESS = new RegExp(String.raw`^${ADDRESS}(?![\w:]|\.\d)`), NUMBER = /^\d+(?:\.\d+)*$/, ALONE = /(?<![\w.:-])\d+(?![\w.:-])/, SET_TEXT = /[\s%$]/;

/** What the plan itself gives to a device or a host. */
class Own {
  readonly at = new Map<string, Array<[place: string, index: number]>>();
  readonly places: ReadonlySet<string>;
  /** The words of the texts it sets, such as the format of a log. */
  readonly set = new Set<string>();
  readonly #names: string[]; readonly #long: string[]; readonly #hosts: string; readonly #known = new WeakMap<PastRun, Map<string, string[]>>();
  constructor(given: readonly Given[], hosts: string) {
    for (const [place, values] of given) for (const [i, value] of values.entries()) {
      this.at.set(value, [...this.at.get(value) ?? [], [place, i]]);
      if (SET_TEXT.test(value)) for (const word of value.match(/\w+/g) ?? []) this.set.add(word);
    }
    this.places = new Set(given.map(([place]) => place));
    this.#long = [...this.at.keys()].filter((value) => value.length > 2 && !SET_TEXT.test(value)).sort((a, b) => b.length - a.length);
    this.#names = [...this.at.keys()].filter((value) => value.length > 1 && /[\p{L}\p{N}]/u.test(value) && !SET_TEXT.test(value) && !NUMBER.test(value)).sort((a, b) => b.length - a.length);
    this.#hosts = hosts;
  }
  /** The name a text begins with, behind the sign `before` it. One that only a host uses, such as the host name of a request, is known by a digit or a dot in it. */
  nameAt(text: string, before: string | undefined): string | undefined {
    const word = inWord(before) ? '' : /^\w[\w.-]*\w/.exec(text)?.[0] ?? '';
    return this.#names.find((name) => text.startsWith(name) && !(inWord(before) && inWord(name[0])) && !(inWord(name.at(-1)) && inWord(text[name.length]))) ?? (/[A-Za-z]/.test(word) && /[\d.]/.test(word) && this.#hosts.includes(word) ? word : undefined);
  }
  /** Whether the plan gives a device or a host this number. A small one is given at many places by chance. */
  gives(number: number): boolean { return number > 99 && (this.at.has(String(number)) || new RegExp(`(?<!\\d)${number}(?!\\d)`).test(this.#hosts)); }
  /** What a run gave at the places where the plan gives this value. A run that gave the value itself has it in its output under this very name, whatever else it gave there. */
  inRun(run: PastRun, value: string): string[] {
    const known = this.#known.get(run) ?? new Map<string, string[]>();
    this.#known.set(run, known);
    if (!known.has(value)) {
      const there = new Set((this.at.get(value) ?? []).flatMap(([place, i]) => run.given.flatMap(([other, values]) => (other === place && values[i] !== undefined ? [values[i]] : []))));
      known.set(value, there.has(value) ? [value] : [...there]);
    }
    return known.get(value)!;
  }
  /** A text with names, addresses and long numbers of the plan in it, as a run would have written it: once for each value it gave in their places. */
  asIn(run: PastRun, text: string): string[] {
    let out = [text];
    for (const value of this.#long) {
      const alone = new RegExp(NUMBER.test(value) ? `(?<!\\d)${quoted(value)}(?!\\d)` : quoted(value), 'g'), there = alone.test(text) ? this.inRun(run, value) : [];
      if (there.length) out = out.flatMap((one) => there.map((other) => one.replace(alone, () => other))).slice(0, 8);
    }
    return out;
  }
  /** Whether it is known what the run had in the place of every name of the plan in a text: its log may lack its first commands. */
  knows(run: PastRun, text: string): boolean { return this.#long.every((value) => NUMBER.test(value) || !text.includes(value) || this.inRun(run, value).length > 0); }
}

/** A part of a text: a `name` the plan gives, a `dash` where a value would stand, a `word` or a `sign` of the command's own. */
interface Piece { kind: 'address' | 'name' | 'number' | 'dash' | 'word' | 'blank' | 'sign'; text: string }
function piecesOf(text: string, own: Own): Piece[] {
  const out: Piece[] = [];
  for (let at = 0; at < text.length; at += out.at(-1)!.text.length) {
    const rest = text.slice(at), before = text[at - 1], blank = /^[ \t]+/.exec(rest)?.[0], address = inWord(before) ? undefined : AT_ADDRESS.exec(rest)?.[0];
    const name = own.nameAt(rest, before), word = /^(?:\d+(?:\.\d+)*(?!\w)|\w+)/.exec(rest)?.[0];
    out.push(blank !== undefined ? { kind: 'blank', text: blank } : address !== undefined ? { kind: 'address', text: address } : name !== undefined ? { kind: 'name', text: name }
      : word !== undefined ? { kind: NUMBER.test(word) ? 'number' : 'word', text: word } : { kind: /^-(?!\S)/.test(rest) && (before === undefined || /[\s:=]/.test(before)) ? 'dash' : 'sign', text: [...rest][0]! });
  }
  return out;
}

/**
 * The search for a text in the outputs of one run, with the names the plan gives a device as those the run gave at the same places of its commands, and any name where only a host has it.
 * `open` are the parts whose place is looked at, whatever stands there. A run of blanks stands for any run of blanks where the executor reads it so.
 */
function searchFor(pieces: readonly Piece[], escaped: boolean, own: Own, run: PastRun, open: (i: number) => boolean): RegExp {
  return new RegExp(pieces.map(({ kind, text }, i) => {
    const next = pieces[i + 1], name = nameBefore(next?.kind === 'sign' ? next.text : '');
    if (open(i)) return `${i ? '' : `(?<![^${PARTS}])`}(${ADDRESS}|${name})`;
    if (kind === 'blank' && escaped) return '[ \\t]+';
    if (kind !== 'name' && kind !== 'address') return quoted(text);
    // The log of a run may lack its first commands. A run of the same case has the same names.
    return own.at.has(text) ? `(?:${[...new Set([...own.inRun(run, text), text])].map(quoted).join('|')})` : kind === 'address' ? ADDRESS : name;
  }).join(''), 'g');
}

interface Output { run: PastRun; command: string; lines: string[]; cut: boolean }
interface Line { output: Output; line: string }
/** Where a text or its beginning stands in a line: that `part` of the line, and the values at the places that are looked at. */
interface Hit extends Line { part: string; values: string[] }
const linesOf = (outputs: readonly Output[]): Line[] => outputs.flatMap((output) => output.lines.map((line) => ({ output, line })));
/** The outputs whose runs gave a device a number at the place of a command where the plan gives one, and how many of them show it. */
interface Gave { place: string; index: number; values: string[]; outputs: ReadonlySet<Output>; kept: number }
/** A value of a text that never stands in its place, as it is named: "0", or the second "0" where the text has more of them. `given`: what the runs show that gave a number of their own. */
interface Off { piece: string; given?: Gave }
/**
 * What a text was found to lack. `of`: the outputs that have its form with another value in the place of each of `off`, as far as `to` where what follows in the text is not there as well. Where the
 * form is what they lack there is no `off`: `lines` are the nearest ones, and `up_to` is the part of the first of them that has the form of its beginning.
 */
interface Finding { off: Off[]; of?: number; to?: string; up_to?: string; lines?: readonly Line[] }

const counted = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;
/** So many cases have to have shown something before it says something that none has shown another. */
const ENOUGH = 10, SOME = 3;
/** So many lines of the outputs of one command are compared by their form, and so many of one output say which forms it has. */
const COMPARED = { all: 20_000, one: 100 };
const casesOf = (outputs: Iterable<Output>): number => new Set([...outputs].map(({ run }) => run.case)).size;
/**
 * Whether one more case hardly ever brings a thing that no other case has shown, one in ten at the most. Only then does it say something that none has shown it. The ports of a client
 * and the lines of a log, which depend on what happened and on a format a plan sets, are new in every other case.
 */
function settled(shown: Iterable<readonly [from: string, thing: string]>): boolean {
  const cases = new Set<string>(), by = new Map<string, Set<string>>();
  for (const [one, thing] of shown) { cases.add(one); by.set(thing, (by.get(thing) ?? new Set()).add(one)); }
  return cases.size >= ENOUGH && new Set([...by.values()].filter((of) => of.size === 1).flatMap((of) => [...of])).size * 10 <= cases.size;
}
const namesIn = new WeakMap<PastRun, RegExp>();
/** A line without what differs from run to run. */
function formOf({ line, output: { run } }: Line): string {
  if (!namesIn.has(run)) {
    const names = [...new Set(run.given.flatMap(([, values]) => values))].filter((value) => value.length > 1 && !NUMBER.test(value)).sort((a, b) => b.length - a.length);
    namesIn.set(run, names.length ? new RegExp(`(?<!\\w)(?:${names.map(quoted).join('|')})(?!\\w)`, 'g') : /(?!)/g);
  }
  return line.replace(namesIn.get(run)!, 'N').replace(/"[^"]*"/g, 'N').replace(new RegExp(ADDRESS, 'g'), 'N').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}
/** The earlier outputs of one command, those of the case of the plan first and then the newest first. `known` are those kept to the last line: only they can be said to lack something. */
class Outputs {
  readonly all: readonly Output[]; readonly known: readonly Output[];
  /** The first of the known ones, whose lines are compared by their form. */
  readonly whole: readonly Output[];
  /** How many values their runs gave at the place of each command they sent. */
  readonly #gave = new Map<string, number>(); #settled?: boolean;
  constructor(all: Output[]) {
    let room = COMPARED.all;
    this.all = all; this.known = all.filter(({ cut }) => !cut); this.whole = this.known.filter(({ lines }) => (room -= lines.length) >= 0);
    for (const run of new Set(this.whole.map((output) => output.run))) for (const [place, values] of run.given) this.#gave.set(place, Math.max(this.#gave.get(place) ?? 0, values.length));
  }
  /** Whether all forms of its lines have been seen, by the outputs of ten cases or more. */
  get settled(): boolean { return this.#settled ??= settled(this.whole.flatMap((output) => output.lines.slice(0, COMPARED.one).map((line) => [output.run.case, formOf({ output, line })] as const))); }
  print(pattern: RegExp, outputs = this.all): boolean { return outputs.some(({ lines }) => lines.some((line) => pattern.test(line + ' '))); }
  /** Whether a run sent a command at this place, with a value at the index where one is given. */
  sent(place: string, index = -1): boolean { return (this.#gave.get(place) ?? -1) > index; }
}

/**
 * What the runs show that gave a device a number where the plan gives this one, at each place of the plan by itself. `shown`: at one of them most show theirs, and this plan will show its
 * own. `untried`: at one of them no run gave a number, and what comes of it is not known. A number that most of the runs with another one show too, such as a default, does not count.
 */
function gaveAt(number: string, outputs: readonly Output[], shows: (output: Output, value: string) => boolean, own: Own): { shown: boolean; untried: boolean; gave?: Gave } {
  let gaveMost: Gave | undefined, untried = false;
  for (const [place, index] of own.at.get(number) ?? []) {
    const gave = ({ run }: Output): string[] => run.given.flatMap(([other, values]) => (other === place && values[index] !== undefined ? [values[index]] : []));
    const from = outputs.filter((output) => gave(output).length > 0), without = from.filter((output) => !gave(output).some((value) => shows(output, value)));
    if (!from.length) { untried = true; continue; }
    const values = [...new Set(from.flatMap(gave))].filter((value) => !without.length || without.filter((output) => shows(output, value)).length * 2 < without.length);
    const asked = from.filter((output) => gave(output).some((value) => values.includes(value))), kept = asked.filter((output) => gave(output).some((value) => values.includes(value) && shows(output, value))).length;
    if (kept && kept * 2 >= asked.length) return { shown: true, untried };
    if (casesOf(asked) >= SOME && asked.length > (gaveMost?.outputs.size ?? 0)) gaveMost = { place, index, values, outputs: new Set(asked), kept };
  }
  return { shown: false, untried, ...(gaveMost ? { gave: gaveMost } : {}) };
}

/** Numbers alone, such as "3 65535", stand at no place that could be named: they are only compared with what the runs gave. */
function tryNumbers(numbers: readonly string[], { whole }: Outputs, own: Own): Finding | null {
  const shows = ({ lines }: Output, value: string): boolean => { const alone = new RegExp(`(?<!\\d)${quoted(value)}(?!\\d)`); return lines.some((line) => alone.test(line)); };
  const filled = whole.filter(({ lines }) => lines.some((line) => ALONE.test(line)));
  const off = [...new Set(numbers)].filter((number) => number.length > 2 && !filled.some((output) => shows(output, number))).flatMap((piece): Off[] => { const { gave } = gaveAt(piece, filled, shows, own); return gave ? [{ piece: `"${piece}"`, given: gave }] : []; });
  return off.length ? { off } : null;
}

function tryText(text: string, escaped: boolean, earlier: Outputs, own: Own): Finding | null {
  const outputs = earlier.whole;
  if (!outputs.length || earlier.print(new RegExp(escaped ? escapedLiteral(text) : quoted(text)))) return null;
  const pieces = piecesOf(text, own), words = pieces.filter(({ kind }) => kind === 'word').map((piece) => piece.text), isPrinted = (word: string): boolean => earlier.print(new RegExp(`(?<!\\w)${quoted(word)}(?!\\w)`), outputs);
  // Names and addresses are those of this plan, and one word alone has no form.
  if (pieces.length === 1 ? pieces[0]!.kind !== 'number' : pieces.every(({ kind }) => ['name', 'address', 'blank'].includes(kind))) return null;
  // Nor do the earlier outputs know what the plan sets and no run did, until one has printed it: the words of a log format, or a setting that no other case has changed.
  const sets = new Set([...own.set, ...[...own.places].filter((place) => !earlier.sent(place)).flatMap((place) => wordsOf(place).split(' '))]), isNew = (piece: Piece): boolean => own.at.get(piece.text)?.every(([place, index]) => !earlier.sent(place, index)) ?? false;
  if (words.some((word) => sets.has(word) && !isPrinted(word)) || pieces.some((piece) => (piece.kind === 'name' || piece.kind === 'address') && isNew(piece))) return null;
  if (!pieces.some(({ kind, text: part }) => kind === 'word' || kind === 'sign' || (kind === 'name' || kind === 'address') && own.at.has(part))) return tryNumbers(pieces.filter(({ kind }) => kind === 'number').map((piece) => piece.text), earlier, own);
  const opened = new Set<number>(), isValue = (i: number): boolean => pieces[i]!.kind === 'number' || pieces[i]!.kind === 'dash' || opened.has(i);
  const nameOf = (i: number): string => { const alike = pieces.flatMap(({ text: part }, n) => (part === pieces[i]!.text ? [n] : [])), nth = alike.indexOf(i); return `${alike.length > 1 ? `the ${['first', 'second', 'third'][nth] ?? `${nth + 1}th`} ` : ''}"${pieces[i]!.text}"`; };
  /** Where so many parts of the text stand, with the names of each run. */
  const hitsIn = (lines: readonly Line[], count: number): Hit[] => {
    const parts = pieces.slice(0, count), fixed = parts.reduce((most, piece, i) => ((piece.kind === 'word' || piece.kind === 'sign') && !isValue(i) && piece.text.length > most.length ? piece.text : most), '');
    let run: PastRun | undefined, search = /(?!)/g;
    return lines.flatMap(({ output, line }) => {
      if (!line.includes(fixed)) return [];
      if (output.run !== run) { run = output.run; search = searchFor(parts, escaped, own, run, isValue); }
      return [...(line + ' ').matchAll(search)].map((hit): Hit => ({ output, line, part: hit[0], values: hit.slice(1) }));
    });
  };
  /** The longest beginning of the text that some lines have. A line with more of it has all that comes before too. */
  const longest = (): { count: number; hits: Hit[] } => {
    let count = 0, hits: Hit[] = [], lines: readonly Line[] = linesOf(outputs);
    for (let past = pieces.length + 1; past - count > 1;) {
      const middle = count + past >> 1, some = hitsIn(lines, middle);
      if (some.length) { count = middle; hits = some; lines = some.filter((hit, n) => hit.line !== some[n - 1]?.line || hit.output !== some[n - 1]!.output); } else past = middle;
    }
    return { count, hits };
  };
  /** A value of the text in whose place other values stand and never the value itself, in how many outputs, and whether that says something against the value. */
  const offAt = (i: number, hits: readonly Hit[]): { off: Off; says: boolean; of: number } | null => {
    const piece = pieces[i]!, k = pieces.slice(0, i).filter((_, n) => isValue(n)).length, there = new Map<Output, Set<string>>();
    for (const { output, values } of hits) there.set(output, (there.get(output) ?? new Set()).add(values[k]!));
    if (!there.size || [...there.values()].some((values) => values.has(piece.text))) return null;
    const off: Off = { piece: nameOf(i) }, of = there.size;
    const { shown, untried, gave } = piece.kind === 'number' ? gaveAt(piece.text, [...there.keys()], (output, value) => there.get(output)!.has(value), own) : { shown: false, untried: false };
    if (shown) return null;
    // A small number is given at many places by chance.
    if (gave && piece.text.length > 2) return { off: { ...off, given: gave }, says: true, of };
    return { off, says: !untried && (piece.kind === 'dash' && casesOf(there.keys()) >= SOME || settled(hits.map(({ output, values }) => [output.run.case, values[k]!] as const))), of };
  };
  /** What is told where all of the text or its beginning stands with other values: those that say something, and every word that is not the one of the text. */
  const found = (hits: readonly Hit[], count: number): Finding | null => {
    const rows = pieces.slice(0, count).flatMap((_, i) => { const row = isValue(i) ? offAt(i, hits) : null; return row && (row.says || opened.has(i)) ? [row] : []; }), first = rows.find((row) => row.says);
    return first ? { off: rows.map((row) => row.off), of: first.of, ...(count < pieces.length ? { to: pieces.slice(0, count).map((piece) => piece.text).join('') } : {}) } : null;
  };
  for (;;) {
    const { count, hits } = longest(), fixed = pieces.slice(0, count).some(({ kind }) => kind === 'word' || kind === 'sign');
    if (count === pieces.length) return found(hits, count);
    if (pieces.some(isNew)) return null;
    // A word of the text where the command prints others: whether it is one of them is not known, unless there are but few.
    if (fixed && pieces[count]!.kind === 'word') {
      opened.add(count);
      const others = hitsIn(hits, count + 1);
      if (offAt(count, others)?.says) return found(hitsIn(others, pieces.length), pieces.length) ?? found(others, count + 1);
      if (others.length) continue;
    }
    if (!earlier.settled || !outputs.some(({ lines }) => lines.some((line) => /\d/.test(line)))) return null;
    const pool: ReadonlyArray<Line & { part?: string }> = fixed ? hits : linesOf(outputs), alike = ({ line }: Line): number => words.filter((word) => line.includes(word)).length, best = pool.reduce((most, line) => Math.max(most, alike(line)), 0);
    const lines = pool.filter((one) => /\w/.test(one.line) && alike(one) === best);
    return { off: [], ...(lines[0]?.part ? { up_to: lines[0].part.trim() } : {}), lines };
  }
}

/** Whether an output is of this very command, as its run would have written it. With another number of connections to show, or another filter, a command prints other rows. */
function isOf(line: string, place: string, { run, command }: Output, own: Own): boolean {
  const asked = givenBy(line, place)[1], sent = givenBy(command, place)[1];
  return asked.length === sent.length && asked.every((value, i) => value === sent[i] || !NUMBER.test(value) && own.asIn(run, value).includes(sent[i]!));
}

/** How many outputs have a text, where none has it as often as the plan counts on: those of the case itself where there are any, with how many times they have it, else all. */
interface CountFinding { outputs: number; times?: Array<[times: number, outputs: number]> }
function tryCount({ text, escaped, place, line: command }: Asked['texts'][number], count: number, earlier: Outputs, own: Own, ownCase: string | undefined): CountFinding | null {
  const pieces = piecesOf(text, own);
  // The names of a client are not known for another run.
  if (pieces.some((piece) => (piece.kind === 'name' || piece.kind === 'address') && !own.at.has(piece.text))) return null;
  /** The text as a run would have written it, once for each name it gave in the place of one: a run with two of a kind has the text once for each of them. */
  const inRun = (run: PastRun): string[] => pieces.reduce<string[]>((done, { kind, text: part }) => { const there = kind === 'name' || kind === 'address' ? own.inRun(run, part) : []; return done.flatMap((one) => (there.length ? there : [part]).map((other) => one + other)).slice(0, 8); }, ['']);
  const found = earlier.whole.filter((output) => isOf(command!, place, output, own)).flatMap((output) => inRun(output.run).flatMap((one) => {
    const pattern = escaped ? escapedLiteral(one) : quoted(one), times = output.lines.reduce((sum, line) => sum + timesFound(line + ' ', pattern), 0);
    return times ? [{ output, times }] : [];
  }));
  const mine = found.filter(({ output }) => output.run.case === ownCase), rows = mine.length ? mine : found, by = new Map<number, Set<Output>>();
  for (const { output, times } of rows) by.set(times, (by.get(times) ?? new Set()).add(output));
  // How many connections there are is the matter of a case: only what hardly differs between cases says something, and nothing against a number the plan itself gives.
  if (by.has(count) || !mine.length && (own.gives(count) || !(by.size === 1 && casesOf(found.map(({ output }) => output)) >= SOME || settled(found.map(({ output, times }) => [output.run.case, `${times}`] as const))))) return null;
  return { outputs: new Set(rows.map(({ output }) => output)).size, ...(mine.length ? { times: [...by].map(([times, outputs]): [number, number] => [times, outputs.size]).sort((a, b) => b[1] - a[1]) } : {}) };
}

/** `of`: the earlier outputs with a text beside which a check wants a number of its range, where none has one. `numbers` of them have another number there; where none of them has any, `lines` show how the text stands. */
interface NumberFinding { of: number; numbers: number; lines: readonly Line[] }
function tryNumber(text: string, { op, min, max }: NumberCheck, earlier: Outputs, own: Own): NumberFinding | null {
  const fits = (value: string): boolean => Number(value) >= min && Number(value) <= max;
  /** The lines with the text as each run wrote it, and the numbers beside it. */
  const all = earlier.all.flatMap((output) => {
    const words = `(?:${own.asIn(output.run, text).map(escapedLiteral).join('|')})`, alone = new RegExp(words);
    return output.lines.filter((line) => alone.test(line + ' ')).map((line) => ({ output, line, values: numbersBeside(op, words, line) }));
  });
  if (all.some(({ values }) => values.some(fits))) return null;
  const lines = all.filter(({ output }) => !output.cut), there = lines.filter(({ values }) => values.length > 0), found = new Map<Output, Set<string>>();
  for (const { output, values } of lines) found.set(output, new Set([...found.get(output) ?? [], ...values]));
  // As for a value inside a text: an age or a count of bytes is new in every case, and only where cases hardly differ in it does it say something that none had one of the range.
  if (there.length ? !settled(there.flatMap(({ output, values }) => values.map((value) => [output.run.case, value] as const))) : casesOf(found.keys()) < SOME) return null;
  // Nor does it where the plan gives a device a number of the range that no run gave there, or the device showed those that the runs gave.
  const given = [...own.at.keys()].filter((value) => NUMBER.test(value) && fits(value)).map((value) => gaveAt(value, [...found.keys()], (output, other) => found.get(output)!.has(other), own));
  if (given.some(({ shown, untried }) => shown || untried)) return null;
  return { of: found.size, numbers: [...found.values()].filter(({ size }) => size > 0).length, lines: there.length ? [] : lines };
}

/**
 * What a cell would have been in the earlier outputs: that of the newest one with the row, else that of the last row of the longest table, for a short one may have no more than its head.
 * Which row is the hundredth is known only of an output that was kept to the last line. `none`: what those of them that have rows were found to lack.
 */
interface CellFinding { cell?: { value: string; run: PastRun; exact: boolean }; none?: string; lines: Line[] }
function tryCell({ place, line, selection: { table, select, column } }: Asked['cells'][number], earlier: Outputs, own: Own): CellFinding | null {
  const knows = ({ run }: Output): boolean => [table.separator, ...(select.where ?? []).map((one) => one.value)].every((text) => own.knows(run, text));
  let full = false, most = 0, longest = 0, last: CellFinding['cell'];
  for (const output of earlier.all) for (const separator of own.asIn(output.run, table.separator)) {
    const { run, command, lines, cut } = output;
    // The echo of the command is a line of the output too.
    const rows = cellRows([command, ...lines].join('\n'), { ...table, separator });
    if (!rows.length) continue;
    // A run with two names of a kind has a row for each of them.
    const conditions = select.where?.reduce<Array<Array<{ column: number; value: string }>>>((done, one) => done.flatMap((row) => own.asIn(run, one.value).map((value) => [...row, { ...one, value }])).slice(0, 8), [[]]);
    const picked = cut ? undefined : (conditions ? conditions.map((where) => pickedRows(rows, { where })) : [pickedRows(rows, select)]).find((some) => some.length === 1)?.[0];
    if (picked) return { cell: { value: picked[column - 1]!, run, exact: true }, lines: [] };
    if (!cut && knows(output)) { full = true; if (rows.length > most && isOf(line, place, output, own)) most = rows.length; }
    if (rows.length > longest) { longest = rows.length; last = { value: rows.at(-1)![column - 1]!, run, exact: false }; }
    break;
  }
  if (!last) return earlier.settled && casesOf(earlier.whole.filter(knows)) >= ENOUGH ? { lines: linesOf(earlier.whole).filter(({ line: one }) => /\d/.test(one)) } : null;
  if (!/[\p{L}\p{N}]/u.test(last.value)) return null;
  const none = select.where ? (full ? 'has exactly one such row' : undefined) : most ? `of ${JSON.stringify(line)} has that many such rows` : undefined;
  return { cell: last, ...(none === undefined ? {} : { none }), lines: [] };
}

const nameOf = (run: PastRun): string => `case ${run.case}, ${run.returns ?? `round ${run.round}`}`;
const LINE_CHARS = 180, LINES = 3, TOLD = 4, ALL_CHARS = 1_500;
const short = (text: string, chars = LINE_CHARS): string => (text.length > chars ? `${text.slice(0, chars)}...` : text);
const either = (rows: readonly string[]): string => (rows.length > 1 ? `${rows.slice(0, -1).join(', ')} or ${rows.at(-1)!}` : rows.join(''));
/** So many lines word for word, each with its case and round: the ones that stand first, no two of one form. */
function shown(lines: readonly Line[], most: number): string[] {
  const forms = new Map<string, Line>();
  for (const line of lines) { if (forms.size === most) break; const form = formOf(line); if (!forms.has(form)) forms.set(form, line); }
  return [...forms.values()].map(({ output: { run }, line }) => `${nameOf(run)}: ${short(line.trim())}`);
}
/** The characters of a set in short, A-Z for all capitals. */
function inShort(characters: string): string {
  const whole = [/[A-Z]/g, /[a-z]/g, /[0-9]/g].filter((range, i) => characters.match(range)?.length === [26, 26, 10][i]);
  return [...whole.map(({ source }) => source.slice(1, -1)), ...whole.reduce((rest, range) => rest.replace(range, ''), characters)].join(' ');
}

/**
 * For the auditor of a plan: how often a text that the plan expects to be absent stood in the answers to the same command that other cases got, and the line it stood in most. Three of five auditors sent back a
 * plan that checks the absence of "record1", for a device might print a match without the name of its rule; every match in that compile had it. That a text stood in none of them is told as well, for such a check may
 * hold on any device. Where it is a name that this plan gives to a device and no other case does, that is told with it: a table that shows such names had those of the other cases in 263 of 474 answers. Nothing is
 * said of a name that stands on a test host alone, for what other cases have there is not looked at. `own` is the case of the plan: its runs are not told to an auditor.
 */
export function absencesSeen({ absent, given }: Pick<Asked, 'absent' | 'given'>, runs: readonly PastRun[], own: string | undefined): string[] {
  const others = runs.filter((run) => run.case !== own), valuesOf = (rows: readonly Given[]): string[] => [...new Set(rows.flatMap(([, values]) => values))], mine = valuesOf(given), theirs = valuesOf(others.flatMap((run) => run.given));
  const none = new Map<string, string[]>(), facts: Array<() => string> = [];
  for (const { place, text, escaped } of absent) {
    const stands = new RegExp(escaped ? escapedLiteral(text) : quoted(text)), answers = others.flatMap((run) => run.answers.filter((answer) => answer.place === place)), words = JSON.stringify(short(text)), those = `the ${answers.length} answers to "${wordsOf(place)}" that other cases of this compile got`;
    const holding = answers.filter(({ lines }) => lines.some((line) => stands.test(line))), cut = answers.some((answer) => answer.cut === true && !holding.includes(answer)), forms = new Map<string, { line: string; answers: number }>();
    if (!answers.length) continue;
    if (!holding.length) {
      const isOther = (name: string): boolean => theirs.some((value) => value.includes(name)), whole = mine.includes(text);
      const parts = whole ? [] : mine.filter((value) => value.length > 2 && new RegExp(`(?<!\\w)${quoted(value)}(?!\\w)`).test(text) && !isOther(value)), alone = whole && !isOther(text), key = JSON.stringify([place, alone, parts]), same = none.get(key);
      if (same) { same.push(words); continue; }
      const texts = [words], other = (): string => (alone ? (texts.length > 1 ? 'them' : 'it') : parts.map((name) => JSON.stringify(short(name))).join(', '));
      none.set(key, texts);
      facts.push(() => `${texts.join(', ')} ${texts.length > 1 ? 'stand' : 'stands'} in none of ${those}${cut ? ', as far as they were kept' : ''}${other() ? `; no other case has ${other()} in its device commands` : ''}.`);
      continue;
    }
    for (const { lines } of holding) for (const [form, line] of new Map(lines.filter((one) => stands.test(one)).map((one) => [one.trim().replace(/\d+/g, '#'), one.trim()]))) forms.set(form, { line: forms.get(form)?.line ?? line, answers: (forms.get(form)?.answers ?? 0) + 1 });
    const most = [...forms.values()].sort((a, b) => b.answers - a.answers)[0]!;
    facts.push(() => `${words} stands in ${cut ? 'at least ' : ''}${holding.length} of ${those}, most often in the line ${JSON.stringify(short(most.line))}.`);
  }
  return facts.map((say) => say());
}

/** Those facts as the note on the case has them. */
export const absentNote = (seen: readonly string[] | undefined): string[] => (seen?.length ? [`Of texts that the plan expects to be absent: ${seen.join(' ')}`] : []);

/**
 * The facts of the trial for the writer of the plan, at most ALL_CHARS in all. `own` is the case of the plan, whose outputs come first; `named` gives a place of the plan as its file
 * has it.
 */
export function outputTrial(asked: Asked, runs: readonly PastRun[], own: string | undefined, named: (pointer: string) => string): string[] {
  const mine = new Own(asked.given, asked.hosts), known = new Map<string, Outputs>(), told = new Set<string>(), ordered = [...runs.filter((run) => run.case === own), ...runs.filter((run) => run.case !== own)];
  const outputsOf = (place: string): Outputs => { if (!known.has(place)) known.set(place, new Outputs(ordered.flatMap((run) => run.answers.filter((answer) => answer.place === place).map(({ command, lines, cut }) => ({ run, command, lines, cut: cut === true }))))); return known.get(place)!; };
  /** The outputs a fact is about, in full where they are named for the first time: "None of the" 380 of them. */
  const from = (place: string, some: string): string => {
    const { known: all } = outputsOf(place), before = told.has(place);
    told.add(place);
    return before ? `${some.replace(/the$/, 'these')} ${all.length} outputs` : `${some} ${all.length} outputs of "${wordsOf(place)}" in the earlier runs (${counted(casesOf(all), 'case')}, ${counted(new Set(all.map(({ run }) => run.round)).size, 'round')})`;
  };
  /** A number of outputs that were found among those whose lines are compared. */
  const some = (place: string, n: number): string => { const { known: all, whole } = outputsOf(place); return whole.length < all.length ? `at least ${n}` : `${n}`; };
  /** What the runs show that gave a number of their own: of the outputs that have the place, or, for a number alone, of all of them. */
  const ofGiven = (place: string, piece: string, { place: at, index, values, outputs, kept }: Gave, placed: boolean): string => {
    const all = placed ? outputs.size : outputsOf(place).whole.filter(({ run }) => run.given.some(([other, given]) => other === at && values.includes(given[index] ?? ''))).length, numbers = [...values].sort((a, b) => Number(a) - Number(b));
    return `${some(place, all)} are from runs that sent "${wordsOf(at)}" with ${either([...numbers.slice(0, TOLD), ...(numbers.length > TOLD ? [counted(numbers.length - TOLD, 'other value')] : [])])}; ${all > outputs.size ? `${outputs.size} of them print numbers, and ` : ''}${kept ? `only ${kept}` : 'none'} of these shows the number of its run${placed ? ` in the place of ${piece}` : ''}.`;
  };
  const facts: Fact[] = [];
  for (const one of asked.texts) {
    const { place, text, escaped, count, number, at } = one, words = JSON.stringify(short(text)), looks = `${at.map(named).join(' and ')} ${at.length > 1 ? 'look' : 'looks'} for ${number ? numberSaidEnglish(number, words) : words}${count === undefined ? '' : ` ${counted(count, 'time')}`}`;
    const beside = number && tryNumber(text, number, outputsOf(place), mine);
    if (beside) {
      const { of, numbers, lines } = beside, have = numbers === 0 ? 'none of them with a number' : `${numbers === of ? 'all' : numbers} of them with another number`;
      facts.push({ at: at.map(named), heads: [looks], said: `${from(place, 'None of the')} has it. ${of} have the text with the names and addresses of their own runs, ${have} directly ${number.op === 'number_before' ? 'before' : 'after'} it.`, lines: shown(lines, 1) });
      continue;
    }
    const finding = tryText(text, escaped, outputsOf(place), mine);
    if (!finding) {
      const counts = count === undefined ? null : tryCount(one, count, outputsOf(place), mine, own);
      if (counts) facts.push({ at: at.map(named), heads: [looks], said: `In the earlier runs of ${counts.times ? 'this case' : 'other cases'} ${some(place, counts.outputs)} ${counts.outputs === 1 ? 'output' : 'outputs'} of ${JSON.stringify(one.line)} had it${counts.times ? `, ${either(counts.times.slice(0, TOLD).map(([time, n]) => `${counted(time, 'time')} (${n})`))}` : ` with the names and addresses of their own runs, none of them ${counted(count!, 'time')}`}.`, lines: [] });
      continue;
    }
    const { off, of, to, up_to, lines = [] } = finding;
    facts.push({ at: at.map(named), heads: [looks], said: [`${from(place, 'None of the')} has it.`,
      ...(of === undefined ? [] : [`${some(place, of)} have its form${to === undefined ? '' : ` as far as ${JSON.stringify(short(to))}`} with the names, addresses and numbers of their own runs, and another value ${off.map(({ piece }) => `in the place of ${piece}`).join(' and ')}.`]),
      ...off.flatMap(({ piece, given }) => (given ? [ofGiven(place, piece, given, of !== undefined)] : [])),
      ...(up_to ? [`The nearest lines have its form as far as ${JSON.stringify(short(up_to))}.`] : [])].join(' ').replace(/(?<=\. )at least/g, 'At least'), lines: shown(lines, LINES) });
  }
  for (const cell of asked.cells) {
    const { place, selection: { table, select, column }, policy, at } = cell, finding = tryCell(cell, outputsOf(place), mine);
    if (!finding) continue;
    const row = select.where ? `the row with ${select.where.map((one) => `${JSON.stringify(one.value)} in column ${one.column}`).join(' and ')}` : `row ${select.row}`, head = `${named(at)} takes column ${column} of ${row}`, split = `of "${wordsOf(place)}", split at ${table.format === 'blanks' ? 'its runs of blanks' : JSON.stringify(table.separator)}`;
    if (!finding.cell) { facts.push({ at: [named(at)], heads: [head], after: split, said: `${from(place, 'None of the')} has a line that this splits into ${counted(table.columns, 'column')}.`, lines: shown(finding.lines, LINES) }); continue; }
    const { value, run, exact } = finding.cell, other = [...new Set([...value].filter((sign) => !policy.characters.includes(sign)))].map((sign) => (/\s/.test(sign) ? 'a blank' : `"${sign}"`));
    // A cell that the executor takes is a value like any other, and is not told.
    const refused = value.length >= policy.minimum && value.length <= policy.maximum && !other.length ? []
      : [`In ${nameOf(run)}, ${exact ? `that cell is ${JSON.stringify(short(value))}` : `a row of the table has ${JSON.stringify(short(value))} in column ${column}`}. The executor takes a cell of ${policy.minimum} to ${policy.maximum} characters out of ${inShort(policy.characters)} and fails the step for any other: this one has ${other.length ? other.join(', ').replace(/, ([^,]*)$/, ' and $1') : counted(value.length, 'character')}.`];
    const said = [...(finding.none === undefined ? [] : [`No earlier output kept here in full ${finding.none}.`]), ...refused].join(' '), same = facts.find((fact) => fact.after === split && fact.said === said);
    if (!said) continue;
    if (same) { same.heads.push(head); same.at.push(named(at)); } else facts.push({ at: [named(at)], heads: [head], after: split, said, lines: [] });
  }
  return withinRoom(facts);
}
/** One fact: the places of the plan it is about, what each of them asks for, what follows in that sentence, the rest, the line that is said with it in any case (`first`), and the others that show it. */
export interface Fact { at: string[]; heads: string[]; after?: string; said: string; first?: string; lines: string[] }
const factSaid = (fact: Fact): string => `${fact.heads.join(' and ')}${fact.after ? ` ${fact.after}` : ''}. ${fact.said}${fact.first ? ` ${fact.first}` : ''}`;
/** How many of the facts there is room for. The others are named alone. */
export function toldOfThem(facts: readonly Fact[]): number {
  const said = facts.map((fact) => factSaid(fact).length);
  let kept = said.length, room = ALL_CHARS - said.reduce((sum, one) => sum + one, 0);
  while (kept > 1 && room < 0) room += said[--kept]!;
  return kept;
}
/** The facts in their order, with as many of their lines as there is room for once every fact is said. */
export function withinRoom(facts: readonly Fact[]): string[] {
  const said = facts.map(factSaid), kept = toldOfThem(facts);
  let room = ALL_CHARS - said.slice(0, kept).join('').length;
  const out = said.slice(0, kept).map((text, n) => { const lines: string[] = []; for (const line of facts[n]!.lines) { if (line.length + 2 > room) break; room -= line.length + 2; lines.push(line); } return !lines.length ? text : facts[n]!.first ? `${text}; ${lines.join('; ')}` : `${text} ${lines.join('; ').replace(/^c/, 'C')}`; });
  return kept < facts.length ? [...out, `Not told here for want of room: ${facts.slice(kept).flatMap(({ at }) => at).join(', ')}.`] : out;
}
