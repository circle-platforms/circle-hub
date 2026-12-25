import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertEnglish } from '../testing/english.ts';
import { checkContractShape } from './checks.ts';
import { goodData, subjectOf } from './test-support.ts';
import { readSlots } from './slots.ts';

type Data = Record<string, any>;
const problemsWhen = (change: (data: Data) => void) => { const data = goodData() as unknown as Data; change(data); const read = readSlots(data); assert.equal(read.ok, false); return read.ok ? [] : read.problems; };

test('each fault in the form of a flat plan has an English text for its writer beside the words of the Hub, which stay as they were', () => {
  // The change of a good plan, the place that is refused, the Chinese words, and a word the English text must have.
  const cases: Array<[(data: Data) => void, string, string, string]> = [
    [(d) => { d.extra = 1; }, '/extra', '多余字段；按 slots.schema.json 删除', 'bucket, blocks, steps'],
    [(d) => { d.steps[0].extra = 1; }, '/steps/0/extra', '多余字段；按 slots.schema.json 删除', 'object, method, args, keywords'],
    [(d) => { d.bucket = ''; }, '/bucket', 'bucket 必须是测试环境名', 'test environment'],
    [(d) => { d.blocks = 'x'; }, '/blocks', '本轮 blocks 必须是空数组', 'empty array'],
    [(d) => { d.recomposition = {}; }, '/recomposition', '重组消费形状不符合声明', 'slots.schema.json'],
    [(d) => { d.execution_requirements = [{}]; }, '/execution_requirements', '执行要求缺少步骤号、原始期望引用或判据', 'criterion'],
    [(d) => { d.scripts = {}; }, '/scripts', 'scripts 是脚本列表，每个有 name、purpose（一句单行说明）和 program（Python 原文）', 'name, purpose'],
    [(d) => { d.steps = []; }, '/steps', '步骤必须是非空数组', 'at least one step'],
    [(d) => { d.steps[0] = 'x'; }, '/steps/0', '步骤不是对象', 'an object'],
    [(d) => { d.steps[0].cleanup = 'yes'; }, '/steps/0/cleanup', 'cleanup 必须是显式布尔声明', 'true or false'],
    [(d) => { d.steps[0].description = 'a\nb'; }, '/steps/0/description', 'description 是这一步的一句单行描述', 'one line that says what the step does'],
    [(d) => { d.steps[0].precondition_source = { reference: '', text: 'x' }; }, '/steps/0/precondition_source', 'precondition_source 必须带非空 reference 和逐字 text', 'word for word'],
    [(d) => { d.steps[0].author_step_refs = []; }, '/steps/0/author_step_refs', 'author_step_refs 必须是 1..32 条非空测试步骤编号', '1 to 32'],
    [(d) => { d.steps[0].object = ''; }, '/steps/0/object', '缺少对象或方法原名', 'object is missing'],
    [(d) => { delete d.steps[0].method; }, '/steps/0/method', '缺少对象或方法原名', 'method is missing'],
    [(d) => { d.steps[0].args = 'x'; }, '/steps/0/args', 'args 必须是文字列表，没有位置参数写 []', 'write []'],
    [(d) => { d.steps[0].keywords = { wait: -1 }; }, '/steps/0/keywords', 'keywords 必须是参数名到文字或安全非负整数的映射，没有关键字写 {}', 'write {}'],
    [(d) => { d.expects = 'x'; }, '/expects', 'expects 必须是数组', 'an array'],
    [(d) => { d.expects[0] = 'x'; }, '/expects/0', '预期结果不是对象', 'an object'],
    [(d) => { d.expects[0].op = 'contains'; }, '/expects/0/op', 'op 仅接受 not_found、equals、found_times、number_before、number_after；子串查找检查省略此字段', 'one of not_found, equals, found_times, number_before, number_after'],
    [(d) => { d.expects[0].op = 'found_times'; }, '/expects/0/count', '次数断言必须有正整数 count', 'count received nothing'],
    [(d) => { d.expects[0].op = 'found_times'; d.expects[0].count = 0; }, '/expects/0/count', '次数断言必须有正整数 count', 'count received 0'],
    [(d) => { d.expects[0].count = 2; }, '/expects/0/count', '只有次数断言可以写 count', 'op received nothing'],
    [(d) => { d.expects[0].op = 'not_found'; d.expects[0].count = 2; }, '/expects/0/count', '只有次数断言可以写 count', 'op received "not_found"'],
    [(d) => { d.expects[0].op = 'number_before'; d.expects[0].max = 60; }, '/expects/0/min', 'number_before 要写 min 和 max，都是从 0 起的整数', 'min received nothing'],
    [(d) => { Object.assign(d.expects[0], { op: 'number_after', min: 60, max: 45 }); }, '/expects/0/max', 'max 是 45，小于 min 的 60', 'less than min, 60'],
    [(d) => { d.expects[0].max = 60; }, '/expects/0/max', '只有 number_before 和 number_after 可以写 max', 'op received nothing'],
    [(d) => { d.expects[0].basis = 'x'; d.expects[0].rationale = 'x'; }, '/expects/0/basis', 'basis 必须是生成合约声明的完全相等值；默认逐字规则请省略', 'model_judgment'],
    [(d) => { d.expects[0].basis = 'model_judgment'; }, '/expects/0/rationale', '模型判断必须有非空 rationale，说明为何选择这段设备可观察文字', 'needs a rationale'],
    [(d) => { d.expects[0].rationale = 'x'; }, '/expects/0/rationale', '默认规则不接收 rationale；模型判断请显式声明 basis', 'declare basis'],
    [(d) => { d.expects[0].text = ''; }, '/expects/0/text', '预期结果文字不能为空', 'empty'],
    [(d) => { d.expects[0].after = 0; }, '/expects/0/after', 'after 必须是从 1 开始的步骤号', 'counted from 1'],
    [(d) => { d.expects[0].quote = {}; }, '/expects/0/quote', 'quote 必须带 reference 和逐字 text', 'reference'],
    [(d) => { d.replacements = 'x'; }, '/replacements', 'replacements 必须是数组，没有替换写 []', 'write []'],
    [(d) => { d.replacements = ['x']; }, '/replacements/0', '替换条目不是对象', 'an object'],
    [(d) => { d.replacements = [{ case: '192.0.2.1', bed: '' }]; }, '/replacements/0', '替换条目必须是 {case, bed} 文字地址', '{case, bed}'],
  ];
  for (const [change, pointer, message, english] of cases) {
    const found = problemsWhen(change).find((row) => row.pointer === pointer && row.message === message);
    assert.ok(found, `${pointer} ${message}: ${JSON.stringify(problemsWhen(change))}`);
    assertEnglish(found.english, pointer); assert.ok(found.english.includes(english), `${english} in ${found.english}`);
  }
  const read = readSlots('x'); assert.ok(!read.ok); assert.equal(read.problems[0]!.message, '槽位不是对象；按 slots.schema.json 的完整形状填写'); assertEnglish(read.problems[0]!.english);
});

test('the Hub tells such a fault in its Chinese words, with the place in front of them', () => {
  const [refused] = checkContractShape(subjectOf({ ...goodData(), bucket: '' }));
  assert.equal(refused!.code, 'case-compile.slots_invalid'); assert.equal(refused!.pointer, '/data/bucket');
  assert.ok(refused!.statement.startsWith('槽位 /bucket：bucket 必须是测试环境名；按 slots.schema.json 的形状修正'), refused!.statement);
});
