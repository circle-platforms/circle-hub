import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MODEL_VERSION } from '../generated/protocol.ts';
import { TokenIssuanceBody } from './tokens.ts';
import { SERVER_INSTRUCTIONS, StartRunOutput } from './tools.ts';

// Model 99 holds three rulings of the owner of 2026-12-02: decision 212 retires invitation codes (R01 R[12]), decision 213 lets
// a start_run answer hand the model a short-lived token of the caller (R01 R[16]), and decision 214 lets a member install the
// verification program of his own environment (D06 R[9]).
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

test('D06 R[9] lets a member install the verification program of his own environment and says where its key may go', () => {
  const tools = model.elements.find((element) => element.id === 'D06')!;
  const rule = tools.rules[9];
  assert.match(rule, /成员可以自己安装，不再要管理员逐套登记/);
  assert.match(rule, /只把密钥的摘要交给安装/);
  assert.match(rule, /Hub 只在这套环境登记的跳板机地址上读取程序出示的证书，与回执里的摘要核对一致后才用这把密钥调用它一次/);
  assert.match(rule, /这把密钥只发往这一个地址，只对这一个程序有效/);
  assert.ok((tools.changes99 ?? []).length > 0, 'D06 records the change of model 99');
});

test('the paragraph of the server instructions on the client token starts within the first 1,500 characters, whole, where a client that shows 2,000 of them shows it', () => {
  const at = SERVER_INSTRUCTIONS.indexOf('Local tools: ');
  assert.ok(at >= 0, 'the instructions have the paragraph');
  assert.ok(at < 1500, 'it starts at ' + at);
  const paragraph = SERVER_INSTRUCTIONS.slice(at).split('\n')[0]!;
  assert.ok(at + paragraph.length <= 2000, 'it ends at ' + (at + paragraph.length));
  for (const word of ['client_token', '%HUB_TOKEN%', '%HUB_URL%', '/local-tools/<pack>@<version>/<path>', 'sha256']) assert.ok(paragraph.includes(word), word);
  assert.ok(SERVER_INSTRUCTIONS.startsWith('This server verifies results'), 'the flow still comes first');
  assert.ok(SERVER_INSTRUCTIONS.trimEnd().endsWith('mark your own commentary as model relay.'), 'and the rules last');
});
