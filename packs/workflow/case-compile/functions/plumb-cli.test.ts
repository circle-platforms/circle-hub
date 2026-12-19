import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JudgeCallError } from './generated/skills/judge-tools/judgment/index.ts';
import { plumbCliFailure } from './plumb-cli.ts';
import { SYSEXITS } from './sysexits.ts';

// The pipeline decides what to do with a failed gate by this class and never by the words of the line: a call the service refused is not a fault of the plan.
test('a judge tool that could not do its check exits with the registered class of the failure', () => {
  const refused = plumbCliFailure(new JudgeCallError('permission_denied', 'Authentication failed (key_expired)', '请检查密钥后重试', { status: 401, code: 'invalid_api_key' }));
  assert.deepEqual([refused.code, refused.stdout], [SYSEXITS.EX_NOPERM, '']);
  assert.ok(refused.stderr.includes('key_expired'));
  assert.equal(plumbCliFailure(new JudgeCallError('temporarily_unavailable', '网关没有答复', '稍后重试', { status: 503 })).code, SYSEXITS.EX_UNAVAILABLE);
  assert.equal(plumbCliFailure(new JudgeCallError('invalid_parameters', '题目超出上限', '拆分题目', { status: 413 })).code, SYSEXITS.EX_DATAERR);
});
