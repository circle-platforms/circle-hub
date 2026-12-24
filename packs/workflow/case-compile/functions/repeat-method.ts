// An executor can have a method that reads again: it sends one command through another method of the same object, once more after a pause, and ends early once every text it was given has stood in an output. It returns the
// outputs one behind the other and judges nothing, so a check behind it that looks for a text holds when one of them has it. Which method this is, the methods it sends through and its bounds are what the contract declares
// (runtime.block_model.repeat_methods and repeat_effect of the entry). Nothing here knows the name of a method or a command.
import { runtimeMethod, sourceDocument, type RuntimeContract } from './runtime-contract.ts';
import { isRecord } from './text.ts';

/** The least and the most that is taken. */
export type Range = readonly [number, number];
/** by: the methods it sends through. seconds: the most that all its pauses take together. */
export interface RepeatMethod { object: string; method: string; by: string[]; times: Range; pause: Range; timeout: Range; seconds: number }

const OPTIONS = ['by', 'times', 'pause', 'timeout'] as const, COMMANDS: readonly unknown[] = ['device_cli', 'host_shell'];
const isRange = (value: unknown): value is Range => Array.isArray(value) && value.length === 2 && value.every((one) => Number.isSafeInteger(one) && one >= 1) && value[0] <= value[1];
const areNames = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every((one) => typeof one === 'string' && one !== '');
const rowsOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const known = new WeakMap<RuntimeContract, RepeatMethod[]>();

/** The parameter of a method that takes the command. */
export function commandParameter(contract: RuntimeContract, object: string, method: string): { name: string; role: string } | null {
  const entry = runtimeMethod(contract, object, method), found = entry?.parameters.find((one) => COMMANDS.includes(entry.authority?.parameters[one.name]?.role));
  return found ? { name: found.name, role: entry!.authority!.parameters[found.name]!.role } : null;
}
/** The methods of a contract that read again. One that is not declared whole is none. */
export function repeatMethods(contract: RuntimeContract): RepeatMethod[] {
  const before = known.get(contract);
  if (before) return before;
  const document = sourceDocument(contract), runtime = isRecord(document?.runtime) ? document.runtime : {}, block = isRecord(runtime.block_model) ? runtime.block_model : {};
  const found = rowsOf(block.repeat_methods).flatMap(({ object: e, method: f, by: listed }): RepeatMethod[] => {
    const object = String(e), method = String(f), entry = runtimeMethod(contract, object, method), effect = rowsOf(document?.entries).find((one) => one.e === e && one.f === f)?.repeat_effect;
    if (!entry?.authority || !isRecord(effect) || !areNames(effect.by) || !areNames(listed) || JSON.stringify([...effect.by].sort()) !== JSON.stringify([...listed].sort())) return [];
    const { times, pause, timeout, seconds } = effect, [command, until] = entry.parameters, own = commandParameter(contract, object, method);
    if (!own || own.name !== command?.name || until?.kind !== 'var_positional' || !OPTIONS.every((name) => entry.parameters.some((one) => one.name === name && one.kind !== 'positional_only'))) return [];
    if (!isRange(times) || !isRange(pause) || !isRange(timeout) || !Number.isSafeInteger(seconds) || !rowsOf(block.output_methods).some((one) => one.object === e && one.method === f && one.output === 'raw_text')) return [];
    // It sends what those methods send, and to the same place.
    const by = effect.by.filter((name) => commandParameter(contract, object, name)?.role === own.role);
    return by.length ? [{ object, method, by, times, pause, timeout, seconds: Number(seconds) }] : [];
  });
  known.set(contract, found);
  return found;
}
/** Whether a call is one of these methods. No plan makes such a call by itself: the program writes it into a row (repeat-read.ts). */
export const isRepeatMethod = (contract: RuntimeContract, call: { object: string; method: string }): boolean => repeatMethods(contract).some((one) => one.object === call.object && one.method === call.method);
