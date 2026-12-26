// Bed facts from a manifest bed (the same rules as the test-bed pack's bed-facts, this pack's own copy): interface
// addresses grouped by segment, listen candidates (a DUT interface whose segment also holds a trigger device), blind
// addresses (a DUT interface on a segment without any), backends (server interfaces and the declared services), and
// the devices without any interface address as unknowns. Address use in a plan is judged from these facts plus the
// addresses that the run itself has: those its lineage leases and those its environment registers for the cases
// (withCaseAddresses). Every comparison is by the numeric address key, never by notation.
import FORMAT from '../tables/runtime-profile-format.json' with { type: 'json' };
import { addressKey, addressValue, type ManifestBed } from './manifest.ts';

export const TRIGGER_TYPES: ReadonlySet<string> = new Set(FORMAT.trigger_types);

/** The trigger-capable device types of one deployment: the profile's declared narrowing of the pack's closed set
 *  (every type the executor gives a usable host shell seat on, server included by default), or the whole set when
 *  the deployment declares none. */
export function triggerTypesOf(narrowed: readonly string[] | undefined): ReadonlySet<string> {
  if (narrowed === undefined) return TRIGGER_TYPES;
  return new Set(narrowed);
}

export interface SegmentFact {
  subnet: string;
  family: 'ipv4' | 'ipv6';
  members: Array<{ device: string; type: string; address: string }>;
  /** The addresses on it that no machine has and that the run may use for virtual services and floating addresses. Left out where there are none. */
  case_addresses?: string[];
}

export interface ListenerFact {
  device: string;
  address: string;
  subnet: string;
  triggers: Array<{ device: string; address: string }>;
}

export interface BlindFact {
  device: string;
  address: string;
  subnet: string;
}

export interface BackendFact {
  device: string;
  address: string;
  /** "port/proto" of a declared service, after the names the inventory gives it ("web:80/tcp"), null for a bare server interface. The host stands in device: written before the port it was taken for the name of the service, and a binding with that name finds none. */
  service: string | null;
}

export interface BedFacts {
  bed: string;
  services?: ReturnType<typeof namedServices>;
  segments: SegmentFact[];
  listeners: ListenerFact[];
  blind: BlindFact[];
  backends: BackendFact[];
  unknowns: Array<{ device: string; reason: string }>;
}

// Services sharing a socket or using a local path are distinct resources for the writer.
function namedServices(bed: ManifestBed) {
  return bed.services.flatMap(({ name, application, host, ip, proto, port, auth_ref, file, provisioned_in_task, temporary_tls_endpoint, target_addresses }) =>
    name && application ? [{ name, application, host, ip, proto, port, authentication: auth_ref !== undefined,
      ...(file ? { file: { path: file.path, bytes: file.bytes, sha256: file.sha256 } } : {}),
      ...(provisioned_in_task === true ? { provisioned_in_task: true as const } : {}),
      ...(temporary_tls_endpoint === true ? { temporary_tls_endpoint: true as const } : {}),
      ...(target_addresses?.length ? { target_addresses: [...target_addresses] } : {}) }] : []);
}

/**
 * What a command that goes to a service of the inventory has from there: its port, its file and, where the inventory names credentials, a login that the executor puts in. `by_plan`: the plan itself sets the service up, by the inventory or by the
 * rules of the executor (`responders`). Two auditors who were not told so took it for one that does not exist, and sent a sound plan back.
 */
export interface ServiceFact { name: string; application: string; ip: string; port: number; file?: { path: string; bytes: number }; login?: true; by_plan?: true }
export const serviceFacts = (bed: Pick<ManifestBed, 'services'> | undefined, responders: ReadonlyArray<{ name: string; temporary_tls_endpoint?: boolean }> = []): ServiceFact[] => (bed?.services ?? []).flatMap(({ name, application, ip, port, file, auth_ref, provisioned_in_task, temporary_tls_endpoint }) =>
  (name && application ? [{ name, application, ip, port, ...(file ? { file: { path: file.path, bytes: file.bytes } } : {}), ...(auth_ref === undefined ? {} : { login: true as const }),
    ...(provisioned_in_task === true || temporary_tls_endpoint === true || responders.some((one) => one.name === name && one.temporary_tls_endpoint === true) ? { by_plan: true as const } : {}) }] : []));

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The facts of one bed, computed once and read by every address rule. `leases`: the lease rows as the run froze them. */
export function bedFacts(bed: ManifestBed, triggerTypes: ReadonlySet<string> = TRIGGER_TYPES, leases: { entries: readonly LeaseRow[]; now: string } = { entries: [], now: '' }): BedFacts {
  const segments = new Map<string, SegmentFact>();
  const listeners: ListenerFact[] = [];
  const blind: BlindFact[] = [];
  const backends: BackendFact[] = [];
  const unknowns: BedFacts['unknowns'] = [];
  for (const device of bed.devices) {
    const addresses = [...device.ipv4, ...device.ipv6];
    if (addresses.length === 0) unknowns.push({ device: device.name, reason: 'the inventory gives it no interface address, so what it can reach is not known' });
    for (const iface of addresses) {
      const held = segments.get(iface.subnet) ?? { subnet: iface.subnet, family: iface.family, members: [] };
      held.members.push({ device: device.name, type: device.type, address: iface.address });
      segments.set(iface.subnet, held);
    }
  }
  for (const address of runAddresses(bed, leases.entries, leases.now)) for (const subnet of subnetsOf(bed, address)) (segments.get(subnet)!.case_addresses ??= []).push(address);
  for (const device of bed.devices) {
    for (const iface of [...device.ipv4, ...device.ipv6]) {
      if (device.type === 'load-balancer') {
        const triggers = (segments.get(iface.subnet)?.members ?? []).filter((member) => triggerTypes.has(member.type) && member.device !== device.name);
        if (triggers.length > 0) listeners.push({ device: device.name, address: iface.address, subnet: iface.subnet, triggers: triggers.map((member) => ({ device: member.device, address: member.address })) });
        else blind.push({ device: device.name, address: iface.address, subnet: iface.subnet });
      }
      if (device.type === 'server') backends.push({ device: device.name, address: iface.address, service: null });
    }
  }
  const listening = bed.services.filter((service) => service.proto !== 'local');
  for (const [at, service] of listening.entries()) {
    const same = listening.filter((other) => other.host === service.host && addressKey(other.ip) === addressKey(service.ip) && other.port === service.port && other.proto === service.proto);
    if (listening.indexOf(same[0]!) < at) continue;
    const names = same.flatMap((other) => (other.name ? [other.name] : [])).join('|');
    const bare = backends.findIndex((fact) => addressKey(fact.address) === addressKey(service.ip) && fact.service === null);
    if (bare >= 0) backends.splice(bare, 1);
    backends.push({ device: service.host, address: service.ip, service: `${names ? `${names}:` : ''}${service.port}/${service.proto}` });
  }
  const byAddress = <T extends { address: string; device: string }>(a: T, b: T): number => compareText(a.address, b.address) || compareText(a.device, b.device);
  const services = namedServices(bed);
  return {
    bed: bed.name,
    ...(services.length ? { services } : {}),
    segments: [...segments.values()].sort((a, b) => (a.family === b.family ? compareText(a.subnet, b.subnet) : a.family === 'ipv4' ? -1 : 1)),
    listeners: listeners.sort(byAddress),
    blind: blind.sort(byAddress),
    backends: backends.sort(byAddress),
    unknowns: unknowns.sort((a, b) => compareText(a.device, b.device)),
  };
}

export type AddressReading =
  | { kind: 'interface'; device: string; type: string; subnet: string }
  | { kind: 'allocated' }
  | { kind: 'off_bed' }
  | { kind: 'not_address' };

export interface LeaseRow {
  key: string;
  until: string | null;
  mine?: boolean;
}

/**
 * The lease rows that a run freezes: those of the Hub, and the addresses that the environment registers for the cases (case_addresses of the profile) as rows of the run. The projection puts them in, so the check of the
 * addresses, the lowering of a draft and the task of a writer read the same ones, here and on the Hub. A run has them when its lineage holds every device under test; of two runs with one device each, both would give the
 * same address away. An address that has a row stays as that row says, so one that another run holds is not this run's. One on a subnet without a trigger device is left out: inBlindSegment refuses it in every plan.
 */
export function withCaseAddresses(leases: readonly LeaseRow[], bed: ManifestBed, { case_addresses: registered = [], trigger_types }: { case_addresses?: readonly string[]; trigger_types?: readonly string[] }): LeaseRow[] {
  const at = `bed/${bed.name}/`, held = (name: string): boolean => leases.some((row) => row.mine === true && row.key === at + name);
  if (bed.devices.some((device) => device.type === 'load-balancer' && !held(device.name))) return [...leases];
  const rows = new Set(leases.map((row) => (row.key.startsWith(`${at}ip/`) ? addressKey(row.key.slice(`${at}ip/`.length)) : null)));
  return [...leases, ...registered.filter((address) => !rows.has(addressKey(address)) && !inBlindSegment(bed, address, triggerTypesOf(trigger_types))).map((address) => ({ key: `${at}ip/${address}`, until: null, mine: true }))];
}

/** The addresses of the rows bed/<bed>/ip/<address> that are the run's own and unexpired at the frozen moment. */
export function runAddresses(bed: ManifestBed, leases: readonly LeaseRow[], now: string): string[] {
  const prefix = `bed/${bed.name}/ip/`;
  return leases.flatMap((row) => (row.mine === true && (row.until === null || Date.parse(row.until) > Date.parse(now)) && typeof row.key === 'string' && row.key.startsWith(prefix) ? [row.key.slice(prefix.length)] : []));
}

/**
 * What a literal address is on this bed: a device's interface address, an address that the run has (runAddresses), or
 * off the bed. Compared by the numeric address key: 2001:DB8::10 and 2001:db8:0:0::10 are the same address, and so is
 * the address part of a lease key.
 */
export function readAddress(bed: ManifestBed, leases: readonly LeaseRow[], now: string, address: string): AddressReading {
  const key = addressKey(address);
  if (key === null) return { kind: 'not_address' };
  for (const device of bed.devices) {
    for (const iface of [...device.ipv4, ...device.ipv6]) {
      if (addressKey(iface.address) === key) return { kind: 'interface', device: device.name, type: device.type, subnet: iface.subnet };
    }
  }
  return runAddresses(bed, leases, now).some((one) => addressKey(one) === key) ? { kind: 'allocated' } : { kind: 'off_bed' };
}

/** The prefix length a dotted IPv4 mask or a plain number states, or null when it states none. */
function prefixOf(mask: string, family: 'ipv4' | 'ipv6'): number | null {
  const bits = family === 'ipv4' ? 32 : 128;
  if (/^\d{1,3}$/.test(mask)) return Number(mask) <= bits ? Number(mask) : null;
  const value = family === 'ipv4' ? addressValue('ipv4', mask) : null;
  if (value === null) return null;
  const ones = value.toString(2).padStart(32, '0').indexOf('0');
  const prefix = ones < 0 ? 32 : ones;
  return value === ((1n << 32n) - 1n) - ((1n << BigInt(32 - prefix)) - 1n) ? prefix : null;
}

/**
 * Whether an address written with this mask names a network, with no host bit set, that shares addresses with an interface
 * subnet of the bed. The destination of a route is such a value: it is on the environment and is no device's address.
 */
export function namesBedNetwork(bed: ManifestBed, address: string, mask: string | undefined): boolean {
  if (mask === undefined) return false;
  const v4 = addressValue('ipv4', address), v6 = v4 === null ? addressValue('ipv6', address) : null;
  if (v4 === null && v6 === null) return false;
  const family = v4 === null ? 'ipv6' : 'ipv4', value = (v4 ?? v6) as bigint, bits = family === 'ipv4' ? 32 : 128, prefix = prefixOf(mask, family);
  if (prefix === null || prefix === bits || (value & ((1n << BigInt(bits - prefix)) - 1n)) !== 0n) return false;
  return bed.devices.some((device) => [...device.ipv4, ...device.ipv6].some((iface) => {
    const host = BigInt(bits - Math.min(prefix, iface.prefix));
    return iface.family === family && (iface.value >> host) === (value >> host);
  }));
}

/**
 * Whether the address falls in a device-interface subnet that has no trigger device.
 * Compared by the numeric value and the interface prefix, not by the address text.
 */
export function hostReaches(bed: ManifestBed, deviceName: string, address: string): boolean | null {
  const device = bed.devices.find((d) => d.name === deviceName);
  const v4 = addressValue('ipv4', address); const v6 = v4 === null ? addressValue('ipv6', address) : null;
  if (!device || (v4 === null && v6 === null)) return null;
  const family = v4 === null ? 'ipv6' : 'ipv4'; const value = (v4 ?? v6) as bigint; const bits = family === 'ipv4' ? 32n : 128n;
  return [...device.ipv4, ...device.ipv6].some((iface) => iface.family === family && (iface.value >> (bits - BigInt(iface.prefix))) === (value >> (bits - BigInt(iface.prefix))));
}

export function interfacesOf(bed: ManifestBed, deviceName: string): string[] {
  const device = bed.devices.find((d) => d.name === deviceName);
  return device ? [...device.ipv4, ...device.ipv6].map((iface) => `${iface.address}/${iface.prefix}`) : [];
}

/** The interface subnets of the bed that an address lies in. */
function subnetsOf(bed: ManifestBed, address: string): Set<string> {
  const v4 = addressValue('ipv4', address);
  const v6 = v4 === null ? addressValue('ipv6', address) : null;
  const subnets = new Set<string>();
  if (v4 === null && v6 === null) return subnets;
  const family = v4 === null ? 'ipv6' : 'ipv4';
  const value = (v4 ?? v6) as bigint;
  for (const device of bed.devices) {
    for (const iface of [...device.ipv4, ...device.ipv6]) {
      if (iface.family !== family) continue;
      const bits = family === 'ipv4' ? 32n : 128n;
      const host = bits - BigInt(iface.prefix);
      if ((iface.value >> host) === (value >> host)) subnets.add(iface.subnet);
    }
  }
  return subnets;
}

export function inBlindSegment(bed: ManifestBed, address: string, triggerTypes: ReadonlySet<string> = TRIGGER_TYPES): boolean {
  const subnets = subnetsOf(bed, address);
  if (subnets.size === 0) return false;
  for (const subnet of subnets) {
    const triggered = bed.devices.some((device) => triggerTypes.has(device.type) && [...device.ipv4, ...device.ipv6].some((iface) => iface.subnet === subnet));
    if (triggered) return false;
  }
  return true;
}

/** Whether a blind fact names this address (a DUT interface on a segment without a trigger device), by the numeric key. */
export function isBlind(facts: BedFacts, address: string): boolean {
  const key = addressKey(address);
  return key !== null && facts.blind.some((fact) => addressKey(fact.address) === key);
}

/** Whether a backend fact names this address (a server interface or a declared service), by the numeric key. */
export function isBackend(facts: BedFacts, address: string): boolean {
  const key = addressKey(address);
  return key !== null && facts.backends.some((fact) => addressKey(fact.address) === key);
}

/** Whether the address is an interface of a type=server device (the compile rule's backend; the declared services do not count). */
export function isServerInterface(bed: ManifestBed, address: string): boolean {
  const key = addressKey(address);
  if (key === null) return false;
  return bed.devices.some((device) => device.type === 'server' && [...device.ipv4, ...device.ipv6].some((iface) => addressKey(iface.address) === key));
}

/** The listener fact of this address, when it is a DUT interface whose segment holds a trigger device. */
export function listenerOf(facts: BedFacts, address: string): ListenerFact | undefined {
  const key = addressKey(address);
  if (key === null) return undefined;
  return facts.listeners.find((fact) => addressKey(fact.address) === key);
}
