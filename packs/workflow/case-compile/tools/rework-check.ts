import { join } from 'node:path';
import { MAX_BYTES, sha256 } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { rejectionKey, type PriorDeviceRejection, type RejectionKey } from '../functions/rework-history.ts';
import { readOwnedRegularFile, writeOwnedRegularFile } from '../functions/source-cache.ts';
import { isRecord } from '../functions/text.ts';
import type { CaseState, PipelineState } from './pipeline.ts';
import { resolveCwdRoots, resolveExistingDirInsideCwd, resolveInsideCwd } from './workspace-path.ts';

// The writer and its check share a run directory and a target plan path.
function location(directory: string, file: string, run: string, item: string, autoid: string) {
  const cwd = resolveCwdRoots();
  const target = resolveInsideCwd(cwd, file, '--file'), dir = resolveExistingDirInsideCwd(cwd, directory, '--run');
  if (!run || !item || !autoid || target.lexical !== target.canonical || dir.lexical !== dir.canonical ||
      !/^cases\/\d+\/plan\/\d+\.json$/.test(target.relative)) return null;
  return {
    file: join(dir.canonical, 'check-plan-rework-' + sha256(target.relative) + '.json'),
    binding: sha256(JSON.stringify([cwd.canonical, dir.relative, target.relative, run, item, autoid])),
  };
}

const HEX = /^[a-f0-9]{64}$/;

/**
 * Hands the writer's own check the commands a device refused in the rounds before: as digests of the words and the calls that sent them, bound to the
 * plan file, the run and the case, and never the command or the device's reply. Which commands may be sent again is the pipeline's rule
 * (a failure the analysis puts on the device is confirmed on the device), so a case whose last analysis does so gets none.
 */
export async function bindReworkCheck(
  state: Pick<PipelineState, 'plan_dir' | 'plan_run'>,
  c: Pick<CaseState, 'k' | 'plan' | 'autoid' | 'prior' | 'prior_rejections'>,
  rejections: readonly PriorDeviceRejection[] = c.prior_rejections ?? [],
): Promise<void> {
  const path = location(state.plan_dir, join('cases', c.k, 'plan', c.plan.index + '.json'), state.plan_run, c.plan.item, c.autoid);
  if (!path) return;
  const round = (c.prior?.length ?? 0) + 1;
  const latest = c.prior?.at(-1);
  const keys: RejectionKey[] = [];
  if (latest?.plans && latest.returns && latest.attribution !== 'target_side') {
    for (const r of rejections) if (r.normalized_command && Number.isSafeInteger(r.round) && r.round >= 1) keys.push(rejectionKey(r));
  }
  const previous = await readOwnedRegularFile(path.file, MAX_BYTES);
  if (!keys.length && !previous) return;
  const binding = sha256(JSON.stringify([path.binding, round, keys]));
  const text = keys.length ? JSON.stringify({ binding, round, rejections: keys }) : '';
  if (text !== previous?.toString('utf8')) await writeOwnedRegularFile(path.file, text);
}

const calls = (value: unknown): value is Array<{ object: string; method: string }> =>
  Array.isArray(value) && value.every((row) => isRecord(row) && typeof row.object === 'string' && typeof row.method === 'string');

/** The refused commands bound to this plan file, run and case, or nothing when the binding does not hold. */
export async function reworkCheck(directory: string, file: string, run: unknown, plan: unknown): Promise<readonly RejectionKey[] | undefined> {
  if (!isRecord(run) || typeof run.run !== 'string' || !Array.isArray(run.items) || !isRecord(plan) || typeof plan.item !== 'string') return;
  const items = run.items.filter(row => isRecord(row) && row.id === plan.item);
  const fields = items.length === 1 && isRecord(items[0].fields) ? items[0].fields : null;
  if (!fields || typeof fields.autoid !== 'string') return;
  const path = location(directory, file, run.run, plan.item, fields.autoid);
  if (!path) return;
  const bytes = await readOwnedRegularFile(path.file, MAX_BYTES);
  if (!bytes?.length) return;
  const raw: unknown = JSON.parse(bytes.toString('utf8'));
  if (!isRecord(raw) || typeof raw.round !== 'number' || !Number.isSafeInteger(raw.round) || raw.round < 2 ||
      !Array.isArray(raw.rejections) || !raw.rejections.length) return;
  const keys: RejectionKey[] = [];
  for (const row of raw.rejections) {
    if (!isRecord(row) || !Number.isSafeInteger(row.round) || (row.round as number) < 1 || (row.source !== 'syntax_rejected' && row.source !== 'execution_refused') ||
        typeof row.exact !== 'string' || !HEX.test(row.exact) || typeof row.loose !== 'string' || !HEX.test(row.loose) ||
        (row.sent_through !== undefined && !calls(row.sent_through))) return;
    keys.push({ round: row.round as number, source: row.source, exact: row.exact, loose: row.loose, ...(row.sent_through ? { sent_through: row.sent_through } : {}) });
  }
  if (raw.binding === sha256(JSON.stringify([path.binding, raw.round, keys]))) return keys;
}
