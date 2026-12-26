import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptedDispatch } from './accepted.ts';
import { setup } from './testing/context.ts';

type Records = Parameters<typeof acceptedDispatch>[0];
type Service = Parameters<typeof acceptedDispatch>[1];

// 138 cases took the Hub more than six minutes to check before it sent them (2026-12-26), and a client that sees no job hands the same plans in again to ask why.
test('the same submission handed in again while the Hub is at its checks begins no second dispatch, and is told so in fields: it has no job yet and has not ended', async () => {
  const run = 'run_01hzzzzzzzzzzzzzzzzzzzzzzz', job = 'a'.repeat(64), begun: Array<(job: string, executor: string) => void> = [];
  const records = { principals: { list: async () => [{ id: 'usr_a', name: 'a', role: 'admin', disabled: false }] }, store: { find: async () => ({ items: [], next: null }) } } as unknown as Records;
  const service = { dispatchAccepted: (_run: string, reserved: (job: string, executor: string) => void) => { begun.push(reserved); return new Promise(() => {}); } } as unknown as Service;
  const handIn = () => acceptedDispatch(records, service, run, true, 1);
  // One after the other, and side by side.
  for (const notes of [await handIn(), ...await Promise.all([handIn(), handIn()])]) assert.deepEqual(notes.map(({ text: _text, ...fields }) => fields), [{ ended: null, run }]);
  assert.equal(begun.length, 1);
  begun[0]!(job, 'exe_synthetic');
  assert.deepEqual((await handIn()).map((note) => [note.job, note.ended]), [[job, null]]);
  assert.equal(begun.length, 1);
});

test('two dispatches of one accepted run side by side put its workbook on the target once', { timeout: 30_000 }, async (t) => {
  const c = await setup(); t.after(() => c.close());
  const both = await Promise.allSettled([c.service.dispatch(c.admin, c.run, c.executor.id), c.service.dispatch(c.admin, c.run, c.executor.id)]);
  assert.deepEqual([c.submitted.length, both.filter((one) => one.status === 'fulfilled' && one.value.outcome === 'effective').length], [1, 1], JSON.stringify(both.map((one) => (one.status === 'rejected' ? String(one.reason) : one.value.outcome))));
});
