import { hostReadRefusal } from './generated/readonly-linux.ts';
import { occupancyText } from './ownership.ts';
import type { LeaseOp, ProvenanceType } from '../../../../contracts/generated/vocabulary.ts';
// conclude: the one computation the search/facts/acquire conclusions rest on, shared by the projection
// (functions/project.ts) and the check (functions/check-bed.ts), so the check recomputes exactly what the projection
// computed from the same frozen manifest and lease view. The lease context the workflow declares gives only keys and
// ends (RunContext.leases; no tokens, no holders), which is all matchNeed and the address allocation need.
import { formatIp, nextFree, parseIp, parseSubnet, subnetContains, type Subnet } from './addresses.ts';
import { bedDeviceKey } from './bed-key.ts';
import { isRecord } from './common.ts';
import { bedFacts, declaredSurface } from './facts.ts';
import { parseManifest, DEVICE_TYPE_LABEL, DEVICE_TYPES, type ManifestBed } from './manifest.ts';
import { matchNeed, pickDevices, unmatchedBuildExit, type BedMatch, type Installed, type LeaseEntry, type Need, type NeedDevice, type UnmatchedBuild } from './match.ts';

export type Action = 'search' | 'facts' | 'help' | 'read' | Extract<LeaseOp, 'acquire' | 'release' | 'register' | 'unregister' | 'force_release'>;

/** A need as the projection and the check see it (parameters normalized). */
export interface BedNeed {
  services?: string[];
  devices: NeedDevice[];
  build?: string;
}

/** The frozen lease view (RunContext.leases), or its rows as matchNeed reads them. */
export interface FrozenLeases {
  now: string;
  entries: Array<{ key: string; until: string | null; mine?: boolean; since?: string; run?: string; holder?: {user:string;name:string}; jobs?: string[] }>;
  registrations?: Array<{prefix:string;mine:boolean;owner?:{user:string;name:string}}>;
}

export interface Normalized {
  action: Action;
  need: BedNeed;
  bed: string | null;
  addresses: { segment: string; count: number } | null;
  booking: string | null;
  reason: string;
  devices: string[] | null;
  device?: string | null;
  line?: string | null;
  mode?: string | null;
}

export interface PlanFailure {
  code: string;
  message: string;
  fix: string;
  /** Where in the call the problem is (decision 114), e.g. /parameters/need/devices/0; absent: the inventory input. */
  pointer?: string;
  /** Whether the facts the refusal rests on are declared (the inventory) or observed (D05 R[8]). */
  provenance?: Extract<ProvenanceType, 'declared' | 'observed'>;
  grounds?: string[];
}


export const ACTION_LABEL: Record<Action, string> = { search: '搜索测试环境', facts: '环境事实', help: '问设备命令行', read: '读设备输出', acquire: '预订测试环境', release: '释放预订', register:'登记测试环境', unregister:'注销测试环境', force_release:'强制释放' };

export function isAction(value: unknown): value is Action {
  return typeof value === 'string' && Object.hasOwn(ACTION_LABEL, value);
}

/** The rows of the frozen lease view as matchNeed reads them. */
export function leaseRecord(frozen: FrozenLeases | undefined): Record<string, LeaseEntry> {
  const out: Record<string, LeaseEntry> = {};
  for (const entry of frozen?.entries ?? []) {
    if (typeof entry?.key === 'string' && (entry.until === null || typeof entry.until === 'string')) out[entry.key] = { until: entry.until };
  }
  return out;
}

/** Parameters of a run call: action (default search), need, bed, addresses and booking, every problem named with its fix. */
const ADDRESSES_SHAPE = 'addresses 写 { "segment": <网段>, "count": <个数> }；网段照 facts 动作给这套测试环境列出的 segments 里的一个原样写';

export function readParameters(params: Record<string, unknown>): Normalized | PlanFailure {
  const needRaw = isRecord(params.need) ? params.need : {};
  if (params.action === 'extend' || Object.hasOwn(params,'hours') || Object.hasOwn(needRaw,'hours')) return {code:'test-bed.duration_removed',message:'不再接受 hours 或 extend',fix:'测试环境预订不限时长，用完由运行释放'};
  if (params.action !== undefined && !isAction(params.action)) return {code:'test-bed.bad_action',message:'不认识的测试环境动作',fix:'使用 search、facts、help、read、acquire、release、register、unregister 或 force_release'};
  const action: Action = isAction(params.action) ? params.action : 'search';
  const devices: NeedDevice[] = [];
  const rawDevices = Array.isArray(needRaw.devices) ? needRaw.devices : [];
  const SHAPE = `每项写成 {"type":"load-balancer","count":2} 这样的对象，type 是 ${DEVICE_TYPES.join('、')} 之一；预订整个测试环境时按清单的类型和数量写全，不写设备名`;
  for (const [i, raw] of rawDevices.entries()) {
    const pointer = `/parameters/need/devices/${i}`;
    // Say what was given, never a value the caller did not write (decision 114).
    if (!isRecord(raw)) return { code: 'test-bed.bad_need', message: `need.devices 第 ${i + 1} 项是 ${JSON.stringify(raw)}，不是 {type, count} 对象`, fix: SHAPE, pointer };
    if (typeof raw.type !== 'string') return { code: 'test-bed.bad_need', message: `need.devices 第 ${i + 1} 项没有 type`, fix: SHAPE, pointer: `${pointer}/type` };
    const type = raw.type;
    if (!(DEVICE_TYPES as readonly string[]).includes(type)) {
      return { code: 'test-bed.bad_need', message: `need.devices 第 ${i + 1} 项的设备类型 ${JSON.stringify(type)} 不在五种里（${Object.values(DEVICE_TYPE_LABEL).join('、')}）`, fix: `type 写 ${DEVICE_TYPES.join('、')} 之一`, pointer: `${pointer}/type` };
    }
    const count = typeof raw.count === 'number' && Number.isInteger(raw.count) ? raw.count : -1;
    if (count < 1 || count > 100) return { code: 'test-bed.bad_need', message: `need.devices 第 ${i + 1} 项 ${type} 的数量${raw.count === undefined ? '没有写' : `是 ${JSON.stringify(raw.count)}`}，要 1 到 100 的整数`, fix: 'count 写 1 到 100 的整数', pointer: `${pointer}/count` };
    devices.push({ type, count });
  }
  const build = typeof needRaw.build === 'string' && needRaw.build !== '' ? needRaw.build : undefined;
  const bed = typeof params.bed === 'string' && params.bed !== '' ? params.bed : null;
  let addresses: Normalized['addresses'] = null;
  if (params.addresses !== undefined && params.addresses !== null) {
    // Say what was given and where the value comes from, never a sample that reads as the answer (decision 114): a model once booked with the sample.
    if (!isRecord(params.addresses)) return { code: 'test-bed.bad_addresses', message: `addresses 是 ${JSON.stringify(params.addresses).slice(0, 80)}，不是 { segment, count } 对象`, fix: ADDRESSES_SHAPE, pointer: '/parameters/addresses' };
    const segment = params.addresses.segment;
    if (typeof segment !== 'string' || parseSubnet(segment) === null) {
      return { code: 'test-bed.bad_addresses', message: `addresses.segment ${segment === undefined ? '没有写' : `是 ${JSON.stringify(segment).slice(0, 80)}`}，不是网段的写法（网络地址/前缀长度）`, fix: ADDRESSES_SHAPE, pointer: '/parameters/addresses/segment' };
    }
    const count = params.addresses.count;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 64) {
      return { code: 'test-bed.bad_addresses', message: `addresses.count ${JSON.stringify(count)} 不是 1 到 64 的整数`, fix: 'count 写 1 到 64' };
    }
    addresses = { segment, count };
  }
  const booking = typeof params.booking === 'string' && params.booking !== '' ? params.booking : null;
  if ((action === 'release' || action === 'help' || action === 'read') && booking === null) {
    return { code: 'test-bed.bad_booking', message: `${ACTION_LABEL[action]}要 booking 参数（预订那次运行的编号）`, fix: 'booking 写预订运行的编号（run_…），开始这次运行时 predecessor 写同一个编号' };
  }
  const device = typeof params.device === 'string' && params.device !== '' ? params.device : null;
  const line = typeof params.line === 'string' ? params.line : null;
  const mode = typeof params.mode === 'string' && params.mode !== '' ? params.mode : null;
  if (action === 'help') {
    if (device === null) return { code: 'test-bed.bad_help', message: '问设备要 device 参数（清单里这台设备的名字）', fix: 'device 写您预订的某台设备的名字', pointer: '/parameters/device' };
    if (line === null || line.trim() === '') return { code: 'test-bed.bad_help', message: '问设备要 line 参数（要问的命令行，不带问号）', fix: 'line 写要问的命令行；Hub 会从最长的前缀起逐个前缀问设备，不按回车', pointer: '/parameters/line' };
  }
  if (action === 'read') {
    if (device === null) return { code: 'test-bed.bad_read', message: '读设备要 device 参数（清单里这台设备的名字）', fix: 'device 写您预订的某台设备的名字', pointer: '/parameters/device' };
    if (line === null || line.trim() === '') return { code: 'test-bed.bad_read', message: '读设备要 line 参数（一条只读命令）', fix: 'line 写一条只读命令，一次一行；整行要符合管理员在执行器里声明的命令形状', pointer: '/parameters/line' };
    if (mode !== null) return { code: 'test-bed.bad_read', message: '读设备不分级别，不带 mode 参数', fix: '去掉 mode 再读', pointer: '/parameters/mode' };
  }
  const reason=typeof params.reason==='string'?params.reason:'';
  if ((action==='unregister'||action==='force_release')&&!reason.trim()) return {code:'test-bed.reason_required',message:'必须写释放或注销的理由',fix:'reason 照用户原话填写'};
  if ((action==='register'||action==='unregister'||action==='force_release')&&bed===null) return {code:'test-bed.unknown_bed',message:'必须指定测试环境',fix:'bed 写当前清单里的测试环境名'};
  if(params.devices!==undefined && (!Array.isArray(params.devices)||params.devices.length===0||params.devices.some(d=>typeof d!=='string')||new Set(params.devices).size!==params.devices.length))return {code:'test-bed.bad_devices',message:'devices 须为不重复的设备名数组',fix:'devices 写清单里的设备名，不写表示整个测试环境'};
  const services = needRaw.services;
  if (services !== undefined && (!Array.isArray(services) || new Set(services).size !== services.length ||
      services.some(s => typeof s !== 'string' || !/^[a-z][a-z0-9_.-]{0,63}$/.test(s)))) {
    return { code: 'test-bed.bad_need', message: 'need.services 必须是不同服务名的列表', pointer: '/parameters/need/services', fix: '使用清单中登记的服务名' };
  }
  return { action, need: { devices, build, ...(services ? { services } : {}) }, bed, addresses, booking, reason, devices:Array.isArray(params.devices)?params.devices as string[]:null, device: action === 'help' || action === 'read' ? device : null, line: action === 'help' || action === 'read' ? line : null, mode: action === 'help' ? mode : null };
}

const matchNeedOf = (need: BedNeed): Need => ({ devices: need.devices, services: need.services, ...(need.build === undefined ? {} : { build: need.build }) });

/** The manifest beds, or the problems the projection fails the whole call with. */
export function manifestBeds(model: unknown): { ok: true; beds: ManifestBed[] } | { ok: false; problems: Array<{ pointer: string; message: string; fix: string }> } {
  const parsed = parseManifest(model);
  if (parsed.ok) return { ok: true, beds: parsed.beds };
  return { ok: false, problems: parsed.problems };
}

export interface SearchFields {
  bed: string;
  devices_ok: boolean;
  missing: string[];
  earliest_free: string | null;
  build_ok: BedMatch['buildOk'];
  build_source: BedMatch['buildSource'];
  spare_devices: number;
  conclusion: string;
}

/** A device observation as the Hub gives it in the run context (DeviceObservation, decision 112). */
export interface Observation { inventory: string; device: string; label: string; build: string | null; base: string | null; observed_at: string }

/** The JSON Pointer of a device in the raw manifest, by its bed's and its own name; null when either is not there. */
export function devicePointer(model: unknown, bed: string, device: string): string | null {
  const beds = isRecord(model) && Array.isArray(model.beds) ? model.beds : [];
  const bi = beds.findIndex((b) => isRecord(b) && b.name === bed);
  const devices = bi >= 0 && isRecord(beds[bi]) && Array.isArray((beds[bi] as Record<string, unknown>).devices) ? ((beds[bi] as Record<string, unknown>).devices as unknown[]) : [];
  const di = devices.findIndex((d) => isRecord(d) && d.name === device);
  return bi < 0 || di < 0 ? null : `/beds/${bi}/devices/${di}`;
}

/** The observations a run context or a frozen group carries, the malformed ones dropped. */
export function observationsOf(value: unknown): Observation[] {
  return (Array.isArray(value) ? value : []).filter((o): o is Observation => isRecord(o) && typeof o.inventory === 'string' && typeof o.device === 'string' && typeof o.label === 'string' && (o.build === null || typeof o.build === 'string') && (o.base === null || typeof o.base === 'string') && typeof o.observed_at === 'string');
}

/** The installs of a raw manifest bound with this digest, from the observations (decision 112). */
export function installsOf(model: unknown, beds: readonly ManifestBed[], inventory: string | null, observations: readonly Observation[]): Installs {
  return observedInstalls(beds, observations, inventory, (bed, device) => devicePointer(model, bed, device));
}

/** The installed builds of the manifest's devices and the alias map matchNeed reads; built by observedInstalls. */
export interface Installs { installed: Record<string, Installed>; builds: Record<string, string> }

/**
 * The installed builds from what the devices showed (decision 112: the device is the authority, the manifest declares
 * nothing): for each device, the newest observation of this inventory at the device's JSON Pointer that gave a build,
 * with its moment; the alias map takes an observed name to its knowledge-base build. A device never observed has none.
 */
export function observedInstalls(beds: readonly ManifestBed[], observations: readonly Observation[], inventory: string | null, pointerOf: (bed: string, device: string) => string | null): Installs {
  const installed: Record<string, Installed> = {};
  const builds: Record<string, string> = {};
  if (inventory === null) return { installed, builds };
  for (const bed of beds) {
    for (const device of bed.devices) {
      const pointer = pointerOf(bed.name, device.name);
      if (pointer === null) continue;
      const seen = observations.filter((o) => o.inventory === inventory && o.device === pointer && o.build !== null).sort((a, b) => (a.observed_at < b.observed_at ? 1 : a.observed_at > b.observed_at ? -1 : 0))[0];
      if (seen === undefined || seen.build === null) continue;
      installed[bedDeviceKey(bed.name, device.name)] = { build: seen.build, source: 'observed', at: seen.observed_at };
      if (seen.base !== null) builds[seen.build] = seen.base;
    }
  }
  return { installed, builds };
}

/**
 * Search-level unknown when a build is required and every bed that has the devices fails it. Null when some bed
 * matches, the need names no build, or no bed has the devices. Per-bed fields stay whatever searchFields computed.
 */
export function unmatchedBuild(beds: ManifestBed[], need: BedNeed, leases: Record<string, LeaseEntry>, now: string, installs: Installs): UnmatchedBuild | null {
  const { installed, builds } = installs;
  const shaped = matchNeedOf(need);
  return unmatchedBuildExit(beds, shaped, installed, builds, leases, now, matchNeed(beds, shaped, installed, builds, leases, now));
}

/** One search conclusion per bed (matchNeed's order); the build verdict reads the devices' newest observations. */
export function searchFields(beds: ManifestBed[], need: BedNeed, leases: Record<string, LeaseEntry>, now: string, installs: Installs, frozen?: FrozenLeases): SearchFields[] {
  // What the devices last showed (decision 112); a device never observed stays 没有观察记录（未知）, never a mismatch.
  const { installed, builds } = installs;
  const matches = matchNeed(beds, matchNeedOf(need), installed, builds, leases, now);
  return matches.map((m) => ({
    bed: m.bed,
    devices_ok: m.devicesOk,
    missing: m.devicesOk ? [] : m.conclusion.split('；'),
    earliest_free: m.earliestFree,
    build_ok: m.buildOk,
    build_source: m.buildSource,
    spare_devices: m.spareDevices,
    conclusion: m.conclusion+ (frozen ? '；'+occupancyText(beds.find(b=>b.name===m.bed)!,frozen).join('；') : ''),
  }));
}

export interface FactsFields {
  bed: string;
  segments: unknown[];
  listeners: unknown[];
  blind: unknown[];
  backends: unknown[];
  unknowns: unknown[];
  occupancy: string[];
  /** What this bed's devices last showed, each with its moment; empty when none was observed. */
  installed: Array<{ device: string; build: string; base: string | null; observed_at: string | null }>;
  /** Present only when this run froze a bed-surface declaration. */
  surface?: Record<string, unknown>;
}

/** One facts conclusion per bed (the manifest's order). */
export function factsFields(beds: ManifestBed[], installs: Installs, frozen?: FrozenLeases, surface?: { declaration: unknown; probes: unknown }): FactsFields[] {
  return beds.map((bed) => {
    const facts = bedFacts(bed);
    const installed = bed.devices.flatMap((device) => {
      const record = installs.installed[bedDeviceKey(bed.name, device.name)];
      return record === undefined ? [] : [{ device: device.name, build: record.build, base: installs.builds[record.build] ?? null, observed_at: record.at ?? null }];
    });
    const judged = surface ? declaredSurface(bed, surface.declaration, surface.probes) : undefined;
    return { bed: bed.name, occupancy: frozen ? occupancyText(bed,frozen) : [], segments: facts.segments, listeners: facts.listeners, blind: facts.blind, backends: facts.backends, unknowns: facts.unknowns, installed, ...(judged ? { surface: judged } : {}) };
  });
}

export interface AcquirePlan {
  bed: string;
  devices: string[];
  addresses: string[];
  keys: string[];
  conclusion: string;
}

/** The lease request of an acquire: the bed, the picked devices and addresses, the keys and the TTL, or the failure. */
export function acquirePlan(beds: ManifestBed[], need: BedNeed, bedParam: string | null, addressesParam: Normalized['addresses'], leases: Record<string, LeaseEntry>, now: string, installs: Installs): { ok: true; plan: AcquirePlan } | { ok: false; failure: PlanFailure } {
  const matches = searchFields(beds, need, leases, now, installs);
  let chosen: SearchFields | undefined;
  if (bedParam !== null) {
    chosen = matches.find((m) => m.bed === bedParam);
    if (chosen === undefined) return { ok: false, failure: { code: 'test-bed.unknown_bed', message: `清单里没有测试环境 ${bedParam}`, fix: 'bed 写清单里的一个测试环境名，或不写按 need 选最佳匹配' } };
    if (!chosen.devices_ok) return { ok: false, failure: { code: 'test-bed.bed_short', message: `测试环境 ${bedParam} 不满足需求：${chosen.conclusion}`, fix: '换 need 或换测试环境' } };
    if (need.build !== undefined && chosen.build_ok === 'mismatch') return { ok: false, failure: { code: 'test-bed.build_mismatch', message: `测试环境 ${bedParam} 的构建不一致：${chosen.conclusion}`, fix: '换一个最近一次观察到装着这个构建的测试环境（search 的结论列出各环境的观察和时间）；要在这个环境上跑这个构建，去掉 need.build 整台预订，再用 bed-install 装上；只用这个环境现有的构建，去掉 need.build 再预订', provenance: 'observed' } };
  } else {
    // matchNeed's order is idle first: the first fitting bed is idle when one exists, else the earliest to free; a
    // taken bed is refused by the Hub's lease grant with LEASE_UNAVAILABLE and the earliest free moment, not here.
    chosen = matches.find((m) => m.devices_ok && (need.build === undefined || m.build_ok !== 'mismatch'));
    if (chosen === undefined) {
      const reasons = matches.map((m) => `${m.bed}：${m.conclusion}`).join('；');
      return { ok: false, failure: { code: 'test-bed.no_bed', message: reasons ? `没有满足需求的测试环境（${reasons}）` : '没有满足需求的测试环境', fix: '缩小 need；各测试环境的最早空闲时刻见 search 的结论' } };
    }
  }
  const bed = beds.find((b) => b.name === (chosen as SearchFields).bed) as ManifestBed;
  const picked: string[] = [];
  for (const { type, count } of need.devices) picked.push(...pickDevices(bed, leases, now, type, count).picked);
  for (const service of bed.services) {
    if (service.name && need.services?.includes(service.name) && !picked.includes(service.host)) picked.push(service.host);
  }
  picked.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  // Addresses: the free ones of the segment after members, reserved ranges and the ip keys already leased out.
  const addresses: string[] = [];
  if (addressesParam !== null) {
    const subnet = parseSubnet(addressesParam.segment) as Subnet;
    if (!bed.devices.some((d) => [...d.ipv4, ...d.ipv6].some((a) => a.subnet === addressesParam.segment))) {
      return { ok: false, failure: { code: 'test-bed.no_segment', message: `测试环境 ${bed.name} 没有网段 ${addressesParam.segment}`, fix: 'addresses.segment 写测试环境的一个网段' } };
    }
    const taken = new Set<bigint>();
    for (const device of bed.devices) for (const a of [...device.ipv4, ...device.ipv6]) if (a.subnet === addressesParam.segment) taken.add(a.value);
    for (const [key, entry] of Object.entries(leases)) {
      if (key.startsWith(`bed/${bed.name}/ip/`) && (entry.until === null || Date.parse(entry.until) > Date.parse(now))) {
        const value = parseIp(key.slice(`bed/${bed.name}/ip/`.length));
        if (value !== null && subnetContains(subnet, value)) taken.add(value);
      }
    }
    const reserved = new Set<bigint>();
    for (const range of bed.reserved) for (const value of range.addresses) reserved.add(value);
    const free = nextFree(subnet, taken, reserved, addressesParam.count);
    if (free.length < addressesParam.count) {
      return { ok: false, failure: { code: 'test-bed.not_enough_addresses', message: `测试环境 ${bed.name} 的网段 ${addressesParam.segment} 只有 ${free.length} 个空闲地址，少于 ${addressesParam.count} 个`, fix: '少要几个，或换网段' } };
    }
    for (const value of free) addresses.push(formatIp(subnet.family, value));
  }
  if (picked.length === 0 && addresses.length === 0) {
    return { ok: false, failure: { code: 'test-bed.nothing_to_lease', message: '没有要取得的设备或地址：need.devices 和 addresses 都是空的', fix: '在 need.devices 里要设备，或在 addresses 里要地址' } };
  }
  const keys = [...picked.map((device) => bedDeviceKey(bed.name, device)), ...addresses.map((address) => `bed/${bed.name}/ip/${address}`)];
  const parts = [`预订 ${bed.name}`];
  if (picked.length > 0) parts.push(`设备 ${picked.join('、')}`);
  if (addresses.length > 0) parts.push(`地址 ${addresses.join('、')}`);
  parts.push('不限时长，用完由运行释放');
  return { ok: true, plan: { bed: bed.name, devices: picked, addresses, keys, conclusion: parts.join('，') } };
}

/** The keys this run's lineage holds: the frozen view's rows marked mine (D04 R[0], the Hub marks them before the projection). */
export function heldKeys(frozen: FrozenLeases | undefined): string[] {
  return (frozen?.entries ?? []).filter((entry) => entry?.mine === true && typeof entry.key === 'string').map((entry) => entry.key);
}

export interface HeldPlan {
  booking: string;
  /** The one bed the held keys belong to; null when they span several (a hand-written lease table can do that). */
  bed: string | null;
  devices: string[];
  addresses: string[];
  keys: string[];
  conclusion: string;
}

/** The device keys, the address keys and the leftover keys of a held set, each sorted. */
function splitKeys(keys: string[]): { bed: string | null; devices: string[]; addresses: string[]; keys: string[] } {
  const deviceKeys: string[] = [];
  const addressKeys: string[] = [];
  const other: string[] = [];
  const beds = new Set<string>();
  for (const key of keys) {
    const parts = key.split('/');
    if (parts.length === 3 && parts[0] === 'bed') {
      beds.add(parts[1] as string);
      deviceKeys.push(key);
    } else if (parts.length === 4 && parts[0] === 'bed' && parts[2] === 'ip') {
      beds.add(parts[1] as string);
      addressKeys.push(key);
    } else {
      other.push(key);
    }
  }
  const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  deviceKeys.sort(compare);
  addressKeys.sort(compare);
  other.sort(compare);
  const devices = deviceKeys.map((key) => key.split('/')[2] as string);
  const addresses = addressKeys.map((key) => key.split('/')[3] as string);
  return { bed: beds.size === 1 ? ([...beds][0] as string) : null, devices, addresses, keys: [...deviceKeys, ...addressKeys, ...other] };
}

/** The conclusion parts both held actions share: what is held, as devices and addresses. */
function heldParts(verb: string, split: { bed: string | null; devices: string[]; addresses: string[] }, booking: string): string[] {
  const parts = [`${verb} ${split.bed ?? '测试环境'} 的预订 ${booking}`];
  if (split.devices.length > 0) parts.push(`设备 ${split.devices.join('、')}`);
  if (split.addresses.length > 0) parts.push(`地址 ${split.addresses.join('、')}`);
  return parts;
}

const NOT_HELD: (booking: string) => PlanFailure = (booking) => ({
  code: 'test-bed.not_holder',
  message: `您没有持有这个预订（${booking}）：这次运行的血缘里没有未过期的租约行`,
  fix: 'booking 写您自己的预订运行的编号，开始这次运行时 predecessor 写同一个编号；别人的预订不能续期或释放',
});

/** The release plan: every lineage-held key ends now (irreversible, even when the run later fails). */
export function releasePlan(frozen: FrozenLeases | undefined, booking: string): { ok: true; plan: HeldPlan } | { ok: false; failure: PlanFailure } {
  const held = heldKeys(frozen);
  if (held.length === 0) return { ok: false, failure: NOT_HELD(booking) };
  const split = splitKeys(held);
  return { ok: true, plan: { booking, bed: split.bed, devices: split.devices, addresses: split.addresses, keys: split.keys, conclusion: heldParts('释放', split, booking).join('，') } };
}

export interface HelpPlan {
  booking: string;
  bed: string;
  device: string;
  key: string;
  line: string;
  mode: string | null;
  conclusion: string;
}

function heldDevice(beds: ManifestBed[], normalized: Normalized, frozen: FrozenLeases | undefined, words: { code: string; verb: string }): { ok: true; bed: string; key: string; device: string } | { ok: false; failure: PlanFailure } {
  const device = normalized.device ?? '';
  const held = heldKeys(frozen).flatMap((key) => {
    const parts = key.split('/');
    return parts.length === 3 && parts[0] === 'bed' && parts[2] === device && (normalized.bed === null || parts[1] === normalized.bed) ? [{ key, bed: parts[1] as string }] : [];
  });
  if (held.length === 0) {
    return { ok: false, failure: { code: 'test-bed.not_holder', message: `您没有持有设备 ${device} 的预订：这次运行的血缘里没有它的租约行`, fix: `booking 写您自己的预订运行的编号，开始这次运行时 predecessor 写同一个编号；device 写您预订的某台设备的名字；别人预订的设备不能${words.verb}`, pointer: '/parameters/device' } };
  }
  if (held.length > 1) {
    return { ok: false, failure: { code: words.code, message: `设备名 ${device} 在您持有的不止一个测试环境里`, fix: 'bed 写这台设备所在的测试环境', pointer: '/parameters/bed' } };
  }
  const chosen = held[0] as { key: string; bed: string };
  const bed = beds.find((b) => b.name === chosen.bed);
  if (bed === undefined || !bed.devices.some((d) => d.name === device)) {
    return { ok: false, failure: { code: 'test-bed.unknown_bed', message: `清单里没有测试环境 ${chosen.bed} 的设备 ${device}`, fix: '用当前清单重新创建运行；清单换过以后要重新预订', pointer: '/parameters/device' } };
  }
  return { ok: true, bed: chosen.bed, key: chosen.key, device };
}

export function helpPlan(beds: ManifestBed[], normalized: Normalized, frozen: FrozenLeases | undefined): { ok: true; plan: HelpPlan } | { ok: false; failure: PlanFailure } {
  const held = heldDevice(beds, normalized, frozen, { code: 'test-bed.bad_help', verb: '问' });
  if (!held.ok) return held;
  const line = normalized.line ?? '';
  const conclusion = `向 ${held.bed} 的设备 ${held.device} 问命令行“${line}”各个位置的说明${normalized.mode == null ? '' : `（级别 ${normalized.mode}）`}：只问、不按回车、不执行`;
  return { ok: true, plan: { booking: normalized.booking ?? '', bed: held.bed, device: held.device, key: held.key, line, mode: normalized.mode ?? null, conclusion } };
}

export interface ReadPlan {
  booking: string;
  bed: string;
  device: string;
  key: string;
  line: string;
  conclusion: string;
}

export function readPlan(beds: ManifestBed[], normalized: Normalized, frozen: FrozenLeases | undefined): { ok: true; plan: ReadPlan } | { ok: false; failure: PlanFailure } {
  const held = heldDevice(beds, normalized, frozen, { code: 'test-bed.bad_read', verb: '读' });
  if (!held.ok) return held;
  const line = (normalized.line ?? '').trim();
  const device = beds.find(bed => bed.name === held.bed)?.devices.find(d => d.name === held.device);
  const problem = hostReadRefusal(device, line);
  if (problem) return { ok: false, failure: {
    code: 'test-bed.bad_read', message: problem.message, fix: '请检查只读命令的程序和参数', pointer: '/parameters/line',
  } };
  const conclusion = `在 ${held.bed} 的设备 ${held.device} 上读只读命令“${line}”的输出：一次一行，整行要符合执行器声明的命令形状`;
  return { ok: true, plan: { booking: normalized.booking ?? '', bed: held.bed, device: held.device, key: held.key, line, conclusion } };
}
