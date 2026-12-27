import '../testing/own-folder.ts';
// circle-hub knowledge flows | flow-set (08-12): the administrator sees which knowledge bases members built, who keeps them and who may use
// them, never what is in them, and decides who may use one. Usage errors are refused before anything is opened.
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { KnowledgeFlowError, type FlowSummary, type FlowVisibilityResult } from '../knowledge/api.ts';
import type { Principal } from '../records/api.ts';
import type { AssembledHub } from './assemble/hub.ts';
import type { CliContext } from './api.ts';
import { knowledgeCommand } from './cli-knowledge.ts';
import { Session } from './cli-session.ts';
import { CliError, UsageError } from './errors.ts';

const admin: Principal = { id: 'usr_0123456789abcdefghjkmnpqrs', name: '合成管理员', role: 'admin' };
const member: Principal = { id: 'usr_1123456789abcdefghjkmnpqrs', name: '合成成员', role: 'user' };
const summary = (id: string, extra: Partial<FlowSummary> = {}): FlowSummary => ({
  id, title: `合成知识库 ${id}`, maintainer: member.id, kind: 'plain_text', asked_visibility: 'personal', visibility: 'personal', product_scope: null, version_line: null,
  registered_at: '2026-11-28T00:00:00.000Z', decided_by: null, decided_at: null, ...extra,
});

function fixture(options: { viewer?: Principal; rows?: FlowSummary[]; failure?: Error } = {}) {
  const out: string[] = [];
  const calls: string[] = [];
  const rows = options.rows ?? [summary('kb-one'), summary('kb-two', { asked_visibility: 'public' }), summary('kb-three', { visibility: 'public', asked_visibility: 'public', decided_by: admin.id, decided_at: '2026-11-28T01:00:00.000Z' })];
  const flows = {
    listAll: async (by: Principal) => { calls.push(`listAll:${by.id}`); return rows; },
    setVisibility: async (by: Principal, flow: string, visibility: 'personal' | 'public', reason?: string): Promise<FlowVisibilityResult> => {
      calls.push(`setVisibility:${by.id}:${flow}:${visibility}:${reason ?? ''}`);
      if (options.failure !== undefined) throw options.failure;
      return { record: 'a'.repeat(64), flow, visibility, before: visibility === 'public' ? 'personal' : 'public' };
    },
  };
  const ctx: CliContext = { io: { stdout() {}, stderr() {}, env: {}, cwd: tmpdir() }, config() { throw new Error('config'); }, async records() { throw new Error('records'); }, async deps() { throw new Error('deps'); }, async actingAdmin() { throw new Error('admin'); } };
  const names = new Map([[admin.id, admin.name], [member.id, member.name]]);
  const session = new class extends Session {
    override out(line: string): void { out.push(line); }
    override async viewer(): Promise<Principal> { return options.viewer ?? admin; }
    override async admin(): Promise<Principal> { return admin; }
    override async hub(): Promise<AssembledHub> { return { knowledge: { flows } } as unknown as AssembledHub; }
    override async records() { return { principals: { get: async (id: string) => (names.has(id) ? { id, name: names.get(id) } : null) } } as never; }
  }(ctx, {});
  return { session, out, calls };
}

test('knowledge flows lists the bases by title, maintainer, source and who may use them, and says that the content is not shown', async () => {
  const f = fixture();
  assert.equal(await knowledgeCommand(f.session, ['flows']), 0);
  assert.equal(f.out[0], '用户建的知识库 3 个：这里只看得到有哪些、谁维护、谁能用，知识库里的内容管理员读不到');
  assert.equal(f.out[1], ['kb-one', '合成知识库 kb-one', '维护人 合成成员', '纯文本文档', '只给维护人自己用'].join('\t'));
  assert.equal(f.out[2], ['kb-two', '合成知识库 kb-two', '维护人 合成成员', '纯文本文档', '只给维护人自己用；维护人申请设成通用，等管理员决定'].join('\t'));
  assert.equal(f.out[3], ['kb-three', '合成知识库 kb-three', '维护人 合成成员', '纯文本文档', '通用'].join('\t'));
  assert.doesNotMatch(f.out.join('\n'), /usr_|personal|public/, 'no account number and no internal word');
  assert.deepEqual(f.calls, [`listAll:${admin.id}`]);
});

test('knowledge flows --json gives the same rows with the names, and nothing of what is inside a base', async () => {
  const f = fixture();
  assert.equal(await knowledgeCommand(f.session, ['flows', '--json']), 0);
  assert.equal(f.out.length, 1);
  const rows = JSON.parse(f.out[0]) as Record<string, unknown>[];
  assert.deepEqual(rows.map((row) => row.id), ['kb-one', 'kb-two', 'kb-three']);
  assert.equal(rows[2].maintainer_name, '合成成员');
  assert.equal(rows[2].decided_by_name, '合成管理员');
  assert.deepEqual(Object.keys(rows[0]).sort(), ['asked_visibility', 'decided_at', 'decided_by', 'decided_by_name', 'id', 'kind', 'maintainer', 'maintainer_name', 'product_scope', 'registered_at', 'title', 'version_line', 'visibility']);
});

test('knowledge flows is the administrator\'s: a member is refused before the bases are read', async () => {
  const f = fixture({ viewer: member });
  await assert.rejects(knowledgeCommand(f.session, ['flows']), (error: unknown) => error instanceof CliError && /只有管理员能看用户建了哪些知识库/.test(error.message));
  assert.deepEqual(f.calls, []);
});

test('knowledge flow-set decides who may use a base as the administrator, with a reason that stays one line, and names what changed', async () => {
  const f = fixture();
  assert.equal(await knowledgeCommand(f.session, ['flow-set', 'kb-one', 'public', '--reason', '合成：大家都要用']), 0);
  assert.deepEqual(f.calls, [`setVisibility:${admin.id}:kb-one:public:合成：大家都要用`, `listAll:${admin.id}`]);
  assert.equal(f.out[0], '知识库 kb-one（维护人 合成成员）现在通用；原来是只给维护人自己用。');
  assert.match(f.out[1], /大家按各自读产品的权限读得到、问得到它，里面的内容也就公开了；要收回，再用 flow-set 设成 personal/);
  f.out.length = 0;
  assert.equal(await knowledgeCommand(f.session, ['flow-set', 'kb-one', 'personal']), 0);
  assert.equal(f.out[0], '知识库 kb-one（维护人 合成成员）现在只给维护人自己用；原来是通用。');
  assert.match(f.out[1], /只有维护人自己读得到、问得到它，管理员也读不到里面的内容/);
});

test('knowledge flow-set refuses a wrong argument before it authenticates or reads anything', async () => {
  const f = fixture();
  for (const args of [['flow-set'], ['flow-set', 'kb-one'], ['flow-set', 'kb-one', 'team'], ['flow-set', 'kb-one', 'public', 'extra'], ['flow-set', 'kb-one', 'public', '--reason', ''], ['flow-set', 'kb-one', 'public', '--reason', '第一行\n第二行'], ['flow-set', 'kb-one', 'public', '--reason', '字'.repeat(501)]]) {
    await assert.rejects(knowledgeCommand(f.session, args), (error: unknown) => error instanceof UsageError, args.join(' '));
  }
  assert.deepEqual(f.calls, []);
});

test('a refusal of the base service reaches the command line as its own words and next step', async () => {
  const failure = new KnowledgeFlowError('not_found', 'SOURCE_UNAVAILABLE', '知识库 kb-absent 不存在', '用 circle-hub knowledge flows 看有哪些');
  const f = fixture({ failure });
  await assert.rejects(knowledgeCommand(f.session, ['flow-set', 'kb-absent', 'public']), (error: unknown) => error instanceof CliError && error.message === '知识库 kb-absent 不存在' && error.hint === '用 circle-hub knowledge flows 看有哪些');
});
