// Core stateful service & policy logic for the generic automation-platform MCP server.
import { createHash } from 'node:crypto';
import { executeBedVersionUpgrade, type UpgradeExecutorHooks, type UpgradeStageName, type VersionServerClient, type VersionUpgradeResult } from '../version-server/api.ts';
import { formatCallErrorEnglish } from '../../../contracts/generated/protocol.ts';
import { countOf, quoted, said } from '../../../contracts/src/english.ts';
import {
  executeResidualCleanupWithRecheck,
  formatAutomationPrecheckReport,
  nameOf,
  verifiedBedChecks,
  verifiedServices,
  residualReadUnknown,
  runAutoFixStep,
  runAutomationPrecheck,
  sanitizePrecheckText,
  type AutomationPrecheckInput,
  type AutoFixCheckProbe,
  type BedLayer2Probe,
  type JumpHostPrecheckProbe,
  type PerCaseSkipEntry,
  type PrecheckLayer,
  type WorkbookLayer2Probe,
} from './precheck.ts';
import { interfacesAfter } from './device-readings.ts';
import { inventoryDocumentOf } from './inventory-document.ts';
import { listedServices, listText, localMinute, ownBookingText, ownBookingsText, serviceText, type OccupancyView, type OwnBooking } from './occupancy-text.ts';
import type { CallErrorCategory, KnowledgeGrantAction } from '../../../contracts/generated/vocabulary.ts';
import type {
  AutomationBedInventory,
  AutomationPlatformBacking,
  BedAuditEntry,
  CallerIdentity,
  CaseRequirementSpec,
  EnvironmentPrecheckReport,
  MatchNeedInput,
  OnboardingProgressRecord,
  PrecheckFinding,
  StoredBedRecord,
} from './types.ts';

export type PlatformToolResult<T = Record<string, unknown>> =
  | { ok: true; text: string; data: T }
  | { ok: false; text: string; code: CallErrorCategory; data?: Record<string, unknown> };

/** The two refusals nearly every tool has. */
const noEnvironment = (bed: string): string => formatCallErrorEnglish('not_found', `There is no environment ${quoted(bed.slice(0, 40))}`, 'Look up its name with bed/list');
const noRight = (act: string, bed: string, owner: string): string => formatCallErrorEnglish('permission_denied', `You may not ${act} the environment ${bed}. It belongs to ${quoted(owner)}`, 'Ask its owner to share it, or an administrator to assign it');

const RECHECK_FIELD: Readonly<Record<string, string>> = {
  rules_identity_sha256: 'rules identity',
  management_ip: 'management address',
  installed_build: 'installed build',
  model: 'model',
  role: 'role',
  interfaces: 'interface addresses',
  device: 'registration',
};

export interface RecheckProbeSnapshot {
  rules_identity_sha256?: string;
  apply_rules_identity?: boolean;
  jump_host_auth_ok?: boolean;
  devices?: Array<{
    name: string;
    role?: string;
    model?: string;
    management_ip: string;
    interfaces?: string[];
    installed_build?: string;
    dispatch_target?: boolean;
    reachable: boolean;
    auth_ok?: boolean;
    error_reason?: string;
    stage?: string;
  }>;
  replace_devices?: boolean;
  apply_topology_updates?: boolean;
  /** The kept device echoes the observations rest on, when the Hub read the devices itself (decision 223). */
  sources?: string[];
  /** The devices of which the Hub's own reading lacks a line (nothing was extracted from it): what was not read was not compared. */
  unread?: string[];
  /** The devices that show addresses the Hub read and did not write into the registration. */
  unwritten?: string[];
  /** What was not read and what was not written, in words, device by device: the answer says it instead of saying that the devices agree. */
  notes?: string[];
  self_heal?: boolean;
  case_requirements?: CaseRequirementSpec[];
}

export interface PrecheckProbeInput {
  layer?: PrecheckLayer;
  residual_cleanup_confirmed?: boolean;
  residual_user_confirmed?: boolean;
  checker_error?: string;
  extra_findings?: PrecheckFinding[];
  jump_host?: JumpHostPrecheckProbe;
  auto_fix_checks?: readonly AutoFixCheckProbe[];
  serial_reset_configured?: boolean;
  check_result_channel?: () => Promise<{ export_path_reachable: boolean; status_query_reachable: boolean }>;
  check_residuals?: () => Promise<readonly { device: string; known_ledger_items?: readonly string[]; foreign_items?: readonly string[] }[]>;
  bed_probe?: BedLayer2Probe;
  workbook_probe?: WorkbookLayer2Probe;
  per_case_skips?: readonly PerCaseSkipEntry[];
  secrets?: Readonly<Record<string, string>>;
  /** Explicit post-precheck auto-fix step via bed/repair (refused if passed to read-only bed/precheck). */
  run_auto_fix?: boolean;
  auto_fix_executors?: Partial<Record<'framework_mirror' | 'framework_projection' | 'excel_template' | 'excel_contract', () => Promise<{ ok: boolean; detail?: string }>>>;
  /** Explicit post-precheck confirmed cleanup via bed/clean (refused if passed to read-only bed/precheck). */
  execute_residual_cleanup?: boolean;
  approved_items?: readonly string[];
  clear_residuals?: (items: readonly string[]) => Promise<void>;
  recheck_residuals?: () => Promise<readonly { device: string; known_ledger_items?: readonly string[]; foreign_items?: readonly string[] }[]>;
}

/** The names, once each, of the items whose result is not known. */
const unknownChecks = (findings: readonly PrecheckFinding[]): string[] => [...new Set(findings.filter((f) => f.unknown_from_checker_error === true).map(nameOf))];

/** One member's own entry for one environment name: two members' entries never share a key, whatever name they use. */
const memberKey = (userId: string, bedId: string): string => JSON.stringify([userId, bedId]);

/** How much of what was done a store keeps in memory when the Hub keeps all of it. */
const AUDIT_IN_MEMORY = 1000;

/** The stages of an install that only read from the version server: a failure in one of them touched no device. */
const VERSION_SERVER_STAGES: readonly UpgradeStageName[] = ['fetch_xml', 'download_image', 'checksum_verify'];

export class AutomationPlatformStore {
  readonly #beds = new Map<string, StoredBedRecord>();
  /** The onboarding progress of each member for each environment name. */
  readonly #onboarding = new Map<string, OnboardingProgressRecord>();
  /**
   * What each member was last told the devices of an environment still hold, by his own reads: the list a clearing may be done on when his
   * call does not carry one. Another member's answer is not his, so what one reads never lets another clear.
   */
  readonly #disclosed = new Map<string, readonly string[]>();
  /**
   * What each member was told before he decided something that is his, by member, environment and action: the one thing a confirmation
   * may rest on. The value says what he was told about (the booking that held the environment when he was shown who holds it, or the
   * install that was planned when he was told how long it takes and what it changes). A call that brings the confirmation without it is
   * answered with the disclosure and changes nothing. What one member was told never counts for another, and what he was told about one
   * booking or one install does not count for a different one.
   */
  readonly #told = new Map<string, string>();
  /** What was done, in the order it was done: the latest of it when the Hub keeps the whole of it (the backing's `onAudit`). */
  readonly #audit: BedAuditEntry[] = [];
  readonly #now: () => Date;
  readonly #backing?: AutomationPlatformBacking;
  readonly #log?: (line: string) => void;
  #loaded = false;
  #seq = 0;
  /**
   * How many registrations are being carried out right now, and a count that moves when one starts and when one ends. The name of an
   * environment is in the leases only once its registration is done: a look at the leases that overlapped a registration says nothing
   * of whether a name is registered.
   */
  #registrationsInFlight = 0;
  #registrationEpoch = 0;
  /** Operations that change or read back a registration run one at a time for its name: a device reading belongs to the registration it was made for. */
  readonly #turns = new Map<string, Promise<unknown>>();

  constructor(options: { now?: () => Date; initial?: StoredBedRecord[]; backing?: AutomationPlatformBacking; log?: (line: string) => void } = {}) {
    this.#now = options.now ?? (() => new Date());
    this.#backing = options.backing;
    this.#log = options.log;
    for (const rec of options.initial ?? []) this.#beds.set(rec.inventory.bed_id, structuredClone(rec));
  }

  #inTurn<T>(bedId: string, work: () => Promise<T>): Promise<T> {
    const turn = (this.#turns.get(bedId) ?? Promise.resolve()).then(work, work);
    const kept = turn.catch(() => undefined).finally(() => {
      if (this.#turns.get(bedId) === kept) this.#turns.delete(bedId);
    });
    this.#turns.set(bedId, kept);
    return turn;
  }

  /** Loads the environments the Hub's records hold. Without a backing there is nothing to load. */
  async init(): Promise<void> {
    if (this.#backing?.loadBeds) {
      for (const rec of await this.#backing.loadBeds()) {
        this.#beds.set(rec.inventory.bed_id, structuredClone(rec));
      }
    }
    this.#loaded = true;
  }

  /**
   * What the Hub's other writers change under this store, read when it is asked and never remembered: who holds each environment and
   * whose it is, from the Hub's leases (the test-bed workflow books the same keys, an administrator releases from the command line,
   * a deleted member's environments change hands). A store that could not load its environments at start loads them here. When the
   * Hub cannot be read this throws: the answer is unknown, never a copy made at start. A store with no backing has no other writer.
   */
  async refresh(): Promise<void> {
    const backing = this.#backing;
    if (backing === undefined) return;
    if (!this.#loaded) await this.init();
    // An environment registered here whose name the leases no longer hold was unregistered by another door (an administrator's command):
    // it is dropped, and what the Hub still knows of that name through an executor is read once more.
    for (let pass = 0; pass < 2; pass++) {
      // The environments the Hub knows through executors that were not registered here: what is known now, and none that is not known any more.
      if (backing.knownBeds !== undefined) {
        const known = await backing.knownBeds();
        for (const [id, bed] of this.#beds) if (bed.known !== undefined && !known.some((one) => one.inventory.bed_id === id)) this.#beds.delete(id);
        for (const one of known) {
          const mine = this.#beds.get(one.inventory.bed_id);
          if (mine === undefined || mine.known !== undefined) this.#beds.set(one.inventory.bed_id, one);
        }
      }
      if (backing.leaseStates === undefined || this.#beds.size === 0) return;
      const epoch = this.#registrationEpoch;
      const states = await backing.leaseStates([...this.#beds.values()].map((bed) => ({ bed_id: bed.inventory.bed_id, owner_id: bed.owner.user_id })));
      // A registration that was under way while the leases were read, or that ended since, may not be in what was read: nothing is
      // dropped on such a reading, and the next question reads again.
      const settled = this.#registrationsInFlight === 0 && epoch === this.#registrationEpoch;
      let dropped = false;
      for (const state of states) {
        const bed = this.#beds.get(state.bed_id);
        if (bed === undefined) continue;
        if (state.unregistered === true && bed.known === undefined && settled) {
          this.#beds.delete(state.bed_id);
          dropped = true;
          this.#log?.(`自动化平台组件：环境 ${state.bed_id} 的名字登记已不在租约里（已被注销），不再列出`);
          try {
            await backing.forgetBed?.(state.bed_id);
          } catch (error) {
            // The leases already say it: a start filters it and writes this down again.
            this.#log?.(`自动化平台组件：环境 ${state.bed_id} 的注销没有记下，下次启动时再记：${error instanceof Error ? error.name : 'Error'}`);
          }
          continue;
        }
        bed.occupancy = state.occupancy === null ? null : { ...state.occupancy };
        if (state.bookings === undefined) delete bed.bookings;
        else bed.bookings = state.bookings.map((booking) => ({ ...booking }));
        if (backing.activeJobs !== undefined) bed.active_remote_jobs = [];
        if (state.owner !== null) bed.owner = { ...state.owner };
        // Where an executor covers it, whom it is given to is who it is shared with; the owner uses it as its owner.
        if (state.assigned !== undefined && bed.known === undefined) {
          bed.shared_users = [...state.assigned.users, ...(state.assigned.everyone ? ['*'] : [])];
          bed.shared_teams = [...state.assigned.teams];
          bed.visibility = bed.shared_users.length > 0 || bed.shared_teams.length > 0 ? 'shared' : 'owner_only';
        }
      }
      if (!dropped) return;
    }
  }

  /**
   * Who holds an environment is saved with the environment only where nothing else knows it: a backing that reads the holder from the
   * Hub's leases (`leaseStates`) has the leases for that and saves no copy.
   */
  async #saveHolder(bed: StoredBedRecord): Promise<void> {
    if (this.#backing?.leaseStates === undefined) await this.#backing?.syncBed?.(bed);
  }

  /** The jobs the dispatch service says still run on the leases of an environment, put where the release checks look for them. */
  async #askActiveJobs(bedId: string): Promise<void> {
    const bed = this.#beds.get(bedId);
    if (bed === undefined || bed.occupancy === null || this.#backing?.activeJobs === undefined) return;
    bed.active_remote_jobs = await this.#backing.activeJobs(bed);
  }

  /**
   * Keeps what a change did once the change is carried through: in the Hub's records, and here only the latest. A record that cannot
   * be written does not turn what was done into an error (the call log has the call); it is the operator's to hear of.
   */
  async #keepAudit(entries: readonly BedAuditEntry[]): Promise<void> {
    const backing = this.#backing;
    if (backing?.onAudit === undefined) return;
    for (const entry of entries) {
      try {
        await backing.onAudit(entry);
      } catch (error) {
        this.#log?.(`自动化平台组件的审计记录没有写入（环境 ${entry.bed_id}，${entry.action}）：${error instanceof Error ? error.name : 'Error'}`);
      }
    }
    if (this.#audit.length > AUDIT_IN_MEMORY) this.#audit.splice(0, this.#audit.length - AUDIT_IN_MEMORY);
  }

  /** What a change that was refused or failed would have recorded: it did not happen, so it is not in what was done. */
  #dropAudit(entries: readonly BedAuditEntry[]): void {
    for (const entry of entries) {
      const at = this.#audit.indexOf(entry);
      if (at >= 0) this.#audit.splice(at, 1);
    }
  }

  get auditLog(): readonly BedAuditEntry[] {
    return this.#audit;
  }

  seed(record: StoredBedRecord): void {
    this.#beds.set(record.inventory.bed_id, structuredClone(record));
  }

  getRaw(bedId: string): StoredBedRecord | null {
    const found = this.#beds.get(bedId);
    return found ? structuredClone(found) : null;
  }

  isAuthorized(bed: StoredBedRecord, caller: CallerIdentity): boolean {
    if (caller.is_admin) return true;
    if (bed.owner.user_id === caller.user_id) return true;
    if (bed.shared_users.includes(caller.user_id) || bed.shared_users.includes('*')) return true;
    return bed.shared_teams.some((team) => caller.teams.includes(team));
  }

  /**
   * What is shown of who holds an environment: his name, since when and for how long. With the caller given, the view also says whether the
   * booking is the caller's own and, only then, carries its number: the number of a booking is for the member who holds it.
   */
  #occupancyView(bed: StoredBedRecord, caller?: CallerIdentity): OccupancyView | null {
    if (bed.occupancy === null) return null;
    const durationSeconds = Math.max(0, Math.floor((this.#now().getTime() - Date.parse(bed.occupancy.since)) / 1000));
    const view: OccupancyView = {
      holder: bed.occupancy.holder_display,
      since: bed.occupancy.since,
      duration_seconds: durationSeconds,
    };
    if (caller === undefined) return view;
    const own = this.#holdsBooking(bed, caller);
    return { ...view, held_by_caller: own, ...(own ? { booking_id: bed.occupancy.booking_id } : {}) };
  }

  /**
   * Whether the caller holds the environment: its live booking, as the leases say it (read when the tool was asked for), is his own. An
   * environment whose devices are held under several bookings at once counts as held by the holder of the earliest of them, as everywhere here.
   */
  #holdsBooking(bed: StoredBedRecord, caller: CallerIdentity): boolean {
    return bed.occupancy !== null && bed.occupancy.holder_id === caller.user_id;
  }

  /**
   * The bookings of the environment that are the caller's own, earliest first: each run of his that holds devices of it, whoever holds the
   * rest. A member who holds it under two runs holds two bookings, and neither is picked for him.
   */
  #ownBookingsOf(bed: StoredBedRecord, caller: CallerIdentity): Array<NonNullable<StoredBedRecord['occupancy']>> {
    return (bed.bookings ?? (bed.occupancy === null ? [] : [bed.occupancy])).filter((booking) => booking.holder_id === caller.user_id);
  }

  #recordAudit(action: BedAuditEntry['action'], bedId: string, actorId: string, detail: Record<string, unknown>): BedAuditEntry {
    const entry: BedAuditEntry = { at: this.#now().toISOString(), action, bed_id: bedId, actor_id: actorId, detail };
    this.#audit.push(entry);
    return entry;
  }

  /**
   * The environments the caller may use, as data. With `own` the occupancy of each also says whether the booking is the caller's own and
   * carries its number then (the answer of bed/list); the read route of an instance of its own gets no more than it always did.
   */
  list(caller: CallerIdentity, options: { own?: boolean } = {}) {
    const visible = [...this.#beds.values()]
      .filter((bed) => this.isAuthorized(bed, caller))
      .sort((a, b) => a.inventory.bed_id.localeCompare(b.inventory.bed_id));
    return visible.map((bed) => ({
      bed_id: bed.inventory.bed_id,
      owner: bed.owner.display_name,
      visibility: bed.visibility,
      ips: bed.inventory.devices.map((d) => d.management_ip),
      installed_builds: [...new Set(bed.inventory.devices.map((d) => d.installed_build).filter((b): b is string => typeof b === 'string' && b !== ''))],
      licenses: [...bed.inventory.capabilities.licenses],
      services: listedServices(bed.inventory.services),
      occupancy: this.#occupancyView(bed, options.own === true ? caller : undefined),
      devices: bed.inventory.devices.map((d) => ({ name: d.name, role: d.role, model: d.model, management_ip: d.management_ip, health: d.health })),
    }));
  }

  /**
   * The answer of bed/list: the environments the caller may use as data, and in the text each one with its state, who holds it and since
   * when (a model that reads only the text can answer). What he may not use is not listed, nor who holds it.
   */
  listAnswer(caller: CallerIdentity): PlatformToolResult {
    const beds = this.list(caller, { own: true });
    return { ok: true, text: listText(beds), data: { count: beds.length, beds } };
  }

  #checkSpec(
    bed: StoredBedRecord,
    need: {
      devices?: Record<string, number>;
      models?: Record<string, string>;
      device_models?: ReadonlyArray<{ role: string; model: string; count?: number }>;
      licenses?: string[];
      labels?: Record<string, string>;
      services?: CaseRequirementSpec['services'];
    },
  ) {
    const missingDevices: string[] = [];
    for (const [role, count] of Object.entries(need.devices ?? {})) {
      const requiredModel = need.models?.[role];
      const matching = bed.inventory.devices.filter((d) => d.role === role && (requiredModel === undefined || d.model === requiredModel));
      if (matching.length < count) {
        if (requiredModel !== undefined) {
          const sameRole = bed.inventory.devices.filter((d) => d.role === role);
          const actualModels = sameRole.map((d) => d.model ?? 'no model given').join(', ') || 'none';
          missingDevices.push(`${role}, model ${requiredModel}: ${count} needed, ${matching.length} there. Models there: ${actualModels}`);
        } else {
          missingDevices.push(`${role}: ${count} needed, ${matching.length} there`);
        }
      }
    }
    for (const req of need.device_models ?? []) {
      const count = req.count ?? 1;
      const matching = bed.inventory.devices.filter((d) => d.role === req.role && d.model === req.model);
      if (matching.length < count) {
        missingDevices.push(`${req.role}, model ${req.model}: ${count} needed, ${matching.length} there`);
      }
    }
    if (need.devices === undefined) {
      for (const [role, requiredModel] of Object.entries(need.models ?? {})) {
        const matching = bed.inventory.devices.filter((d) => d.role === role && d.model === requiredModel);
        if (matching.length === 0) missingDevices.push(`${role}, model ${requiredModel}: at least 1 needed`);
      }
    }
    const missingLicenses: string[] = [];
    for (const lic of need.licenses ?? []) {
      if (!bed.inventory.capabilities.licenses.includes(lic)) missingLicenses.push(lic);
    }
    const missingLabels: string[] = [];
    for (const [k, v] of Object.entries(need.labels ?? {})) {
      if (bed.inventory.capabilities.labels[k] !== v) missingLabels.push(`${k}=${v}`);
    }
    const missingServices = (need.services ?? []).filter(wanted => !bed.inventory.services?.some(s =>
      s.name === wanted.name && s.application === wanted.application && (wanted.sha256 === undefined || wanted.sha256 === s.file?.sha256)
    )).map(s => s.name);
    return { missingDevices, missingLicenses, missingLabels, missingServices, ok: missingServices.length === 0 && missingDevices.length === 0 && missingLicenses.length === 0 && missingLabels.length === 0 };
  }

  #evaluateNeed(bed: StoredBedRecord, need: MatchNeedInput) {
    const spec = this.#checkSpec(bed, need);
    const builds = [...new Set(bed.inventory.devices.map((d) => d.installed_build).filter((b): b is string => typeof b === 'string' && b !== ''))];
    // A list of distinct builds loses the device that is missing a reading or is still on the old build.
    const buildChecks = need.target_build === undefined ? undefined : bed.inventory.devices
      .filter((device) => device.dispatch_target)
      .map(({ name, installed_build }) => ({
        device: name, installed_build: installed_build || null,
        matched: installed_build ? installed_build === need.target_build : null,
      }));
    const buildMatched = buildChecks === undefined || (buildChecks.length > 0 && buildChecks.every(row => row.matched === true));
    const missingDevicesSet = new Set([...spec.missingDevices, ...spec.missingLabels]);
    const missingServices = new Set(spec.missingServices);
    const missingLicensesSet = new Set(spec.missingLicenses);
    const allCases = [...(need.cases ?? []), ...(need.case_requirements ?? [])];
    const blockedAutoids: string[] = [];
    const compileableAutoids: string[] = [];
    for (const c of allCases) {
      const caseCheck = this.#checkSpec(bed, c);
      if (caseCheck.ok) {
        compileableAutoids.push(c.autoid);
      } else {
        blockedAutoids.push(c.autoid);
        for (const service of caseCheck.missingServices) missingServices.add(service);
        for (const d of caseCheck.missingDevices) missingDevicesSet.add(d);
        for (const lb of caseCheck.missingLabels) missingDevicesSet.add(lb);
        for (const lic of caseCheck.missingLicenses) missingLicensesSet.add(lic);
      }
    }
    return {
      builds,
      buildMatched,
      buildChecks,
      topSpecOk: spec.ok,
      hasCases: allCases.length > 0,
      eligible: spec.ok && buildMatched && blockedAutoids.length === 0,
      missingDevices: [...missingDevicesSet],
      missingServices: [...missingServices],
      missingLicenses: [...missingLicensesSet],
      blockedAutoids,
      compileableAutoids,
    };
  }

  async matchAsync(caller: CallerIdentity, need: MatchNeedInput = {}): Promise<PlatformToolResult> {
    const own = [...this.#beds.values()].flatMap((bed) => this.isAuthorized(bed, caller)
      ? this.#ownBookingsOf(bed, caller).map((booking) => ({ bed_id: bed.inventory.bed_id, booking_id: booking.booking_id, since: booking.since })) : []);
    const leaseOnly = own.length ? await this.#backing?.leaseOnlyBookings?.(caller, own, need.cases !== undefined || need.case_requirements !== undefined) : undefined;
    return this.match(caller, need, leaseOnly);
  }

  match(caller: CallerIdentity, need: MatchNeedInput = {}, leaseOnly?: ReadonlySet<string>): PlatformToolResult {
    const accessible = [...this.#beds.values()]
      .filter((bed) => this.isAuthorized(bed, caller))
      .sort((a, b) => a.inventory.bed_id.localeCompare(b.inventory.bed_id));

    if (accessible.length === 0) {
      return {
        ok: false,
        code: 'permission_denied',
        text: formatCallErrorEnglish('permission_denied', `No test environment is assigned to or shared with ${quoted(caller.display_name)}`, 'Register an environment of your own, ask an owner to share one, or ask an administrator to assign one'),
      };
    }

    const beds = accessible.map((bed) => {
      const evaluated = this.#evaluateNeed(bed, need);
      const occ = this.#occupancyView(bed, caller);
      return {
        bed_id: bed.inventory.bed_id,
        owner: bed.owner.display_name,
        owner_display: bed.owner.display_name,
        ips: bed.inventory.devices.map((d) => d.management_ip),
        installed_builds: evaluated.builds,
        ...(evaluated.buildChecks === undefined ? {} : { build_checks: evaluated.buildChecks }),
        licenses: [...bed.inventory.capabilities.licenses],
        capability_labels: { ...bed.inventory.capabilities.labels },
        services: listedServices(bed.inventory.services),
        eligible: evaluated.eligible,
        occupancy: occ,
        _own: this.#ownBookingsOf(bed, caller),
        _missingDevices: evaluated.missingDevices,
        _missingServices: evaluated.missingServices,
        _missingLicenses: evaluated.missingLicenses,
        _blockedAutoids: evaluated.blockedAutoids,
        _compileableAutoids: evaluated.compileableAutoids,
      };
    });

    const availableFree = beds.filter((b) => b.eligible && b.occupancy === null);
    const occupiedBeds = beds
      .filter((b) => b.occupancy !== null)
      .map((b) => ({ bed_id: b.bed_id, ...b.occupancy! }));
    // The bookings the caller already holds are handed back with their numbers: they are not free, and they are what he is to use.
    // The devices can fit even when their booking has no run for a compile to use.
    const ownBookings: OwnBooking[] = beds.flatMap((b) => b._own.map((booking) => ({ bed_id: b.bed_id, booking_id: booking.booking_id, since: booking.since, eligible: b.eligible && !leaseOnly?.has(booking.booking_id) })));
    const capabilityGaps = beds
      .filter((b) => b._missingServices.length || b._missingDevices.length > 0 || b._missingLicenses.length > 0 || b._blockedAutoids.length > 0)
      .map((b) => ({
        bed_id: b.bed_id,
        missing_devices: b._missingDevices,
        ...(b._missingServices.length ? { missing_services: b._missingServices } : {}),
        missing_licenses: b._missingLicenses,
        blocked_autoids: b._blockedAutoids,
        compileable_autoids: b._compileableAutoids,
      }));

    const outBeds = beds.map(({ _own: _o, _missingDevices: _md, _missingServices: _ms, _missingLicenses: _ml, _blockedAutoids: _ba, _compileableAutoids: _ca, ...rest }) => rest);
    let summaryText = `${countOf(outBeds.length, 'environment')} that you may use ${outBeds.length === 1 ? 'matches' : 'match'}. Free and fit for the need: ${availableFree.length}.`;
    if (ownBookings.length > 0) summaryText += ` ${ownBookingsText(ownBookings, leaseOnly)}`;
    if (need.target_build !== undefined) {
      summaryText += `\nTarget build ${JSON.stringify(need.target_build)}. It is compared with the registered builds. No device was read.`;
      for (const bed of outBeds) {
        const readings = bed.build_checks?.map(row => row.matched === null
          ? `${row.device}: no build is registered`
          : `${row.device}: registered build ${JSON.stringify(row.installed_build)}, ${row.matched ? 'the same' : 'another one'}`);
        summaryText += `\n${bed.bed_id} ${bed.eligible ? 'fits' : 'does not fit'} the need. ${readings?.join('. ') || 'It has no device under test'}.`;
      }
    }
    const requestedServices = need.services?.length || need.cases?.some(c => c.services?.length) || need.case_requirements?.some(c => c.services?.length);
    for (const bed of outBeds) {
      if (bed.services.length || requestedServices) {
        summaryText += '\n' + bed.bed_id + ' ' + serviceText(bed.services);
      }
    }
    const heldByOthers = occupiedBeds.filter((o) => o.held_by_caller !== true);
    if (availableFree.length === 0 && heldByOthers.length > 0) {
      const details = heldByOthers.map((o) => `${o.bed_id} by ${quoted(o.holder)} since ${localMinute(o.since)} (${o.duration_seconds} seconds)`).join('; ');
      summaryText += `\nIn use, and there is no queue: ${details}.`;
    }

    return {
      ok: true,
      text: summaryText,
      data: {
        schema: 'automation-bed-match-output@1',
        available_count: availableFree.length,
        selection_mode: availableFree.length > 0 ? 'model_auto_select' : 'blocked_or_occupied',
        beds: outBeds,
        occupied_beds: occupiedBeds,
        own_bookings: ownBookings,
        capability_gaps: capabilityGaps,
      },
    };
  }

  register(
    caller: CallerIdentity,
    input: {
      inventory: AutomationBedInventory;
      rules_identity_sha256?: string;
      foreign_activity?: string[];
      foreign_activity_confirmed?: boolean;
      expected_devices?: Record<string, number>;
      topology_diff_confirmed?: boolean;
    },
  ): PlatformToolResult {
    if (input.inventory.services?.length) {
      const checked = inventoryDocumentOf(input.inventory);
      if (!checked.ok) return { ok: false, code: 'invalid_parameters', text: checked.message };
    }
    const existing = this.#beds.get(input.inventory.bed_id);
    // How much a refusal says of who holds the environment goes by his assignment: since when is for somebody who may use it, and
    // somebody who may not is told whose it is and who holds it now (D06 R[9]) and no more.
    const mayUse = existing !== undefined && this.isAuthorized(existing, caller);
    // What the Hub knows through executors is nobody's registration here: whose it is, is for the lease registration and the claim to say.
    if (existing !== undefined && existing.known === undefined && existing.owner.user_id !== caller.user_id) {
      // S11-13 rule: stop regardless of approval mode when owned or occupied by someone else.
      const occ = existing.occupancy === null ? '' : mayUse ? ` It is in use by ${quoted(existing.occupancy.holder_display)} since ${localMinute(existing.occupancy.since)}.` : ` It is held by ${quoted(existing.occupancy.holder_display)}.`;
      return {
        ok: false,
        code: 'permission_denied',
        text: formatCallErrorEnglish('permission_denied', `The environment ${input.inventory.bed_id} belongs to ${quoted(existing.owner.display_name)} already.${occ}`, 'Stop here, whatever was approved. Ask its owner to share it, or an administrator to check whose it is'),
      };
    }
    if (existing?.occupancy !== null && existing?.occupancy !== undefined && existing.occupancy.holder_id !== caller.user_id) {
      // An environment the Hub knows that is not given to him: he may not register it and is not told more of it than a refusal tells.
      if (!mayUse) {
        return {
          ok: false,
          code: 'permission_denied',
          text: formatCallErrorEnglish(
            'permission_denied',
            `The environment ${input.inventory.bed_id} is not yours (${this.#whoseAndWhoHolds(existing)}) and is not assigned to you, so it cannot be registered in your name`,
            'Ask its owner to share it, or an administrator to assign it. To register an environment of your own, choose another name',
          ),
        };
      }
      return {
        ok: false,
        code: 'occupied',
        text: formatCallErrorEnglish('occupied', `The environment ${input.inventory.bed_id} is in use by ${quoted(existing.occupancy.holder_display)} since ${localMinute(existing.occupancy.since)}`, 'Register it again when it is released'),
      };
    }

    const foreign = input.foreign_activity ?? [];
    if (foreign.length > 0 && input.foreign_activity_confirmed !== true) {
      return {
        ok: false,
        code: 'occupied',
        text: formatCallErrorEnglish('occupied', `On the environment ${input.inventory.bed_id} there is activity that this system did not start: ${foreign.map(said).join('; ')}. Nothing was changed`, 'Tell the user of this activity word for word. Register again when the user confirms'),
        data: { foreign_activity: foreign, confirmation_required: true },
      };
    }

    const diffs: string[] = [];
    for (const [role, expectedCount] of Object.entries(input.expected_devices ?? {})) {
      const actual = input.inventory.devices.filter((d) => d.role === role).length;
      if (actual !== expectedCount) diffs.push(`${role}: ${expectedCount} expected, ${actual} found`);
    }
    if (diffs.length > 0 && input.topology_diff_confirmed !== true) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: formatCallErrorEnglish('invalid_parameters', `The devices found on the environment ${input.inventory.bed_id} are not those that were expected: ${diffs.join('; ')}`, 'Show the user the differences. Then register it as it is with topology_diff_confirmed=true, or add the missing devices'),
        data: { diffs, confirmation_required: true },
      };
    }

    const record: StoredBedRecord = {
      inventory: structuredClone(input.inventory),
      owner: { user_id: caller.user_id, display_name: caller.display_name },
      visibility: existing?.known === undefined ? (existing?.visibility ?? 'owner_only') : 'owner_only',
      shared_users: existing?.known === undefined ? (existing?.shared_users ?? []) : [],
      shared_teams: existing?.known === undefined ? (existing?.shared_teams ?? []) : [],
      rules_identity_sha256: input.rules_identity_sha256 ?? existing?.rules_identity_sha256 ?? null,
      occupancy: existing?.occupancy ?? null,
      active_remote_jobs: existing?.active_remote_jobs ?? [],
      foreign_activity: [...foreign],
      residual_items: existing?.residual_items ?? [],
    };
    this.#beds.set(input.inventory.bed_id, record);
    this.#recordAudit('register', input.inventory.bed_id, caller.user_id, { visibility: record.visibility, diffs });
    return {
      ok: true,
      text: `The environment ${input.inventory.bed_id} is registered in the name of ${quoted(caller.display_name)}. ${record.visibility === 'owner_only' ? 'Only its owner may use it' : 'It is shared'}.`,
      data: { bed_id: input.inventory.bed_id, owner: record.owner, visibility: record.visibility, diffs },
    };
  }

  share(caller: CallerIdentity, input: { bed_id: string; target_kind: 'user' | 'team'; target_id: string; op: KnowledgeGrantAction }): PlatformToolResult {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) {
      return { ok: false, code: 'not_found', text: noEnvironment(input.bed_id) };
    }
    if (bed.owner.user_id !== caller.user_id && !caller.is_admin) {
      return {
        ok: false,
        code: 'permission_denied',
        text: formatCallErrorEnglish('permission_denied', `Only its owner ${quoted(bed.owner.display_name)} or an administrator may change with whom the environment ${input.bed_id} is shared`, 'Ask one of them'),
      };
    }
    const list = input.target_kind === 'user' ? bed.shared_users : bed.shared_teams;
    if (input.op === 'grant') {
      if (!list.includes(input.target_id)) list.push(input.target_id);
    } else {
      const idx = list.indexOf(input.target_id);
      if (idx >= 0) list.splice(idx, 1);
    }
    bed.visibility = bed.shared_users.length > 0 || bed.shared_teams.length > 0 ? 'shared' : 'owner_only';
    this.#recordAudit('share', bed.inventory.bed_id, caller.user_id, input);
    return {
      ok: true,
      text: `The environment ${input.bed_id} is ${input.op === 'grant' ? 'shared' : 'no longer shared'} with ${input.target_kind} ${input.target_id}.`,
      data: { bed_id: input.bed_id, visibility: bed.visibility, shared_users: [...bed.shared_users], shared_teams: [...bed.shared_teams] },
    };
  }

  acquire(
    caller: CallerIdentity,
    input: {
      bed_id: string;
      booking_id?: string;
      need?: MatchNeedInput;
      case_requirements?: CaseRequirementSpec[];
      allow_partial_cases?: boolean;
    },
  ): PlatformToolResult {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) {
      return { ok: false, code: 'not_found', text: noEnvironment(input.bed_id) };
    }
    if (!this.isAuthorized(bed, caller)) {
      return {
        ok: false,
        code: 'permission_denied',
        text: formatCallErrorEnglish('permission_denied', `You may not use the environment ${input.bed_id} (${this.#whoseAndWhoHolds(bed)})`, 'Ask its owner to share it, or an administrator to assign it'),
      };
    }
    // A member who already holds the environment does not find it taken: the booking is his, and it is handed back below.
    const own = this.#holdsBooking(bed, caller) ? bed.occupancy : null;
    if (bed.occupancy !== null && own === null) {
      const occ = this.#occupancyView(bed)!;
      return {
        ok: false,
        code: 'occupied',
        text: formatCallErrorEnglish('occupied', `The environment ${input.bed_id} is in use by ${quoted(occ.holder)} since ${localMinute(occ.since)} (${occ.duration_seconds} seconds). There is no queue`, 'Wait until it is released. When the user confirms it, bed/force_release ends the booking'),
        data: { bed_id: input.bed_id, occupancy: occ },
      };
    }
    if (own !== null && input.booking_id !== undefined && input.booking_id !== own.booking_id) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: formatCallErrorEnglish('invalid_parameters', `The booking ${input.booking_id} is not your present booking of the environment ${input.bed_id}, which is ${own.booking_id}`, 'To go on with the present booking, leave booking_id out'),
      };
    }
    const mergedNeed: MatchNeedInput | undefined =
      input.need || input.case_requirements
        ? {
            ...(input.need ?? {}),
            ...(input.case_requirements ? { case_requirements: input.case_requirements } : {}),
          }
        : undefined;
    let partialSummary: { compileable_autoids: string[]; blocked_autoids: string[] } | undefined;
    if (mergedNeed) {
      const evaluated = this.#evaluateNeed(bed, mergedNeed);
      const hasGap = input.allow_partial_cases
        ? !evaluated.buildMatched || !evaluated.topSpecOk || (evaluated.hasCases && evaluated.compileableAutoids.length === 0)
        : !evaluated.eligible;
      if (hasGap) {
        const parts: string[] = [];
        if (!evaluated.buildMatched && mergedNeed.target_build) {
          const missing = evaluated.buildChecks?.filter(row => row.matched !== true)
            .map(row => `${row.device} (registered build ${row.installed_build ?? 'unknown'})`).join(', ');
          parts.push(`it is not known that every device under test has the build ${mergedNeed.target_build}: ${missing || 'there is no device under test'}`);
        }
        if (evaluated.missingServices.length) parts.push('services or files that are not declared: ' + evaluated.missingServices.join(', '));
        if (evaluated.missingDevices.length > 0) parts.push(`missing devices: ${evaluated.missingDevices.join('; ')}`);
        if (evaluated.missingLicenses.length > 0) parts.push(`missing licenses: ${evaluated.missingLicenses.join(', ')}`);
        if (evaluated.blockedAutoids.length > 0) parts.push(`cases that cannot run (${evaluated.blockedAutoids.length}): ${evaluated.blockedAutoids.join(', ')}`);
        return {
          ok: false,
          code: 'invalid_parameters',
          text:
            own === null
              ? formatCallErrorEnglish('invalid_parameters', `The environment ${input.bed_id} does not fit the need and was not booked: ${parts.join('; ')}`, `Use an environment that fits, add what is missing, or book it with allow_partial_cases=true for the ${countOf(evaluated.compileableAutoids.length, 'case')} that can run`)
              : formatCallErrorEnglish(
                  'invalid_parameters',
                  `The environment ${input.bed_id} does not fit the need: ${parts.join('; ')}. You still hold it (booking ${own.booking_id}), and that booking was not changed`,
                  `Use an environment that fits, add what is missing, or go on with this booking and allow_partial_cases=true for the ${countOf(evaluated.compileableAutoids.length, 'case')} that can run`,
                ),
          data: {
            bed_id: input.bed_id,
            ...(own === null ? {} : { booking_id: own.booking_id }),
            missing_devices: evaluated.missingDevices,
            ...(evaluated.missingServices.length ? { missing_services: evaluated.missingServices } : {}),
            missing_licenses: evaluated.missingLicenses,
            blocked_autoids: evaluated.blockedAutoids,
            compileable_autoids: evaluated.compileableAutoids,
          },
        };
      }
      if (evaluated.hasCases) {
        partialSummary = { compileable_autoids: evaluated.compileableAutoids, blocked_autoids: evaluated.blockedAutoids };
      }
    }
    if (own !== null) {
      // Nothing is booked, changed or done: the booking he holds is what he gets, with its number.
      return {
        ok: true,
        text: ownBookingText(input.bed_id, own.booking_id, own.since),
        data: { bed_id: input.bed_id, booking_id: own.booking_id, holder: caller.display_name, since: own.since, already_held: true, ...(partialSummary ?? {}) },
      };
    }
    const bookingId = input.booking_id ?? this.#backing?.newBookingId?.() ?? `run_syn_${++this.#seq}`;
    const since = this.#now().toISOString();
    bed.occupancy = { holder_id: caller.user_id, holder_display: caller.display_name, since, booking_id: bookingId };
    this.#recordAudit('acquire', input.bed_id, caller.user_id, { booking_id: bookingId, ...(partialSummary ?? {}) });
    return {
      ok: true,
      text: `The environment ${input.bed_id} is booked without an end. Booking ${bookingId}, held by ${quoted(caller.display_name)}.`,
      data: { bed_id: input.bed_id, booking_id: bookingId, holder: caller.display_name, since, ...(partialSummary ?? {}) },
    };
  }

  release(caller: CallerIdentity, input: { bed_id: string; booking_id?: string }): PlatformToolResult {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: noEnvironment(input.bed_id) };
    if (!this.isAuthorized(bed, caller)) {
      return { ok: false, code: 'permission_denied', text: noRight('release', input.bed_id, bed.owner.display_name) };
    }
    if (bed.occupancy === null) {
      return { ok: true, text: `The environment ${input.bed_id} was free already.`, data: { bed_id: input.bed_id, released: false } };
    }
    if (bed.occupancy.holder_id !== caller.user_id && !caller.is_admin) {
      return {
        ok: false,
        code: 'permission_denied',
        text: formatCallErrorEnglish('permission_denied', `The environment ${input.bed_id} is held by ${quoted(bed.occupancy.holder_display)}, and nobody but an administrator releases the booking of another user`, 'To take it over, use bed/force_release after the user confirms it'),
      };
    }
    if (input.booking_id !== undefined && bed.occupancy.booking_id !== input.booking_id) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: formatCallErrorEnglish('invalid_parameters', `The booking ${input.booking_id} is not the present one, which is ${bed.occupancy.booking_id}`, 'Check the number of the booking and call again'),
      };
    }
    if (bed.active_remote_jobs.length > 0) {
      return {
        ok: false,
        code: 'occupied',
        text: formatCallErrorEnglish('occupied', `Jobs still run on the environment ${input.bed_id}: ${bed.active_remote_jobs.join(', ')}. A release here does not stop them on the devices`, 'Release it when they have ended, or find out their state first'),
      };
    }
    const released = bed.occupancy;
    bed.occupancy = null;
    this.#recordAudit('release', input.bed_id, caller.user_id, { booking_id: released.booking_id });
    return { ok: true, text: `The booking ${released.booking_id} of the environment ${input.bed_id} is released.`, data: { bed_id: input.bed_id, released: true, booking_id: released.booking_id } };
  }

  /**
   * Takes an environment that was registered here off the list: its owner's doing, or an administrator's. Not while anybody holds it,
   * and not for an environment the Hub knows only through an executor (that one is ended by disabling the executor, which is an
   * administrator's). What the Hub made for the environment is the backing's to dissolve (`unregisterAsync`).
   */
  unregister(caller: CallerIdentity, input: { bed_id: string; reason: string }): PlatformToolResult {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: noEnvironment(input.bed_id) };
    if (bed.owner.user_id !== caller.user_id && !caller.is_admin) {
      return {
        ok: false,
        code: 'permission_denied',
        text: formatCallErrorEnglish('permission_denied', `The environment ${input.bed_id} is registered in the name of ${quoted(bed.owner.display_name)}, and only its owner or an administrator may unregister it`, 'Ask one of them'),
      };
    }
    if (bed.known !== undefined) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: formatCallErrorEnglish('invalid_parameters', `The environment ${input.bed_id} was not registered with bed/register. The Hub knows it from the executor that covers it, so there is no registration to withdraw`, 'To take it out of use, an administrator disables that executor'),
      };
    }
    if (bed.occupancy !== null) {
      const occ = this.#occupancyView(bed, caller)!;
      return {
        ok: false,
        code: 'occupied',
        text: occ.held_by_caller === true
          ? formatCallErrorEnglish('occupied', `You still hold the environment ${input.bed_id} (booking ${bed.occupancy.booking_id}, since ${localMinute(occ.since)}), and it was not unregistered`, 'Release the booking with bed/release, then unregister it')
          : formatCallErrorEnglish('occupied', `The environment ${input.bed_id} is in use by ${quoted(occ.holder)} since ${localMinute(occ.since)}, and it was not unregistered`, 'Unregister it when the booking is released'),
        data: { bed_id: input.bed_id, occupancy: occ },
      };
    }
    this.#beds.delete(input.bed_id);
    this.#recordAudit('unregister', input.bed_id, caller.user_id, { owner: bed.owner.display_name, reason: input.reason });
    return {
      ok: true,
      text: `The environment ${input.bed_id} is unregistered. It was registered in the name of ${quoted(bed.owner.display_name)}. Reason: ${quoted(input.reason)}. Nothing on its devices or its jump host was changed.`,
      data: { bed_id: input.bed_id, unregistered: true, owner: bed.owner.display_name, reason: input.reason },
    };
  }

  /**
   * Whether installing this build switches versions on the environment: an install made since the environment was last taken or let go
   * put another build on it. Read from what this component did (the latest of it, in this process); where that says nothing, whether an
   * install is a switch is what the call declares.
   */
  #switchesVersion(bedId: string, targetBuild: string): boolean {
    for (let at = this.#audit.length - 1; at >= 0; at--) {
      const entry = this.#audit[at]!;
      if (entry.bed_id !== bedId) continue;
      if (entry.action === 'acquire' || entry.action === 'release' || entry.action === 'force_release') return false;
      if (entry.action === 'upgrade' && entry.detail.status === 'succeeded') return entry.detail.target_build !== targetBuild;
    }
    return false;
  }

  /** The key of what one member was told for one action on one environment: two members never share one. */
  #toldKey(userId: string, bedId: string, action: 'force_release' | 'upgrade'): string {
    return JSON.stringify([userId, bedId, action]);
  }

  /**
   * What a member who may not use an environment needs to know to act: whose it is and who holds it now. Not since when or for how
   * long: that is for those who may use it.
   */
  #whoseAndWhoHolds(bed: StoredBedRecord): string {
    return `owner ${quoted(bed.owner.display_name)}, ${bed.occupancy === null ? 'held by nobody' : `held by ${quoted(bed.occupancy.holder_display)}`}`;
  }

  forceRelease(caller: CallerIdentity, input: { bed_id: string; reason: string; confirmed?: boolean; devices?: string[] }): PlatformToolResult {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) {
      return { ok: false, code: 'not_found', text: noEnvironment(input.bed_id) };
    }
    if (!this.isAuthorized(bed, caller)) {
      return {
        ok: false,
        code: 'permission_denied',
        text: formatCallErrorEnglish('permission_denied', `You may not use the environment ${input.bed_id} (${this.#whoseAndWhoHolds(bed)}), so you cannot release it by force`, 'Ask its owner to share it, or an administrator to assign it'),
      };
    }
    if (bed.occupancy === null) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: formatCallErrorEnglish('invalid_parameters', `The environment ${input.bed_id} is free, so there is nothing to release`, 'Book it with bed/acquire'),
      };
    }
    const occ = this.#occupancyView(bed)!;
    // A job that still runs on the devices cannot be stopped from here: there is nothing for the member to decide, so he is not asked.
    if (bed.active_remote_jobs.length > 0) {
      return {
        ok: false,
        code: 'occupied',
        text: formatCallErrorEnglish('occupied', `Jobs still run on the environment ${input.bed_id}, which is in use by ${quoted(occ.holder)} since ${localMinute(occ.since)}: ${bed.active_remote_jobs.join(', ')}. A forced release does not stop them on the devices`, 'Release it when they have ended, or find out their state first'),
        data: { bed_id: input.bed_id, active_remote_jobs: [...bed.active_remote_jobs] },
      };
    }
    // Whether to take the environment from its holder is the member's decision, and it is taken on what he was shown: who holds it and
    // for how long. His confirmation counts only when this same member got that answer for this booking; otherwise the answer to the call
    // is the disclosure and nothing is released.
    const holding = JSON.stringify([bed.occupancy.holder_id, bed.occupancy.booking_id]);
    const toldKey = this.#toldKey(caller.user_id, input.bed_id, 'force_release');
    const shownBefore = this.#told.get(toldKey);
    if (input.confirmed !== true || shownBefore !== holding) {
      this.#told.set(toldKey, holding);
      const facts = `The environment ${input.bed_id} is in use by ${quoted(occ.holder)} since ${localMinute(occ.since)} (${occ.duration_seconds} seconds)`;
      const text =
        input.confirmed !== true
          ? formatCallErrorEnglish('invalid_parameters', `${facts}. The forced release is not confirmed yet, and nothing was released`, 'Show this to the user and ask whether to go on. When the user confirms, call again with confirmed=true')
          : shownBefore === undefined
            ? formatCallErrorEnglish('invalid_parameters', `The call says that the user confirmed, and the user was not told yet who holds it and for how long. ${facts}. Nothing was released`, 'Tell the user this and ask whether to go on. When the user confirms, call again with confirmed=true')
            : formatCallErrorEnglish('invalid_parameters', `The user confirmed for an earlier booking, and another one holds the environment now. ${facts}. Nothing was released`, 'Tell the user how it stands now and ask whether to go on. When the user confirms, call again with confirmed=true');
      return { ok: false, code: 'invalid_parameters', text, data: { bed_id: input.bed_id, confirmation_required: true, occupancy: occ } };
    }
    this.#told.delete(toldKey);
    const prev = bed.occupancy;
    bed.occupancy = null;
    this.#recordAudit('force_release', input.bed_id, caller.user_id, {
      previous_holder: prev.holder_display,
      since: prev.since,
      reason: input.reason,
      ...(input.devices ? { devices: input.devices } : {}),
    });
    return {
      ok: true,
      text: `The environment ${input.bed_id} is released by force. ${quoted(prev.holder_display)} held it since ${localMinute(prev.since)}. Reason: ${quoted(input.reason)}.`,
      data: { bed_id: input.bed_id, forced: true, previous_holder: prev.holder_display, reason: input.reason },
    };
  }

  recheck(caller: CallerIdentity, input: { bed_id: string; probe?: RecheckProbeSnapshot }): PlatformToolResult {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: noEnvironment(input.bed_id) };
    if (!this.isAuthorized(bed, caller)) {
      return {
        ok: false,
        code: 'permission_denied',
        text: noRight('check', input.bed_id, bed.owner.display_name),
      };
    }

    const probe = input.probe ?? {};
    const applyDeviceUpdates = probe.apply_topology_updates !== false;
    const applyRulesIdentity = Boolean(probe.apply_topology_updates === true || probe.self_heal || probe.apply_rules_identity);
    const rulesChanged = probe.rules_identity_sha256 !== undefined && bed.rules_identity_sha256 !== null && probe.rules_identity_sha256 !== bed.rules_identity_sha256;

    if (probe.jump_host_auth_ok === false) {
      return {
        ok: false,
        code: 'temporarily_unavailable',
        text: formatCallErrorEnglish('temporarily_unavailable', `The sign-in at the jump host ${bed.inventory.jump_host} failed`, 'Renew its key, then go on from here'),
        data: { bed_id: input.bed_id, failure_kind: 'credential_failed', target: bed.inventory.jump_host, owner: bed.owner.display_name },
      };
    }

    const diffs: Array<{ device: string; kind: string; field: string; before: string; after: string }> = [];
    if (rulesChanged) {
      diffs.push({
        device: 'gateway',
        kind: 'rules_identity_changed',
        field: 'rules_identity_sha256',
        before: bed.rules_identity_sha256 ?? 'not registered',
        after: probe.rules_identity_sha256!,
      });
    }

    const observedNames = new Set((probe.devices ?? []).map((o) => o.name));
    for (const obs of probe.devices ?? []) {
      const existing = bed.inventory.devices.find((d) => d.name === obs.name);
      if (obs.auth_ok === false) {
        return {
          ok: false,
          code: 'temporarily_unavailable',
          text: formatCallErrorEnglish('temporarily_unavailable', `The sign-in at the device ${obs.name} (${obs.management_ip}) failed. Its password or its key may have changed`, 'Renew the credential of this device, then go on'),
          data: { bed_id: input.bed_id, failure_kind: 'credential_failed', device: obs.name, ip: obs.management_ip, owner: bed.owner.display_name },
        };
      }
      if (!obs.reachable) {
        if (existing) existing.health = 'unreachable';
        const stage = obs.stage ?? 'connect';
        const cause = obs.error_reason ?? 'it does not answer, or its hardware is lost';
        return {
          ok: false,
          code: 'temporarily_unavailable',
          text: formatCallErrorEnglish('temporarily_unavailable', `The device ${obs.name} (${obs.management_ip}) could not be reached at the step ${stage}: ${said(cause)}`, `Ask its owner ${quoted(bed.owner.display_name)} to repair it, then go on from this device`),
          data: { bed_id: input.bed_id, failure_kind: 'hardware_unreachable', device: obs.name, ip: obs.management_ip, owner: bed.owner.display_name },
        };
      }
      if (existing) {
        if (existing.management_ip !== obs.management_ip) {
          diffs.push({ device: obs.name, kind: 'ip_changed', field: 'management_ip', before: existing.management_ip, after: obs.management_ip });
        }
        if (obs.installed_build !== undefined && existing.installed_build !== obs.installed_build) {
          diffs.push({ device: obs.name, kind: 'build_changed', field: 'installed_build', before: existing.installed_build ?? 'unknown', after: obs.installed_build });
        }
        if (obs.model !== undefined && existing.model !== obs.model) {
          diffs.push({ device: obs.name, kind: 'device_replaced', field: 'model', before: existing.model ?? 'not given', after: obs.model });
        }
        if (obs.role !== undefined && existing.role !== obs.role) {
          diffs.push({ device: obs.name, kind: 'device_replaced', field: 'role', before: existing.role, after: obs.role });
        }
        if (obs.interfaces !== undefined && JSON.stringify(existing.interfaces) !== JSON.stringify(obs.interfaces)) {
          diffs.push({ device: obs.name, kind: 'interfaces_changed', field: 'interfaces', before: existing.interfaces.join(','), after: obs.interfaces.join(',') });
        }
      } else {
        diffs.push({ device: obs.name, kind: 'device_added', field: 'device', before: 'none', after: `${obs.name}(${obs.management_ip})` });
      }
    }
    if (probe.replace_devices && probe.devices) {
      for (const prev of bed.inventory.devices) {
        if (!observedNames.has(prev.name)) {
          diffs.push({ device: prev.name, kind: 'device_removed', field: 'device', before: `${prev.name}(${prev.management_ip})`, after: 'none' });
        }
      }
    }

    const deviceDiffs = diffs.filter((d) => d.field !== 'rules_identity_sha256');
    let updatesApplied = false;
    if ((applyDeviceUpdates && deviceDiffs.length > 0) || (applyRulesIdentity && rulesChanged)) {
      if (bed.occupancy !== null && bed.occupancy.holder_id !== caller.user_id && !caller.is_admin) {
        return {
          ok: false,
          code: 'occupied',
          text: formatCallErrorEnglish('occupied', `The environment ${input.bed_id} is in use by ${quoted(bed.occupancy.holder_display)}, so its registration is not rewritten now`, 'Check it again when it is released'),
          data: { bed_id: input.bed_id, diffs },
        };
      }
      if (bed.foreign_activity.length > 0) {
        return {
          ok: false,
          code: 'occupied',
          text: formatCallErrorEnglish('occupied', `On the environment ${input.bed_id} there is activity that this system did not start, so its registration is not rewritten now`),
          data: { bed_id: input.bed_id, foreign_activity: bed.foreign_activity, diffs },
        };
      }
      if (applyDeviceUpdates && deviceDiffs.length > 0) {
        if (probe.replace_devices && probe.devices) {
          bed.inventory.devices = probe.devices.map((obs) => {
            const prev = bed.inventory.devices.find((d) => d.name === obs.name);
            return {
              name: obs.name,
              role: obs.role ?? prev?.role ?? 'unknown',
              ...(obs.model ?? prev?.model ? { model: obs.model ?? prev?.model } : {}),
              management_ip: obs.management_ip,
              interfaces: obs.interfaces ?? prev?.interfaces ?? [obs.management_ip],
              ...(obs.installed_build ?? prev?.installed_build ? { installed_build: obs.installed_build ?? prev?.installed_build } : {}),
              dispatch_target: obs.dispatch_target ?? prev?.dispatch_target ?? true,
              health: 'healthy',
            };
          });
        } else {
          for (const obs of probe.devices ?? []) {
            const existing = bed.inventory.devices.find((d) => d.name === obs.name);
            if (existing) {
              existing.management_ip = obs.management_ip;
              if (obs.installed_build !== undefined) existing.installed_build = obs.installed_build;
              if (obs.model !== undefined) existing.model = obs.model;
              if (obs.role !== undefined) existing.role = obs.role;
              if (obs.interfaces !== undefined) existing.interfaces = [...obs.interfaces];
              existing.health = 'healthy';
            }
          }
        }
        updatesApplied = true;
      }
      if (applyRulesIdentity && probe.rules_identity_sha256) {
        bed.rules_identity_sha256 = probe.rules_identity_sha256;
        updatesApplied = true;
      }
    } else {
      for (const obs of probe.devices ?? []) {
        const existing = bed.inventory.devices.find((d) => d.name === obs.name);
        if (existing) existing.health = 'healthy';
      }
    }

    const recomputedMatch = probe.case_requirements ? this.#evaluateNeed(bed, { case_requirements: probe.case_requirements }) : undefined;
    this.#recordAudit('recheck', input.bed_id, caller.user_id, { rules_changed: rulesChanged, diffs, updates_applied: updatesApplied, ...(probe.sources === undefined || probe.sources.length === 0 ? {} : { sources: probe.sources }) });
    const devicesCompared = (probe.devices ?? []).length;
    // With no device observed and no rules identity handed in, nothing was compared: that is not a recheck that passed. Nor does the
    // answer say that the devices agree where a line of one was not read, or where one shows an address that was not written.
    const compared = devicesCompared > 0 || probe.rules_identity_sha256 !== undefined;
    const unread = probe.unread ?? [];
    const unwritten = probe.unwritten ?? [];
    const noted = (probe.notes ?? []).map((note) => ` ${note}.`).join('');
    const diffSummary = diffs
      .map((d) => {
        if (d.field === 'rules_identity_sha256') {
          return `the gateway has the rules identity ${d.after}, and the registration needs ${d.before}`;
        }
        const label = RECHECK_FIELD[d.field] ?? 'parameter';
        const targetLabel = d.device === 'gateway' ? 'the gateway' : d.device;
        return `the ${label} of ${targetLabel} changed from ${d.before} to ${d.after}`;
      })
      .join('; ');
    let text: string;
    if (diffs.length > 0) {
      text = `The environment ${input.bed_id} was checked again. Changes (${diffs.length}): ${diffSummary}.${updatesApplied ? ' The registration was updated.' : ''}${noted}`;
    } else if (!compared) {
      text = `No device of the environment ${input.bed_id} could be read this time, so nothing was checked.`;
    } else if (unwritten.length > 0) {
      text = `The environment ${input.bed_id} was checked again. The registration did not change.${noted}`;
    } else if (noted === '') {
      text = `The environment ${input.bed_id} was checked again. Its devices and its rules are as registered.`;
    } else {
      text = `${countOf(devicesCompared, 'device')} of the environment ${input.bed_id} could be read, and what was read is as registered.${noted}`;
    }
    return {
      ok: true,
      text,
      data: {
        bed_id: input.bed_id,
        owner: bed.owner.display_name,
        devices_compared: devicesCompared,
        ...(unread.length === 0 ? {} : { devices_unread: unread }),
        ...(unwritten.length === 0 ? {} : { interfaces_unwritten: unwritten }),
        rules_changed: rulesChanged,
        rules_identity_sha256: bed.rules_identity_sha256,
        diffs,
        updates_applied: updatesApplied,
        ...(recomputedMatch ? { capability_summary: recomputedMatch } : {}),
      },
    };
  }

  async precheck(caller: CallerIdentity, input: { bed_id: string; probe?: PrecheckProbeInput }): Promise<PlatformToolResult> {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: noEnvironment(input.bed_id) };
    if (!this.isAuthorized(bed, caller)) {
      return { ok: false, code: 'permission_denied', text: noRight('check', input.bed_id, bed.owner.display_name) };
    }

    const probe = input.probe ?? {};
    if (probe.execute_residual_cleanup || probe.run_auto_fix) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: formatCallErrorEnglish('invalid_parameters', 'bed/precheck only reads. It clears nothing and repairs nothing', 'Clear leftovers with bed/clean, and repair with bed/repair'),
      };
    }

    // The check only reads. Somebody's word that the user agreed to a clearing is not an input of it: leftovers stay leftovers until
    // bed/clean has cleared them and read the devices again, so they are never ready on the strength of that word.
    const layer = probe.layer ?? 'pre_compile_19';
    const read = layer === 'pre_dispatch_bed_6' && this.#backing?.readBed
      ? await this.#backing.readBed({bed,caller}).catch(() => null) : null;
    const services = read?.services;
    const controlled = read?.managed || (layer === 'pre_dispatch_bed_6' && this.#backing?.readBed && bed.occupancy);
    const bedProbe = controlled ? {target_build: probe.bed_probe?.target_build, ...read?.probe} : probe.bed_probe;
    const engineInput: AutomationPrecheckInput = {
      bed_id: input.bed_id,
      bed,
      layer,
      checker_error: probe.checker_error,
      extra_findings: probe.extra_findings,
      jump_host: probe.jump_host,
      auto_fix_checks: probe.auto_fix_checks,
      serial_reset_configured: probe.serial_reset_configured,
      check_result_channel: probe.check_result_channel,
      inventory_reading: read?.inventory,
      check_residuals: controlled ? undefined : probe.check_residuals,
      bed_probe: services ? { ...bedProbe, read_service: async service => service.name === undefined ? undefined : services.get(service.name) } : bedProbe,
      workbook_probe: probe.workbook_probe,
      residual_user_confirmed: false,
      per_case_skips: probe.per_case_skips,
      secrets: probe.secrets,
    };

    const report = await runAutomationPrecheck(engineInput);
    // What this answer tells the member the devices hold is what he can later agree to have cleared; a scan that was not read tells him nothing.
    const scanned = layer !== 'pre_dispatch_workbook_4' && typeof (probe.check_residuals ?? probe.bed_probe?.residual_observations) === 'function' && !residualReadUnknown(report);
    if (controlled) this.#disclosed.delete(memberKey(caller.user_id, input.bed_id));
    else if (scanned) this.#disclosed.set(memberKey(caller.user_id, input.bed_id), [...report.residual_cleanup.known_ledger_items, ...report.residual_cleanup.foreign_items_to_clear]);
    const verified = services ? verifiedServices(bed.inventory.services ?? [], services) : [];
    const checked = verifiedBedChecks(read, report);
    const formatted = formatAutomationPrecheckReport(report, verified, checked);
    const unknownItems = unknownChecks(report.findings);
    const summaryPrefix =
      unknownItems.length > 0
        ? `The environment ${input.bed_id} is not ready: there is no result for ${unknownItems.join('; ')}.`
        : report.ready
          ? `The environment ${input.bed_id} passed the precheck.`
          : `The environment ${input.bed_id} is not ready. To be dealt with: ${report.findings.filter((f) => f.severity !== '正常').length}.`;

    return {
      ok: true,
      text: `${summaryPrefix}\n${formatted}`,
      data: {
        ...report,
        formatted,
        ...(read?.references ? { reading_references: read.references } : {}),
        ...(read?.inventory ? { inventory_reading: read.inventory } : {}),
        ...(checked.length ? {verified_bed_checks:checked} : {}),
        ...(verified.length ? { verified_services: verified } : {}),
      },
    };
  }

  async repair(caller: CallerIdentity, input: { bed_id: string; probe?: PrecheckProbeInput }): Promise<PlatformToolResult> {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: noEnvironment(input.bed_id) };
    if (!this.isAuthorized(bed, caller)) {
      return { ok: false, code: 'permission_denied', text: noRight('repair', input.bed_id, bed.owner.display_name) };
    }
    const probe = input.probe ?? {};
    const engineInput: AutomationPrecheckInput = {
      bed_id: input.bed_id,
      bed,
      layer: probe.layer ?? 'pre_compile_19',
      checker_error: probe.checker_error,
      extra_findings: probe.extra_findings,
      jump_host: probe.jump_host,
      auto_fix_checks: probe.auto_fix_checks,
      serial_reset_configured: probe.serial_reset_configured,
      check_result_channel: probe.check_result_channel,
      check_residuals: probe.check_residuals,
      bed_probe: probe.bed_probe,
      workbook_probe: probe.workbook_probe,
      residual_user_confirmed: false,
      per_case_skips: probe.per_case_skips,
      secrets: probe.secrets,
    };
    try {
      const initial = await runAutomationPrecheck(engineInput);
      const fixed = await runAutoFixStep({
        report: initial,
        input: engineInput,
        executors: probe.auto_fix_executors,
      });
      const report = fixed.report;
      const formatted = formatAutomationPrecheckReport(report);
      const entry = this.#recordAudit('repair', input.bed_id, caller.user_id, { actions: fixed.actions, ready: report.ready });
      await this.#backing?.syncBed?.(bed);
      await this.#keepAudit([entry]);
      const unknownItems = unknownChecks(report.findings);
      const summaryPrefix = unknownItems.length > 0
        ? `The environment ${input.bed_id} was repaired, and it is not ready: there is no result for ${unknownItems.join('; ')}.`
        : report.ready
          ? `The environment ${input.bed_id} is repaired and passed the precheck.`
          : `The environment ${input.bed_id} was repaired, and it is not ready. Problems left: ${report.findings.filter((f) => f.severity === '严重问题').length}.`;
      return {
        ok: true,
        text: `${summaryPrefix}\n${formatted}`,
        data: { ...report, formatted, auto_fix_actions: fixed.actions },
      };
    } catch (error) {
      const errorType = error instanceof Error && error.name ? error.name : 'RepairError';
      return {
        ok: false,
        code: 'temporarily_unavailable',
        text: sanitizePrecheckText(formatCallErrorEnglish('temporarily_unavailable', `The repair of the environment ${input.bed_id} stopped with ${errorType}. Its state is not known, and it is not ready`), probe.secrets),
      };
    }
  }

  async clean(
    caller: CallerIdentity,
    input: { bed_id: string; confirmed?: boolean; residual_cleanup_confirmed?: boolean; approved_items?: readonly string[]; probe?: PrecheckProbeInput },
  ): Promise<PlatformToolResult> {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: noEnvironment(input.bed_id) };
    if (!this.isAuthorized(bed, caller)) {
      return { ok: false, code: 'permission_denied', text: noRight('clear', input.bed_id, bed.owner.display_name) };
    }
    const probe = input.probe ?? {};
    const userConfirmed = Boolean(input.confirmed ?? input.residual_cleanup_confirmed ?? probe.residual_user_confirmed ?? probe.residual_cleanup_confirmed);
    const engineInput: AutomationPrecheckInput = {
      bed_id: input.bed_id,
      bed,
      // The scan of what the devices still hold is the item of this step, whatever layer the call names.
      layer: 'pre_dispatch_bed_6',
      checker_error: probe.checker_error,
      check_residuals: probe.check_residuals,
      bed_probe: probe.bed_probe,
      residual_user_confirmed: userConfirmed,
      secrets: probe.secrets,
    };
    const initialReport = await runAutomationPrecheck(engineInput);
    /** The report with the claim of the call taken out: what the call says of the user's agreement is not an agreement to anything shown. */
    const unconfirmed = (report: EnvironmentPrecheckReport): EnvironmentPrecheckReport => ({ ...report, ready: false, residual_cleanup: { ...report.residual_cleanup, user_confirmed: false } });

    // Not read is not known: devices that were not read are not clean, and nothing is cleared on a list nobody could check against them.
    if (residualReadUnknown(initialReport)) {
      const cannotRead = typeof (probe.check_residuals ?? probe.bed_probe?.residual_observations) !== 'function';
      const cannotClear = typeof probe.clear_residuals !== 'function' || typeof probe.recheck_residuals !== 'function';
      const cause = `${cannotRead ? 'the component has no way to read what is left on the devices' : 'what is left on the devices could not be read'}${cannotClear ? ', and it has no way to clear it and read the devices again' : ''}`;
      return {
        ok: false,
        code: 'temporarily_unavailable',
        text: formatCallErrorEnglish(
          'temporarily_unavailable',
          `The state of the environment ${input.bed_id} is not known: ${cause}. This does not say that the devices are clean, and nothing was cleared`,
          'An administrator gives the component a way to read and to clear the devices of this environment. Then run the precheck again',
        ),
        data: { ...unconfirmed(initialReport), cleared: [] },
      };
    }

    const found = [...initialReport.residual_cleanup.known_ledger_items, ...initialReport.residual_cleanup.foreign_items_to_clear];
    const disclosure = memberKey(caller.user_id, input.bed_id);
    if (found.length === 0) {
      return {
        ok: true,
        text: `The environment ${input.bed_id} is clean. There is nothing to clear.`,
        data: { ...initialReport, cleared: [], remaining: [] },
      };
    }
    if (!userConfirmed) {
      this.#disclosed.set(disclosure, [...found]);
      return {
        ok: false,
        code: 'invalid_parameters',
        text: formatCallErrorEnglish('invalid_parameters', `The user has not confirmed what is left on the devices (${found.length}): ${found.map(said).join('; ')}. Nothing was cleared`, 'Show the user this list. When the user agrees, call again with confirmed=true'),
        data: { ...initialReport, ready: false, confirmation_required: true, remaining: found },
      };
    }
    if (typeof probe.clear_residuals !== 'function' || typeof probe.recheck_residuals !== 'function') {
      return {
        ok: false,
        code: 'temporarily_unavailable',
        text: formatCallErrorEnglish('temporarily_unavailable', 'The component has no way to clear the devices, or none to read them again. Nothing was cleared'),
        data: { ...unconfirmed(initialReport), remaining: found },
      };
    }

    // A clearing needs a disclosure he has seen: the list in this call, or what this member was last told for this environment. A call
    // that only says he agreed, with nothing shown to him, is not an agreement to anything: it clears nothing and says what must be shown.
    const shownToHim = input.approved_items ?? probe.approved_items ?? this.#disclosed.get(disclosure) ?? [];
    if (!found.some((item) => shownToHim.includes(item))) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: formatCallErrorEnglish(
          'invalid_parameters',
          `The call says that the user agreed, and the user was told of nothing of what is on the devices now (${found.length}): ${found.map(said).join('; ')}. Nothing was cleared`,
          'Show the user this list. When the user agrees, call again with it in approved_items',
        ),
        data: { ...unconfirmed(initialReport), confirmation_required: true, remaining: found },
      };
    }

    const cleaned = await executeResidualCleanupWithRecheck({
      report: initialReport,
      approvedItems: shownToHim,
      secrets: probe.secrets,
      clearFn: probe.clear_residuals,
      recheckResiduals: probe.recheck_residuals,
    });
    this.#disclosed.delete(disclosure);
    bed.residual_items = [...cleaned.remaining];
    const entry = this.#recordAudit('clean', input.bed_id, caller.user_id, { cleared: cleaned.cleared, remaining: cleaned.remaining, ok: cleaned.ok });
    await this.#backing?.syncBed?.(bed);
    await this.#keepAudit([entry]);

    if (!cleaned.ok) {
      const failReport = {
        ...initialReport,
        ready: false,
        residual_cleanup: {
          detected: cleaned.remaining.length > 0,
          known_ledger_items: [],
          foreign_items_to_clear: cleaned.remaining,
          user_confirmed: userConfirmed,
        },
      };
      return {
        ok: false,
        code: 'temporarily_unavailable',
        text: cleaned.text,
        data: { ...failReport, ready: false, cleared: cleaned.cleared, remaining: cleaned.remaining, remaining_residuals: cleaned.remaining },
      };
    }

    // The devices were read again after the clearing and held nothing: the report of that state is the one of an empty scan.
    // The readings the call carried still stand: only the scan of what the devices hold is replaced by the one just made.
    const postReport = await runAutomationPrecheck({ ...engineInput, check_residuals: async () => [], residual_user_confirmed: true });
    return {
      ok: true,
      text: `What the user confirmed is cleared from the environment ${input.bed_id} (${cleaned.cleared.length}). The devices were read again and are clean.`,
      data: { ...postReport, cleared: cleaned.cleared, remaining: [] },
    };
  }

  /**
   * The progress of an onboarding belongs to the member who is onboarding: one record for each member and environment name. A name
   * another member used first, or an administrator's reset, never touches his record, and nobody reads or changes another member's.
   */
  async onboardingProgress(
    caller: CallerIdentity,
    input: { bed_id: string; action: 'get' | 'set' | 'reset'; current_step?: string; completed_step?: string; pending_steps?: string[]; step_data?: Record<string, unknown> },
  ): Promise<PlatformToolResult> {
    const existingBed = this.#beds.get(input.bed_id);
    if (existingBed && !this.isAuthorized(existingBed, caller)) {
      return { ok: false, code: 'permission_denied', text: formatCallErrorEnglish('permission_denied', `You may not read or write the onboarding progress of the environment ${input.bed_id}`) };
    }
    const key = memberKey(caller.user_id, input.bed_id);
    // A record that a backing hands back under his key but names somebody else is not his progress, and is not read as such.
    const stored = this.#onboarding.get(key) ?? (await this.#backing?.loadOnboarding?.(caller.user_id, input.bed_id)) ?? null;
    let current = stored !== null && stored.owner_id === caller.user_id && stored.bed_id === input.bed_id ? stored : null;
    if (input.action === 'reset') {
      current = {
        bed_id: input.bed_id,
        owner_id: caller.user_id,
        current_step: input.current_step ?? 'inventory',
        completed_steps: [],
        pending_steps: input.pending_steps ?? [],
        step_data: {},
        updated_at: this.#now().toISOString(),
      };
      this.#onboarding.set(key, current);
      await this.#backing?.saveOnboarding?.(current);
      await this.#keepAudit([this.#recordAudit('onboarding_progress', input.bed_id, caller.user_id, { action: 'reset' })]);
      return { ok: true, text: `The onboarding progress of the environment ${input.bed_id} is reset. It starts at ${said(current.current_step)}.`, data: { progress: current } };
    }
    if (input.action === 'set') {
      const completed = new Set(current?.completed_steps ?? []);
      if (input.completed_step) completed.add(input.completed_step);
      const pending = (input.pending_steps ?? current?.pending_steps ?? []).filter((s) => !completed.has(s));
      const nextStep = input.current_step ?? pending[0] ?? current?.current_step ?? 'completed';
      current = {
        bed_id: input.bed_id,
        owner_id: caller.user_id,
        current_step: nextStep,
        completed_steps: [...completed],
        pending_steps: pending,
        step_data: { ...(current?.step_data ?? {}), ...(input.step_data ?? {}) },
        updated_at: this.#now().toISOString(),
      };
      this.#onboarding.set(key, current);
      await this.#backing?.saveOnboarding?.(current);
      await this.#keepAudit([this.#recordAudit('onboarding_progress', input.bed_id, caller.user_id, { action: 'set', current_step: current.current_step, completed_steps: current.completed_steps })]);
      return { ok: true, text: `The onboarding progress of the environment ${input.bed_id} is saved. Done: ${current.completed_steps.map(said).join(', ') || 'nothing'}. Next step: ${said(current.current_step)}.`, data: { progress: current } };
    }
    if (!current) {
      return { ok: true, text: `There is no onboarding progress for the environment ${input.bed_id}. Start from the beginning.`, data: { progress: null } };
    }
    return {
      ok: true,
      text: `The environment ${input.bed_id}: done before: ${current.completed_steps.map(said).join(', ') || 'nothing'}. Go on with ${said(current.current_step)}. What is done is not repeated.`,
      data: { progress: current },
    };
  }

  async syncExternalAsync(bedId: string): Promise<void> {
    const bed = this.#beds.get(bedId);
    if (bed) await this.#backing?.syncBed?.(bed);
  }

  registerAsync(
    caller: CallerIdentity,
    input: Parameters<AutomationPlatformStore['register']>[1],
    /** What the host knows of the request: the address of the Hub the caller's client used, for an installation command. */
    context: { origin?: string } = {},
  ): Promise<PlatformToolResult> {
    return this.#inTurn(input.inventory.bed_id, () => this.#registerInTurn(caller, input, context));
  }

  async #registerInTurn(caller: CallerIdentity, input: Parameters<AutomationPlatformStore['register']>[1], context: { origin?: string }): Promise<PlatformToolResult> {
    const existingBefore = this.#beds.get(input.inventory.bed_id);
    const mark = this.#audit.length;
    const out = this.register(caller, input);
    const made = this.#audit.slice(mark);
    if (!out.ok) return out;
    const undo = (): void => {
      if (existingBefore) this.#beds.set(input.inventory.bed_id, existingBefore);
      else this.#beds.delete(input.inventory.bed_id);
      this.#dropAudit(made);
    };
    const saved = this.#beds.get(input.inventory.bed_id)!;
    // Until the backing has registered the name, another call's look at the leases finds none for it: that is not an unregistration.
    this.#registrationsInFlight += 1;
    this.#registrationEpoch += 1;
    try {
      if (this.#backing?.onRegister) {
        const reg = await this.#backing.onRegister({ bed: saved, owner: caller, ...(context.origin === undefined ? {} : { origin: context.origin }) });
        if (!reg.ok) {
          undo();
          return reg.code === undefined
            ? { ok: false, code: 'permission_denied', text: formatCallErrorEnglish('permission_denied', reg.message) }
            : { ok: false, code: reg.code, text: reg.message };
        }
        // The registration stands either way; the member is told whether on-device verification is bound for it, and what is missing if not.
        if (reg.verification !== undefined && out.ok) {
          out.text += `\n${reg.verification.said}`;
          out.data = { ...out.data, on_device_verification: { bound: reg.verification.bound, said: reg.verification.said, ...(reg.verification.install === undefined ? {} : { install: reg.verification.install }) } };
        }
      }
      await this.#backing?.syncBed?.(saved);
    } catch (error) {
      undo();
      throw error;
    } finally {
      this.#registrationsInFlight -= 1;
      this.#registrationEpoch += 1;
    }
    await this.#keepAudit(made);
    return out;
  }

  /**
   * Hands in the receipt of an installation of the verification program on the jump host of an environment: the Hub checks the
   * program at that address, registers it and binds the environment to it with the inventory it is registered with.
   */
  programAsync(caller: CallerIdentity, input: { bed_id: string; endpoint: string; certificate_sha256: string }): Promise<PlatformToolResult> {
    return this.#inTurn(input.bed_id, () => this.#programInTurn(caller, input));
  }

  async #programInTurn(caller: CallerIdentity, input: { bed_id: string; endpoint: string; certificate_sha256: string }): Promise<PlatformToolResult> {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: formatCallErrorEnglish('not_found', `There is no environment ${quoted(input.bed_id.slice(0, 40))}`, 'Register it with bed/register first') };
    if (bed.owner.user_id !== caller.user_id && !caller.is_admin) return { ok: false, code: 'permission_denied', text: formatCallErrorEnglish('permission_denied', `Only the owner of its registration or an administrator may register the verification program of the environment ${input.bed_id}`, 'Ask its owner') };
    if (bed.known !== undefined) return { ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', `The environment ${input.bed_id} was registered by an administrator, who registers its verification program too`, 'Ask an administrator') };
    if (this.#backing?.onProgram === undefined) return { ok: false, code: 'temporarily_unavailable', text: formatCallErrorEnglish('temporarily_unavailable', 'The component is not connected to a Hub here, so no verification program can be registered', 'An administrator checks that the Hub hosts the component') };
    const out = await this.#backing.onProgram({ bed, owner: caller, endpoint: input.endpoint, certificateSha256: input.certificate_sha256 });
    if (!out.ok) return { ok: false, code: out.code ?? 'permission_denied', text: out.message };
    // The address of the program is kept with the environment once the program is registered: it is what the environment's list
    // shows. (Registering the environment again with another address still binds this program: the Hub finds it by the environment.)
    if (out.endpoint !== undefined && out.endpoint !== bed.inventory.gateway_endpoint) {
      bed.inventory.gateway_endpoint = out.endpoint;
      await this.#backing.syncBed?.(bed);
    }
    return { ok: true, text: out.said, data: { bed_id: input.bed_id, on_device_verification: { bound: out.bound, said: out.said } } };
  }

  shareAsync(
    caller: CallerIdentity,
    input: { bed_id: string; target_kind?: 'user' | 'team'; target_id: string; op: KnowledgeGrantAction },
  ): Promise<PlatformToolResult> {
    return this.#inTurn(input.bed_id, () => this.#shareInTurn(caller, input));
  }

  async #shareInTurn(caller: CallerIdentity, input: { bed_id: string; target_kind?: 'user' | 'team'; target_id: string; op: KnowledgeGrantAction }): Promise<PlatformToolResult> {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: noEnvironment(input.bed_id) };
    // Who may change the shares is settled before anybody's account is looked up.
    if (bed.owner.user_id !== caller.user_id && !caller.is_admin) return this.share(caller, { bed_id: input.bed_id, target_kind: input.target_kind ?? 'user', target_id: input.target_id, op: input.op });
    let target: { kind: 'user' | 'team'; id: string; name: string } = { kind: input.target_kind ?? 'user', id: input.target_id, name: input.target_id };
    if (this.#backing?.resolveTarget !== undefined) {
      const found = await this.#backing.resolveTarget({ caller, ...(input.target_kind === undefined ? {} : { kind: input.target_kind }), text: input.target_id });
      if (!found.ok) return { ok: false, code: found.code, text: found.message };
      target = found;
    }
    let note: string | undefined;
    if (this.#backing?.onShare !== undefined) {
      const carried = await this.#backing.onShare({ bed, caller, kind: target.kind, id: target.id, op: input.op });
      if (!carried.ok) return { ok: false, code: carried.code ?? 'permission_denied', text: carried.message };
      note = carried.note;
    }
    const mark = this.#audit.length;
    const out = this.share(caller, { bed_id: input.bed_id, target_kind: target.kind, target_id: target.id, op: input.op });
    const made = this.#audit.slice(mark);
    if (!out.ok) return out;
    try {
      await this.syncExternalAsync(input.bed_id);
    } catch (error) {
      this.#dropAudit(made);
      throw error;
    }
    await this.#keepAudit(made);
    return {
      ...out,
      text: `The environment ${input.bed_id} is ${input.op === 'grant' ? 'shared' : 'no longer shared'} with the ${target.kind} ${quoted(target.name)}.${note === undefined ? '' : `\n${note}`}`,
      data: { ...out.data, target: { kind: target.kind, id: target.id, name: target.name } },
    };
  }

  /**
   * What the devices under test of a member's environment show now, as a recheck takes it (decision 223): the build each reports and the
   * interfaces its registration holds after the reading, with the kept echoes they rest on. Null when the Hub could not read them. An
   * address read that lies in no registered network is not written, nor are addresses that would leave the environment without an
   * inventory document: the operator's log says which and why, and so do the notes a recheck answers with, as it does of a line
   * that was not read.
   */
  async #readDevices(bed: StoredBedRecord, caller: CallerIdentity): Promise<Required<Pick<RecheckProbeSnapshot, 'devices' | 'sources' | 'unread' | 'unwritten' | 'notes'>> | null> {
    const read = await this.#backing?.readDevices?.({ bed, caller }) ?? null;
    if (read === null) return null;
    const devices: NonNullable<RecheckProbeSnapshot['devices']> = [];
    const sources: string[] = [];
    const unread: string[] = [];
    const unwritten: string[] = [];
    const notes: string[] = [];
    for (const reading of read) {
      const device = bed.inventory.devices.find((one) => one.name === reading.name);
      if (device === undefined) continue;
      // A line nothing was extracted from was not read: the device is named, and nothing is said of that line but that.
      const noBuild = reading.build === null && device.dispatch_target;
      if (noBuild || reading.addresses === null) {
        unread.push(device.name);
        notes.push(`${device.name}: ${noBuild && reading.addresses === null ? 'it' : noBuild ? 'its build' : 'its interface addresses'} could not be read this time, so this was not checked`);
      }
      if (reading.build === null && reading.addresses === null) continue;
      const after = reading.addresses === null ? null : interfacesAfter(device, reading.addresses, bed.inventory);
      if (after !== null && 'unplaced' in after) {
        const said = `${device.name}: the addresses ${after.unplaced.join(', ')} are in no registered network segment, so they were not written into the registration`;
        unwritten.push(device.name);
        notes.push(said);
        this.#log?.(`环境 ${bed.inventory.bed_id} 的设备上读到的地址没有写进登记：“${said}”`);
      }
      devices.push({
        name: device.name,
        management_ip: device.management_ip,
        reachable: true,
        // The build a device runs is kept for a device under test only: what another device prints for the version line is not one.
        ...(reading.build === null || !device.dispatch_target ? {} : { installed_build: reading.build }),
        ...(after !== null && 'interfaces' in after ? { interfaces: after.interfaces } : {}),
      });
      sources.push(...(reading.references ?? []));
    }
    // The addresses read must still make the document a booking reads (an address on two devices, too many on one): where they would
    // not, none of them is written and the operator's log says why. The builds are no part of that document.
    if (devices.some((one) => one.interfaces !== undefined)) {
      const built = inventoryDocumentOf({ ...bed.inventory, devices: bed.inventory.devices.map((device) => ({ ...device, interfaces: devices.find((one) => one.name === device.name)?.interfaces ?? device.interfaces })) });
      if (!built.ok) {
        const said = `The interface addresses that were read make no valid inventory, so they were not written into the registration. ${built.message}`;
        for (const one of devices) {
          if (one.interfaces === undefined) continue;
          unwritten.push(one.name);
          delete one.interfaces;
        }
        notes.push(said);
        this.#log?.(`环境 ${bed.inventory.bed_id} 的设备上读到的地址没有写进登记：“${said}”`);
      }
    }
    return { devices, sources, unread, unwritten, notes };
  }

  /**
   * Before a member's environment is taken, what its devices under test show now is written into its registration (decision 223): the
   * booking, and the compile that follows it, read the inventory as the devices are and not as somebody once typed it. A reading that
   * could not be made changes nothing and stops nothing: the booking looks at the build itself, unless the program did not answer a
   * moment ago, and the check before a dispatch compares the addresses. A reading that shows what is registered is not recorded as
   * something done.
   */
  async #followDevices(bed: StoredBedRecord, caller: CallerIdentity): Promise<void> {
    const read = await this.#readDevices(bed, caller);
    if (read === null || read.devices.length === 0) return;
    const before = structuredClone(bed.inventory);
    const mark = this.#audit.length;
    const out = this.recheck(caller, { bed_id: bed.inventory.bed_id, probe: { devices: read.devices, sources: read.sources } });
    const made = this.#audit.slice(mark);
    if (!out.ok || out.data.updates_applied !== true) {
      this.#dropAudit(made);
      // The devices differ from the registration and it was not rewritten (somebody else's activity on the environment, for one): the
      // booking goes on with the registration as it is, and the operator's log says why.
      if (!out.ok) this.#log?.(`环境 ${bed.inventory.bed_id} 预订前读到的设备与登记不一样，登记没有改：“${out.text}”`);
      return;
    }
    try {
      await this.#backing?.syncBed?.(bed);
    } catch (error) {
      bed.inventory = before;
      this.#dropAudit(made);
      throw error;
    }
    await this.#keepAudit(made);
  }

  acquireAsync(
    caller: CallerIdentity,
    input: Parameters<AutomationPlatformStore['acquire']>[1],
  ): Promise<PlatformToolResult> {
    const book = () => this.#acquireInTurn(caller, input);
    return this.#inTurn(input.bed_id, () => this.#backing?.withBookingReadings?.(book) ?? book());
  }

  async #acquireInTurn(caller: CallerIdentity, input: Parameters<AutomationPlatformStore['acquire']>[1]): Promise<PlatformToolResult> {
    if (input.booking_id !== undefined) {
      const problem = this.#backing?.bookingIdProblem?.(input.booking_id);
      if (problem !== undefined && problem !== null) return { ok: false, code: 'invalid_parameters', text: problem };
    }
    // Only an environment that is free is read: under somebody's booking a reading could take the gateway from his job.
    const free = this.#beds.get(input.bed_id);
    if (free !== undefined && free.occupancy === null && this.isAuthorized(free, caller)) await this.#followDevices(free, caller);
    const prevOcc = this.#beds.get(input.bed_id)?.occupancy ?? null;
    const mark = this.#audit.length;
    const out = this.acquire(caller, input);
    const made = this.#audit.slice(mark);
    if (!out.ok) return out;
    // His own booking handed back: nothing was taken, so the Hub is asked for no run and no lease and nothing is recorded as done. A booking
    // taken before the environment was bound comes back with the note that a compile cannot use it: booking again returns this same number.
    if (out.data.already_held === true) {
      const held = this.#beds.get(input.bed_id), note = held === undefined ? '' : await this.#backing?.heldBookingNote?.({ bed: held }) ?? '';
      return note === '' ? out : { ...out, text: out.text + note };
    }
    const bed = this.#beds.get(input.bed_id)!;
    const bookingId = String((out.data as { booking_id: string }).booking_id);
    if (this.#backing?.onAcquire) {
      const holder = bed.occupancy!;
      let leased: Awaited<ReturnType<NonNullable<AutomationPlatformBacking['onAcquire']>>>;
      try {
        leased = await this.#backing.onAcquire({ bed, caller, bookingId });
      } catch (error) {
        bed.occupancy = prevOcc;
        this.#dropAudit(made);
        throw error;
      }
      if (!leased.ok) {
        bed.occupancy = prevOcc;
        this.#dropAudit(made);
        return { ok: false, code: leased.code ?? 'occupied', text: leased.message };
      }
      // A concurrent list can read the still-free leases while the booking commits. The backing's receipt establishes the holder.
      bed.occupancy = { ...holder, booking_id: leased.bookingId ?? bookingId };
      if (leased.bookingId !== undefined && leased.bookingId !== bookingId) {
        for (const entry of made) if (entry.detail.booking_id === bookingId) entry.detail = { ...entry.detail, booking_id: leased.bookingId };
        await this.#saveHolder(bed);
        await this.#keepAudit(made);
        return { ...out, text: out.text.replaceAll(bookingId, leased.bookingId), data: { ...out.data, booking_id: leased.bookingId } };
      }
    }
    await this.#saveHolder(bed);
    await this.#keepAudit(made);
    return out;
  }

  async releaseAsync(
    caller: CallerIdentity,
    input: Parameters<AutomationPlatformStore['release']>[1],
  ): Promise<PlatformToolResult> {
    await this.#askActiveJobs(input.bed_id);
    const prevOcc = this.#beds.get(input.bed_id)?.occupancy ?? null;
    const mark = this.#audit.length;
    const out = this.release(caller, input);
    const made = this.#audit.slice(mark);
    if (!out.ok) return out;
    const bed = this.#beds.get(input.bed_id)!;
    if (prevOcc === null) {
      const letGo = await this.#letGoOfAddresses(caller, input);
      if (letGo !== null) return letGo;
    }
    if (prevOcc && this.#backing?.onRelease) {
      let released: Awaited<ReturnType<NonNullable<AutomationPlatformBacking['onRelease']>>>;
      try {
        released = await this.#backing.onRelease({ bed, caller, bookingId: prevOcc.booking_id });
      } catch (error) {
        bed.occupancy = prevOcc;
        this.#dropAudit(made);
        throw error;
      }
      if (!released.ok) {
        bed.occupancy = prevOcc;
        this.#dropAudit(made);
        return { ok: false, code: released.code ?? 'occupied', text: released.message };
      }
    }
    await this.#saveHolder(bed);
    await this.#keepAudit(made);
    return out;
  }

  /**
   * Nobody holds the environment, so the caller holds no booking of it. What he may still hold are addresses of its segments: no booking
   * owns them and the release of a booking does not end one that a later run took, so the environment shows free while they stay held.
   * They are his own to let go. Null when he holds none, or when nothing here knows addresses: the answer is then the free one.
   */
  async #letGoOfAddresses(caller: CallerIdentity, input: Parameters<AutomationPlatformStore['release']>[1]): Promise<PlatformToolResult | null> {
    const bed = this.#beds.get(input.bed_id);
    if (bed === undefined || this.#backing?.onReleaseAddresses === undefined) return null;
    const done = await this.#backing.onReleaseAddresses({ bed, caller, ...(input.booking_id === undefined ? {} : { bookingId: input.booking_id }) });
    const ended = done.addresses ?? [];
    // What ended is in what was done even when the call stopped before the rest: it cannot be taken back.
    if (ended.length > 0) await this.#keepAudit([this.#recordAudit('release_addresses', input.bed_id, caller.user_id, { addresses: ended })]);
    const named = ended.join(', ');
    if (!done.ok) {
      return {
        ok: false,
        code: done.code ?? 'occupied',
        text: ended.length > 0 ? `${done.message} Addresses that are released: ${named}.` : done.message,
        ...(ended.length > 0 ? { data: { released_addresses: ended } } : {}),
      };
    }
    if (ended.length === 0) return null;
    return {
      ok: true,
      text: `The environment ${input.bed_id} has no booking. Your addresses in it are released (${ended.length}): ${named}.`,
      data: { bed_id: input.bed_id, released: false, released_addresses: ended },
    };
  }

  async forceReleaseAsync(
    caller: CallerIdentity,
    input: Parameters<AutomationPlatformStore['forceRelease']>[1],
  ): Promise<PlatformToolResult> {
    await this.#askActiveJobs(input.bed_id);
    const prevOcc = this.#beds.get(input.bed_id)?.occupancy ?? null;
    const mark = this.#audit.length;
    const toldKey = this.#toldKey(caller.user_id, input.bed_id, 'force_release');
    const toldBefore = this.#told.get(toldKey);
    const out = this.forceRelease(caller, input);
    const made = this.#audit.slice(mark);
    if (!out.ok) return out;
    const bed = this.#beds.get(input.bed_id)!;
    if (prevOcc && this.#backing?.onForceRelease) {
      let forced: Awaited<ReturnType<NonNullable<AutomationPlatformBacking['onForceRelease']>>>;
      try {
        forced = await this.#backing.onForceRelease({ bed, caller, reason: input.reason });
      } catch (error) {
        bed.occupancy = prevOcc;
        this.#dropAudit(made);
        if (toldBefore !== undefined) this.#told.set(toldKey, toldBefore);
        throw error;
      }
      if (!forced.ok) {
        bed.occupancy = prevOcc;
        this.#dropAudit(made);
        if (toldBefore !== undefined) this.#told.set(toldKey, toldBefore);
        return { ok: false, code: forced.code ?? 'occupied', text: forced.message };
      }
    }
    await this.#saveHolder(bed);
    await this.#keepAudit(made);
    return out;
  }

  /**
   * Unregisters an environment and has the backing take it out of the Hub, in the turn of its name. When the backing refuses or
   * fails, the environment is on the list again and nothing is recorded as done; if what the Hub had made for it was dissolved by
   * then, it is listed as nobody's but its owner's, which is what is true of it.
   */
  unregisterAsync(caller: CallerIdentity, input: Parameters<AutomationPlatformStore['unregister']>[1]): Promise<PlatformToolResult> {
    return this.#inTurn(input.bed_id, () => this.#unregisterInTurn(caller, input));
  }

  async #unregisterInTurn(caller: CallerIdentity, input: Parameters<AutomationPlatformStore['unregister']>[1]): Promise<PlatformToolResult> {
    const before = this.#beds.get(input.bed_id);
    const mark = this.#audit.length;
    const out = this.unregister(caller, input);
    const made = this.#audit.slice(mark);
    if (!out.ok || before === undefined) return out;
    const restore = (): void => {
      this.#beds.set(input.bed_id, before);
      this.#dropAudit(made);
    };
    if (this.#backing?.onUnregister) {
      let carried: Awaited<ReturnType<NonNullable<AutomationPlatformBacking['onUnregister']>>>;
      try {
        carried = await this.#backing.onUnregister({ bed: before, caller, reason: input.reason });
      } catch (error) {
        restore();
        this.#log?.(`自动化平台组件：环境 ${input.bed_id} 的注销中途出错，列表按原样恢复：${error instanceof Error ? error.name : 'Error'}`);
        throw error;
      }
      if (!carried.ok) {
        restore();
        if (carried.dissolved === true) {
          // Its executor is disabled and taken back from everybody but its owner: the shares the store keeps for an environment no
          // executor covers would hand it to them again.
          before.shared_users = [];
          before.shared_teams = [];
          before.visibility = 'owner_only';
          await this.#backing.syncBed?.(before);
        }
        return { ok: false, code: carried.code ?? 'occupied', text: carried.message };
      }
      if (carried.note !== undefined) out.text += carried.note;
    }
    // What members were told about this environment was told of the registration that is gone.
    for (const told of [this.#told, this.#disclosed]) {
      for (const key of [...told.keys()]) {
        if ((JSON.parse(key) as unknown[])[1] === input.bed_id) told.delete(key);
      }
    }
    await this.#keepAudit(made);
    return out;
  }

  recheckAsync(
    caller: CallerIdentity,
    given: Parameters<AutomationPlatformStore['recheck']>[1],
  ): Promise<PlatformToolResult> {
    return this.#inTurn(given.bed_id, () => this.#recheckInTurn(caller, given));
  }

  async #recheckInTurn(caller: CallerIdentity, given: Parameters<AutomationPlatformStore['recheck']>[1]): Promise<PlatformToolResult> {
    // With no observation of the devices handed in, the Hub reads the devices under test itself where it can (decision 223): on an
    // environment that is free or that the caller holds, never under somebody else's booking.
    // What says where a reading comes from and what was left unread is the Hub's to write, never a caller's; and the Hub's reading is of
    // the devices under test only, so it is never the whole list a caller's replace_devices would make of it.
    const { sources: _sources, unread: _unread, unwritten: _unwritten, notes: _notes, ...handed } = given.probe ?? {};
    let input: Parameters<AutomationPlatformStore['recheck']>[1] = { bed_id: given.bed_id, probe: handed };
    const bed = this.#beds.get(given.bed_id);
    if (handed.devices === undefined && bed !== undefined && this.isAuthorized(bed, caller) && (bed.occupancy === null || bed.occupancy.holder_id === caller.user_id)) {
      const read = await this.#readDevices(bed, caller);
      if (read !== null) {
        const { replace_devices: _replace, ...kept } = handed;
        input = { bed_id: given.bed_id, probe: { ...kept, ...read } };
      }
    }
    const mark = this.#audit.length;
    const out = this.recheck(caller, input);
    const made = this.#audit.slice(mark);
    if (!out.ok) return out;
    try {
      await this.syncExternalAsync(input.bed_id);
    } catch (error) {
      this.#dropAudit(made);
      throw error;
    }
    await this.#keepAudit(made);
    return out;
  }

  async upgrade(
    caller: CallerIdentity,
    input: {
      bed_id: string;
      target_build: string;
      confirmed?: boolean;
      /** The plan the first answer named: what an install that is not the member's to decide goes ahead on. */
      plan?: string;
      multi_version_switch?: boolean;
      require_confirmation?: boolean;
      versionClient: VersionServerClient;
      executor: UpgradeExecutorHooks;
      onPreUpgradeDisclosure?: (info: { bed_id: string; target_build: string; estimated_install_seconds: number; disclosure: string }) => void;
    },
  ): Promise<PlatformToolResult<{ upgrade: VersionUpgradeResult; estimated_install_seconds?: number; confirmation_required?: boolean; plan?: string }>> {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: noEnvironment(input.bed_id) };
    if (!this.isAuthorized(bed, caller)) {
      return { ok: false, code: 'permission_denied', text: noRight('upgrade', input.bed_id, bed.owner.display_name) };
    }
    if (bed.occupancy !== null && bed.occupancy.holder_id !== caller.user_id) {
      const occ = this.#occupancyView(bed)!;
      return {
        ok: false,
        code: 'occupied',
        text: formatCallErrorEnglish('occupied', `The environment ${input.bed_id} is in use by ${quoted(occ.holder)} since ${localMinute(occ.since)} (${occ.duration_seconds} seconds), and its build is not changed while another user holds it`, 'Wait until it is released, or agree with the holder'),
      };
    }
    const upgradeTargets = bed.inventory.devices
      .filter((d) => d.dispatch_target)
      .map((d) => ({ device: d.name, current_build: d.installed_build ?? null, ...(d.model ? { model: d.model } : {}) }));

    // Installing changes the devices, and it is done on what the member was told: how long it takes and which devices it changes. A
    // call goes ahead only when this same member got that answer for this environment and this install; otherwise the answer to the call
    // is the disclosure and no device is touched. Whose decision the install is makes the rest: switching between versions on an
    // environment that runs several is the member's to decide, and needs his confirmation; putting the build that is to be tested on
    // devices that do not have it is not (Circle does it by itself once he was told how long it takes), and goes ahead on the plan the
    // first answer named, which claims no confirmation of his. His confirmation is taken there too.
    const changing = upgradeTargets.filter((d) => d.current_build !== input.target_build);
    const plan = JSON.stringify([input.target_build, changing.map((d) => [d.device, d.current_build])]);
    const planId = createHash('sha256').update(JSON.stringify([caller.user_id, input.bed_id, plan])).digest('hex').slice(0, 16);
    const toldKey = this.#toldKey(caller.user_id, input.bed_id, 'upgrade');
    const shownBefore = this.#told.get(toldKey);
    const hisDecision = input.multi_version_switch === true || input.require_confirmation === true || this.#switchesVersion(input.bed_id, input.target_build);
    const goesAhead = shownBefore === plan && (input.confirmed === true || (!hisDecision && input.plan === planId));
    // What he agreed to is spent as the install starts, not when it ends: a second call that arrives while it runs is told again and
    // is not let through on the same confirmation.
    if (goesAhead) this.#told.delete(toldKey);

    const result = await executeBedVersionUpgrade({
      client: input.versionClient,
      bed_id: input.bed_id,
      target_build: input.target_build,
      devices: upgradeTargets,
      executor: input.executor,
      confirmed: goesAhead,
      multi_version_switch: input.multi_version_switch,
      require_confirmation: input.require_confirmation,
      onPreUpgradeDisclosure: input.onPreUpgradeDisclosure,
    });

    if (result.awaiting_confirmation) {
      // Telling him is not a thing that was done to the environment, so it is not in what was done.
      this.#told.set(toldKey, plan);
      const lead =
        input.confirmed === true
          ? shownBefore === undefined
            ? 'The call says that the user confirmed, and the user was not told yet how long the install takes and which devices it changes, so nothing was installed. '
            : 'The user confirmed for an earlier install, and this one is another, so nothing was installed. '
          : input.plan === undefined
            ? ''
            : hisDecision
              ? 'A change between versions needs the confirmation of the user. The plan alone is not enough, so nothing was installed. '
              : shownBefore === undefined
                ? 'The call brings a plan, and the user was not told yet how long the install takes and which devices it changes, so nothing was installed. '
                : 'The plan of the call is not the one of this install, so nothing was installed. ';
      const changes =
        changing.length === 0
          ? ''
          : ` It changes these devices: ${changing.map((d) => `${d.device} (now ${d.current_build ?? 'unknown'})`).join(', ')}. After it they have ${input.target_build}. No other device is touched.`;
      const next = hisDecision
        ? ' The user decides on a change between versions: tell the user this and ask whether to install. When the user confirms, call again with confirmed=true.'
        : ` This install needs no confirmation: tell the user how long it takes, then call again with plan="${planId}". Only then it starts.`;
      return {
        ok: true,
        text: `${lead}${result.estimated_display}${changes}${next}`,
        data: {
          upgrade: result,
          estimated_install_seconds: result.estimated_install_seconds,
          confirmation_required: true,
          ...(hisDecision ? {} : { plan: planId }),
        },
      };
    }

    if (result.ok) {
      for (const dev of bed.inventory.devices) {
        if (dev.dispatch_target) dev.installed_build = input.target_build;
      }
      const done = this.#recordAudit('upgrade', input.bed_id, caller.user_id, { target_build: input.target_build, status: 'succeeded' });
      await this.#backing?.syncBed?.(bed);
      await this.#keepAudit([done]);
      return { ok: true, text: `The environment ${input.bed_id} has the build ${input.target_build} now.`, data: { upgrade: result } };
    }
    await this.#keepAudit([this.#recordAudit('upgrade', input.bed_id, caller.user_id, {
      target_build: input.target_build,
      status: result.status,
      failed_step: result.failed_step,
      failed_device: result.failed_device,
    })]);
    const baseText = result.error_text ?? formatCallErrorEnglish('temporarily_unavailable', `The install of ${input.target_build} on the environment ${input.bed_id} did not finish`);
    const recoveryNote = result.recoverable_state?.summary;
    const stateOfDevices = recoveryNote && !baseText.includes(recoveryNote) ? ` ${recoveryNote}` : '';
    // Where it failed, what state the devices are in, and whom to turn to: a failed install waits for somebody else (the devices are
    // physical), and the member is told who that is. A build the version server does not have is the administrator's to put right.
    const deviceStages = result.stages.filter((s) => !VERSION_SERVER_STAGES.includes(s.step));
    const failedOnDevice = result.failed_step !== undefined && !VERSION_SERVER_STAGES.includes(result.failed_step);
    const installedBefore = changing.filter((d) => deviceStages.some((s) => s.device === d.device && s.step === 'reboot_and_probe_version' && s.outcome === 'done')).length;
    const notTouched = changing.filter((d) => !deviceStages.some((s) => s.device === d.device)).length;
    const others = [
      installedBefore > 0 ? `${countOf(installedBefore, 'device')} before it ${installedBefore === 1 ? 'has' : 'have'} ${input.target_build} already, and the registration does not say so yet` : '',
      failedOnDevice && notTouched > 0 ? `${countOf(notTouched, 'device')} after it ${notTouched === 1 ? 'was' : 'were'} not touched` : '',
    ].filter((part) => part !== '');
    const whom = failedOnDevice
      ? ` A person has to restore the device. Next: Ask the owner of the environment ${quoted(bed.owner.display_name)} or an administrator.`
      : ' No device was changed. Next: An administrator checks this build on the version server.';
    return {
      ok: false,
      code: 'temporarily_unavailable',
      text: `${baseText}${stateOfDevices}${others.map((other) => ` ${other}.`).join('')}${whom}`,
      data: { upgrade: result },
    };
  }
}
