import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { codeDigest } from './check-plan.ts';

test('a kept answer belongs to the code that gave it: a change of any function, table, policy or declaration is other code, a change of a test or a text is not', () => {
  const root = mkdtempSync(join(tmpdir(), 'code-digest-')), pack = pathToFileURL(root + '/');
  const put = (name: string, text: string) => { mkdirSync(join(root, name, '..'), { recursive: true }); writeFileSync(join(root, name), text); };
  for (const name of ['functions/checks.ts', 'functions/generated/words.ts', 'policies/dispatch.json', 'tables/format.json', 'tools/check-plan.ts', 'checks.json']) put(name, 'first');
  for (const name of ['functions/generated/words.ts', 'policies/dispatch.json', 'tables/format.json', 'checks.json']) {
    const before = codeDigest(pack);
    assert.equal(codeDigest(pack), before);
    put(name, 'second');
    assert.notEqual(codeDigest(pack), before, name);
  }
  const before = codeDigest(pack);
  put('functions/checks.test.ts', 'a test'); put('SKILL.md', 'a text'); put('tools/plan-ir.md', 'a text');
  assert.equal(codeDigest(pack), before);
  put('functions/added.ts', 'first');
  assert.notEqual(codeDigest(pack), before, 'a file more is other code too');
});
