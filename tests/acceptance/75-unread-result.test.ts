// A caller that stops waiting for submit_result does not stop the validation, and its result is stored. The same submission, handed
// in again, reads that result back once instead of being validated a second time; after that it is validated again, as any pending
// result is. Recorded in real use: a submission whose validation outlasts the wait of the member's local tool.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { ActionBody } from '../../hub/records/api.ts';
import { INDEX } from '../../hub/runs/engine/store.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { DOCUMENTS } from '../fixtures/agile/index.ts';
import { openBed, type Bed } from './support/hub.ts';
import type { McpClient } from './support/mcp.ts';
import { draft, startReview } from './support/review.ts';

const SESSION = 'sess-s75-unread-result';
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

test('a submission whose caller stopped waiting is read back from the stored result when it is handed in again', async (t) => {
  const run = await startReview(client, { product: bed.product.names[1], version: bed.site.LINE, parameters: { stories: ['31057'], bugs: ['31057'] }, inputs: { subject: { external: `agile:mindmap:${DOCUMENTS.review}` } } });
  const args = draft(run);
  const validations = async (): Promise<number> => (await bed.hub.records.store.find<ActionBody>({ key: INDEX.actionRun, value: run.run, kind: 'action', limit: 500 })).items.filter((action) => action.body.action === 'validate').length;

  // The Hub holds the first call at its door until it has seen the caller go: the validation then runs for nobody.
  const runs = bed.hub.deps.runs;
  const original = runs.submitResult.bind(runs);
  let enter!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  let held = false;
  runs.submitResult = async (user, submitted, context) => {
    if (!held) {
      held = true;
      const signal = (context as { signal?: AbortSignal }).signal;
      assert.ok(signal, 'the call carries the signal of its caller');
      enter();
      if (!signal.aborted) await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
    }
    return original(user, submitted, context);
  };
  t.after(() => { runs.submitResult = original; });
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
  for (let waited = 0; (await validations()) === 0; waited++) {
    assert.ok(waited < 2400, 'the validation nobody waits for ends all the same');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const stored = (await runs.getRun(bed.reviewer.principal, run.run))!.latest!;
  const before = await validations();

  // Handed in again as it was: the stored result comes back, and nothing is validated.
  const read = await client.call('submit_result', args);
  assert.equal(read.out.acceptance, 'accepted', read.text);
  assert.equal(read.out.record, 'rec:' + stored.record, 'the answer is the result of the validation the caller did not wait for');
  assert.equal(await validations(), before, 'no second validation');

  // Once it has been read, the same submission is validated again, as a pending result always is.
  const again = await client.call('submit_result', args);
  assert.equal(again.out.acceptance, 'accepted', again.text);
  assert.equal(await validations(), before + 1, 'a result that has been read is not returned a second time');
});
