import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeFailed, executionRefusals, expectsCommandRefusal, syntaxRejections, unexpectedSyntaxRejections, type CaseOutcome } from './delivery.ts';
import { sessionCommandCount } from './device-history.ts';

const TYPED_AT_THE_WRONG_PROMPT = ['seat(config)#widget leave', '', 'seat#widget sync to peer-b', '', 'widget sync to peer-b ', '^', '', 'seat#widget sync rollback peer-b', '', 'widget sync rollback peer-b ', '^', 'seat#widget enter', ''].join('\n');

test('a lone caret names the command echoed above it, the word under the caret and the prompt the command was typed at', () => {
  assert.deepEqual(syntaxRejections(TYPED_AT_THE_WRONG_PROMPT), [
    { command: 'widget sync to peer-b', token: 'widget', prompt: 'seat#' },
    { command: 'widget sync rollback peer-b', token: 'widget', prompt: 'seat#' },
  ]);
  assert.deepEqual(syntaxRejections('seat(config)#widget name too long\n\nwidget name too long\n            ^\n'), [{ command: 'widget name too long', token: 'too', prompt: 'seat(config)#' }]);
  assert.deepEqual(syntaxRejections('widget name too long\n           ^\n')[0].token, 'too');
  assert.deepEqual(syntaxRejections('widget name\r\n ^ \r\n'), [{ command: 'widget name', token: 'widget' }], 'no typed line left in the session: no prompt');
});

test('an echo that carries the prompt gives the command and the prompt but no word, since its columns are not the caret’s', () => {
  assert.deepEqual(syntaxRejections('seat#widget sync to peer-b\n     ^\n'), [{ command: 'widget sync to peer-b', prompt: 'seat#' }]);
});

test('what is not a rejection stays out: a caret inside text, a caret with nothing above it, an accepted command; repeats are listed once', () => {
  assert.deepEqual(syntaxRejections('seat(config)#widget match ^abc$\nseat(config)#\n'), []);
  assert.deepEqual(syntaxRejections('^\n'), []);
  assert.deepEqual(syntaxRejections('seat#show widget\n\n^\n'), [], 'a blank line above shares no frame with the caret');
  assert.deepEqual(syntaxRejections('seat(config)#widget name ok\nseat(config)#\n'), []);
  assert.deepEqual(syntaxRejections(''), []);
  assert.equal(syntaxRejections(`${TYPED_AT_THE_WRONG_PROMPT}\n${TYPED_AT_THE_WRONG_PROMPT}`).length, 2);
});

test('a case whose last device output holds a syntax rejection does not close as a defect candidate, however verbatim its quotes', () => {
  const failed = (autoid: string): CaseOutcome => ({ autoid, status: 'failed', history: [] } as unknown as CaseOutcome);
  const candidate = { repro: '合成复现', expected: '同步成功', actual: 'widget sync to peer-b' };
  const notes = { cases: { c1: { judged: '合成判断', remedy: '合成修法', defect_candidate: candidate }, c2: { judged: '合成判断', remedy: '合成修法', defect_candidate: { ...candidate, actual: 'sync refused by the peer' } } } };
  const authored = { c1: ['对端同步成功'], c2: ['对端同步成功'] };
  const texts = { c1: ['合成日志', TYPED_AT_THE_WRONG_PROMPT], c2: ['合成日志', 'seat(config)#widget sync to peer-b\nsync refused by the peer\nseat(config)#\n'] };
  const closed = closeFailed([failed('c1'), failed('c2')], notes, { c1: 3, c2: 1 }, authored, texts);
  assert.deepEqual(closed.cases.map((c) => c.closing), [undefined, 'device_defect'], 'the device accepted the command in c2 and refused to act: a candidate');
  assert.equal(closed.cases[0].pending!.length, 1);
  assert.match(closed.cases[0].pending![0], /用例 c1 判断设备的问题时，它最后一次上机里设备用 \^ 拒绝了命令 “widget sync to peer-b”（在 seat# 下）、“widget sync rollback peer-b”（在 seat# 下）。.*请重新判断原因，先修这条命令再做上机验证；最多重交 3 次，仍未核对正确时只陈述这些内容的核验结果，原因未查清就保留未知/);
  const plain = closeFailed([failed('c1')], { cases: { c1: { judged: '合成判断', remedy: '合成修法' } } }, { c1: 3 }, authored, texts);
  assert.deepEqual([plain.cases[0].closing, plain.problems], ['authoring_failure', []]);
});

test('a command rejected with a caret carries the long names it holds, and one without a long name carries none', () => {
  const name = 'host-' + 'q'.repeat(90) + '-end';
  const [rejected] = syntaxRejections(`seat#widget sync ${name}\n\nwidget sync ${name} \n^\n`);
  assert.deepEqual(rejected, { command: `widget sync ${name}`, token: 'widget', prompt: 'seat#', names: [{ chars: 99, in: 'command', head: 'host-' + 'q'.repeat(11), tail: 'q'.repeat(12) + '-end' }] });
  assert.equal('names' in syntaxRejections(TYPED_AT_THE_WRONG_PROMPT)[0]!, false);
});

// 2026-12-10: a build wrote its prompt with the device's role beside the host name. The readers below knew a prompt only as a
// host name and "#": on that build no typed line was a typed line, so a refusal the device printed was listed for no command.
test('a prompt with the role beside the host name is a prompt: the command typed at it, what the device refused, and the count of typed lines are read as on a plain prompt', () => {
  const ROLE = '[seat:Standalone Mode]';
  assert.deepEqual(syntaxRejections(`${ROLE}#widget sync to peer-b\n\nwidget sync to peer-b \n^\n${ROLE}#\n`), [{ command: 'widget sync to peer-b', token: 'widget', prompt: `${ROLE}#` }]);
  assert.deepEqual(syntaxRejections(`${ROLE}(config)#widget name too long\n\nwidget name too long\n            ^\n`), [{ command: 'widget name too long', token: 'too', prompt: `${ROLE}(config)#` }]);
  const session = [`${ROLE}(config)#exit`, `${ROLE}#widget fetch "relay://192.0.2.20/a.txt"`, '* Connected to 192.0.2.20 (192.0.2.20) port 22 (#0)', 'Relay transfers are not supported.', 'Failed to execute the command', `${ROLE}#conf ter`, `${ROLE}(config)#`].join('\n');
  assert.deepEqual(executionRefusals(session, ['Failed to execute the command']), [{ command: 'widget fetch "relay://192.0.2.20/a.txt"', prompt: `${ROLE}#`, reply: ['* Connected to 192.0.2.20 (192.0.2.20) port 22 (#0)', 'Relay transfers are not supported.', 'Failed to execute the command'] }], 'a reply line that holds a # is part of the reply, not a typed line');
  assert.equal(sessionCommandCount(session), 3, 'exit, the fetch and conf ter; the bare prompt at the end is no command');
  assert.equal(sessionCommandCount(session.replaceAll(ROLE, 'seat')), 3, 'the same session on a plain prompt counts the same');
  assert.deepEqual(executionRefusals('[RUNNER_READ_TIMEOUT] expected=\'#\' timeout=120\nFailed to execute the command\n', ['Failed to execute the command']), [], 'a bracketed marker of the runner followed by text is no prompt');
});

test('expectation-polarity check flags unexpected lone-caret rejections on positive cases and exempts negative refusal cases and regex carets', () => {
  // Positive expectations + lone caret frame -> flagged.
  assert.equal(expectsCommandRefusal(['对端同步成功']), false);
  assert.equal(expectsCommandRefusal(['配置成功，无报错，无语法错误']), false);
  assert.equal(expectsCommandRefusal(['command succeeds with no syntax error']), false);
  assert.equal(expectsCommandRefusal([]), false);
  const flagged = unexpectedSyntaxRejections([TYPED_AT_THE_WRONG_PROMPT], ['对端同步成功']);
  assert.equal(flagged.length, 2);
  assert.equal(flagged[0]!.command, 'widget sync to peer-b');

  // Negative CLI syntax / RBAC refusal expectations + lone caret frame -> NOT flagged.
  for (const expectation of ['提示语法错误', '命令被拒绝', '该参数不支持', 'returns invalid syntax', '无权限执行', 'permission denied']) {
    assert.equal(expectsCommandRefusal([expectation]), true, expectation);
    assert.deepEqual(unexpectedSyntaxRejections([TYPED_AT_THE_WRONG_PROMPT], [expectation]), [], expectation);
  }

  // Regex containing ^/api/ is NOT a lone caret rejection frame.
  const regexSession = ['seat(config)#widget route match ^/api/', 'pattern saved: ^/api/', 'seat(config)#'].join('\n');
  assert.deepEqual(syntaxRejections(regexSession), []);
  assert.deepEqual(unexpectedSyntaxRejections([regexSession], ['路由规则配置成功']), []);

  // In closeFailed, a negative refusal case with a lone caret is not blocked from closing as device_defect.
  const failed = (autoid: string): CaseOutcome => ({ autoid, status: 'failed', history: [] } as unknown as CaseOutcome);
  const negNotes = {
    cases: {
      neg1: {
        judged: '合成判断',
        remedy: '合成修法',
        defect_candidate: { repro: '合成复现', expected: '提示语法错误', actual: 'widget sync to peer-b' },
      },
    },
  };
  const negClosed = closeFailed([failed('neg1')], negNotes, { neg1: 1 }, { neg1: ['提示语法错误'] }, { neg1: [TYPED_AT_THE_WRONG_PROMPT] });
  assert.equal(negClosed.cases[0]!.closing, 'device_defect');
  assert.equal(negClosed.cases[0]!.pending, undefined);
});
