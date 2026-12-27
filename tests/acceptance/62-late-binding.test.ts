import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { ValidationResult } from '../../contracts/src/validation.ts';
import { RunLateExport } from '../../contracts/src/run.ts';
import { actionsOf } from '../../hub/runs/engine/store.ts';
import { sandboxSkip } from '../../hub/runs/engine/testing/harness.ts';
import { ITEM, casesBytes, consumePack, consumeSubmission, stagePack, stageSubmission } from '../../hub/runs/engine/testing/late-packs.ts';
import { writePack } from '../../hub/runs/engine/testing/packs.ts';
import { createTestHub, type TestHub, type TestUser } from '../../hub/server/testing-real.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { getRunExport } from '../../packs/workflow/case-compile/functions/fetch-run.ts';
import { MAX_BYTES } from '../../packs/workflow/case-compile/functions/hub-retry.ts';
import { CallFailure } from '../../packs/workflow/case-compile/functions/text.ts';
import { checkAnswer, connect, type McpClient } from './support/mcp.ts';
import { itemStatusesOf } from '../../contracts/src/tools.ts';
import type { ToolCallResult } from '../../hub/server/testing-real.ts';

const skip = await sandboxSkip();
let postgres: TemporaryPostgres;
let hub: TestHub;
let writer: TestUser;
let client: McpClient;
let packRoot: string;

before(async () => {
  if (skip) return;
  postgres = await startPostgres();
  packRoot = await mkdtemp(join(tmpdir(), 'circle-hub-accept-late-'));
  const packs = [await writePack(packRoot, stagePack()), await writePack(packRoot, consumePack())];
  hub = await createTestHub({ postgres, repositoryPacks: false, stubs: false, packs });
  writer = await hub.createUser('合成编写者');
  for (const pack of ['toy-stage', 'toy-consume']) await hub.assignPack(writer.principal, pack);
  client = await connect(hub, writer.token, 'sess-late-62');
});
after(async () => {
  await client?.close().catch(() => undefined);
  await hub?.close();
  await postgres?.stop();
  if (packRoot) await rm(packRoot, { recursive: true, force: true });
});

const plan = (result: ValidationResult, id: string) => Object.values(result.partitions).flat().find((row) => row.item === id)!.requirements.find((row) => row.requirement === 'plan')!;

test('a consumer run binds a stage run after the start and follows its accepted results case by case', { skip }, async () => {
  const cases = await client.upload(casesBytes(), 'synthetic-cases.json');
  const stage = await client.call('start_run', { pack: 'toy-stage', inputs: { cases: { reference: cases } } });
  assert.equal(stage.out.call_result, 'ok', stage.text);
  const stageRun = stage.out.run!.run;

  const consume = await client.call('start_run', { pack: 'toy-consume', inputs: { cases: { reference: cases }, stage: { run: stageRun } } });
  assert.equal(consume.out.call_result, 'ok', consume.text);
  const run = consume.out.run!;
  assert.deepEqual(run.late_inputs, [{ slot: 'stage', run: stageRun }]);
  assert.equal(run.sources.some((source) => source.slot === 'stage'), false);

  const first = await client.call('submit_result', stageSubmission(stageRun, [ITEM.one]));
  assert.equal(first.out.acceptance, 'accepted', first.text);
  const firstRecord = (await hub.hub.runs.getResult(writer.principal, stageRun))!.record;

  const submission = consumeSubmission(run.run);
  const checked = await client.call('submit_result', submission);
  assert.equal(checked.out.acceptance, 'accepted', checked.text);
  const one = checked.out.result!;
  assert.deepEqual(one.locks.late?.inputs, [{ slot: 'stage', run: stageRun, reference: 'rec:' + firstRecord }]);
  assert.equal(plan(one, ITEM.one).status, 'satisfied');
  assert.equal(plan(one, ITEM.two).status, 'pending');
  assert.equal(plan(one, ITEM.two).layers[0].verdict, 'inconc');
  assert.equal(plan(one, ITEM.two).layers[0].reason, 'awaiting_step');
  const waiting = one.errors.find((error) => error.item === ITEM.two && error.requirement === 'plan');
  assert.equal(waiting?.code, 'awaiting_step');
  assert.equal(waiting?.rounds_left, 2);
  const validations = (await actionsOf(hub.records.store, run.run)).filter((action) => action.body.action === 'validate' && (action.body.detail as { submission?: string }).submission === one.submission);
  assert.deepEqual(validations.map((action) => (action.body.detail as { repair?: string[] }).repair), [[]], 'waiting on the stage run is not a repair round');

  const second = await client.call('submit_result', stageSubmission(stageRun, [ITEM.one, ITEM.two]));
  assert.equal(second.out.acceptance, 'accepted', second.text);
  const secondRecord = (await hub.hub.runs.getResult(writer.principal, stageRun))!.record;
  assert.notEqual(secondRecord, firstRecord);
  const again = await client.call('submit_result', submission);
  assert.equal(again.out.acceptance, 'accepted', again.text);
  const two = again.out.result!;
  assert.equal(two.submission, one.submission, 'the same submission');
  assert.deepEqual(two.locks.late?.inputs, [{ slot: 'stage', run: stageRun, reference: 'rec:' + secondRecord }]);
  assert.equal(plan(two, ITEM.one).status, 'satisfied');
  assert.equal(plan(two, ITEM.two).status, 'satisfied');
  assert.equal(two.rounds.used, 0);

  // A hand-in of the stage run that is refused is its newest result and not an accepted one: the consumer stays bound to the last accepted result.
  const refused = await client.call('submit_result', stageSubmission(stageRun, ['case-none']));
  assert.equal(refused.out.acceptance, 'not_accepted', refused.text);
  const still = await client.call('submit_result', submission);
  assert.equal(still.out.acceptance, 'accepted', still.text);
  assert.deepEqual(still.out.result!.locks.late?.inputs, [{ slot: 'stage', run: stageRun, reference: 'rec:' + secondRecord }]);

  // A caller that prefers a minimal return (RFC 7240; the tools of a pack) gets the status of each item in the place of the
  // whole result, and the record that holds the result.
  const preferred = await fetch(`${hub.url}/mcp`, {
    method: 'POST',
    headers: { authorization: `Bearer ${writer.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'circle-session-id': 'sess-late-62', prefer: 'return=minimal' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'submit_result', arguments: submission } }),
  });
  assert.equal(preferred.status, 200, await preferred.clone().text());
  const minimal = checkAnswer('submit_result', ((await preferred.json()) as { result: ToolCallResult }).result);
  assert.equal(minimal.out.acceptance, 'accepted', minimal.text);
  assert.equal(minimal.out.result, undefined, 'the whole result is not in the answer');
  assert.deepEqual(minimal.out.item_statuses, itemStatusesOf(still.out.result!));
  assert.deepEqual([minimal.out.record, minimal.out.counts], [still.out.record, still.out.counts]);

  const answer = await fetch(`${hub.url}/run-export/${run.run}/late`, { headers: { authorization: `Bearer ${writer.token}` } });
  assert.equal(answer.status, 200, await answer.clone().text());
  const bytes = Buffer.from(await answer.arrayBuffer());
  assert.equal(answer.headers.get('content-digest'), `sha-256=:${createHash('sha256').update(bytes).digest('base64')}:`);
  const late = RunLateExport.parse(JSON.parse(bytes.toString('utf8')));
  assert.equal(late.run, run.run);
  assert.deepEqual(late.late, two.locks.late, 'the export resolves exactly what the last validation resolved');
  assert.deepEqual(late.items.map((row) => row.id), [ITEM.one, ITEM.two]);
  for (const row of late.items) assert.equal((row.late as { stage?: { status?: string } }).stage?.status, 'satisfied');

  const none = await fetch(`${hub.url}/run-export/${stageRun}/late`, { headers: { authorization: `Bearer ${writer.token}` } });
  assert.equal(none.status, 404);
  assert.match(await none.text(), /no input that is bound after its start/);

  // Maintenance has nothing to do for these runs: a pass over every run and a scheduled one find the stage run's accepted
  // result behind its refused hand-in and write no record.
  const written = await hub.records.store.watermark!();
  await hub.hub.runs.maintain();
  await hub.hub.runs.maintain({ incremental: true });
  assert.equal(await hub.records.store.watermark!(), written);
});

test('new late input takes precedence over a pending receipt after a disconnect', { skip }, async () => {
  const cases = await client.upload(casesBytes(), 'synthetic-cases.json');
  const stage = await client.call('start_run', { pack: 'toy-stage', inputs: { cases: { reference: cases } } });
  const stageRun = stage.out.run!.run;
  const consume = await client.call('start_run', { pack: 'toy-consume', inputs: { cases: { reference: cases }, stage: { run: stageRun } } });
  const run = consume.out.run!.run, args = consumeSubmission(run);
  const first = await client.call('submit_result', stageSubmission(stageRun, [ITEM.one]));
  const lost = await hub.hub.runs.submitResult(writer.principal, args, {
    traceId: '1'.repeat(32), sessionId: 'sess-late-62', signal: AbortSignal.abort(),
  });
  assert.equal(lost.result?.locks.late?.inputs[0].reference, first.out.record);
  assert.equal(plan(lost.result!, ITEM.two).status, 'pending');
  const second = await client.call('submit_result', stageSubmission(stageRun, [ITEM.one, ITEM.two]));
  const recovered = await client.call('submit_result', args);
  assert.notEqual(second.out.record, first.out.record);
  assert.equal(recovered.out.result?.locks.late?.inputs[0].reference, second.out.record);
  assert.equal(plan(recovered.out.result!, ITEM.two).status, 'satisfied');
  assert.equal(recovered.out.result?.rounds.used, 0);
});

test('a run export above one reply is read in ranges bound to one result and is never joined from two results', { skip, timeout: 180_000 }, async () => {
  const cases = await client.upload(casesBytes(), 'synthetic-cases.json');
  const started = await client.call('start_run', { pack: 'toy-stage', inputs: { cases: { reference: cases } } });
  const run = started.out.run!.run, url = `${hub.url}/run-export/${run}`;
  const first = stageSubmission(run, [ITEM.one, ITEM.two]);
  // The submission and the validation result both hold the text: each fits in a record, the export of both is above 16 MiB.
  first.items[0].slots.record[0].text = '文'.repeat(4 * 1024 * 1024);
  const submitted = await hub.hub.runs.submitResult(writer.principal, first, { traceId: '2'.repeat(32), sessionId: 'sess-late-62' });
  assert.equal(submitted.acceptance, 'accepted', JSON.stringify(submitted.errors));
  const get = (token: string, extra: Record<string, string> = {}, method = 'GET') => fetch(url, { method, headers: { authorization: `Bearer ${token}`, ...extra } });
  // The result of the last run-export request of this run in the Hub's call log: the registered field, never the note.
  const logged = async () => (await hub.records.callLog.query(hub.admin.principal, { runId: run, tool: 'run-export', limit: 1, newestFirst: true })).items[0].call_result;
  const whole = await get(writer.token);
  assert.equal(whole.status, 200);
  assert.equal(await logged(), 'ok');
  const original = Buffer.from(await whole.arrayBuffer());
  assert.ok(original.length > MAX_BYTES);
  const hash = createHash('sha256').update(original).digest('hex');

  // The reader that every caller of the whole export goes through: two pieces, each after the first bound to the ETag of the first.
  // What the fetch passed in sees is recorded and judged outside: an exception thrown inside it would be read as a failed request.
  const seen: Array<{ status: number; cache: string | null; etag: string | null; ifMatch: string | null; range: string | null }> = [];
  const read = await getRunExport(hub.url, writer.token, run, { fetch: async (address, init) => {
    const response = await fetch(address, init);
    seen.push({ status: response.status, cache: response.headers.get('cache-control'), etag: response.headers.get('etag'), ifMatch: new Headers(init?.headers).get('if-match'), range: response.headers.get('content-range') });
    return response;
  } });
  assert.deepEqual(seen, [
    { status: 206, cache: 'no-store', etag: `"${hash}"`, ifMatch: null, range: `bytes 0-${MAX_BYTES - 1}/${original.length}` },
    { status: 206, cache: 'no-store', etag: `"${hash}"`, ifMatch: `"${hash}"`, range: `bytes ${MAX_BYTES}-${original.length - 1}/${original.length}` },
  ]);
  assert.ok(original.equals(read));
  assert.equal(await logged(), 'ok', 'a piece is a successful read');

  // A Hub that does not know ranges answers the whole export with 200: it is read whole, above the 16 MiB of one reply.
  assert.ok(original.equals(await getRunExport(hub.url, writer.token, run, { fetch: () => get(writer.token) })));
  // Every header of a piece is needed to check it.
  for (const header of ['content-range', 'content-digest', 'repr-digest', 'etag']) {
    await assert.rejects(getRunExport(hub.url, writer.token, run, { fetch: async (address, init) => {
      const reply = await fetch(address, init);
      const headers = new Headers(reply.headers);
      headers.delete(header);
      return new Response(reply.body, { status: reply.status, headers });
    } }), CallFailure, header);
  }

  // A range is for the reader of the run, and only the complete export answers it.
  const more = { range: `bytes=${MAX_BYTES}-`, 'if-match': `"${hash}"` };
  const outsider = await hub.createUser('无关用户');
  const refused = await get(outsider.token, more);
  assert.equal(refused.status, 404);
  assert.equal(refused.headers.get('content-range'), null);
  assert.equal(refused.headers.get('etag'), null);
  assert.equal(await logged(), 'error');
  const head = await get(writer.token, { range: 'bytes=0-9' }, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-range'), null);
  const record = await fetch(`${url}/run`, { headers: { authorization: `Bearer ${writer.token}`, range: 'bytes=0-9' } });
  assert.equal(record.status, 200);
  assert.equal(record.headers.get('content-range'), null);
  const bare = await client.call('start_run', { pack: 'toy-stage', inputs: { cases: { reference: cases } } });
  const unanswered = await fetch(`${hub.url}/run-export/${bare.out.run!.run}`, { headers: { authorization: `Bearer ${writer.token}`, range: 'bytes=0-9' } });
  assert.equal(unanswered.status, 409);
  assert.equal(unanswered.headers.get('content-range'), null);

  // A Hub that did not judge If-Match could answer the second piece from another export: the reader checks the ETag of each piece itself.
  const answered: Array<{ status: number; etag: string | null }> = [];
  let replaced: string | undefined;
  await assert.rejects(getRunExport(hub.url, writer.token, run, { fetch: async (address, init) => {
    const headers = new Headers(init?.headers);
    if (answered.length === 1) {
      const other = stageSubmission(run, [ITEM.one, ITEM.two]);
      other.items[0].slots.record[0].text = '字'.repeat(4 * 1024 * 1024 + 7);
      replaced = (await hub.hub.runs.submitResult(writer.principal, other, { traceId: '3'.repeat(32), sessionId: 'sess-late-62' })).acceptance;
      headers.delete('if-match');
    }
    const response = await fetch(address, { ...init, headers });
    answered.push({ status: response.status, etag: response.headers.get('etag') });
    return response;
  } }), CallFailure);
  assert.equal(replaced, 'accepted');
  assert.deepEqual(answered.map((row) => row.status), [206, 206]);
  assert.notEqual(answered[1].etag, answered[0].etag);

  // A result accepted between two pieces: the second request still holds the ETag of the first piece, the Hub answers 412 and the read refuses.
  const between: Array<{ range: string | null; status: number }> = [];
  let changed: string | undefined;
  await assert.rejects(getRunExport(hub.url, writer.token, run, { fetch: async (address, init) => {
    if (between.length === 1) changed = (await client.call('submit_result', stageSubmission(run, [ITEM.one, ITEM.two], '新的重组记录'))).out.acceptance;
    const response = await fetch(address, init);
    between.push({ range: new Headers(init?.headers).get('range'), status: response.status });
    return response;
  } }), CallFailure);
  assert.equal(changed, 'accepted');
  assert.deepEqual(between, [{ range: `bytes=0-${MAX_BYTES - 1}`, status: 206 }, { range: `bytes=${MAX_BYTES}-${2 * MAX_BYTES - 1}`, status: 412 }], 'no third request and no splice');
  assert.equal(await logged(), 'error');
  assert.equal((await get(writer.token, more)).status, 412);
  // The new export is shorter than the start of the old second piece.
  const past = await get(writer.token, { range: more.range });
  assert.equal(past.status, 416);
  assert.match(past.headers.get('content-range') ?? '', /^bytes \*\/\d+$/);
  assert.equal(await logged(), 'error');
  const now = Buffer.from(await (await get(writer.token)).arrayBuffer());
  assert.ok(now.length < MAX_BYTES);
  assert.ok(now.equals(await getRunExport(hub.url, writer.token, run)), 'the new export is one piece');
});
