import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kityminderParser, normalizeMindmap } from '../../../api.ts';
import { analyzeStructure, documentIdOf, readMindmapCases, rootDocumentId } from './index.ts';
const parse = (root: any) => kityminderParser.parse(Buffer.from(JSON.stringify({ root })), {}).model;
const node = (id: string, text: string, children: any[] = [], data = {}) => ({ data: { id, text, ...data }, children });
const caseNode = (text: string, children: any[], data = {}) => node('case', text, children, { autoid: 'ORBIT-1', auto: 'YES', ...data });
const view = (c: any) => analyzeStructure(parse(node('root', 'ORBIT', [c])), 'a'.repeat(64), [1]);
test('body actions and multiple leaf expectations share one exact structural projection', () => { const c = caseNode('1.执行合成动作 [one]\n2.读取合成结果 [two]', [node('e', '[one]第一条\n[two]第二条')]); const r = view(c); assert.equal(r.cases[0].eligible, true); assert.equal(r.cases[0].atoms.length, 4); assert.deepEqual(r.cases[0].atoms.filter(a => a.kind === 'expectation').map(a => a.after), [['a1'], ['a2']]); assert.equal(r.cases[0].atoms[0].text, '1.执行合成动作 [one]\n'); });
test('a label in the full-width brackets of a Chinese keyboard is read like one in square brackets, and a word in them is none', () => {
  const read = (open: string, close: string) => view(caseNode(`1.执行合成动作 ${open}check1${close}\n2.读取合成结果 ${open}check2${close}`, [node('e', `${open}check1${close}第一条\n${open}check2${close}第二条`)])).cases[0].atoms.map((a) => [a.id, a.kind, a.content, a.labels, a.after]);
  assert.deepEqual(read('【', '】'), read('[', ']'));
  assert.deepEqual(read('【', '】').slice(2), [['a3', 'expectation', '第一条', ['check1'], ['a1']], ['a4', 'expectation', '第二条', ['check2'], ['a2']]]);
  assert.deepEqual(view(caseNode('动作', [node('e', '【提示】第一行\n【check1]第二行')])).cases[0].atoms.filter((a) => a.kind === 'expectation').map((a) => a.text), ['【提示】第一行\n【check1]第二行'], 'words and a pair that does not match are text');
});
test('a heading in full-width brackets is no label where the case has it at one end alone, and its case is read as it stands', () => {
  const read = (steps: string, expected: string) => { const one = view(caseNode(steps, [node('e', expected)])).cases[0]!; return [one.eligible, ...one.atoms.map((a) => [a.content, a.labels, a.after])]; };
  for (const expected of ['【IPv6】能访问', '【IPv4】一\n【IPv6】二']) assert.deepEqual(read('1.甲\n2.乙', expected), [true, ['甲', ['1'], []], ['乙', ['2'], []], [expected, [], ['a1', 'a2']]]);
  assert.deepEqual(read('访问服务器【IPv6】', '1.成功\n2.有记录').slice(0, 2), [true, ['访问服务器【IPv6】', [], []]]);
  // The heading stands in the text of the result whose label is before it.
  assert.deepEqual(read('1.甲【check1】\n2.乙【check2】', '【check1】一\n【IPv6】二\n【check2】三').slice(3), [['一\n【IPv6】二', ['check1'], ['a1']], ['三', ['check2'], ['a2']]]);
  assert.deepEqual(read('1.甲[check1]\n2.乙[check2]', '【check1】一\n【check2】二').slice(3), [['一', ['check1'], ['a1']], ['二', ['check2'], ['a2']]], 'the two ends may have other brackets');
  assert.equal(read('1.甲\n2.乙', '[IPv6]能访问')[0], false, 'in square brackets it is a label, and its step is missing');
});
test('an address at the beginning of a line is no list number, and a number before one is', () => {
  const contents = (text: string, kind: string) => view(caseNode('1.动作甲\n2.动作乙', [node('e', '1.期望')])) && view(kind === 'action' ? caseNode(text, [node('e', '期望')]) : caseNode('动作', [node('e', text)])).cases[0].atoms.filter((a) => a.kind === kind).map((a) => [a.content, a.number_label]);
  for (const kind of ['action', 'expectation']) {
    assert.deepEqual(contents('192.0.2.9 分别通过tcp和udp请求', kind), [['192.0.2.9 分别通过tcp和udp请求', null]], kind);
    assert.deepEqual(contents('1.192.0.2.9 可以访问\n2.192.0.2.0/24 有路由', kind), [['192.0.2.9 可以访问', '1'], ['192.0.2.0/24 有路由', '2']], kind);
    assert.deepEqual(contents('1.200 OK\n2.404', kind), [['200 OK', '1'], ['404', '2']], kind);
  }
});
test('an expected node with blanks alone asks for nothing beside another one, and is an empty sentence where it is the only one', () => {
  const read = (...texts: string[]) => { const model = parse(node('root', 'ORBIT', [caseNode('合成标题', [node('s', '步骤', texts.map((text, n) => node('e' + n, text)))])])), [c] = readMindmapCases({ model, sha256: 'a'.repeat(64) }).cases; return [c!.expected_nodes.map((one) => one.text), c!.missing]; };
  assert.deepEqual(read('期望', ' \n'), [['期望'], []]);
  assert.deepEqual(read(' ')[1], ['存在空的用例原句；作者补完整原文']);
});
test('title steps expectations retains multiline unnumbered expectations as one atom', () => { const r = view(caseNode('合成标题', [node('s', '执行动作', [node('e', '第一行\n第二行')])])); assert.equal(r.cases[0].layout, 'title_steps_expectations'); assert.equal(r.cases[0].atoms.length, 3); assert.equal(r.cases[0].atoms[0].kind, 'intent'); assert.equal(r.cases[0].atoms[2].text, '第一行\n第二行'); });
test('explicit nonautomatic fields are excluded and a spelling outside the closed set stays unknown', () => { const no = view(caseNode('动作', [node('e', '期望')], { auto: 'NO' })); assert.equal(no.cases[0].eligible, false); assert.equal(no.cases[0].excluded.length, 1); const unknown = view(caseNode('动作', [node('e', '期望')], { auto: 'yes' })); assert.ok(unknown.cases[0].missing.some(v => v.includes('auto'))); });
test('autoid without review tags qualifies and missing ids are reported rather than silently skipped', () => { assert.equal(view(caseNode('动作', [node('e', '期望')])).cases[0].eligible, true); const r = view(node('c', '动作', [node('e', '期望')], { priority: 2 })); assert.ok(r.unclassified.length); });
test('nested cases, wrong depths and unbound expectations remain explicit', () => { assert.ok(view(caseNode('父用例', [caseNode('子用例', [node('e', '期望')])])).unclassified.length); const r = analyzeStructure(parse(node('root', 'ORBIT', [caseNode('动作', [node('e', '期望')])])), 'a'.repeat(64), [2]); assert.ok(r.cases[0].excluded.length); });
test('an unlabeled expectation under several actions binds to them as one step, a label or number matching none stays unbound', () => { const r = view(caseNode('1.动作一\n2.动作二', [node('e', '没有定位的期望')])); assert.equal(r.cases[0].eligible, true); assert.deepEqual(r.cases[0].atoms.filter(a => a.kind === 'expectation').map(a => a.after), [['a1', 'a2']]); assert.ok(view(caseNode('1.动作一\n2.动作二', [node('e', '[three]期望')])).unclassified.length); assert.ok(view(caseNode('1.动作一\n2.动作二', [node('e', '3.期望')])).unclassified.length); assert.ok(view(caseNode('1.动作一\n2.动作二', [node('e', '期望', [], { step_ref: 3 })])).unclassified.length); });
test('the title words never determine qualification, layout or atom kind', () => { const a = view(caseNode('任意名称', [node('e', '任意字面')])), b = view(caseNode('show no conflict expected configuration', [node('e', 'some value')])); assert.deepEqual(a.cases.map(c => [c.eligible, c.layout, c.atoms.map(a => a.kind)]), b.cases.map(c => [c.eligible, c.layout, c.atoms.map(a => a.kind)])); });
test('numbered expectation atoms bind by exact authored numbers and duplicate numbers stay unknown', () => { const r = view(caseNode('1.动作甲\n2.动作乙', [node('e', '1.期望甲\n2.期望乙')])); assert.equal(r.cases[0].eligible, true); assert.deepEqual(r.cases[0].atoms.filter(a => a.kind === 'expectation').map(a => a.after), [['a1'], ['a2']]); assert.ok(view(caseNode('1.动作甲\n1.动作乙', [node('e', '1.期望')])).unclassified.length); });
test('unmarked leaves and duplicate automation ids are reported, declared notes and root cases have explicit roles', () => { assert.equal(view(node('plain', '无资格声明')).unclassified.length, 1); assert.equal(view(node('note', '明确注记', [], { compile_role: 'note' })).unclassified.length, 0); const source = parse(node('root', 'ORBIT', [caseNode('动作', [node('e', '期望')]), node('second', '另一个动作', [node('e2', '期望')], { autoid: 'ORBIT-1', auto: 'YES' })])); assert.ok(analyzeStructure(source, 'a'.repeat(64), [1]).cases.every(c => !c.eligible)); assert.equal(analyzeStructure(parse(caseNode('动作', [node('e', '期望')])), 'a'.repeat(64), [0]).cases[0].eligible, true); });
test('an expectation label does not erase its unique structural parent, while conflicting explicit references stay unknown', () => { assert.equal(view(caseNode('唯一动作', [node('e', '[check1]描述性期望')])).cases[0].eligible, true); assert.ok(view(caseNode('1.动作 [left]', [node('e', '[right]期望')])).unclassified.length); assert.ok(view(caseNode('1.动作', [node('e', '2.期望')])).unclassified.length); });
const roles = (c: any) => c.atoms.map((a: any) => `${a.kind}:${a.content}:${a.after.join(',')}`);
test('a chain of steps reads as its actions in order and the leaf at its end is the last action\'s expectation', () => { const r = view(caseNode('合成标题', [node('p', '合成前置', [], { priority: 3 }), node('s1', '第一步', [node('s2', '第二步', [node('s3', '第三步', [node('e', '合成期望')], { priority: 20 })], { priority: 20 })], { priority: 20 })])); assert.equal(r.cases[0].layout, 'steps_tree_expectations'); assert.equal(r.cases[0].eligible, true); assert.deepEqual(roles(r.cases[0]), ['intent:合成标题:', 'action:合成前置:', 'action:第一步:', 'action:第二步:', 'action:第三步:', 'expectation:合成期望:a5']); });
test('a declared precondition leaf is an action no expectation follows, in every layout, and leaves the other shapes as they were', () => { const steps = view(caseNode('合成标题', [node('p', '合成前置', [], { priority: 3 }), node('s', '步骤', [node('e', '期望')])])); assert.equal(steps.cases[0].layout, 'title_steps_expectations'); assert.deepEqual(roles(steps.cases[0]), ['intent:合成标题:', 'action:合成前置:', 'action:步骤:', 'expectation:期望:a3']); const body = view(caseNode('合成动作', [node('p', '合成前置', [], { priority: '3' }), node('e', '期望')])); assert.equal(body.cases[0].layout, 'case_body_expectations'); assert.deepEqual(roles(body.cases[0]), ['action:合成前置:', 'action:合成动作:', 'expectation:期望:a2']); });
test('a leaf beside a step is an action, not an expectation; with no step at all a leaf stays the case body\'s expectation', () => { const mixed = view(caseNode('合成标题', [node('a', '没有期望的步骤'), node('s', '步骤', [node('e', '期望')])])); assert.equal(mixed.cases[0].eligible, true); assert.deepEqual(roles(mixed.cases[0]), ['intent:合成标题:', 'action:没有期望的步骤:', 'action:步骤:', 'expectation:期望:a3']); const leaves = view(caseNode('合成动作', [node('e1', '期望一'), node('e2', '期望二')])); assert.equal(leaves.cases[0].layout, 'case_body_expectations'); });
test('a step between steps keeps its own leaves as its expectations, in document order', () => { const r = view(caseNode('合成标题', [node('s1', '第一步', [node('e1', '第一期望'), node('s2', '第二步', [node('e2', '第二期望')])])])); assert.deepEqual(roles(r.cases[0]), ['intent:合成标题:', 'action:第一步:', 'expectation:第一期望:a2', 'action:第二步:', 'expectation:第二期望:a4']); });
test('roles never depend on the words: the same tree with other text has the same kinds', () => { const shape = (a: string, b: string, c: string) => view(caseNode(a, [node('s', b, [node('e', c)])])).cases[0].atoms.map((x: any) => x.kind); assert.deepEqual(shape('期望', '成功', '配置'), shape('配置', '期望', '成功')); });
test('a key with no value declares nothing: a group node with an empty autoid is no case and its cases are not nested', () => { const group = (value: unknown) => node('g', '分组', [caseNode('合成标题', [node('s', '步骤', [node('e', '期望')])])], { autoid: value, auto: value }); for (const value of [null, '']) { const r = analyzeStructure(parse(node('root', 'ORBIT', [group(value)])), 'a'.repeat(64)); assert.equal(r.cases.length, 1); assert.equal(r.cases[0].eligible, true); } const filled = analyzeStructure(parse(node('root', 'ORBIT', [group('ORBIT-2')])), 'a'.repeat(64)); assert.equal(filled.cases.some(c => c.missing.some(m => m.startsWith('嵌套用例'))), true); });
test('a bare case and a declaration the tree contradicts stay explicit and say so', () => { const bare = view(caseNode('只有标题', [])); assert.equal(bare.cases[0].layout, null); assert.deepEqual(bare.cases[0].missing, ['用例节点下没有动作或预期结果；作者在脑图里补节点后重读']); const wrong = view(caseNode('标题', [node('e', '叶子')], { compile_layout: 'title_steps_expectations' })); assert.equal(wrong.cases[0].layout, null); assert.deepEqual(wrong.cases[0].missing, ['声明的布局与节点结构不符；作者改 compile_layout 或节点后重读']); const unknown = view(caseNode('标题', [node('s', '步骤', [node('e', '叶子')])], { compile_layout: 'other' })); assert.equal(unknown.cases[0].layout, null); });

test('readMindmapCases unifies module counts, case rules, imprecise/malformed autoids, and documentIdOf in one pass', () => {
  const m = parse(node('root', '根文档', [
    node('m1', '模块甲', [
      caseNode('带标签用例', [node('s1', '步骤一', [node('e1', '期望一')])], { resource: ['功能'], autoid: '990000000000000031' }),
      node('c2', '纯标记用例', [node('s2', '步骤二', [node('e2', '期望二')])], { priority: 2, autoid: 'bad-id', auto: 'YES' }),
    ], { priority: 1 }),
    node('m2', '模块乙', [caseNode('排除用例', [node('e3', '期望三')], { auto: 'NO', autoid: '990000000000000033' })], { priority: 1 }),
  ]));
  const marked = readMindmapCases({ model: m, sha256: 'b'.repeat(64), external: 'agile:mindmap:7701@r1', rule: 'marked', autoid_pattern: '^[0-9]{18}$' });
  assert.equal(marked.document_id, '7701');
  assert.equal(marked.marked_only, 2);
  assert.equal(marked.modules.length, 2);
  assert.deepEqual(marked.modules.map((x) => [x.title, x.cases, x.automated, x.excluded]), [['模块甲', 2, 1, 0], ['模块乙', 1, 0, 1]]);
  assert.deepEqual(marked.malformed_autoids.map((x) => x.value), ['bad-id']);
  assert.ok(marked.problems.some((p) => p.code === 'autoid_malformed' && p.selector === 'n/c2'));
  const tagged = readMindmapCases({ model: m, sha256: 'b'.repeat(64), rule: 'tagged' });
  assert.equal(tagged.cases.length, 1);
  assert.equal(tagged.candidates, 1);
  assert.equal(documentIdOf(null, { id: 'm1' }, rootDocumentId(m)), 'm1');
  assert.match(rootDocumentId({ nodes: [{ text: '无号树', data: {}, children: [] }] }), /^tree-[0-9a-f]{64}$/);
  assert.throws(() => normalizeMindmap(Buffer.from('[]')), { name: 'MindmapCallError', message: /^Invalid parameters: / });
});

const read = (...children: any[]) => readMindmapCases({ model: parse(node('root', 'ORBIT', children)), sha256: 'c'.repeat(64) });
const numbered = (id: string, text: string, data = {}) => node(id, text, [node(`${id}-e`, '期望')], { autoid: `ORBIT-${id}`, auto: 'YES', priority: 2, ...data });
const said = (one: any) => (one.branch_notes ?? []).map((n: any) => [n.text, n.depth, n.node_id]);

test('what the author wrote once for a branch goes to every case below it, from the root down, with its reference and the level it stands under', () => {
  const r = read(
    node('p0', '整份的前置', [], { priority: 3 }),
    node('m', '模块', [
      node('p1', '第一行\n第二行', [], { priority: '3' }),
      numbered('1', '用例一'),
      node('sub', '子模块', [numbered('2', '用例二')], { priority: 1 }),
      node('p2', '写在后面的说明', [], { compile_role: 'note' }),
    ], { priority: 1 }),
    numbered('3', '用例三'),
  );
  const [one, two, three] = r.cases;
  assert.deepEqual(said(one), [['整份的前置', 0, 'p0'], ['第一行\n第二行', 1, 'p1'], ['写在后面的说明', 1, 'p2']]);
  assert.deepEqual(said(two), said(one));
  assert.deepEqual(said(three), [['整份的前置', 0, 'p0']]);
  assert.equal(one!.path[one!.branch_notes![1]!.depth], '模块');
  assert.equal(one!.branch_notes![1]!.reference, `src:${'c'.repeat(64)}/kityminder@1/n/p1`);
  assert.deepEqual(r.unclassified, []);
});

test('the mark of the author tells a note from a case he left unfinished, and a leaf without a mark stays unclassified', () => {
  const beside = (data: object) => { const r = read(node('m', '模块', [node('leaf', '一句话', [], data), numbered('1', '用例一')])); return { notes: said(r.cases.find((c) => c.autoid === 'ORBIT-1')).length, cases: r.cases.length, unclassified: r.unclassified.map((u) => u.selector) }; };
  const note = { notes: 1, cases: 1, unclassified: [] };
  assert.deepEqual(beside({ priority: 3 }), note);
  assert.deepEqual(beside({ priority: 3, resource: ['1_2_3'] }), note, 'a tag makes no case of a marked precondition');
  assert.deepEqual(beside({ compile_role: 'note', priority: 2 }), note, 'a declared role goes before the mark');
  assert.deepEqual(beside({}), { notes: 0, cases: 1, unclassified: ['n/leaf'] });
  for (const unfinished of [{ priority: 2 }, { resource: ['Function'] }]) assert.equal(beside(unfinished).notes, 0);
  for (const named of [{ priority: 3, autoid: 'ORBIT-9' }, { priority: 3, auto: 'YES' }, { priority: 3, compile_role: 'case' }]) assert.deepEqual([beside(named).notes, beside(named).cases], [0, 2]);
  assert.equal(beside({ priority: 3, compile_role: 'group' }).notes, 0);
});

test('a marked leaf that no case stands below, or without words, reaches nobody, and its author is asked about it', () => {
  const r = read(
    node('m', '模块', [node('pre', '前置条件', [node('p1', '先建一个服务', [], { priority: 3 }), node('p2', '再发一个请求', [], { priority: 3, resource: ['1_2_3'] }), node('p3', '只是说明', [], { compile_role: 'note' })]), numbered('1', '用例一'), node('blank', ' ', [], { priority: 3 })]),
  );
  assert.deepEqual([r.cases.map((c) => c.autoid), said(r.cases[0])], [['ORBIT-1'], []]);
  assert.deepEqual(r.unclassified.map((u) => u.selector).sort(), ['n/blank', 'n/p1', 'n/p2']);
  assert.deepEqual(r.problems.map((p) => p.code), ['leaf_unclassified', 'leaf_unclassified', 'leaf_unclassified']);
  const alone = readMindmapCases({ model: parse(node('root', '只有一句话', [], { priority: 3 })), sha256: 'c'.repeat(64) });
  assert.deepEqual(alone.unclassified.map((u) => u.selector), ['n/root']);
});

test('a precondition inside a case is that case\'s own, with a tag too, and a map without notes reads as it did', () => {
  const inside = read(node('m', '模块', [numbered('1', '用例一', {}), node('2', '用例二', [node('p', '自己的前置', [], { priority: 3, resource: ['1_2_3'] }), node('s', '步骤', [node('e', '期望')])], { autoid: 'ORBIT-2', auto: 'YES' })]));
  assert.ok(inside.cases.every((c) => c.eligible && !Object.hasOwn(c, 'branch_notes')));
  assert.deepEqual(inside.cases[1]!.atoms.map((a) => a.content), ['用例二', '自己的前置', '步骤', '期望']);
});
