import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AUTOIDS, recipe } from '../testing/channels.ts';
import { roomForCases, rowsOfCase } from './generate.ts';
import { jobSeconds } from './profile.ts';
import { readSlots } from './slots.ts';
import { endedAtLimit, planWhole, secondsByCase, secondsNeeded, secondsOnDevice, whyDelivered, whyNotWhole, type WholeRun } from './whole-run.ts';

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

test('a case had the devices until the next one began, and a whole run needs what its cases took when they ran last', async () => {
  const ran = await returns([['10:00:00', '10:03:00'], ['10:04:00', '10:05:00'], 'untimed', null]);
  const mixed = await returns([['10:00:00', '10:02:00'], ['10:08:00', '09:04:00'], 'untimed'], {}, { from: '2026-12-24T03:00:00Z', to: '2026-12-24T03:15:00Z' });
  const gap = await returns([['10:00:00', '10:02:00'], null, ['10:04:00', '10:05:00']], {}, { from: '2026-12-24T03:00:00Z', to: '2026-12-24T03:15:00Z' });
  assert.deepEqual([...await secondsByCase(gap)], [['0', 240], ['1', null], ['2', 60]]);
  assert.equal(await secondsOnDevice(gap), 300);
  assert.deepEqual([...await secondsByCase(mixed)], [['0', 300], ['1', 300], ['2', 300]]);
  assert.deepEqual([...await secondsByCase(ran)], [['0', 240], ['1', 60], ['2', null], ['3', null]]);
});

test('batches go into one workbook for the run of all cases by the rows of the plans that passed last, and it needs the time of those runs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'whole-plan-')), [a, b, c] = AUTOIDS as [string, string, string], { profile } = recipe(a, ['show pool']);
  /** A merge whose plans have so many lines, and the returns of its run. */
  const ran = async (name: string, lines: Record<string, number>): Promise<{ returns: string; merge: string }> => {
    const merge = join(dir, name), cases = Object.keys(lines);
    await mkdir(join(merge, 'plan-run'), { recursive: true });
    await writeFile(join(merge, 'plan-run', 'run.json'), JSON.stringify({ run: { items: cases.map((autoid) => ({ id: 'n/' + autoid, fields: { autoid } })) } }));
    await writeFile(join(merge, 'plan-run', 'submission.json'), JSON.stringify({ items: cases.map((autoid) => ({ item: 'n/' + autoid, slots: { plan: [{ data: recipe(autoid, Array(lines[autoid]!).fill('show pool')).slots }] } })) }));
    const back = await returns(cases.map((_, n): [string, string] => [`10:0${n}:00`, `10:0${n}:50`])), file = join(back, 'index.json');
    await writeFile(file, (await readFile(file, 'utf8')).replace(/"item":"(\d)"/g, (_, n: string) => `"item":"${cases[Number(n)]}"`));
    return { returns: back, merge };
  };
  const first = await ran('merge-1', { [a]: 10, [b]: 10 }), later = await ran('merge-2', { [c]: 10 }), of = (autoid: string, batch: number, run: { returns: string; merge?: string }) => ({ autoid, batch, ...run });
  assert.deepEqual(await planWhole([of(a, 1, first), of(b, 1, first), of(c, 2, later)], profile), { workbooks: [{ batches: [1, 2], seconds: Math.ceil((60 + 50 + 50) * 1.2) }], apart: {} });
  // The third plan leaves no room for the others. Where it cannot be read its merge will say so.
  const rows = (lines: number): number => { const read = readSlots(recipe(c, Array(lines).fill('show pool')).slots); return read.ok ? rowsOfCase(read.slots) : NaN; }, long = Array.from({ length: roomForCases(profile) }, (_, n) => n + 1).findLast((n) => rows(n) <= roomForCases(profile))!;
  const full = await ran('merge-3', { [c]: long });
  assert.deepEqual((await planWhole([of(a, 1, first), of(b, 1, first), of(c, 2, full)], profile)).workbooks.map(({ batches }) => batches), [[1], [2]]);
  assert.deepEqual(await planWhole([of(a, 1, first), of(b, 1, first), of(c, 2, { returns: full.returns })], profile), { workbooks: [{ batches: [1, 2], seconds: Math.ceil(160 * 1.2) }], apart: {} });
});

test('batches that need more time together than one job has go into several workbooks, one of which nothing is known goes with the others, and the delivery says why they are several', async () => {
  const { profile } = recipe(AUTOIDS[0]!, ['show pool']), limit = jobSeconds(profile), quarter: [string, string] = ['10:00:00', '10:15:00'];
  const cases = await Promise.all([quarter, quarter, quarter, 'untimed' as const].map(async (times, n) => ({ autoid: '0', batch: n + 1, returns: await returns([times]) })));
  const { workbooks, apart } = await planWhole(cases, profile);
  assert.deepEqual([limit, workbooks], [2400, [{ batches: [1, 2, 4], seconds: 2160, estimated: true, measured: 2160, more: true }, { batches: [3], seconds: 1080 }]]);
  assert.match(whyDelivered({ n: 1, from: 2, apart: {}, missed: [], written: [], split: apart }, 2, String, () => true)!, / 54 分钟以上，.*40 分钟，所以分成几份/);
});

test('a run was ended at the time limit where its last cases have no output, no case ended it, and the devices were at work for about as long as a job may take', async () => {
  const long: [string, string] = ['10:00:00', '10:38:00'];
  assert.equal(await endedAtLimit(await returns([long, null, null]), 2400), true);
  assert.equal(await endedAtLimit(await returns([long, ['10:38:00', '10:39:00']]), 2400), false);
  assert.equal(await endedAtLimit(await returns([['10:00:00', '10:05:00'], null]), 2400), false);
  assert.equal(await endedAtLimit(await returns([long, null], { aborted: { by: { item: '0', step: 1 } } }), 2400), false);
  // Logs without times: the times of the job at the Hub say it, and without either clock the missing tail decides as before.
  const at = (to: string) => ({ from: '2026-12-24T10:00:00.000Z', to: `2026-12-24T${to}.000Z` });
  assert.deepEqual(await Promise.all([returns(['untimed', null], {}, at('10:39:00')), returns(['untimed', null], {}, at('10:06:00')), returns(['untimed', null])].map(async (dir) => endedAtLimit(await dir, 2400))), [true, false, true]);
});

test('a delivery of several workbooks says why, and which cases did not pass when all ran together', () => {
  const say = (over: Partial<WholeRun>, workbooks: number, delivered = (_k: string): boolean => true) => whyDelivered({ n: 3, from: 2, not_passed: 3, apart: {}, missed: [], written: [], ...over }, workbooks, (k) => `case ${k}`, delivered);
  assert.match(say({ result: 'failed', missed: ['02', '05'] }, 2)!, /3 次.*case 02、case 05/);
  // The last of them was turned down and never ran.
  assert.match(say({ not_passed: 2, result: 'failed', missed: ['02'], why: { kind: 'refused', said: '' } }, 2)!, /2 次.*没有通过检查.*case 02/);
  assert.match(say({ n: 0, result: 'none', why: { kind: 'time', seconds: 4914, limit: 2400 } }, 2)!, /约 82 分钟，.*40 分钟/);
  assert.match(say({ n: 0, result: 'none', why: { kind: 'time', seconds: 4914, limit: 2400, more: true } }, 2)!, / 82 分钟以上，.*40 分钟/);
  assert.equal(say({ n: 1 }, 1), undefined);
  assert.match(say({ result: 'failed', missed: ['02', '05'], ruled: { '05': ['a defect'] } }, 2)!, /case 02、case 05。其中用户认定是设备缺陷的：case 05。它们分开执行时通过，照常交付。$/);
  assert.match(say({ result: 'failed', missed: ['02', '05'], ruled: { '05': ['a defect'] } }, 2, (k) => k !== '05')!, /case 02、case 05。$/, 'it did not pass by itself either');
  // The cases were put into two workbooks, and one of them passed as a whole and is delivered.
  const inTwo = { '00': { passed_in: 'returns-1', plan: '', part: 3 }, '01': { passed_in: 'returns-1-b2', plan: '', part: 4 } };
  assert.match(say({ result: 'failed', missed: ['01'], apart: inTwo, passed: 1 }, 3)!, /^把用例合成 2 份 Excel 执行了 3 次，只有 1 份全部通过。其余用例交付的是分开执行时通过的 Excel。.*case 01/);
  for (const why of [{ kind: 'cut', limit: 2400 }, { kind: 'refused', said: '' }, { kind: 'unjudged', said: '' }, { kind: 'unsent', said: '' }] as const) assert.match(say({ n: 1, not_passed: 1, result: why.kind === 'cut' ? 'failed' : 'none', apart: inTwo, passed: 1, why }, 3)!, /^用例合成 2 份 Excel .*有的.*(?:没有执行|还没有执行完)/);
  // The whole sentences: one with a blank before its comma passed the pattern above.
  const said = (kind: 'refused' | 'unjudged' | 'unsent', books: number): string => whyNotWhole({ kind, said: '' }, books);
  assert.deepEqual([said('unjudged', 1), said('unjudged', 2), said('refused', 1), said('refused', 2), said('unsent', 1), said('unsent', 2)], [
    'Hub 两次都没有给出全部用例合在一起的检查结论，所以没有合在一起执行。', '用例合成 2 份 Excel 以后，有的 Hub 两次都没有给出检查结论，没有执行。',
    '全部用例合在一起的 Excel 没有通过检查，所以没有合在一起执行。', '用例合成 2 份 Excel 以后，有的没有通过检查，没有执行。', '全部用例合在一起的 Excel 没有发到设备，所以没有合在一起执行。', '用例合成 2 份 Excel 以后，有的没有发到设备，没有执行。']);
});
