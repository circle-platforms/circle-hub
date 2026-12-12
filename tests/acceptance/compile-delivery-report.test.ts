import assert from 'node:assert/strict';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { sha256Hex } from '../../hub/records/api.ts';
import { maximumInDay, moduleDigests, reportDeliveries } from '../../scripts/real/accept/compile-delivery-report.ts';
import { autoids, closeCompileBed, COMPILE_SKIP, openCompileBed, standardCases } from '../story/support/compile.ts';
import { requestHttp } from './support/console.ts';

test('one UTC day contains both the device completion and delivery of each distinct item', () => {
  const day = 86_400_000;
  const base = Date.parse('2026-01-01T12:00:00.000Z');
  const volume = (ended: number, delivered: number, ...items: string[]) => ({ ended: base + ended, delivered: base + delivered, items });
  const empty = { unique_cases: 0, from_inclusive_utc: null, until_exclusive_utc: null };
  assert.deepEqual(maximumInDay(base, base + 2 * day, [volume(0, day, 'a'), volume(-1, 2, 'b'), volume(day, 2 * day, 'c')]), empty);
  const earlier = volume(0, 1, 'a', 'b');
  const later = volume(day - 1, day, 'c', 'd');
  const inside = volume(13, 22, 'b', 'c');
  assert.deepEqual(maximumInDay(base, base + 2 * day, [later, earlier, inside]), {
    unique_cases: 3, from_inclusive_utc: new Date(base).toISOString(), until_exclusive_utc: new Date(base + day).toISOString(),
  });
  const repeated = volume(day - 2, day + 1, 'b', 'e');
  const best = maximumInDay(base, base + 2 * day, [earlier, later, inside, repeated, repeated]);
  assert.deepEqual(best, {
    unique_cases: 4, from_inclusive_utc: new Date(base + 2).toISOString(), until_exclusive_utc: new Date(base + day + 2).toISOString(),
  });
  assert.deepEqual(maximumInDay(base, base + 2 * day, [repeated, inside, later, earlier]), best);
  assert.deepEqual(maximumInDay(base, base + 10, [earlier, later]), {
    unique_cases: 2, from_inclusive_utc: new Date(base).toISOString(), until_exclusive_utc: new Date(base + 10).toISOString(),
  });
  assert.throws(() => maximumInDay(base, base + day, [volume(2, 1, 'a')]));
});

test('distinct IDs spread across days cannot inflate the number delivered within a day', () => {
  const day = 86_400_000;
  const ids = autoids(100);
  const first = { items: ids.slice(0, 64), ended: 0, delivered: 1 };
  const next = { items: ids.slice(64), ended: day, delivered: day + 2 };
  assert.equal(maximumInDay(0, day * 3, [first, next]).unique_cases, 64);
  const independent = { items: first.items, ended: day + 1, delivered: day + 4 };
  assert.equal(maximumInDay(0, day * 3, [first, next, independent]).unique_cases, 100);
});

test('the module must belong to the exact source, item and knowledge root and be unambiguous', () => {
  const subject = 'a'.repeat(64), location = 'src:' + subject + '/kityminder@1/n/synthetic';
  const plan = { run: 'synthetic', started_at: '', product: 'famx', build: 'test', pack: '', pack_digest: '', root: 'b'.repeat(64), sources: [{ slot: 'subject', reference: 'src:' + subject }], items: [{ location, fields: { autoid: 'one' } }] };
  const row = { autoid: 'one', case_location: location, source_sha256: subject, module: 'A' };
  const data = (rows: typeof row[]) => Buffer.from([JSON.stringify({ schema: 'run-knowledge@1', run: plan.run, root: plan.root, nodes: 1, entries: rows.length }), JSON.stringify({ entries: rows.map(data => ({ kind: 'case', data })) })].join('\n'));
  assert.equal(moduleDigests(plan, data([row, row])).get('one'), sha256Hex('A'));
  assert.equal(moduleDigests(plan, data([row, { ...row, module: 'B' }])).get('one'), null);
  assert.equal(moduleDigests(plan, data([{ ...row, source_sha256: 'c'.repeat(64) }, { ...row, case_location: location + 'x' }, { ...row, autoid: 'two' }])).size, 0);
  assert.throws(() => moduleDigests({ ...plan, root: 'd'.repeat(64) }, data([row])));
});

test('count a delivered pass once only after checking the actual dispatch and the workbook at the caller’s tier', { skip: COMPILE_SKIP, timeout: 360_000 }, async t => {
  const bed = await openCompileBed({ batchSize: 2 });
  t.after(closeCompileBed);
  const start = new Date(Date.now() - 1000).toISOString();
  const ids = autoids(3), booked = await bed.book();
  const compile = await bed.startCompile({ cases: standardCases(ids), booking: booked.run, scope: { words: 'all synthetic items', cases: ids } });
  const jobs = await bed.verifyBatches(compile);
  const delivery = await bed.deliver(compile, jobs.map(j => j.verification_run));
  assert.equal(delivery.code, 0, delivery.stderr);
  const options = { hub: bed.world.hub.mcpUrl, product: bed.product.line, from: start, until: new Date(Date.now() + 60_000).toISOString(), directories: [delivery.dir] };
  const token = bed.member.token;
  const counted = await reportDeliveries({ ...options, directories: [delivery.dir, delivery.dir] }, token);
  assert.equal(counted.synthetic_pass, 3, JSON.stringify(counted));
  assert.equal(counted.operator_declared_device_pass, 0);
  assert.equal(counted.device_unconfirmed_pass, 0);
  assert.equal(counted.missing.module, 3);
  assert.equal(counted.receipts.length, 2);
  assert.equal(counted.excluded.duplicate_workbook, 2);
  assert.equal(counted.maximum_in_24h.synthetic.unique_cases, 3);
  assert.equal(counted.maximum_in_24h.operator_declared_device.unique_cases, 0);
  assert.equal(counted.maximum_in_24h.device_unconfirmed.unique_cases, 0);
  assert.deepEqual(counted.maximum_in_24h.operator_declared_device_modules, []);
  assert.equal(counted.legacy_history_reads, 0);
  for (const secret of [...ids, token, delivery.dir, bed.world.hub.mcpUrl, compile.planRun, bed.product.line, ...jobs.map(j => j.job)]) assert.equal(JSON.stringify(counted).includes(secret), false);
  const forbidden = await reportDeliveries(options, bed.other.token);
  assert.equal(forbidden.synthetic_pass, 0);
  assert.equal(forbidden.missing.hub_read, 1);
  const summary = delivery.summary!;
  const original = await readFile(join(delivery.dir, 'delivery.json'), 'utf8');
  const when = String(summary.generated_at);
  const folder = join(bed.scratch, 'compile-scopes'), index = join(folder, 'index.json');
  await mkdir(folder);
  await cp(delivery.dir, join(bed.scratch, 'delivery-1'), { recursive: true });
  const [pending, unwritten, excluded] = autoids(3);
  const scoped = {
    schema: 'compile-scopes@1', source: compile.subject, product: bed.product.names[0], build: bed.site.RELEASED, complete: false,
    cases: [...ids, pending, unwritten], excluded: [excluded], scopes: [
      { cases: ids, delivery: 'delivery-1', sha256: sha256Hex(original), plan_run: compile.planRun, recompose_run: compile.recomposition!.run },
      { cases: [unwritten], delivery: null, sha256: null, unwritten: true }, { cases: [pending] },
    ]
  };
  await writeFile(index, JSON.stringify(scoped));
  const cli = promisify(execFile)(process.execPath, ['scripts/real/accept/compile-delivery-report.ts', '--hub', options.hub, '--from', options.from, '--until', options.until, '--index', index, '--product', options.product]);
  cli.child.stdin!.end(token);
  const response = await cli;
  assert.equal(response.stderr, '');
  const indexed = JSON.parse(response.stdout);
  assert.equal(indexed.synthetic_pass, 3);
  assert.deepEqual(indexed.maximum_in_24h, counted.maximum_in_24h);
  assert.deepEqual(indexed.indexes, [{ index_sha256: sha256Hex(JSON.stringify(scoped)), complete: false, selected: 5, excluded: 1, unwritten: 1, pending: 1 }]);
  await writeFile(index, JSON.stringify({ ...scoped, cases: [...scoped.cases, ids[0]] }));
  assert.equal((await reportDeliveries({ ...options, directories: [], indexes: [index] }, token)).missing.index, 1);
  scoped.scopes[0].sha256 = '0'.repeat(64);
  await writeFile(index, JSON.stringify(scoped));
  assert.equal((await reportDeliveries({ ...options, directories: [], indexes: [index] }, token)).missing.delivery, 1);
  assert.equal((await reportDeliveries({ ...options, until: when }, token)).excluded.outside_delivery_time, 1);
  assert.equal((await reportDeliveries({ ...options, from: when }, token)).excluded.outside_job_time, 2);
  const changed = async (mutator: (d: Record<string, any>) => void) => {
    const copy = JSON.parse(original);
    mutator(copy);
    await writeFile(join(delivery.dir, 'delivery.json'), JSON.stringify(copy));
    const report = await reportDeliveries(options, token);
    assert.equal(report.synthetic_pass + report.operator_declared_device_pass + report.device_unconfirmed_pass, 0);
    return report;
  };
  assert.equal((await changed(d => { d.repeats = { delivery: 'earlier' }; })).excluded.repeats, 1);
  assert.equal((await changed(d => { d.pass_volume.dispatched = false; })).excluded.undispatched_workbook, 1);
  assert.equal((await changed(d => { d.cases[0].verdict = 'inconc'; })).missing.delivery, 1);
  assert.equal((await changed(d => { d.cases[0].not_executed = [{ job: jobs[0].job, run: jobs[0].verification_run }]; })).missing.delivery, 1);
  const altered = await changed(d => {
    const fake = '0'.repeat(64);
    d.pass_volumes[0].job = fake; d.dispatches[0].job = fake;
    for (const row of d.cases) for (const dispatch of row.dispatches) if (dispatch.job === jobs[0].job) dispatch.job = fake;
  });
  assert.equal(altered.missing.binding, 1);
  await writeFile(join(delivery.dir, 'delivery.json'), original);
  const reply = await requestHttp(bed.world.hub.port, '/run-export/' + compile.planRun + '/run', { headers: { authorization: 'Bearer ' + token } });
  assert.equal(reply.status, 200);
  const sources = JSON.parse(reply.body).run.sources;
  const pin = (slot: string) => sources.find((s: { slot: string }) => s.slot === slot).reference.slice(4);
  const devices = join(bed.scratch, 'reviewed.json');
  const declarations = [];
  for (const job of jobs) {
    const proof = await requestHttp(bed.world.hub.port, '/run-export/' + job.verification_run + '/sources/' + job.result!.slice(4), { headers: { authorization: 'Bearer ' + token } });
    assert.equal(proof.status, 200);
    declarations.push({ origin: new URL(options.hub).origin, product: options.product, operation_definition_sha256: JSON.parse(proof.body).executor_declarations.operation_definition_sha256, profile_sha256: pin('profile'), inventory_sha256: pin('inventory') });
  }
  await writeFile(devices, JSON.stringify(declarations));
  const matched = await reportDeliveries({ ...options, devices }, token);
  assert.equal(matched.synthetic_pass, 3);
  assert.equal(matched.operator_declared_device_pass, 0);
  assert.equal(matched.maximum_in_24h.operator_declared_device.unique_cases, 0);
  // An old Hub has no version query. Forward every supported read unchanged to the real temporary Hub.
  let status = 404, legacyJobs = 0;
  const proxy = createServer(async (req, res) => {
    if (req.url?.endsWith('/jobs?version=2')) return res.writeHead(status).end();
    if (req.url?.endsWith('/jobs')) legacyJobs++;
    const target = new URL(bed.world.hub.url);
    const forwarded = await fetch(target.origin + req.url, { headers: { authorization: req.headers.authorization! } });
    const digest = forwarded.headers.get('content-digest');
    if (digest) res.setHeader('content-digest', digest);
    res.writeHead(forwarded.status).end(Buffer.from(await forwarded.arrayBuffer()));
  });
  await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => proxy.close(() => resolve())));
  const address = proxy.address();
  assert.ok(address && typeof address !== 'string');
  const legacy = { ...options, hub: 'http://127.0.0.1:' + address.port };
  const fromHistory = await reportDeliveries(legacy, token);
  assert.equal(fromHistory.synthetic_pass, 3);
  assert.equal(fromHistory.legacy_history_reads, 1);
  assert.equal(legacyJobs, 2);
  status = 403;
  const blocked = await reportDeliveries(legacy, token);
  assert.equal(blocked.synthetic_pass, 0);
  assert.equal(legacyJobs, 2);
  assert.equal(blocked.legacy_history_reads, 0);
  await writeFile(join(delivery.dir, 'case.xlsx'), 'corruption');
  const tampered = await reportDeliveries(options, token);
  assert.equal(tampered.missing.delivery, 1);
  assert.equal(tampered.synthetic_pass, 0);
  assert.equal(tampered.maximum_in_24h.synthetic.unique_cases, 0);
});
