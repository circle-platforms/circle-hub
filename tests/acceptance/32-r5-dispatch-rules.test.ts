// R5 synthetic dispatch rules. Addresses stay in 192.0.2.0/24. No live device, key file, or environment file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DispatchService } from '../../hub/dispatch/service.ts';
import { setupJournal } from '../../hub/dispatch/testing/journal.ts';
import { setup } from '../../hub/dispatch/testing/context.ts';

test('a lost submit receipt stays frozen until an administrator reconciles the original request', async (t) => {
  const c = await setup({ mode: 'disconnect' });
  t.after(() => c.close());
  const frozen = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(frozen.outcome, 'unknown');
  assert.equal(frozen.frozen, true);
  assert.match(frozen.next_action ?? frozen.missing_fact ?? '', /管理员|对账|dispose/);
  assert.equal(c.calls.filter((name) => name === 'send_blob').length, 1);
  const recovered = await c.service.dispose(c.admin, frozen.job, { choice: 'reconcile', remote_id: 'synthetic-remote' });
  assert.equal(recovered.frozen, false);
  assert.equal(recovered.outcome, 'effective');
  assert.equal(c.calls.filter((name) => name === 'send_blob').length, 1);
  await assert.rejects(c.service.dispatch(c.admin, c.run, c.executor.id), /已有派发意图|已派发成功/);
});

test('restarting the dispatch service keeps the stored result and continues a late report', async (t) => {
  let ready = false;
  const c = await setup({
    alter: (name, value) => {
      if (name !== 'read_blob') return value;
      const complete = ready;
      return {
        ...value,
        ownership: 'staging_directory',
        complete,
        rows: [{ id: 'synthetic-case', outcome: complete ? 'good' : 'unreported', log: 'CHECK_ONE_PASS\nSYNTHETIC_END', stale: false }],
      };
    },
  });
  t.after(() => c.close());
  const certification = await c.kit.artifacts.ingest({
    bytes: Buffer.from('synthetic ownership certification'),
    mediaType: 'text/plain',
    origin: { upload: { session: 'synthetic' } },
    author: { user: c.admin.id },
    provenanceType: 'declared',
    visibility: { readers: [c.admin.id], admins: true, packs: [], shareable: false },
  });
  await c.registry.update(c.admin, c.executor.id, {
    ...c.executor.definition,
    premises: { result_ownership: { version: '1', evidence: [`src:${certification.body.sha256}`] } },
    result: {
      ...c.executor.definition.result,
      ownership: { pointer: '/ownership', value: 'staging_directory', reason: '/ownership_reason' },
      request_id: '/request',
      log: '/log',
      log_stale: '/stale',
      closing_marker: 'SYNTHETIC_END',
    },
  });
  await c.freezeExecutor();
  const quiet = { ...c.service.options, sleep: async () => {} };
  const first = new DispatchService(quiet);
  const pending = await first.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(pending.report_pending, true);
  assert.ok(pending.result);
  const stored = Buffer.from((await c.kit.objects.get(pending.result.slice(4)))!);
  const restarted = new DispatchService(quiet);
  ready = true;
  const continued = await restarted.resume(c.admin, pending.job);
  assert.deepEqual(Buffer.from((await c.kit.objects.get(pending.result.slice(4)))!), stored);
  assert.notEqual(continued.result, pending.result);
  const source = await c.kit.artifacts.source(c.admin, continued.result!.slice(4));
  assert.ok(source?.bytes);
  const report = JSON.parse(Buffer.from(source.bytes).toString()) as { rows: Array<{ verdict: string }> };
  assert.equal(report.rows[0]?.verdict, 'pass');
  assert.equal(c.calls.filter((name) => name === 'send_blob').length, 1);
});

test('an uncertified precheck rejection waits for matching request journal evidence and never resubmits', async t => {
  const c = await setupJournal({ rejected: true, deadlinePrecheck: true, uncertified: true });
  t.after(() => c.close());
  const initial = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(initial.outcome, 'unknown');
  assert.ok(initial.frozen);
  const observed = await c.service.resume(c.admin, initial.job);
  assert.equal(observed.outcome, 'unknown');
  assert.ok(observed.frozen);
  const history = await c.service.journal.events(initial.job);
  const receipt = history.find(e => e.body.detail.phase === 'submit.response')!;
  assert.equal(receipt.body.detail.http_status, 200);
  assert.equal(receipt.body.detail.complete, true);
  const proof = { version: '1', evidence: ['src:' + c.proof.body.sha256] };
  await assert.rejects(c.registry.update(c.owner, c.executor.id, { ...c.registered.definition, premises: { request_journal: proof } }));
  await c.registry.update(c.admin, c.executor.id, { ...c.registered.definition, premises: { result_ownership: proof } });
  assert.equal((await c.service.resume(c.admin, initial.job)).outcome, 'unknown');
  await c.registry.update(c.admin, c.executor.id, { ...c.registered.definition, premises: { request_journal: proof } });
  const confirmed = await c.service.resume(c.admin, initial.job);
  assert.equal(confirmed.outcome, 'target_rejected');
  assert.equal(confirmed.rejection_stage, 'precheck');
  assert.equal(confirmed.frozen, false);
  assert.equal(confirmed.request_id, initial.request_id);
  assert.equal(confirmed.requests?.length, 0);
  const resolved = await c.service.journal.events(initial.job);
  assert.deepEqual(resolved.slice(0, history.length).map(e => e.digest), history.map(e => e.digest));
  const certified = resolved.filter(e => e.body.detail.premise === 'request_journal' && e.body.detail.certified === true);
  assert.deepEqual(certified.map(e => e.body.detail.delivery_session), [false, true]);
  assert.ok(certified.every(e => e.body.inputs.includes(proof.evidence[0])));
  assert.equal(c.calls.filter(name => name === 'send_blob').length, 1);
});

test('a certified direct rejection can omit the payload fields but cannot contradict them', async () => {
  for (const refusalFields of [undefined, { digest: 'a'.repeat(64) }, { ids: ['other-case'] }]) {
    const c = await setupJournal({ rejected: true, deadlinePrecheck: true, refusalFields });
    try {
      const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
      assert.equal(state.outcome, refusalFields ? 'unknown' : 'target_rejected');
      assert.equal(state.frozen, !!refusalFields);
      assert.equal(c.calls.filter(name => name === 'send_blob').length, 1);
    } finally { await c.close(); }
  }
});

test('a rejection cannot unfreeze a request after its protocol support is withdrawn during submission', async t => {
  const c = await setupJournal({ rejected: true, onSubmit: async () => {
    const d = c.registered.definition;
    await c.registry.update(c.admin, c.executor.id, { ...d, reconciliation: { ...d.reconciliation, protocol_versions: [] } });
  } });
  t.after(() => c.close());
  const first = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(first.outcome, 'unknown');
  assert.ok(first.frozen);
  const read = await c.service.resume(c.admin, first.job);
  assert.equal(read.outcome, 'unknown');
  assert.ok(read.frozen);
  assert.equal(c.calls.filter(name => name === 'send_blob').length, 1);
});
