import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { analysisOf, countOf, failedAgain, failedBefore, nextOf, standsIn, type Count } from './device-defect.ts';
import type { CaseNote } from './delivery.ts';
import { newestRun } from './plan-runs.ts';

const HOME = process.cwd(), AUTOID = '990000000000001000', INDEX = '00', ITEM = 'doc:1';
interface Round {
  /** What the plan configures before it reads, what it looks for, and what the device showed. `also`: a second text it looks for in the same output, and whether that was there. */
  sends: string[]; seeks?: string; also?: { seeks: string; holds: boolean }; shows: string; described?: string; /** A second read behind the first one, with the same check: whether that held in each of the two. */ twice?: [boolean, boolean];
  verdict?: 'pass' | 'fail' | 'inconc'; build?: string; unproven?: true; /** The round is a run for delivery. */ together?: true; /** The case did not run in this round. */ absent?: true;
  finding?: { in_force?: string | null; actual?: string }; attribution?: string; /** The version of the pack under which the round was opened. */ pack?: string;
}
const plan = ({ sends, seeks = 'state up', also, described = '', twice }: Round) => ({ item: ITEM, slots: { plan: [{ data: { steps: [
  ...sends.map((line) => ({ object: 'dut0', method: 'cmd_config', args: [line], keywords: {}, description: described })),
  { object: 'host1', method: 'cmd', args: ['tail trace'], keywords: {} }, { object: 'dut0', method: 'cmd', args: ['show widget'], keywords: {}, description: described }, ...(twice ? [{ object: 'dut0', method: 'cmd', args: ['show gadget'], keywords: {} }] : [])],
expects: [...[seeks, ...(also ? [also.seeks] : [])].map((text) => ({ after: sends.length + 2, text })), ...(twice ? [{ after: sends.length + 3, text: seeks }] : [])] } }] } });
/** A runner log in the shape recorded on 2026-12-25: the words of a step in its heading, the command, and what a check searched under it. */
function log(round: Round): string {
  const { sends, seeks = 'state up', also, shows, verdict = 'fail', described = '', twice } = round, out: string[] = ['***********************    case discription    ***********************', 'Author         : case-compile@0', '***********************    case discription    ***********************'];
  let n = 2;
  for (const line of sends) out.push(`#######   step${n++}: ${described}`, `192.0.2.70 - sends command in config: ${line}`);
  out.push(`#######   step${n++}: `, 'host1 executes command: tail trace');
  const checks = [{ seeks, holds: twice?.[0] ?? (verdict === 'pass' || also?.holds === false) }, ...(also ? [also] : []), ...(twice ? [{ seeks, holds: twice[1] }] : [])], said = checks.map((one, at) => { const nth = checks.slice(0, at + 1).filter((other) => other.holds === one.holds).length; return one.holds ? `#### Success Num ${nth}: successed to find` : `#### Fail Num ${nth}: fail to find`; });
  // The runner counts the checks of a step too.
  const read = (command: string, from: number, to: number): string[] => [`#######   step${n + from}: ${described}`, `192.0.2.70 - sends command in enable: ${command}`, ...checks.slice(from, to).flatMap((one, at) => [`${said[from + at]} ${one.seeks} in : `, command, ...shows.split('\n'), 'DUT#'])], first = checks.length - (twice ? 1 : 0);
  out.push(...read('show widget', 0, first));
  if (twice) { n++; out.push(...read('show gadget', first, checks.length)); }
  out.push(`################# The failed check point num:   ${checks.filter((one) => !one.holds).length}   ####`, ...checks.map((one, at) => `${said[at]}: ${one.seeks}`), `#######   end case: ${AUTOID}`);
  return out.map((line, at) => `2026-12-25 08:00:${String(at % 60).padStart(2, '0')} ${line}`).join('\n');
}
const EXPECTED = '窗口打开后状态为 up', note = ({ finding, attribution, shows }: Round): CaseNote | undefined => (finding === undefined && attribution === undefined ? undefined
  : { judged: '合成判断', remedy: '合成下一步', attribution: (attribution ?? 'target_side') as never, ...(finding ? { defect_candidate: { repro: '合成复现', expected: EXPECTED, actual: shows, ...finding } } : {}) });
/** The rounds of a compile, each with what it ran and what its analysis kept, in a work folder that is the working directory for as long as the test runs. */
async function compile(t: TestContext, rounds: Round[]) {
  const root = await mkdtemp(join(tmpdir(), 'device-defect-')), dir = (n: number) => (n === 0 ? '.' : `${rounds[n]!.together ? 'deliver' : 'rework'}-${n}`), returns = (n: number) => join(dir(n), 'returns-1');
  t.after(async () => { process.chdir(HOME); await rm(root, { recursive: true, force: true }); });
  process.chdir(root);
  const put = async (file: string, value: unknown) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value)); };
  for (const [n, round] of rounds.entries()) {
    await put(join(dir(n), 'open-compile.json'), { build: round.build ?? 'b1' });
    if (round.pack) await put(join(dir(n), 'plan-run', 'run.json'), { pack: round.pack });
    if (!round.absent) await put(join(dir(n), 'plans-1', `${INDEX}.json`), plan(round));
    await put(join(returns(n), 'case', 'log.txt'), log(round));
    await put(join(returns(n), 'index.json'), { schema: 'device-returns@1', format: 3, run: `run_m${n}`, jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: [{ item: round.absent ? 'another' : AUTOID, verdict: round.verdict ?? 'fail', log: 'case/log.txt', sessions: {}, ...(round.unproven ? { unproven: ['held'] } : {}) }] }] });
    const kept = note(round);
    if (kept) await put(join(dir(n), 'notes', `${INDEX}.json`), { round: n + 1, cases: { [AUTOID]: kept } });
  }
  // The run that is back is in the history of a case only when its round has been reworked.
  const c = { k: '00', autoid: AUTOID, plan: { index: INDEX, item: ITEM }, prior: rounds.slice(0, -1).flatMap((round, n) => (round.absent || round.verdict === 'pass' ? [] : [{ plans: join(dir(n), 'prior-plans'), returns: returns(n), ...(note(round) ? { notes: join(dir(n), 'notes') } : {}) }])) };
  const state = { plan_dir: join(dir(rounds.length - 1), 'plan-run'), plan_history: rounds.slice(0, -1).map((_, n) => ({ run: `run_p${n}`, dir: join(dir(n), 'plan-run') })) };
  return { c, returns, state, dir };
}
const DOWN: Round = { sends: ['widget on'], shows: 'state down', finding: { in_force: 'state down' } }, AGAIN: Round = { ...DOWN, finding: undefined }, UP: Round = { ...AGAIN, verdict: 'pass', shows: 'state up' };
const said = async (t: TestContext, ...rounds: Round[]) => { const made = await compile(t, rounds), count = await countOf(made.state, made.c); return count && [count.defect.failed, count.defect.runs, count.behind, count.sent, count.last, nextOf(count)]; };

test('the runs of one plan are counted at the check that the finding speaks of, passes as well as failures, wherever and whenever they ran, and nobody is asked of any of them', async (t) => {
  const made = await compile(t, [UP, AGAIN, DOWN]), count = (await countOf(made.state, made.c))!;
  assert.deepEqual(count.defect, { expected: EXPECTED, actual: 'state down', in_force: 'state down', repro: '合成复现', runs: 3, failed: 2, returns: made.returns(2), plan: join('rework-2', 'plans-1', '00.json') });
  assert.deepEqual([count.complete, count.outside, count.failures, count.passed?.returns], [true, true, 2, made.returns(0)]);
  assert.deepEqual(await said(t, DOWN), [1, 1, 0, 0, 'failed', 'again']);
  assert.deepEqual(await said(t, DOWN, AGAIN), [2, 2, 1, 1, 'failed', 'again']);
  assert.deepEqual(await said(t, DOWN, UP, AGAIN, AGAIN), [3, 4, 3, 3, 'failed', 'defect'], 'the third failure at one check');
  // Words, other lines to the device and another check: the first is the same plan.
  assert.deepEqual(await said(t, { ...DOWN, described: '一句说明' }, { ...AGAIN, described: '换了一句说明' }), [2, 2, 1, 1, 'failed', 'again']);
  assert.deepEqual([await said(t, DOWN, { ...DOWN, sends: ['widget on fast'] }), await said(t, DOWN, { ...DOWN, seeks: 'state ready' })], Array(2).fill([1, 1, 0, 0, 'failed', 'again']));
  assert.equal(await said(t, DOWN, { ...UP, sends: ['widget cache on', 'widget on'] }), undefined, 'no run of the newest plan was laid on the device');
});

test('the place is the number of the step and of the check, so the same text looked for at two steps is two places', async (t) => {
  // The second one alone did not hold with the finding, and the first one alone in the run behind it.
  const count = async (...rounds: Round[]) => { const made = await compile(t, rounds), { defect, failures } = (await countOf(made.state, made.c))!; return [defect.failed, failures]; };
  assert.deepEqual([await count({ ...DOWN, twice: [true, false] }, { ...AGAIN, twice: [false, true] }), await count({ ...DOWN, twice: [true, false] }, { ...AGAIN, twice: [false, false] })], [[1, 2], [2, 2]]);
});

test('what says nothing of the device is left out and made up for by another run, and one that an analysis lays elsewhere ends the counting', async (t) => {
  const PASSING: Round = { ...AGAIN, shows: 'state odd', attribution: 'transient' };
  assert.deepEqual(await said(t, DOWN, PASSING, UP), [1, 2, 1, 2, 'passed', 'again'], 'transient');
  assert.deepEqual(await said(t, DOWN, { ...AGAIN, verdict: 'inconc' }, { ...AGAIN, unproven: true }, UP), [1, 2, 1, 3, 'passed', 'again'], 'no verdict, and one that the Hub cannot prove');
  assert.deepEqual(await said(t, { ...DOWN, build: 'b0' }, DOWN, UP), [1, 2, 1, 1, 'passed', 'again'], 'another build');
  // The run is not analysed, or its analysis came to nothing: at the same check it counts, and at another one too where nobody has said anything of it.
  assert.deepEqual([(await said(t, DOWN, { ...AGAIN, shows: 'state odd' }))!.at(-1), (await said(t, DOWN, { ...AGAIN, shows: 'state odd', attribution: 'unattributed' }))!.at(-1)], ['again', 'again']);
  const other = (more: Partial<Round>): Round => ({ ...AGAIN, also: { seeks: 'mode fast', holds: false }, ...more }), first: Round = { ...DOWN, also: { seeks: 'mode fast', holds: true } };
  assert.deepEqual([await said(t, first, other({})), await said(t, first, other({ attribution: 'unattributed' })), await said(t, first, other({ finding: { in_force: null } }))], [[1, 2, 1, 1, 'failed', 'again'], [1, 1, 0, 1, 'elsewhere', 'as_ever'], [1, 1, 0, 1, 'elsewhere', 'as_ever']]);
  assert.deepEqual((await said(t, first, other({ finding: { in_force: 'state down' } })))!.at(-1), 'again', 'on the device and complete: counted at its own check');
  for (const attribution of ['producer_error', 'author_input']) assert.deepEqual((await said(t, DOWN, UP, { ...AGAIN, shows: 'state odd', attribution }))!.slice(-2), ['elsewhere', 'as_ever']);
  // The same check with the lines of the finding counts, whatever its analysis says.
  assert.deepEqual((await said(t, DOWN, { ...AGAIN, attribution: 'transient' }))!.slice(-2), ['failed', 'again']);
});

test('an analysis without all three quotes starts nothing; behind a plan that ran again for one, passes count and end it as passed', async (t) => {
  const OLD: Round = { ...DOWN, finding: {} };
  assert.deepEqual([(await said(t, OLD))!.at(-1), (await said(t, { ...DOWN, finding: { in_force: null } }))!.at(-1), (await said(t, { ...AGAIN, attribution: 'target_side' }))!.at(-1)], ['as_ever', 'as_ever', 'as_ever']);
  assert.deepEqual(await said(t, OLD, UP), [1, 2, 1, 1, 'passed', 'again']);
  assert.deepEqual(await said(t, OLD, UP, UP, UP, UP), [1, 5, 4, 4, 'passed', 'passed']);
  assert.deepEqual(await said(t, OLD, UP, DOWN, UP), [2, 4, 3, 3, 'passed', 'again'], 'the first failure is the older one');
  assert.deepEqual(await said(t, OLD, UP, DOWN, UP, UP), [2, 5, 4, 4, 'passed', 'defect']);
  assert.equal((await said(t, OLD, AGAIN))!.at(-1), 'as_ever', 'it failed again, and the new analysis never came');
});

test('what another plan of the case did in between is none of the runs of this one, however many rounds that took', async (t) => {
  const OLD: Round = { ...DOWN, finding: {} }, OTHER: Round = { ...UP, sends: ['widget cache on', 'widget on'] };
  assert.deepEqual(await said(t, OLD, ...Array<Round>(5).fill(OTHER), DOWN), [2, 2, 1, 1, 'failed', 'again']);
  assert.deepEqual(await said(t, OLD, ...Array<Round>(5).fill(OTHER), DOWN, AGAIN), [3, 3, 2, 2, 'failed', 'defect']);
  assert.deepEqual((await said(t, DOWN, { ...OTHER, verdict: 'inconc' }, { ...AGAIN, verdict: 'inconc' }, UP))!.slice(3, 4), [2], 'of the two runs without a verdict that of the same plan is one of its runs');
});

const COUNT: Count = { defect: { expected: '', actual: '', repro: '', runs: 1, failed: 1, returns: '', plan: '' }, complete: true, outside: true, failures: 1, behind: 0, sent: 0, work: '', last: 'failed' }, PASSED = {} as Count['passed'];
const next = (failed: number, more: Partial<Count>) => nextOf({ ...COUNT, failures: failed, ...more, defect: { ...COUNT.defect, failed } });
test('three failures at one check end the case; with fewer at most four runs count behind the finding, and no plan is sent more than eight times in all', () => {
  assert.deepEqual([next(1, {}), next(2, { behind: 3, sent: 3, last: 'passed' }), next(3, { behind: 2 })], ['again', 'again', 'defect']);
  assert.deepEqual([next(2, { behind: 4, sent: 4, last: 'passed', passed: PASSED }), next(1, { behind: 4, sent: 4, last: 'passed', passed: PASSED })], ['defect', 'passed'], 'it comes and goes, or it came once');
  // Seven more were sent, and most of them said nothing.
  assert.deepEqual([next(1, { behind: 1, sent: 6, last: 'passed', passed: PASSED }), next(1, { behind: 1, sent: 7, last: 'left_out', passed: PASSED }), next(2, { behind: 1, sent: 7, last: 'left_out' }), next(1, { behind: 0, sent: 7, last: 'left_out' })], ['again', 'passed', 'defect', 'as_ever']);
  // One failure at each of two checks shows no defect, and passes behind them are passes. A failure is not the last word.
  assert.deepEqual([next(1, { failures: 2, behind: 4, sent: 4, last: 'passed', passed: PASSED }), next(1, { failures: 2, behind: 0, sent: 7, passed: PASSED })], ['passed', 'as_ever']);
  assert.deepEqual([next(3, { last: 'elsewhere' }), next(3, { complete: false })], ['as_ever', 'as_ever']);
});
// From the third review of 3.46.0 (2026-12-25): each new check that failed began the count anew, and one plan went to the devices fourteen times.
test('the limits hold for the plan and not for each check: a finding at another check begins no new eight runs', async (t) => {
  const also = (holds: boolean) => ({ also: { seeks: 'mode fast', holds } }), F: Round = { ...DOWN, ...also(true) }, G: Round = { ...DOWN, ...also(false) }, P: Round = { ...UP, ...also(true) }, N: Round = { ...AGAIN, ...also(true), verdict: 'inconc' };
  assert.deepEqual(await said(t, F, P, P, P, G, P, P), [1, 7, 2, 6, 'passed', 'again']);
  assert.deepEqual(await said(t, F, P, P, P, G, P, P, P), [1, 8, 3, 7, 'passed', 'passed']);
  assert.deepEqual(await said(t, F, G, P, P, P, P), [1, 6, 4, 5, 'passed', 'passed']);
  assert.deepEqual(await said(t, F, N, N, N, N, N, G, N), [1, 2, 0, 7, 'failed', 'as_ever'], 'eight were sent; a run without a verdict is not the last one that says something');
  assert.deepEqual((await said(t, F, G, F, P, P, P, P))!.slice(-1), ['defect'], 'the first check failed twice');
});

test('failures that came in runs for delivery alone show no defect, and count with the others once the plan fails in a run of its own', async (t) => {
  assert.deepEqual([next(5, { outside: false, behind: 4, last: 'passed', passed: PASSED }), next(2, { outside: false, behind: 1, sent: 7, last: 'passed', passed: PASSED })], ['passed', 'as_ever']);
  const TOGETHER: Round = { ...AGAIN, together: true };
  assert.deepEqual(await said(t, UP, { ...DOWN, together: true }, TOGETHER, TOGETHER), [3, 4, 0, 2, 'failed', 'again'], 'never by itself');
  assert.deepEqual((await said(t, DOWN, UP, UP, UP, UP, TOGETHER))!.slice(0, 2).concat((await said(t, DOWN, UP, UP, UP, UP, TOGETHER))!.slice(-1)), [2, 6, 'defect'], 'once by itself, and now with the others');
});

test('the program counts a failure by itself where the check was given the lines of the finding again and the device printed again what shows the function at work', async (t) => {
  const again = async (...rounds: Round[]) => { const made = await compile(t, rounds); return failedAgain(made.state, made.c, made.returns(rounds.length - 1)); };
  assert.equal(await again(DOWN, AGAIN), true);
  assert.deepEqual([await again(DOWN, { ...AGAIN, shows: 'state odd' }), await again({ ...DOWN, finding: { in_force: 'widget is on' } }, AGAIN), await again({ ...DOWN, finding: {} }, AGAIN), await again(DOWN, UP), await again(DOWN, { ...AGAIN, sends: ['widget on fast'] })], Array(5).fill(false), 'other lines, nothing that shows it at work, an older analysis, a pass, another plan');
  const ids = { ...DOWN, shows: 'session 8f3a91c2d4 port 50123 opened Dec 25 08:00:01 after 12 ms\nstate down' };
  assert.equal(await again(ids, { ...ids, finding: undefined, shows: 'session 11bb22cc33 port 60999 opened Dec 26 09:10:11 after 7 ms\nstate down' }), true, 'ids, ports and times are not compared');
  // An analysis names lines of the log, and those have the time before them and what the runner wrote between them. Nothing but its words is no output.
  const quoted = (actual: string): Round => ({ ...DOWN, finding: { actual, in_force: '2026-12-25 08:00:09 state down' } }), heading = '2026-12-25 08:00:07 192.0.2.70 - sends command in enable: show widget\n2026-12-25 08:00:08 #### Fail Num 1: fail to find state up in : ';
  assert.deepEqual([await again(quoted(`${heading}\n2026-12-25 08:00:09 show widget\n2026-12-25 08:00:10 state down`), AGAIN), await again(quoted(`${heading}\n2026-12-25 08:00:09 state odd`), AGAIN), await again(quoted(heading), AGAIN)], [true, false, false]);
  assert.deepEqual([standsIn('state 5', ['state 6']), standsIn('state 5', ['  state   5 ok']), standsIn('#', ['#'])], [false, true, false]);
  // How long something took is written in many ways.
  for (const [before, now] of [['up 15(s) idle', 'up 9(s) idle'], ['up 15 (secs)', 'up 7 (secs)'], ['up 1.5 s', 'up 12 s'], ['up 15 min', 'up 9 min']] as const) assert.equal(standsIn(before, [now]), true, before);
  assert.deepEqual([standsIn('sent 15(s)', ['sent 15(x)']), standsIn('port 15(s)', ['state 15(s)'])], [false, false]);
});

test('an analysis that was made after the rest of its round had been opened anew lies in the folder of that, and is found there', async (t) => {
  const made = await compile(t, [AGAIN, { ...DOWN, absent: true }]), run = { returns: made.returns(0), round: '.' }, bare = { ...made.c, prior: [] };
  assert.equal((await analysisOf(made.state, bare, run))?.defect_candidate?.expected, EXPECTED);
  const ran = await compile(t, [AGAIN, DOWN]);
  assert.equal(await analysisOf(ran.state, { ...ran.c, prior: [] }, { returns: ran.returns(0), round: '.' }), undefined, 'the case ran in the later round, and the analysis is of that run');
});

test('the report has of a case that passed how often its very plan had failed, or how often analyses had laid failures of other plans on the device', async (t) => {
  const before = async (...rounds: Round[]) => { const made = await compile(t, rounds); return failedBefore(made.state, made.c); }, OTHER: Round = { ...UP, sends: ['widget cache on', 'widget on'] };
  assert.deepEqual(await before(DOWN, UP), { runs: 2, failed: 1, same: { expected: EXPECTED, actual: 'state down' } });
  assert.deepEqual(await before(DOWN, { ...DOWN, sends: ['widget on fast'] }, OTHER), { runs: 3, failed: 2 });
  assert.deepEqual([await before(DOWN, { ...AGAIN, attribution: 'producer_error' }, OTHER), await before(AGAIN, OTHER), await before(OTHER, DOWN)], [undefined, undefined, undefined], 'a later analysis found the plan at fault, no analysis, no pass');
  const aside = await compile(t, [UP, DOWN]);
  assert.equal((await newestRun({ ...aside.state, whole_aside: ['run_m1'] }, aside.c))?.returns, aside.returns(0), 'what a run of all cases that was given up says is left aside');
});

// From the second review of 3.46.0 (2026-12-25): a defect that showed now and then had been called transient, and was delivered with half of its failures.
test('a failure that an analysis of an earlier version called transient counts where its check was given the lines of a finding, also of one without all quotes; under this version, or with other lines, it is left out', async (t) => {
  const pack = 'case-compile@3.44.1', first: Round = { ...DOWN, finding: {}, pack }, came = (more: Partial<Round>): Round => ({ ...AGAIN, attribution: 'transient', pack, ...more });
  assert.deepEqual(await said(t, first, came({}), UP, UP), [2, 4, 2, 3, 'passed', 'again']);
  for (const more of [{ shows: 'state odd' }, { pack: 'case-compile@3.46.0' }, { pack: undefined }]) assert.deepEqual(await said(t, first, came(more), UP, UP), [1, 3, 2, 3, 'passed', 'again'], JSON.stringify(more));
});

// From the fourth review of 3.46.0 (2026-12-25): the later ones of three older failures were taken for runs behind the first, and two passes after an update made the case one that had passed.
test('where no finding has all three quotes four passes have to come behind the last failure, not behind the first', async (t) => {
  const OLD: Round = { ...DOWN, finding: {} };
  assert.deepEqual(await said(t, OLD, OLD, OLD, UP, UP), [3, 5, 2, 4, 'passed', 'again']);
  assert.deepEqual(await said(t, OLD, OLD, OLD, UP, UP, UP, UP), [3, 7, 4, 6, 'passed', 'passed']);
  assert.deepEqual(await said(t, OLD, OLD, OLD, OLD, OLD, UP, UP, UP), [5, 8, 3, 7, 'passed', 'as_ever'], 'the runs are used up, and the closing of before stands');
});
