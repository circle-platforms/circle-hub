// What list_task_packs reads, and what it must not give by reading less. Before 2026-12-25 the question whether an account may use one skill
// opened every installed skill and hashed every file of it, once for each skill of the list, and the number of the workflows that are not assigned
// was counted from every version ever published: 379 to 442 statements and 8.3 to 8.6 MB for a call of the Hub in use, for one pack as for all.
// Now an installation record decides over its own skill, a list opens no file of a skill, a count reads ids, and one pack_id reads that pack.
//
// The case counts, on synthetic packs and never by time: the files that a call opens in the directories of the packs and among their stored
// originals, the versions whose record it reads, and its statements, which must not grow with the packs and versions that are published. Beside the
// counts it holds what must not change with them: one pack has the very entry that the whole list has of it, for every account; whoever lost a right
// a moment ago is told so at the next call; and a skill whose files were changed or lost on disk stays on the list and is checked where it is used.
import '../../hub/testing/checked-packs.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp, { mkdtemp, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { Database, type MemberCapabilities, type Principal } from '../../hub/records/api.ts';
import type { PackVersionInfo } from '../../hub/runs/api.ts';
import { corruptByte, productPack, withFiles, workflowPack, writePack, type PackDescription } from '../../hub/runs/packs/testing/builder.ts';
import { removeTree } from '../../hub/server/assemble/files.ts';
import { packRefusal } from '../../hub/server/pack-words.ts';
import { createTestHub, type TestHub, type TestUser } from '../../hub/server/testing-real.ts';
import type { WorkflowAbsence } from '../../hub/ports.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { connect, type McpClient } from './support/mcp.ts';

let postgres: TemporaryPostgres;
let hub: TestHub;
let root: string;
before(async () => {
  postgres = await startPostgres();
  root = await mkdtemp(join(tmpdir(), 'hub-pack-list-'));
  hub = await createTestHub({ postgres, repositoryPacks: false, stubs: false, components: false, requireOsIsolation: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false });
});
after(async () => {
  await hub?.close();
  await postgres?.stop();
  if (root) await rm(root, { recursive: true, force: true });
});

const TOOL = 'export const synthetic = 1;\n';
const skill = (id: string, version = '1.0.0'): PackDescription => ({
  id, version, kind: 'skill', title: `合成 ${id}`, description: '测试用的合成 skill',
  files: { 'SKILL.md': `# 合成 skill\n\n${id} ${version}\n`, 'skill.json': { schema: 'skill@1', parsers: [] }, 'tools/run.ts': `${TOOL}// ${id} ${version}\n` },
});
const flow = (id: string, version = '1.0.0'): PackDescription => workflowPack({ id, version, title: `合成 ${id}` });

let written = 0;
/** Publishes a team version; the installation of a skill follows it, as `circle-hub pack publish` does it. */
async function publish(pack: PackDescription, install = true): Promise<PackVersionInfo> {
  const version = await hub.publishPack((await writePack(join(root, String(++written)), pack)).dir);
  if (pack.kind === 'skill' && install) await hub.hub.registry.install(hub.admin.principal, `${pack.id}@${pack.version}`);
  return version;
}
async function publishOwn(by: TestUser, pack: PackDescription): Promise<PackVersionInfo> {
  const outcome = await hub.hub.registry.personal!.publish(by.principal, (await writePack(join(root, String(++written)), pack)).dir);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.version;
}
const retire = (ref: string): Promise<unknown> => hub.records.authorizations.revoke(hub.admin.principal, { permission: 'publish', subject: hub.admin.user.id, object: ref, note: '合成退役' });

interface Read<T> { result: T; files: string[]; versions: number; statements: number }
/** Runs `work` and says which files were opened meanwhile, how many bodies of published versions the database gave, and in how many statements. */
async function reads<T>(t: TestContext, work: () => Promise<T>): Promise<Read<T>> {
  const files: string[] = [];
  let versions = 0, statements = 0;
  const see = (path: unknown): void => void (typeof path === 'string' && files.push(path));
  const readFile = fsp.readFile, open = fsp.open, readFileSync = fs.readFileSync, query = Database.prototype.query;
  const mocks = [
    t.mock.method(fsp, 'readFile', ((...args: Parameters<typeof readFile>) => (see(args[0]), readFile(...args))) as typeof readFile),
    t.mock.method(fsp, 'open', ((...args: Parameters<typeof open>) => (see(args[0]), open(...args))) as typeof open),
    t.mock.method(fs, 'readFileSync', ((...args: Parameters<typeof readFileSync>) => (see(args[0]), readFileSync(...args))) as typeof readFileSync),
    t.mock.method(Database.prototype, 'query', async function (this: Database, ...args: Parameters<Database['query']>) {
      statements += 1;
      const answer = await query.apply(this, args);
      versions += answer.rows.filter((row) => (row.kind === 'pack_version' || row.kind === 'personal_pack_version') && row.body !== undefined).length;
      return answer;
    } as Database['query']),
  ];
  syncBuiltinESMExports();
  try { return { result: await work(), files, versions, statements }; } finally {
    for (const mock of mocks) mock.mock.restore();
    syncBuiltinESMExports();
  }
}
/** The files among these that are of one version: in the directory it is extracted to, or among the stored originals. */
const ofVersion = (files: readonly string[], version: Pick<PackVersionInfo, 'digest' | 'manifest'>): string[] =>
  files.filter((path) => path.includes(version.digest) || version.manifest.files.some((file) => path.endsWith(file.sha256)));

type Listed = { ids: string[]; packs: Array<{ id: string }>; index: unknown; capabilities: MemberCapabilities; text: string; error: { code: string; message: string; fix?: string } | null };
async function list(client: McpClient, args: Record<string, unknown> = {}): Promise<Listed> {
  const { out, text, raw } = await client.call('list_task_packs', args);
  const error = out.errors[0] ?? null;
  return { ids: out.packs.map((pack) => pack.id), packs: out.packs, index: out.index, capabilities: raw.structuredContent.member_capabilities as MemberCapabilities, text, error: error === null ? null : { code: error.code, message: error.message, ...(error.fix === undefined ? {} : { fix: error.fix }) } };
}
/** A pack_id that lists nothing says why, in the words that the rest of the Hub has for it. */
async function assertRefused(client: McpClient, id: string, why: Exclude<WorkflowAbsence, 'disabled'>): Promise<void> {
  const answer = await list(client, { pack_id: id });
  assert.deepEqual(answer.packs, [], id);
  assert.deepEqual(answer.error, { code: why === 'unassigned' ? 'SOURCE_NOT_PERMITTED' : 'SOURCE_ABSENT', ...packRefusal(why, id, 'workflow') }, id);
}
const download = async (user: TestUser, ref: string, path = ''): Promise<{ status: number; text: string }> => {
  const response = await fetch(`${hub.url}/local-tools/${ref}${path}`, { headers: { authorization: `Bearer ${user.token}` } });
  return { status: response.status, text: await response.text() };
};
/** A user of the synthetic Hub, connected; the connection ends with the test. */
async function person(t: TestContext, name: string, packs: readonly string[] = []): Promise<{ user: TestUser; client: McpClient }> {
  const user = await hub.createUser(name);
  for (const pack of packs) await hub.assignPack(user.principal, pack);
  const client = await connect(hub, user.token);
  t.after(() => client.close());
  return { user, client };
}
const teamOf = async (name: string, member: Principal, pack: string): Promise<string> => {
  const team = await hub.records.teams.create(hub.admin.principal, name);
  await hub.records.teams.add(hub.admin.principal, team.id, member.id);
  await hub.hub.registry.assignTeam(hub.admin.principal, team.id, pack);
  return team.id;
};

test('a list opens no file of a skill and reads no version again, however many there are; the use of a skill checks its files and those of no other', { timeout: 300_000 }, async (t) => {
  for (const version of ['1.0.0', '1.0.1']) for (const id of ['reads-one', 'reads-two', 'reads-three']) await publish(skill(id, version));
  await publish(flow('reads-given'));
  await publish(flow('reads-other'));
  const { user, client } = await person(t, '合成读取甲', ['reads-given']);
  const administrator = await connect(hub, hub.admin.token);
  t.after(() => administrator.close());
  const questions = [{}, { kind: 'skill' }, { pack_id: 'reads-two' }, { pack_id: 'reads-given' }, { pack_id: 'reads-other' }];
  const statements = async (): Promise<number[]> => {
    const counts: number[] = [];
    for (const asker of [client, administrator]) {
      for (const args of questions) {
        const what = `${asker === client ? 'user' : 'administrator'} ${JSON.stringify(args)}`, taken: number[] = [];
        // Twice: once a minute a request reads the product lines of its caller again, for the instructions of the server.
        for (let i = 0; i < 2; i++) {
          const { result, files, versions, statements } = await reads(t, () => list(asker, args));
          assert.ok(result.error === null || asker === client && args.pack_id === 'reads-other', JSON.stringify(result.error));
          for (const installed of await hub.hub.registry.installedVersions()) assert.equal(ofVersion(files, installed).length, 0, `${what}: no file of ${installed.id} is opened`);
          assert.equal(files.filter((path) => path.startsWith(hub.hub.registry.extractDir)).length, 0, `${what}: no directory of a pack is opened`);
          assert.equal(versions, 0, `${what}: the versions in use were read before, and a count needs none`);
          taken.push(statements);
        }
        counts.push(Math.min(...taken));
      }
    }
    return counts;
  };
  // What a version is and declares is read once in a process; after that a list reads which version is in use and who may use it.
  for (const asker of [client, administrator]) await list(asker);
  const first = await statements();

  // More of everything: versions of what is there, skills, and workflows that nobody gave the user.
  for (const id of ['reads-one', 'reads-two', 'reads-three']) await publish(skill(id, '1.0.2'));
  for (const id of ['reads-four', 'reads-five', 'reads-six', 'reads-seven']) await publish(skill(id));
  for (const id of ['reads-more-a', 'reads-more-b', 'reads-more-c', 'reads-more-d']) await publish(flow(id));
  for (const asker of [client, administrator]) await list(asker);
  assert.deepEqual(await statements(), first, 'as many statements for more packs and versions');

  // The controls of the zero counts: a use is counted, and it checks the skill it is of.
  const used = (await hub.hub.registry.latestVersion('reads-two'))!, unused = (await hub.hub.registry.latestVersion('reads-one'))!;
  const read = await reads(t, () => client.call('get_nodes', { pack: 'reads-two' }));
  assert.equal(read.result.out.skill_file?.text ?? read.result.out.content?.text, '# 合成 skill\n\nreads-two 1.0.2\n');
  assert.ok(ofVersion(read.files, used).filter((path) => path.startsWith(hub.hub.registry.extractDir)).length > used.manifest.files.length, 'every file of the skill and its manifest');
  const handed = await reads(t, () => download(user, 'reads-two@1.0.2', '/tools/run.ts'));
  assert.deepEqual(handed.result, { status: 200, text: `${TOOL}// reads-two 1.0.2\n` });
  assert.ok(ofVersion(handed.files, used).length > used.manifest.files.length);
  assert.equal(handed.files.filter((path) => path.includes(unused.digest)).length, 0, 'and none of another skill');
});

test('one pack_id gives the very entry that the whole list has of it, to every account, and a first line that speaks of nothing else', { timeout: 300_000 }, async (t) => {
  await publish(productPack({ id: 'same-line', names: ['Synthetic same line'], catalogs: ['commands@1'] }));
  await publish(withFiles(flow('same-tools'), { 'tools/run.ts': TOOL }));
  await publish(flow('same-team'));
  await publish(flow('same-nobody'));
  await publish(skill('same-skill'));
  // The installation stays at the version it names when a newer one is published without it.
  await publish(skill('same-pinned')); await publish(skill('same-pinned', '1.0.1'), false);
  // A skill that declares something to run has the entry of a workflow, made from what it declares.
  const method = flow('same-method');
  await publish({ ...method, kind: 'skill', files: { ...method.files, 'skill.json': { schema: 'skill@1', parsers: [] } } });
  const { user: owner, client: ownerClient } = await person(t, '合成主人');
  const { user: member, client } = await person(t, '合成用户', ['same-tools']);
  const { client: stranger } = await person(t, '合成外人');
  const administrator = await connect(hub, hub.admin.token);
  t.after(() => administrator.close());
  await teamOf('合成同组', member.principal, 'same-team');
  const personal = hub.hub.registry.personal!, own = (id: string, version?: string): PackDescription => withFiles(workflowPack({ id, title: `合成 ${id}`, product: { catalogs: [] }, ...(version === undefined ? {} : { version }) }), { 'knowledge.json': { schema: 'knowledge@1', requires: [] } });
  await publishOwn(owner, skill('same-own-skill')); await publishOwn(owner, own('same-own-flow')); await publishOwn(owner, own('same-own-flow', '1.0.1'));
  // The same id in the team's catalog and in a space of a member: both are entries of it.
  await publishOwn(owner, own('same-team', '2.0.0'));
  for (const id of ['same-own-skill', 'same-own-flow', 'same-team']) await personal.grant(owner.principal, id, { audience: 'member', member: member.user.id });
  await personal.grant(owner.principal, 'same-own-skill', { audience: 'administrators' });

  const ids = ['same-line', 'same-tools', 'same-team', 'same-nobody', 'same-skill', 'same-pinned', 'same-method', 'same-own-skill', 'same-own-flow', 'hub-doc', 'same-absent'];
  const found = new Map<string, string[]>();
  for (const [who, asker] of [['administrator', administrator], ['member', client], ['owner', ownerClient], ['stranger', stranger]] as const) {
    const whole = await list(asker);
    assert.equal(whole.error, null);
    for (const id of ids) {
      const one = await list(asker, { pack_id: id }), rows = whole.packs.filter((pack) => pack.id === id);
      assert.deepEqual(one.packs, rows, `${who}, ${id}`);
      if (rows.length === 0) { assert.notEqual(one.error, null, `${who}, ${id}: nothing found is said to be so`); continue; }
      found.set(who, [...(found.get(who) ?? []), ...rows.map(() => id)]);
      assert.deepEqual(one.index, (whole.index as Array<{ pack: string }>).filter((row) => row.pack.startsWith(`${id}@`)), `${who}, ${id}`);
      assert.deepEqual(one.capabilities, whole.capabilities, `${who}, ${id}: what the account can do does not depend on the question`);
      assert.doesNotMatch(one.text, /^You can use/, `${who}, ${id}: the number of what was found is not told as what the account can use`);
    }
  }
  assert.deepEqual(Object.fromEntries(found), {
    administrator: ['same-tools', 'same-team', 'same-nobody', 'same-skill', 'same-pinned', 'same-method', 'same-own-skill', 'hub-doc'],
    member: ['same-tools', 'same-team', 'same-team', 'same-skill', 'same-pinned', 'same-method', 'same-own-skill', 'same-own-flow', 'hub-doc'],
    owner: ['same-team', 'same-skill', 'same-pinned', 'same-method', 'same-own-skill', 'same-own-flow', 'hub-doc'],
    stranger: ['same-skill', 'same-pinned', 'same-method', 'hub-doc'],
  });
  assert.deepEqual((await list(client, { pack_id: 'same-pinned' })).packs.map((pack) => (pack as { version?: string }).version), ['1.0.0']);
});

test('a version that is published while one pack is asked for does not take the pack off the answer', { timeout: 300_000 }, async (t) => {
  await publish(flow('moving-flow'));
  await publish(skill('moving-skill'));
  const { client } = await person(t, '合成换版', ['moving-flow']);
  // The entry of the pack is read first and what the account can do after it: the publication falls between the two.
  const { workflows } = hub.deps, { summaries } = workflows;
  let meanwhile: (() => Promise<unknown>) | null = null;
  t.mock.method(workflows, 'summaries', async (...args: Parameters<typeof summaries>) => {
    const listed = await summaries.apply(workflows, args), work = meanwhile;
    meanwhile = null;
    await work?.();
    return listed;
  });
  for (const make of [flow, skill]) {
    const id = `moving-${make === flow ? 'flow' : 'skill'}`;
    meanwhile = () => publish(make(id, '1.0.1'));
    const answer = await list(client, { pack_id: id });
    assert.equal(meanwhile, null);
    assert.deepEqual([answer.error, answer.ids], [null, [id]], `${id}: the account can use it before and after`);
  }
});

test('nothing is listed or handed out any more once the right to it is gone', { timeout: 300_000 }, async (t) => {
  const { registry } = hub.hub, admin = hub.admin.principal;
  for (const id of ['gone-flow', 'gone-team-flow', 'gone-left-flow', 'gone-retired-flow']) await publish(withFiles(flow(id), { 'tools/run.ts': TOOL }));
  for (const id of ['gone-uninstalled', 'gone-retired', 'gone-never']) await publish(skill(id), id !== 'gone-never');
  const { user, client } = await person(t, '合成失去甲', ['gone-flow', 'gone-retired-flow']);
  const team = await teamOf('合成会删的组', user.principal, 'gone-team-flow'), left = await teamOf('合成会退出的组', user.principal, 'gone-left-flow');
  const { user: owner } = await person(t, '合成失去乙');
  await publishOwn(owner, skill('gone-granted')); await registry.personal!.grant(owner.principal, 'gone-granted', { audience: 'member', member: user.user.id });
  await publishOwn(owner, skill('gone-owner')); await registry.personal!.grant(owner.principal, 'gone-owner', { audience: 'member', member: user.user.id });
  await assertRefused(client, 'gone-never', 'uninstalled');

  const losses: Array<[string, () => Promise<unknown>, Exclude<WorkflowAbsence, 'disabled'>]> = [
    ['gone-flow', () => registry.unassign(admin, user.user.id, 'gone-flow'), 'unassigned'],
    ['gone-team-flow', () => hub.records.teams.delete(admin, team), 'unassigned'],
    ['gone-left-flow', () => hub.records.teams.remove(admin, left, user.user.id), 'unassigned'],
    ['gone-retired-flow', () => retire('gone-retired-flow@1.0.0'), 'withdrawn'],
    ['gone-uninstalled', () => registry.uninstall(admin, 'gone-uninstalled'), 'uninstalled'],
    ['gone-retired', () => retire('gone-retired@1.0.0'), 'withdrawn'],
    ['gone-granted', () => registry.personal!.grant(owner.principal, 'gone-granted', { audience: 'member', member: user.user.id, revoke: true }), 'unknown'],
    ['gone-owner', () => hub.records.principals.setDisabled(admin, owner.user.id, true), 'unknown'],
  ];
  for (const [id, lose, why] of losses) {
    const team = !id.startsWith('gone-granted') && !id.startsWith('gone-owner');
    assert.deepEqual((await list(client, { pack_id: id })).ids, [id], `${id} before`);
    assert.ok((await list(client)).ids.includes(id), `${id} before, in the whole list`);
    // The second download is served from the directory that the first one opened: whether it may be is asked again.
    if (team) for (let i = 0; i < 2; i++) assert.equal((await download(user, `${id}@1.0.0`, '/tools/run.ts')).status, 200, `${id} before`);
    const counted = (await list(client)).capabilities.unassigned_workflows_count;
    await lose();
    await assertRefused(client, id, why);
    const whole = await list(client);
    assert.ok(!whole.ids.includes(id), `${id} is on no list`);
    assert.ok(![...whole.capabilities.workflows, ...whole.capabilities.skills].some((item) => item.ref.startsWith(`${id}@`)), `${id} is nothing the account can use`);
    assert.equal(whole.capabilities.unassigned_workflows_count - counted, why === 'unassigned' ? 1 : 0, `${id}: only a workflow that is in use and not given is counted`);
    if (team) {
      assert.equal((await download(user, `${id}@1.0.0`, '/tools/run.ts')).status, why === 'unassigned' ? 403 : 404, id);
      assert.equal((await client.call('get_nodes', { pack: id })).isError, true, id);
    }
  }
});

test('a skill whose files were changed or lost on disk stays on the list, is put right where it is used, and is not handed out when its originals are lost as well', { timeout: 300_000 }, async (t) => {
  const { registry } = hub.hub;
  const harmed = await publish(skill('files-harmed')), whole = await publish(skill('files-whole'));
  const { user, client } = await person(t, '合成文件甲');
  const text = '# 合成 skill\n\nfiles-harmed 1.0.0\n', tool = `${TOOL}// files-harmed 1.0.0\n`, directory = join(registry.extractDir, harmed.digest);
  const listed = await list(client);
  assert.ok(listed.ids.includes('files-harmed'));
  const unchanged = async (): Promise<void> => {
    const { result, files } = await reads(t, () => list(client));
    assert.deepEqual([result.packs, result.capabilities], [listed.packs, listed.capabilities]);
    assert.equal(ofVersion(files, harmed).length, 0);
  };

  assert.equal((await download(user, 'files-harmed@1.0.0', '/tools/run.ts')).text, tool, 'opened once');
  await corruptByte(directory, 'tools/run.ts');
  await unchanged();
  assert.deepEqual(await download(user, 'files-harmed@1.0.0', '/tools/run.ts'), { status: 200, text: tool }, 'the directory of the download before is opened anew');
  await corruptByte(directory, 'SKILL.md');
  assert.equal((await client.call('get_nodes', { pack: 'files-harmed' })).out.content?.text, text);
  await removeTree(directory);
  await unchanged();
  assert.deepEqual(await download(user, 'files-harmed@1.0.0', '/tools/run.ts'), { status: 200, text: tool }, 'made again from the stored originals');

  // The stored original of one file is lost too: the skill cannot be put right, and only this one is refused.
  const original = harmed.manifest.files.find((file) => file.path === 'tools/run.ts')!.sha256;
  await removeTree(directory);
  await rm(join(hub.records.dataDir, 'objects', original.slice(0, 2), original), { force: true });
  await unchanged();
  assert.equal((await download(user, 'files-harmed@1.0.0', '/tools/run.ts')).status, 500);
  await assert.rejects(client.call('get_nodes', { pack: 'files-harmed' }), 'nothing of it is read out of a directory that was not checked');
  assert.deepEqual(await download(user, 'files-whole@1.0.0', '/tools/run.ts'), { status: 200, text: `${TOOL}// files-whole 1.0.0\n` });
  assert.equal((await client.call('get_nodes', { pack: 'files-whole' })).out.content?.text, '# 合成 skill\n\nfiles-whole 1.0.0\n');
  assert.equal(whole.withdrawn, false);
  await registry.uninstall(hub.admin.principal, 'files-harmed');
});
