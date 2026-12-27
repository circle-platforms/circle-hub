// The automation environment component as an installed Hub serves it: what a member's Circle reaches once it is connected to the Hub.
//
// An installed Hub (assembled the way `circle-hub serve` assembles it: createTestHub of hub/server/testing-real.ts) brings the component
// up in its own process, at a path of its own, and names it in its discovery document (GET /.well-known/knowledge-sync, the list
// "components"). A member's Circle takes the address from that document and calls the component with his own Hub token, as it calls the
// Hub's own MCP endpoint. This file is the one place that knows HOW: how the document is read, how the component is called, who the
// Hub takes the caller for, and what its answers look like. The tests say only the case and the effect.
//
// Where the shapes come from (read for the wire format only; no effect a test asserts is read from them):
//   - the discovery document: contracts/src/sync.ts (KnowledgeSyncDiscovery, the `components` list of { id, title, endpoint }) and
//     hub/server/sync-discovery.ts, which writes it;
//   - the component's tools, their marks and their answers: packs/system/automation-platform/mcp-server.ts (an answer is isError, the
//     text of its first block and structuredContent; a tool says in its annotations and _meta whether Circle puts a call to the person);
//   - the caller: the Bearer token of the call (hub/server/components.ts authenticates it before the component is built). A `caller`
//     argument that names somebody else is a member naming someone else.
//
// Nothing here is a stand-in: the Hub is the real one and the component is the one it hosts. The pieces of the fix branch are reached
// through the discovery document, so a commit whose Hub does not host the component still loads and type-checks this file, and each test
// that needs the component fails by itself with a sentence that says what that commit lacks.
//
// Everything is synthetic: names are invented, addresses are from 192.0.2.0/24, nothing outside this machine is reached.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { sharedValidator } from '../../../hub/testing/shared-validator.ts';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { TestUser } from '../../../hub/server/testing-real.ts';
import type { Booked, Lab, Scene } from './environments.ts';
import type { Cli, World } from './s05-14/world.ts';
import { answerOf, listingOf, toolSeen, type Inventory, type InventoryDevice, type Listing, type Need, type PlatformAnswer, type ToolSeen, type Acquired, type DeviceNow } from './platform-beds.ts';

/** The id the component has in the discovery document. */
export const HOSTED_ID = 'automation-platform';

// ---------------------------------------------------------------- the discovery document

/** One component the Hub names in its discovery document. */
export interface HostedEntry {
  id: string;
  title: string;
  endpoint: string;
}

/** What a client gets from GET /.well-known/knowledge-sync. */
export interface Discovery {
  status: number;
  text: string;
  /** The parsed document; null when the answer is not a JSON object. */
  document: Record<string, unknown> | null;
  /** The address the document says it is the Hub's own (the issuer). */
  issuer: string | null;
  /** The components it lists: none when the Hub hosts none. */
  components: HostedEntry[];
}

const asRecord = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

/** Reads the Hub's discovery document the way a client does: one unauthenticated GET. */
export async function readDiscovery(hub: { url: string }, headers: Record<string, string> = {}): Promise<Discovery> {
  const reply = await fetch(hub.url + '/.well-known/knowledge-sync', { headers });
  const text = await reply.text();
  let document: Record<string, unknown> | null = null;
  try {
    document = asRecord(JSON.parse(text));
  } catch {
    document = null;
  }
  const listed = Array.isArray(document?.components) ? (document?.components as unknown[]) : [];
  const components = listed.flatMap((item): HostedEntry[] => {
    const entry = asRecord(item);
    return entry !== null && typeof entry.id === 'string' && typeof entry.endpoint === 'string' ? [{ id: entry.id, title: typeof entry.title === 'string' ? entry.title : '', endpoint: entry.endpoint }] : [];
  });
  return { status: reply.status, text, document, issuer: typeof document?.issuer === 'string' ? document.issuer : null, components };
}

/** What a test that needs the hosted component says when the Hub it runs on does not name it. */
export const noComponent = (found: Discovery): string =>
  '这个提交上装好的 Hub 没有自带自动化环境管理组件：它的发现文档（/.well-known/knowledge-sync，HTTP ' +
  found.status +
  '）没有列出组件 ' +
  HOSTED_ID +
  '（列出的组件：' +
  (found.components.map((entry) => entry.id).join('、') || '一个也没有') +
  '）';

/** The address of the component as the Hub's discovery document gives it; fails, saying what the commit lacks, when it does not name it. */
export async function hostedEndpoint(hub: { url: string }, id: string = HOSTED_ID): Promise<string> {
  const found = await readDiscovery(hub);
  const entry = found.components.find((component) => component.id === id);
  if (entry === undefined) throw new Error(noComponent(found));
  return entry.endpoint;
}

// ---------------------------------------------------------------- a member's Circle at the component

/** A member of the Hub: the account his token stands for. */
export interface HostedMember {
  readonly name: string;
  readonly id: string;
  readonly token: string;
}

export const hostedMember = (user: TestUser): HostedMember => ({ name: user.user.name, id: user.user.id, token: user.token });

/** What a member's Circle writes into the caller argument of a call when it names somebody else. */
export interface Named {
  readonly id: string;
  readonly name: string;
  readonly admin?: boolean;
}

/** Who a share is for: one member, or one team. */
export type ShareKind = 'user' | 'team';

/** The calls of one member's Circle. Who he is, is the Bearer token his Circle connects with. */
export interface HostedDesk {
  readonly as: HostedMember;
  /** The address the call goes to (from the discovery document). */
  readonly endpoint: string;
  /** The tools the component lists to this member's client, with the marks that tell Circle whether to put a call to the person. */
  tools(): Promise<ToolSeen[]>;
  /** One call of a tool, as the member's Circle makes it. */
  call(tool: string, args?: Record<string, unknown>): Promise<PlatformAnswer>;
  list(): Promise<Listing>;
  match(need?: Need): Promise<Listing>;
  register(inventory: Inventory): Promise<PlatformAnswer>;
  /** Lets a person or a team use the environment (or no longer): `id` is whatever the call writes as the target. */
  share(bed: string, kind: ShareKind, id: string, op?: 'grant' | 'revoke'): Promise<PlatformAnswer>;
  acquire(bed: string, options?: { need?: Need }): Promise<Acquired>;
  release(bed: string): Promise<PlatformAnswer>;
  forceRelease(bed: string, reason: string, confirmed?: boolean): Promise<PlatformAnswer>;
  recheck(bed: string, devices: DeviceNow[]): Promise<PlatformAnswer>;
}

/**
 * Opens one member's Circle at the component: the address is read from the Hub's discovery document, every call is made with the
 * member's own token. With claiming, the Circle also writes somebody else into the caller argument of every call: he names someone else.
 * Each call connects, asks and closes, so no connection is left behind for the Hub to wait for when it stops.
 */
export async function openHosted(hub: { url: string }, as: HostedMember, options: { claiming?: Named } = {}): Promise<HostedDesk> {
  const endpoint = await hostedEndpoint(hub);
  const written = options.claiming === undefined ? {} : { caller: { user_id: options.claiming.id, display_name: options.claiming.name, teams: [], is_admin: options.claiming.admin === true } };
  const connected = async <T>(use: (client: Client) => Promise<T>): Promise<T> => {
    const client = new Client({ name: 'synthetic-circle', version: '0.0.0' }, sharedValidator);
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), { requestInit: { headers: { authorization: 'Bearer ' + as.token } } }));
    try {
      return await use(client);
    } finally {
      await client.close().catch(() => undefined);
    }
  };
  const call = async (tool: string, args: Record<string, unknown> = {}): Promise<PlatformAnswer> =>
    answerOf(await connected((client) => client.callTool({ name: tool, arguments: { ...written, ...args } })));
  const needOf = (need: Need | undefined): Record<string, unknown> =>
    need === undefined
      ? {}
      : {
          need: {
            ...(need.build === undefined ? {} : { target_build: need.build }),
            ...(need.devices === undefined ? {} : { devices: need.devices }),
            ...(need.licenses === undefined ? {} : { licenses: need.licenses }),
          },
        };
  return {
    as,
    endpoint,
    async tools() {
      const listed = await connected((client) => client.listTools());
      return listed.tools.map((tool) => toolSeen(tool));
    },
    call,
    list: async () => listingOf(await call('bed/list')),
    match: async (need) => listingOf(await call('bed/match', needOf(need))),
    register: (inventory) => call('bed/register', { inventory }),
    share: (bed, kind, id, op = 'grant') => call('bed/share', { bed_id: bed, target_kind: kind, target_id: id, op }),
    async acquire(bed, given = {}) {
      const answer = await call('bed/acquire', { bed_id: bed, ...needOf(given.need) });
      return { ...answer, booking: answer.isError ? null : typeof answer.data.booking_id === 'string' ? answer.data.booking_id : null };
    },
    release: (bed) => call('bed/release', { bed_id: bed }),
    forceRelease: (bed, reason, confirmed = false) => call('bed/force_release', { bed_id: bed, reason, confirmed }),
    recheck: (bed, devices) =>
      call('bed/recheck', {
        bed_id: bed,
        probe: {
          devices: devices.map((device: DeviceNow) => ({
            name: device.name,
            role: device.role,
            management_ip: device.ip,
            ...(device.model === undefined ? {} : { model: device.model }),
            ...(device.build === undefined ? {} : { installed_build: device.build }),
            reachable: device.reachable ?? true,
          })),
        },
      }),
  };
}

// ---------------------------------------------------------------- what a member's Circle writes down when it onboards an environment

const JUMP_HOST = '192.0.2.250';
let address = 20;

/** What a device of an inventory is made of: its kind and, for a device under test, the build it shows. */
export interface HostedInventory {
  /** The devices by kind and number; default two devices under test (dut), one client, one server. */
  devices?: Record<string, number>;
  /** Devices written by name (all of them devices under test); they replace `devices`. */
  names?: string[];
  licenses?: string[];
  /** The build the devices under test show. */
  build?: string;
}

/** The registration document of an environment: the devices have invented names and addresses of the documentation range. */
export function inventoryOf(bed: string, spec: HostedInventory = {}): Inventory {
  const build = spec.build ?? 'Rel_X_1';
  const kinds: Array<[string, string]> =
    spec.names !== undefined
      ? spec.names.map((name): [string, string] => ['dut', name])
      : Object.entries(spec.devices ?? { dut: 2, client: 1, server: 1 }).flatMap(([kind, count]) => Array.from({ length: count }, (_unused, at): [string, string] => [kind, kind + String(at)]));
  const devices = kinds.map(([kind, name]): InventoryDevice => {
    const ip = '192.0.2.' + String(10 + (address++ % 200));
    const installs = kind === 'dut';
    return {
      name,
      role: kind,
      ...(installs ? { model: 'dut-model-1', installed_build: build } : {}),
      management_ip: ip,
      interfaces: [ip + '/26'],
      dispatch_target: installs,
      health: 'healthy',
    };
  });
  return {
    schema: 'automation-bed-inventory@1',
    bed_id: bed,
    jump_host: JUMP_HOST,
    gateway_endpoint: 'http://' + JUMP_HOST + ':8443/mcp',
    devices,
    capabilities: { labels: {}, licenses: spec.licenses ?? ['LIC_SSL', 'LIC_HTTP2'] },
    reserved_ips: [],
  };
}

/**
 * Setup: the owner registers the environment under his name and lets these persons or teams use it (each target is the kind and the
 * number the call writes); fails loudly, with the answer, when a call is refused.
 */
export async function provideHosted(
  owner: HostedDesk,
  bed: string,
  spec: HostedInventory = {},
  shareWith: ReadonlyArray<{ kind: ShareKind; id: string }> = [],
): Promise<Inventory> {
  const inventory = inventoryOf(bed, spec);
  const registered = await owner.register(inventory);
  if (registered.isError) throw new Error('没能登记环境 ' + bed + '：' + registered.said);
  for (const target of shareWith) {
    const shared = await owner.share(bed, target.kind, target.id);
    if (shared.isError) throw new Error('没能把环境 ' + bed + ' 分享出去：' + shared.said);
  }
  return inventory;
}

// ---------------------------------------------------------------- what the administrator does and reads

/** The administrator creates a team and adds these members (circle-hub team create and team add); the members the team then shows. */
export async function makeTeam(world: World, admin: TestUser, name: string, ...members: HostedMember[]): Promise<string[]> {
  const created = await world.cli(admin, ['team', 'create', name]);
  if (created.code !== 0) throw new Error('setup: 管理员没能建团队 ' + name + '：' + created.text);
  for (const member of members) {
    const added = await world.cli(admin, ['team', 'add', name, member.name]);
    if (added.code !== 0) throw new Error('setup: 管理员没能把 ' + member.name + ' 加进团队 ' + name + '：' + added.text);
  }
  const shown = await world.cli(admin, ['team', 'show', name]);
  return shown.out.flatMap((line) => (line.startsWith('成员\t') ? [line.slice('成员\t'.length)] : []));
}

/** The owner column of the administrator's lease list for the keys of one environment (circle-hub lease list): who registered it, per key. */
export async function leaseOwnersOf(world: World, admin: TestUser, bed: string): Promise<Array<string | null>> {
  const listed = await world.cli(admin, ['lease', 'list', '--prefix', 'bed/' + bed + '/']);
  if (listed.code !== 0) throw new Error('没能列出租约：' + listed.text);
  return listed.out.filter((line) => line.includes('\t')).map((line) => {
    const owner = line.split('\t')[1];
    return owner === undefined || owner === '—' ? null : owner;
  });
}

// ---------------------------------------------------------------- an environment that is not his

/**
 * The environments that a member could take by writing their name into a registration: the administrator onboarded the environment (its
 * inventory and its booking environment) and gave it to a colleague, and
 *   declared  nobody registered it as an owner;
 *   admin     the administrator also registered it under his own name (circle-hub lease register);
 *   member    a member registered it under his name (the test-bed workflow's register) and was given it.
 */
export type NotHis = 'declared' | 'admin' | 'member';

export const NOT_HIS: ReadonlyArray<{ kind: NotHis; what: string }> = [
  { kind: 'declared', what: '管理员登记、分配给了别人的环境' },
  { kind: 'admin', what: '登记在管理员名下的环境' },
  { kind: 'member', what: '登记在别的成员名下的环境' },
];

/** What happened when a member who was never given the environment wrote its name into a registration and then did what its owner would do. */
export interface Takeover {
  s: Scene;
  kind: NotHis;
  bed: string;
  /** Whose the environment is, as the Hub's answers name him. */
  owner: TestUser;
  assignee: TestUser;
  /** The member who was never given the environment, and a friend he names. */
  m: TestUser;
  friend: TestUser;
  /** The colleague the administrator gave it to books it, before and after: the scene is as built. */
  before: Booked;
  after: Booked;
  /** He writes the name of the environment, with devices of his own invention, into bed/register. */
  attempt: PlatformAnswer;
  /** The owner column of the administrator's lease list for the environment's keys after that. */
  owners: Array<string | null>;
  /** The environments his own list shows after that. */
  mList: Listing;
  /** He gives the booking environment to the friend: circle-hub executor assign. */
  give: Cli;
  /** He lets the friend use it through the component: bed/share. */
  shared: PlatformAnswer;
  friendSees: Listing;
  /** The friend tries to take it through the component, through the test-bed workflow, and to start a compile on it. */
  friendAcquires: Acquired;
  friendBooks: Booked;
  friendCompiles: Booked;
  /** He tries to take it himself through the component. */
  mAcquires: Acquired;
}

/**
 * Runs the whole attempt once, releasing whatever a step took before the next one, so that each answer is the answer of its own step.
 * The names of the members and of the environment carry the kind and the scene tag, so a Hub can hold all three attempts.
 */
export async function attemptToTake(lab: Lab, kind: NotHis, tag: string): Promise<Takeover> {
  const s = lab.scene(tag + '-' + kind);
  const [assignee, m, friend] = [await s.person('assignee'), await s.person('m'), await s.person('friend')];
  const [bed] = await s.declare('one');
  if (bed === undefined) throw new Error('setup: 没有声明环境');
  await s.allow(assignee, [bed]);
  let owner = lab.admin;
  if (kind === 'admin') {
    const done = await lab.world.cli(lab.admin, ['lease', 'register', 'bed/' + bed + '/', '--owner', lab.admin.user.name, '--reason', '故事测试：管理员把环境登记在自己名下']);
    if (done.code !== 0) throw new Error('setup: 管理员没能把环境登记在自己名下：' + done.text);
  }
  if (kind === 'member') {
    owner = await s.person('owner');
    await s.allow(owner, [bed]);
    const registered = await s.register(owner, bed);
    if (registered.isError) throw new Error('setup: 成员没能登记环境：' + registered.said);
  }
  const [mDesk, friendDesk] = [await openHosted(lab.world.hub, hostedMember(m)), await openHosted(lab.world.hub, hostedMember(friend))];
  const returned = async (taken: Booked, by: TestUser): Promise<void> => void (taken.isError || taken.booking === null ? undefined : await s.release(by, taken.booking));

  const before = await s.book(assignee, bed);
  await returned(before, assignee);
  const attempt = await mDesk.register(inventoryOf(bed, { names: ['made-up-0', 'made-up-1'] }));
  const owners = (await s.leaseRows()).filter((row) => row.bed === bed).map((row) => row.owner);
  const mList = await mDesk.list();
  const give = await s.share(m, bed, { user: friend });
  const shared = await mDesk.share(bed, 'user', friend.user.id);
  const friendSees = await friendDesk.list();
  const friendAcquires = await friendDesk.acquire(bed);
  if (!friendAcquires.isError) await friendDesk.release(bed);
  const friendBooks = await s.book(friend, bed);
  await returned(friendBooks, friend);
  const friendCompiles = await s.startCompile(friend, bed);
  await returned(friendCompiles, friend);
  const mAcquires = await mDesk.acquire(bed);
  if (!mAcquires.isError) await mDesk.release(bed);
  const after = await s.book(assignee, bed);
  await returned(after, assignee);
  return { s, kind, bed, owner, assignee, m, friend, before, after, attempt, owners, mList, give, shared, friendSees, friendAcquires, friendBooks, friendCompiles, mAcquires };
}

/** The first two lines of an answer, on one line. */
const firstLines = (said: string): string => said.split('\n').filter((line) => line !== '').slice(0, 2).join(' ');

/** The answer of every step of an attempt, in the order of the steps: what a failing test shows. */
export function stepsOf(w: Takeover): string {
  const verdict = (refused: boolean): string => (refused ? '被拒绝：' : '成功：');
  return [
    '1 他把这套环境的名字（' + w.bed + '）和他自己编的设备写进 bed/register：' + verdict(w.attempt.isError) + w.attempt.text,
    '2 管理员的租约表里这套环境的所有者：' + (w.owners.map((name) => name ?? '没有').join('、') || '没有这一行'),
    '3 他自己的环境列表里：' + (w.mList.beds.map((view) => view.bed + '（所有者 ' + view.owner + '）').join('、') || '没有环境'),
    '4 他用 circle-hub executor assign 把这套环境分配给朋友：' + verdict(w.give.code !== 0) + w.give.text,
    '5 他用 bed/share 把这套环境分享给朋友：' + verdict(w.shared.isError) + w.shared.text,
    '6 朋友用组件占用它：' + verdict(w.friendAcquires.isError) + w.friendAcquires.text,
    '7 朋友经 test-bed 工作流预订它：' + verdict(w.friendBooks.isError) + firstLines(w.friendBooks.said),
    '8 朋友用它开始编译（占用）：' + verdict(w.friendCompiles.isError) + firstLines(w.friendCompiles.said),
    '9 他自己用组件占用它：' + verdict(w.mAcquires.isError) + w.mAcquires.text,
  ].join('\n');
}
