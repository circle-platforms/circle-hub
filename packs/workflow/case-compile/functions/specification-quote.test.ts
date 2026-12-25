import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BriefKnowledge } from './authoring-brief.ts';
import { commandsDescribedAt } from './specification.ts';
import { placeIn, quotedIn, sameWords } from './specification-quote.ts';

const SPEC = ['# 合成规格', '', '## 问题陈述', '', '旧版不支持自定义间隔。', '', '## 功能描述', '', '2.  每个窗口的间隔默认值为 60，超过上限后，不报错', '', '> 终端**不得**超过上限。 由于当前设计限制处于', '> "保留"状态的窗口会计入上限。', ''].join('\r\n');

test('a quote stands for the passage of the file that has its words, over the line ends and the marks of the file', () => {
  assert.equal(quotedIn(SPEC, '超过上限后，不报错'), '超过上限后，不报错');
  assert.equal(quotedIn(SPEC, '终端不得超过上限。由于当前设计限制处于“保留”状态的窗口会计入上限。'), '终端**不得**超过上限。 由于当前设计限制处于\r\n> "保留"状态的窗口会计入上限。', 'a sentence of a wrapped paragraph is copied as one line');
  for (const other of ['超过上限后不报错', '超过上限后，报错', '超过下限后，不报错', '', ' \n', '\u200B']) assert.equal(quotedIn(SPEC, other), null, JSON.stringify(other));
});

test('a sign that prints nothing is no difference between a text and its copy: a refusal for one shows two texts that look the same', () => {
  for (const sign of ['\u200B', '\u200D', '\u2060', '\uFEFF', '\u00AD', '\u00A0', '\u3000']) {
    assert.equal(quotedIn(`两侧${sign}协议相同。`, '协议相同'), '协议相同');
    assert.equal(quotedIn(`两侧${sign}协议相同。`, '两侧协议相同'), `两侧${sign}协议相同`, 'what is kept is the passage as the file has it');
    assert.deepEqual([sameWords(`两侧${sign}协议`, '两侧协议'), sameWords(sign, ''), sameWords(`两侧${sign}协议`, '两侧协')], [true, true, false]);
  }
});

test('the place of a passage is its line and the heading it stands under: a sentence on the problem a specification solves is no sentence on what it asks for', () => {
  assert.deepEqual(placeIn(SPEC, '超过上限后，不报错'), { line: 9, heading: '功能描述' });
  assert.deepEqual(placeIn(SPEC, '旧版不支持自定义间隔。'), { line: 5, heading: '问题陈述' });
  assert.deepEqual(placeIn('没有标题的一行\n第二行', '第二行'), { line: 2 });
  assert.equal(placeIn(SPEC, '没有这一句'), null);
});

test('a passage is about the commands that the specification describes where it stands, and about none that can be named where it describes no command there', () => {
  const knowledge: BriefKnowledge = { root: 'a'.repeat(64), lines: new Map(), nodes: new Map(Object.entries({ '/commands': ['widget', 'show'], '/commands/widget': ['limit'], '/commands/widget/limit': [], '/commands/show': ['widget'], '/commands/show/widget': [] }).map(([path, children]) => [path, { path, children: children.map((name) => ({ name, path: `${path}/${name}` })), entries: children.length ? [] : [{ statement: '合成', reference: 'tree:合成' }] }])) };
  const text = '# 合成规格\n\n## 功能描述\n\n超过上限后，不报错\n\n## 命令\n\nwidget limit <int>\n\n设置上限，默认 60\n\nshow widget\n\n列出全部窗口\n';
  assert.deepEqual(['超过上限后，不报错', '设置上限，默认 60', '列出全部窗口', '没有这一句'].map((passage) => commandsDescribedAt(text, passage, knowledge)), [null, ['/commands/widget/limit'], ['/commands/show/widget'], null]);
});
