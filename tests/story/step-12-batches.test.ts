// One plan run, several workbooks. The same small dispatch limit is published to the scratch Hub and used by the member's tools.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { COMPILE_SKIP, autoids, closeCompileBed, openCompileBed, standardCases, type CompileBed } from './support/compile.ts';

let bed: CompileBed;
const T = { skip: COMPILE_SKIP, timeout: 300_000 };
before(async () => { if (!COMPILE_SKIP) bed = await openCompileBed({ batchSize: 2 }); }, { timeout: 300_000 });
after(closeCompileBed);

test('S09-7 续 开编译给出的批次服从已发布的派发上限', T, async () => {
  const ids = autoids(3);
  const booked = await bed.book();
  try {
    const opened = await bed.openByTool({ cases: standardCases(ids), booking: booked.run });
    assert.equal(opened.code, 0, opened.stderr);
    assert.deepEqual(opened.record?.batches?.map(row => row.cases), [ids.slice(0, 2), ids.slice(2)]);
  } finally {
    await bed.release(booked.run);
  }
});

test('S09-7 续 同一份计划分三批上机，每条只发一次，交付的每份工作簿与实际发出的字节相同', T, async () => {
  const ids = autoids(5);
  const booked = await bed.book();
  const compile = await bed.startCompile({ cases: standardCases(ids), booking: booked.run });
  assert.ok(compile.planRun, JSON.stringify(compile.started.errors));
  const jobs = await bed.verifyBatches(compile);
  const expected = [ids.slice(0, 2), ids.slice(2, 4), ids.slice(4)];
  const sent = bed.gateway.submissions;
  assert.deepEqual(sent.map(batch => batch.ids), expected);
  assert.deepEqual(jobs.map(job => job.items), expected);
  for (const job of jobs) {
    assert.equal(job.plan_run, compile.planRun);
    assert.deepEqual(job.rows?.map(row => [row.item, row.verdict]), job.items.map(id => [id, 'pass']));
  }
  const delivery = await bed.deliver(compile, jobs.map(job => job.verification_run));
  assert.equal(delivery.code, 0, delivery.stderr);
  assert.equal(delivery.summary?.incomplete, false);
  assert.deepEqual(delivery.summary.cases.map(row => [row.autoid, row.status]), ids.map(id => [id, 'accepted']));
  assert.deepEqual(delivery.summary.dispatches, jobs.map((job, index) => ({
    run: job.verification_run, job: job.job, plan_run: compile.planRun, sha256: sent[index].digest, items: job.items,
  })));
  const workbooks = await Promise.all(delivery.files.filter(name => name.endsWith('.xlsx')).map(name => readFile(join(delivery.dir, name))));
  assert.equal(workbooks.length, sent.length);
  for (const batch of sent) assert.ok(workbooks.some(bytes => bytes.equals(batch.payload)), batch.digest);
  assert.deepEqual(await bed.held(), []);
});
