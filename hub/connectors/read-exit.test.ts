// One assertion per connector code: the caller text names the missing fact and a next step, and carries no host or credential.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONNECTOR_ERRORS, type ConnectorErrorCode } from './errors.ts';
import { adminCommand, READ_EXITS, systemCredentialCallerExit } from './read-exit.ts';

const HOST = /\b(?:\d{1,3}\.){3}\d{1,3}\b|:[0-9a-f]{0,4}:/i;
const SECRET = /password|token|bearer|secret|authorization|密钥库/i;
const STEP = /重读|重新开始|修复|检查|调整|恢复|补上|修正|启用/;
const PRIVATE = new Set<ConnectorErrorCode>(['ACCESS_DENIED', 'READER_INVALID', 'SOURCE_CREDENTIAL', 'READ_ABANDONED']);

for (const code of Object.keys(CONNECTOR_ERRORS) as ConnectorErrorCode[]) {
  test(`${code} names the missing fact and the next step without a host or a credential`, () => {
    const exit = READ_EXITS[code];
    const command = adminCommand(exit.admin, 'res_synthetic', ['DEMO_PORTAL_PASSWORD']);
    assert.equal(HOST.test(command), false, command);
    if (exit.caller === null) {
      assert.equal(PRIVATE.has(code), true);
      if (code === 'ACCESS_DENIED' || code === 'READER_INVALID') assert.match(command, /检查账号是否启用/);
      else assert.match(command, /circle-hub /);
      return;
    }
    const text = `${exit.caller.message} ${exit.caller.fix}`;
    assert.equal(exit.caller.message.length > 0, true);
    assert.match(text, STEP, text);
    assert.equal(HOST.test(text), false, text);
    assert.equal(SECRET.test(text), false, text);
    const systemExit = systemCredentialCallerExit(code, '合成 PLM（PLM 查询服务）');
    if (systemExit !== null) {
      assert.equal(exit.caller.protocol, code === 'SOURCE_FORBIDDEN' ? 'SOURCE_NOT_PERMITTED' : 'SOURCE_UNAVAILABLE');
      assert.match(systemExit.message, /合成 PLM（PLM 查询服务）/);
      if (code === 'SOURCE_FORBIDDEN') {
        assert.match(systemExit.message, /没有权限|拒绝访问/);
        assert.match(systemExit.fix, /维护者/);
        assert.doesNotMatch(`${systemExit.message} ${systemExit.fix}`, /管理员|分配/);
      } else {
        assert.match(systemExit.message, /登录失败/);
        assert.match(systemExit.fix, /Hub 管理员/);
        assert.match(systemExit.fix, /更新|设置/);
      }
    } else {
      assert.equal(text.includes(CONNECTOR_ERRORS[code]) || code === 'SOURCE_ABSENT', true, text);
    }
  });
}

test('unreachable and timeout tell Circle to retry and the administrator to show the resource', () => {
  for (const code of ['SOURCE_UNREACHABLE', 'SOURCE_TIMEOUT'] as const) {
    assert.equal(READ_EXITS[code].caller?.fix, '稍后用同样参数重新开始；仍失败请管理员检查资源地址与网络');
    assert.equal(adminCommand(READ_EXITS[code].admin, 'res_synthetic'), 'circle-hub resource show res_synthetic');
  }
});

// Revised D05 R[3] (agy-1127-goal.md Steps 06/08): shared business-system credential/login failures and external HTTP 403 identify the system and responsible party,
// while credential echoes (SOURCE_CREDENTIAL, B02 R[6]) and invalid reader identity keep caller: null.
test('credential echoes stay hidden while shared-system login failures and external 403 name the responsible party', () => {
  for (const code of ['SOURCE_CREDENTIAL', 'ACCESS_DENIED', 'READER_INVALID'] as const) {
    assert.equal(READ_EXITS[code].caller, null);
  }
  assert.equal(READ_EXITS.SOURCE_FORBIDDEN.caller?.protocol, 'SOURCE_NOT_PERMITTED');
  for (const code of ['SOURCE_LOGIN_EXPIRED', 'LOGIN_FAILED', 'CREDENTIAL_MISSING', 'CREDENTIAL_REFUSED'] as const) {
    assert.equal(READ_EXITS[code].caller?.protocol, 'SOURCE_UNAVAILABLE');
    const command = adminCommand(READ_EXITS[code].admin, 'res_synthetic', ['DEMO_PORTAL_PASSWORD']);
    assert.match(command, /circle-hub secret set --name DEMO_PORTAL_PASSWORD 或 circle-hub resource reset-login res_synthetic/);
    assert.equal(command.includes('hunter2'), false);
  }
  assert.equal(adminCommand(READ_EXITS.SOURCE_FORBIDDEN.admin, 'res_synthetic'), 'circle-hub resource show res_synthetic');
});
