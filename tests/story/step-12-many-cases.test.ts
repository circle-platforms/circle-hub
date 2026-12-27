// Story step 12, a mind map of many cases: what the Hub does for one hand-in is not done once for every case.
//
// On 2026-12-13 a member's Circle handed in the plans of 151 cases at once. The Hub started 455 sandbox children for that one
// hand-in: 151 of them were the catalog selection, one child for every case and one after another, and the functions that were
// given all the cases in one child passed that child's limits and were run again one case a child. The hand-in took 732 seconds,
// longer than the member's tool waits for an answer. A hand-in now shares its cases out over a few children.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-12-many-cases.test.ts
import '../../hub/testing/real-sandbox.ts';   // this test counts the children of the sandbox
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { after, before, test } from 'node:test';
import { COMPILE_SKIP, autoids, closeCompileBed, openCompileBed, standardCases, type CompileBed } from './support/compile.ts';

const skip = COMPILE_SKIP;
let bed: CompileBed;

before(async () => {
  if (!skip) bed = await openCompileBed();
}, { timeout: 300_000 });
after(async () => {
  await closeCompileBed();
});

/** The sandbox children the Hub starts while `work` runs: every child that runs a pack function runs the sandbox's bootstrap. */
async function childrenDuring<T>(work: () => Promise<T>): Promise<{ value: T; children: number }> {
  const original = childProcess.spawn;
  let children = 0;
  childProcess.spawn = ((...args: Parameters<typeof original>) => {
    if (args[1]?.some((value) => String(value).endsWith('/bootstrap.ts'))) children++;
    return original(...args);
  }) as typeof original;
  syncBuiltinESMExports();
  try {
    return { value: await work(), children };
  } finally {
    childProcess.spawn = original;
    syncBuiltinESMExports();
  }
}

test('S12 many cases: the plans of a full batch of 64 cases are judged with fewer sandbox children than there are cases', { skip, timeout: 900_000 }, async () => {
  const CASES = 64;
  const booked = await bed.book();
  const compile = await bed.startCompile({ cases: standardCases(autoids(CASES)), booking: booked.run });
  assert.ok(compile.recomposition, 'the recomposition of the whole mind map was accepted');
  const handed = await childrenDuring(() => bed.handIn(compile));
  assert.equal(handed.value.acceptance, 'accepted');
  assert.equal(handed.value.result?.partitions.accepted.length, CASES, 'every case is in the accepted part of the result');
  assert.ok(handed.children < CASES, `the plans of ${CASES} cases started ${handed.children} sandbox children`);
  await bed.release(booked.run);
});
