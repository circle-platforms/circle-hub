// A knowledge node's citations and provenance for the console (the interface doc's node detail): how many accepted
// submissions cited the node or its entries in the last CITATION_DAYS, from the index the runs engine writes as it
// stores a submission (hub/runs citationIndex), and the source references each entry rests on (the tree reader's
import type { NodeViews } from '../../ports.ts';
import { citationsIndexedSince, countCitations, countEntryCitations } from '../../runs/api.ts';
import type { PageContext } from './context.ts';

export const CITATION_DAYS = 30;
/** Counts stop here: beyond it the answer is "at least". */
const CITATION_CAP = 10_000;
/** Entries of one node counted and given their provenance. */
const MAX_ENTRIES = 50;
/** Source references listed per entry. */
const MAX_GROUNDS = 20;

type NodeView = NodeViews[number];

export interface EntryCitation {
  entry: string;
  count: number;
  capped: boolean;
  /** The source references the entry rests on; null when the reader gives none. */
  grounds: string[] | null;
  /** More grounds exist than are listed. */
  grounds_truncated: boolean;
}

export interface Citations {
  days: number;
  /** Start of the window. */
  since: string;
  /** Accepted submissions in the window that cited the node, or any of its entries from any root. */
  count: number;
  capped: boolean;
  /** When submissions started to be indexed as they are stored: the oldest so indexed; null before any. */
  indexed_since: string | null;
  complete: boolean;
  /** At most MAX_ENTRIES entries, in the node's order. */
  entries: EntryCitation[];
  entries_truncated: boolean;
}

/** The citations of `node` in `root`; null when the records offer no count. */
export async function nodeCitations(ctx: PageContext, root: string, node: NodeView): Promise<Citations | null> {
  const version=await ctx.deps.knowledge.spaces?.version(root);
  const personalOwner=version?.body.space!=='team'?version?.body.space:undefined;
  if(personalOwner&&personalOwner!==ctx.principal.id)return null;
  const store = ctx.deps.records.store;
  const now = (ctx.deps.now?.() ?? new Date()).getTime();
  const since = new Date(now - CITATION_DAYS * 86_400_000).toISOString();
  const shown = node.entries.slice(0, MAX_ENTRIES);
  const total = await countCitations(store, { nodes: [{ root, path: node.path }], entries: shown.map((entry) => entry.entry), since, cap: CITATION_CAP, personalOwner });
  if (total === null) return null;
  const reader = ctx.deps.knowledge.treeReader();
  const identity = { user: ctx.principal.id, role: ctx.principal.role };
  const [entryCounts, groundsList, indexedSince] = await Promise.all([
    countEntryCitations(store, { entries: shown.map((entry) => entry.entry), since, cap: CITATION_CAP, personalOwner }),
    Promise.all(shown.map(async (entry) => {
      try { return (await reader.read(root, node.path, entry.entry, identity))?.grounds ?? null; } catch { return null; }
    })),
    citationsIndexedSince(store),
  ]);
  const entries: EntryCitation[] = shown.map((entry, i) => {
    const counted = entryCounts![i];
    const grounds = groundsList[i];
    return { entry: entry.entry, count: counted.count, capped: counted.capped, grounds: grounds === null ? null : grounds.slice(0, MAX_GROUNDS), grounds_truncated: grounds !== null && grounds.length > MAX_GROUNDS };
  });
  return {
    days: CITATION_DAYS,
    since,
    count: total.count,
    capped: total.capped,
    indexed_since: indexedSince,
    complete: indexedSince !== null && indexedSince <= since,
    entries,
    entries_truncated: node.entries.length > shown.length,
  };
}

/** “N 次”, “N 次以上”, or a lower bound when the index starts inside the window. */
export function countText(citations: Pick<Citations, 'complete'>, count: number, capped: boolean): string {
  const n = capped ? `${count} 次以上` : `${count} 次`;
  return citations.complete ? n : `至少 ${n}`;
}

