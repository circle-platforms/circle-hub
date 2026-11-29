// A pack version published before model 97 is code and declarations of the older vocabulary: nothing of it is converted, since
// what its functions return cannot be (decision 206 converts records, not packs). It is refused where it is used, by name and with
// the next step: a new run on it is not opened, a result is not asked of it, and a member is not left with one error per check.
import type { LoadedWorkflow } from '../../ports.ts';
import { IntegrityError } from '../../records/api.ts';
import { Refusal, protocolError } from './errors.ts';
import { retiredVocabularyInPackFile } from '../../../contracts/src/stored-vocabulary.ts';

type Held = Pick<LoadedWorkflow, 'pack' | 'manifest' | 'readJson' | 'checks'>;
const decided = new Map<string, string | null>();

/**
 * Where a published pack version still holds a word model 97 retired, in a place that makes it unusable now, or null. Read from
 * the parsed files by position, once for a digest. A pack whose checks are all core interpreters works as it did (the words in its
 * samples are used only when a version is published: a frozen pack of this kind still replays); a pack with a check function
 * answers in the words it was written in, which its samples show (the expected verdict of a sample); a range table that a check
 * reads and that gives the retired verdict for an empty set is read by the core interpreter at every run. The declarations
 * (requirements) of a version that holds a retired word do not parse, and the registry says so when it opens the version.
 */
export function retiredVocabularyOf(workflow: Held): string | null {
  // A digest names its files, so the digest decides; the count of files keeps a test that swaps a manifest from being answered by a stale entry.
  const key = `${workflow.pack.digest}/${workflow.manifest.files.length}`;
  const cached = decided.get(key);
  if (cached !== undefined) return cached;
  const functions = workflow.checks.some((check) => check.function !== undefined);
  const tables = new Set(workflow.checks.flatMap((check) => (check.interpreter !== undefined && check.table !== undefined ? [check.table] : [])));
  let found: string | null = null;
  for (const file of workflow.manifest.files) {
    if (!file.path.endsWith('.json') || !((functions && file.path.startsWith('samples/')) || tables.has(file.path))) continue;
    let value: unknown;
    try { value = workflow.readJson(file.path); } catch { continue; }
    found = retiredVocabularyInPackFile(file.path, value);
    if (found !== null) break;
  }
  decided.set(key, found);
  if (decided.size > 512) decided.delete(decided.keys().next().value!);
  return found;
}

/** The refusal's text and fix, by the pack version it names. */
export function outOfDateText(ref: string, where: string, forRun: string | null): { message: string; fix: string } {
  return {
    message: `任务包 ${ref} 是升级前发布的版本：${where}。这版 Hub 只认 pass、fail、inconc、error、none，它的检查会全部出错，所以${forRun === null ? '没有开运行' : `运行 ${forRun} 的这次提交没有核验`}`,
    fix: forRun === null
      ? '请管理员载入这个任务包的新版本（升级流程随版本载入；也可以 circle-hub pack publish 发布新修订）后再用 start_run 开始'
      : '请管理员载入这个任务包的新版本；新版本载入后，用 start_run 以本运行为 predecessor 开新修订，再提交；这个运行和它已经交的内容不改写',
  };
}

/** The refusal for the error the registry gives when it opens a published version whose declarations hold the retired words; null for any other error. */
export function outOfDateRefusal(error: unknown): Refusal | null {
  if (!(error instanceof IntegrityError) || error.detail.pack_out_of_date !== true) return null;
  return new Refusal([protocolError('SUBMISSION_SCHEMA_VIOLATION', error.message, { path: '/pack', fix: error.fix ?? '请管理员载入这个任务包的新版本' })]);
}
