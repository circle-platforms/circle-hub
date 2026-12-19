import { packPath } from './pack-display.ts';
import { emptyBlock, link, liveModule, type Html } from './html.ts';
import type { PageContext } from './context.ts';
import { timestamp } from './knowledge-display.ts';
import { byId, shownVersion, stateOf } from './pack-listing.ts';
import { box, chip, listTable } from './ui.ts';

/** The published product knowledge sources the reader may see, a row each; the catalog remains the permission boundary. */
export async function productSources(ctx: PageContext): Promise<Html> {
  const [listings, products] = await Promise.all([ctx.deps.packs.list(ctx.principal), ctx.deps.products?.products() ?? []]);
  const rows = [...byId(listings).values()].map(shownVersion).filter((pack) => pack.kind === 'product').map((pack) => ({ pack, state: stateOf(pack), product: products.find((handle) => handle.id === pack.id && handle.version === pack.version)?.product.title ?? '' }));
  if (rows.length === 0) return liveModule('product-sources', ['pack.published'], box(null, emptyBlock({ title: '还没有产品知识来源', text: '发布并启用后，产品的手册和命令从它声明的来源导入。' }, { card: true })));
  return liveModule('product-sources', ['pack.published'], box(null, listTable(rows, [
    { head: '名称', min: 'sm', cell: ({ pack }) => link(packPath(pack), pack.title) },
    { head: '产品', cell: ({ product }) => product, skip: rows.every(({ pack, product }) => product === '' || product === pack.title) },
    { head: '状态', nowrap: true, cell: ({ state }) => chip(state.text, state.tone) },
    { head: '发布时间', nowrap: true, cell: ({ pack }) => timestamp(pack.published_at) },
  ], { to: ({ pack }) => packPath(pack) }), { flush: true }));
}
