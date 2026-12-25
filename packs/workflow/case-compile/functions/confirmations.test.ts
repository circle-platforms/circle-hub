// Declared confirmations, net-effect cleanup and declared text shapes (the case-compile-ssl-teardown task, decision 104).
// Synthetic commands and values only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCommandsKnown } from './checks.ts';
import { valueProblem } from './typed-contract.ts';
import { fixture, cleanup, policy } from '../testing/confirmations.ts';
import { documents, other, session } from '../testing/managed.ts';
import { profileDocument } from '../testing/runtime.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { readCommandPolicy } from './generated/skills/command-tools/command-check/command-policy.ts';
import { confirmationSteps } from './plan-commands.ts';
import { parseProfile } from './profile.ts';
import { bedsOf, contractOf } from './test-support.ts';
import { saidToBoth } from '../testing/both-readers.ts';

const supported = (value: unknown) => { const result = checkCommandsKnown(value); assert.ok(result.every(row => row.verdict === 'pass'), JSON.stringify(result)); };
const refused = (value: unknown, text: string) => { const result = checkCommandsKnown(value); assert.ok(result.some(row => row.verdict === 'fail' && row.statement.includes(text)), JSON.stringify(result)); };

test('a declared confirmation passes with the declared prompt and the answer as the next step, and the answer is not a command', () => {
  supported(fixture(['demo host virtual h1 vs1', cleanup('clear demo host h1', 'abort:'), cleanup('YES')]));
});

test('a declared confirmation without its prompt, without its answer or with another answer is refused', () => {
  refused(fixture(['demo host virtual h1 vs1', cleanup('clear demo host h1'), cleanup('YES')]), '该命令需要设备确认');
  refused(fixture(['demo host virtual h1 vs1', cleanup('clear demo host h1', 'abort:')]), '该命令需要设备确认');
  refused(fixture(['demo host virtual h1 vs1', cleanup('clear demo host h1', 'abort:'), cleanup('NO')]), '该命令需要设备确认');
  refused(fixture(['demo host virtual h1 vs1', cleanup('clear demo host h1', 'other:'), cleanup('YES')]), '该命令需要设备确认');
});

test('a runner prompt without an answer behind it and an answer without its command are refused', () => {
  refused(fixture([{ line: 'demo pool add p1 5', prompt: 'abort:' }, cleanup('no demo pool add p1')]), '执行器提示符参数表示设备在这里提问');
  const result = checkCommandsKnown(fixture(['YES']));
  assert.ok(result.some(row => row.verdict !== 'pass'), JSON.stringify(result));
});

test('a confirmation that is missing or not needed is refused in the words of both readers', () => {
  const gapsOf = (value: unknown) => checkCommandsKnown(value).flatMap((row) => (row.data as { problems: Array<{ message: string; english?: string }> }).problems).filter((gap) => /确认|提问/.test(gap.message));
  saidToBoth(gapsOf(fixture(['demo host virtual h1 vs1', cleanup('clear demo host h1'), cleanup('YES')])), ['该命令需要设备确认：执行器提示符参数写 abort:，紧接着下一步在同一对象用同一方法只写应答 YES']);
  saidToBoth(gapsOf(fixture([{ line: 'demo pool add p1 5', prompt: 'abort:' }, cleanup('no demo pool add p1')])), ['执行器提示符参数表示设备在这里提问，执行器等到这段文字就往下走，所以紧接着的下一步要在同一对象用同一方法只写应答：由字母和数字组成的一个词，既不是锁定命令树里的命令，也不是执行器规则声明的破坏性命令。下一步是“no demo pool add p1”。设备在这里不提问时，去掉该参数']);
});

// The product declares few of the commands that ask, and a plan could not answer any other.
test('without declared confirmations a runner prompt is answered by a plain word that is no command, in the session and the section that was asked', () => {
  const { confirmations: _none, ...plain } = { ...(fixture([]).subject.command_catalog as any).policy }, asks = { line: 'demo pool add p1 5', prompt: 'abort:' }, undo = cleanup('no demo pool add p1');
  for (const answer of ['YES', 'n', '1', '确认']) supported(fixture([asks, answer, undo], plain));
  supported(fixture([asks, { line: 'YES', prompt: 'again:' }, 'NO', undo], plain));
  for (const [steps, why] of [[[asks, undo], 'no answer'], [[asks, 'YES NO', undo], 'two words'], [[asks, 'YES;demo', undo], 'no plain word'], [[asks, '"YES"', undo], 'no plain word'], [[asks, { line: 'YES', prompt: 'again:' }, undo], 'a second question without an answer'], [['demo pool add p1 5', cleanup('no demo pool add p1', 'abort:'), 'YES'], 'an answer in another section']] as Array<[Parameters<typeof fixture>[0], string]>) {
    const result = checkCommandsKnown(fixture(steps, plain)); assert.ok(result.some((row) => row.verdict === 'fail' && row.statement.includes('执行器提示符参数表示设备在这里提问')), `${why}: ${JSON.stringify(result)}`);
  }
});

// The program puts the context into every call of such an executor, and an answer with anything beside its word was refused.
test('on an executor with managed sessions the answer names the context of its question', () => {
  const docs = documents(), doc = docs.contractDoc as any, method = doc.entries.find((row: any) => row.f === session.method);
  method.signature.parameters.push({ name: 'prompt', kind: 'positional_or_keyword', required: false, default: 'None' }); method.signature.optional.push('prompt'); method.typed_authority.parameters.prompt = { type: 'runner_prompt', role: 'runner_option' };
  doc.types.runner_prompt = { declaration: { ...doc.types.text.declaration, name: 'runner_prompt' } }; doc.roles.runner_option = { source: doc.roles.device_cli.source }; doc.effects.effect_0.roles.push('runner_option');
  const contractDoc = signTypedRuntime(doc), contract = contractOf(contractDoc), profileDoc = docs.profileDoc as any;
  profileDoc.workbook.template = profileDocument(contractDoc as any).workbook.template; profileDoc.allowed.find((call: any) => call.method === session.method).parameters.prompt = 'runner_option';
  const profile = parseProfile(profileDoc, contract, bedsOf()); assert.ok(profile.ok, JSON.stringify(profile));
  const call = (line: string, keywords: Record<string, string>) => ({ object: session.object, method: session.method, args: [line], keywords });
  const found = (answer: ReturnType<typeof call>) => { const { answers, problems } = confirmationSteps(contract, profile.profile, { steps: [call('clear demo host h1', { context: session.id, prompt: 'abort:' }), answer] }, readCommandPolicy(policy), () => false); return [[...answers], problems.length]; };
  assert.deepEqual([found(call('YES', { context: session.id })), found(call('YES', { context: other.id }))], [[[1], 0], [[], 1]]);
});

test('net effect: an execution step that is the declared inverse of a live earlier one undoes it, so only the last state is cleaned', () => {
  supported(fixture(['demo pool add p1 5', 'no demo pool add p1', 'demo pool add p1 6', cleanup('no demo pool add p1')]));
  supported(fixture(['demo pool add p1 5', 'no demo pool add p1']));
  refused(fixture(['demo pool add p1 5', 'no demo pool add p1', cleanup('no demo pool add p1')]), '清理段含没有对应执行命令的额外配置操作');
});

test('net effect keeps every live configuration: a delete of something the plan never created still needs its own cleanup', () => {
  const result = checkCommandsKnown(fixture(['no demo pool add p1']));
  assert.ok(result.some(row => row.verdict !== 'pass'), JSON.stringify(result));
  refused(fixture(['demo pool add p1 5', 'demo pool add p2 6', 'no demo pool add p1']), '缺同设备、逆序的清理操作');
});

test('a host load and start tear down in reverse order: stop, then the confirmed clear', () => {
  supported(fixture(['demo host virtual h1 vs1', 'demo start h1', cleanup('demo stop h1'), cleanup('clear demo host h1', 'abort:'), cleanup('YES')]));
  refused(fixture(['demo host virtual h1 vs1', 'demo start h1', cleanup('clear demo host h1', 'abort:'), cleanup('YES'), cleanup('demo stop h1')]), '的撤销命令“demo stop h1”写了，但不在逆序的位置');
});

test('a declared text shape refuses values outside the anchored expression', () => {
  const type = { declaration: { name: 'host_name', catalog_type: 'string', declaration: 'src:' + 'd'.repeat(64), grammar: 'runtime-contract@2' }, pattern: '^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$' } as any;
  assert.equal(valueProblem(type, 'sslhost_1'), null);
  assert.equal(valueProblem(type, 'a b')?.message, '不符合声明的文字形状');
  assert.equal(valueProblem(type, '"quoted"')?.message, '不符合声明的文字形状');
});
