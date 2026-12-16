// What a run depends on, and whether a later state of the Hub changed it: the knowledge its workflow is bound to (decision 254, W03 R[9]),
// and the runs that continued it.
import type { RunRecord } from '../../../contracts/src/run.ts';
import type { LoadedWorkflow } from '../../ports.ts';
import type { StoredRecord } from '../../records/api.ts';
import type { EngineContext } from './deps.ts';
import { latestAcceptedDigest } from './result-summary.ts';
import { successorsOf } from './store.ts';

/**
 * Whether a root that differs from the one the run sealed holds the same knowledge for the run (decision 254): of the product's knowledge a
 * run depends on what its workflow is bound to, the catalogs it names, and on the product pack; the rest of the tree, the manuals among it,
 * is reference and no condition of a run. False wherever that cannot be said, so that the root stays the measure: a product pack that
 * changed or that the run did not record, a workflow bound to no catalog, a run that bound a view of the knowledge (it follows the root),
 * a catalog one of the roots does not declare, a comparison that could not be read.
 */
export async function sameDependedKnowledge(ctx: EngineContext, run: RunRecord, workflow: LoadedWorkflow, now: { root: string; product_pack: string }, traceId: string | null): Promise<boolean> {
  if (run.root === undefined || run.root === now.root) return false;
  if (run.product_pack_digest === undefined || run.product_pack_digest !== now.product_pack) return false;
  const bound = [...new Set([...workflow.workflow.product.catalogs, ...(workflow.knowledge?.requires ?? []).map((one) => one.catalog)])];
  const viewBound = (run.sources ?? []).some((source) => source.external?.startsWith('knowledge:') === true);
  const compare = ctx.deps.knowledge.sameCatalog;
  if (bound.length === 0 || viewBound || compare === undefined) return false;
  for (const id of bound) {
    const same = await compare(run.root, now.root, id).then((one) => one === true, (error: unknown) => {
      ctx.log({ traceId, run: run.run, what: 'inputs_now', detail: `the catalog ${id} could not be compared between the sealed root and the root now: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500) });
      return false;
    });
    if (!same) return false;
  }
  return true;
}

/**
 * Whether a run that took no accepted submission was continued: a later run of its runner, opened with it as predecessor directly or through
 * runs that took none either, has an accepted result. A batched compile opens runs that never take a submission of their own, since each
 * batch is checked in the runs that follow it (decision 241); asking their runner to dispose of each at its deadline asks about work that
 * was done elsewhere.
 */
export async function continuedWithResult(ctx: EngineContext, stored: StoredRecord<RunRecord>): Promise<boolean> {
  const owner = (run: RunRecord): string | undefined => run.runner ?? run.configurer;
  const runner = owner(stored.body), seen = new Set<string>([stored.body.run]);
  let frontier = [stored.body.run];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const successor of await successorsOf(ctx.deps.records.store, id)) {
        if (seen.has(successor.body.run) || owner(successor.body) !== runner) continue;
        seen.add(successor.body.run);
        if (await latestAcceptedDigest(ctx.deps.records.store, successor.body.run)) return true;
        next.push(successor.body.run);
      }
    }
    frontier = next;
  }
  return false;
}
