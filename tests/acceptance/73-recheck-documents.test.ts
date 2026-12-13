// Before the Hub dispatches for an accepted submission it evaluates the named checks of that submission once more (the recheck of the
// effect boundary). On 2026-12-13 a real merge run of 26 cases was accepted and never dispatched: its recheck took about two minutes,
// the documents of a recheck stayed readable for the time of one read (120 seconds), and what it read after that failed. A recheck now
// has the time of an evaluation: one whose reads come three minutes after it began gives what a prompt one gives.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { CheckOutcome } from '../../contracts/src/tables.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { DOCUMENTS } from '../fixtures/agile/index.ts';
import { openBed, type Bed } from './support/hub.ts';
import type { McpClient } from './support/mcp.ts';
import { draft, finding, resultOf, startReview } from './support/review.ts';

let postgres: TemporaryPostgres;
let bed: Bed;
let client: McpClient;

before(async () => {
  postgres = await startPostgres();
  bed = await openBed({ postgres });
  client = await bed.connect(bed.reviewer, 'sess-s73-recheck-documents');
});
after(async () => {
  await bed?.close();
  await postgres?.stop();
});

/** What a recheck concluded, check by check: the item, the verdict and the reason of every outcome (the checks of the items run side by side, so in no order). */
const concluded = (outcomes: Record<string, CheckOutcome[]>): Record<string, string[]> =>
  Object.fromEntries(Object.entries(outcomes).map(([check, rows]) => [check, rows.map((row) => JSON.stringify([row.item ?? null, row.verdict, row.reason ?? null])).sort()]));

test('a recheck before a dispatch that reads its documents minutes after it began concludes what a prompt one concludes', async (t) => {
  const run = await startReview(client, { product: bed.product.names[1], version: bed.site.LINE, parameters: { stories: ['31057'], bugs: ['31057'] }, inputs: { subject: { external: `agile:mindmap:${DOCUMENTS.review}` } } });
  const handed = resultOf(await client.call('submit_result', draft(run, new Map([[run.items[0].id, [finding(run.items[0], { text: '合成发现：期望结果没有写出可核对的数值' })]]]))));
  assert.equal(handed.acceptance, 'accepted');

  // The recheck as the assembled Hub hands it to the dispatch, over every check of the run's frozen pack.
  const hub = bed.hub.hub;
  const recheck = hub.dispatch?.options.recheckChecks;
  assert.ok(recheck, 'the assembly gives the dispatch a recheck');
  const detail = await hub.runs.getRun(bed.reviewer.principal, run.run);
  assert.ok(detail?.latest, 'the accepted result is the run\'s latest');
  const workflow = await hub.workflows.byDigest(detail.run.pack_digest, detail.run.pack_space);
  assert.ok(workflow, 'the frozen pack of the run is readable');
  const input = { run: run.run, submission: detail.latest.result.submission, result: detail.latest.record, checks: workflow.checks.map((check) => check.id) };
  const prompt = concluded(await recheck(input));
  assert.ok(Object.values(prompt).flat().length > 0, 'a recheck gives outcomes');

  // Once more, with the clock three minutes on as soon as the recheck has begun: reading the run's frozen pack is the first thing a
  // recheck does after it has taken its documents.
  const clock = performance.now.bind(performance);
  const workflows = hub.workflows as { byDigest: typeof hub.workflows.byDigest };
  const byDigest = workflows.byDigest.bind(hub.workflows);
  let ahead = 0;
  performance.now = () => clock() + ahead;
  workflows.byDigest = (...read) => { ahead = 3 * 60_000; return byDigest(...read); };
  t.after(() => { performance.now = clock; workflows.byDigest = byDigest; });
  const late = concluded(await recheck(input));
  assert.equal(ahead, 3 * 60_000, 'the clock moved on while the recheck ran');
  assert.deepEqual(late, prompt);
});
