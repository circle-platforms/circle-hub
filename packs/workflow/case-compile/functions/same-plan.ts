// Whether the plan that a case failed with has passed, as it is, in another run of the same compile. What both runs had, the device and the test case among it, does not tell why one of them failed: of the first
// 16 failed runs of a compile whose cause a real model was asked for in one sentence, three ended in a fault of the device that another run of the compile disproves (2026-12-24).
import { join } from 'node:path';
import { planIn } from './device-runs.ts';
import { roundDirectories, roundReturns, roundRows, type CaseView, type StateView } from './round-position.ts';
import { planDataOf } from './subject.ts';
import { isRecord } from './text.ts';

/** What a plan sends and expects, whatever run and audit it carries: two runs were given the same where this is the same. Null where it is no plan. */
export function workOf(plan: unknown): string | null {
  const data = isRecord(plan) ? planDataOf(plan) : undefined;
  if (!isRecord(data)) return null;
  const { fidelity: _judged, ...work } = data;
  return JSON.stringify(work);
}

/** The run in which a plan failed and one in which it passed, each by the directory of its returns. `log`: the log of the case in the run that passed. */
export interface PassedToo { failed: string; passed: string; log?: string }
type Rounds = Pick<StateView, 'plan_dir' | 'plan_history'>;
/**
 * Asks it of one case after the other. `failed`: the returns of the run that is asked about; without it, the last run of the case that came to a verdict, where that is a failure. The rounds are read once.
 * A round that ran the case is asked for its plan only where the case passed in it: the returns of a round say so in one file, and its plans stand in as many as it has cases.
 */
export function passesOfFailedPlans(state: Rounds): (c: Pick<CaseView, 'autoid' | 'plan'>, failed?: string) => Promise<PassedToo | null> {
  const rounds = roundDirectories(state).reverse(), rows = new Map<string, ReturnType<typeof roundRows>>();
  // The returns of a round that an earlier version of the pack wrote in another form are refused where they are read: such a round says nothing here.
  const rowsIn = async (round: string) => { if (!rows.has(round)) rows.set(round, roundRows(await roundReturns(round).catch(() => []))); return rows.get(round)!; };
  const work = async (round: string, { plan }: Pick<CaseView, 'plan'>) => workOf((await planIn(round, plan.item, plan.index))?.plan);
  return async (c, asked) => {
    let failed: { round: string; dir: string } | undefined;
    const passed: Array<{ round: string; dir: string; log?: string }> = [];
    for (const round of rounds) {
      const found = (await rowsIn(round)).get(c.autoid), verdict = found?.row.not_executed === undefined ? found?.row.verdict : undefined;
      if (verdict === 'pass') passed.push({ round, dir: found!.dir, ...(typeof found!.row.log === 'string' ? { log: join(found!.dir, found!.row.log) } : {}) });
      else if (verdict === 'fail' && failed === undefined && (asked === undefined ? !passed.length : join(asked) === join(found!.dir))) failed = { round, dir: found!.dir };
      else if (verdict === 'fail' && asked === undefined && failed === undefined) return null;
    }
    if (failed === undefined || !passed.length) return null;
    const ran = await work(failed.round, c);
    for (const { round, dir, log } of ran === null ? [] : passed) if (await work(round, c) === ran) return { failed: failed.dir, passed: dir, ...(log === undefined ? {} : { log }) };
    return null;
  };
}
