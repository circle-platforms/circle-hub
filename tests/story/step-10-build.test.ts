// Story step 10, "按提示搭好跳板机、路由器和设备" (only when he chose to build a new environment instead of connecting an
// existing one). Written from the owner's target page, not from the code.
//
// The step itself is physical work in a machine room: a person fits the jump host, the router and the devices, wires them and
// sets their addresses. Circle and the Hub take no part in the wiring. What the Hub gives him is knowledge: the Hub's own
// documentation skill ("Hub 的文档技能", loaded into Circle), from which Circle answers what he asks. These tests have no model,
// so they ask what Circle is given: a member who has been assigned nothing, has no run and holds no environment reads the skill
// through list_task_packs and get_nodes, and what he reads must hold the facts each situation of the page needs.
// Where the page promises a computed answer (S10-1: which original cases can be compiled with the devices he really has), the
// automation platform computes it (its bed/match tool), and the test calls the platform as a member's Circle does.
//
// The platform's tools take the caller's identity as an argument; S10-1 also asks whether that is enough to keep an environment
// his, as the page says ("归他，默认只有他能用", step 11).
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-10-build.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import type { McpClient } from '../acceptance/support/mcp.ts';
import { caseNeeding, environmentOf, environmentWithModels, loadHubDoc, memberIdentity, readDocFile, sectionsUnder, startPlatform, verdictOf, type HubDoc, type ModelCase } from './support/hub-doc.ts';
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

test('S10-1 手里的设备和清单不一样（数量少）：他手里只有一台被测设备，把设备登记到平台以后，平台说明哪些原始用例能编，哪些不能，能编的不会被说成不能', async (t) => {
  const platform = await startPlatform();
  t.after(() => platform.close());
  const him = memberIdentity('a');
  const registered = await platform.call(him, 'bed/register', {
    inventory: environmentOf('story-bed-1', [
      { role: 'load-balancer', count: 1 },
      { role: 'router', count: 1 },
      { role: 'client', count: 1 },
      { role: 'server', count: 1 },
    ]),
  });
  assert.equal(registered.isError, false, registered.said);
  // Three original cases of an invented mind map: one needs a single device under test, one needs a pair (high availability), one a router too.
  const cases = [
    { autoid: 'CASE-SINGLE', devices: { 'load-balancer': 1, client: 1, server: 1 } },
    { autoid: 'CASE-HA-PAIR', devices: { 'load-balancer': 2, client: 1, server: 1 } },
    { autoid: 'CASE-ROUTED', devices: { 'load-balancer': 1, router: 1 } },
  ];
  const matched = await platform.call(him, 'bed/match', { case_requirements: cases });
  assert.equal(matched.isError, false, matched.said);
  assert.deepEqual(
    verdictOf(matched.data, cases.map((one) => one.autoid)),
    { can: ['CASE-ROUTED', 'CASE-SINGLE'], cannot: ['CASE-HA-PAIR'] },
    '平台的回答要说明：只要一台被测设备的两条原始用例能编，要两台的那条不能编。成员的 Circle 读到的回答：\n' + matched.said,
  );
});

test('S10-1 他把实际有的告诉 Circle：登记在他名下的环境，别的成员报他的名字也看不到，平台要核对来的是谁，不能只听调用者自己说', async (t) => {
  const platform = await startPlatform();
  t.after(() => platform.close());
  const owner = memberIdentity('a');
  const other = memberIdentity('b');
  const registered = await platform.call(owner, 'bed/register', { inventory: environmentOf('story-bed-1', [{ role: 'load-balancer', count: 1 }]) });
  assert.equal(registered.isError, false, registered.said);
  const own = await platform.call(owner, 'bed/list');
  assert.ok(own.said.includes('story-bed-1'), '他自己列得到他登记的环境：\n' + own.said);
  // The other member's Circle (its own connection, as the platform will know it) says it is the owner.
  const named = await platform.call(owner, 'bed/list', {}, other);
  assert.ok(!named.said.includes('story-bed-1'), '别的成员报了他的名字，平台就把他名下的环境列给了对方：\n' + named.said);
});

// S10-1 (型号不同). The devices he has are of another model than the list of the original cases asks for. He tells Circle what he really
// has (the environment he registers, every device with its model); the platform says which original cases can be compiled with it and
// which cannot, and it must say it both ways: a case that needs the model he does not have cannot be compiled, and a case that does not
// care about the model, or needs the one he has, is not called uncompilable. A model is of one kind of device: the model of his router
// does not make up for a load balancer. The platform reads a model written two ways in the need of a case; each test asks both.

/** The model the list of the original cases asks for, and the models he really has. */
const ASKED_MODEL = 'synthetic-model-a';
const HIS_MODEL = { balancer: 'synthetic-model-b', router: 'synthetic-model-r' } as const;
const HIS_DEVICES = [
  { role: 'load-balancer', count: 1, model: HIS_MODEL.balancer },
  { role: 'router', count: 1, model: HIS_MODEL.router },
  { role: 'client', count: 1, model: 'synthetic-model-c' },
  { role: 'server', count: 1, model: 'synthetic-model-s' },
];
const WRITTEN_AS = ['per-kind', 'list'] as const;
const HIS_BED = 'story-bed-models';

/** One member with his environment registered: the load balancer of another model than the list asked for. */
async function hisEnvironment(t: { after(fn: () => unknown): void }, devices = HIS_DEVICES) {
  const platform = await startPlatform();
  t.after(() => platform.close());
  const him = memberIdentity('a');
  const registered = await platform.call(him, 'bed/register', { inventory: environmentWithModels(HIS_BED, devices) });
  assert.equal(registered.isError, false, registered.said);
  return { platform, him };
}

const idsOf = (cases: readonly { autoid: string }[]): string[] => cases.map((one) => one.autoid);

test('S10-1 手里的设备和清单不一样（型号不同）：他手里的被测设备是另一个型号，Circle 说明要原来那个型号的原始用例不能编', async (t) => {
  const { platform, him } = await hisEnvironment(t);
  const cases: ModelCase[] = [
    { autoid: 'CASE-ASKS-MODEL-A', devices: { 'load-balancer': 1, client: 1 }, models: { 'load-balancer': ASKED_MODEL } },
    { autoid: 'CASE-ASKS-MODEL-B', devices: { 'load-balancer': 1, client: 1 }, models: { 'load-balancer': HIS_MODEL.balancer } },
    { autoid: 'CASE-ANY-MODEL', devices: { 'load-balancer': 1, client: 1, server: 1 } },
  ];
  for (const form of WRITTEN_AS) {
    const matched = await platform.call(him, 'bed/match', { case_requirements: cases.map((one) => caseNeeding(one, form)) });
    assert.equal(matched.isError, false, matched.said);
    const verdict = verdictOf(matched.data, idsOf(cases));
    assert.ok(
      verdict.cannot.includes('CASE-ASKS-MODEL-A'),
      '清单要 ' + ASKED_MODEL + ' 的被测设备，他手里的是 ' + HIS_MODEL.balancer + '，这条原始用例不能编，回答没有这样说（型号按 ' + form + ' 写）。成员的 Circle 读到的回答：\n' + matched.said,
    );
  }
});

test('S10-1 手里的设备和清单不一样（型号不同）：不挑型号的原始用例，和要他手里这个型号的原始用例，Circle 说能编，没有说成不能编', async (t) => {
  const { platform, him } = await hisEnvironment(t);
  const cases: ModelCase[] = [
    { autoid: 'CASE-ASKS-MODEL-A', devices: { 'load-balancer': 1, client: 1 }, models: { 'load-balancer': ASKED_MODEL } },
    { autoid: 'CASE-ASKS-MODEL-B', devices: { 'load-balancer': 1, client: 1 }, models: { 'load-balancer': HIS_MODEL.balancer } },
    { autoid: 'CASE-ANY-MODEL', devices: { 'load-balancer': 1, client: 1, server: 1 } },
  ];
  const fine = ['CASE-ASKS-MODEL-B', 'CASE-ANY-MODEL'];
  for (const form of WRITTEN_AS) {
    const matched = await platform.call(him, 'bed/match', { case_requirements: cases.map((one) => caseNeeding(one, form)) });
    assert.equal(matched.isError, false, matched.said);
    const verdict = verdictOf(matched.data, idsOf(cases));
    assert.deepEqual(
      fine.filter((id) => verdict.cannot.includes(id)),
      [],
      '这些原始用例用的是他手里有的设备，不能说成不能编（型号按 ' + form + ' 写）。成员的 Circle 读到的回答：\n' + matched.said,
    );
    assert.deepEqual(
      fine.filter((id) => !verdict.can.includes(id)),
      [],
      '这些原始用例能编，回答里要说能编（型号按 ' + form + ' 写）。成员的 Circle 读到的回答：\n' + matched.said,
    );
  }
});

test('S10-1 手里的设备和清单不一样（型号不同）：他手里的设备正是清单要的型号，没有哪条原始用例因为型号被说成不能编', async (t) => {
  const { platform, him } = await hisEnvironment(
    t,
    HIS_DEVICES.map((device) => (device.role === 'load-balancer' ? { ...device, model: ASKED_MODEL } : device)),
  );
  const cases: ModelCase[] = [
    { autoid: 'CASE-ASKS-MODEL-A', devices: { 'load-balancer': 1, client: 1 }, models: { 'load-balancer': ASKED_MODEL } },
    { autoid: 'CASE-ANY-MODEL', devices: { 'load-balancer': 1, client: 1, server: 1 } },
  ];
  for (const form of WRITTEN_AS) {
    const matched = await platform.call(him, 'bed/match', { case_requirements: cases.map((one) => caseNeeding(one, form)) });
    assert.equal(matched.isError, false, matched.said);
    assert.deepEqual(verdictOf(matched.data, idsOf(cases)).cannot, [], '设备正是要的型号，没有哪条原始用例不能编（型号按 ' + form + ' 写）。成员的 Circle 读到的回答：\n' + matched.said);
  }
});

test('S10-1 手里的设备和清单不一样（型号不同）：型号是按每一类设备说的，路由器正好是要求的型号，也顶替不了被测设备', async (t) => {
  const { platform, him } = await hisEnvironment(t);
  // The case asks for a load balancer of the model his router has; his load balancer is of another one.
  const cases: ModelCase[] = [{ autoid: 'CASE-BALANCER-OF-ROUTER-MODEL', devices: { 'load-balancer': 1 }, models: { 'load-balancer': HIS_MODEL.router } }];
  for (const form of WRITTEN_AS) {
    const matched = await platform.call(him, 'bed/match', { case_requirements: cases.map((one) => caseNeeding(one, form)) });
    assert.equal(matched.isError, false, matched.said);
    assert.deepEqual(
      verdictOf(matched.data, idsOf(cases)).cannot,
      idsOf(cases),
      '要的是 ' + HIS_MODEL.router + ' 型号的被测设备，他只有路由器是这个型号，被测设备是 ' + HIS_MODEL.balancer + '，这条原始用例不能编（型号按 ' + form + ' 写）。成员的 Circle 读到的回答：\n' + matched.said,
    );
  }
});

test('S10-1 他把实际有的告诉 Circle：别的成员拿同样的原始用例来问，得不到他这套环境的结果，报他的名字也一样', async (t) => {
  const { platform, him } = await hisEnvironment(t);
  const other = memberIdentity('b');
  const need = { case_requirements: [{ autoid: 'CASE-ASKS-MODEL-A', devices: { 'load-balancer': 1 }, models: { 'load-balancer': ASKED_MODEL } }] };
  const own = await platform.call(him, 'bed/match', need);
  assert.equal(own.isError, false, own.said);
  assert.ok(own.said.includes(HIS_BED), '他自己问，得到的是他登记的环境：\n' + own.said);
  const leaked = (said: string): string[] => [HIS_BED, HIS_MODEL.balancer, HIS_MODEL.router].filter((fact) => said.includes(fact));
  const asOther = await platform.call(other, 'bed/match', need);
  assert.deepEqual(leaked(asOther.said), [], '别的成员问，回答里不该有他这套环境的东西：\n' + asOther.said);
  // The other member's Circle says it is the owner: the platform must tell who calls from the credential.
  const naming = await platform.call(him, 'bed/match', need, other);
  assert.equal(naming.isError, true, '别的成员的 Circle 写上了他的名字，平台要拒绝：\n' + naming.said);
  assert.deepEqual(leaked(naming.said), [], '报他的名字也不能得到他这套环境的东西：\n' + naming.said);
});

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
  assert.match(doc.entry, /expand only as far as the question[\s\S]{0,280}expand step by step to the grain the user asked \(as fine as the question, and no finer than the document\)/, '技能的说明里没有要求按追问的细度展开。Circle 读到的说明：\n' + doc.entry);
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
