// What a program can establish of a finding against the device, so that it is a defect report somebody can send on and not a model's opinion. Such a finding holds when the same plan failed twice on
// the same check with the same answer, the value the check looks for has a source, and no other answer to that command in the compile has it. Each of the three is needed: of 40 plans of two compiles
// that failed twice with the same answers 29 gave way to one that passed, for a device answers a wrong plan the same way every time; and two findings compared a column with a number that only the plan
// itself had set. Nothing here knows a product, a command or a protocol. What cannot be told holds nothing, and the case keeps its rounds.
import { readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import { commandPath, type BriefKnowledge } from './authoring-brief.ts';
import { stepsOfLog, type CaseRun, type RunStep } from './device-runs.ts';
import { failedChecksOfLog, lineSaid, searched } from './failure-packet.ts';
import { hostFileTexts } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { readSlots } from './slots.ts';
import { commandPassages, type Specification } from './specification.ts';
import { planDataOf } from './subject.ts';
import { promptAlone } from './terminal-line.ts';
import { isRecord } from './text.ts';

/** A line that gives the expected value, and who says it: the author of the test case, the manual or a bound specification on the command that was read, or a test host in that run. */
export interface ExpectationSource { from: 'author' | 'manual' | 'specification' | 'host'; words: string; reference?: string; document?: string; line?: number; on?: string; command?: string }
/** A check that did not find its text. `host`: it read a command of a test host. `expected`: the words of the text that the answer lacks. `answer`: the passage of the runner's log with the answer, `log` its file. */
export interface UnmetExpectation { command: string; on: string; host?: true; text: string; expected: string[]; source: ExpectationSource; answer: string; log: string }
/** The finding a second run of the plan has confirmed. `runs`: how many runs of the compile have an answer to that command, or for one of a test host any answer of a test host. None of the answers has the expected words. */
export interface DeviceDefect extends UnmetExpectation { runs: number; returns: [first: string, last: string] }

const WORD = /[\p{L}\p{N}_](?:[\p{L}\p{N}_.:/-]*[\p{L}\p{N}_])?/gu;
const escaped = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
/** Whether a text has a word, and not only as a part of a longer word or number. */
const has = (text: string, word: string): boolean => text.includes(word) && new RegExp(`(?<![A-Za-z0-9_]|\\d\\.)${escaped(word)}(?![A-Za-z0-9_]|\\.\\d)`).test(text);
const hasAll = (text: string, words: readonly string[]): boolean => words.every((word) => has(text, word));
/** A single letter, or a number of one or two digits, stands in any sentence by chance. */
const telling = (word: string): boolean => (/[^\d.]/.test(word) ? word.length > 1 : word.replace(/\D/g, '').length > 2);
const LINE_END = /\r\n|\n|\r/, NEXT_ENTRY = /#{3,}|executes command: |sends command in /, ANSWER_CHARS = 4_000;

interface FailedRead { text: string; command: string; on: string; described: string | null; lines: string[]; passage: string }
/**
 * The checks of a run that did not find their text, each with what it was given to read, as the log prints it. One that was given the answer to another command says nothing of the device. Behind the text of a
 * check that counts the log has the number it asks for ("up 3 times"), which no answer holds.
 */
export function failedReads(log: string): FailedRead[] {
  const lines = log.split(LINE_END), ends = [...log.matchAll(new RegExp(LINE_END, 'g'))].map((hit) => [hit.index, hit.index + hit[0].length] as const), endOf = (line: number): number => ends[line]?.[0] ?? log.length;
  return failedChecksOfLog(log).checks.flatMap((check): FailedRead[] => {
    if (check.check !== 'expected_text_missing' || check.late !== undefined || !check.command || !check.on) return [];
    const at = check.lines[0]!, from = ends[at - 2]?.[1] ?? 0;
    let end = at, shown = at - 1;
    while (end < lines.length && !NEXT_ENTRY.test(lines[end]!)) end++;
    while (shown + 1 < end && endOf(shown + 1) - from <= ANSWER_CHARS) shown++;
    const answer = lines.slice(at, end).map(lineSaid).filter((line) => line.trim() !== '' && line.trim() !== check.command!.trim() && !promptAlone(line));
    return [{ text: searched(check.expected).replace(/ \d+ times$/, ''), command: check.command, on: check.on, described: check.described, lines: answer, passage: log.slice(from, endOf(shown)).trimEnd() }];
  });
}

/** What a plan gives by itself: to its test hosts in files and scripts, and in all that it sends. Null where the plan cannot be read. */
function givenBy(plan: unknown): { hosts: string; all: string } | null {
  const read = isRecord(plan) ? readSlots(planDataOf(plan)) : null;
  if (!read?.ok) return null;
  const steps = read.slots.steps.map((step) => ({ object: step.object, line: [...step.args, ...Object.values(step.keywords ?? {})].map(String).join(' ') })), texts = hostFileTexts(steps), scripts = (read.slots.scripts ?? []).map((script) => script.program);
  return { hosts: [...texts.filter((text, i) => text !== steps[i]!.line), ...scripts].join('\n'), all: [...texts, ...scripts].join('\n') };
}
/** What a plan sends and expects, whatever run and audit it carries: two runs were given the same where this is the same. Null where it is no plan. */
export function workOf(plan: unknown): string | null {
  const data = isRecord(plan) ? planDataOf(plan) : undefined;
  if (!isRecord(data)) return null;
  const { fidelity: _judged, ...work } = data;
  return JSON.stringify(work);
}

/** What is known of the case and of the commands: the lines the author wrote, the place of a device command in the locked tree, and what the manual and the bound specifications say of the command there. */
export interface DefectGround { authored: readonly string[]; placeOf(command: string): string | null; statedOn(place: string): readonly ExpectationSource[] }
/**
 * The expectations of a run that the answers lack and that have a source. What a script of the plan prints is no word of the device, so an answer read on a test host counts only for words that the plan has
 * not given that host; and a number that the plan itself has set is no word of a host that shows it.
 */
export function unmetExpectations(run: CaseRun, log: string, plan: unknown, ground: DefectGround): UnmetExpectation[] {
  const given = givenBy(plan), hosts = run.steps.filter((step) => step.host);
  if (given === null) return [];
  return failedReads(log).flatMap(({ lines, text, command, on, passage }): UnmetExpectation[] => {
    const answer = lines.join('\n'), expected = [...new Set(text.match(WORD) ?? [])].filter((word) => !has(answer, word)), told = expected.filter(telling);
    const onHost = hosts.some((step) => step.command === command), place = onHost ? null : ground.placeOf(command);
    if (!told.length || (onHost ? told.some((word) => has(given.hosts, word) || hosts.some((step) => has(step.command, word))) : place === null)) return [];
    const author = ground.authored.find((line) => hasAll(line, expected)), stated = place === null ? undefined : ground.statedOn(place).find(({ words }) => hasAll(words, expected));
    const shown = onHost || told.some((word) => has(given.all, word)) ? undefined : hosts.flatMap((step) => step.reply.split('\n').filter((line) => hasAll(line, expected)).map((line): ExpectationSource => ({ from: 'host', words: line.trim(), on: step.call, command: step.command })))[0];
    const source: ExpectationSource | undefined = author === undefined ? stated ?? shown : { from: 'author', words: author };
    return source === undefined ? [] : [{ command, on, ...(onHost ? { host: true as const } : {}), text, expected, source, answer: passage, log: run.log }];
  });
}

/** Every step of each run that was answered. A terminal breaks a long command line, and the answer behind it is then found in the log alone, so what the checks were given is read there too. */
async function answersOf(runs: readonly CaseRun[], root: string): Promise<RunStep[][]> {
  return Promise.all(runs.map(async (run) => [...run.steps, ...(run.log === '' ? [] : stepsOfLog(await readFile(join(root, run.log), 'utf8').catch(() => '')) ?? [])].filter((step) => step.reply.trim() !== '')));
}
/** The answers to a command, run by run: of a device command those to the same command of the tree, of a host command those of every test host. */
function answersTo(command: string, runs: readonly RunStep[][], placeOf: DefectGround['placeOf']): string[][] {
  const onHost = runs.some((steps) => steps.some((step) => step.host && step.command === command)), place = onHost ? null : placeOf(command);
  return runs.map((steps) => steps.filter((step) => (onHost ? step.host === true : step.host !== true && place !== null && placeOf(step.command) === place)).map((step) => step.reply)).filter((answers) => answers.length);
}

const TIME = /\b\d{4}[-/]\d\d?[-/]\d\d?\b|\b(?:\d{1,2} )?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) +\d{1,2}(?:,? +\d{4})?\b|\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b|(?<![\w:.])\d{1,2}:\d\d(?::\d\d)?(?:[.,]\d+)?(?![\w:])|\b\d+(?:\.\d+)? ?\(?(?:[mu]?s(?:ec)?|sec(?:ond)?s?|min(?:ute)?s?|h(?:ou)?rs?|days?)\b\)?/g;
const PORT_OR_ID = /(?<=\d{1,3}(?:\.\d{1,3}){3}[ :.#]|[\da-f]*:[\da-f:]*:[\da-f]*(?:[ .#]|\]:))\d{1,5}\b|(?<=\b(?:port|id)\W{1,3})\d+\b|\b(?=[a-f]*\d)[\da-f]{12,}\b/gi, LONG_NUMBER = /\b\d{4,}\b/g, COUNTER = /^(\s*[A-Za-z][\w ./"-]*?\s*[:=]?)(?:\s+\d{1,15})+\s*$/;
/**
 * What an answer says without what is another one in every run: times and durations, the port behind an address, ids, and, in a line that cannot hold the value of the check, long numbers and the numbers in a
 * row of a name and its counters. Where the check looks for a number, that may be any line with a word of the check, or any line at all where none has one. In 103 answers that two runs of one plan gave to
 * the same failed check of two compiles this leaves three apart, which say something else.
 */
function saidIn(lines: readonly string[], text: string): string {
  const asked: readonly string[] = text.match(WORD) ?? [], isNumber = (word: string): boolean => /^\d+$/.test(word), names = asked.filter((word) => !isNumber(word) && lines.some((line) => has(line, word)));
  const mayHoldIt = (line: string): boolean => asked.some(isNumber) && (!names.length || names.some((word) => has(line, word)));
  return lines.map((line) => {
    const rest = (COUNTER.test(line) && !mayHoldIt(line) ? line.replace(COUNTER, '$1 #') : line).replace(TIME, '#').replace(PORT_OR_ID, '#');
    return (mayHoldIt(line) ? rest : rest.replace(LONG_NUMBER, '#')).replace(/\s+/g, ' ').trim();
  }).join('\n');
}
/** Whether the check of an unmet expectation failed in both logs of one plan with the same answer. */
export function failedTheSame({ text, command }: Pick<UnmetExpectation, 'text' | 'command'>, log: string, before: string): boolean {
  const reads = (from: string): FailedRead[] => failedReads(from).filter((one) => one.text === text && one.command === command), earlier = reads(before);
  return reads(log).some((one) => earlier.some((other) => other.described === one.described && saidIn(other.lines, text) === saidIn(one.lines, text)));
}

/** A case whose analysis lays the failure of its last run on the device: the returns of that run and of the one before, and what its author wrote, the line to be quoted first in front. */
export interface Finding { case: string; returns: string; before?: string; authored: readonly string[] }
/**
 * The findings that hold as far as one run can show it, by case: with the defect where the run before was of the same plan and confirms it, and without one where a second run of the plan can. A plan that has
 * run twice with another answer is not among them, and neither is a finding whose value has no source or that some answer shows. `runs` is every run of the compile, each with its plan.
 */
export async function settleFindings(params: { root: string; findings: readonly Finding[]; runs: readonly CaseRun[]; knowledge: BriefKnowledge; specifications: readonly Specification[] }): Promise<Map<string, DeviceDefect | null>> {
  const { root, findings, runs, knowledge, specifications } = params, held = new Map<string, DeviceDefect | null>(), places = new Map<string, string | null>();
  const placeOf = (command: string): string | null => { if (!places.has(command)) places.set(command, commandPath(knowledge, command)); return places.get(command)!; };
  const statedOn = (place: string): ExpectationSource[] => [
    ...(knowledge.nodes.get(place)?.entries ?? []).flatMap(({ statement, reference }) => statement.split('\n').map((words) => ({ from: 'manual' as const, words: words.trim(), reference }))),
    ...specifications.flatMap(({ text, reference, document }) => (text === null ? [] : (commandPassages(text, knowledge).get(place) ?? []).flatMap(({ from, to }) => text.split(LINE_END).slice(from - 1, to).map((words, n) => ({ from: 'specification' as const, words: words.trim(), reference, ...(document === null ? {} : { document }), line: from + n }))))),
  ];
  const text = (file: string): Promise<string> => readFile(join(root, file), 'utf8'), runOf = (autoid: string, returns: string): CaseRun | undefined => runs.find((run) => run.case === autoid && run.returns === normalize(returns) && run.plan !== '' && run.log !== '');
  let answers: RunStep[][] | undefined;
  for (const { case: autoid, returns, before, authored } of findings) {
    const run = runOf(autoid, returns), first = before === undefined ? undefined : runOf(autoid, before);
    if (!run) continue;
    const log = await text(run.log), plan: unknown = JSON.parse(await text(run.plan)), holds: Array<{ unmet: UnmetExpectation; runs: number }> = [];
    for (const unmet of unmetExpectations(run, log, plan, { authored, placeOf, statedOn })) {
      const all = answersTo(unmet.command, answers ??= await answersOf(runs, root), placeOf);
      if (!all.some((one) => one.some((answer) => answer.split('\n').some((line) => hasAll(line, unmet.expected))))) holds.push({ unmet, runs: all.length });
    }
    if (!holds.length) continue;
    if (!first || workOf(plan) === null || workOf(JSON.parse(await text(first.plan))) !== workOf(plan)) { held.set(autoid, null); continue; }
    const was = await text(first.log), confirmed = holds.find(({ unmet }) => failedTheSame(unmet, log, was));
    if (confirmed) held.set(autoid, { ...confirmed.unmet, runs: confirmed.runs, returns: [first.returns, run.returns] });
  }
  return held;
}
