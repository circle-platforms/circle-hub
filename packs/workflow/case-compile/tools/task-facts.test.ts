// What a task says of the compile around its case: where the specifications stand, which files hold the manual, what history/ is, how a test execution runs, and which runs were made under other rules of the executor.
import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { DEVICE_HISTORY_SCHEMA } from '../functions/device-history.ts';
import { stage } from '../pack-files.ts';
import { buildTaskBrief, writeTaskBrief } from './task-brief.ts';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const CASE = '990000000000002000', OTHER = '990000000000002001', ITEM = 'doc-9:c-1', REC = `rec:${sha('recomposition')}`, ROOT = 'a'.repeat(64);
const SPEC = ['# 合成规格', '', '**show widget stats**', '', '查看统计。', '输出 hits 与 pool 两列。', '', '**widget on**', '', '开启功能。'].join('\n');
const run = (end: string): string => 'run_01' + 'a'.repeat(23) + end;
const stamped = (...lines: string[]): string => lines.map((line) => `2026-01-02 08:00:00 ${line}`).join('\n');
const LOG = stamped('***   case discription    ***', '#######   step2: 开启', '192.0.2.1 - sends command in config: widget on "w1"', '#######   step3: 查看', '192.0.2.1 - sends command in enable: show widget stats', '#### Fail Num 1: fail to find hits 3 in : ', 'show widget stats', 'hits 0', 'DUT#', '################# The failed check point num:   1   ####');
const PLAN = { item: ITEM, handling: 'handled', slots: { plan: [{ text: '合成计划', quotes: [], data: { bucket: 'bed-a', blocks: [], replacements: [], steps: [{ object: 'dut0', method: 'cmd_config', args: ['widget on "w1"'], keywords: {}, description: '开启' }, { object: 'dut0', method: 'cmd_enable', args: ['show widget stats'], keywords: {}, description: '查看' }], expects: [{ text: 'hits 3', after: 2, quote: { reference: `src:${'1'.repeat(64)}/kityminder@1/n/e1`, text: '合成期望' } }] } }] } };

let root = '', work = '', packRoot = '';
const put = async (file: string, value: unknown): Promise<void> => { await mkdir(dirname(join(work, file)), { recursive: true }); await writeFile(join(work, file), typeof value === 'string' ? value : JSON.stringify(value)); };
before(async () => {
  root = realpathSync(await mkdtemp(join(tmpdir(), 'cc-task-facts-')));
  packRoot = realpathSync(await stage(join(root, 'case-compile'))); work = join(root, 'work');
  // The page on the record comes with the recompose skill, which lies beside this one.
  await cp(new URL('../recompose/tools/record-file.md', import.meta.url), join(root, 'recompose/tools/record-file.md'));
  const spec = `src:${sha(SPEC)}`, node = (path: string, children: string[], statement?: string) => JSON.stringify({ path, children: children.map((name) => ({ name, path: `${path}/${name}` })), entries: statement ? [{ statement, reference: `tree:${ROOT}${path}@${'b'.repeat(64)}` }] : [] });
  const item = { id: ITEM, fields: { autoid: CASE, title: '合成用例', recomposition: { record: { schema: 'recompose-record@2', test_case_identifier: { id: ITEM, node: 'c-1' }, traceability: { source_atoms: [] }, test_inputs: { actions: [{ atom_id: 'a1', adaptation: { action: 'structural_completion', adapted_text: '开启后查看统计。', commands: ['show widget stats'], equivalence_reason: '', equivalence_refs: [], load_bearing: false, conditions: ['部件上有流量'] } }] }, preconditions: [], open_issues: [] } } } };
  // The specification is bound to the recomposition run; a plan run that an earlier version opened has the reference of that run alone.
  await put('scope.md', '按原文编写合成用例。\n');
  await put('recompose-run/references.json', { run_reference: REC });
  await put('recompose-run/run.json', { run: run('a'), sources: [{ reference: spec, external: 'doc:team/spec-1.md' }] });
  await put('recompose-run/sources.json', [{ slot: 'evidence', reference: spec, file: 'sources/evidence.md', media_type: 'text/markdown' }]);
  await put('recompose-run/sources/evidence.md', SPEC);
  await put('plan-run/run.json', { run: run('b'), product: 'famx', version: '1.0', build: '1.0-b1', items: [item], groups: [{ kind: 'case-compile', profile: { bed: 'bed-a' } }] });
  await put('plan-run/sources.json', [{ slot: 'recomposition_run', reference: REC, file: null }]);
  await put('plan-run/items/00.json', item);
  await put('plan-run/briefs/00.md', '# 合成简报\n');
  await put('plan-run/knowledge/nodes.jsonl', [JSON.stringify({ schema: 'run-knowledge@1', root: ROOT, composition: null, nodes: 7, entries: 3 }), node('/commands', ['show', 'widget']), node('/commands/show', ['widget']), node('/commands/show/widget', ['stats']), node('/commands/show/widget/stats', [], 'show widget stats'), node('/commands/widget', ['on']), node('/commands/widget/on', [], 'widget on <name>'), node('/manual/part', [], '用“**show widget stats**”查看统计。')].join('\n') + '\n');
  await put('plan-run/knowledge/commands.txt', '# /commands/show/widget/stats\nshow widget stats\n\n# /commands/widget/on\nwidget on <name>\n');
  await put('plan-run/knowledge/manual.txt', `# /manual\n  children (1): part\n\n# /manual/part\n· Ref tree:${ROOT}/manual/part@${'b'.repeat(64)}\n用“**show widget stats**”查看统计。\n\n`);
  for (const file of ['cases/00/ready/00.json', 'plans-1/00.json']) await put(file, PLAN);
  await put('returns-1/index.json', { schema: 'device-returns@1', format: 3, run: run('c'), jobs: [{ job: 'j', outcome: 'effective', plan_run: run('b'), rows: [{ item: CASE, verdict: 'fail', log: 'j/00/log.txt', sessions: {}, syntax_rejected: [], execution_refused: [] }] }] });
  await put('returns-1/j/00/log.txt', LOG);
  await put('history/history.json', { schema: DEVICE_HISTORY_SCHEMA, run: run('b'), fetched_at: 't', status: 'fetched', elapsed_ms: 1, returns: [{ run: run('d'), dir: `history/${run('d')}` }], answer: { schema: 'run-history@1', run: run('b'), runs: [{ run: run('d'), started_at: '2026-01-01T01:00:00.000Z', build: '1.0-b0', jobs: [{ job: 'c'.repeat(64), outcome: 'effective', rows: [{ item: OTHER, verdict: 'pass' }] }] }] } });
});
after(async () => { await rm(root, { recursive: true, force: true }); });
const task = async (role: string, over: Record<string, unknown> = {}): Promise<string> => buildTaskBrief({ role, caseRef: CASE, briefPath: 'plan-run/briefs/00.md', outPath: 'cases/00/plan/00.json', runDir: 'plan-run', itemPath: 'plan-run/items/00.json', cwd: work, packRoot, ...over } as Parameters<typeof buildTaskBrief>[0]);
const analysis = (): Promise<string> => task('attribution', { briefPath: 'returns-1/j/00/log.txt', outPath: 'analysis/00.json' });
const times = (text: string, part: string): number => text.split(part).length - 1;

test('a writer and an analyst are given the file of every specification, and the lines where it describes the commands of the case', async () => {
  for (const text of [await task('write'), await analysis()]) assert.ok(text.includes('## The specification and the manual\n- Specification: recompose-run/sources/evidence.md (spec-1.md, ') && text.includes('\n- Manual of this build: the folder plan-run/knowledge/manual. '), text.slice(-1500));
  assert.match(await analysis(), /Where they describe the commands of this case:\n- widget on: recompose-run\/sources\/evidence\.md lines 8-10\n/);
  // An analyst names it by its reference. A writer is shown how a plan quotes it where the plan run is bound to it, and is told that the plans of another run cannot.
  const form = `. A locator quotes its lines: {"reference": "src:${sha(SPEC).slice(0, 12)}", "line_range": [<first>, <last>]}\n`, bound = { slot: 'recomposition_run', reference: REC, file: null };
  assert.ok((await task('write')).includes(`, cited as src:${sha(SPEC).slice(0, 12)}. A plan of this run cannot quote it\n`) && (await analysis()).includes(`, reference src:${sha(SPEC)}\n`));
  try {
    await put('plan-run/sources.json', [bound, { slot: 'evidence', reference: `src:${sha(SPEC)}`, file: 'sources/evidence.md', media_type: 'text/markdown' }]);
    assert.ok((await task('write')).includes(form), await task('write')); assert.ok((await analysis()).includes(`, reference src:${sha(SPEC)}\n`));
  } finally { await put('plan-run/sources.json', [bound]); }
});

test('an analyst is given the files of the manual and of the command tree to search, and no advice for a writer', async () => {
  const text = await analysis();
  assert.equal(await readFile(join(work, 'plan-run/knowledge/manual/part.txt'), 'utf8'), `# /manual/part\n· Ref tree:${'a'.repeat(12)}/manual/part@${'b'.repeat(12)}\n用“**show widget stats**”查看统计。\n`);
  assert.match(text, /- Its command tree, [^\n]*: plan-run\/knowledge\/commands\.txt \([^)]+\)\./);
  assert.ok(text.includes('- The commands of this plan, by the lines of the command tree that have them and the files of the manual, beneath plan-run/knowledge/manual/: `widget on` tree 4-5; `show widget stats` tree 1-2, part.txt.'), text.slice(-1500));
  // The command whose output the failed check read has its entry in the task, and the words of the specification on it.
  assert.match(text, /## The commands whose output a failed check read, and those the device did not take\nThese are their own entries, without the passages of the manual on them\.\n- `show widget stats`:\n {2}· Ref tree:\S+\n {2}show widget stats\n/);
  assert.match(text, /On `show widget stats`, recompose-run\/sources\/evidence\.md lines 3-6:\n {2}\*\*show widget stats\*\*\n {2}查看统计。\n {2}输出 hits 与 pool 两列。\n/);
  // It has grep and no look-up tool.
  assert.doesNotMatch(text, /cmd-lookup|before authoring|don't read or search/);
});

test('a writer is given the author\'s words as the recomposition carries them over, also from an adaptation without parts', async () => {
  assert.ok((await task('write')).includes('How the words of the author are carried over:\n- [a1] 开启后查看统计. Commands: `show widget stats`. It holds where: 部件上有流量'));
});

test('how the cases of a test execution follow one another stands once in a task that holds device output, and in no other', async () => {
  const fact = 'The cases run one after another on the same devices and test hosts.';
  assert.equal(times(await analysis(), fact), 1);
  assert.equal(times(await task('write'), fact), 0, 'no case has run yet on the device for a writer of the first round');
});

test('the folder history/ is explained to whoever may look into it, and not to the auditor of a plan', async () => {
  for (const text of [await task('write'), await analysis(), await task('recompose', { outPath: 'cases/00/recomposition/00.json' })]) assert.equal(times(text, 'history/ holds the returns of 1 earlier test execution(s) of this mind map'), 1, text.slice(-800));
  assert.equal(times(await task('fidelity', { briefPath: 'cases/00/ready/00.json', outPath: 'cases/00/audit/00.json', runDir: undefined }), 'history/ holds the returns'), 0);
});

test('an analyst, who hands a conclusion back and has no tool to write with, is told of no file to write, also where its material could not be made', async () => {
  const text = await analysis();
  assert.doesNotMatch(text, /output file path|file written so far|assigned output path|analysis\/00\.json/i);
  assert.match(await task('write'), /(?:Output file path: |Write the plan to )cases\/00\/plan\/00\.json/, 'a role that writes a file is told which');
  const written = await writeTaskBrief({ role: 'attribution', caseRef: CASE, briefPath: 'plan-run/briefs/00.md', outPath: 'analysis/00.json', taskFilePath: 'tasks/00.md', runDir: 'plan-run', itemPath: 'plan-run/items/00.json', cwd: work, packRoot });
  assert.match(written.brief, /## The run\nNot attached: no index\.json of device returns at or above plan-run\/briefs\/00\.md\. The task was asked for plan-run\/briefs\/00\.md\. In the index\.json /);
  assert.match(written.dispatchPrompt, /hand back the structured conclusion\. Write no file\.$/);
  assert.doesNotMatch(written.dispatchPrompt, /Output file/);
});

test('the last question on a plan has the words of the author, the steps as they were sent, what came back and the documents, and nothing of an analysis or of a writer', async () => {
  await put('notes/0.json', { schema: 'case-notes@1', cases: { [CASE]: { judged: 'JUDGED-BEFORE', cause: 'CAUSE-BEFORE', root_cause: '合成原因', remedy: 'x', evidence: 'hits 0', attribution: 'target_side' } } });
  const given = { briefPath: 'returns-1', outPath: 'analysis/00.plan-fault.json' }, text = await task('plan-fault', given);
  assert.ok(text.startsWith(`# The plan of test case ${CASE}\n\nCan a device that does everything right have given this output to this plan? If it can, name the fault of the plan.\n`), text.slice(0, 400));
  for (const words of ['## The runs of this plan\nThis plan ran once on this build. The run is told below.\n', '1  0 s  dut0.cmd_config: widget on "w1"', '- step 2, "hits 3"', 'hits 0', '## The commands whose output a failed check read', '- Specification: recompose-run/sources/evidence.md (spec-1.md, ', '- Manual of this build: the folder plan-run/knowledge/manual. ']) assert.ok(text.includes(words), `${words}\n${text}`);
  // What an analysis said, what a writer says of its steps and what becomes of the answer are no part of the question.
  assert.doesNotMatch(text, /BEFORE|合成原因|合成计划|target_side|defect|attribution|analysis\/00|开启\b/);
  const { brief, dispatchPrompt } = await writeTaskBrief({ role: 'plan-fault', caseRef: CASE, ...given, taskFilePath: 'tasks/plan-fault/00-1.md', runDir: 'plan-run', itemPath: 'plan-run/items/00.json', cwd: work, packRoot });
  assert.equal(brief, text);
  assert.match(dispatchPrompt, /^Answer the question of the task file `tasks\/plan-fault\/00-1\.md` \(\d+ lines\)\. Read it completely with `read_file` first\. Write no file\.$/);
});

test('a task says once of each group of runs it names that the executor has published other rules since, and nothing where these are the same or cannot be read', async () => {
  // Two rounds under one contract and a third after a renewal. Of the second run the executor sent nothing: it has no log, only what the executor wrote of the rows.
  const compile = async (name: string, contracts: readonly [string | null, string | null, string | null]): Promise<{ write: string; analysis: string; runs: string }> => {
    const cwd = join(root, name), put = async (file: string, value: unknown): Promise<void> => { await mkdir(dirname(join(cwd, file)), { recursive: true }); await writeFile(join(cwd, file), typeof value === 'string' ? value : JSON.stringify(value)); };
    await cp(work, cwd, { recursive: true });
    const returned = (run_: string, rows: unknown[]) => ({ schema: 'device-returns@1', format: 3, run: run_, jobs: [{ job: 'j', outcome: 'effective', plan_run: run('b'), rows }] }), failed = (item: string, folder: string) => ({ item, verdict: 'fail', log: `j/${folder}/log.txt`, sessions: {}, syntax_rejected: [], execution_refused: [] });
    for (const [n, base] of ['.', 'rework-2', 'renew-1'].entries()) {
      if (n > 0) { await cp(join(work, 'plan-run'), join(cwd, base, 'plan-run'), { recursive: true }); await put(join(base, 'prior-plans', '00.json'), PLAN); }
      await put(join(base, 'open-compile.json'), { schema: 'open-compile@1', build: '1.0-b1' });
      await put(join(base, 'plan-run', 'sources.json'), [{ slot: 'recomposition_run', reference: REC, file: null }, ...(contracts[n] === null ? [] : [{ slot: 'contract', reference: `src:${contracts[n]}`, file: 'sources/contract.json', sha256: contracts[n] }])]);
    }
    await put('returns-1/index.json', returned(run('c'), [failed(CASE, '00'), failed(OTHER, '01')]));
    await put('returns-1/j/01/log.txt', LOG);
    await put('rework-2/returns-1/index.json', returned(run('e'), [{ item: CASE, verdict: 'inconc', runner_verdict: null, log: null, sessions: { 'diag-1.txt': 'j/00/diag-1.txt' }, syntax_rejected: [], execution_refused: [] }]));
    await put('rework-2/returns-1/j/00/diag-1.txt', 'not_sent (unapproved_command): row 1 dut0.cmd_config');
    await put('renew-1/returns-1/index.json', returned(run('f'), [failed(CASE, '00')]));
    await put('renew-1/returns-1/j/00/log.txt', LOG);
    const plan = { item: ITEM, index: '00' }, history = [{ run: run('b'), dir: 'plan-run' }, { run: run('g'), dir: 'rework-2/plan-run' }];
    await put('pipeline.json', { schema: 'compile-pipeline@1', plan_dir: 'renew-1/plan-run', plan_history: history, cases: [{ k: '00', autoid: CASE, plan }, { k: '01', autoid: OTHER, plan: { item: 'doc-9:c-2', index: '01' } }] });
    const prior = { round: '3', priorPlans: 'rework-2/prior-plans,renew-1/prior-plans', priorReturns: 'returns-1,rework-2/returns-1', runDir: 'renew-1/plan-run', itemPath: 'renew-1/plan-run/items/00.json', cwd };
    const analysed = await task('attribution', { ...prior, briefPath: 'renew-1/returns-1/j/00/log.txt', outPath: 'renew-1/analysis/00.json' });
    const written = await writeTaskBrief({ role: 'write', caseRef: CASE, briefPath: 'renew-1/plan-run/briefs/00.md', outPath: 'cases/00/plan/00.json', taskFilePath: 'tasks/write/00-r3-1.md', packRoot, ...prior });
    return { write: written.brief, analysis: analysed, runs: await readFile(join(cwd, 'tasks', 'runs.txt'), 'utf8') };
  };
  const [old, now] = [sha('one contract'), sha('another contract')], rules = /published other rules/g;
  const other = await compile('other-rules', [old, old, now]);
  assert.match(other.write, /\n## The last run \(round 2\): inconc\nThe executor has published other rules since this run\.\n/);
  for (const text of [other.write, other.analysis]) assert.match(text, /\n- Round \d: [^\n]*\n- Since then the executor has published other rules\.\n/);
  assert.match(other.analysis, /\n- Round 1: [^\n]*\n- Round 2: inconc[^\n]*\n- Since then /);
  // The run of the renewal was made under the rules of now, and the lines below those of the first round.
  assert.deepEqual(other.runs.split('\n').map((line) => line.split('  ').filter((_, n) => n !== 1).slice(0, 2).join(' ')), [`${CASE} renew-1/returns-1/j/00/log.txt`, 'The executor has published other rules since the runs below.', `${OTHER} returns-1/j/01/log.txt`, `${CASE} returns-1/j/00/log.txt`, '']);
  for (const contracts of [[old, old, old], [old, old, null], [null, null, now]] as const) {
    const told = await compile(`same-${contracts.map((one) => String(one).slice(0, 4)).join('-')}`, contracts);
    assert.deepEqual([told.write, told.analysis, told.runs].map((text) => (text.match(rules) ?? []).length), [0, 0, 0], contracts.join(' '));
  }
});
