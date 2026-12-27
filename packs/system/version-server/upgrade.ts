// Reusable generic upgrade orchestration and failure protection (09-3 & Step 15):
// - Always discloses target build & estimated install seconds before touching any device;
// - Never flashes silently in multi-version switching / confirmation-gated calls;
// - Aborts immediately on first step failure with { failed_step, failed_device, log_excerpt, recoverable_state };
// - Forbids claiming automatic rollback to the previous version unless reboot_and_probe_version actually observed it.
import { formatCallErrorEnglish } from '../../../contracts/generated/protocol.ts';
import { countOf } from '../../../contracts/src/english.ts';
import type { VersionServerClient } from './mcp-server.ts';
import { CHECKSUM_MISMATCH } from './types.ts';
import type { DeviceUpgradeTarget, RecoverableState, UpgradeExecutorHooks, UpgradeStageName, UpgradeStageRecord, VersionUpgradeResult } from './types.ts';

export interface RunUpgradePlanInput {
  client: VersionServerClient;
  bed_id: string;
  target_build: string;
  devices: readonly DeviceUpgradeTarget[];
  executor: UpgradeExecutorHooks;
  /** True only when user has explicitly confirmed after seeing estimated duration (required on multi-version switches). */
  confirmed?: boolean;
  /** True when caller switches builds across multiple versions on the same bed (Step 15 S15-6). */
  multi_version_switch?: boolean;
  /** When true, always require explicit confirmation even on single-version installs. */
  require_confirmation?: boolean;
  /** Optional observer called immediately after estimating duration and before any confirmation gate or device flash. */
  onPreUpgradeDisclosure?: (info: { bed_id: string; target_build: string; estimated_install_seconds: number; disclosure: string }) => void;
}

function unverifiedRecoverableState(step: UpgradeStageName, hookResult: { observed_build?: string | null; partition_intact?: boolean; rollback_ready?: boolean } | undefined, previousBuild: string | null): RecoverableState {
  const observed = hookResult?.observed_build ?? null;
  const partitionIntact = hookResult?.partition_intact ?? step !== 'apply_image';
  const rollbackReady = hookResult?.rollback_ready ?? true;
  const confirmedRollback = step === 'reboot_and_probe_version' && observed !== null && previousBuild !== null && observed === previousBuild;
  if (confirmedRollback) {
    return {
      confirmed: true,
      observed_build: observed,
      rollback_ready: rollbackReady,
      partition_intact: partitionIntact,
      rollback_claim_permitted: true,
      summary: `The step ${step} read the former build ${observed} on the device: the device is back on it.`,
    };
  }
  const detail =
    observed !== null
      ? `the device shows the build ${observed}, which is not known to be the former one (${previousBuild ?? 'unknown'})`
      : `the install stopped at the step ${step}, and no build was read on the device after it`;
  const posture = rollbackReady
    ? 'The former system is still on a partition, and the device can be restored over its console or its management port'
    : 'An administrator has to restore the device over its console or its serial port';
  return {
    confirmed: observed !== null,
    observed_build: observed,
    rollback_ready: rollbackReady,
    partition_intact: partitionIntact,
    rollback_claim_permitted: false,
    summary: `That the device went back to its former build was not observed: ${detail}. ${posture}.`,
  };
}

/** Runs pre-install duration disclosure, confirmation gate, checksum verification, and failure-protected staged upgrade. */
export async function executeBedVersionUpgrade(input: RunUpgradePlanInput): Promise<VersionUpgradeResult> {
  const stages: UpgradeStageRecord[] = [];
  const needConfirm = input.confirmed !== true;
  const targets = input.devices.filter((d) => d.current_build !== input.target_build);
  const estimateCount = Math.max(targets.length, 1);

  const estimate = await input.client.estimateUpgrade({
    build: input.target_build,
    device_count: estimateCount,
    ...(targets[0]?.model ? { target_model: targets[0].model } : {}),
  });

  if (!estimate.ok) {
    stages.push({ step: 'fetch_xml', device: input.devices[0]?.device ?? input.bed_id, outcome: 'failed', detail: estimate.message });
    return {
      schema: 'version-server-upgrade@1',
      ok: false,
      bed_id: input.bed_id,
      target_build: input.target_build,
      estimated_install_seconds: 0,
      estimated_display: 'unknown',
      confirmation_required: needConfirm,
      awaiting_confirmation: false,
      status: 'failed',
      failed_step: 'fetch_xml',
      failed_device: input.devices[0]?.device ?? input.bed_id,
      error_text: estimate.message,
      recoverable_state: unverifiedRecoverableState('fetch_xml', { observed_build: input.devices[0]?.current_build ?? null, partition_intact: true, rollback_ready: true }, null),
      stages,
    };
  }

  input.onPreUpgradeDisclosure?.({
    bed_id: input.bed_id,
    target_build: input.target_build,
    estimated_install_seconds: estimate.estimated_install_seconds,
    disclosure: estimate.disclosure,
  });

  if (needConfirm && input.confirmed !== true) {
    return {
      schema: 'version-server-upgrade@1',
      ok: false,
      bed_id: input.bed_id,
      target_build: input.target_build,
      estimated_install_seconds: estimate.estimated_install_seconds,
      estimated_display: estimate.disclosure,
      confirmation_required: true,
      awaiting_confirmation: true,
      status: 'planned',
      recoverable_state: {
        confirmed: true,
        observed_build: input.devices[0]?.current_build ?? null,
        rollback_ready: true,
        partition_intact: true,
        rollback_claim_permitted: false,
        summary: 'No device was changed yet.',
      },
      stages: [],
    };
  }

  if (targets.length === 0) {
    return {
      schema: 'version-server-upgrade@1',
      ok: true,
      bed_id: input.bed_id,
      target_build: input.target_build,
      estimated_install_seconds: 0,
      estimated_display: `Every device under test has the build ${input.target_build} already, and nothing has to be installed.`,
      confirmation_required: needConfirm,
      awaiting_confirmation: false,
      status: 'succeeded',
      recoverable_state: {
        confirmed: true,
        observed_build: input.target_build,
        rollback_ready: true,
        partition_intact: true,
        rollback_claim_permitted: false,
        summary: `Every device has the build ${input.target_build}.`,
      },
      stages: input.devices.map((d) => ({ step: 'reboot_and_probe_version', device: d.device, outcome: 'skipped', detail: 'has the build already' })),
    };
  }

  const anchorDevice = targets[0]!.device;
  const catalog = await input.client.lookupXml({ build: input.target_build });
  if (!catalog.ok || catalog.entries.length === 0) {
    const msg = catalog.message ?? formatCallErrorEnglish('not_found', `The version catalog has no build ${input.target_build}`, 'An administrator checks the catalog of the version server');
    stages.push({ step: 'fetch_xml', device: anchorDevice, outcome: 'failed', detail: msg });
    return {
      schema: 'version-server-upgrade@1',
      ok: false,
      bed_id: input.bed_id,
      target_build: input.target_build,
      estimated_install_seconds: estimate.estimated_install_seconds,
      estimated_display: estimate.disclosure,
      confirmation_required: needConfirm,
      awaiting_confirmation: false,
      status: 'failed',
      failed_step: 'fetch_xml',
      failed_device: anchorDevice,
      log_excerpt: msg,
      error_text: msg,
      recoverable_state: unverifiedRecoverableState('fetch_xml', { partition_intact: true, rollback_ready: true }, targets[0]!.current_build),
      stages,
    };
  }
  stages.push({ step: 'fetch_xml', device: anchorDevice, outcome: 'done' });

  const artifact = await input.client.getArtifact(input.target_build, { verify_bytes: true });
  if (!artifact.ok || artifact.bytes === undefined) {
    const isChecksum = !artifact.ok && artifact.code === CHECKSUM_MISMATCH;
    const step: UpgradeStageName = isChecksum ? 'checksum_verify' : 'download_image';
    const msg = !artifact.ok ? artifact.message : formatCallErrorEnglish('temporarily_unavailable', 'The file of the build could not be read', 'An administrator checks the version server');
    if (isChecksum) stages.push({ step: 'download_image', device: anchorDevice, outcome: 'done' });
    stages.push({ step, device: anchorDevice, outcome: 'failed', detail: msg });
    return {
      schema: 'version-server-upgrade@1',
      ok: false,
      bed_id: input.bed_id,
      target_build: input.target_build,
      estimated_install_seconds: estimate.estimated_install_seconds,
      estimated_display: estimate.disclosure,
      confirmation_required: needConfirm,
      awaiting_confirmation: false,
      status: 'failed',
      failed_step: step,
      failed_device: anchorDevice,
      log_excerpt: msg,
      error_text: msg,
      recoverable_state: unverifiedRecoverableState(step, { partition_intact: true, rollback_ready: true }, targets[0]!.current_build),
      stages,
    };
  }
  stages.push({ step: 'download_image', device: anchorDevice, outcome: 'done' });
  stages.push({ step: 'checksum_verify', device: anchorDevice, outcome: 'done', detail: `sha256:${artifact.entry.sha256}` });

  for (const target of targets) {
    const runStep = async (step: Exclude<UpgradeStageName, 'fetch_xml' | 'download_image' | 'checksum_verify'>, fn: () => Promise<{ ok: boolean; log_excerpt?: string; observed_build?: string | null; partition_intact?: boolean; rollback_ready?: boolean }>): Promise<VersionUpgradeResult | null> => {
      const outcome = await fn();
      if (outcome.ok) {
        if (step === 'reboot_and_probe_version' && outcome.observed_build !== input.target_build) {
          const mismatchMsg = `${target.device} shows the build ${outcome.observed_build ?? 'unknown'} after its restart, and ${input.target_build} was to be installed`;
          stages.push({ step, device: target.device, outcome: 'failed', detail: mismatchMsg });
          return {
            schema: 'version-server-upgrade@1',
            ok: false,
            bed_id: input.bed_id,
            target_build: input.target_build,
            estimated_install_seconds: estimate.estimated_install_seconds,
            estimated_display: estimate.disclosure,
            confirmation_required: needConfirm,
            awaiting_confirmation: false,
            status: 'failed',
            failed_step: step,
            failed_device: target.device,
            log_excerpt: outcome.log_excerpt ?? mismatchMsg,
            error_text: formatCallErrorEnglish('temporarily_unavailable', `${mismatchMsg}. The install stopped, and no further device was touched`),
            recoverable_state: unverifiedRecoverableState(step, outcome, target.current_build),
            stages,
          };
        }
        stages.push({ step, device: target.device, outcome: 'done', ...(outcome.log_excerpt ? { detail: outcome.log_excerpt } : {}) });
        return null;
      }
      stages.push({ step, device: target.device, outcome: 'failed', ...(outcome.log_excerpt ? { detail: outcome.log_excerpt } : {}) });
      return {
        schema: 'version-server-upgrade@1',
        ok: false,
        bed_id: input.bed_id,
        target_build: input.target_build,
        estimated_install_seconds: estimate.estimated_install_seconds,
        estimated_display: estimate.disclosure,
        confirmation_required: needConfirm,
        awaiting_confirmation: false,
        status: 'failed',
        failed_step: step,
        failed_device: target.device,
        ...(outcome.log_excerpt !== undefined ? { log_excerpt: outcome.log_excerpt } : {}),
        error_text: formatCallErrorEnglish('temporarily_unavailable', `The install failed on ${target.device} at the step ${step}. It stopped there, and no further device was touched`),
        recoverable_state: unverifiedRecoverableState(step, outcome, target.current_build),
        stages,
      };
    };

    const failTransfer = await runStep('transfer_to_bed', () =>
      input.executor.transferToBed({ device: target.device, build: input.target_build, imageBytes: artifact.bytes!, sha256: artifact.entry.sha256 }),
    );
    if (failTransfer !== null) return failTransfer;

    const failBackup = await runStep('pre_flash_backup', () =>
      input.executor.preFlashBackup({ device: target.device, previousBuild: target.current_build }),
    );
    if (failBackup !== null) return failBackup;

    const failApply = await runStep('apply_image', () =>
      input.executor.applyImage({ device: target.device, build: input.target_build, sha256: artifact.entry.sha256 }),
    );
    if (failApply !== null) return failApply;

    const failProbe = await runStep('reboot_and_probe_version', () =>
      input.executor.rebootAndProbeVersion({ device: target.device, targetBuild: input.target_build, previousBuild: target.current_build }),
    );
    if (failProbe !== null) return failProbe;
  }

  return {
    schema: 'version-server-upgrade@1',
    ok: true,
    bed_id: input.bed_id,
    target_build: input.target_build,
    estimated_install_seconds: estimate.estimated_install_seconds,
    estimated_display: estimate.disclosure,
    confirmation_required: needConfirm,
    awaiting_confirmation: false,
    status: 'succeeded',
    recoverable_state: {
      confirmed: true,
      observed_build: input.target_build,
      rollback_ready: true,
      partition_intact: true,
      rollback_claim_permitted: false,
      summary: `${countOf(targets.length, 'device')} restarted and ${targets.length === 1 ? 'shows' : 'show'} the build ${input.target_build}.`,
    },
    stages,
  };
}
