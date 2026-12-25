// On 2026-12-25 three facts were added to the rules of an executor while a compile was stopped. The next launch went on in the plan run that was bound to the rules before, and the writer it sent was not told the facts
// (matrix row 614): a compile kept the revisions of the documents of its devices that it was opened with. It goes on under the newer ones, as under a newer version of the pack, where they say something new.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

const FACT = 'The synthetic executor waits for the interval by itself.';

test('newer rules of the executor are taken up by the next start: the case that is written again then is told them and the one that passed is not written again; a release that changes numbers alone changes nothing', { skip: COMPILE_SKIP, timeout: 1_800_000 }, async () => {
  const cases = standardCases(autoids(2)), made = await bed.book(), booking = made.run;
  assert.equal(made.answer.isError, false, made.answer.text);
  try {
    // The first case fails on the devices, and the launch ends before it is written again.
    const rework = { scope: 1, tool: 'pipeline.ts', command: "' rework " }, begun = await runCompileFlow(bed, { cases, booking, keepBooking: true, fail: [{ batch: 1, at: 0, rounds: 1 }], interrupt: rework }), { folder } = begun;
    const state = () => json(join(folder, 'pipeline.json')) as { plan_run: string; plan_dir: string; same_documents?: string[]; cases: Array<{ k: string; autoid: string }> }, before = state();
    const tasks = (): string[] => { const dir = join(folder, 'tasks', 'write'); return readdirSync(dir).filter((name) => readFileSync(join(dir, name), 'utf8').includes(FACT)); };
    assert.deepEqual([begun.result.status, begun.failed, tasks()], ['stopped', [cases[0]!.autoid], []], JSON.stringify(begun.result).slice(0, 1500));

    await bed.newRules('e'.repeat(64));
    const same = await runCompileFlow(bed, { cases, booking, keepBooking: true, folder, interrupt: rework });
    assert.deepEqual([same.result.status, same.agents, state().plan_run, state().same_documents?.length, existsSync(join(folder, 'renew-1'))], ['stopped', [], before.plan_run, 2, false], JSON.stringify(same.result).slice(0, 1500));

    await bed.newRules('e'.repeat(64), [FACT]);
    const done = await runCompileFlow(bed, { cases, booking, keepBooking: true, folder }), [failed, passed] = cases.map(({ autoid }) => before.cases.find((one) => one.autoid === autoid)!.k), sent = (kind: string): string[] => done.agents.flatMap((label) => (label.startsWith(kind + ' ') ? [label.split(' ')[1]!] : [])).sort();
    assert.equal(done.result.status, 'done', JSON.stringify(done.result).slice(0, 1500));
    // An auditor is told the facts too, so the plan that had passed is audited anew. It runs in the run of all cases alone.
    assert.deepEqual([(done.result.totals as { accepted: number }).accepted, sent('重组'), sent('编写'), sent('审计'), done.submissions], [2, [], [failed], [failed, passed].sort(), [1, 2]]);
    assert.deepEqual(json(join(folder, 'renew-1', 'plan-run', 'sources', 'contract.json')).runtime.block_model.facts, [FACT]);
    assert.ok(tasks().length === 1 && tasks()[0]!.startsWith(failed! + '-'), JSON.stringify(tasks()));
  } finally { const answer = await bed.release(booking); assert.equal(answer.isError, false, answer.text); }
});
