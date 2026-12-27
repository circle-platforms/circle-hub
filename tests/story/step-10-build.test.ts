// Story step 10, "按提示搭好跳板机、路由器和设备" (only when he chose to build a new environment instead of connecting an
// existing one). Written from the owner's target page, not from the code.
//
// The step itself is physical work in a machine room: a person fits the jump host, the router and the devices, wires them and
// sets their addresses. Circle and the Hub take no part in the wiring. What the Hub gives him is knowledge: the Hub's own
// documentation skill ("Hub 的文档技能", loaded into Circle), from which Circle answers what he asks. These tests have no model,
// so they ask what Circle is given: a member who has been assigned nothing, has no run and holds no environment reads the skill
// through list_task_packs and get_nodes, and what he reads must hold the facts each situation of the page needs.
// The answer the page promises for the devices he really has (S10-1: which original cases can be compiled) is computed by the automation
// platform (its bed/match tool) and tested there.
//
// The words of the documentation skill are checked in this file for the other steps too: what step 08 (S08-1, he asks how to add a user,
// connect PLM, build and connect a test environment) and step 09 (S09-1, how the component is reached) need of it.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-10-build.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import type { McpClient } from '../acceptance/support/mcp.ts';
import { HOSTED_ID, noComponent, readDiscovery } from './support/hosted-component.ts';
import { loadHubDoc, platformTools, readDocFile, sectionsUnder, type HubDoc } from './support/hub-doc.ts';
import { lacks, openStoryHub, type StoryHub } from './support/story-hub.ts';

let postgres: TemporaryPostgres;
let story: StoryHub;
let circle: McpClient;
let loaded: Promise<HubDoc> | null = null;

before(
  async () => {
    postgres = await startPostgres();
    story = await openStoryHub({ postgres, packs: [] });
    // A member with nothing assigned: no workflow, no run, no environment.
    circle = await story.mcp(await story.member('synthetic-member-a', []));
  },
  { timeout: 120_000 },
);

after(async () => {
  await story?.close();
  await postgres?.stop();
});

/** What this member's Circle reads from the skill (once for the file). */
const hubDoc = (): Promise<HubDoc> => (loaded ??= loadHubDoc(circle));

/** The kinds of device of the page's example environment (step 09): the jump host, the devices under test, the router, the client, the server. */
const DEVICES: Record<string, RegExp> = {
  跳板机: /跳板机/,
  被测设备: /被测设备|load-balancer|负载均衡|\blb\d*\b/,
  路由器: /路由器|router/,
  客户端: /客户端|client/,
  服务器: /服务端|服务器|server/,
};
/** The kinds a wiring line may connect a device to: those above and the console. */
const KINDS: Record<string, RegExp> = { ...DEVICES, 控制台: /控制台|console/ };

/** The reference document that is about building an environment: the one with a part on wiring and a part on addresses. */
async function buildGuide(): Promise<{ path: string; text: string; wiring: string; addressing: string }> {
  const doc = await hubDoc();
  for (const [path, text] of Object.entries(doc.files)) {
    const wiring = sectionsUnder(text, /接线|连线|线怎么接/).join('\n');
    const addressing = sectionsUnder(text, /地址|网段|\bIP\b/).join('\n');
    if (wiring !== '' && addressing !== '') return { path, text, wiring, addressing };
  }
  assert.fail('文档技能里没有讲搭环境的文档：没有哪一份既有接线一节，又有地址一节。技能入口写到的文档：' + Object.keys(doc.files).join('、'));
}

/** What the skill says about the jump host: every part under a heading that names it. */
async function jumpHostText(): Promise<string> {
  const doc = await hubDoc();
  const parts = Object.values(doc.files).flatMap((text) => sectionsUnder(text, /跳板机/));
  assert.ok(parts.length > 0, '文档技能里没有哪一节的标题讲跳板机');
  return parts.join('\n');
}

// ------------------------------------------------------------------------------------------------------------------ S08-1, S09-1

test('S08-1 Circle 载入 Hub 自带的文档技能，查到确认再回答：技能的说明要求先读文档再回答，文档里没有写的直说没有写，不编', async () => {
  const doc = await hubDoc();
  assert.deepEqual(
    lacks(doc.entry, {
      '回答前先读文档': /Read before answering[\s\S]{0,500}verbatim[\s\S]{0,300}training memory/,
      '用 get_nodes 读文档': /call `get_nodes`[\s\S]{0,240}references\/[A-Za-z0-9._-]+\.md/,
      '文档里没有写的直说没有写': /随身文档未记载该项/,
      '不编': /(invent|fabricate)[\s\S]{0,500}guess/,
    }),
    [],
    '技能的说明没有要求这些。Circle 读到的说明：\n' + doc.entry,
  );
});

test('S08-1 S09-1 他问的是通用组件怎么用：文档里写明怎么加 Hub 用户、怎么连 PLM、怎么搭和接自动化测试环境，写到的 bed 工具自动化平台上都有；也写明组件的地址、怎么列出和登记环境', async () => {
  const doc = await hubDoc();
  const found = await readDiscovery(story.hub);
  const entry = found.components.find((component) => component.id === HOSTED_ID);
  assert.ok(entry !== undefined, noComponent(found));
  const path = new URL(entry.endpoint).pathname;
  assert.deepEqual(
    [
      ...lacks(doc.all, {
        '建账号的命令（circle-hub user create）': /circle-hub\s+user\s+create/,
        '让用户连上 Hub 的办法（登录后确认连接）': /重新登录，再确认连接/,
        '让用户连上 Hub 的办法（令牌）': /token\s+issue/,
        'PLM 的接入命令（resource add plm）': /resource\s+add\s+plm\b/,
        'PLM 的登录地址和数据地址': /plm-oauth[\s\S]*plm-api|plm-api[\s\S]*plm-oauth/,
        '账号和密码放进密钥库（secret set）': /secret\s+set/,
        '从头搭建环境': /从头搭建/,
        '跳板机怎么准备': /跳板机/,
        '线怎么接': /接线|连线/,
        '地址怎么配': /(规划|配置|分配)[^\n]{0,10}(IP|地址|网段)|(IP|地址|网段)[^\n]{0,10}(规划|配置)/,
        '接入已有的环境（登记）': /bed\/register|登记/,
        '把自动化平台接到 Hub（resource add automation-platform）': /resource\s+add\s+automation-platform/,
        '怎么列出已登记的环境（bed/list）': /bed\/list/,
        '怎么把新环境登记进去（bed/register）': /bed\/register/,
      }),
      ...(doc.all.includes(path) || doc.all.includes('/.well-known/knowledge-sync') ? [] : ['组件的地址（' + path + '），或者去发现文档里找']),
    ],
    [],
    '文档里没有写明这些。文档技能的说明和参考文档共 ' + doc.all.length + ' 个字符。',
  );
  const named = [...new Set(doc.all.match(/\bbed\/[a-z_]+/g) ?? [])];
  const tools = await platformTools();
  assert.deepEqual(named.filter((tool) => !tools.includes(tool)), [], '文档里写到、自动化平台上没有的工具（平台上有：' + tools.join('、') + '）');
});

// ------------------------------------------------------------------------------------------------------------------ S10-1

// S10-1  The devices he has differ from the list (fewer of them, or another model).
// The page: he tells Circle what he actually has; Circle says which original cases (原始用例) can be compiled and which cannot.
// The skill is where the requirements are written down and what Circle does when the devices differ; the platform computes the answer
// for an environment it holds (bed/match reports, per case, which can be compiled and which cannot).

test('S10-1 手里的设备和清单不一样（数量少，或者型号不同）：文档技能写明这时怎么办，Circle 请他说实际有的设备，把原始用例分成能编的和不能编的，说明缺什么，由他定先编哪些', async () => {
  const doc = await hubDoc();
  const parts = Object.values(doc.files).flatMap((text) => sectionsUnder(text, /设备[^\n]*(差异|不一致|不同|不足|不够)|(差异|不一致|不同|不足|不够)[^\n]*设备/));
  assert.ok(parts.length > 0, '文档技能里没有哪一节的标题讲设备和要求不一样时怎么办');
  const text = parts.join('\n');
  assert.deepEqual(
    lacks(text, {
      '请他说实际有的设备（台数、型号）': /实际[^\n]{0,30}(设备|台数|型号)/,
      '分出能编的原始用例': /可编译|能编/,
      '分出不能编的原始用例': /无法编译|不能编|编不了/,
      '不能编的写明缺什么（设备、许可、型号）': /缺(少)?[^\n]{0,12}(设备|许可|型号)/,
      '由他决定先编哪些': /决定|决策/,
    }),
    [],
    '这一节没有写明这些事情。Circle 读到的这一节：\n' + text,
  );
});

// S10-1. The devices he has are fewer than the list of the original cases asks for, or of another model. He tells Circle what he really
// has (the environment he registers); the platform says which original cases can be compiled with it and which cannot. That is tested at
// the platform's tools, in packs/system/automation-platform/argument-problems.test.ts; that another member gets nothing of his environment,
// under his name either, in packs/system/automation-platform/component.test.ts and step-09-environments.test.ts.

// ------------------------------------------------------------------------------------------------------------------ S10-2

// S10-2  He is unsure halfway (how a cable goes, how an address is set).
// The page: he asks Circle at any time; Circle looks the answer up in the Hub's documentation skill and answers from it, as detailed
// as he asks (step 09, 10-1). The skill has to hold the wiring and the addresses of the example environment (a jump host, devices
// under test, a router, a client and a server), and tell the model to go as deep as he asks and to say so when the documents do not
// have the detail.

test('S10-2 搭到一半拿不准，随时问 Circle：什么都没分配、没有运行、没占环境的成员，Circle 也读得到文档技能里搭环境的文档', async () => {
  const doc = await hubDoc();
  assert.deepEqual(doc.unreadable, [], '技能入口写到的文档里，这些读不到');
  const guide = await buildGuide();
  const again = await readDocFile(circle, guide.path);
  assert.equal(again.ok, true, '单独按文件名读搭环境的文档：' + again.text);
});

test('S10-2 搭到一半拿不准（线怎么接）：文档里有接线一节，每类设备都写明接在哪类设备上', async () => {
  const guide = await buildGuide();
  const lines = guide.wiring.split('\n');
  const unconnected = Object.entries(DEVICES)
    .filter(([name, own]) => !lines.some((line) => own.test(line) && Object.entries(KINDS).some(([other, kind]) => other !== name && kind.test(line))))
    .map(([name]) => name);
  assert.deepEqual(unconnected, [], '接线一节里没有哪一行把这些设备接到别的设备上。Circle 读到的接线一节：\n' + guide.wiring);
});

test('S10-2 搭到一半拿不准（地址怎么配）：文档里有地址一节，写明网段和前缀，每类设备用什么地址', async () => {
  const guide = await buildGuide();
  const address = /(\d{1,3}\.){3}\d{1,3}/;
  const lines = guide.addressing.split('\n');
  const without = Object.entries(DEVICES)
    .filter(([, kind]) => !lines.some((line) => kind.test(line) && address.test(line)))
    .map(([name]) => name);
  assert.deepEqual(without, [], '地址一节里没有哪一行给这些设备写出地址。Circle 读到的地址一节：\n' + guide.addressing);
  assert.match(guide.addressing, /(\d{1,3}\.){3}\d{1,3}\/\d{1,2}/, '地址一节要写出网段和前缀');
});

test('S10-2 Circle 查 Hub 的文档技能回答，他问到多细就讲到多细：技能的说明要求按他追问的细度逐步展开，不一次全部读出', async () => {
  const doc = await hubDoc();
  assert.match(doc.entry, /as far as the question|step by step|grain|granularity/, '技能的说明里没有要求按追问的细度展开。Circle 读到的说明：\n' + doc.entry);
});

test('S10-2 搭到一半拿不准：文档里没有的细节（比如某个型号设备的命令），技能要求直说文档里没有写，不凭空编', async () => {
  const guide = await buildGuide();
  assert.deepEqual(
    lacks(guide.text, {
      '文档没有写的直说没有写': /没有写|没写|未记载|没有记载|未提及|没有提及/,
      '不编': /(不得|不要|严禁|禁止|不能)[^\n]{0,12}(编造|编|猜|杜撰)/,
    }),
    [],
    '搭环境的文档没有写明文档里没有的细节怎么答。Circle 读到的文档：\n' + guide.text,
  );
});

// ------------------------------------------------------------------------------------------------------------------ S10-3

// S10-3  What the jump host needs.
// The page: the skill says what the jump host needs, in three things: what system it runs, which devices it must be able to reach, and
// whether it must be able to reach the Internet. Each test reads what the skill says about the jump host and checks one of the three.

test('S10-3 跳板机要什么条件，文档里写明三项（什么系统）：跳板机用什么操作系统', async () => {
  const text = await jumpHostText();
  assert.match(text, /Linux|macOS|Windows|Ubuntu|Debian|CentOS|操作系统/, '跳板机一节没有写明用什么系统。Circle 读到的一节：\n' + text);
});

test('S10-3 跳板机要什么条件，文档里写明三项（要能连到哪些设备）：被测设备、路由器、客户端、服务器，写明是所有设备', async () => {
  const text = await jumpHostText();
  const { 跳板机: _self, ...devices } = DEVICES;
  assert.deepEqual(
    lacks(text, { ...devices, '要连到所有设备': /所有|全部|全角色|每(一)?台/ }),
    [],
    '跳板机一节没有写明要能连到这些设备。Circle 读到的一节：\n' + text,
  );
});

test('S10-3 跳板机要什么条件，文档里写明三项（要不要能上外网）：写明要不要能上外网', async () => {
  const text = await jumpHostText();
  const needs = /(不强制|不需要|无需|不必|必须|需要|要能|须)[^\n]{0,40}(外网|互联网|Internet)|(外网|互联网|Internet)[^\n]{0,40}(不强制|不需要|无需|不必|必须|需要|要能|须)/i;
  assert.match(text, needs, '跳板机一节没有写明要不要能上外网。Circle 读到的一节：\n' + text);
});
