import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { comparisonsOf, confirmation, defectOf, failedThere, findingOf, goneAround, holds, keepComparison, laidElsewhere, noteIn, notConfirmed, twoPlans, unasked } from './device-defect.ts';
import { newestRun, placeOf, runsAt } from './failure-place.ts';
import { comparisonProblem, writeComparisonTask } from './plan-comparison.ts';
import type { CaseNote } from './delivery.ts';

const HOME = process.cwd(), AUTOID = '990000000000001000', INDEX = '00', ITEM = 'doc:1';
interface Round {
  /** What the plan configures before it reads, whether it waits, what it looks for, and what the device showed. `also`: a second text it looks for in the same output, and whether that was there. */
  sends: string[]; wait?: true; seeks?: string; also?: { seeks: string; holds: boolean }; shows: string; described?: string; read?: string;
  verdict?: 'pass' | 'fail' | 'inconc'; build?: string; unproven?: true; late?: true; /** The round is a run for delivery. */ together?: true;
  finding?: { in_force?: string | null }; attribution?: string;
}
const plan = ({ sends, wait, seeks = 'state up', also, described = '', read = 'show widget' }: Round) => ({ item: ITEM, slots: { plan: [{ data: { steps: [
  ...sends.map((line) => ({ object: 'dut0', method: 'cmd_config', args: [line], keywords: {}, description: described })),
  { object: 'host1', method: 'cmd', args: ['tail trace'], keywords: {} }, ...(wait ? [{ object: 'time', method: 'sleep', args: [3], keywords: {} }] : []),
  { object: 'dut0', method: 'cmd', args: [read], keywords: {}, description: described }],
expects: [seeks, ...(also ? [also.seeks] : [])].map((text) => ({ after: sends.length + 2 + (wait ? 1 : 0), text })) } }] } });
/** A runner log in the shape recorded on 2026-12-25: the words of a step in its heading, the command, and what a check searched under it. */
function log(round: Round): string {
  const { sends, wait, seeks = 'state up', also, shows, verdict = 'fail', described = '', read = 'show widget' } = round, out: string[] = ['***********************    case discription    ***********************', 'Author         : case-compile@0', '***********************    case discription    ***********************'];
  let n = 2;
  for (const line of sends) out.push(`#######   step${n++}: ${described}`, `192.0.2.70 - sends command in config: ${line}`);
  out.push(`#######   step${n++}: `, 'host1 executes command: tail trace');
  if (wait) out.push(`#######   step${n++}: 等 3 秒`);
  const checks = [{ seeks, holds: verdict === 'pass' }, ...(also ? [also] : [])], said = checks.map((one, at) => { const nth = checks.slice(0, at + 1).filter((other) => other.holds === one.holds).length; return one.holds ? `#### Success Num ${nth}: successed to find` : `#### Fail Num ${nth}: fail to find`; });
  out.push(`#######   step${n}: ${described}`, `192.0.2.70 - sends command in enable: ${read}`, ...checks.flatMap((one, at) => [`${said[at]} ${one.seeks} in : `, read, ...shows.split('\n'), 'DUT#']));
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
    await put(join(dir(n), 'plans-1', `${INDEX}.json`), plan(round));
    await put(join(returns(n), 'case', 'log.txt'), log(round));
    await put(join(returns(n), 'index.json'), { schema: 'device-returns@1', format: 3, run: `run_m${n}`, jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: [{ item: AUTOID, verdict: round.verdict ?? 'fail', log: 'case/log.txt', sessions: {}, ...(round.unproven ? { unproven: ['held'] } : {}) }] }] });
    const kept = note(round);
    if (kept) await put(join(dir(n), 'notes', `${INDEX}.json`), { round: n + 1, cases: { [AUTOID]: kept } });
  }
  const planDir = join(dir(rounds.length - 1), 'plan-run');
  await put(join(planDir, 'run.json'), { command_policy: { schema: 'command-policy@1', inverse_rules: [], read_only: ['/commands/show'] } });
  await put(join(planDir, 'sources', 'profile.json'), { allowed: [{ object: 'host1', method: 'cmd', parameters: { command: 'host_shell' } }, { object: 'dut0', method: 'cmd', parameters: { command: 'device_cli' } }] });
  const c = { k: '00', autoid: AUTOID, plan: { index: INDEX, item: ITEM }, prior: rounds.map((round, n) => ({ plans: join(dir(n), 'prior-plans'), returns: returns(n), ...(note(round) ? { notes: join(dir(n), 'notes') } : {}) })) };
  return { c, returns, state: { plan_dir: planDir, plan_history: rounds.slice(0, -1).map((_, n) => ({ run: `run_p${n}`, dir: join(dir(n), 'plan-run') })) } };
}
const DOWN: Round = { sends: ['widget on'], shows: 'state down', finding: { in_force: 'widget is on' } };
const failures = async (made: Awaited<ReturnType<typeof compile>>, n: number, anew?: string) => { const place = await placeOf(made.state, made.c, made.returns(n)); return place && (await runsAt(made.state, made.c, place, async (run) => run.returns === anew)).map((run) => [run.returns, run.failed]); };

test('runs failed at the same place where the same checks did not hold behind the same lines to the devices, whatever else the writers changed', async (t) => {
  const made = await compile(t, [DOWN, { ...DOWN, described: '换了一句说明', wait: true }, { ...DOWN, sends: ['widget on', 'show widget'], shows: 'state unknown' }, { ...DOWN, sends: ['widget on fast'] }, { ...DOWN, seeks: 'state ready' }]);
  assert.deepEqual(await failures(made, 0), [0, 1, 2].map((n) => [made.returns(n), true]), 'words, a wait and one more read');
  assert.deepEqual([await failures(made, 3), await failures(made, 4)], [3, 4].map((n) => [[made.returns(n), true]]), 'another line to the device, and another check');
  assert.deepEqual(await failures(made, 0, made.returns(1)), [[made.returns(2), true]], 'the count begins anew behind a run');
  // A check that held in one of two runs of a plan does not make two places of them.
  const more = await compile(t, [{ ...DOWN, also: { seeks: 'mode fast', holds: true } }, { ...DOWN, also: { seeks: 'mode fast', holds: false } }]);
  assert.deepEqual([await failures(more, 0), await failures(more, 1)], [[[more.returns(0), true], [more.returns(1), true]], [[more.returns(0), false], [more.returns(1), true]]]);
});

test('a run that passed at the place counts among those that came there, and one on another build, without a proof or without a verdict does not', async (t) => {
  const made = await compile(t, [{ ...DOWN, build: 'b0' }, DOWN, { ...DOWN, verdict: 'pass', shows: 'state up' }, { ...DOWN, unproven: true }, { ...DOWN, verdict: 'inconc' }, DOWN]);
  assert.deepEqual(await failures(made, 5), [[made.returns(1), true], [made.returns(2), false], [made.returns(5), true]]);
  assert.equal((await newestRun(made.state, made.c))?.returns, made.returns(5));
  assert.equal((await newestRun({ ...made.state, whole_aside: ['run_m5'] }, made.c))?.returns, made.returns(2), 'what a run of all cases that was given up says is left aside');
});

test('what fails only in runs for delivery, while the case passes in its own rounds, is no failure at the place; where it has failed there by itself too, each of them is one', async (t) => {
  const PASSES: Round = { ...DOWN, verdict: 'pass', shows: 'state up', finding: undefined }, TOGETHER: Round = { ...DOWN, together: true };
  const beside = await compile(t, [PASSES, TOGETHER, TOGETHER, TOGETHER]), shown = async (...rounds: Round[]) => { const made = await compile(t, rounds); return (await defectOf(made.state, made.c, made.returns(rounds.length - 1), note(DOWN)))?.failed; };
  assert.deepEqual(await failures(beside, 3), [[beside.returns(0), false]]);
  assert.deepEqual([await shown(PASSES, TOGETHER, TOGETHER, TOGETHER), await shown(DOWN, PASSES, TOGETHER, TOGETHER), await shown(TOGETHER, TOGETHER, TOGETHER)], [undefined, 3, 3], 'the last plan has never passed by itself');
});

test('the third failure at the same place ends the case, with a finding that shows the function in force, and an analysis that lays it elsewhere begins the count anew', async (t) => {
  const made = await compile(t, [DOWN, { ...DOWN, verdict: 'pass', shows: 'state up' }, DOWN, DOWN]), ask = (n: number, from: CaseNote | undefined = note(DOWN)) => defectOf(made.state, made.c, made.returns(n), from);
  assert.deepEqual(await ask(3), { expected: EXPECTED, actual: 'state down', in_force: 'widget is on', repro: '合成复现', runs: 4, failed: 3, returns: made.returns(3), plan: join('rework-3', 'plans-1', '00.json') });
  assert.deepEqual([await ask(3, note({ ...DOWN, finding: { in_force: null } })), await ask(3, note({ ...DOWN, finding: {} })), await ask(3, note({ ...DOWN, attribution: 'transient' })), await defectOf(made.state, made.c, made.returns(3), undefined)], [undefined, undefined, undefined, undefined]);
  assert.deepEqual([await unasked(made.state, made.c, made.returns(3), note({ ...DOWN, finding: {} })), await unasked(made.state, made.c, made.returns(3), note({ ...DOWN, finding: { in_force: null } }))], [true, false], 'an analysis from before the question is made once more, one that had no answer is not');
  assert.deepEqual(['target_side', 'producer_error', 'author_input', 'transient', 'unattributed', 'data_gap'].map((attribution) => laidElsewhere(note({ ...DOWN, attribution }))), [false, true, true, false, false, false]);
  assert.deepEqual([holds(findingOf(await noteIn(made.c, 'notes'))), findingOf(note({ ...DOWN, attribution: 'producer_error' }))], [true, undefined]);
  // The notes of the runs say where the count begins, also where the state is one of a pack that had no such count.
  const anew = await compile(t, [DOWN, { ...DOWN, attribution: 'producer_error' }, DOWN, DOWN]);
  assert.deepEqual([await defectOf(anew.state, anew.c, anew.returns(3), note(DOWN)), await defectOf(anew.state, { ...anew.c, prior: [] }, anew.returns(3), note(DOWN))], [undefined, undefined]);
});

test('a plan that passes without coming to the place is asked about once, and what is said of the two plans has to stand on a step in which they differ', async (t) => {
  const made = await compile(t, [DOWN, DOWN, { ...DOWN, sends: ['widget cache on', 'widget on'], verdict: 'pass', shows: 'state up' }]), two = (await twoPlans(made.state, made.c))!;
  assert.deepEqual([two.first.returns, two.second.returns, two.answer], [made.returns(1), made.returns(2), undefined]);
  const task = await writeComparisonTask(made.c, two, { author: { title: '合成用例', lines: [{ text: '打开窗口', expected: [EXPECTED] }] }, path: ['合成脑图', '窗口'], decided: [], dir: join('tasks', 'compare', '00-1'), workDir: '/work', type: 'case-compile:plan-reader' });
  const text = await readFile(task.file, 'utf8'), files = await Promise.all(['first-plan', 'first-output', 'second-plan', 'second-output'].map((name) => readFile(join('tasks', 'compare', '00-1', `${name}.txt`), 'utf8')));
  assert.ok(text.includes(EXPECTED) && text.includes('check "state up"') && text.includes('state down') && text.includes('widget cache on'), text);
  assert.doesNotMatch([text, ...files].join('\n'), /defect|target_side|合成判断|合成复现|合成下一步/, 'nothing of what the analysis found');
  const problem = (quote: string) => comparisonProblem(two, { verdict: 'no_longer_tested', quote });
  assert.deepEqual([await problem('widget cache on'), await comparisonProblem(two, { verdict: 'still_tested' })], [null, null]);
  assert.match((await problem('widget cache off'))!, /does not stand so in either/);
  assert.match((await problem('dut0.cmd_config: widget on'))!, /stands in both plans/);
  assert.match((await problem(''))!, /quote is empty/);
  const answer = { failed: made.returns(1), passed: made.returns(2), plan: two.plan };
  assert.equal(await goneAround(made.state, made.c), undefined);
  await keepComparison(made.c, { ...answer, verdict: 'no_longer_tested', step: 'step 1', quote: 'widget cache on', reason: '合成说明' });
  assert.deepEqual(await goneAround(made.state, made.c), { expected: EXPECTED, actual: 'state down', in_force: 'widget is on', repro: '合成复现', runs: 2, failed: 2, returns: made.returns(1), plan: join('rework-1', 'plans-1', '00.json'), passed_later: { returns: made.returns(2), plan: join('rework-2', 'plans-1', '00.json'), step: 'step 1', quote: 'widget cache on', reason: '合成说明' } });
  await keepComparison(made.c, { ...answer, verdict: 'still_tested' });
  assert.deepEqual([await twoPlans(made.state, made.c), await goneAround(made.state, made.c), (await comparisonsOf(made.c)).length], [undefined, undefined, 2], 'the last answer on the two counts, and nobody is asked again');
});

test('two plans are compared only where the finding on the first one shows the function in force, and where the place has not held in another run of it', async (t) => {
  const AROUND: Round = { ...DOWN, sends: ['widget cache on', 'widget on'], verdict: 'pass', shows: 'state up' }, answered = async (rounds: Round[]) => {
    const made = await compile(t, rounds), two = await twoPlans(made.state, made.c), first = made.returns(rounds.length - 2);
    await keepComparison(made.c, { failed: first, passed: made.returns(rounds.length - 1), plan: two?.plan ?? '', verdict: 'no_longer_tested', step: 'step 1', quote: 'widget cache on', reason: '合成说明' });
    return [two && holds(two.finding), (await goneAround(made.state, made.c))?.failed];
  };
  assert.deepEqual([await answered([DOWN, AROUND]), await answered([{ ...DOWN, finding: { in_force: null } }, AROUND]), await answered([{ ...DOWN, finding: {} }, AROUND]), await answered([{ ...DOWN, verdict: 'pass', shows: 'state up' }, DOWN, AROUND])], [[true, 1], [undefined, undefined], [false, undefined], [undefined, undefined]]);
});

test('a plan that runs again to confirm a defect ends the case with its third failure at the place, whatever anybody says of these runs, and where it does not fail there the later plan stands', async (t) => {
  const AROUND: Round = { ...DOWN, sends: ['widget cache on', 'widget on'], verdict: 'pass', shows: 'state up' }, says = async (...then: Round[]) => {
    const made = await compile(t, [DOWN, AROUND, ...then]), again = { failed: made.returns(0), passed: made.returns(1), plan: join('rework-1', 'plans-1', '00.json') };
    await keepComparison(made.c, { failed: again.failed, passed: again.passed, plan: 'p', verdict: 'no_longer_tested', step: 'step 1', quote: 'widget cache on', reason: '合成说明' });
    const said = await confirmation(made.state, { ...made.c, prior: made.c.prior.slice(0, 1) }, again, made.returns(then.length + 1));
    if (said === undefined) { await notConfirmed(made.c, again); assert.equal((await comparisonsOf(made.c)).at(-1)!.verdict, 'not_confirmed'); }
    return said;
  };
  assert.equal(await says(DOWN), 'again');
  assert.deepEqual(await says(DOWN, DOWN), { expected: EXPECTED, actual: 'state down', in_force: 'widget is on', repro: '合成复现', runs: 3, failed: 3, returns: join('rework-3', 'returns-1'), plan: join('rework-3', 'plans-1', '00.json'), analysed: 'returns-1', passed_later: { returns: join('rework-1', 'returns-1'), plan: join('rework-1', 'plans-1', '00.json'), step: 'step 1', quote: 'widget cache on', reason: '合成说明' } });
  // The same checks failed behind the same lines: an analysis that takes the setting of the later plan for the one that this plan lacks changes nothing of that.
  assert.deepEqual([await says({ ...DOWN, finding: undefined }), await says({ ...DOWN, attribution: 'producer_error' }), (await says({ ...DOWN, attribution: 'producer_error' }, DOWN) as { failed: number }).failed], ['again', 'again', 3]);
  assert.deepEqual([await says({ ...DOWN, verdict: 'pass', shows: 'state up' }), await says({ ...DOWN, seeks: 'state ready' })], [undefined, undefined]);
  assert.deepEqual([await says({ ...DOWN, verdict: 'inconc' }), await says({ ...DOWN, unproven: true })], ['silent', 'silent'], 'a run without a verdict, and one that the Hub cannot prove');
});

test('a wait or a read that the later plan has shows no difference, and a read that the first one checked does', async (t) => {
  const made = await compile(t, [{ ...DOWN, read: 'show gadget' }, { ...DOWN, sends: ['widget on', 'widget fast'], wait: true, verdict: 'pass', shows: 'state up' }]), two = (await twoPlans(made.state, made.c))!;
  const problem = (quote: string) => comparisonProblem(two, { verdict: 'no_longer_tested', quote }), waits = /only waits or reads/;
  assert.match((await problem('time.sleep'))!, waits);
  assert.match((await problem('dut0.cmd: show widget'))!, waits);
  assert.deepEqual([await problem('dut0.cmd: show gadget'), await problem('dut0.cmd_config: widget fast')], [null, null]);
});

test('a plan that passes at the place itself went around nothing, and the report has how often it had failed there', async (t) => {
  const PASSES: Round = { ...DOWN, verdict: 'pass', shows: 'state up', finding: undefined }, made = await compile(t, [DOWN, DOWN, PASSES]);
  assert.deepEqual([await twoPlans(made.state, made.c), await failedThere(made.state, made.c)], [undefined, { runs: 3, failed: 2, expected: EXPECTED, actual: 'state down' }]);
  // The device was right where a wait put the case right, and where a later analysis found the plan at fault.
  for (const rounds of [[DOWN, { ...PASSES, wait: true as const }], [DOWN, { ...DOWN, attribution: 'producer_error' }, PASSES]]) { const right = await compile(t, rounds); assert.deepEqual([await twoPlans(right.state, right.c), await failedThere(right.state, right.c)], [undefined, undefined]); }
  const other = await compile(t, [{ ...DOWN, finding: undefined, attribution: 'producer_error' }, { ...DOWN, verdict: 'pass', shows: 'state up' }]);
  assert.equal(await failedThere(other.state, other.c), undefined, 'no analysis had laid it on the device');
});
