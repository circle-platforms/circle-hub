// How a sentence written in Chinese is found in a catalogue (decision 407): the sentence is the key, with {0}, {1} … for what a program
// fills in. Pure.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertLinearGrowth } from '../../hub/testing/growth.ts';
import { sentencesOf } from './sentences.ts';

const say = sentencesOf({
  '没有叫 {0} 的合成对象': 'There is no synthetic object {0}',
  '没有叫 {0} 的合成对象，请先登记': 'There is no synthetic object {0}. Register it first',
  '合成条目 {0} 有 {1} 处错误：{2}': 'Errors of the synthetic item {0} ({1}): {2}',
  '标题“{0}”已经用过了合成名字': 'The title “{0}” is in use',
  '合成标题 {0} 太长{1}{2}': 'The synthetic title “{0}” is too long{1}{2}',
  '，多出 {0} 个字符': ', by {0} characters',
  '（没有保存）': ' (not saved)',
  '读不到合成原件': 'The synthetic original could not be read',
  '稍后再读合成原件一次': 'Read the synthetic original again later',
  '缺少合成预订：{0}': 'Without a synthetic booking: {0}',
  '甲乙': 'a and b',
  '合成预订已过期；请重新预订': 'The synthetic booking has ended. Book again',
  '合成包 {0} 没有安装；缺 {1}': 'The synthetic pack {0} is not installed. Missing: {1}',
  '必须是合成列表': 'must be a synthetic list',
  '{0} 和 {1}': '{0} and {1}',
  '合成第 {0} 步没有断言；下一步补上': 'Synthetic step {0} has no assertion. Next: add it',
  '按合成合约检查': 'Checked against the synthetic contract',
  '；身份 {0}': '; identity {0}',
  '合成字段差异 {0} 处：': 'Synthetic field differences ({0}): ',
  '旧 {0}': 'old {0}',
  '新 {0}': 'new {0}',
  '合成标签 {0}': 'synthetic tag {0}',
  'schema 必须是 {0}': 'schema must be {0}',
  '合成主机 {0} 的检查没有做': 'The check of the synthetic host {0} was not done',
  '无权限：您不能用合成环境 {0}': 'Not permitted: you cannot use the synthetic environment {0}',
  '标签 {0}': 'tags: {0}',
  '反向': 'negative',
  '{0} 次{1}': '{0} {1}',
  '合成系统 {0}（{1}）没有分配给您': 'The synthetic system {0} ({1}) is not assigned to you',
});

test('a sentence is found by itself or by its fixed text, and the entry with the most fixed text wins', () => {
  assert.equal(say('读不到合成原件'), 'The synthetic original could not be read');
  assert.equal(say('没有叫 x-1 的合成对象'), 'There is no synthetic object x-1');
  assert.equal(say('没有叫 x-1 的合成对象，请先登记'), 'There is no synthetic object x-1. Register it first');
  assert.equal(say('别人写的一句话'), undefined);
  assert.equal(say('Already English'), undefined);
});

test('what is filled in is English too when it is a sentence, a list or a word of the vocabulary, and a quotation when somebody wrote it', () => {
  assert.equal(say('合成条目 a 有 2 处错误：读不到合成原件'), 'Errors of the synthetic item a (2): The synthetic original could not be read');
  assert.equal(say('缺少合成预订：甲乙、dut0、张三'), 'Without a synthetic booking: a and b, dut0, “张三”');
  assert.equal(say('缺少合成预订：已受理'), 'Without a synthetic booking: accepted');
  assert.equal(say('缺少合成预订：dut0、dut1（a/b.md）'), 'Without a synthetic booking: dut0, dut1 (a/b.md)', 'marks alone are written as English writes them');
  assert.equal(say('缺少合成预订：run_1，多出 3 个字符'), 'Without a synthetic booking: run_1, by 3 characters', 'a value with a piece after it');
  assert.equal(say('标题“甲乙”已经用过了合成名字'), 'The title “甲乙” is in use', 'what stands in quotation marks is somebody’s and stays');
  assert.equal(say('合成主机  的检查没有做'), 'The check of the synthetic host was not done', 'where nothing is filled in, no second space stays');
  assert.equal(say('合成标题 长标题 太长，多出 3 个字符（没有保存）'), 'The synthetic title “长标题” is too long, by 3 characters (not saved)', 'two pieces side by side are one insertion, and each piece is found');
  // A command may hold {0} of its own, for a cell that is filled in later: it is no place of the frame.
  assert.equal(say('合成条目 a 有 2 处错误：demo add {0}'), 'Errors of the synthetic item a (2): demo add {0}');
});

test('sentences that a program joined are each found; with own the ones that are not known are quoted', () => {
  assert.equal(say('读不到合成原件；稍后再读合成原件一次'), 'The synthetic original could not be read. Read the synthetic original again later');
  assert.equal(say('读不到合成原件。'), 'The synthetic original could not be read');
  assert.equal(say('合成预订已过期；请重新预订；读不到合成原件'), 'The synthetic booking has ended. Book again. The synthetic original could not be read', 'an entry may hold a semicolon itself');
  assert.equal(say('合成包 a 没有安装；缺 x；合成包 b 没有安装；缺 y'), 'The synthetic pack a is not installed. Missing: x. The synthetic pack b is not installed. Missing: y', 'and does not reach over into the next sentence');
  assert.equal(say('/items/0 必须是合成列表'), '/items/0 must be a synthetic list', 'a sentence after the place it is about');
  assert.equal(say('parser@1：读不到合成原件'), 'parser@1: The synthetic original could not be read');
  assert.equal(say('不存在：读不到合成原件。稍后再读合成原件一次。'), 'Not found: The synthetic original could not be read. Read the synthetic original again later');
  assert.equal(say('读不到合成原件；别人写的'), undefined, 'a text that is not all the program’s stays as it was written');
  assert.equal(say('读不到合成原件；别人写的', true), 'The synthetic original could not be read. “别人写的”');
});

test('what a program puts before, behind and under a sentence is read with it', () => {
  assert.equal(say('合成第 2 步没有断言；下一步补上（按合成合约检查；身份 a1）'), 'Synthetic step 2 has no assertion. Next: add it (Checked against the synthetic contract; identity a1)', 'a mark inside brackets parts nothing, and an entry with its mark says itself how it goes on');
  assert.equal(say('读不到合成原件；schema 必须是 a@1'), 'The synthetic original could not be read. schema must be a@1', 'a name keeps its letters at the beginning of a sentence');
  assert.equal(say('合成字段差异 2 处：/help 旧 a → 新 b；/type 旧 int → 新 float'), 'Synthetic field differences (2): /help old a → new b. /type old int → new float', 'a header with its colon, and then its list');
  assert.equal(say('读不到合成原件\n  /items/0 必须是合成列表'), 'The synthetic original could not be read\n  /items/0 must be a synthetic list', 'each line is read on its own');
  assert.equal(say('登录功能｜合成标签 a｜合成标签 b'), '“登录功能” | synthetic tag a | synthetic tag b', 'so are the fields of one line');
  assert.equal(say('登录功能・合成第 2 步没有断言；下一步补上'), '“登录功能” · Synthetic step 2 has no assertion. Next: add it', 'a title before a sentence that is mostly the program’s');
  assert.equal(say('反向｜标签 登录｜反向｜读不到合成原件'), '“反向” | tags: “登录” | negative | The synthetic original could not be read', 'a title of one word stays the title, and a field holds a name');
  assert.equal(say('登录功能｜合成标签 a｜合成标签 b｜反向'), '“登录功能” | synthetic tag a | synthetic tag b | negative', 'a line has one title');
  assert.equal(say('读不到合成原件｜标签 登录｜反向'), 'The synthetic original could not be read | tags: “登录” | “反向”', 'which stands last where the first field is the program’s');
  assert.equal(say('合成系统 登录（测试）（a:b）没有分配给您'), 'The synthetic system “登录（测试）” (a:b) is not assigned to you', 'a name keeps the brackets of its own');
  assert.equal(say('您不能用合成环境 e1'), 'You cannot use the synthetic environment e1', 'a refusal without its category, which the answer says');
});

test('a frame of little fixed text does not cut up what somebody wrote', () => {
  assert.equal(say('缺少合成预订：a 和 b'), 'Without a synthetic booking: a and b');
  assert.equal(say('缺少合成预订：设备的网络 和 电源都坏了'), 'Without a synthetic booking: “设备的网络 和 电源都坏了”');
  assert.equal(say('缺少合成预订：手册、命令树都没有写'), 'Without a synthetic booking: “手册、命令树都没有写”');
  assert.equal(say('缺少合成预订：重试 3 次'), 'Without a synthetic booking: “重试 3 次”', 'and takes nothing off its end');
});

test('a word is the program’s only where the field holds its sentences', () => {
  assert.equal(say('甲乙'), undefined);
  assert.equal(say('甲乙', true), 'a and b');
});

test('looking a text up costs what the text is long, also when it is full of what looks like the pieces of an entry', { timeout: 60_000 }, () => {
  assertLinearGrowth('joined', (n: number) => '合成条目 '.repeat(n) + '有 处错误：'.repeat(n), (text: string) => say(text, true), { small: 20 });
  assertLinearGrowth('marks', (n: number) => '，合成标签 甲；'.repeat(n), (text: string) => say(text, true), { small: 20 });
});
