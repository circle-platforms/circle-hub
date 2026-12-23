// A compile that is stopped in the middle of a write goes on at the next start, wherever that was, and with every case it had. Each write of the pack's own tools
// is cut in half once (testing/power.ts), and the compile is started again.
//
// On 2026-12-23 a review that did this found a renewal that had half written a carried plan over the finished one: every later start failed. The review after it cut
// the records the Hub had accepted: the compile ended, and the case was gone.
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cutAt, power } from '../testing/power.ts';
import { autoidOf, makeWorld, startArgs } from '../testing/flow-bench.ts';

interface Kept { plan_run?: string; renewed?: number; cases?: Array<{ k: string; stage: string; excluded?: string }> }
const kept = (): Kept => { try { return JSON.parse(readFileSync('pipeline.json', 'utf8')); } catch { return {}; } };
const cases = (): string => (kept().cases ?? []).map((c) => `${c.k} ${c.stage}${c.excluded ? `: ${c.excluded}` : ''}`).join(', ');

/** The Hub accepts every record that is handed in, and the tool keeps its whole answer beside them, as submit-records.ts does. */
const keepAnswer = (dir: string, count: number): void => writeFileSync(join(dir, 'answer-1000-1.txt'), '合成答复\n供模型引用\n' + JSON.stringify({ call_result: 'ok', acceptance: 'accepted', record: 'rec:' + 'e'.repeat(64), result: { partitions: { accepted: Array.from({ length: count }, (_, n) => ({ item: 'n/r0' + n, requirements: [{ requirement: 'record', status: 'satisfied', claims: [] }] })) } } }));

/** One compile of two cases with a rework, delivered, and gone on with under a new pack; `at` is the write that is cut. How the last launch ended, and the cases after each of the two parts. */
async function compile(at: number): Promise<{ ended: string; writes: number; cut: string; cases: string[] }> {
  cutAt(at);
  let updated = false;
  const w = await makeWorld({ cases: 2, batchSize: 1, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(0) ? 'fail' : 'pass'),
    gate: (tool, args) => { if (tool === 'submit-records.ts' && !power.off) keepAnswer(args[args.indexOf('--records') + 1]!, 2); return undefined; },
    // The Hub is asked of the runs the state names, and answers for those.
    intercept: (tool, words) => (tool === 'pipeline.ts' && words[0] === 'inputs' ? { code: 0, output: JSON.stringify({ schema: 'compile-inputs@1', changed: updated && !kept().renewed ? [{ run: kept().plan_run, what: 'pack' }] : [], unknown: [] }) } : undefined) });
  const folder = process.cwd(), after: string[] = [];
  let ended = '';
  for (const phase of ['first', 'renewed']) {
    updated = phase === 'renewed';
    for (let launch = 0; launch < 4; launch++) {
      const said = await w.run(startArgs()).catch((error: Error) => ({ status: 'threw', reason: error.message }));
      if (power.off) { power.off = false; continue; }
      ended = said.status === 'done' ? 'done' : `${phase}: ${said.status}: ${String(said.reason)}`;
      if (ended === 'done') break;
    }
    after.push(cases());
    if (ended !== 'done') break;
  }
  process.chdir('/'); rmSync(folder, { recursive: true, force: true });
  return { ended, writes: power.writes, cut: power.cut, cases: after };
}

test('a compile that was stopped in the middle of any write of its tools goes on at the next start and loses no case', { timeout: 300_000 }, async () => {
  const whole = await compile(0);
  assert.deepEqual([whole.ended, whole.writes > 40, whole.cases], ['done', true, ['00 ready, 01 ready', '00 ready, 01 ready']], JSON.stringify(whole));
  const other: string[] = [];
  for (let at = 1; at <= whole.writes; at++) {
    const one = await compile(at);
    assert.notEqual(one.cut, '', String(at));
    if (one.ended !== 'done' || one.cases.join() !== whole.cases.join()) other.push(`${one.cut}: ${one.ended}: ${one.cases.join(' | ')}`);
  }
  assert.deepEqual(other, []);
});

test('a compile that was stopped while its only record was at the Hub reads the answer of the Hub at the next start', async () => {
  cutAt(0);
  let handed = 0;
  const w = await makeWorld({ cases: 1, gate: (tool, args) => {
    if (tool !== 'submit-records.ts' || handed++ > 0) return undefined;
    keepAnswer(args[args.indexOf('--records') + 1]!, 1);
    power.off = true;
    return { code: 1, stdout: '', stderr: 'the machine is off' };
  } });
  await w.run(startArgs()); power.off = false;
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, cases(), handed], ['done', '00 ready', 1], String(done.reason ?? ''));
});

/**
 * One compile of four cases in one batch. The Hub judges no more than two of them together, and the last one only after the others have been delivered. `at` is the write that is cut, counted from the first
 * hand-in the Hub gave no judgement of.
 */
async function takenApart(at: number): Promise<{ ended: string; writes: number; cut: string; cases: string; runs: number }> {
  cutAt(0);
  let counting = false, mended = false, ended = '';
  const w = await makeWorld({ cases: 4, unjudged: ({ cases: handedIn }) => {
    if (!counting) { counting = true; cutAt(at); }
    return handedIn.length > 2 || !mended && handedIn.includes(autoidOf(3)) ? handedIn : undefined;
  } });
  const folder = process.cwd();
  for (let launch = 0; launch < 6 && !ended; launch++) {
    const said = await w.run(startArgs()).catch((error: Error) => ({ status: 'threw', reason: error.message }));
    if (power.off) power.off = false;
    else if (said.status !== 'done') ended = `${said.status}: ${String(said.reason)}`;
    else if (mended) ended = 'done';
    else mended = true;
  }
  const after = cases();
  process.chdir('/'); rmSync(folder, { recursive: true, force: true });
  return { ended, writes: power.writes, cut: power.cut, cases: after, runs: w.deviceRuns.n };
}

test('a compile that was stopped in the middle of any write goes on also where the Hub gave no judgement of a batch: the parts stay as they were made, and no case is lost', { timeout: 300_000 }, async () => {
  const whole = await takenApart(0);
  assert.deepEqual([whole.ended, whole.writes > 30, whole.cases, whole.runs], ['done', true, '00 ready, 01 ready, 02 ready, 03 ready', 3], JSON.stringify(whole));
  const other: string[] = [];
  for (let at = 1; at <= whole.writes; at++) {
    const one = await takenApart(at);
    assert.notEqual(one.cut, '', String(at));
    if (one.ended !== 'done' || one.cases !== whole.cases || one.runs !== whole.runs) other.push(`${one.cut}: ${one.ended}: ${one.cases}: ${one.runs}`);
  }
  assert.deepEqual(other, []);
});
