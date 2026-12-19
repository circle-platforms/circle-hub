import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { acceptsPack as inWorkflow } from './recompose-evidence.ts';
import { acceptsPack as inRecompose } from '../recompose/functions/recompose-evidence.ts';
import { acceptsPack as inAuthority } from '../authority/functions/recompose-evidence.ts';
import { acceptsPack as inAdjudication } from '../adjudicate/functions/recompose-evidence.ts';

// A recomposition record is admitted only under a pack number the list of its reader names. The numbers are written by hand at each version bump; a
// number left out refuses the first recomposition made under the new pack, in the middle of a compile, as an unsupported skill version.
const packOf = (folder: string): { id: string; version: string } => JSON.parse(readFileSync(new URL(`../${folder}/pack.json`, import.meta.url), 'utf8'));

test('every reader of recomposition records admits the number each of the three recompose packs has now', () => {
  for (const folder of ['recompose', 'authority', 'adjudicate']) {
    const { id, version } = packOf(folder);
    for (const [place, accepts] of Object.entries({ workflow: inWorkflow, recompose: inRecompose, authority: inAuthority, adjudication: inAdjudication })) {
      assert.equal(accepts(`${id}@${version}`, id), true, `${place} reader, ${id}@${version}`);
    }
  }
});
