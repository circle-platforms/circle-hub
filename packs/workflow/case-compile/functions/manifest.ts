// The bed inventory document (test-bed-manifest@1), re-validated by this pack: beds, their devices with typed
// interface addresses, services and reserved ranges. Same shape as the test-bed pack's manifest (the inventory named
// document is shared); the parser here is this pack's own compact copy — pack functions may not import across packs
// (see README, Needs). Any problem refuses the whole document, each with its pointer and fix.
import FORMAT from '../tables/runtime-profile-format.json' with { type: 'json' };
import { shownEnglish } from './refusal-form.ts';
import { isRecord } from './text.ts';

export const DEVICE_TYPES = FORMAT.manifest_device_types;
export type DeviceType = (typeof DEVICE_TYPES)[number];

export interface IfaceAddress {
  family: 'ipv4' | 'ipv6';
  address: string;
  value: bigint;
  prefix: number;
  /** The network address with the prefix, rendered in the family's format (the segment key). */
  subnet: string;
}

export interface ManifestDevice {
  name: string;
  type: DeviceType;
  product: string | null;
  installed: { build: string; base: string | null } | null;
  ipv4: IfaceAddress[];
  ipv6: IfaceAddress[];
}

export interface ManifestService {
  name?: string;
  application?: string;
  auth_ref?: string;
  file?: {path:string; bytes:number; sha256:string};
  provisioned_in_task?: boolean;
  temporary_tls_endpoint?: boolean;
  target_addresses?: string[];
  host: string;
  ip: string;
  proto: 'tcp' | 'udp' | 'local';
  port: number;
}

/** Addresses of one family in order, written "first address-last address". */
export interface AddressRange { family: 'ipv4' | 'ipv6'; addresses: bigint[]; text: string }

export interface ManifestBed {
  name: string;
  devices: ManifestDevice[];
  services: ManifestService[];
  reserved: AddressRange[];
}

/** english says message to the model that writes a plan: its self-check shows what is wrong with the frozen inventory. fix is for the administrator alone. */
export interface Problem {
  pointer: string;
  message: string;
  english: string;
  fix: string;
}

export type ParsedManifest = { ok: true; beds: ManifestBed[] } | { ok: false; problems: Problem[] };

const LIMITS = { beds: 200, devices: 100, addressesPerFamily: 16, range: 4096 };
const BED_NAME = /^[a-z0-9-]{1,64}$/;
const DEVICE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function problem(pointer: string, message: string, english: string, fix: string): Problem {
  return { pointer, message, english, fix };
}

function parseV4(text: string): bigint | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255 || (part.length > 1 && part.startsWith('0'))) return null;
    value = (value << 8n) | BigInt(n);
  }
  return value;
}

function renderV4(value: bigint): string {
  return [24, 16, 8, 0].map((shift) => Number((value >> BigInt(shift)) & 255n)).join('.');
}

function parseV6(text: string): bigint | null {
  if(text.includes('.')){const colon=text.lastIndexOf(':');if(colon<0)return null;const tail=parseV4(text.slice(colon+1));if(tail===null)return null;text=text.slice(0,colon+1)+((tail>>16n)&0xffffn).toString(16)+':'+(tail&0xffffn).toString(16);}
  if (!/^[0-9a-fA-F:]+$/.test(text)) return null;
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const groupsOf = (side: string): number[] | null => {
    if (side === '') return [];
    const groups = side.split(':');
    const out: number[] = [];
    for (const group of groups) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
      out.push(Number(`0x${group}`));
    }
    return out;
  };
  const left = groupsOf(halves[0] ?? '');
  const right = halves.length === 2 ? groupsOf(halves[1] ?? '') : [];
  if (left === null || right === null) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (halves.length === 2 && missing === 0) || (halves.length === 1 && left.length !== 8)) return null;
  const groups = [...left, ...Array<number>(missing).fill(0), ...right];
  let value = 0n;
  for (const group of groups) value = (value << 16n) | BigInt(group);
  return value;
}

function renderV6(value: bigint): string {
  const groups: string[] = [];
  for (let shift = 112; shift >= 0; shift -= 16) groups.push(((value >> BigInt(shift)) & 0xffffn).toString(16));
  return groups.join(':');
}

function mask(family: 'ipv4' | 'ipv6', prefix: number): bigint {
  const bits = family === 'ipv4' ? 32n : 128n;
  return ((1n << bits) - 1n) ^ ((1n << (bits - BigInt(prefix))) - 1n);
}

/** Parses "address/prefix" into an interface address with its subnet; null when the text is not that. */
export function parseInterface(family: 'ipv4' | 'ipv6', text: string): IfaceAddress | null {
  const slash = text.indexOf('/');
  if (slash < 0) return null;
  const address = text.slice(0, slash);
  if (!/^\d{1,3}$/.test(text.slice(slash + 1))) return null;
  const prefix = Number(text.slice(slash + 1));
  const bits = family === 'ipv4' ? 32 : 128;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits) return null;
  const value = family === 'ipv4' ? parseV4(address) : parseV6(address);
  if (value === null) return null;
  const network = value & mask(family, prefix);
  const subnet = `${family === 'ipv4' ? renderV4(network) : renderV6(network)}/${prefix}`;
  return { family, address, value, prefix, subnet };
}

/** The bare address text (no prefix) as a bigint, for reserved ranges and services. */
export function addressValue(family: 'ipv4' | 'ipv6', text: string): bigint | null {
  return family === 'ipv4' ? parseV4(text) : parseV6(text);
}

/**
 * An address text as a numeric key (`<family>:<value>`), whatever its notation: 2001:DB8::10 and 2001:db8:0:0::10
 * key the same. Null when the text is no address. Every address comparison in this pack is by this key, never by string.
 */
export function addressKey(text: string): string | null {
  const v4 = addressValue('ipv4', text);
  if (v4 !== null) return `ipv4:${v4.toString(16)}`;
  const v6 = addressValue('ipv6', text);
  if(v6!==null&&(v6>>32n)===0xffffn)return `ipv4:${(v6&0xffffffffn).toString(16)}`;
  return v6 === null ? null : `ipv6:${v6.toString(16)}`;
}

/** An address as the devices print it (RFC 5952). */
export const addressText = (family: 'ipv4' | 'ipv6', value: bigint): string => (family === 'ipv4' ? renderV4(value) : new URL(`http://[${renderV6(value)}]`).hostname.slice(1, -1));

/** Addresses for a reader, short: those that follow one another stand as "first-last". */
export function addressRanges(addresses: readonly string[]): string[] {
  return (['ipv4', 'ipv6'] as const).flatMap((family) => {
    const runs: Array<{ from: bigint; to: bigint }> = [];
    for (const value of addresses.flatMap((text) => addressValue(family, text) ?? []).sort((a, b) => (a < b ? -1 : 1))) {
      const last = runs.at(-1);
      if (last && value === last.to + 1n) last.to = value;
      else runs.push({ from: value, to: value });
    }
    return runs.map(({ from, to }) => (from === to ? addressText(family, from) : `${addressText(family, from)}-${addressText(family, to)}`));
  });
}

/** Reads a range, or says what is wrong with it. The inventory writes what it reserves so, and the profile what it gives to the cases: `named` is what the readers know the range by. */
export function parseRange(item: unknown, named: { chinese: string; english: string }): AddressRange | Omit<Problem, 'pointer'> {
  const { chinese, english } = named;
  if (typeof item !== 'string' || !/^[^-\s]+-[^-\s]+$/.test(item)) return { message: `${chinese} ${String(item)} 不是 "起始地址-结束地址"`, english: `the ${english} does not have the form first address-last address (got ${shownEnglish(item)})`, fix: `${chinese}写成 "起始地址-结束地址"` };
  const [startText, endText] = item.split('-', 2) as [string, string], family = startText.includes(':') ? 'ipv6' : 'ipv4', start = addressValue(family, startText), end = addressValue(family, endText);
  if (start === null || end === null) return { message: `${chinese} ${item} 的地址不是合法的 ${family} 地址`, english: `an address of the ${english} ${shownEnglish(item)} is not a valid ${family} address`, fix: `${chinese}两端写同一地址族的地址` };
  if (start > end) return { message: `${chinese} ${item} 的起点大于终点`, english: `the ${english} ${item} begins after its end`, fix: `把${chinese}写成正序` };
  if (end - start + 1n > BigInt(LIMITS.range)) return { message: `${chinese} ${item} 超过 ${LIMITS.range} 个地址`, english: `the ${english} ${item} has more than ${LIMITS.range} addresses`, fix: `把${chinese}划小` };
  return { family, addresses: Array.from({ length: Number(end - start) + 1 }, (_, n) => start + BigInt(n)), text: item };
}

/** Whether one subnet of these devices has every address of the range. */
export const inOneSubnet = ({ family, addresses }: AddressRange, devices: readonly ManifestDevice[]): boolean => devices.some((device) => device[family].some((iface) => {
  const network = mask(family, iface.prefix);
  return [addresses[0]!, addresses.at(-1)!].every((value) => (value & network) === (iface.value & network));
}));

function parseDevice(raw: unknown, at: string, problems: Problem[]): ManifestDevice | null {
  if (!isRecord(raw)) {
    problems.push(problem(at, '设备不是对象', 'the device is not an object', '设备写成对象：name、type、ipv4、ipv6，按需 product、installed'));
    return null;
  }
  if (typeof raw.name !== 'string' || !DEVICE_NAME.test(raw.name)) {
    problems.push(problem(`${at}/name`, '设备名不对', 'the name of the device is not valid', '小写字母或数字开头，只用小写字母、数字、下划线和连字符，最多 64 个字符'));
    return null;
  }
  if (typeof raw.type !== 'string' || !(DEVICE_TYPES as readonly string[]).includes(raw.type)) {
    problems.push(problem(`${at}/type`, `设备 ${raw.name} 的类型 ${String(raw.type)} 不在 ${DEVICE_TYPES.join('、')} 里`, `the type of device ${raw.name} is not known (got ${shownEnglish(raw.type)}; allowed: ${DEVICE_TYPES.join(', ')})`, '按受支持的设备类型写'));
    return null;
  }
  let product: string | null = null;
  if (raw.product !== undefined && raw.product !== null) {
    if (typeof raw.product !== 'string' || raw.product.length > 100) problems.push(problem(`${at}/product`, `设备 ${raw.name} 的 product 不是字符串或超过 100 个字符`, `the product of device ${raw.name} is not a string, or it is longer than 100 characters`, 'product 写成短字符串或不写'));
    else product = raw.product;
  }
  let installed: ManifestDevice['installed'] = null;
  if (raw.installed !== undefined && raw.installed !== null) {
    if (!isRecord(raw.installed) || typeof raw.installed.build !== 'string' || raw.installed.build === '' || raw.installed.build.length > 200) {
      problems.push(problem(`${at}/installed`, `设备 ${raw.name} 的 installed 没有 build`, `installed of device ${raw.name} has no build`, 'installed 写 {"build": "<构建名>", "base": "<基础构建>"}（base 可不写）'));
    } else {
      installed = { build: raw.installed.build, base: typeof raw.installed.base === 'string' && raw.installed.base !== '' ? raw.installed.base : null };
    }
  }
  const family = (key: 'ipv4' | 'ipv6'): IfaceAddress[] => {
    const out: IfaceAddress[] = [];
    const list = raw[key];
    if (!Array.isArray(list)) {
      problems.push(problem(`${at}/${key}`, `设备 ${raw.name} 没有 ${key} 数组`, `device ${raw.name} has no array ${key}`, `${key} 写接口地址数组（没有写 []），每项 "地址/前缀"`));
      return out;
    }
    if (list.length > LIMITS.addressesPerFamily) problems.push(problem(`${at}/${key}`, `设备 ${raw.name} 的 ${key} 超过 ${LIMITS.addressesPerFamily} 个`, `${key} of device ${raw.name} has more than ${LIMITS.addressesPerFamily} addresses`, '减少接口地址'));
    for (const [ai, item] of list.entries()) {
      if (typeof item !== 'string') {
        problems.push(problem(`${at}/${key}/${ai}`, '接口地址不是字符串', 'the interface address is not a string', '接口地址写成 "地址/前缀"'));
        continue;
      }
      const parsed = parseInterface(key, item);
      if (parsed === null) problems.push(problem(`${at}/${key}/${ai}`, `接口地址 ${item} 不是合法的 ${key} "地址/前缀"`, `the interface address is not a valid ${key} address with its prefix (got ${shownEnglish(item)})`, '写成如 192.0.2.10/26 或 2001:db8:1::10/64'));
      else out.push(parsed);
    }
    return out;
  };
  return { name: raw.name, type: raw.type as DeviceType, product, installed, ipv4: family('ipv4'), ipv6: family('ipv6') };
}

/** Parses a test-bed-manifest@1 value; never throws. */
export function parseManifest(input: unknown): ParsedManifest {
  const problems: Problem[] = [];
  if (!isRecord(input)) return { ok: false, problems: [problem('', '清单不是对象', 'the inventory is not an object', '按 test-bed-manifest@1 的形状写')] };
  if (input.schema !== 'test-bed-manifest@1') problems.push(problem('/schema', 'schema 不是 test-bed-manifest@1', 'this is not test-bed-manifest@1', 'schema 写 test-bed-manifest@1'));
  if (!Array.isArray(input.beds) || input.beds.length === 0) problems.push(problem('/beds', '清单没有测试环境数组', 'the inventory has no array of test environments', 'beds 写测试环境的非空数组'));
  if (Array.isArray(input.beds) && input.beds.length > LIMITS.beds) problems.push(problem('/beds', `测试环境超过 ${LIMITS.beds} 个`, `there are more than ${LIMITS.beds} test environments`, '减少测试环境'));
  const beds: ManifestBed[] = [];
  const bedNames = new Set<string>();
  for (const [bi, rawBed] of (Array.isArray(input.beds) ? input.beds : []).entries()) {
    const at = `/beds/${bi}`;
    if (!isRecord(rawBed) || typeof rawBed.name !== 'string' || !BED_NAME.test(rawBed.name)) {
      problems.push(problem(`${at}/name`, '测试环境名不对', 'the name of the test environment is not valid', '测试环境名只用小写字母、数字和连字符，最多 64 个字符'));
      continue;
    }
    if (bedNames.has(rawBed.name)) problems.push(problem(at, `测试环境 ${rawBed.name} 重复`, `the test environment ${rawBed.name} stands twice`, '测试环境名不能重复'));
    bedNames.add(rawBed.name);
    const devices: ManifestDevice[] = [];
    if (!Array.isArray(rawBed.devices)) problems.push(problem(`${at}/devices`, `测试环境 ${rawBed.name} 没有设备数组`, `the test environment ${rawBed.name} has no array of devices`, 'devices 写设备数组'));
    else {
      if (rawBed.devices.length > LIMITS.devices) problems.push(problem(`${at}/devices`, `测试环境 ${rawBed.name} 的设备超过 ${LIMITS.devices} 台`, `the test environment ${rawBed.name} has more than ${LIMITS.devices} devices`, '减少设备'));
      const deviceNames = new Set<string>();
      const addressOwners = new Map<string, string>();
      rawBed.devices.forEach((rawDevice, di) => {
        const device = parseDevice(rawDevice, `${at}/devices/${di}`, problems);
        if (device === null) return;
        if (deviceNames.has(device.name)) problems.push(problem(`${at}/devices/${di}`, `设备 ${device.name} 重复`, `device ${device.name} stands twice`, '同一测试环境内设备名不能重复'));
        deviceNames.add(device.name);
        for (const iface of [...device.ipv4, ...device.ipv6]) {
          const key = `${iface.family}:${iface.value.toString(16)}`;
          const held = addressOwners.get(key);
          if (held !== undefined) problems.push(problem(`${at}/devices/${di}`, `地址 ${iface.address} 同时属于 ${held} 和 ${device.name}`, `the address ${iface.address} belongs to both ${held} and ${device.name}`, '同一测试环境内一个地址只能属于一台设备'));
          else addressOwners.set(key, device.name);
        }
        devices.push(device);
      });
    }
    const services: ManifestService[] = [];
    if (rawBed.services === undefined) problems.push(problem(`${at}/services`, '缺少 services 数组', 'the array services is missing', '没有服务也要写 services: []'));
    if (rawBed.services !== undefined) {
      if (!Array.isArray(rawBed.services)) problems.push(problem(`${at}/services`, `测试环境 ${rawBed.name} 的 services 不是数组`, `services of the test environment ${rawBed.name} is not an array`, 'services 写 {host, ip, proto, port} 的数组'));
      else {
        for (const [si, rawService] of rawBed.services.entries()) {
          const sat = `${at}/services/${si}`;
          if (!isRecord(rawService) || typeof rawService.host !== 'string' || typeof rawService.ip !== 'string') {
            problems.push(problem(sat, '服务不是 {host, ip, proto, port}', 'the service does not have the form {host, ip, proto, port}', '服务写成 {"host": "<设备名>", "ip": "<地址>", "proto": "tcp", "port": 80}'));
            continue;
          }
          const host = devices.find((device) => device.name === rawService.host);
          if (host === undefined) problems.push(problem(`${sat}/host`, `服务的主机 ${rawService.host} 不是这测试环境的设备`, `the host of the service is not a device of this test environment (got ${shownEnglish(rawService.host)})`, 'host 写这测试环境 devices 里的设备名'));
          const onHost = host !== undefined && [...host.ipv4, ...host.ipv6].some((iface) => addressKey(iface.address) === addressKey(rawService.ip as string));
          if (host !== undefined && !onHost) problems.push(problem(`${sat}/ip`, `服务的地址 ${rawService.ip} 不是 ${rawService.host} 的接口地址`, `the ip of the service is not an interface address of ${host.name} (got ${shownEnglish(rawService.ip)})`, 'ip 写该设备的接口地址（不带前缀）'));
          const proto = rawService.proto === 'udp' || rawService.proto === 'tcp' || rawService.proto === 'local' ? rawService.proto : null;
          if (proto === null) problems.push(problem(`${sat}/proto`, `服务的协议 ${String(rawService.proto)} 不是 tcp、udp 或 local`, `the proto of the service is not tcp, udp or local (got ${shownEnglish(rawService.proto)})`, '网络服务用 tcp 或 udp，设备本机文件用 local'));
          const local = proto === 'local';
          if (local !== (rawService.application === 'file') || (local && (rawService.port !== 0 || rawService.auth_ref !== undefined ||
              !isRecord(rawService.file) || typeof rawService.file.path !== 'string' || !/^\/[^/]/.test(rawService.file.path)))) {
            problems.push(problem(sat, '设备本机文件的声明无效', 'the declaration of a file on the device itself is not valid', '应用填 file，协议填 local，端口填 0，使用绝对路径且不设网络认证引用'));
            continue;
          }
          const port = local ? 0 : typeof rawService.port === 'number' && Number.isInteger(rawService.port) && rawService.port >= 1 && rawService.port <= 65535 ? rawService.port : null;
          if (port === null) problems.push(problem(`${sat}/port`, `服务的端口 ${String(rawService.port)} 不是 1 到 65535 的整数`, `the port of the service is not an integer from 1 to 65535 (got ${shownEnglish(rawService.port)})`, 'port 写 1 到 65535 的整数'));
          if (host !== undefined && proto !== null && port !== null) {
            const service: ManifestService = {host:rawService.host, ip:rawService.ip, proto, port};
            const {name,application,auth_ref,file} = rawService;
            if ([name,application,auth_ref,file].some(v => v !== undefined)) {
              const valid = (v: unknown): v is string => typeof v === 'string' && /^[a-z][a-z0-9_.-]{0,63}$/.test(v);
              if (!valid(name) || !valid(application) || services.some(s => s.name === name) ||
                  (auth_ref !== undefined && (typeof auth_ref !== 'string' || !/^vault:[a-zA-Z0-9_.-]{1,100}$/.test(auth_ref))) ||
                  (file !== undefined && (!isRecord(file) || typeof file.path !== 'string' || !file.path ||
                    /[?#@:\\\x00-\x1f]/.test(file.path) || file.path.split('/').includes('..') ||
                    !Number.isSafeInteger(file.bytes) || Number(file.bytes) < 0 ||
                    typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256)))) {
                problems.push(problem(sat, '服务、文件或认证引用无效', 'the name of the service, its application, its file or its auth_ref is not valid', '检查环境清单中的服务声明'));
                continue;
              }
              service.name = name;
              service.application = application;
              if (auth_ref !== undefined) service.auth_ref = auth_ref;
              if (file !== undefined) service.file = {path:file.path as string, bytes:file.bytes as number, sha256:file.sha256 as string};
            }
            if (rawService.provisioned_in_task === true) service.provisioned_in_task = true;
            if (rawService.temporary_tls_endpoint === true) service.temporary_tls_endpoint = true;
            if (Array.isArray(rawService.target_addresses) && rawService.target_addresses.length > 0 && rawService.target_addresses.every((addr) => typeof addr === 'string' && addr.length > 0)) {
              service.target_addresses = [...(rawService.target_addresses as string[])];
            }
            services.push(service);
          }
        }
      }
    }
    const reserved: ManifestBed['reserved'] = [];
    if (rawBed.reserved === undefined) problems.push(problem(`${at}/reserved`, '缺少 reserved 数组', 'the array reserved is missing', '没有保留段也要写 reserved: []'));
    if (rawBed.reserved !== undefined) {
      if (!Array.isArray(rawBed.reserved)) problems.push(problem(`${at}/reserved`, `测试环境 ${rawBed.name} 的 reserved 不是数组`, `reserved of the test environment ${rawBed.name} is not an array`, 'reserved 写 "起始地址-结束地址" 的数组'));
      else {
        for (const [ri, item] of rawBed.reserved.entries()) {
          const rat = `${at}/reserved/${ri}`, range = parseRange(item, { chinese: '保留段', english: 'reserved range' });
          if ('message' in range) problems.push({ pointer: rat, ...range });
          else if (!inOneSubnet(range, devices)) problems.push(problem(rat, '保留段不在测试环境任何网段里', 'the reserved range does not lie in one subnet of the test environment', '保留段两端必须在测试环境的同一个网段内'));
          else reserved.push(range);
        }
      }
    }
    beds.push({ name: rawBed.name, devices, services, reserved });
  }
  return problems.length > 0 ? { ok: false, problems } : { ok: true, beds };
}
