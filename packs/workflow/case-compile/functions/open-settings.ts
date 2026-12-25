// The switches that passed plans of a compile set and a plan that failed does not.
//
// A function of a device can need a switch that the author of the test case does not name. A plan without it fails at the same place every time, the device prints nothing of it, and neither the analysis nor the writer sees that something is
// missing: they lay the failure on the device. The program sees one thing more, the other plans of the compile. What it may conclude from them was computed over the records of two compiles (2026-12-25): the rule below catches 31 of 37 findings
// that were wrong and loses none of 30 that were right. Two parts of it decide that. A plan bears witness only where the function was at work in its run: one that passed although nothing happened says nothing of what the function needs. And
// plans are of the same kind by the first value that the tested command takes from a list, not by all of its values.
//
// People read what is found here, in the last reply of a compile. No writer, analyst or auditor does: the program does not tell a model what a plan could do differently (the owner's rule of 2026-12-24). They work in the folder of the compile, with
// a shell, and can come upon every file there, so no task, no report and no delivery.json has it.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { leftUnsolved } from './delivery.ts';
import { analysisOf, findingOf } from './device-defect.ts';
import { newestRun, passedRuns, runWith, type Run } from './plan-runs.ts';
import { lockedTree, type LockedTree } from './generated/skills/command-tools/command-check/catalog-selection.ts';
import { readCommandPolicy, within, writesConfiguration, type CommandPolicy } from './generated/skills/command-tools/command-check/command-policy.ts';
import { commandTokens } from './generated/skills/command-tools/command-check/grammar.ts';
import { keptWhileUnchanged } from './kept-knowledge.ts';
import type { RunStep } from './last-round.ts';
import { deviceLineOf } from './profile.ts';
import { itemFileIn, type CaseView, type StateView } from './round-position.ts';
import { isRecord } from './text.ts';

/** A value of a command: `listed` where the command tree has it as a keyword or among the values of the parameter, `small` for a number of one or two digits, which can stand for one of a list. */
interface Value { text: string; kind: 'listed' | 'small' | 'other' }
/** A command that a plan sends a device. `about`: the words of its path, without those that only say that something is shown or undone. `seeks`: what the checks on its output look for. */
interface Sent { object: string; about: string[]; values: Value[]; does: 'configures' | 'undoes' | 'reads' | 'acts'; cleanup: boolean; seeks: string[] }
/** What the rule needs to read a line: the command tree and the policy of the plan run, and which calls go to a device. */
export interface CommandReader { tree: LockedTree; policy: CommandPolicy; toDevice(object: string, method: string): boolean }
/** What the rule looks at in a plan. `settings`: the switches it sets, each with its device; `configured`: what it configures there at all, each command without its value. */
interface View { tested: Sent; settings: Map<string, { object: string; line: string; command: string }>; configured: ReadonlySet<string>; atWork: boolean }
/** A switch that the failed plan does not set, the devices on which others set it, and the cases whose passed plans do, by their ids. */
export interface OpenSetting { line: string; objects: string[]; set_by: string[] }

const rows = (value: unknown): Record<string, any>[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const wordsOf = (prefix: string): string[] => prefix.split('/').slice(2).map(decodeURIComponent);
/** Whether a text has a word of a command. Other scripts write it without a blank beside their own words. */
const has = (text: string, word: string): boolean => new RegExp(`(?<![A-Za-z\\d])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z\\d])`, 'i').test(text);
/** A description lists values where it quotes them or sets them side by side. */
const LISTS = /"\w|\w, ?\w|\w\s?[/|]\s?\w/;
function valueOf(text: string, params: readonly Record<string, any>[]): Value {
  const listed = params.some((param) => (param.type === 'keyword' ? (param.keyword ?? param.name) === text : param.type === 'enum' ? param.values?.includes(text) === true
    : param.type === 'string' && typeof param.description === 'string' && LISTS.test(param.description) && has(param.description, text)));
  return { text: text.toLowerCase(), kind: listed ? 'listed' : /^\d{1,2}$/.test(text) && params.some((param) => param.type === 'int') ? 'small' : 'other' };
}
/** The commands that a plan sends the devices, as the command tree reads them. A line it does not know is left out. */
function sentBy(steps: readonly RunStep[], { tree, policy, toDevice }: CommandReader): Sent[] {
  // The words that the policy sets before a command to undo or to clear what others did.
  const undoing = new Set(policy.inverse_rules.flatMap((rule) => { const [word] = wordsOf(rule.inverse_prefix); return word === undefined || word === wordsOf(rule.source_prefix)[0] ? [] : [word]; }));
  return steps.flatMap((step) => {
    const [object = '', method = ''] = step.call.split(/[. ]/);
    if (step.wait || step.cell !== null || !toDevice(object, method)) return [];
    return step.line.split('\n').flatMap((line): Sent[] => {
      const tokens = commandTokens(line.trim(), policy.lexer) ?? [], words: string[] = [];
      let node = tree.nodes.get('/commands');
      for (const token of tokens) { const child = rows(node?.children).find((one) => String(one.name).toLowerCase() === token.value.toLowerCase()), next = child && tree.nodes.get(child.path); if (!next) break; node = next; words.push(String(child.name)); }
      if (!node || !words.length) return [];
      const path = String(node.path), signatures = rows(node.entries).flatMap((entry) => rows(entry.data?.signatures)), levels = new Set(signatures.map((one) => one.access?.name ?? null));
      const shown = policy.read_only.find((prefix) => within(path, prefix)), undoes = shown === undefined && undoing.has(words[0]!);
      return [{ object, about: words.slice(shown === undefined ? Number(undoes) : wordsOf(shown).length).map((word) => word.toLowerCase()), values: tokens.slice(words.length).map((token, n) => valueOf(token.value, signatures.flatMap((one) => rows(one.params).slice(n, n + 1)))),
        does: shown !== undefined ? 'reads' : undoes ? 'undoes' : writesConfiguration(policy, path, levels.size === 1 ? [...levels][0]! : null) ? 'configures' : 'acts', cleanup: step.cleanup, seeks: step.checks.filter((check) => check.op !== 'not_found').map((check) => check.text) }];
    });
  });
}
const textOf = ({ about, values }: Sent): string => [...about, ...values.map((value) => value.text)].join(' ');
/** A command on its device without the value it is given: of keywords alone the last one is the value. */
const commandOf = ({ object, about, values }: Sent): string => [object, ...(values.length ? about : about.slice(0, -1))].join(' ');

const above = (a: readonly number[], b: readonly number[]): boolean => { const n = a.findIndex((value, at) => value !== b[at]); return n >= 0 && a[n]! > b[n]!; };
/** The command that a plan tests: the one with the most words of its path in what the author wrote. Of equals one that configures comes first, then the longer path, then the later one. */
function testedBy(sent: readonly Sent[], author: string): { command: Sent; at: number } | null {
  let best: { command: Sent; at: number; rank: number[] } | null = null;
  for (const [at, command] of sent.entries()) {
    if (command.cleanup || command.does === 'undoes') continue;
    const rank = [command.about.filter((word) => has(author, word)).length, command.does === 'configures' ? 1 : 0, command.about.length, at];
    if (rank[0]! > 0 && (best === null || above(rank, best.rank))) best = { command, at, rank };
  }
  return best;
}
/** Whether a plan that passed saw the command at work: one of its checks found something of it in what a device printed after it, and not in a listing of what the plan had configured. */
function atWork(sent: readonly Sent[], tested: Sent, from: number): boolean {
  const configured = sent.filter((one) => one.does === 'configures' || one.does === 'undoes'), name = tested.values.find((value) => value.kind === 'other' && value.text.length > 2)?.text, own = [...tested.about.filter((word) => word.length > 2), ...(name ? [name] : [])];
  return sent.slice(from).some((read) => read.does === 'reads' && !configured.some((one) => read.about.every((word, n) => one.about[n] === word)) && read.seeks.some((text) => read.about[0] === tested.about[0] || own.some((word) => has(text, word))));
}
function viewOf(steps: readonly RunStep[], author: string, reader: CommandReader): View | null {
  const sent = sentBy(steps, reader), tested = testedBy(sent, author);
  if (tested === null) return null;
  const configures = sent.filter((one) => one.does === 'configures' && !one.cleanup), settings = configures.filter((one) => one.values.every((value) => value.kind === 'listed')).map((one) => ({ object: one.object, line: textOf(one), command: commandOf(one) }));
  return { tested: tested.command, settings: new Map(settings.map((one) => [`${one.object} ${one.line}`, one])), configured: new Set(configures.map(commandOf)), atWork: atWork(sent, tested.command, tested.at) };
}
const sameKind = (a: Sent, b: Sent): boolean => { const kind = ({ about, values }: Sent): string => [...about, values.find((value) => value.kind !== 'other')?.text ?? ''].join(' '); return kind(a) === kind(b); };

/** A plan with the case it is of and what the author of that wrote. */
export interface PlanOf { autoid: string; steps: readonly RunStep[]; author: string }
/**
 * The switches that are open for a plan that failed. THE RULE. A switch is a command that configures a device and has no name, number or address in it: keywords alone, or values that the command tree lists. A plan of the compile that passed bears
 * witness where it tests a command with the same first two words and saw it at work. A switch that such a plan sets on a device, and the failed plan does not set there, is open, unless a witness passed without it whose tested command is the same
 * up to its first value that is listed, or a small number. The same command with another value is no missing switch: that is what the test cases differ in. A failure with an open switch is not shown to be one of the device.
 *
 * Null where there is nothing to compare with: none of the commands of the plan stands in what the author wrote, or no plan bears witness.
 */
export function openSettings(failed: PlanOf, passed: readonly PlanOf[], reader: CommandReader): OpenSetting[] | null {
  const own = viewOf(failed.steps, failed.author, reader);
  if (own === null) return null;
  const witnesses = passed.flatMap(({ autoid, steps, author }) => { const view = viewOf(steps, author, reader); return view?.atWork && view.tested.about.slice(0, 2).join(' ') === own.tested.about.slice(0, 2).join(' ') ? [{ autoid, ...view }] : []; });
  if (!witnesses.length) return null;
  const alike = witnesses.filter(({ tested }) => sameKind(tested, own.tested)), open = new Map<string, OpenSetting>();
  for (const { autoid, settings } of witnesses) for (const [key, { object, line, command }] of settings) if (!own.configured.has(command) && alike.every((one) => one.settings.has(key))) {
    const one = open.get(line) ?? { line, objects: [], set_by: [] };
    open.set(line, { line, objects: [...new Set([...one.objects, object])].sort(), set_by: [...new Set([...one.set_by, autoid])] });
  }
  return [...open.values()].sort((a, b) => (a.line < b.line ? -1 : 1));
}

type State = Pick<StateView, 'plan_dir' | 'plan_history' | 'whole_aside'> & { cases: readonly CaseView[] };
const readJson = async (path: string): Promise<unknown> => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };
const treeOf = keptWhileUnchanged<LockedTree | null>();
/** What reads the lines of the plans, from the plan run that the compile is at. Null where that has no command tree. */
async function readerOf(planDir: string): Promise<CommandReader | null> {
  const [run, profile] = await Promise.all([readJson(join(planDir, 'run.json')), readJson(join(planDir, 'sources', 'profile.json'))]), policy = readCommandPolicy(isRecord(run) ? run.command_policy : undefined);
  const tree = !isRecord(run) || policy === null ? null : await treeOf(planDir, JSON.stringify([run.run ?? null, run.root ?? null]), async () => {
    const text = await readFile(join(planDir, 'knowledge', 'nodes.jsonl'), 'utf8').catch(() => null), made = text === null ? null : lockedTree(text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as unknown), { run: run.run, root: String(run.root) });
    return typeof made === 'string' ? null : made;
  });
  return tree === null || policy === null ? null : { tree, policy, toDevice: deviceLineOf({ allowed: (isRecord(profile) ? rows(profile.allowed) : []) as never }) };
}
/** What the author wrote of a case, as the item of a plan run has it (project.ts): its title, its steps with what each of them expects, what it expects beside them, and its place in the mind map. */
function authorOf(item: unknown, title: string): string {
  const texts = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(texts) : isRecord(value) ? [value.text, value.expected].flatMap(texts) : []), fields = isRecord(item) && isRecord(item.fields) ? item.fields : {};
  return [title, ...[fields.title, fields.steps, fields.expected, fields.path].flatMap(texts)].join('\n');
}
const planOf = async (c: CaseView, run: Run): Promise<PlanOf> => ({ autoid: c.autoid, steps: run.steps, author: authorOf(await readJson(await itemFileIn(join(run.round, 'plan-run'), c)), c.title) });
/** The plans of the cases whose newest run passed, and what reads their lines. A case that is out as a defect of the device is none of them: a later plan of it can have passed because it went around what the device fails at. */
export interface Witnesses { reader: CommandReader; passed: ReadonlyArray<{ c: CaseView; plan: PlanOf }> }
/** Null where the plan run that the compile is at has no command tree to look in. */
export async function witnessesOf(state: State): Promise<Witnesses | null> {
  const reader = await readerOf(state.plan_dir);
  return reader === null ? null : { reader, passed: await Promise.all([...await passedRuns(state, state.cases.filter((one) => one.device_defect === undefined))].map(async ([c, ran]) => ({ c, plan: await planOf(c, ran) }))) };
}
/**
 * The switches that are open for the plan of a run that failed, and null where there is nothing to compare with. It is asked when a finding on the device comes, before the plan runs again and before the case ends, each time with the plans that have
 * passed by then. `from`: the witnesses, where more than one case is asked about.
 */
export async function openFor(state: State, c: CaseView, returns: string, from?: Witnesses | null): Promise<OpenSetting[] | null> {
  const run = await runWith(c, returns), known = run === null ? null : from === undefined ? await witnessesOf(state) : from;
  return run === null || known === null ? null : openSettings(await planOf(c, run), known.passed.flatMap((one) => (one.c === c ? [] : [one.plan])), known.reader);
}
/** What is open now for the cases that ended without a solution although the analysis of their last run had laid it on the device; null for one that there is nothing to compare with. */
export async function openAtEnd(state: State): Promise<Map<CaseView, OpenSetting[] | null>> {
  const unsolved = state.cases.filter((c) => c.stage === 'excluded' && leftUnsolved(c.excluded)), from = unsolved.length ? await witnessesOf(state) : null, found = new Map<CaseView, OpenSetting[] | null>();
  for (const c of unsolved) { const last = await newestRun(state, c); if (last && !last.passed && findingOf(await analysisOf(state, c, last)) !== undefined) found.set(c, await openFor(state, c, last.returns, from)); }
  return found;
}
/** Those of them for which a switch is open, for the last reply (workflows/compile-flow.js). */
export const leftOpen = async (state: State): Promise<Array<{ autoid: string; title: string; settings: Array<Pick<OpenSetting, 'line' | 'objects'>> }>> =>
  [...await openAtEnd(state)].flatMap(([{ autoid, title }, open]) => (open?.length ? [{ autoid, title, settings: open.map(({ line, objects }) => ({ line, objects })) }] : []));
