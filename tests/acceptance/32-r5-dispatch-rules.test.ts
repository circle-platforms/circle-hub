// R5 synthetic dispatch rules. Addresses stay in 192.0.2.0/24. No live device, key file, or environment file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptedDispatch, activeDispatchRuns, readRunJobs, runInFlight, runReservations } from '../../hub/dispatch/api.ts';
import { IntegrityError, installTraceSink, newId, sha256Hex, startTrace, type Usage } from '../../hub/records/api.ts';
import { DispatchService, TargetOccupiedError } from '../../hub/dispatch/service.ts';
import { receiptOf } from '../../hub/dispatch/journal.ts';
import { setupJournal } from '../../hub/dispatch/testing/journal.ts';
import { setup } from '../../hub/dispatch/testing/context.ts';

test('polling a run checks all reservations but transfers unrelated large contexts only on cold reads', async t => {
  const c = await setup();
  t.after(() => c.close());
  const { store } = c.kit, { journal } = c.service;
  const first = await c.service.dispatch(c.admin, c.run, c.executor.id);
  const binding = await journal.binding(first.job);
  const padding = 'synthetic-context'.repeat(8192);
  const other = {
    ...binding, job: sha256Hex(newId('job')), context: { padding },
    input: { ...binding.input!, run: newId('run'), plan_run: newId('run') },
  };
  const reserve = () => journal.append(other, 'reservation', 'validate', 'completed', { binding: other });
  const unrelated = await reserve();
  for (let i = 1; i < 8; i++) await reserve();
  const project = store.findManyProjected!.bind(store);
  store.findManyProjected = async (query, projector) => {
    const rows = await project(query, projector);
    for (const row of rows) assert.ok(![c.owner.id, c.admin.id, other.executor, 'synthetic'].some(raw => row.includes(raw)));
    return rows;
  };
  const poll = async (run = c.run) => {
    let usage: Usage = {};
    const remove = installTraceSink({ push(row) { if (row.is_root) usage = row.usage; } });
    try {
      const jobs = await startTrace({ name: 'submit_result', origin: 'mcp' }, () => readRunJobs(c.kit, c.service, c.admin, run));
      return { jobs, characters: usage['db.bytes']!, queries: usage['db.queries']! };
    } finally { remove(); }
  };
  const cold = await poll(), hot = await poll();
  assert.deepEqual(cold.jobs.map(row => row.job), [first.job]);
  assert.deepEqual(hot.jobs, cold.jobs);
  assert.ok(cold.characters - hot.characters >= 8 * padding.length);
  const empty = await poll(newId('run'));
  assert.deepEqual(empty.jobs, []);
  assert.equal(empty.queries, 1);
  assert.ok(empty.characters < padding.length);
  await reserve();
  const incremental = await poll();
  assert.deepEqual(incremental.jobs, hot.jobs);
  assert.ok(incremental.characters >= hot.characters + padding.length && incremental.characters < hot.characters + 2 * padding.length);
  store.findManyProjected = undefined;
  const legacy = await poll();
  assert.deepEqual(legacy.jobs, hot.jobs);
  assert.ok(legacy.characters - hot.characters >= 9 * padding.length);
  t.diagnostic(`Returned string lengths were ${cold.characters} cold, ${hot.characters} hot, ${incremental.characters} after one append and ${legacy.characters} with the legacy read after the append`);

  // A changed unrelated row must fail even when the requested run has no jobs.
  await c.db.transaction(async tx => {
    await c.db.query("SET LOCAL session_replication_role = 'replica'", [], tx);
    await c.db.query("UPDATE records SET body='{}' WHERE digest=$1", [unrelated.digest], tx);
  });
  await assert.rejects(poll(newId('run')), IntegrityError);
  store.findManyProjected = project;
  await assert.rejects(poll(newId('run')), IntegrityError);
});

test('run polling keeps reservation order across retries, late indexing, visibility changes and invalid bindings', async t => {
  const c = await setup({ mode: 'busy' });
  t.after(() => c.close());
  const { store } = c.kit, { journal } = c.service;
  const first = await c.service.dispatch(c.admin, c.run, c.executor.id);
  const original = (await journal.events(first.job)).find(row => row.body.detail.phase === 'reservation')!;
  const binding = await journal.binding(first.job), plan = binding.input!.plan_run;
  const read = (run = c.run, options?: Parameters<typeof readRunJobs>[4]) => readRunJobs(c.kit, c.service, c.admin, run, options);
  const early = { ...binding, job: sha256Hex(newId('job')) }, retry = { ...binding, job: sha256Hex(newId('job')) };
  const pending = await store.put({
    kind: 'action', schema: 'action@1', provenance: 'observed',
    body: { ...original.body, detail: { ...original.body.detail, job: early.job, binding: early } },
    index: [{ key: 'dispatch.job', value: early.job }],
  });
  const before = await runReservations(c.kit);
  await store.withTransaction(async tx => {
    await journal.append(retry, 'reservation', 'validate', 'completed', { binding: retry }, [], undefined, tx);
    assert.deepEqual((await activeDispatchRuns(store, tx)).get(c.run), [retry.job]);
    assert.deepEqual((await read()).map(row => row.job), [first.job]);
  });
  assert.deepEqual((await read()).map(row => row.job), [first.job, retry.job]);
  await store.addIndex!(pending.digest, [{ key: 'dispatch.phase', value: 'reservation' }]);
  const unbound = { ...binding, job: sha256Hex(newId('job')), input: null, run: c.run };
  await journal.append(unbound, 'reservation', 'validate', 'completed', { binding: unbound });
  assert.deepEqual((await read(c.run, { reservations: before })).map(row => row.job), [first.job]);
  const all = await runReservations(c.kit);
  for (const run of [c.run, plan]) assert.deepEqual(await read(run), await read(run, { reservations: all }));
  assert.deepEqual((await runInFlight(c.kit, c.service, c.run))?.jobs, [early.job, retry.job]);
  assert.deepEqual((await acceptedDispatch(c.kit, c.service, c.run, false)).map(row => row.job), [first.job, early.job, retry.job, unbound.job]);

  // Simulate storage loss between discovery and the batch read in this temporary database.
  const project = store.findManyProjected!.bind(store);
  store.findManyProjected = async (query, projector) => {
    const result = await project(query, projector);
    await c.db.transaction(async tx => {
      await c.db.query("SET LOCAL session_replication_role = 'replica'", [], tx);
      await c.db.query('DELETE FROM record_index WHERE digest=$1', [pending.digest], tx);
      await c.db.query('DELETE FROM records WHERE digest=$1', [pending.digest], tx);
    });
    return result;
  };
  await assert.rejects(read(), IntegrityError);
  store.findManyProjected = project;
  assert.deepEqual((await read()).map(row => row.job), [first.job, retry.job]);
  const bad = newId('run');
  await journal.append(retry, 'reservation', 'validate', 'completed', { binding: { ...retry, input: { run: 'invalid', plan_run: bad } } });
  await assert.rejects(read(bad), IntegrityError);
  assert.deepEqual((await read()).map(row => row.job), [first.job, retry.job]);
  await journal.append(retry, 'reservation', 'validate', 'completed', { binding: { ...retry, input: { ...retry.input, item: 'different' } } });
  await assert.rejects(read(), IntegrityError);
  await assert.rejects(read(c.run, { reservations: await runReservations(c.kit) }), IntegrityError);
});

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
  // An unresolved job still owns the target. A fresh probe cannot certify this request.
  await assert.rejects(c.service.conformance(c.admin, c.executor.id), error =>
    error instanceof TargetOccupiedError && error.jobs.includes(initial.job));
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

async function repeated() {
  const options: NonNullable<Parameters<typeof setupJournal>[0]> = {};
  const c = await setupJournal(options);
  c.detail.run.requirements = [{
    key: 'workbook_verified', name: '合成核验', description: '合成', layers: ['dynamic'], done_rule: 'gating',
    accepted_producer: 'fact', repair_rounds: 0, rules: [], run_interpreters: [],
    repetition: { count: 2, aggregation: 'all', basis: 'explicit', declared: { count: true, aggregation: true, k: false } },
  }];
  return { c, options };
}

test('each round checks its own request before submission and binds its own receipt', async t => {
  const { c, options } = await repeated();
  t.after(() => c.close());
  c.service.options.beforeRound = async () => { options.receiptChange = true; };
  const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
  const events = await c.service.journal.events(state.job);
  const intents = events.filter(e => e.body.detail.phase === 'intent');
  assert.equal(intents.length, 2);
  assert.notEqual(intents[0].body.detail.request_id, intents[1].body.detail.request_id);
  for (const intent of intents) {
    assert.equal(intent.body.detail.request_protocol_verified, true);
    const lookup = events.slice(0, events.indexOf(intent)).findLast(e => e.body.detail.phase === 'query.response');
    assert.ok(lookup?.body.inputs.length && lookup.body.inputs.some(ref => intent.body.inputs.includes(ref)));
  }
  assert.equal(state.outcome, 'unknown');
  assert.ok(state.frozen);
  assert.equal(events.filter(e => e.body.detail.phase === 'receipt').length, 1);
  assert.equal(receiptOf(events), undefined, 'the first receipt cannot be used for the second request');
  const recovered = await c.service.resume(c.admin, state.job);
  assert.equal(recovered.outcome, 'effective');
  assert.deepEqual(recovered.rounds?.map(r => r.round), [1, 2]);
  assert.equal(c.calls.filter(name => name === 'send_blob').length, 2);
});

test('a missing journal identity prevents the next round without losing the executed one', async t => {
  const { c, options } = await repeated();
  t.after(() => c.close());
  c.service.options.beforeRound = async () => { options.identityChange = 'missing'; };
  const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(c.calls.filter(name => name === 'send_blob').length, 1);
  const events = await c.service.journal.events(state.job);
  assert.equal(events.filter(e => e.body.detail.phase === 'intent').length, 1);
  assert.equal(state.outcome, 'effective');
  assert.ok(state.result);
  assert.equal(state.rounds?.[1].verdict, 'none');
  assert.equal(state.frozen, false);
});

test('a verified rejection in a later round never makes an executed round eligible for another send', async t => {
  const { c, options } = await repeated();
  t.after(() => c.close());
  c.service.options.beforeRound = async () => { options.rejected = true; };
  const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
  const confirmed = await c.service.resume(c.admin, state.job);
  assert.equal(confirmed.outcome, 'target_rejected');
  assert.equal(confirmed.frozen, false);
  assert.equal(c.submitted.length, 2);
  const intents = async (job: string) => (await c.service.journal.events(job)).filter(e => e.body.detail.phase === 'intent');
  const original = await intents(state.job);
  options.rejected = false;
  const retried = await c.service.dispatch(c.admin, c.run, c.executor.id);
  const attempt = await intents(retried.job);
  assert.deepEqual(attempt.map(e => [e.body.detail.round, e.body.detail.attempt]), [[2, 2]]);
  assert.equal(attempt[0].body.detail.intent_key, original[1].body.detail.intent_key);
  assert.equal(c.submitted.length, 3);
});

test('an admitted round whose window expired before sending does not need a remote receipt', async t => {
  const { c } = await repeated();
  t.after(() => c.close());
  const append = c.service.journal.append.bind(c.service.journal);
  c.service.journal.append = async (...args) => {
    const stored = await append(...args);
    if (stored.body.detail.phase === 'intent' && stored.body.detail.round === 2) {
      c.clock.ms = Date.parse(String(stored.body.detail.not_after));
    }
    return stored;
  };
  const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(c.submitted.length, 1);
  const events = await c.service.journal.events(state.job);
  assert.equal(events.filter(e => e.body.detail.phase === 'intent').length, 2);
  assert.equal(receiptOf(events), undefined);
  assert.equal(state.frozen, false);
  assert.equal(state.outcome, 'effective');
  assert.equal(state.rounds?.[1].verdict, 'none');
  assert.ok(state.result);
});
