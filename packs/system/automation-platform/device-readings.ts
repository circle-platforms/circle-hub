// What the devices under test of an environment show now, written into its registration (decision 221). The Hub reads them through the
// environment's own verification program: the build each device reports, and its interface addresses as the program's probe extracts
// them, without prefix lengths. A registration keeps an interface as "address/prefix": an address the device did not have before takes
// the prefix length of the registered network it lies in (of any device of the environment, the narrowest), and one that lies in none
// is not written, because a network nobody registered is not made up. Only the address families a reading holds are compared: a probe
// that extracts IPv4 alone leaves the registered IPv6 addresses as they are, and a reading with no address at all changes nothing.
import { parseInterface, parseIp, parseIpv4ish, subnetContains, type Family, type Subnet } from '../../workflow/test-bed/functions/addresses.ts';
import type { AutomationBedInventory, BedDevice } from './types.ts';

/** One device as the Hub read it; a field is null where it was not read. */
export interface DeviceReading { name: string; build: string | null; addresses: readonly string[] | null; references?: readonly string[] }

/**
 * The interfaces of `device` once its addresses were read: the list to register, the addresses read that lie in no registered
 * network, or null when the reading shows what is registered.
 */
export function interfacesAfter(device: BedDevice, read: readonly string[], inventory: AutomationBedInventory): { interfaces: string[] } | { unplaced: string[] } | null {
  // A reading names an address with or without a prefix length; only the address is compared.
  const seen = new Map<string, { family: Family; value: bigint; text: string }>();
  for (const written of read) {
    const text = written.split('/')[0]!.trim();
    const value = parseIp(text);
    if (value === null) continue;
    const family: Family = parseIpv4ish(text) ? 4 : 6;
    seen.set(`${family}:${value}`, { family, value, text });
  }
  const families = new Set([...seen.values()].map((address) => address.family));
  if (families.size === 0) return null;
  const kept: string[] = [];
  const had = new Set<string>();
  for (const entry of device.interfaces) {
    const parsed = parseInterface(entry);
    // An entry that is no address/prefix, or of a family the reading does not hold, was not compared and stays.
    if (parsed === null || !families.has(parsed.family)) { kept.push(entry); continue; }
    const key = `${parsed.family}:${parsed.address}`;
    if (!seen.has(key)) continue;
    had.add(key);
    kept.push(entry);
  }
  const networks: Subnet[] = inventory.devices.flatMap((one) => one.interfaces.flatMap((entry) => { const parsed = parseInterface(entry); return parsed === null ? [] : [parsed.subnet]; }));
  const added: Array<{ family: Family; value: bigint; entry: string }> = [];
  const unplaced: string[] = [];
  for (const [key, address] of seen) {
    if (had.has(key)) continue;
    const network = networks.filter((subnet) => subnet.family === address.family && subnetContains(subnet, address.value)).sort((a, b) => b.prefix - a.prefix)[0];
    if (network === undefined) unplaced.push(address.text);
    else added.push({ family: address.family, value: address.value, entry: `${address.text}/${network.prefix}` });
  }
  if (unplaced.length > 0) return { unplaced: unplaced.sort() };
  if (added.length === 0 && kept.length === device.interfaces.length) return null;
  added.sort((a, b) => a.family - b.family || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  return { interfaces: [...kept, ...added.map((one) => one.entry)] };
}
