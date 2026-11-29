// The environment of step 11 is the environment of step 12: one member registers a test environment through the automation
// environment component (the one component the page says handles all test environments), takes it, and compiles on it; the on-device
// verification of that compile then has to run on that very environment. The story tests of steps 09, 11 and 14 reach the component
// (support/platform-beds.ts, support/hosted-component.ts), the tests of steps 12 and 13 start a compile in a world where an
// administrator has registered the executor of the environment (support/compile.ts). This file follows one member from the first to
// the second, through the public entries only, and puts the question the owner's page asks of that chain into plain functions.
//
// What is the scene (what an administrator did before the member came, steps 02 to 06 of the page):
//   - the Hub with its packs loaded (the compile packs, the test-bed workflow, a synthetic product and its build site), the compile
//     documents of the product, and the verification program of the story: the loopback stand-in that compile.ts plays (its own header
//     says what it follows). This file adds no stand-in of its own.
//   - the automation environment component, which the Hub hosts itself: it is found at <hub url>/components/automation-platform/mcp (the
//     Hub's discovery document, GET /.well-known/knowledge-sync, lists it) and every member calls it with his own Hub token. The scene
//     starts no component, no store and no server of its own, and it keeps no clock: the component tells time by the Hub.
//   - the verification programs: for each environment of this file that is to be verified on (OWN_ENVIRONMENT and FREE_ENVIRONMENT) an
//     administrator registered a program beforehand. A program is the executor definition of the story's world (its credential, its
//     documents, its probes) made disabled and without devices, at an address of its own. The addresses are further listeners of the same
//     stand-in, so whatever reaches any of them is counted in one place. One program serves one environment, which is why each of the two
//     has its own. Every other environment of this file names an address nobody registered; the Hub registers it and says plainly that
//     on-device verification is not possible yet.
//   - the members, with the two compile workflows (recompose, case-compile) assigned and nothing else: not the booking workflow
//     (test-bed), no executor, no resource, no test environment. Taking an environment through the component is a run of the booking
//     workflow with the member as the runner, and he need not have the workflow assigned. plainPerson (which the acceptance scenario 65
//     uses too) does assign it; the one test of this file that takes such a colleague says there why.
//
// What is NOT done for the member: between his registration and his compile no administrator does anything. The Hub binds the
// environment he registered to the program at the address he named, and publishes the environment's inventory, its own copies of the
// program's documents and the executor of that environment as its own act (hub/server/assemble/environments.ts), and gives the
// executor to him. A test that finds the chain broken says where, with the answer the Hub gave.
//
// The control: the same compile (the same cases, the same start tool, the same steps after it) on the environment of the world of the step-12
// tests (an administrator registered its executor; the member books it with the test-bed workflow, and names the booking to the start
// tool, which every commit accepts). It must reach the stand-in of the verification program. A test that finds the chain broken first
// shows that the control goes through, so the break is not in the scene.
//
// After the start tool the runs, the plans, the workbook and the verification are the helpers of compile.ts. A member's client works with
// what the start tool names: compileLikeCircle hands the helpers the three documents the record of the start tool names for the booking
// (contract, profile, inventory: the environment's own copies) and the name of the environment the booking holds, which the plans write
// as their bucket, through the options of compile.ts that exist for it.
//
// Everything is synthetic: names are invented, addresses are from 192.0.2.0/24 or loopback, and nothing outside this machine is reached.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { BED, COMPILE_SKIP, MANIFEST_DOC, autoids, closeCompileBed, mindmapOf, openCompileBed, standardCases, type CaseSpec, type CompileBed, type CompileDocuments, type Job, type McpClient, type TestUser, type Verification } from './compile.ts';
import { hostedEndpoint } from './hosted-component.ts';

export { COMPILE_SKIP as JOINED_SKIP, autoids, standardCases, type CaseSpec, type Job, type TestUser, type Verification };

// ---------------------------------------------------------------- the component, as the Hub hosts it

/** One member's connection to the component: his own Hub token is the Bearer of every call. */
interface ComponentSession {
  call(name: string, args?: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

async function connectComponent(url: string, token: string): Promise<ComponentSession> {
  const client = new Client({ name: 'synthetic-circle', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: 'Bearer ' + token } } }));
  return { call: (name, args = {}) => client.callTool({ name, arguments: args }), close: () => client.close() };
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

/** The environment of the member of the first story of this file: an administrator registered a verification program for it before he came. */
export const OWN_ENVIRONMENT = 'story-bed-own';
/** The free environment of the story of the shared environments: an administrator registered a verification program for it too. */
export const FREE_ENVIRONMENT = 'story-bed-free';
/** The environments an administrator registered a verification program for; every other environment of this file has none. */
const VERIFIED_ON = [OWN_ENVIRONMENT, FREE_ENVIRONMENT] as const;
/** What the registration of an environment names when no administrator registered a program for it: an address of the documentation range nobody listens at. */
const NOBODYS_ADDRESS = 'http://192.0.2.200:8443/mcp';

export interface Joined {
  readonly bed: CompileBed;
  /** A new member with the compile workflows (recompose and case-compile) assigned and nothing else: not the booking workflow, no executor, no resource. */
  person(label: string): Promise<Member>;
  /** A member of the step-12 world (the one an administrator assigned the executor to) as the component knows him. */
  adopt(user: TestUser): Member;
  /**
   * What a member's Circle writes down when it onboards the environment of this name: the devices of the step-12 environment (the ones the
   * stand-in of the verification program knows), and the address of the verification program (addressOf) the environment is to be verified by.
   */
  inventory(bed: string, options?: { duts?: number; build?: string }): Inventory;
  /** Setup: the member registers an environment; fails loudly when the component refuses. */
  provide(member: Member, bed: string, options?: { duts?: number; build?: string; shareWith?: Member[] }): Promise<Inventory>;
  /** The Hub's own table of who holds the devices of an environment: what the administrator's lease list shows. */
  holders(prefix: string): Promise<Array<{ key: string; owner: string; holder: string; run: string }>>;
  /** What the Hub shows this member of the devices he holds: the leases in the answer of his own list of workflows (list_task_packs). */
  holdings(member: Member | TestUser): Promise<Array<{ key: string; run: string; mine: boolean }>>;
  /**
   * The verification program an environment names in its registration: where the program an administrator registered for it listens
   * (a listener of the stand-in of the story's verification program), or an address nobody registered.
   */
  addressOf(environment: string): string;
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

async function personWith(bed: CompileBed, label: string, workflows: string[]): Promise<TestUser> {
  const user = await bed.world.person('synthetic-env-' + label);
  for (const pack of workflows) await bed.world.hub.assignPack(user.principal, pack);
  return user;
}

/**
 * A new member of the Hub with the three workflows of the step-12 world assigned (the booking workflow too) and nothing else: no
 * executor, no environment, no resource. A test that needs a person who has the booking workflow and was not given the environment
 * (the refusal must be about the environment alone) takes him from here; the members of the scene do not have it. It does not need the
 * component, so it works on a commit that has none.
 */
export function plainPerson(bed: CompileBed, label: string): Promise<TestUser> {
  return personWith(bed, label, ['test-bed', 'recompose', 'case-compile']);
}

/**
 * What an administrator did before the member came: registered the verification program of each environment that is to be verified on.
 * A program is an executor definition (the one of the story's world: its credential, its documents, its probes) that is disabled and has
 * no devices, at an address of its own: one more listener of the same stand-in. The address of each program, by environment.
 */
async function registerPrograms(bed: CompileBed): Promise<Map<string, string>> {
  const registry = bed.world.hub.hub.dispatch!.registry;
  const world = await registry.readSource(bed.executor);
  if (world === null) throw new Error('the executor of the story\'s world is not registered: there is no program to register more of');
  const addresses = new Map<string, string>();
  for (const environment of VERIFIED_ON) {
    const endpoint = await bed.anotherGatewayAddress();
    await registry.add(bed.admin.principal, { ...world.source, enabled: false, resources: [], manifest_sha256: null, target: 'story-program-' + environment, endpoint }, undefined, '合成故事：管理员在成员到来之前登记的验证程序');
    addresses.set(environment, endpoint);
  }
  return addresses;
}

async function build(): Promise<Joined> {
  const bed = await openCompileBed();
  const hub = bed.world.hub;
  // Where the Hub hosts the component, from its discovery document; a commit that does not host it fails here, saying so.
  const component = await hostedEndpoint(hub);
  const programs = await registerPrograms(bed);
  const sessions: ComponentSession[] = [];

  const connect = (user: TestUser): (() => Promise<ComponentSession>) => {
    let held: Promise<ComponentSession> | null = null;
    return () => (held ??= connectComponent(component, user.token).then((session) => (sessions.push(session), session)));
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
    adopt: memberOf,
    async person(label) {
      return memberOf(await personWith(bed, label, ['recompose', 'case-compile']));
    },
    addressOf: (environment) => programs.get(environment) ?? NOBODYS_ADDRESS,
    inventory(id, options = {}) {
      // the devices of the step-12 environment, as the stand-in of the verification program knows them (it answers a probe of a seat by its place in
      // this list, and with these interface addresses): two load balancers, a router, a client, a server, a console, the load balancers cut to the number asked for
      const wanted = options.duts ?? 2;
      let balancers = 0;
      const chosen = MANIFEST_DOC.beds[0]!.devices.filter((device) => device.type !== 'load-balancer' || ++balancers <= wanted);
      const build = options.build ?? bed.site.RELEASED;
      return {
        schema: 'automation-bed-inventory@1',
        bed_id: id,
        jump_host: '192.0.2.250',
        gateway_endpoint: self.addressOf(id),
        devices: chosen.map((device) => {
          const installs = device.type === 'load-balancer';
          return { name: device.name, role: device.type, ...(installs ? { model: 'dut-model-1', installed_build: build } : {}), management_ip: device.ipv4[0]!.split('/')[0]!, interfaces: [...device.ipv4, ...device.ipv6], dispatch_target: installs, health: 'healthy' as const };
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
      // The list is rows of six tab-separated columns (key, owner, holder, booking, since, until); a registration nobody holds says 空闲, and what
      // follows the rows is notices in words (an owner who was never given the executor that covers his prefix, for one), which are not rows.
      return listing.out
        .map((line) => line.split('\t'))
        .filter((cols) => cols.length === 6 && (cols[0] ?? '').startsWith(prefix) && cols[2] !== '空闲')
        .map((cols) => ({ key: cols[0] ?? '', owner: cols[1] ?? '', holder: cols[2] ?? '', run: cols[3] ?? '' }));
    },
    async holdings(who) {
      const user = 'user' in who && 'desk' in who ? who.user : (who as TestUser);
      return (await heldBy(await bed.connect(user))).map((row) => ({ key: row.key, run: row.run, mine: row.mine }));
    },
    async close() {
      for (const session of sessions) await session.close().catch(() => undefined);
    },
  };
  return self;
}

/** The leases the Hub shows a member of the devices held, in the answer of his own list of workflows (list_task_packs). */
async function heldBy(client: McpClient): Promise<Array<{ key: string; run: string; mine: boolean }>> {
  const answer = await client.call('list_task_packs', {});
  const leases = (answer.out as { context?: { leases?: Array<{ held?: Array<{ key?: string; run?: string; mine?: boolean }> }> } }).context?.leases ?? [];
  return leases.flatMap((lease) => lease.held ?? []).map((row) => ({ key: String(row.key ?? ''), run: String(row.run ?? ''), mine: row.mine === true }));
}

// ---------------------------------------------------------------- the compile, started the way a member's client does

/** What the start tool of the compile printed and how it ended, and the record it wrote for the rest of the compile. */
export interface Started {
  code: number;
  said: string;
  record: { booking?: string; product?: string; build?: string; plan_run?: string; contract?: string; inventory?: string; profile?: string } | null;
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

/** The three documents the record of the start tool names for the booking; null when it names fewer. */
function documentsNamedBy(record: Started['record']): CompileDocuments | null {
  const contract = record?.contract, profile = record?.profile, inventory = record?.inventory;
  return typeof contract === 'string' && typeof profile === 'string' && typeof inventory === 'string' ? { contract, profile, inventory } : null;
}

/** The environment a booking holds, from the Hub's own view of what this member holds (its lease keys are bed/<environment>/<device>); null when the view shows none. */
async function environmentHeld(client: McpClient, booking: string): Promise<string | null> {
  const names = new Set((await heldBy(client)).filter((row) => row.run === booking && row.mine).map((row) => /^bed\/([^/]+)\//.exec(row.key)?.[1]).filter((name): name is string => name !== undefined));
  return names.size === 1 ? [...names][0]! : null;
}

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
    // The runs of the compile carry the documents the start tool named for this booking (the environment's own copies), and the plans
    // are written for the environment the booking holds: what a member's client does with what the start tool handed it.
    const documents = documentsNamedBy(attempt.started.record);
    const environment = await environmentHeld(client, attempt.booking);
    const compile = await bed.startCompile({ cases, booking: attempt.booking, member, ...(documents === null ? {} : { documents }), ...(environment === null ? {} : { environment }) });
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
