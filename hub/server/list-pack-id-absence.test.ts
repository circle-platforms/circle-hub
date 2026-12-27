import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ListTaskPacksOutput } from '../../contracts/src/tools.ts';
import { packIdAbsenceError } from './tools.ts';
import { toolText } from './text.ts';

const textOf = (error: ReturnType<typeof packIdAbsenceError>): string =>
  toolText('list_task_packs', ListTaskPacksOutput.parse({ call_result: 'error', errors: [error], packs: [], trace: 'a'.repeat(32) }));

test('a pack_id that lists nothing says why: not assigned is a missing right, everything else is absent, and each names the pack and where the usable ones are', () => {
  for (const [absence, code, head, why] of [
    ['unassigned', 'SOURCE_NOT_PERMITTED', 'Permission denied: ', /not assigned to this account/],
    ['unknown', 'SOURCE_ABSENT', 'Not found: ', /no workflow or skill named/],
    ['withdrawn', 'SOURCE_ABSENT', 'Not found: ', /was retired/],
    ['uninstalled', 'SOURCE_ABSENT', 'Not found: ', /not installed/],
    // An account that was disabled learns nothing about the pack.
    ['disabled', 'SOURCE_ABSENT', 'Not found: ', /no workflow or skill named/],
  ] as const) {
    const error = packIdAbsenceError('local-review', absence);
    assert.deepEqual([error.code, error.path], [code, '/pack_id'], absence);
    assert.match(error.message, why, absence);
    assert.match(error.message, /“local-review”/, absence);
    assert.match(error.fix!, /list_task_packs/, absence);
    const text = textOf(error);
    assert.ok(text.startsWith(head) && text.includes(error.message) && text.includes(error.fix!), text);
  }
});

test('the refusal of a skill calls it a skill', () => {
  assert.match(packIdAbsenceError('toy-skill', 'unassigned', 'skill').message, /^The skill “toy-skill”/);
  assert.match(packIdAbsenceError('toy', 'unassigned').message, /^The workflow “toy”/);
});
