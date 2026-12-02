import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MODEL_VERSION } from '../generated/protocol.ts';
import { TokenIssuanceBody } from './tokens.ts';
import { StartRunOutput } from './tools.ts';

// Model 99 holds two rulings of the owner of 2026-12-02: decision 212 retires invitation codes (R01 R[12]), and decision 213
// lets a start_run answer hand the model a short-lived token of the caller (R01 R[16]).
type Element = { id: string; rules: string[]; changes99?: string[] };
const model = JSON.parse(readFileSync(new URL('../model.json', import.meta.url), 'utf8')) as { version: number; elements: Element[] };
const roles = model.elements.find((element) => element.id === 'R01')!;

test('R01 R[12] retires invitation codes and keeps the records written before readable', () => {
  assert.ok(model.version >= 99);
  assert.equal(MODEL_VERSION, model.version);
  const rule = roles.rules[12];
  assert.match(rule, /^令牌的签发和吊销/);
  assert.match(rule, /邀请码已停用：标准授权确认连接的账号是浏览器登录控制台的账号，Hub 不再签发、核对或取用邀请码/);
  assert.match(rule, /照原样保留和读取，不改写，也不再新增/);
  assert.ok((roles.changes99 ?? []).length > 0, 'R01 records the change of model 99');
  const used = { action: 'use', invitation: 'inv_' + '3'.repeat(26), user: 'usr_' + '0'.repeat(26), client: 'cli_' + '4'.repeat(26), at: '2026-11-04T00:00:00.000Z' };
  assert.ok(TokenIssuanceBody.safeParse(used).success, 'an invitation record written before is still read');
});

test('R01 R[16] says what the token handed to the model may do, how long it lives and where its value never goes', () => {
  assert.ok(model.version >= 99);
  assert.equal(MODEL_VERSION, model.version);
  const rule = roles.rules[16];
  assert.match(rule, /^给模型的短期令牌：start_run 成功时/);
  assert.match(rule, /权限就是他的账号在请求时的角色，不多，十二小时后失效/);
  assert.match(rule, /它的值不进任何记录、日志或运行记录/);
  assert.match(rule, /用这种令牌发起的调用不再附新的/);
  assert.ok((roles.changes99 ?? []).length > 0, 'R01 records the change of model 99');
});

test('the start_run answer may carry client_token, only beside a started run, and nothing in it but the token and its end', () => {
  const failed = { call_result: 'error', errors: [{ code: 'SOURCE_ABSENT', message: '合成', fix: '合成' }], trace: '1'.repeat(32) };
  const refused = StartRunOutput.safeParse({ ...failed, client_token: { token: 'A'.repeat(43), expires_at: '2026-12-02T20:00:00.000Z' } });
  assert.ok(!refused.success);
  assert.ok(refused.error.issues.some((issue) => issue.path.join('/') === 'client_token'));
  const published = (JSON.parse(readFileSync(new URL('../generated/tools.json', import.meta.url), 'utf8')) as Array<{ name: string; outputSchema: { properties: Record<string, { required?: string[]; properties?: Record<string, unknown> }> } }>).find((tool) => tool.name === 'start_run')!;
  const field = published.outputSchema.properties.client_token;
  assert.deepEqual(Object.keys(field.properties ?? {}).sort(), ['expires_at', 'token']);
  assert.deepEqual([...(field.required ?? [])].sort(), ['expires_at', 'token']);
});