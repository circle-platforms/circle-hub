// Story step 12, the whole flow: the Hub and bed of its stories. Each story is a file of its own (step-12-flow-*.test.ts), so they run side
// by side, each on a Hub and a bed of its own: in one file, one after the other, the eleven took 43 minutes (2026-12-19).
//
// A story runs the workflow script itself, with the real tools of the pack for every command it runs, on the
// story's Hub and bed, and scripted subagents in the place of the models (support/flow.ts).
//
// On 2026-12-14 the first compile of more than one batch reached the devices on production. Both batches were judged, merged,
// run and read back, sixteen failures were analysed, and the rework could not make one writer task: the brief tool pairs the plan
// that ran with the device returns by their plan run, the rework stamped the plan with the compile's plan run, and since batches
// are judged in plan runs of their own the job of a batch names another run. A retry then ended the whole call with a sentence
// that named no cause and without saving the state, so every launch after it stopped at the same place. No test had run the
// workflow, pipeline.ts, the brief tool and the Hub together: this one does, through the rework to the delivery.
//
//
// Run them all: TZ=UTC node --test tests/story/step-12-flow-*.test.ts
import { readFileSync } from 'node:fs';
import { after, before, beforeEach } from 'node:test';
import { COMPILE_SKIP, SMALL_BATCH, closeCompileBed, openCompileBed, type CompileBed } from './compile.ts';

/** The story's Hub and bed: opened before the file's first test, tidied before each. A test file that imports this has these hooks. A batch holds SMALL_BATCH cases here; step-12-flow-large opens a bed of its own with the published size. */
export let bed: CompileBed;

before(async () => {
  if (!COMPILE_SKIP) bed = await openCompileBed({ batch: SMALL_BATCH });
}, { timeout: 300_000 });
beforeEach(async () => {
  if (!COMPILE_SKIP) await bed.tidy();
});
after(async () => {
  await closeCompileBed();
});

export const json = (path: string): any => JSON.parse(readFileSync(path, 'utf8'));
/** The totals of a delivery in which every one of `n` cases was accepted. */
export const all = (n: number) => ({ cases: n, accepted: n, failed: 0, unsettled: 0, unrun: 0 });
