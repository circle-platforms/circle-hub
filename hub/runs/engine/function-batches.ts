// One evaluation-scoped batch per pure check function. Every result still passes runCheck independently.
import { createHash } from 'node:crypto';
import { callPackFunction, callPackFunctionBatch, DEFAULT_LIMITS, SandboxError, type PackFunctionTarget, type SandboxOptions, type SandboxLimits, type SandboxResult } from '../../rules/api.ts';
import { CHECK_PARALLELISM } from './deps.ts';

type Call = { target: PackFunctionTarget; input: unknown; limits: Partial<SandboxLimits>; options: SandboxOptions;
  resolve: (result: SandboxResult) => void; reject: (error: unknown) => void };
type Group = { ids: string[]; arrived: Set<string>; calls: Map<string, Call>; started: boolean };

// The most input one child was seen to take for a function in a call in which a larger share had been too much for one child: for
// an hour the shares of that function stay within it. It is what fitted that is kept, not where a share failed, and nothing is
// kept from a call in which one input did not end in time by itself: that input takes every share it is in with it, down to
// itself, and says nothing about the others.
const SHARE_KEPT_MS = 60 * 60_000, SHARES_KEPT = 512;
const shareLimits = new Map<string, { bytes: number; until: number }>();
const functionKey = (target: PackFunctionTarget): string => `${target.packDir}\n${target.module}\n${target.export ?? 'default'}`;
function shareLimit(target: PackFunctionTarget): number {
  const key = functionKey(target), kept = shareLimits.get(key);
  if (kept === undefined) return Infinity;
  if (kept.until > Date.now()) return kept.bytes;
  shareLimits.delete(key); return Infinity;
}
function limitShare(target: PackFunctionTarget, bytes: number): void {
  const key = functionKey(target);
  shareLimits.delete(key); shareLimits.set(key, { bytes: Math.max(1, bytes), until: Date.now() + SHARE_KEPT_MS });
  while (shareLimits.size > SHARES_KEPT) shareLimits.delete(shareLimits.keys().next().value!);
}
export function forgetSlowFunctions(): void { shareLimits.clear(); }

// What a pure function answered, kept by what went in: the pack, the function, the objects its child shares and the input. An input
// that comes again (a later hand-in of the same run, the recheck before a dispatch) is answered from here and starts no child. Kept
// as the text of the answer: its size is then what is counted, and every reader gets a value of its own.
const RESULTS_KEPT_BYTES = 256 * 1024 * 1024;
const results = new Map<string, string>(); let resultBytes = 0;
const textBytes = (key: string, text: string): number => 2 * (key.length + text.length);
export function forgetFunctionResults(): void { results.clear(); resultBytes = 0; }
function resultKey(pack: string, target: PackFunctionTarget, objects: Record<string, unknown> | undefined, inputText: string): string {
  return createHash('sha256').update(JSON.stringify([pack, target.module, target.export ?? 'default', objects === undefined ? null : Object.keys(objects).sort()])).update('\n').update(inputText).digest('hex');
}
function keptResult(key: string): SandboxResult | undefined {
  const text = results.get(key);
  if (text === undefined) return undefined;
  results.delete(key); results.set(key, text);
  return JSON.parse(text) as SandboxResult;
}
/** Keeping is never what a call fails on: an answer that cannot be kept is given all the same. */
function keepResult(key: string, result: SandboxResult): void {
  let text: string | undefined;
  try { text = JSON.stringify(result); } catch { return; }
  if (text === undefined || textBytes(key, text) > RESULTS_KEPT_BYTES / 8) return;
  const before = results.get(key);
  if (before !== undefined) { resultBytes -= textBytes(key, before); results.delete(key); }
  results.set(key, text); resultBytes += textBytes(key, text);
  while (resultBytes > RESULTS_KEPT_BYTES) { const oldest = results.keys().next().value!; resultBytes -= textBytes(oldest, results.get(oldest)!); results.delete(oldest); }
}

/**
 * How much input one child is given: small inputs all go to one child, as many as there are, and large ones are shared out. The
 * time a function takes and the size of what it answers grow with what it is given, and both have a limit for one child.
 */
const SHARE_INPUT_BYTES = 2 * 1024 * 1024;
export type OverInputsResult = { ok: true; result: SandboxResult } | { ok: false; error: unknown };
export interface OverInputs {
  target: PackFunctionTarget;
  inputs: readonly unknown[];
  limits?: Partial<SandboxLimits>;
  /** The options of a child that runs `count` inputs, the objects it shares among them. */
  shared: (count: number) => SandboxOptions;
  /** The options of a child that runs one input alone. */
  alone: (index: number) => SandboxOptions;
  /** The digest of the pack the function is of. Without it nothing is kept from one call to the next. */
  pack?: string;
  /** True once the evaluation these inputs are of was given up: no further child is started for it. */
  stopped?: () => boolean;
  /** Told of a share that one child did not get through, before it is run again in smaller shares or one input a child. */
  onShareFailure?: (error: unknown, inputs: number) => void;
}
const stopping = (error: unknown): boolean => error instanceof SandboxError && error.code === 'SANDBOX_UNAVAILABLE' && error.detail.reason === 'stopping';
const timedOut = (error: unknown): boolean => error instanceof SandboxError && error.code === 'SANDBOX_TIMEOUT';
const tooMuchForOneChild = (error: unknown): boolean => timedOut(error)
  || (error instanceof SandboxError && error.code === 'SANDBOX_OUTPUT_TOO_LARGE' && error.detail.scope === 'batch');
const GIVEN_UP = new Error('the evaluation these inputs were of was given up');

/** The serialized size of every input and the key its answer is kept by; the serialized texts themselves are not held on to. */
function measure(call: OverInputs, objects: Record<string, unknown> | undefined): { bytes: number[]; keys: Array<string | null> } {
  const bytes: number[] = [], keys: Array<string | null> = [];
  for (const input of call.inputs) {
    const text = JSON.stringify(input);
    bytes.push(text === undefined ? 0 : Buffer.byteLength(text));
    keys.push(call.pack === undefined || text === undefined ? null : resultKey(call.pack, call.target, objects, text));
  }
  return { bytes, keys };
}
/** At most `limit` of the works given to it run at a time. */
function gate(limit: number): <T>(work: () => Promise<T>) => Promise<T> {
  let running = 0; const waiting: Array<() => void> = [];
  return async work => {
    if (running >= limit) await new Promise<void>(resolve => { waiting.push(resolve); });
    running++;
    try { return await work(); } finally { running--; waiting.shift()?.(); }
  };
}

/**
 * One pure pack function over many inputs: a few children, each with a share of the inputs, several at a time, instead of one child
 * for all of them or one child each. A share that is too much for one child runs again in smaller shares, down to one input, which
 * then answers for itself: in halves when what it answered was too large, which a child reports at once, and in as many parts as
 * run at a time when it did not end in time, which costs the whole time limit to find out. Only a Hub that is stopping makes this throw.
 */
export async function callOverInputs(call: OverInputs): Promise<OverInputsResult[]> {
  const { target, inputs } = call, limits = call.limits ?? {};
  const out = new Array<OverInputsResult | undefined>(inputs.length);
  const objects = call.shared(inputs.length).objects;
  const { bytes, keys } = measure(call, objects);
  const todo: number[] = [];
  for (let index = 0; index < inputs.length; index++) {
    const kept = keys[index] === null ? undefined : keptResult(keys[index]!);
    if (kept !== undefined) out[index] = { ok: true, result: kept }; else todo.push(index);
  }
  const settle = (index: number, result: OverInputsResult): void => {
    out[index] = result;
    if (result.ok && keys[index] !== null) keepResult(keys[index]!, result.result);
  };
  const stopped = (): boolean => call.stopped?.() === true;
  const limited = gate(CHECK_PARALLELISM);
  let tooLarge = false, tooSlow = false, stuck = false, fitted = 0;
  const one = (index: number): Promise<void> => limited(async () => {
    if (stopped()) { out[index] = { ok: false, error: GIVEN_UP }; return; }
    try { settle(index, { ok: true, result: await callPackFunction(target, inputs[index], limits, call.alone(index)) }); }
    catch (error) { if (stopping(error)) throw error; if (timedOut(error)) stuck = true; settle(index, { ok: false, error }); }
  });
  const sizeOf = (share: readonly number[]): number => 2 + share.reduce((sum, index) => sum + bytes[index], 0) + Math.max(0, share.length - 1);
  const run = async (share: number[]): Promise<void> => {
    if (share.length === 1) return one(share[0]);
    let failure: unknown;
    try {
      await limited(async () => {
        if (stopped()) { for (const index of share) out[index] = { ok: false, error: GIVEN_UP }; return; }
        const answered = await callPackFunctionBatch(target, share.map(index => inputs[index]), limits, { ...call.shared(share.length), retryWallTimeout: false });
        for (const [n, value] of answered.entries()) settle(share[n], value.ok ? { ok: true, result: value.result } : { ok: false, error: value.error });
        fitted = Math.max(fitted, sizeOf(share));
      });
      return;
    } catch (error) { failure = error; }
    if (stopping(failure)) throw failure;
    try { call.onShareFailure?.(failure, share.length); } catch { /* Telling must not change what is run. */ }
    if (!tooMuchForOneChild(failure)) { await Promise.all(share.map(one)); return; }
    if (timedOut(failure)) tooSlow = true; else tooLarge = true;
    const size = Math.ceil(share.length / Math.min(share.length, timedOut(failure) ? CHECK_PARALLELISM : 2));
    const parts: number[][] = [];
    for (let at = 0; at < share.length; at += size) parts.push(share.slice(at, at + size));
    await Promise.all(parts.map(run));
  };
  const overhead = objects === undefined ? 0 : Buffer.byteLength(JSON.stringify(objects));
  const room = Math.max(1, Math.min(SHARE_INPUT_BYTES, shareLimit(target), (limits.inputBytes ?? DEFAULT_LIMITS.inputBytes) - overhead));
  await Promise.all(splitShares(todo, index => bytes[index], room).map(run));
  if (tooLarge || (tooSlow && !stuck)) limitShare(target, fitted);
  return out as OverInputsResult[];
}
function splitShares(indexes: readonly number[], bytesOf: (index: number) => number, room: number): number[][] {
  const shares: number[][] = []; let share: number[] = []; let bytes = 2;
  for (const index of indexes) {
    const itemBytes = bytesOf(index);
    if (share.length && bytes + 1 + itemBytes > room) { shares.push(share); share = []; bytes = 2; }
    share.push(index); bytes += (share.length > 1 ? 1 : 0) + itemBytes;
  }
  if (share.length) shares.push(share);
  return shares;
}

export function createFunctionBatches(optionsFor: (check: string, target: PackFunctionTarget, count: number) => SandboxOptions, onCancel?: (error: unknown) => void, pack?: string) {
  const groups = new Map<string, Group>(); let cancelled = false; let cancellation: unknown;
  const cancel = (error: unknown): void => {
    cancelled = true; cancellation = error;
    try { onCancel?.(error); } catch { /* Cancellation must still release all waiters. */ }
    for (const group of groups.values()) for (const call of group.calls.values()) call.reject(error);
  };
  const launch = (check: string, group: Group): void => {
    if (cancelled || group.started || group.arrived.size < group.ids.length) return;
    group.started = true;
    const calls = group.ids.flatMap(id => { const call = group.calls.get(id); return call ? [call] : []; });
    if (!calls.length) return;
    void (async () => {
      const answered = await callOverInputs({ target: calls[0].target, inputs: calls.map(call => call.input), limits: calls[0].limits,
        shared: count => optionsFor(check, calls[0].target, count), alone: index => calls[index].options, stopped: () => cancelled, ...(pack === undefined ? {} : { pack }) });
      for (const [index, value] of answered.entries()) value.ok ? calls[index].resolve(value.result) : calls[index].reject(value.error);
    })().catch(cancel);
  };
  return {
    define(check: string, ids: string[]) { groups.set(check, { ids, arrived: new Set(), calls: new Map(), started: false }); },
    runner(check: string, item: string): typeof callPackFunction {
      return async (target, input, limits = {}, options = {}) => {
        if (cancelled) throw cancellation;
        const group = groups.get(check);
        if (!group) return callPackFunction(target, input, limits, options);
        return new Promise<SandboxResult>((resolve, reject) => {
          group.calls.set(item, { target, input, limits, options, resolve, reject }); group.arrived.add(item); launch(check, group);
        });
      };
    },
    finish(check: string, item: string) { const group = groups.get(check); if (group) { group.arrived.add(item); launch(check, group); } },
    cancel,
  };
}
