import { ExecutionReceipt, ExecutionRequirement } from '../../contracts/src/execution-context.ts';
import { at } from './definition.ts';

export type RequiredContexts = Record<string, ExecutionRequirement[]>;

/** Contexts are part of the verified artifact claim, never input from the caller of dispatch. */
export function requiredContexts(data: unknown, ids: unknown): RequiredContexts | null | undefined {
  const raw = at(data, '/execution_contexts');
  if (raw === undefined) return;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(ids)) return null;
  const items = new Set(ids), seen = new Set<number>();
  if (items.size !== ids.length || ids.some(id => typeof id !== 'string' || !id)) return null;
  const out: RequiredContexts = Object.create(null);
  for (const [id, rows] of Object.entries(raw)) {
    if (!items.has(id) || !Array.isArray(rows) || !rows.length) return null;
    const entries: ExecutionRequirement[] = [];
    for (const row of rows) {
      const parsed = ExecutionRequirement.safeParse(row);
      if (!parsed.success || seen.has(parsed.data.row) || parsed.data.row <= (entries.at(-1)?.row ?? 0)) return null;
      seen.add(parsed.data.row);
      entries.push(parsed.data);
    }
    out[id] = entries;
  }
  return seen.size ? out : null;
}

const sameIdentity = (a: { segment: string | null; identity: string }, b: typeof a) =>
  a.segment === b.segment && a.identity === b.identity;

/** The response is retained as raw evidence. A different job, row order, actor or restoration cannot satisfy this claim. */
export function matchesExecutionReceipt(expected: readonly ExecutionRequirement[], raw: unknown,
  request: unknown, sha256: string, item: string): boolean {
  if (!expected.length || expected.some((step, index) => step.row <= (expected[index - 1]?.row ?? 0))) return false;
  const parsed = ExecutionReceipt.safeParse(raw);
  if (!parsed.success) return false;
  const receipt = parsed.data;
  if (receipt.request_id !== request || receipt.sha256 !== sha256 || receipt.item !== item || receipt.rows.length !== expected.length) return false;
  return receipt.rows.every((entry, index) => {
    const step = expected[index];
    if (entry.row !== step.row || entry.object !== step.object || entry.method !== step.method || entry.context !== step.context ||
        entry.command_sha256 !== step.command_sha256 || !sameIdentity(entry.entered, step) || !sameIdentity(entry.executing, step) ||
        !sameIdentity(entry.restored, entry.before)) return false;
    if (!step.input_register) return !entry.input && entry.executed_sha256 === step.command_sha256;
    const input = entry.input;
    return !!input && input.source_row < step.row && input.register === step.input_register
      && input.selected_sha256 === input.consumed_sha256 && entry.executed_sha256 !== step.command_sha256;
  });
}
