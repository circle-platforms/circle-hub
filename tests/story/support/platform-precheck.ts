// The automation environment component of step 11 (packs/system/automation-platform): what the story tests of the rules of the
// environment check, of registering an environment under a member's name, of the differences between what is read and what is
// asked, of other people's systems on an environment, of what the devices hold from before and of the text given to the model
// share. Every call that depends on how a tool of the component is spelled lives here, so that when a door changes its name or
// its arguments only this file changes.
//
// How a member's Circle reaches the component: it is an ordinary MCP server (the tools whose names start with bed/). It is
// started here through its exported start function on loopback and connected with the client the pack exports. Two facts of that
// door shape what the tests can say:
//
//   - Who is calling. Each member's Circle connects with that member's own Bearer credential; the server looks the credential up
//     (here in the scene's directory of members, the way a Hub looks up a member's token) and so knows the account, whether he is
//     an administrator and his teams. A member who also writes somebody else into the caller argument of a call is naming
//     someone else: a test does that here, with stating.
//   - The devices. The checks of the environment read devices through functions the server owns (the check of a repair item, of the
//     result channel and of what a device holds, the repair, the clearing); a JSON argument cannot carry a function. The test bed
//     therefore gives the server its devices: a stand-in that answers what a test tells it to and counts what it is asked, the way
//     the gateway of support/s10-11.ts stands for the devices of the Hub. What a member passes in the arguments of a call is data
//     only (what Circle read from the jump host, the version it saw, whether he agreed), as it is for a real client.
//
// Everything is synthetic: addresses are in 192.0.2.0/24, names are invented, nothing outside the machine is reached.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { McpClient } from '../../acceptance/support/mcp.ts';
import { DEVICES, type DeviceSpec } from './s10-11.ts';

// ---------------------------------------------------------------- the component's module

// The component is loaded when a scene opens, not when this file is read: a commit without it (the story tests are written ahead
// of the packs) still loads and type-checks these files, and each scene that needs the component fails by itself, saying so. The
// few shapes the tests need of its module are declared here, not imported.

/** The identity of a member: the one his credential stands for, or the one a call states. */
interface StatedCaller {
  user_id: string;
  display_name: string;
  teams: string[];
  is_admin: boolean;
}

/** What the component's store answers: the text a member reads, and the structured part. */
interface StoreResult {
  ok: boolean;
  text: string;
  code?: string;
  data?: Record<string, unknown>;
}

/** What the three tools that touch the devices are given. */
interface DeviceCall {
  bed_id: string;
  probe?: Record<string, unknown>;
  [argument: string]: unknown;
}

/** The part of the component's store the test bed gives devices to: the check of an environment, the repair and the clearing. */
interface ComponentStore {
  precheck(caller: StatedCaller, input: DeviceCall): Promise<StoreResult>;
  repair(caller: StatedCaller, input: DeviceCall): Promise<StoreResult>;
  clean(caller: StatedCaller, input: DeviceCall): Promise<StoreResult>;
}

interface ComponentServer {
  origin: string;
  mcpUrl: string;
  close(): Promise<void>;
}

interface ComponentClient {
  listTools(): Promise<unknown>;
  call(name: string, args?: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

interface ComponentModule {
  AutomationPlatformStore: new () => ComponentStore;
  startAutomationPlatformHttp(options: { store: ComponentStore; resolveCaller?: (token: string) => StatedCaller | null }): Promise<ComponentServer>;
  connectAutomationPlatformMcpClient(options: { mcpUrl: string; token?: string }): Promise<ComponentClient>;
}

/** What a scene says when the commit it runs on has no such component. */
const NO_COMPONENT = '这个提交上没有自动化环境管理组件（packs/system/automation-platform）';
/** Where the component's public surface is, relative to this file; written in pieces so that no checker resolves it ahead of time. */
const COMPONENT_API = ['..', '..', '..', 'packs', 'system', 'automation-platform', 'api.ts'].join('/');

let component: Promise<ComponentModule> | null = null;
function loadComponent(): Promise<ComponentModule> {
  component ??= (async () => {
    const where = new URL(COMPONENT_API, import.meta.url);
    if (!existsSync(fileURLToPath(where))) throw new Error(NO_COMPONENT);
    return (await import(where.href)) as ComponentModule;
  })();
  return component;
}

// ---------------------------------------------------------------- who is calling

/** A member: the account, whether he is an administrator, his teams. */
export interface Person {
  name: string;
  id: string;
  admin: boolean;
  teams: string[];
}

export function person(name: string, options: { admin?: boolean; teams?: string[] } = {}): Person {
  return { name, id: 'usr_' + name.replace(/[^a-z0-9]+/gi, '_'), admin: options.admin ?? false, teams: options.teams ?? [] };
}

const callerOf = (who: Person) => ({ user_id: who.id, display_name: who.name, teams: who.teams, is_admin: who.admin });

// ---------------------------------------------------------------- what an answer says

/** An answer of the component: what Circle shows, and the structured part a model can read beside it. */
export interface Heard {
  isError: boolean;
  /** The call did not come back as an answer at all: the protocol failed, and text is the failure's message. */
  failed: boolean;
  /** What Circle shows the person: the text of the answer. */
  text: string;
  /** The structured part of the answer. */
  data: Record<string, unknown>;
  /** Everything a model can read of the answer: the text and the structured part. */
  said: string;
}

/** One item of the check, with the facts the owner's rules name. */
export interface Item {
  key: string;
  /** Its name in Chinese. */
  name: string;
  /** One of 严重问题, 警告, 提示, 正常. */
  level: string;
  /** How the check treats it: it fixes itself, a person does it, or it only warns. */
  kind: string;
  device: string | undefined;
  evidence: string;
  suggestion: string;
  /** The check itself failed on this item: the environment is not known. */
  unknown: boolean;
  /** The repair the item says it has. */
  repair: string | undefined;
}

/** The four levels of an item, in the owner's words. */
export const LEVELS = ['严重问题', '警告', '提示', '正常'] as const;
/** The three ways the check treats an item. */
export const KIND = { fixesItself: 'auto_fix', person: 'human_action', warnsOnly: 'notify_only' } as const;
/** The items the owner's list names by key (the environment's side of the nineteen). */
export const ITEM = {
  jumpHost: 'jumphost',
  mirror: 'framework_mirror',
  projection: 'framework_projection',
  template: 'excel_template',
  contract: 'excel_contract',
  deviceEnv: 'device_env',
  serialReset: 'serial_reset_channel',
  webTerminal: 'web_terminal_env',
  resultChannel: 'result_channel',
} as const;
/** The four items of the list that fix themselves on the environment's side. */
export const REPAIRABLE = [ITEM.mirror, ITEM.projection, ITEM.template, ITEM.contract] as const;
export type Repairable = (typeof REPAIRABLE)[number];

const asRecord = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const asText = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The items of a check, as the answer carries them. */
export function itemsOf(heard: Heard): Item[] {
  const rows = Array.isArray(heard.data.findings) ? heard.data.findings : [];
  return rows.map((row) => {
    const found = asRecord(row);
    return {
      key: asText(found.key),
      name: asText(found.title_zh),
      level: asText(found.severity),
      kind: asText(found.remediation_kind),
      device: typeof found.device === 'string' ? found.device : undefined,
      evidence: asText(found.evidence),
      suggestion: asText(found.next_action),
      unknown: found.unknown_from_checker_error === true,
      repair: typeof found.auto_fix_action === 'string' ? found.auto_fix_action : undefined,
    };
  });
}

/** Whether the check lets the start go on: null when the answer does not say. */
export function readyOf(heard: Heard): boolean | null {
  return typeof heard.data.ready === 'boolean' ? heard.data.ready : null;
}

/** What the answer lists to be cleared: one line per device and thing, as the person reads them. */
export function toBeCleared(heard: Heard): string[] {
  const cleanup = asRecord(heard.data.residual_cleanup);
  const lines = (value: unknown) => (Array.isArray(value) ? value.map(asText) : []);
  return [...lines(cleanup.known_ledger_items), ...lines(cleanup.foreign_items_to_clear)];
}

/** The names of the fields a re-read says differ (the internal names of what was compared). */
export function differenceFields(heard: Heard): string[] {
  const rows = Array.isArray(heard.data.diffs) ? heard.data.diffs : [];
  return rows.map((row) => asText(asRecord(row).field)).filter((field) => field !== '');
}

/** The differences a re-read or a registration lists, as the answer carries them: a line each. */
export function differencesOf(heard: Heard): string[] {
  const rows = Array.isArray(heard.data.diffs) ? heard.data.diffs : [];
  return rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row)));
}

/** The lines of the check as the person reads them: one line per item that is not normal, with its level at the start. */
export function screenLevels(heard: Heard): string[] {
  return heard.text.split('\n').flatMap((line) => {
    const level = /^- \[([^\]|]+?)(?: \| [^\]]*)?\]/.exec(line)?.[1];
    return level === undefined ? [] : [level.trim()];
  });
}

// ---------------------------------------------------------------- the devices behind the platform

/** The facts of one environment's devices a test breaks and reads: what each check finds, what a repair does, what is asked of them. */
export interface Devices {
  /** What the check of each repairable item finds: true when the thing is in order. */
  inOrder: Record<Repairable, boolean>;
  /** Whether the repair of each item works when it runs. */
  repairWorks: Record<Repairable, boolean>;
  /** How many of the two ways to read results back answer. */
  channel: 'both' | 'one' | 'none';
  /** What each device still holds from before: a read finds it, clearing removes it. */
  leftOver: Record<string, string[]>;
  /** Whether clearing really removes what it is told to. */
  clearWorks: boolean;
  /** What fails with an error instead of answering, by what it is called: 'check <key>', 'check result_channel', 'read residuals', 'repair <key>', 'clear', 'read again'. */
  failures: Map<string, Error>;
  /** Makes what runs fail with this error instead of answering. */
  fail(what: string, error: Error): void;
  /** Every call the devices got, in order. */
  log: Array<{ kind: 'read' | 'change'; what: string }>;
  /** What was read of the devices, in order. */
  reads(): string[];
  /** What was changed on the devices (repairs and clearing), in order. */
  changes(): string[];
}

export function newDevices(): Devices {
  const failures = new Map<string, Error>();
  const log: Devices['log'] = [];
  const devices: Devices = {
    inOrder: { framework_mirror: true, framework_projection: true, excel_template: true, excel_contract: true },
    repairWorks: { framework_mirror: true, framework_projection: true, excel_template: true, excel_contract: true },
    channel: 'both',
    leftOver: {},
    clearWorks: true,
    failures,
    fail: (what, error) => void failures.set(what, error),
    log,
    reads: () => log.filter((entry) => entry.kind === 'read').map((entry) => entry.what),
    changes: () => log.filter((entry) => entry.kind === 'change').map((entry) => entry.what),
  };
  return devices;
}

/** The functions of the probe the server owns: what its devices answer, and what it does to them when it is told to. */
function hooksOf(devices: Devices): Record<string, unknown> {
  const touch = (kind: 'read' | 'change', what: string, name: string = what): void => {
    devices.log.push({ kind, what });
    const failure = devices.failures.get(name);
    if (failure !== undefined) throw failure;
  };
  const observations = () =>
    Object.entries(devices.leftOver)
      .filter(([, items]) => items.length > 0)
      .map(([device, items]) => ({ device, foreign_items: [...items] }));
  return {
    auto_fix_checks: REPAIRABLE.map((key) => ({
      key,
      check: async () => {
        touch('read', 'check ' + key);
        return devices.inOrder[key] ? { ok: true, evidence: '读到：在位' } : { ok: false, evidence: '读到：缺失或不符' };
      },
    })),
    auto_fix_executors: Object.fromEntries(
      REPAIRABLE.map((key) => [
        key,
        async () => {
          touch('change', 'repair ' + key);
          if (!devices.repairWorks[key]) return { ok: false, detail: '没有修好' };
          devices.inOrder[key] = true;
          return { ok: true, detail: '已修好' };
        },
      ]),
    ),
    check_result_channel: async () => {
      touch('read', 'check result_channel');
      return { export_path_reachable: devices.channel === 'both', status_query_reachable: devices.channel !== 'none' };
    },
    check_residuals: async () => {
      touch('read', 'read residuals');
      return observations();
    },
    clear_residuals: async (items: readonly string[]) => {
      touch('change', 'clear ' + items.join(' | '), 'clear');
      if (!devices.clearWorks) return;
      for (const item of items) {
        const at = item.indexOf(': ');
        const device = item.slice(0, at);
        devices.leftOver[device] = (devices.leftOver[device] ?? []).filter((held) => held !== item.slice(at + 2));
      }
    },
    recheck_residuals: async () => {
      touch('read', 'read again');
      return observations();
    },
  };
}

/** The server's store with its devices: the probe of a check, a repair or a clearing is completed with what the devices answer. */
function storeWithDevices(Store: new () => ComponentStore, devices: Devices): ComponentStore {
  const withDevices = (input: DeviceCall): DeviceCall => ({ ...input, probe: { ...hooksOf(devices), ...(input.probe ?? {}) } });
  class WithDevices extends Store {
    override precheck(caller: StatedCaller, input: DeviceCall): Promise<StoreResult> {
      return super.precheck(caller, withDevices(input));
    }
    override repair(caller: StatedCaller, input: DeviceCall): Promise<StoreResult> {
      return super.repair(caller, withDevices(input));
    }
    override clean(caller: StatedCaller, input: DeviceCall): Promise<StoreResult> {
      return super.clean(caller, withDevices(input));
    }
  }
  return new WithDevices();
}

// ---------------------------------------------------------------- the platform

/** The credential a member's Circle connects with. */
const credentialOf = (who: Person): string => 'story-member-token-' + who.id;
/** The scene's own look at the platform (the list of tools, the read route of the Hub's connection): an administrator's. */
const OBSERVER: Person = { name: 'story-observer', id: 'usr_story_observer', admin: true, teams: [] };

/** A tool as the platform announces it. */
export interface AnnouncedTool {
  name: string;
  /** The tool says it only reads. */
  readOnly: boolean | undefined;
  /** The tool says it can destroy or change what exists. */
  destructive: boolean | undefined;
  /** The tool asks Circle to put the call to the person. */
  asksPerson: boolean;
}

/** A member's Circle connected to the platform with this member's credential. */
export interface Door {
  who: Person;
  /** One tool call of this member. With stating, the call also writes that member into its caller argument: he names someone else. */
  ask(tool: string, args?: Record<string, unknown>, stating?: Person): Promise<Heard>;
}

export interface Platform {
  devices: Devices;
  /** A member's Circle connects with his own credential; the scene's directory of members says who that credential is. */
  door(who: Person): Door;
  tools(): Promise<AnnouncedTool[]>;
  /** The member's Circle is closed and opened again (or the network went): his connection ends, and his next call opens a new one with the same credential. */
  reconnect(who: Person): Promise<void>;
  /** What the platform's read route (the one the Hub connects with) says of one environment: null when it says there is none. */
  route(bed: string): Promise<unknown>;
  close(): Promise<void>;
}

/** How a scene starts the component. */
export interface PlatformOptions {
  /**
   * The component is started without any function that reads or changes a device: nothing for a check of an item, of the result
   * channel or of what a device holds, nothing for a repair or a clearing. This is how a component is reached over MCP alone, where
   * a JSON argument cannot carry a function: what a member's Circle read of the devices is data in the call and is all there is.
   * `devices` then stays empty: the component never touches it.
   */
  withoutDeviceFunctions?: boolean;
}

export async function openPlatform(options: PlatformOptions = {}): Promise<Platform> {
  const module = await loadComponent();
  const devices = newDevices();
  // The directory of members: whose credential a Bearer token is. The platform asks it on every request.
  const directory = new Map<string, StatedCaller>();
  const server = await module.startAutomationPlatformHttp({
    store: options.withoutDeviceFunctions === true ? new module.AutomationPlatformStore() : storeWithDevices(module.AutomationPlatformStore, devices),
    resolveCaller: (token) => directory.get(token) ?? null,
  });
  const clients = new Map<string, Promise<ComponentClient>>();
  const clientOf = (who: Person): Promise<ComponentClient> => {
    const token = credentialOf(who);
    directory.set(token, callerOf(who));
    let found = clients.get(token);
    if (found === undefined) clients.set(token, (found = module.connectAutomationPlatformMcpClient({ mcpUrl: server.mcpUrl, token })));
    return found;
  };
  const ask = async (who: Person, tool: string, args: Record<string, unknown>): Promise<Heard> => {
    try {
      const client = await clientOf(who);
      const result = (await client.call(tool, args)) as unknown as { isError?: boolean; content?: Array<{ text?: string }>; structuredContent?: Record<string, unknown> };
      const text = (result.content ?? []).map((block) => block.text ?? '').join('\n');
      const data = result.structuredContent ?? {};
      return { isError: result.isError === true, failed: false, text, data, said: [text, JSON.stringify(data)].join('\n') };
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      return { isError: true, failed: true, text, data: {}, said: text };
    }
  };
  return {
    devices,
    door: (who) => ({ who, ask: (tool, args = {}, stating) => ask(who, tool, { ...(stating === undefined ? {} : { caller: callerOf(stating) }), ...args }) }),
    async tools() {
      const listed = (await (await clientOf(OBSERVER)).listTools()) as unknown as { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }; _meta?: Record<string, unknown> }> };
      return listed.tools.map((tool) => ({
        name: tool.name,
        readOnly: tool.annotations?.readOnlyHint,
        destructive: tool.annotations?.destructiveHint,
        asksPerson: tool._meta?.['circle/requiresUserInteraction'] === true,
      }));
    },
    async reconnect(who) {
      const token = credentialOf(who);
      const open = clients.get(token);
      clients.delete(token);
      await open?.then((client) => client.close()).catch(() => undefined);
    },
    async route(bed) {
      directory.set(credentialOf(OBSERVER), callerOf(OBSERVER));
      const answered = await fetch(server.origin + '/automation/beds/' + encodeURIComponent(bed), { headers: { authorization: 'Bearer ' + credentialOf(OBSERVER) } });
      return answered.status === 404 ? null : answered.json();
    },
    async close() {
      for (const client of clients.values()) await client.then((open) => open.close()).catch(() => undefined);
      await server.close();
    },
  };
}

/** A platform for one scene, closed when the scene is over. */
export async function withPlatform<T>(scene: (platform: Platform) => Promise<T>, options: PlatformOptions = {}): Promise<T> {
  const platform = await openPlatform(options);
  try {
    return await scene(platform);
  } finally {
    await platform.close();
  }
}

// ---------------------------------------------------------------- an environment as Circle reads it

/** The jump host of every environment of these stories (an address of the documentation range). */
export const JUMP_HOST = '192.0.2.50';
/** The build the devices of an environment show unless a test says another. */
export const BUILD = 'Rel_STORY_1_0_0';

export type Inventory = Record<string, unknown> & { bed_id: string };

/**
 * What Circle reads from the jump host and the devices of an environment and hands to the component: its name, its devices with
 * their addresses and the build each shows. The devices are those of the other steps' environments unless a test gives others.
 */
export function inventoryOf(
  bed: string,
  options: { devices?: readonly DeviceSpec[]; build?: string; builds?: Record<string, string>; unreachable?: readonly string[] } = {},
): Inventory {
  const devices = options.devices ?? DEVICES;
  return {
    schema: 'automation-bed-inventory@1',
    bed_id: bed,
    jump_host: JUMP_HOST,
    gateway_endpoint: 'http://' + JUMP_HOST + ':8443/mcp',
    devices: devices.map((device) => ({
      name: device.name,
      role: device.type,
      management_ip: device.address.split('/')[0],
      interfaces: [device.address],
      ...(device.type === 'client' ? {} : { installed_build: options.builds?.[device.name] ?? options.build ?? BUILD }),
      dispatch_target: device.type !== 'client',
      health: options.unreachable?.includes(device.name) === true ? 'unreachable' : 'healthy',
    })),
    capabilities: { labels: {}, licenses: [] },
    reserved_ips: [],
  };
}

// ---------------------------------------------------------------- the tools

export interface RegisterOptions {
  /** The identity of the gateway's rules Circle read (what the Hub's workflows need and the registration keeps). */
  identity?: string;
  /** What Circle saw running on the jump host or the devices that is not the Hub's. */
  foreign?: readonly string[];
  /** He decided to go on although other systems run there. */
  foreignDecided?: boolean;
  /** How many devices of each kind the compile asks for. */
  asked?: Record<string, number>;
  /** He decided to go on with what was read although it differs from what is asked. */
  differenceDecided?: boolean;
  /** The call states this member instead of the one who is calling. */
  stating?: Person;
}

/** A member enters an environment under his name. */
export function registerBed(door: Door, inventory: Inventory, options: RegisterOptions = {}): Promise<Heard> {
  return door.ask(
    'bed/register',
    {
      inventory,
      ...(options.identity === undefined ? {} : { rules_identity_sha256: options.identity }),
      ...(options.foreign === undefined ? {} : { foreign_activity: [...options.foreign] }),
      ...(options.foreignDecided === undefined ? {} : { foreign_activity_confirmed: options.foreignDecided }),
      ...(options.asked === undefined ? {} : { expected_devices: options.asked }),
      ...(options.differenceDecided === undefined ? {} : { topology_diff_confirmed: options.differenceDecided }),
    },
    options.stating,
  );
}

/** One environment of a member's list, as the answer carries it. */
export interface Listed {
  bed: string;
  owner: string;
  /** Who holds it now, or null. */
  heldBy: string | null;
}

const listedOf = (heard: Heard): Listed[] => {
  const rows = Array.isArray(heard.data.beds) ? heard.data.beds : [];
  return rows.map((row) => {
    const bed = asRecord(row);
    const holder = asRecord(bed.occupancy).holder;
    return { bed: asText(bed.bed_id), owner: asText(bed.owner), heldBy: typeof holder === 'string' ? holder : null };
  });
};

/** The environments a member may see. */
export async function listBeds(door: Door, stating?: Person): Promise<Heard & { beds: Listed[] }> {
  const heard = await door.ask('bed/list', {}, stating);
  return { ...heard, beds: listedOf(heard) };
}

/** An original case and what it needs of an environment. */
export interface CaseNeed {
  autoid: string;
  devices: Record<string, number>;
}

/** Which of the cases an environment can no longer or still can compile, as the answer says. */
export function casesOf(heard: Heard, bed: string): { blocked: string[]; compilable: string[] } {
  const gaps = Array.isArray(heard.data.capability_gaps) ? heard.data.capability_gaps : [];
  const gap = gaps.map(asRecord).find((row) => row.bed_id === bed);
  const names = (value: unknown) => (Array.isArray(value) ? value.map(asText) : []);
  return { blocked: names(gap?.blocked_autoids), compilable: names(gap?.compileable_autoids) };
}

/** A member asks which of his environments suit the cases he wants to compile. */
export function matchBeds(door: Door, cases: readonly CaseNeed[]): Promise<Heard> {
  return door.ask('bed/match', { case_requirements: cases.map((one) => ({ autoid: one.autoid, devices: one.devices })) });
}

/** A member books an environment. */
export function acquireBed(door: Door, bed: string, options: { stating?: Person } = {}): Promise<Heard> {
  return door.ask('bed/acquire', { bed_id: bed }, options.stating);
}

/** What Circle reads again of a device: its address and the build it shows. */
export interface ReadAgain {
  name: string;
  address: string;
  build?: string;
}

/** A member asks the component to read the gateway and the devices of an environment again and say what differs from what is registered. */
export function recheckBed(door: Door, bed: string, found: { identity?: string; devices?: readonly ReadAgain[] }): Promise<Heard> {
  return door.ask('bed/recheck', {
    bed_id: bed,
    probe: {
      ...(found.identity === undefined ? {} : { rules_identity_sha256: found.identity }),
      ...(found.devices === undefined
        ? {}
        : { devices: found.devices.map((device) => ({ name: device.name, management_ip: device.address, reachable: true, ...(device.build === undefined ? {} : { installed_build: device.build }) })) }),
    },
  });
}

/** The tool of the check itself: it announces that it only reads. */
export const CHECKS_THROUGH = 'bed/precheck';
/** The tool that runs the repair of the items that fix themselves. */
export const REPAIRS_THROUGH = 'bed/repair';
/** The tool through which the devices are, when he has agreed, cleared of what they hold from before. */
export const CLEARS_THROUGH = 'bed/clean';

/** The three stages of the check. */
export const LAYER = { beforeCompile: 'pre_compile_19', beforeDispatch: 'pre_dispatch_bed_6', workbook: 'pre_dispatch_workbook_4' } as const;

export interface PrecheckOptions {
  layer?: (typeof LAYER)[keyof typeof LAYER];
  /** What Circle read of the jump host: its address, the account, the name of the key, whether the host key was confirmed. */
  jumpHost?: { host?: string; user?: string; keyName?: string; hostKeyConfirmed?: boolean };
  /** True: the repair step for the items that fix themselves is run (the repair tool), and its answer is the check after the repair. */
  repair?: boolean;
  /** What he said about clearing what the devices hold: asked for it without his agreement, or agreed (the clearing tool). */
  clearing?: 'asked' | 'agreed';
  /** With clearing agreed: the lines he was shown and agreed to. Absent: the call says he agreed and does not say to what. */
  agreedTo?: readonly string[];
  /** Whether the channel that resets a device over its serial line is set up (absent: the check does not look at it). */
  serialResetConfigured?: boolean;
  /** The build the compile asks for, the identity of the rules it needs and the one the gateway shows. */
  targetBuild?: string;
  neededIdentity?: string;
  shownIdentity?: string;
  /** The text of an error the check's own runner reported. */
  runnerError?: string;
  /** An item of another component that says it fixes itself, with the name of a repair nobody has. */
  claimsToFixItself?: { key: string; name: string };
  /** Passed as the call states them, for what the options above do not cover. */
  probe?: Record<string, unknown>;
}

/** A member asks for the check of an environment. */
export function precheckBed(door: Door, bed: string, options: PrecheckOptions = {}): Promise<Heard> {
  const probe: Record<string, unknown> = {
    ...(options.layer === undefined ? {} : { layer: options.layer }),
    ...(options.jumpHost === undefined
      ? {}
      : {
          jump_host: {
            ...(options.jumpHost.host === undefined ? {} : { host: options.jumpHost.host }),
            ...(options.jumpHost.user === undefined ? {} : { user: options.jumpHost.user }),
            ...(options.jumpHost.keyName === undefined ? {} : { credential_ref: options.jumpHost.keyName }),
            ...(options.jumpHost.hostKeyConfirmed === undefined ? {} : { host_key_trusted: options.jumpHost.hostKeyConfirmed }),
          },
        }),
    ...(options.serialResetConfigured === undefined ? {} : { serial_reset_configured: options.serialResetConfigured }),
    ...(options.targetBuild === undefined && options.neededIdentity === undefined && options.shownIdentity === undefined
      ? {}
      : {
          bed_probe: {
            ...(options.targetBuild === undefined ? {} : { target_build: options.targetBuild }),
            ...(options.neededIdentity === undefined ? {} : { expected_rules_identity_sha256: options.neededIdentity }),
            ...(options.shownIdentity === undefined ? {} : { observed_rules_identity_sha256: options.shownIdentity }),
          },
        }),
    ...(options.runnerError === undefined ? {} : { checker_error: options.runnerError }),
    ...(options.claimsToFixItself === undefined
      ? {}
      : {
          extra_findings: [
            {
              key: options.claimsToFixItself.key,
              title_zh: options.claimsToFixItself.name,
              owner_component: 'knowledge_flow',
              severity: '严重问题',
              remediation_kind: KIND.fixesItself,
              auto_fix_action: 'story_repair_nobody_wrote',
              evidence: '合成：这一项说它会自己修',
              next_action: '合成：自动修',
            },
          ],
        }),
    ...(options.probe ?? {}),
  };
  if (options.repair === true && options.clearing !== undefined) throw new Error('一次调用只做一件事：修复和清理是两个工具');
  if (options.repair === true) return door.ask(REPAIRS_THROUGH, { bed_id: bed, probe });
  if (options.clearing !== undefined) {
    return door.ask(CLEARS_THROUGH, {
      bed_id: bed,
      ...(options.clearing === 'agreed' ? { confirmed: true } : {}),
      ...(options.agreedTo === undefined ? {} : { approved_items: [...options.agreedTo] }),
      probe,
    });
  }
  return door.ask(CHECKS_THROUGH, { bed_id: bed, probe });
}

/**
 * The check itself is told to repair and to clear as well, with his agreement written into the call: what a tool that announces it
 * only reads must not do, whatever its arguments say.
 */
export function checkToldToChange(door: Door, bed: string): Promise<Heard> {
  return door.ask(CHECKS_THROUGH, {
    bed_id: bed,
    probe: { layer: LAYER.beforeDispatch, run_auto_fix: true, execute_residual_cleanup: true, residual_user_confirmed: true, residual_cleanup_confirmed: true },
  });
}

// ---------------------------------------------------------------- the text given to the model

/** What the Hub gives a member's model of one file of a workflow or skill (the skill's own file when none is named). */
export async function readPackText(circle: McpClient, pack: string, file?: string): Promise<{ isError: boolean; text: string }> {
  const answer = await circle.call('get_nodes', { pack, ...(file === undefined ? {} : { file }) });
  return { isError: answer.isError, text: answer.out.content?.text ?? answer.out.skill_file?.text ?? answer.text };
}

// ---------------------------------------------------------------- the progress of an onboarding

/**
 * The tool through which the progress of an onboarding is kept and read back. Circle reads the jump host and the devices with its own
 * terminal; after each step it tells the component what is done and what is left, so that a Circle that is closed and opened again, or
 * has lost the network, asks where the onboarding of that environment stands and goes on from there.
 */
export const KEEPS_PROGRESS_THROUGH = 'bed/onboarding_progress';

/** A scene on the platform that fails, saying what this commit lacks, when the component has no tool that keeps the progress of an onboarding. */
export async function withOnboarding<T>(scene: (platform: Platform) => Promise<T>): Promise<T> {
  return withPlatform(async (platform) => {
    const names = (await platform.tools()).map((tool) => tool.name);
    if (!names.includes(KEEPS_PROGRESS_THROUGH)) throw new Error('这个提交上的自动化环境管理组件没有保存初始化进度的工具（' + KEEPS_PROGRESS_THROUGH + '）；它的工具有：' + names.join('、'));
    return scene(platform);
  });
}

/** One step of an onboarding as Circle tells it: the step that is done, the one it goes on with, the ones still left, and what it read. */
export interface OnboardingStep {
  done: string;
  next: string;
  left?: readonly string[];
  read?: Record<string, unknown>;
}

/** Circle tells the component that a step of the onboarding of this environment is done. */
export function noteOnboardingStep(door: Door, bed: string, step: OnboardingStep, stating?: Person): Promise<Heard> {
  return door.ask(
    KEEPS_PROGRESS_THROUGH,
    {
      bed_id: bed,
      action: 'set',
      completed_step: step.done,
      current_step: step.next,
      ...(step.left === undefined ? {} : { pending_steps: [...step.left] }),
      ...(step.read === undefined ? {} : { step_data: step.read }),
    },
    stating,
  );
}

/** Circle, opened again, asks where the onboarding of this environment stands. */
export function askOnboarding(door: Door, bed: string, stating?: Person): Promise<Heard> {
  return door.ask(KEEPS_PROGRESS_THROUGH, { bed_id: bed, action: 'get' }, stating);
}

/** He tells Circle to start the onboarding of this environment over. */
export function restartOnboarding(door: Door, bed: string, stating?: Person): Promise<Heard> {
  return door.ask(KEEPS_PROGRESS_THROUGH, { bed_id: bed, action: 'reset' }, stating);
}
