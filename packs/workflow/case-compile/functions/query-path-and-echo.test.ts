import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkAddresses, checkExpectedSources } from './checks.ts';
import { commandEchoIsolated } from './block-runtime.ts';
import { hostReaches, interfacesOf } from './bed.ts';
import { bedsOf, CONTRACT_DOC, goodData, QUOTE, subjectOf } from './test-support.ts';
import { fixture as blockFixture, call, plan, assertion, EXPECTED_REF } from '../testing/blocks.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { parseRuntimeContract } from './runtime-contract.ts';
import type { PlanSlots } from './slots.ts';

const codes = (outcomes: Array<{ verdict: string; code?: string }>) => outcomes.filter((row) => row.verdict === 'fail').map((row) => row.code);
function queryPlan(target: string, asserted: boolean) {
  const contract = structuredClone(CONTRACT_DOC) as Record<string, any>;
  contract.effects.effect_1.allowed_programs = [{ program: 'probe', address_prefix: '@' }];
  const data = goodData();
  data.steps[1] = { ...data.steps[1], args: [`probe @${target} example.test`] };
  if (asserted) data.expects.push({ text: '健康检查间隔设置成功', quote: { ...QUOTE }, after: 2 });
  return subjectOf(data, { contractDoc: signTypedRuntime(contract) });
}

test('a listed host reaches an address on one of its own segments only', () => {
  const [bed] = bedsOf();
  assert.equal(hostReaches(bed, 'client0', '192.0.2.74'), true);
  assert.equal(hostReaches(bed, 'client0', '192.0.2.80'), true);
  assert.equal(hostReaches(bed, 'client0', '192.0.2.10'), false);
  assert.equal(hostReaches(bed, 'client0', '2001:db8:1::10'), false);
  assert.equal(hostReaches(bed, 'nobody', '192.0.2.74'), null);
  assert.deepEqual(interfacesOf(bed, 'client0'), ['192.0.2.80/26']);
});

test('an asserted query sent from a host off the target segment is refused, naming the host and its interfaces', () => {
  assert.deepEqual(codes(checkAddresses(queryPlan('192.0.2.74', true))), []);
  const off = checkAddresses(queryPlan('192.0.2.10', true));
  assert.deepEqual(codes(off), ['case-compile.driver_no_path']);
  // An address the author only names in a sentence is not the author's query target (decision 245 keeps it as data, not as a path).
  const named = queryPlan('192.0.2.10', true); (named.subject as unknown as Record<string, unknown>).case_texts = ['应答里带 192.0.2.10'];
  assert.deepEqual(codes(checkAddresses(named)), ['case-compile.driver_no_path']);
  const row = off.find((o) => o.verdict === 'fail') as { statement: string; grounds?: unknown };
  assert.match(row.statement, /widget-host\.shell 在清单设备 client0 上执行，它的接口（192\.0\.2\.80\/26）都不在 192\.0\.2\.10 所在网段/);
  assert.match(row.statement, /清单里没有这样的主机/);
  assert.deepEqual(codes(checkAddresses(queryPlan('192.0.2.10', false))), []);
});

test('an assertion whose text is part of the command it reads is refused; one taken from the output is not', () => {
  const echoed = goodData();
  echoed.expects = [{ text: 'interval 60', quote: { ...QUOTE, text: '健康检查 widget health interval 60 设置成功' }, after: 1 }];
  assert.deepEqual(codes(checkExpectedSources(subjectOf(echoed))), ['case-compile.assertion_in_command']);
  const statement = (checkExpectedSources(subjectOf(echoed)).find((o) => o.verdict === 'fail') as { statement: string }).statement;
  assert.match(statement, /断言文字“interval 60”就在它读取的第 1 步命令里/);
  assert.deepEqual(codes(checkExpectedSources(subjectOf(goodData()))), []);
});

test('a check of a count is refused only where the command alone holds the text that often: the echo counts, and the reply adds to it', () => {
  const f = blockFixture(), quoted = { reference: EXPECTED_REF, text: '显示两行 demo' };
  const answers = (count: number) => checkExpectedSources(f.subject(
    plan([{ kind: 'OBSERVE_ASSERT', id: 'observe', call: call('demo show'), assertions: [{ ...assertion('rows', 'observe', 'found_times'), literal: 'demo', count, quote: quoted }] }]),
    { expected_nodes: [{ ...quoted, declaration: { op: 'found_times', literal: 'demo', count } }] }));
  assert.deepEqual(codes(answers(2)), []);
  assert.deepEqual(codes(answers(1)), ['case-compile.assertion_in_command']);
  assert.match((answers(1).find((o) => o.verdict === 'fail') as { statement: string }).statement, /断言文字“demo”在它读取的第 1 步命令里就有 1 次.*count 写 1 时/);
});

test('command_echo: false on output_methods exempts only that method from assertion_in_command while default methods stay enforced', () => {
  const base = blockFixture();
  assert.equal(commandEchoIsolated(base.contract, 'client', 'shell'), false);
  assert.equal(commandEchoIsolated(base.contract, 'ORBIT_0', 'command'), false);

  const isolatedDoc = structuredClone(base.contractDoc) as Record<string, any>;
  isolatedDoc.runtime.block_model.output_methods = [
    { object: 'ORBIT_0', method: 'command', output: 'raw_text', command_echo: true },
    { object: 'client', method: 'shell', output: 'raw_text', command_echo: false },
  ];
  const signedIsolated = signTypedRuntime(isolatedDoc);
  const parsedIsolated = parseRuntimeContract(signedIsolated);
  assert.ok(parsedIsolated.ok);
  assert.equal(commandEchoIsolated(parsedIsolated.contract, 'client', 'shell'), true);
  assert.equal(commandEchoIsolated(parsedIsolated.contract, 'ORBIT_0', 'command'), false);

  const shellQuote = { reference: EXPECTED_REF, text: 'SYNTHETIC_READY' };
  const flatShell: PlanSlots = {
    bucket: 'bed-a',
    blocks: [],
    steps: [{ object: 'client', method: 'shell', args: ['echo SYNTHETIC_READY'], keywords: {} }],
    expects: [{ text: 'SYNTHETIC_READY', quote: shellQuote, after: 1 }],
    replacements: [],
  };
  assert.deepEqual(codes(checkExpectedSources(base.subject(flatShell, { expected_nodes: [shellQuote] }))), ['case-compile.assertion_in_command']);
  const flatAllowed = checkExpectedSources(base.subject(flatShell, { contract: signedIsolated, expected_nodes: [shellQuote] }));
  assert.ok(flatAllowed.every((row) => row.verdict === 'pass'), JSON.stringify(flatAllowed));

  const deviceQuote = { reference: EXPECTED_REF, text: 'demo show' };
  const flatDevice: PlanSlots = {
    bucket: 'bed-a',
    blocks: [],
    steps: [call('demo show')],
    expects: [{ text: 'demo', quote: deviceQuote, after: 1 }],
    replacements: [],
  };
  assert.deepEqual(codes(checkExpectedSources(base.subject(flatDevice, { contract: signedIsolated, expected_nodes: [deviceQuote] }))), ['case-compile.assertion_in_command']);

  const blockShell = plan([{
    kind: 'OBSERVE_ASSERT',
    id: 'host',
    call: { object: 'client', method: 'shell', args: ['echo SYNTHETIC_READY'], keywords: {} },
    assertions: [{ ...assertion('hostAssert', 'host'), literal: 'SYNTHETIC_READY', quote: shellQuote }],
  }]);
  blockShell.block_context!.responders = [{ output: 'host', kind: 'bed_service', ref: 'server0', quote: shellQuote }];
  const blockNodes = [{ ...shellQuote, declaration: { op: 'abs_found', literal: 'SYNTHETIC_READY' } }];
  assert.deepEqual(codes(checkExpectedSources(base.subject(blockShell, { expected_nodes: blockNodes }))), ['case-compile.assertion_in_command']);
  const blockAllowed = checkExpectedSources(base.subject(blockShell, { contract: signedIsolated, expected_nodes: blockNodes }));
  assert.ok(blockAllowed.every((row) => row.verdict === 'pass'), JSON.stringify(blockAllowed));

  const blockDevice = plan([{
    kind: 'OBSERVE_ASSERT',
    id: 'observe',
    call: call('demo show'),
    assertions: [{ ...assertion('devAssert', 'observe'), literal: 'demo', quote: deviceQuote }],
  }]);
  const devNodes = [{ ...deviceQuote, declaration: { op: 'abs_found', literal: 'demo' } }];
  assert.deepEqual(codes(checkExpectedSources(base.subject(blockDevice, { contract: signedIsolated, expected_nodes: devNodes }))), ['case-compile.assertion_in_command']);
});
