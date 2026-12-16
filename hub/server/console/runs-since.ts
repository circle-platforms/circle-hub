// The runs of a period, as the overview and the lists that count tasks read them.
import type { RunRecordView } from '../../../contracts/src/run.ts';
import { withSessions } from './client-sessions.ts';
import type { PageContext } from './context.ts';

/** The runs that started since `since`, newest first, at most `limit`; `more` when the window holds others, `older` when the list went on with a run before `since`. */
export async function runsSince(ctx: PageContext, since: number, limit: number): Promise<{ runs: RunRecordView[]; more: boolean; older: boolean }> {
  const runs: RunRecordView[] = [];
  let cursor: string | null = null;
  do {
    const listing = await ctx.deps.runs.listRuns(ctx.principal, { limit: Math.min(limit + 1, 500), cursor, requests: false });
    for (const run of listing.items) {
      if (Date.parse(run.started_at) < since) return { runs: await withSessions(ctx, runs), more: false, older: true };
      if (runs.length === limit) return { runs: await withSessions(ctx, runs), more: true, older: false };
      runs.push(run);
    }
    cursor = listing.next;
  } while (cursor !== null);
  return { runs: await withSessions(ctx, runs), more: false, older: false };
}
