// Scenarios 60 and 61: what a writer asks of a device that is booked for the writer, on a Hub with the booking workflow alone.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ExecutorDefinition } from '../../hub/dispatch/api.ts';
import { addSyntheticExecutor } from '../../hub/dispatch/testing/credentials.ts';
import { definition } from '../../hub/dispatch/testing/definition.ts';
import { probes } from '../../hub/dispatch/testing/probes.ts';
import { startEndpoint } from '../../hub/dispatch/testing/server.ts';
import { INDEX } from '../../hub/runs/engine/store.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { openSmallBed, type SmallBed } from './support/hub.ts';
import type { McpClient } from './support/mcp.ts';

/** A test environment of one load balancer and one client; each scenario has one of its own on the shared Hub. */
const inventory = (name: string) => ({
  schema: 'test-bed-manifest@1',
  beds: [{
    name,
    devices: [
      { name: 'afamx0', type: 'load-balancer', ipv4: ['192.0.2.10/26'], ipv6: [] },
      { name: 'client0', type: 'client', ipv4: ['192.0.2.80/26'], ipv6: [] },
    ],
    services: [],
    reserved: [],
  }],
});
const HELP = {
  line_pattern: '^[A-Za-z0-9 ._:/"\'-]{1,500}$',
  call: { tool: 'ask_position', arguments: { seat: { $value: 'seat_index' }, line: { $value: 'line' }, ticket: { $value: 'lease_id' } } },
  text: '/help', caret_only: '/caret', entered: '/entered', cleared: '/cleared',
};
const HELP_TEXTS: Record<string, string> = {
  'widget': 'set    configure a widget\nshow   show the widgets',
  'widget set demo': '<1-9>   a number\n<cr>',
};

const PRINTED: Record<string, string> = {
  'inspect peers': 'peers:\nname      address\npeer-1    192.0.2.7',
};

let postgres: TemporaryPostgres;
let bed: SmallBed;

before(async () => {
  postgres = await startPostgres();
  bed = await openSmallBed({ postgres, repositoryPacks: ['test-bed'] });
});
after(async () => {
  await bed?.close();
  await postgres?.stop();
});

describe('scenario 60: a writer asks a booked device what it expects', () => {
  let client: McpClient;
  let gateway: Awaited<ReturnType<typeof startEndpoint>>;
  const called: Array<{ name: string; args: Record<string, unknown> }> = [];

  before(async () => {
    gateway = await startEndpoint([...definition('x').allowed_tools, 'inspect_seat', 'ask_position'], (name, args) => {
      called.push({ name, args });
      if (name === 'open_slot' || name === 'touch_slot') return { ok: true, ticket: 'synthetic-ticket', token: 'synthetic-token', ttl: 30000 };
      if (name === 'inspect_seat') return { output: 'version: synthetic-build' };
      if (name === 'ask_position') {
        const line = String(args.line);
        return Object.hasOwn(HELP_TEXTS, line) ? { help: HELP_TEXTS[line], caret: false, entered: false, cleared: true } : { help: '', caret: true, entered: false, cleared: true };
      }
      return { ok: true };
    });
    await bed.hub.hub.docs.put(bed.hub.admin.principal, 'bed-topology-help', new TextEncoder().encode(JSON.stringify(inventory('bed-h'))), { fileName: 'bed-topology-help.json' });
    const sha = (await bed.hub.hub.docs.show('bed-topology-help'))!.sha256;
    const proof = await bed.hub.records.artifacts.ingest({ bytes: new TextEncoder().encode('synthetic audit of the help tool'), mediaType: 'text/plain', origin: { upload: { session: 'synthetic' } }, author: { user: bed.hub.admin.principal.id }, provenanceType: 'declared', visibility: { readers: [bed.hub.admin.principal.id], admins: true, packs: [], shareable: false } });
    const raw = definition(gateway.endpoint);
    const seats = [{ ...probes.seats[0]!, seat: 'afamx0', manifest: { ...probes.seats[0]!.manifest, device: '/beds/0/devices/0' } }];
    const d = ExecutorDefinition.parse({
      ...raw, target: 'bed-h', resources: ['bed/bed-h/afamx0', 'bed/bed-h/client0'], manifest_sha256: sha,
      allowed_tools: [...raw.allowed_tools, 'inspect_seat', 'ask_position'],
      probes: { ...probes, seats, help: HELP },
      premises: { read_only: { version: '1', evidence: [`src:${proof.body.sha256}`] } },
    });
    const executor = await addSyntheticExecutor(bed.hub.records, bed.hub.hub.dispatch!.registry, bed.hub.admin.principal, d, 'synthetic-help-key');
    const user = await bed.user('问设备的写手', ['test-bed']);
    await bed.hub.records.authorizations.assignResource(bed.hub.admin.principal, executor.id, user.user.id);
    client = await bed.connect(user, 'sess-s60');
  });

  after(async () => {
    await gateway?.close();
  });

  const inputs = { inventory: { external: 'doc:doc:bed-topology-help' } };

  test('the Hub asks the longest prefix first and the shorter ones after it, and the device words come back as received', async () => {
    const booked = await client.call('start_run', { pack: 'test-bed', inputs, parameters: { action: 'acquire', bed: 'bed-h', need: { devices: [{ type: 'load-balancer', count: 1 }] } } });
    assert.equal(booked.isError, false, booked.text.slice(0, 800));
    const booking = (booked.out as { run: { run: string } }).run.run;
    called.length = 0;
    const asked = await client.call('start_run', { pack: 'test-bed', inputs, predecessor: booking, parameters: { action: 'help', booking, device: 'afamx0', line: 'widget set demo 5 6' } });
    assert.equal(asked.isError, false, asked.text.slice(0, 1200));
    const lines = called.filter((c) => c.name === 'ask_position').map((c) => c.args.line);
    assert.deepEqual(lines, ['widget set demo 5 6', 'widget set demo 5', 'widget set demo'], 'from the whole line down to the first prefix the device describes');
    assert.ok(lines.every((line) => !/[?\x00-\x1f]/.test(String(line))), 'no question mark of the Hub\'s own, no line end');
    assert.ok(called.every((c) => c.name !== 'send_blob'), 'nothing is dispatched');
    assert.ok(called.some((c) => c.name === 'close_slot'), 'the gateway lease of the questioning is released');
    assert.match(asked.text, /What a device printed is for reference\. It is no ground for an expected result\./);
    assert.match(asked.text, /\n<1-9>   a number\n<cr>(?:\n|$)/);
    assert.match(asked.text, /The longest prefix for which the device gave help is “widget set demo”\. The next word is “5”/);
    const run = (asked.out as { run: { run: string; device_help: Array<{ statement: { data?: Record<string, unknown> }; qualifier: { marks: string[]; provenance: string }; grounds: string[] }>; sources: Array<{ reference: string }> } }).run;
    assert.deepEqual(run.device_help.map((c) => c.statement.data?.kind), ['summary', 'position', 'position', 'position']);
    assert.equal(run.device_help[3]!.statement.data?.help, HELP_TEXTS['widget set demo']);
    assert.ok(run.device_help.every((c) => c.qualifier.marks.includes('target_reported') && c.qualifier.marks.includes('local_ops_not_excluded')));
    const answers = run.device_help.flatMap((c) => c.grounds);
    assert.ok(answers.length >= 4 && run.sources.every((source) => !answers.includes(source.reference)), 'the stored answers are grounds of the claims; none of them is a source bound to the run');
    const stored = (await bed.hub.records.store.find({ key: INDEX.runId, value: run.run, kind: 'run', limit: 1 })).items[0]!.body as { device_help?: unknown[]; leases?: unknown[] };
    assert.equal(stored.device_help?.length, 4, 'the record keeps the claims');
    assert.equal(stored.leases, undefined, 'asking takes and gives no lease');
    const view = await bed.hub.leases.view('bed/');
    assert.ok(view.entries.some((e) => e.key === 'bed/bed-h/afamx0'), 'the booking still holds the device');
  });

  test('whoever does not hold the device is refused before the gateway is reached', async () => {
    const booked = await client.call('start_run', { pack: 'test-bed', inputs, parameters: { action: 'acquire', bed: 'bed-h', need: { devices: [{ type: 'client', count: 1 }] } } });
    assert.equal(booked.isError, false, booked.text.slice(0, 800));
    const booking = (booked.out as { run: { run: string } }).run.run;
    called.length = 0;
    const notHeld = await client.call('start_run', { pack: 'test-bed', inputs, predecessor: booking, parameters: { action: 'help', booking, device: 'afamx0', line: 'widget' } });
    assert.equal(notHeld.isError, true);
    assert.match(JSON.stringify(notHeld.out), /You do not hold a booking of the device afamx0/);
    const noPredecessor = await client.call('start_run', { pack: 'test-bed', inputs, parameters: { action: 'help', booking, device: 'client0', line: 'widget' } });
    assert.equal(noPredecessor.isError, true);
    assert.match(JSON.stringify(noPredecessor.out), /predecessor/);
    const stranger = await bed.user('别的写手', ['test-bed']);
    const other = await bed.connect(stranger, 'sess-s60-b');
    const strangers = await other.call('start_run', { pack: 'test-bed', inputs, parameters: { action: 'help', booking, device: 'afamx0', line: 'widget' } });
    assert.equal(strangers.isError, true);
    assert.deepEqual(called.filter((c) => c.name === 'ask_position'), [], 'not one question reached the gateway');
  });
});

describe('scenario 61: a writer reads what a booked device prints for a read-only command', () => {
  let client: McpClient;
  let gateway: Awaited<ReturnType<typeof startEndpoint>>;
  let executor: string;
  const called: Array<{ name: string; args: Record<string, unknown> }> = [];

  before(async () => {
    gateway = await startEndpoint([...definition('x').allowed_tools, 'inspect_seat'], (name, args) => {
      called.push({ name, args });
      if (name === 'open_slot' || name === 'touch_slot') return { ok: true, ticket: 'synthetic-ticket', token: 'synthetic-token', ttl: 30000 };
      if (name === 'inspect_seat') {
        const command = String(args.command);
        return { output: command === 'inspect version' ? 'version: synthetic-build' : Object.hasOwn(PRINTED, command) ? PRINTED[command] : '' };
      }
      return { ok: true };
    });
    await bed.hub.hub.docs.put(bed.hub.admin.principal, 'bed-topology', new TextEncoder().encode(JSON.stringify(inventory('bed-a'))), { fileName: 'bed-topology.json' });
    const sha = (await bed.hub.hub.docs.show('bed-topology'))!.sha256;
    const raw = definition(gateway.endpoint);
    const seats = [{ ...probes.seats[0]!, seat: 'afamx0', manifest: { ...probes.seats[0]!.manifest, device: '/beds/0/devices/0' } }];
    const declared = ExecutorDefinition.parse({
      ...raw, target: 'bed-a', resources: ['bed/bed-a/afamx0', 'bed/bed-a/client0'], manifest_sha256: sha,
      allowed_tools: [...raw.allowed_tools, 'inspect_seat'],
      probes: { ...probes, seats, command_pattern: '^inspect [a-z0-9 ._:/-]{1,200}$' },
    });
    const registered = await addSyntheticExecutor(bed.hub.records, bed.hub.hub.dispatch!.registry, bed.hub.admin.principal, declared, 'synthetic-read-key');
    executor = registered.id;
    const user = await bed.user('读设备的写手', ['test-bed']);
    await bed.hub.records.authorizations.assignResource(bed.hub.admin.principal, executor, user.user.id);
    client = await bed.connect(user, 'sess-s61');
  });

  after(async () => {
    await gateway?.close();
  });

  const inputs = { inventory: { external: 'doc:doc:bed-topology' } };
  type ReadRun = { run: string; device_reads: Array<{ statement: { text: string; verdict?: string; data?: Record<string, unknown> }; qualifier: { epistemic: string; marks: string[]; provenance: string }; grounds: string[]; warrant: { id: string } }>; sources: Array<{ reference: string }> };
  let booking: string;

  test('an executor that did not opt in reads nothing: the answer is an unknown with the next step, and the device is left alone', async () => {
    const booked = await client.call('start_run', { pack: 'test-bed', inputs, parameters: { action: 'acquire', bed: 'bed-a', need: { devices: [{ type: 'load-balancer', count: 1 }] } } });
    assert.equal(booked.isError, false, booked.text.slice(0, 800));
    booking = (booked.out as { run: { run: string } }).run.run;
    called.length = 0;
    const asked = await client.call('start_run', { pack: 'test-bed', inputs, predecessor: booking, parameters: { action: 'read', booking, device: 'afamx0', line: 'inspect peers' } });
    assert.equal(asked.isError, false, asked.text.slice(0, 1200));
    const run = (asked.out as { run: ReadRun }).run;
    assert.equal(run.device_reads.length, 1);
    assert.deepEqual([run.device_reads[0]!.qualifier.epistemic, run.device_reads[0]!.statement.verdict], ['verified', 'inconc']);
    assert.match(run.device_reads[0]!.statement.text, /does not declare that devices can be read on request\. Next: Ask an administrator to use executor update .*probes\.read/);
    assert.match(asked.text, /does not declare that devices can be read on request/);
    assert.deepEqual(called, [], 'not one request reached the gateway');
  });

  test('once the administrator opts in, one line goes through the per-seat read and the device words come back as received', async () => {
    const registry = bed.hub.hub.dispatch!.registry;
    const registered = (await registry.get(executor))!.definition;
    await registry.update(bed.hub.admin.principal, executor, { ...registered, probes: { ...registered.probes!, read: { max_chars: 16000, max_reads: 1 } } });
    called.length = 0;
    const asked = await client.call('start_run', { pack: 'test-bed', inputs, predecessor: booking, parameters: { action: 'read', booking, device: 'afamx0', line: 'inspect peers' } });
    assert.equal(asked.isError, false, asked.text.slice(0, 1200));
    assert.deepEqual(called.filter((c) => c.name === 'inspect_seat').map((c) => c.args), [{ seat: 0, command: 'inspect peers', ticket: 'synthetic-ticket' }], 'one call: the seat of the device and the line');
    assert.ok(called.every((c) => c.name !== 'send_blob'), 'nothing is dispatched');
    assert.ok(called.some((c) => c.name === 'close_slot'), 'the gateway lease of the read is released');
    assert.match(asked.text, /What a device printed is for reference\. It is no ground for an expected result\./);
    assert.match(asked.text, /“inspect peers” was read on “bed-a\/afamx0”\. Lines the device printed: 3/);
    assert.match(asked.text, /The device printed:\npeers:\nname      address\npeer-1    192\.0\.2\.7(?:\n|$)/);
    const run = (asked.out as { run: ReadRun }).run;
    assert.equal(run.device_reads.length, 1, 'one observation per request');
    const [claim] = run.device_reads;
    assert.deepEqual([claim!.statement.data?.line, claim!.statement.data?.device, claim!.statement.data?.output], ['inspect peers', '/beds/0/devices/0', PRINTED['inspect peers']]);
    assert.deepEqual([claim!.qualifier.epistemic, claim!.qualifier.provenance, claim!.warrant.id], ['verified', 'observed', 'dispatch.device_read@1']);
    assert.ok(claim!.qualifier.marks.includes('target_reported') && claim!.qualifier.marks.includes('local_ops_not_excluded'));
    assert.ok(claim!.grounds.length === 2 && run.sources.every((source) => !claim!.grounds.includes(source.reference)), 'the stored answer and text are grounds of the claim; neither is a source bound to the run');
    const stored = (await bed.hub.records.store.find({ key: INDEX.runId, value: run.run, kind: 'run', limit: 1 })).items[0]!.body as { device_reads?: unknown[]; leases?: unknown[] };
    assert.equal(stored.device_reads?.length, 1, 'the record keeps the claim');
    assert.equal(stored.leases, undefined, 'reading takes and gives no lease');
    const view = await bed.hub.leases.view('bed/');
    assert.ok(view.entries.some((e) => e.key === 'bed/bed-a/afamx0'), 'the booking still holds the device');
  });

  test('a line outside the declared shape is not sent, and whoever does not hold the device is refused before the gateway is reached', async () => {
    called.length = 0;
    const shaped = await client.call('start_run', { pack: 'test-bed', inputs, predecessor: booking, parameters: { action: 'read', booking, device: 'afamx0', line: 'inspect peers; frobnicate' } });
    assert.equal(shaped.isError, false, shaped.text.slice(0, 1200));
    const [unknown] = (shaped.out as { run: ReadRun }).run.device_reads;
    assert.deepEqual([unknown!.qualifier.epistemic, unknown!.statement.verdict], ['verified', 'inconc']);
    assert.match(unknown!.statement.text, /^The device was not read: bed-a\/afamx0: The line .* does not match the form/);
    const levelled = await client.call('start_run', { pack: 'test-bed', inputs, predecessor: booking, parameters: { action: 'read', booking, device: 'afamx0', line: 'inspect peers', mode: 'level-a' } });
    assert.equal(levelled.isError, true, 'a read has no level');
    const other = await client.call('start_run', { pack: 'test-bed', inputs, parameters: { action: 'acquire', bed: 'bed-a', need: { devices: [{ type: 'client', count: 1 }] } } });
    assert.equal(other.isError, false, other.text.slice(0, 800));
    const second = (other.out as { run: { run: string } }).run.run;
    const notHeld = await client.call('start_run', { pack: 'test-bed', inputs, predecessor: second, parameters: { action: 'read', booking: second, device: 'afamx0', line: 'inspect peers' } });
    assert.equal(notHeld.isError, true);
    assert.match(JSON.stringify(notHeld.out), /You do not hold a booking of the device afamx0/);
    const noPredecessor = await client.call('start_run', { pack: 'test-bed', inputs, parameters: { action: 'read', booking: second, device: 'client0', line: 'inspect peers' } });
    assert.equal(noPredecessor.isError, true);
    assert.match(JSON.stringify(noPredecessor.out), /predecessor/);
    const stranger = await bed.user('读设备的另一个写手', ['test-bed']);
    const strangers = await (await bed.connect(stranger, 'sess-s61-b')).call('start_run', { pack: 'test-bed', inputs, parameters: { action: 'read', booking, device: 'afamx0', line: 'inspect peers' } });
    assert.equal(strangers.isError, true);
    assert.deepEqual(called.filter((c) => c.name === 'inspect_seat' && c.args.command !== 'inspect version'), [], 'not one requested line reached the gateway');
  });
  test('the Hub stops an unsafe host read from an older workflow before reaching the gateway', async () => {
    const { dispatch } = bed.hub.hub;
    const { definition } = (await dispatch!.registry.get(executor))!;
    const seat = definition.probes!.seats[0]!;
    await dispatch!.registry.update(bed.hub.admin.principal, executor, { ...definition,
      probes: { ...definition.probes!, command_pattern: '^.+$', seats: [{ ...seat, seat: 'client0', manifest: { ...seat.manifest, device: '/beds/0/devices/1' } }] } });
    called.length = 0;
    const [result] = await dispatch!.readDevices(bed.hub.admin.principal, booking, [{ inventory: definition.manifest_sha256!, device: '/beds/0/devices/1', label: 'bed-a/client0', keys: ['bed/bed-a/client0'], line: `sed -n ':a e touch X' f` }]);
    assert.equal(result!.sent, false);
    assert.equal(called.length, 0);
  });

});
