// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): an unfinished compile launched again without a scope goes on with the case it had.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-resume.test.ts
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Claim } from '../../contracts/src/claim.ts';
import { COMPILE_SKIP, MANIFEST_DOC, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow, type FlowRun } from './support/flow.ts';

const skip = COMPILE_SKIP;

test('S12 整条流程：一次没做完的编译，再启动时没有写范围，接着做完原来那一条，不收起', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids), part = [ids[0]!];
  const first = await runCompileFlow(bed, { cases, refuseLoginAtMerge: 1, only: part });
  assert.deepEqual([first.result.status, first.submissions], ['stopped', []], '设备登录被拒，什么都没有发到设备上，第一次启动停下：' + JSON.stringify(first.result).slice(0, 1500));
  assert.ok(bed.gateway.behaviour.deniedLogins.includes(1), '编写之后确有设备拒绝登录');
  // Decision 219, changed by the owner on 2026-12-23: the flow hands the plans in three times more by itself before it stops, and no more than that.
  const handedIn = (run: FlowRun) => run.commands.filter((one) => one.label.startsWith('没有发到设备')).length;
  assert.deepEqual([handedIn(first), Object.values(json(join(first.folder, 'compile-checkpoint.json')).unsent_tries).map((one: any) => one.n)], [3, [3]]);
  const prepared = json(join(first.folder, 'pipeline.json')).cases;
  assert.deepEqual(prepared.map((row: { autoid: string; stage: string }) => [row.autoid, row.stage]), [[part[0], 'ready']]);
  for (const stage of ['重组', '编写', '审计']) {
    assert.equal(first.agents.filter(label => label.startsWith(stage + ' ') && label.endsWith(part[0]!)).length, 1);
  }
  bed.gateway.behaviour.loginRefused.clear();
  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([second.result.status, second.result.totals, second.submissions], ['done', all(1), [1]], '接着做完的是原来那一条：' + JSON.stringify(second.result).slice(0, 1500));
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false, '没有收起');
  assert.deepEqual(second.agents.filter(label => label.startsWith('重组 ') || label.startsWith('编写 ') || label.startsWith('审计 ')), [], '已经过关的计划从设备结果继续，不再次派发');
  assert.deepEqual(json(join(first.folder, 'open-compile.json')).scope.cases, part);
});

test('S12 a device that takes no login for a moment before the dispatch: the flow hands the same plans in again by itself and delivers, and nobody starts it again', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(3);
  const run = await runCompileFlow(bed, { cases: standardCases(ids), refuseLoginAtMerge: 1, loginBackAtResubmission: 2, only: [ids[0]!] });
  assert.ok(bed.gateway.behaviour.deniedLogins.includes(1), 'the check before the dispatch met the refused login');
  assert.deepEqual([run.result.status, run.result.totals, run.submissions], ['done', all(1), [1]], JSON.stringify(run.result).slice(0, 1500));
  assert.equal(run.commands.filter((one) => one.label.startsWith('没有发到设备')).length, 2, 'refused at the merge and at the first time after it, sent at the second');
});

test('S12 预订时已有一台被测设备拒绝登录，不在缺少这台构建读数时启动编写', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids);
  const opened = async () => (await Promise.all(['case-compile', 'recompose'].map(pack =>
    bed.world.hub.records.store.find({ kind: 'run', key: 'runs.pack', value: pack })
  ))).map(page => page.items.length);
  const before = await opened();
  bed.gateway.behaviour.loginRefused.add(1);
  const first = await runCompileFlow(bed, { cases, only: [ids[0]!] });
  assert.ok(bed.gateway.behaviour.deniedLogins.includes(1));
  assert.equal(first.result.status, 'stopped', JSON.stringify(first.result));
  const claims = (await bed.runRecord(first.booking)).device_observations as Claim[];
  assert.ok(claims.some(claim => claim.statement.data?.kind === 'no_command_devices'));
  const inventory = MANIFEST_DOC.beds[0]!;
  assert.equal(inventory.devices[1]!.type, 'load-balancer');
  const observed = claims.filter(claim => typeof claim.statement.data?.build === 'string');
  assert.deepEqual(observed.map(claim => claim.statement.data!.label).sort(),
    inventory.devices.filter((_, i) => i !== 1).map(device => inventory.name + '/' + device.name).sort());
  const targets = inventory.devices.filter(device => device.type === 'load-balancer');
  assert.equal(targets.length, 2);
  assert.equal(observed.filter(claim => targets.some(device => claim.statement.data!.label === inventory.name + '/' + device.name)).length, 1);
  assert.deepEqual(await opened(), before);
  assert.deepEqual(first.agents, []);
  assert.deepEqual(first.submissions, []);
  assert.equal(existsSync(join(first.folder, 'open-compile.json')), false);
});
