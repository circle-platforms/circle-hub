// What open-batch.ts makes of a start_run that opened nothing (notOpened): the pipeline waits for a start the Hub will make later and
// stops the cases of a batch whose start the Hub refused, and it tells the two by the exit code. The registered code of the answer decides.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notOpened } from './open-batch.ts';
import { SYSEXITS } from './sysexits.ts';

const answered = (...errors: Array<Record<string, unknown>>) => ({ failed: true, text: '', envelope: { errors } });
// start_run while the Hub reads the manuals and the command tree of the build.
const READING = { code: 'SOURCE_RETRYABLE', message: 'reading', path: '/build' };
// A Hub that does not know a member of the call (the pack was published before the Hub was upgraded) refuses it at the member.
const REFUSED = { code: 'SUBMISSION_SCHEMA_VIOLATION', message: 'the member is not known', path: '/knowledge_of' };

test('a start the Hub will make later is waited for, and a start it refused is not asked again', () => {
  assert.equal(notOpened('第 2 批的用例重组运行', answered(READING)).exitCode, SYSEXITS.EX_UNAVAILABLE);
  const refused = notOpened('第 2 批的用例重组运行', answered(REFUSED));
  assert.equal(refused.exitCode, SYSEXITS.EX_DATAERR);
  assert.ok(refused.message.includes(REFUSED.message) && refused.message.includes(REFUSED.path), 'the answer of the Hub and its position go with the refusal: ' + refused.message);
  // A refusal beside a wait is a refusal: asking again gets it again.
  assert.equal(notOpened('第 2 批的脚本编写运行', answered(READING, REFUSED)).exitCode, SYSEXITS.EX_DATAERR);
  // An answer without the errors of the Hub promises no later start.
  assert.equal(notOpened('第 2 批的脚本编写运行', { failed: true, text: 'no structured answer', envelope: null }).exitCode, SYSEXITS.EX_DATAERR);
});
