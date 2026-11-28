// The story beds of steps 10 and 11 (building a test environment and onboarding it to the Hub): what the story tests of those
// two steps share. Every call that depends on how a Hub door is spelled lives here, so that when a door changes its name or its
// arguments only this file changes: searching, booking, releasing, forcing a release, registering an environment under a
// member's name, asking a device and reading a device, lending an environment to a member, reading who owns and holds what,
// and starting work on the devices of a booked environment.
//
// "Starting to compile" (the goal's words) is, on the Hub side, the moment the Hub puts work on the devices of the booked
// environment: after an accepted submission it checks every device first and only then sends. The install of a build on a whole
// booked environment (the bed-install workflow) is the lightest workflow of this repository that goes that whole way, so it
// stands for a compile here: the device checks, what is sent and what the member is told are the same ones.
//
// Two kinds of environment stand behind a gateway here. One an administrator onboarded by hand (declareDeviceBed: its inventory
// document and its executor, which he lends to a member with lendBed). The other a member onboarded himself (declareProgramBed): what
// an administrator did before the member came is register the verification program of the scene, an executor disabled and with no
// devices at the address of the gateway; the member then registers his environment through the component the Hub hosts (register,
// with his own token), naming that address and the devices the gateway knows; the Hub binds it, makes the environment's inventory
// document and its executor, and gives the executor to him (decision 202). Nobody assigns him anything: that is his own act.
//
// Everything is synthetic: the Hub is assembled in this process on a temporary PostgreSQL (hub/server/testing-real.ts through
// support/s05-14/world.ts); the devices of an environment are a loopback gateway that counts every call it gets and answers what
// the test tells it to; addresses are in 192.0.2.0/24; names are invented. Nothing outside the machine is reached.
import BED_INSTALL_PACK from '../../../packs/workflow/bed-install/pack.json' with { type: 'json' };
import PROFILE from '../../../packs/workflow/bed-install/examples/bed-install-profile.json' with { type: 'json' };
import { ExecutorDefinition, readRunJobs } from '../../../hub/dispatch/api.ts';
import { addSyntheticExecutor } from '../../../hub/dispatch/testing/credentials.ts';
import { definition } from '../../../hub/dispatch/testing/definition.ts';
import { startEndpoint } from '../../../hub/dispatch/testing/server.ts';
import { sha256Hex } from '../../../hub/records/api.ts';
import type { TestUser } from '../../../hub/server/testing-real.ts';
import { productSite, twoNameProduct, type ProductPack, type ProductSite } from '../../acceptance/support/env.ts';
import type { McpClient } from '../../acceptance/support/mcp.ts';
import { hostedMember, openHosted } from './hosted-component.ts';
import type { Inventory as Registration } from './platform-beds.ts';
import { openWorld, type World } from './s05-14/world.ts';
import { lacks } from './story-hub.ts';

// ---------------------------------------------------------------- what a member is told

/** What an answer of the Hub tells a member: the text Circle shows, every error's message and next step, every dispatch note. */
export interface Told {
  isError: boolean;
  text: string;
  /** Everything the answer says, in one text: what the member reads. */
  said: string;
  /** What the Hub says about the work on the devices (its dispatch notes), apart from the claim text of the answer. */
  notes: string;
  codes: string[];
  /** The run the answer is about, when the Hub started one. */
  run: string | null;
  /** The jobs the Hub started on the devices for this answer (a dispatch note carries one). */
  jobs: string[];
}

interface Spoken {
  isError: boolean;
  text: string;
  out: {
    errors: ReadonlyArray<{ code: string; message: string; fix?: string | undefined }>;
    run?: { run: string } | undefined;
    dispatch?: ReadonlyArray<{ text: string; job?: string | undefined }> | undefined;
  };
}

export function told(answer: Spoken): Told {
  const errors = answer.out.errors ?? [];
  const notes = answer.out.dispatch ?? [];
  return {
    isError: answer.isError,
    text: answer.text,
    said: [answer.text, ...errors.flatMap((error) => [error.message, error.fix ?? '']), ...notes.map((note) => note.text)].join('\n'),
    notes: notes.map((note) => note.text).join('\n'),
    codes: errors.map((error) => error.code),
    run: answer.out.run?.run ?? null,
    jobs: notes.flatMap((note) => (note.job === undefined ? [] : [note.job])),
  };
}

/** The facts of the goal about whose an environment is and who holds it that a text does not state (an empty list: it states them all). */
export function lackingOwnerAndHolder(said: string, who: { owner?: TestUser; holder?: TestUser }): string[] {
  const named = (member: TestUser) => new RegExp(member.user.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return lacks(said, {
    ...(who.owner === undefined ? {} : { ['这套环境是谁的（' + who.owner.user.name + '）']: named(who.owner) }),
    ...(who.holder === undefined ? {} : { ['现在谁占着（' + who.holder.user.name + '）']: named(who.holder) }),
  });
}

// ---------------------------------------------------------------- the doors: test-bed (searching, booking, ownership, devices)

/** The environments a test-bed call is about: the named inventory document of the administrator. */
export interface Inventory {
  document: string;
}

const inputsOf = (inventory: Inventory) => ({ inventory: { external: 'doc:doc:' + inventory.document } });
const callBed = async (client: McpClient, inventory: Inventory, parameters: Record<string, unknown>, predecessor?: string): Promise<Told> =>
  told(await client.call('start_run', { pack: 'test-bed', inputs: inputsOf(inventory), ...(predecessor === undefined ? {} : { predecessor }), parameters }));

/** Which environments a member's search shows, with what it says about each. */
export interface Searched extends Told {
  beds: Array<{ bed: string; summary: string }>;
}

/** A member looks for environments (no need given: every environment of the inventory, with who holds what). */
export async function search(client: McpClient, inventory: Inventory): Promise<Searched> {
  const answer = await client.call('start_run', { pack: 'test-bed', inputs: inputsOf(inventory), parameters: { action: 'search' } });
  const items = (answer.out as { run?: { items?: Array<{ id: string; summary?: string }> } }).run?.items ?? [];
  return { ...told(answer), beds: items.map((item) => ({ bed: item.id, summary: item.summary ?? '' })) };
}

/** A member books a whole environment: every device of the given kinds, no end time (the run that took it holds it). */
export function acquire(client: McpClient, inventory: Inventory, bed: string, devices: Array<{ type: string; count: number }>): Promise<Told> {
  return callBed(client, inventory, { action: 'acquire', bed, need: { devices } });
}

/** A booking's lineage releases it. */
export function release(client: McpClient, inventory: Inventory, booking: string): Promise<Told> {
  return callBed(client, inventory, { action: 'release', booking }, booking);
}

/** The owner of an environment (or an administrator) frees what someone holds of it, with a reason. */
export function forceRelease(client: McpClient, inventory: Inventory, bed: string, reason: string): Promise<Told> {
  return callBed(client, inventory, { action: 'force_release', bed, reason });
}

/** A member reads what a device prints for a read-only command. The booking is the run that took the device. */
export function readDevice(client: McpClient, inventory: Inventory, request: { booking: string; device: string; line: string }): Promise<Told> {
  return callBed(client, inventory, { action: 'read', booking: request.booking, device: request.device, line: request.line }, request.booking);
}

/** A member asks a device what a command line expects at each position. */
export function askDevice(client: McpClient, inventory: Inventory, request: { booking: string; device: string; line: string }): Promise<Told> {
  return callBed(client, inventory, { action: 'help', booking: request.booking, device: request.device, line: request.line }, request.booking);
}

// ---------------------------------------------------------------- the devices of an environment: a gateway that counts

/** What the devices of one environment answer; a test changes it to make an environment wrong. */
export interface DeviceBehavior {
  /** How many devices the gateway says it sees (the executor wants every device of the environment). */
  seats: number;
  /** The version a device prints, by device name; absent: the build the run locked. */
  version: Record<string, string>;
  /** The addresses a device prints, by device name; absent: those of the inventory. */
  addresses: Record<string, string[]>;
}

export interface Gateway {
  endpoint: string;
  behavior: DeviceBehavior;
  /** The names of the calls the gateway got, in order. */
  calls(): string[];
  /** The lines a member asked or read on the devices (the commands that are neither the version nor the interfaces). */
  lines(): string[];
  /** How many times work was sent to the devices (the one call that changes anything). */
  sent(): number;
}

export interface DeviceSpec {
  name: string;
  type: 'load-balancer' | 'client';
  address: string;
}

/** Every environment of these stories has the same shape: two load balancers, one client. */
export const DEVICES: readonly DeviceSpec[] = [
  { name: 'story-dut0', type: 'load-balancer', address: '192.0.2.10/26' },
  { name: 'story-dut1', type: 'load-balancer', address: '192.0.2.74/26' },
  { name: 'story-client0', type: 'client', address: '192.0.2.130/26' },
];
/** The need that books the whole of such an environment. */
export const WHOLE_BED = [{ type: 'load-balancer', count: 2 }, { type: 'client', count: 1 }];

/** The line every upgrade case writes when it ends; only the executor definition knows it. */
const FINISH = 'SYNTHETIC_UPGRADE_END';
const HELP = {
  line_pattern: '^[A-Za-z0-9 ._:/"\'-]{1,500}$',
  call: { tool: 'ask_position', arguments: { seat: { $value: 'seat_index' }, line: { $value: 'line' }, ticket: { $value: 'lease_id' } } },
  text: '/help',
  caret_only: '/caret',
  entered: '/entered',
  cleared: '/cleared',
};
/** A read-only line a member reads on a device, and what the device prints for it. */
export const PEERS_LINE = 'inspect peers';
export const PEERS_OUTPUT = 'peers:\nname      address\npeer-1    192.0.2.7';

// ---------------------------------------------------------------- the device world: a Hub that can put work on devices

export interface DeviceWorld {
  world: World;
  product: ProductPack;
  site: ProductSite;
  /** The build the devices print and the runs lock (the one build the synthetic build site releases). */
  build: string;
  /** The administrator's published install profile (what the bed-install workflow reads), by document name. */
  profile: string;
  /** Every environment declared in this Hub: their gateways are closed with it. */
  beds: Array<{ close(): Promise<void> }>;
  close(): Promise<void>;
}

const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
/** A ceiling for waiting on a job that must end by itself: ten times the longest a job takes, not a limit on how fast it is. */
const CEILING_MS = 120_000;

/**
 * A Hub with the test-bed and bed-install workflows, one product whose build site is a loopback stub (so that a run can lock the
 * build the devices print), and the install profile published. Nothing is booked yet.
 */
export async function openDeviceWorld(): Promise<DeviceWorld> {
  const product = await twoNameProduct();
  const site = await productSite();
  // The format skills are what reads the build site and the command trees: a run locks a build only through them.
  const world = await openWorld({
    repositoryPacks: [product.id, 'build-site', 'test-bed', 'bed-install', 'case-compile'],
    stubs: true,
    buildSite: site.site(),
    mindmapSkill: true,
    workbookSkill: true,
    xmlSkill: true,
    htmlSkill: true,
  });
  const beds: DeviceBed[] = [];
  try {
    const hub = world.hub;
    await hub.addResource({ system_pack: 'build-site', name: '合成构建站', environment: 'test', origins: { 'build-site': hub.stubs!.buildSite.origin + site.SITE_BASE }, settings: { index_page: 'index.html' } });
    for (const active of await hub.hub.registry.activeProducts()) {
      for (const variable of active.product.variables ?? []) await hub.records.variables.setVariable(hub.admin.principal, variable.name, variable.default, '故事测试：显式部署设置');
    }
    const synced = await hub.knowledgeSync(product.line, { options: { case_index: false } });
    if (synced.error !== null) throw new Error('故事测试的知识同步没有成功：' + JSON.stringify(synced).slice(0, 600));
    const profile = 'story-install-profile';
    await hub.hub.docs.put(hub.admin.principal, profile, bytes(PROFILE), { fileName: profile + '.json' });
    // The administrator is a member of the test-bed workflow too (the goal wants administrators to use every workflow without it).
    await hub.assignPack(hub.admin.principal, 'test-bed');
    return {
      world,
      product,
      site,
      build: site.RELEASED,
      profile,
      beds,
      async close() {
        for (const bed of beds) await bed.close().catch(() => undefined);
        await world.close();
      },
    };
  } catch (error) {
    for (const bed of beds) await bed.close().catch(() => undefined);
    await world.close().catch(() => undefined);
    throw error;
  }
}

/** A member of that Hub: the test-bed and install workflows assigned (the product's knowledge is readable through case-compile). */
export async function memberOf(dw: DeviceWorld, name: string): Promise<TestUser> {
  const user = await dw.world.person(name);
  for (const pack of ['test-bed', 'bed-install', 'case-compile']) await dw.world.hub.assignPack(user.principal, pack);
  return user;
}

/** One environment with devices behind a gateway: its inventory document, its booking environment (executor) and its gateway. */
export interface DeviceBed {
  bed: string;
  inventory: Inventory;
  devices: readonly DeviceSpec[];
  executor: string;
  gateway: Gateway;
  close(): Promise<void>;
}

/**
 * One environment a member onboards himself, and the verification program the administrator registered for it before he came. The
 * environment has no inventory document and no executor until the member registers it (register): the Hub makes them then.
 */
export interface ProgramBed {
  bed: string;
  /** The inventory document the Hub makes for the environment when the member registers it: the booking workflow reads it. */
  inventory: Inventory;
  devices: readonly DeviceSpec[];
  /** The verification program the administrator registered: the executor of the scene, disabled, with no devices, at the gateway's address. */
  program: string;
  /** Where the gateway listens: the address the registration names, to say which program the member means. */
  address: string;
  gateway: Gateway;
  close(): Promise<void>;
}

/** The gateway that stands for the devices of one environment, and the executor definition that reaches it. */
interface Rigged {
  bed: string;
  devices: readonly DeviceSpec[];
  /** The inventory of the environment as the booking workflow reads it. */
  manifest: unknown;
  /** The executor of the environment: its devices and the digest of its inventory, the way an administrator writes it by hand. */
  configured: ExecutorDefinition;
  gateway: Gateway;
  close(): Promise<void>;
}

/** Starts the gateway of one environment (the tag tells it from the others of the same Hub) and writes the executor definition that reaches it. */
async function rigDevices(dw: DeviceWorld, tag: string): Promise<Rigged> {
  const hub = dw.world.hub;
  const bed = 'story-bed-' + tag;
  const devices = DEVICES;
  const manifest = {
    schema: 'test-bed-manifest@1',
    beds: [{ name: bed, devices: devices.map((device) => ({ name: device.name, type: device.type, ipv4: [device.address], ipv6: [], interfaces: [device.address] })), services: [], reserved: [] }],
  };
  const sha = sha256Hex(bytes(manifest));

  const behavior: DeviceBehavior = { seats: devices.length, version: {}, addresses: {} };
  const calls: string[] = [];
  const lines: string[] = [];
  let sent = 0;
  let latest: { request: string; key: string; digest: string; ids: string[] } | undefined;
  const gateway = await startEndpoint([...definition('x').allowed_tools, 'inspect_seat', 'ask_position'], (name, args) => {
    calls.push(name);
    if (name === 'open_slot' || name === 'touch_slot') return { ok: true, ticket: 'synthetic-ticket', token: 'synthetic-fence', ttl: 60000 };
    if (name === 'close_slot') return { ok: true };
    if (name === 'inspect_slot') return { build: dw.build, seats: behavior.seats, reachable: true };
    if (name === 'inspect_seat') {
      const device = devices[Number(args.seat)];
      const command = String(args.command);
      if (device === undefined) return { output: '' };
      if (command === 'inspect version') return { output: 'version: ' + (behavior.version[device.name] ?? dw.build) };
      if (command === 'inspect interfaces') return { output: (behavior.addresses[device.name] ?? [device.address]).map((address) => 'address: ' + address).join('\n') };
      lines.push(command);
      return { output: command === PEERS_LINE ? PEERS_OUTPUT : '' };
    }
    if (name === 'ask_position') {
      lines.push(String(args.line));
      return { help: 'set    configure\nshow   show', caret: false, entered: false, cleared: true };
    }
    if (name === 'send_blob') {
      sent += 1;
      const payload = Buffer.from(String(args.blob), 'base64');
      latest = { request: String(args.request), key: 'synthetic-install-' + sent, digest: sha256Hex(payload), ids: args.ids as string[] };
      return { request: latest.request, ok: true, key: latest.key, digest: latest.digest, ids: latest.ids };
    }
    if (name === 'inspect_blob') return { state: 'ended', exit: 0 };
    if (name === 'read_blob') return { ...latest, submitted: new Date().toISOString(), rows: (latest?.ids ?? []).map((id) => ({ id, outcome: 'good', log: 'synthetic upgrade ' + id + '\n' + FINISH + ' 1' })), complete: true };
    return { ok: true };
  });
  try {
    // The audit that says the gateway's question tool never presses return: the evidence of the premise "read only".
    const audit = await hub.records.artifacts.ingest({ bytes: new TextEncoder().encode('synthetic audit of the question tool'), mediaType: 'text/plain', origin: { upload: { session: 'story-' + tag } }, author: { user: hub.admin.principal.id }, provenanceType: 'declared', visibility: { readers: [hub.admin.principal.id], admins: true, packs: [], shareable: false } });
    const raw = definition(gateway.endpoint);
    const configured = ExecutorDefinition.parse({
      ...raw,
      target: bed,
      manifest_sha256: sha,
      resources: devices.map((device) => 'bed/' + bed + '/' + device.name),
      precheck_context: { product: dw.product.line },
      allowed_tools: [...raw.allowed_tools, 'inspect_seat', 'ask_position'],
      refused_tools: ['synthetic_admin_reset'],
      conditions: raw.conditions.map((condition) => (condition.pointer === '/seats' ? { ...condition, at_least: devices.length } : condition)),
      probes: {
        devices: '/beds/0/devices',
        command_pattern: '^inspect [a-z0-9 ._:/-]{1,200}$',
        call: { tool: 'inspect_seat', arguments: { seat: { $value: 'seat_index' }, command: { $value: 'command' }, ticket: { $value: 'lease_id' } } },
        output: '/output',
        seats: devices.map((device, index) => ({
          seat: device.name,
          index,
          manifest: { device: '/beds/0/devices/' + index, addresses: '/interfaces', address: '' },
          version: { command: 'inspect version', pattern: '^version: (?<value>.+)$' },
          interfaces: { command: 'inspect interfaces', pattern: '^address: (?<value>.+)$' },
        })),
        help: HELP,
        read: { max_chars: 16000, max_reads: 1 },
      },
      premises: { read_only: { version: '1', evidence: ['src:' + audit.body.sha256] } },
      result: { ...raw.result, request_id: '/request', log: '/log', closing_marker: FINISH },
      proof: { ...raw.proof, package: 'bed-install', requirement: 'install', slot: 'request', warrant_id: 'bed-install.install@' + BED_INSTALL_PACK.version },
    });
    return {
      bed,
      devices,
      manifest,
      configured,
      gateway: { endpoint: gateway.endpoint, behavior, calls: () => [...calls], lines: () => [...lines], sent: () => sent },
      close: () => gateway.close(),
    };
  } catch (error) {
    await gateway.close().catch(() => undefined);
    throw error;
  }
}

/**
 * Publishes the inventory of one environment, starts the gateway that stands for its devices and registers the booking
 * environment that reads the devices through it: the way an administrator onboards an environment today. The tag tells this
 * environment from the others of the same Hub.
 */
export async function declareDeviceBed(dw: DeviceWorld, tag: string): Promise<DeviceBed> {
  const hub = dw.world.hub;
  const rig = await rigDevices(dw, tag);
  try {
    const document = 'story-inventory-' + tag;
    await hub.hub.docs.put(hub.admin.principal, document, bytes(rig.manifest), { fileName: document + '.json' });
    const registered = await addSyntheticExecutor(hub.records, hub.hub.dispatch!.registry, hub.admin.principal, rig.configured, 'synthetic-story-key-' + tag);
    const made: DeviceBed = { bed: rig.bed, inventory: { document }, devices: rig.devices, executor: registered.id, gateway: rig.gateway, close: rig.close };
    dw.beds.push(made);
    return made;
  } catch (error) {
    await rig.close().catch(() => undefined);
    throw error;
  }
}

/** The name of the inventory document the Hub makes for a member's environment when he registers it (the Hub's own prefix). */
const inventoryDocumentOf = (bed: string): string => 'member-bed-' + bed;

/**
 * What an administrator does before the member comes: starts the gateway that stands for the devices of one environment and registers the
 * verification program for it: the executor of the scene (its credential, its documents, its probes), disabled, with no devices and no
 * inventory digest, at the gateway's address. One program serves one environment, so each environment has a gateway and a program of its
 * own. The administrator publishes no inventory and registers no executor for the environment itself: the member's registration does that.
 */
export async function declareProgramBed(dw: DeviceWorld, tag: string): Promise<ProgramBed> {
  const hub = dw.world.hub;
  const rig = await rigDevices(dw, tag);
  try {
    const program = await addSyntheticExecutor(
      hub.records,
      hub.hub.dispatch!.registry,
      hub.admin.principal,
      { ...rig.configured, enabled: false, resources: [], manifest_sha256: null, target: 'story-program-' + tag },
      'synthetic-story-key-' + tag,
    );
    const made: ProgramBed = { bed: rig.bed, inventory: { document: inventoryDocumentOf(rig.bed) }, devices: rig.devices, program: program.id, address: rig.gateway.endpoint, gateway: rig.gateway, close: rig.close };
    dw.beds.push(made);
    return made;
  } catch (error) {
    await rig.close().catch(() => undefined);
    throw error;
  }
}

/**
 * What a member's Circle writes down when it onboards the environment of a program rig: the address of the program the environment is to
 * be verified by, and the devices the gateway behind it knows, in its order and with its addresses.
 */
function registrationOf(dw: DeviceWorld, rig: ProgramBed): Registration {
  return {
    schema: 'automation-bed-inventory@1',
    bed_id: rig.bed,
    jump_host: '192.0.2.250',
    gateway_endpoint: rig.address,
    devices: rig.devices.map((device) => {
      const installs = device.type === 'load-balancer';
      return {
        name: device.name,
        role: device.type,
        ...(installs ? { model: 'dut-model-1', installed_build: dw.build } : {}),
        management_ip: device.address.split('/')[0]!,
        interfaces: [device.address],
        dispatch_target: installs,
        health: 'healthy' as const,
      };
    }),
    capabilities: { labels: {}, licenses: [] },
    reserved_ips: [],
  };
}

const toldOf = (answer: { isError: boolean; text: string; said: string }): Told => ({ isError: answer.isError, text: answer.text, said: answer.said, notes: '', codes: [], run: null, jobs: [] });

/**
 * A member registers his environment himself, through the component the Hub hosts, with his own token: the Hub binds it to the program at
 * the address he names, makes its inventory document and its executor, and gives him the executor. What the component answered.
 */
export async function register(dw: DeviceWorld, member: TestUser, rig: ProgramBed): Promise<Told> {
  const desk = await openHosted(dw.world.hub, hostedMember(member));
  return toldOf(await desk.register(registrationOf(dw, rig)));
}

/** The owner lets a colleague use his environment, through the component (what he does today to share it, step 14): the executor of the environment is given to him. */
export async function shareBed(dw: DeviceWorld, owner: TestUser, rig: ProgramBed, to: TestUser): Promise<Told> {
  const desk = await openHosted(dw.world.hub, hostedMember(owner));
  return toldOf(await desk.share(rig.bed, 'user', to.user.id));
}

/** The environment is lent to a member: what an administrator does today to let him use it (circle-hub executor assign). */
export async function lendBed(dw: DeviceWorld, deviceBed: DeviceBed, member: TestUser): Promise<void> {
  const lent = await dw.world.cli(dw.world.hub.admin, ['executor', 'assign', deviceBed.executor, '--user', member.user.name]);
  if (lent.code !== 0) throw new Error('管理员没能把环境分给 ' + member.user.name + '：' + lent.text);
}

/** One row of what the administrator reads with circle-hub lease list: who registered an environment and who holds a device of it. */
export interface LeaseRow {
  key: string;
  owner: string | null;
  holder: string | null;
}

/** The lease table of an environment as the administrator reads it (columns: key, owner, holder, run, since, until). */
export async function leaseRows(dw: DeviceWorld, deviceBed: Pick<DeviceBed, 'bed'>): Promise<LeaseRow[]> {
  const listing = await dw.world.cli(dw.world.hub.admin, ['lease', 'list', '--prefix', 'bed/' + deviceBed.bed + '/']);
  if (listing.code !== 0) throw new Error('没能列出租约：' + listing.text);
  const named = (value: string | undefined): string | null => (value === undefined || value === '—' || value === '空闲' || value === '' ? null : value);
  return listing.out.map((line) => {
    const [key = '', owner, holder] = line.split('\t');
    return { key, owner: named(owner), holder: named(holder) };
  });
}

// ---------------------------------------------------------------- starting work on the devices

/** The install of a build on a booked environment: the run the Hub started for it and the claim handed in. */
export interface InstallAttempt {
  /** The answer to starting the run (a refusal when the Hub did not start one). */
  started: Told;
  /** The run the Hub started; null when it refused. */
  run: string | null;
  /**
   * Hands the one claim in (the same bytes each time): the Hub checks every device and, when they pass, sends. Handing it in again
   * is how a member asks the Hub to try once more. When the Hub did not start a run, this is the refusal that start was answered with.
   */
  submit(): Promise<Told>;
  /** Waits until every job the Hub started for this run has ended (a ceiling, not a limit on how fast it must be). */
  settle(): Promise<void>;
}

const TARGET_BUILD = 'Rel_DEMO_9_2_1_8';

/**
 * A member starts the install of a build on the environment booked in booking. Nothing is handed in yet: submit() does that.
 * The documents the run reads are the environment's inventory and the published install profile, unless he names others.
 */
export async function startInstall(
  dw: DeviceWorld,
  client: McpClient,
  deviceBed: Pick<DeviceBed, 'bed' | 'inventory'>,
  booking: string,
  documents: { inventory?: string; profile?: string } = {},
): Promise<InstallAttempt> {
  const reference = await client.upload(bytes({ schema: 'bed-install@1', build: TARGET_BUILD, image: 'SYNOS-' + TARGET_BUILD + '.img' }), 'install.json', 'application/json');
  const answer = await client.call('start_run', {
    pack: 'bed-install',
    product: dw.product.names[0],
    build: dw.build,
    predecessor: booking,
    inputs: {
      inventory: { external: 'doc:doc:' + (documents.inventory ?? deviceBed.inventory.document) },
      profile: { external: 'doc:doc:' + (documents.profile ?? dw.profile) },
      request: { reference },
    },
    parameters: { bed: deviceBed.bed },
  });
  const started = told(answer);
  const run = answer.out.run;
  let startedJobs = false;
  return {
    started,
    run: run?.run ?? null,
    async submit() {
      if (run === undefined) return started;
      const submission = {
        run: run.run,
        model: 'synthetic-scripted-model',
        items: run.items.map((item) => ({ item: item.id, handling: 'handled', slots: { reason: [{ text: '合成依据：要装 ' + TARGET_BUILD, data: { build: TARGET_BUILD } }] } })),
      };
      const submitted = told(await client.call('submit_result', submission));
      if (submitted.jobs.length > 0) startedJobs = true;
      return submitted;
    },
    async settle() {
      if (run === undefined || !startedJobs) return;
      const hub = dw.world.hub;
      const deadline = Date.now() + CEILING_MS;
      for (;;) {
        const jobs = await readRunJobs(hub.records, hub.hub.dispatch!, hub.admin.principal, run.run);
        if (jobs.length > 0 && jobs.every((job) => job.ended)) return;
        if (Date.now() > deadline) throw new Error('the jobs of run ' + run.run + ' did not end: ' + JSON.stringify(jobs.map((job) => [job.job, job.ended])));
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
  };
}
