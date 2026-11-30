// A run of a workflow that builds knowledge bases (workflow.json knowledge_flow): when the Hub accepts it at start_run it registers the
// base of the runner, and only the runner's; a refusal leaves no run behind, and a repeat of the same start builds nothing twice.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { KnowledgeFlowDefinition } from '../../../contracts/src/knowledge.ts';
import { makeWorld } from '../../knowledge/test-support.ts';
import type { User } from '../../records/api.ts';
import { osIsolationAvailable } from '../../rules/api.ts';
import { createTestParserRegistry as createDefaultRegistry } from '../../testing/parsers.ts';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { createRunsService } from './api.ts';
import { FakeWorkflowStore } from './testing/workflows.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

const call = { traceId: '4bf92f3577b34da6a3ce929d0e0e4736', sessionId: 'knowledge-flow-session' };

async function setup(t: { after(fn: () => Promise<void>): void }) {
  const w = await makeWorld(postgres);
  t.after(w.close);
  const workflows = new FakeWorkflowStore();
  const pack = await workflows.add(fileURLToPath(new URL('../../../packs/workflow/knowledge-flow/', import.meta.url)));
  assert.deepEqual(pack.workflow.knowledge_flow, { slot: 'subject' }, 'the pack declares what the Hub does when it accepts a run of it');
  for (const user of [w.user, w.outsider]) workflows.assign(user.id, 'knowledge-flow');
  const service = createRunsService({ sandbox: { requireOsIsolation: await osIsolationAvailable() }, records: w.kit, packs: w.packs, knowledge: w.knowledge, external: w.external, workflows, parsers: createDefaultRegistry() });
  const upload = async (who: User, text: string, mediaType = 'text/plain'): Promise<string> =>
    `src:${(await w.kit.artifacts.ingest({ bytes: new TextEncoder().encode(text), mediaType, origin: { upload: { session: call.sessionId, message: null } }, author: { user: who.id }, provenanceType: 'declared', visibility: { readers: [who.id], admins: false, packs: [], shareable: false } })).body.sha256}`;
  const definition = (who: User, id: string, refs: string[], extra: Partial<KnowledgeFlowDefinition> = {}): KnowledgeFlowDefinition => ({
    schema: 'knowledge-flow@1', id, title: `合成知识库 ${id}`, maintainer: who.id, visibility: 'personal', format: 'plain_text', index_mode: 'full_text',
    source: { kind: 'plain_text', source_refs: refs }, ...extra,
  });
  const start = async (who: User, manifest: unknown, originals: string[] = [], clientKey?: string) =>
    service.startRunDetailed(who, { pack: 'knowledge-flow', ...(clientKey === undefined ? {} : { client_key: clientKey }), inputs: { subject: { reference: await upload(who, JSON.stringify(manifest), 'application/json') }, ...(originals.length === 0 ? {} : { originals: originals.map((reference) => ({ reference })) }) } }, call);
  return { w, service, upload, definition, start };
}

test('the accepted run builds the base of its runner, which only he reads, and tells him so', async (t) => {
  const { w, upload, definition, start } = await setup(t);
  const doc = await upload(w.user, '# 限额\n\n合成代理的并发连接数上限是 4096。\n');
  const detail = await start(w.user, definition(w.user, 'kb-run', [doc]), [doc]);
  assert.equal(detail.answer.call_result, 'ok', JSON.stringify(detail.answer.errors));
  assert.ok(detail.production !== null, 'a workflow without model requirements is computed by the Hub when the run starts');
  assert.match((detail.notices ?? []).join('\n'), /知识库「合成知识库 kb-run」.*已建好.*维护人是你.*只有你自己读得到、问得到/s);
  assert.equal((await w.knowledge.flows!.get(w.user, 'kb-run'))?.flow.maintainer, w.user.id);
  assert.equal(await w.knowledge.flows!.get(w.outsider, 'kb-run'), null);
  assert.equal(await w.knowledge.flows!.get(w.admin, 'kb-run'), null, 'not even an administrator reads it');
});

test('a refusal leaves no run and no base: a definition naming another maintainer, a taken identifier, a source that is not his', async (t) => {
  const { w, upload, definition, start } = await setup(t);
  const mine = await upload(w.user, '合成内容');
  assert.equal((await start(w.user, definition(w.user, 'kb-mine', [mine]))).answer.call_result, 'ok');
  const theirs = await upload(w.outsider, '别人的内容');

  const naming = await start(w.outsider, definition(w.user, 'kb-named', [theirs]));
  assert.equal(naming.answer.call_result, 'error');
  assert.equal(naming.answer.errors[0]?.code, 'SOURCE_NOT_PERMITTED');
  assert.match(naming.answer.errors[0]?.message ?? '', /维护人只能是当前账户自己/);
  assert.ok(naming.answer.run === undefined && naming.runRecord === null, 'no run was stored for a refused start');

  const taking = await start(w.outsider, definition(w.outsider, 'kb-mine', [theirs]));
  assert.equal(taking.answer.call_result, 'error');
  assert.ok(!JSON.stringify(taking.answer.errors).includes(w.user.id), 'a refusal does not tell whose base it is');

  const foreign = await start(w.outsider, definition(w.outsider, 'kb-foreign', [mine]));
  assert.equal(foreign.answer.call_result, 'error');
  assert.equal(foreign.answer.errors[0]?.code, 'SOURCE_UNAVAILABLE', "another member's upload answers as if it were not there");
  assert.equal(foreign.answer.errors[0]?.message, '对你不可用');

  assert.deepEqual((await w.knowledge.flows!.list(w.user)).map((row) => row.flow.id), ['kb-mine']);
  assert.deepEqual(await w.knowledge.flows!.list(w.outsider), []);
});

test('the vectors of a base are written by runs of its maintainer only, and a repeat of a start builds nothing twice', async (t) => {
  const { w, upload, definition, start } = await setup(t);
  const doc = await upload(w.user, '配置命令 configure bgp peer 可设置 BGP 邻居地址。');
  const rag = { ...definition(w.user, 'kb-vec', [doc]), format: 'markdown' as const, index_mode: 'vector_chunks' as const, source: { kind: 'rag' as const, source_refs: [doc], splitter: { strategy: 'markdown_heading' as const, chunk_size: 512, chunk_overlap: 64 }, embedding_model: 'm', dimensions: 2 } };
  assert.equal((await start(w.user, rag, [doc])).answer.call_result, 'ok');
  const bytes = new TextEncoder().encode('配置命令 configure bgp peer 可设置 BGP 邻居地址。');
  const { sha256Hex } = await import('../../records/api.ts');
  const batch = { schema: 'rag-ingest-batch@1', flow_id: 'kb-vec', embedding_model: 'm', dimensions: 2, chunks: [{ source_ref: doc, utf8_start: 0, utf8_end: bytes.byteLength, text_sha256: sha256Hex(bytes), vector: [1, 0] }] };
  const written = await start(w.user, batch, [doc]);
  assert.equal(written.answer.call_result, 'ok', JSON.stringify(written.answer.errors));
  assert.match((written.notices ?? []).join(''), /已写入知识库 kb-vec 的 1 段切片和向量/);
  const other = await start(w.outsider, batch);
  assert.equal(other.answer.call_result, 'error');
  assert.equal(other.answer.errors[0]?.message, '对你不可用', 'a base of another member answers as one that is not there');

  const first = await start(w.user, definition(w.user, 'kb-once', [doc]), [], 'client-key-once');
  const again = await start(w.user, definition(w.user, 'kb-once', [doc]), [], 'client-key-once');
  assert.equal(again.answer.run?.run, first.answer.run?.run);
  assert.equal(again.notices, undefined, 'the repeat of a start is answered from the run; nothing is built again');
  assert.equal((await w.knowledge.flows!.list(w.user)).filter((row) => row.flow.id === 'kb-once').length, 1);
});

// An upload is an administrator's to read as a run's input; the documents a member's own base rests on are not (the owner's decision
// of 2026-11-29: an administrator reads the documents of a member's own knowledge base only when the member shared them).
test('the uploads a base names are its maintainer\'s alone from the run that registers it, bound to the run or not; another copy of the bytes and an unrelated upload are their uploaders\' own all the same, not this base\'s', async (t) => {
  const { w, definition, start } = await setup(t);
  const plain = async (who: User, text: string) => {
    const record = await w.kit.artifacts.ingest({ bytes: new TextEncoder().encode(text), mediaType: 'text/plain', origin: { upload: { session: call.sessionId, message: null } }, author: { user: who.id }, provenanceType: 'declared', visibility: { readers: [who.id], admins: true, packs: [], shareable: true } });
    return { record, reference: `src:${record.body.sha256}` };
  };
  const named = await plain(w.user, '# 限额\n\n合成命名文档：上限是 4096。\n');
  const bound = await plain(w.user, '# 绑定\n\n合成绑定文档：间隔是 5 秒。\n');
  const loose = await plain(w.user, '# 另一份\n\n合成未登记文档。\n');
  const copyOfOther = await plain(w.outsider, '# 限额\n\n合成命名文档：上限是 4096。\n');
  assert.equal(copyOfOther.record.body.sha256, named.record.body.sha256, 'another member uploaded the same bytes');
  for (const upload of [named, bound, loose, copyOfOther]) assert.equal(await w.kit.artifacts.canRead(w.admin, upload.record), false, 'an upload no run binds is its uploader\'s own, base or not (B02 R[3], ruling of 2026-11-30)');

  const built = await start(w.user, definition(w.user, 'kb-named', [named.reference, bound.reference]), [bound.reference]);
  assert.equal(built.answer.call_result, 'ok', JSON.stringify(built.answer.errors));

  for (const upload of [named, bound]) {
    assert.equal(await w.kit.artifacts.isPrivateMemberArtifact?.(upload.record.digest), true, 'the base rests on it');
    assert.equal(await w.kit.artifacts.canRead(w.admin, upload.record), false, 'an administrator reads none of it');
    assert.equal(await w.kit.artifacts.source(w.admin, upload.record.body.sha256, { record: upload.record.digest }), null);
    assert.equal(await w.kit.artifacts.canRead(w.user, upload.record), true, 'its maintainer reads it as before');
    assert.ok(await w.kit.artifacts.source(w.user, upload.record.body.sha256, { record: upload.record.digest }));
  }
  assert.equal(await w.kit.artifacts.isPrivateMemberArtifact?.(loose.record.digest), false, 'an upload no base names is not a base document');
  assert.equal(await w.kit.artifacts.canRead(w.admin, loose.record), false, 'it is its uploader\'s own all the same');
  assert.equal(await w.kit.artifacts.isPrivateMemberArtifact?.(copyOfOther.record.digest), false, 'another member\'s upload of the same bytes is not this base\'s');
  assert.equal(await w.kit.artifacts.canRead(w.admin, copyOfOther.record), false, 'it is that member\'s own');
  assert.equal(await w.kit.artifacts.canRead(w.outsider, copyOfOther.record), true, 'and he reads it');
  assert.equal(await w.kit.artifacts.canRead(w.outsider, named.record), false, 'another member never read it');
});
