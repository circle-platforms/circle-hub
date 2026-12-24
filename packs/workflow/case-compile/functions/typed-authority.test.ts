import {parseProfile} from './profile.ts';
// R5: signature metadata and local roles do not establish original parameter types or authorized effects.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { checkContractShape, checkAddresses, checkExpectedSources } from './checks.ts';
import { generateWorkbook } from './generate.ts';
import checkWorkbook from './workbook.ts';
import checkDispatch from './dispatch-policy.ts';
import { generationFixture } from '../testing/workbook.ts';
import { workbookCheckInput } from '../testing/workbook-model.ts';
import { goodData, subjectOf, COMMAND_CATALOG, COMMAND_IDENTITIES, LEGACY_CONTRACT_DOC, LEGACY_PROFILE_DOC, PROFILE_DOC, contractOf, bedsOf, withSubjectDocs } from './test-support.ts';
import type { Outcome } from './text.ts';
import { valueProblem, type ValueType } from './typed-contract.ts';
import { typedAuthorityGaps } from './typed-authority.ts';
import { readSlots, type PlanSlots } from './slots.ts';
import type { DestructiveCommands, RuntimeContract } from './runtime-contract.ts';
import type { RuntimeProfile } from './profile.ts';
import { planCommands } from './plan-commands.ts';
import { catalogFor } from '../testing/command-catalog.ts';
import { cellFixture, cellPlan } from '../testing/blocks.ts';
import { saidToBoth } from '../testing/both-readers.ts';

const frozen = JSON.parse(readFileSync(new URL('../testing/legacy-untyped-workbook.json', import.meta.url), 'utf8')) as { base64: string; sha256: string };
const legacyBytes = Buffer.from(frozen.base64, 'base64');
const missingAuthority = (outcomes: Outcome[]) => {
  assert.ok(outcomes.some(outcome => outcome.verdict === 'inconc' && outcome.reason === 'missing_input' && typeof outcome.missing === 'string' && outcome.missing.length > 0), JSON.stringify(outcomes));
  assert.ok(outcomes.every(outcome => outcome.verdict !== 'pass'), 'absence of typed facts cannot support a release');
};
for (const [name, check] of [['contract_methods', checkContractShape], ['bed_addresses', checkAddresses], ['expected_grounded', checkExpectedSources]] as const) {
  test(`signature-only legacy authority leaves ${name} unchecked with a missing-input recovery`, () => missingAuthority(check(subjectOf(goodData(),{contractDoc:LEGACY_CONTRACT_DOC,profileDoc:LEGACY_PROFILE_DOC}))));
}
test('the client generator refuses signature-only authority despite reviewed local roles', () => {
  const recipe=generationFixture(),contract=contractOf(LEGACY_CONTRACT_DOC),profile=parseProfile(LEGACY_PROFILE_DOC,contract,bedsOf());assert.ok(profile.ok);if(profile.ok)assert.throws(()=>generateWorkbook({...recipe,contract,profile:profile.profile}));
});
test('a frozen legacy workbook cannot acquire verification or dispatch support', () => {
  assert.equal(createHash('sha256').update(legacyBytes).digest('hex'), frozen.sha256, 'the historical fixture is not rewritten');
  const input = withSubjectDocs(workbookCheckInput(legacyBytes), { contract: LEGACY_CONTRACT_DOC, profile: LEGACY_PROFILE_DOC });
  missingAuthority(checkWorkbook(input));
  missingAuthority(checkDispatch(input));
});

test('each value that does not fit its declared type is refused in the words of both readers', () => {
  const type = (catalog_type: string | undefined, more: Partial<ValueType> = {}) => ({ declaration: { name: 't', catalog_type, declaration: 'd', grammar: 'g' }, ...more }) as unknown as ValueType;
  const cases: Array<[ValueType, unknown, string]> = [
    [type(undefined), 'x', '类型未声明'],
    [type('int', { address_kind: 'ipv4_prefix' }), '2x', '前缀不是完整十进制字段'],
    [type('ipv4', { address_kind: 'ipv4' }), 'x', '不符合已声明地址类型'],
    [type('mask', { address_kind: 'mask' }), '192.0.2.1', '掩码不连续'],
    [type('int'), '1.5', '不是声明的十进制安全整数'],
    [type('port'), '70000', '整数超出声明范围'],
    [type('string'), 5, '声明的文字参数不是字符串'],
    [type('enum', { values: ['on'] }), 'up', '不在已声明枚举中'],
    [type('keyword', { literal: 'all' }), 'any', '不等于声明字面量'],
    [type('string', { maxLength: 2 }), 'abc', '文字长度超出声明范围'],
    [type('string', { pattern: '^[a-z]+$' }), 'A', '不符合声明的文字形状'],
    [type('hostname'), '192.0.2.1', 'hostname 不能代替已声明 IP 类型'],
    [type('hostname'), '-a', '不符合声明的 DNS 标签语法'],
    [type('some-other-type'), 'x', '未实现该声明类型的完整检查'],
  ];
  saidToBoth(cases.map(([declared, value]) => valueProblem(declared, value)!), cases.map((row) => row[2]));
  assert.equal(valueProblem(type('hostname'), '192.0.2.1')!.english, 'the parameter is declared as a hostname, and the value is an IP address');
});

test('each fact that the contract, the profile or the case lacks for a call is said to both readers', () => {
  const line = COMMAND_IDENTITIES[0]!, address = { ...line, path: '/commands/widget/peer', signature: `${line.signature.slice(0, line.signature.lastIndexOf('/'))}/peer`, parameters: [{ position: 0, name: 'peer', raw: '192.0.2.10', type: { ...line.parameters[0]!.type, name: 'IPADDR', catalog_type: 'ipv4' }, parsed: { kind: 'address', value: { kind: 'ipv4', value: '192.0.2.10' } } }] } as unknown as typeof line;
  type World = { contract: RuntimeContract; profile: RuntimeProfile; slots: PlanSlots; authority: NonNullable<RuntimeContract['enabled'][number]['authority']>; call: RuntimeProfile['allowed'][number]; checks: NonNullable<RuntimeContract['enabled'][number]['authority']> };
  const gapsOf = (change: (world: World) => void, known?: unknown, catalog: unknown = COMMAND_CATALOG) => {
    const contract = contractOf(), read = parseProfile(PROFILE_DOC, contract, bedsOf()); assert.ok(read.ok);
    const slots = goodData(); slots.steps = [slots.steps[0]!];
    const authorityOf = (object: string, method: string) => contract.enabled.find((entry) => entry.object === object && entry.method === method)!.authority!;
    const assertions = read.profile.allowed.find((call) => Object.values(call.parameters).includes('literal_assertion'))!;
    change({ contract, profile: read.profile, slots, authority: authorityOf('widget-seat', 'configure'), call: read.profile.allowed.find((call) => call.object === 'widget-seat' && call.method === 'configure')!, checks: authorityOf(assertions.object, assertions.method) });
    return typedAuthorityGaps(contract, read.profile, slots, known, catalog).filter((gap) => gap.document === 'contract');
  };
  assert.deepEqual(gapsOf(() => {}), []);
  const lost = (world: World, object: string) => { for (const entry of world.contract.enabled) if (entry.object === object) entry.authority = null; };
  saidToBoth(gapsOf((world) => lost(world, 'widget-seat')), ['缺 runtime-contract@2 的类型、角色闭集、效果表和来源引用；旧合约一律未检查']);
  saidToBoth(gapsOf(({ call }) => { call.unsupplied = ['line']; }), ['参数 line 已声明永不传入']);
  saidToBoth(gapsOf(({ authority }) => { delete authority.parameters.line; }), ['参数 line 的原合约类型与角色未声明']);
  saidToBoth(gapsOf(({ call }) => { call.parameters.line = 'host_shell'; }), ['参数 line 的配置角色不等于合约闭集声明']);
  saidToBoth(gapsOf(({ authority }) => { delete authority.roles.device_cli!.bed_member; authority.parameters.line!.type = { declaration: { name: 't', catalog_type: 'ipv4', declaration: 'd', grammar: 'g' }, address_kind: 'ipv4' } as ValueType; }), ['地址角色缺 bed_member 用途声明', '不符合已声明地址类型']);
  saidToBoth(gapsOf(() => {}, [{}]), ['用例声明身份结构未检查；修正 case_index 的明确声明后重检']);
  saidToBoth(gapsOf(() => {}, [address]), ['自动化用例的命令与测试用例明确声明的命令身份不一致（已计入显式类型化替换）']);
  const none: DestructiveCommands = { source: 'fixture/destructive.json', sha256: 'e'.repeat(64), exact: [], prefixes: [], segments: [] };
  const banned = (hit: string) => `破坏性命令不派发：${line.path} 命中执行器合约的破坏性命令声明（${hit}；来源 fixture/destructive.json@${'e'.repeat(12)}，同参考实现的禁令）。测试环境是共享的，用例不重启、不关机、不整机清配；改用对象级的配置，用 no 形式撤销`;
  const hits: Array<[Partial<DestructiveCommands>, string, string]> = [[{ exact: [line.path] }, `命令 ${line.path}`, `the command ${line.path}`], [{ prefixes: ['/commands/widget'] }, '/commands/widget 及其下的命令', '/commands/widget and the commands under it'], [{ segments: ['health'] }, '路径段 health', 'the path segment health']];
  for (const [declared, hit, english] of hits) {
    const gaps = gapsOf(({ contract }) => { contract.destructive = { ...none, ...declared }; });
    saidToBoth(gaps, [banned(hit)]); assert.ok(gaps[0]!.english!.includes(`as destructive (${english}; source fixture/destructive.json@`), gaps[0]!.english);
  }
  const outside = '完整命令身份不在合约声明范围与逐条允许集合的交集';
  saidToBoth(gapsOf(({ authority }) => { for (const effect of authority.effects) effect.commands = []; }), [`${outside}；合约也没有破坏性命令声明，设备命令不能按命令树放行`]);
  saidToBoth(gapsOf(({ contract, authority }) => { contract.destructive = { ...none, segments: ['reboot'] }; for (const effect of authority.effects) { delete effect.commands; effect.command_scope = ['/commands/other']; } }), [outside]);
  saidToBoth(gapsOf(({ slots, authority }) => { slots.steps[0]!.args = ['widget peer 192.0.2.10']; authority.roles.peer = { source: 'd' }; for (const effect of authority.effects) { delete effect.commands; effect.command_scope = ['/commands/widget']; effect.command_roles = [{ signature: address.signature, position: 0, role: 'peer' }]; } }, undefined, catalogFor([address])), ['命令参数位置 0 的合约角色 peer 缺 bed_member 用途声明']);
  saidToBoth(gapsOf((world) => { const at = world.contract.enabled.find((entry) => entry.authority === world.checks)!; at.authority = null; }), ['断言方法缺类型、角色或效果依据']);
  saidToBoth(gapsOf(({ checks }) => { for (const parameter of Object.values(checks.parameters)) if (parameter.role === 'literal_assertion') parameter.role = 'wait'; }), ['断言角色不等于原合约声明']);
  saidToBoth(gapsOf(({ checks }) => { for (const parameter of Object.values(checks.parameters)) if (parameter.role === 'literal_assertion') parameter.type = { ...parameter.type, maxLength: 1 }; }), ['文字长度超出声明范围']);
});

test('a command with a selected cell that the contract allows only with listed values is said to both readers', () => {
  const f = cellFixture(), parsed = readSlots(cellPlan()); assert.ok(parsed.ok);
  const listed = planCommands(f.contract, f.profile, { ...goodData(), steps: [{ object: f.profile.seats[0]!.object, method: 'command', args: ['demo set 5'], keywords: {} }] }, f.catalog).identities;
  for (const entry of f.contract.enabled) for (const effect of entry.authority?.effects ?? []) if (effect.command_scope) effect.commands = [...listed];
  const gaps = typedAuthorityGaps(f.contract, f.profile, parsed.slots, undefined, f.catalog, [], f.manifest_sha256).filter((gap) => gap.verdict === 'inconc');
  saidToBoth(gaps, ['效果只允许逐条完整值，单格模板的实际值尚未取得']);
});
