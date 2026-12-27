import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { importSpecifiers } from './changed-tests.ts';

test('neither Hub entry point imports the test helpers that replace the process temporary directory', () => {
  const pending = new Set(['../hub/server/main.ts', '../hub/server/cli.ts'].map(path => new URL(path, import.meta.url).href));
  const testing = new URL('../hub/testing/', import.meta.url).href;
  for (const file of pending) {
    for (const specifier of importSpecifiers(readFileSync(new URL(file), 'utf8'))) {
      if (!/\.[cm]?[jt]s$/.test(specifier)) continue;
      const target = new URL(specifier, file).href;
      assert.ok(!target.startsWith(testing), `${file} imports ${target}`);
      pending.add(target);
    }
  }
});
