// The Hub's instructions for an MCP client, with the product lines whose manuals the caller can read (decision 231): a
// question about a product is answered from its manuals, which get_nodes searches in the public space. The product names come
// from the data (the products and their current roots); this code names none. Without a readable line the instructions are
// exactly SERVER_INSTRUCTIONS.
import { SERVER_INSTRUCTIONS } from '../../contracts/src/tools.ts';
import { isAdmin, type Principal } from '../records/api.ts';
import type { ServerDeps } from './api.ts';

/** The instructions with a paragraph naming these lines, right after the paragraph on local tools (inside the first 2,000 characters). */
export function composeInstructions(lines: readonly string[]): string {
  if (lines.length === 0) return SERVER_INSTRUCTIONS;
  const paragraph =
    `Product manuals: this Hub holds the manuals and command trees of ${lines.join(', ')}, in the public space under /产品/<product>/<line>. ` +
    'A question about configuring or using a product means one of these unless the user names another. Answer it from the manuals: ' +
    'search them with get_nodes {"search": "<a few words>"} (short words or a command; every word must occur), read the nodes the hits name, ' +
    'and cite their paths. Say so when the manuals do not cover it.';
  const at = SERVER_INSTRUCTIONS.indexOf('Local tools: ');
  const end = at < 0 ? -1 : SERVER_INSTRUCTIONS.indexOf('\n', at);
  if (end < 0) return SERVER_INSTRUCTIONS.trimEnd() + '\n' + paragraph;
  return SERVER_INSTRUCTIONS.slice(0, end + 1) + paragraph + '\n' + SERVER_INSTRUCTIONS.slice(end + 1);
}

const KEPT_MS = 60_000;
const kept = new WeakMap<object, Map<string, { at: number; lines: string[] }>>();

/** "<product> <line>" for each line with a current root, and "<product>" for one with an unversioned root, of the products the caller reads. */
export async function productLinesFor(deps: ServerDeps, principal: Principal): Promise<string[]> {
  const products = deps.products;
  if (products === undefined) return [];
  let byCaller = kept.get(deps);
  if (byCaller === undefined) {
    byCaller = new Map();
    kept.set(deps, byCaller);
  }
  const hit = byCaller.get(principal.id);
  if (hit !== undefined && Date.now() - hit.at < KEPT_MS) return hit.lines;
  const readable = isAdmin(principal) ? null : await products.readableProducts(principal);
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const handle of await products.products()) {
    const id = handle.product.id;
    if (seen.has(id) || (readable !== null && !readable.has(id))) continue;
    seen.add(id);
    const versions = [...new Set((await deps.knowledge.builds(id)).map((build) => build.line))];
    for (const version of versions) if ((await deps.knowledge.currentRoot(id, version)) !== null) lines.push(`${id} ${version}`);
    if ((await deps.knowledge.unversionedRoot?.(id)) != null) lines.push(id);
  }
  byCaller.set(principal.id, { at: Date.now(), lines });
  return lines;
}
