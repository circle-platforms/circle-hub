import './own-folder.ts';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_LIMITS, type SandboxResult } from '../rules/sandbox/sandbox.ts';
import { SandboxError } from '../rules/sandbox/errors.ts';
import { PROOFS, warmFunctions } from './warm-functions.ts';

/** A published pack as the registry extracts it, with these modules. */
function pack(modules: Record<string, string>): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'warm-')), 'c'.repeat(64));
  mkdirSync(join(dir, 'functions'), { recursive: true });
  for (const [name, text] of Object.entries(modules)) writeFileSync(join(dir, 'functions', name), text);
  return dir;
}
const result = (output: unknown): SandboxResult => ({ output, stdout: '', stderr: '', truncated: false, durationMs: 7, osIsolation: true });
/** Calls a function of the pack with the input; `sandbox` is what the sandbox answers, and counts how often it was asked. */
function caller(dir: string, module: string, sandbox: (input: never) => unknown, limits: Partial<typeof DEFAULT_LIMITS> = {}) {
  const warm = warmFunctions(join(mkdtempSync(join(tmpdir(), 'proven-')), 'proven'));
  let asked = 0;
  return { asked: () => asked, call: (input: unknown, more: { batch?: boolean; parts?: string[]; objects?: unknown } = {}) => warm(dir,
    [`functions/${module}`, 'default', String(more.batch ?? false), 'false', 'true', JSON.stringify({ ...DEFAULT_LIMITS, ...limits }), JSON.stringify(input), more.parts && JSON.stringify(more.parts), more.objects === undefined ? undefined : JSON.stringify(more.objects)],
    async () => { asked++; return result(await sandbox(input as never)); }) };
}

test('the sandbox answers the first inputs of a function, and the thread the others once it has said the same', async () => {
  const { call, asked } = caller(pack({ 'double.ts': 'let calls: number = 0; export default (n: number) => ({ twice: n * 2, calls: ++calls > 0 });' }), 'double.ts', (n: number) => ({ twice: n * 2, calls: true }));
  for (let n = 1; n <= PROOFS + 4; n++) assert.deepEqual((await call(n)).output, { twice: n * 2, calls: true });
  assert.equal(asked(), PROOFS);
  const said = await call(50);
  assert.deepEqual({ ...said, durationMs: 0 }, { ...result({ twice: 100, calls: true }), durationMs: 0 });
});

test('one input asked again and again proves a function once', async () => {
  const { call, asked } = caller(pack({ 'same.ts': 'export default (n: number) => n;' }), 'same.ts', (n: number) => n);
  for (let n = 0; n < PROOFS + 2; n++) await call(1);
  assert.equal(asked(), PROOFS + 2);
});

test('a function on whose answer the two differ stays with the sandbox, also when only the thread answers', async () => {
  const dir = pack({ 'reads.ts': 'export default (n: number) => (typeof process.pid === "number" ? n : 0);' });
  const differs = caller(dir, 'reads.ts', () => 0);
  for (let n = 1; n <= PROOFS + 3; n++) assert.equal((await differs.call(n)).output, 0);
  assert.equal(differs.asked(), PROOFS + 3);
  const refused = caller(dir, 'reads.ts', () => { throw new SandboxError('SANDBOX_VIOLATION', { what: 'synthetic' }); });
  for (let n = 1; n <= PROOFS + 3; n++) await assert.rejects(refused.call(n), { code: 'SANDBOX_VIOLATION' });
  assert.equal(refused.asked(), PROOFS + 3);
});

test('an error, output to the console, a missing answer, a late one, one too large and a function that kills its process are left to the sandbox', async () => {
  const dir = pack({ 'odd.ts': `export default async (n: number) => {
    if (n === 100) throw new Error('synthetic');
    if (n === 101) console.log('synthetic');
    if (n === 102) return undefined;
    if (n === 103) await new Promise(() => {});
    if (n === 104) for (;;);
    if (n === 105) return 'x'.repeat(2000);
    if (n === 106) process.kill(process.pid, 'SIGKILL');
    return n;
  };` });
  const { call, asked } = caller(dir, 'odd.ts', (n: number) => (n >= 100 ? 'the sandbox' : n), { timeoutMs: 600, outputBytes: 1024 });
  for (let n = 1; n <= PROOFS; n++) await call(n);
  assert.equal(asked(), PROOFS);
  for (let n = 100; n <= 106; n++) assert.equal((await call(n)).output, 'the sandbox', String(n));
  assert.equal(asked(), PROOFS + 7);
  assert.equal((await call(8)).output, 8);
  assert.equal(asked(), PROOFS + 7);
});

test('a batch, texts its inputs share, shared objects and the packages of the Hub arrive as in the sandbox', async () => {
  const dir = pack({ 'reads.ts': 'import { z } from "zod"; export default (given: { a: number; objects?: { b: number } }) => { const { a } = z.object({ a: z.number() }).parse(given); try { given.objects!.b = 9; } catch { /* there are none, or they are frozen */ } return { a, b: given.objects?.b ?? null, kept: given.objects?.b !== 9 }; };' });
  const row = (a: number, b: number | null) => ({ ok: true, output: { a, b, kept: true }, stdout: '', stderr: '', truncated: false, durationMs: 3 });
  const plain = caller(dir, 'reads.ts', (rows: { a: number }[]) => rows.map(({ a }) => row(a, null)));
  for (let n = 1; n <= PROOFS + 1; n++) assert.deepEqual(((await plain.call([{ a: n }, { a: 7 }], { batch: true })).output as { output: unknown }[]).map((one) => one.output), [{ a: n, b: null, kept: true }, { a: 7, b: null, kept: true }]);
  assert.equal(plain.asked(), PROOFS);
  const shared = caller(dir, 'reads.ts', (rows: [string, number][]) => rows.map(([begin]) => row(Number(begin.slice(5)), 5)));
  for (let n = 1; n <= PROOFS + 1; n++) assert.deepEqual(((await shared.call([[`{"a":${n}`, 0]], { batch: true, parts: ['}'], objects: { b: 5 } })).output as { output: unknown }[]).map((one) => one.output), [{ a: n, b: 5, kept: true }]);
  assert.equal(shared.asked(), PROOFS);
});

test('a pack that is not published is never called in the thread, and what one process has proven another one knows', async () => {
  const loose = join(mkdtempSync(join(tmpdir(), 'warm-')), 'a-pack-of-a-test'), proven = join(mkdtempSync(join(tmpdir(), 'proven-')), 'proven');
  const about = (n: number) => ['functions/a.ts', 'default', 'false', 'false', 'true', JSON.stringify(DEFAULT_LIMITS), String(n), undefined, undefined];
  let asked = 0;
  const run = (n: number) => async () => { asked++; return result(n); };
  for (let n = 1; n <= PROOFS + 2; n++) await warmFunctions(proven)(loose, about(n), run(n));
  assert.equal(asked, PROOFS + 2);
  asked = 0;
  const dir = pack({ 'a.ts': 'export default (n: number) => n;' });
  for (let n = 1; n <= PROOFS + 2; n++) assert.equal((await warmFunctions(proven)(dir, about(n), run(n))).output, n);
  assert.equal(asked, PROOFS);
  assert.equal(readdirSync(proven).length, 1);
});
