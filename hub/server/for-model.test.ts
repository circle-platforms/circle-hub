// The language of an answer (the owner's decision of 2026-12-25): what stands in Chinese has its English beside it, and a model gets the
// English; what has none stays as it was written and is quoted where a sentence of the Hub holds it. Pure: plain values.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { PROTOCOL_CODES } from '../../contracts/generated/protocol.ts';
import { CATALOGUE } from './english/catalogue.ts';
import { englishOf, forModel, isEnglish, said, withEnglish } from './for-model.ts';

test('a text is quoted word for word where it is Chinese, and left alone where only a quotation in it is', () => {
  assert.equal(said('The run is open'), 'The run is open');
  assert.equal(said('合成事实“甲”'), '“合成事实“甲””');
  assert.equal(said('There is no workflow named “用例评审”'), 'There is no workflow named “用例评审”');
  assert.equal(isEnglish('received "合成值", allowed: a, b'), true);
  assert.equal(isEnglish('外面 “inside”'), false);
});

test('the English beside a text takes its place in errors, notes, facts, claims and their findings, and nothing of it is left behind', () => {
  const claim = { statement: { text: '合成陈述', verdict: 'fail', data: { english: 'A synthetic statement', problems: [{ pointer: '/a', message: '合成问题', english: 'A synthetic problem' }, { pointer: '/b', message: '没有英文' }] } } };
  const value = {
    errors: [{ code: 'SOURCE_ABSENT', message: '合成拒绝', fix: '合成修正', english: { message: 'A synthetic refusal', fix: 'A synthetic step' } }],
    dispatch: [{ text: '合成说明', next_action: '合成步骤', english: { text: 'A synthetic note', next_action: 'A synthetic next step' }, missing_facts: [{ fact: '合成事实', next_action: '合成步骤', residue: true, english: { fact: 'A synthetic fact', next_action: 'Do it' } }] }],
    result: { partitions: { accepted: [{ requirements: [{ claims: [claim, { statement: { text: '只有陈述', data: { english: 'Only a statement' } } }] }] }] } },
  };
  const told = forModel(value);
  assert.deepEqual(told.errors, [{ code: 'SOURCE_ABSENT', message: 'A synthetic refusal', fix: 'A synthetic step' }]);
  assert.deepEqual(told.dispatch, [{ text: 'A synthetic note', next_action: 'A synthetic next step', missing_facts: [{ fact: 'A synthetic fact', next_action: 'Do it', residue: true }] }]);
  const [first, second] = told.result.partitions.accepted[0]!.requirements[0]!.claims;
  assert.deepEqual(first, { statement: { text: 'A synthetic statement', verdict: 'fail', data: { problems: [{ pointer: '/a', message: 'A synthetic problem' }, { pointer: '/b', message: '没有英文' }] } } });
  assert.deepEqual(second, { statement: { text: 'Only a statement' } });
  assert.equal(value.errors[0]!.message, '合成拒绝', 'the answer it was made from keeps both');
});

test('an error without English is told by its code, with its own words as a quotation; one of a code nobody registered stays as it is', () => {
  const { when, fix } = PROTOCOL_CODES.SOURCE_ABSENT.english;
  assert.deepEqual(forModel({ code: 'SOURCE_ABSENT', message: '没有合成对象', fix: PROTOCOL_CODES.SOURCE_ABSENT.fix, path: '/x' }), { code: 'SOURCE_ABSENT', message: `${when}: “没有合成对象”`, fix, path: '/x' });
  assert.deepEqual(forModel({ code: 'SOURCE_ABSENT', message: PROTOCOL_CODES.SOURCE_ABSENT.when, fix: '合成步骤' }), { code: 'SOURCE_ABSENT', message: when, fix: '合成步骤' });
  const unknown = { code: 'synthetic.code', message: '合成事实' };
  assert.equal(forModel(unknown), unknown);
  // English for the message alone: the registered next step still gets its own.
  assert.deepEqual(forModel({ code: 'SOURCE_ABSENT', message: '甲', fix: PROTOCOL_CODES.SOURCE_ABSENT.fix, english: { message: 'A' } }), { code: 'SOURCE_ABSENT', message: 'A', fix });
});

test('what an author, a parser or a caller wrote is not touched, and an answer without Chinese of the Hub is the same object', () => {
  const value = { items: [{ id: 'a', fields: { code: 'SOURCE_ABSENT', message: '作者写的', english: { message: 'the author' } } }], content: { text: '原文', structure: { code: 'X', message: '解析器写的' } } };
  assert.equal(forModel(value), value);
  assert.equal(forModel(null), null);
});

test('few words are a sentence of the Hub in a note, which only a program writes, and a name everywhere else', () => {
  assert.deepEqual(forModel({ note: '测试环境 edge-a，bench-a', label: '测试环境 edge-a' }), { note: 'Test environment: edge-a, bench-a', label: '测试环境 edge-a' });
  assert.deepEqual(forModel({ items: [{ label: '测试环境 edge-a', summary: '测试环境 edge-a' }], summary: '测试环境 edge-a' }), { items: [{ label: '测试环境 edge-a', summary: 'Test environment: edge-a' }], summary: '测试环境 edge-a' });
});

test('a list of sentences that a program wrote is English line by line', () => {
  assert.deepEqual(forModel({ diagnostics: ['这是预览，不是证据：提交时 Hub 会在边界上重新解析', '别人写的'], premises: ['适用条件：未声明'] }),
    { diagnostics: ['This is a preview, not evidence. When you submit, the Hub resolves it again at its boundary', '别人写的'], premises: ['Conditions under which the entry applies: undeclared'] });
});

test('what an account can do is told to a model in English, the next steps and what is missing of an environment as well', () => {
  const environments = [{ name: '合成环境', missing: ['租约记录不等于远端作业或物理环境状态；没有租约不代表环境空闲'] }], denials = [{ reason: '尚无可用的已分配业务系统', nextAction: '请管理员向所属团队或全体账户分配所需业务系统' }];
  const told = forModel({ member_capabilities: { environments, denials } }).member_capabilities;
  assert.equal(told.environments[0]!.name, '合成环境');
  assert.deepEqual([...told.environments[0]!.missing, ...Object.values(told.denials[0]!)].filter((text) => !isEnglish(text)), []);
});

test('every field of an answer that takes the English of a sentence is long enough for it', () => {
  // The client compares an answer with the published schema and throws away one that is longer than it says.
  const FIELDS = new Set(['message', 'fix', 'missing', 'note', 'reason', 'next_action', 'fact', 'missing_fact', 'why', 'detail', 'summary', 'description', 'text']);
  const short = new Set<string>();
  const walk = (node: unknown, path: string): void => {
    if (typeof node !== 'object' || node === null) return;
    for (const [key, child] of Object.entries(node)) {
      const field = path.endsWith('/properties') && FIELDS.has(key), limit = (child as { maxLength?: number } | null)?.maxLength;
      if (field && limit !== undefined && limit < 4000) short.add(`${path}/${key}: ${limit}`);
      // What somebody handed in keeps its own limits: nothing in it is a sentence of the Hub.
      if (key !== 'inputSchema' && key !== 'feeding') walk(child, `${path}/${key}`);
    }
  };
  walk(JSON.parse(readFileSync(new URL('../../contracts/generated/tools.json', import.meta.url), 'utf8')), '');
  assert.deepEqual([...short], []);
});

test('the English of a thrown error is taken only in its registered form, after a lead where one is given', () => {
  assert.deepEqual(englishOf(Object.assign(new Error('合成'), { english: { message: 'synthetic', fix: 'do it' } }), 'parser: '), { english: { message: 'parser: synthetic', fix: 'do it' } });
  for (const english of [undefined, 'text', {}, { message: '' }, { message: 'a', other: 1 }]) assert.deepEqual(englishOf({ english }), {});
  assert.deepEqual(englishOf(null), {});
});

test('a program that tells people and a model gets the English beside each fact and next step, and the Chinese as it was', () => {
  const [fact, english] = Object.entries(CATALOGUE).find(([chinese]) => !chinese.includes('{') && chinese.length > 12)!;
  assert.deepEqual(withEnglish([{ job: 'a', next_action: fact, missing_facts: [{ fact, next_action: 'Do it', residue: true }], rows: null, note: fact }]),
    [{ job: 'a', next_action: fact, missing_facts: [{ fact, next_action: 'Do it', residue: true, english: { fact: english } }], rows: null, note: fact, english: { next_action: english } }]);
});
