// Scenarios 2, 3, 4 and 22 (brief section 9), on one run that is handed in four times:
// 2. a quotation that does not match: the whole submission is not accepted, stored verbatim, the receipt carries the fix and
//    the rounds left; a corrected resubmission is accepted and the first cause stays visible;
// 3. a statement that a command does not exist while the catalog has it: that finding is a violation routed through the error
//    table into repair, not a whole-submission rejection;
// 4. a negative case with an out-of-range parameter: the catalog check refutes as expected, shown at advisory tier;
// 22. the fact requirements do not depend on the model: another model with other findings gets the same facts for every case.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { RunSummary } from '../../contracts/src/run.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { DOCUMENTS } from '../fixtures/agile/index.ts';
import { openConsole, type ConsoleClient } from './support/console.ts';
import { openBed, type Bed } from './support/hub.ts';
import type { McpClient } from './support/mcp.ts';
import type { ValidationResult } from '../../contracts/src/validation.ts';
import { OTHER_IDENTITY, OTHER_MODEL, draft, finding, itemResult, level, requirementOf, resultOf, startReview, staticLayer } from './support/review.ts';

let postgres: TemporaryPostgres;
let bed: Bed;
let client: McpClient;
let consoleClient: ConsoleClient;

before(async () => {
  postgres = await startPostgres();
  bed = await openBed({ postgres, syncOneName: false, plm: false });
  client = await bed.connect(bed.reviewer, 'sess-s02-quote');
  consoleClient = await openConsole(bed.hub, bed.reviewer.token);
});
after(async () => {
  await bed?.close();
  await postgres?.stop();
});

describe('scenario 2: quote mismatch', () => {
  let run: RunSummary;

  test('start_run initializes the review run', async () => {
    run = await startReview(client, {
      product: bed.product.names[0],
      version: bed.site.LINE,
      inputs: { subject: { external: `agile:mindmap:${DOCUMENTS.review}` } },
    });
    assert.ok(run.items.length > 0);
  });

  test('a quotation that does not match is not accepted, stored verbatim, receipt carries fix and rounds left', async () => {
    const item0 = run.items[0];
    const badFinding = finding(item0, {
      quotes: [{ reference: item0.location, text: '这一句肯定不是脑图节点里的原文内容' }],
    });
    const badSubmission = draft(run, new Map([[item0.id, [badFinding]]]));

    const answer = await client.call('submit_result', badSubmission);
    assert.equal(answer.isError, true, 'answer has isError = true');
    assert.equal(answer.out.call_result, 'error');
    assert.equal(answer.out.acceptance, 'not_accepted');

    const err = answer.out.errors.find((e) => e.code === 'QUOTE_MISMATCH');
    assert.ok(err, 'returns QUOTE_MISMATCH error');
    assert.match(err.path ?? '', /quotes\/0\/text/);
    assert.equal(err.requirement, 'findings');
    assert.equal(err.rounds_left, 2, '2 repair rounds remaining');
    assert.doesNotMatch(answer.text, /QUOTE_MISMATCH/, 'the error code stays in the machine-readable answer');
    assert.match(answer.text, /Next: .*resolve_reference/, 'receipt text contains fix');

    // Real effects: stored verbatim in records store
    const submissions = await bed.hub.records.store.find({ key: 'runs.submission.run', value: run.run });
    assert.equal(submissions.items.length, 1);
    assert.equal(submissions.items[0].schema, 'submission@1');
    const storedBody = submissions.items[0].body as typeof badSubmission;
    assert.deepEqual(storedBody.items[0], badSubmission.items[0], 'submission is stored verbatim');

    // Call log records the refusal
    const logs = await bed.hub.records.callLog.query(bed.hub.admin.principal, { runId: run.run });
    const lastCall = logs.items.find((l) => l.tool === 'submit_result');
    assert.ok(lastCall);
    assert.equal(lastCall.call_result, 'error');
    assert.equal(lastCall.acceptance, 'not_accepted');
    assert.equal(lastCall.error_code, 'QUOTE_MISMATCH');
  });

  test('claiming a command is absent when the catalog has it is a violation routed into repair, not a whole rejection; an out-of-range parameter of a negative case is refuted as expected', async () => {
    const item0 = run.items[0];
    // 'show health' exists in the widgetTree catalog. Claiming present: false contradicts the catalog.
    const contradictedFinding = finding(item0, {
      text: '认为命令 show health 不存在',
      code: 'edge_case_gap',
      commands: [{ command: 'show health', present: false }],
    });
    // A negative case expects the violation: the finding on it cites a command with a parameter outside its range.
    const negative = run.items.find((i) => i.fields.negative === true);
    assert.ok(negative, 'the mind map fixture contains negative cases');
    const outOfRange = finding(negative, { commands: [{ command: 'widget health interval pool1 61' }] });

    const answer = await client.call('submit_result', draft(run, new Map([[item0.id, [contradictedFinding]], [negative.id, [outOfRange]]])));
    assert.equal(answer.isError, false, 'not a whole-submission rejection: isError is false');
    assert.equal(answer.out.call_result, 'ok');
    assert.equal(answer.out.acceptance, 'accepted');

    const result = resultOf(answer);
    // The violation is routed into repair via the error table; the refused quotation has used a round of the same requirement.
    const error = answer.out.errors.find((e) => e.code === 'core.catalog.membership_contradicted');
    assert.ok(error, 'returns core.catalog.membership_contradicted error');
    assert.equal(error.item, item0.id);
    assert.equal(error.requirement, 'findings');
    assert.equal(error.rounds_left, 1, '1 repair round remaining');

    // Settled facts and the known violation remain unchanged; only unsettled layers may wait for repairs.
    const itemRes = itemResult(result, item0.id);
    assert.equal(itemRes.partition, 'accepted');
    const waiting = itemRes.item.requirements.flatMap((requirement) => requirement.layers).filter((layer) => layer.reason === 'awaiting_step');
    assert.equal(waiting.length, 0, 'settled facts do not become incomplete because of another repair');

    const refuted = staticLayer(result, item0.id, 'findings');
    assert.equal(refuted.verdict, 'fail');
    assert.equal(refuted.code, 'core.catalog.membership_contradicted');
    assert.equal(refuted.tier, 'blocking');
    assert.equal(refuted.attribution, 'producer_error');

    // The negative case: its catalog requirement is satisfied by the very refutation, which is shown at advisory tier.
    assert.equal(itemResult(result, negative.id).partition, 'accepted');
    assert.equal(requirementOf(result, negative.id, 'catalog').status, 'satisfied', 'negative case expecting this violation is satisfied');
    const catalog = staticLayer(result, negative.id, 'catalog');
    assert.equal(catalog.verdict, 'fail');
    assert.equal(catalog.code, 'core.catalog.param_out_of_range');
    assert.equal(catalog.tier, 'advisory', 'refutation is shown at advisory tier');

    // Real effects: stored in database, beside the result of the refused hand-in
    const storedResults = await bed.hub.records.store.find({ key: 'runs.result.run', value: run.run });
    assert.deepEqual(storedResults.items.map((stored) => stored.schema), ['validation@1', 'validation@1']);

    // Call log reflects acceptance with ok
    const logs = await bed.hub.records.callLog.query(bed.hub.admin.principal, { runId: run.run });
    const submitLog = logs.items.find((l) => l.tool === 'submit_result' && l.call_result === 'ok');
    assert.ok(submitLog);
    assert.equal(submitLog.acceptance, 'accepted');

    // Console HTML shows the run and error
    const page = await consoleClient.task(run.run);
    assert.equal(page.status, 200);
    assert.ok(page.body.includes('core.catalog.membership_contradicted') || page.body.includes(run.run));
  });

  let first: ValidationResult;

  test('a corrected resubmission is accepted and the first cause stays visible', async () => {
    const item0 = run.items[0];
    const fixedFinding = finding(item0, {
      quotes: [{ reference: item0.location, text: item0.label }],
    });
    const fixedSubmission = draft(run, new Map([[item0.id, [fixedFinding]]]));

    const answer = await client.call('submit_result', fixedSubmission);
    assert.equal(answer.isError, false, answer.text);
    assert.equal(answer.out.call_result, 'ok');
    assert.equal(answer.out.acceptance, 'accepted');

    // Both submissions are stored in records store
    const submissions = await bed.hub.records.store.find({ key: 'runs.submission.run', value: run.run });
    assert.equal(submissions.items.length, 3, 'every submission is stored');

    // Query runs engine: previous submission/cause stays visible in history
    const runDetail = await bed.hub.hub.runs.getRun(bed.reviewer.principal, run.run);
    assert.ok(runDetail);
    assert.equal(runDetail.submissions.length, 3);
    assert.equal(runDetail.submissions[0].acceptance, 'not_accepted');
    assert.equal(runDetail.submissions[0].errors[0]?.code, 'QUOTE_MISMATCH');
    assert.equal(runDetail.submissions[2].acceptance, 'accepted');
    assert.ok(runDetail.submissions[2].result, 'the corrected submission has a stored result');
    first = resultOf(answer);

    // Console HTML displays the run
    const page = await consoleClient.task(run.run);
    assert.equal(page.status, 200);
    assert.ok(page.body.includes(run.run));
  });

  test('another model with other findings on the same cases gets the same literal and catalog facts for every case', async () => {
    const probe = run.items.find((i) => i.label === 'widget health probe pool1 tcp');
    assert.ok(probe && probe.id !== run.items[0].id);
    const other = draft(run, new Map([[probe.id, [finding(probe, { text: '自相矛盾的协议配置', code: 'self_contradiction' })]]]), { model: OTHER_MODEL, model_identity: OTHER_IDENTITY, cross: [level('P2')] });
    const answer = await client.call('submit_result', other);
    assert.equal(answer.isError, false, answer.text);
    assert.equal(answer.out.acceptance, 'accepted');
    const second = resultOf(answer);

    const facts = (result: ValidationResult) => run.items.map((item) => [item.id, ...['literal', 'catalog'].map((key) => { const { verdict, code, reason } = staticLayer(result, item.id, key); return { verdict, code, reason }; })]);
    assert.deepEqual(facts(second), facts(first), 'the facts follow from the case and the catalog, not from what a model found');
    // The judgments differ according to the model output.
    const findings = (result: ValidationResult) => requirementOf(result, probe.id, 'findings').claims.length;
    assert.equal(findings(second), findings(first) + 1, 'the second model has one more finding on this case');
    const ranks = (result: ValidationResult) => result.cross_item.filter((c) => c.qualifier.epistemic === 'model_judgment').map((c) => c.statement.rank);
    assert.deepEqual([ranks(first), ranks(second)], [['P4'], ['P2']]);
  });
});
