// The checks of a workbook, a full batch of 24 cases, on the way from its upload to the devices: what the cases share is handed over
// and worked out once.
//
// On 2026-12-23 the workbook of such a batch was judged for three minutes before its job went out. Every check of every case was
// handed the whole workbook and all accepted plans, so a child of the sandbox took one or two cases, and each worked the whole
// workbook out again, one check after another; the recheck before the dispatch then built every subject anew.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/acceptance/79-workbook-checks.test.ts
import '../../hub/testing/real-sandbox.ts';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { after, before, test } from 'node:test';
import { COMPILE_SKIP, autoids, closeCompileBed, openCompileBed, standardCases, type CompileBed } from '../story/support/compile.ts';

const skip = COMPILE_SKIP;
/** As many cases as one dispatch takes (policies/dispatch.json of the compile pack). */
const CASES = 24;
let bed: CompileBed;

before(async () => {
  if (!skip) bed = await openCompileBed();
}, { timeout: 300_000 });
after(async () => {
  await closeCompileBed();
});

/** The children of the sandbox that are started while `work` runs: the function each runs and how many inputs it is given. */
async function childrenDuring<T>(work: () => Promise<T>): Promise<{ value: T; children: Array<{ runs: string; inputs: number }> }> {
  const original = childProcess.spawn;
  const children: Array<{ runs: string; inputs: number }> = [];
  childProcess.spawn = ((...args: Parameters<typeof original>) => {
    const child = original(...args);
    const stdin = child.stdin;
    if (stdin !== null && args[1]?.some((value) => String(value).endsWith('/bootstrap.ts'))) {
      const end = stdin.end;
      stdin.end = function (this: NodeJS.WritableStream, chunk: unknown, ...rest: unknown[]) {
        const request = JSON.parse(String(chunk)) as { entry: string; exportName: string; batch?: boolean; input: unknown };
        children.push({ runs: request.entry.split('/').at(-1) + '#' + request.exportName, inputs: request.batch ? (request.input as unknown[]).length : 1 });
        return Reflect.apply(end, this, [chunk, ...rest]);
      } as typeof stdin.end;
    }
    return child;
  }) as typeof original;
  syncBuiltinESMExports();
  try {
    return { value: await work(), children };
  } finally {
    childProcess.spawn = original;
    syncBuiltinESMExports();
  }
}

test('each function judges the 24 cases of a workbook in one child, and the rechecks before the dispatch start none', { skip, timeout: 900_000 }, async () => {
  const booked = await bed.book();
  const compile = await bed.startCompile({ cases: standardCases(autoids(CASES)), booking: booked.run });
  assert.equal((await bed.handIn(compile)).acceptance, 'accepted');
  const { value: verification, children } = await childrenDuring(async () => {
    const verified = await bed.verify(compile);
    await bed.settle(verified);
    return verified;
  });
  assert.equal(verification.submitted.acceptance, 'accepted');
  const accepted = verification.submitted.result?.partitions.accepted ?? [];
  assert.equal(accepted.length, CASES);
  assert.ok(accepted.every((item) => item.requirements.every((requirement) => requirement.status === 'satisfied')), 'every requirement of every case is satisfied');
  assert.equal(bed.gateway.submissions.length, 1, 'the workbook went out to the device once');

  // A child that nears one of its limits hands the cases it did not get to on to others, which are given fewer: the first had them
  // all. A recheck that worked anything out again would begin with one more child that has them all.
  const whole: Record<string, number> = {};
  for (const { runs, inputs } of children) if (inputs >= CASES) whole[runs] = (whole[runs] ?? 0) + 1;
  assert.deepEqual(whole, {
    'subject.ts#selectCommandCatalog': 1, 'subject.ts#planSubject': 1, 'subject.ts#quoteSubject': 1, 'subject.ts#workbookSubject': 1,
    'checks.ts#checkContractShape': 1, 'checks.ts#checkAddresses': 1, 'checks.ts#checkCommandsKnown': 1, 'checks.ts#checkExpectedSources': 1,
    'checks.ts#checkAuthorStepCoverage': 1, 'checks.ts#checkScenarioFidelity': 1, 'workbook.ts#default': 1, 'dispatch-policy.ts#default': 1,
  });
});
