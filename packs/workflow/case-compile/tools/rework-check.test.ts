import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { AUTOID, COMMAND_CATALOG, QUOTE } from '../functions/test-support.ts';
import { caseGroup, frozenRun, writeDownload } from '../testing/frozen-run.ts';
import { runCheckPlan } from './check-plan.ts';
import { bindReworkCheck } from './rework-check.ts';

test('a writer checks all repeats before accepting a cached plan, limited to its current file, run and case', async () => {
  const cwd = process.cwd(), dir = await mkdtemp(join(tmpdir(), 'writer-rework-'));
  try {
    process.chdir(dir);
    const group = caseGroup(), item = 'doc:c', runDir = 'scope-3/rework-2/plan-run';
    const run = frozenRun({ run: 'run_synthetic', groups: [group.group], sources: group.sources, root: COMMAND_CATALOG.root,
      items: [{ id: item, label: '合成', location: QUOTE.reference, fields: { autoid: AUTOID, expected_nodes: [QUOTE] } }], command_policy: COMMAND_CATALOG.policy });
    await writeDownload(runDir, run, COMMAND_CATALOG as never, group.objects);
    const file = 'cases/17/plan/02.json', state = { plan_dir: runDir, plan_run: String(run.run) };
    const commands = ['widget health interval 60', 'widget health interval 61'];
    const plan = { schema: 'plan-ir@1', item, handling: 'handled', text: '合成',
      steps: commands.map(command => ({ object: 'widget-seat', method: 'configure', args: [command], keywords: {} })),
      expects: [{ after: 2, locator: { reference: QUOTE.reference, span: [0, QUOTE.text.length] } }] };
    await mkdir('cases/17/plan', { recursive: true });
    await writeFile(file, JSON.stringify(plan));
    const prior = { plans: 'prior-plans', returns: 'returns-1' };
    const row = { k: '17', autoid: AUTOID, plan: { index: '02', item }, prior: [prior],
      prior_rejections: commands.map(command => ({ source: 'execution_refused' as const, round: 1, command, normalized_command: command, device_reply: 'private-reply', author_step_refs: [] })) };
    const check = (path = file, directory = runDir) => runCheckPlan(['--file', path, '--run', directory]);
    assert.equal((await check()).code, 0);
    const cache = join(runDir, 'check-plan-cache.json'), before = await readFile(cache);
    await bindReworkCheck(state, row);
    const answer = await check(file, resolve(runDir));
    assert.equal(answer.code, 1);
    const report = JSON.parse(answer.stdout);
    assert.deepEqual(report.problems.map((p: { pointer: string }) => p.pointer), ['/steps/0/args/0', '/steps/1/args/0']);
    for (const [index, command] of commands.entries()) assert.ok(report.problems[index].message.includes(command));
    assert.ok(!JSON.stringify(answer).includes('private-reply'));
    assert.deepEqual(await readFile(cache), before);
    const side = (await readdir(runDir)).find(name => name.startsWith('check-plan-rework-'))!;
    const metadata = await readFile(join(runDir, side), 'utf8');
    assert.ok(!metadata.includes('private-reply') && !commands.some(c => metadata.includes(c)));
    // The call that sent a command is part of what was refused: the same line through another call is another command.
    await bindReworkCheck(state, row, row.prior_rejections.map(r => ({ ...r, sent_through: [{ object: 'widget-seat', method: 'other_method' }] })));
    assert.equal((await check()).code, 0);
    await bindReworkCheck(state, row, row.prior_rejections.map(r => ({ ...r, sent_through: [{ object: 'widget-seat', method: 'configure' }] })));
    assert.equal((await check()).code, 1);
    await bindReworkCheck(state, row);
    await cp(runDir, 'other-run', { recursive: true });
    assert.equal((await check(file, 'other-run')).code, 0);
    await mkdir('cases/18/plan', { recursive: true });
    await cp(file, 'cases/18/plan/02.json');
    assert.equal((await check('cases/18/plan/02.json')).code, 0);
    await bindReworkCheck({ ...state, plan_run: 'run_earlier' }, row);
    assert.equal((await check()).code, 0);
    await bindReworkCheck(state, { ...row, autoid: '990000000000000009' });
    assert.equal((await check()).code, 0);
    await bindReworkCheck(state, { ...row, plan: { ...row.plan, item: 'doc:other' } });
    assert.equal((await check()).code, 0);
    await bindReworkCheck(state, row);
    assert.equal((await check()).code, 1);
    await bindReworkCheck(state, { ...row, prior: [{ ...prior, attribution: 'target_side' }] });
    assert.equal((await check()).code, 0);
    await bindReworkCheck(state, row);
    await bindReworkCheck(state, { ...row, prior_rejections: [] });
    assert.equal((await check()).code, 0);
    await bindReworkCheck(state, row);
    await writeFile(join(runDir, 'run.json'), JSON.stringify({ ...run, command_policy: { ...COMMAND_CATALOG.policy,
      credentials: [{ command_prefix: '/commands/widget/health/interval', parameter: 0, source: 'synthetic' }] } }));
    const refused = await check();
    assert.equal(refused.code, 1);
    assert.ok(!commands.some(command => JSON.stringify(refused).includes(command)));
    await writeFile(join(runDir, 'run.json'), JSON.stringify(run));
    await rm(join(runDir, side));
    await symlink(resolve('other-run', side), join(runDir, side));
    assert.equal((await check()).code, 0);
  } finally { process.chdir(cwd); await rm(dir, { recursive: true, force: true }); }
});
