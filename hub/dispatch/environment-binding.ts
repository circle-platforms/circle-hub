// Binding a member's environment to a verification program an administrator registered (D06 R[8]). A program is an executor definition an
// administrator registered that is disabled and carries no devices: it says where the verification runs, with which credential, and
// which documents it reads. The member never names an address for a credential to be sent to: the environment names the program it
// means, and the Hub binds it only to a program that is registered. Binding derives, from the program, the executor of that one
// environment: the program's own definition with the environment's devices, its inventory, its own copies of the program's documents,
// and a note of which program it was made from. One program serves one environment, so a program already made into an enabled
// executor for another environment is not bound again.
import type { ExecutorSource } from './source.ts';

/** The key of precheck_context under which the executor of an environment names the program it was made from. */
export const BOUND_PROGRAM = 'bound_program';

/** A registered verification program: an executor that is disabled and has no resources. Any other executor is not one. */
export function isProgram(source: ExecutorSource): boolean {
  return source.enabled === false && source.resources.length === 0;
}

/** The program an executor was made from, or null when it was not made from one. */
export function programOf(source: Pick<ExecutorSource, 'precheck_context'>): string | null {
  const named = source.precheck_context[BOUND_PROGRAM];
  return typeof named === 'string' ? named : null;
}

/** Whether two addresses are the same endpoint: the same origin and path, a trailing slash aside. */
export function sameAddress(a: string, b: string): boolean {
  try {
    const left = new URL(a);
    const right = new URL(b);
    const path = (url: URL): string => url.pathname.replace(/\/+$/, '');
    return left.origin === right.origin && path(left) === path(right) && left.search === right.search;
  } catch {
    return false;
  }
}

export interface EnvironmentShape {
  /** The environment's name: the executor's target. */
  name: string;
  /** Its devices in the order of its inventory document: a seat is read from the device at its place there. */
  devices: readonly string[];
  /** The lease keys of its devices. */
  resources: readonly string[];
  /** The digest of its inventory document. */
  manifestSha256: string;
  /** The environment's own copy of each document the program names, by slot: the name of the copy. */
  documents: Readonly<Record<string, string>>;
}

export type Derived = { ok: true; source: Record<string, unknown> } | { ok: false; missing: string[] };

/** Where a seat's device is in the inventory document: ".../devices/<place>"; an environment is the only bed of its own document. */
const SEAT_POINTER = /^(.*?)\/devices\/\d+$/;
const seatPointer = (pointer: string, place: number): string => {
  const found = SEAT_POINTER.exec(pointer);
  return found === null ? pointer : `${found[1]!.replace(/\/beds\/\d+$/, '/beds/0')}/devices/${place}`;
};

/**
 * The source of the executor that verifies on one environment. Everything the program declares stays as it is; what changes is what
 * belongs to the environment. A seat the program probes that the environment does not have is not made up: the names of those
 * devices are the answer, and nothing is derived.
 */
export function deriveExecutor(program: ExecutorSource, programId: string, shape: EnvironmentShape): Derived {
  const probes = program.probes as ({ seats?: Array<{ seat: string; manifest?: { device?: string } }> } & Record<string, unknown>) | undefined;
  const missing = (probes?.seats ?? []).map((seat) => seat.seat).filter((name) => !shape.devices.includes(name));
  if (missing.length > 0) return { ok: false, missing };
  const seats = probes?.seats?.map((seat) => (seat.manifest?.device === undefined
    ? seat
    : { ...seat, manifest: { ...seat.manifest, device: seatPointer(seat.manifest.device, shape.devices.indexOf(seat.seat)) } }));
  const { id: _program, ...rest } = program as ExecutorSource & { id?: string };
  return {
    ok: true,
    source: {
      ...rest,
      enabled: true,
      target: shape.name,
      manifest_sha256: shape.manifestSha256,
      resources: [...shape.resources],
      input_documents: { ...(program.input_documents ?? {}), ...shape.documents },
      precheck_context: { ...program.precheck_context, [BOUND_PROGRAM]: programId },
      ...(probes === undefined ? {} : { probes: seats === undefined ? probes : { ...probes, seats } }),
    },
  };
}
