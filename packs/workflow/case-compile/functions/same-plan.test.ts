import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { CaseRun } from './device-runs.ts';
import { inItsPlace, passesOfFailedPlans, planRunsTold, runsOfThisPlan, workOf } from './same-plan.ts';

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

test('the analysis of a failed run is told how often the very plan has run on this build, and what its failed checks read each time', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'same-plan-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const put = async (file: string, value: unknown) => { await mkdir(dirname(join(root, file)), { recursive: true }); await writeFile(join(root, file), typeof value === 'string' ? value : JSON.stringify(value)); };
  const plan = (line: string, judged?: string) => ({ item: 'doc:1', slots: { plan: [{ data: { steps: [{ object: 'dut0', method: 'cmd_config', args: [line], keywords: {} }, { object: 'dut0', method: 'cmd', args: ['show widget'], keywords: {} }], expects: [{ after: 2, text: 'SUM BYTES=12;' }, { after: 2, text: 'fault', op: 'not_found' }], ...(judged ? { fidelity: { judged } } : {}) } }] } });
  const log = (output: string): string => {
    const failed = [...(output.includes('BYTES=12;') ? [] : ['Fail Num 1: fail to find SUM BYTES=12;']), ...(output.includes('fault') ? ['Fail Num 2: successed to find fault'] : [])];
    return ['#######   step2: ', '192.0.2.70 - sends command in config: widget on', '#######   step3: ', '192.0.2.70 - sends command in enable: show widget', ...failed.flatMap((one) => [`#### ${one} in : `, 'show widget', output, 'DUT#']), `################# The failed check point num:   ${failed.length}   ####`, ...failed.map((one) => `#### ${one.replace('to find ', 'to find: ')}`)].map((line) => `2026-12-25 08:00:00 ${line}`).join('\n');
  };
  const rounds: Array<[string, string, string, string]> = [['.', 'x', 'fail', 'SUM BYTES=0; rows 3'], ['rework-1', 'x', 'pass', 'SUM BYTES=12;'], ['rework-2', 'x', 'fail', 'other text\nfault 7'], ['rework-3', 'y', 'fail', 'SUM BYTES=0;'], ['rework-4', 'x', 'inconc', ''], ['rework-5', 'x', 'fail', 'SUM BYTES=0; rows 3']];
  const runs: CaseRun[] = [];
  for (const [n, [round, line, verdict, output]] of rounds.entries()) {
    const returns = join(round, 'returns-1');
    await put(join(round, 'plans-1', '01.json'), plan(line, `auditor ${n}`)); await put(join(returns, 'job', 'a.txt'), log(output));
    runs.unshift({ case: 'b', round: n + 1, verdict: 'fail', returns, plan: join(round, 'plans-1', '02.json'), log: join(returns, 'job', 'b.txt'), steps: [] }, { case: 'a', round: n + 1, verdict, returns, plan: join(round, 'plans-1', '01.json'), log: join(returns, 'job', 'a.txt'), steps: [] });
  }
  const ask = (ran: string) => runsOfThisPlan(root, runs, new Set(['a', 'doc:1']), ran), title = '### The runs of this very plan';
  assert.deepEqual(await ask(join('rework-5', 'returns-1', 'job', 'a.txt')), [title, 'This very plan has come to a verdict 4 times on this build, this run included: it passed once and failed 3 times.',
    '- This run: failed. step 2, "SUM BYTES=12;": not there; the output has "SUM BYTES=0;"',
    '- rework-2: failed. step 2, "SUM BYTES=12;": not there; step 2, absence of "fault": it is there', '- rework-1: passed, every check held.', '- the first round: failed. The same readings as in this run.']);
  assert.deepEqual([await ask(join('rework-3', 'returns-1')), await ask(join('rework-9', 'returns-1'))], [[title, 'This very plan has come to a verdict once on this build, in this run.'], []]);
  // Whoever is asked the last question on a plan has them in the order of time, each with its log.
  const told = (ran: string) => planRunsTold(root, runs, new Set(['a', 'doc:1']), ran);
  assert.deepEqual(await told(join('rework-5', 'returns-1')), { told: '## The last run', lines: ['This plan ran 4 times on this build, unchanged: it passed once and failed 3 times. The last run is told below.',
    `- Run 1: failed. The same readings as in the last run. Its log: ${join('returns-1', 'job', 'a.txt')}.`, `- Run 2: passed, every check held. Its log: ${join('rework-1', 'returns-1', 'job', 'a.txt')}.`,
    `- Run 3: failed. step 2, "SUM BYTES=12;": not there; step 2, absence of "fault": it is there. Its log: ${join('rework-2', 'returns-1', 'job', 'a.txt')}.`, '- Run 4, the last one: failed. step 2, "SUM BYTES=12;": not there; the output has "SUM BYTES=0;"'] });
  // Where the last run passed, the one that failed before it is told, and it is called so in each place.
  const before = await told('returns-1');
  assert.deepEqual([before.told, before.lines[0]!.endsWith('. The last one that failed is told below.'), before.lines.at(-1)!.startsWith('- Run 4: failed. The same readings as in the run that is told below. ')], ['## The last run that failed', true, true], JSON.stringify(before));
  assert.deepEqual(await told(join('rework-3', 'returns-1')), { told: '## The run', lines: ['This plan ran once on this build. The run is told below.'] });
  // What stands in the place of a text is shown only where a good part of it is there.
  assert.deepEqual([inItsPlace('SUM BYTES=12;', ['x SUM BYTES=0;, rows']), inItsPlace('SUM BYTES=12;', ['SUM of all']), inItsPlace('state', ['stage'])], ['SUM BYTES=0;', '', '']);
});

test('two plans are the same where the calls, the texts for the hosts and the checks of their writers are, whatever the sentences beside them say and whatever the program has added', () => {
  const step = (line: string, more: object = {}) => ({ object: 'dut0', method: 'cmd', args: [line], keywords: {}, ...more }), plan = (steps: object[], expects: object[], more: object = {}) => workOf({ item: 'doc:1', slots: { plan: [{ data: { steps, expects, ...more } }] } });
  const own = plan([step('widget on'), step('show widget')], [{ after: 2, text: 'up' }]);
  assert.notEqual(own, null);
  assert.equal(plan([step('widget on', { description: '打开窗口' }), step('show widget'), step('no widget', { cleanup: true })], [{ after: 2, text: 'up', rationale: '合成说明' }], { fidelity: { judged: 'x' } }), own);
  const others = [plan([step('widget on'), step('show widget', { keywords: { timeout: 30 } })], [{ after: 2, text: 'up' }]), plan([step('widget on'), { object: 'time', method: 'sleep', args: [3], keywords: {} }, step('show widget')], [{ after: 3, text: 'up' }]), plan([step('widget on'), step('show widget')], [{ after: 2, text: 'up', count: 2 }]), plan([step('widget on'), step('show widget')], [{ after: 1, text: 'up' }]), plan([step('widget on', { object: 'dut1' }), step('show widget')], [{ after: 2, text: 'up' }])];
  assert.deepEqual(others.map((one) => one === null || one === own), Array(others.length).fill(false), 'another time to wait, a wait, a count, another step to check, another device');
});
