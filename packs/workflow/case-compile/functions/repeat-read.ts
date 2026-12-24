// A device can show a thing at some moments only, such as a connection while a request is under way. A plan reads once, at a moment that is fixed when it is written, so one plan passed at one time and failed at another. Where
// the executor has a method that reads again (repeat-method.ts), the program writes the row of such a read with it: the same command through the same method, until every text that the checks of the step look for has stood in
// an output. The plan says nothing of it and stays as it is. A step is read again only where that changes no more than the moment: its command only reads by the locked command tree, its output is looked at by checks that want
// something to be there, and nothing else uses it. A check for an absent text or for a count has to see one output, and so has whatever keeps an output, compares two of them or takes a cell out of one.
import FORMAT from '../tables/workbook-format.json' with { type: 'json' };
import { bindArguments, hasSingleLineValue } from './binding.ts';
import { assertionTarget, commandEchoIsolated, searchPattern } from './block-runtime.ts';
import { encodeG, GSyntaxError } from './generated/skills/runner-workbook/workbook-writer/g-syntax.ts';
import { readCommandPolicy, within } from './generated/skills/command-tools/command-check/command-policy.ts';
import type { VerifiedScope } from './partition-route.ts';
import { planCommands } from './plan-commands.ts';
import { allowedCall, type AllowedCall, type RuntimeProfile } from './profile.ts';
import { commandParameter, repeatMethods, type Range } from './repeat-method.ts';
import { runtimeMethod, sourceDocument, type RuntimeContract } from './runtime-contract.ts';
import type { PlanExpect, PlanSlots, PlanStep } from './slots.ts';
import { isRecord } from './text.ts';

/** A connection table that was read seven times in a row was empty three times (2026-12-24): ten reads miss a thing that stands there as rarely in 2 of 10,000 cases. */
const TIMES = 10, PAUSE = 2, LEAST_TIMEOUT = 15;
/** The ops that want something to be there. Without one the text is found. */
const WANTED: ReadonlySet<string | undefined> = new Set([undefined, 'found', 'abs_found', 'number_before', 'number_after']);
const holds = ([least, most]: Range, value: number): boolean => value >= least && value <= most;
const literally = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

/** What a row says of its step, for the people who read the workbook: behind the words of the plan, that the command is read again. */
const SAID = `（要找的文字还没有出现就隔 ${PAUSE} 秒再读，最多读 ${TIMES} 次）`;
/** The words of the plan alone, as the log of a run names its steps by those of the row. */
export const withoutRepeatWords = (text: string): string => text.replace(/（要找的文字还没有出现就隔 \d+ 秒再读，最多读 \d+ 次）\s*$/, '');

/** The call that reads again, where the profile opens it. It stands apart from the calls that a plan can make (profile.ts). */
export const repeatCall = (profile: Pick<RuntimeProfile, 'repeats'>, object: string, method: string): AllowedCall | null => profile.repeats?.find((one) => one.object === object && one.method === method) ?? null;

/** How long a call may take by itself: what the step says, or the method where it says nothing. Null where neither is a number. */
function timeoutOf(contract: RuntimeContract, step: PlanStep, given: unknown): number | null {
  const entries = sourceDocument(contract)?.entries, entry = Array.isArray(entries) ? entries.find((one) => isRecord(one) && one.e === step.object && one.f === step.method) : undefined;
  const signature = isRecord(entry) && isRecord(entry.signature) && Array.isArray(entry.signature.parameters) ? entry.signature.parameters.filter(isRecord) : [], value = given ?? signature.find((one) => one.name === 'timeout')?.default ?? LEAST_TIMEOUT;
  return /^\d{1,9}$/.test(String(value)) ? Number(value) : null;
}
/** The pattern a check searches with, for the method searches with patterns alone. */
function patternOf(contract: RuntimeContract, profile: RuntimeProfile, expect: PlanExpect): string | null {
  const matching = WANTED.has(expect.operator ?? expect.op) && !expect.register && !expect.actual_register && expect.count === undefined ? assertionTarget(contract, profile, expect)?.matching : undefined;
  const pattern = matching === 'escaped_literal' ? searchPattern(expect) : matching === 'literal' ? literally(expect.text) : null;
  // Column G holds no text with both kinds of quotes, and in a pattern one of them can be written by its number.
  return pattern?.includes('"') && pattern.includes("'") ? pattern.replaceAll('"', '\\x22') : pattern;
}
/** The call that reads again, where the step may be read again by all that the plan and the contract say. Whether its command only reads is not looked at here. */
function readAgain(contract: RuntimeContract, profile: RuntimeProfile, slots: PlanSlots, index: number): { row: PlanStep; pointer: string } | null {
  const step = slots.steps[index]!, method = repeatMethods(contract).find((one) => one.object === step.object && one.by.includes(step.method) && repeatCall(profile, one.object, one.method) !== null), command = method && commandParameter(contract, step.object, step.method);
  if (!method || command?.role !== 'device_cli' || allowedCall(profile, step.object, step.method)?.parameters[command.name] !== 'device_cli' || step.cleanup || step.save_as !== undefined || step.restore_for !== undefined) return null;
  const checks = slots.expects.filter((expect) => expect.after === index + 1), patterns = checks.map((expect) => patternOf(contract, profile, expect));
  if (!patterns.length || !patterns.every((one): one is string => one !== null && hasSingleLineValue(one)) || slots.execution_requirements?.some((one) => one.after === index + 1)) return null;
  const values = bindArguments(runtimeMethod(contract, step.object, step.method)!, step, `/steps/${index}`).values, line = values.find((one) => one.name === command.name), options = Object.fromEntries(values.filter((one) => one !== line).map(({ name, value }) => [name, value]));
  const { timeout: given, context, ...others } = options, timeout = timeoutOf(contract, step, given), again = runtimeMethod(contract, method.object, method.method)!, seconds = Math.max(LEAST_TIMEOUT, timeout ?? 0);
  if (typeof line?.value !== 'string' || timeout === null || Object.keys(others).length || context !== undefined && !again.parameters.some((one) => one.name === 'context')) return null;
  // Each output begins with the echo of the command, where a text of the command stands in the first read already. Where a cell is put into the command, the runner takes braces in the command alone.
  if (!commandEchoIsolated(contract, step.object, step.method) && patterns.some((one) => new RegExp(one).test(line.value as string)) || step.input_register !== undefined && patterns.some((one) => /[{}]/.test(one))) return null;
  if (!holds(method.times, TIMES) || !holds(method.pause, PAUSE) || !holds(method.timeout, seconds) || (TIMES - 1) * PAUSE > method.seconds) return null;
  const row: PlanStep = { ...step, method: method.method, args: [line.value, ...new Set(patterns)], keywords: { ...(context === undefined ? {} : { context }), by: step.method, times: TIMES, pause: PAUSE, timeout: seconds }, description: `${step.description ?? ''}${SAID}` };
  // An executor that was certified method by method takes no other.
  const certified = profile.certification?.methods.find((one) => one.object === row.object && one.method === row.method);
  if (profile.certification && (!certified || [again.parameters[0]!.name, again.parameters[1]!.name, ...Object.keys(row.keywords)].some((name) => certified.parameters[name] === undefined) || context !== undefined && certified.contexts[context] === undefined)) return null;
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
