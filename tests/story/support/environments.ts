// The test environments of the story: what the story tests of steps 09, 13 and 14 (and the cases of step 12 that hold an
// environment) share. This file is the one place that knows HOW a member searches, books, releases or force-releases an
// environment, how the administrator or the owner shares one, and how the story starts a compile that holds one. The tests
// say only the case and the effect. The target names a new generic component for all of this (the automation environment
// MCP component, its interface not fixed yet); until it exists these calls are today's doors:
//
//   a member (Circle)  start_run of the workflow test-bed: search, acquire, release, register, force_release, help
//   the administrator  circle-hub executor assign, circle-hub lease list and release, circle-hub team create and add
//   the console        /console/me (the member's page, "我能做的事") and /console/runs (the administrator's task list)
//
// When the component's interface is fixed, only the bodies of the functions below change. Nothing here is a test.
//
// The Hub, its command line and its console come from support/s05-14/world.ts (one temporary PostgreSQL, the command bridge
// of the console, a clock the test moves). Everything is synthetic: names are invented, addresses are from 192.0.2.0/24, the
// gateway of a probed environment is a loopback listener of this process, and nothing outside the machine is reached.
import { ExecutorDefinition } from '../../../hub/dispatch/api.ts';
import { addSyntheticExecutor } from '../../../hub/dispatch/testing/credentials.ts';
import { definition } from '../../../hub/dispatch/testing/definition.ts';
import { probes } from '../../../hub/dispatch/testing/probes.ts';
import { startEndpoint } from '../../../hub/dispatch/testing/server.ts';
import type { TestUser } from '../../../hub/server/testing-real.ts';
import type { Answer, McpClient, Outputs } from '../../acceptance/support/mcp.ts';
import { openWorld, type Cli, type World } from './s05-14/world.ts';
import { listRows, tableRows } from './story-hub.ts';

// ---------------------------------------------------------------- a clock the test moves

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** The Hub's clock of the lab: the leases, the runs and the device observations all read it. It only moves forward. */
export interface Clock {
  now(): Date;
  advance(ms: number): void;
}

export function newClock(start: string): Clock {
  let at = Date.parse(start);
  return {
    now: () => new Date(at),
    advance(ms) {
      if (!(ms >= 0)) throw new Error('故事测试的时钟只往前走');
      at += ms;
    },
  };
}

// ---------------------------------------------------------------- what a member is told

/** What one call of a member's Circle was answered. */
export interface Told {
  isError: boolean;
  /** What Circle shows the member (the first block of the answer). */
  text: string;
  /** The text, every error's message and next step, and each item's own summary: everything the answer tells. */
  said: string;
  codes: string[];
  /** The run the answer belongs to; null when the Hub started none (a refusal). */
  run: string | null;
  /** The summary of each item by item id: for a search, the conclusion of each environment by its name. */
  byBed: Record<string, string>;
  /** What the Hub says it saw on the devices when the booking was granted. */
  observations: Array<{ text: string; data: unknown }>;
  /** What the answer adds to the plan it describes: everything it says except the items' own summaries (the statements about the devices, the errors). */
  news: string;
  /** For a search: what the answer says of each environment, as today's structured fields of a conclusion give it. */
  beds: BedView[];
}

/** What a search says of one environment. When the component's interface is fixed, toldOf maps its answer to this. */
export interface BedView {
  bed: string;
  /** The words the answer says about the environment: its occupancy, its devices, its build. */
  said: string;
  /** The devices the need asks for are all in the environment. */
  fits: boolean;
  /** The build verdict against the build the need asks for: none when it asks for none. */
  build: 'match' | 'mismatch' | 'unknown' | 'none';
  /** What the environment lacks for the need, in words; empty when it fits. */
  lacks: string[];
}

/** The view of one environment in a search answer. */
export const viewOf = (told: Told, bed: string): BedView | undefined => told.beds.find((view) => view.bed === bed);

export function toldOf(answer: Answer<Outputs['start_run']>): Told {
  const run = answer.out.run;
  const items = run?.items ?? [];
  const said = [answer.text, ...answer.out.errors.flatMap((error) => [error.message, error.fix ?? '']), ...items.map((item) => item.summary ?? '')].join('\n');
  // What the answer adds to the plan it describes: everything it says except the items' own summaries.
  const news = items.reduce((rest, item) => (item.summary === undefined || item.summary === '' ? rest : rest.split(item.summary).join('')), said);
  return {
    isError: answer.isError,
    text: answer.text,
    said,
    codes: answer.out.errors.map((error) => error.code),
    news,
    run: run?.run ?? null,
    byBed: Object.fromEntries(items.map((item) => [item.id, item.summary ?? ''])),
    observations: (run?.device_observations ?? []).map((claim) => ({ text: claim.statement.text, data: claim.statement.data })),
    beds: items
      .filter((item) => item.fields.action === 'search')
      .map((item): BedView => ({
        bed: item.id,
        said: item.summary ?? '',
        fits: item.fields.devices_ok === true,
        build: item.fields.build_ok === 'match' ? 'match' : item.fields.build_ok === 'mismatch' ? 'mismatch' : item.fields.build_ok === 'no_requirement' ? 'none' : 'unknown',
        lacks: Array.isArray(item.fields.missing) ? item.fields.missing.filter((line): line is string => typeof line === 'string') : [],
      })),
  };
}

/** What a refusal must say to a member who has no right to use a test environment: no permission, ask the administrator to assign it. */
export const asksTheAdministrator = (told: Told): Record<string, boolean> => ({
  '回答是拒绝': told.isError,
  '回答以「无权限」开头': told.text.startsWith('Permission denied'),
  '写明要找管理员': told.said.includes('administrator'),
  '写明要的是分配': told.said.includes('assign'),
});

/**
 * What an answer must say when the environment a compile wants is held by another compile of the same member: which compile it is
 * (today the booking run that took the environment, by its number) and that it is his own.
 */
export function namesOwnCompile(told: Told, compile: Booked): Record<string, boolean> {
  return {
    [`写明占用它的是他自己的哪一次编译（${compile.booking}）`]: compile.booking !== null && told.said.includes(compile.booking),
    '写明那是他自己的': /your own|you already/.test(told.said),
  };
}

/** The facts a text does not state, by name (an empty list when it states them all): a failing test lists every missing fact at once. */
export function lacking(facts: Record<string, boolean>): string[] {
  return Object.entries(facts).filter(([, stated]) => !stated).map(([fact]) => fact);
}

/** Whether a text states a moment (to the minute): as the Hub writes it (ISO), with a space for the T, as month-day and time, or in Chinese words (11 月 20 日 08:05). */
export function statesMoment(text: string, at: Date): boolean {
  const iso = at.toISOString().slice(0, 16);
  if ([iso, iso.replace('T', ' '), iso.slice(5).replace('T', ' ')].some((form) => text.includes(form))) return true;
  return new RegExp('(?<!\\d)0?' + (at.getUTCMonth() + 1) + '\\s*月\\s*0?' + at.getUTCDate() + '\\s*日\\s*' + iso.slice(11)).test(text);
}

/**
 * Whether a text says since when, or for how long, the holder has held an environment: the moment he took it, or the length of
 * time since then in minutes, hours or days. The target says "占了多久"; which of the two forms the answer uses is not fixed.
 */
export function statesHoldingTime(text: string, started: Date, now: Date): boolean {
  if (statesMoment(text, started)) return true;
  const minutes = Math.floor((now.getTime() - started.getTime()) / MINUTE);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  // The whole length in each unit, and the part left over after the larger unit: 26 小时 45 分钟 is also 1 天 2 小时 45 分钟.
  const lengths: Array<[number, string]> = [];
  if (days > 0) lengths.push([days, '天|days?']);
  if (hours > 0) lengths.push([hours, '小时|hours?']);
  if (days > 0 && hours % 24 > 0) lengths.push([hours % 24, '小时|hours?']);
  if (minutes > 0) lengths.push([minutes, '分钟|分|minutes?']);
  if (hours > 0 && minutes % 60 > 0) lengths.push([minutes % 60, '分钟|分|minutes?']);
  return lengths.some(([count, unit]) => new RegExp('(?<!\\d)' + count + '\\s*(?:' + unit + ')').test(text));
}

// ---------------------------------------------------------------- the environments of a scene

/** What one environment (bed) is made of. A name alone is one environment with one client device. */
export interface BedPlan {
  name: string;
  /** The devices of the bed, all clients; default one, client0. */
  devices?: string[];
  /**
   * The build each device shows when the Hub looks at it. Given: the bed has a gateway that answers the Hub's version probe
   * (a loopback listener), so a booking records what its devices show. Absent: the bed has no probe and the booking says it read nothing.
   */
  builds?: Record<string, string>;
}

/** A search or a booking need: type is the pack's own word (client). */
export interface Need {
  devices?: Array<{ type: string; count: number }>;
  build?: string;
}

export interface Booked extends Told {
  /** The booking: the run that holds the environment, null when the Hub refused. */
  booking: string | null;
  /** The moment of the call by the Hub's clock: the moment the lease was taken. */
  at: Date;
}

/** One key of the lease table as circle-hub lease list prints it. */
export interface LeaseRow {
  key: string;
  bed: string;
  device: string | null;
  /** Who registered the environment; null when nobody did. */
  owner: string | null;
  /** The holder's name; null for a free prefix. */
  holder: string | null;
  run: string | null;
  since: string | null;
  until: string;
  raw: string;
}

/** A device verification of the bed that has not ended: the record the force release guard reads. */
export interface UnfinishedJob {
  job: string;
  /** The job ends: what the guard reads says nothing is running on the key any more. */
  finish(): Promise<void>;
}

export interface Scene {
  readonly tag: string;
  /** The administrator of the Hub. */
  readonly admin: TestUser;
  readonly clock: Clock;
  /** The full name of an environment declared in this scene, by its short name. */
  bed(short: string): string;
  /** A member who has the test-bed workflow and no environment assigned. */
  person(label: string): Promise<TestUser>;
  /** A member who has nothing assigned, the workflow included. */
  outsider(label: string): Promise<TestUser>;
  /** Declares the environments of the scene (once): one inventory document, one booking environment per bed. Returns their full names. */
  declare(...plans: Array<string | BedPlan>): Promise<string[]>;
  /** The administrator lets these members use these environments (default: all of the scene), and gives them the workflow: set up directly, for the members whose assignment the test does not look at. */
  allow(who: TestUser | TestUser[], beds?: string[]): Promise<void>;
  /** The same as the administrator does it: circle-hub pack assign and circle-hub executor assign, one command each. Fails loudly when a command is refused. */
  assign(member: TestUser, beds?: string[]): Promise<void>;
  /** Registers the environment under the member's name: the member built it. */
  register(as: TestUser, bed: string): Promise<Told>;
  search(as: TestUser, need?: Need): Promise<Told>;
  /** Books an environment; bed null lets the Hub pick the best match of the need. */
  book(as: TestUser, bed: string | null, need?: Need): Promise<Booked>;
  /** The booking's own lineage releases it. */
  release(as: TestUser, booking: string): Promise<Told>;
  /** The move of somebody who finds the environment held and its holder away: force release with the reason the person gave. */
  forceRelease(as: TestUser, bed: string, reason: string, devices?: string[]): Promise<Told>;
  /** The holder, or somebody continuing his lineage, uses the booking on a device of the bed (a read-only question to the device). */
  useBooking(as: TestUser, booking: string, device: string): Promise<Told>;
  /**
   * The story starts a compile of a mind map. Today a compile takes its environment by booking it, and everything the compile
   * does on the bed (writing, merging, the device verification) continues that booking as predecessor; the compile keeps the
   * environment until it ends. When the Hub takes over the booking from the model, only this function and finishCompile change.
   */
  startCompile(as: TestUser, bed: string | null, need?: Need): Promise<Booked>;
  /** The compile ends: the environment is released (today the delivery tool of the compile asks for the release of its own booking). */
  finishCompile(as: TestUser, compile: Booked): Promise<Told>;
  /** The administrator or the owner shares an environment with a colleague or with a whole team (today circle-hub executor assign). */
  share(by: TestUser, bed: string, to: { user: TestUser } | { team: string }): Promise<Cli>;
  /** The administrator creates a team with these members (circle-hub team create and add); its name. */
  team(label: string, ...members: TestUser[]): Promise<string>;
  /** The administrator frees a key by command (circle-hub lease release). */
  adminRelease(bed: string, device: string, reason: string): Promise<Cli>;
  /** Every row of the lease table of this scene's environments, as the administrator reads it. */
  leaseRows(): Promise<LeaseRow[]>;
  /** The keys somebody holds right now. */
  holds(): Promise<LeaseRow[]>;
  /** The row of the member's own page ("我能做的事") for this environment; null when the page does not list it. */
  pageRow(as: TestUser, bed: string): Promise<string | null>;
  /** How many tasks of this person the administrator's task list shows (a refused call leaves none). */
  tasksOf(who: TestUser): Promise<number>;
  /** A device verification on the key that has not ended. */
  startUnfinishedJob(bed: string, device: string, holder: TestUser): Promise<UnfinishedJob>;
  /** The device stops answering the Hub's probe (a bed declared with builds). */
  breakDevice(device: string): void;
  repairDevice(device: string): void;
}

export interface Lab {
  readonly world: World;
  readonly clock: Clock;
  readonly admin: TestUser;
  /** A fresh scene: its names (members, environments, the inventory) carry the tag, so scenes never meet in one Hub. */
  scene(tag: string): Scene;
  close(): Promise<void>;
}

const WORKFLOW = 'test-bed';

/** The Hub of a test file: one world with the test-bed workflow published and a clock the tests move. */
export async function openLab(options: { start?: string } = {}): Promise<Lab> {
  const clock = newClock(options.start ?? '2026-11-20T08:05:00.000Z');
  const world = await openWorld({ repositoryPacks: [WORKFLOW], now: () => clock.now() });
  const admin = world.hub.admin;
  const clients = new Map<string, McpClient>();
  const gateways: Array<{ close(): Promise<void> }> = [];
  let addresses = 0;
  let jobs = 0;

  const mcp = async (as: TestUser): Promise<McpClient> => {
    let client = clients.get(as.user.id);
    if (client === undefined) clients.set(as.user.id, (client = await world.mcp(as)));
    return client;
  };

  function scene(tag: string): Scene {
    const document = `story-env-${tag}`;
    const prefix = `bed/${tag}-`;
    const executors = new Map<string, string>();
    const devicesOf = new Map<string, string[]>();
    const broken = new Set<string>();
    const full = (short: string): string => `${tag}-${short}`;
    const inputs = { inventory: { external: `doc:doc:${document}` } };
    const call = async (as: TestUser, parameters: Record<string, unknown>, predecessor?: string): Promise<Told> =>
      toldOf(await (await mcp(as)).call('start_run', { pack: WORKFLOW, inputs, ...(predecessor === undefined ? {} : { predecessor }), parameters }));
    const needOf = (bed: string): Need => ({ devices: [{ type: 'client', count: devicesOf.get(bed)?.length ?? 1 }] });

    const self: Scene = {
      tag,
      admin,
      clock,
      bed: full,
      async person(label) {
        const member = await world.person(`synthetic-member-${label}-${tag}`);
        await world.hub.assignPack(member.principal, WORKFLOW);
        return member;
      },
      outsider: (label) => world.person(`synthetic-outsider-${label}-${tag}`),

      async declare(...plans) {
        const beds = plans.map((plan) => {
          const given = typeof plan === 'string' ? { name: plan } : plan;
          return { name: full(given.name), devices: given.devices ?? ['client0'], builds: 'builds' in given ? given.builds : undefined };
        });
        const manifest = {
          schema: 'test-bed-manifest@1',
          beds: beds.map((bed) => ({
            name: bed.name,
            devices: bed.devices.map((device) => ({ name: device, type: 'client', ipv4: [`192.0.2.${10 + addresses++}/26`], ipv6: [] })),
            services: [],
            reserved: [],
          })),
        };
        await world.hub.hub.docs.put(admin.principal, document, new TextEncoder().encode(JSON.stringify(manifest)), { fileName: `${document}.json` });
        const digest = (await world.hub.hub.docs.show(document))!.sha256;
        for (const [index, bed] of beds.entries()) {
          devicesOf.set(bed.name, bed.devices);
          const resources = bed.devices.map((device) => `bed/${bed.name}/${device}`);
          let source: unknown = { ...definition('http://127.0.0.1:1/mcp'), target: bed.name, manifest_sha256: digest, resources };
          if (bed.builds !== undefined) {
            // A gateway that answers the Hub's read-only version probe seat by seat, as a real gateway answers it.
            const builds = bed.builds;
            const gateway = await startEndpoint([...definition('x').allowed_tools, 'inspect_bound_seat'], async (name, args) => {
              if (name === 'open_slot' || name === 'touch_slot') return { ok: true, ticket: 'synthetic-ticket', token: 'synthetic-token', ttl: 30000 };
              if (name !== 'inspect_bound_seat') return { ok: true };
              const device = bed.devices[Number(args.seat)] ?? '';
              if (broken.has(device)) return { ok: false, output: '' };
              return { output: args.command === 'inspect version' ? `version: ${builds[device] ?? 'unknown'}` : 'address: 192.0.2.1/26' };
            });
            gateways.push(gateway);
            const raw = definition(gateway.endpoint);
            source = ExecutorDefinition.parse({
              ...raw,
              target: bed.name,
              manifest_sha256: digest,
              resources,
              allowed_tools: [...raw.allowed_tools, 'inspect_bound_seat'],
              probes: {
                ...probes,
                call: { ...probes.call, tool: 'inspect_bound_seat' },
                seats: bed.devices.map((device, at) => ({
                  seat: `${bed.name}-${device}`,
                  index: at,
                  manifest: { device: `/beds/${index}/devices/${at}`, addresses: '/interfaces', address: '/address' },
                  version: probes.seats[0]!.version,
                  interfaces: probes.seats[0]!.interfaces,
                })),
              },
            });
          }
          const executor = await addSyntheticExecutor(world.hub.records, world.hub.hub.dispatch!.registry, admin.principal, source, 'synthetic-booking-key');
          executors.set(bed.name, executor.id);
        }
        return beds.map((bed) => bed.name);
      },

      async allow(who, beds) {
        for (const member of Array.isArray(who) ? who : [who]) {
          await world.hub.assignPack(member.principal, WORKFLOW);
          for (const bed of beds ?? [...executors.keys()]) await world.hub.records.authorizations.assignResource(admin.principal, executors.get(bed)!, member.user.id);
        }
      },

      async assign(member, beds) {
        const workflow = await world.cli(admin, ['pack', 'assign', member.user.name, WORKFLOW]);
        if (workflow.code !== 0) throw new Error(`没能把工作流 ${WORKFLOW} 分配给 ${member.user.name}：${workflow.text}`);
        for (const bed of beds ?? [...executors.keys()]) {
          const done = await world.cli(admin, ['executor', 'assign', executors.get(bed)!, '--user', member.user.name]);
          if (done.code !== 0) throw new Error(`没能把 ${bed} 分配给 ${member.user.name}：${done.text}`);
        }
      },
      register: (as, bed) => call(as, { action: 'register', bed }),
      search: (as, wanted) => call(as, { action: 'search', ...(wanted === undefined ? {} : { need: wanted }) }),
      async book(as, bed, wanted) {
        const at = clock.now();
        const told = await call(as, { action: 'acquire', ...(bed === null ? {} : { bed }), need: wanted ?? (bed === null ? { devices: [{ type: 'client', count: 1 }] } : needOf(bed)) });
        return { ...told, booking: told.isError ? null : told.run, at };
      },
      release: (as, booking) => call(as, { action: 'release', booking }, booking),
      forceRelease: (as, bed, reason, devices) => call(as, { action: 'force_release', bed, reason, ...(devices === undefined ? {} : { devices }) }),
      useBooking: (as, booking, device) => call(as, { action: 'help', booking, device, line: 'show version' }, booking),
      startCompile: (as, bed, wanted) => self.book(as, bed, wanted),
      finishCompile: (as, compile) => self.release(as, compile.booking ?? ''),

      share(by, bed, to) {
        const executor = executors.get(bed);
        if (executor === undefined) throw new Error(`场景 ${tag} 里没有环境 ${bed}`);
        return world.cli(by, ['executor', 'assign', executor, ...('user' in to ? ['--user', to.user.user.name] : ['--team', to.team])]);
      },
      async team(label, ...members) {
        const name = `synthetic-team-${label}-${tag}`;
        const created = await world.cli(admin, ['team', 'create', name]);
        if (created.code !== 0) throw new Error(`没能建团队 ${name}：${created.text}`);
        for (const member of members) {
          const added = await world.cli(admin, ['team', 'add', name, member.user.name]);
          if (added.code !== 0) throw new Error(`没能把 ${member.user.name} 加进团队 ${name}：${added.text}`);
        }
        return name;
      },
      adminRelease: (bed, device, reason) => world.cli(admin, ['lease', 'release', `bed/${bed}/${device}`, '--reason', reason]),

      async leaseRows() {
        const listing = await world.cli(admin, ['lease', 'list', '--prefix', prefix]);
        if (listing.code !== 0) throw new Error(`没能列出租约：${listing.text}`);
        return listing.out.map((raw): LeaseRow => {
          const [key = '', owner = '—', holder = '—', run = '—', since = '—', until = '—'] = raw.split('\t');
          const [, bed = '', device = ''] = key.split('/');
          const named = (value: string): string | null => (value === '—' || value === '空闲' ? null : value);
          return { key, bed, device: device === '' ? null : device, owner: named(owner), holder: named(holder), run: named(run), since: named(since), until, raw };
        });
      },
      async holds() {
        return (await self.leaseRows()).filter((row) => row.holder !== null);
      },
      async pageRow(as, bed) {
        const page = await (await world.console(as)).get('/console/me');
        return listRows(page.body).find((row) => row === bed || row.startsWith(`${bed} `)) ?? null;
      },
      async tasksOf(who) {
        const page = await (await world.console(admin)).get('/console/runs');
        return tableRows(page.body).filter((row) => row.includes(who.user.name)).length;
      },
      async startUnfinishedJob(bed, device, holder) {
        // A real unfinished device verification needs a whole compile run to reach the bed; the guard of the force release reads
        // the Hub's journal of dispatch jobs, so the story writes the very record a started job leaves there (and, later, its end).
        const dispatch = world.hub.hub.dispatch!;
        const binding = {
          job: `story-job-${tag}-${++jobs}`,
          initiated_by: admin.user.id,
          executor: executors.get(bed)!,
          executor_digest: 'd'.repeat(64),
          target_key: 'synthetic-story-target',
          input: null,
          user: holder.user.id,
          resources: [`bed/${bed}/${device}`],
        };
        await dispatch.journal.append(binding, 'reservation', 'validate', 'completed', { binding });
        return { job: binding.job, finish: async () => void (await dispatch.journal.append(binding, 'complete', 'validate', 'completed', { done: true })) };
      },
      breakDevice: (device) => void broken.add(device),
      repairDevice: (device) => void broken.delete(device),
    };
    return self;
  }

  return {
    world,
    clock,
    admin,
    scene,
    async close() {
      await world.close();
      for (const gateway of gateways) await gateway.close().catch(() => undefined);
    },
  };
}
