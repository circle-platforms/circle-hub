// A device can show a thing at some moments only, such as a connection while a request is under way. A plan reads once, at a moment that is fixed when it is written, so one plan passed at one time and failed at another. Where
// the executor has a method that reads again (repeat-method.ts), the program writes the row of such a read with it: the same command through the same method, until one output has every text that the checks of the step look
// for. The checks see that output alone, or the last one, as with a single read. The plan says nothing of it and stays as it is. A step is read again only where that changes no more than the moment: its command only reads by the
// locked command tree, a check wants something to be there, and nothing but its checks uses the output.
import FORMAT from '../tables/workbook-format.json' with { type: 'json' };
import { bindArguments, hasSingleLineValue } from './binding.ts';
import { assertionTarget, commandEchoIsolated, searchPattern } from './block-runtime.ts';
import { encodeG, GSyntaxError } from './generated/skills/runner-workbook/workbook-writer/g-syntax.ts';
import { selectedCatalog, type LockedTree } from './generated/skills/command-tools/command-check/catalog-selection.ts';
import { readCommandPolicy, within } from './generated/skills/command-tools/command-check/command-policy.ts';
import type { VerifiedScope } from './partition-route.ts';
import { deviceCommandLines, planCommands } from './plan-commands.ts';
import { allowedCall, type AllowedCall, type RuntimeProfile } from './profile.ts';
import { repeatWords } from './repeat-log.ts';
import { commandParameter, repeatMethods, type Range, type RepeatMethod } from './repeat-method.ts';
import { runtimeMethod, sourceDocument, type RuntimeContract } from './runtime-contract.ts';
import type { PlanExpect, PlanSlots, PlanStep } from './slots.ts';
import { isRecord } from './text.ts';

/** A connection table that was read seven times in a row was empty three times (2026-12-24): ten reads miss a thing that stands there as rarely in 2 of 10,000 cases. */
const TIMES = 10, PAUSE = 2, LEAST_TIMEOUT = 15;
/** The ops that want something to be there. Without one the text is found. */
const WANTED: ReadonlySet<string | undefined> = new Set([undefined, 'found', 'abs_found', 'found_times', 'number_before', 'number_after']);
const holds = ([least, most]: Range, value: number): boolean => value >= least && value <= most;
const literally = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

/** The call that reads again, where the profile opens it. It stands apart from the calls that a plan can make (profile.ts). */
export const repeatCall = (profile: Pick<RuntimeProfile, 'repeats'>, object: string, method: string): AllowedCall | null => profile.repeats?.find((one) => one.object === object && one.method === method) ?? null;

/** Whether a text has the words of a command that no plan may send. The gateway of an executor looks for them in all that the row of a device has, and the text would keep the whole workbook from being run. */
function namesDestruction({ destructive }: RuntimeContract, text: string): boolean {
  const words = [...(destructive?.segments ?? []), ...[...(destructive?.exact ?? []), ...(destructive?.prefixes ?? [])].map((path) => path.split('/').slice(2).map(decodeURIComponent).join(' '))].filter(Boolean);
  return words.some((one) => new RegExp(`(?<![A-Za-z0-9])${literally(one).replace(/ /g, '\\s+')}(?![A-Za-z0-9])`, 'i').test(text));
}
/** How long a call may take by itself: what the step says, or the method where it says nothing. Null where neither is a number. */
function timeoutOf(contract: RuntimeContract, step: PlanStep, given: unknown): number | null {
  const entries = sourceDocument(contract)?.entries, entry = Array.isArray(entries) ? entries.find((one) => isRecord(one) && one.e === step.object && one.f === step.method) : undefined;
  const signature = isRecord(entry) && isRecord(entry.signature) && Array.isArray(entry.signature.parameters) ? entry.signature.parameters.filter(isRecord) : [], value = given ?? signature.find((one) => one.name === 'timeout')?.default ?? LEAST_TIMEOUT;
  return /^\d{1,9}$/.test(String(value)) ? Number(value) : null;
}
/** A text that stands in an output so many times or more. No text is passed over, so an output with fewer of them is searched once and not in every way they can be counted. */
const atLeast = (pattern: string, times: number): string => `^(?:(?:(?!${pattern}).)*${pattern}){${times}}`;
type Wanted = Pick<PlanExpect, 'text' | 'operator' | 'count' | 'min' | 'max'> & { op?: string };
/** The pattern that is waited for, for the method searches with patterns alone. exact: the check compares blank for blank. */
function waitedFor(expect: Wanted, exact: boolean): string {
  const text = exact ? literally(expect.text) : searchPattern(expect), pattern = expect.count === undefined ? text : atLeast(text, expect.count);
  // Column G holds no text with both kinds of quotes, and in a pattern one of them can be written by its number.
  return pattern.includes('"') && pattern.includes("'") ? pattern.replaceAll('"', '\\x22') : pattern;
}
/** The number by which the log names the text of each check of a step that was read again, null for one that waits for nothing. Two checks of one text have one number. */
export function waitNumbers(checks: readonly Wanted[]): Array<number | null> {
  const seen: string[] = [];
  return checks.map((check) => { if ((check.operator ?? check.op) === 'not_found') return null; const pattern = waitedFor(check, (check.operator ?? check.op) === 'abs_found'); if (!seen.includes(pattern)) seen.push(pattern); return seen.indexOf(pattern) + 1; });
}
/** Whether the executor of the run sends a command again through this method, in the number and with the pauses that the program gives, where each read may take so many seconds. An executor that was certified method by method takes no other. */
function sendsAgain(contract: RuntimeContract, profile: RuntimeProfile, method: RepeatMethod, seconds: number): boolean {
  if (repeatCall(profile, method.object, method.method) === null || !holds(method.times, TIMES) || !holds(method.pause, PAUSE) || !holds(method.timeout, seconds) || (TIMES - 1) * PAUSE > method.seconds) return false;
  const [command, until] = runtimeMethod(contract, method.object, method.method)!.parameters, certified = profile.certification?.methods.find((one) => one.object === method.object && one.method === method.method);
  return !profile.certification || certified !== undefined && [command!.name, until!.name, 'by', 'times', 'pause', 'timeout'].every((name) => certified.parameters[name] !== undefined);
}
/** The call that reads again, where the step may be read again by all that the plan and the contract say. Whether its command only reads is not looked at here. */
function readAgain(contract: RuntimeContract, profile: RuntimeProfile, slots: PlanSlots, index: number): { row: PlanStep; pointer: string } | null {
  const step = slots.steps[index]!, method = repeatMethods(contract).find((one) => one.object === step.object && one.by.includes(step.method) && repeatCall(profile, one.object, one.method) !== null), command = method && commandParameter(contract, step.object, step.method);
  if (!method || command?.role !== 'device_cli' || allowedCall(profile, step.object, step.method)?.parameters[command.name] !== 'device_cli' || step.cleanup || step.save_as !== undefined || step.restore_for !== undefined) return null;
  // An absent text says nothing of when to stop. It is judged on the output that has the texts that are wanted, as with a single read; without any, the step is read once.
  const checks = slots.expects.filter((expect) => expect.after === index + 1), opOf = (expect: PlanExpect): string | undefined => expect.operator ?? expect.op, wanted = checks.filter((expect) => WANTED.has(opOf(expect)));
  const patterns = wanted.map((expect) => { const matching = assertionTarget(contract, profile, expect)?.matching; return matching === 'escaped_literal' || matching === 'literal' ? waitedFor(expect, matching === 'literal') : null; });
  if (checks.some((expect) => !WANTED.has(opOf(expect)) && opOf(expect) !== 'not_found' || expect.register || expect.actual_register) || !patterns.length || !patterns.every((one): one is string => one !== null && hasSingleLineValue(one)) || slots.execution_requirements?.some((one) => one.after === index + 1)) return null;
  if (wanted.some((expect) => namesDestruction(contract, expect.text))) return null;
  const values = bindArguments(runtimeMethod(contract, step.object, step.method)!, step, `/steps/${index}`).values, line = values.find((one) => one.name === command.name), options = Object.fromEntries(values.filter((one) => one !== line).map(({ name, value }) => [name, value]));
  const { timeout: given, context, ...others } = options, timeout = timeoutOf(contract, step, given), again = runtimeMethod(contract, method.object, method.method)!, seconds = Math.max(LEAST_TIMEOUT, timeout ?? 0);
  if (typeof line?.value !== 'string' || timeout === null || Object.keys(others).length || context !== undefined && !again.parameters.some((one) => one.name === 'context')) return null;
  // Each output begins with the echo of the command, where a text of the command stands in the first read already. Where a cell is put into the command, the runner takes braces in the command alone.
  if (!commandEchoIsolated(contract, step.object, step.method) && patterns.some((one) => new RegExp(one).test(line.value as string)) || step.input_register !== undefined && patterns.some((one) => /[{}]/.test(one))) return null;
  if (!sendsAgain(contract, profile, method, seconds)) return null;
  const row: PlanStep = { ...step, method: method.method, args: [line.value, ...new Set(patterns)], keywords: { ...(context === undefined ? {} : { context }), by: step.method, times: TIMES, pause: PAUSE, timeout: seconds }, description: `${step.description ?? ''}${repeatWords(TIMES, PAUSE)}` };
  const certified = profile.certification?.methods.find((one) => one.object === row.object && one.method === row.method);
  if (certified && context !== undefined && (certified.parameters.context === undefined || certified.contexts[context] === undefined)) return null;
  try { if (encodeG(row, { keywordNames: again.parameters.map((one) => one.name) }).length > FORMAT.max_cell_chars) return null; } catch (error) { if (error instanceof GSyntaxError) return null; throw error; }
  return { row, pointer: line.pointer };
}
/** The steps of a plan that the workbook reads again, by their index, each as its row calls it. The generator writes these rows, and whoever reads the workbook back works them out anew. */
export function repeatedReads(contract: RuntimeContract, profile: RuntimeProfile, slots: PlanSlots, catalog: unknown, executionContext?: VerifiedScope | null, resolved?: Pick<ReturnType<typeof planCommands>, 'byPointer' | 'answers'>): Map<number, PlanStep> {
  const found = new Map<number, PlanStep>();
  if (!profile.repeats?.length) return found;
  const rows = slots.steps.flatMap((_, index) => { const again = readAgain(contract, profile, slots, index); return again ? [{ index, ...again }] : []; }), policy = rows.length ? readCommandPolicy(isRecord(catalog) ? catalog.policy : undefined) : null;
  if (!policy) return found;
  const { byPointer, answers } = resolved ?? planCommands(contract, profile, slots, catalog, executionContext);
  for (const { index, row, pointer } of rows) {
    const path = byPointer.get(pointer)?.identity.path;
    if (path !== undefined && !answers.has(index) && policy.read_only.some((prefix) => within(path, prefix))) found.set(index, row);
  }
  return found;
}
/** The methods by which a command to a device is read again in this run. seconds: the longest timeout with which one is. echoes: its output begins with the command itself. */
export interface ReadAgain { object: string; method: string; seconds: number; echoes: boolean }
export function readAgainBy(contract: RuntimeContract, profile: RuntimeProfile): ReadAgain[] {
  return repeatMethods(contract).filter((one) => sendsAgain(contract, profile, one, LEAST_TIMEOUT)).flatMap((one) => one.by.filter((name) => commandParameter(contract, one.object, name)?.role === 'device_cli').map((method) => ({ object: one.object, method, seconds: one.timeout[1], echoes: !commandEchoIsolated(contract, one.object, method) })));
}
/** The same as a rule, for whoever writes a plan: a step behind such a read runs later than the plan has it, and only the auditor was told. `open`: whether this case can make a call. Null where the executor of this run reads nothing again for it. */
export function readAgainRule(methods: readonly ReadAgain[], open: (object: string, method: string) => boolean = () => true): string | null {
  const own = methods.filter((one) => open(one.object, one.method)), objects = Map.groupBy([...Map.groupBy(own, (one) => one.object)], ([, rows]) => rows.map((one) => one.method).join(', ')), limits = [...new Set(own.map((one) => one.seconds))].sort((a, b) => a - b);
  if (!own.length) return null;
  const by = [...objects].map(([names, rows]) => `${rows.map(([object]) => object).join(', ')}: ${names}`).join('; '), above = limits.length === 1 ? `above ${limits[0]} s` : `above the most of its object (${[...new Set(own.map((one) => `${one.object}: ${one.seconds} s`))].join(', ')})`;
  return `a device command that only reads, sent with one of these methods (${by}) and with a check that looks for something in its output, is sent until one output has every text that its checks look for, at most ${TIMES} times with ${PAUSE} s between two reads. The checks see that output, or the last one. Where the texts do not come, the next step begins ${(TIMES - 1) * PAUSE} s later, and by as much more as the reads take. A command is sent once where its checks only want a text to be absent, where its timeout is ${above}, where a later step uses its output${own.some((one) => one.echoes) ? ', and where what a check looks for is found in the command itself' : ''}`;
}
/** The same with the whole command tree of a run at hand, for a check beside the plan. */
export function repeatedInTree(contract: RuntimeContract, profile: RuntimeProfile, slots: PlanSlots, tree: LockedTree, policy: unknown): Map<number, PlanStep> {
  if (!profile.repeats?.length) return new Map();
  const picked = selectedCatalog(tree, { base: '/commands', lines: deviceCommandLines(contract, profile, slots).map(({ line }) => line) });
  return 'entries' in picked ? repeatedReads(contract, profile, slots, { root: tree.root, complete: tree.complete, entries: picked.entries, policy }) : new Map();
}
/** For the auditor of a plan: which of its blocks the executor reads again, by their number in the brief, and what the entries are held against then. The plan does not say it, for the program writes it into the workbook. */
export function readAgainNote(slots: PlanSlots, indexes: Iterable<number>): string[] {
  const numbers = [...indexes].map((index) => Number(/^\/blocks\/(\d+)\//.exec(slots.steps[index]!.origin ?? '')?.[1] ?? index) + 1), named = numbers.join(', ').replace(/, (\d+)$/, ' and $1');
  return numbers.length ? [`The executor sends the command of block${numbers.length > 1 ? 's' : ''} ${named} again until one output has every text that has to be there, at most ${TIMES} times with ${PAUSE} s between two reads. The entries are held against that output, or against the last one.`] : [];
}
