// A normal subagent hand-back may contain a validly shaped but invalid result. The
// owner changed the policy on 2026-12-21: keep the actual refusal and the supplied
// bytes, skip that case, and continue the ready cases, without another assignment.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { stopWords, type StopKind } from '../../packs/workflow/case-compile/functions/stop-words.ts';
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

test('S12 a refused record, a skipped plan and a plan the audit refuses in every round end their own cases with what they left; a plan its own check refuses is repaired by one more writer, and an audit without a verdict is asked for once more', { skip: COMPILE_SKIP, timeout: 900_000 }, async () => {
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
  // A plan goes back to its writer when two auditors refuse it, the second without knowing of the first. It is written once more with the reasons of both and audited in the same way:
  // what they name is new to the writer, so this is no repeat of a failed task (decision 396). The second plan sent back ends the round for the case, and it leaves when its three rounds
  // are used up: six plans, twelve audits. A plan its own check refuses goes to one more writer in the same way, who mends it here. An auditor that ends without its verdict has judged
  // nothing: one more is asked, and the case ends when that one leaves none either. Nothing else is asked twice.
  assert.deepEqual(ids.map(id => [calls(run, '重组', id), calls(run, '编写', id), calls(run, '审计', id)]), [
    [1, 0, 0], [1, 2, 1], [1, 1, 0], [1, 1, 2], [1, 6, 12], [1, 1, 1],
  ]);
  assert.deepEqual(run.result.totals, { cases: 6, accepted: 3, failed: 0, unsettled: 0, unrun: 3 });
  assert.deepEqual(run.sent.map(one => one.ids), [[plan, missingAudit, ready]]);
  const state = stateOf(run);
  const rows = ids.map(id => state.cases.find((row: { autoid: string }) => row.autoid === id));
  assert.deepEqual(rows.map(row => row.stage), ['excluded', 'ready', 'excluded', 'ready', 'excluded', 'ready']);
  const ended = [recompose, skipped, changed];
  assert.ok(rows.filter(row => ended.includes(row.autoid)).every(row => row.excluded && row.attempts.recompose === 1 && row.attempts.write <= (row === rows[4] ? 6 : 1)));
  assert.deepEqual(['再请一位审核，两位都这样认为才退回', '带着退回原因重写一次', '这一轮带着退回原因重新编写'].map(words => rows[4].review.filter((line: string) => line.includes(words)).length), [6, 3, 2]);
  const record = json(join(run.folder, state.records_dir, rows[0].recompose.index + '.json'));
  assert.deepEqual(record.method.sources, []);
  const originalPlan = (row: any) => json(join(run.folder, 'cases', row.k, 'plan', row.plan.index + '.json'));
  assert.match(readFileSync(join(run.folder, 'tasks', 'write', rows[1].k + '-2.md'), 'utf8'), /synthetic-unregistered-method/, 'the second writer is told what the check refused');
  assert.equal(originalPlan(rows[2]).handling, 'skipped');
  const missing = join(run.folder, 'cases', rows[3].k, 'audit');
  assert.equal(readdirSync(missing).filter(name => name.endsWith('.verdict.json')).length, 1);
  const changedDir = join(run.folder, 'cases', rows[4].k, 'audit');
  for (const auditor of ['.first-audit.json', '.verdict.json']) {
    const verdictFile = readdirSync(changedDir).find(name => name.endsWith(auditor));
    assert.ok(verdictFile, auditor);
    assert.ok(json(join(changedDir, verdictFile)).steps.every((step: { verdict: string }) => step.verdict === 'changed'));
  }
  const receipt = json(join(deliveryOf(run), 'delivery.json'));
  // The report tells people in a sentence of ours why each stopped; what the tool or the model said is kept beside it, whole.
  const kinds = new Map<string, StopKind>([[recompose, 'record_refused'], [skipped, 'writer_skipped'], [changed, 'audit_refused']]);
  for (const id of ended) {
    const row = receipt.cases.find((one: { autoid: string }) => one.autoid === id), said = rows.find(one => one.autoid === id).stopped, kind = kinds.get(id)!;
    assert.deepEqual([row.status, row.dispatches, row.stopped], ['unrun', [], { kind, said }]);
    assert.ok(said && row.model_claims.cause.includes(stopWords(kind, said)), JSON.stringify([said, row.model_claims]));
  }
  assert.deepEqual([plan, missingAudit, ready].map(id => receipt.cases.find((one: { autoid: string }) => one.autoid === id).status), ['accepted', 'accepted', 'accepted']);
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
