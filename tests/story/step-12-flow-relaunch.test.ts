// Story step 12, the whole flow (support/flow-bed.ts says what these stories run and why): after a delivery, a launch in the same folder with other cases sets the earlier compile aside; the same cases written again are neither set aside nor run again.
//
// Run: TZ=UTC node --test tests/story/step-12-flow-relaunch.test.ts
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { all, bed, json } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

const skip = COMPILE_SKIP;

// A launch asks for the cases it names. Two sequences are on record, both in one work folder and both after a delivery. On 2026-12-14 three cases
// of a mind map were delivered and the whole mind map was asked for next, with the same workflow pack: the launch compared the mind map and the build
// with the folder's compile, not the cases, and would have handed the delivery of the three back. On 2026-12-10 two cases were delivered and two
// others asked for two and a half hours later, in another scope file: it went well by chance, the workflow pack having been replaced in between.
test('S12 整条流程：交付之后在同一个目录里换用例再启动，上一次的编译收起，编的是这次写的用例；同样的用例再写一遍，不收起也不再上机', { skip, timeout: 1_200_000 }, async () => {
  const ids = autoids(3), cases = standardCases(ids);
  const first = await runCompileFlow(bed, { cases, only: [ids[0]!] });
  assert.deepEqual([first.result.status, first.result.totals], ['done', all(1)], '第一次只编一条：' + JSON.stringify(first.result).slice(0, 1500));
  const folder = first.folder, scopeOf = (dir: string): unknown => json(join(folder, dir, 'open-compile.json')).scope?.cases;

  // then the whole mind map: no case named
  const whole = await runCompileFlow(bed, { cases, folder });
  assert.deepEqual([whole.result.status, whole.result.totals], ['done', all(3)], '第二次编的是全部三条：' + JSON.stringify(whole.result).slice(0, 1500));
  assert.deepEqual([scopeOf('previous-compile-1'), scopeOf('.')], [[ids[0]], undefined], '只编一条的那次收在 previous-compile-1 里');
  assert.notEqual(String(whole.result.delivery), String(first.result.delivery), '第二次有自己的交付目录');

  // then two of the cases, named in another scope file
  const other = await runCompileFlow(bed, { cases, only: [ids[1]!, ids[2]!], folder });
  assert.deepEqual([other.result.status, other.result.totals], ['done', all(2)], '第三次编的是点名的两条：' + JSON.stringify(other.result).slice(0, 1500));
  assert.deepEqual([scopeOf('previous-compile-2'), scopeOf('.')], [undefined, [ids[1], ids[2]]], '编全部的那次收在 previous-compile-2 里');

  // the same two again, in a new scope file and the other order: the delivered compile answers
  const again = await runCompileFlow(bed, { cases, only: [ids[2]!, ids[1]!], folder });
  assert.deepEqual([again.result.status, again.result.totals, again.submissions, existsSync(join(folder, 'previous-compile-3'))], ['done', all(2), [], false], '同样的两条：不收起，不再上机：' + JSON.stringify(again.result).slice(0, 1500));
});

// The other side of the same rule, and its guard: a compile still under way is not put away by a launch that names other cases. No record shows
// such a launch; a session that is asked to go on may leave the cases out, and putting the compile away would cost what it had already done.
