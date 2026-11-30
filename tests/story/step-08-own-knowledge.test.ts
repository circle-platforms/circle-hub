// Step 08, case 12: the documents of a member's own knowledge base, and who may read them. The owner decided on 2026-11-29:
// an administrator does not read them, unless the member shared them. Written from that decision, through the doors a member's Circle,
// the console and an administrator's commands have; the doors are written down once, in support/own-knowledge.ts.
//
// For another member's own space an administrator is a reader like any other member: he gets what the other member gets (the same
// refusal, no word of the content, no sign that it exists), and when the member shares it with him, or with everybody, he reads it as
// that member does. What he still does without reading a word: counting and listing (who built which base, how much room a space
// uses), and the call log, which holds no content either. The public space is as it was: he reads what the members shared there.
//
// The owner ruled on 2026-11-30 that the same holds for an upload that is in no knowledge base and bound by no run: only the
// uploader reads it; a run that binds it lends it to the readers of that run.
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the others fail on the code before
// the decision was built.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-08-own-knowledge.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { ANSWER_PAGE, cleanup, exportCallLog, openQuestionStory, readOriginal, searchKnowledge, shareAnswer } from './support/knowledge.ts';
import { buildFlow, flowDefinition } from './support/knowledge-flow.ts';
import { OWN, SECRETS, cliDoors, consoleDoors, gaveAway, keptBack, leaksOf, mcpDoors, openOwnKnowledge, shareSpace, type OwnKnowledge } from './support/own-knowledge.ts';

const cleanups = cleanup();
let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await cleanups.closeAll();
  await postgres?.stop();
});

/** The Hub nothing is changed on: the tests that only ask share it. */
let kept: Promise<OwnKnowledge> | null = null;
const scene = (): Promise<OwnKnowledge> => (kept ??= openOwnKnowledge(cleanups, postgres));
const SLOW = { timeout: 240_000 } as const;

// ------------------------------------------------------------------------------------------------------------------ S08-12

test('S08-12 管理员读不到成员放进自己知识库的东西：用 MCP 工具按引用、按知识根、按成员、按词、按运行、核对引文，都得不到一个字（今天已有）', SLOW, async () => {
  const s = await scene();
  const doors = await mcpDoors(s.admin, s);
  assert.ok(doors.length >= 20, '每个入口都问到了：' + doors.length);
  assert.deepEqual(gaveAway(doors.filter((door) => !door.door.includes('上传文档'))), [], '管理员从这些入口得到了内容');
});

test('S08-12 管理员读不到成员放进自己知识库的东西：在控制台打开空间、文件夹、条目、原文页、下载、搜索、记录、他建知识库的运行，都得不到一个字（今天已有）', SLOW, async () => {
  const s = await scene();
  const doors = await consoleDoors(s.admin, s);
  assert.deepEqual(gaveAway(doors.filter((door) => !door.door.includes('上传文档'))), [], '管理员在控制台得到了内容');
  const missing = doors.filter((door) => /^(空间页|文件夹页|条目页|原文页|原文下载)/.test(door.door)).filter((door) => !door.refused);
  assert.deepEqual(missing.map((door) => door.door), [], '这些页是别人的空间，对管理员和对别的成员一样打不开');
});

test('S08-12 管理员读不到成员放进自己知识库的东西：用命令导出原件、显示他建知识库的运行，都得不到内容（今天已有）', SLOW, async () => {
  const s = await scene();
  const doors = await cliDoors(s.admin, s);
  assert.deepEqual(gaveAway(doors.filter((door) => !door.door.includes('上传文档'))), [], '管理员用命令得到了内容');
  assert.ok(doors.filter((door) => door.door.startsWith('original export 他的原文')).every((door) => door.refused), '导出被拒绝，什么也没有写');
});

test('S08-12 管理员被拒绝时，得到的和另一位成员得到的一样：同样是读不到，同一个码，不多告诉他一句有没有这份东西', SLOW, async () => {
  const s = await scene();
  const asAdmin = await mcpDoors(s.admin, s);
  const asOther = await mcpDoors(s.other, s);
  assert.deepEqual(
    asAdmin.map((door) => [door.door, door.refused, door.codes.join()]),
    asOther.map((door) => [door.door, door.refused, door.codes.join()]),
    '每个入口，管理员和另一位成员得到的是同一个答复码',
  );
  assert.ok(asAdmin.filter((door) => door.door.startsWith('get_nodes 按引用读他的原文')).every((door) => door.refused && door.codes.includes('SOURCE_UNAVAILABLE')), '读他的原文答中性的「对你不可用」');
  const pages = [await consoleDoors(s.admin, s), await consoleDoors(s.other, s)];
  assert.deepEqual(
    pages[0].map((door) => [door.door, door.said.length > 0 && door.refused]).filter(([, refused]) => refused),
    pages[1].map((door) => [door.door, door.said.length > 0 && door.refused]).filter(([, refused]) => refused),
    '控制台上，管理员打不开的页，另一位成员也打不开',
  );
});

test('S08-12 管理员的调用日志里看得到谁调用了什么、被拒绝了，但日志里没有成员知识库的内容（今天已有）', SLOW, async () => {
  const s = await scene();
  await mcpDoors(s.admin, s);
  const log = await exportCallLog(s.story);
  assert.equal(log.command.code, 0, log.command.text);
  const refused = log.lines.filter((line) => line.user === s.admin.user.user.id && line.tool === 'get_nodes' && typeof line.error_code === 'string');
  assert.ok(refused.length > 0, '管理员被拒绝的调用记在日志里：\n' + log.command.text.slice(0, 600));
  assert.deepEqual(leaksOf(log.command.text), [], '调用日志里没有内容');
  const page = (await s.admin.web.get('/console/records')).body;
  assert.deepEqual(leaksOf(page), [], '控制台的记录页上也没有内容');
});

test('S08-12 他自己在每个入口都读得到自己放进去的东西：原文、有依据的条目、没有依据的草稿，MCP 和控制台都是（今天已有）', SLOW, async () => {
  const s = await scene();
  const mcp = await mcpDoors(s.owner, s);
  assert.deepEqual(
    keptBack(mcp, { 'get_nodes 按引用读他的原文': OWN.original, 'get_nodes 按引用读他的条目': OWN.entry, 'get_nodes 按引用读没有依据的草稿': OWN.draft, 'get_nodes 按成员读他的空间': OWN.entry, 'get_nodes 按引用读他知识库登记的上传文档': OWN.document, 'get_nodes 按引用读他上传了没放进知识库的文件': OWN.loose, 'get_nodes 按词「个人条目」搜（all）': OWN.entry }),
    [],
    '他自己读不到的入口',
  );
  assert.ok(mcp.find((door) => door.door.startsWith('resolve_reference 按知识根'))!.said.includes('"resolution":"resolved"'), '他核对自己原文里的一句话，核对得到');
  const web = await consoleDoors(s.owner, s);
  assert.deepEqual(keptBack(web, { 条目页: OWN.entry, 原文页: OWN.original, 原文下载: OWN.original, 他知识库登记的上传文档的原文页: OWN.document }), [], '他在控制台读不到的页');
});

test('S08-12 他把整个知识库分享给全体管理员：管理员在 MCP、控制台、命令里读得到它的原文和条目；收回以后又读不到', SLOW, async (t) => {
  const s = await openOwnKnowledge(cleanups, postgres);
  t.after(() => s.story.close().catch(() => undefined));
  assert.deepEqual(gaveAway((await mcpDoors(s.admin, s)).filter((door) => !door.door.includes('上传文档'))), [], '分享以前读不到');
  assert.equal(await shareSpace(s, { withAdministrators: true }), 303, '他在自己的页上分享');
  const mcp = await mcpDoors(s.admin, s);
  assert.deepEqual(
    keptBack(mcp, { 'get_nodes 按引用读他的原文': OWN.original, 'get_nodes 按引用读他的条目': OWN.entry, 'get_nodes 按成员读他的空间': OWN.entry, 'get_nodes 按知识根读他的空间': OWN.entry, 'get_nodes 按词「个人条目」搜（shared）': OWN.entry, 'resolve_reference 按知识根核对原文里的一句话': '"resolution":"resolved"' }),
    [],
    '分享以后，管理员在这些入口读得到',
  );
  const web = await consoleDoors(s.admin, s);
  assert.deepEqual(keptBack(web, { 条目页: OWN.entry, 原文页: OWN.original, 原文下载: OWN.original, '搜索页「个人条目」': OWN.entry }), [], '分享以后，管理员在控制台读得到');
  const commands = await cliDoors(s.admin, s);
  assert.deepEqual(keptBack(commands, { 'original export 他的原文': OWN.original }), [], '分享以后，管理员用命令导得出这份原件');
  assert.ok(![...mcp, ...web, ...commands].some((door) => door.said.includes(OWN.document)), '分享的是他的知识库空间，不是他知识库登记的那份上传文档');
  assert.ok(![...mcp, ...web, ...commands].some((door) => door.said.includes(OWN.loose)), '也不是他上传了没放进知识库的那份文件');
  assert.deepEqual(gaveAway((await mcpDoors(s.other, s)).filter((door) => !door.door.includes('上传文档'))), [], '分享给管理员，不等于分享给别的成员');
  assert.equal(await shareSpace(s, { withAdministrators: true }, true), 303, '他收回分享');
  assert.deepEqual(gaveAway([...(await mcpDoors(s.admin, s)), ...(await consoleDoors(s.admin, s)), ...(await cliDoors(s.admin, s))]), [], '收回以后，管理员在每个入口又读不到');
});

test('S08-12 他只把知识库分享给这一位管理员（按成员）：他读得到，别的成员仍然读不到；收回以后读不到', SLOW, async (t) => {
  const s = await openOwnKnowledge(cleanups, postgres);
  t.after(() => s.story.close().catch(() => undefined));
  assert.equal(await shareSpace(s, { withMember: s.admin.user.user.name }), 303);
  assert.deepEqual(keptBack(await mcpDoors(s.admin, s), { 'get_nodes 按引用读他的原文': OWN.original, 'get_nodes 按引用读他的条目': OWN.entry }), [], '被分享的管理员读得到');
  assert.deepEqual(keptBack(await cliDoors(s.admin, s), { 'original export 他的原文': OWN.original }), [], '被分享的管理员导得出');
  assert.deepEqual(gaveAway((await mcpDoors(s.other, s)).filter((door) => !door.door.includes('上传文档'))), [], '别的成员仍然读不到');
  assert.equal(await shareSpace(s, { withMember: s.admin.user.user.name }, true), 303);
  assert.deepEqual(gaveAway(await mcpDoors(s.admin, s)), [], '收回以后读不到');
  assert.deepEqual(gaveAway(await cliDoors(s.admin, s)), [], '收回以后导不出');
});

test('S08-12 他的知识库在定义里登记了一份他上传的文档，没有绑给运行：这份文档也是他自己的，管理员按引用读、在控制台打开原文页和下载、用命令导出，都得不到内容', SLOW, async () => {
  const s = await scene();
  const wanted = (doors: Awaited<ReturnType<typeof mcpDoors>>) => doors.filter((door) => door.door.includes('上传文档'));
  const mcp = wanted(await mcpDoors(s.admin, s)), web = wanted(await consoleDoors(s.admin, s)), commands = wanted(await cliDoors(s.admin, s));
  assert.ok(mcp.length === 1 && web.length === 2 && commands.length === 1, '三种入口都问到了：' + [mcp, web, commands].map((doors) => doors.length).join('、'));
  assert.deepEqual(gaveAway([...mcp, ...web, ...commands]), [], '管理员得到了他知识库登记的这份文档');
  assert.ok([...mcp, ...web, ...commands].every((door) => door.refused), '都被拒绝，不是空答复');
  assert.deepEqual(gaveAway(wanted(await mcpDoors(s.other, s))), [], '别的成员也读不到');
  assert.deepEqual(keptBack(await mcpDoors(s.owner, s), { 'get_nodes 按引用读他知识库登记的上传文档': OWN.document }), [], '他自己读得到');
  assert.deepEqual(keptBack(await consoleDoors(s.owner, s), { 他知识库登记的上传文档的原文页: OWN.document }), [], '他在控制台也读得到');
});

test('S08-12 他上传了一份文件，没有放进他的知识库，也没有绑给运行（所有者 2026-11-30 的裁定）：管理员用 MCP 工具按引用读、在控制台打开原文页和下载、用命令导出，都得不到内容，和另一位成员得到的一样；他自己读得到', SLOW, async () => {
  const s = await scene();
  const wanted = (doors: Awaited<ReturnType<typeof mcpDoors>>) => doors.filter((door) => door.door.includes('上传了没放进知识库的文件'));
  const mcp = wanted(await mcpDoors(s.admin, s)), web = wanted(await consoleDoors(s.admin, s)), commands = wanted(await cliDoors(s.admin, s));
  assert.ok(mcp.length === 2 && web.length === 2 && commands.length === 1, '三种入口都问到了：' + [mcp, web, commands].map((doors) => doors.length).join('、'));
  assert.deepEqual(gaveAway([...mcp, ...web, ...commands]), [], '管理员得到了他上传了没放进知识库的文件');
  assert.ok([...mcp, ...web, ...commands].every((door) => door.refused), '都被拒绝，不是空答复');
  const asOther = wanted(await mcpDoors(s.other, s));
  assert.deepEqual(mcp.map((door) => [door.door, door.refused, door.codes.join()]), asOther.map((door) => [door.door, door.refused, door.codes.join()]), '管理员和另一位成员在每个入口得到同一个答复码');
  assert.deepEqual(keptBack(await mcpDoors(s.owner, s), { 'get_nodes 按引用读他上传了没放进知识库的文件': OWN.loose }), [], '他自己读得到');
});

test('S08-12 他上传的文件被他自己的私人运行（建知识库的运行）绑定：私人运行只有他自己看得到，管理员仍然读不到这份文件', SLOW, async (t) => {
  const s = await openOwnKnowledge(cleanups, postgres);
  t.after(() => s.story.close().catch(() => undefined));
  const bound = await buildFlow(s.owner, flowDefinition('plain_text', { id: 'kb-bound', maintainer: s.owner.user.user.id, references: [s.loose.reference] }), [s.loose.reference]);
  assert.equal(bound.isError, false, bound.text);
  const doors = (await mcpDoors(s.admin, s)).filter((door) => door.door.includes('上传了没放进知识库的文件'));
  assert.equal(doors.length, 2);
  assert.deepEqual(gaveAway(doors), [], '管理员读不到');
  assert.ok(doors.every((door) => door.refused));
});

test('S08-12 公共空间没有变：他把一条结论分享到公共空间以后，管理员和别的成员读得到公共空间里的这一条（分享以前他自己空间里的那条管理员读不到）（今天已有）', SLOW, async () => {
  const q = await openQuestionStory(cleanups, postgres);
  assert.equal((await readOriginal(q.admin.circle, q.saved.reference)).isError, true, '分享以前，他自己空间里的结论管理员读不到');
  assert.deepEqual((await searchKnowledge(q.admin.circle, '并发连接数', 'all')).out.matches, [], '分享以前，管理员搜不到');
  const shared = await shareAnswer(q.asker.circle, q.saved);
  assert.equal(shared.isError, false, shared.said);
  assert.ok(shared.shared !== null, '分享到了公共空间的一个位置：' + shared.said);
  for (const [who, person] of [['管理员', q.admin], ['另一位成员', q.other]] as const) {
    const read = await readOriginal(person.circle, shared.shared!);
    assert.equal(read.isError, false, who + '读公共空间里的这一条：' + read.said);
    assert.ok(read.said.includes(ANSWER_PAGE.words), who + '读到的是分享出来的内容：' + read.said);
    assert.ok(((await searchKnowledge(person.circle, '并发连接数', 'team')).out.matches ?? []).length >= 1, who + '在公共空间里搜得到它');
  }
  assert.equal((await readOriginal(q.admin.circle, q.saved.reference)).isError, true, '分享的是一份独立的副本：他自己空间里的那条管理员仍然读不到');
});
