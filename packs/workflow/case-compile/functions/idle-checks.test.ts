import assert from 'node:assert/strict';
import { test } from 'node:test';
import { escapedLiteral } from './blocks.ts';
import { emptyAbsences, escapedTexts, lookupsThatMayFail, ownTextAdvice } from './idle-checks.ts';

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

test('the absence of a Chinese sentence that no command puts on the device is refused; one the plan configured there, or one read on a host, is not', () => {
  const step = (object: string, method: string, line: string) => ({ object, method, args: [line] });
  const steps = [step('dut0', 'cmd_config', 'filter rule "rule1" drop'), step('dut0', 'cmd_config', 'note "旧说明"'), step('host0', 'cmd', 'fetch http://192.0.2.10/'), step('dut0', 'cmd_enable', 'show log')];
  const absent = (text: string, after: number) => ({ ...expect(text, '日志未打印匹配规则'), after, op: 'not_found' as const });
  const [found, ...rest] = emptyAbsences([absent('匹配规则', 4), absent('旧说明', 4), absent('rule1', 4), absent('页面不存在', 3), { ...expect('匹配规则'), after: 4 }], steps);
  assert.deepEqual([found!.expect, rest.length], [0, 0]);
  assert.match(found!.message, /^The output of "show log" never carries "匹配规则"/);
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

test('a plan is refused when a failed answer passes every check of every lookup in it', () => {
  const steps = [{ args: ['dig -b 192.0.2.20 @192.0.2.10 www.example.com +tcp +time=2'] }, { args: ['dig @192.0.2.10 www.example.com'] }];
  const on = (text: string, after = 1) => ({ ...expect(text), after });
  const refused = (...of: Array<ReturnType<typeof on>>) => lookupsThatMayFail(of, steps) !== null;
  for (const weak of [';; Got answer:', ';;[ \\t]+Got[ \\t]+answer:', 'flags:[ \\t]+qr[ \\t]+rd[ \\t]+ra', 'www.example.com', 'ANSWER: 0', 'status:']) assert.ok(refused(on(weak)), weak);
  for (const strong of ['status: NOERROR', '192.0.2.30', 'status: SERVFAIL', 'flags: qr aa rd', 'no servers could be reached']) assert.ok(!refused(on(';; Got answer:'), on(strong)), strong);
  // A lookup before the rule is set may show only that the device answers, when the one after it is checked for what the rule does.
  assert.ok(!refused(on('status:'), on('timed out', 2)));
  assert.ok(!refused());
  // A failed answer carries the name three times with the echo of the command: a check of that count passes on it, one of another count does not.
  const times = (count: number) => ({ ...on('www.example.com'), operator: 'found_times', count });
  assert.ok(refused(times(3))); assert.ok(!refused(times(4)));
  // It prints how long the query took, and that is no more an answer than the text before it.
  const took = (min: number, max: number) => ({ ...on('Query time:'), operator: 'number_after', min, max });
  assert.ok(refused(took(0, 50))); assert.ok(!refused(took(5, 50)));
  assert.equal(lookupsThatMayFail([on('Got answer')], [{ args: ['show log'] }]), null);
});
