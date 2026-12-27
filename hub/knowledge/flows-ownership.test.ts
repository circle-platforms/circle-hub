// Knowledge bases of members (08-2, 08-12, 15-4): who keeps one, who may use it, what an administrator sees of it, what the
// Hub answers a member who asks for another's, how a run builds one (acceptManifest), how it is searched by words and how the
// sources a member set for a version are attached to that version's knowledge for him alone.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { KnowledgeFlowDefinition } from '../../contracts/src/knowledge.ts';
import type { User } from '../records/api.ts';
import type { TemporaryPostgres } from '../testing/postgres.ts';
import { KnowledgeFlowError, KnowledgeFlows, describeFlowOutcome, type FlowSupplements } from './flows.ts';
import { makeWorld, startPostgres, type World } from './test-support.ts';

let postgres: TemporaryPostgres;

before(async () => {
  postgres = await startPostgres();
});

after(async () => {
  await postgres?.stop();
});

/** A document the member uploaded: readable by him (and by nobody else, an administrator included). */
async function upload(w: World, who: User, text: string, readTier?: 'function_bytes_only'): Promise<string> {
  const art = await w.kit.artifacts.ingest({
    bytes: Buffer.from(text, 'utf8'),
    mediaType: 'text/plain',
    origin: { upload: { session: 'test-session', message: 'msg-1' } },
    author: { user: who.id },
    provenanceType: 'declared',
    visibility: { readers: [who.id], admins: false, packs: [], shareable: false },
    ...(readTier === undefined ? {} : { readTier }),
  });
  return `src:${art.body.sha256}`;
}

const plainText = (who: User, id: string, refs: string[], extra: Partial<KnowledgeFlowDefinition> = {}): KnowledgeFlowDefinition => ({
  schema: 'knowledge-flow@1',
  id,
  title: `合成知识库 ${id}`,
  maintainer: who.id,
  visibility: 'personal',
  format: 'plain_text',
  index_mode: 'full_text',
  source: { kind: 'plain_text', source_refs: refs },
  ...extra,
});

const platform = (who: User, id: string, locators: string[], extra: Partial<KnowledgeFlowDefinition> = {}): KnowledgeFlowDefinition => ({
  schema: 'knowledge-flow@1',
  id,
  title: `合成知识库 ${id}`,
  maintainer: who.id,
  visibility: 'personal',
  format: 'markdown',
  index_mode: 'direct_on_demand',
  source: { kind: 'mcp_platform', platform: 'doc', locators },
  ...extra,
});

const denied = (err: unknown): boolean => err instanceof KnowledgeFlowError && err.category === 'permission_denied';
const neutral = (err: unknown): boolean => err instanceof KnowledgeFlowError && err.code === 'SOURCE_UNAVAILABLE' && err.message === '对你不可用';

test('a base is personal until an administrator decides: his request opens nothing, he sees that it exists and who keeps it and never what is in it', async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  const flows = w.knowledge.flows!;
  const ref = await upload(w, w.user, '# 并发\n\n合成并发连接数上限是 4096。\n');
  const built = await flows.register(w.user, plainText(w.user, 'kb-own', [ref], { visibility: 'public' }));
  assert.equal(built.visibility, 'personal', 'the definition only asks for general');
  assert.deepEqual(await flows.list(w.admin), [], 'the administrator reads and lists no personal base');
  assert.equal(await flows.get(w.admin, 'kb-own'), null);
  assert.equal(await flows.get(w.outsider, 'kb-own'), null);

  const listed = await flows.listAll(w.admin);
  assert.deepEqual(listed.map((row) => [row.id, row.maintainer, row.kind, row.asked_visibility, row.visibility, row.decided_by]), [['kb-own', w.user.id, 'plain_text', 'public', 'personal', null]]);
  assert.ok(!JSON.stringify(listed).includes('4096') && !JSON.stringify(listed).includes(ref), 'neither the content nor the sources of a base are listed');
  for (const member of [w.user, w.outsider]) await assert.rejects(() => flows.listAll(member), denied);
  for (const member of [w.user, w.outsider]) await assert.rejects(() => flows.setVisibility(member, 'kb-own', 'public'), denied);
  await assert.rejects(() => flows.setVisibility(w.admin, 'kb-missing', 'public'), (err: unknown) => err instanceof KnowledgeFlowError && err.category === 'not_found');

  const general = await flows.setVisibility(w.admin, 'kb-own', 'public', '合成：大家都要用');
  assert.deepEqual([general.visibility, general.before], ['public', 'personal']);
  assert.ok(await flows.get(w.outsider, 'kb-own'), 'general: every member reads it');
  assert.deepEqual((await flows.list(w.outsider)).map((row) => [row.flow.id, row.visibility]), [['kb-own', 'public']]);
  const summary = (await flows.listAll(w.admin))[0]!;
  assert.deepEqual([summary.visibility, summary.decided_by], ['public', w.admin.id]);

  // Back to the maintainer alone; and a maintainer who is frozen pauses what he shared.
  assert.equal((await flows.setVisibility(w.admin, 'kb-own', 'personal')).before, 'public');
  assert.equal(await flows.get(w.outsider, 'kb-own'), null);
  await flows.setVisibility(w.admin, 'kb-own', 'public');
  await w.kit.principals.setDisabled(w.admin, w.user.id, true);
  assert.equal(await flows.get(w.outsider, 'kb-own'), null, 'the shares of a disabled member are paused');
  await w.kit.principals.setDisabled(w.admin, w.user.id, false);
  assert.ok(await flows.get(w.outsider, 'kb-own'));
});

test('another member and a base that is not there answer alike; a taken identifier names no one', async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  const flows = w.knowledge.flows!;
  const ref = await upload(w, w.user, '合成内容');
  await flows.register(w.user, plainText(w.user, 'kb-kept', [ref]));
  const batch = (id: string) => ({ schema: 'rag-ingest-batch@1' as const, flow_id: id, embedding_model: 'm', dimensions: 4, chunks: [{ source_ref: ref, utf8_start: 0, utf8_end: 3, text_sha256: 'a'.repeat(64), vector: [1, 0, 0, 0] }] });
  const kept = await flows.ingestVectors(w.outsider, batch('kb-kept')).catch((error: unknown) => error);
  const absent = await flows.ingestVectors(w.outsider, batch('kb-nothing')).catch((error: unknown) => error);
  assert.ok(neutral(kept) && neutral(absent), 'writing vectors to the base of another member says what it says of one that is not there');
  assert.equal((kept as Error).message, (absent as Error).message);
  assert.match((kept as KnowledgeFlowError).adminNote ?? '', /kb-kept.*kept by/, 'the real cause is for the administrator log');
  const asked = await flows.retrieve(w.outsider, { flow_id: 'kb-kept', query_text: '合成' }).catch((error: unknown) => error);
  const nothing = await flows.retrieve(w.outsider, { flow_id: 'kb-nothing', query_text: '合成' }).catch((error: unknown) => error);
  assert.ok(neutral(asked) && neutral(nothing));

  const taken = await flows.register(w.outsider, plainText(w.outsider, 'kb-kept', [await upload(w, w.outsider, '别人的')])).catch((error: unknown) => error);
  assert.ok(denied(taken));
  assert.ok(!(taken as Error).message.includes(w.user.id) && !(taken as Error).message.includes(w.user.name), 'a refusal does not tell whose base it is');
  assert.match((taken as KnowledgeFlowError).adminNote ?? '', new RegExp(w.user.id));
  // The maintainer is the caller, whatever the definition names.
  const naming = await flows.register(w.outsider, plainText(w.user, 'kb-named', [await upload(w, w.outsider, '别人的')])).catch((error: unknown) => error);
  assert.ok(denied(naming));
  assert.ok(!(naming as Error).message.includes(w.user.id));
  assert.deepEqual(await flows.list(w.user).then((rows) => rows.map((row) => row.flow.id)), ['kb-kept'], 'the refused definition built nothing');
});

test('a source a member cannot use is refused for what it is: not his, withheld from models, or not there', async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  const flows = w.knowledge.flows!;
  const hers = await upload(w, w.outsider, '别人的文档');
  const functionOnly = await upload(w, w.user, '只给函数读的文档', 'function_bytes_only');
  const missing = `src:${'e'.repeat(64)}`;
  const own = await upload(w, w.user, '自己的文档');
  const refused = async (ref: string) => flows.register(w.user, plainText(w.user, 'kb-source', [own, ref])).catch((error: unknown) => error);
  assert.ok(neutral(await refused(hers)), "another member's upload answers as if it were not there");
  const withheld = await refused(functionOnly);
  assert.ok(withheld instanceof KnowledgeFlowError && withheld.category === 'invalid_parameters' && withheld.code === 'SUBMISSION_SCHEMA_VIOLATION');
  const absent = await refused(missing);
  assert.ok(absent instanceof KnowledgeFlowError && absent.category === 'not_found' && absent.code === 'SOURCE_ABSENT');
  // A definition whose sources are all usable is built; none of the refused ones was.
  await flows.register(w.user, plainText(w.user, 'kb-source', [own]));
  assert.deepEqual((await flows.list(w.user)).map((row) => row.flow.id), ['kb-source']);
});

test('a run builds the base of its runner: the definition, the vectors and the choice are his, and a document that is none registers nothing', async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  const flows = w.knowledge.flows!;
  const text = '配置命令 configure bgp peer 可设置 BGP 邻居地址。';
  const ref = await upload(w, w.user, text);
  const outcome = await flows.acceptManifest(w.user, { ...plainText(w.user, 'kb-run', [ref]), source: { kind: 'rag', source_refs: [ref], splitter: { strategy: 'markdown_heading', chunk_size: 512, chunk_overlap: 64 }, embedding_model: 'm', dimensions: 2 }, index_mode: 'vector_chunks', format: 'markdown' });
  assert.equal(outcome.kind, 'definition');
  assert.match(describeFlowOutcome(outcome).join('\n'), /已建好.*RAG.*只有你自己读得到.*设成通用要由管理员决定/s);
  // Another member's batch for this base is not accepted; the maintainer's is, and says what was checked.
  const bytes = Buffer.from(text, 'utf8');
  const { sha256Hex } = await import('../records/api.ts');
  const chunk = { source_ref: ref, utf8_start: 0, utf8_end: bytes.byteLength, text_sha256: sha256Hex(bytes), vector: [1, 0] };
  const batch = { schema: 'rag-ingest-batch@1' as const, flow_id: 'kb-run', embedding_model: 'm', dimensions: 2, chunks: [chunk] };
  await assert.rejects(() => flows.acceptManifest(w.outsider, batch), neutral);
  const stored = await flows.acceptManifest(w.user, batch);
  assert.deepEqual([stored.kind, stored.kind === 'vectors' ? stored.chunks : 0], ['vectors', 1]);
  assert.match(describeFlowOutcome(stored).join('\n'), /没有调用任何模型/);
  // The choice is kept per member: another member's choice for the same build is not read as his.
  const fallback = { schema: 'manual-fallback-decision@1' as const, product: 'acme', target_build: 'Rel_ACME_9_0', checked_platforms: ['文档服务器'], decision: 'wait_for_docs' as const };
  await flows.acceptManifest(w.user, fallback);
  assert.equal((await flows.latestFallbackDecision(w.user, 'acme', 'Rel_ACME_9_0'))?.decision.decision, 'wait_for_docs');
  assert.equal(await flows.latestFallbackDecision(w.outsider, 'acme', 'Rel_ACME_9_0'), null);
  // A list of items is no knowledge base: nothing is registered, and the answer says so.
  const none = await flows.acceptManifest(w.user, { items: [{ id: 'a', title: 'b' }] });
  assert.equal(none.kind, 'none');
  assert.match(describeFlowOutcome(none).join(''), /没有登记任何知识库/);
  assert.deepEqual((await flows.list(w.user)).map((row) => row.flow.id), ['kb-run']);
  // Every kind of source a base can be built from is accepted, listed as his and kept as he chose it.
  const kinds: Array<Pick<KnowledgeFlowDefinition, 'source' | 'format' | 'index_mode'>> = [
    { source: { kind: 'mcp_platform', platform: 'doc_server', locators: ['manual:file:spec/proxy-limits.md'] }, format: 'markdown', index_mode: 'direct_on_demand' },
    { source: { kind: 'rag', source_refs: [ref], splitter: { strategy: 'markdown_heading', chunk_size: 512, chunk_overlap: 64 }, embedding_model: 'synthetic-embedding-1', dimensions: 4 }, format: 'markdown', index_mode: 'vector_chunks' },
    { source: { kind: 'plain_text', source_refs: [ref] }, format: 'plain_text', index_mode: 'full_text' },
    { source: { kind: 'circle_memory', memory_scopes: ['project'], snapshot_ref: ref }, format: 'plain_text', index_mode: 'full_text' },
    { source: { kind: 'external_kb', resource_id: 'synthetic-kb', collection: 'faq' }, format: 'json', index_mode: 'direct_on_demand' },
  ];
  for (const kind of kinds) {
    const id = `kb-${kind.source.kind.replaceAll('_', '-')}`;
    const accepted = await flows.acceptManifest(w.user, { ...plainText(w.user, id, [ref]), ...kind });
    assert.equal(accepted.kind, 'definition', id);
    assert.ok(describeFlowOutcome(accepted).length > 0, id);
    assert.ok((await flows.list(w.user)).some((row) => row.flow.id === id), `${id} is in his list`);
    assert.deepEqual((await flows.get(w.user, id))?.flow.source, kind.source, `${id} keeps the source he chose`);
  }
});

test('a search by words finds the passages of his own and of the general bases, says where it did not look, and shows another member nothing of his', async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  const flows = w.knowledge.flows!;
  const sentence = '合成代理的并发连接数上限是 4096。';
  const ref = await upload(w, w.user, `# 代理限额\n\n${sentence}\n\n另一段无关的话。\n`);
  await flows.register(w.user, plainText(w.user, 'kb-text', [ref]));
  await flows.register(w.user, platform(w.user, 'kb-system', ['doc:spec:v1']));
  const rag = plainText(w.user, 'kb-vectors', [ref], { format: 'markdown', index_mode: 'vector_chunks' });
  await flows.register(w.user, { ...rag, source: { kind: 'rag', source_refs: [ref], splitter: { strategy: 'markdown_heading', chunk_size: 512, chunk_overlap: 64 }, embedding_model: 'm', dimensions: 2 } });

  const mine = await flows.search(w.user, '并发连接数', 'all');
  assert.deepEqual(mine.matches.map((hit) => [hit.statement, hit.space, hit.status, hit.kind]), [[sentence, w.user.id, 'unverified', 'observation']]);
  assert.match(mine.matches[0]!.reference, /^src:[0-9a-f]{64}$/);
  const notLooked = mine.warnings.map((warning) => warning.message).join('\n');
  assert.match(notLooked, /kb-system|合成知识库 kb-system/, 'a base read from a system when it is used is named, not silently skipped');
  assert.match(notLooked, /还没有写入切片和向量/);
  assert.ok(mine.warnings.every((warning) => warning.code === 'SOURCE_UNAVAILABLE' && /未检索该知识库/.test(warning.message)));

  assert.deepEqual((await flows.search(w.user, '并发连接数', 'personal')).matches.length, 1);
  assert.deepEqual((await flows.search(w.user, '并发连接数', 'team')).matches, [], 'nothing of his is general');
  assert.deepEqual((await flows.search(w.user, '并发连接数', 'shared')).matches, []);
  for (const other of [w.outsider, w.admin]) assert.deepEqual((await flows.search(other, '并发连接数', 'all')).matches, [], 'the others find nothing of a personal base');
  assert.deepEqual((await flows.search(w.user, '没有人写过的词', 'all')).matches, []);

  await flows.setVisibility(w.admin, 'kb-text', 'public');
  const shared = await flows.search(w.outsider, '并发连接数', 'all');
  assert.deepEqual(shared.matches.map((hit) => [hit.statement, hit.space]), [[sentence, 'team']], 'general: found by everybody, in the public space');
  assert.deepEqual((await flows.search(w.outsider, '并发连接数', 'personal')).matches, []);
});

test('the sources he set for a version are read for him alone, with his own permission, and what cannot be read is said', async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  const scoped = new KnowledgeFlows(w.knowledge.__context, { rootScopes: async (root) => (root === 'a'.repeat(64) ? [{ product: 'acme', line: '1.2', build: 'Rel_ACME_1_2_16' }] : []) });
  const spec = '# 规格\n\n合成规格：探测间隔上限改为 120 秒。\n';
  // The connector stores what a person read readable by that person: only the one who reads gets the text.
  w.external.set('doc:spec:new', { bytes: spec, mediaType: 'text/markdown', personal: true });
  await scoped.register(w.user, platform(w.user, 'kb-spec', ['doc:spec:new', 'doc:spec:gone'], { product_scope: 'acme', version_line: '1.2', provenance_grade: 'declared_supplement' }));
  await scoped.register(w.user, platform(w.user, 'kb-other-line', ['doc:spec:new'], { product_scope: 'acme', version_line: '9.9' }));
  await scoped.register(w.user, platform(w.user, 'kb-other-product', ['doc:spec:new'], { product_scope: 'zeta' }));
  await scoped.register(w.user, platform(w.user, 'kb-no-scope', ['doc:spec:new']));

  const root = 'a'.repeat(64);
  const found = await scoped.supplementsOf(w.user, root);
  assert.deepEqual(found.supplements.map((row) => row.flow), ['kb-spec'], 'only the base that names this product and line is attached');
  const sources = found.supplements[0]!.sources;
  assert.equal(sources[0]!.text, spec);
  assert.match(sources[0]!.reference ?? '', /^src:[0-9a-f]{64}$/);
  assert.equal(sources[1]!.text, null);
  assert.match(sources[1]!.unread ?? '', /读不到/);
  assert.ok(found.notes.some((note) => /doc:spec:gone/.test(note)) && !JSON.stringify(found.supplements).includes('HTTP 404'), 'the real cause is for the administrator log');
  const names = await scoped.supplementsOf(w.user, root, { withText: false });
  assert.deepEqual(names.supplements.map((row) => [row.flow, row.sources.length]), [['kb-spec', 0]]);
  assert.deepEqual((await scoped.supplementsOf(w.user, 'b'.repeat(64))).supplements, [], 'another version has none');
  const nobody: FlowSupplements[] = [await scoped.supplementsOf(w.outsider, root), await scoped.supplementsOf(w.admin, root)];
  assert.deepEqual(nobody.map((row) => row.supplements), [[], []], 'what he set for the version is his, the administrator included');

  // General: everybody who may read the product finds the base (by words, as a resource), but what is attached to a version
  // stays what the reader set for it himself; the others' versions carry nothing of his.
  await scoped.setVisibility(w.admin, 'kb-spec', 'public');
  w.packs.readers.set(w.outsider.id, new Set([w.product.product.id, 'acme']));
  assert.deepEqual((await scoped.supplementsOf(w.outsider, root)).supplements, []);
  assert.deepEqual((await scoped.supplementsOf(w.user, root)).supplements.map((row) => row.flow), ['kb-spec'], 'he keeps it');
});

test('a general base lends the uploads of its maintainer, and never an original somebody else only shared with him', async (t) => {
  const w = await makeWorld(postgres);
  t.after(w.close);
  const flows = w.knowledge.flows!;
  const third = await w.kit.principals.createUser(w.admin, 'third', 'user');
  const own = '合成代理的并发连接数上限是 4096。';
  const sharedText = '合成代理的并发连接数下限是 64。';
  const ownRef = await upload(w, w.user, own);
  // Another member's upload that only the maintainer was given to read.
  const shared = await w.kit.artifacts.ingest({
    bytes: Buffer.from(sharedText, 'utf8'),
    mediaType: 'text/plain',
    origin: { upload: { session: 'test-session', message: 'msg-2' } },
    author: { user: w.outsider.id },
    provenanceType: 'declared',
    visibility: { readers: [w.outsider.id, w.user.id], admins: false, packs: [], shareable: false },
  });
  const sharedRef = `src:${shared.body.sha256}`;
  for (const member of [third, w.outsider]) w.packs.readers.set(member.id, new Set([w.product.product.id, 'acme']));
  const scoped = new KnowledgeFlows(w.knowledge.__context, { rootScopes: async (root) => (root === 'a'.repeat(64) ? [{ product: 'acme', line: '1.2', build: 'Rel_ACME_1_2_16' }] : []) });
  await scoped.register(w.user, plainText(w.user, 'kb-lent', [ownRef, sharedRef], { product_scope: 'acme', version_line: '1.2' }));

  // Personal: the maintainer reads both, as he may.
  assert.equal((await scoped.search(w.user, '并发连接数', 'all')).matches.length, 2);
  await scoped.setVisibility(w.admin, 'kb-lent', 'public');

  // General: the one who asks gets the maintainer's own upload, and nothing of what was only shared with the maintainer.
  const found = await scoped.search(third, '并发连接数', 'all');
  assert.deepEqual(found.matches.map((hit) => hit.statement), [own]);
  assert.match(found.warnings.map((warning) => warning.message).join('\n'), /有 1 份原件现在读不出/, 'what was not lent is said, not hidden');
  assert.ok(!JSON.stringify(found).includes('下限是 64'));
  const asked = await scoped.retrieve(third, { flow_id: 'kb-lent', query_text: '并发连接数' });
  assert.equal(asked.evidence_status, 'partial_search');
  assert.deepEqual(asked.hits.map((hit) => hit.text.trim()), [own]);
  assert.ok(!JSON.stringify(asked).includes('下限是 64'));
  // A general base is found by words by everybody; what is attached to a version is what the reader set for it himself.
  assert.deepEqual((await scoped.supplementsOf(third, 'a'.repeat(64))).supplements, []);
  const mine = await scoped.supplementsOf(w.user, 'a'.repeat(64));
  assert.deepEqual(mine.supplements.find((row) => row.flow === 'kb-lent')!.sources.map((source) => source.text), [own, sharedText]);

  // Whoever may read the shared original himself gets it through the base: it is his to read.
  assert.equal((await scoped.search(w.outsider, '并发连接数', 'all')).matches.length, 2);
});
