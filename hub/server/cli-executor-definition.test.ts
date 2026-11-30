// `circle-hub executor show`, `documents` and `warrant` (the open item of 2026-11-30: an administrator could not repair an executor
// registration without the whole definition file): the stored definition read out with references only, and one field of it
// changed with nothing else changed, on a temporary PostgreSQL, a synthetic executor and a scripted secret.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ExecutorRegistry } from '../dispatch/api.ts';
import { setup } from '../dispatch/testing/context.ts';
import { executorCommand, type JobCommandSession } from './cli-job.ts';
import { CliError, UsageError } from './errors.ts';

type Fixture = Awaited<ReturnType<typeof setup>>;
/** What the workflow of the fixture declares: two slots the executor registers a document for, and one it does not. */
const SLOTS = [{ slot: 'rules', executor_document: true as const }, { slot: 'profile', executor_document: true as const }, { slot: 'inventory' }];
const UNKNOWN = 'exe_' + '0'.repeat(26);

function session(c: Fixture, registry: ExecutorRegistry = c.registry) {
  const lines: string[] = [], notes: string[] = [], vaultKey: boolean[] = [];
  const s: JobCommandSession = {
    ctx: { io: { cwd: c.kit.dataDir } },
    options: { readSecret: async () => { throw new Error('stdin must not be read'); } },
    out: (line) => lines.push(line), err: (line) => notes.push(line),
    admin: async () => c.admin, records: async () => c.kit,
    hub: async (requireVaultKey) => { vaultKey.push(requireVaultKey === true); return { dispatch: c.service, executorRegistry: registry, records: c.kit }; },
  };
  return { s, lines, notes, vaultKey };
}
const registered = async (c: Fixture, registry: ExecutorRegistry = c.registry) => (await registry.readSource(c.executor.id))!;

test('executor show prints the definition as it is stored: a credential is the reference to a named secret, never its value', async (t) => {
  const c = await setup(); t.after(() => c.close());
  const { s, lines, vaultKey } = session(c);
  // The secret the registration refers to has a value in the vault; the definition holds the name only.
  const [material] = await c.kit.variables.recentSecrets();
  assert.equal(material.value, 'synthetic-secret');
  assert.equal(await executorCommand(s, ['show', c.executor.id, '--json']), 0);
  const printed = lines.join('\n');
  const stored = JSON.parse(new TextDecoder().decode((await c.kit.objects.get(c.executor.digest))!));
  assert.deepEqual(JSON.parse(printed), stored, 'what is printed is the stored definition, not the one it resolves to');
  assert.match(stored.credential, /^\$\{secret:DEMO_[0-9A-F]{20}\}$/);
  assert.ok(!printed.includes(material.value), 'the value of the secret is not in the output');
  assert.deepEqual(vaultKey, [false], 'reading a definition needs no vault key');
  // Without --json: what a repair looks at, and the way to read the rest.
  lines.length = 0;
  assert.equal(await executorCommand(s, ['show', c.executor.id]), 0);
  const text = lines.join('\n');
  assert.ok(text.includes(`执行器编号 ${c.executor.id}；定义摘要 ${c.executor.digest}；启用 1`), text);
  assert.ok(text.includes('测试环境 synthetic-bed；工作流 synthetic-workflow'), text);
  assert.ok(text.includes('指定的核验函数 synthetic.verify@1'), text);
  assert.ok(text.includes('输入槽文档 没有登记'), text);
  assert.ok(text.includes(`凭据引用 ${stored.credential}`), text);
  assert.ok(text.includes(`circle-hub executor show ${c.executor.id} --json`), text);
  assert.ok(!text.includes(material.value) && !text.includes(c.endpoint.endpoint), 'neither the secret nor the address is in the summary');
});

test('executor show prints an ordinary variable as the reference it is, not the value it resolves to', async (t) => {
  const c = await setup(); t.after(() => c.close());
  const { s, lines } = session(c);
  await c.kit.variables.setVariable(c.admin, 'DEMO_BED', 'resolved-synthetic-bed', '合成：由变量写测试环境名');
  await c.registry.update(c.admin, c.executor.id, { ...c.executor.source, target: '${var:DEMO_BED}' });
  assert.equal((await c.registry.get(c.executor.id))!.definition.target, 'resolved-synthetic-bed', 'the definition resolves to the value');
  assert.equal(await executorCommand(s, ['show', c.executor.id, '--json']), 0);
  assert.equal(JSON.parse(lines.join('\n')).target, '${var:DEMO_BED}');
  assert.ok(!lines.join('\n').includes('resolved-synthetic-bed'));
  lines.length = 0;
  assert.equal(await executorCommand(s, ['show', c.executor.id]), 0);
  assert.ok(lines.join('\n').includes('测试环境 ${var:DEMO_BED}；工作流 synthetic-workflow'), lines.join('\n'));
  assert.ok(!lines.join('\n').includes('resolved-synthetic-bed'));
});

test('executor show answers 未找到 for an executor that is not registered, and refuses misplaced words', async (t) => {
  const c = await setup(); t.after(() => c.close());
  const { s } = session(c);
  for (const id of [UNKNOWN, 'synthetic-runner']) {
    await assert.rejects(executorCommand(s, ['show', id]), (error: unknown) => error instanceof CliError && error.message === `未找到：没有执行器 ${id}。` && error.hint === '先用 circle-hub executor list 核对执行器编号。');
  }
  for (const argv of [['show'], ['show', c.executor.id, c.executor.id], ['show', c.executor.id, '--remove=rules'], ['list', '--json'], ['documents', c.executor.id, 'rules=rules-a', '--json'], ['warrant', c.executor.id, 'a.b@1.0.0', '--json']]) {
    await assert.rejects(executorCommand(s, argv), UsageError, argv.join(' '));
  }
});

test('executor documents changes only the input documents of the stored definition, a slot at a time', async (t) => {
  const c = await setup(); t.after(() => c.close());
  const registry = new ExecutorRegistry(c.kit, async () => SLOTS);
  const { s, lines, vaultKey } = session(c, registry);
  const first = await registered(c, registry);
  assert.equal(first.source.input_documents, undefined);
  // Two slots registered at once.
  assert.equal(await executorCommand(s, ['documents', c.executor.id, 'rules=rules-a', 'profile=profile-a']), 0);
  const second = await registered(c, registry);
  assert.deepEqual(second.source.input_documents, { rules: 'rules-a', profile: 'profile-a' });
  const { input_documents: _documents, ...others } = second.source;
  assert.deepEqual(others, first.source, 'nothing else in the definition changed');
  assert.notEqual(second.digest, first.digest);
  assert.deepEqual(vaultKey, [true], 'a change is checked against the secrets as an update is, which needs the vault key');
  const text = lines.join('\n');
  assert.ok(text.includes('输入槽 profile：登记 profile-a') && text.includes('输入槽 rules：登记 rules-a'), text);
  assert.ok(text.includes(`执行器编号 ${c.executor.id}；定义摘要 ${second.digest}；`), text);
  assert.ok(lines.at(-1) === '输入槽文档 profile=profile-a、rules=rules-a', text);
  // One slot named: the other stays.
  lines.length = 0;
  assert.equal(await executorCommand(s, ['documents', c.executor.id, 'rules=rules-b']), 0);
  const third = await registered(c, registry);
  assert.deepEqual(third.source.input_documents, { rules: 'rules-b', profile: 'profile-a' });
  assert.deepEqual({ ...third.source, input_documents: undefined }, { ...first.source, input_documents: undefined });
  assert.ok(lines.includes('输入槽 rules：由 rules-a 改为 rules-b'), lines.join('\n'));
  // The same again writes nothing and says so.
  lines.length = 0;
  assert.equal(await executorCommand(s, ['documents', c.executor.id, 'rules=rules-b', 'profile=profile-a']), 0);
  assert.equal((await registered(c, registry)).digest, third.digest);
  assert.deepEqual(lines, ['输入槽文档没有改：已经是 profile=profile-a、rules=rules-b']);
  // A slot dropped with --remove; the last one leaves no field.
  lines.length = 0;
  assert.equal(await executorCommand(s, ['documents', c.executor.id, '--remove=profile']), 0);
  assert.deepEqual((await registered(c, registry)).source.input_documents, { rules: 'rules-b' });
  assert.ok(lines.includes('输入槽 profile：去掉（原来是 profile-a）'), lines.join('\n'));
  assert.equal(await executorCommand(s, ['documents', c.executor.id, '--remove', 'rules']), 0);
  const last = await registered(c, registry);
  assert.equal(Object.hasOwn(last.source, 'input_documents'), false);
  assert.deepEqual(last.source, first.source, 'the definition is the one it was');
});

test('executor documents is refused where executor update would refuse it, and then nothing is written', async (t) => {
  const c = await setup(); t.after(() => c.close());
  const registry = new ExecutorRegistry(c.kit, async () => SLOTS);
  const { s } = session(c, registry);
  const before = await registered(c, registry);
  // A slot the workflow does not mark as a document of the executor.
  await assert.rejects(executorCommand(s, ['documents', c.executor.id, 'inventory=inventory-a']), /参数无效：input_documents 中的 inventory 未被工作流 synthetic-workflow 声明为执行器文档槽/);
  await assert.rejects(executorCommand(s, ['documents', c.executor.id, 'other=some-document']), /input_documents 中的 other/);
  // The workflow is not published.
  const absent = new ExecutorRegistry(c.kit, async () => null);
  // The version the verification function names is no longer there (a newer one replaced it): the function moves first.
  await assert.rejects(executorCommand(session(c, absent).s, ['documents', c.executor.id, 'rules=rules-a']), (error: unknown) => error instanceof CliError && error.message.startsWith('未找到：没有已发布的工作流 synthetic-workflow') && error.hint === '这台执行器指定的核验函数是 synthetic.verify@1。它指着的版本已被新版本换掉的话，先执行 circle-hub executor warrant ' + c.executor.id + ' <现行版本的核验函数>，再执行这条命令。');
  // A slot that is not registered cannot be dropped.
  await assert.rejects(executorCommand(s, ['documents', c.executor.id, '--remove=profile']), (error: unknown) => error instanceof CliError && error.message === '参数无效：输入槽 profile 没有登记，不能去掉。' && error.hint === '这台执行器登记的输入槽文档：没有登记。');
  // An executor that is not registered.
  await assert.rejects(executorCommand(s, ['documents', UNKNOWN, 'rules=rules-a']), (error: unknown) => error instanceof CliError && error.message === `未找到：没有执行器 ${UNKNOWN}。`);
  assert.equal((await registered(c, registry)).digest, before.digest, 'the registration is as it was');
});

test('executor documents refuses words that are not slot=document, before anything is read', async (t) => {
  const c = await setup(); t.after(() => c.close());
  const registry = new ExecutorRegistry(c.kit, async () => SLOTS);
  const { s, vaultKey } = session(c, registry);
  const before = await registered(c, registry);
  const wrong: string[][] = [[], ['rules'], ['rules='], ['=rules-a'], ['Rules=rules-a'], ['rules=Rules-A'], ['rules=a b'], ['rules=' + 'a'.repeat(65)], ['rules=rules-a', 'rules=rules-b'], ['rules=rules-a', '--remove=rules']];
  for (const words of wrong) await assert.rejects(executorCommand(s, ['documents', c.executor.id, ...words]), UsageError, words.join(' '));
  await assert.rejects(executorCommand(s, ['documents']), UsageError);
  assert.equal((await registered(c, registry)).digest, before.digest);
  assert.ok(vaultKey.length <= wrong.length, 'the words are checked first');
});

test('executor documents never takes back what changed meanwhile: the write holds only for the definition the change was made on', async (t) => {
  const c = await setup(); t.after(() => c.close());
  let raced = false;
  // Between the read and the write somebody else names another verification function (the publication of a version does that).
  const registry = new ExecutorRegistry(c.kit, async () => {
    if (!raced) {
      raced = true;
      await c.registry.update(c.admin, c.executor.id, { ...c.executor.source, proof: { ...c.executor.source.proof, warrant_id: 'synthetic.verify@2' } });
    }
    return SLOTS;
  });
  const { s } = session(c, registry);
  await assert.rejects(executorCommand(s, ['documents', c.executor.id, 'rules=rules-a']), /执行器定义在更新期间已变/);
  const after = await registered(c, registry);
  assert.equal(after.source.proof.warrant_id, 'synthetic.verify@2', 'the other change stands');
  assert.equal(after.source.input_documents, undefined, 'and the refused one was not written');
  // Again on what is there now: both changes are in the definition.
  assert.equal(await executorCommand(s, ['documents', c.executor.id, 'rules=rules-a']), 0);
  const both = await registered(c, registry);
  assert.equal(both.source.proof.warrant_id, 'synthetic.verify@2');
  assert.deepEqual(both.source.input_documents, { rules: 'rules-a' });
});

test('executor warrant changes only the verification function the executor names', async (t) => {
  const c = await setup(); t.after(() => c.close());
  const published = new Set(['synthetic-workflow@1.0.0', 'synthetic-workflow@1.1.0']);
  const registry = new ExecutorRegistry(c.kit, async (ref) => (published.has(ref) ? SLOTS : null));
  const { s, lines, notes, vaultKey } = session(c, registry);
  const before = await registered(c, registry);
  assert.equal(await executorCommand(s, ['warrant', c.executor.id, 'synthetic-workflow.sheet_verified@1.0.0']), 0);
  const after = await registered(c, registry);
  assert.equal(after.source.proof.warrant_id, 'synthetic-workflow.sheet_verified@1.0.0');
  assert.deepEqual({ ...after.source, proof: { ...after.source.proof, warrant_id: before.source.proof.warrant_id } }, before.source, 'nothing else in the definition changed');
  assert.notEqual(after.digest, before.digest);
  assert.ok(lines.includes('指定的核验函数由 synthetic.verify@1 改为 synthetic-workflow.sheet_verified@1.0.0'), lines.join('\n'));
  assert.ok(lines.some((line) => line.startsWith(`执行器编号 ${c.executor.id}；定义摘要 ${after.digest}；`)), lines.join('\n'));
  assert.deepEqual(notes, [], 'a function of the workflow is written as the others are: no note');
  assert.deepEqual(vaultKey, [true]);
  // The same again writes nothing and says so.
  lines.length = 0;
  assert.equal(await executorCommand(s, ['warrant', c.executor.id, 'synthetic-workflow.sheet_verified@1.0.0']), 0);
  assert.equal((await registered(c, registry)).digest, after.digest);
  assert.deepEqual(lines, ['指定的核验函数没有改：已经是 synthetic-workflow.sheet_verified@1.0.0']);
  // With documents registered, the version it names must be a published one that declares those slots, as an update checks it.
  await executorCommand(s, ['documents', c.executor.id, 'rules=rules-a']);
  const withDocuments = await registered(c, registry);
  await assert.rejects(executorCommand(s, ['warrant', c.executor.id, 'synthetic-workflow.sheet_verified@9.9.9']), /未找到：没有已发布的工作流 synthetic-workflow@9\.9\.9/);
  assert.equal((await registered(c, registry)).digest, withDocuments.digest);
  assert.equal(await executorCommand(s, ['warrant', c.executor.id, 'synthetic-workflow.sheet_verified@1.1.0']), 0);
  const moved = await registered(c, registry);
  assert.equal(moved.source.proof.warrant_id, 'synthetic-workflow.sheet_verified@1.1.0');
  assert.deepEqual(moved.source.input_documents, { rules: 'rules-a' }, 'the documents stay');
  // An identity that is no function of a workflow is written as it is, with a note that no publication will move it.
  notes.length = 0;
  await executorCommand(session(c, new ExecutorRegistry(c.kit, async () => SLOTS)).s, ['warrant', c.executor.id, 'core-rule']);
  assert.equal((await registered(c, registry)).source.proof.warrant_id, 'core-rule');
});

test('executor warrant refuses what is not a verification function, an executor that is not there, and misplaced words', async (t) => {
  const c = await setup(); t.after(() => c.close());
  const { s, notes } = session(c);
  const before = await registered(c);
  for (const warrant of ['', 'two words', 'a'.repeat(301), 'line\nbreak']) await assert.rejects(executorCommand(s, ['warrant', c.executor.id, warrant]), UsageError, JSON.stringify(warrant));
  for (const argv of [['warrant'], ['warrant', c.executor.id], ['warrant', c.executor.id, 'a.b@1.0.0', 'c.d@1.0.0'], ['warrant', c.executor.id, 'a.b@1.0.0', '--reference=src:' + 'a'.repeat(64)]]) await assert.rejects(executorCommand(s, argv), UsageError, argv.join(' '));
  await assert.rejects(executorCommand(s, ['warrant', UNKNOWN, 'a.b@1.0.0']), (error: unknown) => error instanceof CliError && error.message === `未找到：没有执行器 ${UNKNOWN}。`);
  assert.equal((await registered(c)).digest, before.digest);
  // A function of a workflow is written without a note; any other identity gets one.
  assert.equal(await executorCommand(s, ['warrant', c.executor.id, 'other-core-rule']), 0);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /^注意：other-core-rule 不是 <工作流>\.<检查>@<版本> 的写法，发布工作流的新版本时不会随版本更新。$/);
});
