import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { GetNodesOutput, ListTaskPacksOutput } from '../../../contracts/src/tools.ts';
import { canonicalBytes, sha256Hex } from '../../../hub/records/api.ts';
import { readPackDirectory, validatePack } from '../../../hub/runs/api.ts';
import { createTestServer, type TestServer } from '../../../hub/server/testing.ts';
import { manifestProblems, signManifest, stagePack } from '../../workflow/case-review/packaging.ts';

const HERE = fileURLToPath(new URL('./', import.meta.url));
let server: TestServer;

before(async () => {
  server = await createTestServer();
});

after(async () => {
  await server?.close();
});

test('hub-doc manifest, staged directory structure, and packaging pass pack validation', async () => {
  assert.deepEqual(await manifestProblems(HERE), []);
  const tempRoot = await mkdtemp(join(tmpdir(), 'hub-doc-stage-'));
  try {
    const staged = await stagePack(HERE, join(tempRoot, 'hub-doc'));
    const read = await readPackDirectory(staged);
    assert.equal(read.ok, true, read.ok ? '' : JSON.stringify(read.problems));
    if (!read.ok) return;
    const validated = await validatePack(read.pack);
    assert.equal(validated.ok, true, validated.ok ? '' : JSON.stringify(validated.problems));
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
  const skillMd = readFileSync(new URL('SKILL.md', import.meta.url), 'utf8');
  assert.ok(skillMd.split('\n').length <= 500, 'SKILL.md stays within 500 lines');
  assert.match(skillMd, /list_task_packs[\s\S]*get_nodes/);
  assert.match(skillMd, /严禁编造/);
  assert.match(skillMd, /references\/setup-members-and-platforms\.md/);
  assert.match(skillMd, /references\/automation-platform-guide\.md/);
  assert.match(skillMd, /references\/env-build-guide\.md/);
  assert.match(skillMd, /references\/authoring-packs\.md/);
  assert.match(skillMd, /references\/authoring-system-adapters\.md/);
});

test('every authenticated caller discovers hub-doc and reads references via get_nodes', async () => {
  const member = await server.createUser('普通成员甲');
  const admin = await server.createUser('文档管理员', 'admin');
  const memberClient = await server.client(member.token);
  const adminClient = await server.client(admin.token);

  assert.match(memberClient.client.getInstructions() ?? '', /hub-doc/);

  const manifest = JSON.parse(readFileSync(new URL('pack.json', import.meta.url), 'utf8'));
  const expectedDigest = sha256Hex(canonicalBytes(manifest));

  for (const client of [memberClient, adminClient]) {
    const listed = await client.call('list_task_packs', { kind: 'skill', pack_id: 'hub-doc' });
    assert.equal(listed.isError, false, JSON.stringify(listed.content));
    const { member_capabilities: _cap, ...rest } = listed.structuredContent;
    const { packs } = ListTaskPacksOutput.parse(rest);
    assert.equal(packs.length, 1);
    assert.equal(packs[0]!.pack, `hub-doc@${manifest.version}`);
    assert.equal(packs[0]!.digest, expectedDigest);
  }

  for (const relative of [
    'SKILL.md',
    'references/setup-members-and-platforms.md',
    'references/automation-platform-guide.md',
    'references/env-build-guide.md',
    'references/authoring-packs.md',
    'references/authoring-system-adapters.md',
  ]) {
    const read = await memberClient.call('get_nodes', { pack: 'hub-doc', file: relative });
    assert.equal(read.isError, false, `${relative}: ${JSON.stringify(read.content)}`);
    const skillFile = GetNodesOutput.parse(read.structuredContent).skill_file;
    assert.ok(skillFile);
    const expected = readFileSync(new URL(relative, import.meta.url), 'utf8');
    assert.equal(skillFile.text, expected);
    assert.equal(skillFile.sha256, sha256Hex(expected));
    assert.equal(read.content[0]?.text, expected);
  }

  const setupText = GetNodesOutput.parse(
    (await memberClient.call('get_nodes', { pack: `hub-doc@${manifest.version}`, file: 'references/setup-members-and-platforms.md' })).structuredContent,
  ).skill_file?.text ?? '';
  assert.match(setupText, /circle-hub user create/);
  assert.match(setupText, /circle-hub user invite/);
  assert.match(setupText, /circle-hub token issue/);
  assert.match(setupText, /circle-hub resource add plm/);
  assert.match(setupText, /plm-oauth/);
  assert.match(setupText, /plm-api/);
  assert.match(setupText, /circle-hub resource add version-server/);
  assert.match(setupText, /circle-hub resource add automation-platform/);
  assert.match(setupText, /versionserver:catalog/);
  assert.match(setupText, /automation:beds/);
  assert.match(setupText, /HTTP 403/);
  assert.match(setupText, /192\.0\.2\./);

  const automationText = GetNodesOutput.parse(
    (await memberClient.call('get_nodes', { pack: 'hub-doc', file: 'references/automation-platform-guide.md' })).structuredContent,
  ).skill_file?.text ?? '';
  assert.match(automationText, /doc put bed-topology/);
  assert.match(automationText, /executor add/);
  assert.match(automationText, /test-bed/);
  assert.match(automationText, /bed-install/);
  assert.match(automationText, /bed\/list/);
  assert.match(automationText, /bed\/match/);
  assert.match(automationText, /bed\/register/);
  assert.match(automationText, /bed\/share/);
  assert.match(automationText, /bed\/acquire/);
  assert.match(automationText, /bed\/release/);
  assert.match(automationText, /bed\/force_release/);
  assert.match(automationText, /bed\/recheck/);
  assert.match(automationText, /bed\/precheck/);
  assert.match(automationText, /bed\/upgrade/);
  assert.match(automationText, /version-server/);
  assert.match(automationText, /env-precheck-contract@1/);
  assert.match(automationText, /sha256/i);
  assert.match(automationText, /force_release/);
  assert.match(automationText, /严禁通过重试冒领/);
  assert.match(automationText, /严禁.*直连设备/);
  assert.match(automationText, /登记主人/);

  const envBuildText = GetNodesOutput.parse(
    (await memberClient.call('get_nodes', { pack: 'hub-doc', file: 'references/env-build-guide.md' })).structuredContent,
  ).skill_file?.text ?? '';
  assert.match(envBuildText, /Linux 或 macOS/);
  assert.match(envBuildText, /load-balancer/);
  assert.match(envBuildText, /router/);
  assert.match(envBuildText, /client/);
  assert.match(envBuildText, /server/);
  assert.match(envBuildText, /console/);
  assert.match(envBuildText, /无外网（离线环境）[\s\S]*scp/);
  assert.match(envBuildText, /listener/);
  assert.match(envBuildText, /192\.0\.2\.0\/26/);
  assert.match(envBuildText, /reserved/);
  assert.match(envBuildText, /随身文档未记载该项/);
  assert.match(envBuildText, /可编译/);
  assert.match(envBuildText, /无法编译（缺设备）/);
  assert.match(envBuildText, /无法编译（缺许可）/);

  const authoringPacksText = GetNodesOutput.parse(
    (await memberClient.call('get_nodes', { pack: 'hub-doc', file: 'references/authoring-packs.md' })).structuredContent,
  ).skill_file?.text ?? '';
  assert.match(authoringPacksText, /SKILL\.md.*500/);
  assert.match(authoringPacksText, /workflow@1/);
  assert.match(authoringPacksText, /requirements@1/);
  assert.match(authoringPacksText, /checks@1/);
  assert.match(authoringPacksText, /slots@1/);
  assert.match(authoringPacksText, /参数无效/);
  assert.match(authoringPacksText, /无权限/);
  assert.match(authoringPacksText, /不存在/);
  assert.match(authoringPacksText, /已被占用/);
  assert.match(authoringPacksText, /暂时不可用/);
  assert.match(authoringPacksText, /SANDBOX_IMPORT_POLICY/);
  assert.match(authoringPacksText, /fflate/);
  assert.match(authoringPacksText, /publish\.version_reused/);
  assert.match(authoringPacksText, /publish\.version_withdrawn/);
  assert.match(authoringPacksText, /circle-hub pack uninstall/);
  assert.doesNotMatch(authoringPacksText, /circle-hub pack retire/);
  assert.match(authoringPacksText, /circle-hub pack publish .*--dry-run/);

  const authoringAdaptersText = GetNodesOutput.parse(
    (await memberClient.call('get_nodes', { pack: 'hub-doc', file: 'references/authoring-system-adapters.md' })).structuredContent,
  ).skill_file?.text ?? '';
  assert.match(authoringAdaptersText, /system@1/);
  assert.match(authoringAdaptersText, /resources\/list/);
  assert.match(authoringAdaptersText, /resources\/templates\/list/);
  assert.match(authoringAdaptersText, /resources\/read/);
  assert.match(authoringAdaptersText, /resources\/subscribe/);
  assert.match(authoringAdaptersText, /notifications\/resources\/updated/);
  assert.match(authoringAdaptersText, /ETag/);
  assert.match(authoringAdaptersText, /If-None-Match/);
  assert.match(authoringAdaptersText, /If-Modified-Since/);
  assert.match(authoringAdaptersText, /304 Not Modified/);
  assert.match(authoringAdaptersText, /LOGIN_FAILED/);
  assert.match(authoringAdaptersText, /D01 R\[9\]/);
  assert.match(authoringAdaptersText, /circle-hub resource reset-login/);
  assert.match(authoringAdaptersText, /SOURCE_NOT_PERMITTED/);
  assert.match(authoringAdaptersText, /SOURCE_UNAVAILABLE/);
  assert.match(authoringAdaptersText, /SOURCE_ABSENT/);
  assert.match(authoringAdaptersText, /尝试连接/);

  assert.equal((await memberClient.call('get_nodes', { pack: 'hub-doc', file: '../SKILL.md' })).isError, true);
  assert.equal((await memberClient.call('get_nodes', { pack: 'hub-doc', file: 'SKILL.md', cursor: '0' })).isError, true);
  assert.equal((await memberClient.call('get_nodes', { pack: 'hub-doc', file: 'references/missing.md' })).isError, true);
  assert.equal((await memberClient.call('start_run', { pack: `hub-doc@${manifest.version}` })).isError, true);

  await memberClient.close();
  await adminClient.close();
});

test('documented system@1 adapter contract example passes signManifest and validatePack', async () => {
  const adapterGuide = readFileSync(new URL('references/authoring-system-adapters.md', import.meta.url), 'utf8');
  const packMatch = /\*\*`pack\.json`\*\*[\s\S]*?```json\n([\s\S]*?)\n```/.exec(adapterGuide);
  const systemMatch = /\*\*`system\.json`\*\*：\n\n```json\n([\s\S]*?)\n```/.exec(adapterGuide);
  assert.ok(packMatch?.[1], 'authoring-system-adapters.md includes pack.json example');
  assert.ok(systemMatch?.[1], 'authoring-system-adapters.md includes system.json example');

  const tempRoot = await mkdtemp(join(tmpdir(), 'hub-doc-system-example-'));
  try {
    const packDir = join(tempRoot, 'custom-kb');
    mkdirSync(packDir, { recursive: true });
    writeFileSync(join(packDir, 'pack.json'), `${packMatch[1].trim()}\n`, 'utf8');
    writeFileSync(join(packDir, 'system.json'), `${systemMatch[1].trim()}\n`, 'utf8');

    const signed = await signManifest(packDir);
    assert.equal(signed.kind, 'system');
    assert.deepEqual(signed.files.map((entry) => entry.path), ['system.json']);
    assert.deepEqual(await manifestProblems(packDir), []);

    const read = await readPackDirectory(packDir);
    assert.equal(read.ok, true, read.ok ? '' : JSON.stringify(read.problems));
    if (!read.ok) return;
    const validated = await validatePack(read.pack);
    assert.equal(validated.ok, true, validated.ok ? '' : JSON.stringify(validated.problems));
    if (validated.ok) assert.equal(validated.pack.declarations.kind, 'system');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
