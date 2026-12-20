import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
  assert.match(await none.text(), /运行没有开运行后再绑定的输入/);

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
