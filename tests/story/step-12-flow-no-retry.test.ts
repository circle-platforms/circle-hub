// A normal subagent hand-back may contain a validly shaped but invalid result. The
// owner changed the policy on 2026-12-21: keep the actual refusal and the supplied
// bytes, skip that case, and continue the ready cases, without another assignment.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { bed, json } from './support/flow-bed.ts';
import { runCompileFlow, type FlowRun } from './support/flow.ts';

function stateOf(run: FlowRun) {
  return json(join(run.folder, 'pipeline.json'));
}
function deliveryOf(run: FlowRun) {
  const path = String(run.result.delivery);
  return isAbsolute(path) ? path : join(run.folder, path);
}
function calls(run: FlowRun, stage: string, autoid: string): number {
  return run.agents.filter(one => one.startsWith(stage + ' ') && one.endsWith(autoid)).length;
}

test('S12 一个范围里的重组、自检、主动跳过和盲审错误均保留原件，只合并就绪用例', { skip: COMPILE_SKIP, timeout: 900_000 }, async () => {
  const [recompose, plan, skipped, missingAudit, changed, ready] = autoids(6) as [string, string, string, string, string, string];
  const ids = [recompose, plan, skipped, missingAudit, changed, ready];
  const run = await runCompileFlow(bed, {
    cases: standardCases(ids),
    businessFailures: {
      [recompose]: 'invalid_record',
      [plan]: 'invalid_plan',
      [skipped]: 'skipped',
      [missingAudit]: 'missing_verdict',
      [changed]: 'changed_verdict',
    },
  });
  assert.equal(run.result.status, 'done', JSON.stringify(run.result));
  // A plan an audit sends back is written once more with the reason and audited once more: what the audit names is new to the writer, so this is
  // no repeat of a failed task (decision 396). The second refusal ends the case. Nothing else is asked twice.
  assert.deepEqual(ids.map(id => [calls(run, '重组', id), calls(run, '编写', id), calls(run, '审计', id)]), [
    [1, 0, 0], [1, 1, 0], [1, 1, 0], [1, 1, 1], [1, 2, 2], [1, 1, 1],
  ]);
  assert.deepEqual(run.result.totals, { cases: 6, accepted: 1, failed: 0, unsettled: 0, unrun: 5 });
  assert.deepEqual(run.sent.map(one => one.ids), [[ready]]);
  const state = stateOf(run);
  const rows = ids.map(id => state.cases.find((row: { autoid: string }) => row.autoid === id));
  assert.deepEqual(rows.map(row => row.stage), ['excluded', 'excluded', 'excluded', 'excluded', 'excluded', 'ready']);
  assert.ok(rows.slice(0, 5).every(row => row.excluded && row.attempts.recompose === 1 && row.attempts.write <= (row === rows[4] ? 2 : 1)));
  assert.equal(rows[4].review.filter((line: string) => line.includes('带着退回原因重写一次')).length, 1);
  const record = json(join(run.folder, state.records_dir, rows[0].recompose.index + '.json'));
  assert.deepEqual(record.method.sources, []);
  const originalPlan = (row: any) => json(join(run.folder, 'cases', row.k, 'plan', row.plan.index + '.json'));
  assert.equal(originalPlan(rows[1]).slots.plan[0].data.steps[0].method, 'synthetic-unregistered-method');
  assert.equal(originalPlan(rows[2]).handling, 'skipped');
  const missing = join(run.folder, 'cases', rows[3].k, 'audit');
  assert.ok(readdirSync(missing).every(name => !name.endsWith('.verdict.json')));
  const changedDir = join(run.folder, 'cases', rows[4].k, 'audit');
  const verdictFile = readdirSync(changedDir).find(name => name.endsWith('.verdict.json'));
  assert.ok(verdictFile);
  assert.ok(json(join(changedDir, verdictFile)).steps.every((step: { verdict: string }) => step.verdict === 'changed'));
  const receipt = json(join(deliveryOf(run), 'delivery.json'));
  for (const id of ids.slice(0, 5)) {
    const row = receipt.cases.find((one: { autoid: string }) => one.autoid === id);
    assert.deepEqual([row.status, row.dispatches], ['unrun', []]);
    const stopped = rows.find((candidate: { autoid: string }) => candidate.autoid === id);
    const originalReason = String(stopped.stopped ?? stopped.excluded).replace(/\s+/gu, ' ').trim().slice(0, 35);
    assert.ok(originalReason);
    assert.ok(row.model_claims?.cause?.includes(originalReason), 'the delivery retains the recorded failure reason');
  }
  assert.equal(receipt.cases.find((one: { autoid: string }) => one.autoid === ready).status, 'accepted');
  assert.ok(existsSync(join(deliveryOf(run), 'case.xlsx')));
});

test('S12 自检后 Hub 发现计划引文不实，只提交拒绝的内容一次，其余通过的计划照常合并交付', { skip: COMPILE_SKIP, timeout: 900_000 }, async () => {
  const [bad, good] = autoids(2) as [string, string];
  const run = await runCompileFlow(bed, {
    cases: standardCases([bad, good]),
    businessFailures: { [bad]: 'invalid_quote' },
  });
  assert.equal(run.result.status, 'done', JSON.stringify(run.result));
  assert.deepEqual([calls(run, '编写', bad), calls(run, '编写', good)], [1, 1]);
  assert.deepEqual(run.result.totals, { cases: 2, accepted: 1, failed: 0, unsettled: 0, unrun: 1 });
  assert.deepEqual(run.sent.map(one => one.ids), [[good]]);
  // A plan-run refusal is returned in the actual open-merge operation's error.cases.
  // There is exactly one such invocation and the named item is the rejected plan.
  const halted = stateOf(run).cases.find((row: { autoid: string }) => row.autoid === bad);
  assert.equal(run.mergeRefusals.length, 1, JSON.stringify(run.mergeRefusals));
  assert.deepEqual([...new Set(run.mergeRefusals[0]!.map(row => row.item))], [halted.plan.item]);
  assert.ok(run.mergeRefusals[0]!.every(row => row.words.trim()));
  assert.equal(halted.stage, 'excluded');
  assert.ok(halted.excluded);
  const draft = json(join(run.folder, 'cases', halted.k, 'plan', halted.plan.index + '.json'));
  assert.ok(draft.slots.plan[0].quotes.some((quote: { text: string }) => quote.text === '合成引文不在来源中'));
});
