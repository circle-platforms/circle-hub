import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IntegrityError, canonicalBytes, sha256Hex, type RecordsKit, type Principal } from '../records/api.ts';
import { Journal, type JobBinding } from './journal.ts';
import { activeDispatchJobsForUser, dispatchedRuns, readRunJobs, runReservations, slimReservationBinding, type ReservationBinding } from './read-runs.ts';
const run='run_00000000000000000000000001',plan='run_00000000000000000000000002';
const admin:Principal={id:'usr_00000000000000000000000001',name:'合成管理员',role:'admin'};
test('run dispatch reads traverse all reservation pages, retain exact bindings and never write',async()=>{
  const records={store:{find:async(query:{cursor:string|null})=>({items:query.cursor?[]:[{body:{detail:{binding:{job:'a'.repeat(64),input:{run,plan_run:plan,item:'verification',items:['case-a'],sha256:'b'.repeat(64)}}}}}],next:query.cursor?null:'second'}),findMany:async()=>Array.from({length:3},()=>({digest:'d'.repeat(64),body:{detail:{}}})),put:()=>{throw new Error('read API attempted a write');}}} as unknown as Pick<RecordsKit,'store'>;
  const seen:string[]=[];
  const dispatch={status:async(_by:Principal,job:string)=>{seen.push(job);return{job,phase:'result',outcome:'effective' as const,frozen:false,events:3,result:`src:${'c'.repeat(64)}`,admin_release:[{condition:'private_condition',label:'管理员说明',satisfied:false,fields:[]}],admin_release_missing:true};}};
  const jobs=await readRunJobs(records,dispatch,admin,plan);
  assert.equal(jobs.length,1);assert.equal(jobs[0].verification_run,run);assert.deepEqual(jobs[0].items,['case-a']);
  assert.equal(jobs[0].status.admin_release,undefined);assert.equal(jobs[0].status.admin_release_missing,undefined);
  assert.equal(jobs[0].sha256,'b'.repeat(64));assert.equal(seen.length,1);
  assert.deepEqual(await readRunJobs(records,dispatch,admin,'run_00000000000000000000000003'),[]);
});

test('read-only management projection takes the named exit from the original journal request',async()=>{
  const due='2026-10-26T00:00:00.000Z',at='2026-10-24T00:00:00.000Z',question='e'.repeat(64);
  const records={store:{find:async()=>({items:[{body:{detail:{binding:{job:'a'.repeat(64),input:{run,plan_run:plan,item:'verification',items:['case-a'],sha256:'b'.repeat(64)}}}}}],next:null}),findMany:async()=>[
    {digest:question,body:{detail:{audience_user:admin.id,deadline:due}}},
    {digest:'d'.repeat(64),body:{ended_at:at,detail:{phase:'dispose',disposition:'mark_failed',acting_by:admin.id,answers:['rec:'+question]}}}
  ],put:()=>{throw new Error('unexpected write');}}} as unknown as Pick<RecordsKit,'store'>;
  const jobs=await readRunJobs(records,{status:async()=>({job:'a'.repeat(64),phase:'disposed',outcome:'unknown',frozen:true,events:2,disposition:'mark_failed'})},admin,run);
  assert.deepEqual(jobs[0].management_exit,{action:'request',request_kind:'disposition',audience:{user:admin.id},due});
  assert.equal(jobs[0].status.decided_by,admin.id);assert.equal(jobs[0].status.decided_at,at);assert.equal(jobs[0].status.frozen,true);
});

test('a run job names the executor its reservation bound, and none when the reservation names no valid one', async () => {
  const executor = 'exe_0000000000000000000000000a';
  const reservation = (job: string, bound: unknown) => ({ body: { detail: { binding: { job, executor: bound, input: { run, plan_run: plan, item: 'verification', items: ['case-a'], sha256: 'b'.repeat(64) } } } } });
  const records = { store: {
    find: async () => ({ items: [reservation('a'.repeat(64), executor), reservation('c'.repeat(64), 'not-an-executor')], next: null }),
    findMany: async (query: { values: string[] }) => [{ digest: 'd'.repeat(64), body: { detail: { job: query.values[0] } } }],
    put: () => { throw new Error('unexpected write'); },
  } } as unknown as Pick<RecordsKit, 'store'>;
  const jobs = await readRunJobs(records, { status: async (_by: Principal, job: string) => ({ job, phase: 'result', outcome: 'effective' as const, frozen: false, events: 1 }) }, admin, run);
  assert.equal(jobs.find((job) => job.job === 'a'.repeat(64))?.executor, executor);
  assert.equal(jobs.find((job) => job.job === 'c'.repeat(64))?.executor, undefined);
});

test('one reading of the reservations gives each run what a reading of its own gives, and a bad record spoils only its run', async () => {
  const job = 'a'.repeat(64), unbound = 'd'.repeat(64), bad = 'run_00000000000000000000000003', none = 'run_00000000000000000000000004';
  const reservation = (binding: unknown) => ({ body: { detail: { binding } } });
  const pages = [
    [reservation({ job, input: { run, plan_run: plan, item: 'verification', items: ['case-a'], sha256: 'b'.repeat(64) } }), reservation({ job: unbound, run }), { body: { detail: {} } }],
    [reservation({ job: 'not-a-digest', input: { run: bad, plan_run: bad } })],
  ];
  let reads = 0;
  const records = { store: {
    find: async (query: { cursor: string | null }) => { reads++; return query.cursor === null ? { items: pages[0], next: 'more' } : { items: pages[1], next: null }; },
    findMany: async (query: { values: string[] }) => [{ digest: 'e'.repeat(64), body: { detail: { job: query.values[0] } } }],
    put: () => { throw new Error('unexpected write'); },
  } } as unknown as Pick<RecordsKit, 'store'>;
  const dispatch = { status: async (_by: Principal, id: string) => ({ job: id, phase: 'result', outcome: 'effective' as const, frozen: false, events: 1 }) };
  const reservations = await runReservations(records);
  assert.equal(reads, 2, 'every page is read');
  reads = 0;
  for (const named of [run, plan]) assert.deepEqual(await readRunJobs(records, dispatch, admin, named, { reservations }), await readRunJobs(records, dispatch, admin, named));
  assert.equal(reads, 4, 'only the readings of their own went to the store');
  reads = 0;
  assert.deepEqual((await readRunJobs(records, dispatch, admin, run, { unbound: true, reservations })).map((row) => row.job), [job, unbound]);
  assert.deepEqual(await readRunJobs(records, dispatch, admin, none, { reservations }), []);
  await assert.rejects(readRunJobs(records, dispatch, admin, bad, { reservations }), /派发预订记录缺少运行绑定/);
  assert.equal(reads, 0, 'the one reading served them all');
});

test('the runs of some jobs come from those jobs alone, never from a scan of every reservation', async () => {
  const job = 'a'.repeat(64), other = 'c'.repeat(64), unbound = 'd'.repeat(64);
  const event = (phase: string, binding?: unknown) => ({ body: { detail: { phase, ...(binding ? { binding } : {}) } } });
  const journal: Record<string, unknown[]> = {
    [job]: [event('dispatch_ordinal'), event('reservation', { job, input: { run, plan_run: plan } }), event('reservation', { job, input: { run, plan_run: plan } }), event('result')],
    [other]: [event('reservation', { job: other, input: { run: 'run_00000000000000000000000003', plan_run: plan } })],
    [unbound]: [event('reservation', { job: unbound, run })],
  };
  const asked: string[] = [];
  const records = { store: {
    find: async () => { throw new Error('unexpected scan of the reservations'); },
    findMany: async (query: { key: string; values: string[] }) => { assert.equal(query.key, 'dispatch.job'); asked.push(...query.values); return query.values.flatMap((value) => journal[value] ?? []); },
  } } as unknown as Pick<RecordsKit, 'store'>;
  const runs = await dispatchedRuns(records, [job, unbound]);
  assert.deepEqual([...runs.entries()].sort(), [[plan, [job]], [run, [job]]].sort(), 'a job binds its verification and plan run, once each; a job with no input binds neither');
  assert.deepEqual(asked, [job, unbound]);
  assert.equal((await dispatchedRuns(records, [])).size, 0);
});

test('a run job carries when its journal recorded the end: the first terminal record, or the first that left the effect unresolved', async () => {
  const reservation = { body: { detail: { binding: { job: 'a'.repeat(64), input: { run, plan_run: plan, item: 'verification', items: ['case-a'], sha256: 'b'.repeat(64) } } } } };
  const event = (ended_at: unknown, detail: Record<string, unknown>) => ({ digest: 'd'.repeat(64), body: { ended_at, detail } });
  const read = async (history: unknown[], events = history.length) => {
    const records = { store: { find: async () => ({ items: [reservation], next: null }), findMany: async () => history, put: () => { throw new Error('unexpected write'); } } } as unknown as Pick<RecordsKit, 'store'>;
    const [job] = await readRunJobs(records, { status: async (_by: Principal, id: string) => ({ job: id, phase: 'complete', outcome: 'effective' as const, frozen: false, events }) }, admin, run);
    return [job.ended, job.ended_at];
  };
  const reserved = event('2026-11-19T01:00:00.000Z', { phase: 'reservation' });
  assert.deepEqual(await read([reserved, event('2026-11-19T02:00:00.000Z', { phase: 'complete', done: true }), event('2026-11-19T03:00:00.000Z', { phase: 'dispose', done: true })]), ['done', '2026-11-19T02:00:00.000Z'], 'cleanup and later records do not move the end');
  assert.deepEqual(await read([reserved, event('2026-11-19T02:30:00.000Z', { phase: 'unknown' })]), ['unknown', '2026-11-19T02:30:00.000Z']);
  assert.deepEqual(await read([reserved, event('2026-11-19T02:30:00.000Z', { phase: 'unknown' }), event('2026-11-19T04:00:00.000Z', { phase: 'complete', done: true })]), ['done', '2026-11-19T04:00:00.000Z'], 'an effect resolved later ended when its terminal record was written');
  assert.deepEqual(await read([reserved]), [null, undefined], 'a running job has no end');
  assert.deepEqual(await read([reserved, event('not a time', { phase: 'complete', done: true })]), ['done', undefined], 'a record without a time gives none');
  assert.deepEqual(await read([reserved, event('2026-11-19T02:00:00.000Z', { phase: 'complete', done: true })], 1), [null, undefined], 'only the records the status counted are read');
});

test('activeDispatchJobsForUser detects unfinished and frozen user/key jobs while ignoring settled and read-only ones', async () => {
  const user = 'usr_00000000000000000000000002', other = 'usr_00000000000000000000000003';
  const unfinished = 'a'.repeat(64), frozen = 'b'.repeat(64), settled = 'c'.repeat(64), readOnly = 'd'.repeat(64), byKey = 'e'.repeat(64);
  const res = (job: string, extra: Record<string, unknown>) => ({ body: { detail: { job, phase: 'reservation', ...(extra.read_only ? { read_only: true } : {}), binding: { job, user: extra.user ?? other, initiated_by: extra.initiated_by ?? other, acting_by: extra.acting_by, resources: extra.resources ?? [] } } } });
  const reservations = [
    res(unfinished, { user }),
    res(frozen, { initiated_by: user }),
    res(settled, { user }),
    res(readOnly, { user, read_only: true }),
    res(byKey, { resources: ['synthetic/env/k'] }),
  ];
  const journals: Record<string, unknown[]> = {
    [unfinished]: [reservations[0]],
    [frozen]: [reservations[1], { body: { detail: { job: frozen, phase: 'unknown', uncertain: true } } }],
    [settled]: [reservations[2], { body: { detail: { job: settled, phase: 'complete', done: true } } }],
    [readOnly]: [reservations[3]],
    [byKey]: [reservations[4]],
  };
  const store = {
    find: async () => ({ items: reservations, next: null }),
    findMany: async (q: { key: string; values: string[] }) =>
      q.key === 'dispatch.resource' ? [] : q.values.flatMap((v) => journals[v] ?? []),
  } as unknown as Parameters<typeof activeDispatchJobsForUser>[0];
  assert.deepEqual(await activeDispatchJobsForUser(store, user, []), [unfinished, frozen].sort());
  assert.deepEqual(await activeDispatchJobsForUser(store, user, ['synthetic/env/k']), [unfinished, frozen, byKey].sort());
});

test('slimReservationBinding keeps job/run/executor/input fields, drops payload extras, and preserves malformed or unbound inputs', () => {
  const executor = 'exe_0000000000000000000000000a';
  const job = 'a'.repeat(64);
  const sha = 'b'.repeat(64);
  const valid = slimReservationBinding({
    job,
    executor,
    context: { oversized: 'payload' },
    input: { run, plan_run: plan, item: 'verification', items: ['case-a'], sha256: sha, judgments: [{ large: 'claim' }] },
  } as ReservationBinding);
  assert.deepEqual(valid, {
    job,
    executor,
    input: { run, plan_run: plan, item: 'verification', items: ['case-a'], sha256: sha },
  });

  const malformed = slimReservationBinding({ job: 'not-a-digest', input: { run, plan_run: plan } });
  assert.deepEqual(malformed, { job: 'not-a-digest', input: { run, plan_run: plan } });

  const unboundOmitted = slimReservationBinding({ job, run });
  assert.deepEqual(unboundOmitted, { job, run });

  const unboundNull = slimReservationBinding({ job, run, input: null });
  assert.deepEqual(unboundNull, { job, run, input: null });
});

test('readRunJobs reuses events handed back by dispatch.status via onEvents without a second journal query', async () => {
  const job = 'a'.repeat(64);
  const history = [{ digest: 'd'.repeat(64), body: { ended_at: '2026-11-19T02:00:00.000Z', detail: { phase: 'complete', done: true } } }];
  let findManyCalls = 0;
  const records = {
    store: {
      find: async () => ({
        items: [{ body: { detail: { binding: { job, input: { run, plan_run: plan, item: 'verification', items: ['case-a'], sha256: 'b'.repeat(64) } } } } }],
        next: null,
      }),
      findMany: async () => {
        findManyCalls += 1;
        return history;
      },
      put: () => { throw new Error('unexpected write'); },
    },
  } as unknown as Pick<RecordsKit, 'store'>;
  const dispatch = {
    status: async (_by: Principal, id: string, options?: { onEvents?: (events: typeof history) => void }) => {
      options?.onEvents?.(history);
      return { job: id, phase: 'complete', outcome: 'effective' as const, frozen: false, events: history.length };
    },
  };
  const jobs = await readRunJobs(records, dispatch as never, admin, run);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].ended, 'done');
  assert.equal(findManyCalls, 0, 'readRunJobs skips a second dispatch.job query when dispatch.status shares its events');
});

test('Journal hydrates judgments_sha256 from records.objects, preserves inline judgments, and rejects missing or corrupt objects', async () => {
  const judgments = [{
    item: 'case-a',
    requirement: 'fidelity',
    statement: { verdict: 'pass', text: 'synthetic' },
    qualifier: { epistemic: 'model_judgment', provenance: 'declared', marks: [] },
    grounds: [],
    warrant: { producer: 'model', id: 'synthetic-model' },
    validity: { status: 'valid', bound: ['sub-1'], premises: [] },
  }];
  const bytes = canonicalBytes(judgments);
  const sha = sha256Hex(bytes);
  const objects = new Map<string, Uint8Array>([[sha, bytes]]);
  const job = 'a'.repeat(64);
  const baseBinding = {
    job,
    initiated_by: admin.id,
    executor: 'exe_0000000000000000000000000a',
    executor_digest: 'c'.repeat(64),
    target_key: 'd'.repeat(64),
    user: admin.id,
    resources: ['synthetic/env/a'],
  };
  const storedInput = {
    run,
    plan_run: plan,
    user: admin.id,
    lineage: run,
    ancestors: [run],
    item: 'case-a',
    items: ['case-a'],
    sha256: 'b'.repeat(64),
    target: 'synthetic-bed',
    manifest_sha256: 'e'.repeat(64),
    generator: 'synthetic@1',
    result: 'rec:' + 'f'.repeat(64),
    judgments_sha256: sha,
  };
  const records = {
    store: {
      findMany: async () => [{ body: { detail: { phase: 'reservation', binding: { ...baseBinding, input: storedInput } } } }],
    },
    objects: {
      get: async (digest: string) => objects.get(digest) ?? null,
    },
  } as unknown as RecordsKit;
  const journal = new Journal(records, () => new Date('2026-12-19T00:00:00.000Z'));

  const hydrated = await journal.binding(job);
  assert.deepEqual(hydrated.input?.judgments, judgments);
  assert.equal(hydrated.input?.judgments_sha256, undefined);

  const inline = await journal.hydrateJudgments({ ...baseBinding, input: { ...storedInput, judgments_sha256: undefined, judgments } } as unknown as JobBinding);
  assert.deepEqual(inline, judgments);

  objects.set(sha, Buffer.from('corrupted', 'utf8'));
  await assert.rejects(journal.binding(job), IntegrityError);

  objects.delete(sha);
  await assert.rejects(journal.binding(job), IntegrityError);
});
