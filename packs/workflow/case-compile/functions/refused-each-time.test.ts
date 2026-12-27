import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fixture } from '../testing/blocks.ts';
import type { BriefKnowledge } from './authoring-brief.ts';
import { compileRuns } from './device-runs.ts';
import { pastRunsOf, toldOfThem, withinRoom, type PastRun } from './output-trial.ts';
import { commandsAt, looksOf, refusedEachTime, refusedSoFar, sentAt, type AtPlace, type RefusedCommand } from './refused-each-time.ts';
import type { PlanSlots } from './slots.ts';

const START = '/commands/widget/start', RULE = '/commands/widget/rule', NO_RULE = '/commands/no/widget/rule', PLACES = [START, RULE, NO_RULE], FAILED = 'Failed to run the synthetic command';
const placeOf = (command: string): string | null => PLACES.find((place) => command.trim().startsWith(place.split('/').slice(2).join(' '))) ?? null;
type Ran = Pick<PastRun, 'case' | 'commands' | 'other_rules'>;
const refusal = (n: number, reply = [`The rule "r${n}" has no key.`, FAILED], more: Partial<RefusedCommand> = {}): RefusedCommand => ({ command: `widget start "s${n}"`, reply, file: `returns-1/c${n}/dut0.txt`, ...more });
const ran = (n: number | string, at: Partial<AtPlace> = {}, more: Partial<Ran> = {}): Ran => ({ case: typeof n === 'string' ? n : `c${n}`, commands: [{ place: START, ...at }], ...more });
const refused = (n: number, reply?: string[], more?: Partial<RefusedCommand>): Ran => ran(n, { refused: [refusal(n, reply, more)] });
const told = (runs: readonly Ran[], own: string | undefined = 'own', lines = ['widget start "mine"']): string[] => withinRoom(refusedEachTime(lines.map((line) => ({ line, place: placeOf(line)! })), runs, own));

test('a command is told of that the devices refused in two other cases and that no run has carried out, with what they answered and where it can be read', () => {
  assert.deepEqual(told([refused(1), refused(2)]), ['The plan sends "widget start \\"mine\\"". The device refused "widget start" in all 2 other cases of this compile that have run with it on this build. No run on this build so far shows it carried out. '
    + 'The device said "The rule \\"r1\\" has no key. / Failed to run the synthetic command" to "widget start \\"s1\\"" (returns-1/c1/dut0.txt), and the like in 1 more case']);
  assert.deepEqual([told([refused(1)]), told([refused(1), refused(1)]), told([]), told([refused(1), refused(2)], 'c2')], [[], [], [], []], 'one other case is not enough, however often it ran, and what the plan\'s own case met it knows from its own runs');
  assert.deepEqual([refusedEachTime([{ line: 'widget rule "r1"', place: RULE }], [refused(1), refused(2)], 'own'), refusedEachTime([], [refused(1), refused(2)], 'own')], [[], []], 'a plan that does not send it is told nothing');
});

test('as soon as one run shows the command carried out nothing is told, whichever case it is of, and a run whose record does not show its answer says nothing either way', () => {
  const done = { carried: { command: 'widget start "s9"', reply: [], file: 'returns-1/c9/dut0.txt' } };
  assert.deepEqual([told([ran(3, done), refused(1), refused(2)]), told([refused(1), refused(2), ran('own', done)]), told([refused(1), ran(2, { ...done, refused: [refusal(2)] }), refused(3)]), told([refused(1), refused(2), ran(3, { passed: true })])], [[], [], [], []]);
  assert.match(told([refused(1), ran(3), refused(2), ran(4)]).join(), /\. Of the 4 other cases of this compile that have run with "widget start" on this build, the device refused it in 2, and the records of the other 2 do not show its answer\. No run on this build so far shows it carried out\. /);
  assert.match(told([refused(1), ran(3), refused(2)]).join(), / refused it in 2, and the record of the other one does not show its answer\. /);
  assert.deepEqual(told([refused(1), ran(2), ran(3), ran(4)]), [], 'three such records do not make two refusals of one');
  assert.match(told([refused(1), refused(2), ran(2)]).join(), /in all 2 other cases/, 'the case is counted once, by the run that has its answer');
});

test('answers that differ in the names, addresses and numbers of their cases alone are one, and of the others each is told with how often it came, the most frequent first', () => {
  const at = (n: number): string[] => [`Rule "r${n}" at 192.0.2.${n} port ${8000 + n} of s${n} has no key.`, FAILED];
  const [fact, ...more] = told([refused(1, ['The seat is locked.', FAILED]), refused(2, at(2)), refused(3, at(3)), refused(4, at(4))]);
  assert.deepEqual(more, []);
  assert.ok(fact!.endsWith(' The device said "Rule \\"r2\\" at 192.0.2.2 port 8002 of s2 has no key. / Failed to run the synthetic command" to "widget start \\"s2\\"" (returns-1/c2/dut0.txt), and the like in 2 more cases; it said "The seat is locked. / Failed to run the synthetic command" to "widget start \\"s1\\"" (returns-1/c1/dut0.txt)'), fact);
  const five = told([1, 2, 3, 4, 5].map((n) => refused(n, [`Reason ${'abcde'[n - 1]}.`])))[0]!;
  assert.ok(five.includes(' It gave 5 different answers. ') && five.split(' said ').length === 4 && !five.includes('and the like'), five);
  const syntax = { syntax: true as const };
  assert.match(told([refused(1, ['^'], { ...syntax, token: 'start' }), refused(2, ['^'], { ...syntax, token: 'start' })]).join(), / The device marked "start" in "widget start \\"s1\\"" as a syntax error \(returns-1\/c1\/dut0\.txt\), and the like in 1 more case$/);
  assert.match(told([refused(1, ['^'], syntax), refused(2, [], syntax)]).join(), / The device refused "widget start \\"s1\\"" as a syntax error \(returns-1\/c1\/dut0\.txt\), and the like in 1 more case$/);
});

test('the fact is short, repeats nothing that was typed in, and says where the executor has published other rules since', () => {
  const key = ['-----BEGIN SYNTHETIC TEXT-----', 'A1b2'.repeat(16), 'Zm9vYmFy'.repeat(4) + '==', '-----END SYNTHETIC TEXT-----', '...', 'The text ends too early.', FAILED];
  assert.match(told([refused(1, key), refused(2, key)]).join(), / The device said "The text ends too early\. \/ Failed to run the synthetic command" to "widget start /);
  assert.match(told([refused(1, key.slice(0, 5)), refused(2, key.slice(0, 5))]).join(), / carried out\. The device refused "widget start \\"s1\\"" \(returns-1\/c1\/dut0\.txt\), and the like in 1 more case$/, 'an answer that has nothing else is no syntax error');
  const long = told([refused(1, ['x '.repeat(3000)]), refused(2, ['y '.repeat(3000), FAILED])], 'own', Array.from({ length: 9 }, (_, n) => `widget start "${n}${'n'.repeat(200)}"`)).join(' ');
  assert.ok(long.length <= 1_500 && long.includes(' and 6 more like it. ') && long.includes('...'), long);
  const before = { other_rules: true as const };
  assert.match(told([{ ...refused(1), ...before }, { ...refused(2), ...before }]).join(), / carried out\. The executor has published other rules since these cases ran\. The device said /);
  assert.match(told([{ ...refused(1), ...before }, refused(2), refused(3)]).join(), / The executor has published other rules since 1 of these cases ran\. /);
  assert.doesNotMatch(told([{ ...refused(1), ...before }, refused(1), refused(2)]).join(), /rules/, 'the case ran again under those of now');
});

test('each place of a plan is told by itself, and commands that differ in their values are one', () => {
  const both = (n: number): Ran => ({ case: `c${n}`, commands: [{ place: START, refused: [refusal(n)] }, { place: RULE, refused: [refusal(n, [FAILED], { command: `widget rule "r${n}"` })] }] });
  const facts = refusedEachTime([{ line: 'widget start "a"', place: START }, { line: 'widget rule "x"', place: RULE }, { line: 'widget start "b"', place: START }], [both(1), both(2)], 'own');
  assert.deepEqual(facts.map(({ place, heads }) => [place, heads]), [[START, ['The plan sends "widget start \\"a\\"", "widget start \\"b\\""']], [RULE, ['The plan sends "widget rule \\"x\\""']]]);
});

test('of a run it is kept what it says of each command of its plan, and what the executor sent by itself is not the plan\'s', () => {
  const took = (command: string) => ({ command, reply: [], file: 'x.txt' }), sent = ['widget rule "r1"', 'widget start "s1"', 'no widget rule "r1"'], at = (given: { passed?: boolean; refused?: RefusedCommand[]; carried?: string[] }): AtPlace[] => commandsAt({ passed: false, sent, refused: [], ...given, carried: (given.carried ?? []).map(took) }, placeOf);
  assert.deepEqual(at({ carried: ['widget rule "r9"', 'show clock'], refused: [refusal(1)] }), [{ place: RULE, carried: took('widget rule "r9"') }, { place: START, refused: [refusal(1)] }, { place: NO_RULE }]);
  assert.deepEqual(at({ passed: true, carried: ['widget rule "r1"'] }).map((one) => [one.carried?.command, one.passed]), [['widget rule "r1"', undefined], [undefined, true], [undefined, true]], 'a run that passed took every command, and shows the answers that a check read');
  // A long command, whose echo the terminal drew over, is the one line of the plan that begins so, whatever became of it.
  assert.deepEqual(commandsAt({ passed: false, sent, refused: [], carried: [{ ...took('widget start "s'), echo_cut: true }] }, placeOf)[1], { place: START, carried: { ...took('widget start "s1"'), echo_cut: true } });
  const about = commandsAt({ passed: true, sent, looks: [{ line: sent[1]!, text: 'has no key.' }], refused: [refusal(1)], carried: [] }, placeOf);
  assert.deepEqual(about, [{ place: RULE, passed: true }, { place: START, expected: true }, { place: NO_RULE, passed: true }], 'a case that is about the refusal and passes has shown it');
  assert.deepEqual(commandsAt({ passed: false, sent: ['widget rule "r1"', 'an unknown line'], refused: [refusal(1)], carried: [] }, placeOf), [{ place: RULE }], 'a refusal at a place that the plan does not have');
  const cut = { ...refusal(1, [FAILED]), command: 'widget start "s', echo_cut: true as const };
  assert.deepEqual(at({ refused: [cut] })[1], { place: START, refused: [{ ...cut, command: 'widget start "s1"' }] }, 'an echo that the device cut is the one line of the plan that begins so');
  assert.deepEqual(commandsAt({ passed: false, sent: ['widget start "s1"', 'widget start "s2"'], refused: [cut], carried: [] }, placeOf), [{ place: START }], 'of two it is not known which');
});

test('where the device carried such a command out in some cases and refused it in others, both numbers are told to a writer, with a command of each and what the device remarked, and no finished plan goes back for that', () => {
  const took = (n: number, reply: string[] = [], command = `widget start "s${n}"`): Ran => ran(n, { carried: { command, prompt: 'dut0(config)#', reply, file: `returns-1/c${n}/dut0.txt` } });
  const all = (runs: readonly Ran[], own = 'own') => refusedSoFar([{ line: 'widget start mine', place: START }], runs, own), said = (runs: readonly Ran[], own?: string): string => withinRoom(all(runs, own)).join('\n');
  const mixed = [refused(1), refused(2), took(3, ['Remember to save.']), took(4), ran(5, { passed: true }), ran(6, { expected: true }), ran(7)];
  assert.equal(said(mixed), 'The plan sends "widget start mine". Of the 7 other cases of this compile that have run with "widget start" on this build, the device refused it in 2, carried it out in 2, in 1 more the plan looks for the refusal, in 1 more the case passed and its log does not show the answer, and the record of the other one does not show its answer. '
    + 'The device said "The rule \\"r1\\" has no key. / Failed to run the synthetic command" to "widget start \\"s1\\"" (returns-1/c1/dut0.txt), and the like in 1 more case; it carried out "dut0(config)#widget start \\"s3\\"" and said "Remember to save." (returns-1/c3/dut0.txt); it carried out "dut0(config)#widget start \\"s4\\"" (returns-1/c4/dut0.txt)');
  assert.deepEqual([all(mixed).map((one) => one.each), refusedEachTime([{ line: 'widget start mine', place: START }], mixed, 'own')], [[false], []]);
  assert.match(said([refused(1)]), /^The plan sends "widget start mine"\. The device refused "widget start" in the one other case of this compile that has run with it on this build\. No run on this build so far shows it carried out\. The device said /);
  assert.match(said([refused(1), took(1), ran('own', { passed: true })]), /the device refused it in 1, and carried it out in 1\. A run of this case itself passed with it\. The device said .*; it carried out /);
  assert.match(said([refused(1), took(2, ['a', 'b', 'c', 'd'])]), /; it carried out "dut0\(config\)#widget start \\"s2\\"" \(returns/, 'a long answer is the output that was asked for');
  // Each run counts: one in which a case that had been refused passes with such a command ends it too, and both are told.
  const passedSince = [ran(1, { passed: true }), ran(2, { passed: true }), refused(1), refused(2), refused(3)];
  assert.match(said(passedSince), /Of the 3 other cases .*, the device refused it in 3 \(2 of these passed in another run with such a command, whose log does not show the answer\)\. The device said /);
  assert.deepEqual([all(passedSince).map((one) => one.each), all([took(1), refused(1), refused(2)]).map((one) => one.each), all([refused(1), refused(2)]).map((one) => one.each)], [[false], [false], [true]]);
  assert.deepEqual([all([took(1), ran(2)]), all([refused(1)], 'c1')], [[], []], 'nothing is told where no other case was refused');
});

test('the main answer stands with each fact, a long reason is quoted as far as there is room, a key is not, and a text with the plan\'s own name in it is looked for in the answers with theirs', () => {
  const places = Array.from({ length: 6 }, (_, n) => `/commands/widget/part${n}`), long = 'The rule has no key, and '.repeat(7);
  const runs = [1, 2].map((n): Ran => ({ case: `c${n}`, commands: places.map((place, k) => ({ place, refused: [refusal(n, [`${long}${k}.`, FAILED], { command: `widget part${k} "s${n}"` })] })) })), facts = refusedEachTime(places.map((place, k) => ({ line: `widget part${k} "mine"`, place })), runs, 'own'), kept = toldOfThem(facts), text = withinRoom(facts);
  assert.ok(kept < facts.length && text.length === kept + 1 && text.slice(0, kept).every((one) => /The device said "The rule has no key, and .*\.\.\. \/ Failed to run/.test(one)) && text.at(-1)!.startsWith('Not told here for want of room: "widget part'), text.join('\n'));
  const key = ['-----BEGIN SYNTHETIC TEXT-----', 'A1b2'.repeat(16), 'Zm9vYmFyZm9v', '-----END SYNTHETIC TEXT-----', 'The text is not valid.'];
  for (const reply of [key, key.slice(2)]) assert.ok(told([refused(1, reply), refused(2, reply)]).join().includes('The device said "The text is not valid." to'), 'the last line of a key can be short');
  const looks = (text: string): number => refusedEachTime([{ line: 'widget start "mine"', place: START, looks: [text] }], [1, 2].map((n) => refused(n, [`The seat "s${n}" is locked.`, FAILED])), 'own').length;
  assert.deepEqual([looks('The seat "mine" is locked.'), looks('The seat "other" is locked.')], [0, 1]);
});

test('syntax errors are alike where they are at the same word of the command and its values are written alike', () => {
  const at = (n: number, token: string, command = `widget start "s${n}" ${token}`): Ran => refused(n, ['^'], { syntax: true, token, command }), first = (...runs: Ran[]): string => told(runs).join();
  assert.match(first(at(1, '192.0.2.1'), at(2, '2001:db8::7')), /marked "192\.0\.2\.1" in .*, and the like in 1 more case/);
  const both = first(at(1, '2001:db8::7%53'), at(2, '192.0.2.1'), at(3, '192.0.2.2'));
  assert.match(both, /The device marked "192\.0\.2\.1" in .*, and the like in 1 more case; it marked "2001:db8::7%53" in /, 'both forms were refused');
  assert.match(first(at(1, '192.0.2.1'), refused(2, ['^'], { syntax: true, token: 'nine', command: 'widget start nine 192.0.2.1' })), /The device marked "192\.0\.2\.1" in .*; it marked "nine" in /, 'one is about the first value, and one about the second');
});

test('a refusal that a plan looks for is no refusal here, neither of the runs that are counted nor for the plan that is told', () => {
  const sent = ['widget start "s1"', 'widget rule "r1"'], at = (text: string, line = sent[0]!, one = refusal(1)): AtPlace => commandsAt({ passed: false, sent, looks: [{ line, text }], refused: [one], carried: [] }, placeOf)[0]!;
  assert.deepEqual([at('has no key.'), at('Failed to run  the synthetic'), at('^', sent[0], refusal(1, ['       ^'], { syntax: true }))].map((one) => [one.expected, one.refused]), [[true, undefined], [true, undefined], [true, undefined]]);
  assert.deepEqual([at('started'), at('has no key.', sent[1]), at('s1', sent[0], refusal(1, ['No s1 here.', FAILED]))].map((one) => [one.expected, one.refused?.length]), [[undefined, 1], [undefined, 1], [undefined, 1]], 'another text, the answer to another command, and what the echo of the command has');
  const expects = (n: number): Ran => ran(n, { expected: true });
  assert.deepEqual([told([refused(1), expects(2)]), told([refused(1), refused(2), ran(3, { expected: true, passed: true })])], [[], []]);
  assert.match(told([refused(1), refused(2), expects(3)]).join(), /\. Of the 3 other cases of this compile that have run with "widget start" on this build, the device refused it in 2, and in 1 more the plan looks for the refusal\. No run on this build so far /);
  assert.match(told([refused(1), refused(2), expects(3), expects(4), ran(5)]).join(), / refused it in 2, in 2 more the plan looks for the refusal, and the record of the other one does not show its answer\. /);
  const asked = (looks?: string[]): number => refusedEachTime([{ line: 'widget start "mine"', place: START, ...(looks ? { looks } : {}) }], [refused(1), refused(2)], 'own').length;
  assert.deepEqual([asked(['has no key.']), asked(['started']), asked()], [0, 1, 1]);
  assert.deepEqual(refusedEachTime([{ line: 'widget start "a"', place: START, looks: ['has no key.'] }, { line: 'widget start "b"', place: START }], [refused(1), refused(2)], 'own').map((one) => one.at), [['"widget start \\"b\\""']]);
  const expect = (after: number, text: string, more: object = {}) => ({ after, text, quote: { reference: '', text: '' }, ...more });
  assert.deepEqual([...looksOf({ expects: [expect(1, 'a'), expect(1, 'b', { op: 'abs_found' }), expect(2, 'c', { op: 'not_found' }), expect(2, 'd', { register: 'kept' }), expect(3, 'e', { operator: 'found_times', count: 2 })] } as unknown as PlanSlots)], [[0, ['a', 'b']], [2, ['e']]]);
});

test('the lines of a plan that count are those to a device: neither its cleanup nor what it gives a test host', () => {
  const f = fixture(), step = (object: string, method: string, line: string, more: object = {}) => ({ object, method, args: [line], keywords: {}, description: '合成', ...more });
  const slots = { bucket: 'bed-a', blocks: [], replacements: [], expects: [{ after: 1, text: 'ready' }, { after: 2, text: 'SYNTHETIC' }], steps: [step('ORBIT_0', 'command', 'demo set 5\n demo set 6 \nno such line'), step('client', 'shell', 'demo set 7'), step('ORBIT_0', 'command', 'no demo set', { cleanup: true })] } as unknown as PlanSlots;
  assert.deepEqual(sentAt(slots, f.contract, f.profile, (line) => (/^\s*(?:no )?demo set/.test(line) ? '/commands/demo/set' : null)), [{ line: 'demo set 5', place: '/commands/demo/set', looks: ['ready'] }, { line: 'demo set 6', place: '/commands/demo/set', looks: ['ready'] }]);
});

test('from the returns: an answer is a refusal by what the executor declares for one, whole it shows the command carried out, and a session that was cut shows neither', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-refused-each-time-'));
  try {
    const put = async (path: string, value: unknown): Promise<void> => { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), typeof value === 'string' ? value : JSON.stringify(value)); };
    const node = (path: string, children: string[]) => [path, { path, children: children.map((name) => ({ name, path: `${path}/${name}` })), entries: children.length ? [] : [{}] }] as const;
    const knowledge = { root: 't', nodes: new Map([node('/commands', ['widget', 'no']), node('/commands/widget', ['rule', 'start']), node(RULE, []), node(START, []), node('/commands/no', ['widget']), node('/commands/no/widget', ['rule']), node(NO_RULE, [])]), lines: new Map() } as unknown as BriefKnowledge;
    const step = (n: number, line: string, more: object = {}) => ({ object: 'DUT', method: 'configure', args: [line.replaceAll('#', String(n))], keywords: {}, ...more });
    const steps = (n: number): object[] => [step(n, 'widget rule "r#" 192.0.2.#'), step(n, 'widget start "s#"'), step(n, 'no widget rule "r#"', { cleanup: true })];
    const NO = ['The rule has no key.', FAILED], start = (n: number, ...answer: string[]): string => ['dut0(config)#widget rule "r' + n + '" 192.0.2.' + n, `dut0(config)#widget start "s${n}"`, ...answer, 'dut0(config)#'].join('\r\n');
    const listed = (n: number, more: object = {}) => ({ execution_refused: [{ session: 'dut0.txt', prompt: 'dut0(config)#', command: `widget start "s${n}"`, reply: NO, ...more }] });
    const round = async (dir: string, build: string, rows: ReadonlyArray<{ n: number; verdict?: string; session: string; host?: string; log?: string; lists?: object; looks?: string }>): Promise<void> => {
      await put(join(dir, 'open-compile.json'), { schema: 'open-compile@1', build });
      for (const { n, session, host, log, looks } of rows) {
        await put(join(dir, 'plans-1', `${n}.json`), { item: `n/c${n}`, handling: 'handled', slots: { plan: [{ text: '', quotes: [], data: { bucket: 'bed-a', steps: steps(n), blocks: [], replacements: [], expects: looks === undefined ? [] : [{ after: 2, text: looks, basis: 'model_judgment', rationale: '合成依据', quote: { reference: 'src:x', text: looks } }] } }] } });
        await put(join(dir, 'returns-1', `c${n}`, 'dut0.txt'), session); await put(join(dir, 'returns-1', `c${n}`, 'log.txt'), log ?? '');
        if (host !== undefined) await put(join(dir, 'returns-1', `c${n}`, 'client0.txt'), host);
      }
      await put(join(dir, 'returns-1', 'index.json'), { schema: 'device-returns@1', format: 3, run: 'run_m', jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: rows.map(({ n, verdict, host, lists }) => ({ item: `c${n}`, verdict: verdict ?? 'fail', log: `c${n}/log.txt`, sessions: { 'dut0.txt': `c${n}/dut0.txt`, ...(host === undefined ? {} : { 'client0.txt': `c${n}/client0.txt` }) }, syntax_rejected: [], execution_refused: [], ...lists })) }] });
    };
    await put('pipeline.json', { schema: 'compile-pipeline@1', plan_dir: 'renew-1/plan-run', plan_history: [{ run: 'r0', dir: 'plan-run' }], cases: Array.from({ length: 15 }, (_, n) => ({ k: `${n}`, autoid: `c${n}`, plan: { item: `n/c${n}`, index: `${n}` } })) });
    await put('renew-1/plan-run/run.json', { command_policy: { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [] } });
    await put('renew-1/plan-run/sources/contract.json', { exec_failure_markers: { source: 'synthetic-rule.json', sha256: 'a'.repeat(64), lines: [FAILED] } });
    await put('renew-1/plan-run/sources/profile.json', { hosts: [{ object: 'client', device: 'client0' }], allowed: [] });
    // Under another build the device took the command.
    await round('.', 'build-0', [{ n: 9, session: start(9, 'started') }]);
    const own = ['2026-12-26 07:00:01 ***   case discription    ***', '2026-12-26 07:00:01 192.0.2.10 - sends command in config: no widget rule "r5"', '2026-12-26 07:00:02 #######   step1: set up', '2026-12-26 07:00:02 192.0.2.10 - sends command in config: widget rule "r5" 192.0.2.5'].join('\n');
    await round('renew-1', 'build-1', [
      { n: 0, session: start(0, ...NO), lists: listed(0) },
      { n: 1, session: '(25000 characters before this line are left out)\r\n' + start(1, ...NO).split('\r\n').slice(2).join('\r\n') },
      { n: 2, session: start(2, 'started'), verdict: 'fail' },
      { n: 3, session: '', verdict: 'pass' },
      { n: 4, session: start(4).split('\r\n').slice(0, 2).join('\r\n') },
      { n: 5, session: '', log: own, lists: { execution_refused: [{ session: 'dut0.txt', prompt: 'dut0(config)#', command: 'no widget rule "r5"', reply: NO }] } },
      { n: 6, session: [start(6, ...NO), 'widget start "s6"', 'started', 'dut0(config)#'].join('\r\n').replace('dut0(config)#\r\nwidget', 'dut0(config)#widget'), lists: listed(6) },
      { n: 7, session: '', host: 'client0#widget start "s7"\r\nstarted\r\nclient0#' },
      { n: 8, session: start(8, '             ^'), lists: { syntax_rejected: [{ session: 'dut0.txt', command: 'widget start "s8"', token: 'start', prompt: 'dut0(config)#' }] } },
      { n: 10, session: start(10, ...NO), lists: listed(10), looks: 'has no key.' },
      // The executor had no room for the whole answer: what is left out may be the refusal.
      { n: 11, session: start(11, 'one line', '(900 characters left out)', 'another line') },
      // The terminal drew the echo of a long command over.
      { n: 12, session: start(12, 'started').replace('widget start "s12"', 'widget start "s1\b\b\b$t "s12"') },
      { n: 13, session: '', verdict: 'pass', looks: 'has no key.', log: ['2026-12-26 07:00:01 192.0.2.10 - sends command in config: widget rule "r13" 192.0.2.13', '2026-12-26 07:00:02 192.0.2.10 - sends command in config: widget start "s13"', '2026-12-26 07:00:02 #### Success Num 1: successed to find has no key. in : ', ...NO, 'dut0(config)#'].join('\n') },
      // An output that quotes a refusal and goes on.
      { n: 14, session: start(14, 'an older entry', FAILED, 'a newer entry'), lists: { execution_refused: [{ session: 'dut0.txt', prompt: 'dut0(config)#', command: 'widget start "s14"', reply: ['an older entry', FAILED] }] } },
    ]);
    const { runs } = await compileRuns({ root, run: 'renew-1/plan-run', knowledge, own: { has: () => true } });
    // Of each case what is known of its rule, of its start, and of the undoing of the rule.
    const says = (one: AtPlace): string => [...(one.carried ? ['done'] : []), ...(one.passed ? ['passed'] : []), ...(one.expected ? ['expected'] : []), ...(one.refused ?? []).map((row) => `refused ${row.token ?? row.reply.length} in ${row.file}`)].join(', ') || '-';
    assert.deepEqual(Object.fromEntries(runs.map((run) => [run.case, [RULE, START, NO_RULE].map((place) => says(run.commands!.find((one) => one.place === place)!))])), {
      c0: ['done', 'refused 2 in renew-1/returns-1/c0/dut0.txt', '-'],
      c1: ['-', '-', '-'],
      c2: ['done', 'done', '-'],
      c3: ['passed', 'passed', 'passed'],
      c4: ['done', '-', '-'],
      c5: ['-', '-', '-'],
      c6: ['done', 'done, refused 2 in renew-1/returns-1/c6/dut0.txt', '-'],
      c7: ['-', '-', '-'],
      c8: ['done', 'refused start in renew-1/returns-1/c8/dut0.txt', '-'],
      c10: ['done', 'expected', '-'],
      c11: ['done', '-', '-'],
      c12: ['done', 'done', '-'],
      c13: ['passed', 'expected', 'passed'],
      c14: ['done', '-', '-'],
    });
    assert.deepEqual(runs.find((run) => run.case === 'c12')!.commands!.find((one) => one.place === START)!.carried, { command: 'widget start "s12"', prompt: 'dut0(config)#', file: 'renew-1/returns-1/c12/dut0.txt', reply: ['started'], echo_cut: true });
    const past = pastRunsOf(runs, { of: () => null, reads: () => false }), facts = (without: readonly string[]): string[] => withinRoom(refusedEachTime([{ line: 'widget start "mine"', place: START }], past.filter((one) => !without.includes(one.case)), 'own'));
    assert.deepEqual(facts([]), []);
    assert.deepEqual(facts(['c2', 'c3', 'c6', 'c12']), ['The plan sends "widget start \\"mine\\"". Of the 10 other cases of this compile that have run with "widget start" on this build, the device refused it in 2, in 2 more the plan looks for the refusal, and the records of the other 6 do not show its answer. No run on this build so far shows it carried out. '
      + 'The device marked "start" in "dut0(config)#widget start \\"s8\\"" as a syntax error (renew-1/returns-1/c8/dut0.txt); it said "The rule has no key. / Failed to run the synthetic command" to "dut0(config)#widget start \\"s0\\"" (renew-1/returns-1/c0/dut0.txt)']);
  } finally { await rm(root, { recursive: true, force: true }); }
});
