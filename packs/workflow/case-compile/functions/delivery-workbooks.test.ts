import assert from 'node:assert/strict';
import { test } from 'node:test';
import { templateDocument, TEMPLATE_HEADER_ROW } from '../testing/template.ts';
import { generationFixture } from '../testing/workbook.ts';
import { assemble, verifiedVolumes } from './delivery.ts';
import { bindWorkbooks } from './delivery-workbooks.ts';
import { generateWorkbookSet } from './generate.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { CallFailure } from './text.ts';

function fixture(count: number) {
  const base = generationFixture();
  base.profile.workbook.template = templateDocument(base.profile.workbook, base.contract.runtimeVersion, base.contract.pinned.identity, TEMPLATE_HEADER_ROW, 400);
  const ids = Array.from({ length: count }, (_, k) => String(990000000000000001n + BigInt(k)));
  const recipes = ids.map(autoid => ({ ...base, fields: { ...base.fields, autoid } }));
  const total = Math.ceil(count / 64);
  const batches = Array.from({ length: total }, (_, i) => {
    const cases = ids.slice(i * 64, (i + 1) * 64);
    return { batch: i + 1, total, count: cases.length, cases };
  });
  const plan = { run: base.plan_run, groups: [{ kind: 'case-compile', batches }] };
  const views = batches.map(({ batch, cases }, i) => {
    const bytes = generateWorkbookSet(recipes.slice(i * 64, (i + 1) * 64));
    const run = {
      run: 'run_' + String(batch).repeat(26), predecessor: plan.run, parameters: { plan_run: plan.run, batch },
      groups: structuredClone(plan.groups), items: cases.map(autoid => ({ fields: { autoid } })),
      sources: [{ slot: 'workbook', reference: 'src:' + sha256(bytes) }],
    };
    const dispatch = { run: run.run, job: String(batch).repeat(64), plan_run: plan.run, items: [...cases], sha256: sha256(bytes), rows: cases.map(item => ({ item, verdict: 'pass' })) };
    return { run, dispatch, bytes };
  });
  return { plan, recipes, views, ids };
}

test('each dispatch is reproduced from its frozen portion of a 156-case plan, even if the whole would overflow the template', () => {
  const { plan, recipes, views, ids } = fixture(156);
  const books = bindWorkbooks(plan, recipes, views);
  const runs = views.map(({ dispatch, bytes }) => {
    const bound = books.get(dispatch.run)!;
    assert.deepEqual(bound.bytes, bytes);
    return { ...dispatch, batch: bound.batch };
  });
  const result = assemble([...ids, 'excluded'], runs);
  assert.deepEqual(result.totals, { cases: 157, accepted: 156, unrun: 1, failed: 0, unsettled: 0 });
  assert.deepEqual(verifiedVolumes(result).map(v => [v.file, v.items.length]), [['case-1.xlsx', 64], ['case-2.xlsx', 64], ['case.xlsx', 28]]);
  for (const v of verifiedVolumes(result)) {
    assert.equal(v.sha256, sha256(books.get(v.run)!.bytes));
    assert.deepEqual(v.items, views[v.batch! - 1].run.items.map(item => item.fields.autoid));
  }
  runs[1].rows[10].verdict = 'fail';
  const partial = assemble(ids, runs);
  assert.deepEqual(partial.passRuns!.map(d => d.batch), [1, 3]);
  assert.equal(partial.totals.accepted, 92);
  assert.equal(partial.cases[74].status, 'failed');
  const retry = { ...runs[1], run: 'run_' + '4'.repeat(26), rows: runs[1].items.map(item => ({ item, verdict: 'pass' })) };
  const repeated = assemble(ids, [...runs, retry]);
  assert.deepEqual(repeated.passRuns!.map(d => d.batch), [1, 3, 2]);
  assert.equal(repeated.totals.accepted, 156);
});

test('a batch cannot be dropped, exchanged, narrowed by the dispatch, moved to another plan or replaced with different bytes', () => {
  const { plan, recipes, views } = fixture(65);
  const refused = (value: typeof views) => assert.throws(() => bindWorkbooks(plan, recipes, value), (e: unknown) => e instanceof CallFailure && e.category === 'temporarily_unavailable');
  refused(views.slice(0, 1));
  for (const edit of [
    (v: typeof views) => { v[0].run.parameters.batch = 2; },
    (v: typeof views) => { v[0].run.predecessor = v[0].run.run; },
    (v: typeof views) => { v[0].run.parameters.plan_run = v[0].run.run; },
    (v: typeof views) => { v[0].run.groups[0].batches[0].cases.reverse(); },
    (v: typeof views) => { v[0].run.items.reverse(); },
    (v: typeof views) => { v[0].run.sources[0].reference = v[1].run.sources[0].reference; },
    (v: typeof views) => { v[0].dispatch.items.shift(); },
    (v: typeof views) => { v[0].dispatch.sha256 = v[1].dispatch.sha256; v[0].run.sources = v[1].run.sources; },
    (v: typeof views) => { v[0].dispatch.items = v[1].dispatch.items; v[0].dispatch.sha256 = v[1].dispatch.sha256; v[0].run.items = v[1].run.items; v[0].run.sources = v[1].run.sources; },
  ]) {
    const changed = structuredClone(views);
    edit(changed);
    refused(changed);
  }
  plan.groups[0].batches[0].cases.reverse();
  views[0].run.groups = plan.groups;
  refused(views);
});

test('an interrupted earlier plan retains its observations without contributing a pass volume', () => {
  const { plan, recipes, views, ids } = fixture(65);
  const incomplete = bindWorkbooks(plan, recipes, views.slice(0, 1), true);
  const first = views[0].dispatch;
  const { batch, historyOnly } = incomplete.get(first.run)!;
  const before = { ...first, batch, historyOnly };
  const last = { ...views[1].dispatch, plan_run: 'run_' + '9'.repeat(26) };
  const result = assemble(ids, [before, last]);
  assert.equal(result.totals.accepted, 1);
  assert.equal(result.cases[0].history[0].verdict, 'pass');
  assert.equal(result.cases[0].status, 'unsettled');
  assert.deepEqual(verifiedVolumes(result).map(v => v.run), [last.run]);
});
