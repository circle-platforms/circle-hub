// B02 R[3] and the owner's ruling of 2026-11-30: an upload that is in no knowledge base and bound by no run is its uploader's alone. A
// result cannot cite it (the run does not bind it), and the refusal says so and how to bind it; a run of the team that binds it opens
// it to the administrators, who read it as they read the inputs of any run they may see.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { RunSummary } from '../../../contracts/src/run.ts';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { openHarness, sandboxSkip, type Harness } from './testing/harness.ts';
import { ITEM, standardDocument, toyMap } from './testing/mindmap.ts';

let postgres: TemporaryPostgres;
let h: Harness;
const skip = await sandboxSkip();

before(async () => {
  postgres = await startPostgres();
  if (skip) return;
  h = await openHarness(postgres);
});
after(async () => {
  await h?.close();
  await postgres?.stop();
});

const IDS = [ITEM.c1, ITEM.c2, ITEM.c3, ITEM.c4];
const TITLE = '设置 3 区浇灌 15 分钟';

async function start(map: string): Promise<RunSummary> {
  const answer = await h.service.startRun(h.alice, { pack: 'toy-review', product: 'Meadow', version: '3.2', inputs: { map: { reference: map } } }, h.call('sess-own'));
  assert.equal(answer.call_result, 'ok', JSON.stringify(answer.errors));
  return answer.run!;
}

/** The submission of a run whose one finding quotes the title of the first case from `reference`. */
function quoting(run: RunSummary, reference: string): Record<string, unknown> {
  const at = (id: string) => run.items.find((item) => item.id === id)!.location;
  return {
    run: run.run,
    model: 'aster-7 temperature=0',
    items: IDS.map((id) => id === ITEM.c1
      ? { item: id, handling: 'handled', slots: { findings: [{ text: '缺少 0 分钟的边界用例', code: 'edge_case_gap', rank: 'major', location: at(id), quotes: [{ reference, text: TITLE }] }] } }
      : { item: id, handling: 'handled', slots: { findings: [] } }),
    cross_item: [{ epistemic: 'model_judgment', statement: '反向用例偏少', grounds: [], code: 'draft_level', rank: 'P4' }],
  };
}

test('a result cannot cite an upload no run binds, the refusal says how to bind it, and a run that binds it opens it to the administrators', { skip }, async () => {
  const revised = standardDocument();
  revised.groups[0].cases[1].expected = ['列出全部分区及其开关状态'];
  const loose = await h.upload(h.alice, toyMap(revised), 'application/json', 'sess-loose');
  const sha = loose.slice(4);
  const record = (await h.kit.artifacts.records(sha))[0];
  const bound = await start(await h.upload(h.alice, toyMap(standardDocument())));
  const inLoose = bound.items.find((item) => item.id === ITEM.c1)!.location.replace(/^src:[0-9a-f]{64}/, loose);

  // Until a run binds it the upload is his alone, administrators included.
  assert.equal(await h.kit.artifacts.canRead(h.alice, record), true);
  assert.equal(await h.kit.artifacts.canRead(h.admin, record), false);
  assert.equal(await h.kit.artifacts.source(h.admin, sha), null);

  const refused = await h.service.submitResult(h.alice, quoting(bound, inLoose), h.call('sess-own'));
  assert.equal(refused.acceptance, 'not_accepted');
  const error = refused.errors.find((e) => e.code === 'REFERENCE_UNRESOLVED');
  assert.ok(error, JSON.stringify(refused.errors));
  assert.match(error.message, /引用的上传没有绑定到本次运行，只有上传的人读得到/);
  assert.match(error.message, /start_run 开一个新的运行，把它绑定为输入/);
  // Anything else that no run binds keeps the plain sentence: it is no upload of the submitter's.
  const plain = await h.service.submitResult(h.alice, quoting(bound, bound.items.find((item) => item.id === ITEM.c1)!.location.replace(/^src:[0-9a-f]{64}/, 'src:' + 'f'.repeat(64))), h.call('sess-own'));
  assert.ok(plain.errors.some((e) => e.code === 'REFERENCE_UNRESOLVED' && e.message.includes('引用的源文件没有绑定到本次运行')), JSON.stringify(plain.errors));

  // A run of the team that binds it: the run's visibility applies. The administrator reads it, another member does not.
  const second = await start(loose);
  assert.equal(await h.kit.artifacts.canRead(h.admin, record), true);
  assert.ok(await h.kit.artifacts.source(h.admin, sha));
  assert.equal(await h.kit.artifacts.canRead(h.bob, record), false);
  const accepted = await h.service.submitResult(h.alice, quoting(second, second.items.find((item) => item.id === ITEM.c1)!.location), h.call('sess-own'));
  assert.equal(accepted.acceptance, 'accepted', JSON.stringify(accepted.errors));
  // Binding it in one run does not make it a source of the others.
  const still = await h.service.submitResult(h.alice, quoting(bound, inLoose), h.call('sess-own'));
  assert.ok(still.errors.some((e) => e.code === 'REFERENCE_UNRESOLVED' && e.message.includes('没有绑定到本次运行')), JSON.stringify(still.errors));
});
