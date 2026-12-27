// What a device read and a dispatch ask of the journal of a test environment. Each of these questions once read every event of
// the environment. The answers have to stay those of that reading, which the references below still make, and a long history
// must cost no more reading than a short one.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { IntegrityError, sha256Hex, type ActionBody, type RecordStore, type Transaction } from '../records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { openTestRecords, type TestRecordsKit } from '../testing/records.ts';
import { isDone, isFrozen, type Event, type JobBinding, type Journal } from './journal.ts';
import { activeReservationCandidates } from './read-runs.ts';
import { DispatchService } from './service.ts';

let postgres: TemporaryPostgres;
let kit: TestRecordsKit;
/** `latest` is the furthest it has been: a history begins after it and never sees the clock of another one set back. */
const clock = { ms: Date.parse('2026-12-23T00:00:00.000Z'), latest: 0 };
const now = () => new Date(clock.ms);
const pass = (ms: number) => { clock.ms += ms; clock.latest = Math.max(clock.latest, clock.ms); };
const begin = () => { clock.ms = Math.max(clock.ms, clock.latest) + 60_000; };
// Its own cluster: a transaction that another test file has open keeps the journal from being followed.
before(async () => { postgres = await startPostgres({ private: true, autovacuum: false }); kit = await openTestRecords({ postgres, now }); });
after(async () => { await kit?.close(); await postgres?.stop(); });

type Asked = Pick<DispatchService, 'activeLeaseJobs' | 'journal'> & {
  latestDispatchedOwner(binding: JobBinding): Promise<string | null>;
  latestExecutorHold(executor: string): Promise<{ job: string; bed: string; state: string } | null>;
};
/**
 * The service on a view of the store that notes the event of every body it hands out, that lacks some of the methods, or
 * that answers one of them in another way.
 */
function asked(without: readonly string[] = [], instead: Partial<RecordStore> = {}): { service: Asked; store: RecordStore; read: Event[] } {
  const read: Event[] = [];
  const store = new Proxy(kit.store, { get(target, key) {
    if (without.includes(String(key))) return undefined;
    if (key in instead) return Reflect.get(instead, key);
    const method = Reflect.get(target, key, target) as unknown;
    if (typeof method !== 'function') return method;
    if (!['find', 'findBatch', 'findMany', 'findFirstMany', 'get', 'getByKey', 'getMany'].includes(String(key))) return method.bind(target);
    return async (...args: unknown[]) => {
      const answer = await method.apply(target, args);
      read.push(...(answer instanceof Map ? answer.values() : Array.isArray(answer) ? answer : answer?.items ?? (answer ? [answer] : [])) as Event[]);
      return answer;
    };
  } });
  const service = new DispatchService({ records: { ...kit, store }, leases: {} as never, runs: {} as never, workflows: {} as never, now });
  return { service: service as unknown as Asked, store, read };
}
/** What the journal holds is read once here, and followed from here on. */
const follow = async (store: RecordStore) => assert.ok(await activeReservationCandidates(store, { openTries: 200, openWaitMs: 20 }));

const jobOf = (event: Event) => String(event.body.detail.job);
const answerOf = (work: Promise<unknown>) => work.then((value) => ({ value }), (error: Error) => ({ error: error.message }));
const byTime = (left: Event, right: Event) => Date.parse(left.created_at) - Date.parse(right.created_at);

/** The unfinished jobs on the keys, from every event under them; `since` names the jobs that wrote after the journal was followed. */
async function leaseJobs(journal: Journal, keys: readonly string[], since?: ReadonlySet<string>) {
  const jobs = [...new Set((await journal.targets(keys)).map(jobOf))].sort(), histories = await journal.histories(jobs);
  const rows: Array<{ key: string; job: string }> = [];
  for (const job of jobs) {
    const history = histories.get(job)!;
    const reservation = history.find((event) => event.body.detail.phase === 'reservation');
    const binding = reservation?.body.detail.binding as JobBinding | undefined;
    if (!binding) {
      if (since === undefined || since.has(job) && history.some((event) => event.body.detail.phase !== 'boundary_refused')) throw new Error('作业缺少资源登记，请管理员恢复作业登记后核验');
      continue;
    }
    if (reservation!.body.detail.read_only === true || isDone(history) && !isFrozen(history)) continue;
    for (const key of binding.resources) if (keys.includes(key)) rows.push({ key, job });
  }
  return rows.sort((a, b) => a.key.localeCompare(b.key) || a.job.localeCompare(b.job));
}
/** The user of the newest intent under the executor or a resource, from every event under them. */
async function dispatchedOwner(journal: Journal, binding: JobBinding) {
  const under = [...await journal.records.store.findMany<ActionBody>({ kind: 'action', key: 'dispatch.executor', values: [binding.executor] }), ...await journal.targets(binding.resources)];
  const intents = [...new Map(under.map((event) => [event.digest, event])).values()].filter((event) => event.body.detail.phase === 'intent' && jobOf(event) !== binding.job);
  const latest = intents.sort((a, b) => byTime(a, b)
    || (a.body.detail.sequence_scope === b.body.detail.sequence_scope ? Number(a.body.detail.dispatch_sequence ?? 0) - Number(b.body.detail.dispatch_sequence ?? 0) : 0)).at(-1);
  if (!latest) return null;
  if (typeof latest.body.detail.on_behalf_of === 'string') return latest.body.detail.on_behalf_of;
  return journal.binding(jobOf(latest)).then(({ user }) => user, () => null);
}
/** The newest bed hold of the executor, from every event under it. */
async function executorHold(journal: Journal, executor: string) {
  const under = await journal.records.store.findMany<ActionBody>({ kind: 'action', key: 'dispatch.executor', values: [executor] });
  const last = under.filter(({ body: { detail } }) => detail.phase === 'bed_hold' && [detail.bed, detail.job, detail.state].every((value) => typeof value === 'string')).sort(byTime).at(-1);
  return last ? { job: last.body.detail.job, bed: last.body.detail.bed, state: last.body.detail.state } : null;
}

/** A small seeded generator, so that a history that fails can be written again from its seed. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const bindingOf = (job: string, executor: string, resources: readonly string[], user = 'usr_synthetic'): JobBinding => ({
  job: sha256Hex(job), initiated_by: user, executor, executor_digest: 'c'.repeat(64), target_key: 'd'.repeat(64), input: null, user, resources: [...resources],
});
type Step = [phase: string, detail?: Record<string, unknown>];
const RESERVED: Step = ['reservation'], INTENT: Step = ['intent', { on_behalf_of: 'usr_synthetic' }], DONE: Step = ['complete', { done: true }];
const READ_ONLY: Step = ['reservation', { read_only: true }], REFUSED: Step = ['boundary_refused', { done: true }];
const DEVICE_READ = 'device read', LOST = 'its reservation is lost';
/** The events of each kind of job. What else a reservation and an intent carry is filled in when they are written. */
const JOBS: ReadonlyArray<{ kind: string; weight: number; steps: Step[] }> = [
  { kind: 'finished', weight: 8, steps: [RESERVED, RESERVED, INTENT, ['receipt'], DONE] },
  { kind: DEVICE_READ, weight: 6, steps: [['credential_used'], ['acquire.response'], ['device_read']] },
  { kind: 'running', weight: 2, steps: [RESERVED, INTENT, ['receipt']] },
  { kind: 'frozen', weight: 2, steps: [RESERVED, INTENT, DONE, ['unknown', { uncertain: true }]] },
  { kind: 'precheck', weight: 1, steps: [READ_ONLY, ['precheck.1']] },
  { kind: 'refused', weight: 2, steps: [READ_ONLY, REFUSED] },
  { kind: 'refused, and no reservation was written', weight: 2, steps: [REFUSED, REFUSED] },
  { kind: LOST, weight: 2, steps: [['gate'], ['intent'], ['receipt'], DONE] },
  { kind: 'held', weight: 2, steps: [RESERVED, ['bed_hold', { bed: 'bed-a', state: 'open' }], ['bed_hold', { state: 'open' }], ['bed_hold', { bed: 'bed-a', state: 'clear' }]] },
];

test('the answers are those of a reading of every event, whatever the journal holds and whenever it was first followed', { timeout: 600_000 }, async () => {
  const met = { lost: 0, busy: 0, idle: 0, owner: 0, nobody: 0, hold: 0, unheld: 0, ordinal: 0 };
  for (let seed = 1; seed <= 32; seed++) {
    const next = random(seed), pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!, at = `seed ${seed}`;
    // A clock that only moves on, or one that also stands still and is set back, now and then by up to an hour.
    const steady = seed % 3 !== 0;
    begin();
    const { service, store, read } = asked(), bare = asked(['appendHorizon', 'appended', 'findDigests', 'findDigestsBatch', 'getMany']).service;
    const whole = asked().service.journal;
    const keys = Array.from({ length: 5 }, (_, n) => `synthetic/history-${seed}/device-${n}`);
    const executors = ['a', 'b', 'c'].map((name) => ({ id: `synthetic-${seed}-${name}`, resources: keys.filter(() => next() < 0.5) }));
    const kinds = JOBS.flatMap((job) => Array<typeof job>(job.weight).fill(job));
    const open: Array<{ kind: string; binding: JobBinding; steps: Step[] }> = [], bindings: JobBinding[] = [];
    const since = new Set<string>(), wrote = new Set<string>();
    const write = async () => {
      if (!open.length || next() < 0.35) {
        const { kind, steps } = pick(kinds), executor = pick(executors);
        const binding = bindingOf(`${seed}-${bindings.length}`, executor.id, kind === DEVICE_READ ? [] : executor.resources, pick(['usr_a', 'usr_b', 'usr_c']));
        bindings.push(binding); open.push({ kind, binding, steps: [...steps] });
      }
      const job = pick(open), [phase, detail = {}] = job.steps.shift()!;
      if (!job.steps.length) open.splice(open.indexOf(job), 1);
      // One binding writes every event of a job. Where the reservation is lost nothing shows that: there a later event has fewer resources.
      const binding = job.kind === LOST && phase !== 'gate' ? { ...job.binding, resources: job.binding.resources.filter(() => next() < 0.3) } : job.binding;
      const filled: Record<string, unknown> = { ...detail, ...(phase === 'reservation' ? { binding } : {}) };
      if (phase === 'intent' && next() < 0.8) {
        const rows = await kit.store.findMany<ActionBody>({ kind: 'action', key: 'dispatch.sequence.executor', values: [binding.executor] });
        filled.sequence_scope = binding.executor;
        filled.dispatch_sequence = await service.journal.nextDispatchSequence(binding);
        assert.equal(filled.dispatch_sequence, Math.max(0, ...rows.map((row) => Number(row.body.detail.dispatch_sequence))) + 1, `${at}: the next ordinal`);
        met.ordinal += 1;
      }
      if (filled.on_behalf_of !== undefined) { if (next() < 0.2) delete filled.on_behalf_of; else filled.on_behalf_of = binding.user; }
      pass(steady || next() < 0.7 ? 1 + Math.floor(next() * 4000) : next() < 0.4 ? 0 : -Math.floor(next() * (next() < 0.8 ? 4000 : 3_600_000)));
      await service.journal.append(binding, phase, 'validate', 'completed', filled);
      since.add(binding.job); wrote.add(binding.job);
    };
    const check = async (last: boolean) => {
      for (const asking of [keys, [pick(keys)], keys.filter(() => next() < 0.4)]) {
        const expected = await answerOf(leaseJobs(whole, asking, since));
        read.length = 0;
        assert.deepEqual(await answerOf(service.activeLeaseJobs(asking)), expected, `${at}: the unfinished jobs on ${asking.join(', ')}`);
        const busy = 'value' in expected ? (expected.value as Array<{ job: string }>).map(({ job }) => job) : null;
        met[busy === null ? 'lost' : busy.length ? 'busy' : 'idle'] += 1;
        // A job is read after it wrote, and while it is what the answer is about. No other one is.
        if (busy !== null) assert.deepEqual([...new Set(read.map(jobOf))].filter((job) => !wrote.has(job) && !busy.includes(job)), [], `${at}: a job that wrote nothing since is not read again`);
        wrote.clear();
        if (last) assert.deepEqual(await answerOf(bare.activeLeaseJobs(asking)), await answerOf(leaseJobs(whole, asking)), `${at}: the same where the journal cannot be followed`);
      }
      for (const { id, resources } of executors) {
        const job = bindingOf(`${seed}-next`, id, resources);
        for (const binding of [job, { ...pick(bindings), executor: id }]) {
          const expected = await dispatchedOwner(whole, binding);
          read.length = 0;
          assert.equal(await service.latestDispatchedOwner(binding), expected, `${at}: the user of the last dispatch`);
          met[expected === null ? 'nobody' : 'owner'] += 1;
          const others = new Set(read.filter((event) => event.body.detail.phase !== 'intent').map(jobOf));
          if (steady && binding === job) assert.ok(others.size <= 1, `${at}: intents are read, and at most the history of the job that wrote the last one`);
          if (last) assert.equal(await bare.latestDispatchedOwner(binding), expected, `${at}: the same without the pages of the index`);
        }
        const expected = await executorHold(whole, id);
        assert.deepEqual(await service.latestExecutorHold(id), expected, `${at}: the last bed hold`);
        met[expected === null ? 'unheld' : 'hold'] += 1;
        if (last) assert.deepEqual(await bare.latestExecutorHold(id), expected, `${at}: the same without the pages of the index`);
      }
    };
    for (let n = 8 * Math.floor(next() * 3); n > 0; n--) await write();
    await follow(store);
    since.clear(); wrote.clear();
    for (const last of [false, false, true]) {
      for (let n = 0; n < 9; n++) await write();
      await check(last);
    }
  }
  for (const [what, times] of Object.entries(met)) assert.ok(times >= 10, `the histories have ${what} ${times} times`);
});

test('a call reads as much of 400 finished jobs as of 10', { timeout: 600_000 }, async () => {
  const reads = async (finished: number) => {
    begin();
    const { service, store, read } = asked();
    const executor = `synthetic-${finished}-jobs`, resources = Array.from({ length: 4 }, (_, n) => `synthetic/${finished}-jobs/device-${n}`);
    const step = async (binding: JobBinding, phase: string, detail: Record<string, unknown> = {}, ms = 50, tx?: Transaction) => {
      pass(ms);
      await service.journal.append(binding, phase, 'validate', 'completed', detail, [], undefined, tx);
    };
    const readDevice = async (name: string, tx?: Transaction) => {
      for (const phase of ['credential_used', 'acquire.response', 'device_read']) await step(bindingOf(name, executor, []), phase, {}, 50, tx);
    };
    await kit.store.withTransaction(async (tx) => {
      for (let n = 0; n < finished; n++) {
        const binding = bindingOf(`${finished} jobs-${n}`, executor, resources);
        await step(binding, 'reservation', { binding }, 50, tx);
        // Another environment dispatched at the same moment: its intent has the later time and is stored first.
        await step(bindingOf(`${finished} jobs-${n}-elsewhere`, `${executor}-elsewhere`, []), 'intent', { on_behalf_of: 'usr_elsewhere' }, 50, tx);
        await step(binding, 'intent', { on_behalf_of: `usr_${n % 7}` }, -3, tx);
        await step(binding, 'bed_hold', { bed: 'bed-a', state: 'clear' }, 50, tx);
        await step(binding, 'complete', { done: true }, 50, tx);
      }
      // In the long history more than one page of the index lies after the last dispatch.
      for (let n = 0; n < finished / 2; n++) await readDevice(`${finished} jobs-read-${n}`, tx);
    });
    for (let n = 0; n < finished; n += 10) await service.journal.nextDispatchSequence(bindingOf(`${finished} jobs-${n}`, executor, resources));
    await follow(store);
    await readDevice(`${finished} jobs-another read`);
    read.length = 0;
    const count = async (work: Promise<unknown>) => { await work; return read.splice(0).length; };
    const next = bindingOf(`${finished} jobs-next`, executor, resources);
    return {
      'a device read after another one': await count(service.activeLeaseJobs(resources)),
      'the next device read': await count(service.activeLeaseJobs(resources)),
      'the user of the last dispatch': await count(service.latestDispatchedOwner(next)),
      'the last bed hold': await count(service.latestExecutorHold(executor)),
      'the next ordinal': await count(service.journal.nextDispatchSequence(next)),
    };
  };
  const few = await reads(10);
  assert.deepEqual(await reads(400), few);
  assert.deepEqual([few['a device read after another one'], few['the next device read']], [3, 0], 'the three events of the read before, once');
});

test('an ordinal is given out once, also where the newest record does not have the greatest one', { timeout: 120_000 }, async () => {
  const binding = bindingOf('ordinals', 'synthetic-ordinals', []), { journal } = asked().service;
  for (const expected of [1, 2, 3]) assert.equal(await journal.nextDispatchSequence(binding), expected);
  // A store that names the first record as the newest one.
  const { service } = asked([], { find: (query, tx) => kit.store.find({ ...query, newestFirst: false }, tx) });
  for (const expected of [4, 5]) assert.equal(await service.journal.nextDispatchSequence(binding), expected);
  assert.equal(await journal.nextDispatchSequence(binding), 6);
});

test('no job in use is lost in a burst of more events than a call takes arguments', { timeout: 120_000 }, async () => {
  begin();
  const resource = 'synthetic/burst/device-0', binding = bindingOf('burst', 'synthetic-burst', [resource]);
  // What the events of other environments add to one answer of the log, without writing that many events.
  let burst = 0;
  const { service, store } = asked([], { appended: async (query, tx) => [
    ...await kit.store.appended!(query, tx),
    ...Array.from({ length: burst }, (_, n) => ({ position: 0, digest: sha256Hex('an event elsewhere'), kind: 'action' as const, key: 'dispatch.resource', value: String(n) })),
  ] });
  await follow(store);
  pass(50);
  await service.journal.append(binding, 'reservation', 'validate', 'completed', { binding });
  const busy = [{ key: resource, job: binding.job }];
  burst = 200_000;
  assert.deepEqual(await service.activeLeaseJobs([resource]), busy, 'the call that meets the burst');
  burst = 0;
  assert.deepEqual(await service.activeLeaseJobs([resource]), busy, 'the calls after it');
});

test('an intent of another environment that cannot be read does not stop the question about this one', { timeout: 120_000 }, async () => {
  begin();
  const { service } = asked();
  const [theirs, mine] = ['theirs', 'mine'].map((name) => bindingOf(`damage-${name}`, `synthetic-damage-${name}`, [`synthetic/damage-${name}/device-0`], `usr_${name}`)) as [JobBinding, JobBinding];
  let damaged = '';
  for (const binding of [theirs, mine]) for (const [phase, detail] of [['reservation', { binding }], ['intent', { on_behalf_of: binding.user }], ['complete', { done: true }]] as const) {
    pass(50);
    const { digest } = await service.journal.append(binding, phase, 'validate', 'completed', detail);
    if (binding === theirs && phase === 'intent') damaged = digest;
  }
  const client = new pg.Client({ ...kit.database, ssl: false });
  await client.connect();
  const alter = (from: string, to: string) => client.query('UPDATE records SET body = replace(body, $1, $2) WHERE digest = $3', [from, to, damaged]);
  try {
    // Behind the triggers that keep a record as it was written, as damage to the storage would be.
    await client.query("SET session_replication_role = 'replica'");
    await alter('usr_theirs', 'usr_nobody');
    assert.equal(await service.latestDispatchedOwner(bindingOf('damage-next', mine.executor, mine.resources)), 'usr_mine');
    await assert.rejects(service.latestDispatchedOwner(bindingOf('damage-next', theirs.executor, theirs.resources)), IntegrityError, 'their own history still tells of the damage');
  } finally {
    await alter('usr_nobody', 'usr_theirs');
    await client.end();
  }
});

test('the first reading of a process judges the jobs of one batch before it reads the next', { timeout: 120_000 }, async () => {
  begin();
  const writer = asked().service.journal;
  await kit.store.withTransaction(async (tx) => {
    for (let n = 0; n < 20; n++) {
      const binding = bindingOf(`batches-${n}`, 'synthetic-batches', ['synthetic/batches/device-0']);
      for (const [phase, detail] of [['reservation', { binding }], ['complete', { done: true }]] as const) { pass(50); await writer.append(binding, phase, 'validate', 'completed', detail, [], undefined, tx); }
    }
  });
  // The connection is lost at the second batch. A job that was judged by then is not read again.
  const asks: string[][] = [];
  const { store } = asked([], { findMany: async <B,>(query: Parameters<RecordStore['findMany']>[0], tx?: Transaction) => {
    asks.push([...query.values]);
    if (asks.length === 2) throw new Error('the connection is lost');
    return kit.store.findMany<B>(query, tx);
  } });
  await assert.rejects(activeReservationCandidates(store, { openTries: 200, openWaitMs: 20 }), /the connection is lost/);
  await follow(store);
  const [judged, lost, ...later] = asks as [string[], string[], ...string[][]];
  assert.equal(later[0]?.[0], lost[0], 'the next call begins with the batch that was not read');
  assert.equal(later.flat().filter((job) => judged.includes(job)).length, 0, 'and reads no job of the one before it');
});
