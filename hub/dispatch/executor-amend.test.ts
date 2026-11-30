// ExecutorRegistry.amend (the change of one part of a stored definition: `executor documents` and `executor warrant` of hub/server)
// and the registered documents and verification function that views() gives the console, on a temporary PostgreSQL.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ExecutorRegistry } from './executors.ts';
import { setup } from './testing/context.ts';

const SLOTS = [{ slot: 'rules', executor_document: true as const }];

test('amend gives the change the source in force, checks and writes the result as update does, and writes nothing for a change that is none', async (t) => {
  const c = await setup(); t.after(() => c.close());
  const registry = new ExecutorRegistry(c.kit, async () => SLOTS);
  const first = (await registry.readSource(c.executor.id))!;
  const seen: unknown[] = [];
  const changed = await registry.amend(c.admin, c.executor.id, (source) => { seen.push(structuredClone(source)); return { ...source, input_documents: { rules: 'rules-a' } }; }, '合成：只改输入槽文档');
  assert.deepEqual(seen, [first.source], 'the change is given the source in force');
  assert.deepEqual(changed.before, first.source);
  assert.equal(changed.after!.digest, (await registry.readSource(c.executor.id))!.digest);
  assert.deepEqual({ ...changed.after!.source, input_documents: undefined }, { ...first.source, input_documents: undefined });
  // The note is the one the decision carries.
  const decision = await c.kit.authorizations.resourceConfig('executor.' + c.executor.id);
  assert.equal(decision?.body.note, '合成：只改输入槽文档');
  // A change that is none writes nothing.
  const digest = (await registry.readSource(c.executor.id))!.digest;
  const none = await registry.amend(c.admin, c.executor.id, () => null);
  assert.equal(none.after, null);
  assert.equal((await registry.readSource(c.executor.id))!.digest, digest);
  assert.equal((await c.kit.authorizations.resourceConfig('executor.' + c.executor.id))!.digest, decision!.digest, 'no decision was added');
  // What the change gives back is checked: a slot the workflow does not declare, and a text that looks like a credential.
  await assert.rejects(registry.amend(c.admin, c.executor.id, (source) => ({ ...source, input_documents: { other: 'rules-a' } })), /input_documents 中的 other/);
  await assert.rejects(registry.amend(c.admin, c.executor.id, (source) => ({ ...source, limitations: ['password=Synthetic#Pass42'] })), /凭据/);
  assert.equal((await registry.readSource(c.executor.id))!.digest, digest);
  // The change cannot reach the copy that is in force: it gets its own.
  await registry.amend(c.admin, c.executor.id, (source) => { source.target = 'changed-in-place'; return null; });
  assert.equal((await registry.readSource(c.executor.id))!.source.target, first.source.target);
});

test('amend is for an enabled administrator and for an executor that is registered', async (t) => {
  const c = await setup(); t.after(() => c.close());
  await assert.rejects(c.registry.amend(c.owner, c.executor.id, (source) => source), /只有启用中的管理员/);
  await assert.rejects(c.registry.amend(c.admin, 'exe_' + '0'.repeat(26), (source) => source), /执行器对当前账户不可用/);
  await assert.rejects(c.registry.amend(c.admin, 'not-an-executor', (source) => source), /执行器对当前账户不可用/);
});

test('amend never takes back a change made after the definition was read', async (t) => {
  const c = await setup(); t.after(() => c.close());
  let raced = false;
  const registry = new ExecutorRegistry(c.kit, async () => {
    if (!raced) {
      raced = true;
      await c.registry.update(c.admin, c.executor.id, { ...c.executor.source, proof: { ...c.executor.source.proof, warrant_id: 'synthetic.verify@2' } });
    }
    return SLOTS;
  });
  await assert.rejects(registry.amend(c.admin, c.executor.id, (source) => ({ ...source, input_documents: { rules: 'rules-a' } })), /执行器定义在更新期间已变/);
  const now = (await registry.readSource(c.executor.id))!.source;
  assert.equal(now.proof.warrant_id, 'synthetic.verify@2');
  assert.equal(now.input_documents, undefined);
});

test('views gives the documents and the verification function each executor is registered with, as registered', async (t) => {
  const c = await setup(); t.after(() => c.close());
  const registry = new ExecutorRegistry(c.kit, async () => SLOTS);
  assert.deepEqual((await registry.views(c.admin)).map(({ id, documents, warrant }) => ({ id, documents, warrant })), [{ id: c.executor.id, documents: {}, warrant: 'synthetic.verify@1' }]);
  await registry.amend(c.admin, c.executor.id, (source) => ({ ...source, input_documents: { rules: 'rules-a' } }));
  const [view] = await registry.views(c.admin);
  assert.deepEqual(view.documents, { rules: 'rules-a' });
  // A registration that holds its test environment in an ordinary variable still lists them: no variable stands in these two fields.
  await c.kit.variables.setVariable(c.admin, 'DEMO_BED', 'resolved-synthetic-bed', '合成');
  await registry.update(c.admin, c.executor.id, { ...(await registry.readSource(c.executor.id))!.source, target: '${var:DEMO_BED}' });
  const [viaVariable] = await registry.views(c.admin);
  assert.equal(viaVariable.target, 'resolved-synthetic-bed');
  assert.deepEqual([viaVariable.documents, viaVariable.warrant], [{ rules: 'rules-a' }, 'synthetic.verify@1']);
  await assert.rejects(registry.views(c.owner), /只有启用中的管理员/);
});
