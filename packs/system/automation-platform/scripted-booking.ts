// Scripted stand-ins for what a hosted component is handed to book with, for the tests of the component and its Hub backing: the run port
// answers the way the booking workflow's runs do for these three actions (it takes, lets go and force-releases lease rows under a run
// number it makes up) and the environments port keeps the manifests it is asked to publish. The real engine and the real documents are
// the acceptance tests'; here the leases are the real ones and nothing else is.
import type { LeaseService } from '../../../hub/leases/api.ts';
import type { HostedEnvironments, HostedRuns, KnownEnvironment } from '../../../hub/ports.ts';
import { newId } from '../../../hub/records/api.ts';

type Leases = Pick<LeaseService, 'acquire' | 'release' | 'forceRelease' | 'view'>;
interface Manifest { beds: Array<{ name: string; devices: Array<{ name: string }> }> }

/** A verification program the scripted Hub knows: its address, its documents by slot, and the environment it was bound to, if one. */
export interface ScriptedProgram {
  id: string;
  endpoint: string;
  documents: Record<string, Uint8Array>;
}

export interface ScriptedBooking {
  runs: HostedRuns;
  environments: HostedEnvironments;
  /** The documents published, by name. */
  manifests: Map<string, Manifest>;
  /** Every run started, in order. */
  started: Array<{ user: string; parameters: Record<string, unknown>; predecessor?: string }>;
  /** The programs an administrator registered, as the scripted Hub knows them: a test adds one to make an environment bindable. */
  programs: ScriptedProgram[];
  /** The environments the scripted Hub knows through executors: a test adds one to make an environment bound or declared. */
  known: KnownEnvironment[];
  /** Every environment bound, in order, with the documents it was handed. */
  bound: Array<{ environment: string; program: string; devices: readonly string[]; resources: readonly string[]; documents: Readonly<Record<string, Uint8Array>> }>;
}

export function scriptedBooking(leases: Leases): ScriptedBooking {
  const manifests = new Map<string, Manifest>();
  const known = new Map<string, string>();
  const started: ScriptedBooking['started'] = [];
  const refused = (code: string, message: string) => ({ call_result: 'error', errors: [{ code, message }] }) as never;
  const programs: ScriptedProgram[] = [];
  const knownEnvironments: KnownEnvironment[] = [];
  const bound: ScriptedBooking['bound'] = [];
  const environments: HostedEnvironments = {
    async publishInventory({ environment, manifest }) {
      const document = `member-bed-${environment}`;
      manifests.set(document, manifest as Manifest);
      return { ok: true, document, sha256: 'a'.repeat(64) };
    },
    async program({ endpoint }) {
      const found = programs.find((program) => program.endpoint === endpoint);
      // As the real port answers: where no program is registered the answer says so (unregistered), the one case in which the component
      // offers an installation.
      return found === undefined
        ? { ok: false, unregistered: true, said: `No test execution on this environment yet. No verification program is registered at ${endpoint}. An administrator registers it.` }
        : { ok: true, program: { id: found.id, documents: found.documents } };
    },
    async known() {
      return knownEnvironments;
    },
    async bind({ environment, program, devices, resources, documents }) {
      bound.push({ environment, program, devices, resources, documents });
      return { ok: true, executor: `exe_scripted_${bound.length}`, check: null };
    },
  };
  const runs: HostedRuns = {
    async startRun(user, input) {
      const parameters = (input.parameters ?? {}) as Record<string, unknown>;
      started.push({ user: user.id, parameters, ...(input.predecessor === undefined ? {} : { predecessor: input.predecessor }) });
      const bed = String(parameters.bed ?? '');
      const document = String((input.inputs as Record<string, { external?: string }> | undefined)?.inventory?.external ?? '').replace(/^doc:doc:/, '');
      const devices = manifests.get(document)?.beds.find((one) => one.name === bed)?.devices ?? [];
      if (parameters.action === 'acquire') {
        const run = newId('run');
        const out = await leases.acquire({ keys: devices.map((device) => `bed/${bed}/${device.name}`), prefix: 'bed/', holder: { user: user.id, run } });
        if (!out.ok) return refused('LEASE_UNAVAILABLE', out.english.message);
        known.set(run, user.id);
        return { call_result: 'ok', errors: [], run: { run } } as never;
      }
      if (parameters.action === 'release') {
        const booking = String(parameters.booking);
        const keys = (await leases.view('bed/', true)).entries.filter((row) => row.run === booking).map((row) => row.key);
        const out = await leases.release({ keys, holder: { user: user.id, run: booking } });
        return out.ok ? ({ call_result: 'ok', errors: [], run: { run: newId('run') } } as never) : refused('SOURCE_NOT_PERMITTED', out.english.message);
      }
      const keys = (await leases.view('bed/', true)).entries.filter((row) => row.key.startsWith(`bed/${bed}/`)).map((row) => row.key);
      const out = await leases.forceRelease({ keys, by: user.id, reason: String(parameters.reason ?? '') });
      return out.ok || out.code === 'LEASE_NO_ROW' ? ({ call_result: 'ok', errors: [], run: { run: newId('run') } } as never) : refused('SOURCE_NOT_PERMITTED', out.english.message);
    },
    async getRun(user, run) {
      return known.get(run) === user.id ? ({ run: { pack: 'test-bed@1.0.0', run, runner: user.id } } as never) : null;
    },
  };
  return { runs, environments, manifests, started, programs, bound, known: knownEnvironments };
}
