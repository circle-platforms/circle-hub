// Reusable generic upgrade orchestration and failure protection (09-3 & Step 15):
// - Always discloses target build & estimated install seconds before touching any device;
// - Never flashes silently in multi-version switching / confirmation-gated calls;
// - Aborts immediately on first step failure with { failed_step, failed_device, log_excerpt, recoverable_state };
// - Forbids claiming automatic rollback to the previous version unless reboot_and_probe_version actually observed it.
import type { VersionServerClient } from './mcp-server.ts';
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
      summary: `在 ${step} 实测读取到原版本 ${observed}，已核实回到原版本。`,
    };
  }
  const detail =
    observed !== null
      ? `实测设备版本为 ${observed}（未证实回到原版本 ${previousBuild ?? '未知'}）`
      : `在 ${step} 阶段中止，尚未通过 reboot_and_probe_version 实测读回原版本号`;
  const posture = rollbackReady
    ? '主分区保留原系统或双分区回滚区就绪，可通过控制口/管理口重装恢复'
    : '需要管理员介入通过控制台/串口恢复';
  return {
    confirmed: observed !== null,
    observed_build: observed,
    rollback_ready: rollbackReady,
    partition_intact: partitionIntact,
    rollback_claim_permitted: false,
    summary: `未实测回退到原版本：${detail}；${posture}。`,
  };
}

/** Runs pre-install duration disclosure, confirmation gate, checksum verification, and failure-protected staged upgrade. */
export async function executeBedVersionUpgrade(input: RunUpgradePlanInput): Promise<VersionUpgradeResult> {
  const stages: UpgradeStageRecord[] = [];
  const needConfirm = Boolean(input.multi_version_switch || input.require_confirmation);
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
      estimated_display: '未知',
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
        summary: '尚未开始升级任何设备，等待确认。',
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
      estimated_display: `所有目标设备已处于构建 ${input.target_build}，无须重装。`,
      confirmation_required: needConfirm,
      awaiting_confirmation: false,
      status: 'succeeded',
      recoverable_state: {
        confirmed: true,
        observed_build: input.target_build,
        rollback_ready: true,
        partition_intact: true,
        rollback_claim_permitted: false,
        summary: `所有设备已运行目标构建 ${input.target_build}。`,
      },
      stages: input.devices.map((d) => ({ step: 'reboot_and_probe_version', device: d.device, outcome: 'skipped', detail: '已是目标构建' })),
    };
  }

  const anchorDevice = targets[0]!.device;
  const catalog = await input.client.lookupXml({ build: input.target_build });
  if (!catalog.ok || catalog.entries.length === 0) {
    const msg = catalog.message ?? `不存在：版本目录 XML 未包含构建 ${input.target_build}。请检查版本服务器目录后重试。`;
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
    const isChecksum = !artifact.ok && artifact.message.includes('校验');
    const step: UpgradeStageName = isChecksum ? 'checksum_verify' : 'download_image';
    const msg = !artifact.ok ? artifact.message : '暂时不可用：未能读取构建构件字节。请检查版本服务器后重试。';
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
      error_text: `暂时不可用：${msg}`,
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
          const mismatchMsg = `设备 ${target.device} 重启后实测版本为 ${outcome.observed_build ?? '未知'}，与目标 ${input.target_build} 不符`;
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
            error_text: `暂时不可用：${mismatchMsg}。请检查设备恢复状态后处理。`,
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
        error_text: `暂时不可用：设备 ${target.device} 在 ${step} 阶段失败。请按恢复指引排查后重试。`,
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
      summary: `已确认全部 ${targets.length} 台设备重启并实测运行构建 ${input.target_build}。`,
    },
    stages,
  };
}
