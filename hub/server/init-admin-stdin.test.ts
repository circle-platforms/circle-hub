import assert from 'node:assert/strict';
import {test} from 'node:test';
import {initAdminCommand} from './cli-admin.ts';
import type {Session} from './cli-session.ts';

test('explicit empty password stdin refuses before any database or credential access', async () => {
  let accesses = 0;
  const output: string[] = [];
  const forbidden = async () => { accesses++; throw new Error('synthetic credential state must remain untouched'); };
  const session = {
    options: {readSecret: async () => ''},
    records: forbidden,
    tokens: forbidden,
    out: (line: string) => output.push(line),
  } as unknown as Session;
  await assert.rejects(initAdminCommand(session, ['--password-stdin']), /未收到管理员密码/);
  assert.equal(accesses, 0);
  assert.deepEqual(output, []);
});

test('init-admin --password-stdin rejects weak passwords before touching database or credential stores', async () => {
  let accesses = 0;
  const forbidden = async () => { accesses++; throw new Error('synthetic credential state must remain untouched'); };
  for (const [weak, pattern] of [
    ['aaaaaaaaaaaa', /同一个字符/],
    ['123456789012', /连续字符序列/],
    ['my-circle-hub-99', /circle-hub/],
    ['my-alice-pass-99', /当前用户名/],
    ['password1234', /常见/],
  ] as const) {
    const session = {
      options: { readSecret: async () => weak },
      records: forbidden,
      tokens: forbidden,
      out: () => {},
    } as unknown as Session;
    await assert.rejects(initAdminCommand(session, ['alice', '--password-stdin']), pattern, weak);
  }
  assert.equal(accesses, 0);
});
