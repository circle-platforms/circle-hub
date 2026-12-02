import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MODEL_VERSION } from '../generated/protocol.ts';
import { TokenIssuanceBody } from './tokens.ts';

type Element = { id: string; rules: string[]; changes99?: string[] };
const model = JSON.parse(readFileSync(new URL('../model.json', import.meta.url), 'utf8')) as { version: number; elements: Element[] };

test('R01 R[12] retires invitation codes and keeps the records written before readable', () => {
  assert.ok(model.version >= 99);
  assert.equal(MODEL_VERSION, model.version);
  const accounts = model.elements.find((element) => element.id === 'R01')!;
  const rule = accounts.rules[12];
  assert.match(rule, /^令牌的签发和吊销/);
  assert.match(rule, /邀请码已停用：标准授权确认连接的账号是浏览器登录控制台的账号，Hub 不再签发、核对或取用邀请码/);
  assert.match(rule, /照原样保留和读取，不改写，也不再新增/);
  assert.ok((accounts.changes99 ?? []).length > 0, 'R01 records the change of model 99');
  const used = { action: 'use', invitation: 'inv_' + '3'.repeat(26), user: 'usr_' + '0'.repeat(26), client: 'cli_' + '4'.repeat(26), at: '2026-11-04T00:00:00.000Z' };
  assert.ok(TokenIssuanceBody.safeParse(used).success, 'an invitation record written before is still read');
});
