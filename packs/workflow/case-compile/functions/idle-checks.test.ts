import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapedLiteral } from './blocks.ts';
import { escapedTexts, ownTextAdvice, unusedReadings } from './idle-checks.ts';

const expect = (text: string, of = 'forwarded') => ({ text, after: 1, quote: { reference: 'src:synthetic', text: of } });

test('a check of a log that finds only a marker of the plan and the name in its own request is named; one that finds the rule is not', () => {
  const step = (object: string, method: string, line: string, id?: string) => ({ object, method, args: [line], ...(id ? { id } : {}) });
  const steps = [step('dut0', 'cmd_config', 'filter rule "rule1" "*.example.com" drop'), step('dut0', 'cmd_config', 'log query custom "probe client:%c %n"', 'format'), step('host0', 'cmd', 'lookup www.example.com', 'ask'), step('dut0', 'cmd_enable', 'show log', 'read')];
  const on = (text: string, more = {}) => ({ ...expect(text, 'the log shows the match'), after: 4, ...more });
  const [advice, ...rest] = ownTextAdvice([on('probe[ \\t]+client:192\\.0\\.2\\.10[ \\t]+www\\.example\\.com')], steps);
  assert.equal(rest.length, 0);
  assert.match(advice!, /on the output of read finds only what this plan wrote itself: "probe" in format, "client" in format, "www\.example\.com" in ask\./);
  assert.equal(ownTextAdvice([on('www.example.com')], steps).length, 1);
  // A step without a name is called by its place in the plan, never by a number: the program puts steps of its own between those of the writer.
  assert.match(ownTextAdvice([on('www.example.com')], steps.map(({ id: _, ...unnamed }) => unnamed)).join(), /on the output of \/steps\/3 finds only what this plan wrote itself: "www\.example\.com" in \/steps\/2\./);
  // The configured name of the rule, a word of the product, an address alone, an absence, and what the host itself prints are no such text.
  for (const other of [on('rule1'), on('probe.*dropped'), on('192.0.2.10'), on('www.example.com', { op: 'not_found' as const }), on('www.example.com', { after: 3 })]) assert.deepEqual(ownTextAdvice([other], steps), []);
  // A read of the setting itself shows the format as it was configured.
  assert.deepEqual(ownTextAdvice([on('probe client', { after: 5 })], [...steps, step('dut0', 'cmd_enable', 'show log query custom')]), []);
  // Another check of the same output that finds more covers the marker.
  assert.deepEqual(ownTextAdvice([on('probe'), on('rule "rule1" matched')], steps), []);
});

test('a text copied from the log of the runner is refused with the text behind it; one the output can print as it stands is not', () => {
  const steps = [{ args: ['dig @192.0.2.10 www.example.com'] }, { args: ['rewrite rule "a[ \\t]+b" drop'] }], all = () => true;
  const texts = (...of: string[]) => escapedTexts(of.map((text) => expect(text)), steps, all).map(({ expect: at, message }) => [at, /Written as the output prints it, the text is (.*)$/.exec(message)?.[1] ?? null]);
  // The pattern of any text with a blank in it, however many signs it holds, leads back to that text.
  for (const text of ['status: NOERROR', 'flags: qr aa rd; QUERY: 1', 'www.example.com. 0 IN A 192.0.2.30', 'rule "rule1" (a|b) [c] matched.']) assert.deepEqual(texts(text, escapedLiteral(text)), [[1, text]], text);
  // A pattern of the plan's own has no text behind it, a tab may stand in the sign for blanks, and one text is said once.
  assert.deepEqual(texts('log[ \\t]+[^ \\t]+[ \\t]+www\\.example\\.com', 'status:[ \t]+NOERROR', 'status:[ \t]+NOERROR'), [[0, null], [1, 'status: NOERROR']]);
  // A rule that the plan configures prints its own pattern, and an operator that takes the text as it is does not escape it.
  assert.deepEqual(texts('a[ \\t]+b'), []);
  assert.deepEqual(escapedTexts([expect('status:[ \\t]+NOERROR')], steps, () => false), []);
});

test('a number held against a range alone is named where the plan read the same command before and uses nowhere what it got; a plan that compares, or has nothing to compare, is not', () => {
  const read = (id: string, more = {}) => ({ object: 'dut0', method: 'cmd_enable', args: ['show counters'], id, output: true, ...more }), sends = { object: 'host0', method: 'cmd', args: ['send 2 streams'], id: 'send' };
  const steps = [read('kept', { save_as: 'first' }), sends, read('seen')], asks = (more = {}) => ({ ...expect('over_limit :', 'counts what is over the limit'), after: 3, op: 'number_after' as const, min: 1, max: 4294967295, ...more });
  assert.deepEqual(unusedReadings([asks()], steps), [{ expect: 0, message: 'kept and seen both read "show counters", and nothing in the plan uses what the first of them got. This check holds the number against a range alone: a number from 1 to 4294967295 directly after "over_limit :". It passes whether or not the number changed between the two' }]);
  // An output that is only kept in the log is such a reading as well, and steps of a plan without blocks have no names.
  assert.equal(unusedReadings([asks()], [read('logged'), ...steps.slice(1)]).length, 1);
  assert.match(unusedReadings([asks()], steps.map(({ id: _, ...unnamed }) => unnamed))[0]!.message, /^An earlier step and the step of this check both read "show counters"/);
  const quiet: Array<[string, Parameters<typeof unusedReadings>[0], Parameters<typeof unusedReadings>[1]]> = [
    ['a cell is taken out of the first reading', [asks()], [steps[0]!, sends, read('seen'), { object: 'dut0', method: 'table_cell', args: ['pick'], id: 'cell', input_register: 'first' }]],
    ['a cell is taken out of the second one', [asks()], [steps[0]!, sends, read('seen', { save_as: 'second' }), { object: 'dut0', method: 'table_cell', args: ['pick'], id: 'cell', input_register: 'second' }]],
    ['both readings are compared', [asks(), { ...expect('x'), after: 3, register: 'first', actual_register: 'second', comparison: 'differs' }], steps],
    ['one number alone is asked for', [asks({ min: 3, max: 3 })], steps],
    ['a text is asked for', [{ ...expect('over_limit :'), after: 3, operator: 'found' }], steps],
    ['the first reading has a check of its own', [asks(), { ...expect('over_limit :'), after: 1, operator: 'found' }], steps],
    ['another command was read before', [asks()], [read('kept', { args: ['show version'] }), sends, read('seen')]],
    ['another device was read before', [asks()], [read('kept', { object: 'dut1' }), sends, read('seen')]],
    ['the device cleared its counters between the readings', [asks({ after: 4, max: 5 })], [steps[0]!, { object: 'dut0', method: 'cmd_enable', args: ['clear counters'], id: 'clear' }, sends, read('seen')]],
    ['the device was configured between them, in a partition of its own', [asks({ after: 4 })], [steps[0]!, { object: 'part0', method: 'cmd_config', args: ['limit 1'], id: 'set' }, sends, read('seen')]],
    ['the command is read again only after the check', [asks({ after: 1 })], [read('seen'), sends, read('kept', { save_as: 'first' })]],
  ];
  for (const [why, expects, plan] of quiet) assert.deepEqual(unusedReadings(expects, plan), [], why);
  // Another table read between the two changes nothing, and neither does what a host does.
  assert.equal(unusedReadings([asks({ after: 4 })], [steps[0]!, sends, read('table', { args: ['show sessions'] }), read('seen')]).length, 1);
});
