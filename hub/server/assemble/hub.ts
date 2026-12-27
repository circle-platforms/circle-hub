import { primeStartupSecrets } from './secret-readiness.ts';
import { acceptedDispatch, dispatchedRuns, readEnvironmentCalls, readRunJobs, resumeOpenJobs, runInFlight, runReservations } from '../../dispatch/api.ts';
import { productVariableNameAvailable } from '../variables.ts';
import { readReleaseId } from '../release.ts';
// assembleHub: the Hub built from the real packages over an opened configuration and records kit. Order: the vault master
// key (when required: a missing or wrong key stops here, before anything listens), the core parsers, the pack registry and
// its three ports, the connectors (resources, logins, read plugins) with the ExternalReaderPort and the resource catalog,
// the knowledge service (reading through the connectors alone), the named documents (C4), the run engine (reading the
// knowledge views and the named documents and, for every other id, the connectors), and the ServerDeps the server takes.
// The Hub calls no model (owner decision 2026-10-22): knowledge is assembled without a placer, and a judgment-service key
// left in the vault is never read.
// Nothing here reads the environment, a file outside the data directory, or a credential value.
import { join } from 'node:path';
import { DispatchService, ExecutorRegistry, MemberEnvironments, componentRows, freezeEffectRegistry, createEnvironmentReadiness } from '../../dispatch/api.ts';
import type { HubConfig } from '../../config/index.ts';
import {
  createConnectors,
  createExternalReader,
  createResourceCatalog,
  type Connectors,
  type FetchLike,
} from '../../connectors/api.ts';
import { createKnowledge, createKnowledgeReader, routeKnowledgeViews, type Knowledge } from '../../knowledge/api.ts';
import type { ExternalReaderPort, HostedComponent, HostedComponentAttempt, HostedComponentDeps, PackCatalogPort, PacksPort, ResourceCatalogPort, WorkflowStore } from '../../ports.ts';
import { canUseEnvironment, memberCapabilities, type Principal, type RecordsKit } from '../../records/api.ts';
import { LeaseService } from '../../leases/api.ts';
import { createPool, Database } from '../../records/api.ts';
import { createSkillParserRegistry, type ParserRegistry } from '../../refs/api.ts';
import { isolationFailureText, osIsolationAvailable, osIsolationFailure, type SandboxOptions } from '../../rules/api.ts';
import { AssemblyError } from './errors.ts';
import { hostReadRefusal, sameProgramDocument, closeComponents, startComponents, type InstalledComponent } from './components.ts';
import { createComponentRuns } from './component-runs.ts';
import { compareCopies, createHostedEnvironments } from './environments.ts';
import { PROGRAM_KITS_DIRECTORY, ProgramDownloads } from './program-kits.ts';
import { leaseRowsHeld } from './lease-rows.ts';
import { createClaimGuard } from './claim-guard.ts';
import { learnEnglish } from '../english/catalogue.ts';
import { createEnvironmentDocumentRule, type EnvironmentDocumentRule } from './environment-documents.ts';
import {
  runById,
  canViewRun,
  readPackDirectory,
  packSchema,
  createPackCatalog,
  createPackRegistry,
  sweepPackStages,
  createPacksPort,
  createRunsService,
  recheckEffectChecks,
  createWorkflowStore,
  type PackRegistry,
  type PackRegistryOptions,
  type RunsEngine,
  type RunsEngineDeps,
} from '../../runs/api.ts';
import type { AssembleFunction, CommandIo, ExecutorView, ServerDeps } from '../api.ts';
import { createDocs, routeDocs, type Docs } from '../docs.ts';
import { createKits, routeKits, type Kits } from '../kits.ts';
import { CallNotes, withCallNotes } from './notes.ts';
import { attachLeaseHandover } from '../member-deletion.ts';
import { terminalSafe } from './terminal.ts';
import { requireVaultKey } from './vault.ts';

export interface AssemblyOptions {
  /**
   * Pack functions run under macOS sandbox-exec, which denies the network (default true). Only synthetic test environments
   * where it is missing may pass false (hub/rules).
   */
  requireOsIsolation?: boolean;
  /** Read the vault master key before anything else and stop when it is missing (default true). */
  requireVaultKey?: boolean;
  /**
   * The assembly serves one CLI command, not `serve`: a missing key refuses the command ("没有执行") instead of saying the
   * Hub does not start (default false).
   */
  command?: boolean;
  /** Probe operating-system isolation at start-up and refuse to start when pack functions cannot run (default false; serve does it). */
  checkSandbox?: boolean;
  /** The probe `checkSandbox` asks; default the sandbox's own. A test gives one that fails. */
  isolation?: { available(): Promise<boolean>; failure(): string | undefined };
  /** Transport of the connectors; default the global fetch. Tests reach only loopback stubs. */
  fetch?: FetchLike;
  /** Clock of every package and of the server's call log and console sessions. */
  now?: () => Date;
  /** The operator's log (one line each); default stderr. */
  log?: (line: string) => void;
  /** Where published packs are extracted read-only; default <data dir>/packs (derived data, rebuilt from the objects). */
  extractDir?: string;
  /** Serve startup only: retire orphaned extraction stages before any parser refresh or request. */
  sweepStages?:boolean;
  /** How long the connectors reuse the resource list, in ms (default theirs, 5 s; tests 0). */
  resourceCacheMs?: number;
  /** The admin a standing knowledge sync acts as when a call names none (default none: every sync names its admin). */
  knowledgeAdmin?: Principal | null;
  /** Window of start_run's client keys (default the engine's, 24 hours). */
  clientKeyWindowMs?: number;
  /**
   * The code root whose release.json names the release this process serves (hub/server/release.ts, the id /healthz gives); default
   * the root this code runs from. The engine is told the id (D05 R[5]); a command assembly judges no hand-in and reads none.
   */
  codeRoot?: string;
  /** The lease service for workflows that declare leases (D04 R[0]). Default: one built over the same database as the
   * records kit (its clock follows this assembly's `now`); null for a read-only assembly that wants no pool of its own. */
  leases?: LeaseService | null;
  /**
   * The generic components the Hub hosts in its own process (D06 R[8]): by default the ones an installed Hub brings up
   * (assemble/components.ts); `false` or an empty list for none; a list of factories (each with or without the id and title the
   * assembly declares for it) for a test that hosts its own. A command assembly, and one without leases, hosts none.
   */
  components?: false | readonly InstalledComponent[];
  /** For the registry (PackRegistryOptions.publishCheck); only the test Hub gives one. */
  publishCheck?: PackRegistryOptions['publishCheck'];
}

/** Everything the assembly built: the server's dependencies and the services the administrator commands use. */
export interface AssembledHub {
  deps: ServerDeps;
  config: HubConfig;
  records: RecordsKit;
  parsers: ParserRegistry;
  registry: PackRegistry;
  executorRegistry: ExecutorRegistry;
  packs: PacksPort;
  workflows: WorkflowStore;
  catalog: PackCatalogPort;
  connectors: Connectors;
  /** The connectors' reader: the knowledge service's own external (the views are not a source of the tree). */
  external: ExternalReaderPort;
  /** The run engine's reader: `knowledge:` ids through the knowledge views, every other id through the connectors. */
  runsExternal: ExternalReaderPort;
  resources: ResourceCatalogPort;
  /** The named documents (C4): doc put/list/show and the `doc:doc:` reader for runs of packs that declare it. */
  docs: Docs;
  /** The kits in use, which are named documents, and the reader of the `kit:` ids for the runs that install them. */
  kits: Kits;
  knowledge: Knowledge;
  /** The run engine; the connectors' and the registry's failures while it serves a call reach that call's note. */
  runs: RunsEngine;
  /** The lease service the engine uses (built over the same database unless the caller brought one). */
  leases: LeaseService;
  dispatch: DispatchService | null;
  /** The components this assembly started and hosts (ServerDeps.components); the assembly closes them. */
  components: readonly HostedComponent[];
  /** What a hosted component is handed, for a command that starts one only to ask what it says of itself; null without leases or dispatch. */
  componentDeps: HostedComponentDeps | null;
  notes: CallNotes;
  /** What the operator should know about this assembly, in Chinese (no sandbox-exec, ...). */
  notices: string[];
}

const stderrLog = (line: string): void => {
  process.stderr.write(`${line}\n`);
};

/**
 * Why a Hub whose sandbox cannot run pack functions does not start, and what the operator does next (issue 291; owner,
 * 2026-11-11). It used to start with a notice in its log, answer its health check, and fail every call that ran a pack
 * function: knowledge sync, seeding and feeding all failed on a production Hub that looked healthy. The reason is the
 * probe's own; no tool output or local path enters the message.
 */
export function sandboxRefusal(reason: string | undefined, platform: NodeJS.Platform = process.platform): { message: string; hint: string } {
  const hint = platform === 'linux'
    ? '管理员检查 bubblewrap、已加载的 Hub AppArmor 策略和用户命名空间，并确认服务用安装包自带的 Node 运行；修复后再启动 Hub'
    : platform === 'darwin'
      ? '确认这台机器上有 sandbox-exec、Hub 没有运行在另一层沙箱里，并且服务用安装包自带的 Node 运行；修复后再启动 Hub'
      : 'Hub 只支持 macOS 和 Linux';
  return { message: `沙箱不能运行包内函数，Hub 不启动：${isolationFailureText(reason)}`, hint };
}

export async function assembleHub(config: HubConfig, records: RecordsKit, options: AssemblyOptions = {}): Promise<AssembledHub> {
  const notes = new CallNotes(options.log ?? stderrLog);
  const notices: string[] = [];
  // Read before anything is opened: a release.json that is no release record refuses the start, as it does in createApp.
  const release = options.command === true ? null : readReleaseId(options.codeRoot);
  // 1. The vault master key: read (never created) and checked against the vault before anything else.
  if (options.requireVaultKey !== false) await requireVaultKey(records, { command: options.command === true });
  if(options.sweepStages===true){const count=await sweepPackStages(options.extractDir??join(config.dataDir,'packs'));notes.log(`已清除发布暂存目录 ${count} 个`);}

  const now = options.now;
  const sandbox: SandboxOptions = { requireOsIsolation: options.requireOsIsolation ?? true };
  if (options.checkSandbox === true && sandbox.requireOsIsolation === true) {
    const isolation = options.isolation ?? { available: osIsolationAvailable, failure: osIsolationFailure };
    if (!(await isolation.available())) {
      const refusal = sandboxRefusal(isolation.failure());
      throw new AssemblyError(refusal.message, refusal.hint);
    }
  }

  // 2. Package lifecycle and the installed, sandboxed format capabilities.
  // The lease service is built further down; the registry asks it, at a publication, whether a compile's booking still stands.
  let leasesForRegistry: LeaseService | undefined;
  const registry = createPackRegistry({
    variableNameAvailable: (name,tx)=>productVariableNameAvailable(records,name,tx),
    heldLeases: async (rows) => (leasesForRegistry === undefined ? true : leaseRowsHeld(await leasesForRegistry.holders(rows.map((row) => row.key)), rows, now?.() ?? new Date())),
    records,
    extractDir: options.extractDir ?? join(config.dataDir, 'packs'),
    ...(now === undefined ? {} : { now }),
    sandbox,
    ...(options.publishCheck === undefined ? {} : { publishCheck: options.publishCheck }),
    onError: notes.registryError,
    onTamper: notes.tamper,
    onEnglish: learnEnglish,
  });
  const parsers = createSkillParserRegistry({ registry, records, sandbox, now });
  await parsers.refresh?.();
  const packs = createPacksPort(registry);
  const workflows = createWorkflowStore(registry);
  const catalog = createPackCatalog(registry);
  const executorRegistry = new ExecutorRegistry(records, async ref => {
    const version = await registry.resolve(ref);
    if (version?.kind !== 'workflow') return null;
    const declaration = await registry.declarations(version.digest);
    return declaration?.kind === 'workflow' ? declaration.workflow.inputs : null;
  });

  // 4. Connectors: resources, logins and read plugins over the published system packs.
  const connectors = createConnectors({
    records,
    packs,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(now === undefined ? {} : { now }),
    log: notes.connector,
    sandbox: { requireOsIsolation: sandbox.requireOsIsolation },
    parsers,
    ...(options.resourceCacheMs === undefined ? {} : { resourceCacheMs: options.resourceCacheMs }),
  });
  const startupSecretIssues = options.requireVaultKey !== false
    ? await primeStartupSecrets(connectors, notices, line => notes.log(line))
    : [];
  const external = createExternalReader(connectors);
  const resources = createResourceCatalog(connectors);

  // 5. Knowledge: it reads its sources through the connectors alone. No placer: the Hub calls no model, so spans the
  // code cannot place stay unplaced at the root (a producer may declare them for the bot's placement proposals).
  const knowledge = createKnowledge({
    runReads: { runById, canViewRun },
    packReads: { readPackDirectory, packSchema },
    records,
    parsers,
    packs,
    external,
    dataDir: config.dataDir,
    sandbox: { requireOsIsolation: sandbox.requireOsIsolation },
    ...(now === undefined ? {} : { clock: now }),
    admin: options.knowledgeAdmin ?? null,
  });

  // 6. The named documents (C4): doc put/list/show and the reader of the `doc:doc:` external ids.
  // The documents of a member's environment are read by those who may use it; the rule needs the leases, which are made below.
  let environmentDocuments: EnvironmentDocumentRule | null = null;
  const docs = createDocs({ records, workflows, publishedVersion: async (pack) => (await registry.latestVersion(pack))?.version ?? null, restriction: async (name, reader) => (environmentDocuments === null ? null : environmentDocuments(name, reader)), ...(now === undefined ? {} : { now }) });

  const kits = createKits({ records, docs, executors: executorRegistry, leases: () => leases, log: line => notes.log(line), ...(now === undefined ? {} : { now }) });

  // 7. The run engine: inputs and expected sources of the knowledge views (`knowledge:impact|facets|index:...`) are read
  // from the knowledge service, the named documents (`doc:doc:...`) from the documents service, the kits (`kit:...`) from
  // theirs, every other id through the connectors. It writes each call's reasons to the call's admin note itself (CallContext.adminNote); the connectors
  // and the registry report through the call notes.
  const runsExternal = routeKits(kits.reader, routeDocs(docs.reader, routeKnowledgeViews(createKnowledgeReader(knowledge), external)));
  // The lease service: the caller's own (tests may inject a clock), or one built over the same database — so `serve`
  // and the test hub alike give lease-declaring workflows a service (C3); a CLI command's assembly may pass null to
  // keep a read-only command from opening a pool it does not need.
  const leaseDatabase = options.leases === undefined ? new Database(createPool(config.database, 2)) : null;
  const leases = options.leases === null ? undefined : options.leases ?? new LeaseService(leaseDatabase!, { records: records.store, claimGuard: createClaimGuard({ records, executors: executorRegistry }), ...(now === undefined ? {} : { now: async () => now() }) });
  leasesForRegistry = leases;
  environmentDocuments = createEnvironmentDocumentRule({
    executors: executorRegistry,
    current: (name) => docs.show(name),
    bytes: (sha256) => records.objects.get(sha256),
    registrations: async () => (leases === undefined ? [] : leases.registrations('')),
    mayUse: (reader, executor) => canUseEnvironment(records, reader, executor),
    nameOf: async (account) => {
      const found = await records.principals.get(account);
      return found === null || found.deleted_at ? null : found.name;
    },
    holding: async (prefix) => (leases === undefined ? [] : (await leases.view(prefix, true)).entries.map((entry) => entry.user)),
  });
  if (leases) attachLeaseHandover(records, leases);
  const environments = leases ? new MemberEnvironments(records, new ExecutorRegistry(records), leases, (actor, id) => canUseEnvironment(records, actor, id)) : null;
  let dispatch: DispatchService | null = null;
  const engineDeps:RunsEngineDeps = {
    effectRegistry:{snapshot:variables=>freezeEffectRegistry(records,variables)},
    dispatch:{jobs:(by,run,reservations)=>dispatch?readRunJobs(records,dispatch,by,run,reservations?{reservations}:{}):Promise.resolve([]),reservations:()=>runReservations(records),runs:(jobs)=>dispatch?dispatchedRuns(records,jobs):Promise.resolve(new Map<string,string[]>()),reconcile:(by,job)=>{if(!dispatch)throw new Error('派发服务没有接线');return dispatch.resume(by,job);},preparing:()=>dispatch?.preparing()??false,accepted:(run,ready,caller)=>dispatch?acceptedDispatch(records,dispatch,run,ready,undefined,caller):Promise.resolve([]),inFlight:(run,caller)=>dispatch?runInFlight(records,dispatch,run,caller):Promise.resolve(null)},
    records,
    personalPacks:registry.personal,
    workflows,
    packs,
    knowledge,
    external: runsExternal,
    parsers,
    sandbox,
    ...(now === undefined ? {} : { now }),
    ...(options.clientKeyWindowMs === undefined ? {} : { clientKeyWindowMs: options.clientKeyWindowMs }),
    release,
    ...(leases !== undefined ? { leases, leaseJobs: async (keys: readonly string[]) => {
      if (!dispatch) throw new Error('作业读取端口未就绪，请管理员检查装配');
      return dispatch.activeLeaseJobs(keys);
    }, observations: {
      latest: async () => {
        if (!dispatch) throw new Error('设备观察端口未就绪，请管理员检查装配');
        return dispatch.latestDeviceObservations();
      },
      observe: async (user, run, targets) => {
        if (!dispatch) throw new Error('设备观察端口未就绪，请管理员检查装配');
        return dispatch.observeDevices(user, run, targets);
      },
      observeLateBooking: async (user, booking) => dispatch ? dispatch.observeLateBooking(user, booking) : null,
      ask: async (user, run, targets) => {
        if (!dispatch) throw new Error('设备观察端口未就绪，请管理员检查装配');
        return dispatch.askDevices(user, run, targets);
      },
      read: async (user, run, targets) => {
        if (!dispatch) throw new Error('设备观察端口未就绪，请管理员检查装配');
        return dispatch.readDevices(user, run, targets);
      },
    } } : {}),
    adminLog: notes.engine,
  };
  const engine=createRunsService(engineDeps);
  const runs = withCallNotes(engine, notes);
  dispatch = leases ? new DispatchService({ records, readAllowed: (device, line) => hostReadRefusal(device, line) === null, executorRegistry, leases, runs, workflows, knowledge, adminLog:notes.engine,recheckChecks:input=>recheckEffectChecks(engineDeps,input),redactor:connectors.redactor, documents: docs, ...(leaseDatabase ? { close: () => leaseDatabase.end() } : {}), ...(now ? { now } : {}) }) : null;

  // 8. The components the Hub hosts in its own process (D06 R[8]), over the services they keep their state in. A command assembly
  // serves nobody and hosts none.
  const componentAttempts: HostedComponentAttempt[] = [];
  // The installable verification programs an administrator placed under the data root, and what jump hosts may fetch of them.
  const programDownloads = new ProgramDownloads(now ? { now } : {});
  // What a component is handed: the services it keeps its state in, and the Hub's own acts for a member's environment. The run port here
  // starts nothing; a component that declared a grant gets its own over the engine when it is started.
  const componentDeps: HostedComponentDeps | null = leases === undefined || dispatch === null
    ? null
    : { records, leases, dispatch, runs: createComponentRuns(undefined, undefined), environments: createHostedEnvironments({ records, docs, leases, executors: executorRegistry, programs: { directory: join(config.dataDir, PROGRAM_KITS_DIRECTORY), downloads: programDownloads, secrets: records.variables, hasSecret: async name => (await records.vault.secretMetadata(name)) !== null, workflowVersion: async pack => (await registry.latestVersion(pack))?.version ?? null, log: line => notes.log(line) } }), now: now ?? (() => new Date()), log: line => notes.log(line) };
  const hosted: readonly HostedComponent[] = options.command === true || options.components === false || componentDeps === null
    ? []
    : await startComponents(componentDeps, options.components, { attempts: componentAttempts, engine: runs });

  const deps: ServerDeps = {
    startupSecretIssues: () => startupSecretIssues,
    documents: docs,
    programDownloads,
    config,
    // The components go first: they use the leases and dispatch, and dispatch closes the pool of the leases.
    close: async () => {
      await closeComponents(hosted, line => notes.log(line));
      await dispatch?.close();
    },
    records,
    memberCapabilities: (by, userId, packSummaries) => memberCapabilities(records, {
      usablePacks: (target, ids) => registry.usable(target.id, ids),
      unassignedWorkflows: target => registry.unassignedWorkflows(target.id),
      packs: target => packSummaries !== undefined ? Promise.resolve(packSummaries) : workflows.names(target),
      connections: async target => (await resources.list(target)).map(item => ({
        id: item.id, name: item.name, systemPack: item.system_pack, environment: item.environment, enabled: item.enabled,
      })),
      personalPackUse: async (target, owner, pack) => await registry.personal?.mayUse(target, owner, pack) ?? false,
      environments: async target => environments === null ? {
        ready: false, items: [], missing: '测试环境租约服务未接线',
        nextAction: '请管理员恢复测试环境租约服务后重新查询',
      } : { ready: true, items: await environments.list(target), missing: null, nextAction: null },
    }, by, userId),
    runs,
    runsDetail: runs,
    registry,
    // Beside the runs' maintenance, the build of the knowledge search index: no request does that work (hub/knowledge README).
    ...(options.command?{}:{maintenance:{
      async startMaintenance(){
        knowledge.spaces?.startIndexing(detail=>notes.engine({traceId:null,run:null,what:'knowledge index',detail}));
        // Before the first pass, which would take the first of these jobs and read it to its end.
        if(dispatch)await resumeOpenJobs(records,dispatch).catch((error:unknown)=>notes.engine({traceId:null,run:null,what:'resume after a start',detail:String(error)}));
        return engine.startMaintenance();
      },
      async stopMaintenance(stopping){await Promise.all([engine.stopMaintenance(stopping),knowledge.spaces?.stopIndexing()]);},
    }}),
    knowledge,
    workflows,
    packs: catalog,
    resources,
    external,
    parsers,
    ...(now === undefined ? {} : { now }),
    products: packs,
    // The trial of a business system before it is connected: the connectors recheck the administrator.
    systems: { trial: (by, input) => connectors.admin.trial(by, input), forgetTrialLogin: (by, input) => connectors.admin.forgetTrialLogin(by, input), verify: (by, input) => connectors.admin.verifyConnection(by, input) },
    // The console's read-only view of dispatch: the registry and readRunJobs recheck the administrator themselves.
    dispatch: {
      ...(dispatch && leases ? { bookingDocuments: (by, booking, workflow, adminNote) => executorRegistry.bookingDocuments(by, booking, workflow, leases, now?.() ?? new Date(), adminNote) } : {}),
      async bookingIdentity(by, booking, workflow) {
        if (!dispatch || (await workflows.forUser(by, workflow, 'team'))?.manifest.kind !== 'workflow') return null;
        const detail = await runs.getRun(by, booking);
        if (!detail || detail.run.runner !== by.id) return null;
        return dispatch.bookingIdentity(by, detail.run, workflow, async (document) => {
          const result = await docs.reader.read(document, { principal: by, run: booking, purpose: 'precheck' });
          if (!result.ok) return null;
          const original = result.artifacts.find((one) => one.name === 'original')?.artifact;
          if (!original) return null;
          return (await records.artifacts.source(by, original.body.sha256, { consumer: 'function', record: original.digest }))?.bytes ?? null;
        });
      },
      async bookingComponents(by, booking) {
        const detail = dispatch && await runs.getRun(by, booking);
        if (!detail || detail.run.runner !== by.id) return null;
        const seen = await dispatch!.bookingComponent(by, detail.run);
        return seen && componentRows(booking, seen, await kits.kitsInUse());
      },
      ...(dispatch && leases ? { readiness: createEnvironmentReadiness(records, new ExecutorRegistry(records), dispatch, leases, (actor, id) => canUseEnvironment(records, actor, id), now, compareCopies(executorRegistry, docs, records.objects, sameProgramDocument)) } : {}),
      executors: async (by) => {
        const views: ExecutorView[] = [];
        for (const entry of await new ExecutorRegistry(records).views(by)) {
          // The state is read per environment; one that cannot be read stays unknown and leaves the others as they are.
          const state = dispatch === null ? null : await dispatch.environment(by, entry.id).catch(() => null);
          const calls = await readEnvironmentCalls(records.store, [entry.id], now?.() ?? new Date()).catch(() => null);
          views.push({ ...entry, ...(state === null ? {} : { state }), calls_24h: calls?.[0] ?? null });
        }
        return views;
      },
      jobs: async (by, run) => (dispatch === null ? [] : (await readRunJobs(records, dispatch, by, run)).map((job) => ({
        job: job.job, outcome: job.status.outcome, frozen: job.status.frozen, phase: job.status.phase,
        ...(job.executor === undefined ? {} : { executor: job.executor }),
        ...(job.status.disposition === undefined ? {} : { disposition: job.status.disposition }),
        ...(job.status.missing_fact === undefined ? {} : { missing_fact: job.status.missing_fact }),
        ...(job.status.next_action === undefined ? {} : { next_action: job.status.next_action }),
      }))),
    },
    ...(leases !== undefined ? { leases: { view: (prefix: string, withHolder?: true) => withHolder === true ? leases.view(prefix, true) : leases.view(prefix) } } : {}),
    ...(hosted.length > 0 ? { components: hosted } : {}),
    ...(componentAttempts.length > 0 ? { componentAttempts } : {}),
  };
  return { deps, config, records, parsers, registry, executorRegistry, packs, workflows, catalog, connectors, external, runsExternal, resources, docs, kits, knowledge, runs, leases: leases as LeaseService, dispatch, components: hosted, componentDeps, notes, notices };
}

/**
 * The AssembleFunction `serve` uses: the vault key required, the sandbox's isolation probed (the Hub does not start without
 * it), and every notice written to the operator's log once at start-up. For `serve` only: a CLI command's dependencies come from createCommandAssembly.
 */
export function createAssembly(options: AssemblyOptions = {}): AssembleFunction {
  return async (config, records) => {
    const hub = await assembleHub(config, records, { requireVaultKey: true, checkSandbox: true, ...options, sweepStages:true });
    for (const notice of hub.notices) hub.notes.log(`注意：${notice}`);
    return hub.deps;
  };
}

export type { CommandAssembleFunction, CommandIo } from '../api.ts';

/**
 * The assembly of one CLI command (AssemblyModule.assembleCommand, the server core's `ctx.deps()` for `run show`): no vault
 * master key needed (a run is read without one; an unreadable or missing key does not refuse a read-only command), no
 * sandbox-exec probe, no start-up notices, and the operator's log lines (a connector or registry event) go to the CLI's
 * standard error, made safe for a terminal.
 */
export function createCommandAssembly(options: AssemblyOptions = {}): (config: HubConfig, records: RecordsKit, io: CommandIo) => Promise<ServerDeps> {
  return async (config, records, io) => {
    const hub = await assembleHub(config, records, {
      log: (line) => io.stderr(terminalSafe(line)),
      ...options,
      requireVaultKey: false,
      checkSandbox: false,
      command: true,
      sweepStages:false,
    });
    return hub.deps;
  };
}
