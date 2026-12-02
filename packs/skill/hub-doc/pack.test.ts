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
import { AUTOMATION_PLATFORM_TOOL_DEFINITIONS } from '../../system/automation-platform/mcp-server.ts';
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
  assert.doesNotMatch(setupText, /user invite|邀请码/, 'invitation codes are retired (decision 212)');
  assert.match(setupText, /用新密码重新登录，再确认连接/);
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

test('the guide says where the automation environment component is and what it offers, as the code has it', () => {
  const guide = readFileSync(new URL('references/automation-platform-guide.md', import.meta.url), 'utf8');
  const setup = readFileSync(new URL('references/setup-members-and-platforms.md', import.meta.url), 'utf8');
  const skill = readFileSync(new URL('SKILL.md', import.meta.url), 'utf8');
  const section = guide.slice(guide.indexOf('## 七、'));
  // Where it is, and how its tools reach a member.
  assert.match(section, /\/components\/automation-platform\/mcp/);
  assert.match(section, /管理员不用做任何事/);
  assert.match(section, /用 Hub 的地址连上 Hub[\s\S]{0,80}\/hub <Hub 地址>/, 'the command that connects a Hub by its address');
  assert.match(section, /作为一个 MCP 服务器条目自己出现/);
  assert.match(section, /重新连接 Hub/);
  assert.match(section, /不要自己编地址/);
  assert.match(section, /`\/mcp` 仍然只有 6 个工具/);
  assert.match(skill, /\/components\/automation-platform\/mcp/);
  assert.match(skill, /重新连接 Hub，不要编地址/);
  // The tools it has: every one of them, the count, and no other bed/ tool.
  const tools: string[] = AUTOMATION_PLATFORM_TOOL_DEFINITIONS.map((tool) => tool.name);
  assert.equal(tools.length, 13);
  assert.match(section, new RegExp('现有 ' + tools.length + ' 个工具'), 'the number of tools is the number the code has');
  for (const name of tools) assert.ok(section.includes('`' + name + '`'), name + ' is described in the section');
  const named = new Set([...(guide + setup + skill).matchAll(/\bbed\/[a-z_]+/g)].map((found) => found[0]));
  assert.deepEqual([...named].filter((name) => !tools.includes(name)), [], 'no tool is named that the component does not have');
  assert.doesNotMatch(guide + setup, /10 个 `bed\/\*` 工具|暴露以下 10 个/, 'the old count is gone');
  // Who may do what: the page says anyone who may use the environment may force a release; the component's code is that.
  assert.match(section, /bed\/force_release[^\n]*能用这套环境的人都可以/);
  assert.doesNotMatch(section, /仅授权主人或管理员/);
  assert.match(guide, /在现有 `test-bed` 实现中仅限该环境的登记主人或管理员调用/, 'what the test-bed workflow does is still said of the workflow');
  assert.match(section, /bed\/release[^\n]*占用人本人/);
  assert.match(section, /bed\/acquire[^\n]*不限时、不排队/);
  assert.match(section, /Hub 不读也不写设备/);
  assert.match(section, /谁占着是租约说了算/);
  // Connecting an external instance stays true: the command is there, for an instance run elsewhere, and not for the Hub's own component.
  assert.match(setup, /circle-hub resource add automation-platform/);
  assert.match(setup, /别处另外运行的实例/);
  assert.match(setup, /这个 Hub 自带的自动化环境管理组件不用这样接/);
  assert.match(section, /### 3\. 接外部实例（`resource add automation-platform`）[\s\S]*别处另外运行的一个实例[\s\S]*不要对它做 `resource add`/);
});
