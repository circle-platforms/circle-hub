// What checks.ts refuses in its own words, said twice: in Chinese to the people who read the Hub, in English to the model that writes the plan.
// Not made here: the texts of other files that checks.ts passes on, and what typedAuthorityGaps refuses before checks.ts comes to it, so that no plan
// shows the words of checks.ts (a call that is not enabled or not open, a parameter without a role, an argument that the signature does not take).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertion, BLOCK_ROOT, call, cellFixture, cellPlan, EXPECTED_REF, fixture, plan } from '../testing/blocks.ts';
import { RECOMPOSE_RUN } from '../testing/late-binding.ts';
import { bothTexts, refusalsOf } from '../testing/two-readers.ts';
import { addressInput, hostInput, signTypedRuntime } from '../testing/typed-fixtures.ts';
import { checkAddresses, checkCommandsKnown, checkContractShape, checkExpectedSources } from './checks.ts';
import { checkBlockExpected } from './block-expected.ts';
import { problemsOf } from './plan-boundary.ts';
import { PROTOCOL } from './runner-version.ts';
import { readSlots } from './slots.ts';
import { CONTRACT_DOC, goodData, QUOTE, subjectOf } from './test-support.ts';
import type { Outcome } from './text.ts';

type Subject = { subject: Record<string, any>; objects?: Record<string, unknown> };
const f = fixture();
/** The flat plan of the fixtures with a change, and its subject with another one. */
const flat = (change: (data: any) => void = () => {}, more: Record<string, unknown> = {}): Subject => { const data = goodData(); change(data); const { subject, objects } = subjectOf(data); return { subject: { ...subject, ...more }, objects }; };
const says = (outcomes: Outcome[], chinese: string, ...parts: string[]) => bothTexts(refusalsOf(outcomes), chinese, ...parts);

test('a plan that waits for its recomposition is told why in both languages, whatever the Hub read', () => {
  const late = (more: Record<string, unknown>) => flat(undefined, { recomposition_requested: true, recomposition_late: { slot: 'recomposition_result', run: RECOMPOSE_RUN }, ...more });
  const waiting = (state: string, more: Record<string, unknown> = {}) => checkContractShape(late({ recomposition_problem: '合成问题', recomposition_waiting: { run: RECOMPOSE_RUN, result: `rec:${'e'.repeat(64)}`, state, item: 'item-2', autoid: '990000000000000031', ...more } }));
  const text = says(waiting('pending'), '的 record 要求 status 为 pending', RECOMPOSE_RUN, 'rec:eeeeeeeeeeee…', 'item-2', '990000000000000031', 'open-compile');
  assert.match(text, /^the Hub has not accepted the recomposition record of case 990000000000000031 yet, so this plan is not checked for now\b.*\ballowed: a satisfied record requirement, a record with status pass\b/);
  says(waiting('uncovered'), '里没有这一条的 record 要求');
  says(waiting('partial'), '里这一条的记录 status 为 partial', 'status');
  assert.match(says(waiting('no_result', { result: null, missing: '还在读取' }), 'Hub 的答复：还在读取'), /the Hub answered: "还在读取"/);
  says(checkContractShape(late({})), '条目没有 late 覆盖值', 'late.json', 'refresh-late.ts');
  assert.match(says(checkContractShape(late({ recomposition_problem: '两个槽写成了同一个引用' })), '重组记录不可受理'), /cannot be taken: "两个槽写成了同一个引用"; correct the binding/);
  says(checkContractShape(flat(undefined, { recomposition_requested: true })), '缺可受理的重组记录', 'recomposition_run', 'recomposition_result');
  assert.match(says(checkContractShape(flat(undefined, { projection_unknowns: ['存在空的用例原句'] })), '存在空的用例原句'), /left this undecided: "存在空的用例原句"$/);
});

test('a call that the workbook or the executor cannot take is told in both languages', () => {
  assert.match(says(checkContractShape(f.subject(plan([{ kind: 'SLEEP', id: 'wait', call: { object: 'clock', method: 'pause', args: ['99999'], keywords: {} } }, { kind: 'OBSERVE_ASSERT', id: 'observe', call: call(), assertions: [assertion()] }]))), '等待的秒数是 1 到 '), /^a wait is a whole number of seconds from 1 to \d+, in digits, and this is "99999"$/);
  says(checkContractShape(hostInput('echo "x') as Subject), '引号成对且不能以反斜杠结尾', 'POSIX');
  says(checkContractShape(flat((data) => { data.steps.push({ object: 'widget-check', method: 'literal', args: ['x'], keywords: {} }); })), '断言写入 expects，带引文和 after', 'expects', 'after');
  const cell = says(checkContractShape(hostInput(`echo a,'"'`) as Subject), 'G 写法 mixed_quotes', 'mixed_quotes');
  assert.match(cell, /^column G cannot take this call \(mixed_quotes\): the value has both kinds of quotes/);
  assert.match(String(refusalsOf(checkCommandsKnown(flat((data) => { data.command_identities = []; }))).find((row) => row.message.includes('删除可选 command_identities'))?.english), /; remove the optional command_identities and let the Hub parse the commands of steps, or correct the declaration by the receipt of the Hub$/);
});

test('an address that the plan may not use is told in both languages, with the way out', () => {
  const at = (value: string, options = {}) => checkAddresses(addressInput(value, options));
  says(checkAddresses(flat((data) => { data.bucket = 'bed-b'; })), 'bucket 必须是测试环境配置选定的清单测试环境', 'bucket');
  says(at('192.0.2.90', { replacements: [{ case: '192.0.2.200', bed: '2001:db8:1::10' }] }), '替换必须是同一声明地址族的一一对应数值映射');
  says(at('192.0.2.90', { replacements: [{ case: '192.0.2.200', bed: '192.0.2.90' }, { case: '192.0.2.90', bed: '192.0.2.80' }] }), '替换映射不能形成链或环');
  says(at('192.0.2.90', { replacements: [{ case: '192.0.2.200', bed: '192.0.2.250' }], source: '192.0.2.200' }), '测试环境里没有机器使用地址 192.0.2.250，它不是本次运行可以给虚拟服务和浮动 IP 用的地址（测试环境没有登记这样的地址）。下一步：换用被测设备', '192.0.2.250');
  says(at('192.0.2.90', { replacements: [{ case: '192.0.2.200', bed: '192.0.2.130' }], source: '192.0.2.200' }), '该地址落在没有触发设备的盲网段。下一步');
  says(at('192.0.2.200', { replacements: [{ case: '192.0.2.200', bed: '192.0.2.90' }] }), '声明地址位置仍保留替换前的值');
  says(at('192.0.2.250', { source: '192.0.2.90', leases: ['20', '21', '40'].map((last) => ({ key: `bed/bed-a/ip/192.0.2.${last}`, until: null, mine: true })) }), '也不是作者在步骤或预期结果里写的地址（作者写的地址照原值保留并披露，只拒自动化用例自己改出来的）。下一步：换用这些地址中的一个，或者被测设备', '192.0.2.250', '192.0.2.20-192.0.2.21', '192.0.2.40');
  says(at('192.0.2.130', { source: '192.0.2.90' }), '该地址落在没有触发设备的盲网段，也不是作者在步骤或预期结果里写的地址');
  const probe = structuredClone(CONTRACT_DOC) as Record<string, any>; probe.effects.effect_1.allowed_programs = [{ program: 'probe', address_prefix: '@' }];
  const query = goodData(); query.steps[1]!.args = ['probe @192.0.2.10 example.test']; query.expects.push({ text: QUOTE.text, quote: { ...QUOTE }, after: 2 });
  says(checkAddresses(subjectOf(query, { contractDoc: signTypedRuntime(probe) })), '查询发不到目标', 'widget-host.shell', 'client0', '192.0.2.80/26', '192.0.2.10');
  const cell = cellFixture(), source = `src:${BLOCK_ROOT}/json@1/p/types/address`, address = { name: 'value', type: 'ipv4', native_type: { name: 'synthetic-ipv4', declaration: source, grammar: 'synthetic-tree@1' } };
  cell.catalog.entries[1]!.signatures[0]!.params = [address];
  says(checkAddresses(cell.subject(cellPlan())), '本次检查未取得单格的实际地址值');
});

test('a request that a criterion sends to a service is told in both languages which addresses the service has', () => {
  const first = '20260101-1', address = { name: 'endpoint', type: 'ipv4', native_type: { name: 'synthetic-ipv4', grammar: 'synthetic-address@1', declaration: `src:${BLOCK_ROOT}/json@1/p/types/endpoint` } }, signature = `src:${BLOCK_ROOT}/json@1/p/signature`;
  const profile = structuredClone(f.profileDoc); profile.runtime = { ...profile.runtime, certification: { protocol: PROTOCOL, runners: { [first]: '7'.repeat(64) }, interface_sha256: f.contract.pinned.identity, minimum: first, recovery: first,
    methods: [{ object: 'client', method: 'shell', minimum: first, parameters: { command: first }, contexts: {}, observations: [{ id: 'answer@1', resource: 'web', minimum: first, equals: { bytes: 18 } }] }] } };
  const catalog = structuredClone(f.catalog) as any; catalog.entries.push({ words: ['demo', 'show', 'address'], reference: `tree:${BLOCK_ROOT}/commands/demo/show/address`, signatures: [{ id: signature, reference: signature, params: [address] }] });
  const service = { name: 'web', application: 'http', host: 'dut0', ip: '192.0.2.10', proto: 'tcp', port: 80, provisioned_in_task: true, target_addresses: ['192.0.2.74'] }, quote = { reference: EXPECTED_REF, text: 'x' };
  const sent = (to: string, bed: { row: Record<string, unknown>; profile: unknown } = { row: service, profile }) => checkAddresses(f.subject({ bucket: 'bed-a', blocks: [], replacements: [], steps: [call('demo show address 192.0.2.74'), { object: 'client', method: 'shell', args: [`echo ${to}`], keywords: {} }], expects: [], execution_requirements: [{ after: 2, expectation: EXPECTED_REF, criterion: 'answer@1' }] },
    { profile: bed.profile, command_catalog: catalog, bed_services: [bed.row], expected_nodes: [quote] }));
  assert.equal(says(sent('192.0.2.90'), '步骤绑定判据 answer@1（服务 web），收到目标地址 192.0.2.90'), 'this step is bound to the criterion answer@1 (service web), and it is sent to 192.0.2.90; allowed: 192.0.2.10, 192.0.2.74');
  says(sent('192.0.2.10'), '应答主机 dut0 前置步骤已配置地址 192.0.2.74，但请求收到 192.0.2.10', 'dut0', '192.0.2.74', '192.0.2.10');
  // On the bed of 2026-12-23 the inventory has one address for the service, and only the profile says that it answers at others and that the case sets it up: a right
  // plan was sent back, and one that asked at another address than the one it had configured went to the device.
  const bed = { row: { name: 'web', application: 'http', host: 'dut0', ip: '192.0.2.10', proto: 'tcp', port: 80 }, profile: { ...profile, responder_services: [{ name: 'web', host: 'dut0', target_addresses: ['192.0.2.10', '192.0.2.74'], temporary_tls_endpoint: true }] } };
  assert.ok(sent('192.0.2.74', bed).every((one) => one.verdict !== 'fail'), JSON.stringify(sent('192.0.2.74', bed)));
  says(sent('192.0.2.10', bed), '应答主机 dut0 前置步骤已配置地址 192.0.2.74，但请求收到 192.0.2.10');
});

/** A check of the number after a text in the output of "demo set 5", for an expected result of these words. */
const ranged = (row: Record<string, unknown>, text: string): Outcome[] => { const quote = { reference: EXPECTED_REF, text }; return checkExpectedSources(f.subject({ bucket: 'bed-a', blocks: [], replacements: [], steps: [call('demo set 5'), { ...call('no demo set'), cleanup: true }], expects: [{ op: 'number_after', quote, after: 1, ...row }] }, { expected_nodes: [quote] })); };

test('an assertion that its own command answers is told in both languages, at the place of the command', () => {
  const quoted = { reference: EXPECTED_REF, text: '显示 demo' }, blocks = (row: Record<string, unknown>) => checkExpectedSources(f.subject(plan([{ kind: 'OBSERVE_ONLY', id: 'warmup', call: call() }, { kind: 'OBSERVE_ASSERT', id: 'observe', call: call(), assertions: [{ ...assertion('rows'), literal: 'demo', quote: quoted, ...row }] }]), { expected_nodes: [quoted] }));
  assert.match(says(blocks({}), '断言文字“demo”就在它读取的第 2 步命令里'), /^the text "demo" stands in the command at \/blocks\/1\/call, whose output this assertion reads\. /);
  assert.match(says(blocks({ op: 'found_times', count: 1 }), '断言文字“demo”在它读取的第 2 步命令里就有 1 次', 'count'), /^the text "demo" stands 1 time\(s\) in the command at \/blocks\/1\/call, .*: with count 1 the assertion fails /);
  const echoed = checkExpectedSources(flat((data) => { data.expects[0] = { text: 'interval 60', quote: { ...QUOTE, text: '健康检查 widget health interval 60 设置成功' }, after: 1 }; }));
  assert.match(says(echoed, '断言文字“interval 60”就在它读取的第 1 步命令里'), /the command at \/steps\/0, /);
  // The word of a number check may stand in the command. It is the number beside it that must not.
  const beside = (min: number, max: number) => ranged({ min, max, text: 'set', basis: 'model_judgment', rationale: 'x' }, '合成结果');
  assert.match(says(beside(1, 9), '断言要求“set”后面的数在 1 到 9 之间（含 1 和 9），它读取的第 1 步命令里就有这样的数'), /^the command at \/steps\/0, whose output this assertion reads, has a number from 1 to 9 directly after "set"\. /);
  assert.deepEqual(beside(6, 90).map((one) => one.verdict), ['pass']);
});

test('an expected result without its source is told in both languages, with the source it needs', () => {
  const nodes = [{ ...QUOTE }], expect = (change: (row: any, data: any) => void, more: Record<string, unknown> = { expected_nodes: nodes }) => checkExpectedSources(flat((data) => change(data.expects[0], data), more));
  says(checkExpectedSources(flat((data) => { data.expects = []; })), '至少一条预期结果必须带逐字来源');
  says(expect((_row, data) => { data.execution_requirements = [{ after: 1, expectation: 'other', criterion: 'answer@1' }]; }), '执行要求没有把每条原始预期绑到登记的判据');
  says(expect((row) => { row.text = ' x'; }), '断言必须是单行、无首尾空白');
  says(expect((row) => { row.text = '另一句'; }), '预期结果必须逐字来自原引文');
  says(expect((row) => { row.after = 3; }), 'after 必须指向设备命令行、主机 shell', 'after');
  const interval = { text: '间隔', min: 45, max: 60 };
  says(ranged(interval, '间隔 145 到 60 秒'), 'min 45 和 max 60 不在引用的预期结果里，是模型自己定的范围', 'model_judgment');
  assert.deepEqual(ranged(interval, '间隔 45 到 60 秒').map((one) => one.verdict), ['pass'], 'a range that the author wrote needs no word of the model');
  const judged = (row: any) => Object.assign(row, { basis: 'model_judgment', rationale: 'x' });
  says(expect(judged, {}), '模型判断的原始预期结果节点尚未绑定');
  says(expect((row) => { judged(row).quote = { ...QUOTE, text: '标题' }; }), '模型判断的 quote 必须逐字引用', 'quote');
  const declaration = `rec:${'b'.repeat(64)}`, criterion = { criterion: 'c', assertion: 'a', old: 'o', new: '页面显示 60 秒', grounds: [], declaration, review: 'r', reviewer: 'w', target: 't' }, cites = (text: string, quote: string, criteria: unknown[] = [criterion]) => expect((row) => { Object.assign(row, { text, quote: { reference: declaration, text: quote } }); }, { criteria });
  says(cites('60 秒', '页面显示 61 秒'), '引用的判据文字与冻结的已受理声明', declaration);
  says(cites('61 秒', '页面显示 60 秒'), '预期结果必须是新判据', declaration);
  says(cites('60 秒', '页面显示 60 秒', []), '本次运行没有冻结这条已受理判据声明', declaration);
});

test('a check of absence without its source, or of a text that the plan did not configure and remove, is told in both languages', () => {
  const quote = { reference: EXPECTED_REF, text: '删除后查询不再包含本条记录' }, name = { name: 'name', type: 'string', native_type: { name: 'synthetic-name', declaration: `src:${BLOCK_ROOT}/json@1/p/types/name`, grammar: 'synthetic-tree@1' } };
  const inverse = (source_prefix: string, inverse_prefix: string) => ({ source_prefix, inverse_prefix, leading_parameters: 1 }), rules = [inverse('/commands/demo/set', '/commands/no/demo/set')];
  const absence = (text: string, inverse_rules = rules, nodes: unknown[] | null = [quote], cited = quote, lines = ['demo set "record"', 'no demo set "record"']) => {
    const catalog = structuredClone(f.catalog) as any; catalog.policy.inverse_rules = inverse_rules; for (const entry of catalog.entries.slice(1)) entry.signatures[0].params = [name];
    return checkExpectedSources(f.subject({ bucket: 'bed-a', blocks: [], replacements: [], steps: [...lines.map((line) => call(line)), call()], expects: [{ op: 'not_found', text, quote: cited, after: 3 }] }, { expected_nodes: nodes, command_catalog: catalog }));
  };
  assert.deepEqual(refusalsOf(absence('record')), []);
  const declared = (declaration: unknown) => absence('record', rules, [{ ...quote, declaration }]);
  says(absence('record', rules, null), '缺本条测试用例的冻结预期结果节点');
  says(absence('record', rules, [quote], { ...quote, text: '标题' }), '不存在检查的 quote 必须逐字引用', 'quote');
  says(declared({ op: 'like', literal: 'x' }), '作者字面声明格式未知');
  says(declared({ op: 'found', literal: 'record' }), '不存在检查不能更改作者明确声明的算子或字面文字');
  says(absence('rec'), '不存在检查的文字必须来自原始预期结果');
  says(absence('record', [...rules, inverse('/commands/no/demo/set', '/commands/demo/set')]), '产品撤销命令声明不能确定唯一配置方向');
  // One rule for every command of the product and one for the way back say which of the two configures. What was removed first and configured then is there.
  const all = [inverse('/commands', '/commands/no'), inverse('/commands/no', '/commands')];
  assert.deepEqual(refusalsOf(absence('record', all)), []);
  says(absence('record', all, [quote], quote, ['no demo set "record"', 'demo set "record"']), '产品撤销命令声明不能确定唯一配置方向');
  // What was removed on one device is absent on its peer as well where nothing had ever come there. It counts there once the plan has found it there in between.
  const peer = () => ({ object: 'client', method: 'shell', args: ['demo show'], keywords: {} }), set = call('demo set "record"'), unset = call('no demo set "record"');
  const pair = (steps: unknown[], ...found: number[]) => {
    const catalog = structuredClone(f.catalog) as any; catalog.policy.inverse_rules = all; for (const entry of catalog.entries.slice(1)) entry.signatures[0].params = [name];
    const expects = [...found.map((after) => ({ text: 'record', quote: { reference: EXPECTED_REF, text: '配置 record 后可以查到' }, after })), { op: 'not_found', text: 'record', quote, after: steps.length }];
    return checkExpectedSources(f.subject({ bucket: 'bed-a', blocks: [], replacements: [], steps, expects }, { expected_nodes: [{ ...quote, text: `配置 record 后可以查到，${quote.text}` }], command_catalog: catalog }));
  };
  says(pair([set, unset, peer()]), '不存在检查的文字必须来自原始预期结果');
  assert.deepEqual(refusalsOf(pair([set, peer(), unset, peer()], 2)), []);
  for (const [steps, found] of [[[set, call(), unset, peer()], 2], [[peer(), set, unset, peer()], 1], [[set, unset, peer(), peer()], 3]] as const) says(pair([...steps], found), '不存在检查的文字必须来自原始预期结果');
  // In blocks a text that is absent stands alone unless the same command had shown it before the undo. A log that is off never shows it.
  const alone = (look: string | null) => {
    const check = (id: string, op: string, line = 'demo show') => ({ kind: 'OBSERVE_ASSERT', id, call: call(line), assertions: [{ id: `${id}Row`, output: id, op, literal: 'record', quote, expectation: EXPECTED_REF }] });
    const read = readSlots(plan([{ kind: 'CONFIG', id: 'configure', call: set }, ...(look === null ? [] : [check('seen', 'found', look)]), { kind: 'CONFIG', id: 'undo', call: unset }, check('gone', 'not_found')])); assert.ok(read.ok, JSON.stringify(read));
    const outcomes = checkBlockExpected(read.slots, [quote], undefined, 'synthetic-case', () => [{ object: 'ORBIT_0', configured: 0, inverse: look === null ? 1 : 2, literals: ['record'], direction_known: true }]);
    return outcomes.flatMap((one) => (one.data as { absent_only?: string[] } | undefined)?.absent_only ?? []).length;
  };
  assert.deepEqual([alone('demo show'), alone('demo show all'), alone(null)], [0, 1, 1]);
});

test('the self-check gives the writer the English text in the place of the Chinese one, and the rest of the refusal as it was', () => {
  const [outcome] = checkExpectedSources(flat((data) => { data.expects = []; })), [said, ...more] = problemsOf(outcome!);
  assert.match(outcome!.statement, /^至少一条预期结果必须带逐字来源并指明它判断的步骤（按合成合约检查；/);
  assert.deepEqual([said, more], [{ code: 'case-compile.expect_without_source', pointer: '/expects', message: 'at least one expected result has to have its verbatim source and name the step it judges', verdict: 'fail' }, []]);
});
