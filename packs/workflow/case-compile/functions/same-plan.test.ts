import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { passesOfFailedPlans, workOf } from './same-plan.ts';

const PLAN = (line: string, judged?: string) => ({ item: 'doc:1', slots: { plan: [{ data: { steps: [{ object: 'o', method: 'm', args: [line], keywords: {} }], ...(judged ? { fidelity: { judged } } : {}) } }] } });
/** The rounds of a compile, each with the plan the case ran with and how it ended. */
async function compile(rounds: Array<{ line: string; verdict?: string; judged?: string; cut?: true }>) {
  const root = await mkdtemp(join(tmpdir(), 'same-plan-')), dir = (n: number) => join(root, n === 0 ? '.' : `rework-${n}`);
  const put = async (file: string, value: unknown) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(value)); };
  for (const [n, { line, verdict, judged, cut }] of rounds.entries()) {
    await put(join(dir(n), 'plans-1', '01.json'), PLAN(line, judged));
    if (verdict !== undefined) await put(join(dir(n), 'returns-1', 'index.json'), { schema: 'device-returns@1', format: 3, run: 'run_m', jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: [{ item: 'a', verdict, log: 'a.txt', sessions: {}, ...(cut ? { not_executed: { reason: 'r' } } : {}) }] }] });
  }
  const history = rounds.map((_, n) => ({ run: 'run_p', dir: join(dir(n), 'plan-run') }));
  return { root, dir, ask: passesOfFailedPlans({ plan_dir: history.at(-1)!.dir, plan_history: history.slice(0, -1) }) };
}
const CASE = { autoid: 'a', plan: { item: 'doc:1', index: '01' } };

test('a plan that failed and passed as it is, in either order, is found with the log of the run it passed in', async (t) => {
  const { root, dir, ask } = await compile([{ line: 'x', verdict: 'pass', judged: 'one auditor' }, { line: 'y', verdict: 'fail' }, { line: 'x', verdict: 'fail', judged: 'another' }]);
  t.after(() => rm(root, { recursive: true, force: true }));
  const found = { failed: join(dir(2), 'returns-1'), passed: join(dir(0), 'returns-1'), log: join(dir(0), 'returns-1', 'a.txt') };
  assert.deepEqual([await ask(CASE), await ask(CASE, found.failed), await ask(CASE, join(dir(1), 'returns-1'))], [found, found, null], 'what an audit said of a plan is no part of what it does');
  const later = await compile([{ line: 'x', verdict: 'fail' }, { line: 'x', verdict: 'pass' }]);
  t.after(() => rm(later.root, { recursive: true, force: true }));
  // The case has passed since: only who asks of the run that failed is told.
  assert.deepEqual([await later.ask(CASE), (await later.ask(CASE, join(later.dir(0), 'returns-1')))?.passed], [null, join(later.dir(1), 'returns-1')]);
});

test('another plan, a run that came to no verdict and one that did not take place say nothing of the plan that failed', async (t) => {
  for (const rounds of [[{ line: 'x', verdict: 'pass' }, { line: 'y', verdict: 'fail' }], [{ line: 'x', verdict: 'inconc' }, { line: 'x', verdict: 'fail' }], [{ line: 'x', verdict: 'pass', cut: true as const }, { line: 'x', verdict: 'fail' }], [{ line: 'x', verdict: 'fail' }, { line: 'x', verdict: 'fail' }], [{ line: 'x' }]]) {
    const { root, ask } = await compile(rounds);
    t.after(() => rm(root, { recursive: true, force: true }));
    assert.equal(await ask(CASE), null, JSON.stringify(rounds));
  }
  // The returns of an earlier version of the pack are refused where they are read, and do not keep the newer rounds from being asked.
  const older = await compile([{ line: 'x', verdict: 'pass' }, { line: 'x', verdict: 'pass' }, { line: 'x', verdict: 'fail' }]), first = join(older.dir(0), 'returns-1', 'index.json');
  t.after(() => rm(older.root, { recursive: true, force: true }));
  await writeFile(first, (await readFile(first, 'utf8')).replace('"format":3', '"format":2'));
  assert.equal((await older.ask(CASE))?.passed, join(older.dir(1), 'returns-1'));
  // The last run came to no verdict: the one before it, which failed, is still how the plan did.
  const { root, dir, ask } = await compile([{ line: 'x', verdict: 'pass' }, { line: 'x', verdict: 'fail' }, { line: 'x', verdict: 'inconc' }]);
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal((await ask(CASE))?.failed, join(dir(1), 'returns-1'));
  assert.equal(workOf('no plan'), null);
});
