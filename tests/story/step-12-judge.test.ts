// The owner, 2026-12-25: neither Plumb nor Jev judges a plan any more. A launch that asks for one of them is refused before anything is opened, and the booking that it named stays.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMPILE_SKIP, autoids, standardCases } from './support/compile.ts';
import { bed } from './support/flow-bed.ts';
import { runCompileFlow } from './support/flow.ts';

test('S12 启动参数要 Plumb 判断时没有开始编译', { skip: COMPILE_SKIP, timeout: 120_000 }, async () => {
  const booking = await bed.book();
  assert.equal(booking.answer.isError, false, booking.answer.text);
  const ran = await runCompileFlow(bed, { cases: standardCases(autoids(2)), booking: booking.run, keepBooking: true, judge: 'plumb' });
  assert.deepEqual([ran.result.status, ran.result.kind], ['stopped', 'judge_other'], JSON.stringify(ran.result));
  assert.deepEqual(ran.agents, []);
  assert.equal(existsSync(join(ran.folder, 'open-compile.json')), false);
  assert.ok((await bed.held()).some(row => row.run === booking.run));
});
