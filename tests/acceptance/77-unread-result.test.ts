// A caller that stops waiting for submit_result does not stop the validation, and its result is stored. The same submission, handed
// in again, reads that result back once instead of being validated a second time; after that it is validated again, as any pending
// result is. A retry whose caller has gone too reads nothing: the result stays unread for the next one. Recorded in real use: a
// submission whose validation outlasts the wait of the member's local tool.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { ActionBody } from '../../hub/records/api.ts';
import { INDEX } from '../../hub/runs/engine/store.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { DOCUMENTS } from '../fixtures/agile/index.ts';
import { openBed, type Bed } from './support/hub.ts';
import type { McpClient } from './support/mcp.ts';
import { draft, startReview } from './support/review.ts';

const SESSION = 'sess-s77-unread-result';
let postgres: TemporaryPostgres;
let bed: Bed;
let client: McpClient;

before(async () => {
  postgres = await startPostgres();
  bed = await openBed({ postgres });
  client = await bed.connect(bed.reviewer, SESSION);
});
after(async () => {
  await bed?.close();
  await postgres?.stop();
});

test('a submission whose caller stopped waiting is read back from the stored result when it is handed in again', { timeout: 600_000 }, async (t) => {
  const run = await startReview(client, { product: bed.product.names[1], version: bed.site.LINE, parameters: { stories: ['31057'], bugs: ['31057'] }, inputs: { subject: { external: `agile:mindmap:${DOCUMENTS.review}` } } });
  const args = draft(run);
  const validations = async (): Promise<number> => (await bed.hub.records.store.find<ActionBody>({ key: INDEX.actionRun, value: run.run, kind: 'action', limit: 500 })).items.filter((action) => action.body.action === 'validate').length;

  // The Hub holds a call at its door until it has seen the caller go: what the call does then, it does for nobody.
  const runs = bed.hub.deps.runs;
  const original = runs.submitResult.bind(runs);
  let holding = 0;
  let enter!: () => void;
  let finish!: () => void;
  runs.submitResult = async (user, submitted, context) => {
    if (holding === 0) return original(user, submitted, context);
    holding -= 1;
    const signal = (context as { signal?: AbortSignal }).signal;
    assert.ok(signal, 'the call carries the signal of its caller');
    enter();
    if (!signal.aborted) await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    try {
      return await original(user, submitted, context);
    } finally {
      finish();
    }
  };
  t.after(() => { runs.submitResult = original; });
  /** Hands the submission in over HTTP and stops waiting for the answer; returns when the Hub has ended the call all the same. */
  const handInAndLeave = async (): Promise<void> => {
    holding = 1;
    const entered = new Promise<void>((resolve) => { enter = resolve; });
    const ended = new Promise<void>((resolve) => { finish = resolve; });
    const leaving = new AbortController();
    const left = fetch(bed.hub.mcpUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${bed.reviewer.token}`, 'circle-session-id': SESSION },
      body: JSON.stringify({ jsonrpc: '2.0', id: 75, method: 'tools/call', params: { name: 'submit_result', arguments: args } }),
      signal: leaving.signal,
    });
    await entered;
    leaving.abort();
    await assert.rejects(left);
    await ended;
  };

  await handInAndLeave();
  const stored = (await runs.getRun(bed.reviewer.principal, run.run))!.latest!;
  const before = await validations();
  assert.ok(before > 0, 'the validation nobody waits for ends all the same');

  // Handed in again by a caller that goes too: nobody reads the result, and it is not validated again.
  await handInAndLeave();
  assert.equal(await validations(), before, 'no second validation');

  // Handed in again as it was by a caller that is still there: the stored result comes back, and nothing is validated.
  const read = await client.call('submit_result', args);
  assert.equal(read.out.acceptance, 'accepted', read.text);
  assert.equal(read.out.record, 'rec:' + stored.record, 'the answer is the result of the validation the caller did not wait for');
  assert.equal(await validations(), before, 'no second validation');

  // Once it has been read, the same submission is validated again, as a pending result always is.
  const again = await client.call('submit_result', args);
  assert.equal(again.out.acceptance, 'accepted', again.text);
  assert.equal(await validations(), before + 1, 'a result that has been read is not returned a second time');
});
