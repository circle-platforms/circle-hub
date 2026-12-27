import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchPattern, timesFound } from './block-runtime.ts';
import { foundIn, foundSaid, printedUnder, stepAnswer, type LooksFor } from './found-count.ts';

const at = (lines: readonly string[]): string => lines.map((line) => `2026-01-02 10:00:00 ${line}`).join('\n');
const rows = (count: number, name: string): string[] => Array.from({ length: count }, (_, n) => `198.51.100.${n} -> 80(${name})  idle`);
/** What is said of a check, given the text that the log prints under it. */
const said = (check: LooksFor, printed: readonly string[], command = 'show widget links'): string => {
  const answer = printedUnder(at(['####### step2: 看', '#### Fail Num 1: fail to find x in: ', ...printed, '####### step4: 下一步']), 2, command), found = answer && foundIn(answer, check);
  return found ? foundSaid(found) : '';
};
const counted = (text: string, count: number): LooksFor => ({ text, op: 'found_times', count });

test('a text is counted as the executor counts it: the matches of its pattern in the whole output, a run of blanks as one, none over another', () => {
  assert.deepEqual([timesFound('up  up\tup\nup', searchPattern({ text: 'up' })), timesFound('w  1\nw \t1\nw1', searchPattern({ text: 'w 1' })), timesFound('aaaa', searchPattern({ text: 'aa' })), timesFound('x(w)y (w) w', searchPattern({ text: '(w)' })), timesFound('', 'up')], [4, 2, 2, 2, 0]);
});

test('of a check that counts the number is told that stood in the output, with those in the echo of the command, and nothing where the output has the number that was asked for', () => {
  const table = ['show widget links', 'Client  Widget', ...rows(99, 'w1'), ...rows(1, 'w2'), 'demo#'];
  assert.equal(said(counted('(w1)', 100), table), 'the output has it 99 times');
  assert.equal(said(counted('(w2)', 2), table), 'the output has it 1 time');
  assert.equal(said(counted('(w3)', 2), table), 'the output does not have it');
  assert.equal(said(counted('(w1)', 99), table), '', 'the check cannot have read this output');
  assert.equal(said(counted('w1', 3), ['show widget links "name=w1"', 'w1 up', 'demo#'], 'show widget links "name=w1"'), 'the output has it 2 times, 1 of them in the echo of the command');
  assert.equal(said(counted('w1', 3), ['show widget links "name=w1"', 'none', 'demo#'], 'show widget links "name=w1"'), 'the output has it 1 time in the echo of the command');
  // The output of a script has no echo, and a command that is not at the top of what was read is none either.
  assert.equal(said(counted('w1', 3), ['w1 up', 'w1 up'], 'probe.py w1'), 'the output has it 2 times');
  assert.equal(said({ text: '(w1)', op: 'found' }, table), '', 'a text that was not found is said to be missing by the log itself');
});

test('of a check of a number those are told that stood beside the text, or that none did', () => {
  const age: LooksFor = { text: '(s)', op: 'number_before', min: 45, max: 60 }, ages = (...all: Array<number | string>): string[] => ['show widget links', ...all.map((one) => `w1  up  ${one}(s)`), 'demo#'];
  assert.equal(said(age, ages(61, 9, 61, 120)), 'the output has 9, 61 and 120 there');
  assert.equal(said(age, ages(61)), 'the output has 61 there');
  assert.equal(said(age, ages(...Array.from({ length: 30 }, (_, n) => n + 1))), 'the output has 30 different numbers, from 1 to 30, there');
  assert.equal(said(age, ages('-', '12:50')), 'the output has that text, and no number that stands alone there');
  assert.equal(said(age, ['show widget "(s)"', 'none', 'demo#'], 'show widget "(s)"'), 'the output has that text only in the echo of the command');
  assert.equal(said(age, ['show widget links', 'none', 'demo#']), 'the output does not have that text');
  assert.equal(said(age, ages(50, 70)), '', 'a number of the range is there, so this is not what the check read');
  assert.equal(said({ ...age, op: 'number_after', text: 'age' }, ['show widget links', 'age 7', 'demo#']), 'the output has 7 there');
});

test('nothing is told where the gateway kept a part back in which the text may have stood; a path in the echo is that of the command', () => {
  const list = 'cat /tmp/w1.log /tmp/w2.log';
  assert.equal(said(counted('w1', 5), ['cat <internal-path> <internal-path>', 'w1 up', 'host1#'], list), 'the output has it 2 times, 1 of them in the echo of the command');
  for (const kept of ['==> <internal-path> <==', 'key ****', 'home <user-home>/w1', '(900 characters left out)', 'w1 up ... (900 characters left out) ... w1 up']) assert.equal(said(counted('w1', 5), ['cat <internal-path>', kept, 'w1 up', 'host1#'], list), '', kept);
  assert.equal(said(counted('w1', 5), [list, 'w1 up', 'root@host1:<user-home># '], list), 'the output has it 2 times, 1 of them in the echo of the command', 'the prompt shows the directory of the host');
  assert.equal(said(counted('w1', 5), [list, '********', 'w1 up', 'host1#'], list), 'the output has it 2 times, 1 of them in the echo of the command', 'a line of asterisks is the output of its own');
});

test('what a check was given ends at the next line of the runner, whatever signs the output has, and is not known from the closing list of the log', () => {
  const log = at(['####### step2: 看', '192.0.2.1 - sends command in enable: show widget links', '#### Fail Num 1: fail to find \\(w1\\) 5 times in : ', 'show widget links', '#### section one ####', '(w1)', 'executes command: (w1)', 'demo#', '#### Success Num 1: successed to find up in : ', '(w1)', '################# The failed check point num:   1   ####', '#### Fail Num 1: fail to find \\(w1\\) 5 times']);
  assert.deepEqual(printedUnder(log, 3, 'show widget links'), { echo: 'show widget links', reply: '\n#### section one ####\n(w1)\nexecutes command: (w1)\ndemo#' });
  assert.deepEqual([printedUnder(log, 12), printedUnder(log, 40), printedUnder(at(['#### Fail Num 1: fail to find x in: ', '', '####### step3: 看']), 1)], [null, null, null]);
});

test('of an output whose beginning did not come back that is said with the count', () => {
  const end = stepAnswer('', '\n(w1)  1(s)\n(w1)  2(s)\ndemo#', 'show widget links', true), says = (check: LooksFor): string | null => { const found = foundIn(end, check); return found && foundSaid(found); };
  assert.deepEqual([20_000, 2, 1].map((count) => says(counted('(w1)', count))), Array(3).fill('the end of the output, all that the session file has of it, has it 2 times'), 'also where the part has as many as the check asks for');
  assert.equal(says({ text: '(s)', op: 'number_before', min: 5, max: 6 }), 'the end of the output, all that the session file has of it, has 1 and 2 there');
  assert.equal(says(counted('(w2)', 2)), null, 'nothing but the text says that the part is of this output');
});
