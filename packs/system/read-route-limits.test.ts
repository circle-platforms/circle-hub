import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SystemProfile } from '../../contracts/src/resources.ts';

const minimum = 128 * 1024 * 1024;

// The owner's size rule of 2026-12-14 (decision 247) applies to these original reads.
for (const [pack, routes] of [
  ['agile-platform', ['case-data']],
  ['svn', ['revision', 'list', 'file']],
  ['manual-store', ['file']],
  ['openkm', ['file']],
] as const) {
  const profile = SystemProfile.parse(JSON.parse(readFileSync(new URL(`./${pack}/system.json`, import.meta.url), 'utf8')));
  for (const id of routes) {
    test(`${pack} ${id} offers at least 128 MiB for a read response`, () => {
      const route = profile.routes.find((candidate) => candidate.id === id);
      assert.ok(route?.read);
      assert.ok(route.max_bytes >= minimum, String(route.max_bytes));
    });
  }
}
