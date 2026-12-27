// The sentence a model gets for a dispatch note: which one it is follows the note's fields (how the job ended, whether it is held for an
// answer, its outcome), never the words the dispatch package wrote. Pure: notes are plain objects.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DispatchNote } from '../dispatch/api.ts';
import { dispatchNoteLine } from './text.ts';

const WORDINGS = ['合成说明甲', 'The job was not sent: synthetic'];
/** What a line says besides the words of the note. */
const own = (note: DispatchNote): string => dispatchNoteLine(note).replace(/“?(?:合成说明甲|The job was not sent: synthetic)”?\.?/, '…');

test('two wordings of one outcome get one sentence; the three outcomes that did not run on the devices differ in their code only', () => {
  const lines = (['not_dispatched', 'target_rejected', 'proven_not_executed'] as const).map((outcome) => {
    const [first, second] = WORDINGS.map((text) => own({ outcome, ended: 'done', frozen: false, text }));
    assert.equal(first, second, outcome);
    assert.ok(first!.includes(outcome.replaceAll('_', ' ')), first);
    return first!.replace(outcome.replaceAll('_', ' '), '');
  });
  assert.equal(new Set(lines).size, 1, JSON.stringify(lines));
});

test('a job whose result is unknown, or that is held for an answer, never reads like a job that did not run, whatever its words', () => {
  const notRun = own({ outcome: 'target_rejected', ended: 'done', frozen: false, text: WORDINGS[1]! });
  const unknown = [{ ended: 'unknown' as const, frozen: false }, { ended: 'done' as const, frozen: true }].map((held) => own({ outcome: 'target_rejected', ...held, text: WORDINGS[1]! }));
  assert.equal(new Set(unknown).size, 1);
  assert.notEqual(unknown[0], notRun);
  assert.match(unknown[0]!, /not known whether/);
  assert.equal(own({ outcome: 'unknown', frozen: false, text: WORDINGS[0]! }), unknown[0]);
});

test('recorded facts are written out with their next steps, each once, whatever the note itself says', () => {
  const facts = [{ fact: '合成事实一', next_action: '合成步骤一' }, { fact: '合成事实一', next_action: '合成步骤一' }, { fact: 'synthetic fact two', next_action: 'synthetic step two' }];
  const lines = WORDINGS.map((text) => dispatchNoteLine({ outcome: 'not_dispatched', ended: 'done', frozen: false, missing_facts: facts, next_action: '合成步骤一', text }));
  assert.equal(lines[0], lines[1]);
  for (const part of ['合成事实一', 'synthetic fact two', '合成步骤一', 'synthetic step two']) assert.equal(lines[0]!.split(part).length, 2, part);
});

test('a job that ran names its results, and a checked submission without a booking names the environment and its devices', () => {
  assert.match(dispatchNoteLine({ outcome: 'effective', ended: 'done', frozen: false, result: `src:${'a'.repeat(64)}`, text: '合成说明甲' }), /results: src:a{64}$/);
  const line = dispatchNoteLine({ outcome: 'not_dispatched', ended: 'done', frozen: false, submission_verified: true, booking: { target: '合成环境', declared_device_count: 3, coverage_complete: false } as DispatchNote['booking'], next_action: 'Book it', text: '合成说明甲' });
  assert.equal(line, 'The check passed. Nothing ran on the devices: the run has no booking of the environment “合成环境” (3 devices). Next: Book it.');
});
