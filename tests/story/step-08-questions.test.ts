// Step 08, a member asks about the product and its versions, finds mind maps, and reads what he asked and was told.
// Written from the owner's target page, not from the code, and only through the doors a member's Circle and an administrator have
// (the MCP tools, the console pages, the commands of circle-hub). What Circle answers is the model's business; what these tests
// ask is whether the Hub hands Circle the facts the answer needs: where it looked, with which words, how many it found, what is
// missing and who does what next, and who may read what a member asked and was told.
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the other tests describe the
// goal and fail until it is built; a test.todo waits for a design that is not settled, and says for which one.
// The cases of the step that others wrote (S08-8, S08-9, S08-10) are in step-08-permissions.test.ts.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-08-questions.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import type { Bed } from '../acceptance/support/hub.ts';
import type { McpClient } from '../acceptance/support/mcp.ts';
import { DOCUMENTS } from '../fixtures/agile/index.ts';
import { fixtureText } from '../fixtures/mindmaps/index.ts';
import {
  ANSWER_PAGE,
  CLI_MANUAL_EDITED,
  LINE_MANUALS,
  QUESTION_WORDS,
  SAME_TITLE,
  SIMILAR_MAPS,
  TREE_COMMAND,
  askCommand,
  askVersion,
  cleanup,
  consoleViewOfRun,
  countOf,
  directoryWithSimilarMaps,
  downloads,
  editCommandManual,
  exportCallLog,
  exportOriginal,
  forgetRequests,
  lacksText,
  makeVersionAnswerable,
  memberOf,
  openKnowledgeBed,
  openQuestionStory,
  openUnsyncedBed,
  originalsOf,
  readHubSkill,
  readOriginal,
  readVersionNodes,
  readWholeVersion,
  rootOfBuild,
  searchKnowledge,
  searchMindMaps,
  shareAnswer,
  startReviewOf,
  waitForSearchIndex,
  type Heard,
  type QuestionStory,
  type VersionRead,
} from './support/knowledge.ts';
import { lacks, pageText } from './support/story-hub.ts';
import {
  FLOW_KINDS, FLOW_QUESTION, NOTED_MINDMAP, boundBesidesSubject, buildFlow, decideFlow, decideFlowOnConsole, decisionFormOf, flowDefinition, flowsOf, flowsPageAs, listFlowsAs, localFolder, openFlowScene, pressDecisionAs, readFlow, readLocalMindmap, scanWorkspace, startReviewWith, xmindOf,
  type FlowKind, type FlowScene, type Minder, type MindmapReading, type Person,
} from './support/knowledge-flow.ts';
import {
  commandsOfBlock,
  documentedCommands,
  fencedBlocks,
  findHubDoc,
  inlineCommands,
  loadHubDoc,
  platformTools,
  requiredWords,
  runDocumented,
  withAddress,
  type Documented,
} from './support/hub-doc.ts';
import { ACCOUNT, PASSWORD, listedAsActive, openStory, plmOrigins, readPlm } from './support/story-hub.ts';

const cleanups = cleanup();
let postgres: TemporaryPostgres;
let bed: Bed;
let member: McpClient;

before(
  async () => {
    postgres = await startPostgres();
    bed = await openKnowledgeBed(cleanups, { postgres, agile: directoryWithSimilarMaps(), packs: ['hub-observability'] });
    await waitForSearchIndex(bed);
    member = (await memberOf(bed, 'synthetic-member-a', ['case-location', 'case-review', 'source-read'])).circle;
  },
  { timeout: 240_000 },
);

after(async () => {
  await cleanups.closeAll();
  await postgres?.stop();
});

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ------------------------------------------------------------------------------------------------------------------ S08-1

test('S08-1 Hub 自带的技能，成员能发现它、读到它的说明（今天已有：文档技能也要走这条路）', async () => {
  const skill = await readHubSkill(member, 'hub-observability');
  assert.equal(skill.listed.isError, false, skill.listed.said);
  assert.equal(skill.kind, 'skill', '成员看得到这个技能：' + skill.listed.said);
  assert.match(skill.description, /^---\nname: hub-observability/, '读得到它的说明（SKILL.md）');
});

// S08-1, he asks how a generic component is used: how to add a Hub member, how to connect PLM, how to build and connect an
// automation test environment. These are generic components, and the Hub carries a document skill (the Hub doc skill) that answers
// them: Circle loads it, looks the answer up, and only then answers. The tests have no model, so they ask what Circle is given: that a
// member who has been assigned nothing finds the skill, that its entry tells the model to read the documents before it answers and to
// say so when they do not have the answer, and that the documents hold the three answers. Where a document gives commands, the test
// runs them as printed (with the reader's own addresses and secrets put in), because a command that does not run is no answer.
// How the skill is found and read, and how a command is taken out of a document, is in support/hub-doc.ts.

test('S08-1 他问的是通用组件怎么用（加 Hub 成员、连 PLM、搭和接自动化测试环境）：Circle 载入 Hub 自带的文档技能，什么都没分配的成员也找得到它，说明里写着它管这三件事', async () => {
  const bare = (await memberOf(bed, 'synthetic-member-bare', [])).circle;
  const listed = await findHubDoc(bare);
  assert.ok(listed !== null, '成员的 list_task_packs 里找不到 Hub 自带的文档技能');
  assert.equal(listed.kind, 'skill');
  assert.deepEqual(
    lacks(listed.title + '\n' + listed.description, {
      '加 Hub 成员': /成员/,
      '连业务系统（PLM）': /PLM|业务系统/,
      '搭和接自动化测试环境': /测试环境|自动化/,
    }),
    [],
    '技能的标题和说明没有写到这些事：' + listed.title + '，' + listed.description,
  );
});

test('S08-1 Circle 载入 Hub 自带的文档技能，查到确认再回答：技能的说明要求先读文档再回答，文档里没有写的直说没有写，不编', async () => {
  const doc = await loadHubDoc(member);
  assert.deepEqual(
    lacks(doc.entry, {
      '回答前先读文档': /Read before answering[\s\S]{0,500}read the matching reference file verbatim[\s\S]{0,160}Do not skip the read and answer from training memory/,
      '用 get_nodes 读文档': /call `get_nodes`[\s\S]{0,240}references\/[A-Za-z0-9._-]+\.md/,
      '文档里没有写的直说没有写': /is not written in the reference file that was read[\s\S]{0,80}随身文档未记载该项/,
      '不编': /Do not invent a detail[\s\S]{0,500}Do not guess a parameter[\s\S]{0,900}Do not fill in an answer that only sounds reasonable/,
    }),
    [],
    '技能的说明没有要求这些。Circle 读到的说明：\n' + doc.entry,
  );
});

test('S08-1 Circle 载入 Hub 自带的文档技能，查到确认再回答：技能的说明里写到的每份参考文档，Circle 都读得到', async () => {
  const doc = await loadHubDoc(member);
  assert.ok(Object.keys(doc.files).length > 0, '技能的说明里没有写到任何参考文档。Circle 读到的说明：\n' + doc.entry);
  assert.deepEqual(doc.unreadable, [], '技能的说明里写到、但读不到的参考文档');
});

test('S08-1 他问的是通用组件怎么用（加 Hub 成员）：文档里写明怎么加：建账号的命令，和让成员连上 Hub 的办法', async () => {
  const doc = await loadHubDoc(member);
  assert.deepEqual(
    lacks(doc.all, {
      '建账号的命令（circle-hub user create）': /circle-hub\s+user\s+create/,
      '让成员连上 Hub 的办法（登录后确认连接）': /重新登录，再确认连接/,
      '让成员连上 Hub 的办法（令牌）': /token\s+issue/,
    }),
    [],
    '文档里没有写明这些。',
  );
});

test('S08-1 他问的是通用组件怎么用（加 Hub 成员）：照文档里的命令做，成员加得上，拿到令牌就连得上 Hub', { timeout: 120_000 }, async (t) => {
  const { story } = await openStory(t, { postgres });
  const doc = await loadHubDoc(await story.mcp(await story.member('synthetic-reader', [])));
  const commands = [...documentedCommands(doc.all), ...inlineCommands(doc.all)];
  const create = commands.find((command) => /^circle-hub user create\b/.test(command.text));
  const issue = commands.find((command) => /^circle-hub token issue\b/.test(command.text));
  assert.ok(create !== undefined && issue !== undefined, '文档里要有建账号和签发令牌的命令：' + commands.map((command) => command.text).join('；'));
  const name = 'synthetic-new-member';
  const filled = (command: Documented): string[] => requiredWords(command.words).map((word) => word.replace('<名字>', name).replace('<用户>', name));
  const done = await runDocumented(story, create, { words: filled(create) });
  assert.equal(done.code, 0, '文档里的命令 ' + create.text + ' 照着执行：\n' + done.text);
  const issued = await runDocumented(story, issue, { words: filled(issue) });
  assert.equal(issued.code, 0, '文档里的命令 ' + issue.text + ' 照着执行：\n' + issued.text);
  const token = issued.stdout.at(-1) ?? '';
  const joined = await story.mcp({ token });
  assert.notEqual(await findHubDoc(joined), null, '拿着签发的令牌，新成员连上 Hub 以后，读得到 Hub 自带的文档技能');
});

test('S08-1 他问的是通用组件怎么用（连 PLM）：文档里写明怎么连：接入命令、登录和数据两个地址、账号密码放进密钥库', async () => {
  const doc = await loadHubDoc(member);
  assert.deepEqual(
    lacks(doc.all, {
      'PLM 的接入命令（resource add plm）': /resource\s+add\s+plm\b/,
      'PLM 的登录地址和数据地址': /plm-oauth[\s\S]*plm-api|plm-api[\s\S]*plm-oauth/,
      '账号和密码放进密钥库（secret set）': /secret\s+set/,
    }),
    [],
    '文档里没有写明这些。',
  );
});

test('S08-1 他问的是通用组件怎么用（连 PLM）：照文档里的命令做（地址换成自己的），连得上 PLM，成员读得到缺陷', { timeout: 120_000 }, async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  const reader = await story.member('synthetic-member-a', ['source-read']);
  const doc = await loadHubDoc(await story.mcp(reader));
  const block = fencedBlocks(doc.all).find((one) => /circle-hub resource add plm\b/.test(one.text));
  assert.ok(block !== undefined, '文档里没有 resource add plm 的示例');
  const failed: string[] = [];
  let added = '';
  for (const command of commandsOfBlock(block.text)) {
    let words = command.words;
    let stdin = command.stdin ?? undefined;
    if (stdin !== undefined) stdin = stdin.replace(/<[^<>]*(account|user)[^<>]*>/i, ACCOUNT).replace(/<[^<>]*(password|digest)[^<>]*>/i, PASSWORD.plm);
    if (/^circle-hub resource add\b/.test(command.text)) {
      // The document's example addresses (192.0.2.x) are the reader's own: the loopback systems. The document says an http address needs --allow-plaintext.
      words = [...withAddress(words, plmOrigins(systems)), ...Object.keys(plmOrigins(systems)).flatMap((role) => ['--allow-plaintext', role])];
      added = words[words.indexOf('--name') + 1] ?? '';
    }
    const done = await runDocumented(story, command, { words, ...(stdin === undefined ? {} : { stdin }) });
    if (done.code !== 0) failed.push(command.text + '\n  -> 退出码 ' + done.code + '：' + done.text);
  }
  assert.deepEqual(failed, [], '文档里的这些命令照着执行不成功');
  assert.equal(listedAsActive(await story.circleHub(['resource', 'list']), added), true, '接入以后资源列表里是启用的');
  const told = await readPlm(story, reader);
  assert.equal(told.isError, false, told.said);
});

test('S08-1 他问的是通用组件怎么用（搭和接自动化测试环境）：文档里写明怎么搭、怎么接，文档里写到的 bed 工具自动化平台上都有', async () => {
  const doc = await loadHubDoc(member);
  assert.deepEqual(
    lacks(doc.all, {
      '从头搭建环境': /从头搭建/,
      '跳板机怎么准备': /跳板机/,
      '线怎么接': /接线|连线/,
      '地址怎么配': /(规划|配置|分配)[^\n]{0,10}(IP|地址|网段)|(IP|地址|网段)[^\n]{0,10}(规划|配置)/,
      '接入已有的环境（登记）': /bed\/register|登记/,
      '把自动化平台接到 Hub（resource add automation-platform）': /resource\s+add\s+automation-platform/,
    }),
    [],
    '文档里没有写明这些。',
  );
  const named = [...new Set(doc.all.match(/\bbed\/[a-z_]+/g) ?? [])];
  const tools = await platformTools();
  assert.deepEqual(named.filter((tool) => !tools.includes(tool)), [], '文档里写到、自动化平台上没有的工具（平台上有：' + tools.join('、') + '）');
});

// ------------------------------------------------------------------------------------------------------------------ S08-2, S09-9, S15-1

// S08-2, S09-9 and S15-1 are one effect, and the owner has decided how it is built: the knowledge base is a cache, not the data.
// The originals (the manual, the command tree) belong to the document server and the build site; the Hub keeps the copies it
// has read, addressed by the digest of their content; which originals make up a version is written in a list; the knowledge tree
// and the indexes are computed from the copies. So a version nobody synced is answered the moment it is asked (the Hub reads the
// originals then), what was read is kept (a second question downloads nothing again), and what an answer cites can be read back.
// The Hub of these tests has the manuals of version line 10.6.1 on its document server and the command tree on its build site,
// and has never been told to sync anything. Today an administrator has to sync first, and every one of them fails on that.
let unsynced: Promise<{ bed: Bed; circle: McpClient }> | null = null;
/** The Hub nobody synced: the member who asks is connected the way Circle connects. */
const neverSynced = (): Promise<{ bed: Bed; circle: McpClient }> =>
  (unsynced ??= (async () => {
    const bed = await openUnsyncedBed(cleanups, postgres);
    return { bed, circle: (await memberOf(bed, 'synthetic-member-a', ['case-location', 'source-read'])).circle };
  })());

interface FirstQuestion {
  bed: Bed;
  circle: McpClient;
  asked: Heard;
  root: string | undefined;
  /** The whole knowledge of the version, read after the question; null when the question was not answered. */
  read: VersionRead | null;
}
let firstQuestion: Promise<FirstQuestion> | null = null;
/** The first question about the version nobody synced, asked once (what the stubs were asked before it is forgotten). */
const askNeverSynced = (): Promise<FirstQuestion> =>
  (firstQuestion ??= (async () => {
    const { bed, circle } = await neverSynced();
    assert.equal(bed.syncs.two, null, '没有人同步过这条产品线');
    assert.equal(bed.syncs.one, null, '没有人同步过另一条产品线');
    forgetRequests(bed);
    const asked = await askVersion(circle, { build: bed.site.RELEASED });
    const root = (asked.out.run as { root?: string } | undefined)?.root;
    return { bed, circle, asked, root, read: asked.isError || root === undefined ? null : await readWholeVersion(circle, root) };
  })());

const NEVER_SYNCED = 'S08-2 S09-9 S15-1 一个版本在文档服务器和构建站上有手册和命令树，Hub 从来没有同步过它：';

test(NEVER_SYNCED + '成员问到，当场得到这个版本自己的内容', { timeout: 240_000 }, async () => {
  const first = await askNeverSynced();
  assert.equal(first.asked.isError, false, '没有人同步过，成员问这个版本，要当场得到回答。成员看到的回答：\n' + first.asked.said);
  assert.ok(first.read, '问到了这个版本，要能读到它的内容：\n' + first.asked.said);
  assert.deepEqual(
    lacksText(first.read.said, { '构建站上命令树里的命令': TREE_COMMAND, '命令手册里的话': LINE_MANUALS.cli.sentence, '应用手册里的话': LINE_MANUALS.app.sentence }),
    [],
    '回答里缺这个版本自己的内容：\n' + first.read.said.slice(0, 1500),
  );
});

test(NEVER_SYNCED + '读过的留了副本，同一个问题再问一次，文档服务器和构建站没有再收到这些文档的下载请求', { timeout: 240_000 }, async () => {
  const first = await askNeverSynced();
  assert.equal(first.asked.isError, false, '先要问得到。成员看到的回答：\n' + first.asked.said);
  const originals = await originalsOf(first.bed);
  for (const original of originals) assert.ok(downloads(original.stub, original.path) >= 1, original.name + '：第一次问到，Hub 要去读过它');
  const before = originals.map((original) => downloads(original.stub, original.path, { unconditional: true }));
  const again = await askVersion(first.circle, { build: first.bed.site.RELEASED });
  assert.equal(again.isError, false, again.said);
  const root = (again.out.run as { root?: string } | undefined)?.root;
  assert.ok(root, '再问一次也锁定这个版本：\n' + again.said);
  await readWholeVersion(first.circle, root);
  const after = originals.map((original) => downloads(original.stub, original.path, { unconditional: true }));
  assert.deepEqual(after, before, '再问一次，不能把原件整份再下载一遍（核对修订号的小请求可以有）。顺序：' + originals.map((original) => original.name).join('、'));
});

test(NEVER_SYNCED + '回答引用的原文可以按引用读回来', { timeout: 240_000 }, async () => {
  const first = await askNeverSynced();
  assert.equal(first.asked.isError, false, '先要问得到。成员看到的回答：\n' + first.asked.said);
  assert.ok(first.read && first.read.entries.length > 0, '回答里有可引用的条目：\n' + first.asked.said);
  const unreadable: string[] = [];
  for (const entry of first.read.entries) {
    const back = await readOriginal(first.circle, entry.reference);
    if (back.isError || !back.said.includes(entry.statement)) unreadable.push(entry.path + ' ' + entry.reference.slice(0, 48));
  }
  assert.deepEqual(unreadable, [], '这些引用读不回原文');
});

// ------------------------------------------------------------------------------------------------------------------ S08-3

/** The facts a member's Circle needs to tell him that a version has no material and where the Hub looked. */
const noMaterialFacts = (asked: string): Record<string, RegExp> => ({
  '说明这个版本没有资料（手册、命令树）': /没有[^。\n]{0,12}(资料|手册|命令树)|(资料|手册|命令树)[^。\n]{0,12}(没有|找不到|不存在|未找到)/,
  '写明问的是哪个版本': new RegExp(escaped(asked)),
  '写明查过文档服务器（手册）': /合成文档库|文档服务器|文档库/,
  '写明查过构建站（命令树）': /合成构建站|构建站|版本服务器/,
});

const versionsWithoutMaterial: Array<{ what: string; ask: () => { build?: string; line?: string }; asked: () => string }> = [
  { what: '构建站上列着、Hub 里没有、文档库里也没有它的手册和命令树的构建', ask: () => ({ build: bed.site.UNRELEASED }), asked: () => bed.site.UNRELEASED },
  { what: '构建站、文档库和 Hub 都没听说过的构建', ask: () => ({ build: 'Rel_FAMX_9_9_9_99' }), asked: () => 'Rel_FAMX_9_9_9_99' },
  { what: '一条没有任何资料的版本线', ask: () => ({ line: '9.9.9' }), asked: () => '9.9.9' },
];

for (const version of versionsWithoutMaterial) {
  test('S08-3 问到' + version.what + '：回答说明这个版本没有资料，并写明查过哪里', async () => {
    const told = await askVersion(member, version.ask());
    assert.ok(!told.codes.includes('SOURCE_UNAVAILABLE') && !told.codes.includes('SOURCE_RETRYABLE'), '不是笼统的「对你不可用」或「暂时不可用」：' + told.said);
    assert.deepEqual(lacks(told.said, noMaterialFacts(version.asked())), [], '回答没有说明这些事实。成员看到的回答：\n' + told.said);
  });
}

test('S08-3 没有这个版本的资料时，不会拿别的版本的资料当成它给出去（今天已有）', async () => {
  const others = new Set([rootOfBuild(bed, 'two', bed.site.RELEASED), rootOfBuild(bed, 'one', 'lumen-2.0.4-b30'), rootOfBuild(bed, 'one', 'lumen-2.1.0-b7')]);
  for (const version of versionsWithoutMaterial) {
    const told = await askVersion(member, version.ask());
    const run = told.out.run as { root?: string } | undefined;
    assert.ok(run === undefined || !others.has(run.root ?? ''), version.what + '：不能锁定别的版本的资料\n' + told.said);
    assert.equal(told.out.nodes, undefined, version.what + '：不返回别的版本的节点');
    assert.equal(told.out.result, undefined, version.what + '：没有结果');
  }
});

test('S08-3 有资料的版本照常问得到，锁定的就是这个版本自己的资料（今天已有）', async () => {
  const told = await askVersion(member, { build: bed.site.RELEASED });
  assert.equal(told.isError, false, told.said);
  const run = told.out.run as { root?: string; build?: string } | undefined;
  assert.equal(run?.root, rootOfBuild(bed, 'two', bed.site.RELEASED));
});

// ------------------------------------------------------------------------------------------------------------------ S08-4

/** "Not found" in the words the Hub may use for it: the goal says 没有找到; 不存在 and 没有写 say the same. */
const ABSENT = /没有找到|不存在|没有写/;

test('S08-4 手册里没有写这一条：回答直接说没有找到，写明查的是哪个版本的哪些资料，不返回不相干的内容充数', async () => {
  const root = rootOfBuild(bed, 'one', 'lumen-2.1.0-b7');
  const LUMEN_VERSION = /lumen-2\.1\.0-b7|2\.1\.0|\b2\.1\b/;
  const told = await readVersionNodes(member, root, '/endpoints/PATCH/v1/pools');
  assert.deepEqual(told.out.nodes ?? [], [], '不返回不相干的内容充数');
  assert.deepEqual(
    lacks(told.said, {
      '直接说没有找到（没有写）': ABSENT,
      '写明查的是哪个版本': LUMEN_VERSION,
      '写明查的是这个版本的手册': new RegExp('(' + LUMEN_VERSION.source + ')[\\s\\S]{0,60}手册|手册[\\s\\S]{0,60}(' + LUMEN_VERSION.source + ')'),
      '写明找的是什么': /PATCH/,
    }),
    [],
    '回答没有说明这些事实。成员看到的回答：\n' + told.said,
  );
});

test('S08-4 命令树里没有这条命令：回答直接说没有找到，写明查的是哪个版本的命令树，不说「状态未知」', async () => {
  const root = rootOfBuild(bed, 'two', bed.site.RELEASED);
  const VERSION = new RegExp(escaped(bed.site.RELEASED) + '|10\\.6\\.1');
  const told = await askCommand(member, root, 'widget nosuchcommand');
  assert.deepEqual(told.out.references, [], '不返回不相干的内容充数');
  const missing = lacks(told.said, {
    '直接说没有找到（没有这条命令）': ABSENT,
    '写明查的是哪个版本': VERSION,
    '写明查的是这个版本的命令树': new RegExp('(' + VERSION.source + ')[\\s\\S]{0,60}命令树|命令树[\\s\\S]{0,60}(' + VERSION.source + ')'),
    '写明找的是什么': /nosuchcommand/,
  });
  if (/状态未知/.test(told.text)) missing.push('命令树里确实没有它，这是「没有找到」，不是「状态未知」');
  assert.deepEqual(missing, [], '回答没有说明这些事实。成员看到的回答：\n' + told.said);
});

test('S08-4 同一个版本里手册有写的内容、命令树里有的命令，照常给出（今天已有）', async () => {
  const written = await readVersionNodes(member, rootOfBuild(bed, 'one', 'lumen-2.1.0-b7'), '/endpoints/GET/v1/pools');
  assert.equal(written.isError, false, written.said);
  assert.ok(written.said.includes('列出池，按名称排序'), '手册写的那句话给出来：' + written.said);
  const command = await askCommand(member, rootOfBuild(bed, 'two', bed.site.RELEASED), 'show health');
  assert.equal(command.out.resolution, 'resolved', command.said);
});

// ------------------------------------------------------------------------------------------------------------------ S08-5

// S08-5 and S08-6 (the directory): the agile platform's directory (document number, title, the folders above it and the root, at
// most 200 documents, the words only disclosed, nothing scored) is a read of the system pack (agile:search). A member's Circle
// asks for it through the workflow that reads originals (see searchMindMaps in support/knowledge.ts). Today no input slot of any
// workflow accepts that read, so the Hub refuses the question ("输入槽 mindmap 不接受 agile:search 类型的外部对象") and these two tests
// fail on that refusal. They state what the answer must hold once a member can ask: every map with its title, folders and
// number; the words used and the places read. When the way to ask changes, only searchMindMaps changes.
test('S08-5 按名字找到好几张脑图：全部列出来，每张带着能区分它们的标题、文件夹和文档编号，让他选，不自己挑一张', async () => {
  const told = await searchMindMaps(member, SAME_TITLE);
  const missing: string[] = [];
  if (countOf(told.said, SAME_TITLE) < SIMILAR_MAPS.length) missing.push('三张同名的脑图都要列出：标题只出现了 ' + countOf(told.said, SAME_TITLE) + ' 次');
  for (const map of SIMILAR_MAPS) {
    if (!told.said.includes(map.id)) missing.push('文档编号 ' + map.id);
    for (const label of map.folders) if (!told.said.includes(label)) missing.push('所在文件夹 ' + label);
  }
  assert.deepEqual(missing, [], '回答没有说明这些事实。成员看到的回答：\n' + told.said);
});

// ------------------------------------------------------------------------------------------------------------------ S08-6

test('S08-6 在资料里按词找，一份也没有找到：回答写明用了什么词、查过哪些地方，不只说「找到 0 份」', async () => {
  const words = '完全不存在的词语';
  const told = await searchKnowledge(member, words, 'all');
  assert.equal(told.isError, false, told.said);
  assert.deepEqual(told.out.matches, [], '这个词在资料里哪里都没有');
  assert.deepEqual(
    lacks(told.said, {
      '用了什么词': new RegExp(words),
      '查过公共空间': /公共空间|(全部|所有)[^。\n]{0,6}空间/,
    }),
    [],
    '回答没有说明这些事实。成员看到的回答：\n' + told.said,
  );
});

test('S08-6 在脑图目录里按名字找不到：回答写明用了什么词、查过哪些地方', async () => {
  const words = '完全不存在的脑图名';
  const told = await searchMindMaps(member, words);
  assert.deepEqual(
    lacks(told.said, {
      '用了什么词': new RegExp(words),
      '查过敏捷平台和它的哪些根': /敏捷(测试)?平台|ORBIT|COMET/,
    }),
    [],
    '回答没有说明这些事实。成员看到的回答：\n' + told.said,
  );
});

// ------------------------------------------------------------------------------------------------------------------ S08-7

test('S08-7 脑图在他本地（KityMinder 导出文件）：上传给 Hub 以后，和敏捷平台上的脑图一样开始评审，条目一样（今天已有）', async () => {
  const uploaded = await member.upload(Buffer.from(fixtureText('review-150.km.json')), 'review-150.km.json');
  const fromPlatform = await startReviewOf(member, bed, { external: 'agile:mindmap:' + DOCUMENTS.review });
  const fromFile = await startReviewOf(member, bed, { reference: uploaded });
  assert.equal(fromPlatform.isError, false, fromPlatform.text);
  assert.equal(fromFile.isError, false, fromFile.text);
  const labels = (answer: typeof fromFile): string[] => (answer.out.run?.items ?? []).map((item: { label: string }) => item.label).sort();
  assert.ok(labels(fromPlatform).length > 0, '敏捷平台上的脑图有条目');
  assert.deepEqual(labels(fromFile), labels(fromPlatform));
});

// S08-7, the mind map is a file on his own computer, in another format (an XMind file). He puts it in the workspace folder of his
// Circle; Circle finds it there, reads and analyses it with the mind-map skill's local tool, completes it from the platforms connected
// to the Hub (the defects, the requirements and the manuals that belong to it) and then compiles it as it does a mind map of the agile
// platform. The first part is on his computer (the tool of the skill, run in a scratch folder as his Circle runs it), the rest is the
// Hub: what Circle uploads and the run it starts. The same mind map as the platform's (review-150) is also written as an XMind file.
const platformMinder = (): Minder => JSON.parse(fixtureText('review-150.km.json')) as Minder;
const caseSignatures = (reading: MindmapReading | null): string[] => (reading?.cases ?? []).map((one) => [one.autoid ?? '', one.title, JSON.stringify(one.steps)].join('|')).sort();

test('S08-7 脑图在他本地或是别的格式（XMind）：放进 Circle 的 workspace 文件夹，Circle 在这个文件夹里找得到它，认出是 XMind，不是脑图的文件不算', async () => {
  const folder = await localFolder({ 'workspace/健康检查.xmind': xmindOf(NOTED_MINDMAP), 'workspace/备忘.txt': '这不是脑图' });
  try {
    const scanned = await scanWorkspace(folder, 'workspace');
    assert.equal(scanned.code, 0, '在 workspace 文件夹里找脑图：' + scanned.said.slice(0, 400));
    const found = scanned.scan?.files ?? [];
    assert.ok(found.some((one) => one.relative_path.endsWith('健康检查.xmind') && one.format === 'xmind'), '找得到这个 XMind 文件，认出它是 XMind：' + JSON.stringify(found));
    assert.ok(!found.some((one) => one.relative_path.includes('备忘')), '不是脑图的文件不算：' + JSON.stringify(found));
  } finally {
    await folder.close();
  }
});

test('S08-7 脑图在他本地或是别的格式（XMind）：Circle 读取分析，读出的用例（编号、标题、步骤、期望）和同一张脑图用 KityMinder 导出读出的一样', async () => {
  const minder = platformMinder();
  const folder = await localFolder({ 'workspace/评审.xmind': xmindOf(minder), 'workspace/评审.km.json': JSON.stringify(minder) });
  try {
    const fromXmind = await readLocalMindmap(folder, 'workspace/评审.xmind');
    const fromMinder = await readLocalMindmap(folder, 'workspace/评审.km.json');
    assert.equal(fromXmind.code, 0, '读 XMind 文件：' + fromXmind.said.slice(0, 400));
    assert.equal(fromMinder.code, 0, '读 KityMinder 文件：' + fromMinder.said.slice(0, 400));
    const expected = caseSignatures(fromMinder.reading);
    const read = caseSignatures(fromXmind.reading);
    assert.ok(expected.length > 0, '准备：KityMinder 那一份读得出用例');
    const lost = (fromMinder.reading?.cases ?? []).filter((one) => !read.includes([one.autoid ?? '', one.title, JSON.stringify(one.steps)].join('|'))).map((one) => one.title);
    assert.deepEqual(lost, [], 'KityMinder 读得出、XMind 读不出的用例（共 ' + expected.length + ' 条，XMind 读出 ' + read.length + ' 条）');
    assert.deepEqual(read, expected);
  } finally {
    await folder.close();
  }
});

test('S08-7 脑图在他本地或是别的格式（XMind）：读取分析以后，脑图里写到的缺陷和需求被挑出来，作为要对接 Hub 上的平台补全的线索', async () => {
  const folder = await localFolder({ 'workspace/健康检查.xmind': xmindOf(NOTED_MINDMAP) });
  try {
    const read = await readLocalMindmap(folder, 'workspace/健康检查.xmind');
    assert.equal(read.code, 0, '读 XMind 文件：' + read.said.slice(0, 400));
    const clues = read.reading?.platform_enrichment;
    assert.ok(clues?.defects.includes('31057'), '脑图里写着「缺陷 31057」，要列为缺陷的线索：' + JSON.stringify(clues));
    assert.ok(clues?.stories.includes('31057'), '脑图里写着「需求 31057」，要列为需求的线索：' + JSON.stringify(clues));
  } finally {
    await folder.close();
  }
});

test('S08-7 脑图在他本地或是别的格式（XMind）：读完的规整副本上传给 Hub，再和敏捷平台上的脑图一样编译：开始评审，条目一样', { timeout: 240_000 }, async () => {
  const folder = await localFolder({ 'workspace/评审.xmind': xmindOf(platformMinder()) });
  try {
    const read = await readLocalMindmap(folder, 'workspace/评审.xmind');
    assert.ok(read.normalized !== null, '读完写出了要上传的副本：' + read.said.slice(0, 400));
    const uploaded = await member.upload(read.normalized, 'review.km.json');
    const fromPlatform = await startReviewOf(member, bed, { external: 'agile:mindmap:' + DOCUMENTS.review });
    const fromFile = await startReviewWith(member, bed, uploaded, { stories: ['31057'], bugs: ['31057'] });
    assert.equal(fromPlatform.isError, false, fromPlatform.text);
    assert.equal(fromFile.isError, false, '上传 XMind 读出的副本开始评审：' + fromFile.text);
    const labels = (answer: typeof fromFile): string[] => (answer.out.run?.items ?? []).map((item: { label: string }) => item.label).sort();
    assert.ok(labels(fromPlatform).length > 0, '敏捷平台上的脑图有条目');
    const missing = labels(fromPlatform).filter((label) => !labels(fromFile).includes(label));
    assert.deepEqual(missing, [], '敏捷平台上的脑图有、XMind 这一份没有的条目（平台 ' + labels(fromPlatform).length + ' 条，XMind ' + labels(fromFile).length + ' 条）');
    assert.deepEqual(labels(fromFile), labels(fromPlatform));
  } finally {
    await folder.close();
  }
});

test('S08-7 脑图在他本地或是别的格式（XMind）：对接 Hub 上的平台，按线索补上缺陷、需求和手册，运行把它们和脑图绑在一起，和敏捷平台上的脑图一样', { timeout: 240_000 }, async () => {
  const folder = await localFolder({ 'workspace/健康检查.xmind': xmindOf(NOTED_MINDMAP) });
  try {
    const read = await readLocalMindmap(folder, 'workspace/健康检查.xmind');
    const clues = read.reading?.platform_enrichment;
    assert.ok(read.normalized !== null && clues !== undefined, '准备：读得出副本和线索：' + read.said.slice(0, 400));
    const uploaded = await member.upload(read.normalized, 'noted.km.json');
    const fromFile = await startReviewWith(member, bed, uploaded, { stories: clues.stories, bugs: clues.defects });
    const fromPlatform = await startReviewOf(member, bed, { external: 'agile:mindmap:' + DOCUMENTS.review });
    assert.equal(fromFile.isError, false, '按线索补全后开始评审：' + fromFile.text);
    assert.equal(fromPlatform.isError, false, fromPlatform.text);
    const [local, platform] = [boundBesidesSubject(fromFile), boundBesidesSubject(fromPlatform)];
    assert.deepEqual(local.sources, ['plm:bug:31057', 'plm:story:31057'], '脑图里写到的缺陷和需求绑在这次运行里：' + JSON.stringify(local.sources));
    assert.deepEqual(local, platform, '和敏捷平台上的脑图开始评审时绑的一样：缺陷、需求，和锁定的这个版本的手册、命令树');
  } finally {
    await folder.close();
  }
});

// ------------------------------------------------------------------------------------------------------------------ S08-12

// S08-12, he builds a knowledge base of his own with knowledge-flow. He uploads or picks the components, fixes the format, the content and
// the form, and the base is built: from the content and structure of an MCP system, a RAG base, plain-text documents, Circle's memory, or
// an external knowledge base. Built, he asks it in Circle like any other knowledge. A base is kept by whoever uploads it, and is his own
// until it is set to general. The way to build is the knowledge-flow workflow (one run whose subject is the definition of the base and
// whose originals are the documents it rests on); what the Hub then holds for him is read through the standard MCP resources
// (circle-flow://), and the question goes through the tool every other knowledge is asked with (get_nodes, by words). The scene is
// one Hub with that workflow, the member who builds, another member and the administrator (support/knowledge-flow.ts).
let flowScene: Promise<FlowScene> | null = null;
const flows = (): Promise<FlowScene> => (flowScene ??= openFlowScene(cleanups, postgres));
let flowSerial = 0;
const nextFlowId = (what: string): string => 'kb-' + what + '-' + ++flowSerial;

/** He builds a base of this kind from the three documents; the run that was started and the id of the base. */
async function buildBase(scene: FlowScene, kind: FlowKind, by: Person = scene.maintainer, documents: readonly string[] = scene.documents.map((one) => one.reference)) {
  const id = nextFlowId(kind.replaceAll('_', '-'));
  const built = await buildFlow(by, flowDefinition(kind, { id, maintainer: by.user.user.id, references: [...documents] }), documents);
  return { id, built };
}

test('S08-12 他想搭一个自己的知识库：用 knowledge-flow 上传三份纯文本文档、定下格式内容形式，建好以后在他自己的知识库列表里，读得到他定的内容，维护的人是他', { timeout: 240_000 }, async () => {
  const scene = await flows();
  const { id, built } = await buildBase(scene, 'plain_text');
  assert.equal(built.isError, false, '开始搭这个知识库：' + built.text);
  assert.ok((await flowsOf(scene, scene.maintainer)).includes(id), '建好以后，他自己的知识库列表里有它（' + id + '）');
  const read = await readFlow(scene, scene.maintainer, id);
  assert.ok(read.definition !== null, '他读得到这个知识库：' + read.refused);
  const kept = JSON.stringify(read.definition);
  for (const document of scene.documents) assert.ok(kept.includes(document.reference), '他选的这份文档在里面：' + document.name);
  assert.equal(read.definition.maintainer, scene.maintainer.user.user.id, '谁上传谁维护：维护的人是他');
});

for (const one of FLOW_KINDS) {
  test('S08-12 他想搭一个自己的知识库：可以' + one.words + '，建好以后在他自己的知识库列表里，内容来源写的就是他选的这一种', { timeout: 240_000 }, async () => {
    const scene = await flows();
    const { id, built } = await buildBase(scene, one.kind);
    assert.equal(built.isError, false, '开始搭这个知识库：' + built.text);
    assert.ok((await flowsOf(scene, scene.maintainer)).includes(id), '建好以后，他自己的知识库列表里有它（' + id + '）');
    const read = await readFlow(scene, scene.maintainer, id);
    assert.ok(read.definition !== null, '他读得到这个知识库：' + read.refused);
    assert.ok(JSON.stringify(read.definition).includes('"kind":"' + one.kind + '"'), '写的是他选的这一种来源：' + JSON.stringify(read.definition));
  });
}

test('S08-12 他想搭一个自己的知识库：建好以后在 Circle 里和别的知识一样问，按词问一个只有这三份文档答得了的问题，找得到文档里的原话，Hub 核对得了这句引用', { timeout: 240_000 }, async () => {
  const scene = await flows();
  const { built } = await buildBase(scene, 'plain_text');
  assert.equal(built.isError, false, '开始搭这个知识库：' + built.text);
  const found = await searchKnowledge(scene.maintainer.circle, FLOW_QUESTION.words, 'all');
  assert.equal(found.isError, false, found.said);
  assert.ok((found.out.matches ?? []).length >= 1 && found.said.includes(FLOW_QUESTION.sentence), '问「' + FLOW_QUESTION.words + '」，要找得到文档里的这句原话。他看到的回答：\n' + found.said);
  const quoted = await scene.maintainer.circle.call('resolve_reference', { run: built.out.run!.run, text: FLOW_QUESTION.sentence });
  assert.notEqual(quoted.out.resolution, 'unresolved', 'Hub 核对这句引用，要核对得到文档里的原文：' + quoted.text);
});

test('S08-12 他搭的知识库是他自己的：另一位成员和管理员的知识库列表里没有它，读不到它的定义，按词问也问不出它的内容', { timeout: 240_000 }, async () => {
  const scene = await flows();
  const { id, built } = await buildBase(scene, 'plain_text');
  assert.equal(built.isError, false, '开始搭这个知识库：' + built.text);
  assert.ok((await flowsOf(scene, scene.maintainer)).includes(id), '先要他自己看得到它（' + id + '）');
  for (const [who, person] of [['另一位成员', scene.other], ['管理员', scene.admin]] as const) {
    assert.ok(!(await flowsOf(scene, person)).includes(id), who + '的知识库列表里没有它');
    const read = await readFlow(scene, person, id);
    assert.equal(read.definition, null, who + '读不到它的定义：' + JSON.stringify(read.definition));
    const found = await searchKnowledge(person.circle, FLOW_QUESTION.words, 'all');
    assert.ok(!found.said.includes(FLOW_QUESTION.sentence), who + '按词问，问不出他的文档里的话：' + found.said);
  }
});

test('S08-12 谁上传谁维护：别人不能替他建库，也不能占用或改他已经建好的库', { timeout: 240_000 }, async () => {
  const scene = await flows();
  const mine = await buildBase(scene, 'plain_text');
  assert.equal(mine.built.isError, false, '开始搭这个知识库：' + mine.built.text);
  const before = await readFlow(scene, scene.maintainer, mine.id);
  assert.ok(before.definition !== null, '先要他自己读得到它：' + before.refused);
  // the other member has a document of his own and builds a base of his own: that works
  const theirs = await scene.other.circle.upload(Buffer.from('# 别人的文档\n\n合成别人的备忘。\n'), 'other.md', 'text/markdown');
  const own = await buildBase(scene, 'plain_text', scene.other, [theirs]);
  assert.equal(own.built.isError, false, '别的成员搭他自己的库：' + own.built.text);
  assert.ok((await flowsOf(scene, scene.other)).includes(own.id), '先要别的成员看得到他自己搭的库');
  // he names the first member as the maintainer of a new base, and writes the id of the first member's base as his own
  const named = nextFlowId('named');
  await buildFlow(scene.other, flowDefinition('plain_text', { id: named, maintainer: scene.maintainer.user.user.id, references: [theirs] }), [theirs]);
  await buildFlow(scene.other, flowDefinition('plain_text', { id: mine.id, maintainer: scene.other.user.user.id, references: [theirs] }), [theirs]);
  const listed = await flowsOf(scene, scene.maintainer);
  assert.ok(!listed.includes(named), '写他当维护者的库，没有变成他维护的库：' + JSON.stringify(listed));
  const after = await readFlow(scene, scene.maintainer, mine.id);
  assert.deepEqual(after.definition, before.definition, '他已经建好的库没有被改');
});

// S08-12, the document he uploads to build his own knowledge base on, the original itself (the knowledge-flow workflow that would build the base on
// it is not needed here). The page: he builds a base of his own, "谁上传就由谁负责维护", and a base is shared with everybody only when it is set to
// general. What an upload is read through: the tool every original is read with (get_nodes by its reference), the console's page of an original by
// its digest, and the command that exports an original. The scene is the one of S08-11 (a Hub with a member and another member). Tested: he reads
// his own document; another member does not. Not tested: whether the administrator may read it. The page says "管理员也看不到" of what he asks and
// is told (S08-11) and does not say it of the documents of his own base.
const UPLOADED = { name: 'my-base.md', words: '合成他自己上传的知识库文档：重传间隔上限是 8192 毫秒' } as const;
let uploadedOnce: Promise<{ q: QuestionStory; reference: string; sha256: string }> | null = null;
/** He uploads a plain-text document for his own knowledge base: its reference, and the digest the Hub files it under. */
const uploadedByHim = (): Promise<{ q: QuestionStory; reference: string; sha256: string }> =>
  (uploadedOnce ??= (async () => {
    const q = await questions();
    const reference = await q.asker.circle.upload(Buffer.from('# 他的知识库文档\n\n' + UPLOADED.words + '。\n'), UPLOADED.name, 'text/markdown');
    return { q, reference, sha256: reference.replace(/^src:/, '').split('/')[0]! };
  })());
/** The pages of the console about an original nobody has a run of: the page of the source by its digest. */
const NO_RUN = 'run_00000000000000000000000000';

test('S08-12 他搭自己的知识库，上传的文档是他自己的：他自己按引用读得到，内容一字不差', { timeout: 240_000 }, async () => {
  const { q, reference } = await uploadedByHim();
  const read = await readOriginal(q.asker.circle, reference);
  assert.equal(read.isError, false, read.said);
  assert.ok(read.said.includes(UPLOADED.words), '读到的是他上传的内容：' + read.said);
});

test('S08-12 他搭自己的知识库，上传的文档是他自己的：另一位成员按引用读不到，在控制台打不开，用他的令牌导不出原件', { timeout: 240_000 }, async () => {
  const { q, reference, sha256 } = await uploadedByHim();
  const told = await readOriginal(q.other.circle, reference);
  assert.equal(told.isError, true, '另一位成员读到了他上传的文档：\n' + told.said);
  assert.ok(!told.said.includes(UPLOADED.words), '回答里没有内容：\n' + told.said);
  const web = await consoleViewOfRun(await q.story.console(q.other.user), NO_RUN, sha256);
  assert.ok(!web.text.includes(UPLOADED.words), '另一位成员在控制台读到了他上传的文档');
  const exported = await exportOriginal(q.story, sha256, { token: q.other.user.token });
  assert.ok(exported.bytes === null || !exported.bytes.includes(UPLOADED.words), '另一位成员用 original export 导出了他上传的文档');
});

// The page also says the administrator can set a base to "only for myself" or to general, and a general base is used by everyone.
// Read: "only for myself" is the base as it is when built, the maintainer's own (decision: personal); general is shared by everybody. The
// administrator decides with `circle-hub knowledge flow-set` or on the console page of the bases members built; what the member and the
// others see afterwards is read the way they read any knowledge: the list of knowledge bases, the definition of one, the question by words.
// The scene is a Hub of its own, so that a base made general here is not seen by the tests above.
let decidingScene: Promise<FlowScene> | null = null;
const deciding = (): Promise<FlowScene> => (decidingScene ??= openFlowScene(cleanups, postgres));

type Who = '维护人' | '另一位成员' | '管理员';
type Uses = Record<Who, { listed: boolean; reads: boolean; asks: boolean }>;
/** Who can read the base now: for each person, whether the base is in his list, whether he reads its definition and whether the question by words finds its text. */
async function whoUses(scene: FlowScene, id: string): Promise<Uses> {
  const result = {} as Uses;
  for (const [who, person] of [['维护人', scene.maintainer], ['另一位成员', scene.other], ['管理员', scene.admin]] as const) {
    const found = await searchKnowledge(person.circle, FLOW_QUESTION.words, 'all');
    result[who] = { listed: (await flowsOf(scene, person)).includes(id), reads: (await readFlow(scene, person, id)).definition !== null, asks: found.said.includes(FLOW_QUESTION.sentence) };
  }
  return result;
}
const only = (who: Who): Uses => {
  const uses = (yes: boolean) => ({ listed: yes, reads: yes, asks: yes });
  return { 维护人: uses(who === '维护人'), 另一位成员: uses(false), 管理员: uses(false) };
};
const everybody: Uses = { 维护人: { listed: true, reads: true, asks: true }, 另一位成员: { listed: true, reads: true, asks: true }, 管理员: { listed: true, reads: true, asks: true } };

test('S08-12 管理员看得到成员建了哪些知识库：他的列表里有这个库，写着是谁建的，看不到库里的内容；别的成员用这条命令看不到它', { timeout: 240_000 }, async () => {
  const scene = await deciding();
  const { id, built } = await buildBase(scene, 'plain_text');
  assert.equal(built.isError, false, '开始搭这个知识库：' + built.text);
  const listed = await listFlowsAs(scene, scene.admin.user);
  assert.equal(listed.run.code, 0, '管理员列出成员建的知识库：' + listed.run.text);
  const line = listed.lines.find((one) => one.includes(id));
  assert.ok(line !== undefined, '列表里有这个库（' + id + '）：\n' + listed.lines.join('\n'));
  assert.ok(line.includes(scene.maintainer.user.user.name), '写着是谁建的（' + scene.maintainer.user.user.name + '）：' + line);
  assert.ok(!listed.lines.join('\n').includes(FLOW_QUESTION.sentence), '管理员读不到库里的内容：\n' + listed.lines.join('\n'));
  const asOther = await listFlowsAs(scene, scene.other.user);
  assert.ok(!asOther.lines.some((one) => one.includes(id)), '另一位成员用这条命令也列出了他的库：\n' + asOther.lines.join('\n'));
  // a member who writes the administrator's name into the command is still the member his token says
  const posing = await listFlowsAs(scene, scene.other.user, scene.admin.user.user.name);
  assert.ok(!posing.lines.some((one) => one.includes(id)), '另一位成员在命令里写上管理员的名字，也列出了他的库：\n' + posing.lines.join('\n'));
});

test('S08-12 管理员把它设成通用：另一位成员和管理员的知识库列表里都有它，读得到它，按词问得到文档里的原话，大家共享使用', { timeout: 240_000 }, async () => {
  const scene = await deciding();
  const { id, built } = await buildBase(scene, 'plain_text');
  assert.equal(built.isError, false, '开始搭这个知识库：' + built.text);
  assert.deepEqual(await whoUses(scene, id), only('维护人'), '没有决定以前，它是他自己的');
  try {
    const decided = await decideFlow(scene, id, 'public');
    assert.equal(decided.code, 0, '管理员设成通用：' + decided.text);
    assert.deepEqual(await whoUses(scene, id), everybody, '设成通用以后，大家都列得出它、读得到它、问得出它的内容');
  } finally {
    await decideFlow(scene, id, 'personal');
  }
});

test('S08-12 管理员把它设回只给自己用：另一位成员马上读不到、问不出，维护人自己照常用', { timeout: 240_000 }, async () => {
  const scene = await deciding();
  const { id, built } = await buildBase(scene, 'plain_text');
  assert.equal(built.isError, false, '开始搭这个知识库：' + built.text);
  try {
    assert.equal((await decideFlow(scene, id, 'public')).code, 0, '先设成通用');
    assert.deepEqual(await whoUses(scene, id), everybody, '准备：设成通用以后大家都用得到');
  } catch (error) {
    await decideFlow(scene, id, 'personal');
    throw error;
  }
  const back = await decideFlow(scene, id, 'personal');
  assert.equal(back.code, 0, '管理员设回只给自己用：' + back.text);
  assert.deepEqual(await whoUses(scene, id), only('维护人'), '设回以后，只有维护人用得到它');
});

test('S08-12 通用的知识库还是他维护的：维护人没有变，别的成员改不了它', { timeout: 240_000 }, async () => {
  const scene = await deciding();
  const mine = await buildBase(scene, 'plain_text');
  assert.equal(mine.built.isError, false, '开始搭这个知识库：' + mine.built.text);
  try {
    assert.equal((await decideFlow(scene, mine.id, 'public')).code, 0, '管理员设成通用');
    const before = await readFlow(scene, scene.maintainer, mine.id);
    assert.equal(before.definition?.maintainer, scene.maintainer.user.user.id, '谁上传谁维护：设成通用以后，维护的人还是他：' + JSON.stringify(before.definition));
    // another member, who can now read it, writes a base under the same id and names himself as its maintainer
    const theirs = await scene.other.circle.upload(Buffer.from('# 别人的文档\n\n合成别人的备忘。\n'), 'other-general.md', 'text/markdown');
    await buildFlow(scene.other, flowDefinition('plain_text', { id: mine.id, maintainer: scene.other.user.user.id, references: [theirs] }), [theirs]);
    const after = await readFlow(scene, scene.maintainer, mine.id);
    assert.deepEqual(after.definition, before.definition, '他的库没有被别人改');
    const seen = await readFlow(scene, scene.other, mine.id);
    assert.equal(seen.definition?.maintainer, scene.maintainer.user.user.id, '别的成员读到的，维护人仍然是他：' + JSON.stringify(seen.definition));
    assert.ok((await flowsOf(scene, scene.maintainer)).includes(mine.id), '他自己的列表里仍然有它');
  } finally {
    await decideFlow(scene, mine.id, 'personal');
  }
});

test('S08-12 通用的知识库他还能维护：他加一份文档，大家按词问到的就有新的内容，它还是通用的', { timeout: 240_000 }, async () => {
  const scene = await deciding();
  const mine = await buildBase(scene, 'plain_text');
  assert.equal(mine.built.isError, false, '开始搭这个知识库：' + mine.built.text);
  try {
    assert.equal((await decideFlow(scene, mine.id, 'public')).code, 0, '管理员设成通用');
    const added = { words: '重传间隔上限', sentence: '合成新增文档：重传间隔上限是 8192 毫秒。' };
    assert.ok(!(await searchKnowledge(scene.other.circle, added.words, 'all')).said.includes(added.sentence), '准备：新文档还没有加，别的成员问不到它');
    const reference = await scene.maintainer.circle.upload(Buffer.from('# 新增\n\n' + added.sentence + '\n'), 'added-by-maintainer.md', 'text/markdown');
    const references = [...scene.documents.map((one) => one.reference), reference];
    const rebuilt = await buildFlow(scene.maintainer, flowDefinition('plain_text', { id: mine.id, maintainer: scene.maintainer.user.user.id, references }), references);
    assert.equal(rebuilt.isError, false, '维护人改自己的库：' + rebuilt.text);
    const found = await searchKnowledge(scene.other.circle, added.words, 'all');
    assert.ok(found.said.includes(added.sentence), '另一位成员按词问，问得到维护人新加的内容：\n' + found.said);
    assert.deepEqual(await whoUses(scene, mine.id), everybody, '改过以后它还是通用的，大家都用得到');
  } finally {
    await decideFlow(scene, mine.id, 'personal');
  }
});

test('S08-12 要由管理员来决定：维护人自己想把它设成通用被拒绝，别的成员也一样，它仍然只有维护人用得到', { timeout: 240_000 }, async () => {
  const scene = await deciding();
  const { id, built } = await buildBase(scene, 'plain_text');
  assert.equal(built.isError, false, '开始搭这个知识库：' + built.text);
  for (const [who, person] of [['维护人自己', scene.maintainer], ['另一位成员', scene.other]] as const) {
    const tried = await decideFlow(scene, id, 'public', person.user);
    assert.notEqual(tried.code, 0, who + '用命令把它设成通用，被接受了：\n' + tried.text);
  }
  assert.deepEqual(await whoUses(scene, id), only('维护人'), '被拒绝以后，它仍然只有维护人用得到');
});

test('S08-12 维护人在定义里写了通用，只是提出申请：管理员没有决定以前，别的成员读不到、问不出', { timeout: 240_000 }, async () => {
  const scene = await deciding();
  const id = nextFlowId('asks-public');
  const built = await buildFlow(scene.maintainer, flowDefinition('plain_text', { id, maintainer: scene.maintainer.user.user.id, references: scene.documents.map((one) => one.reference), visibility: 'public' }), scene.documents.map((one) => one.reference));
  assert.equal(built.isError, false, '开始搭这个知识库：' + built.text);
  assert.deepEqual(await whoUses(scene, id), only('维护人'), '他在定义里写了通用，管理员还没有决定，它仍然只有他自己用');
});

test('S08-12 管理员在控制台上也能决定：控制台上列着成员建的知识库和维护的人，按这个库的表单设成通用以后，另一位成员读得到它', { timeout: 240_000 }, async () => {
  const scene = await deciding();
  const { id, built } = await buildBase(scene, 'plain_text');
  assert.equal(built.isError, false, '开始搭这个知识库：' + built.text);
  try {
    const { page, done } = await decideFlowOnConsole(scene, id, 'public');
    assert.equal(page.status, 200, '管理员打开这一页：' + page.status);
    assert.ok(page.body.includes(id) && page.body.includes(scene.maintainer.user.user.name), '页上列着这个库和维护的人');
    assert.ok(!page.body.includes(FLOW_QUESTION.sentence), '页上看不到库里的内容');
    assert.ok(done !== null, '页上有这个库的表单');
    assert.equal(done!.status, 200, '表单被接受：' + done!.status + ' ' + done!.body.slice(0, 300));
    assert.deepEqual(await whoUses(scene, id), everybody, '在控制台设成通用以后，大家都用得到');
  } finally {
    await decideFlow(scene, id, 'personal');
  }
});

test('S08-12 控制台上的这一页是管理员的：成员的控制台上没有它，他照样提交那个表单也不起作用，库仍然只有维护人用得到', { timeout: 240_000 }, async () => {
  const scene = await deciding();
  const { id, built } = await buildBase(scene, 'plain_text');
  assert.equal(built.isError, false, '开始搭这个知识库：' + built.text);
  const adminPage = await flowsPageAs(scene, scene.admin.user);
  const form = decisionFormOf(adminPage, id);
  assert.ok(form !== null, '准备：管理员的页上有这个库的表单');
  for (const [who, person] of [['维护人', scene.maintainer], ['另一位成员', scene.other]] as const) {
    const page = await flowsPageAs(scene, person.user);
    assert.ok(page.status !== 200 || !page.body.includes(id), who + '在自己的控制台上看到了这个库的页：' + page.status);
    await pressDecisionAs(scene, person.user, form!.action, id, 'public');
  }
  assert.deepEqual(await whoUses(scene, id), only('维护人'), '没有人能越过管理员：它仍然只有维护人用得到');
});

// ------------------------------------------------------------------------------------------------------------------ S08-13

// S08-13: a manual (or a command tree) is edited on the document server. The next time it is used it is the new one, without an
// administrator syncing, and only the documents that changed are read again; what an earlier conclusion cited is still there to
// look up. The story: a version is answerable (today's way, an administrator's sync and seeding, is in makeVersionAnswerable), the
// member asks once and what the answer cites is kept; then one of the manuals is edited on the document server (its sentence and
// its length, so its revision, change; the other manual and the command tree do not) and nobody syncs; the member asks again.
interface ManualEdited {
  circle: McpClient;
  firstRead: VersionRead;
  secondRead: VersionRead;
  /** What the stubs were asked after the edit, for each original: all GETs and the GETs for the whole document. */
  requests: Array<{ name: string; path: string; gets: number; whole: number }>;
}
let manualEdit: Promise<ManualEdited> | null = null;
const editedManual = (): Promise<ManualEdited> =>
  (manualEdit ??= (async () => {
    const bed = await openUnsyncedBed(cleanups, postgres);
    const { circle } = await memberOf(bed, 'synthetic-member-b', ['case-location', 'source-read']);
    await makeVersionAnswerable(bed, bed.site.RELEASED);
    const first = await askVersion(circle, { build: bed.site.RELEASED });
    const firstRoot = (first.out.run as { root?: string } | undefined)?.root;
    assert.ok(!first.isError && firstRoot, '准备：版本可问以后，第一次问就得到回答。成员看到的回答：\n' + first.said);
    const firstRead = await readWholeVersion(circle, firstRoot);
    assert.ok(firstRead.said.includes(LINE_MANUALS.cli.sentence), '准备：第一次的回答里有命令手册里的话\n' + firstRead.said.slice(0, 1200));
    forgetRequests(bed);
    editCommandManual(bed);
    const second = await askVersion(circle, { build: bed.site.RELEASED });
    const secondRoot = (second.out.run as { root?: string } | undefined)?.root;
    assert.ok(!second.isError && secondRoot, '改了以后再问，也得到回答。成员看到的回答：\n' + second.said);
    const secondRead = await readWholeVersion(circle, secondRoot);
    const requests = (await originalsOf(bed)).map((original) => ({ name: original.name, path: original.path, gets: downloads(original.stub, original.path), whole: downloads(original.stub, original.path, { unconditional: true }) }));
    return { circle, firstRead, secondRead, requests };
  })());

test('S08-13 手册在文档服务器上改了：没有人执行同步，下一次问到的就是改过以后的内容', { timeout: 240_000 }, async () => {
  const story = await editedManual();
  assert.deepEqual(
    lacksText(story.secondRead.said, { '改过以后命令手册里的话': CLI_MANUAL_EDITED }),
    [],
    '改了以后再问，没有拿到新的内容；回答里的命令手册那句话：\n' + (story.secondRead.entries.filter((entry) => entry.path === '/commands/widget/health/interval').map((entry) => entry.statement).join('\n') || story.secondRead.said.slice(0, 800)),
  );
  assert.ok(!story.secondRead.said.includes(LINE_MANUALS.cli.sentence), '改过以后，回答里不该还有改之前的那句话');
});

test('S08-13 手册在文档服务器上改了：Hub 这一次只重新下载了改过的那一份，没改的没有重新下载', { timeout: 240_000 }, async () => {
  const story = await editedManual();
  const edited = story.requests.find((request) => request.path === LINE_MANUALS.cli.path)!;
  assert.ok(edited.gets >= 1, '改过的那份（' + edited.name + '）要重新读一次，文档服务器收到的请求：' + edited.gets);
  const again = story.requests.filter((request) => request.path !== LINE_MANUALS.cli.path && request.whole > 0).map((request) => request.name + ' 又被下载了 ' + request.whole + ' 次');
  assert.deepEqual(again, [], '没改的原件不该重新下载');
});

test('S08-13 手册改了以后，以前的结论引用的原文还读得回改之前的内容（今天已有）', { timeout: 240_000 }, async () => {
  const story = await editedManual();
  const before = story.firstRead.entries.find((entry) => entry.statement === LINE_MANUALS.cli.sentence);
  assert.ok(before, '改之前的回答里引用过命令手册里的那句话');
  const unreadable: string[] = [];
  for (const entry of story.firstRead.entries) {
    const back = await readOriginal(story.circle, entry.reference);
    if (back.isError || !back.said.includes(entry.statement)) unreadable.push(entry.path + ' ' + entry.reference.slice(0, 48));
  }
  assert.deepEqual(unreadable, [], '改之前引用过的这些原文读不回来');
});

// ------------------------------------------------------------------------------------------------------------------ S08-11

let question: Promise<QuestionStory> | null = null;
/** The one story of the case, told once: a member reads a page of the document store, asks in his own words, keeps a statement. */
const questions = (): Promise<QuestionStory> => (question ??= openQuestionStory(cleanups, postgres));

test('S08-11 他问到的内容和保存下来的结果，他自己读得到（今天已有）', { timeout: 240_000 }, async () => {
  const q = await questions();
  const original = await readOriginal(q.asker.circle, q.reference);
  assert.equal(original.isError, false, original.said);
  assert.ok(original.said.includes(ANSWER_PAGE.words), '读得到他问到的页面：' + original.said);
  const kept = await readOriginal(q.asker.circle, q.saved.reference);
  assert.equal(kept.isError, false, kept.said);
  assert.ok(kept.said.includes(ANSWER_PAGE.words), '读得到他保存的结果：' + kept.said);
  const found = await searchKnowledge(q.asker.circle, '并发连接数', 'all');
  assert.ok((found.out.matches ?? []).length >= 1, '在资料里按词找得到他保存的结果：' + found.said);
});

test('S08-11 另一位普通成员读不到他问到的内容，也读不到他保存的结果（今天已有）', { timeout: 240_000 }, async () => {
  const q = await questions();
  for (const [what, reference] of [['他问到的页面', q.reference], ['他保存的结果', q.saved.reference]] as const) {
    const told = await readOriginal(q.other.circle, reference);
    assert.equal(told.isError, true, what + '：别的成员读不到\n' + told.said);
    assert.ok(!told.said.includes(ANSWER_PAGE.words), what + '：回答里没有内容\n' + told.said);
  }
  const found = await searchKnowledge(q.other.circle, '并发连接数', 'all');
  assert.deepEqual(found.out.matches, [], '别的成员在资料里按词找不到：' + found.said);
  const web = await consoleViewOfRun(await q.story.console(q.other.user), q.run, q.sha256);
  assert.equal(web.status, 404, '别的成员在控制台打不开这次运行');
  assert.ok(!web.text.includes(ANSWER_PAGE.words), '控制台上也没有内容');
});

test('S08-11 管理员通过 MCP 读不到他问到的内容', { timeout: 240_000 }, async () => {
  const q = await questions();
  const told = await readOriginal(q.admin.circle, q.reference);
  assert.equal(told.isError, true, '管理员也读不到他问到的页面。管理员读到的回答：\n' + told.said);
  assert.ok(!told.said.includes(ANSWER_PAGE.words), '回答里没有内容\n' + told.said);
});

test('S08-11 管理员在控制台看不到他问到的内容：任务页和它链到的原件页上都没有', { timeout: 240_000 }, async () => {
  const q = await questions();
  const web = await consoleViewOfRun(await q.story.console(q.admin.user), q.run, q.sha256);
  assert.ok(!web.text.includes(ANSWER_PAGE.words), '管理员在控制台读到了他问到的内容（共读了 ' + web.pages + ' 个页面）');
});

test('S08-11 管理员在命令行读不到他问到的内容：导出原件、显示运行都没有', { timeout: 240_000 }, async () => {
  const q = await questions();
  const exported = await exportOriginal(q.story, q.sha256);
  assert.ok(exported.bytes === null || !exported.bytes.includes(ANSWER_PAGE.words), '管理员用 original export 导出了他问到的内容');
  const shown = await q.story.circleHub(['run', 'show', q.run, '--json']);
  assert.ok(!shown.text.includes(ANSWER_PAGE.words), 'circle-hub run show 显示了他问到的内容');
});

test('S08-11 管理员读不到他保存在自己空间里的结果，也找不到它（今天已有）', { timeout: 240_000 }, async () => {
  const q = await questions();
  const told = await readOriginal(q.admin.circle, q.saved.reference);
  assert.equal(told.isError, true, told.said);
  assert.ok(!told.said.includes(ANSWER_PAGE.words), told.said);
  const found = await searchKnowledge(q.admin.circle, '并发连接数', 'all');
  assert.deepEqual(found.out.matches, [], found.said);
});

test('S08-11 管理员仍看得到谁在什么时候调用了什么，但调用记录里没有内容（今天已有）', { timeout: 240_000 }, async () => {
  const q = await questions();
  const log = await exportCallLog(q.story, { user: q.asker.user.user.name });
  assert.equal(log.command.code, 0, log.command.text);
  const started = log.lines.find((line) => line.tool === 'start_run' && line.run === q.run);
  assert.ok(started, '调用记录里有他开始这次运行的那一行：\n' + log.command.text);
  assert.equal(started.user, q.asker.user.user.id, '记着是谁');
  assert.ok(!Number.isNaN(Date.parse(started.at)), '记着什么时候：' + started.at);
  assert.ok(log.lines.some((line) => line.tool === 'get_nodes'), '他按词找的那次调用也记着');
  assert.ok(!log.command.text.includes(ANSWER_PAGE.words), '调用记录里没有他问到的内容');
  assert.ok(!log.command.text.includes(QUESTION_WORDS), '调用记录里没有他自己的提问');
  const web = await q.story.console(q.admin.user);
  const records = await web.get('/console/records?user=' + q.asker.user.user.name);
  assert.equal(records.status, 200);
  const shown = pageText(records.body);
  assert.match(shown, /synthetic-member-a[^|]{0,40}start_run/, '控制台的记录页一行写着是谁调用了什么：' + shown.slice(0, 600));
  assert.match(shown, /\d{1,2}:\d{2}/, '写着什么时候');
  assert.ok(!records.body.includes(ANSWER_PAGE.words) && !records.body.includes(QUESTION_WORDS), '记录页上没有内容，也没有他自己的提问');
  const listing = await web.get('/console/runs');
  assert.equal(listing.status, 200);
  assert.ok(listing.body.includes(q.run) && listing.body.includes('synthetic-member-a'), '控制台的任务列表写着是谁的运行');
  assert.ok(!listing.body.includes(ANSWER_PAGE.words), '任务列表里没有内容');
});

test('S08-11 他确认后分享到公共空间，别人才读得到分享的这条（今天已有）', { timeout: 240_000 }, async () => {
  const q = await questions();
  assert.equal((await readOriginal(q.other.circle, q.saved.reference)).isError, true, '分享以前别人读不到');
  assert.deepEqual((await searchKnowledge(q.other.circle, '并发连接数', 'team')).out.matches, [], '分享以前别人在公共空间里找不到');
  const shared = await shareAnswer(q.asker.circle, q.saved);
  assert.equal(shared.isError, false, shared.said);
  assert.ok(shared.shared !== null, '分享给了公共空间的一个位置：' + shared.said);
  const read = await readOriginal(q.other.circle, shared.shared);
  assert.equal(read.isError, false, read.said);
  assert.ok(read.said.includes(ANSWER_PAGE.words), '分享以后别人读得到：' + read.said);
  assert.ok(((await searchKnowledge(q.other.circle, '并发连接数', 'team')).out.matches ?? []).length >= 1, '分享以后别人在公共空间里找得到');
});
