// Tries what a plan looks for in the output of a read-only device command on what the devices printed for that command in the earlier runs of the compile, the way the executor does it.
// Plans were accepted and lost a round on the device over a text in a form, or with a value, that the command never prints, while the outputs that show it lay in the work folder.
// What is found is told as facts beside the accepted plan and refuses nothing: other cases have other names, addresses and numbers, and a new case may be the first to print something.
import { join } from 'node:path';
import { assertionTarget, timesInCommand } from './block-runtime.ts';
import { escapedLiteral } from './blocks.ts';
import { cellSelectionPolicy } from './cell-method.ts';
import { cellRows, pickedRows, type CellSelection } from './cell-selection.ts';
import type { BriefKnowledge } from './authoring-brief.ts';
import { compileRuns, type CaseRun } from './device-runs.ts';
import { commandTokens } from './generated/skills/command-tools/command-check/grammar.ts';
import { hostFileTexts } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { ANY_NUMBER, beside, numberCheck, numberSaidEnglish, type NumberCheck } from './number-check.ts';
import { deviceCommandLines } from './plan-commands.ts';
import type { RuntimeProfile } from './profile.ts';
import type { RuntimeContract } from './runtime-contract.ts';
import type { PlanSlots } from './slots.ts';
import { readOwnedRegularFile, writeOwnedRegularFile } from './source-cache.ts';
import { promptAlone } from './terminal-line.ts';
import { isRecord } from './text.ts';

/** The values a device command was given behind its words, with the place of the command in the tree. */
type Given = [place: string, values: string[]];
/** One run of a case: the values of its device commands, and the lines printed for those that only read, without the echo and the prompt. `cut`: a part of them was not kept. */
export interface PastRun { case: string; round: number; given: Given[]; answers: Array<{ place: string; command: string; lines: string[]; cut?: true }> }
/** Where a command stands in the locked tree, and whether it only reads there. */
export interface Places { of(command: string): string | null; reads(place: string): boolean }

/** Where the earlier runs are kept, and how much of one answer: a plan may ask for a table of 20,000 lines. */
const KEPT = { file: 'past-outputs.json', schema: 'past-outputs@1', bytes: 64 * 1024 * 1024, lines: 1_000 };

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
    const words = wordsOf(place), lines = step.reply.split('\n').filter((line) => { const text = line.trim(); return text !== '' && text !== '^' && !text.startsWith(words) && !promptAlone(text); });
    if (lines.length) answers.push({ place, command: step.command, lines: lines.slice(0, KEPT.lines), ...(step.cut || lines.length > KEPT.lines ? { cut: true as const } : {}) });
  }
  return { case: run.case, round: run.round, given, answers };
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
  const runs = pastRunsOf((await compileRuns({ root, run, knowledge })).runs, places);
  await writeOwnedRegularFile(file, JSON.stringify({ schema: KEPT.schema, key, runs })).catch(() => false);
  return runs;
}

/** The texts and the cells of a plan that come from the output of a read-only device command. `at` are the places of the plan that ask for them. */
export interface Asked { given: Given[]; hosts: string; texts: Array<{ place: string; text: string; escaped: boolean; count?: number; number?: NumberCheck; at: string[] }>; cells: Array<{ place: string; selection: CellSelection; policy: NonNullable<ReturnType<typeof cellSelectionPolicy>>; at: string }> }
export function askedOf(slots: PlanSlots, contract: RuntimeContract, profile: RuntimeProfile, places: Places): Asked {
  const device = deviceCommandLines(contract, profile, slots).flatMap(({ line, stepIndex }) => { const place = places.of(line); return place === null ? [] : [{ line, stepIndex, place }]; });
  const readAt = new Map(device.filter(({ place }) => places.reads(place)).map(({ stepIndex, place }) => [stepIndex, place])), sent = new Set(device.map(({ stepIndex }) => stepIndex));
  const hosts = hostFileTexts(slots.steps.map((step, i) => ({ object: step.object, line: sent.has(i) ? '' : step.args.join(' ') })));
  const texts = new Map<string, Asked['texts'][number]>(), cells: Asked['cells'] = [];
  for (const [i, expect] of slots.expects.entries()) {
    const op = expect.operator ?? expect.op, step = slots.steps[expect.after - 1], place = readAt.get(expect.after - 1), matching = assertionTarget(contract, profile, expect)?.matching;
    // The absence of a text is not tried: "record1" stood in all 448 earlier outputs of one command, and the plan that expects it to be gone was right.
    if (op === 'not_found' || !step || place === undefined || expect.register || matching !== 'escaped_literal' && matching !== 'literal' || timesInCommand(contract, profile, step, expect) > 0) continue;
    const number = numberCheck(expect), key = JSON.stringify([place, matching, expect.text, expect.count, number]), row = texts.get(key) ?? { place, text: expect.text, escaped: matching === 'escaped_literal', ...(expect.count === undefined ? {} : { count: expect.count }), ...(number ? { number } : {}), at: [] };
    row.at.push(expect.origin ?? `/expects/${i}`); texts.set(key, row);
  }
  for (const step of slots.steps) {
    const block = step.block_kind === 'SELECT_CELL' ? slots.blocks.find((row) => row.id === step.id) : undefined, place = block && readAt.get(slots.steps.findIndex((row) => row.save_as !== undefined && row.save_as === block.from));
    const policy = place === undefined ? null : cellSelectionPolicy(contract, step.object, step.method);
    if (place !== undefined && policy) cells.push({ place, selection: block as CellSelection, policy, at: step.origin!.replace(/\/call$/, '') });
  }
  return { given: device.map(({ line, place }) => givenBy(line, place)), hosts: [...hosts, ...(slots.scripts ?? []).map((script) => script.program)].join('\n'), texts: [...texts.values()], cells };
}

const ADDRESS = String.raw`(?:\d{1,3}(?:\.\d{1,3}){3}|(?=[\da-fA-F:]*::|(?:[\da-fA-F]{1,4}:){7})[\da-fA-F:]+)(?:/\d{1,3})?`, NAME = String.raw`[^\s"'()\[\]{}<>,;|=:]+`, VALUE = `(${ADDRESS}|${NAME})`;
const AT_ADDRESS = new RegExp(String.raw`^${ADDRESS}(?![\w:]|\.\d)`), NUMBER = /^\d+(?:\.\d+)*$/, SET_TEXT = /[\s%$]/;
const quoted = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&'), inWord = (sign: string | undefined): boolean => sign !== undefined && /\w/.test(sign);

/** What the plan itself gives to a device or a host. */
class Own {
  readonly at = new Map<string, Array<[place: string, index: number]>>();
  /** The words of the texts it sets, such as the format of a log. */
  readonly set = new Set<string>();
  readonly #names: string[]; readonly #hosts: string; readonly #known = new WeakMap<PastRun, Map<string, string[]>>();
  constructor(given: readonly Given[], hosts: string) {
    for (const [place, values] of given) for (const [i, value] of values.entries()) {
      this.at.set(value, [...this.at.get(value) ?? [], [place, i]]);
      if (SET_TEXT.test(value)) for (const word of value.match(/\w+/g) ?? []) this.set.add(word);
    }
    this.#names = [...this.at.keys()].filter((value) => value.length > 1 && inWord(value[0]) && !SET_TEXT.test(value) && !NUMBER.test(value)).sort((a, b) => b.length - a.length);
    this.#hosts = hosts;
  }
  /** The name a text begins with. One that only a host uses, such as the host name of a request, is known by a digit or a dot in it. */
  nameAt(text: string): string | undefined {
    const word = /^\w[\w.-]*\w/.exec(text)?.[0] ?? '';
    return this.#names.find((name) => text.startsWith(name) && !inWord(text[name.length])) ?? (/[A-Za-z]/.test(word) && /[\d.]/.test(word) && this.#hosts.includes(word) ? word : undefined);
  }
  /** Whether the plan gives a device or a host this number. A small one is given at many places by chance. */
  gives(number: number): boolean { return number > 99 && (this.at.has(String(number)) || new RegExp(`(?<!\\d)${number}(?!\\d)`).test(this.#hosts)); }
  /** What a run gave at the places where the plan gives this value. */
  inRun(run: PastRun, value: string): string[] {
    const known = this.#known.get(run) ?? new Map<string, string[]>();
    this.#known.set(run, known);
    if (!known.has(value)) known.set(value, [...new Set((this.at.get(value) ?? []).flatMap(([place, i]) => run.given.flatMap(([other, values]) => (other === place && values[i] !== undefined ? [values[i]] : []))))]);
    return known.get(value)!;
  }
  /** A text with names, addresses and long numbers of the plan in it, as a run would have written it: once for each value it gave in their places. */
  asIn(run: PastRun, text: string): string[] {
    let out = [text];
    for (const value of [...this.at.keys()].filter((one) => one.length > 2 && !SET_TEXT.test(one)).sort((a, b) => b.length - a.length)) {
      const alone = new RegExp(NUMBER.test(value) ? `(?<!\\d)${quoted(value)}(?!\\d)` : quoted(value), 'g'), there = alone.test(text) ? this.inRun(run, value) : [];
      if (there.length) out = out.flatMap((one) => there.map((other) => one.replace(alone, () => other))).slice(0, 8);
    }
    return out;
  }
}

/** A part of a text: a `name` the plan gives, a `dash` where a value would stand, a `word` or a `sign` of the command's own. */
interface Piece { kind: 'address' | 'name' | 'number' | 'dash' | 'word' | 'blank' | 'sign'; text: string }
function piecesOf(text: string, own: Own): Piece[] {
  const out: Piece[] = [];
  for (let at = 0; at < text.length; at += out.at(-1)!.text.length) {
    const rest = text.slice(at), before = text[at - 1], free = !inWord(before), blank = /^[ \t]+/.exec(rest)?.[0], address = free ? AT_ADDRESS.exec(rest)?.[0] : undefined;
    const name = free ? own.nameAt(rest) : undefined, word = /^(?:\d+(?:\.\d+)*(?!\w)|\w+)/.exec(rest)?.[0];
    out.push(blank !== undefined ? { kind: 'blank', text: blank } : address !== undefined ? { kind: 'address', text: address } : name !== undefined ? { kind: 'name', text: name }
      : word !== undefined ? { kind: NUMBER.test(word) ? 'number' : 'word', text: word } : { kind: /^-(?!\S)/.test(rest) && (before === undefined || /[\s:=]/.test(before)) ? 'dash' : 'sign', text: [...rest][0]! });
  }
  return out;
}

/**
 * The search for a text in the outputs of one run: `mapped` with the names the plan gives a device as those the run gave at the same places of its commands, else with any name.
 * `open` are the parts whose place is looked at, whatever stands there. A run of blanks stands for any run of blanks where the executor reads it so.
 */
function searchFor(pieces: readonly Piece[], escaped: boolean, own: Own, run: PastRun, mapped: boolean, open: (i: number) => boolean = () => false): RegExp {
  return new RegExp(pieces.map(({ kind, text }, i) => {
    if (open(i)) return VALUE;
    if (kind === 'blank' && escaped) return '[ \\t]+';
    if (kind !== 'name' && kind !== 'address') return quoted(text);
    // The log of a run may lack its first commands. A run of the same case has the same names.
    return mapped && own.at.has(text) ? `(?:${[...own.inRun(run, text), text].map(quoted).join('|')})` : kind === 'address' ? ADDRESS : NAME;
  }).join(''), 'g');
}

interface Output { run: PastRun; command: string; lines: string[]; cut: boolean }
interface Line { output: Output; line: string }
interface Hit extends Line { values: string[] }
const linesOf = (outputs: readonly Output[]): Line[] => outputs.flatMap((output) => output.lines.map((line) => ({ output, line })));
/** A value of a text that never stands in its place: `instead` are those that do, with the number of outputs, `given` the outputs whose runs gave a device a number where the plan gives this one, and how many of them show it. */
interface Off { piece: string; instead: Array<[value: string, outputs: number]>; given?: { place: string; values: string[]; outputs: number; kept: number } }
/** What a text was found to lack. `of`: the outputs that have its form, `up_to`: the part of it that is printed where none has. */
interface Finding { off: Off[]; of?: number; up_to?: string; lines: readonly Line[] }

/** So many cases have to have shown something before it says something that none has shown another. */
const ENOUGH = 10, SOME = 3;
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
/** The earlier outputs of one command, those of the case of the plan first and then the newest first. `whole` are those kept to the last line: only they can be said to lack something. */
class Outputs {
  readonly all: Output[]; readonly whole: Output[]; #settled?: boolean;
  constructor(all: Output[]) { this.all = all; this.whole = all.filter(({ cut }) => !cut); }
  /** Whether all forms of its lines have been seen, by the outputs of ten cases or more. */
  get settled(): boolean { return this.#settled ??= settled(linesOf(this.whole).map((line) => [line.output.run.case, formOf(line)] as const)); }
}

/**
 * The outputs, among those that show something at a place, whose runs gave a device a number where the plan gives this one, and how many of them show that number there. What is
 * shown without being given, such as a default, does not count.
 */
function givenAt(number: string, there: ReadonlyMap<Output, ReadonlySet<string>>, own: Own): { asked: Output[]; values: string[]; kept: number } {
  const outputs = [...there.keys()], gave = (output: Output): string[] => own.inRun(output.run, number);
  const values = [...new Set(outputs.flatMap(gave))].filter((value) => { const rest = outputs.filter((output) => !gave(output).includes(value)); return !rest.length || rest.filter((output) => there.get(output)!.has(value)).length * 2 < rest.length; });
  const asked = outputs.filter((output) => gave(output).some((value) => values.includes(value)));
  return { asked, values, kept: asked.filter((output) => gave(output).some((value) => values.includes(value) && there.get(output)!.has(value))).length };
}

function tryText(text: string, escaped: boolean, earlier: Outputs, own: Own): Finding | null {
  const pattern = new RegExp(escaped ? escapedLiteral(text) : quoted(text)), outputs = earlier.whole;
  if (!outputs.length || earlier.all.some(({ lines }) => lines.some((line) => pattern.test(line + ' ')))) return null;
  const pieces = piecesOf(text, own), words = pieces.filter(({ kind }) => kind === 'word').map((piece) => piece.text), isPrinted = (word: string): boolean => { const alone = new RegExp(`(?<!\\w)${quoted(word)}(?!\\w)`); return outputs.some(({ lines }) => lines.some((line) => alone.test(line))); };
  // Names and addresses are those of this plan, and one word alone has no form.
  if (pieces.length === 1 ? pieces[0]!.kind !== 'number' : pieces.every(({ kind }) => ['name', 'address', 'blank'].includes(kind))) return null;
  // Nor do the earlier outputs know a form that the plan itself sets, until a run has printed it.
  if (words.some((word) => own.set.has(word) && !isPrinted(word))) return null;
  const opened = new Set<number>(), isValue = (i: number): boolean => pieces[i]!.kind === 'number' || pieces[i]!.kind === 'dash' || opened.has(i);
  const hitsOf = (count: number, mapped: boolean): Hit[] => outputs.flatMap((output) => {
    const search = searchFor(pieces.slice(0, count), escaped, own, output.run, mapped, isValue);
    return output.lines.flatMap((line) => [...(line + ' ').matchAll(search)].map((hit): Hit => ({ output, line, values: hit.slice(1) })));
  });
  /** Where so many parts of the text stand, with the names of each run or, where that finds nothing in any run, with any name. */
  const hits = (count: number): Hit[] => { const mapped = hitsOf(count, true); return mapped.length ? mapped : hitsOf(count, false); };
  // Numbers alone, such as "3 65535", stand at no place that could be named: they are only compared with what the runs gave.
  const placed = pieces.some(({ kind, text: part }) => kind === 'word' || kind === 'sign' || (kind === 'name' || kind === 'address') && own.at.has(part));
  /** What stands in the place of a value of the text, where that never is the value itself and says something against it. */
  const offAt = (i: number, all: readonly Hit[]): { off: Off; lines: readonly Hit[]; of: number } | null => {
    const piece = pieces[i]!, k = pieces.slice(0, i).filter((_, n) => isValue(n)).length, list = placed ? all : all.filter(({ values }) => values.every((value) => NUMBER.test(value)));
    const there = new Map<Output, Set<string>>(), by = new Map<string, Set<Output>>();
    for (const { output, values } of list) { there.set(output, (there.get(output) ?? new Set()).add(values[k]!)); by.set(values[k]!, (by.get(values[k]!) ?? new Set()).add(output)); }
    if (by.has(piece.text) || !there.size) return null;
    const off: Off = { piece: piece.text, instead: !placed ? [] : [...by].map(([value, found]): [string, number] => [value, found.size]).sort((x, y) => y[1] - x[1]) }, of = there.size;
    const { asked, values, kept } = piece.kind === 'number' ? givenAt(piece.text, there, own) : { asked: [], values: [], kept: 0 };
    // Where most runs show the number they gave, this plan will show its own. A small number is given at many places by chance.
    if (kept > 0 && kept * 2 >= asked.length) return null;
    if (casesOf(asked) >= SOME && piece.text.length > 2) {
      const place = own.at.get(piece.text)!.map(([one]) => one).find((one) => asked.some(({ run }) => run.given.some(([other]) => other === one)))!;
      return { off: { ...off, given: { place, values, outputs: asked.length, kept } }, lines: list.filter(({ output }) => asked.includes(output)), of };
    }
    return placed && (piece.kind === 'dash' && casesOf(there.keys()) >= SOME || settled(list.map(({ output, values: one }) => [output.run.case, one[k]!] as const))) ? { off, lines: list, of } : null;
  };
  const found = (rows: ReadonlyArray<ReturnType<typeof offAt>>): Finding | null => { const off = rows.filter((row) => row !== null); return off.length ? { off: off.map((row) => row.off), of: off[0]!.of, lines: off[0]!.lines } : null; };
  for (;;) {
    const all = hits(pieces.length);
    if (all.length) return found([...pieces.keys()].filter(isValue).map((i) => offAt(i, all)));
    let count = 0;
    for (let past = pieces.length; past - count > 1;) { const middle = count + past >> 1; if (hits(middle).length) count = middle; else past = middle; }
    const before = pieces.slice(0, count), fixed = before.some(({ kind }) => kind === 'word' || kind === 'sign');
    // A word of the text where the command prints others: whether it is one of them is not known, unless there are but few.
    if (fixed && pieces[count]!.kind === 'word') {
      opened.add(count);
      const others = hits(count + 1), other = found([offAt(count, others)]);
      if (other) return other;
      if (others.length) continue;
    }
    if (!earlier.settled || !outputs.some(({ lines }) => lines.some((line) => /\d/.test(line)))) return null;
    const pool: Line[] = fixed ? hits(count) : linesOf(outputs);
    const alike = ({ line }: Line): number => words.filter((word) => line.includes(word)).length, best = pool.reduce((most, line) => Math.max(most, alike(line)), 0);
    return { off: [], ...(fixed ? { up_to: before.map((piece) => piece.text).join('') } : {}), lines: pool.filter((one) => /\w/.test(one.line) && alike(one) === best) };
  }
}

/** How many times the outputs that have a text have it, where that never is the number the plan counts on: the outputs of the case itself where there are any, else all. */
interface CountFinding { times: Array<[times: number, outputs: number]>; own: boolean; outputs: number; lines: Line[] }
function tryCount(text: string, escaped: boolean, count: number, earlier: Outputs, own: Own, ownCase: string | undefined): CountFinding | null {
  const pieces = piecesOf(text, own);
  // The names of a client are not known for another run.
  if (pieces.some((piece) => (piece.kind === 'name' || piece.kind === 'address') && !own.at.has(piece.text))) return null;
  const found = earlier.whole.flatMap((output) => {
    const search = searchFor(pieces, escaped, own, output.run, true), lines = output.lines.filter((line) => (line + ' ').search(search) >= 0), times = lines.reduce((sum, line) => sum + (line + ' ').match(search)!.length, 0);
    return times ? [{ output, times, line: lines[0]! }] : [];
  });
  const mine = found.filter(({ output }) => output.run.case === ownCase), rows = mine.length ? mine : found, by = new Map<number, number>();
  for (const { times } of rows) by.set(times, (by.get(times) ?? 0) + 1);
  // How many connections there are is the matter of a case: only what hardly differs between cases says something, and nothing against a number the plan itself gives.
  if (by.has(count) || !mine.length && (own.gives(count) || !(by.size === 1 && casesOf(found.map(({ output }) => output)) >= SOME || settled(found.map(({ output, times }) => [output.run.case, `${times}`] as const))))) return null;
  return { times: [...by].sort((a, b) => b[1] - a[1]), own: mine.length > 0, outputs: rows.length, lines: rows };
}

/** What stands in the earlier outputs where a check wants a number of its range, and no output has one: other numbers, or no number. `of`: the outputs with the text. */
interface NumberFinding { values: Array<[value: string, outputs: number]>; of: number; lines: Line[] }
function tryNumber(text: string, { op, min, max }: NumberCheck, earlier: Outputs, own: Own): NumberFinding | null {
  /** The lines with the text as each run wrote it, and the numbers beside it. */
  const all = earlier.all.flatMap((output) => {
    const words = `(?:${own.asIn(output.run, text).map(escapedLiteral).join('|')})`, alone = new RegExp(words), numbers = new RegExp(beside(op, words, ANY_NUMBER), 'g');
    return output.lines.filter((line) => alone.test(line + ' ')).map((line): Hit => ({ output, line, values: [...line.matchAll(numbers)].map((hit) => hit[1]!) }));
  });
  const lines = all.filter(({ output }) => !output.cut), there = lines.filter(({ values }) => values.length > 0);
  if (all.some(({ values }) => values.some((value) => Number(value) >= min && Number(value) <= max))) return null;
  // As for a value inside a text: an age or a count of bytes is new in every case, and only where cases hardly differ in it does it say something that none had one of the range.
  if (there.length ? !settled(there.flatMap(({ output, values }) => values.map((value) => [output.run.case, value] as const))) : casesOf(lines.map(({ output }) => output)) < SOME) return null;
  const outputs = new Set(lines.map(({ output }) => output)), by = new Map<string, Set<Output>>(), bare = new Set(outputs);
  for (const { output, values } of there) { bare.delete(output); for (const value of values) by.set(value, (by.get(value) ?? new Set()).add(output)); }
  if (bare.size) by.set('no number', bare);
  return { values: [...by].map(([value, found]): [string, number] => [value, found.size]).sort((a, b) => b[1] - a[1]), of: outputs.size, lines: there.length ? there : lines };
}

/** What a cell would have been in the earlier outputs: that of the newest one with the row, or of the last row there is. `most`: the rows of the longest output. */
interface CellFinding { cell?: { value: string; line: Line; exact: boolean }; most: number; lines: Line[] }
function tryCell({ table, select, column }: CellSelection, earlier: Outputs, own: Own): CellFinding | null {
  const found: Array<NonNullable<CellFinding['cell']>> = [];
  let most = 0;
  for (const output of earlier.all) for (const separator of own.asIn(output.run, table.separator)) {
    // The echo of the command is a line of the output too.
    const rows = cellRows([output.command, ...output.lines].join('\n'), { ...table, separator });
    if (!rows.length) continue;
    const picked = select.where ? rows.filter((cells) => select.where!.every((one) => own.asIn(output.run, one.value).some((value) => pickedRows([cells], { where: [{ ...one, value }] }).length > 0))) : pickedRows(rows, select);
    const exact = picked.length === 1, row = exact ? picked[0]! : rows.at(-1)!;
    most = Math.max(most, rows.length);
    found.push({ value: row[column - 1]!, line: { output, line: row.join(separator) }, exact });
    break;
  }
  const cell = found.find(({ exact }) => exact) ?? found[0];
  return cell ? { cell, most, lines: [] } : earlier.settled ? { most, lines: linesOf(earlier.whole).filter(({ line }) => /\d/.test(line)) } : null;
}

const LINE_CHARS = 180, LINES = 3, VALUES = 3, ALL_CHARS = 1_500;
const counted = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`, short = (text: string, chars = LINE_CHARS): string => (text.length > chars ? `${text.slice(0, chars)}...` : text);
const either = (rows: readonly string[]): string => (rows.length > 1 ? `${rows.slice(0, -1).join(', ')} or ${rows.at(-1)!}` : rows.join(''));
/** So many lines word for word, each with its case and round: the ones that stand first, no two of one form. */
function shown(lines: readonly Line[], most: number): string[] {
  const forms = new Set<string>();
  return lines.filter((line) => { const form = formOf(line); return forms.size < most && !forms.has(form) && forms.add(form) !== undefined; }).map(({ output: { run }, line }) => `case ${run.case}, round ${run.round}: ${short(line.trim())}`);
}
/** The characters of a set in short, A-Z for all capitals. */
function inShort(characters: string): string {
  const whole = [/[A-Z]/g, /[a-z]/g, /[0-9]/g].filter((range, i) => characters.match(range)?.length === [26, 26, 10][i]);
  return [...whole.map(({ source }) => source.slice(1, -1)), ...whole.reduce((rest, range) => rest.replace(range, ''), characters)].join(' ');
}

/**
 * The facts of the trial for the writer of the plan, at most ALL_CHARS in all. `own` is the case of the plan, whose outputs come first; `named` gives a place of the plan as its file
 * has it.
 */
export function outputTrial(asked: Asked, runs: readonly PastRun[], own: string | undefined, named: (pointer: string) => string): string[] {
  const mine = new Own(asked.given, asked.hosts), known = new Map<string, Outputs>(), told = new Set<string>(), ordered = [...runs.filter((run) => run.case === own), ...runs.filter((run) => run.case !== own)];
  const outputsOf = (place: string): Outputs => { if (!known.has(place)) known.set(place, new Outputs(ordered.flatMap((run) => run.answers.filter((answer) => answer.place === place).map(({ command, lines, cut }) => ({ run, command, lines, cut: cut === true }))))); return known.get(place)!; };
  /** The outputs a fact is about, in full where they are named for the first time: "None of the" 380 of them. */
  const from = (place: string, some: string): string => {
    const { whole } = outputsOf(place), before = told.has(place);
    told.add(place);
    return before ? `${some.replace(/the$/, 'these')} ${whole.length} outputs` : `${some} ${whole.length} outputs of "${wordsOf(place)}" in the earlier runs (${counted(casesOf(whole), 'case')}, ${counted(new Set(whole.map(({ run }) => run.round)).size, 'round')})`;
  };
  const facts: Fact[] = [];
  for (const { place, text, escaped, count, number, at } of asked.texts) {
    const looks = `${at.map(named).join(' and ')} ${at.length > 1 ? 'look' : 'looks'} for ${number ? numberSaidEnglish(number, JSON.stringify(text)) : JSON.stringify(text)}${count === undefined ? '' : ` ${counted(count, 'time')}`}`;
    const stands = number && tryNumber(text, number, outputsOf(place), mine), side = number?.op === 'number_before' ? 'before' : 'after';
    if (stands) {
      facts.push({ at: at.map(named), heads: [looks], said: `${from(place, 'None of the')} has it. ${stands.of} have the text with the names and addresses of their own runs, and directly ${side} it stands ${either([...stands.values.slice(0, VALUES).map(([value, n]) => `${value} (${n})`), ...(stands.values.length > VALUES ? [counted(stands.values.length - VALUES, 'other value')] : [])])}.`, lines: shown(stands.lines, 1) });
      continue;
    }
    const finding = tryText(text, escaped, outputsOf(place), mine);
    if (!finding) {
      const counts = count === undefined ? null : tryCount(text, escaped, count, outputsOf(place), mine, own), times = counts && either(counts.times.slice(0, VALUES + 1).map(([one, n]) => `${counted(one, 'time')} (${n})`));
      if (counts) facts.push({ at: at.map(named), heads: [looks], said: counts.own ? `In the earlier runs of this case ${counted(counts.outputs, 'output')} of "${wordsOf(place)}" had it, ${times}.` : `${from(place, 'Of the')}, ${counts.outputs} have it with the names and addresses of their own runs, ${times}.`, lines: shown(counts.lines, 1) });
      continue;
    }
    const { off, of, up_to } = finding, instead = off.filter((one) => one.instead.length).map((one) => `${either([...one.instead.slice(0, VALUES).map(([value, n]) => `"${short(value, 40)}" (${n})`), ...(one.instead.length > VALUES ? [counted(one.instead.length - VALUES, 'other value')] : [])])} in the place of "${one.piece}"`);
    facts.push({ at: at.map(named), heads: [looks], said: [`${from(place, 'None of the')} has it.`,
      ...(instead.length ? [`${of} have its form with the names and addresses of their own runs, and ${instead.join(', and ')}.`] : []),
      ...off.flatMap(({ piece, given }) => (given ? [`${given.outputs} are from runs that sent "${wordsOf(given.place)}" with ${either(given.values.sort((a, b) => Number(a) - Number(b)).slice(0, VALUES + 1))}; ${given.kept ? `only ${given.kept}` : 'none'} of these shows the number of its run${instead.length ? ` in the place of "${piece}"` : ''}.`] : [])),
      ...(up_to ? [`The nearest lines go as far as ${JSON.stringify(up_to)}.`] : [])].join(' '), lines: shown(finding.lines, off.length ? 1 : LINES) });
  }
  for (const { place, selection: { table, select, column }, policy, at } of asked.cells) {
    const finding = tryCell({ table, select, column }, outputsOf(place), mine);
    if (!finding) continue;
    const row = select.where ? `the row with ${select.where.map((one) => `${JSON.stringify(one.value)} in column ${one.column}`).join(' and ')}` : `row ${select.row}`, head = `${named(at)} takes column ${column} of ${row}`, split = `of "${wordsOf(place)}", split at ${JSON.stringify(table.separator)}`;
    if (!finding.cell) { facts.push({ at: [named(at)], heads: [head], after: split, said: `${from(place, 'None of the')} has a line that this splits into ${counted(table.columns, 'column')}.`, lines: shown(finding.lines, LINES) }); continue; }
    const { value, line: { output: { run } }, exact } = finding.cell, other = [...new Set([...value].filter((sign) => !policy.characters.includes(sign)))].map((sign) => (/\s/.test(sign) ? 'a blank' : `"${sign}"`));
    const taken = value.length >= policy.minimum && value.length <= policy.maximum && !other.length ? 'The executor takes such a value.'
      : `The executor takes a cell of ${policy.minimum} to ${policy.maximum} characters out of ${inShort(policy.characters)} and fails the step for any other: this one has ${other.length ? other.join(', ').replace(/, ([^,]*)$/, ' and $1') : counted(value.length, 'character')}.`;
    const said = `${exact ? '' : select.where ? 'No earlier output kept here has exactly one such row. ' : `No earlier output kept here has more than ${counted(finding.most, 'such row')}. `}In case ${run.case}, round ${run.round}, ${exact ? 'that cell' : `column ${column} of the last one`} is ${JSON.stringify(short(value))}. ${taken}`, same = facts.find((fact) => fact.after === split && fact.said === said);
    if (same) { same.heads.push(head); same.at.push(named(at)); } else facts.push({ at: [named(at)], heads: [head], after: split, said, lines: [] });
  }
  return withinRoom(facts);
}
/** One fact: the places of the plan it is about, what each of them asks for, what follows in that sentence, the rest, and the lines that show it. */
interface Fact { at: string[]; heads: string[]; after?: string; said: string; lines: string[] }
/** The facts in their order, with as many of their lines as there is room for once every fact is said. */
function withinRoom(facts: readonly Fact[]): string[] {
  const said = facts.map((fact) => `${fact.heads.join(' and ')}${fact.after ? ` ${fact.after}` : ''}. ${fact.said}`);
  let kept = said.length, room = ALL_CHARS - said.join('').length;
  while (kept > 1 && room < 0) room += said[--kept]!.length;
  const out = said.slice(0, kept).map((text, n) => { const lines: string[] = []; for (const line of facts[n]!.lines) { if (line.length + 2 > room) break; room -= line.length + 2; lines.push(line); } return lines.length ? `${text} ${lines.join('; ').replace(/^c/, 'C')}` : text; });
  return kept < facts.length ? [...out, `Not told here for want of room: ${facts.slice(kept).flatMap(({ at }) => at).join(', ')}.`] : out;
}
