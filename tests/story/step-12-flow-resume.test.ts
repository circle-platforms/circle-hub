// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): an unfinished compile launched again without a scope goes on with the case it had.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-resume.test.ts
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;

test('S12 整条流程：一次没做完的编译，再启动时没有写范围，接着做完原来那一条，不收起', { skip, timeout: 900_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids), part = [ids[0]!];
  bed.gateway.behaviour.loginRefused.add(1);
  const first = await runCompileFlow(bed, { cases, only: part });
  assert.deepEqual([first.result.status, first.submissions], ['stopped', []], '设备登录被拒，什么都没有发到设备上，第一次启动停下：' + JSON.stringify(first.result).slice(0, 1500));
  bed.gateway.behaviour.loginRefused.clear();
  const second = await runCompileFlow(bed, { cases, folder: first.folder, booking: first.booking });
  assert.deepEqual([second.result.status, second.result.totals, second.submissions], ['done', all(1), [1]], '接着做完的是原来那一条：' + JSON.stringify(second.result).slice(0, 1500));
  assert.equal(existsSync(join(first.folder, 'previous-compile-1')), false, '没有收起');
  assert.deepEqual(second.agents.filter(label => label.startsWith('重组 ') || label.startsWith('编写 ') || label.startsWith('审计 ')), [], '已经过关的计划从设备结果继续，不再次派发');
  assert.deepEqual(json(join(first.folder, 'open-compile.json')).scope.cases, part);
});

// Decision 261 (the owner's word of 2026-12-16): a workflow pack that is published again does not put a compile away. Until then every fix of
// the pack cost the compile under way: a launch that found another pack version set the folder's compile aside and compiled from the start, a
// day of writing for 156 cases, also when the fix touched nothing a written case depends on. What the folder holds is now kept and judged again:
// a plan run is opened anew under the pack as it is, the plans that were ready are carried into it as they are and the Hub judges them at the
// merge, and a case the earlier pack had left out is taken in again and written (a fix reaches it).
