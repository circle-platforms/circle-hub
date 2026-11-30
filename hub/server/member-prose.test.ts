import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REFERENCE_SCHEME } from '../../contracts/generated/vocabulary.ts';
import { RunId, UserId } from '../../contracts/src/common.ts';
import { ReferenceUri } from '../../contracts/src/reference.ts';
import { memberProse } from './member-prose.ts';

const RUN = 'run_0123456789abcdefghjkmnpqrs';
const USER = `usr_${'1'.repeat(26)}`;
const H = (c: string): string => c.repeat(64);

test('what it removes is what the contracts register: an entity id, each reference scheme, a SHA-256 and a pointer into a record', () => {
  assert.ok(RunId.safeParse(RUN).success && UserId.safeParse(USER).success, 'the ids of these tests are valid ids');
  // A tree address names a node: its root alone is not a reference, the root node `/` is.
  for (const reference of REFERENCE_SCHEME.map((scheme) => `${scheme}:${H('a')}${scheme === 'tree' ? '/' : ''}`)) {
    assert.ok(ReferenceUri.safeParse(reference).success, `${reference} is a valid reference`);
    assert.equal(memberProse(`见 ${reference} 的说明`).includes(H('a')), false, reference);
  }
  assert.equal(memberProse(`见 src:${H('a')}/kityminder@1/n/n3 的说明`), '见 的说明', 'a selector goes with its reference');
  assert.equal(memberProse(`见 rec:${H('a')}#/partitions/accepted/0 的说明`), '见 的说明', 'and a pointer with its record');
  assert.equal(memberProse(`账户 ${USER} 没有分配`), '账户 没有分配');
  assert.equal(memberProse(`摘要 ${H('c')} 不符`), '摘要 不符');
  assert.equal(memberProse('读 #/items/0/fields/review_tables 的表'), '读 的表');
});

test('an object a refusal named by its number is said as which kind of object it is', () => {
  assert.equal(memberProse(`Hub 里没有运行 ${RUN}`), 'Hub 里没有这次运行');
  assert.equal(memberProse(`运行 ${RUN} 存在，你没有读取权限`), '这次运行存在，你没有读取权限');
  assert.equal(memberProse(`原件 src:${H('a')} 存在`), '这份原件存在');
  assert.equal(memberProse(`Hub 里没有记录 ${H('b')}。`), 'Hub 里没有这条记录。');
  assert.equal(memberProse(`Hub 里没有知识树根 ${H('b')}`), 'Hub 里没有这个知识树根');
  assert.equal(memberProse(`预订运行 ${RUN}：不存在`), '这次预订：不存在');
  assert.equal(memberProse(`这次运行已有后续的运行 ${RUN}，不再接受提交`), '这次运行已有后续的运行，不再接受提交', 'an object the sentence already tells apart is not called this one');
  assert.equal(memberProse(`你没有持有这个预订（${RUN}）：没有未过期的租约行`), '你没有持有这个预订：没有未过期的租约行', 'a bracket left empty goes too');
  assert.equal(memberProse(`释放 bed-01 的预订 ${RUN}，设备 dev1`), '释放 bed-01 的预订，设备 dev1');
});

test('a quoted value that was an identifier is not left as an empty quote', () => {
  assert.equal(memberProse(`收到的是 "tree:${H('a')}/x//y"。`), '收到的是 "…"。');
  assert.equal(memberProse(`收到的是「${RUN}」。`), '收到的是「…」。');
  assert.equal(memberProse('收到的是 "abc"。'), '收到的是 "abc"。');
});

test('a sentence without such a shape comes back as it was, and what it gives is stable', () => {
  for (const text of [
    '',
    '核对完成：原始用例 CASE-0 合成用例 0；状态已确认；判断正确；决定者程序',
    '在 bed/meadow/dev/1 上读“inspect peers”：设备输出 3 行',
    `清单 ${'e'.repeat(12)} 和执行器声明的不一样`,
    `${'a'.repeat(63)} 和 ${'a'.repeat(65)} 不是摘要`,
    'run_short 和 usr_ 不是编号',
    '读 get_nodes 的 reference 与 cursor',
  ]) assert.equal(memberProse(text), text);
  for (const text of [`运行 ${RUN} 存在 src:${H('a')} 和 ${H('b')}`, `收到的是 "${RUN}"（${USER}）`]) {
    const once = memberProse(text);
    assert.equal(memberProse(once), once, 'saying it twice changes nothing');
    assert.doesNotMatch(once, /run_|usr_|src:|[0-9a-f]{64}/);
  }
});
