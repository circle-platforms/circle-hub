import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JudgeCallError, plumbTransportFailure } from './generated/skills/judge-tools/judgment/index.ts';
import { JevJudgeFailure, parsePlumbGateError, plumbCliFailure, plumbGateErrorResult } from './plumb-cli.ts';
import { SYSEXITS } from './sysexits.ts';

// The pipeline decides what to do with a failed gate by this class and never by the words of the line: a call the service refused is not a fault of the plan.
test('a judge tool that could not do its check exits with the registered class of the failure', () => {
  const refused = plumbCliFailure(new JudgeCallError('permission_denied', 'Authentication failed (key_expired)', '请检查密钥后重试', { status: 401, code: 'invalid_api_key' }));
  assert.deepEqual([refused.code, refused.stdout], [SYSEXITS.EX_NOPERM, '']);
  assert.ok(refused.stderr.includes('key_expired'));
  assert.equal(plumbCliFailure(new JudgeCallError('temporarily_unavailable', '网关没有答复', '稍后重试', { status: 503 })).code, SYSEXITS.EX_UNAVAILABLE);
  assert.equal(plumbCliFailure(new JudgeCallError('invalid_parameters', '题目超出上限', '拆分题目', { status: 413 })).code, SYSEXITS.EX_DATAERR);
});

// What only the failure itself tells (a Jev key the service refused or turned down before sending, a request log that could not be written) goes in a line
// of its own after the words, so that the pipeline decides by it and not by the words; the exit class stays the one plumbCliFailure gives.
test('a gate failure names its structured code in the last line and keeps the registered exit class', () => {
  const code = (failed: { stderr: string }) => parsePlumbGateError(failed.stderr)?.code;
  const refused = plumbGateErrorResult(new JevJudgeFailure('permission_denied', 'Jev 没有接受这个密钥', '换一把密钥', 401, 'unauthorized'), 'jev');
  assert.deepEqual([refused.code, code(refused)], [SYSEXITS.EX_NOPERM, 'jev_key_refused']);
  const unusable = plumbGateErrorResult(new JevJudgeFailure('permission_denied', 'Jev 密钥照现在的写法用不了', '换一把密钥', 0, 'invalid_key'), 'jev');
  assert.deepEqual([unusable.code, code(unusable)], [SYSEXITS.EX_NOPERM, 'jev_key_unusable']);
  const unlogged = plumbGateErrorResult(new JevJudgeFailure('temporarily_unavailable', 'Jev 的请求记录没有写成', '稍后重试', 502, 'audit_failed'), 'jev');
  assert.deepEqual([unlogged.code, code(unlogged)], [SYSEXITS.EX_UNAVAILABLE, 'jev_log_failed']);
  const plumb = plumbGateErrorResult(new JudgeCallError('permission_denied', 'Authentication failed (key_expired)', '请检查密钥后重试', { status: 401, code: 'invalid_api_key' }), 'plumb');
  assert.deepEqual([plumb.code, code(plumb), plumb.stdout], [SYSEXITS.EX_NOPERM, 'permission_denied', '']);
  assert.ok(plumb.stderr.split('\n')[0]!.includes('key_expired'), 'the words come first');
  const native = Object.assign(new Error('certificate rejected'), { code: 'SELF_SIGNED_CERT_IN_CHAIN' });
  for (const failure of [native, new TypeError('fetch failed', { cause: native })]) {
    const certificate = plumbGateErrorResult(plumbTransportFailure(failure), 'plumb');
    assert.deepEqual([certificate.code, code(certificate)], [SYSEXITS.EX_CONFIG, 'permission_denied']);
  }
  for (const nativeCode of ['ECONNREFUSED', 'ERR_TLS_HANDSHAKE_TIMEOUT']) {
    const connection = new TypeError('fetch failed', { cause: Object.assign(new Error('connection interrupted'), { code: nativeCode }) });
    const outage = plumbGateErrorResult(plumbTransportFailure(connection), 'plumb');
    assert.deepEqual([outage.code, code(outage)], [SYSEXITS.EX_UNAVAILABLE, 'temporarily_unavailable']);
  }
  assert.equal(plumbTransportFailure(Object.assign(new Error('unsupported protocol'), { code: 'ERR_TLS_INVALID_PROTOCOL_VERSION' })), undefined);
  assert.equal(code(plumbGateErrorResult(new JudgeCallError('invalid_parameters', '题目超出上限', '拆分题目', { status: 413 }), 'plumb')), 'invalid_parameters');
  assert.equal(parsePlumbGateError('参数无效：不是门禁的错误\n'), null);
});
