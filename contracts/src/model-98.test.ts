import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CALL_ERROR_CATEGORY_BY_CODE, MODEL_VERSION, PROTOCOL_CODES } from '../generated/protocol.ts';

// Model 98 (decision 206 and the owner's ruling of 2026-11-30): a member's own things are his alone until he shares them, and a run that
// binds an upload lends it to those who may see that run. The text of B02 R[3], B04 R[3] and R02 says it, and K06 is new.
type Element = { id: string; group: string; name: string; definition: string; rules: string[]; changes98?: string[] };
const model = JSON.parse(readFileSync(new URL('../model.json', import.meta.url), 'utf8')) as { version: number; elements: Element[]; formatProposals: { protocolCodes: Array<{ code: string; when: string; fix: string; english: { when: string; fix: string }; callErrorCategory: string | null }> } };
const element = (id: string): Element => model.elements.find((candidate) => candidate.id === id)!;

test('B02 R[3] no longer says an administrator reads what a member uploaded: the upload is his, and a run that binds it lends it', () => {
  assert.ok(model.version >= 98);
  assert.equal(MODEL_VERSION, model.version);
  const visibility = element('B02').rules.find((rule) => rule.startsWith('可见范围'))!;
  assert.doesNotMatch(visibility, /其余非个人运行中上传或生成的，只对运行者和管理员可见/);
  assert.match(visibility, /成员自建知识库的文档（K06）、成员上传了而没有被任何运行绑定的文件/);
  assert.match(visibility, /管理员不可见/);
  assert.match(visibility, /被运行绑定为输入以后，按这个运行的可见范围读（R\[7\]）：运行者和管理员，运行经分享的另加分享的受众，私人运行只有运行者/);
  assert.match(visibility, /客户端捕获的操作记录（client_captured，供 K03 喂入层）的上传/);
});

test('B04 R[3] and R02 agree: a member releases his own things, an administrator shares what he reads, and a result that cites an unbound upload is refused', () => {
  const share = element('B04').rules.find((rule) => rule.startsWith('分享：'))!;
  assert.match(share, /他读得到的上传的源文件/);
  assert.match(share, /成员的个人空间、自建的知识库（K06）和上传了而没有被运行绑定的文件归成员，由他自己放宽/);
  const visibility = element('R02');
  assert.match(visibility.definition, /成员自己的个人空间、自建的知识库（K06）和还没有被运行绑定的上传只对他本人可见，由他自己放宽/);
  assert.match(visibility.rules[2], /上传者声明给这次运行的上传（R\[7\]）/);
  assert.match(visibility.rules[9], /引用它的结果在引用解析时就拒收（REFERENCE_UNRESOLVED），回答写明它还没有被这次运行绑定、只有上传的人读得到，下一步是开新的运行把它绑定为输入/);
  for (const id of ['B02', 'B04', 'R02', 'K06']) assert.ok((element(id).changes98 ?? []).length > 0, id + ' records the change of model 98');
});

test('K06 is the element of a member\'s own knowledge base: who maintains it, who may use it, whose its documents are', () => {
  const base = element('K06');
  assert.deepEqual([base.group, base.name], ['知识', '成员自建的知识库']);
  assert.match(base.definition, /knowledge_flow|声明了知识库能力的工作流（W03）/);
  assert.match(base.rules[0], /维护人是开运行的成员本人/);
  assert.match(base.rules[1], /默认只有维护人自己列、读和问，管理员也不行/);
  assert.match(base.rules[2], /管理员读它们要成员分享/);
  assert.equal(new Set(model.elements.map((candidate) => candidate.id)).size, model.elements.length, 'no element id twice');
});

test('RECORD_VOCABULARY_UNREADABLE is registered with the text of its refusal and a call error category', () => {
  const row = model.formatProposals.protocolCodes.filter((code) => code.code === 'RECORD_VOCABULARY_UNREADABLE');
  assert.equal(row.length, 1);
  assert.equal(row[0].callErrorCategory, 'temporarily_unavailable');
  assert.deepEqual(PROTOCOL_CODES.RECORD_VOCABULARY_UNREADABLE, { when: row[0].when, fix: row[0].fix, english: row[0].english });
  assert.equal(CALL_ERROR_CATEGORY_BY_CODE.RECORD_VOCABULARY_UNREADABLE, 'temporarily_unavailable');
});
