import {repositorySkillVersion} from '../../testing/skills.ts';
// The real Hub in-process (createTestHub of hub/server/testing-real.ts): a smoke test over the official MCP client that lists
// the packs, starts a run on a synthetic mind map the agile stub serves (read through a real resource with the password kept
// as its digest) and submits a result that is accepted, with the call-log lines; a user without the pack gets the neutral
// answer while the engine's reason is in the admin note only, and the four reasons a pack cannot be used are said in one sentence by
// the engine, list_task_packs and the local-tools download; the default publication of the repository's packs (a
// synthetic tree standing in for packs/), product packs activated by publishPack unless told otherwise, and a knowledge
// sync through the helper that produces nothing the second time; and the pack discovery and staging helpers. Synthetic
// packs written to a temporary directory; every external system is a loopback stub.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { PackManifest } from '../../../contracts/src/pack.ts';
import { GetNodesOutput, ListTaskPacksOutput } from '../../../contracts/src/tools.ts';
import { canonicalBytes, sha256Hex, type MemberCapabilities } from '../../records/api.ts';
import { writePack } from '../../runs/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { AGILE_DOCUMENT, createTestHub, findPackDirectories, stagePack } from '../testing-real.ts';
import { removeTree } from './files.ts';
import { AGILE_PACK, LOCATE_PACK, PRODUCT_PACK, REVIEW_PACK, SITE_PACK, XML_PACK, locatePack, productPack, syncSiteFiles, writeTestPacks } from './test-packs.ts';

let postgres: TemporaryPostgres;
let packRoot: string;
let packs: Awaited<ReturnType<typeof writeTestPacks>>;
let locate: string;

before(async () => {
  postgres = await startPostgres();
  packRoot = await mkdtemp(join(tmpdir(), 'circle-hub-testhub-packs-'));
  packs = await writeTestPacks(packRoot);
  locate = (await writePack(join(packRoot, LOCATE_PACK), locatePack())).dir;
});

after(async () => {
  await postgres?.stop();
  if (packRoot) await removeTree(packRoot);
});

interface StartedRun {
  run: string;
  pack: string;
  items: { id: string; label: string; location: string; summary: string }[];
  sources: { reference: string; role: string; external?: string }[];
  requirements: { key: string }[];
  slots?: { schema: unknown };
}

describe('createTestHub', () => {
  test('a new member can discover and read the bundled writing skill without any installed or assigned packs', async (t) => {
    const hub = await createTestHub({
      postgres, repositoryPacks: false, stubs: false,
      mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false,
    });
    t.after(() => hub.close());
    const member = await hub.createUser('合成新成员');
    const client = await hub.client(member.token);
    const id = 'write-agent-messages';
    const directory = new URL('../../../packs/skill/write-agent-messages/', import.meta.url);
    const manifest = PackManifest.parse(JSON.parse(await readFile(new URL('pack.json', directory), 'utf8')));
    const ref = `${id}@${manifest.version}`;

    assert.deepEqual(hub.published, []);
    assert.equal((await client.listTools()).tools.length, 6);
    assert.ok(client.client.getInstructions()?.includes(id));
    const found = await client.call('list_task_packs', { kind: 'skill', pack_id: id });
    assert.equal(found.isError, false);
    assert.match(found.content[0].text ?? '', /^本次查询找到 1 个可用技能。\n模型与用户消息编写规范\n/);
    const { member_capabilities, ...catalogue } = found.structuredContent;
    const capabilities = member_capabilities as MemberCapabilities;
    assert.deepEqual(capabilities.skills, []);
    assert.deepEqual(capabilities.workflows, []);
    const { packs } = ListTaskPacksOutput.parse(catalogue);
    assert.deepEqual(packs.map(p => [p.id, p.kind, p.pack, p.digest]), [
      [id, 'skill', ref, sha256Hex(canonicalBytes(manifest))],
    ]);

    const entry = await client.call('get_nodes', { pack: id });
    assert.equal(entry.isError, false);
    const main = GetNodesOutput.parse(entry.structuredContent).skill_file;
    assert.ok(main);
    assert.equal(main.pack, ref);
    assert.equal(main.path, 'SKILL.md');
    const linked = [...main.text.matchAll(/\]\((references\/[^\s)]+)\)/gu)].map(match => match[1]);
    assert.deepEqual(new Set(linked), new Set(['references/examples.md', 'references/hub.md']));
    assert.deepEqual(new Set(manifest.files.map(file => file.path)), new Set(['SKILL.md', 'skill.json', ...linked]));
    for (const { path, sha256, size } of manifest.files) {
      const bytes = await readFile(new URL(path, directory));
      const read = await client.call('get_nodes', { pack: ref, file: path });
      assert.equal(read.isError, false, path);
      assert.equal(bytes.length, size, path);
      assert.equal(sha256Hex(bytes), sha256, path);
      assert.deepEqual(GetNodesOutput.parse(read.structuredContent).skill_file, { pack: ref, path, sha256, text: bytes.toString('utf8') });
      assert.equal(read.content[0].text, bytes.toString('utf8'), path);
    }
    assert.equal((await client.call('get_nodes', { pack: ref, file: 'notes.md' })).isError, true);
    assert.equal((await client.call('get_nodes', { pack: id + '@0.0.0', file: 'SKILL.md' })).isError, true);
    assert.equal((await client.call('start_run', { pack: ref, inputs: {} })).isError, true);
  });

  test('smoke: list packs, start a run on a synthetic mind map read through the agile stub, submit, and the call log', async (t) => {
    const hub = await createTestHub({ postgres, repositoryPacks: false, packs: [packs.agile, packs.review] });
    t.after(() => hub.close());
    assert.deepEqual(
      hub.published.map((v) => `${v.id}@${v.version}`),
      [`${AGILE_PACK}@1.0.0`, `${REVIEW_PACK}@1.0.0`],
    );
    const stubs = hub.stubs!;
    const resource = await hub.addResource({
      system_pack: AGILE_PACK,
      name: '合成敏捷平台',
      environment: 'test',
      origins: { 'agile-oauth': stubs.agile.origin, 'agile-api': stubs.agile.origin },
      allow_plaintext: [stubs.agile.origin],
      settings: { roots: ['7714'] },
    });
    await hub.setCredential(resource.id, 'username', stubs.agileAccount.username);
    await hub.setCredential(resource.id, 'password', stubs.agileAccount.password);
    const alice = await hub.createUser('甲');
    await hub.assignPack(alice.principal, REVIEW_PACK);

    const client = await hub.client(alice.token, { sessionId: 'smoke-session-1' });
    const listed = await client.call('list_task_packs');
    assert.equal(listed.isError, false);
    assert.deepEqual((listed.structuredContent.packs as { pack: string }[]).map((p) => p.pack).sort(), [`${REVIEW_PACK}@1.0.0`,...await Promise.all(['html-format','hub-doc','hub-observability','mindmap-format','workbook-format','write-agent-messages','xml-format'].map(async id=>id+'@'+await repositorySkillVersion(id)))].sort());
    assert.equal(listed.content.length, 2, 'reader text followed by model references');
    assert.ok(listed.content.every(block => block.type === 'text'));
    assert.match(listed.content[0].text ?? '', /合成用例检查/);
    assert.doesNotMatch(listed.content[0].text ?? '', /rec:|src:/);
    assert.match(listed.content[1].text ?? '', /^供模型引用\n/);
    const listedModelAnswer = JSON.parse(listed.content[1].text!.slice('供模型引用\n'.length));
    delete listedModelAnswer.source_context;
    assert.deepEqual(listedModelAnswer, listed.structuredContent);

    const started = await client.call('start_run', { pack: REVIEW_PACK, inputs: { map: { external: `agile:mindmap:${AGILE_DOCUMENT}` } } });
    assert.equal(started.isError, false, JSON.stringify(started.structuredContent));
    const run = started.structuredContent.run as StartedRun;
    assert.match(run.run, /^run_[0-9a-z]{26}$/);
    assert.deepEqual(run.requirements.map((r) => r.key), ['titles', 'notes']);
    assert.equal(run.items.length, 2, 'the two tagged cases of the synthetic map');
    assert.ok(run.items.every((item) => item.id.startsWith(`${AGILE_DOCUMENT}:`) && item.location.startsWith('src:')));
    assert.ok(run.sources.some((s) => s.role === 'subject' && s.external?.startsWith(`agile:mindmap:${AGILE_DOCUMENT}`)));
    assert.equal(stubs.agile.logins, 1, 'one login with the stored digest');
    const startText = started.content[0].text ?? '';
    assert.ok(run.items.every(item => startText.includes(`原始用例 ${item.label}，1 个期望结果；状态未知`)));
    assert.ok(run.items.every(item => item.summary === '1 个期望结果'));
    assert.match(String(started.structuredContent.record), /^rec:[0-9a-f]{64}$/);
    assert.match(JSON.stringify(run.slots?.schema), /"notes"/);
    assert.match(started.content[1].text ?? '', /^供模型引用\n/);
    const { original_cases, ...modelAnswer } = JSON.parse(started.content[1].text!.slice('供模型引用\n'.length));
    delete modelAnswer.source_context;
    assert.deepEqual(modelAnswer, started.structuredContent);
    assert.deepEqual(original_cases, run.items.map(item => ({ id: item.id, autoid: null, title: item.label })));
    const schema = { reference: `${started.structuredContent.record}#/slots/schema` };
    const read = await client.call('get_nodes', schema);
    assert.equal(read.isError, false, read.content[0].text);
    assert.match(String((read.structuredContent.content as { text?: string }).text), /"notes"/, 'the full schema of the run record, by reference');
    assert.doesNotMatch(startText, /rec:|src:|槽位模式/);

    const submitted = await client.call('submit_result', {
      run: run.run,
      model: 'scripted-smoke-1',
      items: [
        { item: run.items[0].id, handling: 'handled', slots: { notes: [{ text: '缺少边界值的用例', code: 'gap' }] } },
        { item: run.items[1].id, handling: 'handled', slots: { notes: [] } },
      ],
    });
    assert.equal(submitted.isError, false, JSON.stringify(submitted.structuredContent));
    assert.equal(submitted.structuredContent.acceptance, 'accepted');
    const result = submitted.structuredContent.result as { run: string; partitions: Record<string, unknown[]> };
    assert.equal(result.run, run.run);
    assert.equal(Object.values(result.partitions).reduce((sum, list) => sum + list.length, 0), 2, 'every item is in one partition');
    const counts = submitted.structuredContent.counts as Record<string, number>;
    assert.equal(Object.values(counts).reduce((sum, n) => sum + n, 0), 2);
    await client.close();

    const detail = await hub.hub.runs.getRun(alice.principal, run.run);
    assert.equal(detail?.submissions.length, 1);
    assert.equal(detail?.latest?.result.acceptance, 'accepted');
    assert.equal(submitted.structuredContent.record, `rec:${detail?.latest?.record}`, 'the machine-readable answer names the stored result');
    assert.doesNotMatch(submitted.content[0].text ?? '', /rec:|存下的结果/);
    const lines = (await hub.records.callLog.query(hub.admin.principal, { userId: alice.user.id, newestFirst: false, limit: 50 })).items;
    const calls = lines.filter((line) => line.tool !== 'initialize' && line.tool !== 'tools/list');
    assert.deepEqual(calls.map((line) => line.tool), ['list_task_packs', 'start_run', 'get_nodes', 'submit_result']);
    assert.ok(lines.every((line) => line.session === 'smoke-session-1' && /^[0-9a-f]{32}$/.test(line.trace_id)));
    assert.deepEqual(calls.slice(1).map((line) => line.run), [run.run, null, run.run], 'a read by reference names no run');
    assert.equal(calls[3].acceptance, 'accepted');
  });

  test('a production run through the real engine: each original case has a conclusion and the whole result reads by reference', async (t) => {
    const hub = await createTestHub({ postgres, repositoryPacks: false, packs: [locate], stubs: false });
    t.after(() => hub.close());
    const alice = await hub.createUser('甲');
    await hub.assignPack(alice.principal, LOCATE_PACK);
    const client = await hub.client(alice.token, { sessionId: 'production-1' });
    const node = (id: string, text: string, children: unknown[] = [], data: Record<string, unknown> = {}) => ({ data: { id, text, ...data }, children });
    const map = {
      root: node('r1', '合成脑图', [
        node('c1', '用例一', [node('e1', '期望一')], { priority: 1, resource: ['功能'] }),
        node('c2', '用例二', [], { priority: 1, resource: ['功能'] }),
      ]),
      template: 'default',
      theme: 'fresh-blue',
      version: '1.4.43',
    };
    const uploaded = await client.call('upload_file', { file_path: Buffer.from(JSON.stringify(map)).toString('base64'), name: 'map.json' });
    assert.equal(uploaded.isError, false);
    const started = await client.call('start_run', { pack: LOCATE_PACK, inputs: { map: { reference: uploaded.structuredContent.reference } } });
    assert.equal(started.isError, false, started.content[0].text);
    const result = started.structuredContent.result as { reference: string; counts: Record<string, number> };
    assert.match(result.reference, /^rec:[0-9a-f]{64}$/, 'the answer carries the result the engine computed');
    const lines = (started.content[0].text ?? '').split('\n');
    assert.match(lines.find(line => line.startsWith('原始用例 用例一：')) ?? '', /状态已确认；判断正确/);
    assert.match(lines.find(line => line.startsWith('原始用例 用例二：')) ?? '', /状态已确认；判断错误；原因原始用例的问题；下一步/);
    assert.doesNotMatch(lines.join('\n'), /分区：|要求项（|问题与未知|r1:c2|rec:/);
    const read = await client.call('get_nodes', { reference: result.reference });
    assert.equal(read.isError, false, read.content[0].text);
    const stored = JSON.parse(String((read.structuredContent.content as { text?: string }).text)) as { partitions: Record<string, { item: string; requirements: { requirement: string; status: string }[] }[]> };
    const originalCases = Object.values(stored.partitions).flat();
    assert.equal(originalCases.length, 2);
    assert.deepEqual(originalCases.flatMap(item => item.requirements.filter(requirement => requirement.requirement === 'titles').map(requirement => requirement.status)).sort(), ['satisfied', 'unsatisfied']);
    assert.ok(originalCases.some(item => item.item === 'r1:c2'), 'the item is in the stored result');
    assert.match(read.content[0].text ?? '', /^原始用例 用例二：.*状态已确认；判断错误/m);
    await client.close();
  });

  test('the production assembly wires the lease service: the assembled hub exposes it and it answers over the same database', async (t) => {
    const { createTestHub } = await import('../testing-real.ts');
    const postgres = await startPostgres();
    t.after(() => postgres.stop());
    // The lease service does not depend on any pack; the default publication is covered with a synthetic tree below.
    const hub = await createTestHub({ postgres, repositoryPacks: false, stubs: false });
    t.after(() => hub.close());
    assert.ok(hub.leases !== null && hub.leases !== undefined, 'the assembled hub carries the lease service');
    const holder = { user: hub.admin.user.id, run: 'run_0123456789abcdefghjkmnpqrs' };
    const granted = await hub.leases.acquire({ keys: ['meadow/probe/1'], ttlSeconds: 60, holder, prefix: 'meadow/', maxTtlSeconds: 120 });
    assert.equal(granted.ok, true, 'the service answers over the hub database');
    const view = await hub.leases.view('meadow/probe/');
    assert.equal(view.entries.length, 1);
  });

  test('a user without the pack is told it is not assigned to them; the account is in the admin note only', async (t) => {
    const hub = await createTestHub({ postgres, repositoryPacks: false, packs: [packs.review], stubs: false });
    t.after(() => hub.close());
    const bob = await hub.createUser('乙');
    const client = await hub.client(bob.token, { sessionId: 'neutral-1' });
    const started = await client.call('start_run', { pack: REVIEW_PACK, inputs: { map: { reference: `src:${'a'.repeat(64)}` } } });
    await client.close();
    assert.equal(started.isError, true);
    const errors = started.structuredContent.errors as { code: string; message: string }[];
    assert.deepEqual(errors.map((e) => [e.code, e.message]), [['SOURCE_NOT_PERMITTED', `当前账户未获授权使用工作流「${REVIEW_PACK}」`]]);
    assert.equal(
      started.content[0]?.text,
      `无权限：当前账户未获授权使用工作流「${REVIEW_PACK}」。请联系管理员为该账户或所在团队分配此工作流。当前账户可用的工作流和技能用 list_task_packs 查看。`,
    );
    const asAdmin = (await hub.records.callLog.query(hub.admin.principal, { userId: bob.user.id, tool: 'start_run' })).items;
    assert.equal(asAdmin.length, 1);
    assert.match((asAdmin[0].admin_reasons ?? []).join('\n'), new RegExp(`start_run: pack ${REVIEW_PACK} is unassigned for ${bob.user.id}`));
    const asBob = (await hub.records.callLog.query(bob.principal, { tool: 'start_run' })).items;
    assert.equal(asBob.length, 1);
    assert.equal(asBob[0].admin_note, undefined, 'the caller never sees the reason');
    assert.equal(asBob[0].admin_reasons, undefined, 'the caller never sees private reasons');
    assert.ok(!JSON.stringify(started).includes('not assigned'));
  });

  test('the four reasons a pack cannot be used are said in one sentence by start_run, list_task_packs and the local-tools download, each ending with where the usable ones are listed', async (t) => {
    // One name never published, a historical revoked workflow pack, a skill pack published and not installed, a workflow pack not assigned.
    const hub = await createTestHub({ postgres, repositoryPacks: false, xmlSkill: false, packs: [packs.review, locate, packs.xml], stubs: false });
    t.after(() => hub.close());
    await hub.records.authorizations.revoke(hub.admin.principal, { permission: 'publish', subject: hub.admin.user.id, object: `${LOCATE_PACK}@1.0.0`, note: '历史退役记录' });
    const bob = await hub.createUser('乙');
    const client = await hub.client(bob.token, { sessionId: 'same-words-1' });
    t.after(() => client.close());
    const xml = hub.published.find((version) => version.id === XML_PACK)!;
    const LISTED = '当前账户可用的工作流和技能用 list_task_packs 查看。';
    const facts = [
      ['unknown', 'no-such-pack', '1.0.0', '不存在：'],
      ['withdrawn', LOCATE_PACK, '1.0.0', '不存在：'],
      ['uninstalled', XML_PACK, xml.version, '不存在：'],
      ['unassigned', REVIEW_PACK, '1.0.0', '无权限：'],
    ] as const;
    const said = new Set<string>();
    for (const [why, id, version, head] of facts) {
      const started = await client.call('start_run', { pack: id, inputs: {} });
      const listed = await client.call('list_task_packs', { pack_id: id });
      const download = await fetch(`${hub.url}/local-tools/${id}@${version}`, { headers: { authorization: `Bearer ${bob.token}` } });
      // The download names an absent version whole, because its answer is about that version; the two others name the pack.
      const downloaded = (await download.text()).trimEnd().replace(`「${id}@${version}」`, `「${id}」`);
      assert.equal(started.isError, true, why);
      const sentence = started.content[0]?.text ?? '';
      assert.ok(sentence.startsWith(head) && sentence.endsWith(LISTED), `${why}: ${sentence}`);
      assert.equal(listed.content[0]?.text, sentence, `${why}: list_task_packs says what start_run says`);
      assert.equal(downloaded, sentence, `${why}: the download says what start_run says`);
      said.add(sentence);
    }
    assert.equal(said.size, 4, 'one sentence for each fact');
  });

  test('an enabled secondary administrator reads list_task_packs, local-tools and starts runs without assignment, while withdrawn stays absent (R01 R[1])', async (t) => {
    const hub = await createTestHub({ postgres, repositoryPacks: false, packs: [packs.review, locate], stubs: false });
    t.after(() => hub.close());
    await hub.records.authorizations.revoke(hub.admin.principal, { permission: 'publish', subject: hub.admin.user.id, object: `${LOCATE_PACK}@1.0.0`, note: '历史退役记录' });
    const admin2 = await hub.createUser('管理员乙', 'admin');
    const client = await hub.client(admin2.token, { sessionId: 'admin-default-1' });
    t.after(() => client.close());
    const listed = await client.call('list_task_packs', { kind: 'workflow' });
    assert.equal(listed.isError, false);
    assert.deepEqual((listed.structuredContent.packs as { id: string }[]).map((p) => p.id), [REVIEW_PACK]);
    const started = await client.call('start_run', { pack: REVIEW_PACK, inputs: { map: { reference: `src:${'a'.repeat(64)}` } } });
    assert.ok(!JSON.stringify(started).includes('未获授权') && !JSON.stringify(started).includes('SOURCE_NOT_PERMITTED'));
    const download = await fetch(`${hub.url}/local-tools/${REVIEW_PACK}@1.0.0`, { headers: { authorization: `Bearer ${admin2.token}` } });
    assert.notEqual(download.status, 403);
    assert.ok(!(await download.text()).includes('未获授权'));
    const withdrawn = await client.call('list_task_packs', { pack_id: LOCATE_PACK });
    assert.equal(withdrawn.isError, true);
    assert.match(withdrawn.content[0]?.text ?? '', /^不存在：/);
  });

  test('by default the repository\'s packs are published with product packs activated; publishPack and knowledgeSync work on them', async (t) => {
    // A synthetic tree stands in for packs/ (the repository's own packs are other work and change under it).
    const repository = await mkdtemp(join(tmpdir(), 'circle-hub-repository-'));
    t.after(() => removeTree(repository));
    await writeTestPacks(repository);
    const hub = await createTestHub({ postgres, repositoryRoot: repository, buildSite: syncSiteFiles() });
    t.after(() => hub.close());
    assert.deepEqual(
      hub.published.map((v) => `${v.kind} ${v.id}@${v.version}`),
      [`product ${PRODUCT_PACK}@1.0.0`, `workflow ${REVIEW_PACK}@1.0.0`, `system ${AGILE_PACK}@1.0.0`, `system ${SITE_PACK}@1.0.0`],
      'every pack of the tree, by kind in the vocabulary\'s order',
    );
    assert.equal(await hub.hub.registry.isActive(PRODUCT_PACK), true, 'a product pack published at start is activated');

    // publishPack: a product pack is activated unless told otherwise.
    const variant = (id: string, name: string) => {
      const pack = productPack('1.0.0');
      const declaration = pack.files['product.json'] as Record<string, unknown>;
      return { ...pack, id, files: { ...pack.files, 'product.json': { ...declaration, id, names: [name] } } };
    };
    const later = await hub.publishPack((await writePack(join(repository, 'later'), variant('demo-later', 'LATER'))).dir, { activate: false });
    assert.equal(later.id, 'demo-later');
    assert.equal(await hub.hub.registry.isActive('demo-later'), false);
    await hub.activate('demo-later');
    assert.equal(await hub.hub.registry.isActive('demo-later'), true);
    await hub.publishPack((await writePack(join(repository, 'other'), variant('demo-other', 'OTHER'))).dir);
    assert.equal(await hub.hub.registry.isActive('demo-other'), true);

    await hub.addResource({ system_pack: SITE_PACK, name: '合成构建站', environment: 'shared', origins: { 'build-site': hub.stubs!.buildSite.origin } });
    const first = await hub.knowledgeSync('DEMO');
    assert.equal(first.error, null);
    assert.deepEqual(first.counts, { produced: 1, registered: 1, skipped: 2, failed: 1 });
    const again = await hub.knowledgeSync('ALT', { lines: ['2.1.0'] });
    assert.equal(again.counts.produced, 0);
    assert.match(again.builds.find((build) => build.name === 'Rel_DEMO_2_1_0_5')?.reason ?? '', /已有根，来源和生产器都没有变/);
    await assert.rejects(hub.knowledgeSync('NOTHING'), /没有叫 NOTHING 的启用中的产品包/);
  });

  test('pack directories are found by their pack.json and staged with exactly the files they list', async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'circle-hub-find-'));
    t.after(() => removeTree(root));
    const write = async (path: string, text: string) => {
      await mkdir(join(root, path, '..'), { recursive: true });
      await writeFile(join(root, path), text);
    };
    const manifest = (id: string, kind: string, files: string[]) => JSON.stringify({ schema: 'pack@1', id, version: '1.0.0', kind, title: id, description: id, files: files.map((path) => ({ path, sha256: '0'.repeat(64), size: 0 })) });
    await write('workflow/alpha/pack.json', manifest('alpha', 'workflow', ['functions/a.ts']));
    await write('workflow/alpha/functions/a.ts', 'export default function a() { return 1; }\n');
    await write('workflow/alpha/functions/a.test.ts', 'unlisted test file\n');
    await write('workflow/alpha/nested/pack.json', manifest('nested', 'workflow', []));
    await write('product/beta/pack.json', manifest('beta', 'product', []));
    await write('system/gamma/pack.json', manifest('gamma', 'system', []));
    await write('notes/readme.md', 'not a pack\n');
    const found = await findPackDirectories(root);
    assert.deepEqual(found.map((dir) => dir.slice(root.length + 1)), ['product/beta', 'workflow/alpha', 'system/gamma'], 'the kinds in vocabulary order; nothing below a pack');
    assert.deepEqual((await findPackDirectories(root, ['alpha', 'gamma'])).map((dir) => dir.slice(root.length + 1)), ['workflow/alpha', 'system/gamma']);
    await assert.rejects(findPackDirectories(root, ['alpha', 'delta']), /没有这些任务包：delta/);
    const staged = await stagePack(join(root, 'workflow/alpha'), root);
    assert.deepEqual((await readdir(staged, { recursive: true })).sort(), ['functions', 'functions/a.ts', 'pack.json']);
    await write('workflow/evil/pack.json', manifest('evil', 'workflow', ['../outside.ts']));
    await assert.rejects(stagePack(join(root, 'workflow/evil'), root), /不是任务包文件路径/);
    assert.deepEqual(await findPackDirectories(join(root, 'missing')), []);
  });
});
