import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entry, runtimeDocument, profileDocument, signRuntime } from '../testing/runtime.ts';
import { documents, session } from '../testing/managed.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { parseRuntimeContract, runtimeDigest } from './runtime-contract.ts';
import { jobSeconds, parseProfile } from './profile.ts';
import { bedsOf, contractOf, LEGACY_CONTRACT_DOC, MANIFEST_DOC, PROFILE_DOC } from './test-support.ts';
import { saidToBoth } from '../testing/both-readers.ts';
const read = parseRuntimeContract(runtimeDocument()); if (!read.ok) throw new Error('fixture');
const contract = read.contract;
test('profile binds the runtime version, workbook literals, seats and allowed parameter roles', () => {
  const result = parseProfile(profileDocument(), contract, bedsOf()); assert.equal(result.ok, true, JSON.stringify(result));
});
for (const [name, mutate] of Object.entries({
  version: (v: any) => { v.runtime.minimum_version = 'another-runtime'; }, seat: (v: any) => { v.seats[0].device = 'absent'; }, host: (v: any) => { v.hosts[0].device = 'absent'; },
  allowed: (v: any) => { v.allowed[0].method = 'hidden'; }, role: (v: any) => { v.allowed[0].parameters.line = 'unknown-role'; },
  ordinal: (v: any) => { v.seats[0].ordinal = -1; }, header: (v: any) => { v.workbook.header.pop(); }, pattern: (v: any) => { v.workbook.autoid_pattern = '['; }, synthetic: (v: any) => { delete v.synthetic; },
})) test(`whole-profile refusal with pointer: ${name}`, () => {
  const raw = profileDocument(); mutate(raw); const result = parseProfile(raw, contract, bedsOf()); assert.equal(result.ok, false); if (!result.ok) assert.ok(result.problems.every((p) => p.pointer.startsWith('/') && p.fix.length));
});
test('profile lists all independent problems in one refusal', () => {
  const raw = profileDocument(); raw.seats[0].device = 'missing'; raw.runtime.minimum_version = 'another-runtime'; raw.allowed[0].parameters.line = 'missing';
  const result = parseProfile(raw, contract, bedsOf()); assert.equal(result.ok, false); if (!result.ok) assert.ok(result.problems.length >= 3);
});
test('a runtime key the profile shape does not define is refused with its pointer', () => {
  const raw = profileDocument() as unknown as { runtime: Record<string, unknown> };
  raw.runtime.contract_sha256 = contract.pinned.identity;
  raw.runtime['a/b'] = 'x';
  const result = parseProfile(raw, contract, bedsOf()); assert.equal(result.ok, false);
  if (!result.ok) assert.deepEqual(result.problems.map((p) => p.pointer), ['/runtime/contract_sha256', '/runtime/a~1b']);
});
test('a signature name matching an object prototype member retains its declared role', () => {
  const raw = runtimeDocument(); raw.entries[0].signature.parameters[0].name = '__proto__'; raw.entries[0].signature.required[0] = '__proto__';
  const signed = { ...raw, contract_sha256: '' }; signed.contract_sha256 = runtimeDigest(signed);
  const parsed = parseRuntimeContract(signed); assert.ok(parsed.ok); if (!parsed.ok) return;
  const profile = profileDocument(signed); profile.allowed[0].parameters = JSON.parse('{"__proto__":"device_cli"}');
  const result = parseProfile(profile, parsed.contract, bedsOf()); assert.ok(result.ok); if (result.ok) assert.equal(Object.getOwnPropertyDescriptor(result.profile.allowed[0].parameters, '__proto__')?.value, 'device_cli');
});
test('device count is an explicit precheck fact and folded methods must be allowed', () => {
  const raw = profileDocument(); raw.device_count = 0;
  assert.equal(parseProfile(raw, contract, bedsOf()).ok, false);
  raw.device_count = 2; raw.fold_newlines = [{ object: 'widget-seat', method: 'configure' }];
  assert.equal(parseProfile(raw, contract, bedsOf()).ok, true);
  raw.fold_newlines.push({ object: 'widget-seat', method: 'missing' });
  assert.equal(parseProfile(raw, contract, bedsOf()).ok, false);
});

// ---- the two-argument checkpoints' `result` (the case-compile-real-contract task) ----
/** A contract whose assertion method is a two-argument checkpoint: required `result` (the executor provides the previous
 *  step's return) and required `expected` (the literal expectation). */
function checkpointDocuments() {
  const contractDoc = runtimeDocument();
  contractDoc.entries[2] = { ...contractDoc.entries[2], dispatch: 'checkpoint_two_argument', signature: { parameters: [
    { name: 'result', kind: 'positional_or_keyword', required: true, default: null },
    { name: 'expected', kind: 'positional_or_keyword', required: true, default: null },
  ], required: ['result', 'expected'], optional: [], text: '(result, expected)' } };
  const signed = signRuntime(contractDoc as unknown as Record<string, unknown>);
  const profileDoc = profileDocument(signed as unknown as ReturnType<typeof runtimeDocument>);
  delete (profileDoc as Record<string, unknown>).denied;
  (profileDoc.allowed[2] as Record<string, unknown>).parameters = { result: 'executor_return', expected: 'literal_assertion' };
  return { signed, profileDoc };
}
test("a two-argument checkpoint passes with result configured executor_return: the executor provides the previous return, not the model", () => {
  const { signed, profileDoc } = checkpointDocuments();
  const parsed = parseRuntimeContract(signed); assert.ok(parsed.ok); if (!parsed.ok) return;
  const result = parseProfile(profileDoc, parsed.contract, bedsOf());
  assert.equal(result.ok, true, JSON.stringify(result)); if (!result.ok) return;
  assert.equal(result.profile.digest, parsed.contract.pinned.identity);
});
test('the same checkpoint without the executor role on result is refused, and an unknown role stays refused', () => {
  const { signed, profileDoc } = checkpointDocuments();
  const parsed = parseRuntimeContract(signed); assert.ok(parsed.ok); if (!parsed.ok) return;
  const noRole = structuredClone(profileDoc); delete (noRole.allowed[2] as { parameters: Record<string, unknown> }).parameters.result;
  const refused = parseProfile(noRole, parsed.contract, bedsOf());
  assert.equal(refused.ok, false); if (!refused.ok) assert.ok(refused.problems.some((p) => p.pointer === '/allowed'));
  const unknown = structuredClone(profileDoc); ((unknown.allowed[2] as unknown as { parameters: Record<string, string> }).parameters).result = 'model_writes';
  assert.equal(parseProfile(unknown, parsed.contract, bedsOf()).ok, false);
});

import {bedFacts,triggerTypesOf} from './bed.ts';
test('an explicit empty trigger declaration stays empty instead of regaining the default set',()=>{
 const result=parseProfile({...profileDocument(),trigger_types:[]},contract,bedsOf());assert.ok(result.ok,JSON.stringify(result));
 const types=triggerTypesOf(result.profile.trigger_types);assert.equal(types.size,0);
 assert.deepEqual(bedFacts(bedsOf()[0],types).listeners,[]);
});
test('profile trigger types must narrow the pack declaration rather than silently losing unsupported types',()=>{
 const result=parseProfile({...profileDocument(),trigger_types:['load-balancer']},contract,bedsOf());assert.ok(!result.ok);
 assert.ok(result.problems.some(problem=>problem.pointer==='/trigger_types'));
});

// ---- what is wrong with a profile, for the people of the Hub and for the writer of a plan ----
const call = (method = 'configure', more: object = {}) => ({ object: 'widget-seat', method, parameters: { line: 'device_cli' }, ...more });
const BROKEN: Record<string, [(p: any) => unknown, Array<[string, string]>]> = {
  shapes: [(p) => Object.assign(p, { schema: 'x', synthetic: 'no', trigger_types: ['x'], runtime: { minimum_version: 'x', certification: {}, extra: 1 }, device_count: 0, bed: 'nowhere',
    workbook: { sheet: '', identity_marker: 'M', range_name: 'R', header: [], closing_row: [], template: {}, autoid_pattern: '[' }, seats: 'x', managed_seats: 'x', hosts: 'x', allowed: 'x', block_model: 'x', fold_newlines: 'x', denied: {}, preparation: 'x', responder_services: 'x', execution_contexts: 'x' }), [
    ['/schema', '不是 runtime-profile@1'],
    ['/synthetic', '没有明确的 synthetic 布尔声明'],
    ['/trigger_types', 'trigger_types 必须是无重复的包声明触发类型子集；显式空数组表示没有触发类型'],
    ['/runtime/minimum_version', '运行时版本与执行器规则不符'],
    ['/runtime/certification', '执行要求缺少与执行器规则一致的执行器认证'],
    ['/runtime/extra', '多余字段；运行时一节只写 minimum_version 和 certification'],
    ['/device_count', '缺少只读预检的正整数设备数'],
    ['/bed', '配置的测试环境不在清单里'],
    ['/workbook/sheet', '工作簿格式字面量不是合式的单行文字'],
    ['/workbook/header', '表头必须是九个不同的非空单行文字'],
    ['/workbook/closing_row', '结束行必须是九格文字，至少一格非空'],
    ['/workbook/closing_row', '结束行的 C 只能为空或不等于 1 的安全非负整数'],
    ['/workbook/template', '执行器模板要写成 {sha256, xlsx_base64}'],
    ['/workbook/autoid_pattern', '用例号形状必须是有首尾锚点的正则表达式，最多 200 字符'],
    ['/seats', '没有座位列表'],
    ['/managed_seats', '受管对象与物理设备的绑定须为列表'],
    ['/hosts', '没有主机方法列表'],
    ['/allowed', '允许组合必须是非空列表'],
    ['/block_model', 'block_model 必须是显式布尔声明'],
    ['/allowed', '必须配置唯一的字面断言组合，供生成器从 expects 产生断言'],
    ['/fold_newlines', '折叠换行名单必须是对象和方法组合列表'],
    ['/denied', '拒绝词表已退役；删除该字段，按 runtime-contract@2 的闭集角色、完整命令与效果授权重发'],
    ['/execution_contexts', '执行上下文须为列表'],
    ['/preparation', '测试执行前的调用必须是 1 至 32 项的列表；没有就不写这个字段'],
    ['/responder_services', 'responder_services 必须是列表'],
  ]],
  seats: [(p) => { p.seats = [5, { object: 'nobody', device: 'nobody', ordinal: -1 }, { object: 'widget-seat', device: 'dut0', ordinal: 7 }]; p.managed_seats = [5, { object: 'widget-host', seat: 'widget-seat', ordinal: 7 }]; }, [
    ['/seats/0', '座位不是对象'],
    ['/seats/1/object', '座位对象不存在或重复'],
    ['/seats/1/device', '座位设备不是测试环境里的被测设备或重复'],
    ['/seats/1/ordinal', '网关序号不是非负整数或重复'],
    ['/seats/2/ordinal', '框架取不到那台设备，这份自动化用例 Excel 不会执行测试：对象 widget-seat 的零基序号 7 超出 load-balancer 容量 2'],
    ['/managed_seats/0', '受管对象重复、未声明或未指向物理设备'],
    ['/managed_seats/1', '受管对象、物理设备及序号与执行器声明不一致'],
  ]],
  hosts: [(p) => { p.hosts = [5, { object: 'widget-host', method: 'none', device: 'dut0', ordinal: -1 }, { object: 'widget-host', method: 'shell', device: 'client0', ordinal: 9 }, { object: 'widget-host', method: 'shell', device: 'client0' }]; }, [
    ['/hosts/0', '主机方法不是对象'],
    ['/hosts/1', '主机方法不是执行器规则启用组合'],
    ['/hosts/1/device', '主机方法没有指向测试环境的测试主机'],
    ['/hosts/1/ordinal', '对象序号必须是显式安全非负整数'],
    ['/hosts/2/ordinal', '框架取不到那台设备，这份自动化用例 Excel 不会执行测试：对象 widget-host 的零基序号 9 超出 client 容量'],
    ['/hosts/3', '主机方法重复'],
  ]],
  allowed: [(p) => { p.allowed.push(5, call('none', { parameters: 'x' }), call(), call('credential', { parameters: { nothing: 'x', password: 'wait' } })); p.max_wait_seconds = 0; p.fold_newlines = [5, { object: 'widget-seat', method: 'configure' }, { object: 'widget-seat', method: 'configure' }]; }, [
    ['/allowed/4', '允许组合不是对象'],
    ['/allowed/5', '允许组合不在执行器规则启用集合里'],
    ['/allowed/5', '派发方式缺少可验证角色声明'],
    ['/allowed/5/parameters', '没有参数角色映射对象'],
    ['/allowed/6', '允许组合重复'],
    ['/allowed/7/parameters/nothing', '该派发方式不支持配置的参数角色；不能冒充其他角色'],
    ['/allowed/7/parameters/nothing', '参数不在签名里或是脱敏凭据参数'],
    ['/allowed/7/parameters/nothing', '不认识的参数角色'],
    ['/allowed/7/parameters/password', '参数不在签名里或是脱敏凭据参数'],
    ['/fold_newlines/0', '折叠换行名单必须是本轮允许的组合'],
    ['/fold_newlines/2', '折叠换行组合重复'],
    ['/max_wait_seconds', '等待角色必须配置明确的正整数秒数上限'],
  ]],
  unsupplied: [(p) => { p.allowed[0].unsupplied = 'x'; p.allowed[1].unsupplied = ['command']; }, [
    ['/allowed/0/unsupplied', 'unsupplied 必须是无重复参数名列表'],
    ['/allowed/1/unsupplied', 'unsupplied 含必需、签名外或已定角色的参数'],
  ]],
  roles: [(p) => { p.seats = []; p.allowed.push({ object: 'widget-host', method: 'shell', parameters: { command: 'device_readonly_shell' } }); p.hosts = []; }, [
    ['/allowed/0/parameters/line', '设备命令参数没有匹配的座位'],
    ['/allowed/1/parameters/command', '主机 shell 参数没有匹配的主机方法'],
    ['/allowed/4', '允许组合重复'],
    ['/allowed/4/parameters/command', '设备只读 shell 参数没有匹配的座位'],
  ]],
  assertions: [(p) => { p.allowed = p.allowed.filter((row: any) => row.object !== 'widget-check'); }, [
    ['/allowed', '必须配置唯一的字面断言组合，供生成器从 expects 产生断言'],
  ]],
  'the time of a job': [(p) => { p.job_seconds = 1.5; }, [
    ['/job_seconds', '执行器一次作业的时限必须是正整数秒数；不写时按 2400 秒'],
  ]],
  closing: [(p) => { p.workbook.closing_row = ['E', '', '1', '', '', '', '', '', '']; }, [
    ['/workbook/closing_row', '结束行的 C 只能为空或不等于 1 的安全非负整数'],
  ]],
  preparation: [(p) => { p.preparation = [{ object: 'widget-host', method: 'shell', args: ['x'] }, { object: 'widget-seat', method: 'configure', args: [] }]; }, [
    ['/preparation/0', '测试执行前的调用只写 object、method、args 和 keywords，必须是座位对象上带设备命令参数的允许组合'],
    ['/preparation/1', '测试执行前的调用的 args 必须是非空的单行文字列表，keywords 的值必须是单行文字或整数'],
  ]],
  responders: [(p) => { p.responder_services = [5, { name: 'A', host: 'x' }, { name: 'a', host: 'x' }, { name: 'a', host: 'dut0', ip: 'x' }, { name: 'a', host: 'dut0', target_addresses: [] }, { name: 'a', host: 'dut0', temporary_tls_endpoint: 1 }]; }, [
    ['/responder_services/0', 'responder_services 项只写 name、host 及可选的 ip、target_addresses、temporary_tls_endpoint'],
    ['/responder_services/1/name', '应答者服务名无效或重复'],
    ['/responder_services/2/host', '应答者服务的 host 必须是该测试环境清单里的设备名'],
    ['/responder_services/3/ip', '应答者服务的 ip 必须是合法 IPv4 或 IPv6 地址'],
    ['/responder_services/4/target_addresses', '应答者服务的 target_addresses 必须是至少 1 项的非空单行文字列表'],
    ['/responder_services/5/temporary_tls_endpoint', '应答者服务的 temporary_tls_endpoint 必须是布尔值'],
  ]],
};
for (const [name, [change, problems]] of Object.entries(BROKEN)) test(`what is wrong with a profile is said to both readers: ${name}`, () => {
  const profile = structuredClone(PROFILE_DOC); change(profile);
  const result = parseProfile(profile, contractOf(), bedsOf()); assert.equal(result.ok, false); if (result.ok) return;
  assert.deepEqual(result.problems.map((p) => p.pointer), problems.map(([pointer]) => pointer));
  saidToBoth(result.problems, problems.map(([, chinese]) => chinese));
});
test('how long a job may run on the executor is what the profile says, and 2,400 seconds where it does not', () => {
  const read = (given: object): number => { const result = parseProfile({ ...PROFILE_DOC, ...given }, contractOf(), bedsOf()); assert.ok(result.ok, JSON.stringify(result)); return jobSeconds(result.ok ? result.profile : null); };
  assert.deepEqual([read({}), read({ job_seconds: 10_800 }), jobSeconds({ ...PROFILE_DOC, job_seconds: 10_800 }), jobSeconds(null)], [2_400, 10_800, 10_800, 2_400]);
});
test('the addresses that an environment registers for its cases are written as ranges, and one that is no such address is said to both readers', () => {
  const [bed] = MANIFEST_DOC.beds, beds = bedsOf({ ...MANIFEST_DOC, beds: [{ ...bed, reserved: ['192.0.2.30-192.0.2.31'], devices: [...bed!.devices, { name: 'far', type: 'client', ipv4: ['198.51.100.5/24'], ipv6: [] }] }] });
  const read = (given: object) => parseProfile({ ...PROFILE_DOC, ...given }, contractOf(), beds), taken = (given: object) => { const result = read(given); assert.ok(result.ok, JSON.stringify(result)); return result.ok ? result.profile.case_addresses : null; };
  assert.deepEqual(taken({ case_addresses: ['192.0.2.20-192.0.2.22', '2001:DB8:1:0::1F-2001:db8:1::20'] }), ['192.0.2.20', '192.0.2.21', '192.0.2.22', '2001:db8:1::1f', '2001:db8:1::20'], 'in the notation of the devices');
  assert.deepEqual(taken({ case_addresses: ['192.0.2.20-192.0.2.21', '192.0.2.21-192.0.2.21'] }), ['192.0.2.20', '192.0.2.21'], 'each once');
  assert.deepEqual([taken({}), taken({ case_addresses: [] })], [undefined, undefined]);
  const said = (case_addresses: unknown, wanted: Array<[string, string]>): void => { const result = read({ case_addresses }); assert.equal(result.ok, false); if (result.ok) return; assert.deepEqual(result.problems.map((p) => p.pointer), wanted.map(([pointer]) => pointer)); saidToBoth(result.problems, wanted.map(([, chinese]) => chinese)); };
  said('192.0.2.20-192.0.2.22', [['/case_addresses', 'case_addresses 必须是列表，每项写成 "起始地址-结束地址"']]);
  said([5, '192.0.2.20', '192.0.2.22-192.0.2.20', '192.0.2.20-2001:db8:1::20', '192.0.2.200-192.0.2.201', '192.0.2.60-192.0.2.70', '198.51.100.20-198.51.100.21', '192.0.2.8-192.0.2.12', '192.0.2.88-192.0.2.92', '192.0.2.29-192.0.2.30'], [
    ['/case_addresses/0', '给用例用的地址段 5 不是 "起始地址-结束地址"'],
    ['/case_addresses/1', '给用例用的地址段 192.0.2.20 不是 "起始地址-结束地址"'],
    ['/case_addresses/2', '给用例用的地址段 192.0.2.22-192.0.2.20 的起点大于终点'],
    ['/case_addresses/3', '给用例用的地址段 192.0.2.20-2001:db8:1::20 的地址不是合法的 ipv4 地址'],
    ['/case_addresses/4', '给用例用的地址段 192.0.2.200-192.0.2.201 不在被测设备的一个网段里'],
    ['/case_addresses/5', '给用例用的地址段 192.0.2.60-192.0.2.70 不在被测设备的一个网段里'],
    ['/case_addresses/6', '给用例用的地址段 198.51.100.20-198.51.100.21 不在被测设备的一个网段里'],
    ['/case_addresses/7', '给用例用的地址段 192.0.2.8-192.0.2.12 里的 192.0.2.10 是 dut0 的接口地址'],
    ['/case_addresses/8', '给用例用的地址段 192.0.2.88-192.0.2.92 里的 192.0.2.90 是 server0 的接口地址'],
    ['/case_addresses/9', '给用例用的地址段 192.0.2.29-192.0.2.30 和清单的保留段 192.0.2.30-192.0.2.31 重叠'],
  ]);
  said(['2001:db8:1::1000-2001:db8:1::10ff', '192.0.2.20-192.0.2.20'], [['/case_addresses', '给用例用的地址一共有 257 个，最多 256 个']]);
});
test('what a contract does not let a profile open is said to both readers', () => {
  const said = (contractDoc: object, profile: unknown, wanted: Array<[string, string]>): void => {
    const result = parseProfile(profile, contractOf(contractDoc), bedsOf()); assert.equal(result.ok, false); if (result.ok) return;
    assert.deepEqual(result.problems.map((p) => p.pointer), wanted.map(([pointer]) => pointer)); saidToBoth(result.problems, wanted.map(([, chinese]) => chinese));
  };
  const registry = structuredClone(LEGACY_CONTRACT_DOC); registry.entries[1]!.dispatch = 'execute_registry'; const signed = signRuntime(registry);
  const unread = '这类参数不是可按现有规则检查的命令文字；G 规则和拒绝表不能覆盖其语义';
  said(signed, profileDocument(signed), [['/allowed/1', unread], ['/allowed/1/parameters/command', unread]]);
  const zero = structuredClone(LEGACY_CONTRACT_DOC); zero.entries.push(entry('widget-host', 'zero_fixture')); const signedZero = signRuntime(zero), open = profileDocument(signedZero);
  said(signedZero, { ...open, allowed: [...open.allowed, { object: 'widget-host', method: 'zero_fixture', parameters: {} }] }, [['/allowed/4/reviewed', '零参数方法内部动作没有被参数角色和拒绝表验证']]);
  const checkpoint = checkpointDocuments(), twice = structuredClone(checkpoint.profileDoc); (twice.allowed[2] as { parameters: object }).parameters = { result: 'literal_assertion', expected: 'literal_assertion' };
  said(checkpoint.signed, twice, [['/allowed', '字面断言只能有一个预期结果参数，其他必填参数只能是由执行器提供上一步返回的参数']]);
  const { contractDoc, profileDoc } = documents(), unnamed = documents('unbound');
  const context = '执行上下文需要启用的设备方法、唯一必填设备命令和枚举包含该 id 的必填关键字 context（角色 execution_context）';
  said(unnamed.contractDoc, unnamed.profileDoc, [['/allowed/4/parameters', '受管设备方法必须在执行器规则和测试环境配置中以唯一的 context 参数声明 execution_context 角色'], ['/execution_contexts/0', context], ['/execution_contexts/1', context]]);
  said(contractDoc, { ...profileDoc, preparation: [{ object: session.object, method: session.method, args: ['widget health interval 60'], keywords: { context: session.id } }] }, [['/preparation/0', '工作簿的测试执行前调用不能使用用例的受管会话']]);
  said(contractDoc, { ...profileDoc, runtime: { ...profileDoc.runtime, certification: { initialization_sha256: 'x' } } }, [['/runtime/certification', '执行要求缺少与执行器规则一致的执行器认证'], ['/runtime/certification/initialization_sha256', '工作簿初始化声明与受管环境的准备调用不符']]);
  const link = { object: 'area-reader', seat: session.object, ordinal: 0 }, managed = structuredClone(contractDoc);
  managed.objects.push({ ...managed.objects[0]!, name: link.object }); managed.entries.push({ ...managed.entries.find((row) => row.f === session.method)!, e: link.object });
  const call = { ...profileDoc.allowed.find((row) => row.method === session.method)!, object: link.object };
  said(signTypedRuntime({ ...managed, certification: { ...managed.certification, managed_seats: [link], execution_contexts: [] } }), { ...profileDoc, managed_seats: [link], allowed: [...profileDoc.allowed, call] }, [['/managed_seats', '受管对象的每个调用都需要与执行器规则一致的身份和通道']]);
});
test('a profile that is no object is refused for both readers', () => {
  const result = parseProfile('x', contractOf(), bedsOf()); assert.equal(result.ok, false); if (!result.ok) saidToBoth(result.problems, ['测试环境配置不是对象']);
});
