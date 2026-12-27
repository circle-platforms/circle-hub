// A member's environment as the booking workflow reads an inventory (test-bed-manifest@1). The component's registration lists devices with
// free roles and interface addresses; the workflow books keys bed/<environment>/<device> from a document whose devices have one of five
// types, so the Hub writes that document for the environment (hub/server/assemble/environments.ts publishes it) and the booking run
// reads it. Everything here is a pure function of the registered inventory: the same inventory is the same document, byte for byte.
import { formatCallErrorEnglish } from '../../../contracts/generated/protocol.ts';
import { countOf, quoted } from '../../../contracts/src/english.ts';
import { DEVICE_TYPES, parseManifest, type DeviceType } from '../../workflow/test-bed/functions/manifest.ts';
import type { AutomationBedInventory } from './types.ts';

/**
 * An environment's name as the leases hold it and the documents are named: the workflow's bed name, short enough for the names of the
 * documents the Hub makes for it (member-bed-<name> for its inventory, member-<slot>-<name> for its copies of its program's documents).
 */
export const ENVIRONMENT_NAME = /^[a-z0-9-]{1,40}$/;
/** A device's name as the workflow's inventory takes it. */
export const DEVICE_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface InventoryDocument {
  /** The document: one bed, the environment itself. */
  manifest: { schema: 'test-bed-manifest@1'; beds: Array<{ name: string; devices: unknown[]; services: unknown[]; reserved: string[] }> };
  /** What a booking of the whole environment asks of the workflow: the devices of each type, all of them. */
  need: Array<{ type: DeviceType; count: number }>;
}

const isDeviceType = (role: string): role is DeviceType => (DEVICE_TYPES as readonly string[]).includes(role);

/**
 * The type a device has in the booking workflow's inventory. The registration's role is a free word; the workflow knows five types. A role
 * that is one of them is that type; a device a build is installed on and tests run against (dispatch_target) is the workflow's device under
 * test, a load balancer, whatever its role is called; any other role is not one the workflow can book.
 */
const typeOf = (device: AutomationBedInventory['devices'][number]): DeviceType | null => (isDeviceType(device.role) ? device.role : device.dispatch_target ? 'load-balancer' : null);

/** The reserved addresses as the workflow writes them: a range, "first-last"; a single address is the range of itself. */
const reservedRange = (entry: string): string => (entry.includes('-') ? entry : `${entry}-${entry}`);

/**
 * The inventory document of an environment, or the reasons it cannot be one, in words for the member. The workflow's own parser has
 * the last word: a document it would refuse is not made, so that no member finds out only when he books.
 */
export function inventoryDocumentOf(inventory: AutomationBedInventory): ({ ok: true } & InventoryDocument) | { ok: false; message: string } {
  const wrongRole = inventory.devices.filter((device) => typeOf(device) === null);
  if (wrongRole.length > 0) {
    const kinds = DEVICE_TYPES.map((type) => `"${type}"`).join(', ');
    const more = wrongRole.length > 3 ? ` and ${countOf(wrongRole.length - 3, 'more device')}` : '';
    return { ok: false, message: formatCallErrorEnglish('invalid_parameters', `The role of a device is not one that the inventory of a test environment knows: ${wrongRole.slice(0, 3).map((device) => `${device.name.slice(0, 40)} (${quoted(device.role.slice(0, 40))})`).join(', ')}${more}. Allowed: ${kinds}. A device under test (dispatch_target), on which a build is installed, is a load-balancer whatever its role is called`, `Correct the roles and register the environment ${inventory.bed_id.slice(0, 40)} again`) };
  }
  const manifest: InventoryDocument['manifest'] = {
    schema: 'test-bed-manifest@1',
    beds: [{
      name: inventory.bed_id,
      devices: inventory.devices.map((device) => ({
        name: device.name,
        type: typeOf(device),
        // No build is written (decision 223): the booking workflow takes the build a device runs from what the Hub read on it (decision
        // 112), and a build written here would change the document, and strand every run bound to it, whenever a device is upgraded.
        ipv4: device.interfaces.filter((entry) => !entry.includes(':')),
        ipv6: device.interfaces.filter((entry) => entry.includes(':')),
        // The addresses again, as the programs that read a device's interfaces from the inventory name them.
        interfaces: [...device.interfaces],
      })),
      services: structuredClone(inventory.services ?? []),
      reserved: inventory.reserved_ips.map(reservedRange),
    }],
  };
  const parsed = parseManifest(manifest);
  if (!parsed.ok) {
    const told = parsed.problems.slice(0, 3).map((problem) => `${problem.english.message}. ${problem.english.fix}`).join('; ');
    return { ok: false, message: formatCallErrorEnglish('invalid_parameters', `The devices of the environment ${inventory.bed_id.slice(0, 40)} make no inventory that can be booked: ${told}${parsed.problems.length > 3 ? `; and ${parsed.problems.length - 3} more` : ''}`, 'Correct them and register again') };
  }
  const counts = new Map<DeviceType, number>();
  for (const device of inventory.devices) counts.set(typeOf(device)!, (counts.get(typeOf(device)!) ?? 0) + 1);
  return { ok: true, manifest, need: DEVICE_TYPES.filter((type) => counts.has(type)).map((type) => ({ type, count: counts.get(type)! })) };
}
