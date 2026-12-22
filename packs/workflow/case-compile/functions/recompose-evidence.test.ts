import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { acceptsPack } from './recompose-evidence.ts';

test('a recomposition is read by the format of its pack, not by a list of versions', () => {
  for (const version of ['1.1.3', '1.1.33', '1.2.0', '1.5.10', '1.99.0']) for (const pack of ['recompose', 'recompose-authority', 'recompose-adjudication']) assert.equal(acceptsPack(`${pack}@${version}`, pack), true, `${pack}@${version}`);
  for (const version of ['1.1.2', '1.0.9', '0.9.0', '2.0.0', '1.5.10-rc.1', '1.5']) assert.equal(acceptsPack(`recompose@${version}`, 'recompose'), false, version);
  assert.equal(acceptsPack('recompose-authority@1.2.0', 'recompose'), false);
  const own = readFileSync(new URL('./recompose-evidence.ts', import.meta.url), 'utf8');
  for (const copy of ['recompose', 'authority', 'adjudicate']) assert.equal(readFileSync(new URL(`../${copy}/functions/recompose-evidence.ts`, import.meta.url), 'utf8'), own, copy);
});
