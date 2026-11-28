// The environment of step 11 is the environment of step 12: one member registers a test environment through the automation
// environment component (the one component the page says handles all test environments), takes it, and compiles on it; the on-device
// verification of that compile then has to run on that very environment. The story tests of steps 09, 11 and 14 reach the component
// (support/platform-beds.ts), the tests of steps 12 and 13 start a compile in a world where an administrator has registered the executor
// of the environment (support/compile.ts). Nothing yet follows one member from the first to the second. This file does, through the
// public entries only, and puts the question the owner's page asks of that chain into plain functions.
//
// What is the scene (what an administrator did before the member came, steps 02 to 06 of the page):
//   - the Hub with its packs loaded (the compile packs, the test-bed workflow, a synthetic product and its build site), the compile
//     documents of the product, and the verification program of the story: the loopback stand-in that compile.ts plays (its own header
//     says what it follows). This file adds no stand-in of its own.
//   - the automation environment component, connected to the Hub the way the pack ships it for a Hub: its own records and leases are
//     the Hub's (createHubAutomationBacking of packs/system/automation-platform/hub-backing.ts), and who calls is the Hub token of the
//     member (createHubTokenCallerResolver). Nothing in the Hub's start-up hosts the component today (the todo in step-09), so this file
//     starts it the way its own tests do; it is the one thing this file hosts for the Hub.
//   - the members, with the compile workflows assigned. No executor, no resource and no test environment is assigned to them.
//
// What is NOT done for the member here: no executor is registered, no document is published, no booking is written. If the Hub needs
// one of them for the compile of an environment a member registered through the component, the member's compile is refused, and
// that refusal is what the tests report.
//
// The control: the same compile (the same cases, the same start tool, the same steps after it) on the environment of the world of the step-12
// tests (an administrator registered its executor; the member books it with the test-bed workflow, and names the booking to the start
// tool, which every commit accepts). It must reach the stand-in of the verification program. A test that finds the chain broken first
// shows that the control goes through, so the break is not in the scene.
//
// A known limit: after the start tool, the runs, the plans, the workbook and the verification are the helpers of compile.ts, which name
// the compile documents of the step-12 world. When the Hub publishes documents for the environment a member registered, the function
// compileLikeCircle is to hand in the ones the record of the start tool names (contract, inventory, profile) instead.
//
// The component is loaded when a scene opens, from a path built at run time, and its types are declared here: a commit that does not
// have the pack must still load and type-check this file, and each test that needs it then fails by itself, saying so.
// Everything is synthetic: names are invented, addresses are from 192.0.2.0/24, and nothing outside this machine is reached.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BED, COMPILE_SKIP, MANIFEST_DOC, autoids, closeCompileBed, mindmapOf, openCompileBed, standardCases, type CaseSpec, type CompileBed, type Job, type TestUser, type Verification } from './compile.ts';
import { newClock, type Clock } from './environments.ts';

export { COMPILE_SKIP as JOINED_SKIP, autoids, standardCases, type CaseSpec, type Job, type TestUser, type Verification };

// ---------------------------------------------------------------- the component, as the pack ships it for a Hub

interface Closing {
  close(): Promise<void>;
}
interface ComponentSession extends Closing {
  call(name: string, args?: Record<string, unknown>): Promise<unknown>;
}
interface ComponentServer extends Closing {
  mcpUrl: string;
}
/** The exports of packs/system/automation-platform/api.ts that this file uses. */
interface AutomationPack {
  AutomationPlatformStore: new (options?: { backing?: object; now?: () => Date }) => { init(): Promise<void> };
  createHubAutomationBacking?: (deps: { records: object; leases: object; dispatch?: object }) => object;
  createHubTokenCallerResolver?: (records: object) => (token: string) => Promise<unknown>;
  startAutomationPlatformHttp(options: { store: object; resolveCaller?: (token: string) => Promise<unknown> }): Promise<ComponentServer>;
  connectAutomationPlatformMcpClient(options: { mcpUrl: string; token: string }): Promise<ComponentSession>;
}

/** A file of the repository, by its parts: the path is built at run time, so that a commit without the file still loads this one. */
const repositoryFile = (...parts: string[]): URL => new URL(['..', '..', '..', ...parts].join('/'), import.meta.url);

async function loadComponent(): Promise<AutomationPack> {
  const file = repositoryFile('packs', 'system', 'automation-platform', 'api.ts');
  if (!existsSync(fileURLToPath(file))) throw new Error('这个提交上没有自动化环境管理组件（packs/system/automation-platform），成员没有地方登记自己的测试环境');
  const pack = (await import(file.href)) as AutomationPack;
  if (typeof pack.createHubAutomationBacking !== 'function' || typeof pack.createHubTokenCallerResolver !== 'function') {
    throw new Error('这个提交上的自动化环境管理组件没有接到 Hub 的租约和账户（createHubAutomationBacking、createHubTokenCallerResolver），它占用的环境 Hub 看不到');
  }
  return pack;
}

// ---------------------------------------------------------------- what the component answers

/** What one call of the component was answered. */
export interface Answer {
  isError: boolean;
  /** What Circle shows the member: the text of the answer. */
  text: string;
  /** Everything the answer tells a model: the text and the structured part. */
  said: string;
  data: Record<string, unknown>;
}

function answerOf(raw: unknown): Answer {
  const result = raw as { isError?: boolean; content?: Array<{ type: string; text?: string }>; structuredContent?: Record<string, unknown> };
  const text = (result.content ?? []).filter((block) => block.type === 'text').map((block) => block.text ?? '').join('\n');
  const data = result.structuredContent ?? {};
  return { isError: result.isError === true, text, said: text + '\n' + JSON.stringify(data), data };
}

/** What a list of the component says of one environment. */
export interface Seen {
  bed: string;
  owner: string | null;
  /** Who holds it; null when it is free. */
  holder: string | null;
  since: string | null;
  heldFor: number | null;
  builds: string[];
  fits: boolean | null;
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

function seenOf(item: Record<string, unknown>): Seen {
  const holding = (item.occupancy ?? null) as { holder?: string; since?: string; duration_seconds?: number } | null;
  return {
    bed: String(item.bed_id),
    owner: typeof item.owner === 'string' ? item.owner : null,
    holder: holding?.holder ?? null,
    since: holding?.since ?? null,
    heldFor: holding?.duration_seconds ?? null,
    builds: strings(item.installed_builds),
    fits: typeof item.eligible === 'boolean' ? item.eligible : null,
  };
}

export interface Listing extends Answer {
  beds: Seen[];
}

const listingOf = (answer: Answer): Listing => ({ ...answer, beds: (Array.isArray(answer.data.beds) ? (answer.data.beds as Array<Record<string, unknown>>) : []).map(seenOf) });

/** What a member's Circle writes down when it onboards an environment: the registration of the component. */
export interface Inventory {
  schema: 'automation-bed-inventory@1';
  bed_id: string;
  jump_host: string;
  gateway_endpoint: string;
  devices: Array<{ name: string; role: string; model?: string; management_ip: string; interfaces: string[]; installed_build?: string; dispatch_target: boolean; health: 'healthy' }>;
  capabilities: { labels: Record<string, string>; licenses: string[] };
  reserved_ips: string[];
}

/** The calls of one member's Circle at the component. Who he is, is the Hub token his Circle connects with. */
export interface Desk {
  list(): Promise<Listing>;
  match(need?: { build?: string; devices?: Record<string, number> }): Promise<Listing>;
  register(inventory: Inventory): Promise<Answer>;
  /** Lets a person use the environment. */
  share(bed: string, to: Member): Promise<Answer>;
  /** Takes the environment. With `claiming`, his Circle also writes another person (or an administrator) into the call: the member names someone else. */
  acquire(bed: string, options?: { claiming?: { member: Member; admin?: boolean } }): Promise<Answer & { booking: string | null }>;
  release(bed: string): Promise<Answer>;
}

export interface Member {
  readonly user: TestUser;
  readonly name: string;
  readonly desk: Desk;
}

// ---------------------------------------------------------------- the scene

export interface Joined {
  readonly bed: CompileBed;
  /** The component's clock (its answers say since when and for how long an environment is held): it only moves forward. */
  readonly clock: Clock;
  /** A new member with the compile workflows assigned and nothing else. */
  person(label: string): Promise<Member>;
  /** A member of the step-12 world (the one an administrator assigned the executor to) as the component knows him. */
  adopt(user: TestUser): Member;
  /** The environments of a member's registration, by the number the scene gave each. */
  inventory(bed: string, options?: { duts?: number; build?: string }): Inventory;
  /** Setup: the member registers an environment; fails loudly when the component refuses. */
  provide(member: Member, bed: string, options?: { duts?: number; build?: string; shareWith?: Member[] }): Promise<Inventory>;
  /** The Hub's own table of who holds the devices of an environment: what the administrator's lease list shows. */
  holders(prefix: string): Promise<Array<{ key: string; owner: string; holder: string; run: string }>>;
  /** What the Hub shows this member of the devices he holds: the leases in the answer of his own list of workflows (list_task_packs). */
  holdings(member: Member | TestUser): Promise<Array<{ key: string; run: string; mine: boolean }>>;
  /** Where the verification program of the story listens, as its executor names it. */
  readonly gateway: string;
  close(): Promise<void>;
}

let opening: Promise<Joined> | null = null;

/** The one scene of this test file; opened on first use, closed by closeJoined. */
export function openJoined(): Promise<Joined> {
  opening ??= build();
  return opening;
}

export async function closeJoined(): Promise<void> {
  const open = opening;
  opening = null;
  if (open !== null) await (await open.catch(() => null))?.close();
  await closeCompileBed();
}

const WORKFLOWS = ['test-bed', 'recompose', 'case-compile'];

/**
 * A new member of the Hub with the compile workflows assigned and nothing else: no executor, no environment, no resource. It does not
 * need the component, so it works on a commit that has none.
 */
export async function plainPerson(bed: CompileBed, label: string): Promise<TestUser> {
  const user = await bed.world.person('synthetic-env-' + label);
  for (const pack of WORKFLOWS) await bed.world.hub.assignPack(user.principal, pack);
  return user;
}

async function gatewayOf(bed: CompileBed): Promise<string> {
  const fallback = 'http://127.0.0.1:1/mcp';
  try {
    const registry = (bed.world.hub.hub as unknown as { dispatch?: { registry?: { readSource(id: string): Promise<{ source?: { endpoint?: unknown } } | null> } } }).dispatch?.registry;
    const entry = await registry?.readSource(bed.executor);
    return typeof entry?.source?.endpoint === 'string' ? entry.source.endpoint : fallback;
  } catch {
    return fallback;
  }
}

async function build(): Promise<Joined> {
  const bed = await openCompileBed();
  const pack = await loadComponent();
  const hub = bed.world.hub;
  const clock = newClock(new Date().toISOString());
  const store = new pack.AutomationPlatformStore({ backing: pack.createHubAutomationBacking!({ records: hub.records, leases: hub.leases, dispatch: hub.hub.dispatch ?? undefined }), now: () => clock.now() });
  await store.init();
  const server = await pack.startAutomationPlatformHttp({ store, resolveCaller: pack.createHubTokenCallerResolver!(hub.records) });
  const gateway = await gatewayOf(bed);
  const sessions: Closing[] = [];
  let address = 20;

  const connect = (user: TestUser): (() => Promise<ComponentSession>) => {
    let held: Promise<ComponentSession> | null = null;
    return () => (held ??= pack.connectAutomationPlatformMcpClient({ mcpUrl: server.mcpUrl, token: user.token }).then((session) => (sessions.push(session), session)));
  };

  function memberOf(user: TestUser): Member {
    const session = connect(user);
    const call = async (tool: string, args: Record<string, unknown> = {}): Promise<Answer> => answerOf(await (await session()).call(tool, args));
    const desk: Desk = {
      list: async () => listingOf(await call('bed/list')),
      match: async (need) => listingOf(await call('bed/match', need === undefined ? {} : { need: { ...(need.build === undefined ? {} : { target_build: need.build }), ...(need.devices === undefined ? {} : { devices: need.devices }) } })),
      register: (inventory) => call('bed/register', { inventory }),
      share: (bed, to) => call('bed/share', { bed_id: bed, target_kind: 'user', target_id: to.user.user.id, op: 'grant' }),
      async acquire(bed, options = {}) {
        const claimed = options.claiming === undefined ? {} : { caller: { user_id: options.claiming.member.user.user.id, display_name: options.claiming.member.name, teams: [], is_admin: options.claiming.admin === true } };
        const answer = await call('bed/acquire', { bed_id: bed, ...claimed });
        return { ...answer, booking: answer.isError ? null : typeof answer.data.booking_id === 'string' ? answer.data.booking_id : null };
      },
      release: (bed) => call('bed/release', { bed_id: bed }),
    };
    return { user, name: user.user.name, desk };
  }

  const self: Joined = {
    bed,
    clock,
    gateway,
    adopt: memberOf,
    async person(label) {
      return memberOf(await plainPerson(bed, label));
    },
    inventory(id, options = {}) {
      // the devices of the step-12 environment (two load balancers, a router, a client, a server, a console), the load balancers cut to the number asked for
      const wanted = options.duts ?? 2;
      let balancers = 0;
      const chosen = MANIFEST_DOC.beds[0]!.devices.filter((device) => device.type !== 'load-balancer' || ++balancers <= wanted);
      const build = options.build ?? bed.site.RELEASED;
      return {
        schema: 'automation-bed-inventory@1',
        bed_id: id,
        jump_host: '192.0.2.250',
        gateway_endpoint: gateway,
        devices: chosen.map((device) => {
          const ip = '192.0.2.' + String(address++);
          const installs = device.type === 'load-balancer';
          return { name: device.name, role: device.type, ...(installs ? { model: 'dut-model-1', installed_build: build } : {}), management_ip: ip, interfaces: [ip + '/26'], dispatch_target: installs, health: 'healthy' as const };
        }),
        capabilities: { labels: {}, licenses: [] },
        reserved_ips: [],
      };
    },
    async provide(member, id, options = {}) {
      const inventory = self.inventory(id, options);
      const registered = await member.desk.register(inventory);
      if (registered.isError) throw new Error('没能登记环境 ' + id + '：' + registered.said);
      for (const to of options.shareWith ?? []) {
        const shared = await member.desk.share(id, to);
        if (shared.isError) throw new Error('没能把环境 ' + id + ' 分享出去：' + shared.said);
      }
      return inventory;
    },
    async holders(prefix) {
      const listing = await bed.world.cli(bed.admin, ['lease', 'list', '--prefix', prefix]);
      if (listing.code !== 0) throw new Error('管理员的租约列表读不出来：' + listing.text);
      return listing.out.map((line) => line.split('\t')).filter((cols) => cols[2] !== undefined && cols[2] !== '空闲').map((cols) => ({ key: cols[0] ?? '', owner: cols[1] ?? '', holder: cols[2] ?? '', run: cols[3] ?? '' }));
    },
    async holdings(who) {
      const user = 'user' in who && 'desk' in who ? who.user : (who as TestUser);
      const answer = await (await bed.connect(user)).call('list_task_packs', {});
      const leases = (answer.out as { context?: { leases?: Array<{ held?: Array<{ key?: string; run?: string; mine?: boolean }> }> } }).context?.leases ?? [];
      return leases.flatMap((lease) => lease.held ?? []).map((row) => ({ key: String(row.key ?? ''), run: String(row.run ?? ''), mine: row.mine === true }));
    },
    async close() {
      for (const session of sessions) await session.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    },
  };
  return self;
}

// ---------------------------------------------------------------- the compile, started the way a member's client does

/** What the start tool of the compile printed and how it ended, and the record it wrote for the rest of the compile. */
export interface Started {
  code: number;
  said: string;
  record: { booking?: string; product?: string; build?: string; plan_run?: string } | null;
  /** The tool did not start the compile but asked him which booking or product it is. */
  asked: boolean;
}

/**
 * One compile of these cases by this member, as far as it goes: the start tool of the compile pack without a booking (it finds the
 * environment he holds from the Hub's own view of what he holds), then the plan run, the plans, the workbook and the verification
 * the Hub dispatches, and the end of the verification job. It never throws: where it stops, and what the Hub said there, are in the
 * result, and the verification program's stand-in counts what reached it.
 */
export interface Attempt {
  started: Started;
  /** The booking the start tool found; null when it found none. */
  booking: string | null;
  /** The verification run, its job and how many workbooks the stand-in of the verification program received during this attempt. */
  verification: Verification | null;
  job: Job | null;
  received: number;
  /** Where it stopped and what the Hub said there; null when it went through to the end of the job. */
  stoppedAt: { step: string; said: string } | null;
}

const runTool = async (argv: string[], stdin: string): Promise<{ code: number; stdout: string; stderr: string }> => {
  const running = promisify(execFile)(process.execPath, argv, { encoding: 'utf8' });
  running.child.stdin!.end(stdin);
  try {
    const { stdout, stderr } = await running;
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof failed.code === 'number' ? failed.code : 1, stdout: failed.stdout ?? '', stderr: failed.stderr ?? '' };
  }
};

export async function compileLikeCircle(bed: CompileBed, member: TestUser, cases: CaseSpec[], options: { booking?: string } = {}): Promise<Attempt> {
  const before = bed.gateway.submissions.length;
  const attempt: Attempt = { started: { code: 1, said: '', record: null, asked: false }, booking: null, verification: null, job: null, received: 0, stoppedAt: null };
  const stop = (step: string, said: string): Attempt => ({ ...attempt, received: bed.gateway.submissions.length - before, stoppedAt: { step, said } });
  try {
    const client = await bed.connect(member);
    const subject = await client.upload(mindmapOf(cases), 'synthetic-cases.json');
    // the folder of the compile bed is removed when the bed is closed
    const out = join(await mkdtemp(join(bed.scratch, 'open-')), 'open-compile.json');
    const tool = join(bed.scratch, 'case-compile', 'tools', 'open-compile.ts');
    const ran = await runTool(
      [tool, '--hub', bed.world.hub.mcpUrl, '--subject', subject, '--product', bed.product.names[0]!, '--build', bed.site.RELEASED, '--out', out, '--judge', 'model', ...(options.booking === undefined ? [] : ['--booking', options.booking, '--booking-acquired', 'yes'])],
      member.token + '\n\n\n',
    );
    const written = await readFile(out, 'utf8').catch(() => null);
    attempt.started = { code: ran.code, said: (ran.stdout + ran.stderr).trim(), record: written === null ? null : (JSON.parse(written) as Started['record']), asked: ran.stdout.includes('open-compile-decision@1') };
    if (ran.code !== 0 || attempt.started.record?.booking === undefined) return stop('开始编译', attempt.started.said);
    attempt.booking = attempt.started.record.booking;
    const compile = await bed.startCompile({ cases, booking: attempt.booking, member });
    if (compile.planRun === '') return stop('开脚本编写运行', JSON.stringify(compile.started.errors));
    const handed = await bed.handIn(compile);
    if (handed.acceptance !== 'accepted') return stop('提交脚本', JSON.stringify(handed.errors));
    attempt.verification = await bed.verify(compile);
    attempt.job = await bed.settle(attempt.verification, member);
    return { ...attempt, received: bed.gateway.submissions.length - before };
  } catch (error) {
    return stop('进行中', error instanceof Error ? error.message : String(error));
  }
}

/**
 * The control, once: the same compile in the world of the step-12 tests. The member there is assigned the executor of the environment
 * by the administrator, books it with the test-bed workflow, and says compile; the start tool finds the booking from what he holds.
 */
let controlled: Promise<Attempt> | null = null;
export function controlAttempt(bed: CompileBed): Promise<Attempt> {
  controlled ??= (async () => {
    await bed.tidy();
    const booked = await bed.book(bed.member);
    if (booked.answer.isError) {
      return { started: { code: 1, said: '', record: null, asked: false }, booking: null, verification: null, job: null, received: 0, stoppedAt: { step: '对照里预订环境', said: booked.answer.text } } satisfies Attempt;
    }
    try {
      // The start tool of an older commit cannot find the booking by itself, and an explicit booking works on every commit: the control names it.
      return await compileLikeCircle(bed, bed.member, standardCases(autoids(2)), { booking: booked.run });
    } finally {
      await bed.release(booked.run).catch(() => undefined);
      await bed.tidy();
    }
  })();
  return controlled;
}

/** The environment of the step-12 world, and the member who is given it there. */
export const CONTROL_BED = BED;
