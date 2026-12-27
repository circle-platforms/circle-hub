// What the start of a Hub does with the jobs that its stop left on the devices.
import { isAdmin, type RecordsKit } from '../records/api.ts';
import { activeDispatchRuns } from './read-runs.ts';
import type { DispatchService } from './service.ts';

/**
 * Reads on every job that was accepted by its target and has not ended, all at once. A gateway keeps the lease of a job only for as long as it hears of it, and maintenance comes to one job after another and reads each to its
 * end: with executions on two test environments, the lease of the second ran out while the first was read, and its result did not count. Answers as soon as the jobs are taken up; what goes wrong with one is written to
 * the administrator's log, and the next maintenance pass tries it again.
 */
export async function resumeOpenJobs(records: Pick<RecordsKit, 'store' | 'principals'>, service: DispatchService): Promise<string[]> {
  const jobs = [...new Set([...(await activeDispatchRuns(records.store)).values()].flat())];
  const admin = jobs.length === 0 ? undefined : (await records.principals.list()).find((account) => isAdmin(account) && !account.disabled);
  if (admin === undefined) return [];
  const taken: string[] = [];
  for (const job of jobs) {
    const failed = (error: unknown): void => { service.options.adminLog?.({ traceId: null, run: null, what: 'resume after a start', detail: `job ${job}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 1000) }); };
    try {
      // One that is not certain waits for a decision, and one without a receipt was never sent or is found by its request: maintenance does both.
      const status = await service.status(admin, job);
      if (status.frozen || status.outcome !== 'issued') continue;
      taken.push(job);
      void service.resume(admin, job).catch(failed);
    } catch (error) { failed(error); }
  }
  return taken;
}
