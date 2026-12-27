import './own-folder.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { runPublishCheck } from '../runs/api.ts';
import { codeDigest, keptPublishCheck } from './pack-reports.ts';

type Input = Parameters<typeof runPublishCheck>[0];
type Report = Awaited<ReturnType<typeof runPublishCheck>>;
const input = (digest: string, samples = 1): Input => ({ pack: { directory: { digest, manifest: { id: 'synthetic' } }, samples: Array(samples).fill({}) }, packDir: null }) as unknown as Input;
const report = (failures = 0): Report => ({ samples: { total: 1, passed: 1 - failures, failed: failures }, failures: Array(failures).fill({ check: 'c' }), checks: [], unsampled: [], warnings: [] }) as unknown as Report;
const folder = (): string => join(mkdtempSync(join(tmpdir(), 'reports-')), 'kept');
/** A check that counts how often it runs. */
const counted = (answers: Report[], wait = 0) => { const runs = { n: 0 }; return { runs, check: (async () => { runs.n++; await new Promise((done) => setTimeout(done, wait)); return answers[Math.min(runs.n, answers.length) - 1]!; }) as typeof runPublishCheck }; };

test('the samples of a pack run once, also for another process and for two at once, and again when the pack has changed', async () => {
  const at = folder(), { runs, check } = counted([report()], 200);
  assert.deepEqual(await Promise.all([keptPublishCheck(at, check)(input('a')), keptPublishCheck(at, check)(input('a'))]), [report(), report()]);
  assert.equal(runs.n, 1);
  assert.deepEqual(await keptPublishCheck(at, check)(input('a')), report());
  assert.equal(runs.n, 1);
  await keptPublishCheck(at, check)(input('b'));
  assert.equal(runs.n, 2);
  assert.equal(readdirSync(at).filter((name) => name.endsWith('.running')).length, 0);
});

test('a report with a failure is not kept, and a pack without samples is not looked up', async () => {
  const at = folder(), { runs, check } = counted([report(1), report()]);
  assert.equal((await keptPublishCheck(at, check)(input('a'))).failures.length, 1);
  assert.equal((await keptPublishCheck(at, check)(input('a'))).failures.length, 0);
  assert.equal(runs.n, 2);
  await keptPublishCheck(at, check)(input('none', 0));
  await keptPublishCheck(at, check)(input('none', 0));
  assert.equal(runs.n, 4);
});

test('a process that was killed while it ran the samples holds up nobody', async () => {
  const at = folder(), { runs, check } = counted([report()]);
  await keptPublishCheck(at, check)(input('a'));
  const [file] = readdirSync(at), other = join(at, file!.replace('.json', '-of-another.json'));
  writeFileSync(`${other}.running`, '1');
  // The mark of the same pack in a new folder, two minutes old.
  const again = folder(), first = keptPublishCheck(again, check);
  await first(input('a'));
  const mark = join(again, `${readdirSync(again)[0]!}.running`);
  writeFileSync(join(again, readdirSync(again)[0]!), '{ cut off');
  writeFileSync(mark, '1'); utimesSync(mark, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000));
  assert.deepEqual(await first(input('a')), report());
  assert.equal(runs.n, 3);
});

test('the digest of the code follows what the code imports', () => {
  const at = mkdtempSync(join(tmpdir(), 'code-')), entry = join(at, 'entry.ts'), inner = join(at, 'inner.ts');
  writeFileSync(entry, "import { one } from './inner.ts'; // as in import './none.ts'\n");
  writeFileSync(inner, 'export const one = 1;\n');
  const before = codeDigest(entry);
  assert.equal(codeDigest(entry), before);
  writeFileSync(inner, 'export const one = 2;\n');
  assert.notEqual(codeDigest(entry), before);
  assert.throws(() => codeDigest(join(at, 'missing.ts')));
});
