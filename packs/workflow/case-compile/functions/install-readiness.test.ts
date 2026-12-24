import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installBinding, installationResults, verifiedInstallJob, verifyInstalledBuild } from './install-readiness.ts';

const run = 'run_' + 'a'.repeat(26), booking = 'run_' + 'b'.repeat(26);
const build = 'REL_1_4_2', inventory = 'c'.repeat(64), request = 'a'.repeat(64);
const targets = ['first', 'second'], cases = ['install-a', 'install-b'];
const record = {
  run, pack: 'bed-install@1.0.0', predecessor: booking, parameters: { bed: 'room' },
  sources: [{ slot: 'request', reference: 'src:' + request }, { slot: 'inventory', reference: 'src:' + inventory }],
  items: cases.map((id, position) => ({ id, fields: { device: targets[position], position } })),
  groups: [{ kind: 'bed-install', request: { schema: 'bed-install@1', build }, targets, devices: [...targets, 'router'],
    bed: 'room', upgrade_cases: cases, request_sha256: request, manifest_sha256: inventory }],
};
const binding = installBinding(run, booking, 'rel.1.4.2', record);
const row = {
  job: 'b'.repeat(64), verification_run: run, plan_run: run, items: cases, sha256: request,
  ended: 'done', outcome: 'effective', frozen: false, result: 'src:' + 'd'.repeat(64),
  rows: cases.map(item => ({ item, verdict: 'pass', reported_verdict: 'pass' })),
};
const jobs = (...entries: unknown[]) => ({ schema: 'run-jobs@1', run, jobs: entries });
const current = targets.map(name => ({ label: 'room/' + name, build: 'REL.1.4.2' }));
const live = { schema: 'run-inputs@1', run: booking, devices: { now: current, changed: true } };

test('install bindings check the booking, request, inventory and exact target-to-case mapping', () => {
  for (const bad of [null, { ...record, predecessor: run }, { ...record, pack: 'another@1' },
    { ...record, sources: record.sources.slice(1) }, { ...record, items: record.items.slice(1) },
    { ...record, groups: [{ ...record.groups[0], targets: [...targets].reverse() }] }]) {
    assert.throws(() => installBinding(run, booking, build, bad));
  }
  assert.throws(() => installBinding(run, booking, 'REL_1_4_1', record));
});

test('the install handoff accepts exactly one effective job for the request and no unresolved attempt', () => {
  assert.equal(verifiedInstallJob(binding, jobs(row)), row.job);
  assert.equal(verifiedInstallJob(binding, jobs({ ...row, outcome: 'not_dispatched', rows: null }, row)), row.job);
  for (const bad of [jobs(), jobs(row, row), jobs({ ...row, verification_run: booking }), jobs({ ...row, sha256: inventory }),
    jobs({ ...row, result: null }), jobs({ ...row, outcome: 'not_dispatched' }), jobs(row, { ...row, ended: null }),
    jobs({ ...row, frozen: true }), jobs({ ...row, rows: [row.rows[0], row.rows[0]] }),
    jobs({ ...row, items: [cases[0]] }), jobs({ ...row, rows: [row.rows[0], { ...row.rows[1], verdict: 'inconc' }] }),
    jobs({ ...row, rows: [row.rows[0], { ...row.rows[1], reported_verdict: 'fail' }] })]) {
    assert.throws(() => verifiedInstallJob(binding, bad));
  }
});

test('partial installation identifies the affected target by its case even with reversed result order', () => {
  const first = { item: cases[0]!, verdict: 'fail', reported_verdict: 'fail' };
  const second = row.rows[1]!;
  assert.deepEqual(installationResults(binding, [second, first]), [
    { device: targets[0], passed: false }, { device: targets[1], passed: true },
  ]);
  assert.throws(() => verifiedInstallJob(binding, jobs({ ...row, rows: [second, first] })));
  for (const incomplete of [[first], [second, second], [{ ...second, reported_verdict: 'fail' }],
    [{ ...second, missing_facts: ['reading'] }], [{ ...second, missing_fact: 'reading' }], [{ ...second, verdict: 'inconc' }]]) {
    assert.equal(installationResults(binding, incomplete)[1]!.passed, null);
  }
});

test('an old, missing, duplicate or foreign device read cannot confirm the installed build', () => {
  verifyInstalledBuild(binding, live);
  verifyInstalledBuild(binding, { ...live, devices: { now: [...current, { label: 'room/router', build: 'other' }], changed: true } });
  assert.throws(() => verifyInstalledBuild(binding, { ...live, devices: { now: [...current, { label: 'other/router', build }], changed: true } }));
  for (const now of [[], current.slice(1), [current[0], current[0]], [...current, current[1]],
    [current[0], { ...current[1], build: 'REL.1.4.1' }], [current[0], { ...current[1], build: null }],
    [current[0], { ...current[1], label: 'another/second' }]]) {
    assert.throws(() => verifyInstalledBuild(binding, { ...live, devices: { now, changed: true } }));
  }
  for (const bad of [null, { ...live, run }, { ...live, schema: 'run-jobs@1' }, { ...live, devices: null }]) assert.throws(() => verifyInstalledBuild(binding, bad));
});

// Until 3.43.1 a reason in the answer, or a comparison of the whole booking that the Hub could not make, stopped a compile whose targets had all been read (matrix row 584).
test('each installation target is confirmed by its own reading now, whatever the Hub did not read of the others or could not compare with the booking', () => {
  const router = { label: 'room/router', build: null }, off = 'room/router 这次没能连上设备（原因在管理员记录里）';
  for (const devices of [
    { sealed: build, changed: null, now: [...current, router] },
    { sealed: build, changed: null, now: current, reason: off },
    { sealed: build, changed: null, now: [...current, router], reason: off },
    // Nothing of the booking was read when it was made.
    { sealed: null, changed: null, now: current.map((r, i) => ({ ...r, reference: 'src:' + String(i).repeat(64), observed_at: '2026-01-01T00:00:00Z' })) },
  ]) verifyInstalledBuild(binding, { ...live, devices });
});

test('no other reading stands in for a missing installation target, and the target is named', () => {
  const router = { label: 'room/router', build: null };
  for (const [now, named] of [
    [[current[1], router], 'first'], [[current[0], { ...current[1], build: null }, router], 'second'], [[router], 'first、second'],
    [[...current, router, current[0]], 'first、second'], [[...current, { label: 'room/unknown', build: null }], 'first、second'],
  ] as const) assert.throws(() => verifyInstalledBuild(binding, { ...live, devices: { sealed: build, changed: null, now, reason: 'read failed' } }), { message: new RegExp(`安装后未能确认${named} 均已运行目标构建`) }, named);
});
