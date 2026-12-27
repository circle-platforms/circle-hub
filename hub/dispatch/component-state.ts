// What the target of an installing executor says of its own runner (component-state@1), and what of it differs from the kits an
// administrator put in use. A pure comparison: who may ask, and how the target is read, stands in DispatchService.bookingComponent.
import { z } from 'zod';
import type { DispatchMissingFact } from './reasons.ts';

/** A kit that an administrator put in use: a named document of the Hub. */
export interface KitInUse {
  document: string;
  kind: 'component' | 'libraries';
  /** The family of the runner, or the name of the set of libraries. */
  name: string;
  release: string;
  /** SHA-256 of the signed list of the kit. */
  kit_sha256: string;
  /** The version of each workflow that the kit asks for. */
  needs: Record<string, string>;
  /** When it was put in use. */
  since: string;
}

const digest = z.string().regex(/^[0-9a-f]{64}$/).nullable();
/** Members that this Hub does not read are left out, so that a target can say more than it asks. */
export const ComponentState = z.object({
  schema: z.literal('component-state@1'),
  family: z.string().min(1),
  release: z.string().nullable(),
  kit_sha256: digest,
  mode: z.string(),
  contract_sha256: digest,
  libraries: z.array(z.object({ name: z.string(), release: z.string().nullable(), kit_sha256: digest, state: z.string() })),
  install: z.object({ kinds: z.array(z.string()) }),
});
export type ComponentState = z.infer<typeof ComponentState>;

/** How the last installation of the runner on a target ended, by the word of the target. */
export interface LastInstall { state: string; at: string; run_started_at: string }

/** After these the same kit would end the same way, and the switch interrupts the target each time. Every other end left the target as it was. */
const HELD = new Set(['rolled_back', 'broken']);

export interface Difference {
  /** rule: the runner is the one in use, and only the rule that the Hub has registered is not the one it reads. */
  kind: 'component' | 'rule' | 'libraries';
  name: string;
  /** The release on the target; null where it says none. */
  was: string | null;
  /** The release in use at the Hub. */
  wanted: string;
  needs: Record<string, string>;
  /** Not installed again by itself: this kit ended so on this target, and nobody put it in use anew since. */
  held?: { state: string; at: string };
}

/** The runner or its rule first, then each set of libraries. A kind that the target cannot install, and a family without a kit in use, differs in nothing. */
export function differences(state: ComponentState, kits: readonly KitInUse[], registered: string | null, last: LastInstall | null): Difference[] {
  const rows: Difference[] = [];
  const kit = state.install.kinds.includes('component') ? kits.find((one) => one.kind === 'component' && one.name === state.family) : undefined;
  if (kit) {
    const row = { name: kit.name, was: state.release, wanted: kit.release, needs: kit.needs };
    // A run that began after the kit was put in use asked for this kit, whatever was in use before it.
    const held = last !== null && HELD.has(last.state) && Date.parse(last.run_started_at) >= Date.parse(kit.since) ? { held: { state: last.state, at: last.at } } : {};
    if (state.kit_sha256 !== kit.kit_sha256 || state.mode !== 'cell') rows.push({ kind: 'component', ...row, ...held });
    else if (state.contract_sha256 !== null && state.contract_sha256 !== registered) rows.push({ kind: 'rule', ...row });
  }
  if (state.install.kinds.includes('libraries')) for (const one of kits.filter((row) => row.kind === 'libraries')) {
    const there = state.libraries.find((row) => row.name === one.name);
    if (there?.kit_sha256 !== one.kit_sha256 || there.state !== 'complete') rows.push({ kind: 'libraries', name: one.name, was: there?.release ?? null, wanted: one.release, needs: one.needs });
  }
  return rows;
}

/** The execution that is at work on the environment. */
export interface ComponentBusy {
  /** The run of the caller's own; null for somebody else's. */
  run: string | null;
  own: boolean;
  /** It is an installation itself. */
  update: boolean;
  /** Its outcome is not known, and it waits for an administrator. */
  lost: boolean;
}

export interface BookingComponent {
  environment: string;
  /** The inventory the booking froze, and the revision of each document that the installing executor names, by slot. */
  manifest: string;
  documents: Record<string, string>;
  /** The slot in which a run takes the request that is sent to the target. */
  request: string;
  /** Null while it could not be read: `unread` says why, or an installation is at work. */
  state: ComponentState | null;
  /** The digest that the registered rule states, to compare with the one the target reads. */
  registered: string | null;
  last: LastInstall | null;
  /** Why no runner can be installed here. Libraries need no rule. */
  refused?: DispatchMissingFact;
  busy?: ComponentBusy;
  unread?: string;
}

/** One difference as a client is told it. `start` is what start_run takes beside pack, predecessor and client_key; without it nothing may be started. */
export interface ComponentRow extends Difference {
  start?: { inputs: Record<string, { external: string }>; parameters: Record<string, string> };
  refused?: DispatchMissingFact;
}
/** Answer of GET /run-export/<booking>/components. */
export interface EnvironmentComponents {
  schema: 'environment-components@1';
  booking: string;
  environment: string;
  differs: ComponentRow[] | null;
  busy?: ComponentBusy;
  unread?: string;
}

/** The Hub alone answers a `kit:` input, with the kit in use: neither a kit nor a version of it can be named by a client. */
export function componentRows(booking: string, seen: BookingComponent, kits: readonly KitInUse[]): EnvironmentComponents {
  const row = (one: Difference): ComponentRow => {
    if (one.held) return one;
    if (one.kind !== 'libraries' && seen.refused) return { ...one, refused: seen.refused };
    const request = `kit:${one.kind === 'libraries' ? 'libraries' : 'component'}:${one.name}`;
    const documents = Object.fromEntries(Object.entries(seen.documents).map(([slot, external]) => [slot, { external }]));
    return { ...one, start: { inputs: { inventory: { external: seen.manifest }, ...documents, [seen.request]: { external: request } }, parameters: { bed: seen.environment } } };
  };
  return {
    schema: 'environment-components@1', booking, environment: seen.environment,
    differs: seen.state === null ? null : differences(seen.state, kits, seen.registered, seen.last).map(row),
    ...(seen.busy ? { busy: seen.busy } : {}), ...(seen.unread === undefined ? {} : { unread: seen.unread }),
  };
}
