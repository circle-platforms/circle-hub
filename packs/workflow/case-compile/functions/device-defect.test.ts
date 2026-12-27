import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { analysisOf, blindFinding, countOf, failedAgain, failedBefore, nextOf, standingOf, standsIn, type Count } from './device-defect.ts';
import type { CaseNote } from './delivery.ts';
import { newestRun } from './plan-runs.ts';

const HOME = process.cwd(), AUTOID = '990000000000001000', INDEX = '00', ITEM = 'doc:1';
/** What the trace of the test host has where the function is at work: another output than the one that the failed check reads. */
const AT_WORK = 'widget answered w1';
interface Round {
  /** What the plan configures before it reads, what it looks for, and what the device showed. `also`: a second text it looks for in the same output, and whether that was there. */
  sends: string[]; seeks?: string; also?: { seeks: string; holds: boolean }; shows: string; described?: string; /** A second read behind the first one, with the same check: whether that held in each of the two. */ twice?: [boolean, boolean];
  verdict?: 'pass' | 'fail' | 'inconc'; build?: string; unproven?: true; /** The round is a run for delivery. */ together?: true; /** The case did not run in this round. */ absent?: true;
  finding?: { in_force?: string | null; actual?: string }; attribution?: string; /** The version of the pack under which the round was opened. */ pack?: string;
  /** What came back of the session of the device: all of it, or without what stands before the last command, or before the last one that configures. */ session?: 'whole' | 'cut' | 'part'; /** The log came back without the steps, and has the list at its end. */ lost?: true;
  /** The executor recorded a failure of its own, for a script that ended with an error. */ ended?: true; /** A part of the text of the check that the log has masked. */ masked?: string;
}
const plan = ({ sends, seeks = 'state up', also, described = '', twice }: Round) => ({ item: ITEM, slots: { plan: [{ data: { steps: [
  ...sends.map((line) => ({ object: 'dut0', method: 'cmd_config', args: [line], keywords: {}, description: described })),
  { object: 'host1', method: 'cmd', args: ['tail trace'], keywords: {} }, { object: 'dut0', method: 'cmd', args: ['show widget'], keywords: {}, description: described }, ...(twice ? [{ object: 'dut0', method: 'cmd', args: ['show gadget'], keywords: {} }] : [])],
expects: [{ after: sends.length + 1, text: 'answered' }, ...[seeks, ...(also ? [also.seeks] : [])].map((text) => ({ after: sends.length + 2, text })), ...(twice ? [{ after: sends.length + 3, text: seeks }] : [])] } }] } });
/** The session of the device in such a run. The end of one that is long comes back alone, and begins in the middle of a reply. */
const sessionOf = ({ sends, shows, session }: Round): string => { const part = ['', 'DUT#show widget', ...shows.split('\n'), 'DUT#'], left = session === 'part' ? [`DUT#${sends.at(-1)}`, ''] : []; return (session === 'cut' || session === 'part' ? ['(90000 characters before this line are left out)', 'gadget 41', 'gadget 42', ...left, ...part.slice(1)] : ['', ...sends.flatMap((line) => [`DUT#${line}`, '']), ...part.slice(1)]).join('\r\n'); };
/** A runner log in the shape recorded on 2026-12-25: the words of a step in its heading, the command, and what a check searched under it. */
function log(round: Round): string {
  const { sends, seeks = 'state up', also, shows, verdict = 'fail', described = '', twice } = round, out: string[] = ['***********************    case discription    ***********************', 'Author         : case-compile@0', '***********************    case discription    ***********************'];
  let n = 2;
  for (const line of sends) out.push(`#######   step${n++}: ${described}`, `192.0.2.70 - sends command in config: ${line}`);
  out.push(`#######   step${n++}: `, 'host1 executes command: tail trace', '#### Success Num 1: successed to find answered in : ', 'tail trace', AT_WORK, 'host1#'); n++;
  const checks = [{ seeks, holds: twice?.[0] ?? (verdict === 'pass' || also?.holds === false) }, ...(also ? [also] : []), ...(twice ? [{ seeks, holds: twice[1] }] : [])], said = checks.map((one, at) => { const nth = checks.slice(0, at + 1).filter((other) => other.holds === one.holds).length + Number(one.holds); return one.holds ? `#### Success Num ${nth}: successed to find` : `#### Fail Num ${nth}: fail to find`; });
  // The runner counts the checks of a step too.
  const read = (command: string, from: number, to: number): string[] => [`#######   step${n + from}: ${described}`, `192.0.2.70 - sends command in enable: ${command}`, ...checks.slice(from, to).flatMap((one, at) => [`${said[from + at]} ${one.seeks} in : `, command, ...shows.split('\n'), 'DUT#'])], first = checks.length - (twice ? 1 : 0);
  out.push(...read('show widget', 0, first));
  if (twice) { n++; out.push(...read('show gadget', first, checks.length)); }
  out.push(`################# The failed check point num:   ${checks.filter((one) => !one.holds).length}   ####`, ...checks.map((one, at) => `${said[at]}: ${one.seeks}`), `#######   end case: ${AUTOID}`);
  const lines = out.map((line, at) => `2026-12-25 08:00:${String(at % 60).padStart(2, '0')} ${line}`);
  if (round.ended) lines.splice(lines.findIndex((line) => line.includes('The failed check point num')), 0, '2026-12-25 08:00:30 #### Fail Num 9: fail to find Script ended well in : ', '2026-12-25 08:00:30 exit 1');
  if (round.masked) for (const [at, line] of lines.entries()) if (/(?:Fail|Success) Num/.test(line)) lines[at] = line.replaceAll(round.masked, '****');
  return (round.lost ? ['(90000 characters before this line are left out)', ...lines.slice(lines.findLastIndex((line) => line.includes('The failed check point num')))] : lines).join('\n');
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
    if (round.pack || round.session) await put(join(dir(n), 'plan-run', 'run.json'), { ...(round.pack ? { pack: round.pack } : {}), command_policy: { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [] } });
    if (round.session) { await put(join(dir(n), 'plan-run', 'sources', 'profile.json'), { allowed: [['dut0', 'cmd_config', 'device_cli'], ['dut0', 'cmd', 'device_cli'], ['host1', 'cmd', 'host_shell']].map(([object, method, role]) => ({ object, method, parameters: { line: role } })) }); await put(join(returns(n), 'case', 'dut0.txt'), sessionOf(round)); }
    if (!round.absent) await put(join(dir(n), 'plans-1', `${INDEX}.json`), plan(round));
    await put(join(returns(n), 'case', 'log.txt'), log(round));
    await put(join(returns(n), 'index.json'), { schema: 'device-returns@1', format: 3, run: `run_m${n}`, jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: [{ item: round.absent ? 'another' : AUTOID, verdict: round.verdict ?? 'fail', log: 'case/log.txt', sessions: round.session ? { 'dut0.txt': 'case/dut0.txt' } : {}, ...(round.unproven ? { unproven: ['held'] } : {}) }] }] });
    const kept = note(round);
    if (kept) await put(join(dir(n), 'notes', `${INDEX}.json`), { round: n + 1, cases: { [AUTOID]: kept } });
  }
  // The run that is back is in the history of a case only when its round has been reworked.
  const c = { k: '00', autoid: AUTOID, plan: { index: INDEX, item: ITEM }, prior: rounds.slice(0, -1).flatMap((round, n) => (round.absent || round.verdict === 'pass' ? [] : [{ plans: join(dir(n), 'prior-plans'), returns: returns(n), ...(note(round) ? { notes: join(dir(n), 'notes') } : {}) }])) };
  const state = { plan_dir: join(dir(rounds.length - 1), 'plan-run'), plan_history: rounds.slice(0, -1).map((_, n) => ({ run: `run_p${n}`, dir: join(dir(n), 'plan-run') })) };
  return { c, returns, state, dir };
}
const DOWN: Round = { sends: ['widget on'], shows: 'state down', finding: { in_force: AT_WORK } }, AGAIN: Round = { ...DOWN, finding: undefined }, UP: Round = { ...AGAIN, verdict: 'pass', shows: 'state up' };
const said = async (t: TestContext, ...rounds: Round[]) => { const made = await compile(t, rounds), count = await countOf(made.state, made.c); return count && [count.defect.failed, count.defect.runs, count.behind, count.sent, count.last, nextOf(count)]; };

test('another device session cannot replace the missing configuration session', async t => {
  const { state, c, returns } = await compile(t, [{ ...DOWN, session: 'whole' }]);
  const path = join(returns(0), 'index.json'), index = JSON.parse(await readFile(path, 'utf8'));
  index.jobs[0].rows[0].sessions = { 'alias_192.0.2.99.txt': 'case/dut0.txt' };
  await writeFile(path, JSON.stringify(index));
  assert.equal((await countOf(state, c))?.defect.failed, 1, 'a different address can be an alias');
  const file = join(returns(0), 'case/log.txt');
  await writeFile(file, (await readFile(file, 'utf8')) + '\n192.0.2.71 - sends command in enable: show other');
  index.jobs[0].rows[0].sessions = { 'peer_192.0.2.71.txt': 'case/dut0.txt' };
  await writeFile(path, JSON.stringify(index));
  assert.equal(await countOf(state, c), undefined);
  index.jobs[0].rows[0].sessions = { 'other.txt': 'case/other.txt' };
  await writeFile(join(returns(0), 'case/other.txt'), 'peer# show gadget\nready\npeer#');
  await writeFile(path, JSON.stringify(index));
  assert.equal(await countOf(state, c), undefined);
});

test('the runs of one plan are counted at the check that the finding speaks of, passes as well as failures, wherever and whenever they ran, and nobody is asked of any of them', async (t) => {
  const made = await compile(t, [UP, AGAIN, DOWN]), count = (await countOf(made.state, made.c))!;
  assert.deepEqual(count.defect, { expected: EXPECTED, actual: 'state down', in_force: AT_WORK, repro: '合成复现', runs: 3, failed: 2, returns: made.returns(2), plan: join('rework-2', 'plans-1', '00.json') });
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
  assert.deepEqual((await said(t, first, other({ finding: { in_force: AT_WORK } })))!.at(-1), 'again', 'on the device and complete: counted at its own check');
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
  assert.deepEqual([await again(DOWN, { ...AGAIN, shows: 'state odd' }), await again({ ...DOWN, finding: { in_force: 'widget answered w9' } }, AGAIN), await again({ ...DOWN, finding: {} }, AGAIN), await again(DOWN, UP), await again(DOWN, { ...AGAIN, sends: ['widget on fast'] })], Array(5).fill(false), 'other lines, nothing that shows it at work, an older analysis, a pass, another plan');
  const ids = { ...DOWN, shows: 'session 8f3a91c2d4 port 50123 opened Dec 25 08:00:01 after 12 ms\nstate down' };
  assert.equal(await again(ids, { ...ids, finding: undefined, shows: 'session 11bb22cc33 port 60999 opened Dec 26 09:10:11 after 7 ms\nstate down' }), true, 'ids, ports and times are not compared');
  // An analysis names lines of the log, and those have the time before them and what the runner wrote between them. Nothing but its words is no output.
  const quoted = (actual: string): Round => ({ ...DOWN, finding: { actual, in_force: `2026-12-25 08:00:09 ${AT_WORK}` } }), heading = '2026-12-25 08:00:07 192.0.2.70 - sends command in enable: show widget\n2026-12-25 08:00:08 #### Fail Num 1: fail to find state up in : ';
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
  // Its failure shows nothing of the device, and nobody has changed the plan since.
  assert.deepEqual([await before({ ...DOWN, session: 'cut' }, UP), await before({ ...DOWN, sends: ['widget on fast'] }, { ...DOWN, session: 'cut' }, UP)], Array(2).fill({ runs: 2, failed: 1, same: { expected: EXPECTED, actual: 'state down' } }));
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

// Matrix row 761 (2026-12-26): 3.48.0 took the error of a client as what the device answered, from the session of the host, and as what shows the function at work, from the log. The plan was at fault, and three such runs would have ended its case as a defect of the device.
test('a finding that an earlier version kept with what failed as what shows the function at work ends no case and counts nothing by itself; one that names another output does', async (t) => {
  const error = ['Traceback (most recent call last):', '  File "ask.py", line 9, in <module>', 'ConnectionError'], pack = 'case-compile@3.48.0', stamped = (lines: string[]): string => lines.map((line) => `2026-12-25 08:00:09 ${line}`).join('\n');
  const kept = (in_force: string): Round => ({ ...DOWN, pack, shows: [...error, '[脚本以退出码 1 结束]'].join('\n'), finding: { actual: ['python3 <internal-path> run 1-33cf3446 90 ask.py w1', ...error, '[ask.py exit 1, call 1-33cf3446]'].join('\n'), in_force } });
  const again = async (...rounds: Round[]) => { const made = await compile(t, rounds); return failedAgain(made.state, made.c, made.returns(rounds.length - 1)); }, after = { ...AGAIN, shows: kept('').shows };
  for (const [what, in_force] of [['the output that failed', stamped([...error, '[脚本以退出码 1 结束]'])], ['a part of it', stamped(error.slice(2))], ['the same from the session', [...error, '[ask.py exit 1, call 1-33cf3446]'].join('\n')], ['its lines joined to one', error.join('  ')]] as const) {
    const made = await compile(t, [kept(in_force)]), count = (await countOf(made.state, made.c))!;
    assert.deepEqual([count.complete, 'in_force' in count.defect, nextOf(count)], [false, false, 'as_ever'], what);
    assert.deepEqual([(await said(t, ...Array<Round>(4).fill(kept(in_force))))!.at(-1), await again(kept(in_force), after)], ['as_ever', false], `${what}: however often it comes back, and a new analysis is asked for`);
  }
  assert.equal((await said(t, kept(stamped([AT_WORK])), after, after))!.at(-1), 'defect', 'what the test host printed at another step');
  // Another line of the output that the check read, from the session: the log has it with the time before it, or came back without that place.
  const of = async (round: Partial<Round>): Promise<boolean> => { const made = await compile(t, [{ ...DOWN, pack, shows: 'age 12\nstate down', finding: { actual: 'state down', in_force: 'age 12' }, ...round }]); return (await countOf(made.state, made.c))!.complete; };
  assert.deepEqual([await of({}), await of({ session: 'whole', lost: true }), await of({ session: 'whole', lost: true, finding: { actual: 'state down', in_force: AT_WORK } })], [false, false, true]);
});

test('a failure that the executor recorded for itself beside the checks of the plan leaves the run among those that count, and so does a check whose text the log has masked', async (t) => {
  const ended: Round = { ...DOWN, ended: true }, again: Round = { ...AGAIN, ended: true };
  assert.deepEqual([await said(t, ended), await said(t, ended, again, again)], [[1, 1, 0, 0, 'failed', 'again'], [3, 3, 2, 2, 'failed', 'defect']]);
  const secret: Round = { ...DOWN, seeks: 'token=abc12', masked: 'abc12' };
  assert.deepEqual(await said(t, secret, { ...secret, finding: undefined }, { ...secret, finding: undefined }), [3, 3, 2, 2, 'failed', 'defect']);
});

// Matrix row 794 (2026-12-26): the runs of a true defect that comes and goes, with the session of its second failure taken out, came to a pass.
test('a failure without the replies to the configuring commands is none of those that count, and no pass covers it: the plan runs on until another run tells, at most eight times', async (t) => {
  const SEEN: Round = { ...DOWN, session: 'whole' }, gone: Round = { ...AGAIN, session: 'cut' }, ok: Round = { ...UP, session: 'whole' }, more: Round = { ...AGAIN, session: 'whole' };
  assert.deepEqual(await said(t, SEEN, ok, ok, ok, ok), [1, 5, 4, 4, 'passed', 'passed'], 'without such a run the case has passed');
  assert.deepEqual(await said(t, SEEN, gone, ok, ok, ok, ok), [1, 5, 4, 5, 'passed', 'again']);
  assert.deepEqual(await said(t, gone, SEEN, ok, ok, ok, ok), [1, 5, 4, 4, 'passed', 'again'], 'also where it came first');
  assert.deepEqual(await said(t, SEEN, gone, ok, ok, ok, ok, more), [2, 6, 5, 6, 'failed', 'defect'], 'the device did it again');
  assert.deepEqual((await said(t, SEEN, gone, ok, ok, ok, ok, ok, ok))!.at(-1), 'as_ever', 'no more runs, and nobody can say that it passed');
  assert.deepEqual((await said(t, SEEN, gone, gone, gone, gone, gone, gone, ok))!.at(-1), 'as_ever', 'nor does one pass behind six of them');
  // With another output it says nothing of the finding, and an analysis that lays it on the plan has its word as ever.
  assert.deepEqual((await said(t, SEEN, { ...gone, shows: 'state odd' }, ok, ok, ok, ok))!.at(-1), 'passed');
  assert.deepEqual((await said(t, SEEN, { ...gone, attribution: 'producer_error' }, ok, ok, ok, ok))!.at(-1), 'passed');
});

test('a run of which the replies to the configuring commands did not come back shows no defect of the device, whatever its analysis says; one of the same plan with a whole record counts as ever', async (t) => {
  const BLIND: Round = { ...DOWN, session: 'cut' }, SEEN: Round = { ...DOWN, session: 'whole' }, next = { ...AGAIN, session: 'whole' } as const, gone = { ...AGAIN, session: 'cut' } as const;
  assert.deepEqual([await said(t, BLIND), await said(t, BLIND, gone, BLIND)], [undefined, undefined], 'none of them counts');
  assert.deepEqual(await said(t, BLIND, SEEN), [1, 1, 0, 1, 'failed', 'again'], 'the count begins with the run that shows it, and the one before is among the eight that are sent');
  assert.deepEqual([(await said(t, BLIND, SEEN, next))!.at(-1), await said(t, BLIND, SEEN, next, next)], ['again', [3, 3, 2, 3, 'failed', 'defect']]);
  assert.deepEqual([await said(t, SEEN, gone), await said(t, SEEN, gone, next, next)], [[1, 1, 0, 1, 'left_out', 'again'], [3, 3, 2, 3, 'failed', 'defect']], 'behind the finding it is made up for by another run');
  assert.deepEqual((await said(t, SEEN, { ...gone, attribution: 'producer_error' }))!.slice(-2), ['elsewhere', 'as_ever'], 'that the plan is at fault does not hang on it');
  const of = async <T>(ask: (state: Parameters<typeof countOf>[0], c: Parameters<typeof countOf>[1], returns: string) => Promise<T>, ...rounds: Round[]) => { const made = await compile(t, rounds); return ask(made.state, made.c, made.returns(rounds.length - 1)); };
  assert.deepEqual([await of(failedAgain, SEEN, next), await of(failedAgain, SEEN, gone), await of(failedAgain, BLIND, next)], [true, false, false], 'such a run is analysed');
  assert.deepEqual([await of(blindFinding, BLIND), await of(blindFinding, SEEN), await of(blindFinding, gone), await of(blindFinding, BLIND, { ...UP, session: 'whole' })], [true, false, false, false], 'the report says it of a finding alone');
});

test('a plan of whose runs none counts runs again for the replies to its configuring commands: twice at most, and once where the replies to the same steps are missing again', async (t) => {
  const MORE: Round = { ...DOWN, sends: ['gadget on', 'widget on'], session: 'cut' }, LESS: Round = { ...MORE, session: 'part' };
  const next = async (...rounds: Round[]) => { const made = await compile(t, rounds), count = await standingOf(made.state, made.c); return count && [count.last, count.sent, nextOf(count)]; };
  assert.deepEqual([await next(MORE), await next(MORE, MORE)], [['blind', 0, 'again'], ['blind', 1, 'as_ever']]);
  assert.deepEqual([await next(MORE, LESS), await next(MORE, LESS, MORE)], [['blind', 1, 'again'], ['blind', 2, 'as_ever']], 'the replies to other steps are missing each time');
});
