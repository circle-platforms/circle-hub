// Whether the executor has published other rules since an earlier run of the compile. Its rules are the contract that a plan run freezes when it is opened, and whatever a round sends runs under the one that the plan
// run of this round froze. An executor was replaced in the middle of a compile and sent commands that the one before it had refused (2026-12-24). Nothing told the writer of a case and its analyst that the refusals
// were from before: the writer left the commands out for three more rounds, and the analyst took the refusal for standing.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isRecord } from './text.ts';

/** The digest of the contract a plan run froze, null where it cannot be read. By its content, for a new version of an executor can state the same version, calls and parameters, and other digests of its own files. */
async function rulesOf(planRun: string): Promise<string | null> {
  const sources: unknown = await readFile(join(planRun, 'sources.json'), 'utf8').then((text) => JSON.parse(text)).catch(() => null), contract = Array.isArray(sources) ? sources.filter(isRecord).find((row) => row.slot === 'contract') : undefined;
  return typeof contract?.sha256 === 'string' ? contract.sha256 : null;
}

/** Asked of the directory of a round: whether its runs were made under other rules than those the plan run in `planRun` froze. No where the rules of one of the two cannot be read. */
export async function otherRulesThan(planRun: string): Promise<(round: string) => Promise<boolean>> {
  const now = await rulesOf(planRun);
  return async (round) => { const then = now === null ? null : await rulesOf(join(round, 'plan-run')); return then !== null && then !== now; };
}

/** The fact in the words of a task, which has it once for each group of runs. */
export const rulesSince = (runs: string): string => `The executor has published other rules since ${runs}.`;

/**
 * What the rules of the executor say that it does by itself (runtime.block_model.facts), as a section of a task: word for word, and nothing of the program's beside the heading, which says whose words they are. An executor
 * that makes a partition before the first step of a case said so nowhere. A writer read the device, saw no partition and wrote the command that makes one, which that executor does not send: a round for nothing (2026-12-25).
 */
export const executorFactLines = (facts: readonly string[] = [], heading = '## What the rules of the executor say of it, word for word'): string[] => (facts.length ? [heading, ...facts.map((fact) => `- ${fact}`)] : []);
/** The heading for an auditor, whose role is to judge from the brief and from the note on the case, and from nothing else. */
export const AS_A_NOTE = '## Note on this case: what the rules of the executor say of it, word for word';
