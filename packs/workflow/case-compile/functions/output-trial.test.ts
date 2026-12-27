import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellFixture, cellPlan, fixture, plan, quote, EXPECTED_REF } from '../testing/blocks.ts';
import type { CellSelection } from './cell-selection.ts';
import { absencesSeen, askedOf, outputTrial, pastRunsOf, type Asked, type PastRun } from './output-trial.ts';
import { readSlots } from './slots.ts';

const LINKS = '/commands/show/widget/links', DOOR = '/commands/widget/door', SHELF = '/commands/widget/shelf', WINDOW = '/commands/widget/window';
const HEAD = ['Client              Door(Name)          Q   N   Win    Shelf(Name)          Q   N   Win   Age', '------------------------------------------------------------------------------------------------'];
/** The table a synthetic device prints: the shelf side always has 0 for N and 65535 for Win, whatever window was given. */
const row = (n: number, streams = n % 3): string => `192.0.2.9 ${40_000 + n * 7} -> 192.0.2.70 80(door${n})  0   ${streams}   65535  192.0.2.80 ${8100 + n}(shelf${n})  0   0   65535 ${n}(s)`;
const ran = (n: number, lines: string[] = [...HEAD, row(n)], given: PastRun['given'] = [], more: Partial<PastRun['answers'][number]> = {}): PastRun => ({ case: `c${n}`, round: 1 + (n % 2),
  given: [[DOOR, [`door${n}`, '192.0.2.70', '80']], [SHELF, [`shelf${n}`, '192.0.2.80', String(8100 + n)]], ...given], answers: [{ place: LINKS, command: 'show widget links', lines, ...more }] });
const TWELVE = Array.from({ length: 12 }, (_, n) => ran(n));
const NAMES: Asked['given'] = [[DOOR, ['doorX', '192.0.2.71', '80']], [SHELF, ['shelfX', '192.0.2.81', '8123']]], GIVEN: Asked['given'] = [...NAMES, [WINDOW, ['32768']]];
const POLICY = { characters: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._+:-', minimum: 1, maximum: 255 };
const asks = (texts: string[], given = GIVEN, hosts = ''): Asked => ({ given, hosts, texts: texts.map((text, i) => ({ place: LINKS, text, escaped: true, at: [`/expects/${i}`] })), cells: [], absent: [] });
const trial = (asked: Asked, runs: readonly PastRun[] = TWELVE, own?: string): string[] => outputTrial(asked, runs, own, (pointer) => pointer);

test('a text in the form the command prints is told nothing of, with the names, addresses and ports of this plan in it', () => {
  assert.deepEqual(trial(asks(['doorX', '80(doorX)', '192.0.2.71 80(doorX) 0 1 65535', '8123(shelfX)', '8123(shelfX) 0 0 65535', '192.0.2.33 5555', 'Q N Win'])), []);
  assert.deepEqual(trial(asks(['8123(shelfX) 0 9 65535']), []), [], 'nothing is known of a command no run has sent');
});

test('of a value that never stands in its place it is told which one it is and how many outputs have the form of the text, and nothing that they printed there', () => {
  const [fact, ...others] = trial(asks(['8123(shelfX) 0 9 32768'], NAMES), [ran(20, [...HEAD, row(20)]), ...TWELVE], 'c4');
  assert.deepEqual(others, []);
  assert.ok(fact!.startsWith('/expects/0 ') && fact!.includes('13 outputs of "show widget links"') && fact!.includes('13 cases, 2 rounds'), fact);
  assert.ok(fact!.endsWith(' 13 have its form with the names, addresses and numbers of their own runs, and another value in the place of "9" and in the place of "32768".'), fact);
  assert.match(trial(asks(['8123(shelfX) 7 7 65535'], NAMES)).join(), /another value in the place of the first "7" and in the place of the second "7"\.$/);
  // On the other side of the same line the numbers go up and down with what a case does, and the client has a port of its own in every run.
  assert.deepEqual(trial(asks(['80(doorX) 0 9 65535']), Array.from({ length: 12 }, (_, n) => ran(n, [...HEAD, row(n, n + 20)]))), []);
  assert.deepEqual(trial(asks(['8123(shelfX) 0 9 65535']), TWELVE.slice(0, 9)), [], 'nine cases are too few to say what is never printed');
});

test('a number the plan gives a device is told of where the runs that gave one do not show theirs, and not where they do', () => {
  const gave = (window: string, shows: string): PastRun[] => [1, 2, 3].map((n) => ran(n, [...HEAD, row(n).replaceAll('65535', shows)], [[WINDOW, [window]]]));
  const [fact, ...others] = trial(asks(['32768']), gave('16384', '65535'));
  assert.deepEqual(others, []);
  assert.ok(fact!.endsWith(' 3 are from runs that sent "widget window" with 16384; none of these shows the number of its run.'), fact);
  const [placed] = trial(asks(['8123(shelfX) 0 0 32768']), gave('16384', '65535'));
  assert.ok(placed!.includes('another value in the place of "32768". 3 are from runs that sent "widget window" with 16384; none of these') && !placed!.includes('65535'), placed);
  assert.deepEqual(trial(asks(['32768', '80(doorX) 0 1 32768']), gave('16384', '16384')), [], 'the device shows what it was given');
  assert.deepEqual(trial(asks(['32768']), gave('65535', '65535').concat(TWELVE)), [], 'what is shown without being given says nothing');
});

test('numbers alone stand at no place that could be named: they are told of only where the runs that gave one do not show theirs', () => {
  assert.deepEqual(trial(asks(['7 65535', '0 9 65535'])), []);
  const gave = (shows: string, ...more: PastRun[]): PastRun[] => [...[1, 2, 3].map((n) => ran(n, [...HEAD, row(n).replaceAll('65535', shows)], [[WINDOW, ['16384']]])), ...more];
  const [fact, ...others] = trial(asks(['1 32768']), gave('65535', ran(4, HEAD, [[WINDOW, ['16384']]])));
  assert.deepEqual(others, []);
  assert.ok(fact!.includes('4 are from runs that sent "widget window" with 16384; 3 of them print numbers, and none of these shows') && !/in the place of|65535/.test(fact!), fact);
  assert.deepEqual(trial(asks(['1 32768', '0 32768 192.0.2.9']), gave('16384')), [], 'their numbers stand behind others in the same line');
});

test('what the plan sets by a command that no earlier run sent is not known from the earlier outputs, and what stands beside it is told of all the same', () => {
  const SETTINGS = '/commands/show/widget/settings', set = (name: string, value: string): Asked['given'][number] => [`/commands/widget/settings/${name}`, [value]];
  const runs = Array.from({ length: 12 }, (_, n): PastRun => ({ case: `c${n}`, round: 1, given: [set('table', String(1000 + n))], answers: [{ place: SETTINGS, command: 'show widget settings', lines: [`widget settings table ${1000 + n}`, 'widget settings limit 1000 of 2'] }] }));
  const said = (text: string, ...given: Asked['given']): string[] => trial({ given, hosts: '', texts: [{ place: SETTINGS, text, escaped: true, at: ['/expects/0'] }], cells: [], absent: [] }, runs);
  assert.deepEqual([said('widget settings limit 500', set('limit', '500')), said('settings frame 16384', set('frame', '16384')), said('"frame" 16384', ['/commands/widget/special', ['frame', '16384']])], [[], [], []]);
  assert.match(said('widget settings limit 500').join(), /own runs, and another value in the place of "500"\.$/, 'a plan that does not set it');
  assert.match(said('limit 500 of 3', set('limit', '500')).join(), /own runs, and another value in the place of "3"\.$/);
});

test('a number given at two places of the commands is compared at each by itself, and the runs are told with what they gave at that place', () => {
  const SIZE = '/commands/widget/size', gave = (n: number, ...given: PastRun['given']): PastRun => ran(n, [...HEAD, row(n)], given);
  const both = [1, 2, 3].map((n) => gave(n, [SIZE, ['4096']], [WINDOW, ['16384']]));
  assert.match(trial(asks(['32768'], [...GIVEN, [SIZE, ['32768']]]), both).join(), /sent "widget window" with 16384; none/);
  assert.match(trial(asks(['32768'], [[SIZE, ['32768']], ...GIVEN]), [gave(1, [SIZE, ['4096']], [WINDOW, ['16384']]), gave(2, [SIZE, ['8192']]), gave(3, [SIZE, ['512']])]).join(), /sent "widget size" with 512, 4096 or 8192; none/);
  // The port of a door is shown, and so is that of a shelf: this plan has one number for both.
  assert.deepEqual(trial(asks(['192.0.2.71 8123(doorX)'], [[DOOR, ['doorX', '192.0.2.71', '8123']], [SHELF, ['shelfX', '192.0.2.81', '8123']]])), []);
  assert.match(trial(asks(['32768']), Array.from({ length: 12 }, (_, n) => gave(n, [WINDOW, [String(1000 * (n + 1))]]))).join(), /with 1000, 2000, 3000, 4000 or 8 other values; none/);
});

test('a count is told of where the outputs of the case itself had the text another number of times, with that number, and else where all cases have it alike, without it', () => {
  const counts = (text: string, count: number, runs: readonly PastRun[] = TWELVE, own?: string, hosts = ''): string[] => trial({ ...asks([]), hosts, texts: [{ place: LINKS, line: 'show widget links', text, escaped: true, count, at: ['/expects/0'] }] }, runs, own);
  assert.match(counts('(shelfX)', 2).join(), /2 times\. In the earlier runs of other cases 12 outputs of "show widget links" had it with the names and addresses of their own runs, none of them 2 times\.$/);
  assert.deepEqual([counts('(shelfX)', 1), counts('(shelfX)', 500, TWELVE, undefined, 'fetch --connections 500')], [[], []], 'how many the plan opens is its own matter');
  const many = TWELVE.map((run, n) => ({ ...run, answers: run.answers.map((answer) => ({ ...answer, lines: Array.from({ length: n + 1 }, () => row(n)) })) }));
  assert.deepEqual(counts('(shelfX)', 40, many), [], 'every case has another number of them');
  assert.match(counts('(shelfX)', 40, many, 'c4').join(), /this case 1 output .* 5 times \(1\)\.$/);
  assert.deepEqual(counts('192.0.2.9', 2), [], 'which client another run had is not known');
  assert.match(counts('(shelfX) 0 7', 2, TWELVE, undefined).join(), /None of the 12 outputs/);
  // A run with two shelves has the text once for each of them, and with another number of links to show a command prints other rows.
  const two = (n: number): PastRun => ({ ...ran(n, [...HEAD, row(n), row(n).replaceAll('shelf', 'shelfb')]), given: [...TWELVE[n]!.given, [SHELF, [`shelfb${n}`, '192.0.2.80', String(8100 + n)]]] });
  const both: Asked = { ...asks([], [[SHELF, ['shelf4', '192.0.2.80', '8104']], [SHELF, ['shelfb4', '192.0.2.80', '8104']]]), texts: [{ place: LINKS, line: 'show widget links', text: '(shelf4)', escaped: true, count: 1, at: ['/expects/0'] }] };
  assert.deepEqual([trial(both, [two(4)], 'c4'), counts('(shelfX)', 1, TWELVE.map((_, n) => two(n)))], [[], []]);
  assert.deepEqual(counts('(shelfX)', 2, TWELVE.map((run) => ({ ...run, answers: run.answers.map((answer) => ({ ...answer, command: 'show widget links 1' })) }))), []);
});

test('a number beside a text is told of where the outputs have the text and hardly differ in what stands there, or have no number there, and not where it is an age', () => {
  const range = (op: 'number_before' | 'number_after', text: string, min: number, max: number, runs: readonly PastRun[] = TWELVE): string[] => trial({ ...asks([]), texts: [{ place: LINKS, text, escaped: true, number: { op, min, max }, at: ['/expects/0'] }] }, runs);
  assert.deepEqual([range('number_before', '(s)', 5, 20), range('number_before', '(s)', 45, 60), range('number_after', '80(doorX)', 0, 9), range('number_after', '8123(shelfX)', 1, 9, TWELVE.slice(0, 9))], [[], [], [], []], 'an age of the range was printed, an age is new in every case, the number is there, and nine cases are too few');
  const [shelf, ...others] = range('number_after', '8123(shelfX)', 1, 9);
  assert.deepEqual(others, []);
  assert.ok(shelf!.startsWith('/expects/0 looks for a number from 1 to 9 directly after "8123(shelfX)". None of the 12 outputs of "show widget links"'), shelf);
  assert.ok(shelf!.endsWith(' 12 have the text with the names and addresses of their own runs, all of them with another number directly after it.'), shelf);
  const dashes = Array.from({ length: 16 }, (_, n) => ran(n, [...HEAD, n < 12 ? row(n) : row(n).replace(/  0   0   65535 \d+\(s\)$/, '  -   -   -')]));
  assert.match(range('number_after', '8123(shelfX)', 1, 9, dashes).join(), /16 have the text .*, 12 of them with another number directly after it\.$/);
  assert.match(range('number_after', '(s)', 1, 9).join(), /12 have the text .*, none of them with a number directly after it\. Case c0, round 1: /, 'here the form is another one');
  assert.match(range('number_after', 'AGE=', 1, 9).join(), /a number from 1 to 9 directly after "AGE="\. None of the 12 outputs of "show widget links" in the earlier runs \(12 cases, 2 rounds\) has it\. Case c/);
  // The plan gives the window 32768. What a device shows of it is known from the runs that gave a window of their own, and from no others.
  const window = (runs: readonly PastRun[]): string => range('number_after', '8123(shelfX) 0 0', 30_000, 40_000, runs).join(), gave = (shows: string): PastRun[] => TWELVE.map((_, n) => ran(n, [...HEAD, row(n).replaceAll('65535', shows)], [[WINDOW, ['16384']]]));
  assert.deepEqual([window(TWELVE), window(gave('16384'))], ['', '']);
  assert.match(window(gave('65535')), /all of them with another number directly after it\.$/);
});

test('a text in a form the command never prints is told with the nearest lines, no two of one form and three at most', () => {
  const [near, far, ...others] = trial(asks(['80(doorX): up', 'STREAMS=2']));
  assert.deepEqual(others, []);
  assert.ok(near!.includes('as far as "80(door0)"') && near!.includes(row(0)) && !near!.includes(HEAD[0]!), near);
  assert.ok(trial(asks(['(doorX) 5 9 1234 :'], NAMES))[0]!.includes(JSON.stringify('(door0)  0   0   65535')), 'what the line has, and not the numbers of this plan');
  assert.deepEqual([far!.includes(HEAD[0]!), far!.includes(HEAD[1]!), far!.match(/case c\d+, round \d: /gi)?.length], [true, false, 2], far);
  // Every word of the text is named that never stands in its place, also one in whose place each case has another, and none of those that do. Where the outputs go on in another way behind it, their form is that of the text only as far as there.
  const ends = Array.from({ length: 12 }, (_, n) => ran(n, [`result-${['oak', 'elm', 'ash', 'fir', 'yew', 'bay', 'fig', 'gum', 'box', 'may', 'nut', 'sal'][n]}(Success), door 1`]));
  assert.match(trial(asks(['result-drop(Failed)']), ends).join(), /12 have its form with the names, addresses and numbers of their own runs, and another value in the place of "drop" and in the place of "Failed"\.$/);
  assert.match(trial(asks(['result-drop(Failed): shut']), ends).join(), /12 have its form as far as "result-drop\(Failed" with .*, and another value in the place of "drop" and in the place of "Failed"\.$/);
  // The lines of a log depend on what happened: one more case brings a line no other had.
  const log = Array.from({ length: 12 }, (_, n) => ran(n, [`INFO 2026 Dec 19 07:49:${10 + n} ${['door', 'shelf', 'lamp', 'desk', 'wall', 'roof', 'gate', 'bell', 'hall', 'yard', 'path', 'well'][n]} was opened by 192.0.2.9`]));
  assert.deepEqual(trial(asks(['STREAMS=2']), log), []);
  assert.deepEqual(trial(asks(['OPEN']), TWELVE), [], 'one word alone has no form, and this case may be the first to print it');
});

test('a form that the plan itself sets is no matter of the earlier outputs until a run has printed it', () => {
  const given: Asked['given'] = [...GIVEN, ['/commands/widget/log/format', ['LINK from %c to %d']]];
  assert.deepEqual(trial(asks(['LINK from 192.0.2.9 to -'], given)), []);
  const printed = [1, 2, 3].map((n) => ran(n, [`LINK from 192.0.2.9 to 192.0.2.${70 + n}`]));
  assert.match(trial(asks(['LINK from 192.0.2.9 to -'], given), printed).join('\n'), /own runs, and another value in the place of "-"\.$/);
});

test('an output of which a part was not kept says nothing of what is not in it', () => {
  assert.equal(trial(asks(['STREAMS=2'])).length, 1);
  assert.deepEqual(trial(asks(['STREAMS=2']), TWELVE.map((run) => ({ ...run, answers: run.answers.map((answer) => ({ ...answer, cut: true as const })) }))), []);
});

test('a cell is taken from the newest output the way the executor takes it, with the names of that run, and told where the executor does not take such a value', () => {
  const cell = (selection: Partial<CellSelection>, at = '/blocks/3', characters = POLICY.characters): Asked['cells'][number] => ({ place: LINKS, line: 'show widget links', policy: { ...POLICY, characters }, at, selection: { table: { format: 'delimited', separator: '(shelfX)', columns: 2, header: false }, column: 1, select: { row: 1 }, ...selection } });
  const cells = (...list: Array<Asked['cells'][number]>): string[] => trial({ ...asks([]), cells: list });
  const [refused, ...others] = cells(cell({ select: { row: 100 } }), cell({ select: { row: 101 } }, '/blocks/5'));
  assert.deepEqual(others, [], 'two rows of one table are one fact');
  assert.ok(refused!.includes('/blocks/3') && refused!.includes('/blocks/5') && refused!.includes('has that many such rows'), refused);
  assert.ok(refused!.includes(JSON.stringify(row(0).split('(shelf0)')[0])) && /a blank, ">", "\(" and "\)"/.test(refused!) && refused!.includes('A-Z a-z 0-9 . _ + : -'), refused);
  const [split] = cells(cell({ table: { format: 'delimited', separator: '|', columns: 3, header: true }, column: 2 }));
  assert.ok(split!.includes('None of the 12 outputs') && split!.includes('3 columns') && split!.includes(row(0)), split);
  const [good] = cells(cell({ table: { format: 'key_value', separator: '(shelfX)  0   0   ', columns: 2, header: false }, column: 2, select: { row: 1 } }));
  assert.ok(good!.includes('"65535 0(s)"') && good!.includes('a blank'), good);
  // The row of this plan's shelf, cut at blanks: in an earlier run it is the one of that run's shelf.
  const blanks = (columns: number, characters?: string): string => cells(cell({ table: { format: 'blanks', separator: '', columns, header: false }, column: 13, select: { where: [{ column: 10, value: '8123(shelfX)' }] } }, undefined, characters)).join();
  assert.equal(blanks(14), '', 'a cell that the executor takes is not told');
  assert.match(blanks(14, 'ABC'), /^\/blocks\/3 takes column 13 of the row with "8123\(shelfX\)" in column 10 of "show widget links", split at its runs of blanks\. In case c0, round 1, that cell is "65535"\./);
  assert.match(blanks(15), /, split at its runs of blanks\. None of the 12 outputs of .* has a line that this splits into 15 columns\./);
  const answers = [1, 2, 3].map((n) => ran(n, [`Kshelf${n}.+008+4711${n}+ksk`, `Kshelf${n}.+008+5822${n}+zsk`]));
  const key = (characters?: string): string => outputTrial({ ...asks([]), cells: [cell({ table: { format: 'delimited', separator: '+', columns: 4, header: false }, column: 3, select: { where: [{ column: 1, value: 'KshelfX.' }, { column: 4, value: 'zsk' }] } }, undefined, characters)] }, answers, undefined, (pointer) => pointer).join();
  assert.equal(key(), '', 'a cell that the executor takes is a value the device printed');
  assert.match(key('ABC'), /In case c1, round 2, that cell is "58221"\. The executor takes a cell of .* and fails the step for any other/);
  // An output with no more than the head of the table does not show what a row has, whichever is the newest.
  const whole = cell({ table: { format: 'delimited', separator: '|', columns: 1, header: true }, select: { row: 100 } }), rowsOf = (...runs: PastRun[]): string => outputTrial({ ...asks([]), cells: [whole] }, runs, undefined, (pointer) => pointer).join();
  assert.deepEqual([rowsOf(ran(1, HEAD.slice(1)), ran(2)).includes(`has ${JSON.stringify(row(2))} in column 1. The executor takes a cell of`), rowsOf(ran(1, HEAD.slice(1)))], [true, '']);
  // One row for each of two shelves.
  const table = { format: 'delimited', separator: '|', columns: 3, header: true }, state = ran(4, ['name|state|links', 'shelf4|UP|11', 'shelfb4|UP|22']), given: Asked['given'] = [[SHELF, ['shelf4']], [SHELF, ['shelfb4']]];
  const of = (where: string, more: Partial<PastRun['answers'][number]> = {}, select: CellSelection['select'] = { where: [{ column: 1, value: where }] }, characters = 'ABC'): string => outputTrial({ ...asks([], given), cells: [cell({ table, column: 3, select }, undefined, characters)] }, [{ ...state, given, answers: state.answers.map((answer) => ({ ...answer, ...more })) }], 'c4', (pointer) => pointer).join();
  assert.match(of('shelf4'), /that cell is "11"/);
  assert.match(of('shelf9'), /No earlier output kept here in full has exactly one such row\. In case c4, round 1, a row of the table has "22" in column 3/);
  assert.match(of('shelf9', {}, undefined, POLICY.characters), /No earlier output kept here in full has exactly one such row\.$/);
  // Which row is the second is not known of an output without its middle, nor does the length of the answer to another command say how many rows this one prints.
  assert.match(of('', { cut: true }, { row: 2 }), /split at "\|"\. In case c4, round 1, a row of the table has/);
  assert.match(of('', {}, { row: 9 }), /No earlier output kept here in full of "show widget links" has that many such rows/);
  assert.ok(!of('', { command: 'show widget links 2' }, { row: 9 }).includes('No earlier output'));
});

test('the facts take 1,500 characters at the most, and what there is no room for is named', () => {
  const facts = trial(asks(Array.from({ length: 9 }, (_, n) => `8123(shelfX) 0 ${n + 3} 65535`)));
  assert.ok(facts.join('').length < 1_700 && facts.at(-1)!.includes('/expects/8'), facts.join('\n'));
});

test('what is tried is what an assertion or a cell reads from a device command that only reads, but not what the echo holds; a text that must be absent is kept apart', () => {
  const f = fixture(), places = { of: (command: string) => (/^demo show/.test(command) ? '/commands/demo/show' : /^demo set/.test(command) ? '/commands/demo/set' : null), reads: (place: string) => place === '/commands/demo/show' };
  const looks = (id: string, output: string, op: string, literal: string) => ({ id, output, op, literal, quote: quote(), expectation: EXPECTED_REF });
  const read = readSlots(plan([{ kind: 'CONFIG', id: 'set', call: { object: 'ORBIT_0', method: 'command', args: ['demo set 5'], keywords: {} } },
    { kind: 'OBSERVE_ASSERT', id: 'see', call: { object: 'ORBIT_0', method: 'command', args: ['demo show'], keywords: {} }, assertions: [looks('one', 'see', 'found', 'state 5'), looks('two', 'see', 'found', 'state 5'), looks('gone', 'see', 'not_found', 'state 6'), looks('echo', 'see', 'found', 'demo show'), { ...looks('twice', 'see', 'found_times', 'state 5'), count: 2 }, { ...looks('age', 'see', 'number_after', 'show'), min: 1, max: 9 }] },
    { kind: 'OBSERVE_ASSERT', id: 'host', call: { object: 'client', method: 'shell', args: ['echo SYNTHETIC_READY'], keywords: {} }, assertions: [looks('ready', 'host', 'found', 'READY 1')] }]));
  assert.ok(read.ok, JSON.stringify(read));
  const asked = askedOf(read.slots, f.contract, f.profile, places);
  assert.deepEqual(asked.texts, [{ place: '/commands/demo/show', text: 'state 5', escaped: true, at: ['/blocks/1/assertions/0', '/blocks/1/assertions/1'] }, { place: '/commands/demo/show', text: 'state 5', escaped: true, count: 2, line: 'demo show', at: ['/blocks/1/assertions/4'] },
    { place: '/commands/demo/show', text: 'show', escaped: true, number: { op: 'number_after', min: 1, max: 9 }, at: ['/blocks/1/assertions/5'] }]);
  assert.deepEqual([asked.given, asked.cells, asked.absent], [[['/commands/demo/set', ['5']], ['/commands/demo/show', []]], [], [{ place: '/commands/demo/show', text: 'state 6', escaped: true }]]);
  const g = cellFixture(), cells = readSlots(cellPlan()); assert.ok(cells.ok, JSON.stringify(cells));
  assert.deepEqual(askedOf(cells.slots, g.contract, g.profile, places).cells, [], 'an executor that does not say which values it takes is not spoken for');
});

test('of a run of the compile are kept what its device commands were given and what the reads printed, without the echo, the prompt and the answer to a rejected command', () => {
  const places = { of: (command: string) => (command.startsWith('show widget links') ? LINKS : command.startsWith('widget door') ? DOOR : null), reads: (place: string) => place === LINKS };
  const step = (command: string, reply = '', more = {}) => ({ call: 'dut in enable', command, reply, ...more });
  const run = { case: 'c1', round: 2, verdict: 'pass', returns: 'returns-1', plan: '', log: '', steps: [step('widget door "door one" 192.0.2.70'), step('fetch /', 'HTTP 200', { host: true }),
    step('show widget links 5', `show widget links 5\n${HEAD[0]}\n${row(1)}\n[DEMO:Standalone Mode](engineer)#`), step('show widget links x', 'show widget links x\n          ^'), step('show widget links', row(2), { cut: true })] };
  assert.deepEqual(pastRunsOf([run], places), [{ case: 'c1', round: 2, given: [[DOOR, ['door one', '192.0.2.70']], [LINKS, ['5']], [LINKS, ['x']], [LINKS, []]],
    answers: [{ place: LINKS, command: 'show widget links 5', lines: [HEAD[0], row(1)] }, { place: LINKS, command: 'show widget links', lines: [row(2)], cut: true }] }]);
  const [{ answers: [long] }] = pastRunsOf([{ ...run, steps: [step('show widget links 20000', Array.from({ length: 1_200 }, (_, n) => row(n)).join('\n'))] }], places) as [PastRun];
  assert.deepEqual([long!.lines.length, long!.cut], [1_000, true], 'a table of thousands of lines is kept in part');
  const [{ answers: [wide] }] = pastRunsOf([{ ...run, steps: [step('show widget links', `key ${'a/b'.repeat(2_000)}`)] }], places) as [PastRun];
  assert.deepEqual([wide!.lines[0]!.length, wide!.cut], [1_000, true], 'and so is a very long line');
  // Of a read that was read again, and of a long output where the answer of the executor has no room, a part is left out. The words in its place are none of the device.
  const again = `(38211 characters left out) read 1 of 3: the checks saw the last one, which stands below; lines that it does not have, or has fewer times: 1:\n${row(7)}`, middle = `${row(1)}\n(900 characters left out)\n${row(9)}`, same = '(38211 characters left out) read 2 of 3: the checks saw the last one, which stands below and has every line of this one';
  assert.deepEqual(pastRunsOf([{ ...run, steps: [again, same, middle].map((reply) => step('show widget links', reply)) }], places)[0]!.answers.map(({ lines, cut }) => ({ lines, cut })), [{ lines: [row(7)], cut: true }, { lines: [row(1), row(9)], cut: true }]);
});

test('a name of the plan is known in any script and with any sign in it', () => {
  const runs = Array.from({ length: 12 }, (_, n): PastRun => ({ ...ran(n, [`开门 门${n}号 /page/${n}.html 3 (正常)`]), given: [[DOOR, [`门${n}号`, `/page/${n}.html`]]] })), said = (text: string): string => trial({ ...asks([text]), given: [[DOOR, ['东门', '/index']]] }, runs).join();
  assert.equal(said('开门 东门 /index 3 (正常)'), '');
  assert.match(said('东门 /index 3 (异常)'), /as far as "门0号 \/page\/0\.html 3 \("/);
});

test('neither a long path in one line nor very many lines hold the check up', () => {
  const paths = Array.from({ length: 12 }, (_, n) => ran(n, [`path ${'a1b2c3/'.repeat(120)}`, row(n)]));
  assert.ok(trial(asks(['5/6/7/8 9']), paths).join('').length < 700, 'one line does not fill the answer');
  const many = Array.from({ length: 30 }, (_, n) => ran(n, [...HEAD, ...Array.from({ length: 990 }, () => row(n))]));
  assert.match(trial(asks(['8123(shelfX) 0 9 65535']), many).join(), /None of the 30 outputs .* At least 20 have its form/);
  assert.deepEqual(trial(asks(['8123(shelfX) 0 9 65535']), [...many, ran(31, ['8123(shelfX) 0 9 65535'])]), [], 'one that is not compared by its lines has the text');
});

test('an auditor is told how often a text that must be absent stood in the answers other cases got to the same command, or that it stood in none, and nothing of the case itself', () => {
  const LOG = '/commands/show/widget/log', RULE = '/commands/widget/rule', said = (id: string, ...lines: string[]): PastRun => ({ case: id, round: 1, given: [[RULE, ['r1', '192.0.2.7']]], answers: [{ place: LOG, command: 'show widget log', lines }] });
  const hit = (n: number): string => `2026-12-24 07:0${n}:00 rule "r1" has been triggered`, runs = [said('c1', hit(1), 'admin: rule "r1" added'), said('c2', hit(2), hit(3)), said('c3', 'started'), said('own', 'rule "r1" deleted'), ran(5)];
  const told = (texts: string[], { place = LOG, given = [], of = runs }: { place?: string; given?: Asked['given']; of?: PastRun[] } = {}): string[] => absencesSeen({ absent: texts.map((text) => ({ place, text, escaped: true })), given }, of, 'own');
  const got = 'the 3 answers to "show widget log" that other cases of this compile got';
  assert.deepEqual(told(['r1']), [`"r1" stands in 2 of ${got}, most often in the line "2026-12-24 07:01:00 rule \\"r1\\" has been triggered".`]);
  assert.deepEqual([told(['r1'], { place: '/commands/show/widget/state' }), told(['r1'], { of: [runs[3]!] })], [[], []], 'a command that no other case sent, and the runs of the case itself');
  // "never printed" may stand in no answer because no device prints it, "mine" only because no other case has this name: of the second kind the auditor is told so.
  assert.deepEqual(told(['mine', 'never printed', 'mine too', '192.0.2.7'], { given: [[RULE, ['mine', '192.0.2.7']], [RULE, ['mine too']]] }), [`"mine", "mine too" stand in none of ${got}; no other case has them in its device commands.`, `"never printed", "192.0.2.7" stand in none of ${got}.`]);
  // A word is no such name where it is only a part of what the plan gives to a device, as "fail" of "failover-r2", nor is one that this plan gives to a device no more than the others do.
  assert.deepEqual(told(['fail', 'yours.example'], { given: [[RULE, ['failover-r2', '192.0.2.7']]] }), [`"fail", "yours.example" stand in none of ${got}.`]);
  assert.deepEqual(told(['from 192.0.2.9 to 192.0.2.7'], { given: [[RULE, ['mine', '192.0.2.9']], [RULE, ['mine', '192.0.2.7']]] }), [`"from 192.0.2.9 to 192.0.2.7" stands in none of ${got}; no other case has "192.0.2.9" in its device commands.`]);
  // As the runner compares: any blanks stand for one. Of an answer that was not kept to its end the number is the least there is.
  const kept = said('c4', 'started'), part: PastRun = { ...kept, answers: kept.answers.map((answer) => ({ ...answer, cut: true as const })) };
  assert.match(told(['rule  "r1"'], { of: [...runs, part] }).join(), /^"rule {2}\\"r1\\"" stands in at least 2 of the 4 answers/);
  assert.match(told(['never printed'], { of: [...runs, part] }).join(), /^"never printed" stands in none of the 4 answers .* got, as far as they were kept\.$/);
  const many = Array.from({ length: 20 }, (_, n) => `name${n}-${'x'.repeat(150)}`);
  assert.deepEqual([told(many).length, many.filter((name) => !told(many)[0]!.includes(name))], [1, []], 'each of many long names is told');
});
