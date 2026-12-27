import './own-folder.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { SandboxResult } from '../rules/sandbox/sandbox.ts';
import { dropUnusedResults, keptSandboxResults } from './sandbox-results.ts';

const PACK = '/packs/' + 'a'.repeat(64);
const result = (output: unknown): SandboxResult => ({ output, stdout: '', stderr: '', truncated: false, durationMs: 1, osIsolation: true });
/** What executePack says of a call: module, export, batch, partial, isolation, limits, input, parts, objects. */
const about = (input: unknown, more: { module?: string; batch?: boolean; partial?: boolean; limits?: string } = {}): (string | undefined)[] => [more.module ?? 'functions/a.ts', 'default', String(more.batch ?? false), String(more.partial ?? false), 'true', more.limits ?? '{}', JSON.stringify(input), undefined, undefined];
const counted = (answer: (n: number) => unknown, wait = 0) => { let n = 0; return { times: () => n, run: async (): Promise<SandboxResult> => { n++; await new Promise((done) => setTimeout(done, wait)); return result(answer(n)); } }; };
const folder = (): string => join(mkdtempSync(join(tmpdir(), 'results-')), 'calls');

test('a function of a published pack runs once for an input, for all test processes, and again for another input, function, limit or pack', async () => {
  const at = folder(), { times, run } = counted((n) => ({ n }), 50), keep = keptSandboxResults(at);
  assert.deepEqual((await Promise.all([keep(PACK, about(1), run), keep(PACK, about(1), run)])).map((one) => one.output), [{ n: 1 }, { n: 1 }]);
  assert.deepEqual(await keptSandboxResults(at)(PACK, about(1), run), result({ n: 1 }));
  assert.equal(times(), 1);
  await keep(PACK, about(2), run);
  await keep(PACK, about(1, { module: 'functions/b.ts' }), run);
  await keep(PACK, about(1, { limits: '{"timeoutMs":5}' }), run);
  await keep('/packs/' + 'b'.repeat(64), about(1), run);
  assert.equal(times(), 5);
});

test('a long result takes little of the disk and comes back as it was', async () => {
  const at = folder(), rows = Array.from({ length: 5_000 }, (_, id) => ({ id, verdict: 'pass', text: '合成的结论' })), { times, run } = counted(() => rows);
  await keptSandboxResults(at)(PACK, about(1), run);
  assert.deepEqual((await keptSandboxResults(at)(PACK, about(1), run)).output, rows);
  assert.equal(times(), 1);
  const [file] = readdirSync(at).flatMap((group) => readdirSync(join(at, group)).map((name) => join(at, group, name)));
  assert.ok(statSync(file!).size * 5 < Buffer.byteLength(JSON.stringify(rows)), `${statSync(file!).size} bytes`);
});

test('two callers of one result do not share it', async () => {
  const at = folder(), { run } = counted(() => ({ list: [1] }), 50), keep = keptSandboxResults(at);
  const [one, two] = await Promise.all([keep(PACK, about(1), run), keep(PACK, about(1), run)]);
  (one!.output as { list: number[] }).list.push(2);
  assert.deepEqual(two!.output, { list: [1] });
  assert.deepEqual((await keep(PACK, about(1), run)).output, { list: [1] });
});

test('what is not published, ended in an error or answered only some of its inputs runs every time', async () => {
  const at = folder(), keep = keptSandboxResults(at);
  const loose = counted(() => 1);
  await keep('/tmp/a-pack-of-a-test', about(1), loose.run); await keep('/tmp/a-pack-of-a-test', about(1), loose.run);
  assert.equal(loose.times(), 2);
  let failures = 0;
  const failing = async (): Promise<SandboxResult> => { failures++; throw new Error('synthetic'); };
  await assert.rejects(keep(PACK, about(1), failing)); await assert.rejects(keep(PACK, about(1), failing));
  assert.equal(failures, 2);
  const some = counted((n) => (n === 1 ? ['first'] : ['first', 'second']));
  assert.deepEqual((await keep(PACK, about([1, 2], { batch: true, partial: true }), some.run)).output, ['first']);
  assert.deepEqual((await keep(PACK, about([1, 2], { batch: true, partial: true }), some.run)).output, ['first', 'second']);
  await keep(PACK, about([1, 2], { batch: true, partial: true }), some.run);
  assert.equal(some.times(), 2);
});

test('results nobody has asked for lately go, the others stay', async () => {
  const at = folder(), keep = keptSandboxResults(at), { run } = counted((n) => n);
  await keep(PACK, about(1), run); await keep(PACK, about(2), run);
  const files = readdirSync(at).flatMap((group) => readdirSync(join(at, group)).map((name) => join(at, group, name)));
  assert.equal(files.length, 2);
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  utimesSync(files[0]!, old, old);
  assert.equal(dropUnusedResults(at), 1);
  assert.equal(dropUnusedResults(at), 0);
  assert.equal(dropUnusedResults(join(at, 'missing')), 0);
});
