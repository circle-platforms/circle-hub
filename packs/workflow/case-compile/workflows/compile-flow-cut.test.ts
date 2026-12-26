// A compile that is stopped in the middle of a write goes on at the next start, wherever that was, and with every case it had. Each write of the pack's own tools
// is cut in half once (testing/power.ts), and the compile is started again.
//
// On 2026-12-23 a review that did this found a renewal that had half written a carried plan over the finished one: every later start failed. The review after it cut
// the records the Hub had accepted: the compile ended, and the case was gone.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cutAt, power } from '../testing/power.ts';
import { autoidOf, LOG_LINE, makeWorld, startArgs } from '../testing/flow-bench.ts';

interface Kept { plan_run?: string; plan_dir?: string; renewed?: number; cases?: Array<{ k: string; stage: string; excluded?: string; next_round?: true; audit_rounds?: number; unwritten_rounds?: number; prior?: unknown[]; attempts: { write: number } }> }
const kept = (): Kept => { try { return JSON.parse(readFileSync('pipeline.json', 'utf8')); } catch { return {}; } };
const cases = (): string => (kept().cases ?? []).map((c) => `${c.k} ${c.stage}${c.next_round ? ', next round' : c.excluded ? `: ${c.excluded}` : ''}${c.audit_rounds ? `, ${c.audit_rounds} audit round` : ''}${c.unwritten_rounds ? `, ${c.unwritten_rounds} round without a plan` : ''}`).join(', ');

/** The Hub accepts every record that is handed in, and the tool keeps its whole answer beside them, as submit-records.ts does. */
const keepAnswer = (dir: string, count: number): void => writeFileSync(join(dir, 'answer-1000-1.txt'), '合成答复\n供模型引用\n' + JSON.stringify({ call_result: 'ok', acceptance: 'accepted', record: 'rec:' + 'e'.repeat(64), result: { partitions: { accepted: Array.from({ length: count }, (_, n) => ({ item: 'n/r0' + n, requirements: [{ requirement: 'record', status: 'satisfied', claims: [] }] })) } } }));

/** `failed`: the first case fails on the device in the first round. `sent back`: the audit sends the plans of the second case back in it, and the writes are counted from there on. `waits`: so it does, and that round is not merged before the pack is published anew. `nothing`: the first case fails, and both writers of its second round hand back that they are blocked; the writes are counted from the first of them on. `early`: the first case fails in a batch that goes to the devices while the second is still written. `late`: a batch goes without its last case, which is still written, and so is the other batch. `unanswered`: the call of the writer of the second case brings no answer in the first plan run; the writes are counted from there on. */
type Way = 'failed' | 'sent back' | 'waits' | 'nothing' | 'early' | 'late' | 'unanswered';
/** One compile of two cases with a round more than the first, delivered, and gone on with under a new pack; `at` is the write that is cut. How the last launch ended, and the cases after each of the two parts. */
async function compile(at: number, way: Way): Promise<{ ended: string; writes: number; cut: string; cases: string[] }> {
  let updated = false, counting = ['failed', 'early', 'late'].includes(way);
  cutAt(counting ? at : 0);
  // The writers that are held end when the first batch is back. One whose launch is over leaves nothing, as the subagents of a client that is gone.
  let launches = 0;
  const held = way === 'early' ? /^编写 01/ : way === 'late' ? /^编写 0[23]/ : undefined;
  const w = await makeWorld({ cases: way === 'late' ? 4 : 2, batchSize: way === 'late' ? 3 : 1, ...(held ? { meanwhile: true as const, ends: async (label: string) => { const mine = launches; while (held.test(label) && mine === launches && !power.off && !existsSync(join('returns-1', 'index.json'))) await new Promise((done) => setTimeout(done, 1)); return mine === launches && !power.off; } } : {}),
    // By the plan run the compile is at, so that a writer that is sent for again after a stop is answered alike.
    ...(way === 'unanswered' ? { ends: (label: string) => { if (!label.startsWith('编写 01') || kept().plan_dir !== 'plan-run') return true; if (!counting) { counting = true; cutAt(at); } return false; } } : {}),
    verdict: (run, autoid) => (['failed', 'nothing', 'early', 'late'].includes(way) && run === 1 && autoid === autoidOf(0) ? 'fail' : 'pass'),
    attributor: () => ({ judged: '未通过', cause: '合成', remedy: '合成', evidence: LOG_LINE, attribution: 'target_side' }),
    writes: (label) => {
      // By the writers the round has had, for one that was at work when the machine went off is called again.
      const first = way === 'nothing' && label.startsWith('编写 00') && !kept().renewed ? kept().cases![0]! : undefined;
      if (first?.prior?.length !== 1 || first.attempts.write > 2) return true;
      if (!counting) { counting = true; cutAt(at); }
      return false;
    },
    gate: (tool, args) => {
      if (tool === 'submit-records.ts' && !power.off) keepAnswer(args[args.indexOf('--records') + 1]!, 2);
      // By the writers the case has had, so that a plan that is judged again after a stop is judged alike.
      const writers = tool === 'fidelity-apply.ts' && (way === 'sent back' || way === 'waits') && !kept().renewed && args.join('/').includes('/01/') ? kept().cases![1]!.attempts.write : 3;
      if (writers > 2) return undefined;
      if (writers === 2 && !counting) { counting = true; cutAt(at); }
      return { code: 0, stdout: JSON.stringify({ ready: false, attention: [{ file: '01.json', state: '未确认', message: '合成：审核退回', english: 'synthetic finding' }], rows: [{ n: 'a1', verdict: 'changed', step_indices: [1], rationale: '合成理由' }] }), stderr: '' };
    },
    // The Hub is asked of the runs the state names, and answers for those.
    intercept: (tool, words) => (tool === 'pipeline.ts' && words[0] === 'inputs' ? { code: 0, output: JSON.stringify({ schema: 'compile-inputs@1', changed: updated && !kept().renewed ? [{ run: kept().plan_run, what: 'pack' }] : [], unknown: [] }) }
      : tool === 'open-merge.ts' && way === 'waits' && !updated ? { code: 69, output: '暂时不可用：合成' } : undefined) });
  const folder = process.cwd(), after: string[] = [];
  let ended = '';
  for (const phase of ['first', 'renewed']) {
    updated = phase === 'renewed';
    for (let launch = 0; launch < 4; launch++) {
      launches++;
      const said = await w.run(startArgs()).catch((error: Error) => ({ status: 'threw', reason: error.message }));
      if (power.off) { power.off = false; continue; }
      ended = said.status === 'done' ? 'done' : `${phase}: ${said.status}: ${String(said.reason)}`;
      if (ended === 'done' || way === 'waits' && !updated) break;
    }
    after.push(cases());
    if (ended !== 'done' && !(way === 'waits' && !updated)) break;
  }
  process.chdir('/'); rmSync(folder, { recursive: true, force: true });
  return { ended, writes: power.writes, cut: power.cut, cases: after };
}

const ONCE = '00 ready, 01 ready';
for (const [way, name, least, expected] of [
  ['failed', 'a compile that was stopped in the middle of any write of its tools goes on at the next start and loses no case', 40, [ONCE, ONCE]],
  ['sent back', 'so does one in which the audit sent the plan of a case back twice, and the case has its next round', 30, [`${ONCE}, 1 audit round`, ONCE]],
  ['waits', 'and one that goes on under a new pack while such a case waits for its next round', 20, ['00 ready, 01 excluded, next round', ONCE]],
  ['nothing', 'and one in which both writers of a round left a case without a new plan', 20, ['00 ready, 1 round without a plan, 01 ready', ONCE]],
  ['early', 'and one of which a batch went to the devices while the other was still written', 40, [ONCE, ONCE]],
  ['unanswered', 'and one in which the call of a writer brought no answer: its case is taken up when the others have ended', 30, [ONCE, ONCE]],
  ['late', 'and one of which a batch went to the devices without its last case, which was still written', 40, [`${ONCE}, 02 ready, 03 ready`, `${ONCE}, 02 ready, 03 ready`]],
] as Array<[Way, string, number, string[]]>) test(name, { timeout: 300_000 }, async () => {
  const whole = await compile(0, way);
  assert.deepEqual([whole.ended, whole.writes > least, whole.cases], ['done', true, expected], JSON.stringify(whole));
  const other: string[] = [];
  for (let at = 1; at <= whole.writes; at++) {
    const one = await compile(at, way);
    // Where a batch is on its way beside the writers, both save the checkpoint, and one compile writes it once more or less than the other.
    if (one.cut === '' && (way === 'early' || way === 'late' || way === 'unanswered') && at > whole.writes - 5) break;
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
