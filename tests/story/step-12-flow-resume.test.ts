// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): a launch that cannot begin, or cannot send its workbook at once: a device that takes no login, for a moment or from the start, and a judge that is no longer there. That a later launch goes on with the case it had is asserted in step-12-flow-revision.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-resume.test.ts
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Claim } from '../../contracts/src/claim.ts';
import { COMPILE_SKIP, MANIFEST_DOC, autoids, standardCases } from './support/compile.ts';
import { all, bed } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;

test('S12 a device that takes no login for a moment before the dispatch: the flow hands the same plans in again by itself and delivers, and nobody starts it again', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(3);
  const run = await runCompileFlow(bed, { cases: standardCases(ids), refuseLoginAtMerge: 1, loginBackAtResubmission: 2, only: [ids[0]!] });
  assert.ok(bed.gateway.behaviour.deniedLogins.includes(1), 'the check before the dispatch met the refused login');
  assert.deepEqual([run.result.status, run.result.totals, run.submissions], ['done', all(1), [1]], JSON.stringify(run.result).slice(0, 1500));
  assert.equal(run.commands.filter((one) => one.ran === 'submit-plans.ts').length, 2, 'refused at the merge and at the first time after it, sent at the second');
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

// The owner, 2026-12-25: neither Plumb nor Jev judges a plan any more. A launch that asks for one of them is refused before anything is opened, and the booking that it named stays.
test('S12 启动参数要 Plumb 判断时没有开始编译', { skip: COMPILE_SKIP, timeout: 120_000 }, async () => {
  const booking = await bed.book();
  assert.equal(booking.answer.isError, false, booking.answer.text);
  const ran = await runCompileFlow(bed, { cases: standardCases(autoids(2)), booking: booking.run, keepBooking: true, judge: 'plumb' });
  assert.deepEqual([ran.result.status, ran.result.kind], ['stopped', 'judge_other'], JSON.stringify(ran.result));
  assert.deepEqual(ran.agents, []);
  assert.equal(existsSync(join(ran.folder, 'open-compile.json')), false);
  assert.ok((await bed.held()).some(row => row.run === booking.run));
});
