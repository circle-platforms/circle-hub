import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson } from '../../../packs/workflow/case-compile/functions/canonical-json.ts';
import { CONTRACT_DOC, MANIFEST_DOC, PROFILE_DOC, goodData } from '../../../packs/workflow/case-compile/functions/test-support.ts';
import REQUIREMENTS from '../../../packs/workflow/case-compile/requirements.json' with { type: 'json' };
import { failureOf, kindLine } from '../../../packs/workflow/case-compile/functions/failure.ts';
import { requireBearerToken } from '../../../packs/workflow/case-compile/functions/hub-retry.ts';
import { stopWords } from '../../../packs/workflow/case-compile/functions/stop-words.ts';
import { contractFixture, writeContractDownload } from '../../../packs/workflow/case-compile/testing/contract-lookup-fixture.ts';
import { generationFixture } from '../../../packs/workflow/case-compile/testing/workbook.ts';
import type { CliProbe } from '../verify-tool-cli.ts';
const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
/** pipeline.ts without a key on its standard input ends so, and any other tool as the helper that reads the token says. */
const NO_KEY = { status: 78, stdout: kindLine({ kind: 'key_missing', key: 'HUB_TOKEN' }) };
export const NO_TOKEN = { status: 78, stdout: kindLine(failureOf(await requireBearerToken(async () => '').catch((error: unknown) => error))) };
const RUN_ID = 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', RUN_ID_2 = 'run_01bbbbbbbbbbbbbbbbbbbbbbbb';
const contractBytes = Buffer.from(JSON.stringify(CONTRACT_DOC));
const profileBytes = Buffer.from(JSON.stringify(PROFILE_DOC));
const inventoryBytes = Buffer.from(JSON.stringify(MANIFEST_DOC));
const frozenDocuments = {
  contract: `doc:doc:synthetic-rules@${sha256(contractBytes)}`,
  profile: `doc:doc:synthetic-profile@${sha256(profileBytes)}`,
  inventory: `doc:doc:synthetic-inventory@${sha256(inventoryBytes)}`,
};

async function fixtureInvocations(
  workRoot: string, stagedCaseDir: string,
): Promise<Record<string, {argv:string[];cwd?:string}>> {
  const work = join(workRoot, 'cc-work');
  await mkdir(work, { recursive: true });
  const skippedPlanPath = join(work, 'skipped-plan.json');
  await writeFile(skippedPlanPath, JSON.stringify({ item: 'item1', handling: 'skipped', reason: '合成跳过原因' }));

  const recipe = generationFixture();
  const wbDir = join(work, 'wb');
  await mkdir(wbDir);
  const submission = { run: recipe.plan_run, model: 'synthetic-model', items: [{ item: 'fixture-case', handling: 'handled', slots: { plan: [{ data: recipe.slots }] } }] };
  const wbRun = {
    run: recipe.plan_run,
    pack: 'case-compile',
    pack_digest: 'b'.repeat(64),
    root: (recipe.fields.command_catalog as { root: string }).root,
    build: recipe.build,
    items: [{ id: 'fixture-case', fields: recipe.fields }],
    requirements: REQUIREMENTS.requirements.map((v) => ({ key: v.key, accepted_producer: v.accepted_producer })),
    sources: [
      { slot: 'contract', role: 'expected', reference: `src:${sha256(contractBytes)}` },
      { slot: 'profile', role: 'expected', reference: `src:${sha256(profileBytes)}` },
      { slot: 'inventory', role: 'expected', reference: `src:${sha256(inventoryBytes)}` },
    ],
  };
  const wbResult = {
    schema: 'validation@1',
    run: wbRun.run,
    submission: sha256(canonicalJson(submission)),
    acceptance: 'accepted',
    errors: [],
    locks: { pack: `case-compile@${JSON.parse(readFileSync(join(stagedCaseDir, 'pack.json'), 'utf8')).version}`, pack_digest: wbRun.pack_digest, root: wbRun.root },
    coverage: { complete: true, examined: 1, total: 1 },
    partitions: {
      accepted: [
        {
          item: 'fixture-case',
          requirements: REQUIREMENTS.requirements.map((v) => ({
            requirement: v.key,
            status: v.key === 'workbook_verified' ? 'unresolved' : 'satisfied',
            claims:
              v.key === 'commands_known'
                ? [{ statement: { verdict: 'pass', data: { command_catalog: recipe.fields.command_catalog } } }]
                : v.key === 'contract_methods'
                  ? [
                      {
                        statement: {
                          verdict: 'pass',
                          data: { runtime_version: recipe.contract.runtimeVersion, contract_sha256: recipe.contract.pinned.identity },
                        },
                      },
                    ]
                  : [],
          })),
        },
      ],
    },
  };
  await writeFile(join(wbDir, 'run.json'), JSON.stringify(wbRun));
  await writeFile(join(wbDir, 'result.json'), JSON.stringify(wbResult));
  await writeFile(join(wbDir, 'submission.json'), JSON.stringify(submission));
  await writeFile(join(wbDir, 'contract.json'), contractBytes);
  await writeFile(join(wbDir, 'profile.json'), profileBytes);
  await writeFile(join(wbDir, 'inventory.json'), inventoryBytes);

  const sealRunDir = join(work, 'seal-run');
  const sealParts = join(work, 'seal-parts.json');
  await mkdir(sealRunDir);
  await writeFile(join(sealRunDir, 'run.json'), JSON.stringify({ run: RUN_ID, items: [] }));
  await writeFile(sealParts, '[]');

  await writeContractDownload(join(work, 'contract-run'), contractFixture());

  await writeFile(join(work, 'scope.md'), '只做 case-101 合成用例。\n');
  await writeFile(join(work, 'writer-brief.md'), '# 合成编写简报\n');
  await mkdir(join(work, 'judge-returns'));
  await mkdir(join(work, 'judge-verify'));
  await writeFile(join(work, 'judge-returns', 'index.json'), JSON.stringify({
    schema: 'device-returns@1',
    jobs: [{ outcome: 'effective', rows: [{ item: 'A1', verdict: 'fail' }, { item: 'A2', verdict: 'pass' }] }],
  }));
  await writeFile(join(work, 'judge-verify', 'cmd.json'), JSON.stringify({
    judge: 'plumb',
    results: [
      { item: 'A1', steps: [{ verdict: 'reject', blocked: true }] },
      { item: 'A2', steps: [{ verdict: 'pass', blocked: false }] },
    ],
  }));

  return {
    'tools/check-plan.ts': { argv: ['--file', skippedPlanPath] },
    'tools/generate-workbook.ts': {
      argv: [
        '--run', wbDir,
        '--result', join(wbDir, 'result.json'),
        '--submission', join(wbDir, 'submission.json'),
        '--contract', join(wbDir, 'contract.json'),
        '--profile', join(wbDir, 'profile.json'),
        '--inventory', join(wbDir, 'inventory.json'),
        '--out', join(work, 'out.xlsx'),
      ],
    },
    'tools/task-brief.ts': { argv: ['--role', '脚本编写', '--case', 'case-101', '--brief', 'writer-brief.md', '--out', 'writer-plan.json', '--task-file', 'writer-task.md'], cwd: work },
    'tools/contract-lookup.ts': { argv: ['--run', 'contract-run', '--method', 'widget-host.shell'], cwd: work },
    'tools/judge-stats.ts': { argv: ['--returns', 'judge-returns', '--verify', 'judge-verify'], cwd: work },
  };
}

const ANSWER_PART = { schema: 'answer-part@1', part: 1, parts: 1, text: '{"schema":"compile-position@1"}' };
async function pipelineProbes(workRoot: string): Promise<CliProbe[]> {
  const base = join(workRoot, 'pipeline');
  const k = (n: number) => String(n).padStart(2, '0'), autoid = (n: number) => `99000000000000${1000 + n}`;
  const row = (n: number, stage: string, attempts: { recompose: number; write: number }, extra: Record<string, unknown> = {}) => ({ k: k(n), autoid: autoid(n), title: `合成用例 ${k(n)}`, recompose: { index: k(n), item: `n/r${k(n)}` }, plan: { index: k(n), item: `doc:${k(n)}` }, stage, attempts, ...extra });
  const state = (cases: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ schema: 'compile-pipeline@1', width: 6, model: 'synthetic-model', recompose_run: RUN_ID, plan_run: RUN_ID_2, recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records', cases, ...extra });
  const STOPPED = '合成停下原因';
  const dirs = { init: join(base, 'init'), resume: join(base, 'resume'), next: join(base, 'next'), collect: join(base, 'collect'), unread: join(base, 'collect-without-token'), stopping: join(base, 'stopping'), judge: join(base, 'judge'), rework: join(base, 'rework'), apart: join(base, 'apart'), reopen: join(base, 'reopen'), renew: join(base, 'renew'), rebook: join(base, 'rebook'), note: join(base, 'note'), checkpoint: join(base, 'checkpoint'), stop: join(base, 'stop'), aside: join(base, 'aside'), answer: join(base, 'answer'), scope: join(base, 'scope') };
  const initial = [
    { directory: 'recompose-run', run: RUN_ID, item: { id: 'n/r00', fields: { case_id: autoid(0), node: 'n/00' } } },
    { directory: 'plan-run', run: RUN_ID_2, item: { id: 'doc:00', fields: { autoid: autoid(0), title: '合成用例 00' }, location: { selector: 'n/00' } } },
  ];
  for (const { directory, run, item } of initial) {
    const path = join(dirs.init, directory);
    await mkdir(join(path, 'items'), { recursive: true });
    await writeFile(join(path, 'items', '00.json'), JSON.stringify(item));
    await writeFile(join(path, 'run.json'), JSON.stringify({ run, items: [item] }));
  }
  await writeFile(join(dirs.init, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, ...frozenDocuments, recompose_run: RUN_ID, plan_run: RUN_ID_2 }));
  await writeFile(join(dirs.init, 'scope.md'), `整份合成脑图，共 1 条用例（${autoid(0)}）。\n`);
  await mkdir(dirs.stopping, { recursive: true });
  await writeFile(join(dirs.stopping, 'pipeline.json'), state([row(0, 'ready', { recompose: 1, write: 1 })]));
  const judgePlan = Buffer.from(JSON.stringify({ item: 'doc:00', handling: 'handled', slots: { plan: [{ data: goodData() }] } }));
  await mkdir(join(dirs.judge, 'cases', '00', 'plan'), { recursive: true });
  await writeFile(join(dirs.judge, 'cases', '00', 'plan', '00.json'), judgePlan);
  await writeFile(join(dirs.judge, 'pipeline.json'), state([row(0, 'stopped', { recompose: 1, write: 1 }, {
    stopped: STOPPED, stop_kind: 'judge_refused', judge_gate: { stage: 'commands', plan_run: RUN_ID_2, plan_sha256: sha256(judgePlan) },
  })]));
  await mkdir(dirs.next, { recursive: true });
  // the second writer of the round, which is the last one a case without a plan gets
  await writeFile(join(dirs.next, 'pipeline.json'), state([row(0, 'writing', { recompose: 1, write: 2 }, { write_again: 0 })]));
  await mkdir(dirs.resume, { recursive: true });
  await writeFile(join(dirs.resume, 'pipeline.json'), state([row(0, 'ready', { recompose: 1, write: 1 })]));
  await mkdir(join(dirs.collect, 'cases', '00', 'plan'), { recursive: true });
  await writeFile(join(dirs.collect, 'cases', '00', 'plan', '00.json'), JSON.stringify({ item: 'doc:00', handling: 'handled', slots: { plan: [{ data: goodData() }] } }));
  // A round has run, and a plan of it named a file on a test host: with the token collect asks the Hub what of it still runs there, and without one it refuses the call.
  await writeFile(join(dirs.collect, 'pipeline.json'), state([row(0, 'ready', { recompose: 1, write: 1 }), row(1, 'stopped', { recompose: 1, write: 1 }, { stopped: STOPPED })], { host_reads: { booking: RUN_ID, inventory: 'doc:doc:synthetic-inventory@' + 'e'.repeat(64), hosts: ['client-a'], files: {}, asked: {} } }));
  await mkdir(join(dirs.collect, 'plan-run', 'sources'), { recursive: true });
  await writeFile(join(dirs.collect, 'plan-run', 'sources', 'profile.json'), JSON.stringify({ allowed: [{ object: 'HostA', method: 'run', parameters: { line: 'host_shell' } }], seats: [{ object: 'HostA', device: 'client-a' }] }));
  await mkdir(join(dirs.collect, 'plans-1'), { recursive: true });
  await writeFile(join(dirs.collect, 'plans-1', '00.json'), JSON.stringify({ item: 'doc:00', slots: { plan: [{ data: { blocks: [], steps: [{ object: 'HostA', method: 'run', args: ['bash /tmp/synthetic_loop.sh &'] }] } }] } }));
  await mkdir(join(dirs.collect, 'returns-1'), { recursive: true });
  await writeFile(join(dirs.collect, 'returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [{ item: autoid(0), verdict: 'fail' }] }] }));
  await cp(dirs.collect, dirs.unread, { recursive: true });
  await mkdir(join(dirs.rework, 'returns-1'), { recursive: true });
  await writeFile(join(dirs.rework, 'pipeline.json'), state([row(0, 'ready', { recompose: 1, write: 1 })]));
  await writeFile(join(dirs.rework, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, ...frozenDocuments, subject: 'agile:mindmap:900001', product: 'widget', build: 'Fixture_Build_A', booking: RUN_ID, recompose_run: RUN_ID, recompose_record: 'rec:' + 'a'.repeat(64), plan_run: RUN_ID_2 }));
  await writeFile(join(dirs.rework, 'returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'not_dispatched', missing_facts: [{ fact: '合成原因' }], rows: [] }] }));
  // The Hub gave no judgement of a merge of two cases: each is a part of its own from here on.
  await mkdir(dirs.apart, { recursive: true });
  await writeFile(join(dirs.apart, 'pipeline.json'), state([row(0, 'ready', { recompose: 1, write: 1 }), row(1, 'ready', { recompose: 1, write: 1 })]));
  await cp(join(dirs.rework, 'open-compile.json'), join(dirs.apart, 'open-compile.json'));
  await writeFile(join(dirs.apart, 'unjudged.json'), JSON.stringify({ schema: 'merge-unjudged@1', plan_run: RUN_ID_2, run: RUN_ID, cases: [], said: '合成原因' }));
  await mkdir(dirs.reopen, { recursive: true });
  // a case that leaves the compile: one with a round to come would have a plan run opened at the Hub
  await writeFile(join(dirs.reopen, 'pipeline.json'), state([row(0, 'stopped', { recompose: 1, write: 1 }, { stopped: STOPPED, stop_kind: 'no_session' })]));
  await cp(join(dirs.rework, 'open-compile.json'), join(dirs.reopen, 'open-compile.json'));
  await mkdir(dirs.renew, { recursive: true });
  await writeFile(join(dirs.renew, 'pipeline.json'), state([row(0, 'ready', { recompose: 1, write: 1 })]));
  await writeFile(join(dirs.renew, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, ...frozenDocuments, subject: 'agile:mindmap:900001', product: 'widget', build: 'Fixture_Build_A', booking: RUN_ID, recompose_run: RUN_ID, recompose_record: 'rec:' + 'a'.repeat(64), plan_run: RUN_ID }));
  await mkdir(join(dirs.rebook, 'plan-run'), { recursive: true });
  await cp(join(dirs.renew, 'pipeline.json'), join(dirs.rebook, 'pipeline.json'));
  await cp(join(dirs.rework, 'open-compile.json'), join(dirs.rebook, 'open-compile.json'));
  await mkdir(join(dirs.note, 'returns-1', 'j', 'cases', autoid(0)), { recursive: true });
  await writeFile(join(dirs.note, 'returns-1', 'j', 'cases', autoid(0), 'log.txt'), '步骤 1\n% Unknown command: widget init\n');
  await writeFile(join(dirs.note, 'returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [{ item: autoid(0), verdict: 'fail', log: join('j', 'cases', autoid(0), 'log.txt'), sessions: {} }] }] }));
  await mkdir(dirs.checkpoint, { recursive: true });
  await mkdir(join(dirs.answer, 'tool-answers'), { recursive: true });
  await writeFile(join(dirs.answer, 'tool-answers', 'position.1.json'), JSON.stringify(ANSWER_PART) + '\n');
  await mkdir(dirs.stop, { recursive: true });
  await mkdir(dirs.aside, { recursive: true });
  // A compile cut into two scopes whose first scope ended with its one case left out: finish-scope records it without a delivery and the second scope is next.
  const cut = { source: 'src:' + 'd'.repeat(64), cases: [autoid(0), autoid(1)], excluded: [], groups: [[autoid(0)], [autoid(1)]], skipped: { duplicates: [], unnumbered: 0 } };
  await mkdir(join(dirs.scope, 'compile-scopes'), { recursive: true });
  await writeFile(join(dirs.scope, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, ...frozenDocuments, subject: 'agile:mindmap:900001', product: 'widget', build: 'Fixture_Build_A', booking: RUN_ID, recompose_run: RUN_ID, recompose_record: 'rec:' + 'a'.repeat(64), plan_run: RUN_ID_2, selection: cut }));
  await writeFile(join(dirs.scope, 'compile-scopes', 'index.json'), JSON.stringify({ schema: 'compile-scopes@1', subject: 'agile:mindmap:900001', source: cut.source, product: 'widget', build: 'Fixture_Build_A', booking: RUN_ID, first: RUN_ID_2, cases: cut.cases, excluded: [], skipped: cut.skipped, scopes: cut.groups.map((group, slot) => ({ slot, cases: group })), complete: false }));
  await writeFile(join(dirs.scope, 'pipeline.json'), state([row(0, 'excluded', { recompose: 1, write: 1 }, { excluded: '合成原因：没有写出计划' })]));
  const line = (value: unknown) => JSON.stringify(value) + '\n';
  const notePayload = Buffer.from(JSON.stringify({ judged: '无结论：设备不认这条命令（模型的判断，未经确认）', cause: '设备回答未知命令', remedy: '改用手册里的写法后再上机', evidence: '% Unknown command: widget init' })).toString('base64');
  const cpPayload = Buffer.from(JSON.stringify({ schema: 'compile-checkpoint@1', node: 'write_cases', idempotency: {}, refusals: 0, verified: 0, counted_refusals: [], resubmitted_merges: {} })).toString('base64');
  return [
    { argv: ['init', '--recompose-run', 'recompose-run', '--plan-run', 'plan-run', '--open', 'open-compile.json', '--model', 'synthetic-model', '--state', 'pipeline.json'], cwd: dirs.init, subcommand: 'init', stdinValues: [], complete: { status: 0, stderr: '' } },
    {
      argv: ['next', '--state', 'pipeline.json', '--finished', '编写 00', '--hub', 'https://hub.example.invalid/mcp', '--plumb', 'https://plumb.example.invalid'], cwd: dirs.next, subcommand: 'next', stdinValues: ['synthetic-hub-token', 'synthetic-plumb-key', 'synthetic-jev-key'],
      complete: { status: 0, stdout: line({ actions: [], running: [], ready: [], stopped: [{ label: `00 ${autoid(0)}`, reason: '没有写出 cases/00/plan/00.json' }], queued: 0, all_done: true, message: '就绪 0 条，停下 1 条', pending: { recompose: 0, write: 0, audit: 0 }, progress: { of: 1, recomposed: 1, written: 0 } }), stderr: '' },
      empty: NO_KEY,
    },
    {
      argv: ['resume', '--state', 'pipeline.json', '--hub', 'https://hub.example.invalid/mcp', '--plumb', 'https://plumb.example.invalid'], cwd: dirs.resume, subcommand: 'resume', stdinValues: ['synthetic-hub-token', 'synthetic-plumb-key', 'synthetic-jev-key'],
      complete: { status: 0, stdout: line({ actions: [], running: [], ready: ['00'], stopped: [], queued: 0, all_done: true, message: '就绪 1 条', pending: { recompose: 0, write: 0, audit: 0 }, progress: { of: 1, recomposed: 1, written: 1 } }), stderr: '' },
      empty: NO_KEY,
    },
    { argv: ['position', '--state', 'pipeline.json', '--open', 'open-compile.json'], cwd: dirs.resume, subcommand: 'position', stdinValues: [], complete: { status: 0, stderr: '' } },
    {
      argv: ['collect', '--state', 'pipeline.json', '--out', 'plans', '--hub', 'https://hub.example.invalid/mcp'], cwd: dirs.collect, subcommand: 'collect', stdinValues: ['synthetic-hub-token'],
      complete: { status: 0, stdout: line({ copied: 1, stopped: [{ autoid: autoid(1), reason: STOPPED }], not_done: [], hosts_unread: ['client-a：Hub 不可达（fetch failed）；检查 --hub 和网络后重跑本工具'] }), stderr: '' },
      empty: NO_KEY,
    },
    { argv: ['stop-case', '--state', 'pipeline.json', '--case', '00', '--reason', STOPPED], cwd: dirs.stopping, subcommand: 'stop-case', stdinValues: [], complete: { status: 0, stderr: '' } },
    { argv: ['resume-judge', '--state', 'pipeline.json', '--case', '00'], cwd: dirs.judge, subcommand: 'resume-judge', stdinValues: [], complete: { status: 0, stderr: '' } },
    {
      argv: ['rework', '--state', 'pipeline.json', '--open', 'open-compile.json', '--returns', 'returns-1', '--hub', 'https://hub.example.invalid/mcp', '--plumb', 'https://plumb.example.invalid'], cwd: dirs.rework, subcommand: 'rework', stdinValues: ['synthetic-hub-token', 'synthetic-plumb-key', 'synthetic-jev-key'],
      complete: { status: 65, stdout: kindLine({ kind: 'fault' }) },
      empty: NO_KEY,
    },
    {
      argv: ['apart', '--state', 'pipeline.json', '--open', 'open-compile.json', '--unjudged', 'unjudged.json'], cwd: dirs.apart, subcommand: 'apart', stdinValues: [],
      complete: { status: 0, stdout: line({ actions: [], running: [], ready: ['00', '01'], stopped: [], queued: 0, all_done: true, message: '就绪 2 条', pending: { recompose: 0, write: 0, audit: 0 }, progress: { of: 2, recomposed: 2, written: 2 }, came: [{ what: 'split', batch: 1, parts: [{ batch: 2, cases: 1 }, { batch: 3, cases: 1 }] }] }), stderr: '' },
    },
    {
      argv: ['whole', '--state', 'pipeline.json', '--open', 'open-compile.json', '--end', 'cut', '--hub', 'https://hub.example.invalid/mcp', '--plumb', 'https://plumb.example.invalid'], cwd: dirs.apart, subcommand: 'whole', stdinValues: ['synthetic-hub-token', 'synthetic-plumb-key', 'synthetic-jev-key'],
      complete: { status: 65, stdout: kindLine({ kind: 'fault' }) },
      empty: NO_KEY,
    },
    {
      argv: ['reopen', '--state', 'pipeline.json', '--open', 'open-compile.json', '--hub', 'https://hub.example.invalid/mcp', '--plumb', 'https://plumb.example.invalid'], cwd: dirs.reopen, subcommand: 'reopen', stdinValues: ['synthetic-hub-token', 'synthetic-plumb-key', 'synthetic-jev-key'],
      complete: { status: 0, stdout: line({ actions: [], running: [], ready: [], stopped: [], queued: 0, all_done: true, message: `停下的 1 条（00）不进这次编译，没有就绪的自动化用例可以合并`, pending: { recompose: 0, write: 0, audit: 0 }, progress: { of: 0, recomposed: 0, written: 0 }, excluded: [{ label: `00 ${autoid(0)}`, reason: stopWords('no_session') }] }), stderr: '' },
      empty: NO_KEY,
    },
    {
      argv: ['renew', '--state', 'pipeline.json', '--open', 'open-compile.json', '--hub', 'https://hub.example.invalid/mcp', '--plumb', 'https://plumb.example.invalid'], cwd: dirs.renew, subcommand: 'renew', stdinValues: ['synthetic-hub-token', 'synthetic-plumb-key', 'synthetic-jev-key'],
      complete: { status: 65, stdout: kindLine({ kind: 'fault' }) },
      empty: NO_KEY,
    },
    {
      argv: ['booking', '--open', 'open-compile.json', '--booking', RUN_ID_2, '--hub', 'https://hub.example.invalid/mcp'], cwd: dirs.rebook, subcommand: 'booking', stdinValues: ['synthetic-hub-token'],
      complete: { status: 69, stdout: kindLine({ kind: 'hub_silent', english: 'the Hub could not be reached (fetch failed)' }) },
      empty: NO_KEY,
    },
    {
      argv: ['rebook', '--state', 'pipeline.json', '--open', 'open-compile.json', '--booking', RUN_ID_2], cwd: dirs.rebook, subcommand: 'rebook', stdinValues: [],
      complete: { status: 0, stdout: line({ actions: [], running: [], ready: ['00'], stopped: [], queued: 0, all_done: true, message: '就绪 1 条', pending: { recompose: 0, write: 0, audit: 0 }, progress: { of: 1, recomposed: 1, written: 1 }, came: [{ what: 'rebooked' }] }), stderr: '' },
    },
    { argv: ['plan-fault', '--state', 'pipeline.json'], cwd: dirs.resume, subcommand: 'plan-fault', stdinValues: [], complete: { status: 0, stdout: line({ cases: [] }), stderr: '' } },
    { argv: ['left-open', '--state', 'pipeline.json'], cwd: dirs.resume, subcommand: 'left-open', stdinValues: [], complete: { status: 0, stdout: line({ cases: [] }), stderr: '' } },
    { argv: ['note', '--dir', 'notes', '--autoid', autoid(0), '--index', '00', '--round', '1', '--returns', 'returns-1', '--result', notePayload], cwd: dirs.note, subcommand: 'note', stdinValues: [], complete: { status: 0, stdout: line({ written: join('notes', '00.json'), autoid: autoid(0), round: 1 }), stderr: '' } },
    { argv: ['checkpoint', '--state', 'pipeline.json', '--result', cpPayload], cwd: dirs.checkpoint, subcommand: 'checkpoint', stdinValues: [], complete: { status: 0, stdout: line({ schema: 'compile-checkpoint@1', written: 'compile-checkpoint.json', node: 'write_cases' }), stderr: '' } },
    { argv: ['stop', '--state', 'pipeline.json', '--hub', 'https://hub.example.invalid/mcp'], cwd: dirs.stop, subcommand: 'stop', stdinValues: ['synthetic-hub-token'], complete: { status: 0, stderr: '' }, empty: NO_KEY },
    // A folder that holds no compile: nothing is asked of the Hub and nothing moves.
    { argv: ['inputs', '--state', 'pipeline.json', '--open', 'open-compile.json', '--hub', 'https://hub.example.invalid/mcp'], cwd: dirs.aside, subcommand: 'inputs', stdinValues: ['synthetic-hub-token'], complete: { status: 0, stdout: line({ schema: 'compile-inputs@1', changed: [], unknown: [] }), stderr: '' }, empty: NO_KEY },
    { argv: ['finish-scope', '--state', 'pipeline.json', '--open', 'open-compile.json'], cwd: dirs.scope, subcommand: 'finish-scope', stdinValues: [], complete: { status: 0, stdout: line({ complete: false }), stderr: '' } },
    { argv: ['set-aside', '--state', 'pipeline.json', '--open', 'open-compile.json'], cwd: dirs.aside, subcommand: 'set-aside', stdinValues: [], complete: { status: 0, stdout: line({ schema: 'compile-set-aside@1', into: null, moved: [] }), stderr: '' } },
    { argv: ['answer', '--file', 'tool-answers/position', '--part', '1'], cwd: dirs.answer, subcommand: 'answer', stdinValues: [], complete: { status: 0, stdout: line(ANSWER_PART), stderr: '' } },
  ];
}

export async function buildLocalCliProbes(stagedCaseDir: string, workRoot: string): Promise<{ caseCompile: Record<string, CliProbe[]>; recompose: Record<string, CliProbe[]> }> {
  const invocations = await fixtureInvocations(workRoot, stagedCaseDir);
  const caseCompile: Record<string, CliProbe[]> = {};
  for (const [tool, spec] of Object.entries(invocations)) caseCompile[tool] = [{ argv: spec.argv, cwd: spec.cwd ?? workRoot, subcommand: null, stdinValues: [], complete: { status: 0 } }];
  for (const form of [['--methods', 'widget-seat'], ['--block', 'CAPTURE_COMPARE']]) caseCompile['tools/contract-lookup.ts']!.push({ argv: ['--run', 'contract-run', ...form], cwd: invocations['tools/contract-lookup.ts']!.cwd ?? workRoot, subcommand: null, stdinValues: [], complete: { status: 0 } });
  caseCompile['tools/pipeline.ts'] = await pipelineProbes(workRoot);
  const mergeDir = join(workRoot, 'open-merge');
  await mkdir(join(mergeDir, 'plans'), { recursive: true });
  await writeFile(join(mergeDir, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, ...frozenDocuments, subject: 'agile:mindmap:900001', product: 'widget', build: 'Fixture_Build_A', booking: 'run_01cccccccccccccccccccccccc', recompose_run: RUN_ID, recompose_record: `rec:${'a'.repeat(64)}`, plan_run: RUN_ID_2 }));
  caseCompile['tools/open-merge.ts'] = [{
    argv: ['--hub', 'https://hub.example.invalid/mcp', '--open', 'open-compile.json', '--plans', 'plans', '--model', 'synthetic-model', '--out', 'merge'], cwd: mergeDir, subcommand: null, stdinValues: ['synthetic-hub-token'],
    complete: { status: 65, stdout: kindLine({ kind: 'fault' }) },
    empty: NO_TOKEN,
  }];
  const rcWork = join(workRoot, 'rc-local'); await mkdir(rcWork, { recursive: true });
  await writeFile(join(rcWork, 'record.json'), JSON.stringify({ item: 'n/case1', method: { kind: 'declared', text: '合成方法', sources: ['ref'], basis: '合成依据' } }));
  return { caseCompile, recompose: { 'tools/check-record.ts': [{ argv: ['--file', 'record.json'], cwd: rcWork, subcommand: null, stdinValues: [], complete: { status: 0 } }] } };
}
