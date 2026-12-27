import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { activeDispatchRuns } from './read-runs.ts';
import { eventOf } from './journal.ts';
import { observationLockFree, setup } from './testing/context.ts';
import { setupOwned } from './testing/owned.ts';
import { DispatchService } from './service.ts';
import { resumeOpenJobs } from './resume-open.ts';
import { LeaseService } from '../leases/api.ts';
import { createPool, Database } from '../records/db.ts';

async function worker(c: Awaited<ReturnType<typeof setup>>) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('./testing/worker.ts', import.meta.url))], { stdio: ['pipe', 'pipe', 'pipe', 'ipc'] });
  let output = ''; let errors = ''; child.stdout!.on('data', b => output += b); child.stderr!.on('data', b => errors += b);
  const exited = new Promise<{ code: number | null; signal: string | null; output: string; errors: string }>(resolve => child.once('exit', (code, signal) => resolve({ code, signal, output, errors })));
  const ready = new Promise<void>(resolve => child.once('message', () => resolve()));
  child.stdin!.end(JSON.stringify({ config: { ...c.kit.config, database: c.kit.database }, now: c.now().toISOString(), detail: c.detail, admin: c.admin, executor: c.executor.id }));
  await Promise.race([ready, exited.then(e => { throw new Error(`synthetic worker exited before ready: ${e.code}`); })]);
  return { child, exited };
}

test('two independent processes dispatching identical bytes produce exactly one successful submission', { timeout: 30000 }, async t => {
  const c = await setup(); t.after(() => c.close());
  const a = await worker(c); const b = await worker(c); t.after(() => { a.child.kill('SIGKILL'); b.child.kill('SIGKILL'); });
  a.child.send('go'); b.child.send('go');
  const outcomes = await Promise.all([a.exited, b.exited]);
  assert.equal(outcomes.filter(o => o.code === 0).length, 1, JSON.stringify(outcomes));
  assert.equal(c.calls.filter(n => n === 'send_blob').length, 1);
  assert.ok(c.sawIntentAtSubmit);
});

test('a restart closes only abandoned checks before intent and lets the same input run once', { timeout: 30000 }, async t => {
  let child: ChildProcess | undefined;
  const c = await setup({ alter: (name, reply) => {
    if (name === 'inspect_slot' && child) child.kill('SIGKILL');
    return reply;
  } });
  t.after(() => c.close());
  const w = await worker(c);
  child = w.child;
  t.after(() => w.child.kill('SIGKILL'));
  child.send('go');
  assert.equal((await w.exited).signal, 'SIGKILL');
  child = undefined;
  const [job] = (await activeDispatchRuns(c.kit.store)).get(c.run) ?? [];
  assert.ok(job);
  await observationLockFree(c, job);
  assert.deepEqual(await resumeOpenJobs(c.kit, c.service), [], 'do not close a reservation from this start');
  c.clock.ms += 1000;
  const started = new DispatchService(c.service.options);
  assert.deepEqual(await resumeOpenJobs(c.kit, started), [job]);
  assert.equal((await started.status(c.admin, job)).not_sent, true);
  const retried = await started.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(retried.outcome, 'effective');
  assert.equal(c.calls.filter(call => call === 'send_blob').length, 1);
});

test('a process killed during submission is recovered as unknown and never submits again', { timeout: 30000 }, async t => {
  let child: ChildProcess | undefined;
  const c = await setup({ onSubmit: async () => { child!.kill('SIGKILL'); } }); t.after(() => c.close());
  const w = await worker(c); child = w.child; t.after(() => child?.kill('SIGKILL')); child.send('go');
  const exit = await w.exited; assert.equal(exit.signal, 'SIGKILL');
  const intent = await c.kit.store.getByKey<any>('action', `dispatch.bytes:${c.payload.body.sha256}:${c.detail.run.predecessor}:1`);
  assert.ok(intent);
  await observationLockFree(c, intent.body.detail.job);
  const state = await c.service.resume(c.admin, intent.body.detail.job);
  assert.equal(state.outcome, 'unknown'); assert.equal(state.frozen, true);
  assert.equal(c.calls.filter(n => n === 'send_blob').length, 1);
  await assert.rejects(c.service.dispatch(c.admin, c.run, c.executor.id));
});

test('timeout, disconnect, rejection, inconsistent receipt and unknown states freeze without retry or release', async t => {
  for (const mode of ['timeout', 'disconnect', 'reject', 'receipt-sha', 'receipt-items', 'lost', 'unmapped']) {
    const c = await setup({ mode, timeout: 20 }); t.after(() => c.close());
    const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
    assert.equal(state.outcome, 'unknown', mode); assert.equal(state.frozen, true, mode);
    assert.equal(c.calls.filter(n => n === 'send_blob').length, 1, mode);
    await c.service.resume(c.admin, state.job);
    assert.equal(c.calls.filter(n => n === 'send_blob').length, 1, mode);
    assert.equal(c.calls.includes('close_slot'), false, mode);
    assert.ok((await c.service.journal.events(state.job)).some(e => e.body.detail.request_kind === 'disposition'));
  }
});

test('an accepted job resumes status reads after restart without a new submission', { timeout: 30000 }, async t => {
  let child: ChildProcess | undefined; let killed = false;
  const c = await setup({ alter: (name, value) => {
    if (name === 'inspect_blob') {
      if (!killed) { killed = true; child!.kill('SIGKILL'); return { state: 'working' }; }
      return { state: 'ended' };
    }
    return value;
  } }); t.after(() => c.close());
  const w = await worker(c); child = w.child; t.after(() => child?.kill('SIGKILL')); child.send('go');
  assert.equal((await w.exited).signal, 'SIGKILL');
  const intent = await c.kit.store.getByKey<any>('action', `dispatch.bytes:${c.payload.body.sha256}:${c.detail.run.predecessor}:1`);
  const job = intent!.body.detail.job;
  // The killed worker held the job's observation lock on its own database session; PostgreSQL frees it only once it
  // notices that connection is gone. Until then resume rightly reports the job as being observed elsewhere, so wait
  // for the lock to be free rather than for an amount of time.
  await observationLockFree(c, job);
  const state = await c.service.resume(c.admin, job);
  assert.equal(state.outcome, 'effective'); assert.equal(state.frozen, false);
  assert.equal(c.calls.filter(n => n === 'send_blob').length, 1);
});

test('a Hub that is stopped while its devices are at work reads the job on after its start, and the result counts', { timeout: 30000 }, async t => {
  let state = 'working'; let reads = 0;
  const c = await setupOwned({ state: () => { reads++; return state; } }); t.after(() => c.close());
  const until = async (met: () => boolean | Promise<boolean>) => { while (!await met()) await new Promise(resolve => setTimeout(resolve, 10)); };
  assert.deepEqual(await resumeOpenJobs(c.kit, c.service), [], 'nothing is at work yet');
  // The assembly closes the pool of the leases with the service.
  const pool = new Database(createPool(c.kit.database, 4));
  Object.assign(c.service.options, { leases: new LeaseService(pool, { now: async () => c.now() }), close: () => pool.end() });
  const dispatched = c.service.dispatch(c.admin, c.run, c.executor.id);
  await until(() => reads > 0);
  await c.service.close();
  const { job } = await dispatched;
  const phases = async () => (await c.service.journal.events(job)).map(event => event.body.detail);
  assert.deepEqual((await phases()).filter(detail => detail.phase === 'read_pending' || detail.lease_interrupted === true), [], 'a stop says nothing of the job or its lease');

  const db = new Database(createPool(c.kit.database, 4)); t.after(() => db.end());
  const started = new DispatchService({ ...c.service.options, close: undefined, leases: new LeaseService(db, { now: async () => c.now() }) });
  await observationLockFree(c, job);
  assert.deepEqual(await resumeOpenJobs(c.kit, started), [job]);
  reads = 0; await until(() => reads > 0);
  assert.equal((await started.status(c.admin, job)).outcome, 'issued', 'the start does not wait for the end of a job');
  state = 'ended';
  await until(async () => (await started.status(c.admin, job)).outcome === 'effective');
  assert.equal(c.calls.filter(name => name === 'send_blob').length, 1);
  const result = (await phases()).findLast(detail => detail.phase === 'result')!;
  assert.equal(result.unresolved, 0, 'the lease was held all the time, so every case has its verdict');
  assert.deepEqual(await resumeOpenJobs(c.kit, started), [], 'a job that has ended is not read again');
});

test('transient status and result read failures retry only reads and do not turn an accepted submission into unknown', async t => {
  for (const mode of ['transient-status', 'transient-result']) {
    const c = await setup({ mode }); t.after(() => c.close());
    const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
    assert.equal(state.outcome, 'effective', mode); assert.equal(state.frozen, false, mode);
    assert.equal(c.calls.filter(n => n === 'send_blob').length, 1);
  }
});

test('a committed intent with a lost acknowledgement is locally proven not dispatched', async t => {
  const c = await setup(); t.after(() => c.close());
  const transaction = c.kit.store.withTransaction.bind(c.kit.store); let injected = false;
  c.kit.store.withTransaction = async (fn, outer) => {
    const value = await transaction(fn, outer);
    if (!injected && await c.kit.store.getByKey('action', `dispatch.bytes:${c.payload.body.sha256}:${c.detail.run.predecessor}:1`)) { injected = true; throw new Error('synthetic commit acknowledgement loss'); }
    return value;
  };
  const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(state.outcome, 'not_dispatched'); assert.equal(state.frozen, false);
  assert.equal(c.calls.filter(n => n === 'send_blob').length, 0);
});

test('a process killed after journal admission resumes by request identity without a second submission', {timeout:30000},async t=>{
  const {setupJournal}=await import('./testing/journal.ts');let child:ChildProcess|undefined;
  const c=await setupJournal({lost:true,onSubmit:async()=>{child!.kill('SIGKILL');}});t.after(()=>c.close());
  const w=await worker(c);child=w.child;t.after(()=>child?.kill('SIGKILL'));child.send('go');
  assert.equal((await w.exited).signal,'SIGKILL');
  const intent=await c.kit.store.getByKey<any>('action',`dispatch.bytes:${c.payload.body.sha256}:${c.detail.run.predecessor}:1`);assert.ok(intent);
  await observationLockFree(c,intent.body.detail.job);
  const state=await c.service.resume(c.admin,intent.body.detail.job);
  assert.equal(state.outcome,'effective');assert.equal(state.frozen,false);
  assert.equal(c.calls.filter(n=>n==='send_blob').length,1);assert.ok(c.calls.includes('lookup_blob'));
});

test('a compatible observation policy repair lets an administrator reconcile the original job without retransmission',async t=>{
  const c=await setup({mode:'unmapped'});t.after(()=>c.close());
  const original=await c.service.dispatch(c.admin,c.run,c.executor.id);assert.equal(original.frozen,true);
  await c.registry.update(c.admin,c.executor.id,{...c.executor.definition,status:{...c.executor.definition.status,map:{...c.executor.definition.status.map,unmapped:{action_result:'completed',effect_outcome:'effective'}}}});
  const result=await c.service.dispose(c.admin,original.job,{choice:'reconcile',remote_id:'synthetic-remote'});
  assert.equal(result.outcome,'effective');assert.equal(result.frozen,false);assert.equal(c.calls.filter(n=>n==='send_blob').length,1);
});

test('R15 terminal hangup during the one submission does not cancel it',{timeout:30000},async t=>{
  let child:ChildProcess|undefined;
  const c=await setup({onSubmit:async()=>{child!.kill('SIGHUP');await new Promise(resolve=>setTimeout(resolve,30));}});t.after(()=>c.close());
  const w=await worker(c);child=w.child;t.after(()=>child?.kill('SIGKILL'));child.send('go');
  const exit=await w.exited;assert.equal(exit.code,0);assert.equal(exit.signal,null);assert.equal(c.calls.filter(n=>n==='send_blob').length,1);
});

/** What the journal of a job says of the lease under which its run stood, on the result that was kept. */
const integrityOf = async (c: Awaited<ReturnType<typeof setup>>, job: string) => {
  const kept = eventOf(await c.service.journal.events(job), 'result')?.body.detail.execution_integrity as { continuity: boolean; lease_interrupted: boolean } | undefined;
  return kept && { continuity: kept.continuity, lease_interrupted: kept.lease_interrupted };
};

test('the first read of a result waits as long as its call declares, however short the time is in which an unfinished report is asked for again', async t => {
  const c = await setup({ delay: { read_blob: 300 }, reportWindowMs: 40 }); t.after(() => c.close());
  const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(state.outcome, 'effective'); assert.equal(state.frozen, false);
  assert.deepEqual(await integrityOf(c, state.job), { continuity: true, lease_interrupted: false });
  assert.equal(c.calls.filter(n => n === 'read_blob').length, 1);
});

test('a result that nobody could read after the run had ended is read later, when it is resumed or when the frozen job is reconciled, and the lease of the run counts as held', async t => {
  for (const frozen of [false, true]) {
    const delay = { read_blob: 1200 }, c = await setup({ delay, callTimeouts: { result: 300 } }); t.after(() => c.close());
    let state = await c.service.dispatch(c.admin, c.run, c.executor.id);
    for (let more = 0; more < (frozen ? 2 : 1); more++) state = await c.service.resume(c.admin, state.job);
    assert.equal(state.frozen, frozen); assert.equal(await integrityOf(c, state.job), undefined);
    assert.ok((await c.service.journal.events(state.job)).some(e => e.body.detail.lease_interrupted === true));
    delay.read_blob = 0;
    state = frozen ? await c.service.dispose(c.admin, state.job, { choice: 'reconcile', remote_id: 'synthetic-remote' }) : await c.service.resume(c.admin, state.job);
    assert.equal(state.outcome, 'effective'); assert.equal(state.frozen, false);
    assert.deepEqual(await integrityOf(c, state.job), { continuity: true, lease_interrupted: false });
    assert.equal(c.calls.filter(n => n === 'send_blob').length, 1);
  }
});

test('a lease that the target refuses to extend while the result is read for the first time counts as broken, as it may have been lost before the end', async t => {
  let ended = false;
  const c = await setup({ delay: { read_blob: 2500 }, ttl: 1800, alter: (name, value) => {
    if (name === 'inspect_blob' && value.state === 'ended') ended = true;
    return name === 'touch_slot' && ended ? { ...value, ok: false } : value;
  } }); t.after(() => c.close());
  const state = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(state.outcome, 'effective');
  const events = await c.service.journal.events(state.job), at = (test: (detail: Record<string, unknown>) => boolean) => events.findIndex(e => test(e.body.detail));
  assert.ok(at(d => d.phase === 'terminal') < at(d => d.lease_interrupted === true), 'the refusal came in after the end');
  assert.deepEqual(await integrityOf(c, state.job), { continuity: false, lease_interrupted: true });
});

test('a lease that broke while the run was still on the devices is not made good by a result that is read later', async t => {
  const delay = { inspect_blob: 1200 }, c = await setup({ delay, callTimeouts: { status: 300 } }); t.after(() => c.close());
  let state = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(state.frozen, false); assert.equal(await integrityOf(c, state.job), undefined);
  delay.inspect_blob = 0;
  state = await c.service.resume(c.admin, state.job);
  assert.equal(state.outcome, 'effective');
  assert.deepEqual(await integrityOf(c, state.job), { continuity: false, lease_interrupted: true });
});

test('a decision on a frozen job and a read of it do not run side by side: whoever comes second is told so or gets the state, and writes nothing', { timeout: 60_000 }, async t => {
  type Gate = { entered: PromiseWithResolvers<void>; open: PromiseWithResolvers<void> };
  let gate: Gate | undefined;
  const c = await setupOwned({ mode: 'disconnect', word: 'other', before: async name => { const held = gate; if (name !== 'read_blob' || held === undefined) return; gate = undefined; held.entered.resolve(); await held.open.promise; } });
  t.after(() => c.close());
  const holdNextRead = (): Gate => (gate = { entered: Promise.withResolvers<void>(), open: Promise.withResolvers<void>() });
  // The target does not say that the result is its own, so the job stays unknown and waits for a decision.
  const { job, frozen } = await c.service.dispatch(c.admin, c.run, c.executor.id);
  assert.equal(frozen, true);
  const written = async () => (await c.service.journal.events(job)).length;

  // A read is on its way, as that of the maintenance pass was on 2026-12-25, and the administrator decides.
  const first = holdNextRead(), reading = c.service.resume(c.admin, job);
  await first.entered.promise;
  const before = await written();
  for (const decision of [{ choice: 'reconcile', remote_id: 'synthetic-remote' }, { choice: 'keep_unknown' }, { choice: 'mark_failed', reason: '合成原因', acceptPossibleDuplicateEffects: true }] as const) {
    await assert.rejects(c.service.dispose(c.admin, job, decision), /正在读取中/, decision.choice);
  }
  assert.equal(await written(), before);
  first.open.resolve();
  assert.equal((await reading).frozen, true);

  // The administrator decides, and the maintenance pass comes to the job meanwhile.
  const second = holdNextRead(), deciding = c.service.dispose(c.admin, job, { choice: 'reconcile', remote_id: 'synthetic-remote' });
  await second.entered.promise;
  const during = await written();
  await c.service.resume(c.admin, job);
  assert.equal(await written(), during);
  c.setWord('staging_directory');
  second.open.resolve();
  const decided = await deciding;
  assert.deepEqual([decided.outcome, decided.frozen], ['effective', false]);
  assert.equal((await c.service.status(c.admin, job)).frozen, false);
  assert.equal(c.calls.filter(name => name === 'send_blob').length, 1);
});
