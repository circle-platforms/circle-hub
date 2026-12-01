import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { executorCommand, jobCommand, bedCommand, staleExecutorLines, staleWarrantLine } from '../server/cli-job.ts';
import { adminCommands } from '../server/cli-admin.ts';
import { setup } from './testing/context.ts';
import { definition } from './testing/definition.ts';
import { scrubInternalIds } from '../server/console/manage.ts';

function session(c: Awaited<ReturnType<typeof setup>>) {
  const lines: string[] = [];
  return { lines, out: (s: string) => lines.push(s), err: (s: string) => lines.push(s), admin: async () => c.admin,
    records: async () => c.kit, hub: async () => ({ dispatch: c.service, executorRegistry: c.registry, records: c.kit }), options: { readSecret: async () => {throw new Error('stdin must not be read');} }, ctx: { io: { cwd: c.kit.dataDir } } };
}
test('executor registration never reads stdin and accepts named credential references and prints no endpoint or secret', async t => {
  const c = await setup(); t.after(() => c.close()); const s = session(c);
  const file = join(c.kit.dataDir, 'executor.json'); await writeFile(file, JSON.stringify({...definition(c.endpoint.endpoint),credential:'${secret:DEMO_AUTH}'}));
  assert.equal(await executorCommand(s, ['add', file, '--name=synthetic-cli-runner']), 0);
  assert.equal(await executorCommand(s, ['list']), 0);
  assert.match(s.lines.join('\n'),/写声明未写/);
  assert.ok(!s.lines.join('\n').includes(c.endpoint.endpoint)); assert.ok(!s.lines.join('\n').includes('synthetic-second-key'));
  assert.ok(adminCommands().some(c => c.name === 'executor')); assert.ok(adminCommands().some(c => c.name === 'job')); assert.ok(adminCommands().some(c => c.name === 'bed'));
});

test('executor list and the lines after a publication name an enabled executor whose verification function is not the version in use', async t => {
  const c = await setup(); t.after(() => c.close());
  const base = session(c);
  const asked: string[] = [];
  const s = { ...base, hub: async () => ({ dispatch: c.service, executorRegistry: c.registry, records: c.kit, registry: { latestVersion: async (pack: string) => { asked.push(pack); return pack === 'synthetic-workflow' ? { version: '1.1.0' } : null; } } }) };
  // The fixture's own identity is no pack function, so nothing is said about it.
  assert.equal(await executorCommand(s, ['list']), 0);
  assert.doesNotMatch(base.lines.join('\n'), /指定的核验函数/);
  await c.registry.update(c.admin, c.executor.id, { ...c.executor.definition, proof: { ...c.executor.definition.proof, warrant_id: 'synthetic-workflow.sheet_verified@1.0.0' } });
  base.lines.length = 0;
  assert.equal(await executorCommand(s, ['list']), 0);
  const line = base.lines.find(text => text.includes('指定的核验函数'));
  assert.equal(line, `测试环境 synthetic-bed 的执行器 ${c.executor.id}：指定的核验函数是 synthetic-workflow.sheet_verified@1.0.0，工作流 synthetic-workflow 现行的版本是 1.1.0；1.1.0 核验的结果在这个执行器上不放行上机验证。更新：先对这个执行器执行 circle-hub executor warrant <执行器> synthetic-workflow.sheet_verified@1.1.0（新版本改了检查名时以新版本的为准），再用 circle-hub executor show <执行器> 核对输入槽文档，新版本要求的文档名不同或没有登记的，用 circle-hub executor documents <执行器> <槽位>=<文档名> 登记`);
  // The console shows command output without executor numbers: the line still says which test environment and what to change.
  const shown = scrubInternalIds(line!);
  assert.match(shown, /^测试环境 synthetic-bed 的执行器 指定的核验函数是 synthetic-workflow\.sheet_verified@1\.0\.0/);
  // The warrant is changed by its own command and then the documents of the input slots: neither takes a definition file, and the line names no executor number.
  assert.match(shown, /circle-hub executor warrant <执行器> synthetic-workflow\.sheet_verified@1\.1\.0（.*），再用 circle-hub executor show <执行器> .*circle-hub executor documents <执行器> <槽位>=<文档名> 登记$/);
  assert.doesNotMatch(shown, /executor update|定义文件|\/proof\/warrant_id/);
  assert.doesNotMatch(shown, /exe_/);
  assert.deepEqual(asked.filter(pack => pack === 'synthetic-workflow').length, 2, 'the version in use is read once per list');
  assert.deepEqual(await staleExecutorLines(c.kit, c.admin, 'synthetic-workflow', '1.1.0'), [line]);
  assert.deepEqual(await staleExecutorLines(c.kit, c.admin, 'synthetic-workflow', '1.0.0'), [], 'the executor names the version in use');
  assert.deepEqual(await staleExecutorLines(c.kit, c.admin, 'other-workflow', '1.1.0'), [], 'an executor of another workflow');
  assert.deepEqual(await staleExecutorLines(c.kit, c.admin, 'synthetic-workflow', null), [], 'no version in use');
  assert.equal(staleWarrantLine(c.executor.id, undefined, '1.1.0'), null);
  assert.doesNotMatch(staleWarrantLine(c.executor.id, { package: 'synthetic-workflow', warrant_id: 'synthetic-workflow.sheet_verified@1.0.0' }, '1.1.0', '${var:SYNTHETIC_TARGET}')!, /测试环境|\$\{/, 'a target that is still a reference is not printed');
  // The version in use cannot be read: the list is whole, and one line says what was not checked.
  const failing = { ...base, hub: async () => ({ dispatch: c.service, executorRegistry: c.registry, records: c.kit, registry: { latestVersion: async () => { throw new Error('synthetic registry failure'); } } }) };
  base.lines.length = 0;
  assert.equal(await executorCommand(failing, ['list']), 0);
  assert.ok(base.lines.some(text => text.startsWith(`执行器编号 ${c.executor.id}；`)));
  assert.ok(base.lines.includes('注意：没有读到工作流现行的版本，没有核对执行器指定的核验函数是不是现行版本的'));
  assert.doesNotMatch(base.lines.join('\n'), /指定的核验函数是 synthetic|synthetic registry failure/);
  assert.equal(base.lines.at(-1), '执行器 1');
  // A disabled executor releases nothing in any version: nothing to point out.
  assert.equal(await executorCommand(s, ['disable', c.executor.id]), 0);
  base.lines.length = 0;
  assert.equal(await executorCommand(s, ['list']), 0);
  assert.doesNotMatch(base.lines.join('\n'), /指定的核验函数/);
  assert.deepEqual(await staleExecutorLines(c.kit, c.admin, 'synthetic-workflow', '1.1.0'), []);
  // Without a pack registry (a session that has none) the list is as before.
  base.lines.length = 0;
  assert.equal(await executorCommand(base, ['list']), 0);
  assert.doesNotMatch(base.lines.join('\n'), /指定的核验函数/);
});

test('precheck exports only to scratch files, dispatch prints a result reference and status is read-only', async t => {
  const c = await setup(); t.after(() => c.close()); const s = session(c);
  const saved = join(c.kit.dataDir, 'saved');
  assert.equal(await jobCommand(s, ['precheck', '--executor', c.executor.id, '--save', saved]), 0);
  const files = await readdir(saved); assert.ok(files.length > 0);
  for (const name of files) { assert.equal((await stat(join(saved, name))).mode & 0o777, 0o600); assert.ok(!(await readFile(join(saved, name), 'utf8')).includes('synthetic-secret')); }
  assert.equal(await jobCommand(s, ['dispatch', '--run', c.run, '--executor', c.executor.id]), 0);
  assert.ok(s.lines.some(l => /src:[a-f0-9]{64}/.test(l)));
  const body = await c.kit.store.getByKey<any>('action', `dispatch.bytes:${c.payload.body.sha256}:${c.detail.run.predecessor}:1`);
  assert.equal(await jobCommand(s, ['status', body!.body.detail.job]), 0);
  assert.equal(c.calls.filter(n => n === 'send_blob').length, 1);
  assert.doesNotMatch(s.lines.join('\n'), /synthetic-secret|synthetic-bed|synthetic-case|synthetic-build|127\.0\.0\.1/);
});

test('mark-failed does not unfreeze without the explicit risk flag and always requires a reason', async t => {
  const c = await setup({ mode: 'reject' }); t.after(() => c.close()); const s = session(c);
  const job = await c.service.dispatch(c.admin, c.run, c.executor.id);
  await assert.rejects(jobCommand(s, ['dispose', job.job, '--mark-failed', '--accept-possible-duplicate-effects']));
  assert.equal(await jobCommand(s, ['dispose', job.job, '--mark-failed', '--reason', '合成原因']), 1);
  assert.equal((await c.service.status(c.admin, job.job)).frozen, true);
  await jobCommand(s, ['dispose', job.job, '--mark-failed', '--reason', '合成原因', '--accept-possible-duplicate-effects']);
  assert.equal((await c.service.status(c.admin, job.job)).frozen, false);
});

test('invalid or misplaced flags never echo argument values and commands close owned resources on failure', async t => {
  const c = await setup(); t.after(() => c.close()); const s = session(c);
  await assert.rejects(executorCommand(s, ['list', '--synthetic-second-key']), error => error instanceof Error && !error.message.includes('synthetic-second-key'));
  await assert.rejects(jobCommand(s, ['dispatch', '--run', c.run, '--executor', c.executor.id, '--mark-failed']));
  let closed = 0; c.service.options.close = async () => { closed++; };
  const source = c.detail.latest!.result.partitions.accepted[0].requirements[0].claims[0].statement.data as any;
  source.plan_run = 'different';
  assert.equal(await jobCommand(s, ['dispatch', '--run', c.run, '--executor', c.executor.id]),1);
  assert.equal(closed, 1);
});

test('new update keys are checked before any definition is authorized', async t => {
  const c = await setup(); t.after(() => c.close()); const s = session(c);
  const file = join(c.kit.dataDir, 'bad-key-definition.json');
  await writeFile(file, JSON.stringify({ ...c.executor.definition, precheck_context: { marker: 'synthetic-second-key' } }));
  await assert.rejects(executorCommand(s, ['update', c.executor.id, file, '--secret']));
  assert.equal((await c.registry.get(c.executor.id))!.digest, c.executor.digest);
  assert.equal(await c.kit.vault.has(`executor.${c.executor.id}.bearer`),false);const [material]=await c.kit.variables.recentSecrets();assert.equal(material.value,'synthetic-secret');
});

test('exported audit metadata contains configured pointers and both byte and shared canonical hashes', async t => {
  const c = await setup(); t.after(() => c.close()); const s = session(c);
  const saved = join(c.kit.dataDir, 'hashed-precheck');
  await jobCommand(s, ['precheck', '--executor', c.executor.id, '--save', saved]);
  const meta = JSON.parse(await readFile(join(saved, 'checksums.json'), 'utf8'));
  assert.ok(meta.observations.length);
  const first = meta.observations.find((o: any) => o.pointer === '/build');
  assert.match(first.original_sha256, /^[a-f0-9]{64}$/); assert.match(first.canonical_content_sha256, /^[a-f0-9]{64}$/);
  const { observationHashes } = await import('./api.ts');
  assert.deepEqual(observationHashes(await readFile(join(saved, first.file)), first.pointer), { pointer: first.pointer, original_sha256: first.original_sha256, canonical_content_sha256: first.canonical_content_sha256 });
});

test('numeric audit ids require an explicit flag and unsafe integers are rejected', async t => {
  const c = await setup({ mode: 'reject', alter: (name, value) => name === 'read_blob' || name === 'send_blob' ? { ...value, key: 17 } : value }); t.after(() => c.close()); const s = session(c);
  const job = await c.service.dispatch(c.admin, c.run, c.executor.id);
  await assert.rejects(jobCommand(s, ['dispose', job.job, '--reconcile', '9007199254740993', '--numeric-id']));
  assert.equal(await jobCommand(s, ['dispose', job.job, '--reconcile', '17', '--numeric-id']), 0);
  assert.equal(c.calls.filter(n => n === 'send_blob').length, 1);
});

test('conformance CLI exports evidence without printing deployment data or submitting a dispatch intent', async t => {
  const { setupJournal } = await import('./testing/journal.ts'); const c = await setupJournal({uncertified:true}); t.after(()=>c.close()); const s = session(c);
  const save = join(c.kit.dataDir,'conformance');
  assert.equal(await jobCommand(s,['conformance','--executor',c.executor.id,'--save',save]),1);
  assert.equal((await readdir(save)).length,2);
  assert.doesNotMatch(s.lines.join('\n'),/synthetic-secret|synthetic-bed|synthetic-remote|127\.0\.0\.1/);
  assert.ok(s.lines.some(line=>line.includes('结果引用 src:')));
});

test('precheck exports every seat response with its operation and selector without printing raw values',async t=>{
  const {probes}=await import('./testing/probes.ts');
  const c=await setup({extraTools:['inspect_seat'],alter:(name,value)=>name==='inspect_seat'?{output:'version: synthetic-build\naddress: 192.0.2.1/24'}:value});t.after(()=>c.close());const s=session(c);
  await c.registry.update(c.admin,c.executor.id,{...c.executor.definition,allowed_tools:[...c.executor.definition.allowed_tools,'inspect_seat'],probes});
  const save=join(c.kit.dataDir,'seat-observations');
  assert.equal(await jobCommand(s,['precheck','--executor',c.executor.id,'--save',save]),1);
  const meta=JSON.parse(await readFile(join(save,'checksums.json'),'utf8'));
  const seats=meta.observations.filter((o:any)=>o.operation?.startsWith('probe.'));
  assert.equal(seats.length,4);assert.ok(seats.every((o:any)=>o.pointer==='/output' && /^[a-f0-9]{64}$/.test(o.original_sha256)));
  assert.doesNotMatch(s.lines.join('\n'),/192\.0\.2\.1|synthetic-build|synthetic-secret/);
});

test('bed baseline CLI records baseline via probe, lists registered baselines and shows baseline content', async t => {
  const rawProbe = {
    id: 'cli_probe',
    call: { tool: 'show_bed', arguments: { ticket: { $value: 'lease_id' }, item: 'cli' }, timeout_ms: 30000 },
    output: '/output',
    lead: ['show interfaces'],
    trail: ['DEVICE#'],
    cleanup: { actor: '合成管理员', command: 'synthetic-cleanup-probe' },
  };
  const c = await setup({
    extraTools: ['show_bed'],
    alter: (name, value) => name === 'show_bed' ? { output: 'show interfaces\neth0  192.0.2.1/24\nDEVICE#' } : value,
  });
  t.after(() => c.close());
  await c.registry.update(c.admin, c.executor.id, {
    ...c.executor.definition,
    allowed_tools: [...c.executor.definition.allowed_tools, 'show_bed'],
    bed_state: { bed: '/bed', items: [rawProbe] },
  });
  const s = session(c);

  // Invalid arguments
  await assert.rejects(bedCommand(s, ['invalid']), /bed 的子命令/);
  await assert.rejects(bedCommand(s, ['baseline', 'record', c.executor.id]), /用法/);
  await assert.rejects(bedCommand(s, ['baseline', 'show', c.executor.id]), /用法/);

  // Record baseline
  assert.equal(await bedCommand(s, ['baseline', 'record', c.executor.id, '--probe', 'cli_probe', '--reason', '干净基线']), 0);
  assert.match(s.lines.join('\n'), /已登记基线：执行器/);
  assert.match(s.lines.join('\n'), /探针 cli_probe/);
  assert.match(s.lines.join('\n'), /理由 干净基线/);

  // List baselines
  s.lines.length = 0;
  assert.equal(await bedCommand(s, ['baseline', 'list', c.executor.id]), 0);
  assert.match(s.lines.join('\n'), /cli_probe/);
  assert.match(s.lines.join('\n'), /登记基线 1 条/);

  // Show baseline
  s.lines.length = 0;
  assert.equal(await bedCommand(s, ['baseline', 'show', c.executor.id, '--probe', 'cli_probe']), 0);
  assert.match(s.lines.join('\n'), /eth0  192.0.2.1\/24/);
  // Trailing prompt and leading command stripped
  assert.ok(!s.lines.join('\n').includes('show interfaces'));
  assert.ok(!s.lines.join('\n').includes('DEVICE#'));
});

test('bed hold clear refuses a non-admin and a missing reason, and says when nothing is open', async t => {
  const c = await setup();
  t.after(() => c.close());
  const s = session(c);
  const stranger = { ...s, admin: async () => c.owner };
  await assert.rejects(bedCommand(stranger, ['hold', 'clear', c.executor.id, '--reason', '合成运行者不能结清']), /只有启用中的管理员能操作执行器和作业/);
  await assert.rejects(bedCommand(s, ['hold', 'clear', c.executor.id]), /结清理由必须是一行非空说明/);
  await assert.rejects(bedCommand(s, ['hold', 'clear', c.executor.id, '--reason', '第一行\n第二行']), /结清理由必须是一行非空说明/);
  assert.equal(await bedCommand(s, ['hold', 'clear', c.executor.id, '--reason', '尚无占用']), 0);
  assert.match(s.lines.join('\n'), /没有未结清的占用/);
  const rows = await c.kit.store.findMany<{ detail: { phase?: string } }>({ kind: 'action', key: 'dispatch.phase', values: ['bed_hold'] });
  assert.equal(rows.length, 0);
  assert.match(adminCommands().find(command => command.name === 'bed')?.summary ?? '', /hold clear <执行器> --reason <理由>/);
});
