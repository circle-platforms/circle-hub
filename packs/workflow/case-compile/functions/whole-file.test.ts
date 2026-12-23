import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createFile, replaceFile } from './whole-file.ts';

test('a file is replaced as a whole and never through a link that stands at the name of the staged file; one that must be new is not written over', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cc-whole-')), at = join(dir, 'plan.json'), other = join(dir, 'other.txt');
  writeFileSync(other, 'kept'); symlinkSync(other, `${at}.${process.pid}.tmp`);
  await replaceFile(at, 'one');
  assert.deepEqual([readFileSync(at, 'utf8'), readFileSync(other, 'utf8'), readdirSync(dir).sort()], ['one', 'kept', ['other.txt', 'plan.json']]);
  await assert.rejects(createFile(at, 'two'), { code: 'EEXIST' });
  await assert.rejects(replaceFile(join(dir, 'missing', 'plan.json'), 'x'));
  assert.equal(readFileSync(at, 'utf8'), 'one');
});
