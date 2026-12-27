// One evaluation-scoped batch per pure check function. Every result still passes runCheck independently.
import { createHash } from 'node:crypto';
import { callPackFunction, callPackFunctionBatch, DEFAULT_LIMITS, inputText, SandboxError, type PackFunctionTarget, type SandboxOptions, type SandboxLimits, type SandboxResult } from '../../rules/api.ts';
import { CHECK_PARALLELISM } from './deps.ts';

type Call = { target: PackFunctionTarget; input: unknown; limits: Partial<SandboxLimits>; options: SandboxOptions;
  resolve: (result: SandboxResult) => void; reject: (error: unknown) => void };
type Group = { ids: string[]; arrived: Set<string>; calls: Map<string, Call>; started: boolean };

// The most that the inputs after its first were seen to add to a share one child got through, in a call in which a larger share had
// been too much for one child: for an hour the shares of that function stay within it. It is what fitted that is kept, not where a
// share failed, and nothing is kept from a call in which one input did not end in time by itself: that input takes every share it
// is in with it, down to itself, and says nothing about the others.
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
function resultKey(pack: string, target: PackFunctionTarget, objects: Record<string, unknown> | undefined, input: string): string {
  return createHash('sha256').update(JSON.stringify([pack, target.module, target.export ?? 'default', objects === undefined ? null : Object.keys(objects).sort()])).update('\n').update(input).digest('hex');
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
 * How much the inputs after its first may add to a share: small inputs all go to one child, as many as there are, and large ones are
 * shared out. The time a function takes and the size of what it answers grow with what it is given, and both have a limit for one
 * child. What an input holds alike with one before it in the share adds nothing: it is handed over once (batch-input.ts). Until
 * 2026-12-23 it counted for every input, and the 24 cases of one workbook, each with the whole workbook, went out one or two a child.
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
  /** A digest that says what an input holds, for the caller that has one: the answer is kept by it. Default: that of its text. */
  identity?: (index: number) => string;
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

/** What an input is made of: the bytes that are its own, and by their digests its large members, which other inputs may hold too. */
interface Measured { own: number; apart: string[]; key: string | null }
/** The serialized size of every input and the key its answer is kept by; the serialized texts themselves are not held on to. */
function measure(call: OverInputs, objects: Record<string, unknown> | undefined): { measured: Measured[]; bytesOf: ReadonlyMap<string, number> } {
  const known = new WeakMap<object, string>(), digests = new Map<string, string>(), bytesOf = new Map<string, number>();
  const digestOf = (text: string): string => {
    let digest = digests.get(text);
    if (digest === undefined) {
      digest = createHash('sha256').update(text).digest('hex');
      digests.set(text, digest); bytesOf.set(digest, Buffer.byteLength(text));
    }
    return digest;
  };
  const measured = call.inputs.map((input, index): Measured => {
    const text = inputText(input, known);
    if (text === undefined) return { own: 0, apart: [], key: null };
    const apart = text.apart.map(digestOf);
    return { own: text.own.reduce((sum, piece) => sum + Buffer.byteLength(piece), 0), apart,
      key: call.pack === undefined ? null : resultKey(call.pack, call.target, objects, call.identity?.(index) ?? JSON.stringify([text.own, apart])) };
  });
  return { measured, bytesOf };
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
 * for all of them or one child each. A child that nears its limits gives back what it has answered (SandboxOptions.partial), and the
 * others of its share go out in shares of as many as it got through, but in no more shares than run at a time. A share that is too
 * much for one child all the same runs again in smaller shares, down to one input, which then answers for itself: in halves when what
 * it answered was too large, which a child reports at once, and in as many parts as run at a time when it did not end in time, which
 * costs the whole time limit to find out. Only a Hub that is stopping makes this throw.
 */
export async function callOverInputs(call: OverInputs): Promise<OverInputsResult[]> {
  const { target, inputs } = call, limits = call.limits ?? {};
  const out = new Array<OverInputsResult | undefined>(inputs.length);
  const objects = call.shared(inputs.length).objects;
  const { measured, bytesOf } = measure(call, objects);
  const todo: number[] = [];
  for (const [index, { key }] of measured.entries()) {
    const kept = key === null ? undefined : keptResult(key);
    if (kept !== undefined) out[index] = { ok: true, result: kept }; else todo.push(index);
  }
  const settle = (index: number, result: OverInputsResult): void => {
    out[index] = result;
    const { key } = measured[index];
    if (result.ok && key !== null) keepResult(key, result.result);
  };
  const stopped = (): boolean => call.stopped?.() === true;
  const limited = gate(CHECK_PARALLELISM);
  let tooLarge = false, tooSlow = false, stuck = false, fitted = 0;
  const one = (index: number): Promise<void> => limited(async () => {
    if (stopped()) { out[index] = { ok: false, error: GIVEN_UP }; return; }
    try { settle(index, { ok: true, result: await callPackFunction(target, inputs[index], limits, call.alone(index)) }); }
    catch (error) { if (stopping(error)) throw error; if (timedOut(error)) stuck = true; settle(index, { ok: false, error }); }
  });
  const overhead = objects === undefined ? 0 : Buffer.byteLength(JSON.stringify(objects));
  const most = (limits.inputBytes ?? DEFAULT_LIMITS.inputBytes) - overhead;
  /** The inputs in shares of `count` at most, a share taking what the inputs after its first add to it within `room`. */
  const sharesOf = (indexes: readonly number[], room: number, count = Infinity): { inputs: number[]; added: number }[] => {
    const shares: { inputs: number[]; added: number }[] = []; let held = new Set<string>(), total = 0;
    for (const index of indexes) {
      const { own, apart } = measured[index], share = shares.at(-1);
      const adds = (): number => apart.reduce((sum, digest) => (held.has(digest) ? sum : sum + bytesOf.get(digest)!), own + 1);
      const more = adds();
      // The text of a large member travels as a string: with its quotes escaped it is at most twice as long.
      if (share !== undefined && share.inputs.length < count && share.added + more <= room && total + more <= most / 2) { share.inputs.push(index); share.added += more; total += more; }
      else { held = new Set(); total = adds(); shares.push({ inputs: [index], added: 0 }); }
      for (const digest of apart) held.add(digest);
    }
    return shares;
  };
  const run = async (share: number[]): Promise<void> => {
    if (share.length === 1) return one(share[0]);
    let failure: unknown, done = 0;
    try {
      await limited(async () => {
        if (stopped()) { for (const index of share) out[index] = { ok: false, error: GIVEN_UP }; done = share.length; return; }
        const answered = await callPackFunctionBatch(target, share.map(index => inputs[index]), limits, { ...call.shared(share.length), retryWallTimeout: false, partial: true });
        for (const [n, value] of answered.entries()) settle(share[n], value.ok ? { ok: true, result: value.result } : { ok: false, error: value.error });
        done = answered.length;
        fitted = Math.max(fitted, sharesOf(share.slice(0, done), Infinity)[0].added);
      });
    } catch (error) { failure = error; }
    let size = Math.max(done, Math.ceil((share.length - done) / CHECK_PARALLELISM));
    if (failure !== undefined) {
      if (stopping(failure)) throw failure;
      try { call.onShareFailure?.(failure, share.length); } catch { /* Telling must not change what is run. */ }
      if (!tooMuchForOneChild(failure)) { await Promise.all(share.map(one)); return; }
      if (timedOut(failure)) tooSlow = true; else tooLarge = true;
      size = Math.ceil(share.length / Math.min(share.length, timedOut(failure) ? CHECK_PARALLELISM : 2));
    }
    await Promise.all(sharesOf(share.slice(done), Infinity, size).map(part => run(part.inputs)));
  };
  await Promise.all(sharesOf(todo, Math.max(1, Math.min(SHARE_INPUT_BYTES, shareLimit(target)))).map(share => run(share.inputs)));
  if (tooLarge || (tooSlow && !stuck)) limitShare(target, fitted);
  return out as OverInputsResult[];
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
