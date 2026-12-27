// A tool tells a model the shape of what it takes, and a refusal names every field that is wrong. Before, bed/register published
// its inventory as a bare object and refused with one sentence that named nothing: a model wrote five shapes in a row from
// what it could see of other documents, and each got the same answer. The needs of cases, which bed/match and bed/acquire take field by
// field, are followed here to what they decide: which cases an environment can compile.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { z } from 'zod';
import { argumentProblems, publishedSchema } from './argument-problems.ts';
import { AUTOMATION_PLATFORM_TOOL_DEFINITIONS, connectAutomationPlatformMcpClient, startAutomationPlatformHttp } from './mcp-server.ts';
import { AutomationPlatformStore } from './store.ts';
import { AutomationBedInventorySchema, CaseRequirementSpecSchema, MatchNeedInputSchema, type AutomationBedInventory, type CallerIdentity } from './types.ts';

const MEMBER: CallerIdentity = { user_id: 'usr_syn_a', display_name: '成员甲', teams: [], is_admin: false };
const TOKEN = 'syn-ap-token-member-a';
const COLLEAGUE: CallerIdentity = { user_id: 'usr_syn_b', display_name: '成员乙', teams: [], is_admin: false };
const COLLEAGUE_TOKEN = 'syn-ap-token-member-b';

const device = { name: 'lb0', role: 'load-balancer', management_ip: '192.0.2.20', interfaces: ['192.0.2.20/26'], dispatch_target: true, health: 'healthy' } as const;
const inventory = (bedId: string): AutomationBedInventory => ({
  schema: 'automation-bed-inventory@1',
  bed_id: bedId,
  jump_host: '192.0.2.50',
  gateway_endpoint: 'http://192.0.2.50:8443/mcp',
  devices: [{ ...device, interfaces: [...device.interfaces] }],
  capabilities: { labels: {}, licenses: [] },
  reserved_ips: [],
});

type JsonSchema = { type?: string; properties?: Record<string, JsonSchema>; required?: string[]; items?: JsonSchema; description?: string; additionalProperties?: unknown };
const argumentOf = (tool: string, name: string): JsonSchema => {
  const found = AUTOMATION_PLATFORM_TOOL_DEFINITIONS.find((one) => one.name === tool)!;
  return (found.inputSchema.properties as Record<string, JsonSchema>)[name]!;
};

describe('what tools/list says of an argument is what the call is parsed with', () => {
  test('bed/register publishes every field of the inventory, each device field with what to write in it', () => {
    const published = argumentOf('bed/register', 'inventory');
    assert.deepEqual(published, publishedSchema(AutomationBedInventorySchema));
    assert.deepEqual(published.required, ['schema', 'bed_id', 'jump_host', 'gateway_endpoint', 'devices', 'capabilities']);
    assert.equal(published.additionalProperties, false);
    const deviceFields = published.properties!.devices!.items!;
    assert.deepEqual(deviceFields.required, ['name', 'role', 'management_ip', 'interfaces', 'dispatch_target', 'health']);
    for (const [field, shape] of [...Object.entries(published.properties!), ...Object.entries(deviceFields.properties!)]) {
      if (field === 'schema' || field === 'capabilities') continue;
      assert.ok((shape.description ?? '').length > 0, `${field} says what to write`);
    }
    assert.match(deviceFields.properties!.role!.description!, /load-balancer, router, client, server, console/, 'the roles the booking workflow knows are named');
    assert.match(deviceFields.properties!.interfaces!.description!, /address\/prefix/);
  });

  test('bed/match and bed/acquire publish the need and the case requirements they parse', () => {
    for (const tool of ['bed/match', 'bed/acquire']) {
      assert.deepEqual(argumentOf(tool, 'need'), publishedSchema(MatchNeedInputSchema), tool);
    }
    // bed/match parses the list as a field of the need, where it has a bound; bed/acquire parses it by itself.
    assert.deepEqual(argumentOf('bed/match', 'case_requirements'), publishedSchema(MatchNeedInputSchema.shape.case_requirements.unwrap()));
    assert.equal((argumentOf('bed/match', 'case_requirements') as { maxItems?: number }).maxItems, 5000);
    assert.deepEqual(argumentOf('bed/acquire', 'case_requirements'), publishedSchema(z.array(CaseRequirementSpecSchema)));
    assert.equal(argumentOf('bed/match', 'need').properties!.devices!.type, 'object', 'devices is role to count, not a list');
    assert.equal('build' in argumentOf('bed/match', 'need').properties!, false, 'the build is target_build');
  });
});

describe('a refusal of an argument names every field that is wrong', () => {
  let server: Awaited<ReturnType<typeof startAutomationPlatformHttp>>;
  let mcp: Awaited<ReturnType<typeof connectAutomationPlatformMcpClient>>;
  before(async () => {
    server = await startAutomationPlatformHttp({ store: new AutomationPlatformStore(), tokens: { [TOKEN]: MEMBER } });
    mcp = await connectAutomationPlatformMcpClient({ mcpUrl: server.mcpUrl, token: TOKEN });
  });
  after(async () => { await mcp?.close(); await server?.close(); });

  const refusal = async (tool: string, args: Record<string, unknown>) => {
    const answer = await mcp.call(tool, args);
    assert.equal(answer.isError, true, tool);
    const body = answer.structuredContent as { code: string; message: string; problems: Array<{ path: string; message: string }>; problems_total: number };
    assert.equal(body.code, 'invalid_parameters');
    assert.match(body.message, /^Invalid parameters: /);
    assert.equal(body.problems_total, body.problems.length);
    // The text names each problem by the same JSON Pointer the data gives, from the root of the tool's arguments.
    for (const problem of body.problems.slice(0, 8)) assert.ok(body.message.includes(`${problem.path} ${problem.message}`), problem.path);
    return { text: body.message, paths: body.problems.map((problem) => problem.path).sort() };
  };

  test('an inventory wrapped in a list of beds: the fields that are missing and the one that is not known', async () => {
    const wrapped = { beds: [{ name: 'bed-new', devices: [{ name: 'lb0', interfaces: [{ family: 'ipv4', address: '192.0.2.20/26' }] }] }], jump_host: '192.0.2.50' };
    const { text, paths } = await refusal('bed/register', { inventory: wrapped });
    assert.deepEqual(paths, ['/inventory/bed_id', '/inventory/beds', '/inventory/capabilities', '/inventory/devices', '/inventory/gateway_endpoint', '/inventory/schema']);
    assert.match(text, /\/inventory\/schema must be "automation-bed-inventory@1", and was not given/);
    assert.match(text, /\/inventory\/beds is not a field of this tool/);
  });

  test('device fields under other names: each device field by its place', async () => {
    const renamed = { ...inventory('bed-new'), devices: [{ name: 'lb0', role: 'load-balancer', ipv4: ['192.0.2.20/26'], profile_name: 'lb0-profile' }] };
    const { text, paths } = await refusal('bed/register', { inventory: renamed });
    assert.deepEqual(paths, ['/inventory/devices/0/dispatch_target', '/inventory/devices/0/health', '/inventory/devices/0/interfaces', '/inventory/devices/0/ipv4', '/inventory/devices/0/management_ip', '/inventory/devices/0/profile_name']);
    assert.match(text, /\/inventory\/devices\/0\/health must be "healthy" or "degraded" or "unreachable" or "unknown"/);
  });

  test('no inventory, and an inventory that is not an object', async () => {
    assert.match((await refusal('bed/register', {})).text, /^Invalid parameters: \/inventory is required and was not given \(an object\)\.$/);
    assert.match((await refusal('bed/register', { inventory: 'bed-new' })).text, /^Invalid parameters: \/inventory must be an object, and a string was given\.$/);
  });

  test('many problems: eight are named and the rest counted, all of them in the data', async () => {
    const many = { ...inventory('bed-new'), devices: Array.from({ length: 6 }, (_, n) => ({ name: `lb${n}`, role: 'load-balancer' })) };
    const answer = await mcp.call('bed/register', { inventory: many });
    const body = answer.structuredContent as { message: string; problems: unknown[]; problems_total: number };
    assert.equal(body.problems.length, 24);
    assert.equal(body.problems_total, 24);
    assert.match(body.message, /; and 16 more\.$/);
    // The data lists a hundred at most and says how many there are.
    const more = { ...inventory('bed-new'), devices: Array.from({ length: 30 }, (_, n) => ({ name: `lb${n}`, role: 'load-balancer' })) };
    const long = (await mcp.call('bed/register', { inventory: more })).structuredContent as { problems: unknown[]; problems_total: number };
    assert.equal(long.problems.length, 100);
    assert.equal(long.problems_total, 120);
  });

  test('a need written as the booking workflow writes it: devices as a list, the build under another name', async () => {
    assert.deepEqual((await refusal('bed/match', { need: { devices: [{ type: 'load-balancer', count: 2 }] } })).paths, ['/need/devices']);
    assert.match((await refusal('bed/match', { need: { devices: { 'load-balancer': 2 }, build: 'Rel_SYN_10_8_1' } })).text, /\/need\/build is not a field of this tool/);
    assert.deepEqual((await refusal('bed/match', { case_requirements: [{ devices: { client: 0 } }] })).paths, ['/case_requirements/0/autoid', '/case_requirements/0/devices/client']);
    assert.deepEqual((await refusal('bed/match', { need: { devices: { client: 1 } }, case_requirements: [{ devices: { client: 0 } }] })).paths, ['/case_requirements/0/autoid', '/case_requirements/0/devices/client'], 'the same places when a need is given too');
    assert.deepEqual((await refusal('bed/acquire', { bed_id: 'bed-new', need: { devices: [] } })).paths, ['/need/devices']);
    assert.deepEqual((await refusal('bed/acquire', { bed_id: 'bed-new', case_requirements: [{ autoid: '' }] })).paths, ['/case_requirements/0/autoid'], 'the same place as bed/match names');
  });

  test('nothing the caller sent is repeated but the names of fields, and those are clipped: the Hub keeps the text of a refusal in its call log', async () => {
    const secret = 'syn-value-that-must-not-be-kept';
    const answers = [
      await mcp.call('bed/register', { inventory: secret }),
      await mcp.call('bed/register', { inventory: { ...inventory('bed-new'), jump_host: { user: 'synthetic', password: secret }, health: secret, ['k'.repeat(300)]: 1 } }),
      await mcp.call('bed/match', { need: { devices: secret, licenses: [1, secret] } }),
    ];
    for (const answer of answers) {
      assert.equal(answer.isError, true);
      assert.equal(JSON.stringify([answer.content, answer.structuredContent]).includes(secret), false);
    }
    const second = answers[1]!.structuredContent as { message: string; problems: Array<{ path: string; message: string }> };
    assert.ok(second.problems.some((problem) => problem.path === '/inventory/jump_host' && problem.message === 'must be a string, and an object was given'));
    assert.ok(second.problems.some((problem) => problem.path === `/inventory/${'k'.repeat(64)}…`), 'a field name is cut at 64 characters and marked as cut');
    assert.equal(second.message.includes('k'.repeat(65)), false);
  });

  test('an inventory written as the published schema says is registered', async () => {
    const registered = await mcp.call('bed/register', { inventory: inventory('bed-new') });
    assert.equal(registered.isError, false, JSON.stringify(registered.structuredContent));
  });
});

describe('the needs of cases are set against the environments, as the tools take them', () => {
  let server: Awaited<ReturnType<typeof startAutomationPlatformHttp>>;
  let owner: Awaited<ReturnType<typeof connectAutomationPlatformMcpClient>>;
  let colleague: Awaited<ReturnType<typeof connectAutomationPlatformMcpClient>>;
  before(async () => {
    server = await startAutomationPlatformHttp({ store: new AutomationPlatformStore(), tokens: { [TOKEN]: MEMBER, [COLLEAGUE_TOKEN]: COLLEAGUE } });
    owner = await connectAutomationPlatformMcpClient({ mcpUrl: server.mcpUrl, token: TOKEN });
    colleague = await connectAutomationPlatformMcpClient({ mcpUrl: server.mcpUrl, token: COLLEAGUE_TOKEN });
  });
  after(async () => { await owner?.close(); await colleague?.close(); await server?.close(); });

  interface Seen {
    beds: Array<{ bed_id: string; eligible: boolean; occupancy: { holder: string } | null }>;
    capability_gaps: Array<{ bed_id: string; missing_devices: string[]; missing_licenses: string[]; blocked_autoids: string[]; compileable_autoids: string[] }>;
    blocked_autoids: string[];
    compileable_autoids: string[];
  }
  const ask = async (who: typeof owner, tool: string, args: Record<string, unknown> = {}): Promise<{ isError: boolean; text: string; data: Seen }> => {
    const answer = await who.call(tool, args) as { isError?: boolean; content: Array<{ text?: string }>; structuredContent?: unknown };
    return { isError: answer.isError === true, text: answer.content[0]?.text ?? '', data: answer.structuredContent as Seen };
  };
  /** An environment with one device for each entry: its role and, where it matters, its model. */
  const environment = (bedId: string, devices: ReadonlyArray<readonly [role: string, model?: string]>, licenses: string[] = []): AutomationBedInventory => ({
    ...inventory(bedId),
    devices: devices.map(([role, model], at) => ({ name: `${role}-${at}`, role, ...(model === undefined ? {} : { model }), management_ip: `192.0.2.${30 + at}`, interfaces: [`192.0.2.${30 + at}/26`], dispatch_target: role === 'load-balancer', health: 'healthy' as const })),
    capabilities: { labels: {}, licenses },
  });

  test('a case goes by the number and the model of the devices, each kind by itself, in both ways of writing a model; a case that asks for no model is not refused for one', async () => {
    const others = [['router', 'model-r'], ['client', 'model-c'], ['server', 'model-s']] as const;
    for (const model of ['a', 'b']) {
      const registered = await ask(owner, 'bed/register', { inventory: environment(`bed-model-${model}`, [['load-balancer', `model-${model}`], ...others]) });
      assert.equal(registered.isError, false, registered.text);
    }
    const cases: Array<{ autoid: string; devices: Record<string, number>; model?: string }> = [
      { autoid: 'SINGLE', devices: { 'load-balancer': 1, client: 1, server: 1 } },
      { autoid: 'HA-PAIR', devices: { 'load-balancer': 2, client: 1, server: 1 } },
      { autoid: 'ROUTED', devices: { 'load-balancer': 1, router: 1 } },
      { autoid: 'ASKS-MODEL-A', devices: { 'load-balancer': 1, client: 1 }, model: 'model-a' },
      { autoid: 'ASKS-MODEL-B', devices: { 'load-balancer': 1, client: 1 }, model: 'model-b' },
      { autoid: 'ASKS-MODEL-OF-ROUTER', devices: { 'load-balancer': 1 }, model: 'model-r' },
    ];
    // The model of the load balancer: beside the count of each role, or in a list of role, model and count.
    const forms = {
      models: cases.map(({ autoid, devices, model }) => ({ autoid, devices, ...(model === undefined ? {} : { models: { 'load-balancer': model } }) })),
      device_models: cases.map(({ autoid, devices, model }) => {
        if (model === undefined) return { autoid, devices };
        const { 'load-balancer': count, ...rest } = devices;
        return { autoid, devices: rest, device_models: [{ role: 'load-balancer', model, count }] };
      }),
    };
    for (const [form, case_requirements] of Object.entries(forms)) {
      const matched = await ask(owner, 'bed/match', { case_requirements });
      assert.equal(matched.isError, false, matched.text);
      assert.deepEqual(matched.data.capability_gaps.map((gap) => [gap.bed_id, gap.compileable_autoids, gap.blocked_autoids]), [
        ['bed-model-a', ['SINGLE', 'ROUTED', 'ASKS-MODEL-A'], ['HA-PAIR', 'ASKS-MODEL-B', 'ASKS-MODEL-OF-ROUTER']],
        ['bed-model-b', ['SINGLE', 'ROUTED', 'ASKS-MODEL-B'], ['HA-PAIR', 'ASKS-MODEL-A', 'ASKS-MODEL-OF-ROUTER']],
      ], form);
    }
  });

  test('a licence or a device that is missing is named, nothing is booked before he decides, and he goes on with the cases that can run or after the environment is completed', async () => {
    const bed_id = 'bed-small';
    const devices = [['dut'], ['dut'], ['client'], ['server']] as const;
    assert.equal((await ask(owner, 'bed/register', { inventory: environment(bed_id, devices, ['LIC_SSL', 'LIC_HTTP2']) })).isError, false);
    assert.equal((await ask(owner, 'bed/share', { bed_id, target_kind: 'user', target_id: COLLEAGUE.user_id, op: 'grant' })).isError, false);
    const holder = async (): Promise<string | null | undefined> => {
      const seen = (await ask(colleague, 'bed/list')).data.beds.find((bed) => bed.bed_id === bed_id);
      return seen === undefined ? undefined : seen.occupancy?.holder ?? null;
    };

    const licences = await ask(colleague, 'bed/match', { need: { licenses: ['LIC_SSL', 'LIC_WAF'] } });
    assert.equal(licences.isError, false, licences.text);
    assert.equal(licences.data.beds[0]!.eligible, false);
    assert.deepEqual(licences.data.capability_gaps[0]!.missing_licenses, ['LIC_WAF'], 'the licence that is there is not called missing');
    const unlicensed = await ask(colleague, 'bed/acquire', { bed_id, need: { licenses: ['LIC_WAF'] } });
    assert.equal(unlicensed.isError, true);
    assert.match(unlicensed.text, /LIC_WAF/);
    assert.equal(await holder(), null, 'nothing is booked');

    const case_requirements = [
      { autoid: 'TC-1', devices: { dut: 1 }, licenses: ['LIC_HTTP2'] },
      { autoid: 'TC-2', devices: { dut: 3 } },
      { autoid: 'TC-3', devices: { client: 1 }, licenses: ['LIC_WAF'] },
      { autoid: 'TC-4', devices: { client: 1, server: 1 } },
    ];
    const told = await ask(colleague, 'bed/match', { need: { case_requirements } });
    assert.equal(told.isError, false, told.text);
    const gap = told.data.capability_gaps[0]!;
    assert.deepEqual([gap.compileable_autoids, gap.blocked_autoids, gap.missing_licenses], [['TC-1', 'TC-4'], ['TC-2', 'TC-3'], ['LIC_WAF']]);
    assert.ok(gap.missing_devices.some((line) => line.includes('dut')), gap.missing_devices.join('; '));

    const undecided = await ask(colleague, 'bed/acquire', { bed_id, case_requirements });
    assert.equal(undecided.isError, true, 'some cases cannot run and he has not decided');
    assert.match(undecided.text, /that can run/);
    assert.match(undecided.text, /add what is missing/);
    assert.equal(await holder(), null, 'nothing is booked');

    const partial = await ask(colleague, 'bed/acquire', { bed_id, case_requirements, allow_partial_cases: true });
    assert.equal(partial.isError, false, partial.text);
    assert.deepEqual([partial.data.compileable_autoids, partial.data.blocked_autoids], [['TC-1', 'TC-4'], ['TC-2', 'TC-3']]);
    assert.equal(await holder(), COLLEAGUE.display_name);
    assert.equal((await ask(colleague, 'bed/release', { bed_id })).isError, false);

    const completed = await ask(owner, 'bed/register', { inventory: environment(bed_id, [...devices, ['dut']], ['LIC_SSL', 'LIC_HTTP2', 'LIC_WAF']) });
    assert.equal(completed.isError, false, completed.text);
    const fits = await ask(colleague, 'bed/match', { need: { case_requirements } });
    assert.deepEqual(fits.data.capability_gaps, [], 'nothing is missing any more');
    assert.equal(fits.data.beds[0]!.eligible, true);
    const booked = await ask(colleague, 'bed/acquire', { bed_id, case_requirements });
    assert.equal(booked.isError, false, booked.text);
  });

  test('a device that does not answer when the environment is checked again is named, with the owner who has it repaired', async () => {
    const bed_id = 'bed-broken';
    assert.equal((await ask(owner, 'bed/register', { inventory: environment(bed_id, [['dut'], ['client']]) })).isError, false);
    assert.equal((await ask(owner, 'bed/share', { bed_id, target_kind: 'user', target_id: COLLEAGUE.user_id, op: 'grant' })).isError, false);
    const devices = (reachable: boolean) => [['dut', '192.0.2.30', true], ['client', '192.0.2.31', reachable]].map(([role, management_ip, answers], at) => ({ name: `${role}-${at}`, role, management_ip, reachable: answers }));
    const well = await ask(colleague, 'bed/recheck', { bed_id, probe: { devices: devices(true) } });
    assert.equal(well.isError, false, well.text);
    const broken = await ask(colleague, 'bed/recheck', { bed_id, probe: { devices: devices(false) } });
    assert.equal(broken.isError, true);
    assert.ok(broken.text.includes('client-1') && broken.text.includes(MEMBER.display_name), broken.text);
  });
});

test('a problem the wording has no sentence for still names its field', () => {
  const parsed = z.strictObject({ at: z.string().regex(/^[a-z]+$/) }).safeParse({ at: 'A1' });
  assert.equal(parsed.success, false);
  if (!parsed.success) assert.deepEqual(argumentProblems(parsed.error, { at: 'A1' }), [{ path: '/at', message: 'does not fit what the inputSchema says of this field' }]);
});
