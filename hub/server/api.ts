import type { RebuildNeeded } from './rebuild-state.ts';
import type { VaultReadinessIssue } from '../records/api.ts';
// Public surface of the server package (D05 D06 B08 R01 R02): the MCP server, the console, the HTTP surface and the CLI.
// The assembly step (next phase) imports only this file: it builds ServerDeps from the real packages and registers the
// CLI commands that need them.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Disposition, EffectOutcome } from '../../contracts/generated/vocabulary.ts';
import type { EnvironmentCalls, EnvironmentFacts, EnvironmentReadiness } from '../dispatch/api.ts';
import type { HubConfig } from '../config/index.ts';
import type { SystemTrialInput, SystemTrialReport, SystemTrialForget, SystemVerifyInput, SystemVerifyResult } from '../connectors/api.ts';
import type { PacksPort, KnowledgePort, PackCatalogPort, ResourceCatalogPort, ExternalReaderPort, RunsService, WorkflowStore, HostedComponent, HostedComponentAttempt } from '../ports.ts';
import type { Principal, RecordsKit, MemberCapabilities } from '../records/api.ts';
import type { ParserRegistry } from '../refs/api.ts';
import type { RunsEngine } from '../runs/api.ts';
import type { PackSummary, RunRecord } from '../../contracts/src/run.ts';
import type { BookingDocumentLookup, DocumentIdentityReading, EnvironmentComponents } from '../dispatch/api.ts';

export { createApp } from './app.ts';
export { main, registerCommand, registeredCommands, RESERVED_COMMANDS } from './cli.ts';
export { serve } from './main.ts';
export { AssemblyMissingError, isAssemblyMissing } from './errors.ts';
export { readReleaseId } from './release.ts';
export type { ServerCallContext } from './tools.ts';
export type { TextContext } from './text.ts';

/** Everything the server needs; the assembly builds it from the real packages, tests from fakes (hub/server/testing.ts). */
export interface ServerDeps {
  rebuildNeeded?: RebuildNeeded | null;
  startupSecretIssues?(): readonly VaultReadinessIssue[];
  config: HubConfig;
  close?(): Promise<void>;
  documents?: { list(): Promise<Array<{ name: string; sha256: string; size: number }>> };
  /** What the jump hosts of members' environments may fetch of an installable verification program (D06 R[9]); absent where nothing is hosted. */
  programDownloads?: import('./assemble/program-kits.ts').ProgramDownloads;
  records: RecordsKit;
  memberCapabilities(by: Principal, userId?: string, packSummaries?: readonly PackSummary[]): Promise<MemberCapabilities>;
  runs: RunsService;
  maintenance?: Pick<RunsEngine, 'startMaintenance' | 'stopMaintenance'>;
  /**
   * The run engine's extras the text of the answers uses (filled by the assembly): start_run through startRunDetailed (the
   * run record, the whole production result, the evidence gaps) and the stored result of a submission by its digest.
   * Without it start_run uses `runs.startRun` and the texts name the console instead of record references.
   */
  runsDetail?: Pick<RunsEngine, 'startRunDetailed' | 'getResult'>;
  registry?: import('../runs/api.ts').PackRegistry;
  knowledge: KnowledgePort;
  workflows: WorkflowStore;
  packs: PackCatalogPort;
  resources: ResourceCatalogPort;
  external?: Pick<ExternalReaderPort, 'acceptedTypes'> & Partial<Pick<ExternalReaderPort, 'accepts' | 'read'>>;
  /** Core parsers: the upload structure summary and get_nodes reference reads. */
  parsers: ParserRegistry;
  /** Clock for call-log times and console sessions; default the system clock. */
  now?: () => Date;
  /**
   * Product packs, for the console's knowledge page: every name of a line and the lines a user may read (R01 R[2]).
   * Optional: without it an admin sees the product pack ids of the catalog and a user sees no line.
   */
  products?: Pick<PacksPort, 'products' | 'readableProducts'>;
  /** Registered executors and the jobs of a run, read-only, for the console's administrators; absent where dispatch is not wired. */
  dispatch?: DispatchView;
  /** The read-only trial of a business system before it is connected (connectors' admin.trial); absent where not wired. */
  systems?: SystemsView;
  leases?: {
    view(prefix: string, withHolder?: true): Promise<{
      entries: Array<{ key: string; since: string; until: string | null; run: string; user?: string }>;
    }>;
  };
  /**
   * The components this Hub hosts in its own process (D06 R[8]), each at /components/<id>/mcp; the assembly hands them over and
   * closes them, the server only hosts them and lists them in the discovery document. Absent: none.
   */
  components?: readonly HostedComponent[];
  /**
   * What the assembly tried to bring up and how it went, one entry for each component of its list, the ones that did not start
   * included: what the console's page of components lists. Absent where the assembly hands none over; the page then lists `components`.
   */
  componentAttempts?: readonly HostedComponentAttempt[];
}

/** Business systems as the console's administrators try and verify them; the connectors recheck the administrator themselves. */
export interface SystemsView {
  trial(by: Principal, input: SystemTrialInput): Promise<SystemTrialReport>;
  forgetTrialLogin(by: Principal, input: SystemTrialInput): Promise<SystemTrialForget>;
  verify(by: Principal, input: SystemVerifyInput): Promise<SystemVerifyResult>;
}

/** One registered executor as the console lists it (the runtime environment of the design canvas). */
export interface ExecutorView {
  id: string;
  target: string;
  /** Origin of the gateway the executor calls. */
  endpoint: string;
  enabled: boolean;
  resources: string[];
  /**
   * The named documents the registration declares for the workflow's input slots (slot to document name) and the
   * verification function it names (`/proof/warrant_id`), as registered; absent where a view does not carry them, which the
   * console shows as unknown.
   */
  documents?: Readonly<Record<string, string>>;
  warrant?: string | null;
  /**
   * Occupancy, freezing, the bed hold, the latest dispatch and the reported version, as the dispatch journal establishes
   * them; absent when this process cannot read them (no dispatch service, or the read failed), which the console shows as
   * unknown.
   */
  state?: EnvironmentFacts;
  /** Observed calls in the last day, null/absent when unreadable. No calls are made to measure this. */
  calls_24h?: EnvironmentCalls | null;
}

/** One dispatch job of a run: its outcome and whether its target is frozen until a disposition (V05 R[3] ①). */
export interface JobView {
  job: string;
  /** The executor (runtime environment) the job was reserved on, when its reservation names one. */
  executor?: string;
  outcome: EffectOutcome;
  frozen: boolean;
  phase: string;
  disposition?: Disposition;
  missing_fact?: string;
  next_action?: string;
}

export interface DispatchView {
  bookingDocuments?(by: Principal, booking: RunRecord, workflow: string, adminNote: (note: string) => void): Promise<BookingDocumentLookup>;
  bookingIdentity?(by: Principal, booking: string, workflow: string): Promise<DocumentIdentityReading | null>;
  /** What the environment of a booking runs beside what the administrators put in use; null where nothing there can be updated. */
  bookingComponents?(by: Principal, booking: string): Promise<EnvironmentComponents | null>;
  executors(by: Principal): Promise<ExecutorView[]>;
  jobs(by: Principal, run: string): Promise<JobView[]>;
  readiness?(by: Principal, target: string): Promise<EnvironmentReadiness>;
}

export interface AppOptions {
  reset?: { bridge(): Promise<import('./rebuild-http.ts').RebuildResetBridge>; render?: import('./rebuild-http.ts').RebuildPageRenderer };
  /** Runs the console's management actions as `circle-hub` commands (serve gives one); without it they are unavailable. */
  bridge?: import('./command-bridge.ts').CommandBridge;
  /** The server certificate and key of the built-in HTTPS (PEM); required when the configuration has `https`. */
  tls?: { cert: string; key: string };
  /** Directory whose release.json names the running release; default the code root of this server. */
  codeRoot?: string;
  /** Operational problems (a call-log write that failed); default stderr. Never receives arguments or secrets. */
  log?: (line: string) => void;
  /** What the console's 运行状况 page reads (serve gives one); without it that page says 未知. */
  observation?: import('./console/health.ts').HealthPageSources;
  /** Longest wait in close() for requests in flight, default 10 s. */
  closeTimeoutMs?: number;
  /**
   * After closeTimeoutMs the connections are closed; close() then waits up to this long more for the handlers still
   * running, so their call-log lines are written before the records close. Default 15 s (both fit launchd's ExitTimeOut).
   */
  closeGraceMs?: number;
  /** Request body bytes held at once over all /mcp requests; over it a request gets 503. Default four times the request cap. */
  maxInflightBodyBytes?: number;
  /** Intervals and limits of the console's live updates (console/live.ts DEFAULT_LIVE_OPTIONS). */
  live?: Partial<import('./console/live.ts').LiveOptions>;
  /** Long tool calls: response head after `headersAfterMs`, then a space every `keepaliveMs`; default 20 s and 30 s. */
  keepalive?: { headersAfterMs: number; keepaliveMs: number };
  /** Schedules the per-request receive timeout (used by tests to inject deterministic timing). */
  scheduleReceiveTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  /** Interval in milliseconds between periodic expired bot-file retention sweeps. */
  botRetentionSweepIntervalMs?: number;
  /** Where requests and MCP sessions are reported (hub/health; serve gives one); without it nothing is. */
  health?: import('../health/api.ts').RequestObservers;
}

export interface ListenInfo {
  host: string;
  port: number;
  /** The built-in HTTPS listener, when the configuration has one. */
  https?: { host: string; port: number; url: string };
  /** http://127.0.0.1:<port> */
  url: string;
}

export interface HubApp {
  /** The request listener (Host and Origin checks included). */
  handler: (request: IncomingMessage, response: ServerResponse) => void;
  /** Listens on the configured loopback address and port (0: a free port). */
  listen(): Promise<ListenInfo>;
  /**
   * Stops accepting, lets requests in flight finish (bounded), then closes every connection and waits (bounded again) for
   * the handlers that are still running. Idempotent.
   */
  close(): Promise<void>;
  /** The release this process serves (release.json in the code root), null without one. */
  readonly release: string | null;
  /** Live console streams open now. */
  consoleStreams(): number;
}

/** Builds the server's dependencies from the opened configuration and records, for `serve` (the vault key required). */
export type AssembleFunction = (config: HubConfig, records: RecordsKit) => Promise<ServerDeps> | ServerDeps;

/** Where a command-time assembly writes its operator's log lines: the invoking CLI's standard error. */
export interface CommandIo {
  stderr(line: string): void;
}

/**
 * Builds the server's dependencies for one CLI command (`run show` through CliContext.deps()): no vault master key, no
 * sandbox probe, no start-up notices; its log lines go to the CLI's standard error.
 */
export type CommandAssembleFunction = (config: HubConfig, records: RecordsKit, io: CommandIo) => Promise<ServerDeps> | ServerDeps;

export interface CliIo {
  stdout(line: string): void;
  stderr(line: string): void;
  env: NodeJS.ProcessEnv;
  cwd: string;
}

/** What a registered CLI command gets: the IO, the configuration and lazily opened records (runtime role, no migration). */
export interface CliContext {
  io: CliIo;
  config(): HubConfig;
  records(): Promise<RecordsKit>;
  /**
   * The full dependencies, built by the assembly module's `assembleCommand` (never `serve`'s `assemble`); throws
   * AssemblyMissingError when the module has none.
   */
  deps(): Promise<ServerDeps>;
  /** The admin a command acts as: `--as <name or id>`, or the only enabled admin. */
  actingAdmin(as?: string): Promise<Principal>;
}

export interface CliCommand {
  /** The first argument, for example `pack`. */
  name: string;
  /** One line of Chinese usage for the help text. */
  summary: string;
  run(args: readonly string[], context: CliContext): Promise<number>;
}

export type RegisterCommand = (command: CliCommand) => void;

/** The shape of hub/server/assemble.ts. */
export interface AssemblyModule {
  /** `serve`'s assembly only. */
  assemble: AssembleFunction;
  /** The assembly of one CLI command (CliContext.deps()); without it such a command refuses with AssemblyMissingError. */
  assembleCommand?: CommandAssembleFunction;
  /** Registers the commands that need the other packages (pack, resource, secret, knowledge, init-admin, operator-token). */
  registerCommands?: (register: RegisterCommand) => void;
}

export type { RebuildNeeded } from './rebuild-state.ts';
export type { RebuildConsoleContext, RebuildPageRenderer, RebuildResetBridge } from './rebuild-http.ts';
export type { ResetConfigurationOptions, ResetConfigurationPorts, ProtectedConfigurationDomain } from './cli-apply.ts';
export { renderRebuildPage } from './console/reset.ts';
export async function createResetConfigurationPorts<State>(options: import('./cli-apply.ts').ResetConfigurationOptions<State>): Promise<import('./cli-apply.ts').ResetConfigurationPorts> {
  return (await import('./cli-apply.ts')).createResetConfigurationPorts(options);
}

export type { ResetRequest, ResetScope, ResetDataScope, ResetInspection, ResetPlan, ResetProblem, ResetPorts, ResetReport } from './reset/types.ts';
export type { ResetWorkerStatus } from './reset/worker.ts';
export async function inspectReset(...args: Parameters<typeof import('./reset/inspection.ts').inspectReset>) { return (await import('./reset/inspection.ts')).inspectReset(...args); }
export async function previewReset(...args: Parameters<typeof import('./reset/host.ts').previewReset>) { return (await import('./reset/host.ts')).previewReset(...args); }
export async function resetData(...args: Parameters<typeof import('./reset/host.ts').resetData>) { return (await import('./reset/host.ts')).resetData(...args); }
export async function launchReset(...args: Parameters<typeof import('./reset/worker.ts').launchReset>) { return (await import('./reset/worker.ts')).launchReset(...args); }
export async function acknowledgeReset(...args: Parameters<typeof import('./reset/worker.ts').acknowledgeReset>) { return (await import('./reset/worker.ts')).acknowledgeReset(...args); }
export async function readResetStatus(...args: Parameters<typeof import('./reset/worker.ts').readResetStatus>) { return (await import('./reset/worker.ts')).readResetStatus(...args); }

export { parseResetRequest } from './reset/types.ts';
