import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseManifest } from './manifest.ts';
import { MANIFEST_DOC } from './test-support.ts';
import { saidToBoth } from '../testing/both-readers.ts';
import { parseManifest as parseBed } from '../../test-bed/functions/manifest.ts';
for (const name of ['bed-a', 'bed-a_underscore']) test(`bed name syntax agrees with test-bed: ${name}`, () => {
  const raw = structuredClone(MANIFEST_DOC); raw.beds[0].name = name;
  assert.equal(parseManifest(raw).ok, parseBed(raw).ok);
});
for (const field of ['services', 'reserved']) test(`required manifest field: ${field}`, () => {
  const raw = structuredClone(MANIFEST_DOC) as any; delete raw.beds[0][field];
  assert.equal(parseManifest(raw).ok, false); assert.equal(parseBed(raw).ok, false);
});
test('service addresses compare numerically rather than by IPv6 notation', () => {
  const raw = structuredClone(MANIFEST_DOC); raw.beds[0].services.push({ host: 'dut0', ip: '2001:DB8:1:0:0:0:0:10', proto: 'tcp', port: 80 });
  assert.equal(parseManifest(raw).ok, true); assert.equal(parseBed(raw).ok, true);
});
test('manifest drift sentinels for address syntax, ownership and reserved membership', () => {
  for (const address of ['2001:db8:1:2:3:4:5:6::/64', '192.0.2.10/', '192.0.2.10/+26']) {
    const raw = structuredClone(MANIFEST_DOC); raw.beds[0].devices[0].ipv4 = [address];
    assert.equal(parseManifest(raw).ok, false); assert.equal(parseBed(raw).ok, false);
  }
  const raw = structuredClone(MANIFEST_DOC) as any; raw.beds[0].reserved = ['192.0.2.250-192.0.2.251'];
  assert.equal(parseManifest(raw).ok, false); assert.equal(parseBed(raw).ok, false);
});

// ---- what is wrong with an inventory, for the people of the Hub and for the writer of a plan ----
const bed = MANIFEST_DOC.beds[0]!, dut = bed.devices[0]!, service = { host: 'server0', ip: '192.0.2.90', proto: 'tcp', port: 80 };
const withBed = (parts: Record<string, unknown>) => ({ ...MANIFEST_DOC, beds: [{ ...bed, ...parts }] });
const BROKEN: Record<string, [unknown, Array<[string, string]>]> = {
  'no document at all': ['x', [['', '清单不是对象']]],
  'its head': [{ schema: 'x', beds: [] }, [['/schema', 'schema 不是 test-bed-manifest@1'], ['/beds', '清单没有测试环境数组']]],
  'its test environments': [{ ...MANIFEST_DOC, beds: [5, ...Array.from({ length: 200 }, (_, n) => ({ ...bed, name: `bed-${Math.min(n, 198)}` }))] }, [
    ['/beds', '测试环境超过 200 个'],
    ['/beds/0/name', '测试环境名不对'],
    ['/beds/200', '测试环境 bed-198 重复'],
  ]],
  'the lists of a test environment': [{ ...MANIFEST_DOC, beds: [{ name: 'bed-a' }, { name: 'bed-b', devices: [], services: 5, reserved: 5 }] }, [
    ['/beds/0/devices', '测试环境 bed-a 没有设备数组'],
    ['/beds/0/services', '缺少 services 数组'],
    ['/beds/0/reserved', '缺少 reserved 数组'],
    ['/beds/1/services', '测试环境 bed-b 的 services 不是数组'],
    ['/beds/1/reserved', '测试环境 bed-b 的 reserved 不是数组'],
  ]],
  'its devices': [withBed({ devices: [dut, ...Array.from({ length: 100 }, (_, n) => ({ name: `y${n}`, type: 'client', ipv4: [], ipv6: [] })), 5, { name: '-' }, { name: 'x0', type: '负载均衡' }, { name: 'x1' },
    { ...dut, name: 'x2', product: 5, installed: {}, ipv4: [5, '192.0.2.1', ...Array.from({ length: 15 }, (_, n) => `198.51.100.${n + 1}/24`)], ipv6: 5 }, { ...dut, ipv4: [] }], services: [], reserved: [] }), [
    ['/beds/0/devices', '测试环境 bed-a 的设备超过 100 台'],
    ['/beds/0/devices/101', '设备不是对象'],
    ['/beds/0/devices/102/name', '设备名不对'],
    ['/beds/0/devices/103/type', '设备 x0 的类型 负载均衡 不在 load-balancer、router、client、server、console 里'],
    ['/beds/0/devices/104/type', '设备 x1 的类型 undefined 不在 load-balancer、router、client、server、console 里'],
    ['/beds/0/devices/105/product', '设备 x2 的 product 不是字符串或超过 100 个字符'],
    ['/beds/0/devices/105/installed', '设备 x2 的 installed 没有 build'],
    ['/beds/0/devices/105/ipv4', '设备 x2 的 ipv4 超过 16 个'],
    ['/beds/0/devices/105/ipv4/0', '接口地址不是字符串'],
    ['/beds/0/devices/105/ipv4/1', '接口地址 192.0.2.1 不是合法的 ipv4 "地址/前缀"'],
    ['/beds/0/devices/105/ipv6', '设备 x2 没有 ipv6 数组'],
    ['/beds/0/devices/106', '设备 dut0 重复'],
    ['/beds/0/devices/106', '地址 2001:db8:1::10 同时属于 dut0 和 dut0'],
  ]],
  'its services': [withBed({ services: [5, { ...service, host: '主机' }, { ...service, ip: '192.0.2.1' }, { ...service, proto: 'sctp' }, { ...service, port: 0 }, { ...service, proto: 'local' }, { ...service, name: 'A' }] }), [
    ['/beds/0/services/0', '服务不是 {host, ip, proto, port}'],
    ['/beds/0/services/1/host', '服务的主机 主机 不是这测试环境的设备'],
    ['/beds/0/services/2/ip', '服务的地址 192.0.2.1 不是 server0 的接口地址'],
    ['/beds/0/services/3/proto', '服务的协议 sctp 不是 tcp、udp 或 local'],
    ['/beds/0/services/4/port', '服务的端口 0 不是 1 到 65535 的整数'],
    ['/beds/0/services/5', '设备本机文件的声明无效'],
    ['/beds/0/services/6', '服务、文件或认证引用无效'],
  ]],
  'its reserved ranges': [withBed({ reserved: [5, '192.0.2.1-x', '192.0.2.9-192.0.2.2', '2001:db8:1::-2001:db8:1::ffff', '198.51.100.1-198.51.100.2'] }), [
    ['/beds/0/reserved/0', '保留段 5 不是 "起始地址-结束地址"'],
    ['/beds/0/reserved/1', '保留段 192.0.2.1-x 的地址不是合法的 ipv4 地址'],
    ['/beds/0/reserved/2', '保留段 192.0.2.9-192.0.2.2 的起点大于终点'],
    ['/beds/0/reserved/3', '保留段 2001:db8:1::-2001:db8:1::ffff 超过 4096 个地址'],
    ['/beds/0/reserved/4', '保留段不在测试环境任何网段里'],
  ]],
};
for (const [name, [document, problems]] of Object.entries(BROKEN)) test(`what is wrong with an inventory is said to both readers: ${name}`, () => {
  const read = parseManifest(document); assert.equal(read.ok, false); if (read.ok) return;
  assert.deepEqual(read.problems.map((p) => p.pointer), problems.map(([pointer]) => pointer));
  saidToBoth(read.problems, problems.map(([, chinese]) => chinese));
});
