import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { osIsolationAvailable, type SandboxOptions } from '../../rules/api.ts';
import { callOverInputs, forgetFunctionResults, forgetSlowFunctions } from './function-batches.ts';
import { CHECK_PARALLELISM } from './deps.ts';

let dir = '';
let isolation = false;
before(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'circle-hub-over-inputs-')));
  isolation = await osIsolationAvailable();
  await writeFile(join(dir, 'double.ts'), 'export default (input: { n: number; pad?: string }) => ({ doubled: input.n * 2 });');
  await writeFile(join(dir, 'wide.ts'), "export default (input: { n: number }) => ({ n: input.n, text: 'x'.repeat(300_000) });");
});
after(async () => { await rm(dir, { recursive: true, force: true }); });

/** Every child that was started, with the number of inputs it was given. */
function counting(): { children: number[]; options: { shared: (count: number) => SandboxOptions; alone: () => SandboxOptions } } {
  const children: number[] = [];
  const started = (count: number): SandboxOptions => ({ requireOsIsolation: isolation, onAttempt: () => { children.push(count); } });
  return { children, options: { shared: started, alone: () => started(1) } };
}
const doubled = (answered: Awaited<ReturnType<typeof callOverInputs>>): unknown[] => answered.map((one) => (one.ok ? (one.result.output as { doubled: number }).doubled : one.error));

test('small inputs all go to one child, large ones are shared out over a few, and an input that comes again starts no child', async () => {
  forgetFunctionResults(); forgetSlowFunctions();
  const target = { packDir: dir, module: 'double.ts' }, pack = 'a'.repeat(64);
  const small = counting();
  assert.deepEqual(doubled(await callOverInputs({ target, inputs: Array.from({ length: 300 }, (_, n) => ({ n: 1000 + n })), ...small.options })), Array.from({ length: 300 }, (_, n) => 2 * (1000 + n)));
  assert.deepEqual(small.children, [300], 'one child, however many small inputs there are');

  // A hundred inputs of 100 KB: more than one child is given, so several children share them, and none takes one input alone.
  const inputs = Array.from({ length: 100 }, (_, n) => ({ n, pad: 'x'.repeat(100_000) }));
  const first = counting();
  assert.deepEqual(doubled(await callOverInputs({ target, inputs, ...first.options, pack })), inputs.map(({ n }) => n * 2));
  assert.ok(first.children.length >= 2 && first.children.length <= 100 / 4, `100 large inputs took ${first.children.length} children`);
  assert.equal(first.children.reduce((sum, count) => sum + count, 0), 100, 'every input was given to one child');
  assert.ok(first.children.length <= CHECK_PARALLELISM || first.children.every((count) => count > 1));

  // The same inputs again, as a later hand-in of the same run brings them: answered from what was kept.
  const again = counting();
  assert.deepEqual(doubled(await callOverInputs({ target, inputs, ...again.options, pack })), inputs.map(({ n }) => n * 2));
  assert.deepEqual(again.children, []);

  // One input more than before: only that one is run.
  const grown = counting();
  assert.deepEqual(doubled(await callOverInputs({ target, inputs: [...inputs, { n: 500, pad: '' }], ...grown.options, pack })), [...inputs.map(({ n }) => n * 2), 1000]);
  assert.deepEqual(grown.children, [1]);

  // Another pack with a function of the same name is another function: nothing kept for one answers for the other.
  const other = counting();
  await callOverInputs({ target, inputs: inputs.slice(0, 3), ...other.options, pack: 'b'.repeat(64) });
  assert.deepEqual(other.children, [3]);
  // Without the identity of the pack nothing is kept.
  const unnamed = counting();
  await callOverInputs({ target, inputs: inputs.slice(0, 3), ...unnamed.options });
  await callOverInputs({ target, inputs: inputs.slice(0, 3), ...unnamed.options });
  assert.deepEqual(unnamed.children, [3, 3]);
});

test('a share whose answers together pass the output limit of one child is answered by halves, and the next call starts with shares that fit', async () => {
  forgetFunctionResults(); forgetSlowFunctions();
  const target = { packDir: dir, module: 'wide.ts' };
  const limits = { outputBytes: 1024 * 1024 };
  const first = counting();
  const answered = await callOverInputs({ target, inputs: Array.from({ length: 16 }, (_, n) => ({ n })), limits, ...first.options });
  assert.deepEqual(answered.map((one) => (one.ok ? (one.result.output as { n: number }).n : one.error)), Array.from({ length: 16 }, (_, n) => n));
  // 16 answers of 300 KB do not fit 1 MiB, nor do 8 or 4: the shares that answered held 2 inputs each.
  assert.deepEqual(first.children.filter((count) => count <= 2), Array.from({ length: 8 }, () => 2));
  assert.ok(first.children.includes(16) && first.children.includes(8) && first.children.includes(4), 'the shares that were too much were tried once each: ' + first.children.join(','));

  // What fitted is kept for the function: the next inputs of that size go out in shares of that size at once.
  const next = counting();
  await callOverInputs({ target, inputs: Array.from({ length: 8 }, (_, n) => ({ n: 20 + n })), limits, ...next.options });
  assert.deepEqual(next.children, [2, 2, 2, 2]);
});

test('an input whose own answer is too large is refused by itself in the child it shares, and a call that was given up starts no further child', async () => {
  forgetFunctionResults(); forgetSlowFunctions();
  await writeFile(join(dir, 'outlier.ts'), "export default (input: { n: number }) => ({ n: input.n, text: 'x'.repeat(input.n === 5 ? 2_000_000 : 10) });");
  const target = { packDir: dir, module: 'outlier.ts' };
  const limits = { outputBytes: 1024 * 1024 };
  const first = counting();
  const answered = await callOverInputs({ target, inputs: Array.from({ length: 16 }, (_, n) => ({ n })), limits, ...first.options });
  assert.deepEqual(answered.map((one) => one.ok), Array.from({ length: 16 }, (_, n) => n !== 5), 'every input but the one that is too large by itself is answered');
  assert.deepEqual(first.children, [16], 'the share was not taken apart for it');
  const next = counting();
  await callOverInputs({ target, inputs: Array.from({ length: 8 }, (_, n) => ({ n: 20 + n })), limits, ...next.options });
  assert.deepEqual(next.children, [8], 'and the next inputs still go to one child');

  const given = counting();
  let stop = false;
  const partly = await callOverInputs({ target: { packDir: dir, module: 'double.ts' }, inputs: Array.from({ length: 80 }, (_, n) => ({ n, pad: 'x'.repeat(400_000) })), ...given.options,
    shared: (count) => ({ ...given.options.shared(count), onAttempt: () => { given.children.push(count); stop = true; } }), stopped: () => stop });
  assert.ok(partly.some((one) => !one.ok), 'what was not started when the call was given up is not answered');
  assert.ok(given.children.length <= CHECK_PARALLELISM, 'no child was started after the call was given up: ' + given.children.join(','));
});
