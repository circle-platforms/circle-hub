// The thread of warm-functions.ts. It answers one call after another and says "unsure" of every call that did not simply return a JSON value: the caller then asks the real sandbox, whose word counts.
import { Console } from 'node:console';
import { isBuiltin, registerHooks } from 'node:module';
import { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import type { WarmAnswer, WarmCall } from './warm-functions.ts';

const bases = new Map((workerData as { dependencies: { name: string; base: string }[] }).dependencies.map((one) => [one.name, one.base] as const));
registerHooks({
  // As the bootstrap of the sandbox does: a package that a pack may import is the Hub's own copy.
  resolve(specifier, context, next) {
    const base = isBuiltin(specifier) || (context.parentURL ?? '').includes('/node_modules/') ? undefined : bases.get(specifier.split('/')[0]!);
    return next(specifier, base === undefined ? context : { ...context, parentURL: base });
  },
});

// A function that kills its own process ends its sandbox and nothing else; here that process is the one of the tests.
process.kill = () => { throw new Error('a function of a pack kills its process'); };

let wrote = false;
const sink = new Writable({ write(_chunk, _encoding, done) { wrote = true; done(); } });
for (const stream of ['stdout', 'stderr'] as const) Object.defineProperty(process, stream, { get: () => sink });
globalThis.console = new Console({ stdout: sink, stderr: sink });

const frozen = (value: unknown): unknown => {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const one of Object.values(value)) frozen(one);
  return Object.freeze(value);
};

async function answer(call: WarmCall): Promise<WarmAnswer> {
  const fn = ((await import(pathToFileURL(call.entry).href)) as Record<string, unknown>)[call.exportName];
  if (typeof fn !== 'function') return { unsure: true };
  const objects = call.objects === undefined ? undefined : frozen(JSON.parse(call.objects));
  const invoke = async (input: unknown): Promise<string | undefined> =>
    JSON.stringify(await (fn as (given: unknown) => unknown)(objects !== undefined && input !== null && typeof input === 'object' && !Array.isArray(input) ? { ...input, objects } : input));
  if (!call.batch) { const output = await invoke(JSON.parse(call.input)); return output === undefined ? { unsure: true } : { output }; }
  const parts = call.parts === undefined ? undefined : (JSON.parse(call.parts) as string[]), rows: string[] = [];
  for (const one of JSON.parse(call.input) as unknown[]) {
    const started = performance.now();
    const output = await invoke(parts === undefined ? one : JSON.parse((one as (string | number)[]).map((piece) => (typeof piece === 'number' ? parts[piece]! : piece)).join('')));
    if (output === undefined) return { unsure: true };
    rows.push(`{"ok":true,"output":${output},"stdout":"","stderr":"","truncated":false,"durationMs":${performance.now() - started}}`);
  }
  return { output: `[${rows.join(',')}]` };
}

let last: Promise<void> = Promise.resolve();
parentPort!.on('message', (call: WarmCall) => {
  last = last.then(async () => {
    wrote = false;
    let said: WarmAnswer;
    try { said = await answer(call); } catch { said = { unsure: true }; }
    parentPort!.postMessage({ id: call.id, ...(wrote ? { unsure: true } : said) });
  });
});
