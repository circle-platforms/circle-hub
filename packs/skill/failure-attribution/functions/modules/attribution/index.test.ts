import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTRIBUTION_TO_IEEE1044 as CONTRACT_IEEE1044 } from '../../../../../../contracts/generated/protocol.ts';
import { LEADING_PROMPT } from './core.ts';
import {
  ATTRIBUTION_TO_IEEE1044, AttributionCallError, anomalyCodeForAttribution, authorConflictProblems, evidenceProblems, commandLeftUnnamed, executionRefusals, failureLine, lockedStatements, longNames, quotesSpecification, readNotes, runnerAbort, syntaxRejections,
} from './index.ts';

const MARKERS = ['Synthetic refusal of the command', 'Synthetic transfer failure from'];
const TYPED_AT_WRONG_PROMPT = ['seat(config)#widget leave', '', 'seat#widget sync to peer-b', '', 'widget sync to peer-b ', '^', '', 'seat#widget sync rollback peer-b', '', 'widget sync rollback peer-b ', '^', 'seat#widget enter', ''].join('\n');
const SESSION = ['seat(config)#widget name "a_b:c" 60', 'Widget name format error.', 'Synthetic refusal of the command', 'seat(config)#widget pool "a_b:c" "p1"', 'The widget "a_b:c" does not exist.', 'Synthetic refusal of the command', 'seat#'].join('\n');
const NAME_A = 'a'.repeat(30) + 'MIDDLE' + 'z'.repeat(34), NAME_B = 'n'.repeat(200);
const LINE = 'www.example.invalid.\t300\tIN\tA\t192.0.2.10';

test('syntaxRejections, executionRefusals, longNames, runnerAbort, and failureLine extract exact evidence', () => {
  assert.deepEqual(syntaxRejections(TYPED_AT_WRONG_PROMPT), [{ command: 'widget sync to peer-b', token: 'widget', prompt: 'seat#' }, { command: 'widget sync rollback peer-b', token: 'widget', prompt: 'seat#' }]);
  assert.deepEqual(syntaxRejections('seat#widget sync to peer-b\n     ^\n'), [{ command: 'widget sync to peer-b', prompt: 'seat#' }]);
  assert.deepEqual(syntaxRejections('seat(config)#widget match ^abc$\nseat#'), []);

  assert.deepEqual(executionRefusals(SESSION, MARKERS), [
    { command: 'widget name "a_b:c" 60', prompt: 'seat(config)#', reply: ['Widget name format error.', 'Synthetic refusal of the command'] },
    { command: 'widget pool "a_b:c" "p1"', prompt: 'seat(config)#', reply: ['The widget "a_b:c" does not exist.', 'Synthetic refusal of the command'] },
  ]);
  assert.deepEqual(executionRefusals(SESSION, []), []);
  const redrawn = 'seat(config)#widget name "aaaaaaaaaaaaaaaaaaaa\b\b\b\b$aaaaaaaa" 60\r\n' + Array.from({ length: 8 }, (_, k) => `reason ${k + 1}`).join('\r\n') + '\r\nSynthetic transfer failure from peer\r\nseat#';
  const [cut] = executionRefusals(redrawn, MARKERS);
  assert.equal(cut!.command, 'widget name "aaaaaaaaaaaaaaaaaaaa');
  assert.equal(cut!.echo_cut, true);
  assert.equal(cut!.reply.length, 6);

  assert.deepEqual(longNames(`copy ${NAME_A} ${NAME_A} "${NAME_B}."`, [`Error: ${NAME_A}`, `seen ${NAME_B}.`]), [
    { chars: 70, in: 'command', head: 'a'.repeat(16), tail: 'z'.repeat(16) },
    { chars: 200, in: 'command', head: 'n'.repeat(16), tail: 'n'.repeat(16), final_dot: true },
    { chars: 70, in: 'reply', head: 'a'.repeat(16), tail: 'z'.repeat(16) },
    { chars: 200, in: 'reply', head: 'n'.repeat(16), tail: 'n'.repeat(16), final_dot: true },
  ]);
  assert.deepEqual(longNames('x'.repeat(63)), []);
  assert.equal(longNames('x'.repeat(64)).length, 1);

  assert.deepEqual(runnerAbort('## step2: act\n>   bad()\nE   AssertionError: x\n'), { step: 2 });
  assert.deepEqual(failureLine({ 's.txt': 'ok\nError: boom' }, ['Error:'], []), { where: 's.txt', line: 'Error: boom' });
});

test('readNotes, evidenceProblems, authorConflictProblems, and lockedStatements validate verbatim quotes cleanly', () => {
  const NOTE = { judged: '合成判断', remedy: '合成下一步' };
  const notes = readNotes({ cases: { c1: { ...NOTE, attribution: 'target_side', evidence: ` ${LINE}\n ` } } }, ['c1']);
  assert.equal(notes.cases.c1!.evidence, LINE);
  assert.deepEqual(evidenceProblems(notes, { c1: [`;hdr\n${LINE}\n`] }), []);
  assert.equal(evidenceProblems(readNotes({ cases: { c1: { ...NOTE, evidence: LINE.replace(/\t/g, ' ') } } }, ['c1']), { c1: [LINE] }).length, 1);
  assert.throws(() => readNotes({ cases: { c1: { ...NOTE, evidence: 'a\u0001b' } } }, ['c1']), (e: unknown) => e instanceof AttributionCallError && e.category === 'invalid_parameters' && /第 2 个字符是控制字符 U\+0001/.test(e.fact));
  assert.equal(readNotes({ cases: { c1: { ...NOTE, cause: 'a\nb' } } }, ['c1']).cases.c1.cause, 'a b', 'a cause of two lines is kept on one (decision 259)');

  const ROOT = '1'.repeat(64), ENTRY = `tree:${ROOT}/manual/names@${'2'.repeat(64)}`;
  const batch = Buffer.from([
    JSON.stringify({ schema: 'run-knowledge@1', run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', root: ROOT, composition: null, nodes: 1, entries: 1 }),
    JSON.stringify({ path: '/manual/names', children: [], entries: [{ entry: '3'.repeat(64), kind: 'behaviour', statement: '名称禁止冒号字符', reference: ENTRY, data: {} }] }),
  ].join('\n') + '\n');
  const found = lockedStatements(batch, 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', new Set([ENTRY]));
  assert.equal(found.statements.get(ENTRY), '名称禁止冒号字符');
  assert.deepEqual(authorConflictProblems('c1', { author: '配置含冒号名称', manual: '名称禁止冒号字符', reference: ENTRY }, { authored: { c1: ['配置含冒号名称'] }, statements: found.statements }), []);

  for (const [attr, entry] of Object.entries(CONTRACT_IEEE1044)) {
    const k = attr as keyof typeof ATTRIBUTION_TO_IEEE1044;
    assert.equal(ATTRIBUTION_TO_IEEE1044[k], entry.anomalyCode);
    assert.equal(anomalyCodeForAttribution(k), entry.anomalyCode);
  }
});

test('a cause written as its label is refused with the value received and every code allowed', () => {
  // The shape of the real compile of 2026-12-03: the analysis wrote the label 设备的问题 where the code target_side belongs, was told
  // only that the value must be a declared code, and lost its analysis after two tries.
  const NOTE = { judged: '未通过（模型的判断）', remedy: '如实报告设备的答复' };
  assert.throws(() => readNotes({ cases: { c1: { ...NOTE, attribution: '设备的问题' } } }, ['c1']), (e: unknown) => e instanceof AttributionCallError && e.category === 'invalid_parameters'
    && e.fact.includes('收到“设备的问题”') && ['data_gap', 'author_input', 'producer_error', 'transient', 'target_side（设备的问题）', 'unattributed'].every((word) => e.fact.includes(word)));
  assert.equal(readNotes({ cases: { c1: { ...NOTE, attribution: 'target_side' } } }, ['c1']).cases.c1!.attribution, 'target_side');
  assert.throws(
    () => readNotes({ cases: { c1: { ...NOTE, attribution: '设备的问题' } } }, ['c1'], { audience: 'model' }),
    (e: unknown) => e instanceof AttributionCallError && e.category === 'invalid_parameters' && /^Invalid parameters: /.test(e.message) && e.fact.includes('cases.c1.attribution received "设备的问题"') && e.fact.includes('target_side')
      && !/[\u4e00-\u9fff]/.test(e.message.replace(/"[^"]*"/g, '')),
  );
  const modelProblems = evidenceProblems(readNotes({ cases: { c1: { ...NOTE, evidence: 'wrong line' } } }, ['c1'], { audience: 'model' }), { c1: [LINE] }, { audience: 'model' });
  assert.equal(modelProblems.length, 1);
  assert.match(modelProblems[0]!, /^Case c1 evidence does not match/);
});

test('the reference of a conflict is taken out of the line it is printed in; words that hold none, or two, are left as they are and named', () => {
  const one = `tree:${'a'.repeat(64)}/manual/cli/示例（一）@${'b'.repeat(64)}`, two = `tree:${'a'.repeat(64)}/manual/cli/示例二@${'c'.repeat(64)}`;
  const read = (reference: string) => readNotes({ cases: { x: { judged: 'j', remedy: 'r', author_conflict: { author: '作者在这条用例里写的一句原话', manual: '手册在这一条里写的一句原话', reference } } } }, ['x']).cases.x!.author_conflict!;
  for (const words of [one, `plan-run/knowledge/commands.txt:14005（隶属 · 引用 ${one}）`, `${one}（见同文件:13999）`, `${one} 与 ${one}`]) assert.equal(read(words).reference, one, words);
  const ground = { authored: { x: ['作者在这条用例里写的一句原话'] }, statements: new Map([[one, '手册在这一条里写的一句原话']]) };
  assert.deepEqual(authorConflictProblems('x', read(`条目 ${one}`), ground), []);
  for (const words of [`${one}；${two}`, 'src:1f23a23aac10']) {
    assert.equal(read(words).reference, words);
    assert.match(authorConflictProblems('x', read(words), ground)[0]!, /手册引用一栏写的不是单独一条手册引用/);
  }
});

test('the second quote of a conflict may be a line of a specification, named by the digest of its bytes', () => {
  const spec = `src:${'d'.repeat(64)}`, text = '# 合成规格\n\n2.  间隔默认值为 60，超过上限后，不报错\n该命令用于设置间隔。\n';
  const read = (reference: string, manual = '超过上限后，不报错') => readNotes({ cases: { x: { judged: 'j', remedy: 'r', author_conflict: { author: '超过上限时给出错误', manual, reference } } } }, ['x']).cases.x!.author_conflict!;
  const ground = { authored: { x: ['超过上限时给出错误'] }, statements: new Map([[spec, text]]) }, problems = (conflict: ReturnType<typeof read>, on: typeof ground = ground) => authorConflictProblems('x', conflict, on);
  for (const words of [spec, `- run/sources/evidence (spec.md, 2 KB), cited as ${spec}`]) assert.deepEqual([read(words).reference, problems(read(words))], [spec, []], words);
  assert.deepEqual([quotesSpecification(spec), quotesSpecification(`tree:${'a'.repeat(64)}/manual/x@${'b'.repeat(64)}`)], [true, false]);
  assert.match(problems(read(spec, '超过上限后，报错'))[0]!, /规格书引文不是所选规格书的原话/);
  assert.match(problems(read(spec), { ...ground, statements: new Map() })[0]!, /所选规格书不在绑定的规格书里/);
  assert.deepEqual(problems(read(spec, '该命令用于设置间隔。')), [], 'its place in the file says which command is meant');
});

test('a manual sentence about “this command” is known to speak of a command by the node it stands on or by a name before it', () => {
  const root = `tree:${'a'.repeat(64)}`, at = `@${'b'.repeat(64)}`, quote = '注意：该命令不支持显示两侧同类型的连接。';
  assert.equal(commandLeftUnnamed(`${root}/commands/show/widget${at}`, quote, quote), false);
  assert.equal(commandLeftUnnamed(`${root}/manual/cli/通用命令${at}`, `该命令用于显示连接。${quote}`, quote), true);
  assert.equal(commandLeftUnnamed(`${root}/manual/cli/通用命令${at}`, `“show widget”用于显示连接。${quote}`, quote), false);
  assert.equal(commandLeftUnnamed(`${root}/manual/cli/限制${at}`, '本版本不支持该协议。', '本版本不支持该协议。'), false, 'a sentence that speaks of no command is not held back');
});

test('what a Linux host shows before a command is a prompt too, with its user, its name and its directory', () => {
  for (const prompt of ['root@host-1:/srv/a#', 'root@host-1:~#', 'root@host1:<user-home>#', 'host1#', '[root@host1 ~]#']) {
    assert.deepEqual(executionRefusals(`${prompt} probe -x\nbash: probe: refused here\n${prompt} \n`, ['refused here']), [{ command: 'probe -x', prompt, reply: ['bash: probe: refused here'] }], prompt);
  }
  for (const line of ['mail to root@host1:/x now', 'http://user@host1:80/a#b refused here', '# root@host1:/srv#']) assert.equal(LEADING_PROMPT.test(line), false, line);
});
