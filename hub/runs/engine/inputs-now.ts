// What a run sealed when it was opened, set beside what a run opened now would seal: the workflow pack, the knowledge root with the product
// pack that made it, and each source the Hub read from an external system (decision 232). A client that goes on with an earlier run asks this
// first: work made from inputs that have changed is made again, work whose inputs are the same is kept. The knowledge is resolved by the same
// function a start resolves it with, so the reading before a run (and the seeding again it may start) is the one a new run would get.
import type { RunRecord } from '../../../contracts/src/run.ts';
import { sameOriginal } from '../../knowledge/api.ts';
import type { RunInputsNow } from '../../ports.ts';
import type { Principal, StoredRecord } from '../../records/api.ts';
import type { EngineContext } from './deps.ts';
import { Refusal } from './errors.ts';
import { resolveTarget } from './target.ts';

const PURPOSE = '核对运行的输入现在是否相同';
/** The external identity a source was asked by: the revision the Hub read is cut off, and an @ that withRevision escaped is put back. */
const unpinned = (external: string): string => external.replace(/@[^@]*$/, '').replaceAll('%40', '@');

export async function inputsNowOf(ctx: EngineContext, user: Principal, stored: StoredRecord<RunRecord>, traceId: string): Promise<RunInputsNow> {
  const run = stored.body, id = run.pack.split('@')[0]!;
  const current = await ctx.deps.workflows.forUser(user, id, run.pack_space).catch(() => null);
  const pack = { sealed: run.pack, now: current === null ? null : `${current.pack.id}@${current.pack.version}`, changed: current === null ? null : current.pack.digest !== run.pack_digest };

  let knowledge: RunInputsNow['knowledge'] = null;
  if (run.product !== undefined && run.root !== undefined) {
    const sealed = { root: run.root, product_pack: run.product_pack_digest ?? null };
    const workflow = current ?? await ctx.deps.workflows.byDigest(run.pack_digest, run.pack_space).catch(() => null);
    if (workflow === null) knowledge = { sealed, now: null, changed: null, reason: '读不到这个运行的工作流包' };
    else {
      try {
        const target = await resolveTarget(ctx, user, workflow, { pack: id, product: run.product, ...(run.version === undefined ? {} : { version: run.version }), ...(run.build === undefined ? {} : { build: run.build }), inputs: {} } as Parameters<typeof resolveTarget>[3], ctx.now().toISOString(), traceId);
        if (target.root === null || target.product === null) knowledge = { sealed, now: null, changed: null, reason: '现在没有可以锁定的知识根' };
        else {
          const now = { root: target.root.root, product_pack: target.product.digest };
          knowledge = { sealed, now, changed: now.root !== sealed.root || (sealed.product_pack !== null && now.product_pack !== sealed.product_pack) };
        }
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        const pending = error.errors.some((one) => one.code === 'SOURCE_RETRYABLE');
        knowledge = { sealed, now: null, changed: null, ...(pending ? { pending: true as const } : {}), reason: error.errors[0]?.message ?? '现在解析不出这个运行的版本' };
      }
    }
  }

  const sources: RunInputsNow['sources'] = [];
  for (const source of run.sources ?? []) {
    const sha = /^src:([0-9a-f]{64})$/.exec(source.reference)?.[1];
    // A view of the knowledge follows the root, which is answered above; a source with no external identity was handed in as bytes.
    if (source.external === undefined || sha === undefined || source.external.startsWith('knowledge:')) continue;
    const asked = unpinned(source.external);
    let changed: boolean | null = null;
    try {
      if (await ctx.deps.external.accepts(asked, { principal: user, purpose: PURPOSE })) {
        const read = await ctx.deps.external.read(asked, { principal: user, purpose: PURPOSE });
        if (read.ok && read.artifacts.length > 0) changed = !sameOriginal(read.artifacts, sha);
      }
    } catch { changed = null; }
    sources.push({ slot: source.slot ?? null, external: asked, changed });
  }
  return { schema: 'run-inputs@1', run: run.run, pack, knowledge, sources };
}
