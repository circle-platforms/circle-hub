// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): a workbook that the Hub did not send at first, and a launch on the next day. The Hub sends the workbook of a merge run for a day from its opening.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-next-day.test.ts
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow, type FlowRun } from './support/flow.ts';

const skip = COMPILE_SKIP;
/** The merge record of the first workbook, as if its run had been opened so many hours ago. */
const openedAgo = (folder: string, hours: number): void => { const file = join(folder, 'merge-1', 'open-merge.json'); writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), opened_at: new Date(Date.now() - hours * 3600_000).toISOString() })); };
const told = (run: FlowRun): string => JSON.stringify([run.result, run.commands.slice(-6)]).slice(0, 1800);

test('S12 the only workbook of a compile was not sent, and the next launch comes a day later: it is merged into a new run that the Hub takes, and runs', { skip, timeout: 900_000 }, async () => {
  const cases = standardCases(autoids(2)), first = await runCompileFlow(bed, { cases, refuseLoginAtMerge: 1 });
  assert.deepEqual([first.result.status, first.result.kind, first.submissions], ['stopped', 'not_sent', []], told(first));
  bed.gateway.behaviour.loginRefused.clear();
  openedAgo(first.folder, 24);
  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([second.result.status, second.result.totals, second.submissions], ['done', all(2), [2]], told(second));
  const [old, made] = ['merge-1', 'merge-2'].map((name) => json(join(first.folder, name, 'open-merge.json')));
  assert.notEqual(made.merge_run, old.merge_run);
  assert.equal(made.plan_run, old.plan_run);
  assert.equal(typeof made.batch_plan_run, 'string', 'its plans are judged in a plan run of their own, for the first merge run follows that of the compile');
  assert.equal(second.agents.filter((label) => /^(?:重组|编写|审计) /.test(label)).length, 0);
});

test('S12 the only workbook of a compile was handed in again and is on the devices when the launch ends; the next one comes a day later, reads what came of it and sends nothing twice', { skip, timeout: 900_000 }, async () => {
  const cases = standardCases(autoids(2)), first = await runCompileFlow(bed, { cases, refuseLoginAtMerge: 1 });
  assert.equal(first.result.kind, 'not_sent', told(first));
  bed.gateway.behaviour.loginRefused.clear();
  openedAgo(first.folder, 22.5);
  const cut = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking, interrupt: { scope: 1, tool: 'download-returns.ts', afterDeviceSubmission: true } });
  assert.deepEqual([cut.result.status, cut.submissions], ['stopped', [2]], told(cut));
  openedAgo(first.folder, 24);
  const last = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([last.result.status, last.result.totals, last.submissions, existsSync(join(first.folder, 'merge-2'))], ['done', all(2), [], false], told(last));
});
