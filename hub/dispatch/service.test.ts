import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './testing/context.ts';

test('normal lifecycle stores intent before the one submission, observes twice, stores result and releases', async t => {
  const c = await setup(); t.after(() => c.close());
  const outcome = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(outcome.outcome, 'effective');
  assert.equal(c.calls.filter(name => name === 'send_blob').length, 1);
  assert.ok(c.calls.indexOf('inspect_slot') < c.calls.indexOf('send_blob'));
  assert.ok(c.calls.indexOf('close_slot') > c.calls.indexOf('read_blob'));
  const events = await c.service.journal.events(outcome.job);
  const intent = events.find(e => e.body.detail.phase === 'intent')!;
  assert.ok(intent.body.detail.intent_key);
  assert.equal(intent.body.detail.initiated_by, c.admin.id);
  assert.equal(intent.body.detail.on_behalf_of, c.owner.id);
  assert.equal(intent.body.detail.effect_class, 'job'); assert.equal(intent.body.detail.retry_safety, 'unsafe');
  assert.match(outcome.result!, /^src:[a-f0-9]{64}$/);
  assert.ok(events.findIndex(e => e.body.detail.phase === 'intent') < events.findIndex(e => e.body.detail.phase === 'receipt'));
  assert.ok(c.sawIntentAtSubmit);
  assert.equal((await import('../records/api.ts')).sha256Hex(c.submitted[0]), c.payload.body.sha256);
  assert.equal(new TextDecoder().decode(c.submitted[0]), 'synthetic verified bytes');
});

test('preflight refuses unmet package requirements, incorrect manifest, wrong lineage and short expiry without submitting', async t => {
  for (const mode of ['wrong-package', 'manifest', 'requirement', 'lineage', 'expiry']) {
    const c = await setup({ mode }); t.after(() => c.close());
    assert.equal((await c.service.dispatch(c.admin,c.run,c.executor.id)).outcome,'not_dispatched');
    assert.equal(c.calls.filter(name => name === 'send_blob').length, 0);
  }
});

test('busy or failed read-only checks never write an intent and release only an acquired lease', async t => {
  for (const mode of ['busy', 'build', 'seats']) {
    const c = await setup({ mode }); t.after(() => c.close());
    const outcome = await c.service.dispatch(c.admin, c.run, c.executor.id);
    assert.equal(outcome.outcome, 'not_dispatched'); assert.equal(outcome.frozen, false);
    assert.equal(c.calls.filter(n => n === 'send_blob').length, 0);
    assert.equal(c.calls.includes('close_slot'), mode !== 'busy');
    assert.ok(!(await c.service.journal.events(outcome.job)).some(e => e.body.detail.phase === 'intent'));
  }
});

test('intent storage failure rolls back the business key and never submits', async t => {
  const c = await setup(); t.after(() => c.close());
  const put = c.kit.store.put.bind(c.kit.store);
  c.kit.store.put = async (input, tx) => {
    if (input.kind === 'action' && (input.body as any)?.detail?.phase === 'intent') throw new Error('synthetic intent storage failure');
    return put(input, tx);
  };
  const outcome = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(outcome.outcome, 'not_dispatched');
  assert.equal(await c.kit.store.getByKey('action', `dispatch.bytes:${c.payload.body.sha256}:${c.detail.run.predecessor}:1`), null);
  assert.equal(c.calls.filter(n => n === 'send_blob').length, 0);
  assert.ok(c.calls.includes('close_slot'));
});

test('plan_run must equal the verification predecessor and cannot be omitted', async t => {
  for (const value of [undefined, 'run_0123456789abcdefghjkmnpqrs']) {
    const c = await setup(); t.after(() => c.close());
    const proof = c.detail.latest!.result.partitions.accepted[0].requirements[0].claims[0].statement.data as any;
    proof.plan_run = value;
    assert.equal((await c.service.dispatch(c.admin,c.run,c.executor.id)).outcome,'not_dispatched');
    assert.equal(c.calls.includes('send_blob'), false);
  }
});

test('wrapped artifact storage proves raw precheck bytes are committed before conditions run', async t => {
  const c = await setup(); t.after(() => c.close());
  let committed = false; const ingest = c.kit.artifacts.ingest.bind(c.kit.artifacts);
  c.kit.artifacts.ingest = async input => {
    const source = await ingest(input);
    if ('read' in input.origin && input.origin.read.object.endsWith(':precheck')) {
      assert.ok(await c.kit.store.get(source.digest)); committed = true;
    }
    return source;
  };
  const conditions = (c.service as any).conditions.bind(c.service);
  (c.service as any).conditions = (...args: unknown[]) => { assert.equal(committed, true); return conditions(...args); };
  assert.equal((await c.service.dispatch(c.admin, c.run, c.executor.id)).outcome, 'effective');
});

test('dispatch uses the latest accepted validation without relabeling an unrelated rejected submission', async t => {
  const c = await setup(); t.after(() => c.close());
  c.detail.submissions.push({ record: 'f'.repeat(64), received_at: c.now().toISOString(), acceptance: 'not_accepted', errors: [], result: null });
  assert.equal((await c.service.dispatch(c.admin, c.run, c.executor.id)).outcome, 'effective');
});

test('proof selects the declared function and ignores catalog and quote facts in the same requirement', async t => {
  const c = await setup(); t.after(() => c.close());
  const row = c.detail.latest!.result.partitions.accepted[0].requirements[0];
  const proof = row.claims[0];
  for (const id of ['catalog@1', 'quote@1']) row.claims.push({ ...structuredClone(proof), warrant: { ...proof.warrant, id }, statement: { verdict: 'pass', text: '合成独立检查事实', data: { other: id } } });
  assert.equal((await c.service.dispatch(c.admin, c.run, c.executor.id)).outcome, 'effective');
  assert.equal(c.calls.filter(name => name === 'send_blob').length, 1);
});


test('a different function cannot substitute for the declared verification function', async t => {
  const c = await setup(); t.after(() => c.close());
  c.detail.latest!.result.partitions.accepted[0].requirements[0].claims[0].warrant.id = 'synthetic.other@1';
  assert.equal((await c.service.dispatch(c.admin,c.run,c.executor.id)).outcome,'not_dispatched');
  assert.equal(c.calls.includes('send_blob'), false);
});

test('verification support expiring during prechecks is rechecked before committing any intent',async t=>{
  let c:Awaited<ReturnType<typeof setup>>;
  c=await setup({alter:(name,value)=>{if(name==='inspect_slot')c.clock.ms+=2000;return value;}});t.after(()=>c.close());
  c.detail.latest!.result.partitions.accepted[0].requirements[0].claims[0].validity.expires_at=new Date(c.clock.ms+1000).toISOString();
  const state=await c.service.dispatch(c.admin,c.run,c.executor.id);
  assert.equal(state.outcome,'not_dispatched');assert.equal(c.calls.filter(n=>n==='send_blob').length,0);
  assert.equal((await c.service.journal.events(state.job)).some(e=>e.body.detail.phase==='intent'),false);
});

test('dispatch runs extra prechecks and device probes even when gateway conditions fail', async t => {
  const c = await setup({
    mode: 'seats',
    lockedBuild: 'synthetic-build',
    extraTools: ['peek_extra'],
    alter: (name, value) => name === 'inspect_bound_seat' && String(value.output).startsWith('version:') ? { output: 'version: wrong-build' } : name === 'peek_extra' ? { ready: false } : value,
  });
  t.after(() => c.close());
  await c.registry.update(c.admin, c.executor.id, {
    ...c.executor.definition,
    allowed_tools: [...c.executor.definition.allowed_tools, 'peek_extra'],
    precheck_reads: [{ tool: 'peek_extra', arguments: {}, conditions: [{ pointer: '/ready', equals: true }] }],
  });
  await c.freezeExecutor();
  const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(state.outcome, 'not_dispatched');
  assert.equal(state.frozen, false);
  assert.deepEqual(state.failed_conditions, [{ pointer: '/seats', operator: 'at_least' }, { pointer: '/ready', operator: 'equals' }]);
  assert.deepEqual(state.condition_readings?.map(one => [one.pointer, one.read === one.expected]), [['/seats', false], ['/ready', false]], 'the administrator is told what each unmet condition read');
  assert.deepEqual(state.condition_readings?.[1], { pointer: '/ready', read: 'false', expected: 'true' });
  assert.doesNotMatch(JSON.stringify(state.member_missing_facts), /false|true/, 'the member is told the pointer and the operator');
  assert.deepEqual(state.failed_checks?.filter(x => x.seat).map(x => [x.seat, x.check]), [['synthetic-0', 'version'], ['synthetic-1', 'version']]);
  assert.ok(c.calls.includes('peek_extra') && c.calls.includes('inspect_bound_seat') && c.calls.includes('close_slot'));
  assert.equal(c.calls.includes('send_blob'), false);
});

test('a lost submit reply reconciles via status and result without resending only when request_id and result_ownership are certified', async t => {
  const unowned = await setup({ mode: 'disconnect-once' });
  t.after(() => unowned.close());
  const { reconciliation: _r0, ...unownedDef } = unowned.executor.definition;
  await unowned.registry.update(unowned.admin, unowned.executor.id, {
    ...unownedDef,
    result: { ...unowned.executor.definition.result, request_id: '/request' },
  });
  await unowned.freezeExecutor();
  const frozen = await unowned.service.dispatch(unowned.admin, unowned.run, unowned.executor.id);
  assert.equal(frozen.outcome, 'unknown');
  assert.equal(frozen.frozen, true);
  assert.equal(unowned.calls.filter(n => n === 'send_blob').length, 1);

  const c = await setup({
    mode: 'disconnect-once',
    alter: (name, value) => name === 'read_blob' ? { ...value, ownership: 'staging_directory' } : value,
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
  const { reconciliation: _reconcile, ...withoutQuery } = c.executor.definition;
  await c.registry.update(c.admin, c.executor.id, {
    ...withoutQuery,
    premises: { result_ownership: { version: '1', evidence: [`src:${certification.body.sha256}`] } },
    result: {
      ...c.executor.definition.result,
      request_id: '/request',
      ownership: { pointer: '/ownership', value: 'staging_directory', reason: '/ownership_reason' },
    },
  });
  await c.freezeExecutor();
  const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(state.outcome, 'effective');
  assert.equal(state.frozen, false);
  assert.equal(c.calls.filter(n => n === 'send_blob').length, 1);
  const events = await c.service.journal.events(state.job);
  assert.ok(events.some(e => e.body.detail.phase === 'reconciled' && e.body.detail.reconciled_by === 'result'));
});

test('dispatch stores model judgment premises once in objects and references them by judgments_sha256 on reservation claims', async t => {
  const c = await setup();
  t.after(() => c.close());
  const submission = c.detail.latest!.result.submission ?? (c.detail.latest!.result.submission = 'a'.repeat(64));
  const req = c.detail.latest!.result.partitions.accepted[0].requirements[0];
  const judgment = {
    item: c.detail.run.items[0].id,
    requirement: req.requirement,
    statement: { verdict: 'pass' as const, text: 'synthetic judgment premise', data: { model: 'synthetic-model', judgment_source: { submission } } },
    qualifier: { epistemic: 'model_judgment' as const, provenance: 'declared' as const, marks: [] },
    grounds: [],
    warrant: { producer: 'model' as const, id: 'synthetic-model' },
    validity: { status: 'valid' as const, bound: [submission], premises: [] },
  };
  req.claims.push(judgment);

  const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(state.outcome, 'effective');
  assert.deepEqual(state.qualifier_marks, ['conditional_on_judgment']);

  const reservations = (await c.service.journal.events(state.job)).filter(e => e.body.detail.phase === 'reservation');
  assert.ok(reservations.length >= 2);
  const digests = new Set<string>();
  for (const res of reservations) {
    const input = (res.body.detail.binding as { input?: { judgments?: unknown; judgments_sha256?: unknown } })?.input;
    assert.equal(input?.judgments, undefined, 'reservation claims omit inline judgments');
    assert.match(String(input?.judgments_sha256), /^[a-f0-9]{64}$/);
    digests.add(String(input!.judgments_sha256));
  }
  assert.equal(digests.size, 1, 'every reservation claim points to the same single stored object');
  const [sha] = [...digests];
  const bytes = await c.kit.objects.get(sha);
  assert.ok(bytes);
  assert.deepEqual(JSON.parse(new TextDecoder().decode(bytes)), [judgment]);

  const hydrated = await c.service.journal.binding(state.job);
  assert.deepEqual(hydrated.input?.judgments, [judgment]);
  assert.equal(hydrated.input?.judgments_sha256, undefined);
});
