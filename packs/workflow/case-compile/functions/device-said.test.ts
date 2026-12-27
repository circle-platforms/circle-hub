import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { BriefKnowledge } from './authoring-brief.ts';
import { compileRuns, newestVerdicts, passShowsNothing, pastOutputs, returnsDigest, stepsOfLog, type CaseRun } from './device-runs.ts';
import { beforeThisCompile, deviceSaid, passedRuns, repliesToReads, runsListed, runsOfCase } from './device-said.ts';
import { DEVICE_HISTORY_SCHEMA } from './device-history.ts';

const at = (time: string, ...lines: string[]): string => lines.map((line) => `2026-12-19 ${time} ${line}`).join('\n');
/** A runner log in the shape recorded on 2026-12-19: the answer stands under each check that searched it, once for every check. */
const logOf = (time: string, setup: string, request: string, hits: number): string => [
  at(time, '192.0.2.70 - sends command in config: system time 7 49 7', '***********************    case discription    ***********************', 'Author         : case-compile@3.30.33', '#######   step2: set up', `192.0.2.70 - sends command in config: ${setup}`),
  at(time, '#######   step3: ask', 'success to login client1', `client1 executes command: ${request}`, '#### Success Num 1: successed to find 200 in : ', request, 'HTTP 200', 'client1# '),
  at(time, '#######   step4: read', '192.0.2.70 - sends command in enable: show widget stats "w1"', ...['hits', 'pool'].flatMap((text, n) => [`#### Success Num ${n + 2}: successed to find ${text} in : `, 'show widget stats "w1"', 'hits of w1: ' + hits, `INFO 2026 Dec 19 ${time} pool of w1 is up, port ${10_000 + hits}`, 'DEMO#'])),
  at(time, '#######   step5: undo', '192.0.2.70 - sends command in config: no widget', '################# The failed check point num:   0   ####', '#### Success Num 1: successed to find: 200', '#######   end case: c1'),
].join('\n');
const place = (command: string): string | null => (command.startsWith('show widget') ? '/commands/show/widget/stats' : null);
const run = (id: string, returns: string, verdict: string, log: string): CaseRun => ({ case: id, round: 1, returns, plan: 'plans-1/00.json', log: `${returns}/${id}.txt`, verdict, steps: stepsOfLog(log)!.map((step) => { const reads = place(step.command); return reads === null ? step : { ...step, reads }; }) });

test('a runner log gives the steps in their order with what each answered, and one that names no command gives none', () => {
  const steps = stepsOfLog(logOf('07:49:14', 'widget pool w1', 'fetch /a', 3))!;
  assert.deepEqual(steps.map((step) => [step.call, step.command, step.reply]), [
    ['192.0.2.70 in config', 'system time 7 49 7', ''], ['192.0.2.70 in config', 'widget pool w1', ''], ['host client1', 'fetch /a', 'HTTP 200'],
    ['192.0.2.70 in enable', 'show widget stats "w1"', 'hits of w1: 3\nINFO 2026 Dec 19 07:49:14 pool of w1 is up, port 10003'], ['192.0.2.70 in config', 'no widget', '']]);
  assert.equal(stepsOfLog('#######   begin case: c1\nframework bytes=258 sha256=674bdc02\n#######   end case: c1'), null);
});

test('what a check on a host was given of another command is no answer of its own command, and a pass is worth nothing whose output was only checked for what is not there and was empty', () => {
  const log = (...reply: string[]): string => at('07:49:14', 'client1 executes command: ls /tmp/first', 'client1 executes command: dig @192.0.2.9 a.example', '#### Success Num 1: successed to find 1 in : ', ...reply, 'client1# ');
  const replies = (text: string): string[] => stepsOfLog(text)!.map((step) => step.reply);
  assert.deepEqual([replies(log('ls /tmp/first', 'first 1')), replies(log('dig @192.0.2.9 a.example', 'status: NOERROR 1'))], [['', ''], ['', 'status: NOERROR 1']]);
  assert.equal(stepsOfLog(log('ls /tmp/first', 'first 1'))![1]!.misread, 'ls /tmp/first\nfirst 1');
  const empty = at('07:49:14', '192.0.2.70 - sends command in enable: show widget log', '#### Success Num 1: successed not to find drop in : ', 'show widget log', 'DEMO#');
  assert.deepEqual([passShowsNothing(empty, ['show widget log']), passShowsNothing(empty.replace('DEMO#', 'start of log\n2026-12-19 07:49:14 DEMO#'), ['show widget log']), passShowsNothing(empty, [])], [true, false, false]);
});

test('the forms of the lines of a read stand with the number of reads that showed them, the most frequent first, and the newest run of the case is not repeated', () => {
  const log = (time: string, request: string, hits: number, more = ''): string => logOf(time, 'widget pool w1', request, hits).replaceAll('\n2026-12-19 ' + time + ' DEMO#', more ? `\n2026-12-19 ${time} ${more}\n2026-12-19 ${time} DEMO#` : '$&');
  const runs = [run('c1', 'rework-2/returns-1', 'fail', log('09:00:00', 'fetch /a', 3)), run('c2', 'returns-1', 'pass', log('08:00:01', 'fetch /b', 3, 'rule "r1" was hit')), run('c3', 'returns-1', 'fail', log('08:00:02', 'fetch /c', 0, 'rule "r2" was hit')), run('c4', 'returns-1', 'fail', log('08:00:03', 'fetch /d', 0, 'no rule'))];
  assert.deepEqual(repliesToReads(runs, 'c1').slice(1), ['- show widget stats (3 more read(s))',
    '  · rule "r1" was hit (lines of this form: 2 read(s))', '      returns-1/c2.txt (passed), sent as show widget stats "w1", after host client1: fetch /b', '  · rule "r2" was hit', '      returns-1/c3.txt (failed), sent as show widget stats "w1", after host client1: fetch /c',
    '  · no rule (lines of this form: 1 read(s))', '      returns-1/c4.txt (failed), sent as show widget stats "w1", after host client1: fetch /d', '  · hits of w1: 0 (lines of this form: 3 read(s))', '      returns-1/c3.txt (failed), sent as show widget stats "w1", after host client1: fetch /c']);
  assert.deepEqual(repliesToReads(runs, 'c5'), [], 'a case without a run has no plan whose reads could be looked for');
  const long = [runs[0]!, ...Array.from({ length: 40 }, (_, n) => run('d' + n, 'returns-1', 'fail', log('08:00:02', 'fetch /c', 0, 'x'.repeat(n + 60))))];
  assert.ok(repliesToReads(long, 'c1').join('\n').length < 2_600 && /more form\(s\) of lines/.test(repliesToReads(long, 'c1').at(-1)!));
});

test('a command that the device rejected is told as rejected: its echo with the caret under it is no answer', () => {
  const log = at('09:00:00', '#######   step2: read', '192.0.2.70 - sends command in enable: show widget stats "w1" all', '#### Fail Num 1: fail to find pool in : ', 'show widget stats "w1" all', '                       ^', 'DEMO#');
  const runs = [run('c1', 'rework-2/returns-1', 'fail', logOf('09:30:00', 'widget pool w1', 'fetch /a', 3)), run('c2', 'returns-1', 'fail', log.replace('show widget stats "w1" all\n2026-12-19 09:00:00                        ^', 'show widget stats "w1" al\n2026-12-19 09:00:00                        ^'))];
  const said = repliesToReads(runs, 'c1');
  assert.ok(said.some((line) => line.startsWith('  · show widget stats "w1" al   (rejected as a syntax error)')) && !said.some((line) => line.trim() === '^'), said.join('\n'));
});

test('what lies in history/ is said to be from before this compile, with its cases, days and build; nothing is said where no returns are held', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-before-')), [own, held, bare] = ['a', 'b', 'c'].map((end) => 'run_01' + 'a'.repeat(23) + end);
  const listed = (run: string, day: string, items: string[]) => ({ run, started_at: `${day}T01:00:00.000Z`, build: 'synthetic-build-7', jobs: [{ job: 'c'.repeat(64), outcome: 'effective', rows: items.map((item) => ({ item, verdict: 'pass' })) }] });
  const history = { schema: DEVICE_HISTORY_SCHEMA, run: own, fetched_at: 't', status: 'fetched', answer: { schema: 'run-history@1', run: own, runs: [listed(held!, '2026-01-02', ['c1', 'c2']), listed(bare!, '2026-01-09', ['c3'])] }, returns: [{ run: held, dir: `history/${held}` }, { run: bare, dir: null, reason: '合成' }], elapsed_ms: 1 };
  try {
    assert.deepEqual(await beforeThisCompile(root), []);
    await mkdir(join(root, 'history'));
    await writeFile(join(root, 'history', 'history.json'), JSON.stringify(history));
    const [title, said, ...rest] = await beforeThisCompile(root);
    assert.deepEqual([title, rest], ['## Device output from before this compile', []]);
    assert.ok(said!.startsWith('history/ holds the returns of 1 earlier test execution(s) of this mind map (2 case(s), 2026-01-02, build synthetic-build-7): history/<run>/<job>/cases/<autoid>/log.txt'), said);
    assert.ok(said!.endsWith('They ran other plans.'));
    await writeFile(join(root, 'history', 'history.json'), JSON.stringify({ ...history, returns: history.returns.slice(1) }));
    assert.deepEqual(await beforeThisCompile(root), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a run that passed is told with its plan and what was printed, and the older ones with their plan', () => {
  const runs = [run('c1', 'rework-2/returns-1', 'fail', logOf('09:00:00', 'widget pool w1', 'fetch /a', 0)), run('c1', 'returns-2', 'pass', logOf('08:00:00', 'widget pool w1', 'fetch /a', 3)), run('c1', 'returns-1', 'pass', logOf('07:00:00', 'widget pool w1', 'fetch /a', 3))];
  const said = passedRuns(runs, 'c1');
  assert.deepEqual([said[1], said.at(-1)], ['- log returns-2/c1.txt, plan plans-1/00.json. Every check of the plan held. What was printed, lines that say the same once:', '- log returns-1/c1.txt, plan plans-1/00.json']);
  assert.ok(said.includes('      hits of w1: 3'), said.join('\n'));
  assert.deepEqual(passedRuns(runs.slice(0, 1), 'c1'), []);
});

test('every run of the compile stands in one list with how it ended, its log and its plan', () => {
  const runs = [run('c1', 'rework-2/returns-1', 'fail', logOf('09:00:00', 'widget pool w1', 'fetch /a', 0)), run('c3', 'rework-2/returns-1', 'fail', logOf('09:00:01', 'widget pool w1', 'fetch /c', 3)), run('c2', 'returns-1', 'pass', logOf('08:00:01', 'widget pool w1', 'fetch /b', 3)), run('c1', 'returns-1', 'inconc', logOf('08:00:00', 'widget pool w1', 'fetch /a', 7))];
  const listed = runsListed(runs, new Set(['c1']))!;
  assert.deepEqual([listed.said.length, listed.text], [2, 'c1  failed  rework-2/returns-1/c1.txt  plans-1/00.json\nc3  failed  rework-2/returns-1/c3.txt  plans-1/00.json\nc2  passed  returns-1/c2.txt  plans-1/00.json\nc1  no verdict  returns-1/c1.txt  plans-1/00.json\n']);
  assert.equal(runsListed(runs.filter((one) => one.case === 'c1'), new Set(['c1'])), null, 'where no other case has run there is nothing to list');
});

test('where the executor has published other rules since, a list says so once above the runs it holds for, and quotations name the directories these runs stand in', () => {
  const since = (what: string): string => `The executor has published other rules since ${what}.`, ran = (id: string, returns: string, verdict: string, hits: number, other_rules?: true): CaseRun => ({ ...run(id, returns, verdict, logOf('08:00:00', 'widget pool w1', 'fetch /a', hits)), ...(other_rules ? { other_rules } : {}) });
  const runs = [ran('c1', 'rework-3/returns-1', 'pass', 0), ran('c2', 'rework-3/returns-1', 'fail', 0), ran('c1', 'rework-2/returns-1', 'pass', 5, true), ran('c2', 'returns-1', 'fail', 7, true), ran('c1', 'returns-1', 'pass', 9, true)];
  const rows = (lines: readonly string[]): string[] => lines.filter((line) => /^(?:- log|The executor)/.test(line)).map((line) => /^- log [^,]+/.exec(line)?.[0] ?? line);
  assert.deepEqual(rows(passedRuns(runs, 'c1')), ['- log rework-3/returns-1/c1.txt', since('the runs below'), '- log rework-2/returns-1/c1.txt', '- log returns-1/c1.txt']);
  assert.deepEqual(rows(passedRuns(runs.slice(2, 4), 'c1')), [since('the run below'), '- log rework-2/returns-1/c1.txt']);
  assert.deepEqual(runsListed(runs, new Set(['c1']))!.text.split('\n').map((line) => line.split('  ')[0]), ['c1', 'c2', since('the runs below'), 'c1', 'c2', 'c1', '']);
  // Of a form that the newest run has too one line is quoted, here of the newest run that printed something else.
  assert.deepEqual(rows(repliesToReads(runs, 'c1')), [since('the runs in rework-2')]);
  assert.deepEqual(rows(repliesToReads([runs[0]!, runs[3]!, runs[1]!], 'c1')), [since('the runs in returns-1')], 'the first round has no directory of its own');
  // Nothing where all were made under the rules it has now.
  const same = runs.map(({ other_rules: _, ...one }) => one);
  assert.doesNotMatch([...passedRuns(same, 'c1'), ...repliesToReads(same, 'c1'), runsListed(same, new Set(['c1']))!.text].join('\n'), /rules/);
});

test('it is said how many reads of a table brought nothing but its heading, and reads sent with the keywords of the case stand first, with the command as it was sent', () => {
  const heading = 'Client -> Server   Open   Age', row = (name: string, open: number) => `192.0.2.9 -> 192.0.2.70(${name})   ${open}   3(s)`;
  const one = (name: string, command: string, reply: string, file?: string): CaseRun => ({ case: name, round: 1, returns: 'returns-1', plan: 'plans-1/00.json', log: `returns-1/${name}.txt`, verdict: 'fail',
    steps: [{ call: 'host client1', command: `fetch /${name}`, reply: '' }, { call: '192.0.2.70 in enable', command, reply, reads: '/commands/show/widget/links', ...(file ? { file } : {}) }] });
  const runs = [one('c1', 'show widget links 100 "pool=a1"', heading), one('c2', 'show widget links', `${heading}\n${row('b1', 1)}`), one('c3', 'show widget links', heading), one('c4', 'show widget links', '', 'returns-1/c4-session.txt'), one('c7', 'show widget links', ''),
    one('c5', 'show widget links 20 "pool=d1"', `${heading}\n${row('d1', 2)}`), one('c6', 'show widget links', `${heading}\n${row('e1', 4)}`)];
  const said = repliesToReads(runs, 'c1').join('\n');
  assert.match(said, /- show widget links \(6 more read\(s\); of the 5 whose answer is kept, 2 printed nothing but the heading, and it is not known whether there was anything to show\)/);
  assert.match(said, /\(d1\) .* \(lines of this form: 3 read\(s\)\)\n {6}returns-1\/c5\.txt \(failed\), sent as show widget links 20 "pool=d1", after .*\n .*\(b1\) .*\n {6}returns-1\/c2\.txt \(failed\), after /);
  const alike = repliesToReads([one('c1', 'show widget links', 'up'), one('c2', 'show widget links', 'up'), one('c3', 'show widget links', 'up')], 'c1').join('\n');
  assert.doesNotMatch(alike, /printed nothing/, 'a command that always answers the same has no empty reads');
  assert.match(repliesToReads([one('c1', 'show widget links', 'up 1'), one('c2', 'show widget links', '', 'returns-1/c2-session.txt'), one('c3', 'show widget links', 'up 2')], 'c1').join('\n'), /\(2 more read\(s\); of the 2 whose answer is kept, 1 printed nothing, and it is not known whether there was anything to show\)/);
  assert.doesNotMatch(repliesToReads([one('c1', 'show widget links', 'up 1'), one('c2', 'show widget links', ''), one('c3', 'show widget links', 'up 2')], 'c1').join('\n'), /printed nothing/, 'an answer that nobody read is not known to be empty');
  const silent = one('c2', 'show widget links', ''), ran = { ...silent, steps: silent.steps.map((step) => ({ ...step, silent: true as const })) };
  assert.match(repliesToReads([one('c1', 'show widget links', 'up 1'), ran, one('c3', 'show widget links', 'up 2')], 'c1').join('\n'), /of the 2 whose answer is kept, 1 printed nothing/, 'an executor that writes no file of an empty answer says so by that');
});

test('the runs are read from the work folder of the compile: every round of the same build, the plan of each, and the logs of the other cases', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-device-said-'));
  try {
    const put = async (path: string, value: unknown): Promise<void> => { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), typeof value === 'string' ? value : JSON.stringify(value)); };
    const plan = (item: string) => ({ item, handling: 'handled', slots: { plan: [{ text: '', quotes: [], data: { steps: [], blocks: [], expects: [] } }] } });
    const round = async (dir: string, build: string, rows: Array<[string, string, string]>): Promise<void> => {
      await put(join(dir, 'open-compile.json'), { schema: 'open-compile@1', build });
      for (const [n, id] of ['c1', 'c2'].entries()) await put(join(dir, 'plans-1', `0${n}.json`), plan('n/' + id));
      await put(join(dir, 'returns-1', 'index.json'), { schema: 'device-returns@1', format: 3, run: 'run_m', jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: rows.map(([item, verdict]) => ({ item, verdict, log: `${item}.txt`, sessions: {} })) }] });
      for (const [item, , log] of rows) await put(join(dir, 'returns-1', `${item}.txt`), log);
    };
    await round('.', 'build-1', [['c1', 'pass', logOf('07:00:00', 'widget pool w1', 'fetch /a', 3)], ['c2', 'fail', logOf('07:00:01', 'widget pool w1', 'fetch /b', 5)]]);
    await round('rework-2', 'build-1', [['c1', 'fail', logOf('08:00:00', 'widget pool w1', 'fetch /a', 0)]]);
    // The reading of its second request is one command behind, and the log came back without its first steps.
    const behind = at('07:30:00', '#######   step9: read', '192.0.2.70 - sends command in enable: show widget stats "w1"', '#### Success Num 1: successed to find hits in : ', 'show widget stats "w1"', 'no widget is up', 'DEMO#',
      'client1 executes command: fetch /a', 'client1 executes command: fetch /b', '#### Success Num 2: successed to find 200 in : ', 'fetch /a', 'HTTP 200', 'client1# ');
    await round('rework-1', 'build-1', [['c2', 'pass', behind]]);
    await round('renew-0', 'build-0', [['c2', 'fail', logOf('06:00:00', 'widget pool w1', 'fetch /old', 9)]]);
    await put('pipeline.json', { schema: 'compile-pipeline@1', plan_dir: 'rework-2/plan-run', plan_history: [{ run: 'r0', dir: 'renew-0/plan-run' }, { run: 'r1', dir: 'plan-run' }, { run: 'r2', dir: 'rework-1/plan-run' }], cases: ['c1', 'c2'].map((id, n) => ({ k: '0' + n, autoid: id, plan: { item: 'n/' + id, index: '0' + n } })) });
    await put('rework-2/plan-run/run.json', { command_policy: { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [] } });
    const node = (path: string, children: string[]) => [path, { path, children: children.map((name) => ({ name, path: `${path}/${name}` })), entries: children.length ? [] : [{}] }] as const;
    const knowledge = { root: 't', nodes: new Map([node('/commands', ['show']), node('/commands/show', ['widget']), node('/commands/show/widget', ['stats']), node('/commands/show/widget/stats', [])]), lines: new Map() } as unknown as BriefKnowledge;
    const said = (await deviceSaid({ root, run: 'rework-2/plan-run', caseIds: new Set(['c1']), knowledge })).join('\n');
    assert.match(said, /- log returns-1\/c1\.txt, plan plans-1\/00\.json\./);
    assert.match(said, /- show widget stats \(3 more read\(s\)\)\n  · no widget is up \(lines of this form: 1 read\(s\)\)\n      rework-1\/returns-1\/c2\.txt \(no verdict\), sent as show widget stats "w1", whose log does not show what was sent before\n  · hits of w1: 5 \(lines of this form: 2 read\(s\)\)\n      returns-1\/c2\.txt \(failed\), sent as show widget stats "w1", after host client1: fetch \/b/);
    assert.ok(!said.includes('/old'), 'the device had another build in that round');
    const { runs, placeOf } = await compileRuns({ root, run: 'rework-2/plan-run', knowledge });
    assert.deepEqual(pastOutputs(runs, placeOf('show widget stats "w9"')!).map((one) => [one.case, one.round, one.verdict, one.command, one.lines[0], one.log]), [
      ['c1', 4, 'fail', 'show widget stats "w1"', 'hits of w1: 0', 'rework-2/returns-1/c1.txt'], ['c2', 3, 'inconc', 'show widget stats "w1"', 'no widget is up', 'rework-1/returns-1/c2.txt'], ['c2', 2, 'fail', 'show widget stats "w1"', 'hits of w1: 5', 'returns-1/c2.txt'], ['c1', 2, 'pass', 'show widget stats "w1"', 'hits of w1: 3', 'returns-1/c1.txt']]);
    assert.equal(placeOf('widget pool w1'), null, 'a command that configures has no place among the reads');
    // Kept for the next task under the code and the returns it was read with, and read anew for another code or another return.
    const kept = join(root, 'rework-2/plan-run/device-runs.json'), again = async (code: string): Promise<string> => (await deviceSaid({ root, run: 'rework-2/plan-run', caseIds: new Set(['c1']), knowledge, code })).join('\n');
    assert.equal(await again('code-1'), said);
    await writeFile(kept, (await readFile(kept, 'utf8')).replaceAll('hits of w1: 5', 'hits of w1: 6'));
    assert.deepEqual([(await again('code-1')).includes('hits of w1: 6'), await again('code-2') === said], [true, true]);
    await put('rework-2/returns-2/index.json', { schema: 'device-returns@1', format: 3, run: 'run_m', jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: [{ item: 'c2', verdict: 'fail', log: 'c2.txt', sessions: {} }] }] });
    await put('rework-2/returns-2/c2.txt', logOf('09:00:00', 'widget pool w1', 'fetch /b', 7));
    assert.ok((await again('code-2')).includes('hits of w1: 7'));
    // The history of a case has the rounds that failed. Whether its last run is one of them only the runs say.
    const own = (failed: Array<string | null>) => runsOfCase({ root, run: 'rework-2/plan-run', caseIds: new Set(['c1']), knowledge, failed }), log = 'rework-2/returns-1/c1.txt';
    assert.deepEqual(await own([log]), { last: null, passes: [{ after: 0, plan: 'plans-1/00.json', log: 'returns-1/c1.txt' }] });
    await rm(join(root, 'rework-2/returns-2'), { recursive: true });
    await put('pipeline.json', { ...JSON.parse(await readFile(join(root, 'pipeline.json'), 'utf8')) as object, plan_dir: 'plan-run', plan_history: [{ run: 'r2', dir: 'rework-1/plan-run' }, { run: 'r3', dir: 'rework-2/plan-run' }] });
    const later = await own([log]);
    assert.deepEqual([later.last?.section.slice(0, 2), later.passes.map((one) => one.after)], [['## The last run: pass', '- log returns-1/c1.txt, plan plans-1/00.json. Every check of the plan held. What was printed, lines that say the same once:'], [1]]);
    assert.equal((await own(['rework-3/returns-1/c1.txt'])).last, null, 'a failure that left no step may be the newer one');
    // Two cases of a compile on 2026-12-25 had passed with plans that do not count. The task of the next writer began with that run, its plan and its log.
    const state = JSON.parse(await readFile(join(root, 'pipeline.json'), 'utf8')) as { cases: object[] }, before = await returnsDigest(root); state.cases[0] = { ...state.cases[0], passes_off: ['returns-1'] };
    await put('pipeline.json', state);
    assert.deepEqual(await own([log]), { last: null, passes: [] });
    assert.deepEqual((await compileRuns({ root, run: 'rework-2/plan-run', knowledge })).runs.map((run) => [run.case, run.returns]), [['c2', 'returns-1'], ['c1', 'rework-2/returns-1'], ['c2', 'rework-1/returns-1']], 'the other case of that run is told as before');
    assert.notEqual(await returnsDigest(root), before, 'what was kept for the tasks before is read anew');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a batch that went out under one version of the pack and was fetched by the next one: its passes stand without a verdict there, and they are passes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-device-kept-'));
  try {
    const put = async (path: string, value: unknown): Promise<void> => { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), typeof value === 'string' ? value : JSON.stringify(value)); };
    await put('plans-1/0.json', { item: 'n/p0', handling: 'handled', slots: { plan: [{ text: '', quotes: [], data: { bucket: 'bed', blocks: [], replacements: [], expects: [], steps: [{ object: 'DEMO_0', method: 'configure', args: ['widget rule "r1" 5'], keywords: {} }] } }] } });
    await put('returns-1/p0.txt', logOf('07:00:00', 'widget rule r1 5', 'fetch /a', 3));
    await put('open-compile.json', { schema: 'open-compile@1', build: 'build-1' });
    await put('pipeline.json', { schema: 'compile-pipeline@1', plan_dir: 'plan-run', plan_history: [], cases: [{ k: '0', autoid: 'p0', plan: { item: 'n/p0', index: '0' } }] });
    await put('plan-run/run.json', { command_policy: { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [] } });
    const knowledge = { root: 't', nodes: new Map(), lines: new Map() } as unknown as BriefKnowledge;
    const verdictOf = async (): Promise<unknown[]> => [(await newestVerdicts(root, ['.'], 'plan-run')).get('p0')?.verdict, (await compileRuns({ root, run: 'plan-run', knowledge })).runs.find((one) => one.case === 'p0')?.verdict];
    const kept = (more: object) => ({ schema: 'device-returns@1', format: 3, run: 'run_m', ...more, jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: [{ item: 'p0', verdict: 'inconc', runner_verdict: 'pass', missing_fact: 'not verified', log: 'p0.txt', sessions: {} }] }] });
    await put('returns-1/index.json', kept({ pass_review: { unread: ['another version of the tool'] } }));
    assert.deepEqual(await verdictOf(), ['pass', 'pass']);
    await put('returns-1/index.json', kept({ pass_review: { unread: [] } }));
    assert.deepEqual(await verdictOf(), ['inconc', 'inconc']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('an answer that is taken from a session in part is marked, one that is taken whole is not', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-device-cut-'));
  try {
    const put = async (path: string, value: unknown): Promise<void> => { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), typeof value === 'string' ? value : JSON.stringify(value)); };
    const reads = ['show widget stats "w1"', 'show widget stats all'].map((line) => ({ object: 'DUT', method: 'enable', args: [line], keywords: {} }));
    await put('open-compile.json', { schema: 'open-compile@1', build: 'build-1' });
    await put('pipeline.json', { schema: 'compile-pipeline@1', plan_dir: 'plan-run', cases: [{ k: '00', autoid: 'c1', plan: { item: 'n/c1', index: '00' } }] });
    await put('plans-1/00.json', { item: 'n/c1', handling: 'handled', slots: { plan: [{ text: '', quotes: [], data: { steps: reads, blocks: [], expects: [] } }] } });
    await put('returns-1/index.json', { schema: 'device-returns@1', format: 3, run: 'run_m', jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: [{ item: 'c1', verdict: 'fail', log: 'log.txt', sessions: { 'dut.txt': 'dut.txt' } }] }] });
    await put('returns-1/log.txt', logOf('07:00:00', 'widget pool w1', 'fetch /a', 3));
    await put('returns-1/dut.txt', ['DEMO#show widget stats "w1"', 'hits of w1: 3', 'DEMO#show widget stats all', ...Array.from({ length: 400 }, (_, n) => `hits of w${n}: ${n}`), 'DEMO#'].join('\r\n'));
    const { runs } = await compileRuns({ root, run: 'plan-run', knowledge: null });
    assert.deepEqual(runs[0]!.steps.map((step) => [step.command, step.reply.split('\n').length < 400, step.cut]), [['show widget stats "w1"', true, undefined], ['show widget stats all', true, true]]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
