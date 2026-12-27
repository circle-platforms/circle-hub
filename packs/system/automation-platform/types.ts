// Generic contracts for the 5th universal platform: automation-platform MCP server & store.
import { z } from 'zod';
import type { CallErrorCategory, KnowledgeGrantAction, LeaseOp } from '../../../contracts/generated/vocabulary.ts';
import { DEVICE_TYPES } from '../../workflow/test-bed/functions/manifest.ts';
import { DEVICE_NAME, ENVIRONMENT_NAME } from './inventory-document.ts';
import type { DeviceReading } from './device-readings.ts';

// The descriptions are what tools/list shows a model: the schema a call is parsed with is the schema it is told.
export const BedDeviceSchema = z.strictObject({
  name: z.string().min(1).max(128).describe(`device name, unique in the environment; a Hub that books the environment takes names that match ${DEVICE_NAME.source} and says which one does not when it is registered`),
  role: z.string().min(1).max(64).describe(`what the device is, one of: ${DEVICE_TYPES.join(', ')}. A device under test (dispatch_target true) is booked as a load-balancer whatever its role says`),
  model: z.string().max(128).optional().describe('hardware or product model, when known'),
  management_ip: z.string().min(1).max(64).describe('the address the device is managed at, without a prefix length'),
  interfaces: z.array(z.string().min(1).max(64)).max(64).describe('every interface address of the device as "address/prefix", IPv4 or IPv6, for example "192.0.2.10/26"; a Hub that books the environment needs at least one for each device and no address on two devices, and says so when it is registered'),
  installed_build: z.string().max(200).optional().describe('the build the device reports now, for a device under test'),
  dispatch_target: z.boolean().describe('true for a device under test: a build is installed on it and cases run against it'),
  health: z.enum(['healthy', 'degraded', 'unreachable', 'unknown']).describe('what was observed when the device was looked at; unknown when it was not'),
});
export type BedDevice = z.infer<typeof BedDeviceSchema>;

export const BedCapabilitiesSchema = z.strictObject({
  labels: z.record(z.string(), z.string().max(128)).default({}).describe('labels of the environment, name to value; {} when there are none'),
  licenses: z.array(z.string().min(1).max(128)).max(128).default([]).describe('licences the devices have; [] when none is known'),
});
export type BedCapabilities = z.infer<typeof BedCapabilitiesSchema>;

const ServiceName = z.string().regex(/^[a-z][a-z0-9_.-]{0,63}$/);
const ServiceRequirement = z.strictObject({
  name: ServiceName,
  application: ServiceName.describe('Application protocol of this service'),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).optional().describe('Expected digest of the entire test file'),
});
const RequiredServices = z.array(ServiceRequirement).optional();
export const BedServiceSchema = z.strictObject({
  name: ServiceName.optional().describe('name a case or a precheck refers to this service by; absent in documents written before services had names'),
  application: ServiceName.optional().describe('application protocol of the service, for example ftp; given together with name'),
  host: z.string().regex(DEVICE_NAME).describe('name of the device in devices[] that hosts this service'),
  ip: z.union([z.ipv4(), z.ipv6()]).describe('interface address of host where this service listens, without a prefix length'),
  proto: z.union([z.literal('tcp'), z.literal('udp'), z.literal('local')]).describe('transport protocol of the service: tcp or udp, or local for a file on the named device'),
  port: z.number().int().min(0).max(65535).describe('listening port of the service, 1 to 65535; zero only for a local file'),
  auth_ref: z.string().regex(/^vault:[a-zA-Z0-9_.-]{1,100}$/).optional().describe('Executor-local credential reference only'),
  file: z.strictObject({
    path: z.string().min(1).regex(/^[^?#@:\\\x00-\x1f]+$/).refine(v => !v.split('/').includes('..')),
    bytes: z.number().int().nonnegative(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  }).optional(),
}).refine(s => (s.name === undefined) === (s.application === undefined) && (s.proto === 'local'
  ? s.port === 0 && s.name !== undefined && s.application === 'file' && s.auth_ref === undefined && !!s.file && /^\/[^/]/.test(s.file.path)
  : s.port > 0 && s.application !== 'file'));
export type BedService = z.infer<typeof BedServiceSchema>;
/** A service with a name and an application is the only kind the gateway's named reader and a case's `need.services` can refer to. */
export type NamedBedService = BedService & { name: string; application: string };
export const isNamedService = (service: BedService): service is NamedBedService => service.name !== undefined && service.application !== undefined;

// The declaration and the current, complete response must agree. No file data travels with a rejection.
const ProtocolRefusal = z.strictObject({
  applications: z.array(ServiceName).min(1).refine(items => new Set(items).size === items.length),
  response_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  source: z.string().regex(/^src:[a-f0-9]{64}$/),
});

export function rejectedProtocols(service: NamedBedService, row: Record<string, unknown>): string[] | undefined {
  if (service.proto !== 'local' || row.source_device !== service.host || row.ok !== false || row.available !== false ||
      row.client_read !== true || row.file_read !== true || row.file_truncated !== false || row.file_syntax_error !== false ||
      row.file !== undefined || typeof row.file_command_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(row.file_command_sha256)) return;
  const rejection = ProtocolRefusal.safeParse(row.client_rejection);
  if (!rejection.success || rejection.data.response_sha256 !== row.response_sha256 ||
      rejection.data.response_sha256 === service.file?.sha256 || !rejection.data.applications.includes(service.application)) return;
  return rejection.data.applications;
}

export const AutomationBedInventorySchema = z.strictObject({
  schema: z.literal('automation-bed-inventory@1'),
  bed_id: z.string().min(1).max(128).describe(`the name of the environment, chosen by the member who registers it; a Hub that books it takes a name that matches ${ENVIRONMENT_NAME.source} and says so when it is registered`),
  jump_host: z.string().min(1).max(255).describe('the address or host name of the jump host the devices are reached through'),
  gateway_endpoint: z.string().min(1).max(255).describe('the address of the on-device verification program of this environment, when it has one (the address bed/program answered, or the one an administrator gave). It only says which registered program is meant: nothing is sent to an address written here. When the environment has no program yet, write a few words that say so (for instance not installed): the environment is registered all the same, and the answer says what is missing or carries the command that installs the program'),
  devices: z.array(BedDeviceSchema).min(1).max(256).describe('every device of the environment, the jump host or console included when cases use it'),
  capabilities: BedCapabilitiesSchema,
  services: z.array(BedServiceSchema).max(256).default([]).describe('declared network services hosted on devices of the environment, each optionally named, with optional executor credential references and expected test files; [] when none is declared'),
  reserved_ips: z.array(z.string().min(1).max(100)).max(256).default([]).describe('addresses cases must not use: one address, or a range "first-last"'),
});
// `services` remains optional on the TypeScript type so persisted inventories predating it and external callers omitting it stay compatible.
export type AutomationBedInventory = Omit<z.infer<typeof AutomationBedInventorySchema>, 'services'> & { services?: BedService[] };

export const CallerIdentitySchema = z.strictObject({
  user_id: z.string().min(1).max(128),
  display_name: z.string().min(1).max(128),
  teams: z.array(z.string().min(1).max(128)).max(64).default([]),
  is_admin: z.boolean().default(false),
});
export type CallerIdentity = z.infer<typeof CallerIdentitySchema>;

export const BedOccupancySchema = z.strictObject({
  holder_id: z.string().min(1).max(128),
  holder_display: z.string().min(1).max(128),
  since: z.string().min(1),
  duration_seconds: z.number().int().nonnegative(),
  booking_id: z.string().min(1).max(128),
});
export type BedOccupancy = z.infer<typeof BedOccupancySchema>;

export const CaseRequirementSpecSchema = z.strictObject({
  services: RequiredServices,
  autoid: z.string().min(1).max(128).describe('the id of the case'),
  devices: z.record(z.string(), z.number().int().min(1)).default({}).describe('how many devices of each role the case needs, role to count, for example {"load-balancer": 2, "client": 1}'),
  models: z.record(z.string(), z.string().min(1).max(128)).optional(),
  device_models: z.array(z.strictObject({ role: z.string().min(1).max(64), model: z.string().min(1).max(128), count: z.number().int().min(1).optional() })).optional(),
  licenses: z.array(z.string().min(1).max(128)).default([]),
  labels: z.record(z.string(), z.string()).default({}),
});
export type CaseRequirementSpec = z.infer<typeof CaseRequirementSpecSchema>;

export const MatchNeedInputSchema = z.strictObject({
  services: RequiredServices,
  target_build: z.string().min(1).max(200).optional().describe('the build the devices under test must have installed'),
  devices: z.record(z.string(), z.number().int().min(1)).optional().describe('how many devices of each role are needed, role to count, for example {"load-balancer": 2, "client": 1}; an object, not a list'),
  models: z.record(z.string(), z.string().min(1).max(128)).optional(),
  device_models: z.array(z.strictObject({ role: z.string().min(1).max(64), model: z.string().min(1).max(128), count: z.number().int().min(1).optional() })).optional(),
  licenses: z.array(z.string().min(1).max(128)).optional(),
  labels: z.record(z.string(), z.string()).optional(),
  cases: z.array(CaseRequirementSpecSchema).max(5000).optional(),
  case_requirements: z.array(CaseRequirementSpecSchema).max(5000).optional(),
});
export type MatchNeedInput = z.infer<typeof MatchNeedInputSchema>;

export const PrecheckFindingSchema = z.strictObject({
  key: z.string().max(64),
  title_zh: z.string().max(200),
  owner_component: z.enum(['automation_platform', 'knowledge_flow', 'not_applicable']),
  device: z.string().max(128).optional(),
  severity: z.enum(['正常', '提示', '警告', '严重问题']),
  remediation_kind: z.enum(['auto_fix', 'human_action', 'notify_only']),
  auto_fix_action: z.string().max(128).optional(),
  unknown_from_checker_error: z.boolean().optional(),
  evidence: z.string().max(1000),
  next_action: z.string().max(500),
});
export type PrecheckFinding = z.infer<typeof PrecheckFindingSchema>;

export const EnvironmentPrecheckReportSchema = z.strictObject({
  schema: z.literal('env-precheck-contract@1'),
  bed_id: z.string().min(1).max(128),
  layer: z.enum(['pre_compile_19', 'pre_dispatch_bed_6', 'pre_dispatch_workbook_4']),
  checklist_version: z.literal('infotest-1127-v1'),
  ready: z.boolean(),
  auto_remediation_attempted: z.boolean(),
  findings: z.array(PrecheckFindingSchema).max(500),
  residual_cleanup: z.strictObject({
    detected: z.boolean(),
    known_ledger_items: z.array(z.string().max(500)).max(200),
    foreign_items_to_clear: z.array(z.string().max(500)).max(200),
    user_confirmed: z.boolean(),
  }),
  per_case_skips: z.array(
    z.strictObject({
      autoid: z.string().max(128),
      reason: z.enum(['config_already_present', 'no_verify_command']),
      detail: z.string().max(500),
    }),
  ).max(500),
});
export type EnvironmentPrecheckReport = z.infer<typeof EnvironmentPrecheckReportSchema>;

export interface StoredBedRecord {
  inventory: AutomationBedInventory;
  owner: { user_id: string; display_name: string };
  visibility: 'owner_only' | 'shared';
  shared_users: string[];
  shared_teams: string[];
  rules_identity_sha256: string | null;
  /** Who holds the environment: the holder of its earliest booking, as the leases say it when they are read (never saved). */
  occupancy: { holder_id: string; holder_display: string; since: string; booking_id: string } | null;
  /**
   * Every booking of the environment, earliest first, as the leases say it when they are read (never saved): one for each run that holds
   * devices of it (`lease-bookings.ts`), the first being `occupancy`. Absent where only who holds the environment is known; its one
   * booking is then `occupancy`.
   */
  bookings?: Array<NonNullable<StoredBedRecord['occupancy']>>;
  active_remote_jobs: string[];
  foreign_activity: string[];
  residual_items: string[];
  /**
   * Set on an environment that was not registered here: the Hub knows it through the executors that cover it (whoever registered it, an
   * administrator or another member through another door). It is listed and used like the others, answered from what the Hub knows each
   * time, and never saved by the component. `document` is the inventory document its executors bind.
   */
  known?: { document: string | null };
}

export type BedAuditAction = Extract<LeaseOp, 'register' | 'unregister' | 'acquire' | 'release' | 'force_release'> | 'release_addresses' | 'share' | 'recheck' | 'upgrade' | 'clean' | 'repair' | 'onboarding_progress';

export interface BedAuditEntry {
  at: string;
  action: BedAuditAction;
  bed_id: string;
  actor_id: string;
  detail: Record<string, unknown>;
}

export const OnboardingProgressRecordSchema = z.strictObject({
  bed_id: z.string().min(1).max(128),
  /** The member the progress belongs to: one record for each member and environment name. */
  owner_id: z.string().min(1).max(128),
  current_step: z.string().min(1).max(128),
  completed_steps: z.array(z.string().min(1).max(128)).max(64),
  pending_steps: z.array(z.string().min(1).max(128)).max(64).default([]),
  step_data: z.record(z.string(), z.unknown()).default({}),
  updated_at: z.string().min(1),
});
export type OnboardingProgressRecord = z.infer<typeof OnboardingProgressRecordSchema>;

/** What the Hub's leases say of one environment when they are asked: who holds it, and whose it is. */
export interface BedLeaseState {
  bed_id: string;
  /**
   * Whom the executors that cover the environment are given to, when one of them is enabled: that is who the environment is shared with
   * (sharing it through the component is that assignment). Absent when no enabled executor covers it: the store's own shares stand.
   */
  assigned?: { users: string[]; teams: string[]; everyone: boolean };
  /** The holder of the earliest booking of the environment (a booking is what holds its devices, `lease-bookings.ts`); null when none is held. */
  occupancy: StoredBedRecord['occupancy'];
  /** Every booking of the environment, earliest first, the first being `occupancy`. */
  bookings?: StoredBedRecord['bookings'];
  /** The owner the lease registration of the environment's prefix names when it is not the one the store knows (a hand-over of a deleted member's environments does that); null otherwise. */
  owner: { user_id: string; display_name: string } | null;
  /**
   * Set when the owner the store knows is an account of the Hub and the Hub's leases hold no registration of the environment's prefix:
   * the environment was unregistered, through the component or by an administrator's command. Whether an environment is registered is
   * the leases' to say, like who holds it and whose it is: the store lists such an environment no more.
   */
  unregistered?: true;
}

/**
 * Whether on-device verification is bound for an environment, in words, and, when it is not and the Hub holds an installation kit, the
 * one command that installs the verification program on the environment's jump host.
 */
export interface BedVerification {
  bound: boolean;
  said: string;
  install?: { command: string; expires_at: string };
}

export interface AutomationPlatformBacking {
  loadBeds?(): Promise<StoredBedRecord[]>;
  syncBed?(bed: StoredBedRecord): Promise<void>;
  /**
   * Who holds each environment and who owns it, read from the Hub's leases now (the store asks on every call of a tool: what it
   * remembers of this is only what the last answer said). An error is the caller's to pass on as unknown, never a stale copy.
   */
  leaseStates?(beds: ReadonlyArray<{ bed_id: string; owner_id?: string }>): Promise<BedLeaseState[]>;
  /** The environments the Hub knows through executors that were not registered through the component, as records the store lists and works on. */
  knownBeds?(): Promise<StoredBedRecord[]>;
  /**
   * The account or team a caller names, by its id or by its name: its id and name, or why the words are no one's. With no kind both are
   * looked for, and a name that is both a person and a team is not guessed between.
   */
  resolveTarget?(input: { caller: CallerIdentity; kind?: 'user' | 'team'; text: string }): Promise<{ ok: true; kind: 'user' | 'team'; id: string; name: string } | { ok: false; code: CallErrorCategory; message: string }>;
  /** Carries a share out where the Hub keeps it: the assignment of the executors that cover a bound environment. `note` is told to the member. */
  onShare?(input: { bed: StoredBedRecord; caller: CallerIdentity; kind: 'user' | 'team'; id: string; op: KnowledgeGrantAction }): Promise<{ ok: true; note?: string } | { ok: false; code?: CallErrorCategory; message: string }>;
  /** The jobs the dispatch service says still run on the leases of an environment: asked when a release is asked for, never remembered. */
  activeJobs?(bed: StoredBedRecord): Promise<string[]>;
  /** A booking number the backing can hold a lease under, which stays the same after a restart: the run id of the lease. */
  newBookingId?(): string;
  /** Why the backing cannot hold a lease under the booking number a caller chose, or null: the number is the lease's own and is not the caller's to pick. */
  bookingIdProblem?(bookingId: string): string | null;
  /**
   * Makes the environment the owner's in the Hub. `verification` says, in words, whether on-device verification is bound for it and, if not,
   * what is missing and who can supply it: the member is told either way, and an environment that cannot be verified is still registered.
   */
  onRegister?(input: { bed: StoredBedRecord; owner: CallerIdentity; origin?: string }): Promise<{ ok: true; verification?: BedVerification } | { ok: false; code?: CallErrorCategory; message: string }>;
  /**
   * Registers the verification program the owner installed on the jump host of his environment (the receipt of the installation names
   * its address and the digest of its certificate) and binds the environment to it, with the inventory the environment is registered
   * with. `endpoint` is the address to keep for the environment when the program was registered, bound or not.
   */
  onProgram?(input: { bed: StoredBedRecord; owner: CallerIdentity; endpoint: string; certificateSha256: string }): Promise<{ ok: true; bound: boolean; said: string; endpoint?: string } | { ok: false; code?: CallErrorCategory; message: string }>;
  /**
   * What the devices under test of the environment show now, read by the Hub through the environment's own verification program
   * (decision 223): the build each reports and its interface addresses. Null when they could not be read; nothing is changed by asking.
   */
  readBed?(input: { bed: StoredBedRecord; caller: CallerIdentity }): Promise<import('./bed-readings.ts').BedReadings>;
  readDevices?(input: { bed: StoredBedRecord; caller: CallerIdentity }): Promise<DeviceReading[] | null>;
  /** Keeps device echoes from the member's pre-booking read available to the booking it starts. */
  withBookingReadings?<T>(book: () => Promise<T>): Promise<T>;
  /**
   * Takes the environment for the caller. The number it answers with, when it has one, is the booking number: a backing that books
   * through a run answers with the run's number. Nothing in the store has changed when this is asked, and nothing changes if it refuses.
   */
  onAcquire?(input: { bed: StoredBedRecord; caller: CallerIdentity; bookingId: string }): Promise<{ ok: true; bookingId?: string } | { ok: false; code?: CallErrorCategory; message: string }>;
  /**
   * What is added when a member asks for an environment he already holds and gets his own booking back: said when the environment is bound
   * now and that booking was taken before, so that it names no run. Without it he would book again, get the same number and be refused again.
   */
  heldBookingNote?(input: { bed: StoredBedRecord }): Promise<string>;
  /** Completed bookings of this member that hold the environment by lease rows alone, by booking number. */
  leaseOnlyBookings?(caller: CallerIdentity, bookings: ReadonlyArray<{ bed_id: string; booking_id: string; since: string }>, forCases: boolean): Promise<ReadonlySet<string>>;
  onRelease?(input: { bed: StoredBedRecord; caller: CallerIdentity; bookingId: string }): Promise<{ ok: true } | { ok: false; code?: CallErrorCategory; message: string }>;
  /**
   * Lets go of the addresses of the environment's segments (`bed/<bed>/ip/<address>`, which the booking workflow takes beside the devices
   * when addresses are asked for) that the caller holds himself. Asked when nobody holds the environment, so that the caller has no booking
   * of it: an address is no booking, and the release of a booking does not end an address that a later run of its lineage took. With
   * `bookingId` only the addresses that run holds. Never another member's row, and not while a job still runs on them. `addresses` are the
   * ones that a release run of this call ended, as they are written in the key (what another call let go meanwhile is not among them):
   * where it stopped halfway, those that had ended by then.
   */
  onReleaseAddresses?(input: { bed: StoredBedRecord; caller: CallerIdentity; bookingId?: string }): Promise<
    | { ok: true; addresses: string[] }
    | { ok: false; code?: CallErrorCategory; message: string; addresses?: string[] }
  >;
  onForceRelease?(input: { bed: StoredBedRecord; caller: CallerIdentity; reason: string }): Promise<{ ok: true } | { ok: false; code?: CallErrorCategory; message: string }>;
  /**
   * Takes the environment out of the Hub: what was made to verify on its devices is dissolved and the registration of its name is
   * withdrawn. Asked once the store has settled who may and that nobody holds it; the leases are asked again before anything is
   * changed, and refuse at the moment the name is let go when somebody took it in between. `note` is told to the member. A backing
   * that keeps the environments answers `leaseStates` with `unregistered` for it from then on and writes the unregistration down (`forgetBed`).
   */
  onUnregister?(input: { bed: StoredBedRecord; caller: CallerIdentity; reason: string }): Promise<
    | { ok: true; note?: string }
    | {
        ok: false;
        code?: CallErrorCategory;
        message: string;
        /** Set when it stopped after what the Hub had made for the environment was dissolved: nobody but its owner uses it any more, and the store keeps no share of it either. */
        dissolved?: true;
      }
  >;
  /**
   * Writes down that an environment is not registered any more, so that a start does not read its last saved state back, whoever
   * registers the name afterwards and by whatever door (an administrator who hands a name over from the command line registers the
   * prefix and says nothing of an inventory). Registering the environment through the component again saves a new state after it.
   */
  forgetBed?(bedId: string): Promise<void>;
  onAudit?(entry: BedAuditEntry): Promise<void>;
  /** The progress one member keeps for one environment name: a record belongs to the member, never to the name alone. */
  loadOnboarding?(ownerId: string, bedId: string): Promise<OnboardingProgressRecord | null>;
  saveOnboarding?(progress: OnboardingProgressRecord): Promise<void>;
}
