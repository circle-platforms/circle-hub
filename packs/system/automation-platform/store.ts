// Core stateful service & policy logic for the generic automation-platform MCP server.
import { createHash } from 'node:crypto';
import { executeBedVersionUpgrade, type UpgradeExecutorHooks, type UpgradeStageName, type VersionServerClient, type VersionUpgradeResult } from '../version-server/api.ts';
import { formatCallError } from '../../../contracts/generated/protocol.ts';
import {
  executeResidualCleanupWithRecheck,
  formatAutomationPrecheckReport,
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

const RECHECK_FIELD_ZH: Readonly<Record<string, string>> = {
  rules_identity_sha256: '网关规则身份',
  management_ip: '管理地址',
  installed_build: '已安装版本',
  model: '设备型号',
  role: '设备角色',
  interfaces: '接口地址',
  device: '设备登记',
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
const unknownTitles = (findings: readonly PrecheckFinding[]): string[] => [...new Set(findings.filter((f) => f.unknown_from_checker_error === true).map((f) => f.title_zh))];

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
          const actualModels = sameRole.map((d) => d.model ?? '未标型号').join('、') || '无';
          missingDevices.push(`${role} 型号 ${requiredModel}（需要 ${count} 台，现有匹配 ${matching.length} 台，当前型号：${actualModels}）`);
        } else {
          missingDevices.push(`${role}（需要 ${count} 台，现有 ${matching.length} 台）`);
        }
      }
    }
    for (const req of need.device_models ?? []) {
      const count = req.count ?? 1;
      const matching = bed.inventory.devices.filter((d) => d.role === req.role && d.model === req.model);
      if (matching.length < count) {
        missingDevices.push(`${req.role} 型号 ${req.model}（需要 ${count} 台，现有 ${matching.length} 台）`);
      }
    }
    if (need.devices === undefined) {
      for (const [role, requiredModel] of Object.entries(need.models ?? {})) {
        const matching = bed.inventory.devices.filter((d) => d.role === role && d.model === requiredModel);
        if (matching.length === 0) missingDevices.push(`${role} 型号 ${requiredModel}（需要至少 1 台）`);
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
        text: `无权限：当前账户（${caller.display_name}）尚未获授权任何可用的测试环境。请自建登记环境，或联系环境主人分享 / Hub 管理员分配。`,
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
    let summaryText = `匹配到授权环境 ${outBeds.length} 套，其中当前空闲且能力符合 ${availableFree.length} 套`;
    if (ownBookings.length > 0) summaryText += `；${ownBookingsText(ownBookings, leaseOnly)}`;
    if (need.target_build !== undefined) {
      summaryText += `\n目标构建 ${JSON.stringify(need.target_build)}。以下按登记构建核对，未现场读取。`;
      for (const bed of outBeds) {
        const readings = bed.build_checks?.map(row => row.matched === null
          ? `${row.device} 未登记构建`
          : `${row.device} 登记为 ${JSON.stringify(row.installed_build)}，${row.matched ? '匹配' : '不匹配'}`);
        summaryText += `\n${bed.bed_id} ${bed.eligible ? '符合本次需求' : '不符合本次需求'}。${readings?.join('。') || '没有被测设备'}。`;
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
      const details = heldByOthers.map((o) => `${o.bed_id} 由 ${o.holder} 自 ${localMinute(o.since)} 起占用（已持续 ${o.duration_seconds} 秒）`).join('；');
      summaryText += `；占用明细（无排队）：${details}`;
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
      const occ = existing.occupancy === null ? '' : mayUse ? `（正由 ${existing.occupancy.holder_display} 自 ${localMinute(existing.occupancy.since)} 起占用）` : `（现在由 ${existing.occupancy.holder_display} 占着）`;
      return {
        ok: false,
        code: 'permission_denied',
        text: `无权限：测试环境 ${input.inventory.bed_id} 已归属 ${existing.owner.display_name}${occ}，无论当前审批设置如何都必须停下。请联系原主人分享或由管理员检查归属，不要覆盖冒领。`,
      };
    }
    if (existing?.occupancy !== null && existing?.occupancy !== undefined && existing.occupancy.holder_id !== caller.user_id) {
      // An environment the Hub knows that is not given to him: he may not register it and is not told more of it than a refusal tells.
      if (!mayUse) {
        return {
          ok: false,
          code: 'permission_denied',
          text: formatCallError(
            'permission_denied',
            `测试环境 ${input.inventory.bed_id} 不是当前账户的（${this.#whoseAndWhoHolds(existing)}），也没有分配给当前账户，不能登记到当前账户名下`,
            '请联系环境主人分享或请 Hub 管理员分配；要登记自己的环境，请换一个环境名',
          ),
        };
      }
      return {
        ok: false,
        code: 'occupied',
        text: `已被占用：测试环境 ${input.inventory.bed_id} 当前由 ${existing.occupancy.holder_display} 自 ${localMinute(existing.occupancy.since)} 起占用。请确认释放后再重新登记。`,
      };
    }

    const foreign = input.foreign_activity ?? [];
    if (foreign.length > 0 && input.foreign_activity_confirmed !== true) {
      return {
        ok: false,
        code: 'occupied',
        text: `已被占用：环境 ${input.inventory.bed_id} 检测到非本系统活动（${foreign.join('；')}），已停下且未修改他人环境。请向用户原样披露上述活动，经明确确认后再重试登记。`,
        data: { foreign_activity: foreign, confirmation_required: true },
      };
    }

    const diffs: string[] = [];
    for (const [role, expectedCount] of Object.entries(input.expected_devices ?? {})) {
      const actual = input.inventory.devices.filter((d) => d.role === role).length;
      if (actual !== expectedCount) diffs.push(`${role}：需求 ${expectedCount} 台，实际探测 ${actual} 台`);
    }
    if (diffs.length > 0 && input.topology_diff_confirmed !== true) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: `参数无效：环境 ${input.inventory.bed_id} 探测拓扑与需求存在差异（${diffs.join('；')}）。请向用户列出差异决定按现状登记（带 topology_diff_confirmed=true）还是补齐设备。`,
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
      text: `已将测试环境 ${input.inventory.bed_id} 登记到 ${caller.display_name} 名下（当前可见范围：${record.visibility === 'owner_only' ? '仅本人可用' : '已分享'}）`,
      data: { bed_id: input.inventory.bed_id, owner: record.owner, visibility: record.visibility, diffs },
    };
  }

  share(caller: CallerIdentity, input: { bed_id: string; target_kind: 'user' | 'team'; target_id: string; op: KnowledgeGrantAction }): PlatformToolResult {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) {
      return { ok: false, code: 'not_found', text: `不存在：自动化平台未找到环境 ${input.bed_id}。请检查环境编号后重试。` };
    }
    if (bed.owner.user_id !== caller.user_id && !caller.is_admin) {
      return {
        ok: false,
        code: 'permission_denied',
        text: `无权限：只有环境主人 ${bed.owner.display_name} 或 Hub 管理员可以修改环境 ${input.bed_id} 的分享授权。请由主人或管理员操作。`,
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
      text: `${input.op === 'grant' ? '已授权' : '已撤回'} ${input.target_kind}:${input.target_id} 使用环境 ${input.bed_id}`,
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
      return { ok: false, code: 'not_found', text: `不存在：自动化平台未找到环境 ${input.bed_id}。请先用 bed/list 检查可用环境后再预订。` };
    }
    if (!this.isAuthorized(bed, caller)) {
      return {
        ok: false,
        code: 'permission_denied',
        text: `无权限：当前账户未获授权使用环境 ${input.bed_id}（${this.#whoseAndWhoHolds(bed)}）。请联系环境主人分享或请 Hub 管理员分配使用权限。`,
      };
    }
    // A member who already holds the environment does not find it taken: the booking is his, and it is handed back below.
    const own = this.#holdsBooking(bed, caller) ? bed.occupancy : null;
    if (bed.occupancy !== null && own === null) {
      const occ = this.#occupancyView(bed)!;
      return {
        ok: false,
        code: 'occupied',
        text: `已被占用：环境 ${input.bed_id} 当前由 ${occ.holder} 自 ${localMinute(occ.since)} 起占用（已持续 ${occ.duration_seconds} 秒），未设排队。请等待其释放，或经用户确认后执行 bed/force_release。`,
        data: { bed_id: input.bed_id, occupancy: occ },
      };
    }
    if (own !== null && input.booking_id !== undefined && input.booking_id !== own.booking_id) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: formatCallError('invalid_parameters', `写的预订号 ${input.booking_id} 不是当前账户现在预订着环境 ${input.bed_id} 的那一份（${own.booking_id}）`, '要沿用现在的预订，不用写预订号'),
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
            .map(row => `${row.device}（登记构建 ${row.installed_build ?? '未知'}）`).join('、');
          parts.push(`未能确认所有被测设备符合目标构建 ${mergedNeed.target_build}，${missing || '没有被测设备'}`);
        }
        if (evaluated.missingServices.length) parts.push('缺少服务或文件声明 ' + evaluated.missingServices.join('、'));
        if (evaluated.missingDevices.length > 0) parts.push(`缺少设备/能力：${evaluated.missingDevices.join('、')}`);
        if (evaluated.missingLicenses.length > 0) parts.push(`缺少许可：${evaluated.missingLicenses.join('、')}`);
        if (evaluated.blockedAutoids.length > 0) parts.push(`受阻用例（${evaluated.blockedAutoids.length} 条）：${evaluated.blockedAutoids.join('、')}`);
        return {
          ok: false,
          code: 'invalid_parameters',
          text:
            own === null
              ? `参数无效：环境 ${input.bed_id} 能力不足，未占用环境（${parts.join('；')}）。可先改用满足条件的环境、补齐能力，或明确选择仅编译可编用例（${evaluated.compileableAutoids.length} 条）带 allow_partial_cases=true 预订。`
              : formatCallError(
                  'invalid_parameters',
                  `环境 ${input.bed_id} 能力不足（${parts.join('；')}）。当前账户仍预订着它（预订号 ${own.booking_id}），这次没有动这份预订`,
                  `可先改用满足条件的环境、补齐能力，或明确选择仅编译可编用例（${evaluated.compileableAutoids.length} 条）带 allow_partial_cases=true 沿用这份预订`,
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
      text: `已不限时预订环境 ${input.bed_id}（预订号 ${bookingId}，持有人 ${caller.display_name}）`,
      data: { bed_id: input.bed_id, booking_id: bookingId, holder: caller.display_name, since, ...(partialSummary ?? {}) },
    };
  }

  release(caller: CallerIdentity, input: { bed_id: string; booking_id?: string }): PlatformToolResult {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: `不存在：自动化平台未找到环境 ${input.bed_id}。请检查环境名后重试。` };
    if (!this.isAuthorized(bed, caller)) {
      return { ok: false, code: 'permission_denied', text: `无权限：当前账户未获授权操作环境 ${input.bed_id}（主人：${bed.owner.display_name}）。请联系环境主人或管理员。` };
    }
    if (bed.occupancy === null) {
      return { ok: true, text: `环境 ${input.bed_id} 当前本来就是空闲的`, data: { bed_id: input.bed_id, released: false } };
    }
    if (bed.occupancy.holder_id !== caller.user_id && !caller.is_admin) {
      return {
        ok: false,
        code: 'permission_denied',
        text: `无权限：环境 ${input.bed_id} 当前由 ${bed.occupancy.holder_display} 持有，普通用户不可直接 release 他人预订；如需接管请用 bed/force_release 并取得用户确认。`,
      };
    }
    if (input.booking_id !== undefined && bed.occupancy.booking_id !== input.booking_id) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: `参数无效：传入预订号 ${input.booking_id} 与当前占用的 ${bed.occupancy.booking_id} 不一致。请检查原预订运行号后重新提交。`,
      };
    }
    if (bed.active_remote_jobs.length > 0) {
      return {
        ok: false,
        code: 'occupied',
        text: `已被占用：环境 ${input.bed_id} 仍有未终态远端作业（${bed.active_remote_jobs.join('、')}），本地释放停不了远端执行。请先等待或查清远端作业状态后再释放。`,
      };
    }
    const released = bed.occupancy;
    bed.occupancy = null;
    this.#recordAudit('release', input.bed_id, caller.user_id, { booking_id: released.booking_id });
    return { ok: true, text: `已释放环境 ${input.bed_id} 的预订 ${released.booking_id}`, data: { bed_id: input.bed_id, released: true, booking_id: released.booking_id } };
  }

  /**
   * Takes an environment that was registered here off the list: its owner's doing, or an administrator's. Not while anybody holds it,
   * and not for an environment the Hub knows only through an executor (that one is ended by disabling the executor, which is an
   * administrator's). What the Hub made for the environment is the backing's to dissolve (`unregisterAsync`).
   */
  unregister(caller: CallerIdentity, input: { bed_id: string; reason: string }): PlatformToolResult {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: `未找到：自动化平台里没有环境 ${input.bed_id.slice(0, 40)}。请用 bed/list 检查环境名。` };
    if (bed.owner.user_id !== caller.user_id && !caller.is_admin) {
      return {
        ok: false,
        code: 'permission_denied',
        text: `无权限：环境 ${input.bed_id} 登记在 ${bed.owner.display_name} 名下，只有登记它的主人或 Hub 管理员能注销。请联系主人或管理员。`,
      };
    }
    if (bed.known !== undefined) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: `参数无效：环境 ${input.bed_id} 不是经 bed/register 登记的，Hub 是从覆盖它的执行器知道它的，这里没有它的登记可以注销。停用这套环境要由管理员停用覆盖它的执行器。`,
      };
    }
    if (bed.occupancy !== null) {
      const occ = this.#occupancyView(bed, caller)!;
      return {
        ok: false,
        code: 'occupied',
        text: occ.held_by_caller === true
          ? `已被占用：环境 ${input.bed_id} 还被当前账户预订着（预订号 ${bed.occupancy.booking_id}，自 ${localMinute(occ.since)} 起），没有注销。请先用 bed/release 释放这份预订，再注销。`
          : `已被占用：环境 ${input.bed_id} 现在由 ${occ.holder} 自 ${localMinute(occ.since)} 起占用，没有注销。请等这份预订释放后再注销。`,
        data: { bed_id: input.bed_id, occupancy: occ },
      };
    }
    this.#beds.delete(input.bed_id);
    this.#recordAudit('unregister', input.bed_id, caller.user_id, { owner: bed.owner.display_name, reason: input.reason });
    return {
      ok: true,
      text: `已注销测试环境 ${input.bed_id}（原登记在 ${bed.owner.display_name} 名下；理由：${input.reason}）。设备和跳板机上的东西没有动。`,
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
    return `主人：${bed.owner.display_name}；${bed.occupancy === null ? '现在没有人占着' : `现在由 ${bed.occupancy.holder_display} 占着`}`;
  }

  forceRelease(caller: CallerIdentity, input: { bed_id: string; reason: string; confirmed?: boolean; devices?: string[] }): PlatformToolResult {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) {
      return { ok: false, code: 'not_found', text: `不存在：自动化平台未找到环境 ${input.bed_id}。请检查环境名称后重试。` };
    }
    if (!this.isAuthorized(bed, caller)) {
      return {
        ok: false,
        code: 'permission_denied',
        text: `无权限：当前账户未获授权使用环境 ${input.bed_id}（${this.#whoseAndWhoHolds(bed)}），不可强制释放。请先请主人分享或联系 Hub 管理员授权。`,
      };
    }
    if (bed.occupancy === null) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: `参数无效：环境 ${input.bed_id} 当前处于空闲状态，无需强制释放。可直接调用 bed/acquire 预订。`,
      };
    }
    const occ = this.#occupancyView(bed)!;
    // A job that still runs on the devices cannot be stopped from here: there is nothing for the member to decide, so he is not asked.
    if (bed.active_remote_jobs.length > 0) {
      return {
        ok: false,
        code: 'occupied',
        text: `已被占用：环境 ${input.bed_id} 尚有未终态远端作业 ${bed.active_remote_jobs.join('、')}（由 ${occ.holder} 自 ${localMinute(occ.since)} 起占用），强制释放无法终止设备侧运行；请等待或先查清作业状态后再释放。`,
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
      const facts = `环境 ${input.bed_id} 当前由 ${occ.holder} 自 ${localMinute(occ.since)} 起占用（已持续 ${occ.duration_seconds} 秒）`;
      const text =
        input.confirmed !== true
          ? formatCallError('invalid_parameters', `${facts}，尚未获得强制释放确认，没有释放`, '请向用户展示这些，问他是否继续，他确认以后带 confirmed=true 重新调用')
          : shownBefore === undefined
            ? formatCallError('invalid_parameters', `调用里写了确认，但还没有向用户说明过谁占着、占了多久：${facts}，没有释放`, '请把这些告诉用户，问他是否继续，他确认以后带 confirmed=true 重新调用')
            : formatCallError('invalid_parameters', `用户确认的是之前说明过的那一次占用，现在占着的已经不是它：${facts}，没有释放`, '请把现在的情况告诉用户，问他是否继续，他确认以后带 confirmed=true 重新调用');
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
      text: `已强制释放环境 ${input.bed_id}（原占有人 ${prev.holder_display}，自 ${localMinute(prev.since)} 起；理由：${input.reason}）`,
      data: { bed_id: input.bed_id, forced: true, previous_holder: prev.holder_display, reason: input.reason },
    };
  }

  recheck(caller: CallerIdentity, input: { bed_id: string; probe?: RecheckProbeSnapshot }): PlatformToolResult {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: `不存在：自动化平台未找到环境 ${input.bed_id}。请检查环境名称后重试。` };
    if (!this.isAuthorized(bed, caller)) {
      return {
        ok: false,
        code: 'permission_denied',
        text: `无权限：当前账户未获授权检查环境 ${input.bed_id}（主人：${bed.owner.display_name}）。请联系主人分享或请管理员分配。`,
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
        text: `暂时不可用：跳板机 ${bed.inventory.jump_host} 认证失败，请更新对应的跳板机密钥条目后从断处重试。`,
        data: { bed_id: input.bed_id, failure_kind: 'credential_failed', target: bed.inventory.jump_host, owner: bed.owner.display_name },
      };
    }

    const diffs: Array<{ device: string; kind: string; field: string; before: string; after: string }> = [];
    if (rulesChanged) {
      diffs.push({
        device: 'gateway',
        kind: 'rules_identity_changed',
        field: 'rules_identity_sha256',
        before: bed.rules_identity_sha256 ?? '未登记',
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
          text: `暂时不可用：设备 ${obs.name}（${obs.management_ip}）认证失败，密码或密钥可能已修改；请更新该设备的凭据条目后继续。`,
          data: { bed_id: input.bed_id, failure_kind: 'credential_failed', device: obs.name, ip: obs.management_ip, owner: bed.owner.display_name },
        };
      }
      if (!obs.reachable) {
        if (existing) existing.health = 'unreachable';
        const stage = obs.stage ?? 'connect';
        const cause = obs.error_reason ?? '设备不可达或硬件失联';
        return {
          ok: false,
          code: 'temporarily_unavailable',
          text: `暂时不可用：设备 ${obs.name}（${obs.management_ip}）在 ${stage} 检测不可达：${cause}；请联系环境主人 ${bed.owner.display_name} 检查维修，修复后可从该设备续做。`,
          data: { bed_id: input.bed_id, failure_kind: 'hardware_unreachable', device: obs.name, ip: obs.management_ip, owner: bed.owner.display_name },
        };
      }
      if (existing) {
        if (existing.management_ip !== obs.management_ip) {
          diffs.push({ device: obs.name, kind: 'ip_changed', field: 'management_ip', before: existing.management_ip, after: obs.management_ip });
        }
        if (obs.installed_build !== undefined && existing.installed_build !== obs.installed_build) {
          diffs.push({ device: obs.name, kind: 'build_changed', field: 'installed_build', before: existing.installed_build ?? '未知', after: obs.installed_build });
        }
        if (obs.model !== undefined && existing.model !== obs.model) {
          diffs.push({ device: obs.name, kind: 'device_replaced', field: 'model', before: existing.model ?? '未标', after: obs.model });
        }
        if (obs.role !== undefined && existing.role !== obs.role) {
          diffs.push({ device: obs.name, kind: 'device_replaced', field: 'role', before: existing.role, after: obs.role });
        }
        if (obs.interfaces !== undefined && JSON.stringify(existing.interfaces) !== JSON.stringify(obs.interfaces)) {
          diffs.push({ device: obs.name, kind: 'interfaces_changed', field: 'interfaces', before: existing.interfaces.join(','), after: obs.interfaces.join(',') });
        }
      } else {
        diffs.push({ device: obs.name, kind: 'device_added', field: 'device', before: '无', after: `${obs.name}(${obs.management_ip})` });
      }
    }
    if (probe.replace_devices && probe.devices) {
      for (const prev of bed.inventory.devices) {
        if (!observedNames.has(prev.name)) {
          diffs.push({ device: prev.name, kind: 'device_removed', field: 'device', before: `${prev.name}(${prev.management_ip})`, after: '无' });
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
          text: `已被占用：环境 ${input.bed_id} 当前由 ${bed.occupancy.holder_display} 占用，暂不自动改写环境登记。请释放后重试。`,
          data: { bed_id: input.bed_id, diffs },
        };
      }
      if (bed.foreign_activity.length > 0) {
        return {
          ok: false,
          code: 'occupied',
          text: `已被占用：环境 ${input.bed_id} 存在非本系统活动记录，暂不自动改写环境登记。`,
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
    const noted = (probe.notes ?? []).map((note) => `；${note}`).join('');
    const diffSummary = diffs
      .map((d) => {
        if (d.field === 'rules_identity_sha256') {
          return `网关上当前读到的规则身份为 ${d.after}，环境登记需要的规则身份为 ${d.before}`;
        }
        const label = RECHECK_FIELD_ZH[d.field] ?? '参数';
        const targetLabel = d.device === 'gateway' ? '网关' : d.device;
        return `${targetLabel}的${label}从 ${d.before} 变成 ${d.after}`;
      })
      .join('；');
    let text: string;
    if (diffs.length > 0) {
      text = `环境 ${input.bed_id} 重核完成，检测到 ${diffs.length} 处变化（${diffSummary}）${updatesApplied ? '，已免管理员直接更新平台登记' : ''}${noted}`;
    } else if (!compared) {
      text = `环境 ${input.bed_id} 这次没有读到设备，没有检查`;
    } else if (unwritten.length > 0) {
      text = `环境 ${input.bed_id} 重核完成，登记没有改${noted}`;
    } else if (noted === '') {
      text = `环境 ${input.bed_id} 重核通过，设备与规则均一致`;
    } else {
      text = `环境 ${input.bed_id} 读到的 ${devicesCompared} 台设备与登记一致${noted}`;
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
    if (!bed) return { ok: false, code: 'not_found', text: `不存在：自动化平台未找到环境 ${input.bed_id}。请检查环境名称后重试。` };
    if (!this.isAuthorized(bed, caller)) {
      return { ok: false, code: 'permission_denied', text: `无权限：当前账户未获授权预检环境 ${input.bed_id}（主人：${bed.owner.display_name}）。` };
    }

    const probe = input.probe ?? {};
    if (probe.execute_residual_cleanup || probe.run_auto_fix) {
      return {
        ok: false,
        code: 'invalid_parameters',
        text: '参数无效：bed/precheck 为严格只读预检查工具，禁止执行设备清理或自动修复。清理残留请调用 bed/clean，自动修复请调用 bed/repair。',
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
    const unknownItems = unknownTitles(report.findings);
    const summaryPrefix =
      unknownItems.length > 0
        ? `环境 ${input.bed_id} 预检查结果未知：${unknownItems.join('、')}没有得到结果，未放行`
        : report.ready
          ? `环境 ${input.bed_id} 预检查通过`
          : `环境 ${input.bed_id} 预检查发现 ${report.findings.filter((f) => f.severity !== '正常').length} 项待处理问题，暂未放行`;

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
    if (!bed) return { ok: false, code: 'not_found', text: `不存在：自动化平台未找到环境 ${input.bed_id}。请检查环境名称后重试。` };
    if (!this.isAuthorized(bed, caller)) {
      return { ok: false, code: 'permission_denied', text: `无权限：当前账户未获授权修复环境 ${input.bed_id}（主人：${bed.owner.display_name}）。` };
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
      const unknownItems = unknownTitles(report.findings);
      const summaryPrefix = unknownItems.length > 0
        ? `环境 ${input.bed_id} 自动修复结果未知：${unknownItems.join('、')}没有得到结果，未放行`
        : report.ready
          ? `环境 ${input.bed_id} 自动修复完成，检查通过`
          : `环境 ${input.bed_id} 自动修复后仍有 ${report.findings.filter((f) => f.severity === '严重问题').length} 项未通过，暂未放行`;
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
        text: sanitizePrecheckText(`暂时不可用：环境未知，环境 ${input.bed_id} 自动修复执行异常（${errorType}），未放行。`, probe.secrets),
      };
    }
  }

  async clean(
    caller: CallerIdentity,
    input: { bed_id: string; confirmed?: boolean; residual_cleanup_confirmed?: boolean; approved_items?: readonly string[]; probe?: PrecheckProbeInput },
  ): Promise<PlatformToolResult> {
    const bed = this.#beds.get(input.bed_id);
    if (!bed) return { ok: false, code: 'not_found', text: `不存在：自动化平台未找到环境 ${input.bed_id}。请检查环境名称后重试。` };
    if (!this.isAuthorized(bed, caller)) {
      return { ok: false, code: 'permission_denied', text: `无权限：当前账户未获授权清理环境 ${input.bed_id}（主人：${bed.owner.display_name}）。` };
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
      const cause = `${cannotRead ? '组件没有办法读取设备上留下的配置' : '读取设备上留下的配置时出了错'}${cannotClear ? '，也没有办法清理并读回设备确认' : ''}`;
      return {
        ok: false,
        code: 'temporarily_unavailable',
        text: formatCallError(
          'temporarily_unavailable',
          `环境未知，${cause}，环境 ${input.bed_id} 设备上留下的配置没有读到，不能说设备干净，也没有清理任何东西`,
          '请管理员为自动化平台组件接通读取、清理这套环境设备的通道，接通后重新预检查',
        ),
        data: { ...unconfirmed(initialReport), cleared: [] },
      };
    }

    const found = [...initialReport.residual_cleanup.known_ledger_items, ...initialReport.residual_cleanup.foreign_items_to_clear];
    const disclosure = memberKey(caller.user_id, input.bed_id);
    if (found.length === 0) {
      return {
        ok: true,
        text: `环境 ${input.bed_id} 当前干净，没有待清理残留`,
        data: { ...initialReport, cleared: [], remaining: [] },
      };
    }
    if (!userConfirmed) {
      this.#disclosed.set(disclosure, [...found]);
      return {
        ok: false,
        code: 'invalid_parameters',
        text: `参数无效：尚有 ${found.length} 项设备残留配置未经用户确认（${found.join('；')}），禁止执行清理。请先展示清单并获 confirmed=true 后再试。`,
        data: { ...initialReport, ready: false, confirmation_required: true, remaining: found },
      };
    }
    if (typeof probe.clear_residuals !== 'function' || typeof probe.recheck_residuals !== 'function') {
      return {
        ok: false,
        code: 'temporarily_unavailable',
        text: '暂时不可用：环境未知，未配置设备残留清理或复读通道，无法清理并确认干净。',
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
        text: formatCallError(
          'invalid_parameters',
          `调用说用户已同意，但设备上现有的 ${found.length} 项配置（${found.join('；')}）都没有向用户说明过，没有清理任何一项`,
          '请把这份清单展示给用户，用户同意后带上这份清单（approved_items）再清理',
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
      text: `环境 ${input.bed_id} 已按确认清单完成清理（共 ${cleaned.cleared.length} 项）并复读确认设备干净`,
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
      return { ok: false, code: 'permission_denied', text: `无权限：当前账户无权读写环境 ${input.bed_id} 的接入进度。` };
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
      return { ok: true, text: `已重置环境 ${input.bed_id} 的接入进度，从 ${current.current_step} 开始`, data: { progress: current } };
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
      return { ok: true, text: `已记录环境 ${input.bed_id} 接入断点：已完成 [${current.completed_steps.join('、') || '无'}]，下一步从 ${current.current_step} 继续`, data: { progress: current } };
    }
    if (!current) {
      return { ok: true, text: `环境 ${input.bed_id} 尚无中断接入记录，可从头开始接入`, data: { progress: null } };
    }
    return {
      ok: true,
      text: `环境 ${input.bed_id} 上次已完成 [${current.completed_steps.join('、') || '无'}]，接着从 ${current.current_step} 继续（不重复已完成步骤）`,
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
            ? { ok: false, code: 'permission_denied', text: `无权限：${reg.message}` }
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
    if (!bed) return { ok: false, code: 'not_found', text: `未找到：自动化平台里没有环境 ${input.bed_id.slice(0, 40)}。请先用 bed/register 登记这套环境。` };
    if (bed.owner.user_id !== caller.user_id && !caller.is_admin) return { ok: false, code: 'permission_denied', text: `无权限：环境 ${input.bed_id} 的验证程序只有登记这套环境的主人或管理员能登记。请联系主人。` };
    if (bed.known !== undefined) return { ok: false, code: 'invalid_parameters', text: `参数无效：环境 ${input.bed_id} 是管理员登记的，它的验证程序由管理员登记。请联系管理员。` };
    if (this.#backing?.onProgram === undefined) return { ok: false, code: 'temporarily_unavailable', text: '暂时不可用：这里没有接到 Hub，登记不了验证程序。请管理员检查组件是否由 Hub 托管。' };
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
    if (!bed) return { ok: false, code: 'not_found', text: `不存在：自动化平台未找到环境 ${input.bed_id}。请检查环境编号后重试。` };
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
      text: `${input.op === 'grant' ? '已授权' : '已撤回'} ${target.kind === 'team' ? '团队' : '用户'} ${target.name} 使用环境 ${input.bed_id}${note === undefined ? '' : `\n${note}`}`,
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
        notes.push(`${device.name}${noBuild && reading.addresses === null ? ' ' : noBuild ? ' 的版本' : ' 的接口地址'}这次没有读到，没有检查`);
      }
      if (reading.build === null && reading.addresses === null) continue;
      const after = reading.addresses === null ? null : interfacesAfter(device, reading.addresses, bed.inventory);
      if (after !== null && 'unplaced' in after) {
        const said = `${device.name} 上读到的地址 ${after.unplaced.join('、')} 不在登记的任何网段里，没有写进登记`;
        unwritten.push(device.name);
        notes.push(said);
        this.#log?.(`环境 ${bed.inventory.bed_id} 的设备 ${said}`);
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
        const said = `设备上读到的接口地址写进登记以后做不成清单，没有写进登记：${built.message}`;
        for (const one of devices) {
          if (one.interfaces === undefined) continue;
          unwritten.push(one.name);
          delete one.interfaces;
        }
        notes.push(said);
        this.#log?.(`环境 ${bed.inventory.bed_id} 的${said}`);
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
      if (!out.ok) this.#log?.(`环境 ${bed.inventory.bed_id} 预订前读到的设备与登记不一样，登记没有改：${out.text}`);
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
    const named = ended.join('、');
    if (!done.ok) {
      return {
        ok: false,
        code: done.code ?? 'occupied',
        text: ended.length > 0 ? `已释放当前账户名下的地址 ${named}。${done.message}` : done.message,
        ...(ended.length > 0 ? { data: { released_addresses: ended } } : {}),
      };
    }
    if (ended.length === 0) return null;
    return {
      ok: true,
      text: `环境 ${input.bed_id} 没有预订；已释放当前账户名下这套环境的 ${ended.length} 个地址：${named}`,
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
    if (!bed) return { ok: false, code: 'not_found', text: `不存在：自动化平台未找到环境 ${input.bed_id}。请检查环境名称后重试。` };
    if (!this.isAuthorized(bed, caller)) {
      return { ok: false, code: 'permission_denied', text: `无权限：当前账户未获授权升级环境 ${input.bed_id}（主人：${bed.owner.display_name}）。` };
    }
    if (bed.occupancy !== null && bed.occupancy.holder_id !== caller.user_id) {
      const occ = this.#occupancyView(bed)!;
      return {
        ok: false,
        code: 'occupied',
        text: `已被占用：环境 ${input.bed_id} 当前正由 ${occ.holder} 自 ${localMinute(occ.since)} 起占用（已持续 ${occ.duration_seconds} 秒），不允许在他人占用期间升级版本。请等对方释放或协调确认后再试。`,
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
            ? '调用里写了确认，但还没有向用户说明过要装多久、会改动哪些设备，所以没有装。'
            : '用户确认的是之前说明过的那一次安装，现在要装的已经不一样，所以没有装。'
          : input.plan === undefined
            ? ''
            : hisDecision
              ? '换版本要用户自己确认，只带安装计划不够，所以没有装。'
              : shownBefore === undefined
                ? '调用里带了安装计划，但还没有向用户说明过要装多久、会改动哪些设备，所以没有装。'
                : '调用里带的安装计划不是现在要装的这一次，所以没有装。';
      const changes =
        changing.length === 0
          ? ''
          : `会改动的设备：${changing.map((d) => `${d.device}（现在是 ${d.current_build ?? '未知'}）`).join('、')}，装完这些设备上装的都是 ${input.target_build}，别的设备不动。`;
      const next = hisDecision
        ? '换版本由用户自己决定：请把这些告诉他，问他是否装，他确认以后再带 confirmed=true 调用。'
        : `这次安装不用用户确认：请把要多久告诉他，然后带 plan="${planId}" 再调用，才开始装。`;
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
      return { ok: true, text: `环境 ${input.bed_id} 已升级到 ${input.target_build}`, data: { upgrade: result } };
    }
    await this.#keepAudit([this.#recordAudit('upgrade', input.bed_id, caller.user_id, {
      target_build: input.target_build,
      status: result.status,
      failed_step: result.failed_step,
      failed_device: result.failed_device,
    })]);
    const baseText = result.error_text ?? `暂时不可用：环境 ${input.bed_id} 升级到 ${input.target_build} 未完成。`;
    const recoveryNote = result.recoverable_state?.summary;
    const stateOfDevices = recoveryNote && !baseText.includes(recoveryNote) ? `（${recoveryNote}）` : '';
    // Where it failed, what state the devices are in, and whom to turn to: a failed install waits for somebody else (the devices are
    // physical), and the member is told who that is. A build the version server does not have is the administrator's to put right.
    const deviceStages = result.stages.filter((s) => !VERSION_SERVER_STAGES.includes(s.step));
    const failedOnDevice = result.failed_step !== undefined && !VERSION_SERVER_STAGES.includes(result.failed_step);
    const installedBefore = changing.filter((d) => deviceStages.some((s) => s.device === d.device && s.step === 'reboot_and_probe_version' && s.outcome === 'done')).length;
    const notTouched = changing.filter((d) => !deviceStages.some((s) => s.device === d.device)).length;
    const others = [
      installedBefore > 0 ? `排在它前面的 ${installedBefore} 台设备已经装上 ${input.target_build}（登记里还没有更新）` : '',
      failedOnDevice && notTouched > 0 ? `排在它后面的 ${notTouched} 台设备没有动` : '',
    ].filter((part) => part !== '');
    const whom = failedOnDevice
      ? `设备要由人来恢复：请找这套环境的主人 ${bed.owner.display_name}，或请 Hub 管理员处理。`
      : '没有设备被改动。请找 Hub 管理员检查版本服务器上的这个版本。';
    return {
      ok: false,
      code: 'temporarily_unavailable',
      text: `${baseText}${stateOfDevices}${others.length > 0 ? others.join('；') + '。' : ''}${whom}`,
      data: { upgrade: result },
    };
  }
}
