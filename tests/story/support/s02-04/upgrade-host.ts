// An upgrade without a machine: the deploy flow of hub/platform (runDeploy, what `circle-hub deploy` and a second run of the
// installer end in) driven against an in-memory host that stands for the service, the database and the releases. It also stands
// for the people compiling: a compile is a lease or a dispatch job the Hub knows about while it runs, and the host says whether
// the service was stopped while one was running. Everything is synthetic.
import { runDeploy, type DeployHost, type DeployReport, type OperationProgress, type ReleaseRef } from '../../../../hub/platform/api.ts';

type DeploymentEntry = Parameters<DeployHost['recordDeployment']>[0];

export const OLD_RELEASE: ReleaseRef = { id: 'aaaaaaaaaaaa', dir: '/synthetic/releases/aaaaaaaaaaaa' };
export const NEW_RELEASE: ReleaseRef = { id: 'bbbbbbbbbbbb', dir: '/synthetic/releases/bbbbbbbbbbbb' };

/** A compile that is running: whose it is and which run. The field names are those the deploy flow's host reports them with. */
export interface CompileInProgress {
  kind: 'lease' | 'dispatch';
  run: string | null;
  job?: string;
  user: string;
  userName: string;
  since?: string;
}

export const COMPILE_OF_MEMBER_A: CompileInProgress = { kind: 'lease', run: 'run_synthetic00000000000001', user: 'usr_synthetic0000000000001', userName: 'synthetic-member-a' };
export const COMPILE_OF_MEMBER_B: CompileInProgress = { kind: 'dispatch', run: 'run_synthetic00000000000002', job: 'job_synthetic00000000000002', user: 'usr_synthetic0000000000002', userName: 'synthetic-member-b' };

export interface UpgradeHostOptions {
  /** The compiles running when the upgrade starts. */
  compiles?: CompileInProgress[];
  /** They end once the upgrade has asked which compiles are running this many times; null (default) they never end. */
  endsAfterAsks?: number | null;
  /** The operator presses Ctrl-C once the upgrade has asked this many times. */
  interruptAfterAsks?: number;
  /** The new release does not come up healthy. */
  newReleaseUnhealthy?: boolean;
}

/** In-memory deployment: `data` is a string that the migration changes and a restore puts back. */
export class UpgradeHost implements DeployHost {
  readonly calls: string[] = [];
  readonly events: Record<string, unknown>[] = [];
  /** What the deploy flow said to the person running it (the real host prints these lines). */
  readonly notes: string[] = [];
  readonly backups = new Map<string, string>();
  current: ReleaseRef | undefined = OLD_RELEASE;
  loaded = true;
  data = 'data@v1';
  /** The service was stopped while a compile was still running: the thing an upgrade must never do. */
  stoppedWhileCompiling = false;
  /** Everything the person running the upgrade had been told when the service was stopped (undefined: it never was). */
  toldBeforeStop: string | undefined;
  progress: OperationProgress | undefined;
  signal: string | undefined;
  readonly #options: UpgradeHostOptions;
  readonly #releases = new Map<string, ReleaseRef>([[OLD_RELEASE.id, OLD_RELEASE], [NEW_RELEASE.id, NEW_RELEASE]]);
  #asked = 0;
  #backupCount = 0;
  #history: DeploymentEntry[] = [];

  constructor(options: UpgradeHostOptions = {}) {
    this.#options = options;
  }

  /** The compiles that are running right now (looking does not count as asking). */
  compilesRunning(): CompileInProgress[] {
    const ends = this.#options.endsAfterAsks ?? null;
    if (ends !== null && this.#asked > ends) return [];
    return this.#options.compiles ?? [];
  }

  /** Everything said so far, as one text. */
  told(): string {
    return [...this.notes, ...this.events.map((event) => JSON.stringify(event))].join('\n');
  }

  // The deploy flow asks which compiles are running before it stops the service; the name is the one the deploy flow's host uses.
  async activeCompiles(): Promise<CompileInProgress[]> {
    this.calls.push('activeCompiles');
    this.#asked += 1;
    const after = this.#options.interruptAfterAsks;
    if (after !== undefined && this.#asked >= after) this.signal = 'SIGINT';
    return this.compilesRunning();
  }

  note(message: string): void {
    this.notes.push(message);
  }

  async log(event: Record<string, unknown>): Promise<void> {
    this.events.push(event);
  }
  async currentRelease(): Promise<ReleaseRef | undefined> {
    return this.current;
  }
  async findRelease(id: string): Promise<ReleaseRef | undefined> {
    return this.#releases.get(id);
  }
  async serviceLoaded(): Promise<boolean> {
    return this.loaded;
  }
  async stopService(): Promise<void> {
    this.calls.push('stopService');
    if (this.compilesRunning().length > 0) this.stoppedWhileCompiling = true;
    this.toldBeforeStop ??= this.told();
    this.loaded = false;
  }
  async unloadService(): Promise<void> {
    this.calls.push('unloadService');
    this.loaded = false;
  }
  async startService(release: ReleaseRef): Promise<void> {
    this.calls.push(`startService:${release.id}`);
    this.loaded = true;
  }
  async portBusy(): Promise<boolean> {
    this.calls.push('portBusy');
    return false;
  }
  async startDatabase(release: ReleaseRef | undefined): Promise<void> {
    this.calls.push(`startDatabase:${release?.id ?? 'own'}`);
  }
  async stopDatabase(release: ReleaseRef | undefined): Promise<void> {
    this.calls.push(`stopDatabase:${release?.id ?? 'own'}`);
  }
  async backup(label: string, release: ReleaseRef | undefined): Promise<string> {
    this.calls.push(`backup:${label}:${release?.id ?? 'own'}`);
    const name = `${++this.#backupCount}-${label}`;
    this.backups.set(name, this.data);
    return name;
  }
  async verifyBackup(name: string): Promise<void> {
    this.calls.push('verifyBackup');
    if (!this.backups.has(name)) throw new Error('the backup is not there');
  }
  async prepareRelease(): Promise<ReleaseRef> {
    this.calls.push('prepareRelease');
    return NEW_RELEASE;
  }
  async checkRelease(release: ReleaseRef): Promise<void> {
    this.calls.push(`checkRelease:${release.id}`);
  }
  async switchCurrent(release: ReleaseRef | undefined): Promise<void> {
    this.calls.push(`switchCurrent:${release?.id ?? 'none'}`);
    this.current = release;
  }
  async migrate(release: ReleaseRef): Promise<void> {
    this.calls.push(`migrate:${release.id}`);
    this.data = `data@${release.id}`;
  }
  async waitHealthy(release: ReleaseRef): Promise<void> {
    this.calls.push(`waitHealthy:${release.id}`);
    if (this.#options.newReleaseUnhealthy === true && release.id === NEW_RELEASE.id) throw new Error('the new release does not answer its health check');
  }
  async setAside(reason: string): Promise<string | undefined> {
    this.calls.push(`setAside:${reason}`);
    return `/synthetic/set-aside/${reason}`;
  }
  async restore(name: string, release: ReleaseRef | undefined): Promise<void> {
    this.calls.push(`restore:${name}:${release?.id ?? 'own'}`);
    const saved = this.backups.get(name);
    if (saved === undefined) throw new Error('no such backup');
    this.data = saved;
  }
  async recordDeployment(entry: DeploymentEntry): Promise<void> {
    this.calls.push('record');
    this.#history.push(entry);
  }
  async lastDeployment(): Promise<DeploymentEntry | undefined> {
    return this.#history.at(-1);
  }
  async loadProgress(): Promise<OperationProgress | undefined> {
    return this.progress === undefined ? undefined : structuredClone(this.progress);
  }
  async saveProgress(progress: OperationProgress): Promise<void> {
    this.progress = structuredClone(progress);
  }
  async clearProgress(): Promise<void> {
    this.progress = undefined;
  }
  interrupted(): string | undefined {
    return this.signal;
  }
}

/** Runs one upgrade. The options are the deploy flow's own bounds on waiting for compiles (short here); they are ignored where a deploy flow has none. */
const deployWithBounds = runDeploy as unknown as (host: DeployHost, now: () => Date, options: { compileGraceMs: number; compilePollMs: number }) => Promise<DeployReport>;

export async function upgrade(host: UpgradeHost): Promise<{ report: DeployReport | undefined; error: unknown }> {
  try {
    return { report: await deployWithBounds(host, () => new Date('2026-11-27T08:00:00Z'), { compileGraceMs: 300, compilePollMs: 5 }), error: undefined };
  } catch (error) {
    return { report: undefined, error };
  }
}

/** The text a person running the upgrade is shown when it fails: the message and the hint of the error. */
export function errorText(error: unknown): string {
  if (error === undefined) return '';
  const fields = error as { message?: unknown; hint?: unknown };
  return [fields.message, fields.hint].filter((part) => typeof part === 'string').join('\n');
}

/** True when each of the calls (prefixes) is made, in this order. */
export function inOrder(calls: readonly string[], prefixes: readonly string[]): boolean {
  let from = 0;
  for (const prefix of prefixes) {
    const at = calls.findIndex((call, index) => index >= from && call.startsWith(prefix));
    if (at < 0) return false;
    from = at + 1;
  }
  return true;
}
