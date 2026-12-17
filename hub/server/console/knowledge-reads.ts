import type { PageContext } from './context.ts';

export async function loadKnowledgeNodes(
  ctx: PageContext,
  root: string,
  path: string,
  cursor: string | null,
): Promise<Awaited<ReturnType<PageContext['deps']['knowledge']['getNodes']>>> {
  return ctx.deps.knowledge.getNodes({ root, paths: [path], depth: 0, cursor }, ctx.principal);
}
