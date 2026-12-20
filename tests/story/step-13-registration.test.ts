// M3 (2026-12-20): a member still held a booking of the former inventory revision after the administrator moved the
// executor. This story also has an older address-only holding, the next hand-made step observed in that rehearsal.
// The administrator publishes the named inventory and updates the executor through the same CLI commands; the member
// invokes the real compile opener, and a fresh booking reaches the story's loopback device executor.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BED, COMPILE_SKIP, MANIFEST_DOC, autoids, standardCases } from './support/compile.ts';
import { bed } from './support/flow-bed.ts';
import { compileLikeCircle } from './support/environment-compile.ts';

test('S13-8 清单更新后旧预订不能开始编译，重新预订后正常测试执行', { skip: COMPILE_SKIP, timeout: 600_000 }, async () => {
  const client = await bed.connect(bed.member), admin = await bed.connect(bed.admin);
  const booked = await bed.book();
  assert.equal(booked.answer.isError, false, booked.answer.text);
  const stray = await client.call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:bed-topology' } }, predecessor: booked.run, parameters: { action: 'acquire', bed: BED, addresses: { segment: '192.0.2.64/26', count: 1 } } });
  assert.equal(stray.isError, false, stray.text);
  const addressRun = stray.out.run!.run;
  const held = async () => (await bed.held()).some(row => row.run === addressRun && row.key.includes('/ip/'));
  assert.ok(await held());

  const definition = await bed.world.cli(bed.admin, ['executor', 'show', bed.executor, '--json']);
  assert.equal(definition.code, 0, definition.text);
  const old = JSON.parse(definition.out.join('\n'));
  // Reserve an unused address, leaving device identities and interfaces intact.
  const revised = { ...MANIFEST_DOC, beds: MANIFEST_DOC.beds.map(one => ({ ...one, reserved: ['192.0.2.120-192.0.2.120'] })) };
  const uploaded = await admin.upload(Buffer.from(JSON.stringify(revised)), 'synthetic-topology.json');
  const published = await bed.world.cli(bed.admin, ['doc', 'put', 'bed-topology', '--reference', uploaded]);
  assert.equal(published.code, 0, published.text);
  const updated = await admin.upload(Buffer.from(JSON.stringify({ ...old, manifest_sha256: uploaded.slice(4) })), 'synthetic-executor.json');
  const applied = await bed.world.cli(bed.admin, ['executor', 'update', bed.executor, '--reference', updated]);
  assert.equal(applied.code, 0, applied.text);

  const answer = await client.call('list_task_packs', { booking: { run: booked.run, workflow: 'case-compile' } });
  assert.equal(answer.isError, true);
  assert.deepEqual([answer.out.errors[0]?.code, answer.out.errors[0]?.path], ['SOURCE_READ_FAILED', '/booking/run']);
  const cases = standardCases(autoids(2)), before = bed.gateway.submissions.length;
  const refused = await compileLikeCircle(bed, bed.member, cases, { booking: booked.run });
  assert.deepEqual([refused.started.code, refused.started.record, bed.gateway.submissions.length], [65, null, before], refused.started.said);
  assert.ok(await held());

  assert.equal((await bed.release(booked.run)).isError, false);
  assert.ok(await held(), 'the address belongs to the other run');
  const latest = await bed.book();
  assert.equal(latest.answer.isError, false, latest.answer.text);
  const resumed = await compileLikeCircle(bed, bed.member, cases);
  assert.deepEqual([resumed.started.code, resumed.started.asked, resumed.started.record?.booking], [0, false, latest.run], resumed.started.said);
  assert.equal(resumed.job?.outcome, 'effective', JSON.stringify(resumed.stoppedAt));
  assert.ok(resumed.job?.rows?.length === 2 && resumed.job.rows.every(row => row.verdict === 'pass'));
  assert.ok(await held());
  await bed.forceRelease('synthetic story cleanup');
});
