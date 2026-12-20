import { formatIp, nextFree, parseIp, parseIpv4ish, parseSubnet } from '../../workflow/test-bed/functions/addresses.ts';
import { parseManifest } from '../../workflow/test-bed/functions/manifest.ts';
import type { InventoryDocument } from './inventory-document.ts';
import type { BedLayer2Probe, ServiceReading } from './precheck.ts';

export interface BedReadings {
  services: Map<string, ServiceReading>;
  probe: BedLayer2Probe;
  inventory?: { booked: string; registered: string };
  references?: { response: string; residuals: { seat: string; references: string[] }[] };
  managed?: boolean;
}

export function compareBooking(sources: readonly {slot?: string; reference: string; external?: string}[], digest: string) {
  const inventories = sources.filter(s => s.slot === 'inventory');
  const item = inventories[0];
  if (inventories.length !== 1 || !item || !/^src:[0-9a-f]{64}$/.test(item.reference) ||
      !item.external?.endsWith('@' + item.reference.slice(4))) return;
  return { booked: item.reference, registered: 'src:' + digest };
}

/** The booking allocator's first candidate on each target network, not an on-wire reachability test. */
export function addressCandidates(
  document: InventoryDocument, targets: readonly string[], leases: readonly { key: string }[],
): string[] | undefined {
  const parsed = parseManifest(document.manifest);
  if (!parsed.ok || parsed.beds.length !== 1 || !targets.length) return;
  const bed = parsed.beds[0]!;
  const taken = { 4: new Set<bigint>(), 6: new Set<bigint>() };
  const networks = new Set<string>();
  for (const device of bed.devices) {
    for (const iface of [...device.ipv4, ...device.ipv6]) {
      taken[iface.family].add(iface.value);
      if (targets.includes(device.name)) networks.add(iface.subnet);
    }
  }
  if (!networks.size) return;
  const prefix = 'bed/' + bed.name + '/ip/';
  for (const { key } of leases) {
    if (!key.startsWith(prefix)) continue;
    const address = key.slice(prefix.length), value = parseIp(address);
    if (value === null) return;
    taken[parseIpv4ish(address) ? 4 : 6].add(value);
  }
  for (const range of bed.reserved) {
    const unavailable = taken[parseIpv4ish(range.start) ? 4 : 6];
    for (const value of range.addresses) unavailable.add(value);
  }
  const out = new Set<string>();
  for (const network of networks) {
    const subnet = parseSubnet(network);
    if (!subnet) return;
    const [value] = nextFree(subnet, taken[subnet.family], new Set(), 1);
    if (value !== undefined) out.add(formatIp(subnet.family, value));
  }
  return [...out];
}
