import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { escapedLiteral } from './blocks.ts';
import { numberPattern, numberSaid, numberSaidEnglish, rangeProblems, rangeStandsIn, type NumberCheck } from './number-check.ts';

const before = (min: number, max: number): NumberCheck => ({ op: 'number_before', min, max }), after = (min: number, max: number): NumberCheck => ({ op: 'number_after', min, max });
const searched = (check: NumberCheck, text: string): RegExp => new RegExp(numberPattern(check, escapedLiteral(text)));
/** The table a synthetic device prints, with its age at the end of the row. */
const row = (age: string): string => `192.0.2.1 40001 -> 192.0.2.2 80(front)  321   1   65535 192.0.2.3 40002 -> 192.0.2.4 8080(back)  -   -   -    ${age}(s)\r\n`;

/** What a check asks for, and outputs it passes on and outputs it fails on. */
const CASES: ReadonlyArray<[what: string, check: NumberCheck, text: string, passes: string[], fails: string[]]> = [
  ['the age at the end of a row', before(45, 60), '(s)', [row('58'), row('45'), row('60'), row('59.9'), row('60.0'), row('058'), row('58 ')], [row('62'), row('44'), row('158'), row('5'), row('580'), row('60.5'), row('5.58'), row('-58'), row('-'), row('')]],
  ['a range over powers of ten', after(98, 1203), 'rows:', ['rows: 98', 'rows:99', 'rows: 100', 'rows: 999 in all', 'rows: 1000', 'rows: 1203'], ['rows: 97', 'rows: 1204', 'rows: 12030', 'rows: 9', 'rows: 9800']],
  ['a number at the start of the output, one at its end, and one alone on its line', before(1, 9), 'up', ['7 up', 'a\n7 up\nb', 'all\r\n7up'], ['17 up', '7\nup', 'up 7']],
  ['the number at its place among others of the row', after(1, 16384), '80(front)', [row('58')], [row('58').replace('321', '0'), row('58').replace('321', '16385'), row('58').replace('321', '-')]],
  ['one of several rows is enough', before(45, 60), '(s)', [row('3') + row('58'), row('58') + row('3')], [row('3') + row('300')]],
  ['a text of signs that mean something in a pattern', after(2, 3), 'a.b*[c]\\d|(x)+?^$ {1}', ['a.b*[c]\\d|(x)+?^$ {1}2', 'a.b*[c]\\d|(x)+?^$  \t{1} 3'], ['aXb*[c]\\d|(x)+?^$ {1} 2', 'a.b*[c]\\d|(x)+?^$ {1} 4', 'c 2']],
  ['an empty output', before(0, 9), 'x', [], ['', '\r\n']],
  ['a number that stands alone before the text', before(50, 60), 'ms', ['58ms', '(58 ms)', '=58ms', '个58ms', '3,58 ms'], ['x58 ms', '_58ms', '1.2.58ms', '12:58 ms', '10-58 ms', '1e+58 ms', '58:30 ms']],
  ['a number that stands alone after it, with its unit or without', after(0, 60), 'time', ['time 58', 'time 58ms', 'time 58%', 'time 0.045 ms', 'time 58.', 'time 58, 4', 'time 58/60'], ['time=58', 'time58', 'time 58.5.1', 'time 58:30', 'time 58-60', 'time 0x3a', 'time 0xff', 'time 58ab1', 'time 3h20m', 'time -58', 'time 2.1e+09', 'time 192.0.2.1']],
  ['one number and no other', after(5, 5), 'CC', ['CC 5', 'CC 5.0'], ['CC 15', 'CC 50', 'CC 5.1', 'CC 4']],
];

test('a check of a number passes on the numbers of its range beside its text and on nothing else', () => {
  for (const [what, check, text, passes, fails] of CASES) {
    for (const output of passes) assert.ok(searched(check, text).test(output), `${what}: ${JSON.stringify(output)}`);
    for (const output of fails) assert.ok(!searched(check, text).test(output), `${what}: ${JSON.stringify(output)}`);
  }
  for (const [min, max] of [[0, 0], [0, 7], [7, 7], [8, 12], [45, 60], [99, 101], [98, 1203], [505, 595], [999, 1000], [1000, 1999], [1, 1203], [0, 2500]] as const) {
    const [ahead, behind] = [searched(before(min, max), 'q'), searched(after(min, max), 'q')];
    for (let n = 0; n <= 2600; n++) assert.deepEqual([ahead.test(`a ${n} q`), behind.test(`q ${n} a`)], [n >= min && n <= max, n >= min && n <= max], `${n} in ${min}..${max}`);
  }
  assert.ok(searched(before(0, Number.MAX_SAFE_INTEGER), 'q').test(`${Number.MAX_SAFE_INTEGER} q`));
});

const python = spawnSync('python3', ['-c', '']).status === 0 ? false : 'no python3 here';
test('Python, whose re the executor searches with, reads the pattern as JavaScript does', { skip: python }, () => {
  const rows = CASES.flatMap(([, check, text, passes, fails]) => [...passes, ...fails].map((output) => ({ pattern: searched(check, text).source, output }))).concat([1, 97, 98, 999, 1000, 1203, 1204, 9999].map((n) => ({ pattern: searched(before(98, 1203), 'q').source, output: `${n}q` })));
  const ran = spawnSync('python3', ['-I', '-c', 'import json,re,sys\nprint(json.dumps([bool(re.compile(r["pattern"],re.DOTALL).search(r["output"])) for r in json.load(sys.stdin)]))'], { input: JSON.stringify(rows), encoding: 'utf8', timeout: 20_000 });
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(JSON.parse(ran.stdout), rows.map(({ pattern, output }) => new RegExp(pattern).test(output)));
});

test('a range that is not whole is told at its field, with what stands there', () => {
  const told = (raw: Record<string, unknown>) => rangeProblems(raw).map(({ field, english }) => [field, english]);
  assert.deepEqual([told({ op: 'number_before', min: 45, max: 60 }), told({ op: 'number_after', min: 0, max: 0 }), told({ op: 'found_times', count: 2 }), told({})], [[], [], [], []]);
  assert.deepEqual(told({ op: 'number_before', min: 45 }), [['max', 'max received nothing; op number_before takes min and max, whole numbers from 0']]);
  assert.deepEqual(told({ op: 'number_after', min: -1, max: 2.5 }).map(([field, says]) => [field, says!.slice(0, 17)]), [['min', 'min received -1; '], ['max', 'max received 2.5;']]);
  assert.deepEqual(told({ op: 'number_before', min: 60, max: 45 }), [['max', 'max received 45, which is less than min, 60']]);
  assert.deepEqual(told({ op: 'found', max: 9 }), [['max', 'max received 9; it goes with op number_before and number_after only, and op received "found"']]);
  assert.deepEqual(told({ min: 9 }), [['min', 'min received 9; it goes with op number_before and number_after only, and op received nothing']]);
});

test('a range is the author\'s where his sentence has both ends as numbers, and not as parts of others', () => {
  const stands = (sentence: string): boolean => rangeStandsIn(sentence, { min: 45, max: 60 });
  assert.deepEqual(['间隔 45 到 60 秒', '45~60秒。', '在60与45之间', '间隔 145 到 60 秒', '45 秒以上', '192.0.2.45 的 60 个连接', '45.5 到 60'].map(stands), [true, true, true, false, false, false, false]);
  assert.ok(rangeStandsIn('没有数', {}), 'a check without a range has none to look for');
});

test('people and models read the check in words', () => {
  assert.deepEqual([numberSaid(before(45, 60), '“(s)”'), numberSaid(after(5, 5), '“CC”')], ['“(s)”前面的数在 45 到 60 之间（含 45 和 60）', '“CC”后面的数是 5']);
  assert.deepEqual([numberSaidEnglish(before(45, 60), '"(s)"'), numberSaidEnglish(after(5, 5), '"CC"')], ['a number from 45 to 60 directly before "(s)"', 'the number 5 directly after "CC"']);
});
