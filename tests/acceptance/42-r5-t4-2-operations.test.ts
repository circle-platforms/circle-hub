import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { KnowledgeContributionView } from '../../contracts/src/contributions.ts';
import { FedObservationSchema } from '../../contracts/src/feeding.ts';
import { ExecutorDefinition } from '../../hub/dispatch/api.ts';
import { addSyntheticExecutor } from '../../hub/dispatch/testing/credentials.ts';
import { definition } from '../../hub/dispatch/testing/definition.ts';
import { probes } from '../../hub/dispatch/testing/probes.ts';
import { startEndpoint } from '../../hub/dispatch/testing/server.ts';
import { knowledgeRetract } from '../../hub/knowledge/api.ts';
import { sha256Hex } from '../../hub/records/api.ts';
import { artifactShareKey } from '../../hub/records/constants.ts';
import { parseReference } from '../../hub/refs/api.ts';
import { osIsolationAvailable } from '../../hub/rules/api.ts';
import { INDEX } from '../../hub/runs/engine/store.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { hook, skill } from '../../packs/workflow/knowledge-contribution/testing/operation-support.ts';
import { sessionDirectory } from '../../packs/workflow/knowledge-contribution/tools/operation-capture/lib/common.ts';
import type { Bed } from './support/hub.ts';
import {
  NO_ISOLATION, capture, capturedArtifact, commandTarget, contribution, integrate,
  nodeContributions, openOperationBed, operationWorldOn, quote, startOperationRun,
} from './support/operation-acceptance.ts';

// Synthetic after_tool events stand in for Circle's SSH operations. No SSH client, device or external account is used.
// Every test has a session and a home of its own on one Hub (operationWorldOn). The capture skill needs the pack sandbox; T4-4 uploads its capture itself and runs without it.
const skip = await osIsolationAvailable() ? false : NO_ISOLATION;
let postgres: TemporaryPostgres;
let bed: Bed;

before(async () => {
  postgres = await startPostgres();
  bed = await openOperationBed(postgres, { packs: ['test-bed', 'source-read'] });
});
after(async () => {
  await bed?.close();
  await postgres?.stop();
});

describe('scenario 42: T4-2 and T6 operation evidence through the capture hook and the real Hub', () => {
  test('T4-2 and T6-1 resolve a readonly command, retain an unknown command capture, and return the operation on its node', { skip }, async t => {
    const world = await operationWorldOn(bed, t, { session: 'circle-synthetic-command' });
    const target = await commandTarget(world.client, world.root);
    const known = await world.client.call('resolve_reference', { root: world.root, text: target.command, expect: 'command' });
    assert.equal(known.isError, false, known.text);
    assert.equal(known.out.resolution, 'resolved');
    assert.ok(known.out.references.some(row => row.reference.startsWith(`tree:${world.root}`)));

    const unknownCommand = 'synthetic-diagnostic-outside-tree';
    const unknown = await world.client.call('resolve_reference', { root: world.root, text: unknownCommand, expect: 'command' });
    assert.equal(unknown.isError, false, unknown.text);
    assert.equal(unknown.out.resolution, 'unresolved');
    assert.deepEqual(unknown.out.references, []);

    const before = Date.now();
    const knownCapture = await capture(world, `${target.command}\nORBIT read-only status: ready\n`, {
      command: target.command, bed: 'bench-a', device: 'edge-a', address: '192.0.2.44',
    });
    const outsideCapture = await capture(world, `${unknownCommand}\nORBIT synthetic unknown output\n`, {
      command: unknownCommand, bed: 'bench-a', device: 'edge-a', address: '192.0.2.44',
    });
    for (const saved of [knownCapture, outsideCapture]) {
      assert.equal(saved.event.session, world.session);
      assert.equal(saved.event.tool.name, 'ssh');
      assert.deepEqual(saved.event.targets, { bed: 'bench-a', device: 'edge-a' });
      assert.ok(Number.isFinite(Date.parse(saved.event.captured_at)));
      assert.ok(Date.parse(saved.event.captured_at) >= before);
      assert.match(saved.event.input.summary, /192\.0\.2\.44/);
      assert.equal(saved.upload.provenance_type, 'client_captured');
      assert.ok(saved.upload.sequence > saved.event.sequence);
      const artifact = await capturedArtifact(world, saved.event);
      assert.ok(Date.parse(artifact.body.captured_at) >= Date.parse(saved.event.captured_at));
    }

    const citation = quote(knownCapture.event, 2, 'ORBIT read-only status: ready');
    const receipt = await integrate(world, [{
      capture: knownCapture.event.output.sha256, kind: 'observation', path: target.path,
      statement: '合成只读排障已记录', action: '执行只读状态检查',
      quote: { line: 2, text: citation.text },
    }]);
    assert.equal(receipt.result.contributions.stored.length, 1);
    const record = receipt.result.contributions.stored[0].record;
    const run = await world.bed.hub.hub.runs.getRun(world.bed.reviewer.principal, receipt.result.run);
    assert.equal(run?.run.build, world.build);
    assert.equal(run?.run.root, world.root);

    const view = await contribution(world, target.path, record);
    const body = view.contribution;
    assert.equal(view.status, 'valid');
    assert.equal(body.kind, 'assertion');
    assert.equal(body.session, world.session);
    assert.ok(Number.isFinite(Date.parse(body.submitted_at)));
    assert.equal(body.source.provenance, 'client_captured');
    assert.equal(body.source.reference, citation.reference);
    assert.equal(body.source.quote, citation.text);
    assert.equal(body.basis_rank, 'judgment');
    assert.ok(body.source.records.includes((await capturedArtifact(world, knownCapture.event)).digest));
    const feeding = body.feeding;
    assert.equal(feeding?.schema, 'fed-observation@1');
    assert.ok(feeding && 'result' in feeding);
    assert.deepEqual(feeding.result, citation);
    assert.deepEqual(feeding.binding, { source: 'run_lock', build: world.build, line: world.bed.site.LINE });
    assert.equal(feeding.by, world.bed.reviewer.user.id);
    assert.equal(feeding.run, receipt.result.run);

    const samePage = await world.client.call('get_nodes', { root: world.root, paths: [target.path], depth: 0 });
    assert.equal(samePage.isError, false, samePage.text);
    assert.ok(samePage.out.nodes?.[0]?.contributions?.some(row => row.record === record));
    assert.match(samePage.text, /Contribution of a model, not confirmed: “合成只读排障已记录”/);
    const outsideArtifact = await capturedArtifact(world, outsideCapture.event);
    assert.equal(outsideArtifact.body.provenance_type, 'client_captured');
  });

  test('T6-2 lets another account retrieve a shared pitfall in a new session with its grade, provenance and verbatim quote', { skip }, async t => {
    const world = await operationWorldOn(bed, t, { session: 'circle-synthetic-pitfall' });
    const target = await commandTarget(world.client, world.root);
    const saved = await capture(world, 'COMET display empty\nCheck the synthetic input before retrying\n', {
      command: target.command, bed: 'bench-b', device: 'edge-b',
    });
    const citation = quote(saved.event, 1, 'COMET display empty');
    const receipt = await integrate(world, [{
      capture: saved.event.output.sha256, kind: 'pitfall', path: target.path,
      statement: '合成空显示先核对输入', phenomenon: '合成显示为空', suggestion: '先核对合成输入',
      quote: { line: 1, text: citation.text },
    }]);
    const record = receipt.result.contributions.stored[0].record;
    const reader = await world.bed.user('合成教训读者', ['case-review']);
    const otherSession = await world.bed.connect(reader, 'circle-synthetic-pitfall-reader');
    assert.deepEqual(await nodeContributions(world, target.path, otherSession), []);
    const denied = await otherSession.call('get_nodes', { reference: `src:${saved.event.output.sha256}` });
    assert.equal(denied.isError, true);

    const artifact = await capturedArtifact(world, saved.event);
    await world.bed.hub.records.authorizations.share(
      world.bed.hub.admin.principal, artifactShareKey(artifact), [reader.user.id], '合成团队只读分享',
    );
    const original = await otherSession.call('get_nodes', { reference: citation.reference });
    assert.equal(original.isError, false, original.text);
    assert.equal(original.out.content?.readable, true);
    assert.equal(original.out.content?.text, citation.text);

    const view = await contribution(world, target.path, record, otherSession);
    const body = view.contribution;
    assert.equal(body.kind, 'assertion');
    assert.equal(body.session, world.session);
    assert.notEqual(body.session, 'circle-synthetic-pitfall-reader');
    assert.equal(body.source.provenance, 'client_captured');
    assert.equal(body.source.quote, citation.text);
    assert.equal(body.basis_rank, 'judgment');
    assert.equal(body.submitted_by, world.bed.reviewer.user.id);
    assert.ok(Number.isFinite(Date.parse(body.submitted_at)));
    const feeding = body.feeding;
    assert.equal(feeding?.schema, 'fed-pitfall@1');
    assert.ok(feeding && 'quote' in feeding);
    assert.deepEqual(feeding.quote, citation);
    assert.deepEqual(feeding.binding, { source: 'run_lock', build: world.build, line: world.bed.site.LINE });
    assert.equal(feeding.at, artifact.body.captured_at);
    const entries = await world.bed.hub.hub.knowledge.feeding?.entries(reader.principal, world.productId);
    const stored = entries?.find(row => row.body.schema === 'fed-pitfall@1' && row.body.object === feeding.object);
    assert.equal(stored?.validity, 'valid');
    assert.equal(stored?.claim.qualifier.epistemic, 'model_judgment');
    assert.equal(stored?.claim.qualifier.provenance, 'client_captured');
  });

  test('T6-3 keeps both operation endpoints of a contradiction and qualifies retraction without deleting records', { skip }, async t => {
    const world = await operationWorldOn(bed, t, { session: 'circle-synthetic-contradiction' });
    const target = await commandTarget(world.client, world.root);
    const saved = await capture(world, 'ORBIT synthetic status ready\nORBIT synthetic display empty\n', {
      command: target.command, bed: 'bench-c', device: 'edge-c',
    });
    const baseline = await world.client.call('get_nodes', { root: world.root, paths: [target.path], depth: 0 });
    const observationQuote = quote(saved.event, 1, 'ORBIT synthetic status ready');
    const first = await integrate(world, [{
      capture: saved.event.output.sha256, kind: 'observation', path: target.path,
      statement: '合成状态已读取', action: '执行合成状态读取', quote: { line: 1, text: observationQuote.text },
    }]);
    const observationRecord = first.result.contributions.stored[0].record;
    const observation = await contribution(world, target.path, observationRecord);
    assert.equal(observation.contribution.feeding?.schema, 'fed-observation@1');
    assert.ok(observation.contribution.feeding && 'object' in observation.contribution.feeding);
    const object = observation.contribution.feeding.object;

    const run = await startOperationRun(world, [saved.event]);
    const citation = quote(saved.event, 2, 'ORBIT synthetic display empty');
    const feeding = {
      schema: 'fed-pitfall@1', product: world.productId, root: world.root, path: target.path,
      source: { system: 'upload', bytes: saved.event.output.sha256 },
      phenomenon: '合成显示为空', suggestion: '先核对合成输入',
      quote: citation, relations: [{ kind: 'contradicts', object, quote: citation }],
    };
    const submitted = await world.client.call('submit_result', {
      run: run.run, model: 'integration-synthetic@1',
      items: [{
        item: 'assertion', handling: 'handled', slots: { contribution: [{
          code: 'assertion', text: '合成操作教训与观察矛盾',
          data: { root: world.root, path: target.path, source: { reference: citation.reference, quote: citation.text }, feeding },
        }] },
      }],
    });
    assert.equal(submitted.isError, false, submitted.text);
    assert.equal(submitted.out.acceptance, 'accepted', JSON.stringify(submitted.out.errors));
    assert.equal(submitted.out.result?.contributions?.stored.length, 1);
    const record = submitted.out.result.contributions.stored[0].record;
    const view = await contribution(world, target.path, record);
    const beforeBody = structuredClone(view.contribution);
    const beforeRecord = await world.bed.hub.records.store.get(record);
    assert.ok(beforeRecord);
    assert.ok(beforeBody.feeding && 'relations' in beforeBody.feeding);
    assert.deepEqual(beforeBody.feeding.relations, [{ kind: 'contradicts', object, quote: citation }]);

    const both = await world.client.call('get_nodes', { root: world.root, paths: [target.path], depth: 0 });
    assert.equal(both.isError, false, both.text);
    assert.deepEqual(both.out.nodes?.[0]?.entries, baseline.out.nodes?.[0]?.entries, 'the original tree is not adjudicated or rewritten');
    for (const endpoint of [observationRecord, record]) assert.ok(both.out.nodes?.[0]?.contributions?.some(row => row.record === endpoint));
    assert.match(both.text, /It contradicts another source\./);

    const feedingRecord = beforeBody.feeding_record;
    assert.ok(feedingRecord);
    const layer = world.bed.hub.hub.knowledge.feeding;
    assert.ok(layer);
    await knowledgeRetract(layer, world.bed.hub.admin.principal, {
      entries: [feedingRecord], runs: [], objects: [], reason: '合成管理员撤回教训',
      at: world.bed.hub.hub.knowledge.__context.now().toISOString(),
    });
    const withdrawn = await contribution(world, target.path, record);
    assert.equal(withdrawn.status, 'grounds_withdrawn');
    assert.match(withdrawn.note ?? '', /were withdrawn/);
    assert.deepEqual(withdrawn.contribution, beforeBody, 'withdrawal does not rewrite the immutable contribution');
    assert.deepEqual(await world.bed.hub.records.store.get(record), beforeRecord, 'the stored record and digest are unchanged');
    assert.equal((await contribution(world, target.path, observationRecord)).status, 'valid');
    const qualified = await world.client.call('get_nodes', { reference: `rec:${record}` });
    assert.equal(qualified.isError, false, qualified.text);
    assert.match(qualified.out.content?.note ?? '', /no longer hold/);
    const after = await world.client.call('get_nodes', { root: world.root, paths: [target.path], depth: 0 });
    assert.deepEqual(after.out.nodes?.[0]?.entries, baseline.out.nodes?.[0]?.entries);
  });
});

test('scenario 37: Circle captures and integrates operation records through the real Hub without model supplied versions', { skip }, async t => {
  const world = await operationWorldOn(bed, t, { session: 'circle-synthetic-three-kinds' });
  const { local, client, session } = world;
  const outputs = [
    'ORBIT synthetic status: ready\n',
    'step one: check ORBIT\nstep two: record ready\n',
    'COMET synthetic display empty\n',
  ];
  for (const output of outputs) {
    const result = await hook(local, output, { bed: 'bed-synthetic', device: 'device-synthetic' }, session);
    assert.equal(result.code, 0, result.err);
    assert.equal(result.out, '');
    assert.equal(result.err, '');
  }
  const [observation, procedure, pitfall] = outputs.map(sha256Hex);
  for (const digest of [observation, procedure, pitfall]) {
    const artifacts = await bed.hub.records.artifacts.records(digest);
    assert.ok(artifacts.some(row => row.body.provenance_type === 'client_captured' && 'upload' in row.body.origin), digest);
  }
  const { path } = await commandTarget(client, world.root);
  const earlier = await nodeContributions(world, path);
  const document = {
    schema: 'operation-integration@1',
    session,
    items: [
      { capture: observation, kind: 'observation', path, statement: '核对 ORBIT 合成状态', action: '执行合成状态检查', quote: { line: 1, text: 'ORBIT synthetic status: ready' } },
      { capture: procedure, kind: 'procedure', path, statement: 'ORBIT 合成检查步骤', goal: '记录合成状态', steps: [{ text: '先检查', quote: { line: 1, text: 'step one: check ORBIT' } }, { text: '再记录', quote: { line: 2, text: 'step two: record ready' } }] },
      { capture: pitfall, kind: 'pitfall', path, statement: 'COMET 合成空显示先检查输入', phenomenon: '合成显示为空', suggestion: '先核对合成输入', quote: { line: 1, text: 'COMET synthetic display empty' } },
    ],
  };
  const proposals = join(local.home, 'proposals.json');
  await writeFile(proposals, JSON.stringify(document));
  const result = await skill(local, ['submit', '--session', session, '--proposals', proposals, '--product', world.product, '--build', world.build, '--model', 'integration-synthetic@1']);
  assert.equal(result.code, 0, `${result.out}\n${result.err}`);
  assert.ok(!`${result.out}${result.err}`.includes(bed.reviewer.token));
  const receiptFile = join(sessionDirectory(session, { CIRCLE_HOME: local.home }), 'receipts.jsonl');
  const receipts = (await readFile(receiptFile, 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line));
  assert.equal(receipts.length, 1);
  const receipt = receipts[0].receipt;
  assert.equal(receipt.acceptance, 'accepted');
  assert.equal(receipt.result.contributions.stored.length, 3);
  const run = receipt.result.run as string;
  const locked = await bed.hub.hub.runs.getRun(bed.reviewer.principal, run);
  assert.equal(locked?.run.build, world.build);
  assert.equal(locked?.run.root, world.root);
  const records = new Set((receipt.result.contributions.stored as Array<{ record: string }>).map(row => row.record));
  const onNode = await nodeContributions(world, path);
  assert.equal(onNode.length, earlier.length + 3);
  const contributions = onNode.filter(row => records.has(row.record));
  assert.equal(contributions.length, 3);
  const bodies = contributions.map(row => {
    assert.ok('statement' in row.contribution);
    return row.contribution;
  });
  assert.deepEqual(new Set(bodies.map(row => row.feeding?.schema)), new Set(['fed-observation@1', 'fed-procedure@1', 'fed-pitfall@1']));
  for (const contribution of bodies) {
    assert.equal(contribution.kind, 'assertion');
    assert.equal(contribution.source.provenance, 'client_captured');
    const feeding = contribution.feeding as any;
    assert.equal(feeding.binding.source, 'run_lock');
    assert.equal(feeding.binding.build, world.build);
    assert.ok(!('version' in feeding));
  }
  const stored = await bed.hub.records.store.find<any>({ key: 'runs.submission.run', value: run, kind: 'submission', limit: 10 });
  assert.ok(stored.items.length >= 1);
  const changed = structuredClone(stored.items.at(-1)!.body);
  changed.items[0].slots.contribution[0].data.feeding.result.text += 'X';
  const refused = await client.call('submit_result', changed);
  assert.equal(refused.out.acceptance, 'not_accepted');
  assert.match(JSON.stringify(refused.out.errors), /word for word/);
  assert.equal((await nodeContributions(world, path)).length, onNode.length);
});

test('one capture can support distinct integration runs while an identical retry reuses its run',{ skip }, async t=>{
  const world=await operationWorldOn(bed,t,{session:'circle-synthetic-intents'});
  const {local,client,session}=world;
  const source='ORBIT synthetic status: ready\n';
  assert.equal((await hook(local,source,{},session)).code,0);
  const {path}=await commandTarget(client,world.root);
  const capture=sha256Hex(source),proposal=join(local.home,'intent.json');
  const receiptFile=join(sessionDirectory(session,{CIRCLE_HOME:local.home}),'receipts.jsonl');
  const submit=async(item:unknown)=>{
    await writeFile(proposal,JSON.stringify({schema:'operation-integration@1',session,items:[item]}));
    const result=await skill(local,['submit','--session',session,'--proposals',proposal,'--product',world.product,'--build',world.build,'--model','synthetic-model']);
    assert.equal(result.code,0,result.err);
    const lines=(await readFile(receiptFile,'utf8')).trimEnd().split('\n').map(line=>JSON.parse(line));
    const receipt=lines.at(-1).receipt;assert.equal(receipt.acceptance,'accepted');
    return receipt;
  };
  const observation={capture,kind:'observation',path,statement:'记录合成状态',action:'查看合成状态',quote:{line:1,text:'ORBIT synthetic status: ready'}};
  const first=await submit(observation),retry=await submit(observation);
  assert.equal(retry.result.run,first.result.run);
  assert.equal(retry.result.submission,first.result.submission);
  const pitfall={capture,kind:'pitfall',path,statement:'合成注意事项',phenomenon:'合成状态已显示',suggestion:'核对合成输入',quote:observation.quote};
  const second=await submit(pitfall);
  assert.notEqual(second.result.run,first.result.run);
  assert.equal(first.result.contributions.stored.length,1);
  assert.equal(second.result.contributions.stored.length,1);
});

test('scenario 43: T4-3 preserves three synthetic configuration snapshots and the current indirect lease association', { skip }, async t => {
  const world = await operationWorldOn(bed, t, { session: 'circle-synthetic-snapshots' });
  const target = await commandTarget(world.client, world.root, '/commands/widget/health/interval');
  const readCommand = 'show health synthetic-pool';
  const changeCommand = `${target.command} synthetic-pool 30`;
  const restoreCommand = `${target.command} synthetic-pool 10`;
  for (const command of [readCommand, changeCommand, restoreCommand]) {
    const answer: import('./support/mcp.ts').Answer<import('./support/mcp.ts').Outputs['resolve_reference']> = await world.client.call('resolve_reference', { root: world.root, text: command, expect: 'command' });
    assert.equal(answer.isError, false, answer.text);
    assert.equal(answer.out.resolution, 'resolved', command);
  }

  const common = { bed: 'bench-d', device: 'edge-a', address: '192.0.2.44' };
  const before = await capture(world, 'ORBIT synthetic probe interval: 10\n', { ...common, command: readCommand });
  const changed = await capture(world, 'ORBIT synthetic probe interval: 30\n', { ...common, command: changeCommand });
  const changedRead = await capture(world, 'ORBIT synthetic probe interval: 30\n', { ...common, command: readCommand });
  const restored = await capture(world, 'ORBIT synthetic probe interval: 10\n', { ...common, command: restoreCommand });
  const restoredRead = await capture(world, 'ORBIT synthetic probe interval: 10\n', { ...common, command: readCommand });
  const captures = [before, changed, changedRead, restored, restoredRead];
  assert.deepEqual(captures.map(row => row.event.sequence), [1, 3, 5, 7, 9]);
  assert.deepEqual(captures.map(row => JSON.parse(row.event.input.summary).command), [
    readCommand, changeCommand, readCommand, restoreCommand, readCommand,
  ]);
  assert.notDeepEqual(changedRead.bytes, before.bytes);
  assert.deepEqual(restoredRead.bytes, before.bytes, 'the restored capture has exactly the pre-change content');
  const artifactDigests: string[] = [];
  for (const saved of captures) {
    assert.equal(saved.event.tool.name, 'ssh');
    assert.deepEqual(saved.event.targets, { bed: 'bench-d', device: 'edge-a' });
    assert.equal(saved.upload.provenance_type, 'client_captured');
    const artifact = await capturedArtifact(world, saved.event);
    artifactDigests.push(artifact.digest);
    assert.deepEqual(Buffer.from((await world.bed.hub.records.artifacts.source(
      world.bed.reviewer.principal, saved.event.output.sha256, { record: artifact.digest },
    ))?.bytes ?? []), saved.bytes);
  }
  assert.equal(new Set(artifactDigests).size, captures.length, 'every tool event has its own source artifact record');
  assert.deepEqual([before, changedRead, restoredRead].map(row => row.event.sequence), [1, 5, 9]);

  const run = await startOperationRun(world, captures.map(row => row.event));
  const key = 'bed/bench-d/edge-a';
  const acquired = await world.bed.hub.leases.acquire({
    keys: [key], holder: { user: world.bed.reviewer.user.id, run: run.run }, prefix: 'bed/',
  });
  assert.ok(acquired.ok, acquired.ok ? '' : acquired.message);
  assert.ok(acquired.ok);
  assert.deepEqual((await world.bed.hub.leases.holderSnapshot([key])).map(row => ({
    key: row.key, lease: row.lease, user: row.user, run: row.run, released: row.released,
  })), [{ key, lease: acquired.lease, user: world.bed.reviewer.user.id, run: run.run, released: false }]);

  const records: string[] = [];
  for (const [index, saved] of captures.entries()) {
    const actionText = ['捕获前状态', '修改合成间隔', '捕获改后状态', '恢复捕获值', '再次捕获状态'][index]!;
    const citation = quote(saved.event, 1, `ORBIT synthetic probe interval: ${index === 1 || index === 2 ? '30' : '10'}`);
    const feeding = {
      schema: 'fed-observation@1', product: world.productId, root: world.root, path: target.path,
      source: { system: 'upload', bytes: saved.event.output.sha256, artifact: saved.upload.source.artifact! }, action: actionText, result: citation,
    };
    const submitted: import('./support/mcp.ts').Answer<import('./support/mcp.ts').Outputs['submit_result']> = await world.client.call('submit_result', {
      run: run.run, model: 'integration-synthetic@1',
      items: [{
        item: 'assertion', handling: 'handled', slots: { contribution: [{
          code: 'assertion', text: actionText,
          data: {
            root: world.root, path: target.path,
            source: { reference: citation.reference, quote: citation.text }, feeding,
          },
        }] },
      }],
    });
    assert.equal(submitted.isError, false, submitted.text);
    assert.equal(submitted.out.acceptance, 'accepted', JSON.stringify(submitted.out.errors));
    const record = submitted.out.result?.contributions?.stored[0]?.record;
    assert.ok(record);
    records.push(record);
    const view = await contribution(world, target.path, record);
    const observation = FedObservationSchema.parse(view.contribution.feeding);
    assert.equal(observation.action, actionText);
    assert.deepEqual(observation.result, citation);
  }
  assert.equal(records.length, captures.length);

  const audit = await world.bed.hub.leases.actionLog('bed/bench-d/');
  const action = audit.find(row => row.op === 'acquire' && row.lease === acquired.lease);
  assert.deepEqual(action?.holder, { user: world.bed.reviewer.user.id, run: run.run });
  const linked = await world.bed.hub.records.store.find({ key: 'knowledge.contribution.run', value: run.run, kind: 'claim', limit: 10 });
  for (const record of records) assert.ok(linked.items.some(row => row.digest === record), 'the contribution and lease holder name the same run');
  // The record names the device and bed it touched; the lease stays with the test-bed booking (owner's decision, 2026-10-30).
});

test('scenario 43: T4-3 records a declared device on its booked bed and rejects foreign devices', { skip }, async t => {
  const world = await operationWorldOn(bed, t, { session: 'circle-synthetic-declared-device' });
  const target = await commandTarget(world.client, world.root, '/commands/widget/health/interval');
  const inventory = {
    schema: 'test-bed-manifest@1',
    beds: [{
      name: 'bench-a',
      devices: [
        { name: 'edge-a', type: 'router', ipv4: ['192.0.2.44/26'], ipv6: [], installed: { build: world.build } },
        { name: 'peer-a', type: 'client', ipv4: ['192.0.2.45/26'], ipv6: [] },
      ],
      services: [], reserved: [],
    }],
  };
  await world.bed.hub.hub.docs.put(world.bed.hub.admin.principal, 'operation-device-bed', new TextEncoder().encode(JSON.stringify(inventory)), { fileName: 'operation-device-bed.json' });
  const catalog = await addSyntheticExecutor(world.bed.hub.records, world.bed.hub.hub.dispatch!.registry, world.bed.hub.admin.principal, {
    ...definition('http://127.0.0.1:1/mcp'), target: 'bench-a',
    manifest_sha256: (await world.bed.hub.hub.docs.show('operation-device-bed'))!.sha256,
    resources: inventory.beds[0]!.devices.map(device => `bed/bench-a/${device.name}`),
  }, 'synthetic-operation-booking-key');
  await world.bed.hub.records.authorizations.assignResource(world.bed.hub.admin.principal, catalog.id, world.bed.reviewer.user.id);
  const booked = await world.client.call('start_run', {
    pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:operation-device-bed' } },
    parameters: { action: 'acquire', bed: 'bench-a', need: { devices: [{ type: 'router', count: 1 }], build: world.build } },
  });
  assert.equal(booked.isError, false, booked.text);
  const booking = booked.out.run?.run;
  assert.ok(booking);

  const saved = await capture(world, 'ORBIT synthetic probe interval: 20\n', { command: 'show health synthetic-pool', bed: 'bench-a', device: 'edge-a', address: '192.0.2.44' });
  const subject = await world.client.upload(new TextEncoder().encode(JSON.stringify({ items: [{ id: 'assertion', title: '合成设备操作' }] })), 'operation-device-bed.json');
  const started = await world.client.call('start_run', {
    pack: 'knowledge-contribution', product: world.product, build: world.build, predecessor: booking,
    inputs: { subject: { reference: subject }, originals: [{ reference: `src:${saved.event.output.sha256}` }] },
  });
  assert.equal(started.isError, false, JSON.stringify(started.out.errors));
  const run = started.out.run?.run;
  assert.ok(run);
  const submit = async (device: string, action: string, extra: Record<string, unknown> = {}): Promise<import('./support/mcp.ts').Answer<import('./support/mcp.ts').Outputs['submit_result']>> => {
    const citation = quote(saved.event, 1, saved.bytes.toString('utf8').split('\n')[0]!);
    return world.client.call('submit_result', {
      run, model: 'integration-synthetic@1',
      items: [{
        item: 'assertion', handling: 'handled', slots: { contribution: [{
          code: 'assertion', text: action,
          data: {
            root: world.root, path: target.path,
            source: { reference: citation.reference, quote: citation.text },
            feeding: {
              schema: 'fed-observation@1', product: world.productId, root: world.root, path: target.path,
              source: { system: 'upload', bytes: saved.event.output.sha256, artifact: saved.upload.source.artifact! }, action, result: citation, device, ...extra,
            },
          },
        }] },
      }],
    });
  };

  const answer = await submit('edge-a', '预订台架上的采集');
  assert.equal(answer.out.acceptance, 'accepted', JSON.stringify(answer.out.errors));
  const receipt = answer.out.result?.contributions?.stored[0];
  assert.ok(receipt);
  assert.deepEqual(Object.keys(receipt).sort(), ['item', 'record']);
  const view = await contribution(world, target.path, receipt.record);
  const feeding = FedObservationSchema.parse(view.contribution.feeding);
  assert.equal(feeding.device, 'edge-a');
  assert.equal(feeding.bed, 'bench-a', 'the only bed of the frozen manifest that has the device');
  assert.match(view.note ?? '', /Test environment: edge-a, bench-a/);

  const foreign = await submit('edge-other', '清单外设备');
  assert.equal(foreign.out.acceptance, 'not_accepted');
  assert.equal(foreign.out.result?.contributions?.stored.length ?? 0, 0);
  const message = JSON.stringify(foreign.out.errors);
  assert.match(message, /is not in the list of test environments/);
  assert.match(message, /edge-a/);
  assert.match(message, /peer-a/);
  const supplied = await submit('edge-a', '客户端自报租约', { lease: 'lse_client_supplied' });
  assert.equal(supplied.out.acceptance, 'not_accepted');
  assert.equal(supplied.out.result?.contributions?.stored.length ?? 0, 0);
  assert.match(JSON.stringify(supplied.out.errors), /lease/);
});

// T4-4: a synthetic problem ticket, source-read, a test-bed search, then an observation.
// The phenomenon quote is verbatim from the ticket. The echo quote is verbatim from the uploaded capture.
// The recorded version comes from what the booked device showed when the booking was granted (decision 112): the
// manifest declares another build, which is ignored. A model-supplied version is refused.
// ORBIT/COMET names and 192.0.2.0/24 only.
const PHENOMENON = 'ORBIT 合成监听没有应答';
const ECHO = 'ORBIT 合成回显：没有应答';
// The exit of an unmatched build: who takes each step and by which existing means; test-bed has no upgrade action (D05 R[8]).
const EXIT = '要在这个构建上跑：去掉 need.build 整台预订一个设备够用的环境，再用 bed-install 给它装上这个构建（您的运行就能做）；只用环境现有的构建也可以，去掉 need.build 再搜索或预订。没有观察记录的设备，预订时 Hub 会在设备上看一次';

interface Claim { statement: { text: string } }
interface ResultBody { partitions?: Record<string, Array<{ requirements?: Array<{ claims?: Claim[] }> }>>; cross_item?: Claim[] }

function recordWith(value: unknown, key: string): Record<string, unknown> | null {
  if (Array.isArray(value)) {
    for (const child of value) {
      const found = recordWith(child, key);
      if (found) return found;
    }
    return null;
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record[key] === 'string') return record;
    for (const child of Object.values(record)) {
      const found = recordWith(child, key);
      if (found) return found;
    }
  }
  return null;
}

function stringSelector(value: unknown, want: string, prefix = 'p'): string | null {
  if (typeof value === 'string') return value === want ? prefix : null;
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = stringSelector(value[index], want, `${prefix}/${index}`);
      if (found) return found;
    }
    return null;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      const found = stringSelector(child, want, `${prefix}/${key}`);
      if (found) return found;
    }
  }
  return null;
}

async function claimsOf(bed: Bed, run: string): Promise<Claim[]> {
  const page = await bed.hub.records.store.find({ key: INDEX.resultRun, value: run, kind: 'validation_result', limit: 5, newestFirst: true });
  assert.ok(page.items.length > 0, run);
  const body = page.items[0]!.body as ResultBody;
  const claims: Claim[] = [];
  for (const partition of Object.values(body.partitions ?? {})) {
    for (const bucket of partition) for (const requirement of bucket.requirements ?? []) claims.push(...(requirement.claims ?? []));
  }
  claims.push(...(body.cross_item ?? []));
  return claims;
}

test('T4-4 synthetic reproduction: ticket, bed search, observation quotes, lease', { timeout: 600_000 }, async (t) => {
  const client = await bed.connect(bed.reviewer, 'sess-t4-4');

  const read = await client.call('start_run', { pack: 'source-read', inputs: { defect: { external: 'plm:bug:88001' } } });
  assert.equal(read.isError, false, read.text.slice(0, 800));
  const readRun = read.out.run?.run;
  assert.ok(readRun);
  const readRecord = (await bed.hub.records.store.find({ key: INDEX.runId, value: readRun, kind: 'run' })).items[0]!;
  const sources = (readRecord.body as { sources?: Array<{ reference: string }> }).sources ?? [];
  let ticketSha = '';
  let ticket: Record<string, unknown> | null = null;
  let selector = '';
  for (const source of sources) {
    let sha = '';
    try { const ref = parseReference(source.reference); if (ref.scheme === 'src') sha = ref.sha256; } catch { continue; }
    if (!sha) continue;
    const bytes = await bed.hub.records.artifacts.trustedBytes(sha);
    if (!bytes) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(new TextDecoder().decode(bytes)); } catch { continue; }
    const found = stringSelector(parsed, PHENOMENON);
    if (!found) continue;
    ticketSha = sha;
    selector = found;
    ticket = parsed as Record<string, unknown>;
  }
  assert.ok(ticket && ticketSha && selector, 'the frozen ticket contains the phenomenon verbatim');
  const bug = recordWith(ticket, 'phenomenon');
  assert.ok(bug, 'the frozen ticket has a phenomenon field');
  assert.equal(bug.phenomenon, PHENOMENON);
  assert.equal(bug.version_line, 'SYN_ORBIT_10_8');
  assert.equal(bug.build, 'SYN_ORBIT_10_8_1');
  const ticketBuild = String(bug.build);
  const otherBuild = `${ticketBuild}_other`;

  const inventory = {
    schema: 'test-bed-manifest@1',
    beds: [
      {
        name: 'orbit-bed',
        devices: [
          // A declaration the device contradicts: the device shows the ticket's build, and the declaration is ignored.
          { name: 'orbit0', type: 'load-balancer', ipv4: ['192.0.2.10/26'], ipv6: [], installed: { build: otherBuild } },
          { name: 'comet0', type: 'client', ipv4: ['192.0.2.20/26'], ipv6: [] },
        ],
        services: [],
        reserved: [],
      },
      {
        name: 'comet-bed',
        devices: [{ name: 'comet0', type: 'load-balancer', ipv4: ['192.0.2.30/26'], ipv6: [] }],
        services: [],
        reserved: [],
      },
    ],
  };
  await bed.hub.hub.docs.put(bed.hub.admin.principal, 'orbit-bed', new TextEncoder().encode(JSON.stringify(inventory)), { fileName: 'orbit-bed.json' });
  const inputs = { inventory: { external: 'doc:doc:orbit-bed' } };
  const need = { devices: [{ type: 'load-balancer', count: 1 }], build: ticketBuild };

  // An executor bound to this inventory has a version seat at orbit-bed/orbit0; its synthetic gateway echoes the ticket's
  // build. comet-bed/comet0 has no seat, so nobody can look at it.
  const gateway = await startEndpoint([...definition('x').allowed_tools, 'inspect_seat'], (name, args) => {
    if (name === 'open_slot' || name === 'touch_slot') return { ok: true, ticket: 'synthetic-ticket', token: 'synthetic-token', ttl: 30000 };
    if (name === 'inspect_seat') return { output: args.command === 'inspect version' ? `version: ${ticketBuild}` : 'address: 192.0.2.10/26' };
    return { ok: true };
  });
  t.after(() => gateway.close());
  const sha = (await bed.hub.hub.docs.show('orbit-bed'))!.sha256;
  const raw = definition(gateway.endpoint);
  const seat = { ...probes.seats[0]!, seat: 'orbit0', manifest: { ...probes.seats[0]!.manifest, device: '/beds/0/devices/0' } };
  const executor = ExecutorDefinition.parse({ ...raw, target: 'orbit-bed', resources: inventory.beds[0]!.devices.map(device => `bed/orbit-bed/${device.name}`), probes: { ...probes, seats: [seat] }, allowed_tools: [...raw.allowed_tools, 'inspect_seat'], manifest_sha256: sha });
  const registered = await addSyntheticExecutor(bed.hub.records, bed.hub.hub.dispatch!.registry, bed.hub.admin.principal, executor, 'synthetic-orbit-key');
  await bed.hub.records.authorizations.assignResource(bed.hub.admin.principal, registered.id, bed.reviewer.user.id);

  // Before anyone looked: no observation, unknown, never the declared build.
  const unseen = await client.call('start_run', { pack: 'test-bed', inputs, parameters: { action: 'search', need } });
  assert.equal(unseen.isError, false, unseen.text.slice(0, 800));
  const unseenClaims = (await claimsOf(bed, unseen.out.run!.run!)).map((claim) => claim.statement.text);
  assert.ok(unseenClaims.some((text) => text.includes('orbit-bed') && text.includes('设备上装的构建没有观察记录（未知；预订时 Hub 会在设备上看一次）')), JSON.stringify(unseenClaims).slice(0, 800));
  assert.ok(!unseenClaims.some((text) => text.includes(otherBuild)), 'the declared build is not used');

  // The booking looks at the booked device and says what it showed and when.
  const booked = await client.call('start_run', { pack: 'test-bed', inputs, parameters: { action: 'acquire', bed: 'orbit-bed', need } });
  assert.equal(booked.isError, false, booked.text.slice(0, 800));
  const booking = booked.out.run?.run;
  assert.ok(booking);
  assert.match(booked.text, new RegExp(`“orbit-bed/orbit0”: build ${ticketBuild}, read \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} \\(UTC`));
  assert.ok(gateway.calls.some((call) => call.params.name === 'inspect_seat' && (call.params.arguments as Record<string, unknown>).command === 'inspect version'));
  assert.ok(!gateway.calls.some((call) => call.params.name === 'send_blob'), 'nothing is dispatched');

  const matched = await client.call('start_run', { pack: 'test-bed', inputs, parameters: { action: 'search', need } });
  assert.equal(matched.isError, false, matched.text.slice(0, 800));
  const matchedClaims = (await claimsOf(bed, matched.out.run!.run!)).map((claim) => claim.statement.text);
  assert.ok(matchedClaims.some((text) => text.includes('orbit-bed') && text.includes(`构建一致（${ticketBuild}，观察于 `)), JSON.stringify(matchedClaims).slice(0, 500));
  assert.ok(!matchedClaims.some((text) => text.includes('没有任何测试环境最近一次观察到')));

  const missed = await client.call('start_run', { pack: 'test-bed', inputs, parameters: { action: 'search', need: { ...need, build: otherBuild } } });
  assert.equal(missed.isError, false, missed.text.slice(0, 800));
  const missedClaims = (await claimsOf(bed, missed.out.run!.run!)).map((claim) => claim.statement.text);
  assert.ok(missedClaims.some((text) => text.includes('orbit-bed') && text.includes(`构建不一致（装的是 ${ticketBuild}，要的是 ${otherBuild}，观察于 `)), JSON.stringify(missedClaims).slice(0, 800));
  assert.ok(missedClaims.some((text) => text.includes('comet-bed') && text.includes('没有观察记录（未知')));
  const unknown = missedClaims.find((text) => text.includes('没有任何测试环境最近一次观察到装的是'));
  assert.ok(unknown, JSON.stringify(missedClaims).slice(0, 800));
  assert.ok(unknown.includes(`最近一次观察到装的是 ${otherBuild}（构建名或它的基础构建逐字相等才算；观察只对它被观察的时刻成立）`), unknown);
  assert.match(unknown, new RegExp(`最近一次观察到的是别的构建：orbit-bed/orbit0 装的是 ${ticketBuild}（观察于 `));
  assert.match(unknown, /没有观察记录：comet-bed\/comet0/);
  assert.ok(unknown.includes(`。下一步：${EXIT}`), unknown);
  assert.doesNotMatch(unknown, /升级到|先升级|把某台升级/);
  const bookingBody = (await bed.hub.records.store.find({ key: INDEX.runId, value: booking, kind: 'run' })).items[0]!.body as { leases?: Array<{ lease: string; keys: string[] }> };
  const lease = bookingBody.leases?.find((row) => row.keys.some((key) => key === 'bed/orbit-bed/orbit0'));
  assert.ok(lease);

  const produced = bed.syncs.two?.builds.find((build) => build.name === bed.site.RELEASED && build.outcome === 'produced' && build.root !== null);
  assert.ok(produced?.root);
  const tree = await client.call('get_nodes', { root: produced.root, paths: ['/commands'], depth: 6 });
  assert.equal(tree.isError, false, tree.text.slice(0, 500));
  const command = tree.out.nodes?.find((node) => node.entries.some((entry) => Array.isArray((entry.data as { words?: unknown } | undefined)?.words)));
  assert.ok(command);
  const path = command.path;
  const manifest = await client.upload(Buffer.from(JSON.stringify({ items: [{ id: 'reproduce', title: 'ORBIT 合成复现' }] })), 'orbit-reproduce.json');
  const echo = `${ECHO}\n`;
  const captured = await client.call('upload_file', { file_path: Buffer.from(echo).toString('base64'), name: 'orbit-echo.txt', media_type: 'text/plain', provenance_type: 'client_captured' });
  assert.equal(captured.isError, false, captured.text.slice(0, 500));
  const captureSha = String(captured.out.sha256);
  const started = await client.call('start_run', {
    pack: 'knowledge-contribution',
    product: bed.product.names[0],
    build: bed.site.RELEASED,
    predecessor: booking,
    inputs: { subject: { reference: manifest }, originals: [{ reference: `src:${ticketSha}` }, { reference: `src:${captureSha}` }] },
  });
  assert.equal(started.isError, false, JSON.stringify(started.out.errors));
  const run = started.out.run?.run;
  assert.ok(run);
  const locked = await bed.hub.hub.runs.getRun(bed.reviewer.principal, run);
  assert.equal(locked?.run.build, bed.site.RELEASED);
  const root = locked?.run.root;
  const product = locked?.run.product;
  assert.ok(root && product);
  const observation = (result: string) => ({
    schema: 'fed-observation@1', product, root, path,
    source: { system: 'upload', bytes: captureSha },
    action: '执行 ORBIT 合成监听',
    result: { reference: `src:${captureSha}/text@1/l/1`, text: result },
  });
  const submit = (quote: string, feeding: Record<string, unknown>, statement: string) => ({
    run, model: 'integration-synthetic@1',
    items: [{ item: 'reproduce', handling: 'handled' as const, slots: { contribution: [{ code: 'assertion', text: statement, data: { root, path, source: { reference: `src:${ticketSha}/json@1/${selector}`, quote }, feeding } }] } }],
  });

  const accepted = await client.call('submit_result', submit(PHENOMENON, observation(ECHO), 'ORBIT 合成监听没有应答'));
  assert.equal(accepted.out.acceptance, 'accepted', JSON.stringify(accepted.out.errors).slice(0, 800));
  const page = await client.call('get_nodes', { root, paths: [path], depth: 0 });
  assert.equal(page.isError, false, page.text.slice(0, 500));
  const stored = (page.out.nodes?.[0]?.contributions ?? []).map((row) => KnowledgeContributionView.parse(row)).find((row) => 'statement' in row.contribution && row.contribution.statement === 'ORBIT 合成监听没有应答');
  assert.ok(stored && 'statement' in stored.contribution);
  const feeding = stored.contribution.feeding as { binding?: { source?: string; build?: string; bed_installed?: { build?: string }; run_lock?: { build?: string } } } | undefined;
  assert.ok(feeding?.binding);
  // Decision 120: the build the devices showed at booking (test-bed's device reads) differs from the run's lock, so both stay.
  assert.equal(feeding.binding.source, 'conflict');
  assert.equal(feeding.binding.bed_installed?.build, ticketBuild);
  assert.equal(feeding.binding.run_lock?.build, bed.site.RELEASED);
  const linked = await bed.hub.records.store.find({ key: 'knowledge.contribution.lease', value: lease.lease, kind: 'claim', limit: 5 });
  assert.ok(linked.items.some((row) => row.digest === stored.record));

  const rewritten = await client.call('submit_result', submit(`${PHENOMENON.slice(0, -1)}达`, observation(ECHO), '现象被改写一个字'));
  assert.equal(rewritten.out.acceptance, 'not_accepted');
  assert.match(JSON.stringify(rewritten.out.errors), /word-for-word part of the text/);
  const alien = await client.call('submit_result', submit(PHENOMENON, observation('COMET 并不在捕获里'), '回显不在原件里'));
  assert.equal(alien.out.acceptance, 'not_accepted');
  assert.match(JSON.stringify(alien.out.errors), /not in the uploaded original word for word/);
  const reported = await client.call('submit_result', submit(PHENOMENON, { ...observation(ECHO), build: 'model-said-1' }, '模型自报版本'));
  assert.equal(reported.out.acceptance, 'not_accepted');
  assert.match(JSON.stringify(reported.out.errors), /version/);
});
