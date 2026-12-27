import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { copyFile, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  renderAgentDefinition,
  renderTaskBrief,
  resolveSubagentRole,
  SUBAGENT_ROLES,
  subagentTypeFor,
} from '../functions/subagent-roles.ts';
import { writerTools } from '../functions/writer-task.ts';
import { AS_A_NOTE, executorFactLines } from '../functions/executor-rules.ts';
import { ATTRIBUTION, labelOf } from '../functions/generated/vocabulary.ts';
import { expandText } from '../functions/length-literals.ts';
import { CONTRACT_DOC, MANIFEST_DOC } from '../functions/test-support.ts';
import { CallFailure, formatCallError, PROSE_WRAP_MAX_CHARS } from '../functions/text.ts';
import { stage } from '../pack-files.ts';
import { loadCasePriorRounds } from './rework-inputs.ts';
import { resolveCwdRoots } from './workspace-path.ts';
import { lookupFixture, writeLookupDownload } from '../testing/lookup-fixture.ts';
import { profileDocument } from '../testing/runtime.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { main as lookupMain } from '../../../skill/command-tools/tools/cmd-lookup.ts';
import {
  buildTaskBrief,
  main,
  VERBATIM_LINE_DISCLOSURE_THRESHOLD,
  writeTaskBrief,
  TASK_OPTIONS,
  taskOptions,
} from './task-brief.ts';

const shellQuote = (value: string) => {
  const portable = value.replaceAll('\\', '/');
  return process.platform === 'win32' ? `"${portable}"` : `'${portable}'`;
};

/** Skills lie beside each other on a machine, and the page on the record comes with the check of the record. */
async function withRecordPage(root: string): Promise<string> {
  const page = join(root, 'recompose', 'tools', 'record-file.md');
  await mkdir(dirname(page), { recursive: true });
  await copyFile(new URL('../recompose/tools/record-file.md', import.meta.url), page);
  return realpathSync(page);
}

test('single-source roles drive both bundled agents/*.md and rendered task briefs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-roles-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'skill')));
    const workDir = join(root, 'work');
    await mkdir(workDir);
    const scopeVerbatim = '只做 101、102 两条核心转发用例；103 先不做。\n补充：保持主接口地址不变。';
    await writeFile(join(workDir, 'scope.md'), scopeVerbatim, 'utf8');
    await mkdir(join(workDir, 'briefs'), { recursive: true });
    await writeFile(join(workDir, 'briefs', '01.md'), '# 合成编写简报\n', 'utf8');
    await mkdir(join(workDir, 'returns'), { recursive: true });
    await writeFile(join(workDir, 'returns', 'index.json'), '{"jobs":[]}', 'utf8');

    const path = ['原始文档', '上级范围', '同名标题'];
    await mkdir(join(workDir, 'items'));
    await writeFile(join(workDir, 'items', '01.json'), JSON.stringify({ id: 'n/0/1', fields: { case_id: 'case-101', path } }));
    const recomposition = () => buildTaskBrief({
      role: 'recompose', caseRef: 'case-101', briefPath: 'items/01.json', outPath: 'records/01.json', cwd: workDir, packRoot: packDir,
    });
    // The page is the one of the installed recompose skill, whose check judges the record: a copy in this pack was read beside a newer check.
    await assert.rejects(recomposition(), /Missing skill reference file tools\/record-file\.md/);
    const page = await withRecordPage(root), recomposeBrief = await recomposition();
    assert.ok(recomposeBrief.includes(`- Page on the record: ${page}\n`), recomposeBrief);
    assert.ok(recomposeBrief.includes('- Item file: items/01.json') && recomposeBrief.includes('- Record to write: records/01.json'), recomposeBrief);
    assert.ok(!recomposeBrief.includes(JSON.stringify(path)), 'the path stands in the item file, which the recomposer reads');
    const runDir = 'compile-scopes/2/recompose-run';
    const itemFile = join(runDir, 'items/0.json');
    const original = { id: 'n/0/1', fields: { case_id: 'case-101', path, execution_context: { segment: 'area-a', identity: 'reader-a' } } };
    await mkdir(join(workDir, runDir, 'items'), { recursive: true });
    await writeFile(join(workDir, runDir, 'run.json'), JSON.stringify({ items: [original] }));
    const task = () => buildTaskBrief({ role: 'recompose', caseRef: 'case-101', briefPath: itemFile, runDir, outPath: 'records/0.json', cwd: workDir, packRoot: packDir });
    await writeFile(join(workDir, itemFile), JSON.stringify(original));
    assert.ok((await task()).includes(JSON.stringify(original.fields.execution_context)));
    for (const delta of [{ path: path.slice(1) }, { execution_context: undefined }, { execution_context: { segment: 'area-b', identity: 'reader-b' } }]) {
      await writeFile(join(workDir, itemFile), JSON.stringify({ ...original, fields: { ...original.fields, ...delta } }));
      await assert.rejects(task(), CallFailure);
    }
    await writeFile(join(workDir, 'items', '01.json'), JSON.stringify({ id: 'doc:c1', fields: { autoid: 'case-101', path } }));

    const writerRole = SUBAGENT_ROLES.find((r) => r.key === 'plan')!;
    const writerBrief = await buildTaskBrief({
      role: '脚本编写',
      caseRef: 'case-101',
      briefPath: 'briefs/01.md',
      outPath: 'plans/01.json',
      cwd: workDir,
      packRoot: packDir,
      note: '先查前置配置',
    });
    // What the case has to show comes first, and what the user asked for comes in the user's words.
    assert.match(writerBrief, /^# The plan of test case case-101\n\n## What this case has to show\nPath: 原始文档 > 上级范围 > 同名标题\n/);
    assert.ok(writerBrief.includes(`## What the user asked for, word for word\n${scopeVerbatim}`));
    assert.ok(writerBrief.includes('Write the plan to plans/01.json (item doc:c1).\n\n## Why it comes to you\n先查前置配置'));
    assert.ok(writerBrief.includes(`node ${shellQuote(join(packDir, 'tools', 'check-plan.ts'))} --file`));
    for (const file of ['slots.schema.json', 'examples/submit-result.json', 'tables/blocks-format.json', 'tools/plan-ir.md', 'tools/delivery.md']) assert.ok(!writerBrief.includes(file), `${file} is no file for a writer to read: a look-up gives what it needs of it`);
    assert.ok(!writerBrief.includes('<skill dir>') && !writerBrief.includes('general-purpose'));
    assert.ok(!writerBrief.includes(writerRole.body));

    const writerByKey = await buildTaskBrief({
      role: 'write',
      caseRef: 'case-101',
      briefPath: 'briefs/01.md',
      outPath: 'plans/01.json',
      cwd: workDir,
      packRoot: packDir,
      note: '先查前置配置',
    });
    assert.equal(writerByKey, writerBrief);
    assert.equal(resolveSubagentRole('case-compile:compile-writer')?.key, 'plan');
    assert.equal(subagentTypeFor(writerRole), 'case-compile:compile-writer');
    assert.equal(resolveSubagentRole('写计划'), null);
    assert.equal(resolveSubagentRole('write')?.cliRole, 'write');
    assert.equal(resolveSubagentRole('脚本编写')?.stageLabel, '脚本编写');
    assert.equal(resolveSubagentRole('重组')?.cliRole, 'recompose');
    assert.equal(resolveSubagentRole('编写')?.cliRole, 'write');
    assert.equal(resolveSubagentRole('保真')?.cliRole, 'fidelity');
    assert.equal(resolveSubagentRole('分析')?.cliRole, 'attribution');
    assert.ok(!writerBrief.includes('写计划'));
    assert.equal(renderAgentDefinition(writerRole).includes('<skill dir>'), false);

    const attrBrief = await buildTaskBrief({
      role: 'attribution',
      caseRef: 'case-102',
      briefPath: 'returns/index.json',
      outPath: 'analysis/case-102.md',
      cwd: workDir,
      packRoot: packDir,
    });
    assert.match(attrBrief, /^# Why test case case-102 failed in round 1\n/);
    assert.match(attrBrief, /Not attached: the device returns in returns have no row for this case\. The task was asked for returns\/index\.json\. In the index\.json of device returns the row of a case names its `log` and its `sessions`, and has what the device did not take in `syntax_rejected` and `execution_refused`/, 'without the material the log and the sessions are found by the index, not by a product file name');
    assert.ok(SUBAGENT_ROLES.find(role => role.key === 'attribute')!.forbiddenTools.includes('execute'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('task-brief rejects missing, header-only, oversized, binary, or escaping scope files and bad paths', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-guard-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'skill')));
    const workDir = join(root, 'work');
    const outsideDir = join(root, 'outside');
    await mkdir(workDir);
    await mkdir(outsideDir);

    const badRun = (opts: Parameters<typeof buildTaskBrief>[0], err: RegExp) => assert.rejects(buildTaskBrief(opts), err);
    await badRun({ role: 'recompose', caseRef: 'all', briefPath: 'inputs/mindmap.json', outPath: 'recomposed.json', cwd: workDir, packRoot: packDir }, /不存在：找不到 --scope 文件 scope\.md/);
    await writeFile(join(workDir, 'scope.md'), '# 本轮范围\n\n## 备注\n   \n', 'utf8');
    await badRun({ role: 'recompose', caseRef: 'all', briefPath: 'inputs/mindmap.json', outPath: 'recomposed.json', cwd: workDir, packRoot: packDir }, /empty or headings-only/);
    await writeFile(join(workDir, 'scope.md'), 'a'.repeat(16_385), 'utf8');
    await badRun({ role: 'plan', caseRef: 'c1', briefPath: 'briefs/1.md', outPath: 'plans/1.json', cwd: workDir, packRoot: packDir }, /exceeds 16384 bytes/);
    await writeFile(join(workDir, 'bad-scope.md'), Buffer.from('scope\0text', 'utf8'));
    await badRun({ role: 'plan', caseRef: 'c1', briefPath: 'briefs/1.md', outPath: 'plans/1.json', scopePath: 'bad-scope.md', cwd: workDir, packRoot: packDir }, /contains NUL bytes/);
    await writeFile(join(workDir, 'real-scope.md'), '全部 3 条用例', 'utf8');
    await writeFile(join(outsideDir, 'outside-scope.md'), 'x', 'utf8');
    await badRun({ role: 'fidelity', caseRef: 'c1', briefPath: '../outside/b.json', outPath: 'audit/c1.verdict.json', scopePath: 'real-scope.md', cwd: workDir, packRoot: packDir }, /超出当前工作目录/);
    await badRun({ role: 'fidelity', caseRef: 'c1', briefPath: 'audit/c1.brief.json', outPath: outsideDir, scopePath: 'real-scope.md', cwd: workDir, packRoot: packDir }, /超出当前工作目录/);
    await badRun({ role: 'unknown-role', caseRef: 'c1', briefPath: 'briefs/1.md', outPath: 'plans/1.json', scopePath: 'real-scope.md', cwd: workDir, packRoot: packDir }, /Unknown subagent role/);
    try {
      await symlink(join(workDir, 'real-scope.md'), join(workDir, 'link-scope.md'));
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
        t.skip('creating a file symlink needs Windows Developer Mode or elevation');
        return;
      }
      throw error;
    }
    await badRun({ role: 'fidelity', caseRef: 'c1', briefPath: 'audit/c1.brief.json', outPath: 'audit/c1.verdict.json', scopePath: 'link-scope.md', cwd: workDir, packRoot: packDir }, /不能是符号链接/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('staged task-brief CLI resolves installed skill dir from import.meta.url and emits verbatim prompt', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-cli-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'installed-skill')));
    const workDir = join(root, 'work');
    await mkdir(workDir);
    const scope = '只重跑 batch2 新增的两条用例；不要修改已完成用例。';
    await writeFile(join(workDir, 'scope.md'), scope, 'utf8');
    await mkdir(join(workDir, 'audit'), { recursive: true });
    await writeFile(join(workDir, 'audit', 'case-201.abcdef12.brief.json'), '{"schema":"fidelity-brief@1"}', 'utf8');

    const run = spawnSync(process.execPath, [join(packDir, 'tools/task-brief.ts'), '--role', '保真核对', '--case', 'case-201', '--brief', 'audit/case-201.abcdef12.brief.json', '--out', 'audit/case-201.abcdef12.verdict.json', '--task-file', 'audit/case-201.abcdef12.task.md'], { cwd: workDir, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(run.stdout.includes('subagent_type="case-fidelity:fidelity-auditor"'));
    assert.ok(!run.stdout.includes('general-purpose'));
    assert.ok(!run.stdout.includes('Circle 1.17.0'));
    assert.ok(run.stdout.includes(join('audit', 'case-201.abcdef12.task.md')));
    assert.ok(!run.stdout.includes(scope));
    assert.ok(run.stdout.length <= 500);
    const taskContent = await readFile(join(workDir, 'audit/case-201.abcdef12.task.md'), 'utf8');
    assert.ok(taskContent.includes('case-fidelity:fidelity-auditor'));
    // What the user asked of the whole compile is nothing that a plan is judged by, and the auditor is blind.
    assert.ok(!taskContent.includes(scope));
    assert.ok(taskContent.includes('audit/case-201.abcdef12.brief.json') && taskContent.includes('audit/case-201.abcdef12.verdict.json'));
    assert.ok(!taskContent.includes('<skill dir>'));
    assert.ok(taskContent.includes(`node ${shellQuote(join(packDir, 'tools', 'check-plan.ts'))} --file ${shellQuote('audit/case-201.abcdef12.verdict.json')} --brief ${shellQuote('audit/case-201.abcdef12.brief.json')}`));

    const errChunks: string[] = [];
    const stderrWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string | Uint8Array) => {
      errChunks.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      const code = await main(['--role=plan']);
      assert.equal(code, 1);
      assert.match(errChunks.join(''), /^参数无效：.+\n$/);
    } finally {
      process.stderr.write = stderrWrite;
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('task-brief round 2+ embeds single-case prior plan, device output or 12,000-char missing disclosure, attribution hypothesis, and streak diffs while isolating fidelity', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-round2-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'skill')));
    const workDir = join(root, 'work');
    await mkdir(workDir);
    await writeFile(join(workDir, 'scope.md'), '只测试 301 这一条合成用例。', 'utf8');

    const CASE = '990000000000000301';
    const OTHER = '990000000000000302';
    const planDoc = (cmd1: string, cmd2: string) => ({
      item: `case-${CASE}`, handling: 'handled',
      slots: { plan: [{
        text: '合成自动化用例', quotes: [{ reference: `src:${'2'.repeat(64)}/kityminder@1/n/e1`, text: '期望命中' }],
        data: { bucket: 'bed-a', blocks: [], replacements: [], steps: [{ object: 'dut0', method: 'exec', args: [cmd1], keywords: {}, description: '设置前置' }, { object: 'dut0', method: 'exec', args: [cmd2], keywords: {}, description: '执行查询' }], expects: [{ text: '期望命中', quote: { reference: `src:${'2'.repeat(64)}/kityminder@1/n/e1`, text: '期望命中' }, after: 2 }] },
      }] },
    });
    await mkdir(join(workDir, 'run', 'items'), { recursive: true });
    await mkdir(join(workDir, 'run', 'briefs'), { recursive: true });
    await writeFile(join(workDir, 'run', 'briefs', '00.md'), '# 编写简报 00\n', 'utf8');
    await writeFile(join(workDir, 'run', 'items', '00.json'), JSON.stringify({ id: `case-${CASE}`, fields: { autoid: CASE, title: '合成 301' } }));
    await mkdir(join(workDir, 'plans-r1')); await mkdir(join(workDir, 'plans-r2'));
    await writeFile(join(workDir, 'plans-r1', '00.json'), JSON.stringify(planDoc('widget init-alpha', 'show widget v1')));
    await writeFile(join(workDir, 'plans-r2', '00.json'), JSON.stringify(planDoc('widget init-beta', 'show widget v1')));
    const makeReturns = async (dirName: string, runId: string, omitStep1: boolean) => {
      const base = join(workDir, dirName), caseDir = join(base, 'd'.repeat(12), 'cases', CASE), tailCmd = 'seat#show widget v1\nError: object missing\nseat#\n';
      await mkdir(caseDir, { recursive: true });
      const rawSession = omitStep1 ? Array.from({ length: 750 }, (_, i) => `seat#noise filler ${String(i).padStart(3, '0')}`).join('\n') + '\n' + tailCmd : 'seat#widget init-beta\nok\n' + tailCmd;
      await writeFile(join(caseDir, 'dut0.txt'), rawSession.length > 12_000 ? rawSession.slice(-12_000) : rawSession, 'utf8');
      await writeFile(join(caseDir, 'log.txt'), `dispatched show widget v1\nError: object missing\n`, 'utf8');
      await writeFile(join(base, 'index.json'), JSON.stringify({ schema: 'device-returns@1', run: runId, jobs: [{ job: 'd'.repeat(64), verification_run: runId, rows: [{ item: OTHER, verdict: 'fail', execution_refused: [{ session: 'dut0.txt', prompt: 'seat#', command: 'forbidden other cmd', reply: ['other err'] }] }, { item: CASE, verdict: 'fail', log: join('d'.repeat(12), 'cases', CASE, 'log.txt'), sessions: { 'dut0.txt': join('d'.repeat(12), 'cases', CASE, 'dut0.txt') }, execution_refused: [{ session: 'dut0.txt', prompt: 'seat#', command: 'show widget v1', reply: ['Error: object missing'] }] }] }] }));
    };

    await makeReturns('ret-r1', 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', true);
    await makeReturns('ret-r2', 'run_01bbbbbbbbbbbbbbbbbbbbbbbb', false);
    await writeFile(join(workDir, 'ans-r1.txt'), `用例 ${OTHER} OTHER_CODE\n用例 ${CASE} SOME_GATE /slots/plan/0：门禁提示\n`, 'utf8');
    await writeFile(
      join(workDir, 'notes-r2.json'),
      JSON.stringify({
        cases: {
          [OTHER]: { judged: '另一个用例的归因', remedy: '不要泄露' },
          [CASE]: { judged: '疑似缺少前置创建对象', remedy: '先建对象再查询', evidence: 'Error: object missing' },
        },
      }),
    );

    const r2Brief = await buildTaskBrief({
      role: '脚本编写',
      caseRef: CASE,
      briefPath: 'run/briefs/00.md',
      outPath: 'plans-r2/00.json',
      round: 2,
      priorPlans: 'plans-r1/00.json',
      priorReturns: 'ret-r1',
      priorAnswers: 'ans-r1.txt',
      cwd: workDir,
      packRoot: packDir,
    });
    assert.match(r2Brief, /^# The plan of test case 990000000000000301, round 2\n/);
    assert.ok(r2Brief.includes('1  dut0.exec: widget init-alpha'));
    assert.ok(r2Brief.includes('The reply to step 1 is not in the record: dut0.txt came back without its beginning. Whether it was carried out is not known.'));
    assert.ok(r2Brief.includes('Error: object missing'));
    assert.ok(r2Brief.includes('SOME_GATE'));
    assert.ok(!r2Brief.includes('forbidden other cmd') && !r2Brief.includes('OTHER_CODE'));

    const r3Cli = spawnSync(
      process.execPath,
      [
        join(packDir, 'tools/task-brief.ts'),
        '--role',
        'write',
        '--case',
        CASE,
        '--brief',
        'run/briefs/00.md',
        '--out',
        'plans-r3/00.json',
        '--task-file',
        'briefs/r3-00.task.md',
        '--round',
        '3',
        '--prior-plans',
        'plans-r1/00.json,plans-r2/00.json',
        '--prior-returns',
        'ret-r1,ret-r2',
        '--prior-answers',
        'ans-r1.txt,-',
        '--prior-notes',
        '-,notes-r2.json',
      ],
      { cwd: workDir, encoding: 'utf8' },
    );
    assert.equal(r3Cli.status, 0, r3Cli.stderr);
    assert.ok(r3Cli.stdout.includes(join('briefs', 'r3-00.task.md')));
    assert.ok(r3Cli.stdout.includes('round 3'));
    assert.ok(!r3Cli.stdout.includes('widget init-alpha') && !r3Cli.stdout.includes('先建对象再查询'));
    assert.ok(r3Cli.stdout.length <= 500);
    const r3TaskText = await readFile(join(workDir, 'briefs/r3-00.task.md'), 'utf8');
    assert.match(r3TaskText, /^# The plan of test case 990000000000000301, round 3\n/m);
    assert.ok(r3TaskText.includes('1  dut0.exec: widget init-beta') && !r3TaskText.includes('widget init-alpha'), 'the last run whole, the one before it in a line that names its plan');
    assert.match(r3TaskText, /^- Round 1: fail.* \[plan plans-r1\/00\.json, log /m);
    assert.ok(r3TaskText.includes('An analysis that names no round says, unconfirmed as well: 疑似缺少前置创建对象 / 先建对象再查询'));
    assert.ok(!r3TaskText.includes('What an analysis says of this run'));
    assert.ok(!r3TaskText.includes('另一个用例的归因'));

    await writeLookupDownload(join(workDir, 'run'), lookupFixture());
    const byRun = await buildTaskBrief({
      role: 'attribution',
      caseRef: CASE,
      briefPath: join('ret-r2', 'd'.repeat(12), 'cases', CASE, 'log.txt'),
      outPath: 'notes-r3/00.json',
      round: 2,
      runDir: 'run',
      priorPlans: 'plans-r2/00.json',
      priorReturns: 'ret-r2',
      cwd: workDir,
      packRoot: packDir,
    });
    assert.match(byRun, /^# Why test case 990000000000000301 failed in round 2 of at most 3\n/);
    assert.match(byRun, /- The locked build is Rel_ORBIT_1 \(orbit 1\.0\)\./);
    assert.ok(!r3TaskText.includes('The locked build is'), 'a writer is not told it');

    await assert.rejects(
      buildTaskBrief({
        role: 'write',
        caseRef: CASE,
        briefPath: 'run/briefs/00.md',
        outPath: 'plans-r2/00.json',
        round: 2,
        cwd: workDir,
        packRoot: packDir,
      }),
      /cannot dispatch without history/,
    );

    await assert.rejects(
      buildTaskBrief({
        role: '保真核对',
        caseRef: CASE,
        briefPath: 'audit/00.brief.json',
        outPath: 'audit/00.verdict.json',
        round: 2,
        priorReturns: 'ret-r1',
        cwd: workDir,
        packRoot: packDir,
      }),
      /runs blind/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a rework task reads the previous plan with its length placeholders: its steps are still found in what the device printed, and the plan is said by the placeholders', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-placeholders-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'skill'))), workDir = join(root, 'work');
    await mkdir(workDir);
    await writeFile(join(workDir, 'scope.md'), '只测试 301 这一条合成用例。', 'utf8');
    const CASE = '990000000000000301', sent = expandText('{{domain:200|pfx|sfx}}').text;
    const written = JSON.stringify({
      item: `case-${CASE}`, handling: 'handled',
      slots: { plan: [{ text: '合成自动化用例', quotes: [{ reference: `src:${'2'.repeat(64)}/kityminder@1/n/e1`, text: '期望命中' }], data: { bucket: 'bed-a', blocks: [], replacements: [], steps: [
        { object: 'dut0', method: 'exec', args: ['widget host {{domain:200|pfx|sfx}}'], keywords: {}, description: '设置' },
        { object: 'dut0', method: 'exec', args: ['show widget host'], keywords: {}, description: '查询' },
      ], expects: [{ text: '期望命中', quote: { reference: `src:${'2'.repeat(64)}/kityminder@1/n/e1`, text: '期望命中' }, after: 2 }] } }] },
    }, null, 1) + '\n';
    await mkdir(join(workDir, 'run', 'items'), { recursive: true }); await mkdir(join(workDir, 'run', 'briefs'), { recursive: true });
    await writeFile(join(workDir, 'run', 'briefs', '00.md'), '# 编写简报 00\n', 'utf8');
    await writeFile(join(workDir, 'run', 'items', '00.json'), JSON.stringify({ id: `case-${CASE}`, fields: { autoid: CASE, title: '合成 301' } }));
    await mkdir(join(workDir, 'prior-plans')); await writeFile(join(workDir, 'prior-plans', '00.json'), written);
    const caseDir = join(workDir, 'returns-1', 'd'.repeat(12), 'cases', CASE);
    await mkdir(caseDir, { recursive: true });
    await writeFile(join(caseDir, 'dut0.txt'), `seat#widget host ${sent}\nError: name too long\nseat#show widget host\nHost: none\nseat#\n`, 'utf8');
    await writeFile(join(caseDir, 'log.txt'), `dispatched widget host ${sent}\nError: name too long\n`, 'utf8');
    await writeFile(join(workDir, 'returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', jobs: [{ job: 'd'.repeat(64), verification_run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', rows: [{ item: CASE, verdict: 'fail', log: join('d'.repeat(12), 'cases', CASE, 'log.txt'), sessions: { 'dut0.txt': join('d'.repeat(12), 'cases', CASE, 'dut0.txt') }, execution_refused: [{ session: 'dut0.txt', prompt: 'seat#', command: `widget host ${sent}`, reply: ['Error: name too long'] }] }] }] }));
    const brief = await buildTaskBrief({ role: '脚本编写', caseRef: CASE, briefPath: 'run/briefs/00.md', outPath: 'plans/00.json', round: 2, priorPlans: 'prior-plans/00.json', priorReturns: 'returns-1', cwd: workDir, packRoot: packDir });
    assert.ok(brief.includes('- The device refused: seat# widget host {{domain:200|pfx|sfx}} (it said Error: name too long)'), 'the device words are all there');
    assert.ok(brief.includes('\n1  dut0.exec: widget host {{domain:200|pfx|sfx}}\n    | Error: name too long\n2  dut0.exec: show widget host\n    | Host: none\n'), brief);
    assert.ok(!brief.includes(sent), 'the long name is not given out to be copied');
    assert.ok(!brief.includes('from different runs'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('dry-run fixes: D1 multi-line answer, D3 submission rejection, D6 unrecorded notes, D8 unified task-brief with failureMarkers, D9 scope partition', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-task-dryrun-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'skill')));
    await withRecordPage(root);
    const workDir = join(root, 'work');
    const CASE_A = '990000000000000401';
    const CASE_B = '990000000000000402';
    const ROOT = 'c'.repeat(64);
    const REF_K = `tree:${ROOT}/commands/widget@${'d'.repeat(64)}`;
    const REF_Q = `src:${'e'.repeat(64)}/kityminder@1/n/1`;

    await mkdir(join(workDir, 'run', 'items'), { recursive: true });
    await mkdir(join(workDir, 'run', 'briefs'), { recursive: true });
    await mkdir(join(workDir, 'run', 'knowledge'), { recursive: true });
    await mkdir(join(workDir, 'run', 'sources'), { recursive: true });

    await writeFile(
      join(workDir, 'scope.md'),
      [
        '# 使用者原话，由主会话记录',
        '',
        '## 全局说明',
        '所有用例均须从同构建手册查清语法。',
        '',
        `## ${CASE_A}（只测 A）`,
        '### A 专属细节',
        'A 要求校验 RSA 状态。',
        '',
        `## ${CASE_B}（只测 B）`,
        'B 专属秘密：切勿在 A 中泄漏 B 的 ECDSA。',
      ].join('\n'),
      'utf8',
    );

    const itemA = {
      id: 'doc-4:c-1',
      fields: {
        autoid: CASE_A,
        title: '用例A',
        recomposition: {
          record: {
            schema: 'recompose-record@2',
            test_case_identifier: { id: 'doc-4:c-1', node: 'c-1' },
            traceability: { source_atoms: [{ id: 'a1', kind: 'expect', text: '返回正确结果', quote_ref: REF_Q }] },
            test_inputs: { actions: [] },
            preconditions: [],
            open_issues: [],
          },
        },
      },
    };
    const itemB = {
      id: 'doc-4:c-2',
      fields: { autoid: CASE_B, title: '用例B' },
    };
    await writeFile(join(workDir, 'run', 'items', '00.json'), JSON.stringify(itemA));
    await writeFile(join(workDir, 'run', 'items', '01.json'), JSON.stringify(itemB));
    await writeFile(join(workDir, 'run', 'briefs', '00.md'), '# 静态编写简报 00\n');
    await writeFile(join(workDir, 'run', 'knowledge', 'nodes.jsonl'), JSON.stringify({
      schema: 'run-knowledge@1',
      root: ROOT,
      composition: null,
      nodes: 1,
      entries: 1,
    }) + '\n' + JSON.stringify({
      path: '/commands/widget',
      children: [],
      entries: [{ reference: REF_K, statement: 'widget <mode:string>', data: { parameter: { name: 'mode', commands: ['widget'] } } }],
    }) + '\n');
    await writeFile(join(workDir, 'run', 'knowledge', 'commands.txt'), '');
    await writeFile(join(workDir, 'run', 'knowledge', 'manual.txt'), '');
    await writeFile(join(workDir, 'run', 'run.json'), JSON.stringify({
      run: 'run_01cccccccccccccccccccccccc',
      product: 'famx',
      version: '1.0.0',
      build: '1.0.0-b1',
      groups: [{ kind: 'case-compile', profile: { bed: 'bed-a' } }],
    }));
    const contractWithMarker = structuredClone(CONTRACT_DOC) as Record<string, unknown>;
    contractWithMarker.exec_failure_markers = {
      source: 'runner-exec-markers.py',
      sha256: 'e'.repeat(64),
      lines: ['CUSTOM_MARKER_FAIL'],
    };
    await writeFile(join(workDir, 'run', 'sources', 'contract.json'), JSON.stringify(signTypedRuntime(contractWithMarker)));
    await writeFile(join(workDir, 'run', 'sources.json'), JSON.stringify([
      { slot: 'contract', file: 'sources/contract.json', reference: 'src:' + createHash('sha256').update(await readFile(join(workDir, 'run', 'sources', 'contract.json'))).digest('hex') },
    ]));

    await writeFile(join(workDir, 'submission.json'), JSON.stringify({ items: [{ item: CASE_A }] }));
    await writeFile(
      join(workDir, 'ans-multiline.txt'),
      [
        `受理报告：用例 ${CASE_A} INVALID_PARAM /slots/plan/0/data/steps/0`,
        '供模型引用',
        JSON.stringify({
          call_result: 'partial',
          original_cases: [
            { id: 'doc-4:c-1', autoid: CASE_A, raw: 'P'.repeat(600_000) },
            { id: 'doc-4:c-2', autoid: CASE_B, raw: 'P'.repeat(600_000) },
          ],
          errors: [
            { item: CASE_B, code: 'B_ERR', message: '不应泄露的B错误', fix: 'none' },
            { item: CASE_A, code: 'INVALID_PARAM', pointer: '/slots/plan/0/data/steps/0', message: '参数非法', fix: '修正参数' },
          ],
        }),
      ].join('\n'),
    );
    await writeFile(
      join(workDir, 'notes-unrecorded.json'),
      JSON.stringify({ cases: { [CASE_A]: { judged: '仅有未记录轮次归因', remedy: '按参数说明重改' } } }),
    );

    await assert.rejects(
      buildTaskBrief({
        role: '脚本编写',
        caseRef: CASE_A,
        briefPath: 'run/briefs/00.md',
        outPath: 'plans/00.json',
        round: 2,
        priorPlans: 'submission.json',
        cwd: workDir,
        packRoot: packDir,
      }),
      /submission\.json/,
    );
    await assert.rejects(
      buildTaskBrief({
        role: '脚本编写',
        caseRef: CASE_A,
        briefPath: 'run/briefs/00.md',
        outPath: 'plans/00.json',
        round: 2,
        priorAnswers: 'submission.json',
        cwd: workDir,
        packRoot: packDir,
      }),
      /submission\.json/,
    );

    const r2OnlyNote = await buildTaskBrief({
      role: '脚本编写',
      caseRef: CASE_A,
      briefPath: 'run/briefs/00.md',
      outPath: 'plans/00.json',
      round: 2,
      priorNotes: 'notes-unrecorded.json',
      cwd: workDir,
      packRoot: packDir,
    });
    assert.ok(r2OnlyNote.includes('## An analysis of an earlier run\nAn analysis that names no round says, unconfirmed as well: '));
    assert.ok(!r2OnlyNote.includes('## The last'));
    assert.ok(r2OnlyNote.includes('所有用例均须从同构建手册查清语法'));
    assert.ok(r2OnlyNote.includes('A 要求校验 RSA 状态'));
    assert.ok(!r2OnlyNote.includes('B 专属秘密'));
    assert.ok(r2OnlyNote.includes('- a1, step: 返回正确结果'));

    const mkPlanFile = (rel: string, arg: string) => writeFile(join(workDir, rel), JSON.stringify({
      item: CASE_A,
      handling: 'handled',
      slots: { plan: [{ text: 'p', quotes: [], data: { bucket: 'bed-a', blocks: [], replacements: [], steps: [{ object: 'dut0', method: 'exec', args: [`widget ${arg}`], keywords: {} }], expects: [] } }] },
    }));
    await mkPlanFile('p1.json', 'a');
    await mkPlanFile('p2.json', 'b');
    const mkCustomMarkerRet = async (dir: string, runId: string, cmd: string) => {
      await mkdir(join(workDir, dir, 'cases', CASE_A), { recursive: true });
      await writeFile(join(workDir, dir, 'cases', CASE_A, 'dut0.txt'), `demo#${cmd}\nok\ndemo#\n`);
      await writeFile(join(workDir, dir, 'cases', CASE_A, 'log.txt'), `${cmd} done\nCUSTOM_MARKER_FAIL id: 901\n`);
      await writeFile(join(workDir, dir, 'index.json'), JSON.stringify({
        schema: 'device-returns@1',
        run: runId,
        jobs: [{
          job: 'a'.repeat(64),
          verification_run: runId,
          rows: [{
            item: CASE_A,
            verdict: 'fail',
            log: join('cases', CASE_A, 'log.txt'),
            sessions: { 'dut0.txt': join('cases', CASE_A, 'dut0.txt') },
          }],
        }],
      }));
    };
    await mkCustomMarkerRet('r1', 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', 'widget a');
    await mkCustomMarkerRet('r2', 'run_01bbbbbbbbbbbbbbbbbbbbbbbb', 'widget b');

    const r3Unified = await buildTaskBrief({
      role: '脚本编写',
      caseRef: CASE_A,
      briefPath: 'run/briefs/00.md',
      outPath: 'plans-r3/00.json',
      round: 3,
      runDir: 'run',
      itemPath: 'run/items/00.json',
      priorPlans: 'p1.json,p2.json',
      priorReturns: 'r1,r2',
      priorAnswers: 'ans-multiline.txt,-',
      cwd: workDir,
      packRoot: packDir,
    });
    assert.ok(r3Unified.length < 80_000, `D1: multi-line 1.2MB answer must not bloat brief (got ${r3Unified.length})`);
    assert.ok(r3Unified.includes('INVALID_PARAM'));
    assert.ok(!r3Unified.includes('## Verified source files'), 'a writer is given what it needs of them');
    const analyst = await buildTaskBrief({ role: 'attribution', caseRef: CASE_A, briefPath: join('r2', 'cases', CASE_A, 'log.txt'), outPath: 'notes-r2/00.json', round: 2, runDir: 'run', itemPath: 'run/items/00.json', priorPlans: 'p1.json', priorReturns: 'r1', cwd: workDir, packRoot: packDir });
    assert.ok(analyst.includes('A 要求校验 RSA 状态') && !analyst.includes('B 专属秘密'), 'an analyst has the words of the user on its case, and no others');
    assert.match(analyst, /- A line that counts as a failure: log\.txt: CUSTOM_MARKER_FAIL id: 901/, 'the markers of the contract are looked for in the log of the run too');
    assert.ok(!r3Unified.includes('run/contract.json'));
    assert.ok(!r3Unified.includes('B_ERR') && !r3Unified.includes('PPPPPP'));
    assert.match(r3Unified, /- A line that counts as a failure: log\.txt: CUSTOM_MARKER_FAIL id: 901/, 'the markers of the contract are looked for in the log');
    // A compile that goes on under a new pack has rounds of the earlier pack behind it: the brief and the history count the same rounds.
    const thirdOf = (roundLimit: string) => buildTaskBrief({ role: 'write', caseRef: CASE_A, briefPath: 'run/briefs/00.md', outPath: 'plans-r3/00.json', round: 3, roundLimit, runDir: 'run', itemPath: 'run/items/00.json', priorPlans: 'p1.json,p2.json', priorReturns: 'r1,r2', cwd: workDir, packRoot: packDir });
    const later = await thirdOf('5');
    for (const text of [later, r3Unified]) assert.match(text, /^# .*, round 3\n/);

    const recAll = await buildTaskBrief({
      role: '用例重组',
      caseRef: 'all',
      briefPath: 'run/items/00.json',
      outPath: 'rec.json',
      cwd: workDir,
      packRoot: packDir,
    });
    assert.ok(recAll.includes('A 要求校验 RSA 状态') && recAll.includes('B 专属秘密'));

    await writeFile(join(workDir, 'scope-en-heading.md'), `# User verbatim scope (recorded by main session)\nGlobal rule for all cases.\n\n## ${CASE_B} (B only)\nB secret only\n`, 'utf8');
    const enScopeBrief = await buildTaskBrief({
      role: 'write',
      caseRef: CASE_A,
      briefPath: 'run/briefs/00.md',
      outPath: 'plans/00.json',
      scopePath: 'scope-en-heading.md',
      cwd: workDir,
      packRoot: packDir,
    });
    assert.ok(enScopeBrief.includes('Global rule for all cases.') && !enScopeBrief.includes('B secret only'));

    await writeFile(join(workDir, 'scope-zh-heading.md'), `# 用户原话\n全局规则原文。\n\n## ${CASE_B}（仅B）\nB 专属内容\n`, 'utf8');
    const zhScopeBrief = await buildTaskBrief({
      role: 'write',
      caseRef: CASE_A,
      briefPath: 'run/briefs/00.md',
      outPath: 'plans/00.json',
      scopePath: 'scope-zh-heading.md',
      cwd: workDir,
      packRoot: packDir,
    });
    assert.ok(zhScopeBrief.includes('全局规则原文。') && !zhScopeBrief.includes('B 专属内容'));

    await writeFile(join(workDir, 'scope-other-only.md'), `# 使用者原话\n\n## ${CASE_B}（仅B）\n只写B的内容\n`, 'utf8');
    await assert.rejects(
      buildTaskBrief({
        role: '脚本编写',
        caseRef: CASE_A,
        briefPath: 'run/briefs/00.md',
        outPath: 'plans/00.json',
        scopePath: 'scope-other-only.md',
        cwd: workDir,
        packRoot: packDir,
      }),
      /no section for 990000000000000401/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('every option of a single task reaches the builder, whoever calls it', () => {
  const { batch: _b, 'task-dir': _t, 'out-dir': _o, ...single } = TASK_OPTIONS, argv = Object.keys(single).flatMap((name) => [`--${name}`, `value of ${name}`]);
  assert.deepEqual(new Set(Object.values(taskOptions(argv))), new Set(Object.keys(single).map((name) => `value of ${name}`)));
  assert.throws(() => taskOptions(['--role', 'write', '--case', 'x']), /Missing --brief, --out, --task-file/);
});

test('task-brief --help and -h return 0 with complete usage, and missing --brief lists actual sibling files before dispatch', async () => {
  for (const flag of ['--help', '-h'] as const) {
    const out: string[] = [], err: string[] = [];
    const stdout = process.stdout.write.bind(process.stdout), stderr = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((chunk: string | Uint8Array) => { out.push(String(chunk)); return true; }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: string | Uint8Array) => { err.push(String(chunk)); return true; }) as typeof process.stderr.write;
    let code = -1;
    try { code = await main([flag]); } finally { process.stdout.write = stdout; process.stderr.write = stderr; }
    assert.equal(code, 0, `${flag}: stderr=${err.join('')}`);
    assert.equal(err.join(''), '');
    const help = out.join('');
    assert.match(help, /--role/);
    assert.match(help, /--brief/);
    assert.match(help, /--out/);
    assert.match(help, /recompose/);
    assert.match(help, /write/);
    assert.match(help, /fidelity/);
    assert.match(help, /attribution/);
  }

  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-exists-'));
  try {
    await writeFile(join(root, 'scope.md'), '全部合成用例\n', 'utf8');
    await mkdir(join(root, 'plan_run', 'briefs'), { recursive: true });
    await writeFile(join(root, 'plan_run', 'briefs', '0.md'), '# 0\n', 'utf8');
    await writeFile(join(root, 'plan_run', 'briefs', '1.md'), '# 1\n', 'utf8');
    await mkdir(join(root, 'plans'), { recursive: true });

    await assert.rejects(
      () => buildTaskBrief({
        role: '脚本编写',
        caseRef: '990000000000000101',
        briefPath: 'plan_run/briefs/00.md',
        outPath: 'plans/00.json',
        cwd: root,
      }),
      (error: Error) => error instanceof CallFailure && error.category === 'not_found' && /^--brief file not found/.test(error.message) && /0\.md/.test(error.message) && /1\.md/.test(error.message),
    );

    await assert.rejects(
      () => buildTaskBrief({
        role: '脚本编写',
        caseRef: '990000000000000101',
        briefPath: 'plan_run/briefs/0.md',
        outPath: 'plans',
        cwd: root,
      }),
      (error: Error) => /--out/.test(error.message) && (/directory/.test(error.message) || /\.json/.test(error.message)),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('writeTaskBrief wraps explanatory prose below 1600 chars, preserves the words of the user byte for byte with shifted 1-based line disclosure, and prints only a short stdout notice', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-file-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'skill')));
    const workDir = join(root, 'work');
    await mkdir(workDir);

    const CASE = '990000000000000401';
    const longScopeLine = `原始范围逐字保留_${'S'.repeat(2100)}_结尾`;
    const secretScopeSnippet = '机密范围原文绝对禁止出现在标准输出短提示中';
    await writeFile(join(workDir, 'scope.md'), `${secretScopeSnippet}\n${longScopeLine}\n`, 'utf8');
    await mkdir(join(workDir, 'briefs'), { recursive: true });
    await writeFile(join(workDir, 'briefs', '0.md'), '# 合成编写简报\n', 'utf8');
    await mkdir(join(workDir, 'plans'), { recursive: true });

    const planDoc = {
      item: CASE,
      handling: 'handled',
      slots: {
        plan: [
          {
            text: '合成自动化用例',
            quotes: [{ reference: `src:${'3'.repeat(64)}/kityminder@1/n/e1`, text: '期望' }],
            data: {
              bucket: 'bed-a',
              blocks: [],
              replacements: [],
              steps: [
                { object: 'dut0', method: 'exec', args: ['show health status'], keywords: {}, description: '检查' },
              ],
              expects: [{ after: 0, text: '期望', mode: 'substring', pattern: 'status=ok' }],
            },
          },
        ],
      },
    };
    await writeFile(join(workDir, 'plan-r1.json'), JSON.stringify(planDoc), 'utf8');

    const exactDevice5000 = 'X'.repeat(5000);
    const r1CaseDir = join(workDir, 'r1-returns', 'e'.repeat(12), 'cases', CASE);
    await mkdir(r1CaseDir, { recursive: true });
    await writeFile(
      join(r1CaseDir, 'dut0.txt'),
      `seat#show health status\n${exactDevice5000}\nError: object missing\nseat#\n`,
      'utf8',
    );
    await writeFile(
      join(r1CaseDir, 'log.txt'),
      'dispatched show health status\nError: object missing\n',
      'utf8',
    );
    await writeFile(
      join(workDir, 'r1-returns', 'index.json'),
      JSON.stringify({
        schema: 'device-returns@1',
        run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa',
        jobs: [
          {
            job: 'e'.repeat(64),
            verification_run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa',
            rows: [
              {
                item: CASE,
                verdict: 'fail',
                log: join('e'.repeat(12), 'cases', CASE, 'log.txt'),
                sessions: { 'dut0.txt': join('e'.repeat(12), 'cases', CASE, 'dut0.txt') },
                execution_refused: [{ session: 'dut0.txt', prompt: 'seat#', command: 'show health status', reply: ['Error: object missing'] }],
              },
            ],
          },
        ],
      }),
      'utf8',
    );

    const longEvidenceQuote = `Q_${'E'.repeat(1900)}_QUOTE`;
    const longJudged = `分析结论_${'解'.repeat(2400)}_结论末`;
    const longRemedy = `修复建议_${'建'.repeat(2300)}_建议末`;
    const longNote = `本轮说明_${'说'.repeat(2500)}_说明末`;
    await writeFile(
      join(workDir, 'notes-r1.json'),
      JSON.stringify({
        cases: {
          [CASE]: {
            round: 1,
            confidence: 'hypothesis',
            judged: longJudged,
            remedy: longRemedy,
            evidence: longEvidenceQuote,
          },
        },
      }),
      'utf8',
    );

    const written = await writeTaskBrief({
      role: '脚本编写',
      caseRef: CASE,
      briefPath: 'briefs/0.md',
      outPath: 'plans/0.json',
      taskFilePath: 'briefs/0.task.md',
      note: longNote,
      round: 2,
      priorPlans: 'plan-r1.json',
      priorReturns: 'r1-returns',
      priorNotes: 'notes-r1.json',
      cwd: workDir,
      packRoot: packDir,
    });

    const onDisk = await readFile(join(workDir, 'briefs', '0.task.md'), 'utf8');
    assert.equal(onDisk, written.brief);
    const diskLines = onDisk.slice(0, -1).split('\n');
    assert.equal(diskLines.length, written.lineCount);

    for (const prefix of ['本轮说明_', '- 分析结论_', '- It proposes: ']) {
      const idx = diskLines.findIndex((line) => line.startsWith(prefix));
      assert.ok(idx >= 0, `missing ${prefix}`);
      assert.ok(diskLines[idx]!.length <= PROSE_WRAP_MAX_CHARS, `${prefix} exceeded wrap cap`);
      assert.ok(diskLines[idx + 1]?.startsWith('  '), `${prefix} did not wrap onto continuation line`);
      assert.ok(diskLines[idx + 1]!.length <= PROSE_WRAP_MAX_CHARS);
    }

    assert.equal(written.longLines.length, 1, `longLines=${JSON.stringify(written.longLines)} briefLen=${written.brief.length}`);
    assert.ok(diskLines.some((line) => /^ {4}\| X{260}\.\.\. \(the line goes on\)$/.test(line)), 'a line of the device is told by its beginning; the file is named');
    assert.ok(!onDisk.includes(longEvidenceQuote), 'the output itself stands above the analysis');
    for (const [label, expectedVerbatim] of [['scope', longScopeLine]] as const) {
      assert.ok(expectedVerbatim.length > VERBATIM_LINE_DISCLOSURE_THRESHOLD, label);
      const exactIdx = diskLines.indexOf(expectedVerbatim);
      assert.ok(exactIdx >= 0, `${label}: verbatim line of length ${expectedVerbatim.length} was altered or wrapped`);
      assert.ok(
        written.longLines.some((entry) => entry.line === exactIdx + 1 && entry.length === expectedVerbatim.length && diskLines[entry.line - 1] === expectedVerbatim),
        `${label}: disclosure header missed shifted 1-based line ${exactIdx + 1}`,
      );
      assert.ok(onDisk.includes(`- Line ${exactIdx + 1} (${expectedVerbatim.length} chars)`));
    }

    assert.ok(written.dispatchPrompt.length <= 500, `dispatchPrompt too long: ${written.dispatchPrompt.length}`);
    assert.ok(!written.dispatchPrompt.includes("已知缺陷"));
    assert.ok(written.dispatchPrompt.includes('subagent_type="case-compile:compile-writer"'));
    assert.ok(!written.dispatchPrompt.includes('general-purpose'));
    assert.ok(!written.dispatchPrompt.includes('Circle 1.17.0'));
    assert.ok(written.dispatchPrompt.includes(join('briefs', '0.task.md')));
    assert.ok(written.dispatchPrompt.includes(`(${written.lineCount} lines`));
    assert.ok(written.dispatchPrompt.includes(join('plans', '0.json')));
    assert.ok(written.dispatchPrompt.includes('read_file'));
    assert.ok(!written.dispatchPrompt.includes(secretScopeSnippet));
    assert.ok(!written.dispatchPrompt.includes('机密'));
    assert.ok(!written.dispatchPrompt.includes('解解解'));
    assert.ok(!written.dispatchPrompt.includes('XXXX'));

    await assert.rejects(
      () => writeTaskBrief({
        role: '脚本编写',
        caseRef: CASE,
        briefPath: 'briefs/0.md',
        outPath: 'plans/0.json',
        taskFilePath: 'plans/0.task.json',
        cwd: workDir,
        packRoot: packDir,
      }),
      /requires a \.md file path/,
    );
    await assert.rejects(
      () => writeTaskBrief({
        role: '脚本编写',
        caseRef: CASE,
        briefPath: 'briefs/0.md',
        outPath: 'plans/0.json',
        taskFilePath: 'scope.md',
        cwd: workDir,
        packRoot: packDir,
      }),
      /cannot collide with brief, scope, or output path/,
    );
    const toolPath = join(packDir, 'tools', 'task-brief.ts');
    const cli = spawnSync(
      process.execPath,
      [
        toolPath,
        '--role', '脚本编写',
        '--case', CASE,
        '--brief', 'briefs/0.md',
        '--out', 'plans/0.json',
        '--task-file', 'briefs/cli-task.md',
      ],
      { cwd: workDir, encoding: 'utf8' },
    );
    assert.equal(cli.status, 0, cli.stderr);
    assert.equal(cli.stderr, '');
    assert.ok(cli.stdout.trim().length <= 500);
    assert.ok(cli.stdout.includes(join('briefs', 'cli-task.md')));
    assert.ok(!cli.stdout.includes(secretScopeSnippet));
    const cliWritten = await readFile(join(workDir, 'briefs', 'cli-task.md'), 'utf8');
    assert.ok(cliWritten.includes(secretScopeSnippet));
    assert.ok(cliWritten.includes(longScopeLine));
    try {
      await symlink(join(workDir, 'briefs', '0.md'), join(workDir, 'briefs', 'link.md'));
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
        t.skip('creating a file symlink needs Windows Developer Mode or elevation');
        return;
      }
      throw error;
    }
    await assert.rejects(
      () => writeTaskBrief({
        role: '脚本编写',
        caseRef: CASE,
        briefPath: 'briefs/0.md',
        outPath: 'plans/0.json',
        taskFilePath: 'briefs/link.md',
        cwd: workDir,
        packRoot: packDir,
      }),
      /symlink/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('task-brief dispatches named roles using workspace paths and supports batches without repeating installed instructions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-batch-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'skill')));
    const workDir = join(root, 'work');
    await mkdir(join(workDir, 'briefs'), { recursive: true });
    await mkdir(join(workDir, 'audit'), { recursive: true });
    await writeFile(join(workDir, 'scope.md'), '仅重测批内 00、01 两条用例。\n', 'utf8');
    await writeFile(join(workDir, 'briefs', '00.md'), '# 用例 00 编写简报\n', 'utf8');
    await writeFile(join(workDir, 'briefs', '01.md'), '# 用例 01 编写简报\n', 'utf8');
    await writeFile(join(workDir, 'audit', '00.aaaaaaaa.brief.json'), JSON.stringify({ schema: 'fidelity-brief@1', item: 'doc:0', brief_sha256: 'a'.repeat(64) }), 'utf8');
    await writeFile(join(workDir, 'audit', '01.bbbbbbbb.brief.json'), JSON.stringify({ schema: 'fidelity-brief@1', item: 'doc:1', brief_sha256: 'b'.repeat(64) }), 'utf8');
    await writeFile(
      join(workDir, 'batch-plan.json'),
      JSON.stringify([
        { case: '100000000000000000', brief: 'briefs/00.md', out: 'plans/00.json', task_file: 'briefs/00.task.md' },
        { case: '100000000000000001', brief: 'briefs/01.md', out: 'plans/01.json', task_file: 'briefs/01.task.md', note: '按新配置核对' },
      ]),
      'utf8',
    );

    const toolPath = join(packDir, 'tools', 'task-brief.ts');
    const singleRun = spawnSync(
      process.execPath,
      [toolPath, '--role', '脚本编写', '--case', '100000000000000000', '--brief', 'briefs/00.md', '--out', 'plans/00.json', '--task-file', 'briefs/single.task.md'],
      { cwd: workDir, encoding: 'utf8' },
    );
    assert.equal(singleRun.status, 0, singleRun.stderr);
    assert.ok(singleRun.stdout.length <= 500);
    assert.ok(!singleRun.stdout.includes('Skill directory'), 'dispatch prompt paths use only the workspace base');

    const batchPlan = spawnSync(
      process.execPath,
      [toolPath, '--role', '脚本编写', '--batch', 'batch-plan.json'],
      { cwd: workDir, encoding: 'utf8' },
    );
    assert.equal(batchPlan.status, 0, batchPlan.stderr);
    const planSummary = JSON.parse(batchPlan.stdout);
    assert.equal(planSummary.schema, 'task-brief-batch@1');
    assert.equal(planSummary.written, 2);
    assert.equal(planSummary.tasks.length, 2);
    assert.ok((await readFile(join(workDir, 'briefs', '01.task.md'), 'utf8')).includes('按新配置核对'));

    const batchFidelity = spawnSync(
      process.execPath,
      [toolPath, '--role', '保真核对', '--batch', 'audit', '--task-dir', 'audit-tasks'],
      { cwd: workDir, encoding: 'utf8' },
    );
    assert.equal(batchFidelity.status, 0, batchFidelity.stderr);
    const fidSummary = JSON.parse(batchFidelity.stdout);
    assert.equal(fidSummary.written, 2);
    const auditTask = await readFile(join(workDir, 'audit-tasks', '00.aaaaaaaa.task.md'), 'utf8');
    assert.ok(auditTask.includes('fidelity-auditor'));
    // A writer keeps its programs in files beside the plan: what it is told to write is not one file alone, as it is for the other roles.
    const beside = 'and the files beside it that it names';
    assert.ok(singleRun.stdout.includes(beside), singleRun.stdout);
    assert.ok(!auditTask.includes(beside));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('authoring, recomposition and attribution rules allow sourced preconditions, drop falsified hypotheses and keep the missing-data cause narrow', async () => {
  const skill = await readFile(new URL('../SKILL.md', import.meta.url), 'utf8');
  const recomposeSkill = await readFile(new URL('../recompose/SKILL.md', import.meta.url), 'utf8');
  const deliveryDoc = await readFile(new URL('./delivery.md', import.meta.url), 'utf8');
  const roleByKey = (key: string) => renderAgentDefinition(SUBAGENT_ROLES.find((r) => r.key === key)!);
  const recomposer = roleByKey('recompose');
  const writer = roleByKey('plan');
  const attributor = roleByKey('attribute');

  assert.ok(skill.length <= 9630, `SKILL.md length ${skill.length} exceeds 9630`);
  assert.ok(writer.includes('What the steps need and the author does not say is set up before them') && writer.includes('precondition_locator'));
  assert.ok(writer.includes('Where the case is about something that is missing, it stays missing'));
  const recordPage = await readFile(new URL('../recompose/tools/record-file.md', import.meta.url), 'utf8');
  assert.ok(recordPage.includes('adds no aim of its own') && recordPage.includes('no row where the case tests that it is absent'));

  for (const [label, text] of [['compile-writer', writer], ['SKILL.md', skill]] as const) {
    assert.equal(text.includes(['作者没写的对象或动作','不自己加'].join('')), false, `${label} still has unqualified blocker`);
    assert.equal(text.includes('不能加原始用例没写的对象或动作'), false, `${label} still has unqualified blocker`);
  }

  assert.ok(/falsif/i.test(deliveryDoc));
  for (const [label, text] of [['failure-attributor', attributor], ['delivery.md', deliveryDoc]] as const) {
    assert.ok(text.includes('缺资料'), `${label} missing 缺资料 narrow rule`);
    // Two analysts had the right cause from the specification and from the output of another case, and dropped it: a manual entry alone counted as a ground.
    assert.ok(/manual with its examples[^.]*the bound specification[^.]* or [^.]*device/.test(text), `${label} leaves out a ground`);
  }
  assert.ok(attributor.includes('Where the next plan cannot test it, and after the last round, `remedy` says how the user can test it.'));
  assert.ok(attributor.includes('`data_gap`: a fact is missing from the grounds, the environment or the author, and no plan can bring it.'));
  // Each code is explained in one place. Where the manual is silent on what the author expects, two of them fitted before.
  for (const code of ATTRIBUTION) assert.ok(attributor.includes(`- \`${code}\`: `) || attributor.includes(`: \`${code}\`, with `), code);
  assert.ok(attributor.includes('They say otherwise: `author_input`, with `author_conflict`. They say the same as the author, or nothing of it: `target_side`, with `defect_candidate`.'));
  // An analyst asked for a comparison with a second configuration, the auditor refused what no source states, and the round went to waste.
  assert.ok(attributor.includes('add a setting that the manual or its examples ask for, and add steps that only read or that run on a test host') && attributor.includes('It adds no other configuration of the device: a comparison that needs one goes to the user.'));
  // What an analyst read before its first step had grown to 6,900 characters.
  assert.ok(attributor.length <= 4700, `role of ${attributor.length} characters`);
  assert.ok(!skill.includes('仅缺工作簿') && !skill.includes('工作簿一致'));
  assert.ok(deliveryDoc.includes('keep fixing and re-testing even on the last remaining round'));
  assert.ok(!/4th round|all 3 rounds/.test(deliveryDoc), 'the limit stands in the task file');
  assert.ok(!writer.includes('130 条') && !recomposeSkill.includes('130 条'));
  // What a record holds stands on one page. The role and the skill send there, and neither says it again.
  for (const text of [recomposer, recomposeSkill]) for (const field of ['adapted', 'parameter_bindings', 'missing_prerequisite', 'execution_context']) assert.ok(!text.includes('`' + field), field);
  assert.ok(recomposer.includes('the page on the record') && recomposeSkill.includes('`tools/record-file.md` of this skill'));
  // 3.39.0 gave a recomposer 24,000 characters before its first step, and 29 % of its thinking went into rules that contradicted each other.
  assert.ok(recomposer.length + recordPage.length <= 8600, String(recomposer.length + recordPage.length));
});


test('attribution instructions disclose marker observations and consume generated reason labels', () => {
  const body = resolveSubagentRole('attribute')!.body;
  for (const code of ATTRIBUTION) assert.ok(body.includes(labelOf('attribution', code)), code);
  assert.ok(!body.includes('属于本条自动化用例自己的命令顺序'));
});

test('whoever reads the returns index takes the length of a long name from names[].chars, and the program reads it for the analyst', async () => {
  const attributor = renderAgentDefinition(resolveSubagentRole('attribute')!);
  const guide = await readFile(new URL('./delivery.md', import.meta.url), 'utf8');
  assert.ok(!attributor.includes('names[].chars') && !attributor.includes('index.json'), 'the program reads the index for the analyst');
  assert.ok(guide.includes('names[].chars') && guide.includes('syntax_rejected') && /eyeball|by eye/.test(guide) && /plan inten/.test(guide));
  assert.ok(guide.includes('index.json') && !guide.includes('取回传'), 'the guide says in plain words where the lengths are read');
  assert.ok(/`chars` counts/.test(guide) && guide.includes('`final_dot: true`'), 'the guide says what the number counts and where a dot left off the end is said');
  assert.equal(guide.split('names[].chars').length - 1, 1, 'the guide says it once');
  assert.equal(await readFile(new URL('../../../skill/failure-attribution/agents/failure-attributor.md', import.meta.url), 'utf8'), attributor, 'the agent file is the rendered role');
});

test('the writer is taught the command lookup: its task file prints the command with the frozen run, its role names it; the recomposer has its two command forms, the other roles have none', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-lookup-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'skill')));
    await mkdir(join(root, 'work'));
    const workDir = realpathSync(join(root, 'work'));
    await writeFile(join(workDir, 'scope.md'), '只做 101 一条用例。', 'utf8');
    await mkdir(join(workDir, 'briefs'), { recursive: true });
    await writeFile(join(workDir, 'briefs', '01.md'), '# 合成编写简报\n', 'utf8');
    await writeLookupDownload(join(workDir, 'plan-run'), lookupFixture());

    const given = { caseRef: 'case-101', briefPath: 'briefs/01.md', outPath: 'plans/01.json', cwd: workDir, packRoot: packDir };
    const withRun = await buildTaskBrief({ ...given, role: 'write', runDir: 'plan-run' });
    const commandToolsDir = join(realpathSync(root), 'command-tools');
    const lookup = `node ${shellQuote(join(commandToolsDir, 'tools', 'cmd-lookup.ts'))} --run ${shellQuote('plan-run')} --param '<command words>'`;
    const contractLookup = `node ${shellQuote(join(packDir, 'tools', 'contract-lookup.ts'))} --run ${shellQuote('plan-run')} --method '<object>.<method>'`;
    const check = `node ${shellQuote(join(packDir, 'tools', 'check-plan.ts'))} --file ${shellQuote('plans/01.json')} --run ${shellQuote('plan-run')}`;
    for (const line of [lookup, contractLookup, check]) assert.equal(withRun.split(`\`${line}\``).length, 2, `once and ready to run: ${line}`);
    assert.ok(withRun.includes(`They run with execute, from ${workDir}, where every relative path of this file begins.`));
    for (const option of ["--heads '<prefix>'", "--check '<command line>'", "--text '<words>'", '--block <kind>', '--field <name>']) assert.ok(withRun.includes(`\`${option}\``), option);
    assert.ok(withRun.indexOf(lookup) < withRun.indexOf(check), 'the lookup is told before the check');

    const bare = await buildTaskBrief({ ...given, role: 'write' });
    const bareLookup = `node ${shellQuote(join(commandToolsDir, 'tools', 'cmd-lookup.ts'))} --run ${shellQuote('<run dir>')} --param`;
    assert.ok(bare.includes(bareLookup), bare);
    assert.ok(bare.includes(`node ${shellQuote(join(packDir, 'tools', 'contract-lookup.ts'))} --run ${shellQuote('<run dir>')} --method`));
    assert.ok(!bare.includes('<下载目录>/run.json'));

    // How to look up stands in the task alone, with the paths of the run.
    assert.ok(!renderAgentDefinition(SUBAGENT_ROLES.find((role) => role.key === 'plan')!).includes('lookup.ts'));

    for (const [key, turns] of [['recompose', 80], ['plan', 150], ['fidelity', 25]] as const) {
      const spec = SUBAGENT_ROLES.find((role) => role.key === key)!;
      assert.match(renderAgentDefinition(spec), new RegExp(`^---\\nname: ${spec.agentName}\\ndescription: [^\\n]+\\ntools: [^\\n]+\\nmaxTurns: ${turns}\\nsessionPrompt: false\\nomitInstructions: true\\n---\\n`));
      if (key !== 'plan') assert.ok(renderTaskBrief({ role: spec, caseRef: 'case-101', briefPath: 'briefs/01.md', outPath: 'out.json', skillDir: packDir, scopeText: '范围' }).includes(`- Model turn cap: ${turns} turns; when reached, end with the file written so far.`), key);
    }
    const recomposer = SUBAGENT_ROLES.find((role) => role.key === 'recompose')!;
    const recomposerRole = renderAgentDefinition(recomposer);
    const recomposerTask = renderTaskBrief({ role: recomposer, caseRef: 'case-101', briefPath: 'recompose-run/items/01.json', outPath: 'records/01.json', skillDir: packDir, scopeText: '范围', frozenRunDir: join(workDir, 'recompose-run') });
    assert.ok(recomposerTask.includes(`\`node ${shellQuote(join(commandToolsDir, 'tools', 'cmd-lookup.ts'))} --run ${shellQuote(join(workDir, 'recompose-run'))} --param '<command words, optional args>'\``), recomposerTask);
    for (const form of ["`--heads '<first words>'`", "`--text '<words>'`", "`--check '<whole line>'`"]) assert.ok(recomposerTask.includes(form), form);
    for (const word of ['--method', '--block', 'contract.json', 'contract-lookup']) assert.ok(!recomposerTask.includes(word) && !recomposerRole.includes(word), `the recomposer is told nothing of ${word}`);
    assert.ok(recomposerTask.includes(`\`node ${shellQuote(join(realpathSync(root), 'recompose', 'tools', 'check-record.ts'))} --file ${shellQuote('records/01.json')} --run ${shellQuote(join(workDir, 'recompose-run'))} --new yes\``), recomposerTask);
    for (const role of SUBAGENT_ROLES.filter((candidate) => candidate.key !== 'plan' && candidate.key !== 'recompose')) {
      assert.ok(!renderAgentDefinition(role).includes('cmd-lookup'), `${role.agentName} role text`);
      if (role.key === 'fidelity') assert.ok(!renderTaskBrief({ role, caseRef: 'case-101', briefPath: 'briefs/01.md', outPath: 'out.json', skillDir: packDir, scopeText: '范围' }).includes('cmd-lookup'), `${role.agentName} task file`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('an auditor is given what was read of the device for the commands that the plan sends, whose columns are told nowhere else', async () => {
  // Two auditors in turn sent back a plan that looked for a number in front of "RW  Local": neither knew on which side of the row it stands.
  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-reads-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'skill')));
    await mkdir(join(root, 'work'));
    const workDir = realpathSync(join(root, 'work'));
    for (const dir of ['audit', 'device-reads']) await mkdir(join(workDir, dir));
    await writeFile(join(workDir, 'scope.md'), '只做 101 一条用例。', 'utf8');
    await writeFile(join(workDir, 'audit', '01.abcd1234.brief.json'), JSON.stringify({ author_steps: [{ n: 'a1', text: 'show gadget' }], blocks: [{ id: 'look', commandText: 'show widget link' }, { id: 'one', commandText: 'show widget log "w1"' }] }), 'utf8');
    const read = (line: string, output: string): string => `# Output of device seat0 for "${line}" (read 2026-01-02T03:04:05.678Z). The device reports it itself; local actions on it are not ruled out\n# It shows only the form and layout of the output. It is not the basis of an expected result value.\n${output}`;
    const table = read('show widget link', 'Client      HS  CC  RW  Local\n-----------------------------\n'), log = read('show widget log', Array.from({ length: 300 }, (_, i) => `row ${i}\n`).join(''));
    for (const [name, text] of [['show-widget-link.txt', table], ['show-widget-log.txt', log], ['show-widget.txt', read('show widget', 'too short a name\n')], ['show-gadget.txt', read('show gadget', 'the words of the author\n')], ['show-widget-on.txt.why', 'not read'], ['cleanup-seat0-show-widget-link.txt', read('show widget link', 'left by a case\n')]] as const) await writeFile(join(workDir, 'device-reads', name), text, 'utf8');
    const task = await buildTaskBrief({ caseRef: 'case-101', cwd: workDir, packRoot: packDir, role: 'fidelity', briefPath: 'audit/01.abcd1234.brief.json', outPath: 'audit/01.abcd1234.verdict.json', deviceReadsDir: 'device-reads' });
    assert.ok(task.includes(`\n\`\`\`\n${table}\`\`\`\n`), task);
    assert.match(task, /for "show widget log" [\s\S]*\nrow 0\n[\s\S]*\nrow (\d+)\n\(\d+ more lines\)\n```/);
    for (const other of ['too short a name', 'the words of the author', 'not read', 'left by a case']) assert.ok(!task.includes(other), other);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('what the rules of the executor say that it does by itself stands word for word in the tasks of the writer, the auditor and the analyst, and is all that it adds to them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-facts-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'skill')));
    await mkdir(join(root, 'work'));
    const workDir = realpathSync(join(root, 'work')), sources = join(workDir, 'plan-run', 'sources');
    await writeLookupDownload(join(workDir, 'plan-run'), lookupFixture());
    for (const dir of [sources, join(workDir, 'briefs'), join(workDir, 'audit'), join(workDir, 'returns-1')]) await mkdir(dir, { recursive: true });
    await writeFile(join(workDir, 'scope.md'), '只做 101 一条用例。', 'utf8');
    await writeFile(join(workDir, 'briefs', '01.md'), '# 合成编写简报\n', 'utf8');
    await writeFile(join(workDir, 'audit', '01.abcd1234.brief.json'), '{}', 'utf8');
    const given = { caseRef: 'case-101', cwd: workDir, packRoot: packDir };
    const tasks = async (facts?: string[]): Promise<Record<string, string>> => {
      const bytes = JSON.stringify(signTypedRuntime({ ...CONTRACT_DOC, runtime: { ...CONTRACT_DOC.runtime, ...(facts ? { block_model: { facts } } : {}) } }));
      await writeFile(join(sources, 'contract.json'), bytes);
      await writeFile(join(workDir, 'plan-run', 'sources.json'), JSON.stringify([{ slot: 'contract', file: 'sources/contract.json', reference: `src:${createHash('sha256').update(bytes).digest('hex')}` }]));
      return {
        writer: await buildTaskBrief({ ...given, role: 'write', briefPath: 'briefs/01.md', outPath: 'plans/01.json', runDir: 'plan-run' }),
        auditor: await buildTaskBrief({ ...given, role: 'fidelity', briefPath: 'audit/01.abcd1234.brief.json', outPath: 'audit/01.abcd1234.verdict.json', rulesDir: 'plan-run' }),
        analyst: await buildTaskBrief({ ...given, role: 'attribution', briefPath: 'returns-1', outPath: 'analysis/01.json', runDir: 'plan-run' }),
      };
    };
    const facts = ['Before the first step of a case that has a step in a part, the executor makes `part 0`, and it removes it after the case.', `A plan does not send these: ${'part name, '.repeat(40)}part user.`];
    const said = await tasks(facts), before = await tasks();
    for (const [who, task] of Object.entries(said)) {
      for (const fact of facts) assert.equal(task.split(`\n- ${fact}\n`).length, 2, `${who}: ${fact}\n${task}`);
      // An auditor judges from the brief and from the note on the case.
      const section = executorFactLines(facts, ...(who === 'auditor' ? [AS_A_NOTE] : []));
      assert.equal(task.replace(`\n\n${section.join('\n')}`, ''), before[who], who);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the commands that the contract of a run declares as never sent stand in the task of the writer beside the calls of that run', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-never-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'skill'))), workDir = join(root, 'work'), runDir = join(workDir, 'plan-run');
    await writeLookupDownload(runDir, lookupFixture());
    for (const dir of [join(runDir, 'sources'), join(workDir, 'briefs')]) await mkdir(dir, { recursive: true });
    await writeFile(join(workDir, 'scope.md'), '只做 101 一条用例。', 'utf8');
    await writeFile(join(workDir, 'briefs', '01.md'), '# 合成编写简报\n', 'utf8');
    const contract = signTypedRuntime({ ...CONTRACT_DOC, destructive: { source: 'fixture/destructive.json', sha256: 'e'.repeat(64), segments: ['reboot'] } });
    const rows = Object.entries({ contract, profile: profileDocument(contract), inventory: MANIFEST_DOC }).map(([slot, document]) => ({ slot, file: `sources/${slot}.json`, bytes: JSON.stringify(document) }));
    for (const { file, bytes } of rows) await writeFile(join(runDir, file), bytes);
    await writeFile(join(runDir, 'sources.json'), JSON.stringify(rows.map(({ slot, file, bytes }) => ({ slot, file, reference: `src:${createHash('sha256').update(bytes).digest('hex')}` }))));
    const task = await buildTaskBrief({ caseRef: 'case-101', cwd: realpathSync(workDir), packRoot: packDir, role: 'write', briefPath: 'briefs/01.md', outPath: 'plans/01.json', runDir: 'plan-run' });
    assert.ok(task.includes('\n- a line on the command line of a device: widget-seat: configure\n- never sent to a device: every command with the word reboot in its name\n'), task);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('--run means one thing in task-brief.ts and cmd-lookup.ts: the run directory; the run.json file is refused by both in the same words', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-task-brief-run-dir-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'skill')));
    await mkdir(join(root, 'work'));
    const workDir = realpathSync(join(root, 'work'));
    await writeFile(join(workDir, 'scope.md'), '只做 101 一条用例。', 'utf8');
    await mkdir(join(workDir, 'briefs'), { recursive: true });
    await writeFile(join(workDir, 'briefs', '01.md'), '# 合成编写简报\n', 'utf8');
    await writeLookupDownload(join(workDir, 'plan-run'), lookupFixture());
    const given = { caseRef: 'case-101', briefPath: 'briefs/01.md', outPath: 'plans/01.json', cwd: workDir, packRoot: packDir, role: 'write' };

    assert.match(await buildTaskBrief({ ...given, runDir: 'plan-run' }), /cmd-lookup\.ts' --run 'plan-run' /);
    let out = '', err = '';
    assert.equal(await lookupMain(['--run', 'plan-run', '--param', 'orbit beacon add'], { out: (text) => { out += text; }, err: (text) => { err += text; }, cwd: workDir }), 0, err);
    assert.match(out, /^· Ref tree:\S+\/commands\/orbit\/beacon\/add@/m, 'the lookup found the command in this run directory');

    const refused = await buildTaskBrief({ ...given, runDir: 'plan-run/run.json' }).then(() => null, (error: unknown) => error);
    assert.ok(refused instanceof CallFailure && /^--run plan-run\/run\.json 不是普通目录/.test(refused.fact), String(refused));
    const form = "合法写法：--run '<运行目录>'（放 run.json 的目录，不是 run.json 文件）。";
    assert.ok(formatCallError(refused).endsWith(form), formatCallError(refused));
    out = ''; err = '';
    assert.equal(await lookupMain(['--run', 'plan-run/run.json', '--param', 'orbit beacon add'], { out: (text) => { out += text; }, err: (text) => { err += text; }, cwd: workDir }), 1);
    assert.equal(out, '');
    assert.ok(err.startsWith('Invalid parameters: --run plan-run/run.json is not a regular directory.'), err);
    assert.ok(err.trimEnd().endsWith("Expected: --run '<run dir>' (directory containing run.json, not the run.json file)."), err);
    const cli = spawnSync(process.execPath, [fileURLToPath(new URL('./task-brief.ts', import.meta.url)), '--role', '脚本编写', '--case', 'case-101', '--brief', 'briefs/01.md', '--out', 'plans/01.json', '--task-file', 'tasks/01.md', '--run', 'plan-run/run.json'], { cwd: workDir, encoding: 'utf8', env: { NODE_NO_WARNINGS: '1' } });
    assert.equal(cli.status, 1, cli.stdout);
    assert.ok(cli.stderr.startsWith('参数无效：--run plan-run/run.json 不是普通目录。'), cli.stderr);
    assert.ok(cli.stderr.trimEnd().endsWith(form), cli.stderr);
    assert.equal(cli.stderr.trim().split('\n').length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the generated self-check command executes when the skill and workspace paths contain spaces', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc task spaces-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'installed skill')));
    const workDir = join(root, 'work space');
    await mkdir(workDir, { recursive: true });
    await mkdir(join(workDir, 'plans'), { recursive: true });
    await writeFile(
      join(workDir, 'plans', 'skipped.json'),
      JSON.stringify({ item: 'doc:space', handling: 'skipped', reason: 'synthetic' }),
      'utf8',
    );
    await mkdir(join(workDir, 'plan run', 'knowledge'), { recursive: true });
    await writeFile(join(workDir, 'plan run', 'run.json'), JSON.stringify({ run: 'run_01plan000000000000000001', items: [{ id: 'doc:space', fields: {} }] }), 'utf8');
    const checked = spawnSync(writerTools({ skillDir: packDir, run: 'plan run', out: 'plans/skipped.json' }).check, {
      cwd: workDir,
      shell: true,
      encoding: 'utf8',
    });
    assert.equal(checked.status, 0, checked.stderr);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('task-brief emits host-read.ts sh block for compile-writer when open-compile.json or flags supply booking and inventory, and never for other roles', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-host-read-brief-'));
  try {
    const packDir = realpathSync(await stage(join(root, 'case-compile')));
    await withRecordPage(root);
    const workDir = join(root, 'work');
    await mkdir(join(workDir, 'plan-run', 'briefs'), { recursive: true });
    await mkdir(join(workDir, 'plan-run', 'sources'), { recursive: true });
    await mkdir(join(workDir, 'plan-run', 'knowledge'), { recursive: true });
    await mkdir(join(workDir, 'plans'), { recursive: true });
    await writeFile(join(workDir, 'scope.md'), '按原文编写合成用例。\n', 'utf8');
    await writeFile(join(workDir, 'plan-run', 'briefs', '01.md'), '# 合成简报\n', 'utf8');
    await writeFile(join(workDir, 'plan-run', 'knowledge', 'nodes.jsonl'), JSON.stringify({ schema: 'run-knowledge@1', run: 'run_01plan000000000000000001', root: 'a'.repeat(64), composition: null, nodes: 0, entries: 0 }) + '\n', 'utf8');
    await writeFile(join(workDir, 'plan-run', 'run.json'), JSON.stringify({ run: 'run_01plan000000000000000001', items: [] }), 'utf8');
    await writeFile(join(workDir, 'plan-run', 'sources', 'profile.json'), JSON.stringify({ bed: 'bed-a' }), 'utf8');
    await writeFile(join(workDir, 'open-compile.json'), JSON.stringify({
      schema: 'open-compile@1',
      booking: 'run_01book000000000000000001',
      inventory: 'doc:doc:bed-topology',
      plan_run: 'run_01plan000000000000000001',
    }), 'utf8');

    const writerBrief = await buildTaskBrief({
      role: '脚本编写',
      caseRef: 'case-101',
      briefPath: 'plan-run/briefs/01.md',
      outPath: 'plans/01.json',
      runDir: 'plan-run',
      cwd: workDir,
      packRoot: packDir,
    });
    assert.ok(writerBrief.includes("tools/host-read.ts' --hub %HUB_URL% --booking 'run_01book000000000000000001' --inventory 'doc:doc:bed-topology' --bed 'bed-a' --host '<host>' --line '<line>' --out 'host-reads/<name>.txt' <<'EOF'\n%HUB_TOKEN%\nEOF"), writerBrief);

    const recomposerBrief = await buildTaskBrief({
      role: '用例重组',
      caseRef: 'case-101',
      briefPath: 'plan-run/briefs/01.md',
      outPath: 'plans/01.json',
      cwd: workDir,
      packRoot: packDir,
    });
    assert.equal(recomposerBrief.includes('host-read.ts'), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// The folder holds one file for each case of the round. On 2026-12-23 a review stopped the tool in the middle of one: no case after it in the folder got a task any more.
test('an analysis that was stopped half written is passed over, and every other case finds its own', async () => {
  const before = process.cwd(), dir = realpathSync(await mkdtemp(join(tmpdir(), 'cc-notes-')));
  process.chdir(dir);
  try {
    const cases = ['990000000000001000', '990000000000001001'], note = (autoid: string) => JSON.stringify({ round: 1, cases: { [autoid]: { judged: '合成结论 ' + autoid, cause: '合成原因', remedy: '合成修正', round: 1 } } });
    await mkdir('notes');
    await writeFile(join('notes', '00.json'), note(cases[0]!).slice(0, 60)); await writeFile(join('notes', '01.json'), note(cases[1]!));
    const told = async (autoid: string) => JSON.stringify(await loadCasePriorRounds({ cwd: resolveCwdRoots(), round: 2, caseIds: new Set([autoid]), priorNotesArg: 'notes' }));
    assert.deepEqual([(await told(cases[1]!)).includes('合成结论 ' + cases[1]), (await told(cases[0]!)).includes('合成结论')], [true, false]);
  } finally { process.chdir(before); }
});
