// Device observations (decision 111): at a booking the Hub probes the requested seats read-only and records what each
// showed; the newest observation of each seat is what a reader gets; the version probe before a dispatch records one too.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalBytes } from '../records/api.ts';
import { setup } from './testing/context.ts';
import { probes } from './testing/probes.ts';

async function bound(build: (seat: number) => string | { ok: false; output: string }) {
  const c = await setup({ extraTools: ['inspect_seat'], alter: (name, value) => {
    if (name !== 'inspect_seat') return value;
    const args = c.endpoint.calls.filter((e) => e.params.name === 'inspect_seat').at(-1)!.params.arguments as Record<string, unknown>;
    if (args.command !== 'inspect version') return { output: `address: 192.0.2.${Number(args.seat) + 1}` };
    const result = build(Number(args.seat));
    return typeof result === 'string' ? { output: `version: ${result}` } : result;
  } });
  const manifest = await c.kit.artifacts.ingest({ bytes: canonicalBytes({ id: 'synthetic-bed', devices: [1, 2].map((n) => ({ interfaces: [{ address: `192.0.2.${n}/24` }] })) }), mediaType: 'application/json', origin: { upload: { session: 'synthetic' } }, author: { user: c.admin.id }, provenanceType: 'declared', visibility: { readers: [c.owner.id, c.admin.id], admins: true, packs: [], shareable: false } });
  await c.registry.update(c.admin, c.executor.id, { ...c.executor.definition, manifest_sha256: manifest.body.sha256, allowed_tools: [...c.executor.definition.allowed_tools, 'inspect_seat'], probes });
  await c.freezeExecutor();
  return { c, inventory: manifest.body.sha256 };
}

test('a booking looks at the requested seats only, records each echo, and the newest observation of a seat is what is read', async (t) => {
  let round = 0;
  const { c, inventory } = await bound((seat) => (round === 0 ? `synthetic-build-${seat}` : 'synthetic-build-later'));
  t.after(() => c.close());
  const first = await c.service.observeDevices(c.owner, 'run_synthetic', [{ inventory, device: '/devices/1', label: 'bed/synthetic-1' }]);
  assert.equal(first.missing, null);
  assert.deepEqual(first.observed.map((o) => [o.label, o.build, o.run, o.job]), [['bed/synthetic-1', 'synthetic-build-1', 'run_synthetic', null]]);
  const versionCalls = c.endpoint.calls.filter((e) => e.params.name === 'inspect_seat' && (e.params.arguments as Record<string, unknown>).command === 'inspect version');
  assert.deepEqual(versionCalls.map((e) => (e.params.arguments as Record<string, unknown>).seat), [1], 'only the requested seat is probed');
  assert.ok(!c.calls.includes('send_blob'), 'nothing is dispatched');
  round = 1;
  await c.service.observeDevices(c.owner, 'run_synthetic_2', [{ inventory, device: '/devices/1', label: 'bed/synthetic-1' }]);
  const latest = await c.service.latestDeviceObservations();
  assert.deepEqual(latest.map((o) => [o.device, o.build, o.run]), [['/devices/1', 'synthetic-build-later', 'run_synthetic_2']], 'the newest of the seat; a seat never looked at is absent');
});

test('a device no executor seat points at, or of another inventory, is named as missing and nothing is probed for it', async (t) => {
  const { c, inventory } = await bound(() => 'synthetic-build');
  t.after(() => c.close());
  const result = await c.service.observeDevices(c.owner, 'run_synthetic', [{ inventory: 'c'.repeat(64), device: '/devices/0', label: 'bed/other' }, { inventory, device: '/devices/9', label: 'bed/absent' }]);
  assert.deepEqual(result.observed, []);
  assert.match(result.missing ?? '', /bed\/other、bed\/absent 共 2 台不接收命令，未读取构建版本/);
  assert.equal(c.endpoint.calls.filter((e) => e.params.name === 'inspect_seat').length, 0);
});

test('an echo with no single build is an observation with a null build and the reason', async (t) => {
  const { c, inventory } = await bound(() => '');
  t.after(() => c.close());
  const result = await c.service.observeDevices(c.owner, 'run_synthetic', [{ inventory, device: '/devices/0', label: 'bed/synthetic-0' }]);
  assert.equal(result.observed[0]?.build, null);
  assert.equal(result.observed[0]?.note, '版本探针的回显里没有抽到构建');
});

test('a broken seat keeps healthy observations isolated and names the device and registered owner in missing', async (t) => {
  const { c, inventory } = await bound((seat) => (seat === 1 ? { ok: false, output: '' } : 'synthetic-build-0'));
  t.after(() => c.close());
  await c.leases.register({ prefix: 'synthetic/device/', declaredPrefix: 'synthetic/', owner: c.owner.id, by: c.owner.id, reason: '合成维修测试登记' });
  const result = await c.service.observeDevices(c.owner, 'run_synthetic_partial', [
    { inventory, device: '/devices/0', label: 'lab/client0' },
    { inventory, device: '/devices/1', label: 'lab/client1' },
  ]);
  assert.deepEqual(result.observed.map((o) => [o.label, o.build]), [['lab/client0', 'synthetic-build-0']]);
  assert.ok(result.missing?.includes('lab/client1') && result.missing?.includes(c.owner.name), result.missing ?? '');
  assert.equal((await c.service.latestDeviceObservations()).some((o) => o.device === '/devices/1'), false);
});
