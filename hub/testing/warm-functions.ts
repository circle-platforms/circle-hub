// Pack functions of a test process run in one thread that stays, and not each call in a sandbox process of its own (0.1 to 0.3 seconds). A scenario that compiles two cases calls them some 60 times, and one test
// file of tests/acceptance made 675 such processes, more than half of its time; their inputs carry identifiers the Hub has just made up, so that no result can be kept (sandbox-results.ts keeps the others).
// The sandbox stays the judge. The first inputs of every function, of every version of its code, go through both, and only a function that answered them alike is called here from then on; what the thread does not
// answer with a plain JSON value (an error, output to the console, no answer in half the time, more than half the size) goes to the sandbox as well. So every refusal and every limit a test sees is the
// sandbox's own. HUB_TEST_REAL_SANDBOX=1 runs every call there.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { SandboxError } from '../rules/sandbox/errors.ts';
import { declaredDependencies } from '../rules/sandbox/isolation.ts';
import type { KeepCalls, SandboxLimits, SandboxResult } from '../rules/sandbox/sandbox.ts';
import { codeDigest, KEPT } from './pack-reports.ts';
import { identityOf } from './sandbox-results.ts';

export interface WarmCall { id: number; entry: string; exportName: string; batch: boolean; input: string; parts?: string; objects?: string }
export type WarmAnswer = { output: string } | { unsure: true };
/** So many different inputs of a function are answered by both before the thread answers alone. */
export const PROOFS = 3;

let thread: Worker | undefined;
let calls = 0;
const waiting = new Map<number, (said: WarmAnswer) => void>();
function stop(): void {
  const ending = thread;
  thread = undefined;
  for (const done of waiting.values()) done({ unsure: true });
  waiting.clear();
  void ending?.terminate();
}

function ask(call: Omit<WarmCall, 'id'>, limitMs: number): Promise<WarmAnswer> {
  if (thread === undefined) {
    const made = new Worker(new URL('./warm-functions.worker.ts', import.meta.url), { workerData: { dependencies: declaredDependencies().roots.map(({ name, base }) => ({ name, base })) }, stdout: true, stderr: true });
    made.on('message', ({ id, ...said }: WarmAnswer & { id: number }) => { waiting.get(id)?.(said); waiting.delete(id); });
    for (const event of ['error', 'exit'] as const) made.on(event, () => { if (thread === made) stop(); });
    // A thread that is waiting for work does not keep the test process from ending.
    made.unref();
    thread = made;
  }
  return new Promise((done) => {
    const id = ++calls, late = setTimeout(stop, limitMs);
    waiting.set(id, (said) => { clearTimeout(late); done(said); });
    thread!.postMessage({ id, ...call } satisfies WarmCall);
  });
}

/** What both have to agree on: everything a caller reads but the times. */
const comparable = (result: SandboxResult, batch: boolean): unknown => ({ ...result, durationMs: 0, output: batch && Array.isArray(result.output) ? result.output.map((row: Record<string, unknown>) => ({ ...row, durationMs: 0 })) : result.output });

/** Answers the calls of functions that look at their input alone; `folder` holds which inputs of which function both have answered alike. */
export function warmFunctions(folder: string = join(KEPT, 'proven')): KeepCalls {
  const proven = new Map<string, Set<string>>(), judge = new Set<string>();
  let code: string | undefined;
  return async (packDir, about, run) => {
    const pack = identityOf(packDir, about[0]!);
    if (pack === undefined) return run();
    const [module, exportName, batchSaid, , os, limits, input, parts, objects] = about, batch = batchSaid === 'true', lim = JSON.parse(limits!) as SandboxLimits;
    code ??= codeDigest(fileURLToPath(new URL('../rules/sandbox/bootstrap.ts', import.meta.url))) + codeDigest(fileURLToPath(new URL('./warm-functions.worker.ts', import.meta.url)));
    const name = createHash('sha256').update([pack, code, process.version, module, exportName, batchSaid, objects === undefined].join('\n')).digest('hex');
    if (judge.has(name)) return run();
    if (!proven.has(name)) { let known: string[] = []; try { known = readdirSync(join(folder, name)); for (const proof of known) utimesSync(join(folder, name, proof), new Date(), new Date()); } catch { /* none yet */ } proven.set(name, new Set(known)); }
    const started = performance.now();
    const quick = async (): Promise<SandboxResult | undefined> => {
      const said = await ask({ entry: join(packDir, module!), exportName: exportName!, batch, input: input!, ...(parts === undefined ? {} : { parts }), ...(objects === undefined ? {} : { objects }) }, lim.timeoutMs / 2);
      if ('unsure' in said || Buffer.byteLength(said.output) > lim.outputBytes / 2) return undefined;
      return { output: JSON.parse(said.output) as unknown, stdout: '', stderr: '', truncated: false, durationMs: Math.round(performance.now() - started), osIsolation: os === 'true' };
    };
    // A function that ran out of its time once is not asked here again: the thread would only wait for half the limit before the sandbox waits for all of it.
    const outOfTime = (error: unknown): boolean => error instanceof SandboxError && error.code === 'SANDBOX_TIMEOUT';
    const known = proven.get(name)!;
    if (known.size >= PROOFS) return (await quick()) ?? run().catch((error: unknown) => { if (outOfTime(error)) judge.add(name); throw error; });
    let real: SandboxResult;
    try { real = await run(); } catch (error) { if (outOfTime(error) || (await quick())) judge.add(name); throw error; }
    const mine = await quick();
    if (mine === undefined) return real;
    if (!isDeepStrictEqual(comparable(mine, batch), comparable(real, batch))) { judge.add(name); return real; }
    const proof = createHash('sha256').update(input!).update(parts ?? '').update(objects ?? '').digest('hex').slice(0, 16);
    known.add(proof);
    try { mkdirSync(join(folder, name), { recursive: true, mode: 0o700 }); writeFileSync(join(folder, name, proof), ''); } catch { /* this process knows it */ }
    return real;
  };
}
