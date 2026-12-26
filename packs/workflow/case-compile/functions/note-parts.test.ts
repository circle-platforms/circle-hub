import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFailurePacket } from './failure-packet.ts';
import { settleNoteParts, sourceLine } from './note-parts.ts';

const AUTOID = '990000000000001000', REF = `tree:${'a'.repeat(64)}/commands/widget/open@${'b'.repeat(64)}`;
const LINES = { all: ['测试示例协议', '执行 widget open "demo://192.0.2.5"', '打开成功'], expected: ['打开成功'] };
const LOG = 'step 1\n% Unknown command: widget open\nstep 2';
const packet = buildFailurePacket({ pack: 'case-compile@0', autoid: AUTOID, round: 1, verificationRun: 'run_x', job: 'j', verdict: 'fail', log: { file: 'returns-1/j/log.txt', text: LOG }, sessions: [], rejected: [], plan: null, commands: [], batch: null, rounds: [] });
const manual = '目前，该命令不支持 demo 协议。';
const base = { autoid: AUTOID, packet, noteMax: 4000, deviceTexts: [LOG], authored: LINES, statements: async () => new Map([[REF, `说明\n${manual}\n`]]) };
const said = { judged: '未通过（模型的判断，未经确认）', remedy: '由作者确认' };

test('a quote stands for the line of its source that it is part of, or that it holds whole', () => {
  assert.equal(sourceLine('widget open', LINES.all), 'widget open');
  assert.equal(sourceLine('执行 widget open "demo://192.0.2.5"；期望：打开成功', LINES.all), LINES.all[1], 'two lines joined: the longer one');
  assert.equal(sourceLine('打开了', LINES.all), null);
  assert.equal(sourceLine(' \r\n', LINES.all), null);
});

test('a claim against the test case is kept with the author\'s own line and the reference alone', async () => {
  const claim = { author: '执行 widget open "demo://192.0.2.5" → 打开成功', manual, reference: `plan-run/knowledge/commands.txt:14 · 引用 ${REF}（见同文件:13）` };
  const got = await settleNoteParts({ ...said, author_conflict: claim }, base);
  assert.deepEqual(got, { given: { ...said, author_conflict: { author: LINES.all[1], manual, reference: REF } }, left: [] });
  for (const [change, why] of [[{ author: '作者没有写过的话' }, /author quotes no line of the test case/], [{ manual: '该命令支持 demo 协议。' }, /manual is not in the words of what the reference names/], [{ reference: `src:${'c'.repeat(64)}` }, /is no entry of the manual and command tree this run locked and no specification bound to this compile/]] as const) {
    const bad = await settleNoteParts({ ...said, author_conflict: { ...claim, ...change } }, base);
    assert.deepEqual([bad.given, bad.left.length], [said, 1]);
    assert.match(bad.left[0]!, why);
  }
  const chapter = `tree:${'a'.repeat(64)}/manual/cli/示例@${'b'.repeat(64)}`, unnamed = await settleNoteParts({ ...said, author_conflict: { ...claim, reference: chapter } }, { ...base, statements: async () => new Map([[chapter, `说明\n${manual}\n`]]) });
  assert.deepEqual([unnamed.given, unnamed.left.length], [said, 1]);
  assert.match(unnamed.left[0]!, /without naming the command/, 'a paragraph of a chapter may speak of any command of the chapter');
  const unread = await settleNoteParts({ ...said, author_conflict: claim }, { ...base, statements: async () => null });
  assert.deepEqual([(unread.given.author_conflict as { reference: string }).reference, unread.left], [REF, []], 'a manual that cannot be read here is left to the delivery');
});

test('a manual entry about a command this case has nothing to do with is no conflict of the case', async () => {
  const claim = { author: LINES.all[1], manual, reference: REF }, sending = (...paths: string[]) => ({ ...packet, commands: paths.map((path, n) => ({ id: `M${n + 1}`, kind: 'reference', command: '', path, text: '' })) });
  const settle = (about: string[] | null, sent: unknown) => settleNoteParts({ ...said, author_conflict: claim }, { ...base, packet: sent, commandsOf: async () => about });
  const other = await settle(['/commands/show/gadget/current'], sending('/commands/widget/open'));
  assert.deepEqual([other.given, other.left], [said, ['author_conflict: the quoted text is about show gadget current; the plan that ran does not send it and no line of the test case has these words']]);
  for (const [about, sent] of [[['/commands/widget/open'], sending('/commands/widget/open')], [['/commands/widget'], sending('/commands/widget/open')], [['/commands/widget/open'], sending('/commands/show/widget')], [null, sending('/commands/show/widget')], [['/commands/show/gadget/current'], sending()]] as const)
    assert.deepEqual((await settle(about as string[] | null, sent)).left, [], 'a command the plan sends, one the author names, and an entry or a plan nothing is known of');
  // An author names a setting by its last word, also one he leaves as it is, which the plan then does not send.
  const named = (line: string) => settleNoteParts({ ...said, author_conflict: { ...claim, author: line } }, { ...base, authored: { all: [...LINES.all, line], expected: LINES.expected }, packet: sending('/commands/widget/open'), commandsOf: async () => ['/commands/widget/settings/tablesize'] });
  assert.deepEqual((await named('tablesize 不设置，取默认值')).left, []);
  for (const other of ['一行没有提到这一项的原句', 'maxtablesizes 设为 5']) assert.equal((await named(other)).left.length, 1, other);
});

test('a line of a bound specification is kept as its file has it, and one on a command this case has nothing to do with is no conflict of the case', async () => {
  const spec = `src:${'d'.repeat(64)}`, text = '# 合成规格\n\n> demo 协议的地址打开时，设备只计数、\n> 不打开窗口。\n\nshow gadget 列出全部窗口。\n\n旧版不支持 demo 协议的计数。\n\n| demo 协议 |' + ' '.repeat(4_100) + '| 只计数 |\n';
  const settle = (quote: string, about: string[] | null = null) => settleNoteParts({ ...said, author_conflict: { author: LINES.all[1], manual: quote, reference: `sources/evidence (spec.md), cited as ${spec}` } },
    { ...base, packet: { ...packet, commands: [{ id: 'M1', kind: 'reference', command: '', path: '/commands/widget/open', text: '' }] }, statements: async () => new Map([[spec, text]]), commandsOf: async (reference, passage) => (reference === spec && passage.includes('gadget') ? ['/commands/show/gadget'] : about) });
  assert.deepEqual(await settle('demo 协议的地址打开时，设备只计数、不打开窗口。'), { given: { ...said, author_conflict: { author: LINES.all[1], manual: 'demo 协议的地址打开时，设备只计数、\n> 不打开窗口。', reference: spec } }, left: [] });
  assert.match((await settle('demo 协议的地址打开时，设备只计数且不打开窗口。')).left[0]!, /manual is not in the words of what the reference names/, 'its words in another order, or others, are no quote');
  assert.match((await settle('show gadget 列出全部窗口。')).left[0]!, /the quoted text is about show gadget; the plan that ran does not send it/);
  assert.match((await settle('旧版不支持 demo 协议的计数。')).left[0]!, /the quoted line says that something is not supported, and a specification also says so of the product before its change/);
  // With the device saying so too it is no word on what was before.
  const refused = 'The demo protocol is not supported.', both = await settleNoteParts({ ...said, evidence: refused, author_conflict: { author: LINES.all[1], manual: '旧版不支持 demo 协议的计数。', reference: spec } }, { ...base, deviceTexts: [refused], statements: async () => new Map([[spec, text]]) });
  assert.deepEqual([both.given.evidence, (both.given.author_conflict as { manual: string }).manual, both.left], [refused, '旧版不支持 demo 协议的计数。', []]);
  const long = await settle('| demo 协议 | | 只计数 |');
  assert.deepEqual([long.given, long.left.length], [said, 1], 'a passage that a note cannot hold is left out, and the conclusion stays'); assert.match(long.left[0]!, /author_conflict\.manual has \d+ characters \(limit: 4000\)/);
});

test('what shows that the function took effect is what a device or a test host printed: the words of a step, a command and the result of a check are the executor\'s own', async () => {
  const at = (...lines: string[]) => lines.map((line) => `2026-12-25 08:00:02 ${line}`), run = at('***********************    case discription    ***********************', '#######   step2: 查看日志，里面应该有', 'widget has been opened', '192.0.2.70 - sends command in enable: show widget log', '#### Success Num 1: successed to find widget has been opened in : ', 'show widget log', 'start of buffer', '', 'INFO widget has been opened.', 'DUT#').join('\n');
  const here = { ...base, deviceTexts: [run], packet: buildFailurePacket({ pack: 'case-compile@0', autoid: AUTOID, round: 1, verificationRun: 'run_x', job: 'j', verdict: 'fail', log: { file: 'returns-1/j/log.txt', text: run }, sessions: [{ file: 'returns-1/j/host1.txt', text: 'show widget log\n[test@host1 ~]$ show widget log\nwidget is open' }], rejected: [], plan: null, commands: [], batch: null, rounds: [] }) };
  const settle = async (in_force: unknown) => { const { given, left } = await settleNoteParts({ ...said, defect_candidate: { repro: '合成', expected: '打开成功', actual: { excerpt: 'log', from_line: 9, to_line: 9 }, in_force } }, here); return [(given.defect_candidate as { in_force?: unknown }).in_force, left]; };
  const lines = (from_line: number, to_line: number, excerpt = 'log') => ({ excerpt, from_line, to_line }), own = (from: number, to: number, of = 'log') => [null, [`defect_candidate.in_force: lines ${from}-${to} of ${of} are the executor's own, the words of a step, a command that it sent or the result of a check, and no device or test host printed them`]];
  assert.deepEqual(await settle(lines(2, 10)), [at('start of buffer', '', 'INFO widget has been opened.').join('\n'), []], 'of the lines that are named those that were printed, an empty one among them');
  assert.deepEqual([await settle(lines(1, 6)), await settle(lines(1, 2, 'host1'))], [own(1, 6), own(1, 2, 'host1')], 'the words of the step have the text, and the echo of a command is none');
  assert.deepEqual(await settle(null), [null, []]);
  assert.match(String((await settle(lines(40, 41)))[1]), /not inside log/);
  assert.match(String((await settle('INFO widget has been opened.'))[1]), /names no lines of a device output/);
});

test('a claim against the device takes the answer by its lines; what does not hold is left out and the conclusion stays', async () => {
  const claim = { repro: '执行 widget open', expected: '打开成功（原句）', actual: { excerpt: 'log', from_line: 2, to_line: 2 } };
  assert.deepEqual((await settleNoteParts({ ...said, defect_candidate: claim }, base)).given.defect_candidate, { repro: claim.repro, expected: '打开成功', actual: '% Unknown command: widget open' });
  const outside = await settleNoteParts({ ...said, evidence: { excerpt: 'log', from_line: 2, to_line: 2 }, defect_candidate: { ...claim, actual: { excerpt: 'log', from_line: 9, to_line: 9 } } }, base);
  assert.deepEqual([outside.given, outside.left.length], [{ ...said, evidence: '% Unknown command: widget open' }, 1]);
  const both = await settleNoteParts({ ...said, defect_candidate: claim, author_conflict: { author: LINES.all[1], manual, reference: REF } }, base);
  assert.deepEqual([both.given, both.left.length], [said, 2], 'a conclusion that lays it on both lays it on neither');
});
