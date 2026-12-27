// What becomes of a result once it is there: read back, asked for again, rechecked before a dispatch, taken over by the next run.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { CheckOutcome } from '../../contracts/src/tables.ts';
import type { ValidationResult } from '../../contracts/src/validation.ts';
import type { ActionBody } from '../../hub/records/api.ts';
import { INDEX } from '../../hub/runs/engine/store.ts';
import { forModel } from '../../hub/server/for-model.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { DOCUMENTS } from '../fixtures/agile/index.ts';
import { openBed, type Bed } from './support/hub.ts';
import type { McpClient } from './support/mcp.ts';
import { draft, finding, resultOf, startReview } from './support/review.ts';

const SESSION = 'sess-s77-results';
let postgres: TemporaryPostgres;
let bed: Bed;
let client: McpClient;

before(async () => {
  postgres = await startPostgres();
  bed = await openBed({ postgres, syncOneName: false });
  client = await bed.connect(bed.reviewer, SESSION);
});
after(async () => {
  await bed?.close();
  await postgres?.stop();
});

// A caller that stops waiting for submit_result does not stop the validation, and its result is stored. The same submission, handed
// in again, reads that result back once instead of being validated a second time; after that it is validated again, as any pending
// result is. A retry whose caller has gone too reads nothing: the result stays unread for the next one. Recorded in real use: a
// submission whose validation outlasts the wait of the member's local tool.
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
  assert.deepEqual(read.out.result, forModel(stored.result), 'and carries what was stored');
  assert.equal(await validations(), before, 'no second validation');

  // Once it has been read, the same submission is validated again, as a pending result always is.
  const again = await client.call('submit_result', args);
  assert.equal(again.out.acceptance, 'accepted', again.text);
  assert.equal(await validations(), before + 1, 'a result that has been read is not returned a second time');
});

test('a newer validation for a different observer prevents an old receipt from being returned', async () => {
  const run = await startReview(client, { product: bed.product.names[0], version: bed.site.LINE, inputs: { subject: { external: `agile:mindmap:${DOCUMENTS.review}` } } });
  const args = draft(run);
  const original = await bed.hub.hub.runs.submitResult(bed.reviewer.principal, args, { traceId: '3'.repeat(32), sessionId: SESSION, signal: AbortSignal.abort() });
  assert.equal(original.acceptance, 'accepted');
  const other = await bed.connect(bed.reviewer, 'sess-s77-other');
  const newer = await other.call('submit_result', args);
  assert.equal(newer.out.acceptance, 'accepted');
  assert.notEqual(newer.out.result?.trace, original.result?.trace);
  const current = await client.call('submit_result', args);
  assert.equal(current.out.acceptance, 'accepted');
  assert.notEqual(current.out.result?.trace, original.result?.trace);
  assert.notEqual(current.out.result?.trace, newer.out.result?.trace);
  assert.deepEqual(current.out.result?.rounds, original.result?.rounds);
});

// B07 R[10] (decision 150): when an accepted submission issues its requests, the requests the run's earlier submissions
// issued and nobody answered are void. Before this rule a run submitted 56 times listed 3,920 waiting requests.
test('an accepted resubmission voids the waiting requests of the earlier submission and leaves one set waiting', async () => {
  const run = await startReview(client, { product: bed.product.names[1], version: bed.site.LINE, parameters: { stories: ['31057'], bugs: ['31057'] }, inputs: { subject: { external: `agile:mindmap:${DOCUMENTS.review}` } } });
  const requests = () => bed.hub.hub.runs.listRequests!(bed.reviewer.principal, run.run);

  const first = resultOf(await client.call('submit_result', draft(run)));
  assert.equal(first.acceptance, 'accepted');
  const afterFirst = await requests();
  assert.ok(afterFirst.length > 0, 'the first submission leaves requests');
  assert.ok(afterFirst.every((request) => request.answered_by === null && request.superseded === undefined && request.source === first.submission), 'all of them wait and name the first submission');

  // A different submission of the same run: one finding more, the same gaps otherwise.
  const second = resultOf(await client.call('submit_result', draft(run, new Map([[run.items[0].id, [finding(run.items[0], { text: '合成发现：期望结果没有写出可核对的数值' })]]]))));
  assert.equal(second.acceptance, 'accepted');
  assert.notEqual(second.submission, first.submission);
  const afterSecond = await requests();
  const earlier = afterSecond.filter((request) => request.source === first.submission);
  assert.equal(earlier.length, afterFirst.length, 'the earlier requests stay on record');
  assert.ok(earlier.every((request) => request.superseded === true && request.answered_by !== null), 'and every one of them is void');
  assert.equal(new Set(earlier.map((request) => request.answered_by)).size, 1, 'voided by the one later result');
  const waiting = afterSecond.filter((request) => request.answered_by === null);
  assert.ok(waiting.length > 0 && waiting.every((request) => request.source === second.submission), 'only the requests of the newest submission wait');
  assert.equal(afterSecond.length, earlier.length + waiting.length, 'nothing else was closed or added');

  // The same bytes again are the same submission: no new set and nothing more to void.
  await client.call('submit_result', draft(run, new Map([[run.items[0].id, [finding(run.items[0], { text: '合成发现：期望结果没有写出可核对的数值' })]]])));
  assert.equal((await requests()).filter((request) => request.answered_by === null).length, waiting.length);

  // The first content again, after another submission, is evaluated anew and is the run's result once more. Its requests
  // were voided and are deduplicated by key, so they wait again instead of being written anew, and the second set is void.
  const again = resultOf(await client.call('submit_result', draft(run)));
  assert.equal(again.acceptance, 'accepted');
  assert.equal(again.submission, first.submission);
  const afterRepeat = await requests();
  assert.equal(afterRepeat.length, afterSecond.length, 'no request was written anew');
  assert.deepEqual(afterRepeat.filter((request) => request.answered_by === null).map((request) => request.record).sort(), afterFirst.map((request) => request.record).sort(), 'the first set waits again');
  assert.ok(afterRepeat.filter((request) => request.source === second.submission).every((request) => request.superseded === true), 'and the second set is void');
});

// Before the Hub dispatches for an accepted submission it evaluates the named checks of that submission once more (the recheck of the
// effect boundary). On 2026-12-13 a real merge run of 26 cases was accepted and never dispatched: its recheck took about two minutes,
// the documents of a recheck stayed readable for the time of one read (120 seconds), and what it read after that failed. A recheck now
// has the time of an evaluation: one whose reads come three minutes after it began gives what a prompt one gives.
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

// A fresh scripted client has the existing target/product context and predecessor; no receipt reference is handed to it.
test('a fresh review client starts from the predecessor without copying a receipt reference and explicit input still wins',async()=>{
  const author=await bed.connect(bed.reviewer,'synthetic-default-drafter'),verifier=await bed.connect(bed.reviewer,'synthetic-default-verifier');
  const source={external:`agile:mindmap:${DOCUMENTS.review}`};
  const initial=await startReview(author,{product:bed.product.names[0],version:bed.site.LINE,inputs:{subject:source}});
  const submitted=await author.call('submit_result',draft(initial));assert.equal(submitted.out.acceptance,'accepted',submitted.text);
  const expected=(await bed.hub.deps.runs.getRun(bed.reviewer.principal,initial.run))!.latest!;
  const refused=await author.call('submit_result',{run:initial.run,model:'synthetic-drafter',items:[{item:'synthetic-missing-item',handling:'skipped',reason:'合成反例'}]});
  assert.equal(refused.out.acceptance,'not_accepted');assert.ok(refused.out.result);
  const rejected=(await bed.hub.records.store.find<ValidationResult>({kind:'validation_result',key:INDEX.resultSubmission,value:initial.run+':'+refused.out.result.submission,limit:1,newestFirst:true})).items[0];assert.ok(rejected);
  const input={pack:'case-review-verify',product:bed.product.names[0],version:bed.site.LINE,predecessor:initial.run,inputs:{target:source}};
  const started=await verifier.call('start_run',input);
  assert.equal(started.out.call_result,'ok',started.text);assert.ok(started.out.run);
  const defaults=[{slot:'draft',predecessor:initial.run,reference:'rec:'+expected.record}];
  assert.deepEqual(started.out.run.input_defaults,defaults);
  assert.equal(started.out.run.sources.find(s=>s.slot==='draft')!.reference,defaults[0].reference);
  const listed=await verifier.call('list_task_packs',{});
  assert.deepEqual(listed.out.packs.find(p=>p.id==='case-review-verify')!.inputs.find(i=>i.slot==='draft')!.default_from_predecessor,{pack:'case-review'});
  const stored=(await bed.hub.records.store.find<{input_defaults:unknown}>({kind:'run',key:INDEX.runId,value:started.out.run.run,limit:1})).items[0];
  assert.deepEqual(stored.body.input_defaults,defaults);
  const read=await verifier.call('get_nodes',{reference:'rec:'+stored.digest+'#/input_defaults'});
  assert.equal(read.isError,false,read.text);assert.deepEqual(JSON.parse(read.out.content!.text!),defaults);
  const explicit=await verifier.call('start_run',{...input,inputs:{...input.inputs,draft:{reference:defaults[0].reference}}});
  assert.equal(explicit.out.call_result,'ok',explicit.text);assert.equal(explicit.out.run!.input_defaults,undefined);
  const invalid=await verifier.call('start_run',{...input,inputs:{...input.inputs,draft:{reference:'rec:'+rejected.digest}}});
  assert.equal(invalid.out.call_result,'error');assert.ok(invalid.out.errors.some(e=>e.code==='case-review-verify.draft_not_accepted'),'the package checks the explicit rejected record; the Hub must not replace it');
  const pending=await startReview(author,{product:bed.product.names[0],version:bed.site.LINE,inputs:{subject:source}});
  const missing=await verifier.call('start_run',{...input,predecessor:pending.run});
  assert.equal(missing.out.call_result,'error');assert.ok(missing.out.errors.some(e=>e.code==='SUBMISSION_SCHEMA_VIOLATION'&&e.path==='/inputs/draft'&&e.fix?.includes('First correct the submission of the predecessor run as its receipt says and submit it again')));
});
