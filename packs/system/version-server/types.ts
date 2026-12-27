// Generic domain contracts for version-server discovery, artifact checksum verification, and failure-safe upgrade orchestration.
import { z } from 'zod';

/** The code of an artifact whose bytes are not those the catalog names. */
export const CHECKSUM_MISMATCH = 'version-server.checksum_mismatch';

export const UPGRADE_STAGES = [
  'fetch_xml',
  'download_image',
  'checksum_verify',
  'transfer_to_bed',
  'pre_flash_backup',
  'apply_image',
  'reboot_and_probe_version',
] as const;

export type UpgradeStageName = (typeof UPGRADE_STAGES)[number];

export const UpgradeStageRecordSchema = z.strictObject({
  step: z.enum(UPGRADE_STAGES),
  device: z.string().min(1).max(128),
  outcome: z.enum(['done', 'failed', 'skipped', 'pending']),
  detail: z.string().max(500).optional(),
});

export type UpgradeStageRecord = z.infer<typeof UpgradeStageRecordSchema>;

export const RecoverableStateSchema = z.strictObject({
  confirmed: z.boolean(),
  observed_build: z.string().max(200).nullable(),
  rollback_ready: z.boolean(),
  partition_intact: z.boolean(),
  rollback_claim_permitted: z.boolean(),
  summary: z.string().min(1).max(500),
});

export type RecoverableState = z.infer<typeof RecoverableStateSchema>;

export const VersionCatalogEntrySchema = z.strictObject({
  product: z.string().max(128),
  version_line: z.string().max(128),
  build: z.string().min(1).max(200),
  version: z.string().min(1).max(128),
  xml: z.string().min(1).max(255),
  artifact_url: z.string().min(1).max(512),
  size_bytes: z.number().int().nonnegative(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  estimated_install_seconds: z.number().int().nonnegative(),
  target_models: z.array(z.string().min(1).max(128)).max(64).default([]),
});

export type VersionCatalogEntry = z.infer<typeof VersionCatalogEntrySchema>;

export const VersionUpgradeResultSchema = z.strictObject({
  schema: z.literal('version-server-upgrade@1'),
  ok: z.boolean(),
  bed_id: z.string().min(1).max(128),
  target_build: z.string().min(1).max(200),
  estimated_install_seconds: z.number().int().nonnegative(),
  estimated_display: z.string().min(1).max(500),
  confirmation_required: z.boolean(),
  awaiting_confirmation: z.boolean(),
  status: z.enum(['planned', 'succeeded', 'failed', 'unknown']),
  failed_step: z.enum(UPGRADE_STAGES).optional(),
  failed_device: z.string().min(1).max(128).optional(),
  log_excerpt: z.string().max(1000).optional(),
  error_text: z.string().max(1000).optional(),
  recoverable_state: RecoverableStateSchema,
  stages: z.array(UpgradeStageRecordSchema),
});

export type VersionUpgradeResult = z.infer<typeof VersionUpgradeResultSchema>;

export interface DeviceUpgradeTarget {
  device: string;
  current_build: string | null;
  model?: string;
}

export interface StageStepExecutionResult {
  ok: boolean;
  log_excerpt?: string;
  observed_build?: string | null;
  partition_intact?: boolean;
  rollback_ready?: boolean;
}

export interface UpgradeExecutorHooks {
  transferToBed(input: { device: string; build: string; imageBytes: Uint8Array; sha256: string }): Promise<StageStepExecutionResult>;
  preFlashBackup(input: { device: string; previousBuild: string | null }): Promise<StageStepExecutionResult>;
  applyImage(input: { device: string; build: string; sha256: string }): Promise<StageStepExecutionResult>;
  rebootAndProbeVersion(input: { device: string; targetBuild: string; previousBuild: string | null }): Promise<StageStepExecutionResult>;
}
