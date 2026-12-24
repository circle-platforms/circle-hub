import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindArguments } from './binding.ts';
import type { RuntimeEntry } from './runtime-contract.ts';
import { saidToBoth } from '../testing/both-readers.ts';
const method: RuntimeEntry = { object: 'fixture-object', method: 'fixture-method', dispatch: 'direct_method_call', parameters: [
  { name: 'first', kind: 'positional_only', required: true, redacted: false },
  { name: 'second', kind: 'positional_or_keyword', required: false, redacted: false },
  { name: 'more', kind: 'var_positional', required: false, redacted: false },
  { name: 'named', kind: 'keyword_only', required: true, redacted: false },
  { name: 'other', kind: 'var_keyword', required: false, redacted: false },
] };
test('original Python signature kinds bind without inferring types or adding defaults', () => {
  const result = bindArguments(method, { object: method.object, method: method.method, args: ['one'], keywords: { named: 'two' } }, '/step');
  assert.deepEqual(result.problems, []); assert.deepEqual(result.values.map((v) => v.name), ['first', 'named']);
  assert.deepEqual(bindArguments(method, { object: method.object, method: method.method, args: ['one', 'two', 'three'], keywords: { named: 'four' } }, '/step').problems, []);
});
test('variadic keywords do not authorize undeclared keyword names in this round', () => {
  const result = bindArguments(method, { object: method.object, method: method.method, args: ['one'], keywords: { named: 'two', unlisted: 'three' } }, '/step');
  assert.ok(result.problems.some((v) => v.code === 'param_arity'));
});
test('the same positional-or-keyword value cannot be passed twice', () => {
  const result = bindArguments(method, { object: method.object, method: method.method, args: ['one', 'two'], keywords: { second: 'three', named: 'four' } }, '/step');
  assert.ok(result.problems.some((v) => v.code === 'param_arity'));
});
test('each argument that does not fit the signature is refused in the words of both readers', () => {
  const fixed: RuntimeEntry = { ...method, parameters: [...method.parameters.filter((v) => v.kind !== 'var_positional'), { name: 'secret', kind: 'keyword_only', required: false, redacted: true }] };
  const refused = (args: string[], keywords: Record<string, string | number>) => bindArguments(fixed, { object: fixed.object, method: fixed.method, args, keywords }, '/step').problems;
  const cases: Array<[string[], Record<string, string | number>, string]> = [
    [[], {}, '执行器把空 G 当作一个位置参数 None，至少写一个显式值；无参数调用在该格式下不能表达'],
    [['one', 'two', 'three'], { named: 'x' }, '多余的位置参数'],
    [['one'], { named: 'x', unlisted: 'y' }, '关键字不是签名里可直接传入的参数'],
    [['one'], { named: 'x', first: 'y' }, '仅位置参数不能用关键字传入'],
    [['one', 'two'], { named: 'x', second: 'y' }, '同一参数重复传入'],
    [['one'], {}, '缺必填参数 named'],
    [['one'], { named: 'x', secret: 'y' }, '脱敏凭据参数不许出现在自动化用例里'],
    [['one'], { named: -1 }, '整数关键字必须是安全非负整数'],
    [['one '], { named: 'x' }, '参数值必须是有效单行原文，首尾无空白、不以 = 开头、没有 {} 或 {0}'],
  ];
  for (const [args, keywords, chinese] of cases) saidToBoth(refused(args, keywords), [chinese]);
  assert.equal(refused(['one'], {})[0]!.english, 'the required parameter named is missing');
});
