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
import { connect, type McpClient } from './support/mcp.ts';
import { fetchExportBytes, readExportMember } from '../../packs/workflow/case-compile/functions/export-bytes.ts';
import { MAX_BYTES } from '../../packs/workflow/case-compile/functions/hub-retry.ts';
import { CallFailure } from '../../packs/workflow/case-compile/functions/text.ts';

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

test('large run exports authorize each range and never combine two accepted results', { skip, timeout: 180_000 }, async () => {
  const cases = await client.upload(casesBytes(), 'synthetic-cases.json');
  const started = await client.call('start_run', { pack: 'toy-stage', inputs: { cases: { reference: cases } } });
  const run = started.out.run!.run, url = `${hub.url}/run-export/${run}`;
  const first = stageSubmission(run, [ITEM.one, ITEM.two]);
  // Both the submission and the validation record hold the text. Each fits in one record, the export of both does not.
  first.items[0].slots.record[0].text = '文'.repeat(4 * 1024 * 1024);
  const submitted = await hub.hub.runs.submitResult(writer.principal, first, { traceId: '2'.repeat(32), sessionId: 'sess-late-62' });
  assert.equal(submitted.acceptance, 'accepted', JSON.stringify(submitted.errors));
  const get = (token: string, extra: Record<string, string> = {}) => fetch(url, { headers: { authorization: `Bearer ${token}`, ...extra } });
  const whole = await get(writer.token);
  assert.equal(whole.status, 200);
  const original = Buffer.from(await whole.arrayBuffer());
  assert.ok(original.length > MAX_BYTES);
  const hash = createHash('sha256').update(original).digest('hex');
  const ranges: string[] = [];
  const read = await fetchExportBytes(hub.url, writer.token, run, { fetch: async (address, init) => {
    const response = await fetch(address, init);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('etag'), `"${hash}"`);
    if (ranges.length) assert.equal(new Headers(init?.headers).get('if-match'), `"${hash}"`);
    ranges.push(response.headers.get('content-range')!);
    return response;
  } });
  assert.deepEqual(ranges, [`bytes 0-${MAX_BYTES - 1}/${original.length}`, `bytes ${MAX_BYTES}-${original.length - 1}/${original.length}`]);
  assert.ok(original.equals(read));
  const path = join(packRoot, 'large-export.json');
  await writeFile(path, read);
  assert.ok(original.equals(await readExportMember(path, 'result', hash)));
  await assert.rejects(readExportMember(path, 'result'), CallFailure);
  await assert.rejects(readExportMember(path, 'result', '0'.repeat(64)), CallFailure);
  const more = { range: `bytes=${MAX_BYTES}-`, 'if-match': `"${hash}"` };
  const outsider = await hub.createUser('无关用户');
  const refused = await get(outsider.token, more);
  assert.equal(refused.status, 404);
  assert.equal(refused.headers.get('content-range'), null);
  assert.equal(refused.headers.get('etag'), null);
  const different = await client.call('submit_result', stageSubmission(run, [ITEM.one, ITEM.two], '新的重组记录'));
  assert.equal(different.out.acceptance, 'accepted');
  assert.equal((await get(writer.token, more)).status, 412);
  assert.equal((await get(writer.token, { range: more.range })).status, 416);
  const legacy = await fetchExportBytes(hub.url, writer.token, run, { fetch: () => get(writer.token) });
  assert.equal(JSON.parse(new TextDecoder().decode(legacy)).accepted_result_reference, different.out.record);
  for (const header of ['content-range', 'content-digest', 'repr-digest', 'etag']) {
    await assert.rejects(fetchExportBytes(hub.url, writer.token, run, { fetch: async (address, init) => {
      const reply = await fetch(address, init);
      const headers = new Headers(reply.headers);
      headers.delete(header);
      return new Response(reply.body, { status: reply.status, headers });
    } }), CallFailure);
  }
});
