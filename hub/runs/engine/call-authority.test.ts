// The narrow authority of a call (CallContext.authority, D06 R[8] decision 5): a call that holds it may start the one pack it names for a
// user who was not assigned that pack, and nothing else changes for that user. The authority is the call's own: it is not remembered
// by the run, by the user or by the next call, and a call without it meets the assignment as before.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { openHarness, sandboxSkip, type Harness } from './testing/harness.ts';
import { standardDocument, toyMap } from './testing/mindmap.ts';

let postgres: TemporaryPostgres;
let h: Harness;
const skip = await sandboxSkip();

before(async () => {
  postgres = await startPostgres();
  if (skip) return;
  h = await openHarness(postgres);
});
after(async () => {
  await h?.close();
  await postgres?.stop();
});

const start = async (user: Harness['alice'], authority?: { pack: string }) => {
  const map = await h.upload(user, toyMap(standardDocument()));
  return h.service.startRun(user, { pack: 'toy-review', product: 'Meadow', version: '3.2', inputs: { map: { reference: map } } }, { ...h.call(), ...(authority === undefined ? {} : { authority }) });
};

test('a user who was not assigned the pack is refused, and the call that holds the authority of that pack starts it for him', { skip }, async () => {
  const refused = await start(h.bob);
  assert.equal(refused.call_result, 'error');
  assert.equal(refused.errors[0]?.code, 'SOURCE_NOT_PERMITTED');
  const started = await start(h.bob, { pack: 'toy-review' });
  assert.equal(started.call_result, 'ok');
  assert.match(started.run!.run, /^run_/);
  // The run is his, as any run he started: he reads it, and he is its runner.
  const detail = await h.service.getRun(h.bob, started.run!.run);
  assert.equal(detail?.run.runner, h.bob.id);
  // The authority was the call's own: the next call without it meets the assignment again.
  assert.equal((await start(h.bob)).call_result, 'error');
});

test('the authority of one pack is no authority for another pack', { skip }, async () => {
  const other = await start(h.bob, { pack: 'toy-verify' });
  assert.equal(other.call_result, 'error');
  assert.equal(other.errors[0]?.code, 'SOURCE_NOT_PERMITTED');
});

test('the authority replaces the assignment and nothing else: a disabled account stays refused', { skip }, async () => {
  await h.kit.principals.setDisabled(h.admin, h.bob.id, true);
  try {
    const answer = await start(h.bob, { pack: 'toy-review' });
    assert.equal(answer.call_result, 'error');
  } finally {
    await h.kit.principals.setDisabled(h.admin, h.bob.id, false);
  }
});
