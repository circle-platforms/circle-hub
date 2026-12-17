import { describeError } from './notes.ts';
import { isSha256 } from '../records/api.ts';
import type { ServerDeps } from './api.ts';

/** By space and digest: a version never changes, so it is read once; null where it declares no name. */
const KNOWN = new WeakMap<object, Map<string, string | null>>();
const MAX_KNOWN = 256;

/**
 * What the workflow a run froze calls its items (workflow.json item_label), for the words of an answer or a page. A version that cannot
 * be loaded again, or one that declares none, leaves the model's own word to the text; an answer is never refused for it.
 */
export async function itemLabelOf(deps: ServerDeps, run: { pack_digest: string; pack_space?: string }, note: (reason: string) => void): Promise<string | undefined> {
  // A run row without a frozen workflow version (or a Hub assembled without workflows) has nothing of its own to offer.
  if (deps.workflows === undefined || !isSha256(run.pack_digest)) return undefined;
  const known = KNOWN.get(deps.workflows) ?? new Map<string, string | null>();
  KNOWN.set(deps.workflows, known);
  const key = `${run.pack_space ?? 'team'}/${run.pack_digest}`, seen = known.get(key);
  if (seen !== undefined) return seen ?? undefined;
  try {
    const loaded = await deps.workflows.byDigest(run.pack_digest, run.pack_space);
    if (loaded === null) return undefined;
    if (known.size >= MAX_KNOWN) known.clear();
    const label = loaded.workflow.item_label ?? null;
    known.set(key, label);
    return label ?? undefined;
  } catch (error) {
    note(`the item label of the workflow of a run was not read: ${describeError(error)}`.slice(0, 500));
    return undefined;
  }
}
