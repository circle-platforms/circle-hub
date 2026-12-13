import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { readFile, rm } from 'node:fs/promises';
import { after, test } from 'node:test';
import { newId } from '../records/api.ts';
import { FileKeyProvider, FileVault } from '../records/vault.ts';
import type { AssemblyModule } from './api.ts';
import { adminCommands } from './cli-admin.ts';
import { memoryOperatorTokens } from './assemble/operator-token.ts';
import { openCliHarness, type CliHarness } from './assemble/test-cli.ts';

const harness: CliHarness = await openCliHarness();
after(() => harness.close());

test('records verify decrypts every vault entry and prints only the count', async () => {
  const admin = await harness.deployment();
  const created = await admin.run(['user', 'create', '根管理员', '--role', 'admin']);
  assert.equal(created.code, 0);
  const secret = `synthetic-${randomBytes(8).toString('hex')}`;
  const vault = new FileVault(join(admin.dataDir, 'vault'), admin.key);
  await vault.put('agile.token', secret);
  const assembly = async (): Promise<AssemblyModule> => ({
    assemble: () => { throw new Error('records verify does not assemble a server'); },
    registerCommands(register) {
      for (const command of adminCommands({ tokens: () => memoryOperatorTokens(null, '测试的空令牌存储') })) register(command);
    },
  });
  const verified = await admin.run(['records', 'verify', '--vault'], { assembly });
  assert.match(verified.text, /已核验 1 条；异常 0 项/);
  assert.equal(verified.text.includes(secret), false);
  const wrong = new FileKeyProvider(join(harness.scratch, 'wrong.key'));
  await wrong.initKey();
  const failed = await admin.run(['records', 'verify', '--vault'], { assembly, keyProvider: () => wrong });
  assert.equal(failed.code, 1);
  assert.equal(failed.text.includes(secret), false);
  assert.match(failed.text, /核验未通过/);

  // The ciphertext opens with the right key, but its authenticated metadata is missing.
  const name = 'private_api_key';
  const entry = 'secret.' + name + '.' + 'a'.repeat(24);
  await vault.put(entry, secret);
  const verify = async (code: number) => {
    for (const extra of [[], ['--shape', '--kind', 'run']]) {
      const result = await admin.run(['records', 'verify', '--vault', ...extra], { assembly });
      assert.equal(result.code, code);
      assert.equal(result.text.includes(secret), false);
      assert.equal(result.text.toLowerCase().includes(name), false);
      assert.equal(result.text.includes(entry), false);
      assert.equal(result.text.includes(admin.dataDir), false);
    }
  };
  const check = join(admin.dataDir, 'vault', 'key-check');
  await rm(check);
  await verify(1);
  await assert.rejects(readFile(check), { code: 'ENOENT' });
  await vault.putSecret({ name: name.toUpperCase(), value: secret, digest_rule: 'plain', set_by: newId('usr'), set_at: '2026-12-12T00:00:00.000Z' });
  const metadataCheck = join(admin.dataDir, 'vault', 'metadata', 'key-check');
  await rm(check);
  await rm(metadataCheck);
  await verify(0);
  for (const file of [check, metadataCheck]) await assert.rejects(readFile(file), { code: 'ENOENT' });
});
