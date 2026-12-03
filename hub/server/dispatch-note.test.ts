// The sentence the Hub shows for a dispatch note: its ending follows the note's fields (how the job ended, whether it is held for an
// answer, its outcome), never the words the dispatch package wrote for a reader. Pure: notes are plain objects.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DispatchNote } from '../dispatch/api.ts';
import { dispatchNoteLine } from './text.ts';

const ending = (note: DispatchNote): string => dispatchNoteLine(note).slice(note.text.replace(/[。；]?$/u, '').length);
const WORDINGS = ['合成说明甲；下一步：合成步骤', '上机验证没有发出：合成说明乙；下一步：合成步骤'];

test('two wordings of one outcome get one ending, and the three outcomes that did not run on the devices share it', () => {
  const endings = (['not_dispatched', 'target_rejected', 'proven_not_executed'] as const).flatMap((outcome) => WORDINGS.map((text) => ending({ outcome, ended: 'done', frozen: false, text })));
  assert.equal(new Set(endings).size, 1, JSON.stringify(endings));
});

test('a job whose result is unknown, or that is held for an answer, never gets the ending of a job that did not run, whatever its words', () => {
  const notRun = ending({ outcome: 'target_rejected', ended: 'done', frozen: false, text: WORDINGS[1]! });
  const unknown = [{ ended: 'unknown' as const, frozen: false }, { ended: 'done' as const, frozen: true }].map((held) => ending({ outcome: 'target_rejected', ...held, text: WORDINGS[1]! }));
  assert.equal(new Set(unknown).size, 1);
  assert.notEqual(unknown[0], notRun);
  // A note without a job that says the state is not confirmed is unknown too, and is given no second next step.
  assert.equal(ending({ outcome: 'unknown', frozen: false, text: WORDINGS[0]! }), unknown[0]);
});

test('recorded facts are written out with their next steps, each once, whatever the note itself says', () => {
  const facts = [{ fact: '合成事实一', next_action: '合成步骤一' }, { fact: '合成事实一', next_action: '合成步骤一' }, { fact: '合成事实二', next_action: '合成步骤二' }];
  const lines = ['合成说明甲', '合成说明乙'].map((text) => dispatchNoteLine({ outcome: 'not_dispatched', ended: 'done', frozen: false, missing_facts: facts, next_action: '合成步骤一', text }));
  assert.equal(lines[0], lines[1]);
  for (const part of ['合成事实一', '合成事实二', '合成步骤一', '合成步骤二']) assert.equal(lines[0]!.split(part).length, 2, part);
  assert.ok(lines[0]!.endsWith(ending({ outcome: 'not_dispatched', ended: 'done', frozen: false, text: WORDINGS[0]! })), 'and the cases stay unknown as for any job that did not run');
});
