import { join } from 'node:path';
import { MAX_BYTES, sha256 } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { rejectionDigest } from '../functions/rework-history.ts';
import { readOwnedRegularFile, writeOwnedRegularFile } from '../functions/source-cache.ts';
import { isRecord } from '../functions/text.ts';
import type { CaseState, PipelineState } from './pipeline.ts';
import { resolveCwdRoots, resolveExistingDirInsideCwd, resolveInsideCwd } from './workspace-path.ts';

// The writer and its check share a run directory and a target plan path. A scope can renumber the run's item files.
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

export async function bindReworkCheck(state: Pick<PipelineState, 'plan_dir' | 'plan_run'>, c: Pick<CaseState, 'k' | 'plan' | 'autoid' | 'prior' | 'prior_rejections'>): Promise<void> {
  const path = location(state.plan_dir, join('cases', c.k, 'plan', c.plan.index + '.json'), state.plan_run, c.plan.item, c.autoid);
  if (!path) return;
  const commands = new Map<string, number>();
  const round = (c.prior?.length ?? 0) + 1;
  const latest = c.prior?.at(-1);
  if (latest?.plans && latest.returns && latest.attribution !== 'target_side') {
    for (const r of c.prior_rejections ?? []) {
      if (!r.normalized_command || !Number.isSafeInteger(r.round) || r.round < 1) continue;
      const digest = rejectionDigest(r.normalized_command);
      if (!commands.has(digest)) commands.set(digest, r.round);
    }
  }
  const previous = await readOwnedRegularFile(path.file, MAX_BYTES);
  if (!commands.size && !previous) return;
  const binding = sha256(JSON.stringify([path.binding, round, [...commands]]));
  const text = commands.size ? JSON.stringify({ binding, round, commands: [...commands] }) : '';
  if (text !== previous?.toString('utf8')) await writeOwnedRegularFile(path.file, text);
}

export async function reworkCheck(directory: string, file: string, run: unknown, plan: unknown): Promise<ReadonlyMap<string, number> | undefined> {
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
      !Array.isArray(raw.commands) || !raw.commands.length) return;
  const commands = new Map<string, number>();
  for (const row of raw.commands) {
    if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== 'string' || !/^[a-f0-9]{64}$/.test(row[0]) ||
        !Number.isSafeInteger(row[1]) || row[1] < 1 || commands.has(row[0])) return;
    commands.set(row[0], row[1]);
  }
  if (raw.binding === sha256(JSON.stringify([path.binding, raw.round, raw.commands]))) return commands;
}
