// Synthetic test environments for the story tests: an inventory document (the named document the test-bed workflow reads),
// one booking environment (executor) per bed, and the calls a member's Circle makes to register or book a bed. Addresses are
// from 192.0.2.0/24, names are invented, and no endpoint is ever reached (the booking path ends at the Hub's own lease table).
import { addSyntheticExecutor } from '../../../../hub/dispatch/testing/credentials.ts';
import { definition } from '../../../../hub/dispatch/testing/definition.ts';
import type { TestUser } from '../../../../hub/server/testing-real.ts';
import type { McpClient } from '../../../acceptance/support/mcp.ts';
import type { World } from './world.ts';

export interface BedSpec {
  name: string;
  /** The one client device of the bed, and its address in 192.0.2.0/24. */
  device: string;
  address: string;
}

export interface Inventory {
  document: string;
  beds: BedSpec[];
  /** The booking environment (executor) of each bed, in the order of `beds`. */
  executors: string[];
}

/** Publishes the inventory as a named document (what `circle-hub doc put` does) and declares one booking environment per bed. */
export async function declareBeds(world: World, document: string, beds: BedSpec[]): Promise<Inventory> {
  const hub = world.hub;
  const manifest = {
    schema: 'test-bed-manifest@1',
    beds: beds.map((bed) => ({ name: bed.name, devices: [{ name: bed.device, type: 'client', ipv4: [`${bed.address}/26`], ipv6: [] }], services: [], reserved: [] })),
  };
  await hub.hub.docs.put(hub.admin.principal, document, new TextEncoder().encode(JSON.stringify(manifest)), { fileName: `${document}.json` });
  const digest = (await hub.hub.docs.show(document))!.sha256;
  const executors: string[] = [];
  for (const bed of beds) {
    const source = { ...definition('http://127.0.0.1:1/mcp'), target: bed.name, manifest_sha256: digest, resources: [`bed/${bed.name}/${bed.device}`] };
    executors.push((await addSyntheticExecutor(hub.records, hub.hub.dispatch!.registry, hub.admin.principal, source, 'synthetic-booking-key')).id);
  }
  return { document, beds, executors };
}

/** Lets a member use the test-bed workflow and every booking environment of the inventory. */
export async function allowBeds(world: World, inventory: Inventory, member: TestUser): Promise<void> {
  const hub = world.hub;
  await hub.assignPack(member.principal, 'test-bed');
  for (const executor of inventory.executors) await hub.records.authorizations.assignResource(hub.admin.principal, executor, member.user.id);
}

const inputsOf = (inventory: Inventory) => ({ inventory: { external: `doc:doc:${inventory.document}` } });

/** A booking: the member takes the bed, with no end time; the run that took it holds it until a run releases it. */
export function book(client: McpClient, inventory: Inventory, bed: string) {
  return client.call('start_run', { pack: 'test-bed', inputs: inputsOf(inventory), parameters: { action: 'acquire', bed, need: { devices: [{ type: 'client', count: 1 }] } } });
}

/** A registration: the bed of the inventory is entered under the member's name. */
export function register(client: McpClient, inventory: Inventory, bed: string) {
  return client.call('start_run', { pack: 'test-bed', inputs: inputsOf(inventory), parameters: { action: 'register', bed } });
}
