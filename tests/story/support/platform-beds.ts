// The automation environment component and the version server of the story (steps 09 to 15): what a member's Circle, an ordinary
// MCP client, reaches through the two MCP servers the target adds to the Hub's own six tools. This file is the one place that knows
// HOW: the tool names and arguments of the environment component (bed/list, bed/match, ...), how it learns who is calling, and the
// synthetic devices behind its install hooks. The tests say only the case and the effect.
//
// The interface as it is built today:
//
//   the component        one Streamable HTTP MCP server with the bed/* tools. WHO calls is decided by the Bearer credential the
//                        member's Circle connects with: the server looks the credential up (here in the scene's own directory of
//                        members, the way a Hub looks up a member's token) and gets the user id, the name, the teams and whether he is
//                        an administrator. A "caller" argument that names anybody else is a member naming someone else.
//   the version server   a second MCP server (and the same data as plain GET routes: the XML catalog and the downloads). The component
//                        calls it to install a build; the hooks given to the component stand for the devices.
//   the devices          in memory: every hook call is written down, and a hook can be told to fail at one step of one device.
//
// The scenes here start the component by itself, with its registry in the memory of that server: what the Hub's lease table knows of
// the same environment is not part of these scenes.
//
// The two packs are loaded when a scene opens, from a path built at run time, and their types are declared here: a commit that does
// not have them must still load and type-check this file, and each test that needs them then fails by itself, saying so.
//
// When the interface changes (a credential for each member, another shape of the answers) only this file changes; the tests keep their
// words. Everything is synthetic: names are invented, addresses are from 192.0.2.0/24, and nothing outside this machine is reached.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { newClock, statesHoldingTime, type Clock } from './environments.ts';

const VERSION_TOKEN = 'synthetic-version-bearer-2';
const JUMP_HOST = '192.0.2.250';
const GATEWAY = 'http://192.0.2.250:8443/mcp';

// ---------------------------------------------------------------- what the two packs offer, as far as the story uses it

/** The identity the component works with: who calls, the teams he is in, and whether he is an administrator. */
export interface CallerIdentity {
  user_id: string;
  display_name: string;
  teams: string[];
  is_admin: boolean;
}

export interface InventoryDevice {
  name: string;
  role: string;
  model?: string;
  management_ip: string;
  interfaces: string[];
  installed_build?: string;
  /** The device a build is installed on. */
  dispatch_target: boolean;
  health: 'healthy' | 'degraded' | 'unreachable' | 'unknown';
}

/** What the member's Circle writes down when it onboards an environment: the registration of the component. */
export interface Inventory {
  schema: 'automation-bed-inventory@1';
  bed_id: string;
  jump_host: string;
  gateway_endpoint: string;
  devices: InventoryDevice[];
  capabilities: { labels: Record<string, string>; licenses: string[] };
  reserved_ips: string[];
}

/** The steps of an install, in the order the component takes them. */
export type InstallStep = 'fetch_xml' | 'download_image' | 'checksum_verify' | 'transfer_to_bed' | 'pre_flash_backup' | 'apply_image' | 'reboot_and_probe_version';

interface StepResult {
  ok: boolean;
  log_excerpt?: string;
  observed_build?: string | null;
  partition_intact?: boolean;
  rollback_ready?: boolean;
}

/** What the component calls on a device while it installs a build: the devices of the story answer these. */
interface InstallHooks {
  transferToBed(input: { device: string; build: string; imageBytes: Uint8Array; sha256: string }): Promise<StepResult>;
  preFlashBackup(input: { device: string; previousBuild: string | null }): Promise<StepResult>;
  applyImage(input: { device: string; build: string; sha256: string }): Promise<StepResult>;
  rebootAndProbeVersion(input: { device: string; targetBuild: string; previousBuild: string | null }): Promise<StepResult>;
}

/** What the version server holds of a build: its catalog entry and the bytes it serves. */
export interface StoredBuild {
  entry: {
    product: string;
    version_line: string;
    build: string;
    version: string;
    xml: string;
    artifact_url: string;
    size_bytes: number;
    sha256: string;
    estimated_install_seconds: number;
    target_models: string[];
  };
  bytes: Uint8Array;
}

interface Closing {
  close(): Promise<void>;
}
interface RunningServerLike extends Closing {
  origin: string;
  mcpUrl: string;
}
interface McpSessionLike extends Closing {
  call(name: string, args?: Record<string, unknown>): Promise<unknown>;
  listTools(): Promise<unknown>;
}

/** The exports of packs/system/automation-platform/api.ts that the story uses. */
interface PlatformPack {
  AutomationPlatformStore: new (options?: { now?: () => Date }) => object;
  startAutomationPlatformHttp(options: {
    store: object;
    /** Whose credential a Bearer token is: null when the server knows nobody by it. */
    resolveCaller?: (token: string) => CallerIdentity | null;
    versionClient?: Closing;
    upgradeExecutor?: InstallHooks;
  }): Promise<RunningServerLike>;
  connectAutomationPlatformMcpClient(options: { mcpUrl: string; token?: string }): Promise<McpSessionLike>;
}

/** The exports of packs/system/version-server/api.ts that the story uses. */
interface VersionPack {
  InMemoryVersionRepository: new (initial?: StoredBuild[]) => { findBuild(build: string): StoredBuild | null };
  makeSyntheticVersionBuild(input: {
    product: string;
    version_line: string;
    build: string;
    version: string;
    estimated_install_seconds?: number;
    payloadText?: string;
  }): StoredBuild;
  startVersionServerHttp(options: { repository: object; token?: string }): Promise<RunningServerLike>;
  connectVersionServerMcpClient(options: { mcpUrl: string; token?: string }): Promise<Closing>;
}

/** A file of the repository, by its parts: the path is built at run time, so that a commit without the file still loads this one. */
const repositoryFile = (...parts: string[]): URL => new URL(['..', '..', '..', ...parts].join('/'), import.meta.url);

/** The two packs, or a failure that says which of them this commit does not have. */
async function loadPacks(): Promise<{ platform: PlatformPack; versions: VersionPack }> {
  const platformFile = repositoryFile('packs', 'system', 'automation-platform', 'api.ts');
  const versionFile = repositoryFile('packs', 'system', 'version-server', 'api.ts');
  const lacking = [
    ...(existsSync(fileURLToPath(platformFile)) ? [] : ['自动化环境管理组件（packs/system/automation-platform）']),
    ...(existsSync(fileURLToPath(versionFile)) ? [] : ['版本服务器组件（packs/system/version-server）']),
  ];
  if (lacking.length > 0) throw new Error('这个提交上没有' + lacking.join('，也没有'));
  return { platform: (await import(platformFile.href)) as PlatformPack, versions: (await import(versionFile.href)) as VersionPack };
}

// ---------------------------------------------------------------- the builds the version server has

interface BuildSeed {
  product: string;
  line: string;
  build: string;
  version: string;
  /** Seconds one device takes to install the build: the time of an install is this times the number of devices. */
  seconds: number;
}

/** Two builds of one product line and one build of another product: the server does not know which product anybody tests. */
const CATALOG: BuildSeed[] = [
  { product: 'synthetic-os', line: '1.0', build: 'Rel_X_1', version: '1.0.1', seconds: 120 },
  { product: 'synthetic-os', line: '1.0', build: 'Rel_X_2', version: '1.0.2', seconds: 300 },
  { product: 'synthetic-other', line: '7.2', build: 'Rel_Y_9', version: '7.2.9', seconds: 90 },
];

/** The builds of the story: the one the devices show at first, the one a new version brings, and one of another product. */
export const BUILD = { old: 'Rel_X_1', next: 'Rel_X_2', other: 'Rel_Y_9' } as const;
export const PER_DEVICE_SECONDS: Record<string, number> = Object.fromEntries(CATALOG.map((seed) => [seed.build, seed.seconds]));

/** The SHA-256 of some bytes, worked out here and not by the version server, so that a download can be checked against its catalog. */
export const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Whether a text states how long something takes, as one of the given lengths in seconds, minutes or hours. */
export function statesDuration(text: string, seconds: number[]): boolean {
  return seconds.some((total) => {
    const forms = [`${total}\\s*秒`];
    if (total % 60 === 0) forms.push(`${total / 60}\\s*分钟`, `${total / 60}\\s*分(?!钟)`);
    else if (total > 60) forms.push(`${Math.floor(total / 60)}\\s*分钟?\\s*${total % 60}\\s*秒`);
    if (total % 3600 === 0) forms.push(`${total / 3600}\\s*小时`);
    return forms.some((form) => new RegExp('(?<!\\d)' + form).test(text));
  });
}

/** Whether a text says since when, or for how long, somebody has held an environment: the moment, or the length of time since then. */
export function statesHeld(text: string, since: Date, now: Date): boolean {
  return statesHoldingTime(text, since, now) || statesDuration(text, [Math.floor((now.getTime() - since.getTime()) / 1000)]);
}

// ---------------------------------------------------------------- what the component is told and what it answers

/** A member. The component knows who calls by the credential his Circle connects with: this is the identity that credential stands for. */
export interface Person {
  readonly caller: CallerIdentity;
  /** The name the answers show for him. */
  readonly name: string;
}

/** What one call was answered. */
export interface PlatformAnswer {
  isError: boolean;
  /** What Circle shows the member: the text of the answer. */
  text: string;
  /** Everything the answer tells a model: the text and the structured part. */
  said: string;
  /** The structured part of the answer. */
  data: Record<string, unknown>;
}

interface RawResult {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
}

export function answerOf(raw: unknown): PlatformAnswer {
  const result = raw as RawResult;
  const text = (result.content ?? []).filter((block) => block.type === 'text').map((block) => block.text ?? '').join('\n');
  const data = result.structuredContent ?? {};
  return { isError: result.isError === true, text, said: text + '\n' + JSON.stringify(data), data };
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

/**
 * A tool as the component lists it to a client: what it is for, and the marks that tell Circle whether to put a call of it to the person
 * (the call as a whole, or the arguments that carry his decision).
 */
export interface ToolSeen {
  name: string;
  description: string;
  readOnly: boolean | undefined;
  destructive: boolean | undefined;
  /** Circle puts every call of the tool to the person. */
  asksPerson: boolean;
  /** The arguments whose value is the person's decision: Circle fills them only after he has decided. */
  confirmationArguments: string[];
}

/** A tool of an MCP tools/list answer, read for the marks that tell a client about asking the person. */
export function toolSeen(raw: { name: string; description?: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }; _meta?: Record<string, unknown> }): ToolSeen {
  const marked = raw._meta?.['circle/confirmationArguments'];
  return {
    name: raw.name,
    description: raw.description ?? '',
    readOnly: raw.annotations?.readOnlyHint,
    destructive: raw.annotations?.destructiveHint,
    asksPerson: raw._meta?.['circle/requiresUserInteraction'] === true,
    confirmationArguments: Array.isArray(marked) ? marked.filter((name): name is string => typeof name === 'string') : [],
  };
}

/** What an answer says of one environment. */
export interface BedSeen {
  bed: string;
  owner: string | null;
  /** The address of every device. */
  ips: string[];
  /** The builds the devices show. */
  builds: string[];
  licenses: string[];
  /** Who holds it; null when it is free. */
  holder: string | null;
  /** The moment the holder took it, as the component writes it. */
  since: string | null;
  /** How many seconds the holder has held it, as the component writes it. */
  heldFor: number | null;
  /** For a match: the environment has what the need asks for. Null for a list, which asks for nothing. */
  fits: boolean | null;
  /** Everything the answer says of this one environment. */
  said: string;
}

/** What is missing in an environment for a need: in words, and the original cases that cannot be compiled because of it. */
export interface Gap {
  devices: string[];
  licenses: string[];
  blocked: string[];
  compilable: string[];
}

export interface Listing extends PlatformAnswer {
  beds: BedSeen[];
  /** By environment: only the environments that lack something. */
  gaps: Record<string, Gap>;
}

/** The view of one environment in a list or a match. */
export const seenIn = (listing: Listing, bed: string): BedSeen | undefined => listing.beds.find((view) => view.bed === bed);

function bedOf(item: Record<string, unknown>): BedSeen {
  const holding = (item.occupancy ?? null) as { holder?: string; since?: string; duration_seconds?: number } | null;
  return {
    bed: String(item.bed_id),
    owner: typeof item.owner_display === 'string' ? item.owner_display : typeof item.owner === 'string' ? item.owner : null,
    ips: strings(item.ips),
    builds: strings(item.installed_builds),
    licenses: strings(item.licenses),
    holder: holding?.holder ?? null,
    since: holding?.since ?? null,
    heldFor: holding?.duration_seconds ?? null,
    fits: typeof item.eligible === 'boolean' ? item.eligible : null,
    said: JSON.stringify(item),
  };
}

const gapOf = (item: Record<string, unknown>): Gap => ({
  devices: strings(item.missing_devices),
  licenses: strings(item.missing_licenses),
  blocked: strings(item.blocked_autoids),
  compilable: strings(item.compileable_autoids),
});

export function listingOf(answer: PlatformAnswer): Listing {
  const items = Array.isArray(answer.data.beds) ? (answer.data.beds as Array<Record<string, unknown>>) : [];
  const gaps = Array.isArray(answer.data.capability_gaps) ? (answer.data.capability_gaps as Array<Record<string, unknown>>) : [];
  return { ...answer, beds: items.map(bedOf), gaps: Object.fromEntries(gaps.map((item) => [String(item.bed_id), gapOf(item)])) };
}

/** What a refused occupation says is missing (the same words as a match, in the refusal itself). */
export const missingIn = (answer: PlatformAnswer): Gap => gapOf(answer.data);

/** One original case of a mind map and what it needs from an environment. */
export interface CaseNeed {
  id: string;
  /** The devices it needs, by kind and number. */
  devices?: Record<string, number>;
  licenses?: string[];
}

/** What a member looks for: the build to test, the devices and licences the whole job needs, and the cases of the mind map. */
export interface Need {
  build?: string;
  devices?: Record<string, number>;
  licenses?: string[];
  cases?: CaseNeed[];
}

const casesOf = (cases: CaseNeed[]) => cases.map((one) => ({ autoid: one.id, devices: one.devices ?? {}, licenses: one.licenses ?? [], labels: {} }));
const needOf = (need: Need) => ({
  ...(need.build === undefined ? {} : { target_build: need.build }),
  ...(need.devices === undefined ? {} : { devices: need.devices }),
  ...(need.licenses === undefined ? {} : { licenses: need.licenses }),
});

// ---------------------------------------------------------------- the environments

export interface DeviceSpec {
  /** The kind of the device and how many of it: dut (the device under test, the one a build is installed on), client, server, router. */
  [kind: string]: number;
}

export interface InventorySpec {
  /** The devices by kind and number. Default: two devices under test, one client, one server. */
  devices?: DeviceSpec;
  /** The licences the environment has. Default: LIC_SSL and LIC_HTTP2. */
  licenses?: string[];
  /** The build the devices under test show. Default: the old build. */
  build?: string;
}

/** What the devices of an environment show now, as a recheck is told. */
export interface DeviceNow {
  name: string;
  role: string;
  ip: string;
  model?: string;
  build?: string;
  reachable?: boolean;
}

/** The devices of a registered inventory as they are now, but for what is said to have changed (by device name). */
export function devicesNow(inventory: Inventory, changes: Record<string, { ip?: string; model?: string; build?: string; reachable?: boolean }> = {}): DeviceNow[] {
  return inventory.devices.map((device: InventoryDevice): DeviceNow => {
    const change = changes[device.name] ?? {};
    const build = change.build ?? device.installed_build;
    return {
      name: device.name,
      role: device.role,
      ip: change.ip ?? device.management_ip,
      ...(change.model === undefined ? {} : { model: change.model }),
      ...(build === undefined ? {} : { build }),
      ...(change.reachable === undefined ? {} : { reachable: change.reachable }),
    };
  });
}

// ---------------------------------------------------------------- the synthetic devices

/** What a device received when a build was written to it. */
export interface Received {
  build: string;
  sha256: string;
  bytes: Uint8Array;
}

/** The devices behind the install hooks of the component. */
export interface Fleet {
  /** The build each device runs now. */
  builds(): Record<string, string>;
  /** Every step the component took on a device, in order, as step:device. */
  calls(): string[];
  /** Whether the component has done anything to a device. */
  touched(): boolean;
  /** What the device received to be installed; null when nothing reached it. */
  received(device: string): Received | null;
  /** The device fails at this step of an install (and keeps what it ran before). */
  failAt(device: string, step: InstallStep, log?: string): void;
}

interface FleetKit {
  fleet: Fleet;
  hooks: InstallHooks;
  show(device: string, build: string): void;
}

function newFleet(): FleetKit {
  const running = new Map<string, string>();
  const written = new Map<string, string>();
  const steps: string[] = [];
  const got = new Map<string, Received>();
  const breaks = new Map<string, { step: InstallStep; log: string }>();
  const failing = (device: string, step: InstallStep): { ok: false; log_excerpt: string } | null => {
    const planned = breaks.get(device);
    return planned !== undefined && planned.step === step ? { ok: false, log_excerpt: planned.log } : null;
  };
  const hooks: InstallHooks = {
    async transferToBed({ device, build, imageBytes, sha256 }) {
      steps.push('transfer_to_bed:' + device);
      const failed = failing(device, 'transfer_to_bed');
      if (failed !== null) return failed;
      got.set(device, { build, sha256, bytes: imageBytes });
      return { ok: true };
    },
    async preFlashBackup({ device }) {
      steps.push('pre_flash_backup:' + device);
      return failing(device, 'pre_flash_backup') ?? { ok: true };
    },
    async applyImage({ device, build }) {
      steps.push('apply_image:' + device);
      const failed = failing(device, 'apply_image');
      // The write did not start: the device still has what it ran, and what it ran can be put back.
      if (failed !== null) return { ...failed, partition_intact: true, rollback_ready: true };
      written.set(device, build);
      return { ok: true };
    },
    async rebootAndProbeVersion({ device }) {
      steps.push('reboot_and_probe_version:' + device);
      const failed = failing(device, 'reboot_and_probe_version');
      if (failed !== null) return { ...failed, observed_build: running.get(device) ?? null };
      const now = written.get(device) ?? running.get(device) ?? 'unknown';
      running.set(device, now);
      written.delete(device);
      return { ok: true, observed_build: now };
    },
  };
  return {
    hooks,
    show: (device, build) => void running.set(device, build),
    fleet: {
      builds: () => Object.fromEntries(running),
      calls: () => [...steps],
      touched: () => steps.length > 0,
      received: (device) => got.get(device) ?? null,
      failAt: (device, step, log = 'synthetic device failure') => void breaks.set(device, { step, log }),
    },
  };
}

// ---------------------------------------------------------------- the version server

export interface CatalogEntry {
  product: string;
  line: string;
  build: string;
  /** The catalog of the entry's version line, as the entry links it. */
  xml: string;
  /** Where the build is downloaded, as the entry links it. */
  download: string;
  sha256: string;
}

export interface Fetched {
  status: number;
  type: string;
  text: string;
  bytes: Uint8Array;
}

export interface VersionServerSeen {
  /** A GET of the server (with its credential): the XML catalog and the downloads. */
  get(path: string): Promise<Fetched>;
  /** The catalog the server serves at its root: the XML, and the entries read from it. */
  catalog(path?: string): Promise<Fetched & { entries: CatalogEntry[] }>;
  /** What the server holds for a build: the bytes it serves and their checksum. */
  stored(build: string): StoredBuild;
}

function entriesOf(text: string): CatalogEntry[] {
  return [...text.matchAll(/<entry\s+([^>]*?)\/?>/g)].map((entry): CatalogEntry => {
    const attributes: Record<string, string> = Object.fromEntries([...(entry[1] ?? '').matchAll(/([\w-]+)="([^"]*)"/g)].map((one): [string, string] => [one[1] ?? '', one[2] ?? '']));
    return {
      product: attributes.product ?? '',
      line: attributes.version_line ?? '',
      build: attributes.build ?? '',
      xml: attributes.xml ?? '',
      download: attributes.artifact_url ?? '',
      sha256: attributes.sha256 ?? '',
    };
  });
}

// ---------------------------------------------------------------- a member's Circle at the component

export interface Acquired extends PlatformAnswer {
  /** The booking that holds the environment; null when the component refused. */
  booking: string | null;
}

/** What a whole install was answered: the last answer, and the first one (the one that says how long it takes). */
export interface Installed extends PlatformAnswer {
  first: PlatformAnswer;
}

/** The calls of one member's Circle. Who he is, is the credential his Circle connects with. */
export interface Desk {
  readonly as: Person;
  /** The tools the component lists to his client. */
  tools(): Promise<ToolSeen[]>;
  /** The environments he may use. */
  list(): Promise<Listing>;
  /** The environments he may use, set against what he needs. */
  match(need?: Need): Promise<Listing>;
  /** The environment is entered under his name. */
  register(inventory: Inventory): Promise<PlatformAnswer>;
  /** Lets a person or a team use the environment (or no longer). */
  share(bed: string, to: { user: Person } | { team: string }, op?: 'grant' | 'revoke'): Promise<PlatformAnswer>;
  /** Occupies the environment: with no time limit and no queue. */
  acquire(bed: string, options?: { need?: Need; cases?: CaseNeed[]; partial?: boolean }): Promise<Acquired>;
  release(bed: string): Promise<PlatformAnswer>;
  /** Takes the environment from whoever holds it. Without the confirmation the component only tells him whose it is. */
  forceRelease(bed: string, reason: string, confirmed?: boolean): Promise<PlatformAnswer>;
  /** The Hub looks at the environment again before a compile: what the devices show now is set against what was registered. */
  recheck(bed: string, now: DeviceNow[]): Promise<PlatformAnswer>;
  /**
   * One call of the install tool. Without the go-ahead the component answers how long the install takes. `plan` is the plan its first
   * answer named, which a call that claims no confirmation of the person brings back.
   */
  upgrade(bed: string, build: string, options?: { switching?: boolean; confirmFirst?: boolean; confirmed?: boolean; plan?: string }): Promise<PlatformAnswer>;
  /**
   * Installs a build on the devices of the environment the way Circle does it: it asks, is told how long the install takes, and then
   * goes ahead. A refusal of the first call is the answer of the whole install.
   */
  install(bed: string, build: string, options?: { switching?: boolean }): Promise<Installed>;
}

export interface PlatformScene {
  /** The component's clock: it only moves forward. */
  readonly clock: Clock;
  /** The devices of the environments, behind the install hooks. */
  readonly fleet: Fleet;
  readonly versions: VersionServerSeen;
  /** A member, entered in the scene's directory of members with his teams and whether he is an administrator. A team is a name. */
  person(label: string, options?: { teams?: string[]; admin?: boolean }): Person;
  /** An inventory of an environment: the document the member's Circle makes when it onboards one (the devices are in the fleet). */
  inventory(bed: string, spec?: InventorySpec): Inventory;
  /** Setup: the owner enters the environment under his name and shares it with these; fails loudly when a call is refused. */
  provide(owner: Person, bed: string, spec?: InventorySpec, shareWith?: Array<{ user: Person } | { team: string }>): Promise<Inventory>;
  /** A member's calls, sent with his own credential. With claiming, his Circle also writes another person into the calls: the member names someone else. */
  desk(as: Person, options?: { claiming?: Person }): Desk;
  close(): Promise<void>;
}

export interface PlatformOptions {
  /** The moment the scene starts at. */
  start?: string;
}

/** Opens a scene: the version server, the component and the synthetic devices. Fails, saying so, on a commit that has no such packs. */
export async function openPlatform(options: PlatformOptions = {}): Promise<PlatformScene> {
  const packs = await loadPacks();
  const clock = newClock(options.start ?? '2026-11-23T09:00:00.000Z');
  const repository = new packs.versions.InMemoryVersionRepository(
    CATALOG.map((seed) =>
      packs.versions.makeSyntheticVersionBuild({
        product: seed.product,
        version_line: seed.line,
        build: seed.build,
        version: seed.version,
        estimated_install_seconds: seed.seconds,
        payloadText: 'synthetic image of ' + seed.build,
      }),
    ),
  );
  const versionServer = await packs.versions.startVersionServerHttp({ repository, token: VERSION_TOKEN });
  const versionClient = await packs.versions.connectVersionServerMcpClient({ mcpUrl: versionServer.mcpUrl, token: VERSION_TOKEN });
  const kit = newFleet();
  const store = new packs.platform.AutomationPlatformStore({ now: () => clock.now() });
  // The scene's directory of members: the credential of each, and who it stands for. The component asks it on every request.
  const directory = new Map<string, CallerIdentity>();
  const credentialOf = (who: Person): string => 'synthetic-member-bearer-' + who.caller.user_id;
  const server = await packs.platform.startAutomationPlatformHttp({
    store,
    resolveCaller: (token) => directory.get(token) ?? null,
    versionClient,
    upgradeExecutor: kit.hooks,
  });
  const sessions: Closing[] = [];
  const desks = new Map<string, Desk>();
  let address = 10;

  const get = async (path: string): Promise<Fetched> => {
    const reply = await fetch(versionServer.origin + path, { headers: { authorization: 'Bearer ' + VERSION_TOKEN } });
    const bytes = new Uint8Array(await reply.arrayBuffer());
    return { status: reply.status, type: reply.headers.get('content-type') ?? '', text: new TextDecoder().decode(bytes), bytes };
  };

  function deskOf(as: Person, claiming: Person | undefined): Desk {
    // His Circle connects with his own credential. It writes a caller into a call only when he names someone else.
    const written = claiming === undefined ? {} : { caller: claiming.caller };
    let mcp: Promise<McpSessionLike> | null = null;
    const call = async (tool: string, args: Record<string, unknown>): Promise<PlatformAnswer> => {
      mcp ??= packs.platform.connectAutomationPlatformMcpClient({ mcpUrl: server.mcpUrl, token: credentialOf(as) });
      const client = await mcp;
      if (!sessions.includes(client)) sessions.push(client);
      return answerOf(await client.call(tool, { ...written, ...args }));
    };
    const upgrade: Desk['upgrade'] = (bed, build, given = {}) =>
      call('bed/upgrade', {
        bed_id: bed,
        target_build: build,
        ...(given.switching === true ? { multi_version_switch: true } : {}),
        ...(given.confirmFirst === true ? { require_confirmation: true } : {}),
        ...(given.confirmed === undefined ? {} : { confirmed: given.confirmed }),
        ...(given.plan === undefined ? {} : { plan: given.plan }),
      });
    return {
      as,
      async tools() {
        mcp ??= packs.platform.connectAutomationPlatformMcpClient({ mcpUrl: server.mcpUrl, token: credentialOf(as) });
        const client = await mcp;
        if (!sessions.includes(client)) sessions.push(client);
        const listed = (await client.listTools()) as { tools?: Array<Parameters<typeof toolSeen>[0]> };
        return (listed.tools ?? []).map((tool) => toolSeen(tool));
      },
      list: async () => listingOf(await call('bed/list', {})),
      match: async (need) => listingOf(await call('bed/match', need === undefined ? {} : { need: { ...needOf(need), ...(need.cases === undefined ? {} : { case_requirements: casesOf(need.cases) }) } })),
      register: (inventory) => call('bed/register', { inventory }),
      share: (bed, to, op = 'grant') => call('bed/share', { bed_id: bed, target_kind: 'user' in to ? 'user' : 'team', target_id: 'user' in to ? to.user.caller.user_id : to.team, op }),
      async acquire(bed, given = {}) {
        const answer = await call('bed/acquire', {
          bed_id: bed,
          ...(given.need === undefined ? {} : { need: needOf(given.need) }),
          ...(given.cases === undefined ? {} : { case_requirements: casesOf(given.cases) }),
          ...(given.partial === undefined ? {} : { allow_partial_cases: given.partial }),
        });
        return { ...answer, booking: answer.isError ? null : typeof answer.data.booking_id === 'string' ? answer.data.booking_id : null };
      },
      release: (bed) => call('bed/release', { bed_id: bed }),
      forceRelease: (bed, reason, confirmed = false) => call('bed/force_release', { bed_id: bed, reason, confirmed }),
      recheck: (bed, now) =>
        call('bed/recheck', {
          bed_id: bed,
          probe: {
            devices: now.map((device: DeviceNow) => ({
              name: device.name,
              role: device.role,
              management_ip: device.ip,
              ...(device.model === undefined ? {} : { model: device.model }),
              ...(device.build === undefined ? {} : { installed_build: device.build }),
              reachable: device.reachable ?? true,
            })),
          },
        }),
      upgrade,
      async install(bed, build, given = {}) {
        const first = await upgrade(bed, build, given);
        // The component waits for the go-ahead when its first answer only says how long the install takes.
        if (first.isError || first.data.confirmation_required !== true) return { ...first, first };
        return { ...(await upgrade(bed, build, { ...given, confirmed: true })), first };
      },
    };
  }

  const self: PlatformScene = {
    clock,
    fleet: kit.fleet,
    versions: {
      get,
      async catalog(path = '/version/index.xml') {
        const fetched = await get(path);
        return { ...fetched, entries: entriesOf(fetched.text) };
      },
      stored(build) {
        const found = repository.findBuild(build);
        if (found === null) throw new Error('版本服务器里没有版本 ' + build);
        return found;
      },
    },
    person(label, given = {}) {
      const name = 'synthetic-member-' + label;
      const who: Person = { name, caller: { user_id: 'usr_synthetic_' + label, display_name: name, teams: given.teams ?? [], is_admin: given.admin === true } };
      directory.set(credentialOf(who), who.caller);
      return who;
    },
    inventory(bed, spec = {}) {
      const build = spec.build ?? BUILD.old;
      const counts = spec.devices ?? { dut: 2, client: 1, server: 1 };
      const devices = Object.entries(counts).flatMap(([kind, count]) =>
        Array.from({ length: count }, (_unused, at): InventoryDevice => {
          const name = kind + String(at);
          const installs = kind === 'dut';
          const ip = '192.0.2.' + String(address++);
          if (installs) kit.show(name, build);
          return {
            name,
            role: kind,
            ...(installs ? { model: 'dut-model-1', installed_build: build } : {}),
            management_ip: ip,
            interfaces: [ip + '/26'],
            dispatch_target: installs,
            health: 'healthy',
          };
        }),
      );
      return {
        schema: 'automation-bed-inventory@1',
        bed_id: bed,
        jump_host: JUMP_HOST,
        gateway_endpoint: GATEWAY,
        devices,
        capabilities: { labels: {}, licenses: spec.licenses ?? ['LIC_SSL', 'LIC_HTTP2'] },
        reserved_ips: [],
      };
    },
    async provide(owner, bed, spec = {}, shareWith = []) {
      const inventory = self.inventory(bed, spec);
      const owned = self.desk(owner);
      const registered = await owned.register(inventory);
      if (registered.isError) throw new Error('没能登记环境 ' + bed + '：' + registered.said);
      for (const to of shareWith) {
        const shared = await owned.share(bed, to);
        if (shared.isError) throw new Error('没能把环境 ' + bed + ' 分享出去：' + shared.said);
      }
      return inventory;
    },
    desk(as, given = {}) {
      const key = as.caller.user_id + '>' + (given.claiming?.caller.user_id ?? '');
      let found = desks.get(key);
      if (found === undefined) desks.set(key, (found = deskOf(as, given.claiming)));
      return found;
    },
    async close() {
      for (const session of sessions) await session.close().catch(() => undefined);
      await server.close().catch(() => undefined);
      await versionClient.close().catch(() => undefined);
      await versionServer.close().catch(() => undefined);
    },
  };
  return self;
}

/** Runs a scene and closes its servers afterwards, whatever the scene did. */
export async function withPlatform<T>(run: (platform: PlatformScene) => Promise<T>, options: PlatformOptions = {}): Promise<T> {
  const platform = await openPlatform(options);
  try {
    return await run(platform);
  } finally {
    await platform.close();
  }
}
