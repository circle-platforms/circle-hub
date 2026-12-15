// What a run sealed when it was opened, set beside what a run opened now would seal: the workflow pack, the knowledge root with the product
// pack that made it, each source the Hub read from an external system, and the build on the devices its booking holds (decision 232). A client that goes on with an earlier run asks this
// first: work made from inputs that have changed is made again, work whose inputs are the same is kept. The knowledge is resolved by the same
// function a start resolves it with, so the reading before a run (and the seeding again it may start) is the one a new run would get.
import type { RunRecord } from '../../../contracts/src/run.ts';
import { sameOriginal } from '../../knowledge/api.ts';
import type { RunInputsNow } from '../../ports.ts';
import type { Principal, StoredRecord } from '../../records/api.ts';
import type { EngineContext } from './deps.ts';
import { Refusal } from './errors.ts';
import { lineageOf } from './lineage.ts';
import { resolveTarget } from './target.ts';

const PURPOSE = '核对运行的输入现在是否相同';
/** One build is written with dots or with underscores, in either case (the name a device echoes, the name the knowledge keeps). */
const fold = (name: string): string => name.toLowerCase().replaceAll('_', '.');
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
          const packChanged = sealed.product_pack !== null && now.product_pack !== sealed.product_pack;
          // Decision 254: of the product's knowledge a run depends on what its workflow is bound to, the catalogs it names (W03 R[9]); the rest
          // of the tree, the manuals among it, is reference and no condition of a run. A root that differs from the sealed one in nothing a
          // bound catalog holds is the same knowledge for the run, however its manuals changed. The root stays the measure wherever that cannot
          // be said: a workflow bound to no catalog, a run that did not record its product pack, a run that bound a view of the knowledge (it
          // follows the root), a catalog one of the roots does not declare, a comparison that could not be read.
          const bound = [...new Set([...workflow.workflow.product.catalogs, ...(workflow.knowledge?.requires ?? []).map((one) => one.catalog)])];
          const viewBound = (run.sources ?? []).some((source) => source.external?.startsWith('knowledge:') === true);
          let sameCatalogs = !packChanged && sealed.product_pack !== null && now.root !== sealed.root && bound.length > 0 && !viewBound && ctx.deps.knowledge.sameCatalog !== undefined;
          for (const id of bound) {
            if (!sameCatalogs) break;
            sameCatalogs = await ctx.deps.knowledge.sameCatalog!(sealed.root, now.root, id).then((same) => same === true, (error: unknown) => {
              ctx.log({ traceId, run: run.run, what: 'inputs_now', detail: `the catalog ${id} could not be compared between the sealed root and the root now: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500) });
              return false;
            });
          }
          knowledge = { sealed, now, changed: packChanged || (now.root !== sealed.root && !sameCatalogs), ...(sameCatalogs ? { reference_changed: true as const } : {}) };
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
  // The devices the booking of the run's lineage holds, read now as the Hub read them when they were booked. A compile is written for the build
  // its devices ran then, and what the Hub kept from the booking can be days old: the devices are asked, not the record.
  let devices: RunInputsNow['devices'] = null;
  const chain = ctx.deps.observations === undefined ? [] : [run, ...(run.predecessor === undefined ? [] : await lineageOf(ctx.deps.records.store, run.predecessor))];
  const booking = chain.find((one) => (one.device_observations?.length ?? 0) > 0);
  if (booking !== undefined && ctx.deps.observations !== undefined) {
    const booked = booking.device_observations!.flatMap((claim) => {
      const data = claim.statement.data;
      return data && typeof data.inventory === 'string' && typeof data.device === 'string' && typeof data.label === 'string'
        ? [{ inventory: data.inventory, device: data.device, label: data.label, name: typeof data.base === 'string' ? data.base : typeof data.build === 'string' ? data.build : null }] : [];
    });
    const lockedBase = run.target_basis.find((claim) => claim.statement.data?.field === 'build')?.statement.data?.base;
    const locked = run.build === undefined ? null : typeof lockedBase === 'string' ? lockedBase : run.build;
    const sealed = locked ?? ([...new Set(booked.map((one) => one.name).filter((name): name is string => name !== null))].join('、') || null);
    try {
      const looked = await ctx.deps.observations.observe(user, booking.run, booked.map(({ inventory, device, label }) => ({ inventory, device, label })));
      const now = looked.observed.map((seen) => ({ label: seen.label, build: seen.build, base: seen.base }));
      const differs = looked.observed.some((seen) => {
        const name = seen.base ?? seen.build, was = locked ?? booked.find((one) => one.inventory === seen.inventory && one.device === seen.device)?.name ?? null;
        return name !== null && was !== null && fold(name) !== fold(was);
      });
      const whole = looked.missing === null && looked.observed.length >= booked.length && looked.observed.every((seen) => seen.build !== null);
      devices = { sealed, now, changed: differs ? true : whole ? false : null, ...(looked.missing === null ? {} : { reason: looked.missing }) };
    } catch { devices = { sealed, now: [], changed: null, reason: '这次没能读到设备上的构建' }; }
  }
  return { schema: 'run-inputs@1', run: run.run, pack, knowledge, sources, devices };
}
