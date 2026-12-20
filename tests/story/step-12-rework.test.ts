// M8 (2026-12-20): a device rejected a command at a configuration prompt. The writer changed the method that sends the line,
// but the old gate compared only the text and refused the corrected plan. This story exercises the real download, analysis,
// rework, gate, next execution and delivery path using the story bed and scripted models.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, GOOD_STEP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

test('S12 设备拒收命令，返工改用另一调用后继续测试执行', { skip: COMPILE_SKIP, timeout: 900_000 }, async () => {
  const ids = autoids(2);
  const ran = await runCompileFlow(bed, { cases: standardCases(ids), fail: [
    { batch: 1, at: 0, rounds: 1, rejected: 'change_call' },
    { batch: 1, at: 1, rounds: 1, rejected: 'repeat_then_change' },
  ] });
  const state = json(join(ran.folder, 'pipeline.json'));
  const cases = ids.map(id => state.cases.find((row: any) => row.autoid === id));
  assert.ok(cases.every(Boolean));
  // The writer that changed the method immediately was accepted on the first rework. The writer that repeated the same
  // call had its plan returned once. Both execute successfully in round two.
  const writes = cases.map(row => ran.agents.filter(label => label.split(' ').slice(0, 2).join(' ') === '编写 ' + row.k).length);
  assert.deepEqual(writes, [2, 3], JSON.stringify([ran.result, ran.agents]).slice(0, 1800));
  assert.equal(ran.result.status, 'done', JSON.stringify(ran.result));
  assert.deepEqual(ran.result.totals, all(2));
  assert.deepEqual(ran.submissions, [2, 2]);
  assert.deepEqual(ran.commands.filter(one => one.code !== 0), []);
  for (const row of cases) {
    const rejection = row.prior_rejections[0];
    assert.deepEqual([rejection.source, rejection.round, rejection.normalized_command, rejection.sent_through],
      ['syntax_rejected', 1, GOOD_STEP, [{ object: 'widget-seat', method: 'configure' }]]);
    assert.equal(row.prior[0].attribution, 'producer_error');
    const plan = json(join(ran.folder, 'cases', row.k, 'ready', row.plan.index + '.json'));
    assert.equal(plan.slots.plan[0].data.steps[0].method, 'inspect');
  }
  const returned = json(join(ran.folder, 'returns-1', 'index.json')).jobs.at(-1).rows;
  for (const row of returned) {
    assert.equal(row.syntax_rejected[0].command, GOOD_STEP);
    assert.equal(row.syntax_rejected[0].prompt, 'DEMO(config)#');
    assert.equal(row.syntax_rejected[0].token, GOOD_STEP.split(' ').at(-1));
  }
  const repeated = readFileSync(join(ran.folder, 'tasks', 'write', cases[1].k + '-r2-2.md'), 'utf8');
  assert.ok(repeated.includes(GOOD_STEP) && repeated.includes('widget-seat.configure'));
  const delivery = isAbsolute(String(ran.result.delivery)) ? String(ran.result.delivery) : join(ran.folder, String(ran.result.delivery));
  assert.ok(existsSync(join(delivery, 'case.xlsx')));
  assert.deepEqual(await bed.held(), []);
});
