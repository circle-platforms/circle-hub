// The item checks of one submission do not wait for one another's functions, and nothing that is stored shows which check or case ended first.
// Counted on the children that are started, not on a duration.
import '../../testing/real-sandbox.ts';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { ActionBody } from '../../records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { INDEX } from './store.ts';
import { openHarness, sandboxSkip } from './testing/harness.ts';
import { ITEM, standardDocument, toyMap } from './testing/mindmap.ts';
import { reviewPack, writePack } from './testing/packs.ts';

const skip = await sandboxSkip();
let postgres: TemporaryPostgres;
before(async () => { postgres = await startPostgres(); });
after(async () => { await postgres?.stop(); });

/** A check that never ends for one case and fails another. */
const check = (endless: string, failing: string): string => `export default input => {
  const id = input.subject.item;
  if (id === ${JSON.stringify(endless)}) for (;;) { /* never ends */ }
  return [id === ${JSON.stringify(failing)} ? { verdict: 'fail', code: 'toy-review.synthetic', statement: '合成检查不通过', grounds: [], tier: 'blocking' } : { verdict: 'pass', statement: '合成检查通过', grounds: [], tier: 'blocking' }];
};`;

test('a check that never ends for one case holds up no other check, and the retries are stored in the order of the checks', { skip }, async () => {
  const h = await openHarness(postgres, { sandboxLimits: { timeoutMs: 3000 } });
  const root = await mkdtemp(join(tmpdir(), 'circle-hub-side-by-side-'));
  const originalSpawn = childProcess.spawn, children: string[] = [];
  try {
    const spec = reviewPack(); spec.version = '1.0.1';
    spec.files['requirements.json'] = { json: { schema: 'requirements@1', requirements: [{ ...h.review.requirements[0], checks: ['first', 'second'] }, h.review.requirements[3]] } };
    spec.files['slots.schema.json'] = { json: { schema: 'slots@1', item: {}, run: h.review.slots.run } };
    spec.files['functions/first.ts'] = check(ITEM.c1, ITEM.c2);
    spec.files['functions/second.ts'] = check(ITEM.c3, ITEM.c4);
    spec.files['checks.json'] = { json: { schema: 'checks@1', checks: ['first', 'second'].map((id) => ({ id, applies: 'item', function: { module: `functions/${id}.ts` }, judges: 'subject', tier: 'blocking', basis: '合成检查' })) } };
    await h.workflows.add(await writePack(root, spec));
    const { run } = await h.service.startRun(h.alice, { pack: 'toy-review', product: 'Meadow', version: '3.2', inputs: { map: { reference: await h.upload(h.alice, toyMap(standardDocument())) } } }, h.call());
    assert.ok(run);
    childProcess.spawn = ((...args: Parameters<typeof originalSpawn>) => {
      const child = originalSpawn(...args), stdin = child.stdin;
      if (stdin) {
        const end = stdin.end;
        stdin.end = function (this: NodeJS.WritableStream, chunk: unknown, ...rest: unknown[]) {
          const name = /"entry":"[^"]*\/functions\/(first|second)\.ts"/.exec(String(chunk))?.[1];
          if (name !== undefined) { children.push(name + ' starts'); child.once('exit', () => children.push(name + ' ends')); }
          return Reflect.apply(end, this, [chunk, ...rest]);
        } as typeof stdin.end;
      }
      return child;
    }) as typeof originalSpawn;
    syncBuiltinESMExports();
    const answer = await h.service.submitResult(h.alice, { run: run.run, model: 'synthetic-model', items: run.items.map((item) => ({ item: item.id, handling: 'handled', slots: {} })), cross_item: [{ epistemic: 'model_judgment', statement: '一般', grounds: [], code: 'draft_level', rank: 'P4' }] }, h.call());
    assert.ok(children.indexOf('second starts') < children.lastIndexOf('first ends'), 'the second check did not wait for the first: ' + children.join(', '));

    // Each case has what its two checks gave, whatever became of the others.
    const verdicts = Object.fromEntries(Object.values(answer.result!.partitions).flat().map((item) => [item.item, item.requirements[0].claims.map((claim) => claim.statement.verdict)]));
    assert.deepEqual(verdicts, { [ITEM.c1]: ['inconc', 'pass'], [ITEM.c2]: ['fail', 'pass'], [ITEM.c3]: ['pass', 'inconc'], [ITEM.c4]: ['pass', 'fail'] });
    const action = (await h.kit.store.find({ key: INDEX.actionRun, value: run.run, kind: 'action' })).items.map((record) => record.body as ActionBody).find((body) => body.action === 'validate')!;
    const retried = (action.detail.retry_attempts as Array<{ module?: string }>).map((attempt) => attempt.module);
    assert.deepEqual([...new Set(retried)], ['functions/first.ts', 'functions/second.ts']);
    assert.deepEqual(retried, [...retried].sort());
  } finally {
    childProcess.spawn = originalSpawn; syncBuiltinESMExports();
    await h.close(); await rm(root, { recursive: true, force: true });
  }
});

test('the claims a requirement of the whole run rests on stand in the order of the cases, whichever case was answered first', { skip }, async () => {
  const h = await openHarness(postgres);
  const root = await mkdtemp(join(tmpdir(), 'circle-hub-order-of-cases-'));
  try {
    const spec = reviewPack(); spec.version = '1.0.1';
    spec.files['requirements.json'] = { json: { schema: 'requirements@1', requirements: [h.review.requirements[0], { ...h.review.requirements[0], key: 'whole', target: 'run', checks: ['each'] }, h.review.requirements[3]] } };
    spec.files['slots.schema.json'] = { json: { schema: 'slots@1', item: {}, run: h.review.slots.run } };
    spec.files['functions/each.ts'] = `export default input => [{ statement: input.subject.item, grounds: [], tier: 'blocking', ...(input.subject.item === ${JSON.stringify(ITEM.c1)} ? { verdict: 'inconc', reason: 'missing_input', missing: '合成缺口' } : { verdict: 'pass' }) }];`;
    spec.files['checks.json'] = { json: { schema: 'checks@1', checks: [...h.review.checks.filter((check) => h.review.requirements[0].checks.includes(check.id)), { id: 'each', applies: 'item', function: { module: 'functions/each.ts' }, judges: 'subject', tier: 'blocking', basis: '合成检查' }] } };
    await h.workflows.add(await writePack(root, spec));
    const { run } = await h.service.startRun(h.alice, { pack: 'toy-review', product: 'Meadow', version: '3.2', inputs: { map: { reference: await h.upload(h.alice, toyMap(standardDocument())) } } }, h.call());
    assert.ok(run);
    // An answer without a verdict is not kept: at the second hand-in the first case is the only one a child is started for, and the last to be answered.
    for (const statement of ['一般', '一般，再次提交']) {
      const answer = await h.service.submitResult(h.alice, { run: run.run, model: 'synthetic-model', items: run.items.map((item) => ({ item: item.id, handling: 'handled', slots: {} })), cross_item: [{ epistemic: 'model_judgment', statement, grounds: [], code: 'draft_level', rank: 'P4' }] }, h.call());
      assert.deepEqual(answer.result!.cross_item.filter((claim) => claim.requirement === 'whole').map((claim) => claim.statement.text), run.items.map((item) => item.id));
    }
  } finally { await h.close(); await rm(root, { recursive: true, force: true }); }
});
