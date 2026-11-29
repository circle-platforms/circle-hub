// Generic contracts for the 5th universal platform: automation-platform MCP server & store.
import { z } from 'zod';
import type { CallErrorCategory, KnowledgeGrantAction, LeaseOp } from '../../../contracts/generated/vocabulary.ts';

export const BedDeviceSchema = z.strictObject({
  name: z.string().min(1).max(128),
  role: z.string().min(1).max(64),
  model: z.string().max(128).optional(),
  management_ip: z.string().min(1).max(64),
  interfaces: z.array(z.string().min(1).max(64)).max(64),
  installed_build: z.string().max(200).optional(),
  dispatch_target: z.boolean(),
  health: z.enum(['healthy', 'degraded', 'unreachable', 'unknown']),
});
export type BedDevice = z.infer<typeof BedDeviceSchema>;

export const BedCapabilitiesSchema = z.strictObject({
  labels: z.record(z.string(), z.string().max(128)).default({}),
  licenses: z.array(z.string().min(1).max(128)).max(128).default([]),
});
export type BedCapabilities = z.infer<typeof BedCapabilitiesSchema>;

export const AutomationBedInventorySchema = z.strictObject({
  schema: z.literal('automation-bed-inventory@1'),
  bed_id: z.string().min(1).max(128),
  jump_host: z.string().min(1).max(255),
  gateway_endpoint: z.string().min(1).max(255),
  devices: z.array(BedDeviceSchema).min(1).max(256),
  capabilities: BedCapabilitiesSchema,
  reserved_ips: z.array(z.string().min(1).max(100)).max(256).default([]),
});
export type AutomationBedInventory = z.infer<typeof AutomationBedInventorySchema>;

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
  autoid: z.string().min(1).max(128),
  devices: z.record(z.string(), z.number().int().min(1)).default({}),
  models: z.record(z.string(), z.string().min(1).max(128)).optional(),
  device_models: z.array(z.strictObject({ role: z.string().min(1).max(64), model: z.string().min(1).max(128), count: z.number().int().min(1).optional() })).optional(),
  licenses: z.array(z.string().min(1).max(128)).default([]),
  labels: z.record(z.string(), z.string()).default({}),
});
export type CaseRequirementSpec = z.infer<typeof CaseRequirementSpecSchema>;

export const MatchNeedInputSchema = z.strictObject({
  target_build: z.string().min(1).max(200).optional(),
  devices: z.record(z.string(), z.number().int().min(1)).optional(),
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
  occupancy: { holder_id: string; holder_display: string; since: string; booking_id: string } | null;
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

export type BedAuditAction = Extract<LeaseOp, 'register' | 'acquire' | 'release' | 'force_release'> | 'share' | 'recheck' | 'upgrade' | 'clean' | 'repair' | 'onboarding_progress';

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
  /** The holder of the earliest lease row under the environment's prefix; null when no row is held. */
  occupancy: StoredBedRecord['occupancy'];
  /** The owner the lease registration of the environment's prefix names when it is not the one the store knows (a hand-over of a deleted member's environments does that); null otherwise. */
  owner: { user_id: string; display_name: string } | null;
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
  onRegister?(input: { bed: StoredBedRecord; owner: CallerIdentity }): Promise<{ ok: true; verification?: { bound: boolean; said: string } } | { ok: false; code?: CallErrorCategory; message: string }>;
  /**
   * Takes the environment for the caller. The number it answers with, when it has one, is the booking number: a backing that books
   * through a run answers with the run's number. Nothing in the store has changed when this is asked, and nothing changes if it refuses.
   */
  onAcquire?(input: { bed: StoredBedRecord; caller: CallerIdentity; bookingId: string }): Promise<{ ok: true; bookingId?: string } | { ok: false; code?: CallErrorCategory; message: string }>;
  onRelease?(input: { bed: StoredBedRecord; caller: CallerIdentity; bookingId: string }): Promise<{ ok: true } | { ok: false; code?: CallErrorCategory; message: string }>;
  onForceRelease?(input: { bed: StoredBedRecord; caller: CallerIdentity; reason: string }): Promise<{ ok: true } | { ok: false; code?: CallErrorCategory; message: string }>;
  onAudit?(entry: BedAuditEntry): Promise<void>;
  /** The progress one member keeps for one environment name: a record belongs to the member, never to the name alone. */
  loadOnboarding?(ownerId: string, bedId: string): Promise<OnboardingProgressRecord | null>;
  saveOnboarding?(progress: OnboardingProgressRecord): Promise<void>;
}
