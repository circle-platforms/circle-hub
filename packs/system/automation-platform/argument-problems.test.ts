// A tool tells a model the shape of what it takes, and a refusal names every field that is wrong. Before, bed/register published
// its inventory as a bare object and refused with one sentence that named nothing: a model wrote five shapes in a row from
// what it could see of other documents, and each got the same answer.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { z } from 'zod';
import { argumentProblems, publishedSchema } from './argument-problems.ts';
import { AUTOMATION_PLATFORM_TOOL_DEFINITIONS, connectAutomationPlatformMcpClient, startAutomationPlatformHttp } from './mcp-server.ts';
import { AutomationPlatformStore } from './store.ts';
import { AutomationBedInventorySchema, CaseRequirementSpecSchema, MatchNeedInputSchema, type AutomationBedInventory, type CallerIdentity } from './types.ts';

const MEMBER: CallerIdentity = { user_id: 'usr_syn_a', display_name: '成员甲', teams: [], is_admin: false };
const TOKEN = 'syn-ap-token-member-a';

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
    assert.match(body.message, /^参数无效：/);
    assert.match(body.message, /请按 tools\/list 里这个工具的 inputSchema 改正后重试。$/);
    assert.equal(body.problems_total, body.problems.length);
    // The text names each problem by the same JSON Pointer the data gives, from the root of the tool's arguments.
    for (const problem of body.problems.slice(0, 8)) assert.ok(body.message.includes(`${problem.path} ${problem.message}`), problem.path);
    return { text: body.message, paths: body.problems.map((problem) => problem.path).sort() };
  };

  test('an inventory wrapped in a list of beds: the fields that are missing and the one that is not known', async () => {
    const wrapped = { beds: [{ name: 'bed-new', devices: [{ name: 'lb0', interfaces: [{ family: 'ipv4', address: '192.0.2.20/26' }] }] }], jump_host: '192.0.2.50' };
    const { text, paths } = await refusal('bed/register', { inventory: wrapped });
    assert.deepEqual(paths, ['/inventory/bed_id', '/inventory/beds', '/inventory/capabilities', '/inventory/devices', '/inventory/gateway_endpoint', '/inventory/schema']);
    assert.match(text, /\/inventory\/schema 只能写 "automation-bed-inventory@1"，这次没有给出/);
    assert.match(text, /\/inventory\/beds 是不认识的字段/);
  });

  test('device fields under other names: each device field by its place', async () => {
    const renamed = { ...inventory('bed-new'), devices: [{ name: 'lb0', role: 'load-balancer', ipv4: ['192.0.2.20/26'], profile_name: 'lb0-profile' }] };
    const { text, paths } = await refusal('bed/register', { inventory: renamed });
    assert.deepEqual(paths, ['/inventory/devices/0/dispatch_target', '/inventory/devices/0/health', '/inventory/devices/0/interfaces', '/inventory/devices/0/ipv4', '/inventory/devices/0/management_ip', '/inventory/devices/0/profile_name']);
    assert.match(text, /\/inventory\/devices\/0\/health 只能写 "healthy"、"degraded"、"unreachable"、"unknown"/);
  });

  test('no inventory, and an inventory that is not an object', async () => {
    assert.match((await refusal('bed/register', {})).text, /^参数无效：\/inventory 必填，这次没有给出（对象）。/);
    assert.match((await refusal('bed/register', { inventory: 'bed-new' })).text, /^参数无效：\/inventory 要写成对象，这次给的是字符串。/);
  });

  test('many problems: eight are named and the rest counted, all of them in the data', async () => {
    const many = { ...inventory('bed-new'), devices: Array.from({ length: 6 }, (_, n) => ({ name: `lb${n}`, role: 'load-balancer' })) };
    const answer = await mcp.call('bed/register', { inventory: many });
    const body = answer.structuredContent as { message: string; problems: unknown[]; problems_total: number };
    assert.equal(body.problems.length, 24);
    assert.equal(body.problems_total, 24);
    assert.match(body.message, /；还有 16 处。/);
    // The data lists a hundred at most and says how many there are.
    const more = { ...inventory('bed-new'), devices: Array.from({ length: 30 }, (_, n) => ({ name: `lb${n}`, role: 'load-balancer' })) };
    const long = (await mcp.call('bed/register', { inventory: more })).structuredContent as { problems: unknown[]; problems_total: number };
    assert.equal(long.problems.length, 100);
    assert.equal(long.problems_total, 120);
  });

  test('a need written as the booking workflow writes it: devices as a list, the build under another name', async () => {
    assert.deepEqual((await refusal('bed/match', { need: { devices: [{ type: 'load-balancer', count: 2 }] } })).paths, ['/need/devices']);
    assert.match((await refusal('bed/match', { need: { devices: { 'load-balancer': 2 }, build: 'Rel_SYN_10_8_1' } })).text, /\/need\/build 是不认识的字段/);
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
    assert.ok(second.problems.some((problem) => problem.path === '/inventory/jump_host' && problem.message === '要写成字符串，这次给的是对象'));
    assert.ok(second.problems.some((problem) => problem.path === `/inventory/${'k'.repeat(64)}…`), 'a field name is cut at 64 characters and marked as cut');
    assert.equal(second.message.includes('k'.repeat(65)), false);
  });

  test('an inventory written as the published schema says is registered', async () => {
    const registered = await mcp.call('bed/register', { inventory: inventory('bed-new') });
    assert.equal(registered.isError, false, JSON.stringify(registered.structuredContent));
  });
});

test('a problem the wording has no sentence for still names its field', () => {
  const parsed = z.strictObject({ at: z.string().regex(/^[a-z]+$/) }).safeParse({ at: 'A1' });
  assert.equal(parsed.success, false);
  if (!parsed.success) assert.deepEqual(argumentProblems(parsed.error, { at: 'A1' }), [{ path: '/at', message: '不符合 inputSchema 对这个字段的要求' }]);
});
