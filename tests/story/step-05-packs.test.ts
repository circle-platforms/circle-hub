// Story step 05: an administrator loads the compile pack into the Hub (the page of the console or `circle-hub pack publish`).
// Written from the owner's target page, not from the code: what a person sees and can do, through the public doors only
// (the command line, the console page, and the MCP tools a member's Circle calls).
//
// The target, in short: loading a pack is one overwrite. The Hub keeps no old version and has no rollback button; going
// back is loading the old version once more, and that is checked like any new version: first, is anyone compiling with
// this pack? If so the load is refused and says who; if not the new version replaces the old one and the members' Circles
// see, on their next list_task_packs, that the pack changed. A failed check lists every problem and publishes nothing. A
// version that is already there is not overwritten. The administrator who loads a pack and every other administrator may
// use it without being assigned; a plain member needs an assignment. Any administrator may load a new version of a pack
// another one loaded, and the pack is theirs from then on.
//
// A case that passes today is a floor the implementation must not fall below. A case that fails today states the target.
// S05-4 has two parts: one pack that needs packs the Hub lacks is refused with their names (the single pack door, which works
// today), and one file that holds the compile pack together with the packs it needs, loaded at once. What such a file is and how
// it is handed over (a folder of pack folders, to the command or, zipped, to the console page) is known to
// support/s05-14/bundle.ts alone.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-05-packs.test.ts
// The Hub, the command line and the console pages of these cases come from support/s05-14/world.ts; packs from packs.ts there.
import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { signPack } from '../../hub/runs/packs/testing/builder.ts';
import type { TestUser } from '../../hub/server/testing-real.ts';
import { finishRun, linesOf, listed, ownerOf, startFlowRun, writeFlow, type WrittenFlow } from './support/s05-14/packs.ts';
import { loadBundle, writeBundle, type Bundle, type BundleRole } from './support/s05-14/bundle.ts';
import { loadThroughConsole, openWorld, uploadPackToConsole, visibleText, type Cli, type World } from './support/s05-14/world.ts';

let world: World;
/** Administrator A loads packs. */
let adminA: TestUser;
/** Administrator B, another administrator. */
let adminB: TestUser;
/** A member who compiles: starts runs of the packs and may leave them unfinished. */
let compiler: TestUser;
/** A plain member who uses packs once they are assigned. */
let member: TestUser;

before(async () => {
  world = await openWorld();
  adminA = await world.person('synthetic-admin-a', 'admin');
  adminB = await world.person('synthetic-admin-b', 'admin');
  compiler = await world.person('synthetic-member-compiler');
  member = await world.person('synthetic-member-a');
}, { timeout: 180_000 });

after(async () => {
  await world?.close();
});

// ---------------------------------------------------------------- what the cases share

/**
 * How the Hub says a version is there already. The words of a fresh load ("已发布 …（工作流，摘要 …）：样例 4/4 通过") do not
 * contain any of these, so the answer to a second load cannot pass by repeating the first.
 */
const ALREADY_THERE = /已经|已有|已存在|已载入|相同|同样|无需/;

/** Loads a pack as a setup step: the command must succeed, or the case is not about what it claims to be. */
async function load(as: TestUser, flow: WrittenFlow): Promise<Cli> {
  const done = await world.cli(as, ['pack', 'publish', flow.dir]);
  assert.equal(done.code, 0, `setup: loading ${flow.id}@${flow.version} failed:\n${done.text}`);
  return done;
}

/** Gives a member the workflow, as an administrator does with `circle-hub pack assign`. */
async function assign(to: TestUser, id: string): Promise<void> {
  const done = await world.cli(adminA, ['pack', 'assign', to.user.name, id]);
  assert.equal(done.code, 0, `setup: assigning ${id}:\n${done.text}`);
}

/** Someone starts compiling with the pack: a run of it that has not ended. */
async function startCompiling(id: string, who: TestUser = compiler) {
  await assign(who, id);
  const client = await world.mcp(who);
  const started = await startFlowRun(client, id);
  assert.equal(started.isError, false, `setup: starting a run of ${id}:\n${started.text}`);
  return { client, run: started.out.run! };
}

/** The versions of the pack a member's Circle is offered, as list_task_packs shows them. */
const offered = async (as: TestUser, id: string): Promise<string[]> => (await listed(await world.mcp(as), id)).rows.map((row) => row.pack);

/** The lines of `circle-hub pack list` for the pack, as an administrator reads them. */
async function inHub(id: string): Promise<string[]> {
  const listing = await world.cli(adminA, ['pack', 'list']);
  assert.equal(listing.code, 0, listing.text);
  return linesOf(listing.out, id);
}

/**
 * A member who has the publish right, and the one door such a member has to the team's packs: neither the command line nor the
 * console page takes a member, so the registry's own publish is the upload (what these cases ask about is what follows it).
 */
async function memberWithPublishRight(name: string) {
  const uploader = await world.person(name);
  await world.hub.records.authorizations.grantPublishRight(world.hub.admin.principal, uploader.user.id, '故事测试：有发布权的成员');
  const upload = async (flow: WrittenFlow) => {
    const outcome = await world.hub.hub.registry.publish(uploader.principal, flow.dir);
    assert.equal(outcome.ok, true, `the member loads ${flow.id}@${flow.version}: ${JSON.stringify(outcome)}`);
    return outcome;
  };
  return { uploader, upload };
}

/** `circle-hub pack list` as it is now: the whole listing, to compare a Hub with itself. */
async function listing(): Promise<string[]> {
  const done = await world.cli(adminA, ['pack', 'list']);
  assert.equal(done.code, 0, done.text);
  return done.out;
}

// ---------------------------------------------------------------- S05-1 going back to an old version

test('S05-1 要退回旧版本：再发布一次旧版本，旧版本重新成为当前在用的版本', { timeout: 120_000 }, async () => {
  const id = 'story-s05-1-back';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  await assign(member, id);
  await load(adminA, next);
  const circle = await world.mcp(member);
  assert.deepEqual((await listed(circle, id)).rows.map((row) => row.pack), [`${id}@1.0.1`], 'before going back the new version is in use');

  const back = await world.cli(adminA, ['pack', 'publish', old.dir]);
  assert.equal(back.code, 0, `loading the old version once more is a load like any other:\n${back.text}`);

  const rows = (await listed(circle, id)).rows;
  assert.deepEqual(rows.map((row) => row.pack), [`${id}@1.0.0`], 'the old version is the one in use again');
  assert.equal(rows[0]!.digest, old.digest, 'with its own content');
  const run = await startFlowRun(circle, id);
  assert.equal(run.out.run?.pack, `${id}@1.0.0`, 'a new run uses the version that was loaded last');
});

test('S05-1 要退回旧版本：Hub 没有回退命令，也没有回退按钮', { timeout: 120_000 }, async () => {
  const id = 'story-s05-1-nobutton';
  await load(adminA, await writeFlow(world.scratch, { id, version: '1.0.0' }));
  for (const word of ['rollback', 'revert', 'restore', 'undo', '回退', '回滚']) {
    const asked = await world.cli(adminA, ['pack', word, id]);
    assert.equal(asked.code, 2, `${word} is no pack command (a usage error), so there is nothing that goes back`);
    const subcommands = asked.err.find((line) => line.includes('publish') && line.includes('pack')) ?? '';
    assert.doesNotMatch(subcommands, /rollback|revert|restore|undo|回退|回滚/i, 'and the list of what pack can do names none');
  }
  const web = await world.console(adminA);
  for (const path of ['/console/operations/pack', '/console/workflows', `/console/workflows/${id}`]) {
    const page = await web.get(path);
    assert.ok(page.status < 500, `${path} answers`);
    assert.doesNotMatch(visibleText(page.body), /回退|回滚|rollback/i, `${path} has no button to go back`);
  }
});

test('S05-1 要退回旧版本：再发布旧版本和发布新版本一样，先检查有没有人在编译', { timeout: 120_000 }, async () => {
  const id = 'story-s05-1-compiling';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  await load(adminA, next);
  await startCompiling(id);

  const back = await world.cli(adminA, ['pack', 'publish', old.dir]);
  assert.notEqual(back.code, 0, `someone is compiling, so the old version is not loaded over the new one:\n${back.text}`);
  assert.ok(back.text.includes(compiler.user.name), `the refusal says who is compiling:\n${back.text}`);
  assert.deepEqual(await offered(compiler, id), [`${id}@1.0.1`], 'the version in use did not change');
});

test('S05-1 要退回旧版本：成员甲（有发布权）自己再发布一次旧版本，旧版本重新成为当前在用的版本', { timeout: 120_000 }, async () => {
  const id = 'story-s05-1-member';
  const { upload } = await memberWithPublishRight('synthetic-member-owner');
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await upload(old);
  await upload(next);
  await assign(member, id);
  const circle = await world.mcp(member);
  assert.deepEqual((await listed(circle, id)).rows.map((row) => row.pack), [`${id}@1.0.1`], 'before going back the new version is in use');

  await upload(old);
  assert.deepEqual((await listed(circle, id)).rows.map((row) => row.pack), [`${id}@1.0.0`], 'the member loaded the old version once more, and it is the one in use again');
});

// ---------------------------------------------------------------- S05-2 the check fails

test('S05-2 包不完整（清单列的两个文件不在）：命令逐条写明缺哪个文件，不发布', { timeout: 120_000 }, async () => {
  const id = 'story-s05-2-incomplete';
  const flow = await writeFlow(world.scratch, { id, version: '1.0.0' });
  await rm(join(flow.dir, 'functions/util.ts'));
  await rm(join(flow.dir, 'tables/codes.json'));

  const refused = await world.cli(adminA, ['pack', 'publish', flow.dir]);
  assert.notEqual(refused.code, 0, refused.text);
  const lines = refused.text.split('\n');
  const first = lines.findIndex((line) => line.includes('functions/util.ts'));
  const second = lines.findIndex((line) => line.includes('tables/codes.json'));
  assert.ok(first >= 0, `the output names functions/util.ts:\n${refused.text}`);
  assert.ok(second >= 0, `the output names tables/codes.json:\n${refused.text}`);
  assert.notEqual(first, second, `each missing file has a line of its own:\n${refused.text}`);
  assert.deepEqual(await inHub(id), [], 'nothing of it is in the Hub');
});

test('S05-2 包不完整（清单列的文件缺一个）：页面写明缺哪个文件，不给发布按钮，不发布', { timeout: 120_000 }, async () => {
  const id = 'story-s05-2-page-missing';
  const flow = await writeFlow(world.scratch, { id, version: '1.0.0' });
  await rm(join(flow.dir, 'functions/util.ts'));
  const web = await world.console(adminA);

  const page = await uploadPackToConsole(web, flow.dir);
  const text = visibleText(page.body);
  assert.ok(text.includes('functions/util.ts'), `the page names the missing file:\n${text.slice(0, 1500)}`);
  assert.doesNotMatch(page.body, /pack-publish/, 'a pack that failed the check cannot be published from the page');
  assert.deepEqual(await inHub(id), [], 'nothing of it is in the Hub');
});

test('S05-2 包里两个文件被改过：页面逐条写明每一个，不发布', { timeout: 120_000 }, async () => {
  const id = 'story-s05-2-page-changed';
  const flow = await writeFlow(world.scratch, { id, version: '1.0.0' });
  await writeFile(join(flow.dir, 'SKILL.md'), '改过的规程\n');
  await writeFile(join(flow.dir, 'functions/util.ts'), 'export function itemsOf(_input: unknown): unknown[] {\n  return [1];\n}\n');
  const web = await world.console(adminA);

  const page = await uploadPackToConsole(web, flow.dir);
  const text = visibleText(page.body);
  assert.ok(text.includes('SKILL.md'), `the page names SKILL.md:\n${text.slice(0, 1500)}`);
  assert.ok(text.includes('functions/util.ts'), `and functions/util.ts, so that neither problem hides the other:\n${text.slice(0, 1500)}`);
  assert.doesNotMatch(page.body, /pack-publish/);
  assert.deepEqual(await inHub(id), []);
});

test('S05-2 包和这台 Hub 的版本不配（包格式的版本不认）：写明哪个文件、这台 Hub 认哪个版本，不发布', { timeout: 120_000 }, async () => {
  const wrongPack = await writeFlow(world.scratch, { id: 'story-s05-2-pack-format', version: '1.0.0' });
  const manifest = JSON.parse(await readFile(join(wrongPack.dir, 'pack.json'), 'utf8'));
  manifest.schema = 'pack@2';
  await writeFile(join(wrongPack.dir, 'pack.json'), JSON.stringify(manifest, null, 2));

  const wrongWorkflow = await writeFlow(world.scratch, { id: 'story-s05-2-workflow-format', version: '1.0.0' });
  const workflow = JSON.parse(await readFile(join(wrongWorkflow.dir, 'workflow.json'), 'utf8'));
  workflow.schema = 'workflow@2';
  await writeFile(join(wrongWorkflow.dir, 'workflow.json'), JSON.stringify(workflow, null, 2));
  // The manifest lists the changed file's size and digest: sign it again so that the only problem left is the format.
  await signPack(wrongWorkflow.dir);

  for (const [flow, file, accepted] of [[wrongPack, 'pack.json', 'pack@1'], [wrongWorkflow, 'workflow.json', 'workflow@1']] as const) {
    const refused = await world.cli(adminA, ['pack', 'publish', flow.dir]);
    assert.notEqual(refused.code, 0, `${file} with a format this Hub does not read:\n${refused.text}`);
    assert.ok(refused.text.includes(file), `the problem names ${file}:\n${refused.text}`);
    assert.ok(refused.text.includes(accepted), `and the format this Hub reads, ${accepted}:\n${refused.text}`);
    assert.deepEqual(await inHub(flow.id), [], 'nothing of it is in the Hub');
  }
});

// ---------------------------------------------------------------- S05-3 the version is already there

test('S05-3 这个版本已经载入过：同一个版本原样再发布一次，说明已经有了，Hub 里的版本和内容不变', { timeout: 120_000 }, async () => {
  const id = 'story-s05-3-again';
  const flow = await writeFlow(world.scratch, { id, version: '1.0.0' });
  await load(adminA, flow);
  await assign(member, id);
  const circle = await world.mcp(member);
  const before = (await listed(circle, id)).rows;
  const linesBefore = await inHub(id);

  const again = await world.cli(adminA, ['pack', 'publish', flow.dir]);
  assert.match(again.text, ALREADY_THERE, `it says the version is already there, not that it was just loaded:\n${again.text}`);

  const after = (await listed(circle, id)).rows;
  assert.deepEqual(after.map((row) => [row.pack, row.digest]), before.map((row) => [row.pack, row.digest]), 'the same version with the same content');
  assert.equal((await inHub(id)).length, linesBefore.length, 'and no second row for it');
});

test('S05-3 这个版本已经载入过：同一个版本原样再上传，页面说明已经有了，不给发布按钮', { timeout: 120_000 }, async () => {
  const id = 'story-s05-3-page';
  const flow = await writeFlow(world.scratch, { id, version: '1.0.0' });
  await load(adminA, flow);
  const web = await world.console(adminA);

  const page = await uploadPackToConsole(web, flow.dir);
  const text = visibleText(page.body);
  assert.ok(text.includes(`${id}@1.0.0`), `the page names the version:\n${text.slice(0, 1500)}`);
  assert.match(text, ALREADY_THERE, 'and says it is already there, not that it was just loaded');
  assert.doesNotMatch(page.body, /pack-publish/, 'there is nothing to publish');
});

test('S05-3 这个版本已经载入过：同一个版本号、内容不同，不覆盖，Hub 里仍是第一次载入的内容', { timeout: 120_000 }, async () => {
  const id = 'story-s05-3-other-content';
  const first = await writeFlow(world.scratch, { id, version: '1.0.0' });
  await load(adminA, first);
  await assign(member, id);
  const circle = await world.mcp(member);

  const changed = await writeFlow(world.scratch, { id, version: '1.0.0', note: '同一个版本号下改过的规程' });
  assert.notEqual(changed.digest, first.digest, 'setup: the content differs');
  const answered = await world.cli(adminA, ['pack', 'publish', changed.dir]);
  assert.ok(answered.text.includes(`${id}@1.0.0`), `the answer names the version that is already there:\n${answered.text}`);

  const rows = (await listed(circle, id)).rows;
  assert.deepEqual(rows.map((row) => [row.pack, row.digest]), [[`${id}@1.0.0`, first.digest]], 'the first content is still the one in the Hub');
});

// ---------------------------------------------------------------- S05-4 a pack that needs other packs

/** A compile pack that embeds skill packs the Hub does not have, as case-compile embeds its skills. */
async function packNeedingSkills(id: string, skills: Array<[string, string]>): Promise<WrittenFlow> {
  const flow = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const manifest = JSON.parse(await readFile(join(flow.dir, 'pack.json'), 'utf8'));
  manifest.embeds = skills.map(([pack, version], index) => ({ pack, version, module: `module-${index}` }));
  await writeFile(join(flow.dir, 'pack.json'), JSON.stringify(manifest, null, 2));
  return flow;
}

test('S05-4 编译包还需要别的包：这台 Hub 没有的技能包，命令点名缺了哪几个，不发布', { timeout: 120_000 }, async () => {
  const id = 'story-s05-4-needs';
  const flow = await packNeedingSkills(id, [['story-skill-alpha', '1.0.0'], ['story-skill-beta', '2.3.0']]);

  const refused = await world.cli(adminA, ['pack', 'publish', flow.dir]);
  assert.notEqual(refused.code, 0, refused.text);
  assert.ok(refused.text.includes('story-skill-alpha@1.0.0'), `names the first missing pack:\n${refused.text}`);
  assert.ok(refused.text.includes('story-skill-beta@2.3.0'), `and the second:\n${refused.text}`);
  assert.deepEqual(await inHub(id), [], 'the compile pack is not loaded without them');
});

test('S05-4 编译包还需要别的包：这台 Hub 没有的技能包，页面点名缺了哪几个，不给发布按钮', { timeout: 120_000 }, async () => {
  const flow = await packNeedingSkills('story-s05-4-needs-page', [['story-skill-alpha', '1.0.0'], ['story-skill-beta', '2.3.0']]);
  const web = await world.console(adminA);

  const page = await uploadPackToConsole(web, flow.dir);
  const text = visibleText(page.body);
  assert.ok(text.includes('story-skill-alpha@1.0.0') && text.includes('story-skill-beta@2.3.0'), `the page names both:\n${text.slice(0, 1500)}`);
  assert.doesNotMatch(page.body, /pack-publish/);
});

// One file that holds the compile pack and the packs it needs (a skill pack it embeds, a test environment pack whose runs it
// takes in), handed over at once, on the command line and on the console page.

const DOORS = [['command', '命令行'], ['console', '控制台']] as const;
/** Short door names for pack ids (a pack id has at most 41 characters). */
const DOOR_TAG = { command: 'cmd', console: 'web' } as const;
const ROLE_NAME: Record<BundleRole, string> = { compile: '编译包', bed: '测试环境包', skill: '技能包' };
const refOf = (bundle: Bundle, role: BundleRole): string => `${bundle.ids[role]}@${bundle.version}`;

/** Every pack of the file is in the Hub, and the workflows among them start for a member who has them assigned. */
async function assertLoadedAndUsable(bundle: Bundle): Promise<void> {
  const rows = await listing();
  for (const pack of bundle.packs) {
    assert.ok(rows.some((row) => row.startsWith(`${pack.id}@${pack.version}\t`)), `${pack.id}@${pack.version} is in the Hub (the listing has ${rows.length} rows, none of them it)`);
  }
  for (const role of ['compile', 'bed'] as const) {
    await assign(member, bundle.ids[role]);
    const run = await startFlowRun(await world.mcp(member), bundle.ids[role]);
    assert.equal(run.isError, false, `the ${ROLE_NAME[role]} starts a run:\n${run.text}`);
    assert.equal(run.out.run?.pack, refOf(bundle, role));
  }
}

for (const [via, door] of DOORS) {
  test(`S05-4 编译包还需要别的包：编译包、技能包、测试环境包在一个文件里带齐，${door}一次载入，三个包都已发布、都用得上`, { timeout: 120_000 }, async () => {
    const bundle = await writeBundle(world.scratch, `all-${DOOR_TAG[via]}`);
    const loaded = await loadBundle(world, adminA, bundle, via);
    if (loaded.code !== null) assert.equal(loaded.code, 0, loaded.text);
    await assertLoadedAndUsable(bundle);
  });
}

for (const [via, door] of DOORS) {
  for (const role of ['skill', 'bed'] as const) {
    test(`S05-4 编译包还需要别的包：文件里缺了编译包需要的${ROLE_NAME[role]}，Hub 里也没有，${door}被拒绝并点名缺的包，一个也没有载入`, { timeout: 120_000 }, async () => {
      const before = await listing();
      const bundle = await writeBundle(world.scratch, `missing-${role}-${DOOR_TAG[via]}`, { leaveOut: [role] });
      const loaded = await loadBundle(world, adminA, bundle, via);
      if (loaded.code !== null) assert.notEqual(loaded.code, 0, loaded.text);
      assert.ok(loaded.text.includes(bundle.ids[role]), `it names the pack that is missing, ${bundle.ids[role]}:\n${loaded.text.slice(0, 1500)}`);
      assert.deepEqual(await listing(), before, 'and nothing of the file is in the Hub');
    });
  }
}

/** A file that a pack lists in its manifest and its folder lacks, per pack: a name that tells the pack folder it is in. */
const LACKING: Record<'compile' | 'skill', string> = { compile: 'functions/util.ts', skill: 'functions/modules/helper/index.ts' };

for (const [via, door] of DOORS) {
  for (const role of ['compile', 'skill'] as const) {
    test(`S05-4 编译包还需要别的包：文件里的${ROLE_NAME[role]}本身不完整（清单列的文件缺一个），${door}被拒绝并点名是哪个包、缺哪个文件，一个也没有载入`, { timeout: 120_000 }, async () => {
      const before = await listing();
      const bundle = await writeBundle(world.scratch, `incomplete-${role}-${DOOR_TAG[via]}`, { incomplete: { role, file: LACKING[role] } });
      const loaded = await loadBundle(world, adminA, bundle, via);
      if (loaded.code !== null) assert.notEqual(loaded.code, 0, loaded.text);
      assert.ok(loaded.text.includes(bundle.ids[role]), `it names the pack that is incomplete, ${bundle.ids[role]}:\n${loaded.text.slice(0, 1500)}`);
      assert.ok(loaded.text.includes(LACKING[role]), `and the file it lacks, ${LACKING[role]}:\n${loaded.text.slice(0, 1500)}`);
      assert.deepEqual(await listing(), before, 'and nothing of the file is in the Hub: not even the packs that were complete');
    });
  }
}

for (const [via, door] of DOORS) {
  test(`S05-4 编译包还需要别的包：文件里的技能包 Hub 里已经有同一个版本、内容相同，${door}不算错，其余的照常载入，输出里说明哪个已经有了`, { timeout: 120_000 }, async () => {
    const bundle = await writeBundle(world.scratch, `known-${DOOR_TAG[via]}`);
    const skill = bundle.packs.find((pack) => pack.role === 'skill')!;
    const first = await world.cli(adminA, ['pack', 'publish', skill.dir]);
    assert.equal(first.code, 0, `setup: the skill pack is in the Hub already:\n${first.text}`);

    const loaded = await loadBundle(world, adminA, bundle, via);
    if (loaded.code !== null) assert.equal(loaded.code, 0, `a pack that is there already is no error:\n${loaded.text}`);
    await assertLoadedAndUsable(bundle);
    const rows = await listing();
    assert.equal(rows.filter((row) => row.startsWith(`${refOf(bundle, 'skill')}\t`)).length, 1, 'the pack that was there is not loaded a second time');
    const said = loaded.lines.filter((line) => line.includes(refOf(bundle, 'skill')));
    assert.ok(said.some((line) => ALREADY_THERE.test(line)), `the output says that ${refOf(bundle, 'skill')} is there already:\n${loaded.text.slice(0, 1800)}`);
  });
}

for (const [via, door] of DOORS) {
  test(`S05-4 编译包还需要别的包：文件里没带编译包需要的技能包，但 Hub 里已经有同一个版本，${door}照常载入其余的包`, { timeout: 120_000 }, async () => {
    const tag = `have-${DOOR_TAG[via]}`;
    const complete = await writeBundle(world.scratch, tag, { folder: `${tag}-complete` });
    const skill = complete.packs.find((pack) => pack.role === 'skill')!;
    const first = await world.cli(adminA, ['pack', 'publish', skill.dir]);
    assert.equal(first.code, 0, `setup: the skill pack is in the Hub:\n${first.text}`);
    const without = await writeBundle(world.scratch, tag, { folder: `${tag}-without-skill`, leaveOut: ['skill'] });

    const loaded = await loadBundle(world, adminA, without, via);
    if (loaded.code !== null) assert.equal(loaded.code, 0, `the Hub has what the file lacks:\n${loaded.text}`);
    await assertLoadedAndUsable(complete);
  });
}

// ---------------------------------------------------------------- S05-5 a new version is loaded

test('S05-5 载入的是新版本：有人正在用这个包编译，发布新版本被拒绝，输出里说明是谁在编译', { timeout: 120_000 }, async () => {
  const id = 'story-s05-5-compiling';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  await startCompiling(id);

  const refused = await world.cli(adminA, ['pack', 'publish', next.dir]);
  assert.notEqual(refused.code, 0, `the pack is in use by a compile, so it is not updated:\n${refused.text}`);
  assert.ok(refused.text.includes(compiler.user.name), `the refusal says who is compiling:\n${refused.text}`);
  assert.deepEqual((await inHub(id)).map((line) => line.split('\t')[0]), [`${id}@1.0.0`], 'the Hub still has the old version only');
  assert.deepEqual(await offered(compiler, id), [`${id}@1.0.0`], 'and that is the one members are offered');
});

test('S05-5 载入的是新版本：有人正在用这个包编译，在页面上载入新版本，页面写明是谁在编译，Hub 里仍是旧版本', { timeout: 120_000 }, async () => {
  const id = 'story-s05-5-compiling-page';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  await startCompiling(id);
  const web = await world.console(adminA);

  const { checked, published } = await loadThroughConsole(web, next.dir);
  const text = visibleText((published ?? checked).body);
  assert.ok(text.includes(compiler.user.name), `the page says who is compiling:\n${text.slice(0, 1500)}`);
  assert.deepEqual(await offered(compiler, id), [`${id}@1.0.0`], 'and the Hub still has the old version');
});

test('S05-5 载入的是新版本：编译结束以后，新版本可以发布', { timeout: 120_000 }, async () => {
  const id = 'story-s05-5-ended';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  const { client, run } = await startCompiling(id);
  const ended = await finishRun(client, run);
  assert.equal(ended.out.acceptance, 'accepted', `setup: the compile ends:\n${ended.text}`);

  const loaded = await world.cli(adminA, ['pack', 'publish', next.dir]);
  assert.equal(loaded.code, 0, `nobody is compiling any more:\n${loaded.text}`);
  assert.deepEqual(await offered(compiler, id), [`${id}@1.0.1`]);
});

test('S05-5 载入的是新版本：没有人在编译，新版本发布成功，之后只能用到新版本，旧版本不能再被选中', { timeout: 120_000 }, async () => {
  const id = 'story-s05-5-replace';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  await assign(member, id);
  const circle = await world.mcp(member);

  const loaded = await world.cli(adminA, ['pack', 'publish', next.dir]);
  assert.equal(loaded.code, 0, loaded.text);

  const rows = (await listed(circle, id)).rows;
  assert.deepEqual(rows.map((row) => row.pack), [`${id}@1.0.1`], 'list_task_packs offers the new version only');
  const fresh = await startFlowRun(circle, id);
  assert.equal(fresh.out.run?.pack, `${id}@1.0.1`, 'a run without a version starts on the new one');
  const asked = await startFlowRun(circle, `${id}@1.0.0`);
  assert.notEqual(asked.out.run?.pack, `${id}@1.0.0`, `the old version cannot be chosen any more:\n${asked.text}`);
});

test('S05-5 载入的是新版本：没有人在编译，覆盖以后旧版本不保留，包列表里只有现行的一个版本', { timeout: 120_000 }, async () => {
  const id = 'story-s05-5-no-copy';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  await load(adminA, next);

  const lines = await inHub(id);
  assert.deepEqual(lines.map((line) => line.split('\t')[0]), [`${id}@1.0.1`], `the list shows the version in use and no old one:\n${lines.join('\n')}`);
});

test('S05-5 载入的是新版本：发布成功以后，已经连着的成员下一次调用 list_task_packs 时看到这个包换了版本', { timeout: 120_000 }, async () => {
  const id = 'story-s05-5-notice';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  await assign(member, id);
  const circle = await world.mcp(member);
  const first = (await listed(circle, id)).rows;
  assert.deepEqual(first.map((row) => row.pack), [`${id}@1.0.0`]);

  await load(adminA, next);
  const second = (await listed(circle, id)).rows;
  assert.deepEqual(second.map((row) => row.pack), [`${id}@1.0.1`], 'the same connection, its next list_task_packs: the pack has another version');
  assert.notEqual(second[0]!.digest, first[0]!.digest, 'with other content');
});

// ---------------------------------------------------------------- S05-6 who can use a loaded pack

test('S05-6 载入以后谁能用：载入它的管理员不用分配，list_task_packs 看得到，start_run 开得了运行', { timeout: 120_000 }, async () => {
  const id = 'story-s05-6-loader';
  await load(adminA, await writeFlow(world.scratch, { id, version: '1.0.0' }));
  const circle = await world.mcp(adminA);

  assert.deepEqual((await listed(circle, id)).rows.map((row) => row.pack), [`${id}@1.0.0`], 'the administrator who loaded it sees it without being assigned');
  const run = await startFlowRun(circle, id);
  assert.equal(run.isError, false, `and can start a run:\n${run.text}`);
  assert.equal(run.out.run?.pack, `${id}@1.0.0`);
});

test('S05-6 载入以后谁能用：其他管理员也不用分配，看得到，开得了运行', { timeout: 120_000 }, async () => {
  const id = 'story-s05-6-other-admin';
  await load(adminA, await writeFlow(world.scratch, { id, version: '1.0.0' }));
  const circle = await world.mcp(adminB);

  assert.deepEqual((await listed(circle, id)).rows.map((row) => row.pack), [`${id}@1.0.0`], 'another administrator sees it without being assigned');
  const run = await startFlowRun(circle, id);
  assert.equal(run.isError, false, `and can start a run:\n${run.text}`);
  assert.equal(run.out.run?.pack, `${id}@1.0.0`);
});

test('S05-6 载入以后谁能用：普通成员看不到也开不了，管理员分配给他以后才行', { timeout: 120_000 }, async () => {
  const id = 'story-s05-6-member';
  await load(adminA, await writeFlow(world.scratch, { id, version: '1.0.0' }));
  const circle = await world.mcp(member);

  assert.deepEqual((await listed(circle, id)).rows, [], 'a plain member does not see it');
  const refused = await startFlowRun(circle, id);
  assert.equal(refused.isError, true, 'and cannot start a run');
  assert.equal(refused.out.run, undefined);

  await assign(member, id);
  assert.deepEqual((await listed(circle, id)).rows.map((row) => row.pack), [`${id}@1.0.0`], 'assigned, the member sees it');
  const allowed = await startFlowRun(circle, id);
  assert.equal(allowed.isError, false, `and can start a run:\n${allowed.text}`);
});

// ---------------------------------------------------------------- S05-7 another administrator updates a pack

test('S05-7 别的管理员要更新别人上传的包：管理员乙发布管理员甲载入的包的新版本，成功，不用等甲', { timeout: 120_000 }, async () => {
  const id = 'story-s05-7-update';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  await assign(member, id);

  const updated = await world.cli(adminB, ['pack', 'publish', next.dir]);
  assert.equal(updated.code, 0, `any administrator may load a new version:\n${updated.text}`);
  assert.deepEqual(await offered(member, id), [`${id}@1.0.1`], 'and it is the version in use');
});

test('S05-7 别的管理员要更新别人上传的包：更新以后这个包的所有者是乙，不再归甲', { timeout: 120_000 }, async () => {
  const id = 'story-s05-7-owner';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  assert.deepEqual((await inHub(id)).map(ownerOf), [adminA.user.name], 'setup: the first administrator owns it');

  await world.cli(adminB, ['pack', 'publish', next.dir]);
  const owners = (await inHub(id)).map(ownerOf);
  assert.ok(owners.length > 0, 'the pack is in the list');
  assert.deepEqual([...new Set(owners)], [adminB.user.name], `the pack belongs to the administrator who updated it, no longer to the first one:\n${owners.join(', ')}`);
});

test('S05-7 别的管理员要更新别人上传的包：乙更新同样先检查有没有人在编译', { timeout: 120_000 }, async () => {
  const id = 'story-s05-7-compiling';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  await startCompiling(id);

  const refused = await world.cli(adminB, ['pack', 'publish', next.dir]);
  assert.notEqual(refused.code, 0, refused.text);
  assert.ok(refused.text.includes(compiler.user.name), `it says who is compiling, not only that the pack is someone else's:\n${refused.text}`);
  assert.deepEqual([...new Set((await inHub(id)).map(ownerOf))], [adminA.user.name], 'the pack stays with the first administrator');
});

test('S05-7 别的管理员要更新别人上传的包：成员甲（有发布权）上传的包，管理员乙可以更新，更新后归乙', { timeout: 120_000 }, async () => {
  const id = 'story-s05-7-member-owner';
  const { uploader, upload } = await memberWithPublishRight('synthetic-member-uploader');
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await upload(old);
  assert.deepEqual([...new Set((await inHub(id)).map(ownerOf))], [uploader.user.name], 'setup: the member owns it');

  const updated = await world.cli(adminB, ['pack', 'publish', next.dir]);
  assert.equal(updated.code, 0, `an administrator updates a member's pack without waiting for the member:\n${updated.text}`);
  assert.deepEqual([...new Set((await inHub(id)).map(ownerOf))], [adminB.user.name], 'and it is the administrator\'s from then on');
});
