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
// S05-4 is one file that holds the compile pack together with the packs it needs, loaded at once. What such a file is and how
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
import { loadThroughConsole, openWorld, uploadPackToConsole, visibleLines, visibleText, type Cli, type World } from './support/s05-14/world.ts';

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

/** `circle-hub pack list` as it is now: the whole listing, to compare a Hub with itself. */
async function listing(): Promise<string[]> {
  const done = await world.cli(adminA, ['pack', 'list']);
  assert.equal(done.code, 0, done.text);
  return done.out;
}

// ---------------------------------------------------------------- S05-1 going back to an old version

test('S05-1 S05-5 没有人在编译，新版本发布成功，之后只能用到新版本，旧版本不能再被选中；要退回旧版本，再发布一次旧版本，它重新成为当前在用的版本', { timeout: 120_000 }, async () => {
  const id = 'story-s05-1-back';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  await assign(member, id);
  const circle = await world.mcp(member);
  const loaded = await world.cli(adminA, ['pack', 'publish', next.dir]);
  assert.equal(loaded.code, 0, loaded.text);
  assert.deepEqual((await listed(circle, id)).rows.map((row) => row.pack), [`${id}@1.0.1`], 'list_task_packs offers the new version only');
  const fresh = await startFlowRun(circle, id);
  assert.equal(fresh.out.run?.pack, `${id}@1.0.1`, 'a run without a version starts on the new one');
  const asked = await startFlowRun(circle, `${id}@1.0.0`);
  assert.notEqual(asked.out.run?.pack, `${id}@1.0.0`, `the old version cannot be chosen any more:\n${asked.text}`);
  // The run on the new version ends: a pack somebody compiles with is not replaced.
  const ended = await finishRun(circle, fresh.out.run!);
  assert.equal(ended.out.acceptance, 'accepted', `setup: the compile ends:\n${ended.text}`);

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

// ---------------------------------------------------------------- S05-2 the check fails

test('S05-2 包不完整、文件被改过、格式版本不认：命令和页面都逐条写明是哪个文件、什么问题，不发布；换成完好的包，再发布就成功', { timeout: 120_000 }, async () => {
  const web = await world.console(adminA);
  /** What each problem has to say, on a line of its own: the file, and beside it what is wrong. */
  type Named = ReadonlyArray<readonly [file: string, what: string]>;
  const broken: Array<{ flow: WrittenFlow; names: Named }> = [];
  const pack = async (id: string, names: Named): Promise<WrittenFlow> => {
    const flow = await writeFlow(world.scratch, { id, version: '1.0.0' });
    broken.push({ flow, names });
    return flow;
  };

  // Two files of the list are not there
  const incomplete = await pack('story-s05-2-incomplete', [['functions/util.ts', 'manifest.missing_file'], ['tables/codes.json', 'manifest.missing_file']]);
  await rm(join(incomplete.dir, 'functions/util.ts'));
  await rm(join(incomplete.dir, 'tables/codes.json'));
  // Two files were changed after the pack was made
  const changed = await pack('story-s05-2-changed', [['SKILL.md', 'manifest.size_mismatch'], ['functions/util.ts', 'manifest.size_mismatch']]);
  await writeFile(join(changed.dir, 'SKILL.md'), '改过的规程\n');
  await writeFile(join(changed.dir, 'functions/util.ts'), 'export function itemsOf(_input: unknown): unknown[] {\n  return [1];\n}\n');
  // A format that this Hub does not read: of the pack, and of its workflow, whose list is made anew so that nothing else is wrong
  const packFormat = await pack('story-s05-2-pack-format', [['pack.json', 'pack@1']]);
  const manifest = JSON.parse(await readFile(join(packFormat.dir, 'pack.json'), 'utf8'));
  await writeFile(join(packFormat.dir, 'pack.json'), JSON.stringify({ ...manifest, schema: 'pack@2' }, null, 2));
  const workflowFormat = await pack('story-s05-2-workflow-format', [['workflow.json', 'workflow@1']]);
  const workflow = JSON.parse(await readFile(join(workflowFormat.dir, 'workflow.json'), 'utf8'));
  await writeFile(join(workflowFormat.dir, 'workflow.json'), JSON.stringify({ ...workflow, schema: 'workflow@2' }, null, 2));
  await signPack(workflowFormat.dir);

  const before = await listing();
  for (const { flow, names } of broken) {
    const refused = await world.cli(adminA, ['pack', 'publish', flow.dir]);
    assert.notEqual(refused.code, 0, `${flow.id} is not published:\n${refused.text}`);
    const page = await uploadPackToConsole(web, flow.dir);
    assert.doesNotMatch(page.body, /pack-publish/, `${flow.id}: a pack that failed the check cannot be published from the page`);
    for (const [door, lines] of [['the command', refused.text.split('\n')], ['the page', visibleLines(page.body)]] as const) {
      const at = names.map(([file, what]) => lines.findIndex((line) => line.includes(file) && line.includes(what)));
      assert.ok(at.every((line) => line >= 0), `${flow.id}: ${door} names each file and what is wrong with it:\n${lines.join('\n').slice(0, 1800)}`);
      assert.equal(new Set(at).size, names.length, `${flow.id}: ${door} has a line for each, so that no problem hides another`);
    }
  }
  assert.deepEqual(await listing(), before, 'nothing of them is in the Hub');

  // The refusal left nothing behind that is in the way of the pack as it should be
  const id = incomplete.id;
  const whole = await writeFlow(world.scratch, { id, version: '1.0.0' });
  await load(adminA, whole);
  await assign(member, id);
  const circle = await world.mcp(member);
  assert.deepEqual((await listed(circle, id)).rows.map((row) => [row.pack, row.digest]), [[`${id}@1.0.0`, whole.digest]]);
  assert.equal((await startFlowRun(circle, id)).out.run?.pack, `${id}@1.0.0`, 'and a member compiles with it');
});

// ---------------------------------------------------------------- S05-3 the version is already there
// The command that is given the same version again, or the same version number with other content, is tested in hub/server/pack-bundle.test.ts.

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

// ---------------------------------------------------------------- S05-4 a pack that needs other packs

// That every skill pack a pack embeds and the Hub lacks is named is tested in hub/runs/packs/embedded.test.ts; that nothing is published
// then, or when one pack of the file lacks a file, in hub/server/pack-bundle.test.ts.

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

test('S05-5 S05-1 S05-7 有人正在用这个包编译：发布新版本、再发布旧版本、别的管理员来更新都被拒绝，输出和页面都写明是谁在编译，Hub 里的版本和所有者不变；编译结束以后，新版本可以发布', { timeout: 120_000 }, async () => {
  const id = 'story-s05-5-compiling';
  const [older, current, newer] = [await writeFlow(world.scratch, { id, version: '1.0.0' }), await writeFlow(world.scratch, { id, version: '1.0.1' }), await writeFlow(world.scratch, { id, version: '1.0.2' })];
  await load(adminA, older);
  await load(adminA, current);
  const { client, run } = await startCompiling(id);
  const unchanged = async (what: string): Promise<void> => {
    const lines = await inHub(id);
    assert.deepEqual(lines.map((line) => line.split('\t')[0]), [`${id}@1.0.1`], `${what}: the Hub still has the version in use only`);
    assert.deepEqual(lines.map(ownerOf), [adminA.user.name], `${what}: and it stays with the administrator who loaded it`);
    assert.deepEqual(await offered(compiler, id), [`${id}@1.0.1`], `${what}: that is the one members are offered`);
  };

  for (const [who, admin] of [['the administrator who loaded it', adminA], ['another administrator', adminB]] as const) {
    for (const [which, flow] of [['the new version', newer], ['the old version', older]] as const) {
      const what = `${who}, ${which}`;
      const refused = await world.cli(admin, ['pack', 'publish', flow.dir]);
      assert.notEqual(refused.code, 0, `${what}: the pack is in use by a compile, so it is not updated:\n${refused.text}`);
      assert.ok(refused.text.includes(compiler.user.name), `${what}: the refusal says who is compiling:\n${refused.text}`);
      await unchanged(what);
    }
  }
  const { checked, published } = await loadThroughConsole(await world.console(adminA), newer.dir);
  const text = visibleText((published ?? checked).body);
  assert.ok(text.includes(compiler.user.name), `the page says who is compiling:\n${text.slice(0, 1500)}`);
  await unchanged('on the page');

  const ended = await finishRun(client, run);
  assert.equal(ended.out.acceptance, 'accepted', `setup: the compile ends:\n${ended.text}`);
  const loaded = await world.cli(adminA, ['pack', 'publish', newer.dir]);
  assert.equal(loaded.code, 0, `nobody is compiling any more:\n${loaded.text}`);
  assert.deepEqual(await offered(compiler, id), [`${id}@1.0.2`]);
});

// ---------------------------------------------------------------- S05-6 who can use a loaded pack

test('S05-6 载入以后谁能用：载入它的管理员和其他管理员都不用分配，list_task_packs 看得到，start_run 开得了运行；普通用户看不到也开不了，管理员分配给他以后才行', { timeout: 120_000 }, async () => {
  const id = 'story-s05-6-readers';
  await load(adminA, await writeFlow(world.scratch, { id, version: '1.0.0' }));
  for (const [who, admin] of [['the administrator who loaded it', adminA], ['another administrator', adminB]] as const) {
    const circle = await world.mcp(admin);
    assert.deepEqual((await listed(circle, id)).rows.map((row) => row.pack), [`${id}@1.0.0`], `${who} sees it without being assigned`);
    const run = await startFlowRun(circle, id);
    assert.equal(run.isError, false, `${who} can start a run:\n${run.text}`);
    assert.equal(run.out.run?.pack, `${id}@1.0.0`);
  }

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

test('S05-7 别的管理员要更新别人上传的包：管理员乙发布管理员甲载入的包的新版本，成功，不用等甲；更新以后这个包的所有者是乙，不再归甲', { timeout: 120_000 }, async () => {
  const id = 'story-s05-7-update';
  const old = await writeFlow(world.scratch, { id, version: '1.0.0' });
  const next = await writeFlow(world.scratch, { id, version: '1.0.1' });
  await load(adminA, old);
  await assign(member, id);
  assert.deepEqual((await inHub(id)).map(ownerOf), [adminA.user.name], 'setup: the first administrator owns it');

  const updated = await world.cli(adminB, ['pack', 'publish', next.dir]);
  assert.equal(updated.code, 0, `any administrator may load a new version:\n${updated.text}`);
  assert.deepEqual(await offered(member, id), [`${id}@1.0.1`], 'and it is the version in use');
  const owners = (await inHub(id)).map(ownerOf);
  assert.ok(owners.length > 0, 'the pack is in the list');
  assert.deepEqual([...new Set(owners)], [adminB.user.name], `the pack belongs to the administrator who updated it, no longer to the first one:\n${owners.join(', ')}`);
});
