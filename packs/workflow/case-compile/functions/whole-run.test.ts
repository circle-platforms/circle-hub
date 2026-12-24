import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { endedAtLimit, secondsNeeded, secondsOnDevice, whyDelivered, type WholeRun } from './whole-run.ts';

/** The returns of a run: of each case the times of the first and the last line of its log, no log (null), or a log without times. */
async function returns(cases: ReadonlyArray<[string, string] | null | 'untimed'>, job: Record<string, unknown> = {}, ran?: { from: string; to: string }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'whole-run-')), rows = [];
  for (const [n, times] of cases.entries()) {
    const log = times === null ? null : `${n}.txt`;
    if (times !== null) await writeFile(join(dir, log!), times === 'untimed' ? 'step 1\nstep 2\n' : `2026-12-24 ${times[0]} step 1\n2031-01-01 00:00:00 printed by the device\n2026-12-24 ${times[1]} step 2\n`);
    rows.push({ item: String(n), verdict: log === null ? 'none' : 'pass', log, sessions: {} });
  }
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'index.json'), JSON.stringify({ schema: 'device-returns@1', run: 'run_a', jobs: [{ outcome: 'effective', rows, ...job }], ...(ran ? { ran } : {}) }));
  return dir;
}

test('how long a workbook was at work is told from the first and the last line of its logs, and a whole run needs what its workbooks took and a fifth more', async () => {
  assert.equal(await secondsOnDevice(await returns([['10:00:00', '10:03:00'], ['10:03:10', '10:08:20']])), 500);
  assert.equal(await secondsOnDevice(await returns(['untimed'])), null);
  assert.deepEqual([secondsNeeded([500, 1000]), secondsNeeded([500, null]), secondsNeeded([null])], [1800, 600, null]);
});

test('a run was ended at the time limit where its last cases have no output, no case ended it, and the devices were at work for about as long as a job may take', async () => {
  const long: [string, string] = ['10:00:00', '10:38:00'];
  assert.equal(await endedAtLimit(await returns([long, null, null]), 2400), true);
  assert.equal(await endedAtLimit(await returns([long, ['10:38:00', '10:39:00']]), 2400), false);
  assert.equal(await endedAtLimit(await returns([['10:00:00', '10:05:00'], null]), 2400), false);
  assert.equal(await endedAtLimit(await returns([long, null], { aborted: { by: { item: '0', step: 1 } } }), 2400), false);
  // Logs without times: the times of the job at the Hub say it, and without those the cases that have no output.
  const at = (to: string) => ({ from: '2026-12-24T10:00:00.000Z', to: `2026-12-24T${to}.000Z` });
  assert.deepEqual(await Promise.all([returns(['untimed', null], {}, at('10:39:00')), returns(['untimed', null], {}, at('10:06:00')), returns(['untimed', null])].map(async (dir) => endedAtLimit(await dir, 2400))), [true, false, true]);
});

test('a delivery of several workbooks says why, and which cases did not pass when all ran together', () => {
  const whole = (over: Partial<WholeRun>): WholeRun => ({ n: 3, from: 2, not_passed: 3, apart: {}, missed: [], written: [], ...over }), name = (k: string): string => `case ${k}`;
  assert.match(whyDelivered(whole({ result: 'failed', missed: ['02', '05'] }), 2, name)!, /3 次.*case 02、case 05/);
  // The last of them was turned down and never ran.
  assert.match(whyDelivered(whole({ not_passed: 2, result: 'failed', missed: ['02'], why: { kind: 'refused', said: '' } }), 2, name)!, /2 次.*没有通过检查.*case 02/);
  assert.match(whyDelivered(whole({ n: 0, result: 'none', why: { kind: 'time', seconds: 4914, limit: 2400 } }), 2, name)!, /约 82 分钟，.*40 分钟/);
  assert.match(whyDelivered(whole({ n: 0, result: 'none', why: { kind: 'time', seconds: 4914, limit: 2400, more: true } }), 2, name)!, / 82 分钟以上，.*40 分钟/);
  assert.equal(whyDelivered(whole({ n: 1 }), 1, name), undefined);
  assert.match(whyDelivered(whole({ result: 'failed', missed: ['02', '05'], ruled: { '05': ['a defect'] } }), 2, name)!, /case 02、case 05。其中用户认定是设备缺陷的：case 05。它们之前分开执行时通过，照常交付。$/);
  // The cases were put into two workbooks, and one of them passed as a whole and is delivered.
  const inTwo = { '00': { passed_in: 'returns-1', plan: '', part: 3 }, '01': { passed_in: 'returns-1-b2', plan: '', part: 4 } };
  assert.match(whyDelivered(whole({ result: 'failed', missed: ['01'], apart: inTwo, passed: 1 }), 3, name)!, /^把用例合成 2 份 Excel 执行了 3 次，只有 1 份全部通过。其余用例交付的是之前分开执行时通过的 Excel。.*case 01/);
  for (const why of [{ kind: 'cut', limit: 2400 }, { kind: 'refused', said: '' }, { kind: 'unsent', said: '' }] as const) assert.match(whyDelivered(whole({ n: 1, not_passed: 1, result: why.kind === 'cut' ? 'failed' : 'none', apart: inTwo, passed: 1, why }), 3, name)!, /^用例合成 2 份 Excel .*有的.*(?:没有执行|还没有执行完)/);
});
