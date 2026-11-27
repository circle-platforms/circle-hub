// Story step 14, the case "有人离职": an administrator disables or deletes the account of a member who leaves.
// Written from the owner's target page, not from the code, and only through the public doors (the `circle-hub` command line the
// administrator runs, the console's pages, and the MCP tools a member's Circle calls).
//
// The target: what the leaver holds is released at once (the test environment he booked is free for the next member), and what
// he built or uploaded goes to another administrator, by default the earliest one: the environment he registered, the packs he
// uploaded. His history of runs stays. Today stopping an account only ends its sign-in: the booking stays in the lease table, the
// registration stays under his name, and the packs go to whoever deletes, not to the earliest administrator.
//
// The cases share one story, told once and read many times: the leaver books one environment, registers another, has a private
// workflow and a pack published for the team; the administrator who is not the earliest stops the account, reads the page that
// previews its deletion, and deletes it with `circle-hub user delete`.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-14-handover.test.ts
// The Hub, the command line and the console come from support/s05-14/world.ts; the test environments from beds.ts there.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestUser } from '../../hub/server/testing-real.ts';
import { allowBeds, book, declareBeds, register, type Inventory } from './support/s05-14/beds.ts';
import { linesOf, listed, ownerOf, writeFlow } from './support/s05-14/packs.ts';
import { openWorld, visibleText, type Cli, type World } from './support/s05-14/world.ts';

let world: World;
/** The earliest administrator: the one the Hub was started with. */
let earliest: TestUser;
/** Another administrator, who does what the story asks of "the administrator": stops and deletes the account. */
let adminB: TestUser;
/** A member who stays and wants the leaver's environment at once. */
let other: TestUser;

before(async () => {
  world = await openWorld({ repositoryPacks: ['test-bed'] });
  earliest = world.hub.admin;
  adminB = await world.person('synthetic-admin-b', 'admin');
  other = await world.person('synthetic-member-b');
}, { timeout: 240_000 });

after(async () => {
  await world?.close();
});

// ---------------------------------------------------------------- the story, told once

/** The columns of a `circle-hub lease list` line: key or prefix, owner, holder, run, since, until. */
const columns = (line: string): string[] => line.split('\t');
const leaseLines = async (as: TestUser, bed: string): Promise<string[]> => {
  const listing = await world.cli(as, ['lease', 'list', '--prefix', `bed/${bed}/`]);
  assert.equal(listing.code, 0, listing.text);
  return listing.out;
};

/**
 * What the administrator types on the Hub's host to delete an account: the check first (`circle-hub user delete <id> --json`
 * prints what will be cleared and the operation to confirm), then the confirmation it asks for.
 */
async function deleteAccount(as: TestUser, member: TestUser): Promise<{ check: Cli; deleted: Cli | null }> {
  const check = await world.cli(as, ['user', 'delete', member.user.id, '--json']);
  let deleted: Cli | null = null;
  if (check.code === 0) {
    const parsed = JSON.parse(check.out[0]!) as { operation_id: string; preview: { state: string; epoch: string } };
    deleted = await world.cli(as, ['user', 'delete', member.user.id, '--confirm', `--operation-id=${parsed.operation_id}`, `--expected-state=${parsed.preview.state}`, `--epoch=${parsed.preview.epoch}`]);
  }
  return { check, deleted };
}

interface Departure {
  leaver: TestUser;
  inventory: Inventory;
  held: string;
  owned: string;
  bookingRun: string;
  registrationRun: string;
  privatePack: string;
  teamPack: string;
  /** Before anything is done to the account. */
  before: { held: string[]; owned: string[] };
  /** After the account is stopped. */
  stopped: { command: Cli; held: string[]; otherBooks: Awaited<ReturnType<typeof book>> };
  /** The page that previews the deletion, as the administrator reads it, and the page of the booking run before the deletion. */
  preview: { status: number; text: string };
  bookingPageBefore: string;
  /** After the account is deleted. */
  deleted: { check: Cli; command: Cli | null; held: string[]; owned: string[] };
}

let story: Promise<Departure> | null = null;
/** The whole departure, told once; a case that needs a part of it waits for it and reads that part. */
function departure(): Promise<Departure> {
  story ??= (async () => {
    const leaver = await world.person('synthetic-member-a');
    const held = 'story-bed-held';
    const owned = 'story-bed-owned';
    const inventory = await declareBeds(world, 'story-s14-departure', [
      { name: held, device: 'client0', address: '192.0.2.20' },
      { name: owned, device: 'client1', address: '192.0.2.80' },
    ]);
    await allowBeds(world, inventory, leaver);
    await allowBeds(world, inventory, other);

    // What the leaver has: a booking nobody released, an environment registered under his name, two packs, and runs.
    const circle = await world.mcp(leaver);
    const booking = await book(circle, inventory, held);
    assert.equal(booking.isError, false, `setup: the leaver books ${held}:\n${booking.text}`);
    const registration = await register(circle, inventory, owned);
    assert.equal(registration.isError, false, `setup: the leaver registers ${owned}:\n${registration.text}`);
    const privatePack = 'story-s14-private-flow';
    const privateFlow = await writeFlow(world.scratch, { id: privatePack, version: '1.0.0' });
    const privatePublished = await world.hub.hub.registry.personal!.publish(leaver.principal, privateFlow.dir);
    assert.equal(privatePublished.ok, true, `setup: the leaver's private workflow: ${JSON.stringify(privatePublished)}`);
    const teamPack = 'story-s14-team-flow';
    const teamFlow = await writeFlow(world.scratch, { id: teamPack, version: '1.0.0' });
    await world.hub.records.authorizations.grantPublishRight(world.hub.admin.principal, leaver.user.id, '故事测试：离职的成员发布过包');
    const teamPublished = await world.hub.hub.registry.publish(leaver.principal, teamFlow.dir);
    assert.equal(teamPublished.ok, true, `setup: the leaver's pack for the team: ${JSON.stringify(teamPublished)}`);
    const beforeAnything = { held: await leaseLines(adminB, held), owned: await leaseLines(adminB, owned) };

    // The administrator stops the account; the next member wants the environment the leaver held.
    const command = await world.cli(adminB, ['user', 'disable', leaver.user.name]);
    const afterStop = { command, held: await leaseLines(adminB, held), otherBooks: await book(await world.mcp(other), inventory, held) };

    // The administrator opens the page that previews the deletion, then deletes with the command.
    const web = await world.console(adminB);
    const page = await web.get(`/console/team/${leaver.user.id}?deletion=preview`);
    const preview = { status: page.status, text: visibleText(page.body) };
    const bookingPage = visibleText((await web.task(booking.out.run!.run)).body);
    const done = await deleteAccount(adminB, leaver);
    const afterDelete = { check: done.check, command: done.deleted, held: await leaseLines(adminB, held), owned: await leaseLines(adminB, owned) };

    return {
      leaver,
      inventory,
      held,
      owned,
      bookingRun: booking.out.run!.run,
      registrationRun: registration.out.run!.run,
      privatePack,
      teamPack,
      before: beforeAnything,
      stopped: afterStop,
      preview,
      bookingPageBefore: bookingPage,
      deleted: afterDelete,
    };
  })();
  return story;
}

// ---------------------------------------------------------------- S14-6 someone leaves

test('S14-6 有人离职：管理员停用账号，他占着的预订自动释放，别人马上可以预订', { timeout: 240_000 }, async () => {
  const s = await departure();
  assert.ok(s.before.held.some((line) => columns(line)[2] === s.leaver.user.name), `setup: the leaver holds ${s.held}:\n${s.before.held.join('\n')}`);
  assert.equal(s.stopped.command.code, 0, s.stopped.command.text);
  assert.ok(!s.stopped.held.some((line) => line.includes(s.leaver.user.name)), `nothing of ${s.held} is held in his name any more:\n${s.stopped.held.join('\n')}`);
  assert.equal(s.stopped.otherBooks.isError, false, `the next member books it at once:\n${s.stopped.otherBooks.text}`);
});

test('S14-6 有人离职：管理员删除账号，他占着的预订自动释放，别人马上可以预订', { timeout: 240_000 }, async () => {
  const leaver = await world.person('synthetic-member-leaving');
  const held = 'story-bed-deleted-holder';
  const inventory = await declareBeds(world, 'story-s14-delete-only', [{ name: held, device: 'client0', address: '192.0.2.30' }]);
  await allowBeds(world, inventory, leaver);
  await allowBeds(world, inventory, other);
  const booking = await book(await world.mcp(leaver), inventory, held);
  assert.equal(booking.isError, false, `setup: the leaver books ${held}:\n${booking.text}`);
  assert.ok((await leaseLines(adminB, held)).some((line) => columns(line)[2] === leaver.user.name), 'setup: the leaver holds it');

  const done = await deleteAccount(adminB, leaver);
  assert.equal(done.deleted?.code, 0, `${done.check.text}\n${done.deleted?.text ?? ''}`);
  const lines = await leaseLines(adminB, held);
  assert.deepEqual(lines.filter((line) => columns(line)[0]!.startsWith(`bed/${held}/`) && columns(line)[2] !== '空闲'), [], `nobody holds it any more:\n${lines.join('\n')}`);
  const next = await book(await world.mcp(other), inventory, held);
  assert.equal(next.isError, false, `the next member books it at once:\n${next.text}`);
});

test('S14-6 有人离职：他登记的环境转到最早的那位管理员名下，不是执行删除的管理员，也不是已删除的成员', { timeout: 240_000 }, async () => {
  const s = await departure();
  assert.ok(s.before.owned.some((line) => columns(line)[1] === s.leaver.user.name), `setup: the environment is registered under his name:\n${s.before.owned.join('\n')}`);
  assert.equal(s.deleted.command?.code, 0, `${s.deleted.check.text}\n${s.deleted.command?.text ?? ''}`);
  const owners = s.deleted.owned.map((line) => columns(line)[1]);
  assert.ok(owners.length > 0, `the registration is still listed:\n${s.deleted.owned.join('\n')}`);
  assert.deepEqual([...new Set(owners)], [earliest.user.name], `the environment is the earliest administrator's now:\n${s.deleted.owned.join('\n')}`);
});

test('S14-6 有人离职：他上传的私人工作流转到最早的那位管理员名下，不转给执行删除的管理员', { timeout: 240_000 }, async () => {
  const s = await departure();
  assert.equal(s.deleted.command?.code, 0, `${s.deleted.check.text}\n${s.deleted.command?.text ?? ''}`);
  const toEarliest = (await listed(await world.mcp(earliest), s.privatePack)).rows;
  assert.ok(toEarliest.some((row) => row.id === s.privatePack && row.space === earliest.user.id), `the earliest administrator has the workflow now: ${JSON.stringify(toEarliest.map((row) => [row.pack, row.space]))}`);
  const toDeleting = (await listed(await world.mcp(adminB), s.privatePack)).rows;
  assert.deepEqual(toDeleting.filter((row) => row.id === s.privatePack), [], 'and the administrator who deleted the account does not, unless he is the earliest');
});

test('S14-6 有人离职：他发布到团队的包，所有者转到最早的那位管理员', { timeout: 240_000 }, async () => {
  const s = await departure();
  assert.equal(s.deleted.command?.code, 0, `${s.deleted.check.text}\n${s.deleted.command?.text ?? ''}`);
  const listing = await world.cli(adminB, ['pack', 'list']);
  const lines = linesOf(listing.out, s.teamPack);
  assert.ok(lines.length > 0, `the pack is still in the Hub:\n${listing.text}`);
  assert.deepEqual([...new Set(lines.map(ownerOf))], [earliest.user.name], `it belongs to the earliest administrator now:\n${lines.join('\n')}`);
});

test('S14-6 有人离职：他的历史运行记录还在，管理员仍能在控制台打开', { timeout: 240_000 }, async () => {
  const s = await departure();
  assert.equal(s.deleted.command?.code, 0, `${s.deleted.check.text}\n${s.deleted.command?.text ?? ''}`);
  const web = await world.console(adminB);
  assert.match(s.bookingPageBefore, /已受理/, 'setup: before the deletion the booking run has its accepted result');
  for (const run of [s.bookingRun, s.registrationRun]) {
    const page = await web.task(run);
    assert.equal(page.status, 200, `the page of run ${run} opens`);
    const text = visibleText(page.body);
    assert.match(text, /已受理/, `and still shows the run's result, not an empty page:\n${text.slice(0, 600)}`);
    assert.ok(text.includes('自动化测试环境'), 'and the workflow it ran');
  }
});

test('S14-6 有人离职：删除前的预览写明他的包转给谁，默认是最早的那位管理员', { timeout: 240_000 }, async () => {
  const s = await departure();
  assert.equal(s.preview.status, 200);
  const receiver = /接收人：\s*([^\s（(]+)/.exec(s.preview.text)?.[1];
  assert.ok(receiver !== undefined, `the preview says who receives what he leaves:\n${s.preview.text.slice(0, 1200)}`);
  assert.equal(receiver, earliest.user.name, 'the earliest administrator, not the one who is deleting');
});
