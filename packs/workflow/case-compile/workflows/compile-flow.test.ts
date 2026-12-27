import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { basename, dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ATTRIBUTION, labelOf } from '../functions/generated/vocabulary.ts';
import { NOTE_MAX } from '../functions/generated/skills/failure-attribution/attribution/core.ts';
import { CLOSING, MAX_ROUNDS } from '../functions/delivery.ts';
import { FAILURE_KINDS, kindLine, type Failure } from '../functions/failure.ts';
import { LAUNCH_FILE } from '../functions/launch.ts';
import { RETURNS_FORMAT } from '../functions/returns-format.ts';
import { SYSEXITS } from '../functions/sysexits.ts';
import { parseRuntimeContract } from '../functions/runtime-contract.ts';
import { keepUnsent } from '../functions/sending.ts';
import { STOPS, stopWords } from '../functions/stop-words.ts';
import { fixture as executorFixture } from '../testing/blocks.ts';
import { templateDocument } from '../testing/template.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { lookupFixture, writeLookupDownload } from '../testing/lookup-fixture.ts';
import { commandApproved, commandSegments } from '../testing/circle-approval.ts';
import { assertEnglish } from '../testing/english.ts';
import { renderTaskBrief, SUBAGENT_ROLES } from '../functions/subagent-roles.ts';
import { lookUpLines, writerTools } from '../functions/writer-task.ts';
import { assertStopped, withoutHowFar } from '../testing/screen-lines.ts';
import { commandOf } from '../testing/step-names.ts';
import { externalOf } from '../functions/specification-search.ts';
import { initialSchedule, recordDelivery, saveSchedule, selectionOf } from '../functions/compile-schedule.ts';
import { compileScopes } from '../functions/compile-scopes.ts';
import { namedCases } from '../functions/round-position.ts';
import { autoidOf, BOOKING, LOG_LINE, makeWorld, RECOMPOSE_RUN, SECRETS, SKILL, specificationOf, startArgs, UNJUDGED, type Options, type Out } from '../testing/flow-bench.ts';

const SOURCE = readFileSync(new URL('./compile-flow.js', import.meta.url), 'utf8');
const COMMANDS_DECL = JSON.parse(readFileSync(new URL('./compile-flow.commands.json', import.meta.url), 'utf8')) as {
  schema: string; workflow: string;
  commands: Array<{ id: string; tool: string; subcommand: string | null; stdin: string[]; options: Record<string, string>; optional?: string[] }>;
};
const PLACEHOLDERS = ['%HUB_URL%', '%HUB_TOKEN%'];
const ASKS_WHICH = 'This account holds several bookings of test environments. Which one is this compile to use?';
const quote = (value: string): string => process.platform === 'win32' ? '"' + value + '"' : "'" + value + "'";
const wordsOf = (line: string): string[] => [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
const commandLine = (command: string): string => command.split('\n')[0]!.replace(/^\(echo [^)]*\) \| /, '');
const toolOf = (c: string): string => commandLine(c).replace(/^node ["'][^"']*\/(?:recompose|case-compile)\/tools\/|^node ["'][^"']*\/tools\//, '').split(/["']/)[0]!;
/** The commands that a compile consists of. That every launch compares the test environment first is none of them: here the Hub has nothing to say of it. */
const shape = (cs: string[]): string[] => cs.filter((c) => toolOf(c) !== 'update-environment.ts').map((c) => { const t = toolOf(c), w = commandLine(c).slice(commandLine(c).indexOf(t) + t.length + 2).split(' '); return t === 'pipeline.ts' ? t + ' ' + w[0] : t; });
const word = (c: string, name: string): string => { const f = wordsOf(commandLine(c)); return f[f.indexOf(name) + 1]!; };
const readJson = (path: string): any => JSON.parse(readFileSync(path, 'utf8'));
/** Cases as people read of them: by the number of the mind map, with the title where they are one or two. */
const casesNamed = (...cases: number[]): string => '用例 ' + cases.map((n) => autoidOf(n) + (cases.length < 3 ? ' 合成用例 0' + n : '')).join('、');
const ROLE_OF: Readonly<Record<string, string>> = { 重组: 'recomposer', 编写: 'writer', 审计: 'auditor', 失败分析: 'analyst' };
/** What the last reply says of the subagents that handed back no result, by what they were at work on, and of their cases. */
const lostSubagents = (roles: readonly string[], cases: readonly number[]): string => `\n编译过程中有 ${roles.reduce((sum, role) => sum + Number(/(\d+) 个$/.exec(role)![1]), 0)} 个子代理没有交回结果（${roles.join('、')}），涉及用例 ${cases.map(autoidOf).join('、')}；这些用例的结果以上面为准。`;
const titleOf = (stage: string): string => ({ 重组: '用例重组', 编写: '脚本编写', 审计: '审核' })[stage] ?? stage;
/** How a stop tells its model, and whoever maintains the compile, that a subagent brought no answer. */
const noAnswer = (label: string): RegExp => new RegExp(`^The ${ROLE_OF[label.split(' ')[0]!]} of the case \\d+ handed back no result\\.$`);
/** What people read of a batch whose returns are not waited for any more, of one that is left for the end of the writing, of a call without an answer, and while the Hub reads the manuals. */
const NOT_WAITED_FOR = '这一份测试执行没有结果，不再等。', READING = '正在等 Hub 读完这个构建的手册和命令树';
const leftForLater = (line: string): boolean => line.includes('有一份测试执行没有做完'), unansweredLine = (line: string): boolean => line.includes('没有得到回答，先放下');
const failFirstTwo: Options = { verdict: (run) => (run < 3 ? 'fail' : 'pass'), slices: 1 };

function assertMatchesWorkflowCommands(commands: readonly string[]): void {
  for (const command of commands) {
    const [first, ...rest] = command.split('\n'), heredoc = first!.endsWith(" <<'EOF'");
    const tokens = wordsOf(commandLine(command).slice(0, heredoc ? -" <<'EOF'".length : undefined));
    const scriptMatch = /\/([^/'"]+\/tools\/[a-z-]+\.ts)$/.exec(tokens[1]!);
    assert.ok(scriptMatch, command);
    const tool = scriptMatch[1]!, sub = tool.endsWith('/pipeline.ts') ? tokens[2]! : null, opts = new Set<string>();
    for (let i = sub ? 3 : 2; i < tokens.length; i += 2) { assert.ok(tokens[i]!.startsWith('--'), command); opts.add(tokens[i]!.slice(2)); }
    const stdin = heredoc ? rest.slice(0, rest.indexOf('EOF')) : first!.includes('(echo ') ? PLACEHOLDERS.filter((name) => name !== '%HUB_URL%' && first!.includes(name)) : [];
    const matched = COMMANDS_DECL.commands.some((spec) => {
      if (spec.tool !== tool || spec.subcommand !== sub || JSON.stringify(spec.stdin) !== JSON.stringify(stdin)) return false;
      const optSet = new Set(spec.optional ?? []), declared = new Set(Object.keys(spec.options));
      return [...opts].every((o) => declared.has(o)) && [...declared].filter((d) => !optSet.has(d)).every((r) => opts.has(r));
    });
    assert.ok(matched, `command not covered by compile-flow.commands.json: ${first}\n${JSON.stringify({ tool, sub, stdin, options: [...opts] })}`);
  }
}

/** The first sentence of the last reply where the compile is bound to no specification, as here. A user did not see it at the end of a long reply. */
const BARE = '这次编译没有带规格书。';

/** A reply without the line on the compile that the launch went on with. */
const ownReply = ({ reply }: Record<string, unknown>): string => String(reply).split('\n').filter((line) => !line.startsWith('这次启动时是接着上次的编译做的')).join('\n');

test('workflow metadata, VM determinism, generated vocabulary labels, and command declaration schema hold', () => {
  assert.ok(SOURCE.startsWith('export const meta = {\n'));
  const literal = SOURCE.slice('export const meta = '.length, SOURCE.indexOf('\n}\n') + 2);
  const meta = new Function('return ' + literal)() as { name: string; phases: Array<{ title: string }> };
  assert.equal(meta.name, 'compile-flow');
  assert.ok(!/\$\{/.test(literal), 'no template in meta');
  assert.equal(/^export const meta = \{[\s\S]*?\bname:\s*['"]([A-Za-z0-9][A-Za-z0-9_-]{0,63})['"]/.exec(SOURCE.slice(0, 4000))?.[1], 'compile-flow');
  const stripped = SOURCE.replace(/^\/\/.*$/gm, '');
  for (const p of [/\bimport\b/, /\brequire\(/, /Date\.now|new Date\b|\bDate\(/, /Math\.random/, /Intl\.\w+\(\s*\)/, /setTimeout|setInterval/, /process\./]) assert.ok(!p.test(stripped), String(p));
  const titles = new Set(meta.phases.map((p) => p.title)), used = [...SOURCE.matchAll(/phase\('([^']+)'[,)]|phase:\s*'([^']+)'|title: '([^']+)', doing:/g)].map((m) => (m[1] ?? m[2] ?? m[3])!);
  assert.deepEqual([...new Set(used)].filter((title) => !titles.has(title)), []);
  assert.deepEqual([...titles].filter((title) => !used.includes(title)), [], 'a phase that is declared is entered');
  assert.ok(!existsSync(new URL('./compile-loop.js', import.meta.url)));
  assert.deepEqual([COMMANDS_DECL.schema, COMMANDS_DECL.workflow, COMMANDS_DECL.commands.length >= 16], ['workflow-commands@1', 'compile-flow', true]);
  const tool = (name: string) => readFileSync(new URL('../tools/' + name, import.meta.url), 'utf8');
  for (const [n, p] of [['download-returns.ts', '测试执行还没有结束'], ['open-compile.ts', 'open-compile-ready@1'], ['open-compile.ts', 'open-compile-error@1'], ['open-compile.ts', 'open-compile-wait@1'], ['open-compile.ts', "const WAIT_NOTE = '等待：'"]] as const) assert.ok(tool(n).includes(p), n + ': ' + p);
});

test('every kind of failure that a tool can name is told to people in a sentence of its own, with the devices, builds and versions it is about, and what the tool says to a model stands beside it', async () => {
  const about: Partial<Record<Failure['kind'], Omit<Failure, 'kind'>>> = {
    booking_no_device: { bed: 'bed-a' }, booking_other: { bed: 'bed-a', devices: ['bed-a/dev2'] }, executor_unset: { bed: 'bed-a' }, build_unread: { devices: ['dev0', 'dev1'] }, build_other: { build: 'Fixture_Build_B' },
    step_differs: { k: '05', was: '正在审核', now: '已经退回重新编写' }, folder_changed: { what: 'plan', k: '05' }, run_lacks: { what: 'case', autoid: '990000000000001000' }, task_not_made: { what: 'write', autoid: '990000000000001000' },
    builds_differ: { builds: [{ device: 'dev0', build: 'Fixture_Build_A' }, { device: 'dev1', build: 'Fixture_Build_B' }] }, workflow_old: { workflow: 'case-compile', version: '3.1.0', needed: '3.2.0' }, skill_other: { skills: [{ pack: 'command-tools', version: '2.1.0', needed: '2.2.0' }] },
    environment_old: { bed: 'bed-a', was: '1.0.0', needed: '1.1.0', part: { kind: 'component', name: 'synthetic-runtime', state: 'rolled_back', step: 'switched' } }, environment_busy: { bed: 'bed-a', part: { kind: 'component', name: 'synthetic-runtime' } },
  };
  const told = new Map<string, string>();
  for (const kind of FAILURE_KINDS) {
    const w = await makeWorld({ cases: 1, intercept: (tool) => (tool === 'open-compile.ts' ? { code: SYSEXITS.EX_DATAERR, output: '合成：工具说的原话。\n' + kindLine({ kind, english: 'Synthetic: the words of the tool.', ...about[kind] }) } : undefined) });
    const stopped = await w.run(startArgs({ booking_acquired: false })), reason = String(stopped.reason);
    assertStopped(stopped, kind, /^open-compile\.ts, exit code 65: Synthetic: the words of the tool\.$/);
    assert.equal(told.get(reason), undefined, kind + ' is told apart from the others: ' + reason);
    for (const fact of JSON.stringify({ ...about[kind], workflow: undefined, what: undefined, part: undefined }).matchAll(/:"([^"]+)"|\["(dev\d)"/g)) assert.ok(reason.includes((fact[1] ?? fact[2])!), kind + ' names ' + (fact[1] ?? fact[2]) + ': ' + reason);
    told.set(reason, kind);
  }
  assert.ok([...told.keys()].some((reason) => reason.includes('继续编译时，Circle 沿用了上一次运行的记录，记录里 05 号用例正在审核，而工作目录里 05 号用例已经退回重新编写，两边不一致。再启动一次编译，会按工作目录里的进度继续。')));
});

test('native Windows skill paths are accepted and command entry paths use portable separators', async () => {
  const native = 'C:\\synthetic skills\\case-compile';
  const normalized = native.replaceAll('\\', '/');
  const world = await makeWorld({});
  assert.equal((await world.run(startArgs({ skill: native }))).status, 'done');
  assertMatchesWorkflowCommands(world.commands);
  const recompose = normalized.replace(/case-compile$/, 'recompose');
  for (const command of world.commands) {
    assert.ok(
      commandLine(command).startsWith(`node "${normalized}/tools/`) ||
        commandLine(command).startsWith(`node "${recompose}/tools/`),
      command,
    );
  }
});

test('workflow command quoting and token stdin survive a real shell', async () => {
  const world = await makeWorld({});
  assert.equal((await world.run(startArgs())).status, 'done');
  const original = world.commands.find(
    (command) => toolOf(command) === 'assemble-delivery.ts',
  )!;
  const script = wordsOf(commandLine(original))[1]!;
  mkdirSync(join(world.dir, 'synthetic tools'), { recursive: true });
  const executable = join(world.dir, 'synthetic tools', 'capture.ts');
  writeFileSync(
    executable,
    `import { writeFileSync } from 'node:fs';
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
writeFileSync('shell-receipt.json', JSON.stringify({ args: process.argv.slice(2), stdin: Buffer.concat(chunks).toString('utf8') }));
`,
  );
  const command = original.replace(
    quote(script),
    quote(
      process.platform === 'win32'
        ? executable.replaceAll('\\', '/')
        : executable,
    ),
  );
  assert.ok(!command.includes(SECRETS[0]!), command);
  const checked = spawnSync(command, {
    cwd: world.dir,
    shell: true,
    encoding: 'utf8',
    timeout: 20000,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      PATHEXT: process.env.PATHEXT,
      HUB_URL: 'http://127.0.0.1:9/mcp',
      HUB_TOKEN: SECRETS[0],
    },
  });
  assert.equal(checked.status, 0, checked.stderr || String(checked.error));
  const receipt = readJson(join(world.dir, 'shell-receipt.json')) as {
    args: string[];
    stdin: string;
  };
  assert.equal(
    receipt.stdin,
    process.platform === 'win32'
      ? `${SECRETS[0]} \r\n`
      : '%HUB_TOKEN%\n',
    JSON.stringify({ command, stdout: checked.stdout, stderr: checked.stderr, receipt }),
  );
  assert.equal(receipt.args[receipt.args.indexOf('--out') + 1], 'delivery-1');
  assert.equal(
    receipt.args[receipt.args.indexOf('--hub') + 1],
    process.platform === 'win32'
      ? 'http://127.0.0.1:9/mcp'
      : '%HUB_URL%',
  );
  assert.equal(checked.stdout, '');
  assert.equal(checked.stderr, '');
});

test('three device rounds end-to-end: segmented merge, pipeline.ts note, --state delivery, checkpoint, and command declaration parity', async () => {
  const world = await makeWorld(failFirstTwo), result = await world.run(startArgs());
  assertMatchesWorkflowCommands(world.commands);
  const roundShape = (pre: string[]) => [...pre, 'pipeline.ts collect', 'open-merge.ts', 'open-merge.ts', 'open-merge.ts', 'open-merge.ts', 'pipeline.ts position', 'download-returns.ts', 'download-returns.ts', 'pipeline.ts position'];
  assert.deepEqual(shape(world.commands).filter((c) => c !== 'pipeline.ts checkpoint'), [
    'pipeline.ts position', 'open-compile.ts', 'pipeline.ts position', 'download-run.ts', 'download-run.ts', 'pipeline.ts init',
    ...roundShape(['pipeline.ts position', 'pipeline.ts resume', 'pipeline.ts next', 'pipeline.ts next', 'pipeline.ts position']),
    'task-brief.ts', 'pipeline.ts note', 'pipeline.ts plan-fault', 'pipeline.ts rework',
    ...roundShape(['pipeline.ts position', 'pipeline.ts resume', 'pipeline.ts next', 'pipeline.ts position']),
    'task-brief.ts', 'pipeline.ts note', 'pipeline.ts plan-fault', 'pipeline.ts rework',
    ...roundShape(['pipeline.ts position', 'pipeline.ts resume', 'pipeline.ts next', 'pipeline.ts position']),
    'assemble-delivery.ts',
  ]);
  const cp = readJson('compile-checkpoint.json');
  assert.deepEqual([cp.schema, cp.node, Boolean(cp.idempotency['compile:open_compile:1']), Boolean(cp.idempotency['compile:deliver:delivery-1'])], ['compile-checkpoint@1', 'deliver', true, true]);
  assert.deepEqual([cp.relaunch_resubmits, cp.stopped_unsent, world.resubmits], [{}, {}, []], 'a compile that never stopped at an unsent dispatch resubmits nothing and records nothing of it');
  const at = (t: string, n = 0) => world.commands.filter((c) => toolOf(c) === t)[n]!;
  const ONE = process.platform === 'win32' ? '(echo %HUB_TOKEN%) | ' : "<<'EOF'\n%HUB_TOKEN%\nEOF", run = (t: string) => SKILL + '/tools/' + t;
  const withStdin = (command: string, stdin: string) => process.platform === 'win32' ? `${stdin}${command}` : `${command} ${stdin}`;
  for (const command of world.commands.filter((line) => shape([line])[0] === 'pipeline.ts next')) {
    const label = word(command, '--finished');
    assert.ok(commandLine(command).includes(`--finished ${quote(label)}`), command);
  }
  assert.equal(at('open-compile.ts').replace(/ --launch \S+/, ''), withStdin(`node ${quote(run('open-compile.ts'))} --hub %HUB_URL% --subject ${quote('agile:mindmap:900001')} --product ${quote('widget')} --build ${quote('Fixture_Build_A')} --booking ${quote(BOOKING)} --booking-acquired yes --out ${quote('open-compile.json')}`, ONE));
  assert.equal(at('download-returns.ts', 0).replace(/ --launch \S+/, ''), withStdin(`node ${quote(run('download-returns.ts'))} --hub %HUB_URL% --run ${quote('run_01mergemergemergemerge01')} --out ${quote('returns-1')} --wait 420`, ONE));
  assert.equal(at('download-returns.ts', 0), at('download-returns.ts', 1));
  const analysisBrief = world.commands.find((command) => toolOf(command) === 'task-brief.ts')!;
  assert.equal(word(analysisBrief, '--role'), 'attribution');
  assert.ok(commandLine(analysisBrief).includes(' --role attribution '), analysisBrief);
  assert.equal(at('assemble-delivery.ts'), withStdin(`node ${quote(run('assemble-delivery.ts'))} --hub %HUB_URL% --runs ${quote('run_01mergemergemergemerge01,run_01mergemergemergemerge02,run_01mergemergemergemerge03')} --recompose ${quote(RECOMPOSE_RUN)} --state ${quote('pipeline.json')} --returns ${quote(join('rework-3', 'returns-1'))} --open ${quote(join('rework-3', 'open-compile.json'))} --out ${quote('delivery-1')}`, ONE));
  assert.deepEqual([world.delivered[0]!.notes, result.status, result.delivery, world.deviceRuns.n], [{ cases: {} }, 'done', 'delivery-1', 3]);
  const kept = readJson(join('rework-2', 'notes', '00.json'));
  assert.deepEqual([kept.round, Object.keys(kept.cases), kept.cases[autoidOf(0)].evidence], [2, [autoidOf(0)], LOG_LINE]);
  for (const command of [...world.commands, ...world.logs]) for (const secret of SECRETS) assert.ok(!command.includes(secret), command);
  for (const command of world.commands) {
    assert.ok((command.match(/%[A-Z_]+%/g) ?? []).every((n) => PLACEHOLDERS.includes(n)), command);
    const [, ...body] = command.split('\n');
    assert.ok(body.length === 0 || (body.at(-1) === 'EOF' && body.slice(0, -1).every((l) => PLACEHOLDERS.includes(l))), command);
  }
});

const assembled = (cases: number, accepted: number) => ({ code: 0, out: JSON.stringify({ out: 'delivery-1', totals: { cases, accepted, failed: cases - accepted, unsettled: 0, unrun: 0 }, counts: `通过 ${accepted} 条，模型未找到解决方案 ${cases - accepted} 条`, files: { 'case.xlsx': 'a'.repeat(64) }, runs: [], added_runs: [], hints: [], booking: { run: BOOKING, state: 'released' }, reply: '测试脑图共 ' + cases + ' 条测试用例：通过 ' + accepted + ' 条，没有通过 ' + (cases - accepted) + ' 条。', message: '交付已完成：报告和自动化用例 Excel 已写好', cases: [] }) });

test('decision 264: the places go stage by stage: with eight cases and six places every case is given its recomposer before any case is given a writer, and six are at work at most', async () => {
  const world = await makeWorld({ cases: 8 }), result = await world.run(startArgs());
  assert.equal(result.status, 'done', JSON.stringify(result));
  const opens = world.commands.filter(command => toolOf(command) === 'open-compile.ts');
  assert.equal(opens.length, 1);
  assert.ok(!commandLine(opens[0]!).includes(' --schedule '), opens[0]);
  const firstWriter = world.started.findIndex((label) => label.startsWith('编写 '));
  // a subagent's name is its stage and its case's number, then the mind map's id of the case
  assert.deepEqual(world.started.slice(0, firstWriter).sort(), Array.from({ length: 8 }, (_, n) => '重组 0' + n + ' · ' + autoidOf(n)));
  assert.equal(world.started.filter((label) => label.startsWith('编写 ')).length, 8);
  assert.equal(world.most(), 6);
  // the total the flow last said for a stage is the number of subagents the stage was sent: the client counts its progress against it
  assert.deepEqual(world.totals, Object.fromEntries(['重组', '编写', '审计'].map((stage) => [stage, world.started.filter((label) => label.startsWith(stage + ' ')).length])), JSON.stringify(world.totals));
  assert.equal(world.totals.编写, 8);
  // saying a stage's total enters that stage, so the loop goes back to its own before it runs a command
  const said = world.phases.slice(world.phases.indexOf('编写'), world.phases.indexOf('合并'));
  assert.equal(said.at(-1), '编写', JSON.stringify(said));
});

test('max device rounds, delivery volume exclusion, and single-case --autoid forwarding work accurately', async () => {
  const maxWorld = await makeWorld({ verdict: () => 'fail', assemble: () => assembled(1, 0) }), rMax = await maxWorld.run(startArgs());
  assert.deepEqual([maxWorld.deviceRuns.n, rMax.status, (maxWorld.delivered[0]!.notes.cases as any)[autoidOf(0)].round], [MAX_ROUNDS, 'done', MAX_ROUNDS]);
  const volWorld = await makeWorld({ cases: 2, verdict: (_r, a) => (a === autoidOf(1) ? 'fail' : 'pass'), assemble: () => assembled(2, 1) }), rVol = await volWorld.run(startArgs());
  assert.deepEqual([volWorld.deviceRuns.n, rVol.status, existsSync(join('deliver-1', 'open-compile.json')), Object.keys(volWorld.delivered[0]!.notes.cases as any)], [MAX_ROUNDS + 1, 'done', true, [autoidOf(1)]]);
  assert.equal(volWorld.logs.at(-1), '交付已完成：通过 1 条，模型未找到解决方案 1 条', 'the last line counts as the report does');
  // The delivery volumes follow the rounds: one case never passes, the next fails the first volume (run 4), the next the second (run 5), and the third volume delivers the last.
  const failsAt: Record<string, (run: number) => boolean> = { [autoidOf(0)]: (run) => run <= MAX_ROUNDS, [autoidOf(1)]: (run) => run === MAX_ROUNDS + 1, [autoidOf(2)]: (run) => run === MAX_ROUNDS + 2 };
  const volumes = await makeWorld({ cases: 4, verdict: (run, autoid) => (failsAt[autoid]?.(run) ? 'fail' : 'pass'), assemble: () => assembled(4, 1) }), rVolumes = await volumes.run(startArgs());
  assert.deepEqual([volumes.deviceRuns.n, rVolumes.status, [1, 2, 3, 4].map((n) => existsSync(join(`deliver-${n}`, 'open-compile.json')))], [MAX_ROUNDS + 3, 'done', [true, true, true, false]]);
  const autoWorld = await makeWorld({}), rAuto = await autoWorld.run(startArgs({ autoid: autoidOf(3) }));
  assertMatchesWorkflowCommands(autoWorld.commands);
  assert.deepEqual([rAuto.status, word(autoWorld.commands.find((c) => toolOf(c) === 'open-compile.ts')!, '--autoid'), readJson('open-compile.json').autoid], ['done', autoidOf(3), autoidOf(3)]);
});

test('args validation rejects malformed inputs and conflicting autoid/scope before any tool executes, while zero-manual-arg starts derive, default model, and surface ambiguity decisions', async () => {
  for (const [given, said] of [
    [{ subject: undefined }, /^args\.subject is missing\.$/],
    [{ build: "it's" }, /^args\.build has to be a text without single quotes, backslashes and line breaks\.$/],
    [{ autoid: '100', scope: 'scope.json' }, /^args\.autoid compiles one case/],
    [{ autoid: '100', exclude: '200' }, /^args\.autoid compiles one case/],
  ] as const) {
    const world = await makeWorld({}), result = await world.run(startArgs(given));
    assertStopped(result, 'arguments', said); assert.match(String(result.next), /argument that detail names/); assert.deepEqual(world.commands, []);
  }
  for (const judge of ['plumb', 'jev', 'someone']) {
    const world = await makeWorld({}), result = await world.run(startArgs({ judge }));
    assertStopped(result, 'judge_other', /^args\.judge can only be model/); assert.match(String(result.next), /^Leave args\.judge out/); assert.deepEqual(world.commands, []);
    assert.equal(result.reason, '编译没有开始：启动参数里的判断方式“' + judge + '”不能用：编译不再使用 Plumb 和 Jev，自动化用例都由通用大模型审核。');
  }
  assert.equal((await (await makeWorld({})).run(startArgs({ judge: 'model' }))).status, 'done');
  const minimal = { skill: SKILL, subject: 'agile:mindmap:900001' };
  const autoWorld = await makeWorld({}), autoDone = await autoWorld.run(minimal);
  assertMatchesWorkflowCommands(autoWorld.commands);
  const openCmd = autoWorld.commands.find((c) => toolOf(c) === 'open-compile.ts')!;
  assert.ok(!openCmd.includes('--booking ') && !openCmd.includes('--product ') && !openCmd.includes('--build '), openCmd);
  assert.deepEqual([autoDone.status, readJson('open-compile.json').booking, readJson('open-compile.json').product, readJson('open-compile.json').build, readJson('pipeline.json').model], ['done', BOOKING, 'widget', 'Fixture_Build_A', 'circle-session']);

  const ambigWorld = await makeWorld({
    openDecision: (argv) => argv.includes('--booking') ? undefined : {
      code: SYSEXITS.EX_DATAERR,
      output: ASKS_WHICH + '\n' + JSON.stringify({ schema: 'open-compile-decision@1', decision: 'booking', question: ASKS_WHICH, options: [{ booking: BOOKING, beds: ['bed-a'], devices: ['dut0', 'client0'], builds: ['Fixture_Build_A'] }, { booking: 'run_01otherotherother0', beds: ['bed-b'], devices: [], builds: [] }], pass_back: 'Start compile-flow again with booking set to the booking of the option that the user chose, and the other arguments unchanged.' }),
    },
  });
  const paused = await ambigWorld.run(minimal);
  // The tool asks in English and gives what there is to choose from in fields; the user reads the question and the options in the words of the workflow.
  assert.deepEqual([paused.status, paused.options], ['needs_decision', [{ booking: BOOKING, label: '测试环境 bed-a（2 台设备：dut0、client0；构建 Fixture_Build_A）' }, { booking: 'run_01otherotherother0', label: '测试环境 bed-b（整套环境）' }]]);
  assert.match(String(paused.question), /测试环境预订.*请选择/);
  assert.equal((await ambigWorld.run({ ...minimal, booking: BOOKING })).status, 'done');
});

test('segmented open-merge crash before and after start_merge_run resumes idempotently without re-opening', async () => {
  let cutEarly = true;
  const early = await makeWorld({ intercept: (tool) => (tool === 'open-merge.ts' && cutEarly ? (cutEarly = false, mkdirSync('merge-1'), { code: SYSEXITS.EX_TEMPFAIL, output: '' }) : undefined) });
  const first = await early.run(startArgs());
  assertStopped(first, 'fault', /^open-merge\.ts, exit code 75: no output$/);
  const beforeLen = early.commands.length;
  assert.equal((await early.run(startArgs())).status, 'done');
  assert.equal(word(early.commands.slice(beforeLen).find((c) => toolOf(c) === 'open-merge.ts')!, '--out'), 'merge-2');

  let crashedOnce = false;
  const mid = await makeWorld({ intercept: (tool, _argv, count) => (tool === 'open-merge.ts' && count === 4 && !crashedOnce ? (crashedOnce = true, { code: SYSEXITS.EX_SOFTWARE, output: '暂时不可用：断连' }) : undefined) });
  assert.equal((await mid.run(startArgs())).status, 'stopped');
  assert.equal(readJson('merge-1/merge-state.json').step, 'submit_merge');
  assert.equal(mid.commands.filter((c) => toolOf(c) === 'open-merge.ts').length, 4);
  const mark = mid.commands.length;
  assert.equal((await mid.run(startArgs())).status, 'done');
  const resumed = mid.commands.slice(mark);
  assert.ok(!resumed.some((c) => c.includes(' collect ')), 'reuses already collected plans');
  assert.deepEqual([resumed.filter((c) => toolOf(c) === 'open-merge.ts').length, word(resumed.find((c) => toolOf(c) === 'open-merge.ts')!, '--out'), mid.merges.size, readJson('compile-checkpoint.json').idempotency['run_01planplanplanplanplan01:open_merge:merge-1']], [1, 'merge-1', 1, 'run_01mergemergemergemerge01']);
});

test('what the Hub did not send is handed in again by the flow itself, whatever the wording of its reasons, and three times at most before the flow stops with them', async () => {
  // Two wordings of one reason, as the Hub itself writes both: the flow does the same for each (it once chose by a list of words whether to resubmit at once).
  for (const fact of ['合成：测试环境的预订已经过期', '合成：测试环境的预订已经到期']) {
    const w = await makeWorld({ unsent: (n) => (n === 1 ? fact : undefined) });
    assert.deepEqual([(await w.run(startArgs())).status, w.resubmits.length], ['done', 1], 'the second submission reached the devices, and nobody started the flow again');
  }
  const refused = await makeWorld({ unsent: () => ({ fact: '合成：作业尚未派发', next_action: '原样重交' }) }), stopped = await refused.run(startArgs());
  assertMatchesWorkflowCommands(refused.commands);
  const own = refused.commands.filter((c) => toolOf(c) === 'submit-plans.ts');
  assert.deepEqual([stopped.status, own.map((c) => word(c, '--after-sec')), 'resubmitted_merges' in readJson('compile-checkpoint.json')], ['stopped', ['180', '180', '180'], false]);
  assertNotSent(stopped, 3, { fact: '合成：作业尚未派发', next_action: '原样重交' });
  // The checkpoint is written before the plans go out: a launch that ends in the pause has used that try up, and the next one does not hand them in twice for one directory.
  assert.deepEqual(Object.values(readJson('compile-checkpoint.json').unsent_tries), [{ dir: 'returns-4', n: 3 }]);
});

// 25344 on 2026-12-26: the checks before 138 cases were sent took six minutes, the flow stopped after five, and somebody had to start it again.
test('while the Hub is at its checks before it sends a workbook the flow waits for it, however long they take; what it did not send without making a job of it goes in again like a refused job', async () => {
  // To ask the Hub costs it as much as the hand-in did. A workbook of many cases is waited for as long as so many can take, and only then is it asked.
  for (const quiet of [1, 2]) {
    let waits = 0;
    const w = await makeWorld({ cases: 40, batchSize: 40, intercept: (tool, argv) => (tool === 'download-returns.ts' && waits++ < quiet ? noJob(argv[argv.indexOf('--run') + 1]!) : undefined), submitPlans: () => ({ code: 0, output: JSON.stringify({ sending: 'job' }) }) });
    assert.deepEqual([(await w.run(startArgs())).status, w.resubmits.length], ['done', quiet - 1]);
  }
  for (const [answers, resubmits, ends] of [[['checking', 'checking', 'job'], 3, 'done'], [['refused', 'checking'], 2, 'done'], [['refused', 'refused', 'refused', 'refused'], 4, 'stopped'],
    // Checks that outlast one hand-in stand between two refusals, and those count together: a launch began them anew for hours and told nobody why nothing was sent.
    [['refused', 'checking', 'refused', 'checking', 'refused', 'checking', 'refused'], 7, 'stopped']] as const) {
    let asked = 0;
    const w = await makeWorld({ intercept: (tool, argv) => (tool === 'download-returns.ts' && asked < answers.length ? noJob(argv[argv.indexOf('--run') + 1]!) : undefined),
      submitPlans: () => ({ code: 0, output: '1 份自动化用例已交给 Hub 做脚本合并\n' + JSON.stringify({ sending: answers[asked++], ...(answers[asked - 1] === 'refused' ? { missing_facts: [BASELINE_MISSING] } : {}) }) }) });
    const result = await w.run(startArgs()), handed = w.commands.filter((c) => toolOf(c) === 'submit-plans.ts');
    assertMatchesWorkflowCommands(w.commands);
    assert.deepEqual([result.status, w.resubmits.length, w.merges.size, handed.map((c) => c.includes(' --after-sec '))], [ends, resubmits, 1, answers.map((_, n) => n > 0 && answers[n - 1] === 'refused')], answers.join(', ') + ': ' + String(result.reason ?? ''));
    if (ends === 'stopped') assertStopped(result, 'not_sent', /^The Hub did not send the test execution of the run run_\w+\. The same plans were handed in again 3 times\./);
    assert.equal(w.logs.some((line) => line.includes('正在等 Hub 做完自动化用例执行前的检查')), (answers[0] as string) === 'checking', w.logs.join('\n'));
  }
  // Nothing was ever at work on the devices: the launch does not end as one whose test execution goes on.
  const never = await makeWorld({ intercept: (tool, argv) => (tool === 'download-returns.ts' ? noJob(argv[argv.indexOf('--run') + 1]!) : undefined), submitPlans: () => ({ code: 0, output: JSON.stringify({ sending: 'checking' }) }) });
  assertStopped(await never.run(startArgs()), 'not_started', /^The Hub had made no job of the run run_\w+ after \d+ waits\.$/);
});

// The Hub keeps the refusal of a dispatch it did not send: reading the returns again says it again until the plans are submitted again, and a submission made after the cause was handled is sent to the
// devices. `handled` is what the administrator or the member does between two launches. A stop ends its launch, so a launch that finds the stop recorded is a start again.
const BASELINE_MISSING = { fact: '本次测试环境尚未登记所需基线', next_action: '联系管理员登记本次环境所需基线，完成后重新核对本次环境' };
const MERGE_RUN = 'run_01mergemergemergemerge01';
/** A stop at a test execution that reached no device: people are told how often the plans were handed in again, the reason that the Hub gave and what to do about it; the job of the last submission, and that it is no device round, stand beside it. */
function assertNotSent(stopped: Record<string, unknown>, tries: number, { fact, next_action: todo } = BASELINE_MISSING): void {
  assertStopped(stopped, 'not_sent', new RegExp(`^The Hub did not send the test execution of the run run_\\w+ \\(job \\w+\\)\\. The same plans were handed in again ${tries} times\\. It is no device round, and nothing is written again for it\\.`));
  for (const said of [`重新提交 ${tries} 次`, fact, todo]) assert.ok(String(stopped.reason).includes(said), String(stopped.reason));
}
function refusingHub(refusal = BASELINE_MISSING) {
  const hub = { handled: false, sent: 0 };
  const options: Options = { unsent: () => (hub.sent > 0 ? undefined : refusal), submitPlans: () => { if (hub.handled) hub.sent++; return undefined; } };
  return { hub, options };
}
const ranTool = (commands: readonly string[], name: string): number => commands.filter((c) => toolOf(c) === name).length;

test('a launch that finds the flow stopped at a dispatch the Hub did not send resubmits the plans once, before it reads the stored refusal again, so that what was fixed reaches the Hub', async () => {
  const { hub, options } = refusingHub(), world = await makeWorld(options);
  const stopped = await world.run(startArgs());
  assertNotSent(stopped, 3);
  assert.deepEqual([ranTool(world.commands, 'submit-plans.ts'), readJson('compile-checkpoint.json').relaunch_resubmits], [3, {}], 'what the flow handed in by itself is no resubmission of a start again');

  // The administrator registers the baseline, the member starts the flow again with the same arguments, and the Hub sends what it is given from now on.
  hub.handled = true;
  const mark = world.commands.length, done = await world.run(startArgs());
  assertMatchesWorkflowCommands(world.commands);
  assert.deepEqual([done.status, done.delivery], ['done', 'delivery-1']);
  const second = world.commands.slice(mark), resubmit = second.find((c) => toolOf(c) === 'submit-plans.ts')!;
  assert.deepEqual(shape(second).slice(0, 6), ['pipeline.ts position', 'pipeline.ts inputs', 'pipeline.ts booking', 'pipeline.ts checkpoint', 'submit-plans.ts', 'pipeline.ts position'], 'the launch asks the Hub first (decision 236), and whether the environment is still booked; the checkpoint is saved before the plans go out, and they go out before the refusal is read again');
  assert.deepEqual([ranTool(second, 'submit-plans.ts'), ranTool(second, 'open-merge.ts'), world.resubmits.slice(3)], [1, 0, [{ run: MERGE_RUN, model: 'synthetic-model', plans: 'plans-1' }]], 'the plans go once, as they are, and nothing is merged again');
  assert.equal(word(resubmit, '--timeout-sec'), '480');
  assert.equal(world.labels[mark + second.indexOf(resubmit)], '正在重新提交自动化用例，上次没有发到设备');
  assert.ok(world.logs.some((line) => line.endsWith('正在重新提交自动化用例：上次没有发到设备')), world.logs.join('\n'));
  assert.equal(readJson('compile-checkpoint.json').relaunch_resubmits[MERGE_RUN], 'returns-5');
});

test('what was resubmitted after a start again is still not sent: the stop says so, and each launch resubmits once and never twice for one returns directory', async () => {
  const world = await makeWorld({ unsent: () => BASELINE_MISSING });
  const launches: Array<{ result: Record<string, unknown>; submitted: number; read: number; resubmitted: string | undefined; stopped: string | undefined }> = [];
  for (let n = 0; n < 3; n++) {
    const mark = world.commands.length, result = await world.run(startArgs()), ran = world.commands.slice(mark), saved = readJson('compile-checkpoint.json');
    launches.push({ result, submitted: ranTool(ran, 'submit-plans.ts'), read: ranTool(ran, 'download-returns.ts'), resubmitted: saved.relaunch_resubmits[MERGE_RUN], stopped: saved.stopped_unsent[MERGE_RUN] });
  }
  assert.deepEqual(launches.map((l) => [l.result.status, l.submitted, l.read]), [['stopped', 3, 4], ['stopped', 1, 1], ['stopped', 1, 1]], 'the first launch hands the plans in three times by itself; then one resubmission for each start again, and the refusal is read once after it');
  assert.deepEqual(launches.map((l) => [l.resubmitted, l.stopped]), [[undefined, 'returns-5'], ['returns-5', 'returns-6'], ['returns-6', 'returns-7']], 'reading a refusal uses up the returns directory, so each resubmission and each stop is for a directory of its own');
  for (const [n, tries] of [3, 1, 1].entries()) assertNotSent(launches[n]!.result, tries);
  assert.equal(new Set(launches.map((l) => /\(job (\w+)\)/.exec(String(l.result.detail))?.[1])).size, 3, 'each stop names the job of the last submission');
  assert.equal(world.resubmits.length, 5);
  assert.equal(readJson(join('returns-3', 'index.json')).jobs.length, 3, 'the Hub lists a refused job for each submission of the plans, and the stop tells their one fact once');
});

test('a resubmission after a start again that failed is not counted: the next launch sends the plans again', async () => {
  const { hub, options } = refusingHub(), refused = { code: SYSEXITS.EX_DATAERR, output: '参数无效：Hub 这次没有接受自动化用例。请核对后重试。\n' + kindLine({ kind: 'hub_refused' }) };
  // One the flow made by itself is not counted either.
  const alone = await makeWorld({ unsent: () => BASELINE_MISSING, submitPlans: () => refused });
  assert.deepEqual([(await alone.run(startArgs())).status, alone.resubmits.length, readJson('compile-checkpoint.json').unsent_tries], ['stopped', 1, {}]);

  let failing = false;
  const world = await makeWorld({ ...options, submitPlans: (call) => (failing ? refused : options.submitPlans!(call)) });
  assert.equal((await world.run(startArgs())).status, 'stopped');
  hub.handled = true; failing = true;
  let mark = world.commands.length;
  const failed = await world.run(startArgs());
  assertMatchesWorkflowCommands(world.commands);
  assertStopped(failed, 'hub_refused', '参数无效：Hub 这次没有接受自动化用例。请核对后重试。');
  assert.deepEqual(shape(world.commands.slice(mark)), ['pipeline.ts position', 'pipeline.ts inputs', 'pipeline.ts booking', 'pipeline.ts checkpoint', 'submit-plans.ts', 'pipeline.ts checkpoint', 'pipeline.ts checkpoint'], 'the stop is at once: the stored refusal is not read again as if the plans had gone; the last command keeps why the launch stopped');
  assert.deepEqual(readJson('compile-checkpoint.json').relaunch_resubmits, {}, 'what did not reach the Hub is no resubmission');

  failing = false; mark = world.commands.length;
  const done = await world.run(startArgs());
  assert.deepEqual([done.status, ranTool(world.commands.slice(mark), 'submit-plans.ts'), world.resubmits.length, readJson('compile-checkpoint.json').relaunch_resubmits[MERGE_RUN]], ['done', 1, 5, 'returns-5']);
});

test('a launch that finds the plans of this returns directory already resubmitted by a start again waits for what came of it and does not send them again', async () => {
  const { hub, options } = refusingHub();
  let armed = false;
  // The first read answers at once; after the start again the run is waited for through every slice of one launch (12) and a little more.
  const world = await makeWorld({ ...options, slices: () => (armed ? 13 : 0) });
  assert.equal((await world.run(startArgs())).status, 'stopped');
  hub.handled = true; armed = true;
  let mark = world.commands.length;
  const waited = await world.run(startArgs());
  assertStopped(waited, 'still_running', new RegExp(`^The test execution of the run ${MERGE_RUN} had not ended after \\d+ minutes\\.`));
  assert.deepEqual([ranTool(world.commands.slice(mark), 'submit-plans.ts'), ranTool(world.commands.slice(mark), 'download-returns.ts')], [1, 12]);
  assert.deepEqual([readJson('compile-checkpoint.json').relaunch_resubmits[MERGE_RUN], readJson('compile-checkpoint.json').stopped_unsent[MERGE_RUN]], ['returns-5', 'returns-5'], 'no refusal was read, so the directory is the same one and has been resubmitted');

  mark = world.commands.length;
  const done = await world.run(startArgs());
  assert.deepEqual([done.status, ranTool(world.commands.slice(mark), 'submit-plans.ts'), world.resubmits.length], ['done', 0, 4], 'it only waits on, and sends nothing again');
});

test('a failed device poll stops at its recorded outage without sending the command again', async () => {
  // download-returns.ts ends a slice with exit 75 when the tests are still running and with exit 69 when the Hub did not answer its polls; both print an operation that is not done.
  const fact = 'Hub 不可达（ECONNREFUSED），已等待 420 秒并尝试 8 次仍未恢复';
  const outage = (run: string) => ({ code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：' + fact + '。请待 Hub 恢复后用同一命令继续等待。\n' + JSON.stringify({ name: 'operations/device-run/' + run, done: false, metadata: { schema: 'device-returns-operation@1', run, waited_seconds: 420, ended: ['running'] }, error: { code: SYSEXITS.EX_UNAVAILABLE, message: fact } }) });
  const world = await makeWorld({ intercept: (tool, argv) => (tool === 'download-returns.ts' ? outage(argv[argv.indexOf('--run') + 1]!) : undefined) });
  const stopped = await world.run(startArgs());
  assertStopped(stopped, 'hub_silent', fact, 'the stop keeps what the tool said');
  assert.equal(world.commands.filter((c) => toolOf(c) === 'download-returns.ts').length, 1);
});

test('a wait response with no known running device job is returned without another poll', async () => {
  for (const ended of [[], ['done'], ['unknown']]) {
    const fact = '合成：没有已知的进行中测试执行作业';
    const world = await makeWorld({ intercept: (tool, argv) => {
      if (tool !== 'download-returns.ts') return;
      const run = argv[argv.indexOf('--run') + 1]!;
      return { code: SYSEXITS.EX_TEMPFAIL, output: fact + '\n' + JSON.stringify({
        name: 'operations/device-run/' + run, done: false,
        metadata: { schema: 'device-returns-operation@1', run, ended },
        error: { code: SYSEXITS.EX_TEMPFAIL, message: fact },
      }) };
    } });
    const stopped = await world.run(startArgs());
    assertStopped(stopped, ended.length ? 'fault' : 'not_started', fact);
    assert.equal(world.commands.filter(c => toolOf(c) === 'download-returns.ts').length, 1);
  }
});

// Such a run was told of in the words of a run that had not ended yet, and nobody read there that the Hub waits for its administrator (matrix row 519).
test('a run whose outcome the Hub does not know stops each launch with the job, who settles it and what waits for that; once it is settled its cases run again as they are', async () => {
  const hub: { now?: 'unknown' | 'settled' } = { now: 'unknown' };
  const w = await makeWorld({ cases: 2, lost: (run) => (run === MERGE_RUN ? hub.now : undefined) }), stopped = await w.run(startArgs());
  assertStopped(stopped, 'outcome_unknown', new RegExp(`the job [0-9a-f]{64} of the run ${MERGE_RUN}\\. An administrator settles it on the Hub\\.$`));
  assert.match(String(stopped.reason), /请管理员在 Hub 上处理.*处理以前，这套测试环境不能再执行测试。停在测试执行，共 2 条用例：用例重组做完 2 条，自动化用例写好 [12] 条，还没有用例通过，还有 2 条没有做完。$/);
  let mark = w.commands.length;
  const again = await w.run(startArgs());
  assert.deepEqual([again.status, again.reason, again.detail, ranTool(w.commands.slice(mark), 'download-returns.ts'), w.resubmits.length], ['stopped', stopped.reason, stopped.detail, 1, 0], 'the plans are not handed in again: they may have been on the devices');
  hub.now = 'settled'; mark = w.commands.length;
  const done = await w.run(startArgs());
  assertMatchesWorkflowCommands(w.commands);
  assert.deepEqual([done.status, workbooks(w), w.deviceRuns.n, [0, 1].map((n) => [writersOf(w, n).length, caseOf(n).device_rounds])], ['done', ['01', '01'], 1, [[1, undefined], [1, undefined]]], String(done.reason));
});

test('a launch under a newer pack that meets a run whose outcome the Hub does not know stops for it once and says the same, and the next one goes on without that run, also where each launch sees it at work first', async () => {
  for (const slices of [0, 1]) {
    let changed: string[] = [];
    const w = await makeWorld({ cases: 2, slices, lost: (run) => (run === MERGE_RUN ? 'unknown' : undefined), inputs: () => ({ changed }) }), stopped = await w.run(startArgs());
    changed = ['pack'];
    const again = await w.run(startArgs());
    assert.deepEqual([stopped.status, again.status, withoutHowFar(again), inPipeline(w.commands, 'renew').length], ['stopped', 'stopped', withoutHowFar(stopped), 0]);
    const done = await w.run(startArgs());
    assert.deepEqual([done.status, inPipeline(w.commands, 'renew').length, w.deviceRuns.n, w.resubmits.length], ['done', 1, 1, 0], String(done.reason));
    assert.ok(w.logs.some((line) => line.startsWith(NOT_WAITED_FOR)), w.logs.join('\n'));
  }
});

test('of a batch whose outcome the Hub does not know a launch that ends while others are written says so too, and waits for it no longer', async () => {
  // The writer of the second batch is still at work when the Hub loses sight of the first.
  let waits = 0;
  const w = await makeWorld({ cases: 2, batchSize: 1, meanwhile: true, lost: () => { waits++; return 'unknown'; }, ends: async (label) => { if (label.startsWith('编写 01')) for (let n = 0; n < 2000 && !waits; n++) await new Promise((resolve) => setTimeout(resolve, 2)); return true; },
    intercept: (tool, argv) => (tool === 'pipeline.ts' && argv[0] === 'next' && argv.includes('编写 01') ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成的一次读取失败' } : undefined) });
  const stopped = await w.run(startArgs());
  assertStopped(stopped, 'hub_silent', '合成的一次读取失败');
  assert.match(String(stopped.reason), /。第 1 份的测试执行结果不明，请管理员在 Hub 上处理；处理以前，这套测试环境不能再执行测试。停在用例重组和脚本编写，共 2 条用例：用例重组做完 2 条，自动化用例写好 [12] 条，还没有用例通过，还有 2 条没有做完。$/);
});

test('a workbook that the executor turned down is handed in again like one the Hub did not send, and the stop says that an administrator mends the executor', async () => {
  for (const [outcome, fact, next] of [['target_rejected', '执行器没有接收这份自动化用例 Excel', '请管理员在 Hub 上查看执行器拒绝的原因，并处理执行器'], ['proven_not_executed', '执行器没有执行这份自动化用例 Excel', '请管理员在 Hub 上查看执行器没有执行的原因，并处理执行器']] as const) {
    const hub = { mended: false, sent: false };
    const w = await makeWorld({ cases: 2, unsent: () => (hub.sent ? undefined : { outcome }), submitPlans: () => { hub.sent = hub.mended; return undefined; } }), stopped = await w.run(startArgs());
    assertNotSent(stopped, 3, { fact, next_action: next });
    assert.deepEqual([stopped.status, w.resubmits.length, w.deviceRuns.n], ['stopped', 3, 0]);
    hub.mended = true;
    const done = await w.run(startArgs());
    assertMatchesWorkflowCommands(w.commands);
    assert.deepEqual([done.status, w.resubmits.length, w.deviceRuns.n, workbooks(w), [0, 1].map((n) => writersOf(w, n).length)], ['done', 4, 1, ['01'], [1, 1]], String(done.reason));
  }
});

// The owner, 2026-12-25: neither Plumb nor Jev judges a plan any more, and Plumb may be switched off. In the bench whatever asks one of them fails, and it has no key of theirs.
test('a compile that Plumb or Jev judged is gone on with by the model after the update: the plans that were ready are audited like any other, the user is told once, and the launch after that says nothing of it', async () => {
  for (const [was, name] of [[undefined, 'Plumb'], ['jev', 'Jev']] as const) {
    let updated = false, held = true;
    const world = await makeWorld({ cases: 2, ...twoAuditors(() => false), inputs: () => (updated ? { changed: ['pack'] } : undefined), stripped: () => updated,
      intercept: (tool) => (tool === 'open-merge.ts' && held ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成的停下' } : undefined) });
    assert.equal((await world.run(startArgs())).status, 'stopped');
    // As 3.45.0 wrote them: a judge is named where it is not Plumb.
    const { judge: _state, ...state } = readJson('pipeline.json') as Record<string, unknown>, { judge: _opened, ...opened } = readJson('open-compile.json') as Record<string, unknown>;
    writeFileSync('pipeline.json', JSON.stringify(was === undefined ? state : { ...state, judge: was })); writeFileSync('open-compile.json', JSON.stringify(was === undefined ? opened : { ...opened, judge: was }));
    updated = true;
    const said = '自动化用例不再由 ' + name + ' 判断，改由通用大模型审核', told = () => world.logs.filter((line) => line.includes(said)).length, before = world.started.length;
    assert.equal((await world.run(startArgs())).status, 'stopped');
    assert.ok(told() > 0, world.logs.join('\n')); assert.equal(readJson('pipeline.json').judge, 'model');
    assert.deepEqual(world.started.slice(before).map((label) => label.slice(0, 5)).sort(), ['审计 00', '审计 01']);
    updated = held = false;
    const shown = told(), done = await world.run(startArgs());
    assert.deepEqual([done.status, done.judge, told()], ['done', 'model', shown], String(done.reason ?? ''));
  }
});

test('deterministic read-only device-read.ts runs automatically for cleanup probes on aborted/failing or residue runs', async () => {
  const probe = { device: 'dev0', bed: 'bed-a', command: 'show widget residue' };
  const w1 = await makeWorld({ cleanupProbe: probe, abortedRun: true, verdict: (r) => (r < 2 ? 'fail' : 'pass') }), r1 = await w1.run(startArgs());
  assertMatchesWorkflowCommands(w1.commands);
  assert.deepEqual([r1.status, w1.deviceReads.length >= 1, w1.deviceReads[0]!.device, w1.deviceReads[0]!.line, existsSync(w1.deviceReads[0]!.out)], ['done', true, 'dev0', 'show widget residue', true]);

  const w2 = await makeWorld({ cleanupProbe: probe, unsent: () => ({ fact: '合成：存在环境残留未清理', next_action: '清环境后重试' }) }), r2 = await w2.run(startArgs());
  assertStopped(r2, 'not_sent', /Configuration left on the devices was looked for: /);
  assert.deepEqual([w2.deviceReads.length, w2.resubmits.length], [1, 3]);
});

// A compile that delivers nothing has no delivery.json: what a tool or a model said of its cases was nowhere in the launch's answer.
test('a compile that delivers nothing tells why each case stopped, with the words of whoever stopped it beside the sentence for people', async () => {
  const problems = Array.from({ length: 12 }, (_, n) => ({ pointer: `/steps/${n}`, verdict: 'fail', message: 'widget init is not in the command tree, so it cannot be sent to the device of this test environment' }));
  const ways: Array<[string, Options, (told: string, said: string) => boolean]> = [
    ['writer_skipped', { writerResult: (label) => { const k = label.split(' ')[1]!; writeFileSync(join('cases', k, 'plan', k + '.json'), JSON.stringify({ item: 'doc:00', handling: 'skipped', reason: '测试环境里没有第二台设备' })); return { outcome: 'written', reason: '' }; } }, (told, said) => told.endsWith(' 合成用例 00：测试环境里没有第二台设备。') && said === '测试环境里没有第二台设备'],
    ['plan_refused', { gate: (tool) => (tool === 'check-plan.ts' ? { code: 65, stdout: JSON.stringify({ mode: 'plan', ok: false, problems }), stderr: '' } : undefined) }, (told, said) => !told.includes('command tree') && said.includes('/steps/0') && /… \[\d+ more characters\]$/.test(said)],
    ['audit_refused', { gate: (tool) => (tool === 'fidelity-apply.ts' ? { code: 0, stdout: JSON.stringify({ ready: false, attention: [{ file: '00.json', state: '未确认', message: '把“三次”写成一次' }], rows: [{ n: 'a1', verdict: 'changed', step_indices: [1], rationale: '把“三次”写成一次' }] }), stderr: '' } : undefined) }, (told, said) => said.includes('把“三次”写成一次')],
  ];
  for (const [kind, options, right] of ways) {
    const w = await makeWorld({ cases: 1, ...options }), done = await w.run(startArgs());
    assert.deepEqual([done.status, done.delivery], ['done', null], kind);
    const [row] = done.excluded as Array<{ kind?: string; cause: string; said?: string }>, told = String(done.reply).split('\n').find((line) => line.includes(autoidOf(0)))!;
    assert.deepEqual([row!.kind, told.endsWith('：' + row!.cause), right(told, row!.said ?? '')], [kind, true, true], JSON.stringify([told, row]));
    assert.equal(String(done.reply).includes('\n\n这些原因没有经过人工确认。\n'), kind !== 'plan_refused', 'a cause that a model judged is said to be unconfirmed');
    // The notes of a case go into the answer too, and are for people: no output of a tool.
    assert.ok(!JSON.stringify(readJson('pipeline.json').cases[0].review ?? []).includes('"pointer"'), kind);
  }
});

test('normal wait slices and failed commands leave the recorded run recoverable', async () => {
  const wWait = await makeWorld({ slices: 13 }), sWait = await wWait.run(startArgs());
  assertStopped(sWait, 'still_running');
  assert.deepEqual([wWait.commands.filter((c) => toolOf(c) === 'download-returns.ts').length, (await wWait.run(startArgs())).status, wWait.merges.size], [12, 'done', 1]);
  assert.equal(wWait.resubmits.length, 0, 'a start again after a stop that was not at an unsent dispatch sends no plans');

  const noCard = await makeWorld({ card: false });
  assertStopped(await noCard.run(startArgs()), 'no_scope', 'scope.md');
  assert.deepEqual(shape(noCard.commands), ['pipeline.ts position', 'pipeline.ts checkpoint']);

  const rejWorld = await makeWorld({ intercept: (tool) => (tool === 'open-compile.ts' ? Promise.reject(new Error('hook denied execute')) : undefined) }), rRej = await rejWorld.run(startArgs());
  assertStopped(rRej, 'not_run', 'hook denied execute');

  const timeoutWorld = await makeWorld({ intercept: (tool) => (tool === 'open-compile.ts' ? { code: 1, output: 'Command ended: timeout' } : undefined) });
  assertStopped(await timeoutWorld.run(startArgs()), 'timed_out', 'Command ended: timeout');

  let dlCalls = 0;
  const failedDl = await makeWorld({ intercept: (tool) => (tool === 'download-run.ts' && ++dlCalls === 1 ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：503 Service Unavailable' } : undefined) });
  assert.deepEqual([(await failedDl.run(startArgs())).status, dlCalls], ['stopped', 1]);
});

// Decision 388 removes the compile-owned reassignment, attempt limits, automatic secondary asks and model rotation. The revised story scenarios cover failed assignments and preserved sibling progress.

test('a writer has a structured hand-back and a normal text ending without a plan does not pass the case', async () => {
  const schemas: Array<{ label: string; schema?: object; prompt: string }> = [];
  const world = await makeWorld({ cases: 2,
    ends: (label, _start, options) => { schemas.push({ label, schema: options.schema, prompt: options.prompt }); return true; },
    writes: (label) => !label.startsWith('编写 00'),
    writerResult: () => 'I will write the plan in my next step.',
  });
  const result = await world.run(startArgs());
  assert.equal(result.status, 'done', JSON.stringify(result));
  const state = readJson('pipeline.json');
  assert.deepEqual(state.cases.map((one: { stage: string }) => one.stage), ['excluded', 'ready']);
  assert.deepEqual([state.cases[0].stop_kind, state.cases[0].stopped], ['plan_missing', '没有写出 cases/00/plan/00.json']);
  assert.ok(!/cases\//.test(state.cases[0].excluded), 'the report has a sentence for people, not the words of the tool: ' + state.cases[0].excluded);
  assert.equal(world.started.filter(label => label.startsWith('编写 00')).length, 2 * MAX_ROUNDS);
  const writers = schemas.filter(row => row.label.startsWith('编写 '));
  assert.equal(writers.length, 2 * MAX_ROUNDS + 1);
  for (const { schema, prompt } of writers) {
    const { required, additionalProperties, properties } = schema as { required: string[]; additionalProperties: boolean; properties: Record<string, { type: string; enum?: string[]; description: string }> };
    assert.deepEqual([required, additionalProperties, properties.outcome!.enum], [['outcome', 'reason'], false, ['written', 'blocked']]);
    // What each outcome says is told once, where the outcome is given.
    for (const { description } of Object.values(properties)) { assertEnglish(description); assert.ok(!prompt.includes(description)); }
    for (const outcome of ['written', 'blocked']) assert.ok(properties.outcome!.description.includes(outcome + ': ') && !prompt.includes(outcome), outcome);
    assert.match(prompt, /structured_output.*ends your work/);
  }
  assert.ok(schemas.filter(row => !row.label.startsWith('编写 ')).every(row => row.schema === undefined));
});

test('a writer hand-back is judged against the actual plan, including a blocked writer with a usable file', async () => {
  const world = await makeWorld({ cases: 3,
    writes: (label) => label.startsWith('重组 ') || label.startsWith('审计 ') || label.startsWith('编写 02'),
    writerResult: (label) => label.startsWith('编写 00')
      ? { outcome: 'written', reason: '' }
      : { outcome: 'blocked', reason: '合成阻断，' + SECRETS[0] },
  });
  assert.equal((await world.run(startArgs())).status, 'done');
  const state = readJson('pipeline.json');
  assert.deepEqual(state.cases.map((one: { stage: string }) => one.stage), ['excluded', 'excluded', 'ready']);
  assert.deepEqual([0, 1].map((n) => state.cases[n].stopped), ['没有写出 cases/00/plan/00.json', '编写模型交回“没有写成”，没有写出自动化用例文件。它写的原因：合成阻断，[REDACTED]']);
  assert.deepEqual([0, 1, 2].map((n) => world.started.filter(label => label.startsWith('编写 0' + n)).length), [2 * MAX_ROUNDS, 2 * MAX_ROUNDS, 1], 'a writer that left nothing is followed by one more, in each round of the case');
  assert.ok(world.commands.every(command => !command.includes(SECRETS[0])));
  assert.ok(world.logs.every(line => !line.includes(SECRETS[0])));
});

test('a writer whose call has no hand-back: the plan it finished is judged, and a case it wrote nothing for keeps its rounds and waits, with no other writer in the round', async () => {
  const world = await makeWorld({ cases: 3,
    writes: (label) => !label.startsWith('编写 01'),
    writerResult: (label) => label.startsWith('编写 02') ? { outcome: 'written', reason: '' } : null,
  });
  assert.equal((await world.run(startArgs())).status, 'done');
  const state = readJson('pipeline.json');
  assert.deepEqual(state.cases.map((one: { stage: string }) => one.stage), ['ready', 'excluded', 'ready']);
  assert.deepEqual([state.cases[1].stop_kind, state.cases[1].excluded, state.cases[1].unwritten_rounds, state.cases[1].write_again], ['write_unanswered', '编写没有交回结果，也没有留下新的自动化用例', undefined, undefined]);
  assert.match(state.cases[1].stopped, /子代理没有交回结果/);
  assert.ok(state.cases[0].review.some((line: string) => /是编写子代理中断以前写好的/.test(line)));
  assert.deepEqual([0, 1].map((n) => world.started.filter(label => label.startsWith(`编写 0${n}`)).length), [1, 2], 'one in the round, and one when the others had ended');
  assertMatchesWorkflowCommands(world.commands.filter((command) => toolOf(command) === 'pipeline.ts' && command.includes(' next ')));
});

test('a launch that goes on where another was stopped hands in steps that are done already, and the compile comes to the same end', async () => {
  const delivered = async (twice?: () => boolean) => { const w = await makeWorld({ cases: 4, ...delivers, twice: ([command]) => command === 'next' && twice?.() === true }), done = await w.run(startArgs()); assert.deepEqual([done.status, stages()], ['done', Array(4).fill('ready')], String(done.reason ?? '')); return w; };
  const once = await delivered(), again = await delivered(() => true);
  assert.deepEqual([...again.started].sort(), [...once.started].sort(), 'nobody is sent for twice');
  for (const command of again.commands.filter((line) => line.includes(' --finished '))) assert.match(command, / --sent [1-9]\d*(?: |$)/m);
  assertMatchesWorkflowCommands(again.commands);
});

// What Circle rejects the call of a subagent with a schema with that has made all the model requests of its role. On 2026-12-24 a writer did so in 85 minutes and handed back nothing: it was taken for one that got no answer.
const usedUp = (): never => { throw new Error("the agent's output did not fit its schema after 1 try: the agent used all 100 model requests (maxTurns) and handed back no result"); };
const HANDED_BACK = { outcome: 'written', reason: '' }, KEEPS_NOTHING = (label: string, start: number): boolean => !(/^编写 0[12]/.test(label) && start === 1);
test('a writer that used up its model requests has had its attempt: the plan it left is judged, and without one the round of its case is over, with no other writer in it and no word of a call that brought no answer', async () => {
  const w = await makeWorld({ cases: 4, ...delivers, writes: KEEPS_NOTHING, writerResult: (label, start) => (start === 1 && !label.startsWith('编写 03') ? usedUp() : HANDED_BACK) }), done = await w.run(startArgs());
  assert.deepEqual([done.status, stages(), [0, 1, 2, 3].map((n) => writersOf(w, n).length), workbooks(w)[0]], ['done', Array(4).fill('ready'), [1, 2, 2, 1], '03'], String(done.reason ?? ''));
  assert.deepEqual([0, 1, 2, 3].map((n) => caseOf(n).unwritten_rounds), [undefined, 1, 1, undefined], 'the round without a plan is used');
  assert.ok(caseOf(0).review.some((line) => line.includes('是编写子代理用完请求次数以前写好的') && line.includes('照常检查和审核')), caseOf(0).review.join('\n'));
  assert.match(writersOf(w, 1)[1]!, /The writer before you used up its model requests, and wrote no plan file\./);
  assert.deepEqual(w.commands.filter((command) => command.includes(' --used-up ')).map((command) => word(command, '--finished')).sort(), ['编写 00', '编写 01', '编写 02']);
  assertMatchesWorkflowCommands(w.commands);
  assert.equal(done.reply, BARE + '\n合成回复', 'none of them is among those that handed back no result');
  assert.ok(w.logs.some((line) => line.startsWith('用例 ' + autoidOf(1) + ' 合成用例 01 的脚本编写用完了次数')) && w.logs.every((line) => !line.includes('没有得到回答')), w.logs.join('\n'));
});

test('writers and analysts that used up their requests say nothing of the model service: the launch goes on, and a case for which every writer ended so is left out when its rounds are used up', async () => {
  const w = await makeWorld({ cases: 9, ...delivers, writes: (label, start) => !label.startsWith('编写') || start > 1, writerResult: (_label, start) => (start === 1 ? usedUp() : HANDED_BACK) }), done = await w.run(startArgs());
  assert.deepEqual([done.status, stages(), done.reply], ['done', Array(9).fill('ready'), BARE + '\n合成回复'], String(done.reason ?? ''));
  const judged = await makeWorld({ cases: 2, ...delivers, verdict: (run) => (run === 1 ? 'fail' : 'pass'), attributor: usedUp }), ended = await judged.run(startArgs());
  assert.deepEqual([ended.status, stages(), [0, 1].map((n) => writersOf(judged, n).length)], ['done', ['ready', 'ready'], [2, 2]], String(ended.reason ?? ''));
  assert.equal(ended.reply, BARE + '\n合成回复' + lostSubagents(['失败分析 2 个'], [0, 1]));
  const never = await makeWorld({ cases: 1, writes: (label) => !label.startsWith('编写'), writerResult: usedUp }), out = await never.run(startArgs());
  assert.deepEqual([out.status, writersOf(never, 0).length, out.excluded], ['done', MAX_ROUNDS, [{ autoid: autoidOf(0), title: '合成用例 00', reason: '编写没有交出新的自动化用例', cause: '没有写出自动化用例。', kind: 'plan_missing', said: '编写子代理用完了请求次数，没有交出自动化用例' }]], String(out.reason ?? ''));
});

// On 2026-12-24 an expected result of three cases needed two readings compared with each other, and the executor of their test environment could not do that. Writers and audits said so, and no writer had a way to hand it back: one
// looked for another way for 85 minutes, and each of the cases went on through all its rounds.
/** The group of a plan run whose executor has every check that a plan can name, or, as the contract of that day, does not declare that it compares two kept outputs. */
function executorThat(compares: boolean): Record<string, unknown> {
  const { contractDoc, profileDoc, inventory } = executorFixture(), doc = structuredClone(contractDoc) as Record<string, any>, profile = structuredClone(profileDoc) as Record<string, any>;
  doc.runtime.block_model.operators.push({ op: 'equals', expected: 'literal', object: 'check', method: 'literal', matching: 'exact_text' });
  if (!compares) { delete doc.runtime.block_model.checkpoint_expected_register; delete doc.runtime.block_model.checkpoint_result_register; }
  const contract = signTypedRuntime(doc as never), read = parseRuntimeContract(contract);
  assert.ok(read.ok, JSON.stringify(read));
  profile.workbook.template = templateDocument(profile.workbook, read.contract.runtimeVersion, read.contract.pinned.identity);
  return { kind: 'case-compile', contract, profile, manifest: inventory };
}
const CANNOT_COMPARE = { outcome: 'blocked', reason: '', lacking_check: 'same' }, NOT_YET = '执行器还不能比较前后两次读数。', NO_ADDRESS = '没有可以给虚拟服务用的空闲地址';
test('a case whose writer names the check that an expected result needs and the executor does not have ends with that cause, in the words of the writer where it has any, without another writer or round, and comes back once a run is opened whose executor has it', async () => {
  const executors = { without: executorThat(false), with: executorThat(true) }, fields: Array<Record<string, { enum?: string[]; description: string }>> = [];
  let compares = false, changed: string[] = [];
  const w = await makeWorld({ cases: 3, ...delivers, bound: () => executors[compares ? 'with' : 'without'], inputs: () => (changed.length ? { changed } : undefined),
    // One of the two leaves a plan beside what it says, and the other leaves none.
    writes: (label) => compares || !label.startsWith('编写 01'), writerResult: (label) => (!compares && !label.startsWith('编写 00') ? { ...CANNOT_COMPARE, reason: label.startsWith('编写 02') ? NO_ADDRESS : '' } : HANDED_BACK),
    ends: (label, _start, { schema }) => { if (label.startsWith('编写 ')) fields.push((schema as { properties: typeof fields[number] }).properties); return true; } });
  const launch = async () => { const done = await w.run(startArgs()); return [done.status, stages(), [0, 1, 2].map((n) => writersOf(w, n).length), String(done.reason ?? '')]; }, OUT = ['ready', 'excluded', 'excluded'];

  const first = await w.run(startArgs());
  assert.deepEqual([first.status, stages(), [0, 1, 2].map((n) => writersOf(w, n).length)], ['done', OUT, [1, 1, 1]], String(first.reason ?? ''));
  assert.deepEqual(first.excluded, [1, 2].map((n) => ({ autoid: autoidOf(n), title: '合成用例 0' + n, reason: STOPS.check_lacking, cause: n === 1 ? NOT_YET : NO_ADDRESS + '。', judged: true, kind: 'check_lacking', said: n === 1 ? NOT_YET : NO_ADDRESS })));
  assert.deepEqual([1, 2].map((n) => [caseOf(n).unwritten_rounds, caseOf(n).audit_rounds]), Array(2).fill([undefined, undefined]));
  assert.ok(fields.length === 3 && fields.every(({ lacking_check: field }) => JSON.stringify(field?.enum) === '["same","differs"]'), JSON.stringify(fields[0]));
  assertEnglish(fields[0]!.lacking_check!.description);
  assert.deepEqual(w.commands.filter((command) => command.includes(' --lacking-check ')).map((command) => [word(command, '--finished'), word(command, '--lacking-check')]).sort(), [['编写 01', 'same'], ['编写 02', 'same']]);
  assertMatchesWorkflowCommands(w.commands);

  // Another launch, and one under a newer pack for the same executor, change nothing for them.
  assert.deepEqual(await launch(), ['done', OUT, [1, 1, 1], '']);
  changed = ['pack'];
  assert.deepEqual(await launch(), ['done', OUT, [1, 1, 1], '']);
  assert.ok(w.logs.some((line) => line.includes('；2 条需要执行器还没有的检查，不再编写（' + casesNamed(1, 2) + '）')), w.logs.join('\n'));

  compares = true; fields.length = 0;
  assert.deepEqual(await launch(), ['done', Array(3).fill('ready'), [1, 2, 2], '']);
  assert.ok(w.logs.some((line) => line.includes('其中' + casesNamed(1, 2) + ' 需要的检查执行器现在有了')), w.logs.join('\n'));
  assert.deepEqual([fields.map((field) => Object.keys(field)), [1, 2].map((n) => (caseOf(n) as { lacks?: string }).lacks)], [Array(2).fill(['outcome', 'reason']), [undefined, undefined]], 'an executor that has every check leaves the hand-back as it was');
});

test('a compile of which every case waits for a check of the executor says so, asks a newer pack for it without a writer, and goes on when the executor has it or the user decides otherwise', async () => {
  for (const by of ['executor', 'user'] as const) {
    let compares = false, changed: string[] = [];
    const executors = { without: executorThat(false), with: executorThat(true) };
    const w = await makeWorld({ cases: 1, ...delivers, bound: () => executors[compares ? 'with' : 'without'], inputs: () => (changed.length ? { changed } : undefined), writes: (label, start) => !label.startsWith('编写') || start > 1, writerResult: (_label, start) => (start === 1 ? CANNOT_COMPARE : HANDED_BACK) });
    const none = await w.run(startArgs());
    assert.deepEqual([none.status, none.delivery, stages()], ['done', null, ['excluded']], String(none.reason ?? ''));
    assert.ok(String(none.reply).includes(`没有执行的 1 条：\n- ${autoidOf(0)} 合成用例 00：${NOT_YET}`), String(none.reply));
    changed = ['pack'];
    assert.deepEqual([(await w.run(startArgs())).status, stages(), writersOf(w, 0).length, existsSync('renew-1')], ['done', ['excluded'], 1, false], by);
    if (by === 'executor') compares = true; else { changed = []; decide({ 0: '用户决定：只检查第二次读数。' }); }
    const done = await w.run(startArgs());
    assert.deepEqual([done.status, stages(), writersOf(w, 0).length], ['done', ['ready'], 2], by + ': ' + String(done.reason ?? ''));
  }
});

test('a failed analysis brief is recorded and does not discard independently available device evidence or other analyses', async () => {
  const fact = '合成：这条失败分析的任务书缺少设备输出', asked: object[] = [];
  const world = await makeWorld({ cases: 2, verdict: run => run === 1 ? 'fail' : 'pass',
    attributor: ({ schema }) => { asked.push(schema); return { judged: '未通过（模型的判断，未经确认）', cause: '合成原因', remedy: '合成下一步', evidence: LOG_LINE }; },
    intercept: (tool, argv) => tool === 'task-brief.ts' && argv[argv.indexOf('--role') + 1] === 'attribution' &&
      argv[argv.indexOf('--case') + 1] === autoidOf(0) ? { code: SYSEXITS.EX_DATAERR, output: fact } : undefined,
  });
  const done = await world.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason));
  assert.deepEqual(world.started.filter(label => label.startsWith('失败分析 ')), ['失败分析 01 · ' + autoidOf(1)]);
  assert.equal(world.deviceRuns.n, 2);
  const failures = Object.entries(readJson('compile-checkpoint.json').idempotency).filter(([key]) => key.includes(':analysis_unavailable:'));
  assert.equal(failures.length, 1);
  assert.ok(String(failures[0]![1]).includes(fact));
  assert.deepEqual([world.logs.filter((line) => line.startsWith(casesNamed(0) + ' 的失败分析没有做成')).length, world.logs.some((line) => line.includes(fact))], [1, false], 'people read what did not happen, and the words of the tool are in the checkpoint');
  // The analyst hands back a code of the cause: which ones there are is a list, and what they are called in Chinese is for the report.
  const { attribution } = (asked[0] as { properties: Record<string, { enum?: string[]; description: string }> }).properties;
  assert.deepEqual(attribution!.enum, ATTRIBUTION); assertEnglish(attribution!.description);
  const state = readJson('pipeline.json');
  assert.equal(state.cases[0].prior[0].notes, undefined);
  assert.ok(state.cases[1].prior[0].notes);
});

// Matrix rows 156 and 377. A cause that was not found had two forms, the code `unattributed` and no code at all, and a third text asked for an unknown verdict. A defect of the device was to be named
// "only when the task file allows it", which no task file ever says: 22 to 27 of 41 analysts of one round looked for it, and one left out the defect it suspected.
test('an analysis is asked for its cause in one way, also where it finds none, and under no condition that it cannot look up', async () => {
  const asked: Array<{ prompt: string; schema: { required: string[]; properties: Record<string, { description: string }> } }> = [];
  const w = await makeWorld({ verdict: (run) => (run === 1 ? 'fail' : 'pass'), attributor: ({ prompt, schema }) => { asked.push({ prompt, schema: schema as (typeof asked)[number]['schema'] }); return { judged: '未通过', cause: '合成', remedy: '合成', evidence: LOG_LINE, attribution: 'unattributed' }; } });
  assert.equal((await w.run(startArgs())).status, 'done');
  const [{ prompt, schema }] = asked as [(typeof asked)[number]], role = SUBAGENT_ROLES.find((one) => one.key === 'attribute')!.body, told = [prompt, JSON.stringify(schema), role].join('\n');
  assert.ok(schema.required.includes('attribution'));
  // Each place that speaks of a cause that is not found names the code, and none another way.
  assert.doesNotMatch(told, /out when unsure|(?:cause|verdict) unknown|task file allows/i);
  for (const [open] of role.matchAll(/If (?:unsure|evidence can't distinguish causes)[^.]*\./g)) assert.match(open, /the cause is `unattributed`/);
  // The condition of a defect candidate stands in the same answer. The delivery closes a case with one as a defect of the device: no analysis but one that puts the cause there may have it.
  const { attribution, defect_candidate: defect } = schema.properties as unknown as Record<string, { enum: string[]; description: string }>;
  assert.deepEqual(attribution!.enum.filter((code) => defect!.description.includes('attribution ' + code)), ['target_side']);
  // The one number the program holds the passage to.
  assert.ok(schema.properties.evidence!.description.includes(NOTE_MAX.toLocaleString('en-US') + ' characters'));
  // The rule that the program holds the answer to (notAtWork) stands where it is asked for.
  assert.match(JSON.stringify(defect), /What is given as actual, or what a failed check read, does not count\./);
  assert.deepEqual((readJson(join('notes', '00.json')).cases[autoidOf(0)] as { attribution: string }).attribution, 'unattributed');
});

test('an analyst is given the log of another run in which the same plan passed', async () => {
  // Case 0 passes in the first round, and with the same plan it fails in the run for delivery.
  const asked: Array<{ autoid: string; prompt: string }> = [], w = await makeWorld({ cases: 2, verdict: (run, autoid) => (run === (autoid === autoidOf(1) ? 1 : 3) ? 'fail' : 'pass'), attributor: ({ prompt, autoid }) => { asked.push({ prompt, autoid }); return undefined; } });
  assert.equal((await w.run(startArgs())).status, 'done');
  const [first, second] = asked as [(typeof asked)[number], (typeof asked)[number]], LINE = /\n\nThe same plan passed in another run of this compile\. The log of that run: (\S+)\n\n/;
  assert.deepEqual([asked.length, first.autoid, LINE.test(first.prompt), second.autoid], [2, autoidOf(1), false, autoidOf(0)]);
  assert.ok(existsSync(LINE.exec(second.prompt)![1]!), second.prompt);
  // Where the first round froze other rules of the executor than the run for delivery this is said with it.
  asked.length = 0;
  const other = await makeWorld({ cases: 2, rules: (dir) => (dir === 'plan-run' ? '1' : '2').repeat(64), verdict: (run, autoid) => (run === (autoid === autoidOf(1) ? 1 : 3) ? 'fail' : 'pass'), attributor: ({ prompt, autoid }) => { asked.push({ prompt, autoid }); return undefined; } });
  assert.equal((await other.run(startArgs())).status, 'done');
  assert.match(asked[1]!.prompt, /\n\nThe same plan passed in another run of this compile\. The executor had other rules in that run\. The log of that run: \S+\n\n/);
});

// The owner wants no list of such words in what an analyst reads (2026-12-24): the program looks for them in what was handed in.
test('a sentence for people with a word of the compile goes back once with that word alone, and what comes back is taken as it is', async () => {
  type Asked = { prompt: string; schema: { required: string[] } };
  const conclusion = { judged: '未通过', cause: '合成', remedy: '合成', evidence: LOG_LINE, attribution: 'producer_error' };
  const failing = async (sentences: ReadonlyArray<string | null>, author?: string) => {
    const asked: Asked[] = [], w = await makeWorld({ verdict: (run) => (run === 1 ? 'fail' : 'pass'), ...(author === undefined ? {} : { quoted: { author, root: 'e'.repeat(64), entries: [] } }),
      attributor: ({ prompt, schema }) => { const sentence = sentences[asked.push({ prompt, schema: schema as Asked['schema'] }) - 1]; return sentence === null ? null : { ...conclusion, root_cause: sentence }; } });
    assert.equal((await w.run(startArgs())).status, 'done');
    return { asked, logs: w.logs, kept: (readJson(join('notes', '00.json')).cases[autoidOf(0)] as { root_cause: string; remedy: string }) };
  };
  const { asked: [first, again, ...more], kept } = await failing(['本轮的脚本没有等应答。', '自动化用例的脚本没有等应答。']);
  // Nothing of it is said beforehand, and the second hand-in asks for the sentence alone.
  assert.doesNotMatch(JSON.stringify(first) + SUBAGENT_ROLES.find((one) => one.key === 'attribute')!.body, /本轮|脚本|断言|方案|计划/);
  assert.ok(first!.schema.required.length > 1);
  assert.deepEqual([again!.schema.required, more.length, kept.root_cause, kept.remedy], [['root_cause'], 0, '自动化用例的脚本没有等应答。', conclusion.remedy]);
  assert.match(again!.prompt, /"root_cause": "本轮的脚本没有等应答。"[\s\S]*\n\nIts root_cause has 本轮, 脚本\. Hand back root_cause without these words; the rest of the conclusion is kept\.\n\n/);
  // A word that the author of the case uses is none, and where no second answer comes the first sentence stays.
  const own = await failing(['脚本没有执行。'], '执行合成脚本');
  assert.deepEqual([own.asked.length, own.kept.root_cause], [1, '脚本没有执行。']);
  const silent = await failing(['本轮没有执行。', null]);
  assert.deepEqual([silent.asked.length, silent.kept.root_cause], [2, '本轮没有执行。']);
  assert.ok(silent.logs.some((line) => line.includes(casesNamed(0) + ' 的失败分析没有改写成，用原来的话')), silent.logs.join('\n'));
  // The report gives the user how a defect of the device is seen again: that goes back in the same way, and both in one hand-in.
  const both: Asked[] = [], finding = { expected: '合成', actual: 'state down' };
  const w = await atPlace((nth) => nth === 1, { attributor: ({ prompt, schema }) => (both.push({ prompt, schema: schema as Asked['schema'] }) === 1 ? { ...conclusion, evidence: 'state down', attribution: 'target_side', root_cause: '本轮没有生效。', defect_candidate: { ...finding, repro: '重跑第 3 轮的脚本。' } } : { root_cause: '打开以后没有生效。', repro: '打开窗口后查看。' }) });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([both.length, both[1]!.schema.required], [2, ['root_cause', 'repro']]);
  assert.match(both[1]!.prompt, /"repro": "重跑第 3 轮的脚本。"[\s\S]*\n\nIts root_cause has 本轮\. Its repro has 第 3 轮\. Hand back root_cause and repro without these words; the rest of the conclusion is kept\.\n\n/);
  const { root_cause, defect_candidate, remedy } = readJson(join('notes', '01.json')).cases[autoidOf(1)];
  assert.deepEqual([root_cause, defect_candidate, remedy], ['打开以后没有生效。', { ...finding, repro: '打开窗口后查看。', in_force: 'widget is on' }, conclusion.remedy]);
});

test('an analysis that got no answer is not recorded as made: a round in which none was answered stops the launch once, and the next launch asks again', async () => {
  let silent = true;
  const w = await makeWorld({ cases: 2, verdict: (r) => (r < 2 ? 'fail' : 'pass'), refuses: (agentType) => (silent && agentType === 'failure-attribution:failure-attributor' ? '合成：模型服务按每分钟额度拒绝' : undefined) });
  const first = await w.run(startArgs());
  assertStopped(first, 'analyses_silent', '合成：模型服务按每分钟额度拒绝');
  assert.equal(w.commands.some((c) => c.includes(' rework ')), false, 'the round is not spent without its analyses');
  silent = false;
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual(['00', '01'].map((k) => existsSync(join('notes', `${k}.json`))), [true, true]);
  // One answer of two, or silence in a second launch too: the compile goes on without what did not come.
  const part = await makeWorld({ cases: 2, verdict: (r) => (r < 2 ? 'fail' : 'pass'), refuses: (agentType, label) => (agentType === 'failure-attribution:failure-attributor' && label.startsWith('失败分析 01') ? '合成：没有回答' : undefined) });
  assert.equal((await part.run(startArgs())).status, 'done');
  assert.deepEqual(['00', '01'].map((k) => existsSync(join('notes', `${k}.json`))), [true, false]);
  // A single one that is all the launch has sent for stops it too, and the reason does not name the model service as the cause: a user may have stopped it.
  let cut = true, off = false;
  const single = await makeWorld({ cases: 1, verdict: (r) => (r < 2 ? 'fail' : 'pass'), attributor: ({ attempt }) => (attempt === 1 ? null : undefined), intercept: (tool, argv) => { off ||= cut && tool === 'task-brief.ts' && argv.includes('attribution'); return off ? Promise.reject(new Error('合成：客户端停下了')) : undefined; } });
  assert.equal((await single.run(startArgs())).status, 'stopped');
  cut = false; off = false;
  const unanswered = await single.run(startArgs());
  assertStopped(unanswered, 'case_silent', noAnswer('失败分析 00')); assert.ok(String(unanswered.reason).includes(casesNamed(0)) && !String(unanswered.reason).includes('模型服务'), String(unanswered.reason));
  assert.deepEqual([(await single.run(startArgs())).status, existsSync(join('notes', '00.json'))], ['done', true]);
  // The only analyst of a round says nothing of the model service where others were answered in the launch: the case goes to its rework, and its writer is told of no analysis.
  const alone = await makeWorld({ cases: 1, verdict: (r) => (r < 2 ? 'fail' : 'pass'), refuses: (agentType) => (agentType === 'failure-attribution:failure-attributor' ? '合成：没有回答' : undefined) });
  assert.equal((await alone.run(startArgs())).status, 'done');
  const told = alone.pipelineCalls.findLast((call) => call.includes('task-brief.ts') && call.includes('--role write'))!;
  assert.match(told, /--round 2 .*Its last run on the devices did not pass/); assert.doesNotMatch(told, /--prior-notes|analysis/);
});

const analysisAsks = (labels: readonly string[]): string[] => labels.filter((label) => label.startsWith('失败分析 ')).map((label) => label.split(' ')[1]!);

// Decision 388: Circle repeats a request to the model, and the pack does not send for the same analysis again. From 3.40.0 to 3.42.0 it did, twice.
test('an analyst that gives no answer is not sent for again in the round, whether the others were answered, refused or not: its case goes to the rework without an analysis', async () => {
  const silent = [autoidOf(1), autoidOf(3)];
  const world = await makeWorld({ cases: 5, verdict: (run) => (run < 2 ? 'fail' : 'pass'), attributor: ({ autoid }) => (silent.includes(autoid) ? null : autoid === autoidOf(4) ? '合成：没有结构的回答' : undefined) });
  const result = await world.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason));
  assert.deepEqual([analysisAsks(world.started), world.totals.失败分析], [['00', '01', '02', '03', '04'], 5]);
  assert.deepEqual(['00', '01', '02', '03', '04'].map((k) => existsSync(join('notes', k + '.json'))), [true, false, true, false, false]);
  // That there was no answer is not recorded as an analysis that was refused.
  const failures = Object.keys(readJson('compile-checkpoint.json').idempotency).filter((key) => key.includes(':analysis_unavailable:'));
  assert.deepEqual(failures, ['.:analysis_unavailable:04:1']);
  assert.deepEqual(readJson('pipeline.json').cases.map((c: { prior: Array<{ notes?: string }> }) => c.prior[0]!.notes), ['notes', undefined, 'notes', undefined, undefined]);
  // The user is told of them by name, in the log and in the last reply.
  assert.ok(world.logs.some((line) => line.includes('失败分析已结束：2 条有结论，3 条没有（用例 ' + [1, 3, 4].map(autoidOf).join('、') + '）')), world.logs.join('\n'));
  assert.ok(String(result.reply).endsWith(lostSubagents(['失败分析 2 个'], [1, 3])), String(result.reply));
});

test('a round in which no analyst answers stops the launch once, each sent for once, and so does the next launch before it goes on', async () => {
  const world = await makeWorld({ cases: 2, verdict: (run) => (run < 2 ? 'fail' : 'pass'), attributor: () => null });
  const stopped = await world.run(startArgs());
  assertStopped(stopped, 'analyses_silent', noAnswer('失败分析 00'));
  assert.deepEqual([analysisAsks(world.started), world.commands.some((c) => c.includes(' rework '))], [['00', '01'], false]);
  assert.equal((await world.run(startArgs())).status, 'done');
  assert.deepEqual(analysisAsks(world.started), ['00', '01', '00', '01']);
});

test('a launch that ends at any command of the failure analyses is followed by one that sends for what has no answer yet, and for nothing that is recorded', async () => {
  const ends: string[] = [];
  for (let at = 1; ends.at(-1) !== 'pipeline.ts rework'; at++) {
    let seen = 0, off = false;
    // Three cases fail: the first is answered, the second only when it is sent for a second time, and the answer of the third is refused.
    const world = await makeWorld({ cases: 3, verdict: (run) => (run < 2 ? 'fail' : 'pass'),
      attributor: ({ autoid, attempt }) => (autoid === autoidOf(1) && attempt === 1 ? null : autoid === autoidOf(2) ? '合成：没有结构的回答' : undefined),
      intercept: (tool, argv) => { if (tool === 'task-brief.ts' || seen > 0) off ||= ++seen === at; if (off) ends[at - 1] ??= tool + (tool === 'pipeline.ts' ? ' ' + argv[0] : ''); return off ? Promise.reject(new Error('合成：客户端停下了')) : undefined; } });
    assert.equal((await world.run(startArgs())).status, 'stopped');
    const said = 'ended at ' + at + ', ' + ends[at - 1], failures = Object.keys(readJson('compile-checkpoint.json').idempotency), before = analysisAsks(world.started).includes('01');
    const recorded = ['00', '01', '02'].filter((k) => existsSync(join('notes', k + '.json')) || failures.includes('.:analysis_unavailable:' + k + ':1'));
    off = false; seen = -1000;
    const begun = world.started.length, next = await world.run(startArgs());
    assert.equal(next.status, 'done', said + ': ' + String(next.reason));
    assert.deepEqual(analysisAsks(world.started.slice(begun)), ['00', '01', '02'].filter((k) => !recorded.includes(k)), said + ': what was recorded is not sent for again, and nothing twice');
    assert.deepEqual([['00', '01', '02'].map((k) => existsSync(join('notes', k + '.json'))), world.deviceRuns.n], [[true, before, false], 2], said);
  }
  assert.deepEqual(ends, ['task-brief.ts', 'task-brief.ts', 'task-brief.ts', 'pipeline.ts note', 'pipeline.ts checkpoint', 'pipeline.ts plan-fault', 'pipeline.ts rework']);
});

test('failure analysis notes leave out a passage that is not the device\'s, keep UTF-8/quotes via pipeline.ts note, and assemble hints stop cleanly', async () => {
  const good = { judged: '无结论：设备不认这条命令（模型的判断，未经确认）', cause: '设备回答未知命令', remedy: '改用手册里的写法后再上机', evidence: LOG_LINE };
  const wRefused = await makeWorld({ verdict: (r) => (r < 2 ? 'fail' : 'pass'), attributor: ({ attempt }) => (attempt === 1 ? { ...good, evidence: '非原话' } : good) });
  assert.deepEqual([(await wRefused.run(startArgs())).status, wRefused.commands.filter((c) => c.includes(' note ')).length], ['done', 1]);
  const failures = Object.entries(readJson('compile-checkpoint.json').idempotency).filter(([key]) => key.includes(':analysis_unavailable:'));
  assert.equal(failures.length, 0, 'the conclusion is kept: only the passage that did not hold is left out');
  assert.deepEqual(readJson(join('notes', '00.json')).cases[autoidOf(0)], { judged: good.judged, cause: good.cause, remedy: good.remedy, round: 1 });
  assert.equal(wRefused.logs.filter((line) => line.includes(casesNamed(0) + ' 的失败分析已完成，其中的“证据”没有通过检查，没有采用')).length, 1, JSON.stringify(wRefused.logs));
  assert.match(readFileSync(join('analysis', '00.hints.json'), 'utf8'), /evidence: the passage is not/);
  assert.ok(!wRefused.logs.some((line) => line.includes('the passage is not')), 'the reason in English is for the analyst and the next writer, not for the people who read the log');

  // A conclusion the tool refuses as a whole: its words are in the checkpoint.
  const wBare = await makeWorld({ verdict: (r) => (r < 2 ? 'fail' : 'pass'), attributor: () => ({ ...good, judged: ' ' }) });
  assert.equal((await wBare.run(startArgs())).status, 'done');
  assert.equal(wBare.logs.filter((line) => line.includes(casesNamed(0) + ' 的失败分析没有做成')).length, 1, JSON.stringify(wBare.logs));
  assert.match(Object.entries(readJson('compile-checkpoint.json').idempotency).find(([key]) => key.includes(':analysis_unavailable:'))![1] as string, /^失败分析 00 的结论未收下：Invalid parameters: /);

  const odd = { judged: '无结论：含\'单引号\'"双引号"\\斜杠😀\n换行\t制表', cause: 'it\'s 😀', remedy: '$HOME `echo` %HUB_TOKEN%', evidence: LOG_LINE };
  const wOdd = await makeWorld({ verdict: (r) => (r < 2 ? 'fail' : 'pass'), attributor: () => odd });
  assert.equal((await wOdd.run(startArgs())).status, 'done');
  assert.deepEqual(readJson(join('notes', '00.json')).cases[autoidOf(0)], { ...odd, round: 1 });
  assert.ok(!wOdd.commands.find((c) => c.includes(' note '))!.includes('%HUB_TOKEN%'));

  const brief = fileURLToPath(new URL('../tools/task-brief.ts', import.meta.url)), asked = wOdd.commands.filter((c) => toolOf(c) === 'task-brief.ts');
  await writeLookupDownload(word(asked[0]!, '--run'), lookupFixture());
  const words = wordsOf(asked[0]!.split('\n')[0]!).slice(2);
  const made = spawnSync(process.execPath, [brief, ...words], { encoding: 'utf8', cwd: process.cwd() });
  assert.equal(made.status, 0, made.stderr);

  const hint = { autoid: autoidOf(0), missing: '缺失事实', next_action: '补齐', legal_form: '{}' };
  const wHints = await makeWorld({ assemble: () => ({ code: SYSEXITS.EX_DATAERR, out: JSON.stringify({ out: 'delivery-1', hints: [hint] }) }) }), rHints = await wHints.run(startArgs());
  assertStopped(rHints, 'delivery_incomplete', autoidOf(0) + ': 缺失事实'); assert.deepEqual([rHints.hints, rHints.delivery, String(rHints.reason).includes(autoidOf(0))], [[hint], 'delivery-1', true]);
});

test('Batch 3 09-6, 12-2 & 12-5: multi-batch compile, clarification_batch forwarding, and explicit stop auto-release work cleanly', async (t) => {
  // 1) Multi-batch compile (5 cases across 3 batches of 2) + clarification_batch forwarding
  const clarBatch = { schema: 'clarification-batch@1', count: 1, questions: [{ autoid: autoidOf(0), title: '合成', plan_run: 'run_01p', requirement: 'plan', missing: '原始用例有歧义' }] };
  const wBatch = await makeWorld({
    cases: 5,
    batchSize: 2,
    assemble: ({ words }) => ({
      code: 0,
      out: JSON.stringify({
        out: words[words.indexOf('--out') + 1],
        totals: { cases: 5, accepted: 5, failed: 0, unsettled: 0, unrun: 0 },
        files: { 'case.xlsx': 'd'.repeat(64) },
        runs: words[words.indexOf('--runs') + 1]!.split(','),
        added_runs: [],
        hints: [],
        booking: { run: BOOKING, state: 'released' },
        clarification_batch: clarBatch,
        reply: '交付 5/5',
        message: '交付已完成：报告和自动化用例 Excel 已写好',
        cases: [],
      }),
    }),
  });
  const resBatch = await wBatch.run(startArgs());
  assertMatchesWorkflowCommands(wBatch.commands);
  assert.equal(resBatch.status, 'done');
  assert.equal(resBatch.estimated_minutes, 3);
  assert.equal((resBatch.batches as unknown[]).length, 3);
  assert.deepEqual(resBatch.clarification_batch, clarBatch);
  assert.equal(wBatch.merges.size, 3);
  assert.equal(word(wBatch.commands.find((c) => c.includes('assemble-delivery.ts'))!, '--runs').split(',').length, 3);

  // 2) Explicit stop via args.stop keeps booking when remote job active, and auto-releases when remote job ended
  const { createServer } = await import('node:http');
  let remoteEnded: string | null = null;
  let releasedBooking: string | null = null;
  const srv = createServer(async (req, res) => {
    const url = req.url ?? '';
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (url.startsWith('/run-export/') && url.endsWith('/successors')) {
      const planRun = url.split('/')[2]!;
      res.end(JSON.stringify({ schema: 'run-successors@1', run: planRun, successors: [] }));
      return;
    }
    if (url.startsWith('/run-export/') && url.endsWith('/jobs')) {
      const run = url.split('/')[2]!;
      res.end(JSON.stringify({ schema: 'run-jobs@1', run, jobs: [{ job: 'e'.repeat(64), verification_run: run, plan_run: 'run_01p00000000000000000000000', items: [autoidOf(0)], sha256: '1'.repeat(64), frozen: false, outcome: 'effective', ended: remoteEnded, rows: null }] }));
      return;
    }
    if (url === '/mcp') {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { params?: { name?: string; arguments?: Record<string, unknown> } };
      if (body.params?.name === 'start_run' && body.params.arguments?.pack === 'test-bed') {
        releasedBooking = String((body.params.arguments.parameters as Record<string, unknown>)?.booking ?? '');
        res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '已释放' }], structuredContent: { call_result: 'ok', acceptance: 'accepted' }, isError: false } }));
        return;
      }
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => srv.close(() => resolve())));
  const hubUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}/mcp`;

  const wStop = await makeWorld({ cases: 1, hubUrl });
  writeFileSync(join(wStop.dir, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, recompose_run: RECOMPOSE_RUN, plan_run: 'run_01plan00000000000000000000', booking: BOOKING, booking_acquired: true }));
  mkdirSync(join(wStop.dir, 'merge-1'), { recursive: true });
  writeFileSync(join(wStop.dir, 'merge-1', 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: 'run_01plan00000000000000000000', merge_run: 'run_01mrg000000000000000000000' }));

  const stoppedBusy = await wStop.run(startArgs({ stop: true }));
  assertMatchesWorkflowCommands(wStop.commands);
  assert.equal(stoppedBusy.status, 'stopped');
  assert.equal(stoppedBusy.stopped_by_user, true);
  assert.equal((stoppedBusy.active_remote_jobs as unknown[]).length, 1);
  assert.equal(stoppedBusy.environment_released, false);
  assert.equal(releasedBooking, null);
  assert.equal(wStop.started.length, 0);

  remoteEnded = 'done';
  const stoppedIdle = await wStop.run(startArgs({ stop: true }));
  assert.equal(stoppedIdle.status, 'stopped');
  assert.equal(stoppedIdle.environment_released, true);
  assert.equal(releasedBooking, BOOKING);
});

// A work folder keeps one compile: a launch in it carries on from its state. The open record names the booking of the launch that opened the compile, which
// is not the one a later launch is given when the user asks for the case again and the model books the environment anew.
const OTHER_BOOKING = 'run_01otherbookingother000';

test('a compile of several batches reworks a case that failed in a later batch: the rework reads what every batch ran on the devices', async () => {
  // Five cases in batches of two; in the first round the third case, which is in the second batch, fails on the devices.
  const failed = autoidOf(2);
  const w = await makeWorld({ cases: 5, batchSize: 2, verdict: (run, autoid) => (run === 2 && autoid === failed ? 'fail' : 'pass') });
  const result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  const reworks = w.commands.filter((c) => toolOf(c) === 'pipeline.ts' && c.includes(' rework '));
  assert.equal(reworks.length, 1, 'one rework round');
  // Only the case that failed was written again. There is no room for all cases in one workbook here, and only the workbook whose cases passed in different rounds ran again as a whole: the plans of the other two batches ran once.
  assert.deepEqual(w.pipelineCalls.filter((call) => call.includes('carry-plans.ts')).map((call) => /--rework (\S+)/.exec(call)?.[1]), [failed, undefined]);
  // Decision 252: the runs of a later batch are opened once; its cases are handed in to its own recomposition run, from a directory of
  // its own, and read back from its own plan run; the first batch keeps the two runs the compile was opened with.
  const sent = (tool: string) => w.pipelineCalls.filter((call) => call.startsWith(tool + ' ')), flag = (call: string, name: string) => { const words = call.split(' '), at = words.indexOf(name); return at < 0 ? null : words[at + 1]!; };
  const distinct = (rows: string[]) => [...new Set(rows)].sort();
  assert.deepEqual(sent('case-compile/open-batch.ts').map((call) => flag(call, '--batch')), ['2', '3']);
  assert.deepEqual(distinct(sent('recompose/submit-records.ts').map((call) => flag(call, '--run') + ' ' + flag(call, '--records'))), [RECOMPOSE_RUN + ' records-submit', 'run_01batchrecomposebatch02 records-submit-b2', 'run_01batchrecomposebatch03 records-submit-b3'].sort());
  // the plan runs opened for the rework and for the delivery run take in what the plan run of each later batch holds (the bench has the briefs from the
  // download, so no writer asks for one here: the stories of tests/story/step-12-flow-*.test.ts have the writers read them from the Hub)
  const reworked = sent('case-compile/refresh-late.ts').filter((call) => flag(call, '--item') === null && flag(call, '--from') !== null);
  assert.deepEqual([distinct(reworked.map((call) => String(flag(call, '--from')))), new Set(reworked.map((call) => flag(call, '--dir'))).size], [['run_01batchplanbatchplan002', 'run_01batchplanbatchplan003'], 2]);
});

test('while a batch is on the devices the next one is made ready up to its merge run, and is handed in when the returns of the first are here', async () => {
  const steps = (w: Awaited<ReturnType<typeof makeWorld>>): string[] => w.commands.filter((c) => ['open-merge.ts', 'download-returns.ts', 'pipeline.ts'].includes(toolOf(c)) && (toolOf(c) !== 'pipeline.ts' || c.includes(' collect ')))
    .map((c) => toolOf(c) === 'open-merge.ts' ? 'merge ' + word(c, '--batch') : toolOf(c) === 'download-returns.ts' ? 'wait ' + basename(word(c, '--out')) : c.includes('--out') ? 'collect' : 'look at the hosts');
  const w = await makeWorld({ cases: 5, batchSize: 2, slices: 4 }), result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  const all = steps(w), look = all.indexOf('look at the hosts');
  assert.ok(all.indexOf('merge 2') < all.lastIndexOf('wait returns-1') && all.lastIndexOf('wait returns-1') < look, all.join(', '));
  assert.equal(all.slice(0, look).filter((one) => one === 'merge 2').length, 3, 'its plan run, its plans and its workbook');
  assert.deepEqual(all.slice(look, look + 4), ['look at the hosts', 'merge 2', 'merge 2', 'merge 3'], 'its merge run and the hand-in, after a look at the hosts, and then the third is made ready');
  assert.equal(all.filter((one) => one === 'collect').length, 1, 'the plans of the round are collected once');

  // What goes wrong ahead of time stops nothing: the batch is merged when its turn comes.
  let broken = 1;
  const again = await makeWorld({ cases: 5, batchSize: 2, slices: 4, intercept: (tool, argv) => (tool === 'open-merge.ts' && argv[argv.indexOf('--batch') + 1] === '2' && broken-- > 0 ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成' } : undefined) });
  const gone = await again.run(startArgs());
  assert.equal(gone.status, 'done', String(gone.reason ?? ''));
  assert.ok(steps(again).indexOf('merge 2') < steps(again).lastIndexOf('wait returns-1'));
  assert.ok(again.logs.some((line) => line.startsWith('第 2 份还没有准备好')), again.logs.join('\n').slice(0, 2000));
});

/** A door that a writer waits at until the test opens it. */
const held = (): { gate: Promise<void>; open: () => void } => { let open = (): void => {}; const gate = new Promise<void>((resolve) => { open = resolve; }); return { gate, open }; };
const calledFor = (w: Awaited<ReturnType<typeof makeWorld>>, tool: string, batch: number): number => w.commands.findIndex((c) => toolOf(c) === tool && word(c, '--batch') === String(batch));

test('a launch that finds a test execution of its compile at work compares the environment when the results are here, before it writes or sends anything more', async () => {
  // It did not compare at all then: the plans that failed were written anew for the old component, and the next workbook went to it.
  let launch = 1;
  const w = await makeWorld({ cases: 1, verdict: (run) => (run === 1 ? 'fail' : 'pass'), intercept: (tool) => (tool === 'download-returns.ts' && launch === 1 ? Promise.reject(new Error('hook denied execute')) : undefined) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  launch = 2;
  const from = w.commands.length;
  assert.equal((await w.run(startArgs())).status, 'done');
  const tools = w.commands.slice(from).map((command) => commandOf(command)), at = (tool: string): number => tools.indexOf(tool);
  assert.ok(at('download-returns.ts') < at('update-environment.ts') && at('update-environment.ts') < at('pipeline.ts rework'), tools.join(' '));
  assert.equal(tools.filter((tool) => tool === 'update-environment.ts').length, 1, tools.join(' '));
});

test('a batch whose cases are all written goes to the devices while a case of another one is still written, what failed there is analysed meanwhile, and both batches are reworked together', async () => {
  // On 2026-12-24 finished batches of two compiles waited 42 to 82 minutes for the last writer of their round, and the devices stood still.
  const slow = held(), waiting = held(), again = held(), failed = autoidOf(0);
  let analysed = 0;
  const w = await makeWorld({ cases: 4, batchSize: 2, meanwhile: true, verdict: (run, autoid) => (run === 1 && autoid === failed ? 'fail' : 'pass'),
    // The writer of a case in the second batch ends when the failure of the first one has been analysed: before the change this never came.
    ends: async (label, start) => { if (label.startsWith('编写 03') && start === 1) await slow.gate; if (label.startsWith('编写 02')) { if (start === 1) await waiting.gate; else setTimeout(again.open, 5); } return true; },
    writes: (label, start) => !label.startsWith('编写 02') || start > 1,
    attributor: () => { analysed++; return undefined; },
    intercept: async (tool, argv, nth) => {
      if (tool === 'pipeline.ts' && argv[0] === 'note') setTimeout(slow.open, 5);
      // While the devices are waited for another case gets a second writer, and the flow then waits for them again.
      if (tool !== 'download-returns.ts' || nth !== 1) return undefined;
      const run = argv[argv.indexOf('--run') + 1]!;
      waiting.open(); await again.gate;
      return { code: SYSEXITS.EX_TEMPFAIL, output: JSON.stringify({ name: 'operations/device-run/' + run, done: false, metadata: { schema: 'device-returns-operation@1', run, ended: ['running'] }, error: { code: SYSEXITS.EX_TEMPFAIL, message: '合成：还没有结束' } }) };
    } });
  const result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  assert.ok(w.logs.some((line) => /^正在做脚本编写：.*；正在做测试执行：第 1 份，2 条用例$/.test(line)), 'one line says both: ' + w.logs.join('\n').slice(0, 1500));
  const reads = w.commands.map((c) => (toolOf(c) === 'download-returns.ts' ? 'returns' : toolOf(c) === 'pipeline.ts' ? commandLine(c).split("'").at(2)!.trim().split(' ')[0]! : toolOf(c)));
  assert.ok(reads.indexOf('returns') < reads.indexOf('note') && reads.indexOf('note') < w.commands.findIndex((c) => c.includes('--finished ' + quote('编写 03'))), reads.join(' '));
  assert.ok(calledFor(w, 'open-merge.ts', 1) < calledFor(w, 'open-merge.ts', 2));
  // On 2026-12-27 the wait for the devices was shown under the writing, which had long ended: each of the two calls a stage its own, and a command belonged to the one entered last.
  const under = (command: string): string[] => [...new Set(w.stages.filter((_, i) => commandOf(w.commands[i]!) === command))];
  assert.deepEqual([under('download-returns.ts'), under('open-merge.ts'), under('pipeline.ts note'), under('pipeline.ts next')], [['测试执行'], ['合并'], ['失败分析'], ['编写']]);
  assert.equal(analysed, 1, 'what was analysed while others were written is not analysed again at the end of the round');
  assert.equal(w.commands.filter((c) => toolOf(c) === 'pipeline.ts' && c.includes(' rework ')).length, 1, 'one rework of the round');
  assertMatchesWorkflowCommands(w.commands);
});

test('a batch goes without its case that stopped, and the case gets its next round with the rest; what went to the devices while others were written does not run again, and its failure is analysed once', async () => {
  const slow = held(), given = autoidOf(1), analysed: string[] = [];
  const w = await makeWorld({ cases: 4, batchSize: 2, meanwhile: true, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(0) ? 'fail' : 'pass'), attributor: ({ autoid }) => { analysed.push(autoid); return undefined; }, writes: (label, start) => !label.startsWith('编写 01') || start > 2,
    ends: async (label, start) => { if (label.startsWith('编写 03') && start === 1) await slow.gate; return true; },
    intercept: (tool, argv, n) => { if (tool === 'pipeline.ts' && argv[0] === 'position' && argv.includes('--batch') && n > 1 && existsSync(join('returns-1', 'index.json'))) setTimeout(slow.open, 5); return undefined; } });
  const result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  const first = w.commands.filter((c) => toolOf(c) === 'open-merge.ts' && word(c, '--batch') === '1');
  assert.ok(first.slice(0, 5).every((c) => word(c, '--without') === given), first.map(commandLine).join('\n'));
  // What ran is in no merge again before the run for the delivery, and the case that stopped has its round.
  const ran = readJson(join('returns-1', 'index.json')).jobs[0].rows.map((row: { item: string }) => row.item);
  assert.deepEqual(ran, [autoidOf(0)]);
  const opened = w.commands.find((c) => toolOf(c) === 'pipeline.ts' && c.includes(' reopen '));
  assert.ok(opened !== undefined && w.commands.indexOf(opened) > w.commands.findIndex((c) => c.includes('--finished ' + quote('编写 03'))));
  assert.deepEqual(readJson(join('reopen-1', 'returns-1-b2', 'index.json')).jobs[0].rows.map((row: { item: string }) => row.item), [autoidOf(2), autoidOf(3)], 'only the batch that had not run');
  // The analysis was made in the round before the run was opened anew, and is what the writer of the next round is given.
  assert.deepEqual([analysed, existsSync(join('reopen-1', 'notes', '00.json')), readJson('pipeline.json').cases[0].prior.length], [[autoidOf(0)], true, 1]);
  assertMatchesWorkflowCommands(w.commands);
});

test('what goes wrong with a batch while others are written stops neither the writing nor the launch, and the round begins with the batch that went out', async () => {
  const slow = held();
  let broken = 1;
  const w = await makeWorld({ cases: 4, batchSize: 2, meanwhile: true, ends: async (label, start) => { if (label.startsWith('编写 03') && start === 1) await slow.gate; return true; },
    intercept: (tool) => { if (tool !== 'download-returns.ts' || broken-- <= 0) return undefined; setTimeout(slow.open, 5); return { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成的一次读取失败' }; } });
  const result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  assert.ok(w.logs.some(leftForLater), w.logs.join('\n').slice(0, 1500));
  // Its workbook is with the Hub: it is waited for again before the other batch is merged, and handed in once.
  assert.ok(w.commands.findLastIndex((c) => toolOf(c) === 'download-returns.ts' && basename(word(c, '--out')) === 'returns-1') < calledFor(w, 'open-merge.ts', 2));
  assert.equal(w.commands.filter((c) => toolOf(c) === 'open-merge.ts' && word(c, '--batch') === '1').length, 5);
});

test('a batch that the Hub does not send while others are written stops the launch with the reasons when the writing is over and it is refused as often again, and only the launch after that hands it in once more', async () => {
  // The line beside the writers recorded a stop and did not stop. The same launch then took the record for a start again by the member, and a fifth refusal took the finished cases of the batch out of the compile.
  const refusals = (n: number): { fact: string; next_action: string } | undefined => (n <= 7 ? BASELINE_MISSING : undefined);
  // Of a batch without a job the Hub is asked with the same plans, once by either line.
  for (const [way, submitted] of [['refused', 6], ['no job', 2]] as const) {
    const slow = held();
    let launch = 1;
    const w = await makeWorld({ cases: 4, batchSize: 2, meanwhile: true, ends: async (label, start) => { if (label.startsWith('编写 03') && start === 1) await slow.gate; return true; },
      ...(way === 'refused' ? { unsent: refusals } : {}),
      intercept: (tool, argv) => {
        if (way === 'refused' ? existsSync(join('returns-4', 'index.json')) : tool === 'download-returns.ts') setTimeout(slow.open, 5);
        return way === 'no job' && launch === 1 && tool === 'download-returns.ts' ? noJob(argv[argv.indexOf('--run') + 1]!) : undefined;
      } });
    const stopped = await w.run(startArgs()), again = (): number => w.logs.filter((line) => line.includes('正在重新提交第 1 份：上次没有发到设备')).length, stages = (): string[] => readJson('pipeline.json').cases.map((c: { stage: string }) => c.stage), ready = ['ready', 'ready', 'ready', 'ready'];
    if (way === 'refused') assertNotSent(stopped, 3); else assertStopped(stopped, 'not_started', '合成：没有这次测试执行的作业');
    assert.deepEqual([again(), ranTool(w.commands, 'submit-plans.ts'), stages()], [0, submitted, ready], `${way}: nobody has started the flow again yet, and nothing leaves the compile`);
    assert.ok(w.commands.some((c) => c.includes('--finished ' + quote('编写 03'))), `${way}: the writing went on to its end`);
    launch = 2;
    const done = await w.run(startArgs());
    assert.equal(done.status, 'done', String(done.reason ?? ''));
    // Of the batch without a job the next launch looks for one first, and finds it.
    assert.deepEqual([again(), ranTool(w.commands, 'submit-plans.ts'), stages()], way === 'refused' ? [1, submitted + 1, ready] : [0, submitted, ready], `${way}: every case is in the delivery`);
    assertMatchesWorkflowCommands(w.commands);
  }
});

test('what the Hub refused of a batch while others were written is not counted for the round after the writing, nor for the next launch', async () => {
  // A refusal of ten minutes early in the writing stopped the launch at its end, an hour after the reason was over. Where the launch had ended for another reason, the next one stopped too and asked the Hub nothing.
  for (const way of ['the reason is over when the writing ends', 'the launch ends for a writer, and the member starts again'] as const) {
    const slow = held(), breaks = way.startsWith('the launch');
    let over = false, broken = false;
    const w = await makeWorld({ cases: 4, batchSize: 2, meanwhile: true, unsent: () => (over ? undefined : BASELINE_MISSING),
      ends: async (label, start) => { if (label.startsWith('编写 03') && start === 1) { await slow.gate; if (!breaks) over = true; } return true; },
      intercept: (tool, argv) => {
        if (!breaks || broken || tool !== 'pipeline.ts' || argv[0] !== 'next' || !argv.includes('编写 03')) return undefined;
        broken = true; return { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成的一次读取失败' };
      } });
    // The last writer ends when the line beside the writers has used up its tries.
    const waiting = setInterval(() => { if (w.logs.some(leftForLater)) slow.open(); }, 5);
    try {
      if (breaks) {
        const stopped = await w.run(startArgs());
        assertStopped(stopped, 'hub_silent', '合成的一次读取失败');
        assert.doesNotMatch(String(stopped.reason), /测试执行/, 'the batch is on no device');
        over = true;
      }
      const before = ranTool(w.commands, 'submit-plans.ts'), done = await w.run(startArgs());
      assert.deepEqual([done.status, breaks ? before : 3, ranTool(w.commands, 'submit-plans.ts'), w.deviceRuns.n], ['done', 3, 4, 2], `${way}: ${done.reason}`);
      assert.deepEqual(readJson('pipeline.json').cases.map((c: { stage: string }) => c.stage), ['ready', 'ready', 'ready', 'ready'], way);
    } finally { clearInterval(waiting); }
  }
});

/**
 * Three batches of two cases, where batch 1 comes back with a command that the devices refused and that case 02 of batch 2 sends too. Case 02 is with a writer again while the workbook of batch 2, which was made with it, waits for the test
 * environment, so that a later collection lacks it. `free`: whether the environment can be had.
 */
async function secondBatchWaits(free: () => boolean, more: Options = {}) {
  let back = 0; const rows: string[] = [];
  const w = await makeWorld({
    cases: 6, batchSize: 2, get meanwhile() { return back > 0 ? true as const : undefined; }, slices: 1,
    ran: (out) => { back++; rows.push(...out.map((row) => row.item)); },
    unsent: (_asked, cases) => (cases.includes(autoidOf(2)) && !free() ? BASELINE_MISSING : undefined),
    // Told of the command the writer hands the plan in as it was. It takes him until batch 2 has been asked for.
    writes: (label, start) => !(label.startsWith('编写 02') && start > 1), writerResult: () => ({ outcome: 'written', reason: '' }),
    ends: async (label, start) => { if (label.startsWith('编写 02') && start > 1) for (let n = 0; n < 400 && !w.resubmits.length; n++) await new Promise((done) => setTimeout(done, 5)); return true; },
    gate: (tool, args) => (tool === 'refused-in-plans.ts' ? { code: 0, stderr: '', stdout: JSON.stringify((JSON.parse(args[args.indexOf('--plans') + 1]!) as Array<{ file: string; own: string }>).map(({ file, own }) => ({ own, facts: back > 0 && /cases[\\/]02[\\/]/.test(file) ? [{ place: 'one', each: true, at: ['one'], heads: ['The plan sends one'], said: 'It was refused each time.', lines: [] }] : [] }))) } : undefined),
    ...more,
  });
  return { w, rows, lacking: () => w.resubmits.flatMap(({ run, plans }) => w.merges.get(run)!.cases.filter((autoid) => !readdirSync(plans).some((name) => autoidOf(Number(name.slice(0, -5))) === autoid))) };
}
const ONCE = Array.from({ length: 6 }, (_, n) => autoidOf(n));

test('a workbook that was not sent is handed in again with the plans it was made of, whatever was collected since', async () => {
  let asked = 0;
  const { w, rows, lacking } = await secondBatchWaits(() => ++asked > 1), done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  assert.ok(w.resubmits.length > 0); assert.deepEqual(lacking(), []); assert.deepEqual([...rows].sort(), ONCE);
});

/** Compiles of batches that the Hub does not send: what each launch came to, which workbooks it handed in again, and how the cases stand. `before` is done ahead of a launch. */
async function launchesOf(options: Options, { launches, sent, args = () => ({}), before = () => undefined }: { launches: number; sent: (cases: readonly string[], at: { launch: number; back: number }) => boolean; args?: (launch: number) => Record<string, unknown>; before?: (launch: number) => void }) {
  const at = { launch: 1, back: 0 }, ran: string[] = [], said: Array<Record<string, unknown>> = [], again: string[][] = [];
  const w = await makeWorld({ batchSize: 1, ...options, ran: (rows) => { at.back++; ran.push(...rows.map((row) => row.item)); }, unsent: (_asked, cases) => (sent(cases, at) ? undefined : BASELINE_MISSING) });
  for (; at.launch <= launches; at.launch++) {
    const from = w.resubmits.length;
    before(at.launch); said.push(await w.run(startArgs(args(at.launch))));
    again.push(w.resubmits.slice(from).map(({ run }) => w.merges.get(run)!.cases.map((autoid) => String(Number(autoid.slice(-4)) - 1000)).join('')));
    if (said.at(-1)!.status === 'done') break;
  }
  return { w, said, again, ran: ran.map((autoid) => String(Number(autoid.slice(-4)) - 1000)), stages: readJson('pipeline.json').cases.map((c: { stage: string; excluded?: string }) => c.excluded ?? c.stage) as string[] };
}
const has = (cases: readonly string[], n: number): boolean => cases.includes(autoidOf(n)), GO_ON = /如果不想再等，可以说“不再等没有发出去的用例”，其余的用例照常做完并交付。/;

test('each launch hands in every batch that waits once, behind the others, and stops only when it has an answer of its own for each of them', async () => {
  // The environment is taken in the first three launches. Free again, it takes one launch and not one for each batch.
  const taken = await launchesOf({ cases: 3 }, { launches: 5, sent: (_cases, at) => at.launch >= 4 });
  assert.deepEqual([taken.said.map((one) => one.kind ?? one.status), taken.again, taken.ran.sort(), taken.stages], [['not_sent', 'not_sent', 'not_sent', 'done'], [['0', '0', '0'], ['0'], ['0', '1', '2'], ['0', '1', '2']], ['0', '1', '2'], ['ready', 'ready', 'ready']]);
  assert.match(String(taken.said[2]!.reason), /3 份 Excel 的测试执行没有发到设备。原因/);
  // One that is refused for good keeps none of the others waiting.
  const one = await launchesOf({ cases: 3 }, { launches: 4, sent: (cases, at) => !has(cases, 0) && (!has(cases, 1) || at.launch >= 4) });
  assert.deepEqual([one.again.slice(2), one.ran, one.stages], [[['0', '1'], ['0', '1']], ['2', '1'], ['ready', 'ready', 'ready']]);
  // What waits is handed in when the others are back, whose runs take long, and not on the word of the beginning.
  const last = await launchesOf({ cases: 3 }, { launches: 3, sent: (cases, at) => !has(cases, 0) || at.back > 0 });
  assert.deepEqual([last.said.map((said) => said.kind ?? said.status), last.again, last.ran], [['not_sent', 'done'], [['0', '0', '0'], ['0']], ['1', '2', '0']]);
});

test('a merge run that waited for a day is sent no more: the batch gets a new one with the plans it has, and runs', async () => {
  const aged = (launch: number): void => { if (launch === 3) for (const name of readdirSync('.').filter((one) => one.startsWith('merge-'))) { const file = join(name, 'open-merge.json'); if (existsSync(file)) writeFileSync(file, JSON.stringify({ ...readJson(file), opened_at: new Date(Date.now() - 24 * 3600_000).toISOString() })); } };
  const { w, said, ran, stages } = await launchesOf({ cases: 2 }, { launches: 3, sent: (_cases, at) => at.launch >= 3, before: aged });
  assert.deepEqual([said.map((one) => one.kind ?? one.status), ran.sort(), stages, w.merges.size], [['not_sent', 'not_sent', 'done'], ['0', '1'], ['ready', 'ready'], 4]);
  assert.ok(w.resubmits.every(({ run }) => [...w.merges.keys()].slice(0, 2).includes(run)), 'the new runs are sent at their first hand-in');
});

/** The merge records of the round as if they had been opened so many hours earlier. */
const olderBy = (hours: number): void => { for (const name of readdirSync('.').filter((one) => one.startsWith('merge-'))) { const file = join(name, 'open-merge.json'); if (existsSync(file)) { const made = readJson(file); writeFileSync(file, JSON.stringify({ ...made, opened_at: new Date(Date.parse(made.opened_at) - hours * 3600_000).toISOString() })); } } };

test('a compile of one workbook that waited for a day gets a new merge run too, in a plan run of its own, for the Hub takes no plans for one that a merge run follows', async () => {
  const { w, said, ran, stages } = await launchesOf({ cases: 2, batchSize: 24 }, { launches: 3, sent: (_cases, at) => at.launch >= 2, before: (launch) => { if (launch === 2) olderBy(24); } });
  assert.deepEqual([said.map((one) => one.kind ?? one.status), ran.sort(), stages, w.merges.size], [['not_sent', 'done'], ['0', '1'], ['ready', 'ready'], 2]);
  const [first, second] = [...w.merges.values()];
  assert.notEqual(second!.plan, first!.plan);
});

// The run was refused once, the flow handed it in again, and the launch ended while its job was at work. The next day its results were never read and the cases ran once more.
test('a workbook that went in again is read before its run counts as too old, whoever had handed it in, and also where nobody knows what came of it', async () => {
  for (const batchSize of [2, 1]) for (const again of ['by the flow', 'by a start'] as const) {
    let handed = 0, launch = 1, held = 0;
    const w = await makeWorld({ cases: 2, batchSize, unsent: () => (again === 'by the flow' ? handed < 1 : launch < 2) ? BASELINE_MISSING : undefined, submitPlans: () => { handed++; return undefined; }, slices: () => ((again === 'by the flow' ? handed >= 1 : launch === 2) && held++ === 0 ? 12 : 0) });
    const kinds: unknown[] = [];
    for (; launch <= 3 && kinds.at(-1) !== 'done'; launch++) { if (kinds.at(-1) === 'still_running') olderBy(24); const said = await w.run(startArgs()); kinds.push(said.kind ?? said.status); }
    assert.deepEqual([kinds, w.merges.size, w.deviceRuns.n], [again === 'by the flow' ? ['still_running', 'done'] : ['not_sent', 'still_running', 'done'], 2 / batchSize + (again === 'by a start' && batchSize === 1 ? 1 : 0), 2 / batchSize], again + ' ' + batchSize + ': the one of the two batches that nobody has handed in again gets a new run');
  }
  let handed = 0;
  const lost = await makeWorld({ cases: 2, unsent: () => (handed ? undefined : BASELINE_MISSING), submitPlans: () => { handed++; return undefined; }, lost: () => (handed ? 'unknown' : undefined) });
  assert.equal((await lost.run(startArgs())).kind, 'outcome_unknown');
  olderBy(24);
  assert.deepEqual([(await lost.run(startArgs())).kind, lost.merges.size], ['outcome_unknown', 1], 'an administrator settles it first');
});

// The Hub takes a hand-in and the client never hears of it: the connection broke, or the checks took longer than it waits.
test('a hand-in whose answer was lost is asked for before the batch gets a new run or leaves, also a day later and with the word of the user', async () => {
  const lost = { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成：Hub 没有应答。\n' + kindLine({ kind: 'hub_silent' }) };
  for (const by of ['flow', 'start'] as const) {
    let handed = 0, launch = 1;
    const w = await makeWorld({ cases: 2, unsent: () => ((by === 'flow' ? handed < 1 : launch < 2) ? BASELINE_MISSING : undefined), submitPlans: () => { handed++; return launch === (by === 'flow' ? 1 : 2) ? lost : undefined; } }), kinds: unknown[] = [];
    for (; launch <= 3 && kinds.at(-1) !== 'done'; launch++) { if (kinds.at(-1) === 'hub_silent') olderBy(24); const said = await w.run(startArgs(launch === 3 ? { without_unsent: true } : {})); kinds.push(said.kind ?? said.status); }
    assert.deepEqual([kinds, w.merges.size, w.deviceRuns.n], [by === 'flow' ? ['hub_silent', 'done'] : ['not_sent', 'hub_silent', 'done'], 1, 1], by);
  }
});

test('a launch with a newer pack reads what came of a hand-in whose answer was lost, and of one that the launch before had begun to fetch, before it goes on', async () => {
  const lost = { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成：Hub 没有应答。\n' + kindLine({ kind: 'hub_silent' }) };
  let handed = 0, launch = 1;
  const w = await makeWorld({ cases: 2, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(1) ? 'fail' : 'pass'), inputs: () => (launch > 1 ? { changed: ['pack'] } : undefined), unsent: () => (handed ? undefined : BASELINE_MISSING), submitPlans: () => { handed++; return lost; } });
  assert.equal((await w.run(startArgs())).kind, 'hub_silent');
  launch = 2;
  const mark = w.commands.length, begun = w.started.length, done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason));
  assert.deepEqual(beforeRenewal(w.commands.slice(mark)).slice(0, 4), ['pipeline.ts position', 'pipeline.ts inputs', 'download-returns.ts', 'pipeline.ts position']);
  assert.deepEqual([w.started.slice(begun).filter((label) => label.startsWith('编写 ')).map((label) => label.slice(0, 5)), handed], [['编写 01'], 1], 'the failure is analysed and written again, and nothing is handed in a second time');
});

// The checks of the Hub before it sends 138 cases took six minutes. The renewal looked for a job for five, and the cases ran again beside those of the first workbook, whose results nobody read.
test('a launch with a newer pack waits for a hand-in whose answer was lost as long as the Hub can be at its checks of so many cases, and does not ask it', async () => {
  const lost = { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成：Hub 没有应答。\n' + kindLine({ kind: 'hub_silent' }) };
  for (const [cases, reads] of [[40, true], [2, false]] as const) {
    let handed = 0, launch = 1, looked = 0;
    const read: string[] = [], first = (): string => [...w.merges.keys()][0]!;
    const w: World = await makeWorld({ cases, batchSize: 64, inputs: () => (launch > 1 ? { changed: ['pack'] } : undefined), unsent: () => (handed ? undefined : BASELINE_MISSING), submitPlans: () => { handed++; return lost; }, ran: (_rows, run) => { read.push(run); },
      intercept: (tool, argv) => (launch > 1 && tool === 'download-returns.ts' && argv[argv.indexOf('--run') + 1] === first() && looked++ === 0 ? noJob(first()) : undefined) });
    assert.equal((await w.run(startArgs())).kind, 'hub_silent');
    launch = 2;
    assert.equal((await w.run(startArgs())).status, 'done');
    assert.deepEqual([read[0] === first(), looked, handed], [reads, reads ? 2 : 1, 1], cases + ' cases');
  }
});

// The launch was closed while it wrote the returns of the third hand-in. The next one said that the workbook had not been sent, and it had run.
test('the returns that a launch had begun to write are fetched by the next one, which hands nothing in for them, also after the last hand-in of a launch and where that launch was closed there too', async () => {
  for (const [newer, cuts] of [[false, 1], [true, 1], [false, 2]] as const) {
    let handed = 0, launch = 1, fetched = 0;
    const w = await makeWorld({ cases: 2, inputs: () => (newer && launch > 1 ? { changed: ['pack'] } : undefined), unsent: () => (handed < 3 ? BASELINE_MISSING : undefined), submitPlans: () => { handed++; return undefined; },
      intercept: (tool, argv) => { if (tool !== 'download-returns.ts' || handed < 3 || fetched++ >= cuts) return undefined; mkdirSync(argv[argv.indexOf('--out') + 1]!, { recursive: true }); return Promise.reject(new Error('合成：客户端停下了')); } });
    for (let n = 0; n < cuts; n++) assert.equal((await w.run(startArgs())).status, 'stopped');
    assert.deepEqual([handed, ...Array.from({ length: cuts }, (_, n) => [existsSync(`returns-${4 + n}`), existsSync(join(`returns-${4 + n}`, 'index.json'))])], [3, ...Array(cuts).fill([true, false])]);
    launch = 2;
    const mark = w.commands.length, done = await w.run(startArgs());
    assert.equal(done.status, 'done', String(done.reason));
    assert.equal(handed, 3); assert.equal(ranTool(w.commands.slice(mark), 'submit-plans.ts'), 0);
    if (!newer) assert.deepEqual([w.deviceRuns.n, w.merges.size], [1, 1]);
  }
});

// The booking had lost its pulse at the last check. The Hub names that job at every later hand-in and begins no other, and the batch was handed in at each launch of a day for nothing.
test('a batch that the Hub refused for good at its last check gets a new merge run, once in a launch, and the user can go on without it', async () => {
  const job = 'a'.repeat(64), facts = [{ fact: '合成：预订的心跳中断', next_action: '合成：恢复预订' }];
  /** Until `good` merge runs of the first batch are open, each is refused at the last check, and named again at the next hand-in. */
  const compileOf = async (good: number, launches: number, args: (launch: number) => Record<string, unknown> = () => ({})) => {
    const of = (run: string): boolean => has(w.merges.get(run)!.cases, 0), refused = (run: string): boolean => of(run) && [...w.merges.keys()].filter(of).indexOf(run) < good - 1, said: unknown[] = [];
    const w = await makeWorld({ cases: 2, batchSize: 1, unsent: (_asked, cases) => (has(cases, 0) && [...w.merges.keys()].filter(of).length < good ? facts[0] : undefined), intercept: async (tool, argv) => {
      const at = (name: string): string => argv[argv.indexOf(name) + 1]!;
      if (tool !== 'submit-plans.ts' || !refused(at('--run'))) return undefined;
      writeFileSync(join(at('--beside'), 'jobs.json'), JSON.stringify({ jobs: [{ job }] }));
      assert.equal(await keepUnsent({ sending: 'refused', missing_facts: facts, job, outcome: 'not_dispatched', last_check: true }, { run: at('--run'), returns: at('--returns'), beside: at('--beside') }), true);
      return { code: 0, output: JSON.stringify({ sending: 'refused', missing_facts: facts, job, returns: at('--returns') }) };
    } });
    let next: unknown = false, before = 0;
    for (let launch = 1; launch <= launches && said.at(-1) !== 'done'; launch++) { before = ranTool(w.commands, 'submit-plans.ts'); const one = await w.run(startArgs(args(launch))); said.push(one.kind ?? one.status); next ||= String(one.next).includes('without_unsent') && one.next; }
    assertMatchesWorkflowCommands(w.commands);
    return { next, last: ranTool(w.commands, 'submit-plans.ts') - before, said, runs: [...w.merges.keys()].filter(of).length, ran: w.deviceRuns.n, handed: w.commands.filter((command) => toolOf(command) === 'submit-plans.ts').length, stages: readJson('pipeline.json').cases.map((c: { stage: string; excluded?: string }) => c.excluded ?? c.stage) as string[] };
  };
  assert.deepEqual(await compileOf(2, 1), { next: false, last: 2, said: ['done'], runs: 2, ran: 2, handed: 2, stages: ['ready', 'ready'] }, 'the new run is sent, and its batch runs once');
  const twice = await compileOf(4, 3);
  assert.deepEqual([twice.said, twice.runs, twice.ran, twice.stages], [['not_sent', 'not_sent', 'done'], 4, 2, ['ready', 'ready']]);
  const without = await compileOf(9, 2, (launch) => (launch === 2 ? { without_unsent: true } : {}));
  assert.deepEqual([without.said, without.ran, without.last, without.stages], [['not_sent', 'done'], 1, 0, ['测试执行没有发到设备（合成：预订的心跳中断）', 'ready']]);
  assert.match(String(without.next), /for that launch alone\. What the Hub has not sent by then is left out with its reason\. The others go on\./, 'nothing is handed in again, and no hand-in is promised');
});

// The Hub answers a hand-in after one that nobody read the outcome of by reading that outcome, and names the job before, while it is at a new attempt. Taken for a run that is sent no more, the batch got another run, and both ran on the devices.
test('a hand-in whose answer only names the job before is followed by another one, and no new merge run is opened while the Hub may be at an attempt', async () => {
  const job = 'a'.repeat(64), facts = [{ fact: '合成：预订的心跳中断', next_action: '合成：恢复预订' }];
  let handed = 0;
  const w = await makeWorld({ cases: 2, unsent: () => (handed < 2 ? facts[0] : undefined), submitPlans: () => { handed++; return undefined; }, intercept: async (tool, argv) => {
    const at = (name: string): string => argv[argv.indexOf(name) + 1]!;
    if (tool !== 'submit-plans.ts' || handed > 0) return undefined;
    handed++;
    writeFileSync(join(at('--beside'), 'jobs.json'), JSON.stringify({ jobs: [{ job }] }));
    assert.equal(await keepUnsent({ sending: 'refused', missing_facts: facts, job, outcome: 'not_dispatched', last_check: true }, { run: at('--run'), returns: at('--returns'), beside: at('--beside') }), true);
    return { code: 0, output: JSON.stringify({ sending: 'refused', missing_facts: facts, job, returns: at('--returns') }) };
  } }), done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason));
  assert.deepEqual([handed, w.merges.size, w.deviceRuns.n], [2, 1, 1], 'one merge run, handed in until the Hub sent it, and one test execution');
});

test('started once a day, a batch that is refused each time lets the others go first, and a new run of it that is under way goes on whatever the user said of the one before', async () => {
  const daily = await launchesOf({ cases: 3 }, { launches: 2, sent: (cases) => !has(cases, 0), before: (launch) => { if (launch === 2) olderBy(24); } });
  assert.deepEqual([daily.ran.sort(), daily.w.merges.size], [['1', '2'], 4]);
  assert.match(String(daily.said[1]!.reason), GO_ON);
  let launch = 1;
  const w = await makeWorld({ cases: 3, batchSize: 1, unsent: (_asked, cases) => (has(cases, 0) && launch < 3 ? BASELINE_MISSING : undefined), intercept: (tool, words) => (launch === 3 && tool === 'open-merge.ts' && w.merges.size === 4 ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成。\n' + kindLine({ kind: 'hub_silent' }) } : undefined) }), kinds: unknown[] = [];
  for (; launch <= 4; launch++) { if (launch === 3) olderBy(24); const said = await w.run(startArgs(launch === 4 ? { without_unsent: true } : {})); kinds.push(said.kind ?? said.status); }
  assert.deepEqual([kinds, w.merges.size, readJson('pipeline.json').cases.map((c: { stage: string }) => c.stage)], [['not_sent', 'not_sent', 'hub_silent', 'done'], 4, ['ready', 'ready', 'ready']]);
});

// The first workbook of the batch went out without the case that was still written. The one of the next day has all of them.
test('a batch that first went out without one of its cases is merged anew with all of them: one that fails there is written again, and a stop tells of all of them', async () => {
  for (const free of [true, false]) {
    let launch = 1, refused = 0;
    const w = await makeWorld({ cases: 5, batchSize: 4, meanwhile: true, verdict: (_run, autoid, plan) => (free && autoid === autoidOf(1) && !plan.includes('written again') ? 'fail' : 'pass'),
      ends: async (label) => { if (launch === 1 && label.startsWith('编写 03')) { for (let n = 0; n < 600 && !refused; n++) await new Promise((done) => { setTimeout(done, 5); }); await new Promise((done) => { setTimeout(done, 100); }); } return true; },
      unsent: (_asked, cases) => { if (launch === 1 || !free && cases.length > 1) { refused++; return BASELINE_MISSING; } return undefined; } });
    assert.equal((await w.run(startArgs())).kind, 'not_sent');
    assert.deepEqual(readJson(join('merge-1', 'open-merge.json')).without, [autoidOf(3)], 'the case was still written when its batch went out');
    assert.deepEqual([3, 4].map((n) => w.logs.some((line) => line.includes(`正在做测试执行：第 1 份，${n} 条用例`))), [true, false], 'people read how many cases the workbook has');
    olderBy(24); launch++;
    const second = await w.run(startArgs()), stages = (): string[] => readJson('pipeline.json').cases.map((c: { stage: string }) => c.stage);
    if (free) { assert.deepEqual([second.status, stages()], ['done', Array(5).fill('ready')], String(second.reason ?? '')); continue; }
    assert.deepEqual([second.kind, readJson('compile-checkpoint.json').offered_unsent.cases.toSorted()], ['not_sent', [0, 1, 2, 3].map(autoidOf)]);
    const third = await w.run(startArgs({ without_unsent: true }));
    assert.deepEqual([third.status, stages()], ['done', [...Array(4).fill('excluded'), 'ready']], String(third.reason ?? ''));
  }
});

test('what the user was told of is over once it was sent: a workbook written after that is tried like any other', async () => {
  let launch = 1, refused = 0;
  const again = (cases: readonly string[]): boolean => has(cases, 0) && readdirSync('.').some((name) => name.startsWith('rework-'));
  const w = await makeWorld({ cases: 3, batchSize: 1, verdict: (_run, autoid, plan) => (autoid === autoidOf(0) && !plan.includes('written again') ? 'fail' : 'pass'),
    unsent: (_asked, cases) => (launch < 3 && has(cases, 0) || again(cases) && refused++ < 1 ? BASELINE_MISSING : undefined) }), kinds: unknown[] = [];
  for (; launch <= 3; launch++) { const said = await w.run(startArgs(launch === 3 ? { without_unsent: true } : {})); kinds.push(said.kind ?? said.status); }
  assert.deepEqual([kinds, refused, readJson('pipeline.json').cases.map((c: { stage: string }) => c.stage)], [['not_sent', 'not_sent', 'done'], 2, ['ready', 'ready', 'ready']]);
});

test('a workbook that is too old to be sent leaves on the word of the user without a booking', async () => {
  const over = new Set<string>(), done = await launchesOf({ cases: 2, over }, { launches: 3, sent: (cases) => !has(cases, 0), args: (launch) => (launch === 3 ? { without_unsent: true } : {}), before: (launch) => { if (launch === 3) { olderBy(24); over.add('run_01bookingbookingbooking0'); } } });
  assert.deepEqual([done.said.map((one) => one.kind ?? one.status), done.again[2]], [['not_sent', 'not_sent', 'done'], []]);
});

test('a workbook that the Hub refuses without a job of it, as where another compile has the test environment, is not sent like any other: the others go first, and the user can go on without it', async () => {
  const BUSY = { fact: '合成：测试环境正被作业占用', next_action: '合成：等它结束' }, goOn = { without_unsent: true };
  const w = await makeWorld({ cases: 3, batchSize: 1, noJob: (_asked, cases) => (has(cases, 0) ? BUSY : undefined) });
  const first = await w.run(startArgs()), handed = w.resubmits.length, second = await w.run(startArgs());
  assertMatchesWorkflowCommands(w.commands);
  assert.deepEqual([first.kind, handed, second.kind, w.resubmits.length - handed, w.deviceRuns.n], ['not_sent', 4, 'not_sent', 1, 2], 'it is asked once and handed in three times, and by a later start once');
  for (const said of [first, second]) assert.ok(String(said.reason).includes('合成：测试环境正被作业占用'), String(said.reason));
  assert.match(String(second.reason), GO_ON);
  const done = await w.run(startArgs(goOn));
  assert.deepEqual([done.status, readJson('pipeline.json').cases.map((c: { stage: string; excluded?: string }) => c.excluded ?? c.stage)], ['done', ['测试执行没有发到设备（合成：测试环境正被作业占用）', 'ready', 'ready']]);
  assert.ok(!word(w.commands.find((command) => toolOf(command) === 'assemble-delivery.ts')!, '--runs')!.includes(MERGE_RUN), 'a run without a job has nothing to deliver');
  // The run of all cases, and one that is sent as soon as the environment is free.
  let busy = true;
  const whole = await makeWorld({ cases: 4, batchSize: 2, whole: (batches) => ({ workbooks: [{ batches, seconds: 1200 }], apart: {} }), noJob: (_asked, cases) => (cases.length === 4 && busy ? BUSY : undefined) });
  const stopped = await whole.run(startArgs());
  assert.match(String(stopped.reason), /可以说“不再合在一起执行”/);
  assert.match(String(stopped.next), /no case is left out/);
  const apart = await whole.run(startArgs(goOn));
  assert.deepEqual([apart.status, readJson('pipeline.json').whole.why.kind, whole.deviceRuns.n], ['done', 'unsent', 2]);
  const free = await makeWorld({ cases: 2, noJob: () => (busy ? BUSY : undefined) });
  assert.equal((await free.run(startArgs())).kind, 'not_sent'); busy = false;
  assert.deepEqual([(await free.run(startArgs())).status, free.deviceRuns.n, free.merges.size], ['done', 1, 1]);
});

test('the word to go on without what is not sent holds for what a stop had told of, also a day later or under a new pack, and for nothing else', async () => {
  const goOn = (from: number) => (launch: number): Record<string, unknown> => (launch >= from ? { without_unsent: true } : {});
  // Nobody was told of batch 1 when batch 0 was given up: it is tried like any other, and waits.
  let late = false;
  const other = await launchesOf({ cases: 3 }, { launches: 3, sent: (cases) => !has(cases, 0) && !(late && has(cases, 1)), args: goOn(1) });
  assert.deepEqual([other.said.map((one) => one.kind ?? one.status)], [['not_sent', 'not_sent', 'done']], 'the word in a launch before any stop has told of it does nothing');
  late = true;
  const failing: Options = { cases: 4, verdict: (_run, autoid, plan) => ((autoid === autoidOf(1) || autoid === autoidOf(2)) && !plan.includes('written again') ? 'fail' : 'pass') };
  const rewritten = (cases: readonly string[]): boolean => readdirSync('.').some((name) => name.startsWith('rework-')) && (has(cases, 1) || has(cases, 2));
  const kept = await launchesOf(failing, { launches: 4, sent: (cases) => !has(cases, 0) && !rewritten(cases), args: goOn(3) });
  assert.deepEqual([kept.said.slice(0, 3).map((one) => one.kind ?? one.status), kept.stages[0]], [['not_sent', 'not_sent', 'not_sent'], '测试执行没有发到设备（本次测试环境尚未登记所需基线）']);
  assert.ok(readJson('pipeline.json').cases[3].passed_in);
  // A day later the Hub sends nothing of that run any more: the word is taken at once, without another run.
  const day = await launchesOf({ cases: 3 }, { launches: 3, sent: (cases) => !has(cases, 0), args: goOn(3), before: (launch) => { if (launch === 3) olderBy(24); } });
  assert.deepEqual([day.said.map((one) => one.kind ?? one.status), day.again[2], day.w.merges.size], [['not_sent', 'not_sent', 'done'], [], 3]);
});

test('a batch that is handed in while others are written is handed in again when the writing is over, before the launch stops for it or its cases leave', async () => {
  let launch = 1, refusals = 0, free = false, cut = false;
  const until = async (test: () => boolean): Promise<void> => { for (let n = 0; n < 400 && !test(); n++) await new Promise((done) => { setTimeout(done, 5); }); };
  const w = await makeWorld({ cases: 4, batchSize: 2, meanwhile: true,
    // The writer of the last case is at work until batch 1 has been refused: the first launch is cut off then, and in the second the environment is free from then on.
    ends: async (label) => { if (!label.startsWith('编写 03')) return true; const before = refusals; await until(() => refusals > before + (launch === 1 ? 3 : 0)); await new Promise((done) => { setTimeout(done, 100); }); if (launch === 1) cut = true; else free = true; return launch > 1; },
    writes: (label) => launch > 1 || !label.startsWith('编写 03'),
    intercept: (tool, words) => (cut && launch === 1 && tool === 'pipeline.ts' && /next|resume/.test(words.join(' ')) ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成：Hub 没有应答。\n' + kindLine({ kind: 'hub_silent' }) } : undefined),
    unsent: (_asked, cases) => { if (!has(cases, 0) || free) return undefined; refusals++; return BASELINE_MISSING; } });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  // As a launch leaves it that had stopped for the batch before another case went to a writer again.
  const saved = readJson('compile-checkpoint.json'), next = 'returns-' + (readdirSync('.').filter((name) => /^returns-\d+$/.test(name)).length + 1);
  writeFileSync('compile-checkpoint.json', JSON.stringify({ ...saved, stopped_unsent: { [MERGE_RUN]: next } })); launch++;
  const mark = w.resubmits.length; refusals = 0;
  const said = await w.run(startArgs({ without_unsent: true }));
  assert.ok(w.resubmits.length - mark > 1, 'once at the beginning of the launch, and again after the writing');
  assert.ok(refusals > 0);
  assert.deepEqual([said.status, readJson('pipeline.json').cases.map((c: { stage: string }) => c.stage)], ['done', ['ready', 'ready', 'ready', 'ready']], String(said.reason ?? '') + w.logs.join('\n'));
});

test('the user can go on without what the Hub does not send: it is handed in once more, its cases leave with the reason, and the others are finished and delivered', async () => {
  const goOn = (from: number) => (launch: number): Record<string, unknown> => (launch >= from ? { without_unsent: true } : {}), LEFT = '测试执行没有发到设备（本次测试环境尚未登记所需基线）';
  const failing: Options = { cases: 3, verdict: (_run, autoid, plan) => (autoid === autoidOf(2) && !plan.includes('written again') ? 'fail' : 'pass') };
  const batch = await launchesOf(failing, { launches: 4, sent: (cases) => !has(cases, 0), args: goOn(3) });
  assert.match(String(batch.said[1]!.reason), GO_ON); assert.match(String(batch.said[1]!.next), /without_unsent: true/);
  assert.deepEqual([batch.said.map((one) => one.kind ?? one.status), batch.again[2], batch.stages], [['not_sent', 'not_sent', 'done'], ['0'], [LEFT, 'ready', 'ready']], 'the case that had failed is analysed and written again');
  // Sent at last, it stays.
  const sent = await launchesOf({ cases: 3 }, { launches: 4, sent: (cases, at) => !has(cases, 0) || at.launch >= 3, args: goOn(3) });
  assert.deepEqual([sent.said.at(-1)!.status, sent.stages], ['done', ['ready', 'ready', 'ready']]);
  // A round of one case beside cases that have passed.
  let asked = 0;
  const alone = await launchesOf({ cases: 2, verdict: (_run, autoid) => (autoid === autoidOf(1) ? 'fail' : 'pass') }, { launches: 4, sent: () => ++asked < 3, args: goOn(2) });
  assert.match(String(alone.said[0]!.reason), GO_ON);
  assert.deepEqual([alone.said.map((one) => one.kind ?? one.status), alone.stages], [['not_sent', 'done'], ['ready', LEFT]]);
  // Nothing else is there to go on with: it goes on waiting, and the stop offers nothing.
  const all = await launchesOf({ cases: 2 }, { launches: 3, sent: () => false, args: goOn(2) });
  assert.deepEqual([all.said.map((one) => one.kind), all.stages], [['not_sent', 'not_sent', 'not_sent'], ['ready', 'ready']]);
  assert.ok(all.said.every((one) => !GO_ON.test(String(one.reason)) && !String(one.next).includes('without_unsent')));
  // The run of all cases: the batches are delivered as they passed.
  const whole = await launchesOf({ cases: 4, batchSize: 2, whole: (batches) => ({ workbooks: [{ batches, seconds: 1200 }], apart: {} }) }, { launches: 4, sent: (cases) => cases.length < 4, args: goOn(2) });
  assert.match(String(whole.said[0]!.reason), /可以说“不再合在一起执行”，就交付各份分开执行时通过的 Excel，还没有整份通过过的先各自再执行一次。/);
  assert.deepEqual([whole.said.map((one) => one.kind ?? one.status), whole.stages, readJson('pipeline.json').whole.why.kind], [['not_sent', 'done'], ['ready', 'ready', 'ready', 'ready'], 'unsent']);
  assert.ok(whole.w.logs.some((line) => line.includes('全部用例合在一起的 Excel 没有发到设备；用各份分开执行时通过的 Excel 交付')), whole.w.logs.join('\n'));
});

test('two compiles that want one test environment both come to their end: the one that waits collects again, hands in again, stops and goes on, and each of its cases is there and goes to the devices once', async () => {
  let holder: 'the other' | null = 'the other'; const others: string[] = [];
  const other = await makeWorld({ cases: 2, ran: (out) => { others.push(...out.map((row) => row.item)); holder = null; } });
  const { w, rows, lacking } = await secondBatchWaits(() => holder === null);
  const stopped = await w.run(startArgs());
  assert.equal(stopped.status, 'stopped', 'the environment is not to be had');
  const handedIn = w.resubmits.length; assert.ok(handedIn > 0); assert.deepEqual(lacking(), []); assert.ok(!rows.includes(autoidOf(2)));
  // Started again while the environment is still taken, twice: it stops each time, no case leaves, and the booking stays.
  for (let n = 0; n < 2; n++) {
    const held = await w.run(startArgs());
    assertNotSent(held, 1);
    assert.deepEqual([held.booking, readJson('pipeline.json').cases.map((c: { stage: string }) => c.stage), rows.includes(autoidOf(2))], [undefined, ONCE.map(() => 'ready'), false]);
  }
  process.chdir(other.dir);
  assert.equal((await other.run(startArgs())).status, 'done'); assert.deepEqual([holder, others.length], [null, 2]);
  process.chdir(w.dir);
  const done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  assert.ok(w.resubmits.length > handedIn, 'the workbook that waited is the one that goes'); assert.deepEqual(lacking(), []);
  assert.deepEqual([...rows].sort(), ONCE, 'none is lost and none runs twice');
  assert.deepEqual(readJson('pipeline.json').cases.map((c: { stage: string }) => c.stage), ONCE.map(() => 'ready'));
});

/** What download-returns.ts says of a run that the Hub has made no job of. */
const noJob = (run: string) => ({ code: SYSEXITS.EX_TEMPFAIL, output: '合成：没有这次测试执行的作业\n' + JSON.stringify({ name: 'operations/device-run/' + run, done: false, metadata: { schema: 'device-returns-operation@1', run, ended: [] }, error: { code: SYSEXITS.EX_TEMPFAIL, message: '合成：没有这次测试执行的作业' } }) });

test('a launch whose writing stops waits for no further slice of the batch that is on the devices, says that it may still be there, and the next launch fetches its returns; of a batch without a job it says nothing', async () => {
  for (const job of [true, false]) {
    let launch = 1, broken = false, after = 0, waits = 0;
    const w = await makeWorld({ cases: 4, batchSize: 2, meanwhile: true, slices: 9,
      ends: async (label) => { if (launch === 1 && label.startsWith('编写 03')) while (waits < 1 || !job && !w.logs.some(leftForLater)) await new Promise((resolve) => setTimeout(resolve, 2)); return true; },
      intercept: async (tool, argv) => {
        if (tool === 'download-returns.ts') { waits++; if (broken) after++; await new Promise((resolve) => setTimeout(resolve, 15)); if (!job && launch === 1) return noJob(argv[argv.indexOf('--run') + 1]!); }
        if (launch > 1 || tool !== 'pipeline.ts' || argv[0] !== 'next' || !argv.includes('编写 03')) return undefined;
        broken = true; return { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成的一次读取失败' };
      } });
    const stopped = await w.run(startArgs());
    assert.deepEqual([stopped.status, after <= 1, existsSync(join('returns-1', 'index.json'))], ['stopped', true, false], `${after} slices after the writers had stopped`);
    // The user reads the reason of the stop alone, and may take the test environment for free.
    assertStopped(stopped, 'hub_silent', '合成的一次读取失败');
    assert.deepEqual([withoutHowFar(stopped).endsWith('。第 1 份已经提交测试执行，可能还在设备上执行；下次启动会取回结果。'), String(stopped.reason).includes('测试执行')], [job, job], String(stopped.reason));
    launch = 2; broken = false;
    const done = await w.run(startArgs());
    assert.equal(done.status, 'done', String(done.reason ?? ''));
    assert.deepEqual([existsSync(join('returns-1', 'index.json')), w.deviceRuns.n, w.resubmits.length], [true, 2, job ? 0 : 1], 'each batch runs once, and only of one without a job the Hub is asked');
  }
});

test('where only the last cases of every batch are still written and the devices stand idle, a batch goes without them, and they run in one run of their own when they are written', async () => {
  // 20756 on 2026-12-24: 71 of 75 cases were ready, the last three were in three batches, and the devices stood idle for more than an hour.
  const slow = held(), late = [autoidOf(2), autoidOf(5)];
  const w = await makeWorld({ cases: 6, batchSize: 3, meanwhile: true, ends: async (label, start) => { if (/^编写 0[25]/.test(label) && start === 1) await slow.gate; return true; },
    intercept: () => { if (existsSync(join('returns-1-b2', 'index.json'))) setTimeout(slow.open, 5); return undefined; } });
  const result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  const ranIn = (dir: string): string[] => readJson(join(dir, 'index.json')).jobs[0].rows.map((row: { item: string }) => row.item);
  assert.ok(w.commands.every((c) => toolOf(c) !== 'pipeline.ts' || !c.includes(' --after-sec ')), 'and nobody waits for the last cases while the devices are free');
  assert.deepEqual([ranIn('returns-1'), ranIn('returns-1-b2')], [[autoidOf(0), autoidOf(1)], [autoidOf(3), autoidOf(4)]]);
  assert.ok(w.logs.some((line) => line.startsWith('第 1 份先做测试执行，还在编写的 1 条写好后另外执行。')), w.logs.join('\n').slice(0, 1500));
  assert.deepEqual([...ranIn(join('reopen-1', 'returns-1')), ...ranIn(join('reopen-1', 'returns-1-b2'))], late, 'what was left out runs, and nothing else a second time');
  assertMatchesWorkflowCommands(w.commands);
});

/** What the pack says of the finished plans that wait once a batch is back: of the plan that a case had then a command was refused each time. The first writer of a case writes "written", the second "written again 2". */
const refusedOnce = (cases: readonly number[]) => (tool: string, args: string[]): { code: number; stdout: string; stderr: string } | undefined => (tool !== 'refused-in-plans.ts' ? undefined : { code: 0, stderr: '', stdout: JSON.stringify((JSON.parse(args[args.indexOf('--plans') + 1]!) as Array<{ file: string; own: string }>).map(({ file, own }) =>
  ({ own, facts: cases.some((n) => autoidOf(n) === own) && !readFileSync(file, 'utf8').includes('again') ? [{ place: '/commands/widget/init', each: true, at: ['"widget init"'], heads: ['The plan sends "widget init"'], said: 'The device refused it in all 2 other cases of this compile that have run with it.', lines: [] }] : [] }))) });
/** The plans of each workbook that was handed in, by case, in the words of their writers. */
const booksOf = (books: string[][]) => (_n: number, { cases, stage, plans }: { cases: string[]; stage: string; plans: Record<string, string> }): undefined => { if (stage === 'merge') books.push(cases.map((id) => `${Number(id.slice(-4)) - 1000} ${/written(?: again \d+)?/.exec(plans[id]!)![0]}`)); return undefined; };
const HEARD = '正在用取回的设备输出检查还没有执行的自动化用例';

test('a batch that is back speaks for the finished plans that wait: before the next one is merged they are held against it, those that send what was refused each time go to a writer first, and the workbook made ready before is not used', async () => {
  const books: string[][] = [], w = await makeWorld({ cases: 6, batchSize: 2, slices: 3, verdict: (run) => (run === 1 ? 'fail' : 'pass'), gate: refusedOnce([2, 4]), refuse: booksOf(books), writerResult: () => ({ outcome: 'written', reason: '' }),
    // The writer of the last batch hands its plan in as it was.
    writes: (label, start) => !(label.startsWith('编写 04') && start === 2) });
  const result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  const said = (part: string, from = 0): number => w.commands.findIndex((c, n) => n >= from && c.includes(part)), back = said("'returns-1'"), heard = w.labels.indexOf(HEARD), merges = w.commands.filter((c) => toolOf(c) === 'open-merge.ts' && word(c, '--batch') === '2').map((c) => word(c, '--out'));
  assert.ok(back > 0 && heard > back && said('--finished ' + quote('编写 02'), heard) > heard && w.commands.findIndex((c, n) => n > heard && toolOf(c) === 'open-merge.ts') > said('--finished ' + quote('编写 02'), heard), w.commands.map(commandLine).join('\n').slice(0, 4000));
  assert.deepEqual([[...new Set(merges)], existsSync(join('merge-1-b2', 'open-merge.json')), existsSync(join('merge-2-b2', 'open-merge.json'))], [['merge-1-b2', 'merge-2-b2'], false, true], 'the batch had been made ready while the first was on the devices');
  assert.deepEqual(books.slice(0, 3), [['0 written', '1 written'], ['2 written again 2', '3 written'], ['4 written', '5 written']]);
  assert.deepEqual(w.started.flatMap((label) => /^编写 0[2-5]/.exec(label) ?? []).sort(), ['编写 02', '编写 02', '编写 03', '编写 04', '编写 04', '编写 05'], 'nobody is asked of the plans that do not send it');
  assert.ok(w.logs.some((line) => line.includes(`2 条写好的自动化用例里有命令，在执行过的其他用例里多次被设备拒绝，先重新交给编写子代理决定要不要改（用例 ${autoidOf(2)} 合成用例 02、${autoidOf(4)} 合成用例 04）`)), w.logs.join('\n').slice(0, 3000));
  assert.deepEqual(readJson('pipeline.json').cases.map((c: { device_rounds?: number; audit_rounds?: number; unwritten_rounds?: number }) => [c.device_rounds, c.audit_rounds, c.unwritten_rounds]).slice(2), Array.from({ length: 4 }, () => [undefined, undefined, undefined]));
  assertMatchesWorkflowCommands(w.commands);
});

test('while others are still written the plans that wait are held against a batch as soon as it is back, by the loop that writes the state: no batch waits for a writer of another one, and one whose plans stay goes out at once', async () => {
  const slow = held(), books: string[][] = [];
  const w = await makeWorld({ cases: 8, batchSize: 2, meanwhile: true, verdict: (run) => (run === 1 ? 'fail' : 'pass'), gate: refusedOnce([2]), refuse: booksOf(books),
    // The last writer ends when the batches before its own have been handed in. If a batch waited for it, this would never come.
    ends: async (label, start) => { if (label.startsWith('编写 07') && start === 1) await slow.gate; return true; }, handedIn: () => { if (books.length === 3) setTimeout(slow.open, 5); } });
  const result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  assert.deepEqual([books[0], books.slice(1, 3).map((book) => book.join()).sort()], [['0 written', '1 written'], ['2 written again 2,3 written', '4 written,5 written']]);
  const last = w.commands.findIndex((c) => c.includes('--finished ' + quote('编写 07'))), heard = w.labels.indexOf(HEARD);
  assert.ok(heard > w.commands.findIndex((c) => c.includes("'returns-1'")) && heard < last && calledFor(w, 'open-merge.ts', 2) < last && calledFor(w, 'open-merge.ts', 3) < last, w.commands.map(commandLine).join('\n').slice(0, 4000));
  assert.equal(w.started.filter((label) => label.startsWith('编写 02')).length, 2);
  assertMatchesWorkflowCommands(w.commands);
});

test('a finished plan whose writer alone brings no answer goes to the devices as it was', async () => {
  const books: string[][] = [], w = await makeWorld({ cases: 8, batchSize: 2, verdict: (run) => (run === 1 ? 'fail' : 'pass'), gate: refusedOnce([2, 3, 4, 5]), refuse: booksOf(books), ends: (label, start) => !(label.startsWith('编写 03') && start === 2) });
  const result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  assert.deepEqual([books.slice(0, 4), w.logs.filter((line) => line.includes('没有得到回答，改用原来写好的那一份自动化用例')).length], [[['0 written', '1 written'], ['2 written again 2', '3 written'], ['4 written again 2', '5 written again 2'], ['6 written', '7 written']], 1]);
  assert.deepEqual(readJson('pipeline.json').cases.map((c: { stage: string; unwritten_rounds?: number }) => [c.stage, c.unwritten_rounds]), Array.from({ length: 8 }, () => ['ready', undefined]));
});

test('where no writer of finished plans is answered the launch stops for the model service, the plans stay where they are, and the next launch goes on with their writers', async () => {
  const books: string[][] = []; let down = true;
  // More go back than there are places for.
  const many = Array.from({ length: 14 }, (_, n) => n + 2), w = await makeWorld({ cases: 16, batchSize: 2, verdict: (run) => (run === 1 ? 'fail' : 'pass'), gate: refusedOnce(many), refuse: booksOf(books), ends: (label, start) => !(down && /^编写/.test(label) && start >= 2) });
  const stopped = await w.run(startArgs());
  assertStopped(stopped, 'model_silent');
  const at = readJson('pipeline.json').cases as Array<{ stage: string; finished?: object; unwritten_rounds?: number }>;
  assert.ok(at.filter((c) => c.finished !== undefined && c.stage === 'writing').length >= 3 && at.every((c) => c.unwritten_rounds === undefined), JSON.stringify(at.map((c) => [c.stage, c.finished !== undefined])));
  // Started again before the service answers, it stops once more. Until 3.52.0 that launch sent all of these plans to the devices as they were.
  const handedIn = books.length;
  // Others were answered in this launch before the service went down, so it counts for none of the three.
  assert.ok(!String(stopped.reason).includes('最多停'), String(stopped.reason));
  const again = await w.run(startArgs());
  assertStopped(again, 'model_silent'); assert.match(String(again.reason), /这次启动没有一个子代理得到回答，这一轮因此停下了 1 次，最多停 3 次。停满以后还没有得到回答的用例，原来有写好的自动化用例的就用它执行，没有的先放下。以后启动时只有一部分用例得到回答的，其余的也可能这样处理。/);
  assert.deepEqual([books.length, (readJson('pipeline.json').cases as typeof at).filter((c) => c.finished !== undefined && c.stage === 'writing').length], [handedIn, at.filter((c) => c.finished !== undefined && c.stage === 'writing').length]);
  down = false;
  const done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  assert.ok(new Set(books.flat().flatMap((one) => /^(\d+) written again/.exec(one)?.[1] ?? [])).size >= 13, books.map((one) => one.join()).join(' | '));
});

test('writers of finished plans that never bring an answer hold no compile up for good: after three launches the plans go to the devices as they were', async () => {
  const w = await makeWorld({ cases: 8, batchSize: 2, verdict: (run) => (run === 1 ? 'fail' : 'pass'), gate: refusedOnce([2, 3, 4, 5]), ends: (label, start) => !(/^编写 0[2-5]/.test(label) && start >= 2) }), kinds: unknown[] = [];
  for (let launch = 1; launch <= 5 && kinds.at(-1) !== 'done'; launch++) { const said = await w.run(startArgs()); kinds.push(said.kind ?? said.status); }
  assert.deepEqual([kinds.at(-1), kinds.filter((kind) => kind === 'model_silent').length <= 4, readJson('pipeline.json').cases.map((c: { stage: string }) => c.stage)], ['done', true, Array(8).fill('ready')], kinds.join());
});

// Each launch in which one writer was answered counted for the three as well: in the first launch in which nobody was, all plans went to the devices as they were.
test('only launches in which nobody is answered count for the three stops, the last of them says that there will be no other, and that holds however many writers wait for a place', async () => {
  const books: string[][] = [], many = Array.from({ length: 14 }, (_, n) => n + 2), reasons: string[] = [];
  let launch = 0, answered = 0;
  // Launches 1 to 3: one writer is answered, and then the service is gone. After that nobody is.
  const w = await makeWorld({ cases: 16, batchSize: 2, verdict: (run) => (run === 1 ? 'fail' : 'pass'), gate: refusedOnce(many), refuse: booksOf(books), ends: (label, start) => !(/^编写/.test(label) && start >= 2) || launch <= 3 && answered++ < 1 }), kinds: unknown[] = [];
  let sent = 0;
  while (kinds.at(-1) !== 'done' && launch < 9) { launch++; answered = 0; const said = await w.run(startArgs()); kinds.push(said.kind ?? said.status); reasons.push(String(said.reason ?? '')); if (launch === 6) sent = books.length; }
  assert.deepEqual(kinds, [...Array(6).fill('model_silent'), 'done'], reasons.join('\n'));
  assert.deepEqual(reasons.slice(0, 6).map((reason) => /停下了 (\d) 次/.exec(reason)?.[1]), [undefined, undefined, undefined, '1', '2', '3']);
  assert.ok(reasons[5]!.includes(' 次，下次启动时还没有得到回答的用例，原来有写好的自动化用例的就用它执行，没有的先放下。'), reasons[5]);
  assert.ok(books.slice(sent).flat().some((one) => /^\d+ written$/.test(one)), 'the plans that nobody looked at again go out in the launch after that');
});

test('a finished plan that is put back after a later batch came back is held against that batch too, and its own batch goes out although others are still at their writers', async () => {
  const two = held(), long = held(), sends: Record<number, string> = { 0: 'one', 1: 'one', 2: 'one', 4: 'two', 5: 'two', 6: 'two' }, came: Record<string, number> = { one: 0, two: 0 }, num = (id: string): number => Number(id.slice(-4)) - 1000, again = (plan: string): boolean => plan.includes('again');
  const w = await makeWorld({ cases: 10, batchSize: 2, meanwhile: true, verdict: (_run, id, plan) => (sends[num(id)] && !again(String(plan)) && ![2, 6].includes(num(id)) ? 'fail' : 'pass'), ran: (rows) => { for (const row of rows) if (row.verdict === 'fail') came[sends[num(row.item)]!]! += 1; },
    gate: (tool, args) => (tool !== 'refused-in-plans.ts' ? undefined : { code: 0, stderr: '', stdout: JSON.stringify((JSON.parse(args[args.indexOf('--plans') + 1]!) as Array<{ file: string; own: string }>).map(({ file, own }) => { const place = sends[num(own)]; return { own, facts: place && !again(readFileSync(file, 'utf8')) && came[place]! > 1 ? [{ place: `/commands/${place}`, each: true, at: [place], heads: ['The plan sends it'], said: 'It was refused.', lines: [] }] : [] }; })) }),
    // The writer of 02 ends without an answer once 06 is at a writer again, for what a later batch said. That one and the writers of the last batch end when the batch of 02 is with the devices: if it waited for them, this would never come.
    ends: async (label, start) => {
      if (/^编写 0[89]/.test(label)) await long.gate;
      else if (label.startsWith('编写 06') && start === 2) { setTimeout(two.open, 40); await long.gate; } else if (label.startsWith('编写 02') && start === 2) { await two.gate; return false; }
      return true;
    }, handedIn: (cases) => { if (cases.some((id) => num(id) === 2)) setTimeout(long.open, 5); } });
  const result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
});

test('cases of the mind map that have no number of their own, or share one, are not compiled, and people read how many when the compile begins and in its last reply', async () => {
  const w = await makeWorld({ cases: 2, bound: () => ({ kind: 'case-compile', unnumbered: 339, repeated_numbers: { cases: 2, autoids: ['990000000000007777'] } }) }), done = await w.run(startArgs()), NONE = '脑图里有 339 条用例没有用例编号，这次没有编译。要编译它们，请先在脑图里补上编号', TWICE = '脑图里有 2 条用例的编号重复（990000000000007777），这次没有编译。要编译它们，请先在脑图里改好编号';
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  for (const said of [NONE, TWICE]) assert.deepEqual([String(done.reply).includes(said + '。'), w.logs.filter((line) => line.includes(said)).length], [true, 1], said);
  // The run of this version says how many the mind map has.
  const counted = await makeWorld({ cases: 2, bound: () => ({ kind: 'case-compile', cases_in_map: 346, unnumbered: 339, not_automated: 5 }) }), ended = await counted.run(startArgs());
  assert.ok(String(ended.reply).includes('脑图里一共有 346 条用例，其中 339 条没有用例编号，这次没有编译。要编译它们，请先在脑图里补上编号。\n脑图里有 5 条用例写明不自动化，没有编译。'), String(ended.reply));
  const whole = await makeWorld({ cases: 2 }), other = await whole.run(startArgs());
  assert.ok(!String(other.reply).includes('用例编号'), 'nothing is said where every case has one');
});

test('a new plan whose auditor brings no answer is audited again and goes to the devices, and the finished one before it does not', async () => {
  const books: string[][] = [], w = await makeWorld({ cases: 6, batchSize: 2, verdict: (run) => (run === 1 ? 'fail' : 'pass'), gate: refusedOnce([2]), refuse: booksOf(books), ends: (label, start) => !(label.startsWith('审计 02') && start === 2) });
  const result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  assert.deepEqual([books.flat().filter((one) => one.startsWith('2 ')), readJson('pipeline.json').cases[2].stage], [['2 written again 2', '2 written again 2'].slice(0, books.flat().filter((one) => one.startsWith('2 ')).length), 'ready']);
  assert.equal(w.started.filter((label) => label.startsWith('编写 02')).length, 2, 'and nobody writes it a third time');
});

// Until 3.52.0 the finished plan was forgotten with the run it had been judged in, and the case was in no delivery of that launch.
test('where the auditor of a new plan never brings an answer the finished one before it goes to the devices, and the case is delivered with the others', async () => {
  const books: string[][] = [], w = await makeWorld({ cases: 6, batchSize: 2, verdict: (run) => (run === 1 ? 'fail' : 'pass'), refuse: booksOf(books), gate: (tool, args) => refusedOnce([2])(tool, args) ?? auditDue.gate!(tool, args),
    ends: (label, start) => { if (!label.startsWith('审计')) return true; if (label.startsWith('审计 02') && start >= 2) return false; verdict(label); return true; } });
  const result = await w.run(startArgs()), of = (n: number) => books.flat().filter((one) => one.startsWith(n + ' '));
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  assert.deepEqual([new Set(of(2)), readJson('pipeline.json').cases.map((c: { stage: string; finished?: object }) => [c.stage, c.finished])], [new Set(['2 written']), Array.from({ length: 6 }, () => ['ready', undefined])], books.map((one) => one.join()).join(' | '));
  assert.equal(w.logs.filter((line) => line.includes('改用原来写好的那一份')).length + readJson('pipeline.json').cases[2].review.filter((line: string) => line.includes('改用原来写好的那一份测试执行')).length > 0, true, JSON.stringify(readJson('pipeline.json').cases[2].review));
  assert.equal(w.started.filter((label) => label.startsWith('编写 02')).length, 2, 'and nobody writes it a third time');
});

// An audit that is put aside sends no plan to the devices, so one stop is enough. Until 3.53.0 the launch after it delivered the others without these cases.
test('launches in which only the auditors of new plans are called and none is answered stop once, and the next one delivers these cases with the finished plans', async () => {
  let cut = true; const books: string[][] = [], w = await makeWorld({ cases: 8, batchSize: 2, verdict: (run) => (run === 1 ? 'fail' : 'pass'), refuse: booksOf(books), gate: (tool, args) => refusedOnce([2, 3])(tool, args) ?? auditDue.gate!(tool, args),
    // The first launch ends while the new plans are at their auditors.
    intercept: (tool, argv) => (cut && tool === 'pipeline.ts' && argv[0] === 'stop-case' ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成' } : undefined),
    ends: (label, start) => { if (!label.startsWith('审计')) return true; if (/^审计 0[23]/.test(label) && start >= 2) return false; verdict(label); return true; } });
  const kinds: unknown[] = [];
  for (let launch = 1; launch <= 6 && kinds.at(-1) !== 'done'; launch++) { const said = await w.run(startArgs()); cut = false; kinds.push(said.kind ?? said.status); }
  assert.deepEqual([kinds.slice(1), readJson('pipeline.json').cases.map((c: { stage: string }) => c.stage), [...new Set(books.flat().filter((one) => /^[23] /.test(one)))]], [['model_silent', 'done'], Array(8).fill('ready'), ['2 written', '3 written']], books.map((one) => one.join()).join(' | '));
});

test('a finished plan does not go out as it was for the first call that ends without an answer while nobody has been answered in the launch and others are at work', async () => {
  let down = true;
  // More go back than there are places for, and their calls end one after the other.
  const many = Array.from({ length: 14 }, (_, n) => n + 2), w = await makeWorld({ cases: 16, batchSize: 2, verdict: (run) => (run === 1 ? 'fail' : 'pass'), gate: refusedOnce(many),
    ends: async (label, start) => { if (!(down && /^编写/.test(label) && start >= 2)) return true; await new Promise((done) => setTimeout(done, 100 * (Number(label.slice(3, 5)) % 6 + 1))); return false; } });
  const waiting = (): string[] => (readJson('pipeline.json').cases as Array<{ k: string; finished?: object }>).filter((c) => c.finished !== undefined).map((c) => c.k);
  assertStopped(await w.run(startArgs()), 'model_silent');
  const before = waiting();
  assertStopped(await w.run(startArgs()), 'model_silent');
  assert.deepEqual([before.length > 6, waiting()], [true, before], w.logs.filter((line) => line.includes('改用原来写好的那一份自动化用例')).join('\n'));
  down = false;
  assert.equal((await w.run(startArgs())).status, 'done');
});

test('a compile with a batch for each case is run to its end in one launch: a round or a batch not reached before starts the count of steps again', async () => {
  // The curl compile of 2026-12-16 to 12-18: 27 cases, one batch each, and cases that fail in every round. Its launches stopped five times at 256 steps while the batches were still coming back.
  const failed = autoidOf(26);
  const w = await makeWorld({ cases: 27, batchSize: 1, verdict: (_run, autoid) => (autoid === failed ? 'fail' : 'pass') });
  const result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  assert.equal(w.commands.filter((c) => toolOf(c) === 'pipeline.ts' && c.includes(' rework ')).length, MAX_ROUNDS, 'every device round of the failing case came back in this launch');
});

test('a launch that changes its state without reaching a new round or batch ends at the bound', async () => {
  // The merge tool leaves a new directory each time and no merge in it: the state differs at every step, and the round never gets on.
  const w = await makeWorld({ cases: 1, intercept: (tool, words) => {
    if (tool !== 'open-merge.ts') return undefined;
    mkdirSync(words[words.indexOf('--out') + 1]!, { recursive: true });
    return { code: 0, output: JSON.stringify({ name: 'merge', done: true, metadata: {}, response: {} }) };
  } });
  const result = await w.run(startArgs());
  assertStopped(result, 'fault', /^The state graph took 256 steps without reaching a new round or batch\.$/);
});

// Decision 388 removes automatic plan rewrites after a Hub refusal. The current story checks that a refusal is recorded while other cases can carry on.

test('a launch given another booking than the finished compile was opened under tells the delivery which booking it settles and sends nothing to the devices again; the same booking runs the command it ran before', async () => {
  const world = await makeWorld({});
  assert.equal((await world.run(startArgs())).status, 'done');
  const deliveries = (from: number) => world.commands.slice(from).filter((c) => toolOf(c) === 'assemble-delivery.ts');
  const touched = (from: number) => shape(world.commands.slice(from)).filter((c) => c !== 'pipeline.ts checkpoint');
  const first = deliveries(0)[0]!;
  assert.equal(word(first, '--out'), 'delivery-1');
  assert.ok(!first.includes('--booking'), 'the launch that opened the compile leaves the booking to the open record, as it always did');

  // The same booking again on the state the first launch finished: the same delivery command into the next directory, and nothing for the devices.
  let mark = world.commands.length;
  assert.equal((await world.run(startArgs())).status, 'done');
  assert.deepEqual(touched(mark), ['pipeline.ts position', 'pipeline.ts inputs', 'assemble-delivery.ts']);
  assert.equal(deliveries(mark)[0], first.replace(quote('delivery-1'), quote('delivery-2')));

  // Another booking, taken for this launch: nothing goes to the devices, and the delivery is told which booking is this launch's and that it took it itself.
  mark = world.commands.length;
  const again = await world.run(startArgs({ booking: OTHER_BOOKING }));
  assert.equal(again.status, 'done');
  assert.deepEqual(touched(mark), ['pipeline.ts position', 'pipeline.ts booking', 'pipeline.ts inputs', 'assemble-delivery.ts']);
  assertMatchesWorkflowCommands(world.commands);
  assert.equal(
    deliveries(mark)[0],
    first.replace(
      quote('delivery-1'),
      `${quote('delivery-3')} --booking ${quote(OTHER_BOOKING)} --booking-acquired yes`,
    ),
  );
  assert.ok(world.logs.some((line) => line.includes('处理两份测试环境的预订')), 'people read that the booking this launch was given is settled too');

  // A booking the user already had is not said to be taken by the compile; keeping and releasing are passed on as they always were, beside the booking.
  for (const [given, expected] of [
    [{ booking_acquired: false }, ['--booking ' + quote(OTHER_BOOKING)]],
    [{ keep_booking: true }, ['--booking ' + quote(OTHER_BOOKING) + ' --booking-acquired yes', '--keep-booking yes']],
    [{ booking_acquired: false, release_booking: true }, ['--booking ' + quote(OTHER_BOOKING), '--release-booking yes']],
  ] as const) {
    mark = world.commands.length;
    assert.equal((await world.run(startArgs({ booking: OTHER_BOOKING, ...given }))).status, 'done');
    const command = deliveries(mark)[0]!;
    assertMatchesWorkflowCommands([command]);
    assert.equal(command.includes('--booking-acquired'), expected[0]!.includes('--booking-acquired'), JSON.stringify(given));
    for (const words of expected) assert.ok(command.includes(' ' + words), JSON.stringify(given) + ': ' + command);
  }
});

test('a stop tells the stop tool the booking its launch was given, and a stop given none leaves the booking to the open record', async () => {
  const seen: string[][] = [];
  const stopped = { code: 0, output: JSON.stringify({ stopped_at_step: 'before_opening', active_remote_jobs: [], environment_released: true, booking: { run: OTHER_BOOKING, state: 'released' }, lines: ['测试环境的预订已释放。'] }) };
  const world = await makeWorld({ intercept: (tool, argv) => (tool === 'pipeline.ts' && argv[0] === 'stop' ? (seen.push(argv), stopped) : undefined) });
  const told = await world.run(startArgs({ stop: true, booking: OTHER_BOOKING }));
  assert.deepEqual([told.status, told.reason], ['stopped', '已按您的要求停下编译，停在创建运行之前。设备上没有正在做的测试执行。测试环境的预订已释放。']);
  assertMatchesWorkflowCommands(world.commands);
  assert.deepEqual([seen[0]!.at(seen[0]!.indexOf('--booking') + 1), seen[0]!.includes('--booking-acquired')], [OTHER_BOOKING, true]);
  assert.equal((await world.run(startArgs({ stop: true, booking: OTHER_BOOKING, booking_acquired: false, keep_booking: true }))).status, 'stopped');
  assert.deepEqual([seen[1]!.includes('--booking'), seen[1]!.includes('--booking-acquired'), seen[1]!.includes('--keep-booking')], [true, false, true]);
  const { booking: _given, booking_acquired: _acquired, ...none } = startArgs({ stop: true });
  assert.equal((await world.run(none)).status, 'stopped');
  assert.deepEqual([seen[2]!.includes('--booking'), seen[2]!.includes('--booking-acquired')], [false, false]);
});

// A Hub that answers what the closing tools ask it: no successors of any plan run (nothing runs on the devices, unless `jobs` tells of some), and the release of a test-bed booking, which it keeps.
async function bookingHub(t: TestContext, jobs?: (run: string) => unknown[]) {
  const { createServer } = await import('node:http');
  const released: string[] = [];
  const srv = createServer(async (req, res) => {
    const url = req.url ?? '';
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (url.startsWith('/run-export/') && url.endsWith('/successors')) { res.end(JSON.stringify({ schema: 'run-successors@1', run: url.split('/')[2]!, successors: [] })); return; }
    if (jobs && url.startsWith('/run-export/') && url.endsWith('/jobs')) { const run = url.split('/')[2]!; res.end(JSON.stringify({ schema: 'run-jobs@1', run, jobs: jobs(run) })); return; }
    if (url === '/mcp') {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { params?: { name?: string; arguments?: Record<string, unknown> } };
      if (body.params?.name === 'start_run' && body.params.arguments?.pack === 'test-bed') {
        released.push(String((body.params.arguments.parameters as Record<string, unknown>)?.booking ?? ''));
        res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '已释放' }], structuredContent: { call_result: 'ok', acceptance: 'accepted' }, isError: false } }));
        return;
      }
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => srv.close(() => resolve())));
  return { released, url: `http://127.0.0.1:${(srv.address() as { port: number }).port}/mcp` };
}

test('a stop given another booking than the compile was opened under releases both, the one the compile ran on and the one it was given, and a stop given the record\'s own booking releases that one, as before', async (t) => {
  const hub = await bookingHub(t), { released } = hub;
  const opened = (world: Awaited<ReturnType<typeof makeWorld>>) => writeFileSync(join(world.dir, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, recompose_run: RECOMPOSE_RUN, plan_run: 'run_01plan00000000000000000000', booking: BOOKING, booking_acquired: true, inventory: 'doc:doc:bed-topology' }));
  const world = await makeWorld({ hubUrl: hub.url });
  opened(world);
  const another = await world.run(startArgs({ stop: true, booking: OTHER_BOOKING }));
  assertMatchesWorkflowCommands(world.commands);
  assert.deepEqual([another.status, another.environment_released, (another.booking as { run: string }).run, released], ['stopped', true, OTHER_BOOKING, [BOOKING, OTHER_BOOKING]]);
  assert.deepEqual(another.bookings, [{ role: 'ran_on', run: BOOKING, state: 'released' }, { role: 'given', run: OTHER_BOOKING, state: 'released' }]);
  // A stop again in the same folder asks the Hub for neither: the checkpoint says they are released, and the answer says so.
  released.length = 0;
  const twice = await world.run(startArgs({ stop: true, booking: OTHER_BOOKING }));
  assert.deepEqual([twice.environment_released, released, (twice.bookings as Array<{ state: string }>).map((b) => b.state)], [true, [], ['released_before', 'released_before']]);

  released.length = 0;
  const own = await makeWorld({ hubUrl: hub.url });
  opened(own);
  const same = await own.run(startArgs({ stop: true }));
  assert.deepEqual([same.environment_released, (same.booking as { run: string }).run, released], [true, BOOKING, [BOOKING]]);
});

test('where nothing is delivered, the reply says how each case of the compile ended, as a delivery does, and keeps what the compile itself did not get done apart', async () => {
  const w = await makeWorld({ cases: 2, writes: (label) => !label.startsWith('编写 '), gate: (tool, args) => (tool === 'task-brief.ts' && args.includes('write') && args.includes(autoidOf(1)) ? { code: 1, stdout: '', stderr: '合成：任务没有生成' } : undefined) }), done = await w.run(startArgs());
  assert.deepEqual([done.status, done.delivery, String(done.reply).split('\n').slice(0, 11)], ['done', null, [BARE, '这次编译了 2 条测试用例：通过 0 条，模型未找到解决方案 1 条，因为编译工作流的问题没有做完 1 条。', '没有用例通过，所以没有自动化用例 Excel。',
    '', '模型未找到解决方案 1 条：', `- ${autoidOf(0)} 合成用例 00：合成阻断。`, '', '这些原因没有经过人工确认。', '', '编译工作流的问题 1 条：', `- ${autoidOf(1)} 合成用例 01：脚本编写的任务没有生成。`]]);
});

test('a compile that ends with nothing to deliver settles its bookings as a delivery does, and the reply says what became of them; the booking of the member stays', async (t) => {
  const hub = await bookingHub(t), { released } = hub;
  const world = await makeWorld({ cases: 1, writes: () => false, hubUrl: hub.url });
  const done = await world.run(startArgs());
  assertMatchesWorkflowCommands(world.commands);
  assert.deepEqual([done.status, done.delivery, released, done.booking], ['done', null, [BOOKING], { run: BOOKING, state: 'released' }]);
  assert.deepEqual(done.bookings, [{ role: 'ran_on', run: BOOKING, state: 'released' }]);
  assert.equal(String(done.reply).split('\n').at(-1), '测试环境的预订已释放。');
  assert.ok(!String(done.reply).includes('仍保留'), 'it no longer says the booking stays');
  assert.ok(!String(done.reply).includes(BOOKING), 'no run number in what the user reads');
  const settle = world.commands.find((command) => command.includes('--end nothing_delivered'))!;
  assert.ok(settle.includes("--end nothing_delivered") && settle.includes('--booking ' + quote(BOOKING) + ' --booking-acquired yes'), settle);

  // The same folder again, this launch given another booking it took itself: the one the compile ran on was released before, and only the new one is asked of the Hub.
  released.length = 0;
  const again = await world.run(startArgs({ booking: OTHER_BOOKING }));
  assertMatchesWorkflowCommands(world.commands);
  assert.deepEqual([again.status, released], ['done', [OTHER_BOOKING]]);
  assert.deepEqual(String(again.reply).split('\n').slice(-3, -1), ['编译开始时用的测试环境预订之前已经释放。', '这次启动给的测试环境预订已释放。']);

  // A booking the member brought is never released by the flow, and the reply says it stays; keeping it on request is said as asked.
  released.length = 0;
  const brought = await (await makeWorld({ cases: 1, writes: () => false, hubUrl: hub.url })).run(startArgs({ booking_acquired: false }));
  assert.deepEqual([brought.status, released, String(brought.reply).split('\n').at(-1)], ['done', [], '测试环境的预订还保留着（是您预订的）。不用时可以要求释放。']);
  const asked = await (await makeWorld({ cases: 1, writes: () => false, hubUrl: hub.url })).run(startArgs({ keep_booking: true }));
  assert.deepEqual([released, String(asked.reply).split('\n').at(-1)], [[], '测试环境的预订按您的要求保留。']);
  // The member who asks for it to be released has it released: that is his word, not the flow's.
  const forced = await (await makeWorld({ cases: 1, writes: () => false, hubUrl: hub.url })).run(startArgs({ booking_acquired: false, release_booking: true }));
  assert.deepEqual([released, String(forced.reply).split('\n').at(-1)], [[BOOKING], '测试环境的预订已释放。']);

  // The tool that settles does not answer: what became of the booking is not known, and the reply says so.
  const silent = await makeWorld({ cases: 1, writes: () => false, intercept: (tool, argv) => (tool === 'pipeline.ts' && argv[0] === 'stop' && argv.includes('--end') ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：Hub 不可达（fetch failed）；核对 --hub 和网络后重跑本工具' } : undefined) });
  const unknown = await silent.run(startArgs());
  assert.equal(unknown.status, 'done');
  assert.equal(String(unknown.reply).split('\n').at(-1), '没能确认测试环境的预订有没有释放。请再要求释放一次，或请管理员检查。');
  assert.match(String(unknown.detail), /^pipeline\.ts stop, exit code 69: 暂时不可用：Hub 不可达/, 'what the tool said is kept beside the reply');
});

test('a launch that cannot open its compile releases the booking it took itself and says that a new one is needed; the next step is no longer to start again unchanged', async (t) => {
  const hub = await bookingHub(t), { released } = hub;
  const refusal = '暂时不可用：测试环境 bed-a 的执行器没有登记执行器规则的文档。请管理员在 Hub 所在的机器上运行 circle-hub executor documents <执行器> contract=<文档名> profile=<文档名>（<执行器> 写覆盖这套测试环境的执行器的名字），或在控制台的「连接」页填写，再开编译。';
  const answer = { code: SYSEXITS.EX_UNAVAILABLE, output: refusal + '\n' + kindLine({ kind: 'executor_unset', bed: 'bed-a' }) }, refused = (tool: string) => (tool === 'open-compile.ts' ? answer : undefined);
  const world = await makeWorld({ hubUrl: hub.url, intercept: refused });
  const stopped = await world.run(startArgs());
  assertMatchesWorkflowCommands(world.commands);
  assertStopped(stopped, 'executor_unset', refusal);
  assert.deepEqual(released, [BOOKING]);
  assert.match(String(stopped.reason), / bed-a 的执行器没有准备好。测试环境的预订已释放。.*重新预订测试环境，/);
  assert.match(String(stopped.next), NEW_BOOKING, 'the next step is not to start again unchanged: the booking it names is released');
  assert.deepEqual(shape(world.commands), ['pipeline.ts position', 'open-compile.ts', 'pipeline.ts stop', 'pipeline.ts checkpoint']);
  const settle = world.commands.find(command => shape([command])[0] === 'pipeline.ts stop')!;
  assert.ok(settle.includes('--end not_opened') && settle.includes('--booking ' + quote(BOOKING) + ' --booking-acquired yes'), settle);
  assert.ok(!settle.includes('--release-booking'), 'only a booking this launch took is released, whatever else was said');

  // A booking the member brought stays: nothing is asked of the Hub, and the stop says nothing of it.
  released.length = 0;
  const brought = await makeWorld({ hubUrl: hub.url, intercept: refused });
  const kept = await brought.run(startArgs({ booking_acquired: false, release_booking: true }));
  assertStopped(kept, 'executor_unset', refusal);
  assert.deepEqual([released, shape(brought.commands), 'next' in kept, String(kept.reason).includes('预订')], [[], ['pipeline.ts position', 'open-compile.ts', 'pipeline.ts checkpoint'], false, false], String(kept.reason));
  const asked = await (await makeWorld({ hubUrl: hub.url, intercept: refused })).run(startArgs({ keep_booking: true }));
  assert.deepEqual([released, asked.reason], [[], kept.reason]);

  // The tool that closes the launch does not answer: what became of the booking is not known, the stop says so, and asks for no new one.
  const mute = await makeWorld({ intercept: (tool, argv) => (tool === 'open-compile.ts' ? answer : tool === 'pipeline.ts' && argv[0] === 'stop' ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：Hub 不可达（fetch failed）' } : undefined) });
  const unknown = await mute.run(startArgs());
  assertStopped(unknown, 'executor_unset', refusal);
  assert.deepEqual([String(unknown.reason).includes('。没能确认测试环境的预订有没有释放。请再要求释放一次，或请管理员检查。'), String(unknown.reason).includes('重新预订'), 'next' in unknown], [true, false, false], String(unknown.reason));

  // A compile that is open is not over: the stop of a launch that got as far as downloading its runs leaves the booking alone, as every stop of it did.
  const going = await makeWorld({ hubUrl: hub.url, intercept: (tool) => (tool === 'download-run.ts' ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：Hub 503' } : undefined) });
  const paused = await going.run(startArgs());
  assert.equal(paused.status, 'stopped');
  assert.deepEqual([released, going.commands.some((command) => command.includes(' --end '))], [[], false]);
});

// The Hub reads the manuals and the command tree of a build it has not read yet, which takes minutes. The open tool waits for it within a budget of its own and, when that is not enough, answers that the Hub is still reading,
// with nothing opened and nothing written. The flow runs the same command again, up to OPEN_WAITS runs in all, and keeps what this launch took for itself (the booking) while it does.
const NEW_BOOKING = /^Book a test environment and start compile-flow again with booking set to the new booking and booking_acquired true\./;
const OPEN_WAITS = Number(/\bOPEN_WAITS = (\d+)/.exec(SOURCE)![1]);
const READING_SAID = '缺少构建 Fixture_Build_A 的资料（手册、命令树）：Hub 自 2026-12-02T08:00:00.000Z 起在从来源系统读取，还没有读完；下一次重读时间 2026-12-02T08:05:00.000Z（位置 /build）；下一步：读取在 Hub 上继续进行，不需要重新发起；到这个时刻后用同样的参数再调用 start_run';
const STILL_READING_LINE = `暂时不可用：Hub 还在读取这个构建的资料（手册、命令树），这次等了 420 秒还没有读完；${READING_SAID}`;
// What the tool prints when it has waited its budget out: the line it said to stderr for each ask (Circle puts stderr and stdout into one output, so they come first), its own first line, and the payload as the last line.
const STILL_READING = { code: SYSEXITS.EX_TEMPFAIL, output: ['等待：Hub 正在读取资料（手册、命令树），已等 45 秒', '等待：Hub 正在读取资料（手册、命令树），已等 120 秒', STILL_READING_LINE, JSON.stringify({ schema: 'open-compile-wait@1', waiting_for: 'version_knowledge', waited_seconds: 420, said: READING_SAID })].join('\n') };
const opensOf = (commands: string[]) => commands.filter((command) => toolOf(command) === 'open-compile.ts');

test('the Hub is still reading the manuals and the command tree of the build: the flow runs the open tool again, keeps the booking it took while it waits, and goes on when the tool opens the compile', async (t) => {
  const hub = await bookingHub(t), { released } = hub;
  const world = await makeWorld({ hubUrl: hub.url, openNotes: () => ['等待：Hub 正在读取资料（手册、命令树），已等 45 秒'], intercept: (tool, _argv, count) => (tool === 'open-compile.ts' && count <= 2 ? STILL_READING : undefined) });
  const done = await world.run(startArgs());
  assertMatchesWorkflowCommands(world.commands);
  assert.equal(done.status, 'done');
  const opens = opensOf(world.commands);
  assert.equal(opens.length, 3);
  assert.deepEqual([...new Set(opens)], [opens[0]], 'the same command each time');
  assert.deepEqual(shape(world.commands).slice(0, 5), ['pipeline.ts position', 'open-compile.ts', 'open-compile.ts', 'open-compile.ts', 'pipeline.ts position']);
  assert.deepEqual(world.logs.filter((line) => line.startsWith(READING)), [7, 14].map((minutes) => READING + '：已等约 ' + minutes + ' 分钟'), 'one line for each time the tool is run again');
  assert.ok(world.logs.some((line) => line.startsWith('运行已创建：共 1 条用例。')), 'what the tool concluded is its last line, however many lines of waiting came before it');
  assert.deepEqual([released, world.commands.some((command) => command.includes(' --end '))], [[], false], 'a tool that waits is no refusal: the booking this launch took is not released');

  // The waits are used up: OPEN_WAITS runs in all, and then the stop that was always taken for a compile that could not be opened. The booking this launch took itself is released, once, and only then.
  const stuck = await makeWorld({ hubUrl: hub.url, intercept: (tool) => (tool === 'open-compile.ts' ? STILL_READING : undefined) });
  const stopped = await stuck.run(startArgs());
  assertMatchesWorkflowCommands(stuck.commands);
  assert.ok(OPEN_WAITS >= 2);
  assert.deepEqual(shape(stuck.commands), ['pipeline.ts position', ...Array.from({ length: OPEN_WAITS }, () => 'open-compile.ts'), 'pipeline.ts stop', 'pipeline.ts checkpoint']);
  assertStopped(stopped, 'manuals_reading', STILL_READING_LINE); assert.match(String(stopped.next), NEW_BOOKING);
  assert.match(String(stopped.reason), new RegExp(`已经等了约 ${OPEN_WAITS * 7} 分钟。测试环境的预订已释放。请过一会儿重新预订测试环境，`));
  assert.deepEqual(released, [BOOKING]);
  assert.equal(stuck.logs.filter((line) => line.startsWith(READING)).length, OPEN_WAITS - 1);

  // A booking the member brought stays, as for every stop of this kind; the next step is the one it had.
  released.length = 0;
  const brought = await makeWorld({ hubUrl: hub.url, intercept: (tool) => (tool === 'open-compile.ts' ? STILL_READING : undefined) });
  const kept = await brought.run(startArgs({ booking_acquired: false }));
  assertStopped(kept, 'manuals_reading', STILL_READING_LINE);
  assert.deepEqual([released, opensOf(brought.commands).length, 'next' in kept, String(kept.reason).includes('预订')], [[], OPEN_WAITS, false, false], String(kept.reason));

  // Any other answer after a wait is handled as it always was: a question for the user leaves the booking alone, and a refusal releases the one this launch took.
  const asks = await makeWorld({ hubUrl: hub.url, intercept: (tool, _argv, count) => (tool === 'open-compile.ts' && count === 1 ? STILL_READING : undefined), openDecision: () => ({ code: SYSEXITS.EX_DATAERR, output: ASKS_WHICH + '\n' + JSON.stringify({ schema: 'open-compile-decision@1', decision: 'booking', question: ASKS_WHICH, options: [{ booking: BOOKING, beds: ['bed-a'], devices: ['dut0', 'client0'], builds: ['Fixture_Build_A'] }, { booking: OTHER_BOOKING, beds: ['bed-b'], devices: [], builds: [] }], pass_back: 'Start compile-flow again with booking set to the booking of the option that the user chose, and the other arguments unchanged.' }) }) });
  const paused = await asks.run(startArgs());
  assert.deepEqual([paused.status, (paused.options as unknown[]).length, opensOf(asks.commands).length, released], ['needs_decision', 2, 2, []]);
  const refusal = '暂时不可用：测试环境 bed-a 的执行器没有登记执行器规则的文档。请管理员核对后再开编译。';
  const refused = await makeWorld({ hubUrl: hub.url, intercept: (tool, _argv, count) => (tool === 'open-compile.ts' ? (count === 1 ? STILL_READING : { code: SYSEXITS.EX_UNAVAILABLE, output: refusal + '\n' + kindLine({ kind: 'executor_unset', bed: 'bed-a' }) }) : undefined) });
  const stoppedAfter = await refused.run(startArgs());
  assertStopped(stoppedAfter, 'executor_unset', refusal); assert.match(String(stoppedAfter.next), NEW_BOOKING);
  assert.deepEqual([opensOf(refused.commands).length, released, String(stoppedAfter.reason).includes('。测试环境的预订已释放。')], [2, [BOOKING], true]);
});

// Decision 232: a folder holds an unfinished compile. A new launch asks the Hub once whether
// its sealed inputs changed, and moves the old work aside only when they did.
test('a launch asks the Hub whether the inputs of the folder\'s compile are the same now: it goes on with the compile while they are, renews it under new packs and manuals, and sets it aside and compiles from the start once the specification is another', async () => {
  let refusing = true, reading = 0, updated: string[] = [];
  const wait = { code: SYSEXITS.EX_TEMPFAIL, output: JSON.stringify({ schema: 'open-compile-wait@1', waiting_for: 'version_knowledge', waited_seconds: 420, said: '合成' }) };
  const world = await makeWorld({ cases: 3, intercept: (tool, argv) => tool === 'pipeline.ts' && argv[0] === 'renew' && reading-- > 0 ? wait : tool === 'open-merge.ts' && refusing || tool === 'pipeline.ts' && argv[0] === 'renew' ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成：合并工具没有取得答复。' } : undefined, inputs: () => (updated.length ? { changed: updated } : undefined) });
  const count = (from: number, name: string) => shape(world.commands.slice(from)).filter((c) => c === name).length;

  const stopped = await world.run(startArgs());
  assertStopped(stopped, 'hub_silent', '合成：合并工具没有取得答复');
  assert.equal(count(0, 'pipeline.ts inputs'), 0, 'a launch that opens its compile asks nothing about it');

  // Nothing was updated: the launch goes on with the compile of the folder, which merges the same plans once and stops where it stopped.
  let mark = world.commands.length;
  const same = await world.run(startArgs());
  assert.deepEqual([same.status, count(mark, 'pipeline.ts inputs'), count(mark, 'open-compile.ts'), count(mark, 'open-merge.ts')], ['stopped', 1, 0, 1]);
  const oldPlanRun = readJson('open-compile.json').plan_run as string, previousCheckpoint = readJson('compile-checkpoint.json');

  // A new workflow pack renews the compile. New manuals renew it on another recomposition run, which the renewal is told, with the record the compile was opened with.
  // The Hub reads new manuals for minutes: the renewal is asked again until they are read.
  for (const [changed, recompose] of [[['pack'], false], [['knowledge', 'pack'], true]] as const) {
    updated = [...changed]; mark = world.commands.length; reading = 2;
    await world.run(startArgs());
    const renewed = world.commands.slice(mark).find((command) => shape([command])[0] === 'pipeline.ts renew')!;
    assert.deepEqual([renewed.includes(' --recompose yes '), renewed.includes(' --opened ') && word(renewed, '--opened'), count(mark, 'pipeline.ts renew'), count(mark, 'pipeline.ts set-aside')], [recompose, 'open-compile.json', 3, 0], changed.join());
  }

  // The specification and the workflow pack were updated, and the Hub accepts what is written under them.
  updated = ['source:evidence', 'pack']; refusing = false; mark = world.commands.length;
  const done = await world.run(startArgs());
  assert.equal(done.status, 'done');
  assert.deepEqual(shape(world.commands.slice(mark)).slice(0, 6), ['pipeline.ts position', 'pipeline.ts inputs', 'pipeline.ts set-aside', 'pipeline.ts end-previous', 'pipeline.ts position', 'open-compile.ts'], 'nothing of the old compile goes to the Hub again');
  assert.deepEqual([count(mark, 'pipeline.ts inputs'), count(mark, 'open-compile.ts')], [1, 1], 'asked once in a launch, and not about the compile the launch opened');
  assert.ok(world.logs.some((line) => line.startsWith('规格书、编译工作流已更新，从头重新编译；上一次编译的文件都留着。')), world.logs.join('\n'));
  // The old compile is kept whole, including the checkpoint which identifies the unfinished work.
  for (const name of ['open-compile.json', 'pipeline.json', 'compile-checkpoint.json', join('plan-run', 'run.json'), join('recompose-run', 'run.json'), 'cases', 'records', 'plans-1', 'compile-stops.jsonl']) assert.ok(existsSync(join('previous-compile-1', name)), name);
  assert.equal(readJson(join('previous-compile-1', 'open-compile.json')).plan_run, oldPlanRun);
  assert.deepEqual(readJson(join('previous-compile-1', 'compile-checkpoint.json')).idempotency, previousCheckpoint.idempotency);
  assert.notEqual(readJson('open-compile.json').plan_run, oldPlanRun);
  assert.equal(world.merges.size, 1, 'the one merge run is the new compile\'s');
  assertMatchesWorkflowCommands(world.commands);
});

test('finished work that a renewal took along is handed in, checked and audited command after command without a subagent, until a command brings nothing further', async () => {
  const step = (left: number, more: object = {}) => ({ code: 0, output: JSON.stringify({ actions: [], running: [], ready: [], stopped: [], queued: left, all_done: false, message: '合成', pending: { recompose: 0, write: 0, audit: left }, ...more }) });
  let left = 3;
  const world = await makeWorld({ intercept: (tool, argv) => (tool === 'pipeline.ts' && argv[0] === 'resume' && left > 0 ? step(left--) : undefined) });
  assert.equal((await world.run(startArgs())).status, 'done');
  assert.equal(left, 0);
  // The Hub does not answer: asked once more, and the launch says how many are left and why.
  const reason = '合成：Hub 没有答复', silent = await makeWorld({ intercept: (tool, argv) => (tool === 'pipeline.ts' && argv[0] === 'resume' ? step(9, { unanswered: Array.from({ length: 7 }, (_, n) => ({ label: '重组 0' + n, reason })) }) : undefined) });
  const stopped = await silent.run(startArgs());
  assertStopped(stopped, 'unfinished', 'recomposer 03, recomposer 04 and 2 more: ' + reason); assert.match(String(stopped.reason), /：9 条用例还没有检查完。/);
  assert.equal(shape(silent.commands).filter((c) => c === 'pipeline.ts resume').length, 2);
});

test('what the Hub cannot tell is not taken for changed, and a launch that names another mind map or another build than the folder\'s compile compiles what it names', async () => {
  // The Hub answers that it cannot tell, or the question fails: the launch goes on with the folder's compile and says so.
  for (const answer of [{ unknown: ['knowledge'] }, { fails: '暂时不可用：合成：连不上 Hub。' }]) {
    const world = await makeWorld({ inputs: () => answer });
    assert.equal((await world.run(startArgs())).status, 'done');
    const mark = world.commands.length;
    assert.equal((await world.run(startArgs())).status, 'done');
    assert.deepEqual(shape(world.commands.slice(mark)).filter((c) => c !== 'pipeline.ts checkpoint'), ['pipeline.ts position', 'pipeline.ts inputs', 'assemble-delivery.ts']);
    assert.ok(world.logs.some((line) => line.includes('这次没能向 Hub 确认资料有没有更新，按原来的资料继续。')), world.logs.join('\n'));
    assert.ok(!existsSync('previous-compile-1'));
  }

  // Another mind map: the Hub is not asked, the folder's compile is set aside and the one named is opened.
  const other = await makeWorld({});
  assert.equal((await other.run(startArgs())).status, 'done');
  let mark = other.commands.length;
  assert.equal((await other.run(startArgs({ subject: 'agile:mindmap:900002' }))).status, 'done');
  assert.deepEqual(shape(other.commands.slice(mark)).slice(0, 5), ['pipeline.ts position', 'pipeline.ts set-aside', 'pipeline.ts end-previous', 'pipeline.ts position', 'open-compile.ts']);
  assert.ok(other.logs.some((line) => line.startsWith('脑图已更新，从头重新编译')), other.logs.join('\n'));
  assert.equal(word(other.commands.slice(mark).find((c) => toolOf(c) === 'open-compile.ts')!, '--subject'), 'agile:mindmap:900002');
  assert.ok(existsSync('delivery-1') && existsSync(join('previous-compile-1', 'open-compile.json')), 'the delivery of the first compile stays where it was made');

  // Another build (2026-12-09: a compile opened on the build a five-day-old device observation gave, and a launch that then named the build of the member's devices):
  // the folder's compile is set aside and the build named is opened. The same build written with underscores, or in another case, is the same build.
  const build = await makeWorld({});
  assert.equal((await build.run(startArgs())).status, 'done');
  mark = build.commands.length;
  assert.equal((await build.run(startArgs({ build: 'fixture.build.a' }))).status, 'done');
  assert.deepEqual(shape(build.commands.slice(mark)).filter((c) => c !== 'pipeline.ts checkpoint'), ['pipeline.ts position', 'pipeline.ts inputs', 'assemble-delivery.ts'], 'one build under two spellings goes on');
  mark = build.commands.length;
  assert.equal((await build.run(startArgs({ build: 'Fixture_Build_B' }))).status, 'done');
  assert.deepEqual(shape(build.commands.slice(mark)).slice(0, 5), ['pipeline.ts position', 'pipeline.ts set-aside', 'pipeline.ts end-previous', 'pipeline.ts position', 'open-compile.ts']);
  assert.ok(build.logs.some((line) => line.startsWith('构建已更新，从头重新编译')), build.logs.join('\n'));
  assert.equal(word(build.commands.slice(mark).find((c) => toolOf(c) === 'open-compile.ts')!, '--build'), 'Fixture_Build_B');
  assert.equal(readJson('open-compile.json').build, 'Fixture_Build_B');
});

// What the member approves when the workflow starts (meta.commands and meta.tools of Circle 1.19.0): the commands the script runs and those its subagents run, and the file tools the
// subagents work with. The card shows the form of a command with secrets as `%NAME%`, and the lines of a heredoc or the echo forms of the Windows stdin pipe are commands of their own to the rule that matches them
// (testing/circle-approval.ts). Nothing is declared that no command or role needs, and nothing that runs is left out. The Windows world proves the stdin echo forms on every host.
test('meta declares exactly the commands and tools the flow and its subagents run, so that a member who approves the workflow once is not asked call by call', async () => {
  const literal = SOURCE.slice('export const meta = '.length, SOURCE.indexOf('\n}\n') + 2);
  const { commands, tools } = new Function('return ' + literal)() as { commands: string[]; tools: string[] };
  assert.ok(commands.length > 0 && tools.length > 0);
  assert.deepEqual(commands, [...new Set(commands)], 'no pattern twice');

  // The commands of the script: the ones a compile of three device rounds runs, and one of each kind that compile-flow.commands.json declares.
  const world = await makeWorld(failFirstTwo);
  assert.equal((await world.run(startArgs())).status, 'done');
  const render = (spec: (typeof COMMANDS_DECL.commands)[number]): string => {
    const skill = spec.tool.startsWith('recompose/') ? 'recompose' : 'case-compile';
    const words = [...(spec.subcommand === null ? [] : [spec.subcommand]), ...Object.entries(spec.options).flatMap(([name, value]) => ['--' + name, value.startsWith('%') ? value : "'" + value + "'"])];
    return "node '" + SKILL.replace(/[^/]+$/, skill) + '/' + spec.tool.replace(/^[^/]+\//, '') + "' " + words.join(' ') + (spec.stdin.length ? " <<'EOF'\n" + spec.stdin.join('\n') + '\nEOF' : '');
  };
  const declared = COMMANDS_DECL.commands.map(render);
  // The commands of the subagents: those the task file of each role gives them, as the code that writes it says them.
  const asked = SUBAGENT_ROLES.filter((role) => role.tools.includes('execute')).flatMap((role) => [...(role.key === 'plan' ? lookUpLines({ tools: writerTools({ skillDir: SKILL, run: 'plan-run', out: 'out.json' }), workDir: '/work' }).join('\n') : renderTaskBrief({ role, caseRef: 'case-101', briefPath: 'briefs/01.md', outPath: 'out.json', skillDir: SKILL, scopeText: '范围', frozenRunDir: 'plan-run' })).matchAll(/`(node ["'][^`]+)`/g)].map((found) => found[1]!));
  assert.deepEqual(asked.map((command) => /\/tools\/([a-z-]+\.ts)/.exec(command)![1]).sort(), ['check-plan.ts', 'check-plan.ts', 'check-record.ts', 'cmd-lookup.ts', 'cmd-lookup.ts', 'contract-lookup.ts'], 'the four checks and look-ups the task files of the three roles give');
  const windowsWorld = await makeWorld(failFirstTwo);
  assert.equal((await windowsWorld.run(startArgs({ skill: 'C:\\synthetic skills\\case-compile' }))).status, 'done');
  const samples = [...world.commands, ...windowsWorld.commands, ...declared, ...asked];
  for (const command of samples) assert.ok(commandApproved(command, commands), command);
  const segments = samples.flatMap((command) => commandSegments(command) ?? []);
  for (const [n, pattern] of commands.entries()) {
    const others = commands.filter((_, other) => other !== n);
    assert.ok(segments.some((command) => !commandApproved(command, others)), `nothing the flow or its subagents run needs ${pattern}`);
  }
  // Nothing else is covered, and a command with another command after it is not covered by what the first one is.
  for (const command of ['rm -rf out', "node '/x/tools/unknown.ts' a", "node '/x/tools/pipeline.ts' evil --state s", "node -e 'process.exit()'", 'curl http://192.0.2.1/', "node '/x/tools/check-plan.ts' --brief b", declared[0] + '; rm -rf out', declared[0] + ' && curl http://192.0.2.1/', "node '/x/tools/pipeline.ts' position --state s | tee out"]) assert.ok(!commandApproved(command, commands), command);

  // The file tools the subagents work with are the ones the roles list, execute apart: its commands are the ones above, and all of execute is not declared.
  assert.deepEqual([...tools].sort(), [...new Set(SUBAGENT_ROLES.flatMap((role) => role.tools).filter((tool) => tool !== 'execute'))].sort());
  assert.ok(!tools.includes('execute') && !commands.includes('*'));
});

// A round ran every batch before, and the others went on without one that was refused twice; now it may be the only one in its round.
test('a round whose only batch is refused again after a start keeps its case and the booking, and the start after that brings it to its end', async () => {
  const w = await makeWorld({ cases: 2, batchSize: 1, verdict: (_run, autoid) => (autoid === autoidOf(1) ? 'fail' : 'pass'), unsent: (n) => (n >= 3 && n <= 7 ? BASELINE_MISSING : undefined) });
  const stopped = await w.run(startArgs());
  assertNotSent(stopped, 3);
  assertNotSent(await w.run(startArgs()), 1);
  assert.deepEqual([readJson('pipeline.json').cases.map((c: { stage: string }) => c.stage), w.commands.some((command) => /pipeline\.ts'? left-open/.test(command))], [['ready', 'ready'], false], 'nothing is delivered and nothing is given back');
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, w.commands.length > 0], ['done', true], String(done.reason ?? ''));
});

test('a case that was left out after its workbook could not run again, and is delivered with the one that had passed, is not named among the cases left out', async () => {
  for (const [status, named] of [['accepted', []], ['unsettled', [autoidOf(1)]]] as const) {
    // The second case of the first batch fails in round 1 and passes alone in round 2; the run of that batch as a whole fails each time.
    const w: World = await makeWorld({ cases: 3, batchSize: 2, verdict: (run, autoid, _plan, merge) => (run === 1 && autoid === autoidOf(1) || run > 1 && w.merges.get(merge)!.cases.length > 1 ? 'fail' : 'pass'),
      assemble: ({ words }) => ({ code: 0, out: JSON.stringify({ out: words[words.indexOf('--out') + 1], totals: { cases: 3, accepted: status === 'accepted' ? 3 : 2, failed: 0, unsettled: status === 'accepted' ? 0 : 1, unrun: 0 }, files: {}, hints: [], reply: '合成回复', message: '合成交付', cases: ['accepted', status, 'accepted'].map((one, n) => ({ autoid: autoidOf(n), status: one })) }) }) });
    const done = await w.run(startArgs());
    assert.equal(done.status, 'done', String(done.reason ?? ''));
    assert.deepEqual(readJson('pipeline.json').cases.map((c: { stage: string }) => c.stage), ['ready', 'excluded', 'ready']);
    assert.deepEqual((done.excluded as Array<{ autoid: string }>).map((one) => one.autoid), named, status);
  }
});

test('a plan that passes where its case runs alone and fails with the others of its workbook is written again, and the case is delivered', async () => {
  // The second plan of the case holds in the round, in which it runs alone, and in neither of the first two delivery runs.
  const w = await makeWorld({ cases: 3, verdict: (run, autoid) => (autoid === autoidOf(1) && [1, 3, 4].includes(run) ? 'fail' : 'pass') });
  const done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  const state = readJson('pipeline.json');
  assert.deepEqual([state.cases.map((c: { stage: string }) => c.stage), state.volume.n, state.cases[1].device_rounds, (done.totals as { accepted: number }).accepted], [['ready', 'ready', 'ready'], 3, 2, 3]);
});

// Matrix row 287: a case whose plan the audit sent back twice in one round left the compile, with two rounds to spare. A case that fails on the device gets its rounds.
/** The judgment service sends plans back, and nobody else is asked: `back` says whether its n-th audit of case k does. Each one names a finding of its own. */
const auditor = (back: (k: string, n: number) => boolean): NonNullable<Options['gate']> => {
  const audits = new Map<string, number>();
  return (tool, args) => {
    if (tool !== 'fidelity-apply.ts') return undefined;
    const plans = args[args.indexOf('--plans') + 1]!, k = basename(dirname(plans)), into = args[args.indexOf('--into') + 1]!, n = (audits.get(k) ?? 0) + 1;
    audits.set(k, n);
    if (back(k, n)) {
      // The plan that was judged, with the judgment in it, beside the draft that its writer goes on from.
      const plan = JSON.parse(readFileSync(join(plans, k + '.json'), 'utf8')) as { slots?: { plan: Array<{ data: Record<string, unknown> }> } }, [slot] = plan.slots?.plan ?? [];
      if (slot) slot.data.fidelity = { brief_sha256: 'b'.repeat(64), steps: [{ n: 'a1', verdict: 'changed', step_indices: [1], rationale: '合成理由 ' + n }], disclosure: '合成' };
      mkdirSync(into, { recursive: true }); writeFileSync(join(into, k + '.json'), JSON.stringify(plan));
    }
    return back(k, n) ? { code: 0, stdout: JSON.stringify({ ready: false, attention: [{ file: k + '.json', state: '未确认', message: '合成：第 ' + n + ' 次审核退回', english: 'synthetic finding ' + n + ' on case ' + k }], rows: [{ n: 'a1', verdict: 'changed', step_indices: [1], rationale: '合成理由 ' + n }] }), stderr: '' } : undefined;
  };
};
const auditDue: Options = { gate: (tool, args) => { if (tool === 'fidelity-brief.ts') { const out = args[args.indexOf('--out') + 1]!; mkdirSync(out, { recursive: true }); writeFileSync(join(out, '00.12345678.brief.json'), '{}'); } return undefined; } };
/** The auditor writes its verdict beside the brief, as its task tells it. */
const verdict = (label: string) => writeFileSync(join('cases', label.split(' ')[1]!, 'audit', '00.12345678.verdict.json'), '{}');
/** `back` says whether the n-th auditor of case k refuses the plan it is given. Two have to before the plan goes back. */
const twoAuditors = (back: (k: string, n: number) => boolean): Options => {
  const said = auditor(back);
  return { gate: (tool, args) => auditDue.gate!(tool, args) ?? said(tool, args), ends: (label) => { if (label.startsWith('审计')) verdict(label); return true; } };
};
type World = Awaited<ReturnType<typeof makeWorld>>;
/** What each case says of its checks. */
const BY_MODEL = '命令写法由程序检查，自动化用例有没有测到作者要测的内容由通用大模型审核，没有经过人工确认';
const numbersOf = (autoids: readonly string[]): string[] => autoids.map((autoid) => String(Array.from({ length: 10 }, (_, n) => autoidOf(n)).indexOf(autoid)));
/** The cases of each workbook, in the order they were merged. */
const workbooks = (w: World): string[] => [...w.merges.values()].map((merge) => numbersOf(merge.cases).join(''));
/** What each plan run that was opened after the first leaves out. */
const leftOutOf = (w: World): string[] => w.pipelineCalls.filter((call) => call.includes('/open-compile.ts ')).map((call) => numbersOf((/--exclude (\S+)/.exec(call)?.[1] ?? '').split(',').filter(Boolean)).join(''));
const writersOf = (w: World, n: number): string[] => writersBriefs(w.pipelineCalls).filter((call) => call.includes(' ' + autoidOf(n) + ' '));
const labelsOf = (w: World, name: string): number => w.started.filter((label) => label.startsWith(name)).length;
const caseOf = (n: number) => readJson('pipeline.json').cases[n] as { stage: string; excluded?: string; stopped?: string; stop_kind?: string; next_round?: true; device_rounds?: number; audit_rounds?: number; unwritten_rounds?: number; review: string[] };

test('which test hosts were not read is told where a launch opens its first run and where it renews the compile, once for each thing the Hub says, and nothing where all were', async () => {
  let unread: string | undefined = 'bed-a/client0 这次没能连上设备（原因在管理员记录里）', changed: string[] = [], refusing = true;
  const w = await makeWorld({ cases: 2, unread: () => unread, inputs: () => (changed.length ? { changed } : undefined), verdict: (run) => (run === 1 ? 'fail' : 'pass'),
    intercept: (tool) => (tool === 'open-merge.ts' && refusing ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成。' } : undefined) });
  const told = async (): Promise<string[]> => { const mark = w.logs.length; await w.run(startArgs()); return w.logs.slice(mark).flatMap((line) => line.match(/测试主机没有都读到：[^。]+/g) ?? []); };
  assert.deepEqual(await told(), ['测试主机没有都读到：' + unread]);
  // The renewal opens a run, and the rework of the round after it another one.
  changed = ['pack']; refusing = false;
  assert.deepEqual(await told(), ['测试主机没有都读到：' + unread], w.logs.join('\n'));
  assert.equal(inPipeline(w.commands, 'rework').length > 0, true);
  const all = await makeWorld({ cases: 1 });
  await all.run(startArgs());
  assert.deepEqual(all.logs.filter((line) => line.includes('没有都读到')), []);
});

// On 2026-12-24 a renewal under new manuals handed 18 records in one after the other, each in 25 seconds: two commands of five minutes that said nothing of how far they were, and no audit began before both were over.
test('what a renewal took along goes on in short commands that say how far it is, and the audits that come due begin beside them', async () => {
  let changed: string[] = [], refusing = true;
  const handedIn = () => w.pipelineCalls.filter((call) => call.startsWith('recompose/submit-records.ts ')).length, whenAudited: number[] = [];
  const w: World = await makeWorld({ cases: 4, batchSize: 1, quoted: { author: '合成步骤', root: 'a'.repeat(64), entries: [] }, pack: () => (changed.length ? 'x@2' : 'x@1'), inputs: () => (changed.length ? { changed } : undefined),
    takes: (tool) => (tool === 'open-compile.ts' ? 30_000 : tool === 'submit-records.ts' ? 25_000 : 0), gate: (tool, args) => (changed.length ? auditDue.gate!(tool, args) : undefined),
    ends: (label) => { if (label.startsWith('审计')) { whenAudited.push(handedIn()); verdict(label); } return true; },
    intercept: (tool) => (tool === 'open-merge.ts' && refusing ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成。' } : undefined) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  changed = ['knowledge']; refusing = false;
  const mark = w.commands.length, begun = w.started.length, before = handedIn(), done = await w.run(startArgs());
  assertMatchesWorkflowCommands(w.commands);
  assert.deepEqual([done.status, w.started.slice(begun).map((label) => label.split(' ')[0])], ['done', Array(4).fill('审计')], String(done.reason));
  const along = w.commands.slice(mark).flatMap((command, n) => { const [ran] = shape([command]), name = w.labels[mark + n]!; return /沿用/.test(name) ? [ran + (command.includes(' --meanwhile yes') ? ' beside: ' : ': ') + name.slice(name.indexOf('（'))] : []; });
  assert.deepEqual(along, ['pipeline.ts renew: （4 条）', 'pipeline.ts resume: （第 1 条，共 4 条）', ...[2, 3, 4].map((n) => `pipeline.ts resume beside: （第 ${n} 条，共 4 条）`)]);
  assert.deepEqual(whenAudited.map((n) => n - before), [1, 2, 3, 4], 'the plan of a record that is accepted is audited while the next record goes to the Hub');
});

const HUB_SILENT: Out = { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成。\n' + kindLine({ kind: 'hub_silent' }) };
/** A compile whose second launch finds the manuals published again, takes the records along and ends when one of them has gone to the Hub. `cut`: whether the first launch ends before its merge. What people read then, and the cases.
 * `then`: what the user does before a third launch, which finds nothing published again and ends there too; `later` is what people read of that. */
async function renewalCut({ cut, then, ...options }: Options & { cut?: boolean; then?: () => void }): Promise<{ reason: string; later: string; cases: Array<{ stage: string; after_record?: object }> }> {
  let launch = 1, handed = 0;
  const w = await makeWorld({ cases: 4, whole: (batches) => ({ workbooks: [{ batches, seconds: 1200 }], apart: {} }), quoted: { author: '合成步骤', root: 'a'.repeat(64), entries: [] }, pack: () => 'x@' + Math.min(launch, 2), inputs: () => (launch === 2 ? { changed: ['knowledge'] } : undefined),
    takes: (tool) => (tool === 'open-compile.ts' ? 30_000 : tool === 'submit-records.ts' ? 25_000 : 0), gate: (tool) => { if (launch > 1 && tool === 'submit-records.ts') handed++; return undefined; },
    intercept: (tool, argv) => (launch === 1 ? cut && tool === 'open-merge.ts' : argv.includes('resume') && handed > 0) ? HUB_SILENT : undefined, ...options });
  assert.equal((await w.run(startArgs())).status, cut ? 'stopped' : 'done');
  const stopped = async (): Promise<string> => { launch++; const { status, reason } = await w.run(startArgs()); assert.equal(status, 'stopped'); return String(reason); };
  const reason = await stopped(), { cases } = readJson('pipeline.json');
  then?.();
  return { reason, later: then ? await stopped() : reason, cases };
}

// People read that nothing had been done, and all of it was in place.
test('a launch that stops while a renewal takes along what was made counts it, also what has not been checked again yet', async () => {
  const again = '共 4 条用例：已经通过 4 条；全部用例合在一起的测试执行还没有通过。';
  for (const [passed, batchSize, said] of [[false, 1, '共 4 条用例：用例重组做完 4 条，自动化用例写好 4 条，还没有用例通过，还有 4 条没有做完。'], [true, 4, again], [true, 2, again]] as const) {
    const { reason, cases } = await renewalCut({ batchSize, cut: !passed });
    assert.ok(cases.filter((c) => c.stage !== 'ready').length > 1, cases.map((c) => c.stage).join());
    assert.ok(reason.endsWith(said), reason);
  }
});

test('that the run of all cases together has not passed yet is said also where the manuals are published once more before the records are made again', async () => {
  let launch = 1;
  const w = await makeWorld({ cases: 4, batchSize: 2, whole: (batches) => ({ workbooks: [{ batches, seconds: 1200 }], apart: {} }), quoted: { author: '合成步骤', root: 'a'.repeat(64), entries: [] }, pack: () => 'x@' + launch, inputs: () => (launch > 1 ? { changed: ['knowledge'] } : undefined),
    gate: (tool) => (launch > 1 && tool === 'check-record.ts' ? { code: SYSEXITS.EX_DATAERR, stdout: '{"ok":false}', stderr: '合成：记录不对' } : undefined), intercept: (_tool, argv) => (launch > 1 && argv.includes('resume') ? HUB_SILENT : undefined) });
  assert.equal((await w.run(startArgs())).status, 'done');
  for (launch of [2, 3]) {
    const reason = String((await w.run(startArgs())).reason);
    assert.deepEqual(readJson('pipeline.json').cases.map((c: { stage: string; after_record?: object }) => [c.stage, c.after_record]), Array(4).fill(['queued', { plan: 'ready', passed: true }]));
    assert.ok(reason.endsWith('共 4 条用例：已经通过 4 条；全部用例合在一起的测试执行还没有通过。'), reason);
  }
});

test('a case that is out for good is counted as out while a renewal takes its record along', async () => {
  // The user rules when the devices have refused it, and nobody works on it again.
  const { reason, later, cases } = await renewalCut({ batchSize: 1, verdict: (_run, autoid) => (autoid === autoidOf(3) ? 'fail' : 'pass'), ran: () => decide({ 3: '用户决定（设备缺陷）：合成说明。' }), then: () => decide({}) });
  assert.deepEqual([cases[3]!.stage, cases[3]!.after_record], ['recomposing', { taken: true, waits: CLOSING.ruled_defect }]);
  assert.ok(reason.endsWith('共 4 条用例：已经通过 3 条，不再编译 1 条；全部用例合在一起的测试执行还没有通过。'), reason);
  // Once the ruling is gone the case comes back, as soon as the Hub has its record.
  assert.ok(later.endsWith('共 4 条用例：用例重组做完 4 条，自动化用例写好 3 条，已经通过 3 条，还有 1 条没有做完。'), later);
});

test('a plan that no auditor has read is not counted as written, before a renewal and after it', async () => {
  let launch = 1;
  const w = await makeWorld({ cases: 3, quoted: { author: '合成步骤', root: 'a'.repeat(64), entries: [] }, pack: () => 'x@' + launch, inputs: () => (launch > 1 ? { changed: ['pack'] } : undefined), ends: (label) => !label.startsWith('审计'),
    gate: (tool, args) => { if (tool === 'fidelity-brief.ts') { const out = args[args.indexOf('--out') + 1]!; mkdirSync(out, { recursive: true }); writeFileSync(join(out, '00.12345678.brief.json'), '{}'); } return undefined; } });
  const said = [await w.run(startArgs())];
  launch = 2; said.push(await w.run(startArgs()));
  assert.equal(readJson('pipeline.json').cases.some((c: { taken_along?: true }) => c.taken_along), true, 'the second launch has taken them along');
  assert.deepEqual(said.map(({ status, reason }) => [status, /共 3 条用例：.*$/.exec(String(reason))?.[0]]), Array(2).fill(['stopped', '共 3 条用例：用例重组做完 3 条，自动化用例写好 0 条，还没有用例通过，还有 3 条没有做完。']));
});

test('a plan that is to take the place of one that failed is not counted as written while nobody has audited it, and a finished plan that is audited again after a renewal is', async () => {
  for (const [fails, written] of [[true, 0], [false, 3]] as const) {
    let launch = 1, silent = false;
    const w = await makeWorld({ cases: 3, quoted: { author: '合成步骤', root: 'a'.repeat(64), entries: [] }, pack: () => 'x@' + launch, inputs: () => (launch > 1 ? { changed: ['pack'] } : undefined), stripped: () => true, verdict: () => 'fail', ran: () => { silent = true; },
      intercept: (tool) => (!fails && tool === 'open-merge.ts' ? HUB_SILENT : undefined), ends: (label) => !(silent && label.startsWith('审计')), gate: (tool, args) => (silent ? auditDue.gate!(tool, args) : undefined) });
    const said = [String((await w.run(startArgs())).reason)];
    launch = 2; silent = true; said.push(String((await w.run(startArgs())).reason));
    assert.deepEqual(readJson('pipeline.json').cases.map((c: { k: string; stage: string; taken_along?: true; plan: { index: string } }) => [c.stage, c.taken_along, existsSync(join('cases', c.k, 'ready', c.plan.index + '.json'))]), Array(3).fill(['auditing', true, true]));
    for (const reason of said) assert.ok(reason.endsWith(`共 3 条用例：用例重组做完 3 条，自动化用例写好 ${written} 条，还没有用例通过，还有 3 条没有做完。`), reason);
  }
});

test('a case whose plan the audit sends back twice is not in the workbook of the round; the next round has it written again with what the audit said, also where all the others passed', async () => {
  const w = await makeWorld({ cases: 3, ...twoAuditors((k, n) => k === '01' && n <= 4) }), done = await w.run(startArgs());
  assert.deepEqual([done.status, done.excluded], ['done', []], String(done.reason));
  assert.deepEqual([workbooks(w), leftOutOf(w)], [['02', '1', '012'], ['1', '02', '']], 'the round without the case, its own round, and the delivery run with every case');
  assert.deepEqual([w.started.filter((label) => label.startsWith('失败分析')), writersOf(w, 1).length], [[], 3], 'nothing failed on the device, and there was a round for the case all the same');
  assert.deepEqual([[0, 1, 2].map((n) => labelsOf(w, '审计 0' + n)), w.totals.审计], [[1, 5, 1], 7], 'two auditors for each plan that went back, and one for each that was released');
  const note = writersOf(w, 1)[2]!;
  assert.match(note, /--note An independent audit sent the plan of this case back: change what it names and keep the rest\.\n- synthetic finding 4 on case 01\n- Another auditor, who judged the same plan apart: synthetic finding 3 on case 01(?= --|$)/);
  assert.doesNotMatch(note, /--round /, 'no run on the device is behind it');
  const { stage, stopped, stop_kind, excluded, next_round, device_rounds, audit_rounds, review } = caseOf(1);
  assert.deepEqual([stage, stopped, stop_kind, excluded, next_round, device_rounds, audit_rounds], ['ready', undefined, undefined, undefined, undefined, undefined, 1], 'nothing says any more that it stopped');
  assert.deepEqual(review, [BY_MODEL, ...['审核认为第 1 版自动化用例发现不了设备的错误，又请了第二位审核', '第 1 版自动化用例没有通过审核，带着原因又写了一次', '审核认为第 2 版自动化用例发现不了设备的错误，又请了第二位审核', '上一轮的自动化用例没有通过审核，这一轮带着原因重新编写'].map((line) => `${line}（测试步骤 1（设备做错了，自动化用例也会通过））`)]);
  assertMatchesWorkflowCommands(w.commands);
});

test('what failed on the device, what came to no conclusion and what the audit sent back are in one next round', async () => {
  const w = await makeWorld({ cases: 4, verdict: (run, autoid) => (run > 1 ? 'pass' : autoid === autoidOf(2) ? 'fail' : autoid === autoidOf(3) ? 'none' : 'pass'), gate: auditor((k, n) => k === '01' && n <= 2) });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(w), [0, 1, 2, 3].map((n) => writersOf(w, n).length)], [['023', '123', '0123'], [1, 3, 2, 1]]);
});

const adviceOn = (n: number) => (readJson('pipeline.json').cases[n] as { audit_advice?: string }).audit_advice, AT_STEP = '测试步骤 1（设备做错了，自动化用例也会通过）', ADVICE = AT_STEP + '：合成理由 ';
// The owner on 2026-12-25: an audit advises and refuses nothing. Until then such a case left the compile, and none of its plans had ever run.
test('a case whose plan the audit sends back in every round goes to the devices with what the last audit found once its rounds are used up, is delivered with that where it passes, and no refused plan goes there before', async () => {
  const w = await makeWorld({ cases: 3, ...twoAuditors((k) => k === '01') }), done = await w.run(startArgs());
  assert.deepEqual([done.status, done.excluded], ['done', []], String(done.reason));
  // The first two rounds send its plan back to a writer twice each and hand nothing of it in. The last one hands it in, and the workbook of all has it beside the others.
  assert.deepEqual([workbooks(w), writersOf(w, 1).length, [0, 1, 2].map((n) => labelsOf(w, '审计 0' + n)), caseOf(1).stage, caseOf(1).audit_rounds, adviceOn(1)], [['02', '1', '012'], 2 * MAX_ROUNDS, [1, 4 * MAX_ROUNDS, 1], 'ready', MAX_ROUNDS - 1, ADVICE + 4 * MAX_ROUNDS]);
  assert.equal(caseOf(1).review.at(-1), `第 6 版自动化用例还有审核提的意见没有改掉，照样测试执行（${AT_STEP}）`);
  const { fidelity } = JSON.parse(readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8')).slots.plan[0].data;
  assert.deepEqual(fidelity.steps.map((row: { verdict: string }) => row.verdict), ['changed'], 'the judgment goes with the plan');
  assertMatchesWorkflowCommands(w.commands);
  // A plan that a writer of the last round, the first or the second of it, leaves as it was is the one that was judged.
  for (const [idle, audits] of [[2 * MAX_ROUNDS - 1, 4 * MAX_ROUNDS - 4], [2 * MAX_ROUNDS, 4 * MAX_ROUNDS - 2]] as const) {
    const same = await makeWorld({ cases: 2, ...twoAuditors((k) => k === '01'), writes: (label, start) => !(label.startsWith('编写 01') && start === idle), writerResult: () => ({ outcome: 'written', reason: '' }) });
    assert.equal((await same.run(startArgs())).status, 'done');
    assert.deepEqual([workbooks(same), writersOf(same, 1).length, labelsOf(same, '审计 01'), caseOf(1).stage, adviceOn(1)], [['0', '1', '01'], idle, audits, 'ready', ADVICE + audits]);
  }
});

// Only an audit had sent that plan back: every check takes it, and an audit advises.
test('where the writers of the last round leave nothing new, or a plan that the checks refuse, the plan that was audited last goes to the devices with what the audit found; one that has been there since does not go again', async () => {
  const last = 2 * MAX_ROUNDS - 2, late = (label: string, start: number): boolean => label.startsWith('编写 01') && start > last;
  const nothing: Options = { writes: (label, start) => !late(label, start), writerResult: (label, start) => (late(label, start) ? { outcome: 'blocked', reason: '合成' } : { outcome: 'written', reason: '' }) };
  for (const [said, more] of [['编写没有交出新的自动化用例', () => nothing], ['写好的自动化用例没有通过检查', (gate: Options['gate']) => ({ gate: (tool, args) => (tool === 'check-plan.ts' && NTH(readFileSync(args[args.indexOf('--file') + 1]!, 'utf8')) > last ? { code: 65, stdout: '{"ok":false}', stderr: '' } : gate!(tool, args)) })]] as Array<[string, (gate: Options['gate']) => Options]>) {
    const audit = twoAuditors((k) => k === '01'), w = await makeWorld({ cases: 2, ...audit, ...more(audit.gate) }), done = await w.run(startArgs());
    assert.deepEqual([done.status, done.excluded, workbooks(w), writersOf(w, 1).length, labelsOf(w, '审计 01'), caseOf(1).stage, adviceOn(1)], ['done', [], ['0', '1', '01'], 2 * MAX_ROUNDS, 2 * last, 'ready', ADVICE + 2 * last], said + ': ' + String(done.reason ?? ''));
    assert.deepEqual([NTH(readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8')), caseOf(1).review.at(-1)], [last, `${said}，改用第 ${last} 版自动化用例测试执行，审核提的意见没有改掉（${AT_STEP}）`]);
    assertMatchesWorkflowCommands(w.commands);
  }
  // The plan of the second round was let go and failed on the device.
  const idle = (label: string, start: number): boolean => label.startsWith('编写 01') && start > 3;
  const ran = await makeWorld({ cases: 2, ...twoAuditors((k, n) => k === '01' && n <= 4), writes: (label, start) => !idle(label, start), writerResult: (label, start) => (idle(label, start) ? { outcome: 'blocked', reason: '合成' } : { outcome: 'written', reason: '' }), verdict: (_run, autoid) => (autoid === autoidOf(1) ? 'fail' : 'pass'), assemble: () => assembled(2, 1) });
  assert.equal((await ran.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(ran).slice(0, 2), workbooks(ran).slice(2).some((cases) => cases.includes('1')), caseOf(1).stop_kind, adviceOn(1)], [['0', '1'], false, 'plan_missing', undefined]);
});

test('a case that has passed is not lost where the question of a newer pack finds something in its plan and no writer changes it: the plan runs with that and is delivered', async () => {
  let updated = false;
  const another = () => updated && !readJson('pipeline.json').renewed, idle = (label: string, start: number): boolean => label.startsWith('编写 01') && start > 1;
  const w = await makeWorld({ cases: 2, ...twoAuditors((k) => updated && k === '01'), inputs: () => (another() ? { changed: ['pack'] } : undefined), stripped: (autoid) => another() && autoid === autoidOf(1), writes: (label, start) => !idle(label, start), writerResult: (label, start) => (idle(label, start) ? { outcome: 'blocked', reason: '合成' } : { outcome: 'written', reason: '' }) });
  assert.equal((await w.run(startArgs())).status, 'done');
  const before = readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8'), ran = w.merges.size; updated = true;
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, done.excluded, caseOf(1).stage, adviceOn(1), writersOf(w, 1).length, workbooks(w).slice(ran).at(-1)], ['done', [], 'ready', ADVICE + 3, 1 + 2 * MAX_ROUNDS, '01'], String(done.reason ?? ''));
  assert.deepEqual([NTH(readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8')), caseOf(1).review.at(-1), wentBack()], [NTH(before), `编写没有交出新的自动化用例，改用以前通过的第 1 版自动化用例，审核提的意见没有改掉（${AT_STEP}）`, '编写没有交出新的自动化用例']);
});

const wentBack = () => (readJson('pipeline.json').cases[1] as { went_back?: string }).went_back;
/** Case 1 passes with its first plan, and under the question of a newer pack both auditors find something in as many of its plans as `audited` says. Its later plans fail on the device where they come there. */
async function advisedAfterPass(options: Options, audited = 99): Promise<{ w: World; done: Record<string, unknown>; since: string[] }> {
  let updated = false;
  const another = () => updated && !readJson('pipeline.json').renewed, audit = twoAuditors((k, n) => updated && k === '01' && n <= 1 + 2 * audited), { gate, writes, writerResult, ...more } = options;
  const w = await makeWorld({ cases: 3, batchSize: 1, whole: (batches) => ({ workbooks: [{ batches, seconds: 1200 }], apart: {} }), ...audit, inputs: () => (another() ? { changed: ['pack'] } : undefined), stripped: (autoid) => another() && autoid === autoidOf(1), ...(gate ? { gate: (tool, args) => gate(tool, args) ?? audit.gate!(tool, args) } : {}),
    verdict: (_run, autoid, plan) => (autoid === autoidOf(1) && NTH(plan) > 1 ? 'fail' : 'pass'), attributor: () => ({ judged: '合成', cause: '合成', root_cause: '等待的时间写短了。', remedy: '合成', evidence: '', attribution: 'producer_error' }),
    ...(writes ? { writes: (label, start) => !updated || writes(label, start) } : {}), ...(writerResult ? { writerResult: (...given) => (updated ? writerResult(...given) : { outcome: 'written', reason: '' }) } : {}), ...more });
  assert.equal((await w.run(startArgs())).status, 'done');
  const ran = w.merges.size; updated = true;
  const done = await w.run(startArgs());
  return { w, done, since: workbooks(w).slice(ran) };
}
// From the review of the end of the audit (2026-12-25). The advice of an audit took cases away that had passed: the later plans took the place of the one that had, and when none of them passed the case was out.
test('a case that had passed has that plan again where the plans written for the advice of an audit come to nothing, whichever way, and runs with the others for delivery with the advice and the reason', async () => {
  const skipped = (label: string): boolean => { if (!label.startsWith('编写 01')) return true; writeFileSync(join('cases', '01', 'plan', '01.json'), JSON.stringify({ item: 'doc:01', handling: 'skipped', reason: '测试环境里没有第二台设备' })); return false; };
  const byId = (label: string): boolean => { if (skipped(label)) return true; mkdirSync(join('cases', '01', 'source'), { recursive: true }); writeFileSync(join('cases', '01', 'source', '01.json'), JSON.stringify({ blocks: [{ id: 'b_dig_udp', kind: 'STEP' }] })); writeFileSync(join('cases', '01', 'plan', '01.json'), JSON.stringify({ item: 'doc:01', handling: 'skipped', reason: 'b_dig_udp 等不到应答' })); return false; };
  const ways: Array<[string, Options, number, string, number]> = [
    ['the last plan goes with advice and fails', {}, 99, '等待的时间写短了。', 2 * MAX_ROUNDS],
    ['the audit lets the later plans go, and they fail', {}, 1, '等待的时间写短了。', 1 + MAX_ROUNDS],
    ['its writer declares it skipped', { writes: skipped, writerResult: () => ({ outcome: 'written', reason: '' }) }, 99, '测试环境里没有第二台设备', 2],
    ['its writer names a block of the plan in the reason', { writes: byId, writerResult: () => ({ outcome: 'written', reason: '' }) }, 99, '', 2],
    ['its writer names a check that the executor lacks', { bound: () => executorThat(false), writes: (label) => !label.startsWith('编写 01'), writerResult: (label) => (label.startsWith('编写 01') ? CANNOT_COMPARE : { outcome: 'written', reason: '' }) }, 99, NOT_YET, 2],
    ['the Hub refuses each later plan', { refuse: refusesCaseOne('plan', (nth) => nth > 1) }, 1, 'Hub 没有收下写好的自动化用例', 1 + MAX_ROUNDS],
  ];
  for (const [way, options, audited, why, writers] of ways) {
    const { w, done, since } = await advisedAfterPass(options, audited);
    assertMatchesWorkflowCommands(w.commands);
    assert.deepEqual([done.status, done.excluded, caseOf(1).stage, NTH(readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8')), wentBack(), adviceOn(1)?.startsWith(ADVICE), writersOf(w, 1).length, since.at(-1)], ['done', [], 'ready', 1, why, true, writers, '012'], way + ': ' + String(done.reason ?? '') + ' ' + since.join(' '));
    // The next launch has nothing left to do for it: no audit, no writer.
    const audits = labelsOf(w, '审计 01');
    assert.deepEqual([(await w.run(startArgs())).status, labelsOf(w, '审计 01'), writersOf(w, 1).length], ['done', audits, writers], way);
  }
});

test('a record that is no JSON is refused by itself where its check could not be made, and the others are compiled', async () => {
  // As in a real run folder: the author said nothing of the session, and the program looks into the record for it.
  const itemsIn = (): void => { const state = readJson('pipeline.json'), file = join(state.plan_dir, 'run.json'); writeFileSync(file, JSON.stringify({ ...readJson(file), run: state.plan_run, items: state.cases.map((one: { plan: { item: string } }) => ({ id: one.plan.item, fields: {} })) })); };
  const w = await makeWorld({ cases: 3, writes: (label) => { if (!label.startsWith('重组 01')) return true; mkdirSync('records', { recursive: true }); writeFileSync(join('records', '01.json'), '{"item":"r1","method":{"kind":"decl'); return false; },
    gate: (tool, args) => { if (tool !== 'check-record.ts') return undefined; itemsIn(); return args[args.indexOf('--file') + 1]!.endsWith('01.json') ? { code: 1, stdout: '', stderr: 'spawn node EAGAIN' } : undefined; } });
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, stages(), readJson('pipeline.json').cases[1].stop_kind], ['done', ['ready', 'excluded', 'ready'], 'record_refused'], String(done.reason ?? ''));
});

// 3.52.0 took such a failure for a refusal of the later plan, and the case had the plan again that had passed. Then the case waited, and no delivery had it for as long as the check failed.
test('a case that had passed is delivered with that plan where the later one waits for its check, its audit or the Hub once more after it was taken up, or its writer brings no answer twice, and with the later one where the second try brings an answer', async () => {
  const later = (args: string[]): boolean => /cases[\\/]01/.test(args[args.indexOf('--file') + 1] ?? '') && NTH(readFileSync(args[args.indexOf('--file') + 1]!, 'utf8')) > 1, audited = (label: string): boolean => label.startsWith('审计 01') && NTH(readFileSync(join('cases', '01', 'plan', '01.json'), 'utf8')) > 1;
  const failing = (times: number): Options => { let asked = 0; return { gate: (tool, args) => (tool === 'check-plan.ts' && later(args) && ++asked <= times ? { code: 1, stdout: '', stderr: 'spawn node EAGAIN' } : undefined), verdict: () => 'pass' }; };
  const ways: Array<[string, Options, number, string | undefined, number?]> = [
    ['its writer brings no answer', { writes: (label, start) => !(label.startsWith('编写 01') && start > 1), writerResult: (label, start) => (label.startsWith('编写 01') && start > 1 ? null : { outcome: 'written', reason: '' }), verdict: () => 'pass' }, 1, STOPS.write_unanswered, 3],
    ['its check fails itself each time', failing(Infinity), 1, STOPS.check_unmade],
    ['its check fails itself once', failing(2), 2, undefined],
    ['no auditor answers for it', { ends: (label) => { if (audited(label)) return false; if (label.startsWith('审计')) verdict(label); return true; } }, 1, STOPS.audit_unanswered],
    ['the Hub comes to no judgement of it', { unjudged: ({ cases }) => (cases.includes(autoidOf(1)) && NTH(readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8')) > 1 ? cases : undefined), verdict: () => 'pass' }, 1, stopWords('hub_unjudged', UNJUDGED)],
  ];
  for (const [way, options, plan, why, writers = 2] of ways) {
    const { w, done, since } = await advisedAfterPass(options, 1);
    assert.deepEqual([done.status, done.excluded, caseOf(1).stage, NTH(readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8')), wentBack(), writersOf(w, 1).length, since.at(-1)], ['done', [], 'ready', plan, why, writers, '012'], way + ': ' + String(done.reason ?? '') + ' ' + since.join(' '));
  }
});

test('no case goes back to the plan that had passed once an analysis has laid the failure of a later one on the device, and none that was closed for its own reason', async () => {
  let failed = 0;
  const { done, since } = await advisedAfterPass({ assemble: () => assembled(3, 2), attributor: () => ({ judged: '合成', cause: '合成', root_cause: '设备没有报告新状态。', remedy: '合成', evidence: '', attribution: ++failed === 1 ? 'target_side' : 'producer_error' }) }, 1);
  assert.deepEqual([done.status, caseOf(1).stage, caseOf(1).excluded?.startsWith('模型未找到解决方案'), wentBack(), since.at(-1)], ['done', 'excluded', true, undefined, '02'], String(done.reason ?? ''));
});

test('where a newer pack comes while writers are at what an audit had found, the plan that had passed is the plan of the case again and is audited under the question of now before any writer', async () => {
  let version = 1;
  const packOf = (): string => { const dir = readJson('pipeline.json').plan_dir; return readJson(join(dir, 'run.json')).pack; }, changed = (): boolean => packOf() !== 'x@' + version;
  const w = await makeWorld({ cases: 2, ...twoAuditors((k, n) => k === '01' && (n === 2 || n === 3)), pack: () => 'x@' + version, inputs: () => (changed() ? { changed: ['pack'] } : undefined), stripped: (autoid) => autoid === autoidOf(1) && changed(), writerResult: (label, start) => (label.startsWith('编写 01') && start > 1 ? null : { outcome: 'written', reason: '' }), writes: (label, start) => !(label.startsWith('编写 01') && start > 1) });
  assert.equal((await w.run(startArgs())).status, 'done');
  version = 2; await w.run(startArgs());
  assert.deepEqual([caseOf(1).stage === 'ready', labelsOf(w, '审计 01'), (readJson('pipeline.json').cases[1] as { had_passed?: { name: string } }).had_passed?.name], [false, 3, '第 1 版自动化用例'], 'the call of its writer brings no answer');
  const writers = writersOf(w, 1).length;
  version = 3;
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, done.excluded, caseOf(1).stage, NTH(readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8')), labelsOf(w, '审计 01'), writersOf(w, 1).length, adviceOn(1), wentBack()], ['done', [], 'ready', 1, 4, writers, undefined, undefined], String(done.reason ?? ''));
});

test('a case that has gone back and fails once in the run of all cases is written again there like any other that had passed', async () => {
  // Its first plan runs in its batch and with all of them before the newer pack, and with all of them after it.
  let first = 0;
  const { w, done, since } = await advisedAfterPass({ verdict: (_run, autoid, plan) => (autoid !== autoidOf(1) ? 'pass' : NTH(plan) === 1 ? (++first === 3 ? 'fail' : 'pass') : NTH(plan) < 2 + MAX_ROUNDS ? 'fail' : 'pass') }, 1);
  assert.deepEqual([done.status, done.excluded, caseOf(1).stage, NTH(readFileSync(join('cases', '01', 'ready', '01.json'), 'utf8')), writersOf(w, 1).length, adviceOn(1), since.slice(-2)], ['done', [], 'ready', 2 + MAX_ROUNDS, 2 + MAX_ROUNDS, undefined, ['012', '012']], String(done.reason ?? '') + ' ' + since.join(' '));
});

// The review of the way back (2026-12-25): the plan that had passed was kept behind a later one that passed, and the flow asked for a new run forty times and more.
const SKIPS = (from: number): Pick<Options, 'writes' | 'writerResult'> => ({ writes: (label, start) => { if (!label.startsWith('编写 01') || start < from) return true; writeFileSync(join('cases', '01', 'plan', '01.json'), JSON.stringify({ item: 'doc:01', handling: 'skipped', reason: '测试环境里没有第二台设备' })); return false; }, writerResult: () => ({ outcome: 'written', reason: '' }) });
const allTogether = (): boolean => { const { whole, renewed } = readJson('pipeline.json'); return Boolean(renewed) && whole !== undefined && whole.result === undefined; };
test('no case goes back to an older plan in the run of all cases once a later one has passed, and the compile comes to its end', { timeout: 120_000 }, async () => {
  let reopens = 0;
  const { done, since } = await advisedAfterPass({ ...SKIPS(4), intercept: (tool, words) => (tool === 'pipeline.ts' && words[0] === 'reopen' && ++reopens > 12 ? { code: 1, output: 'endless' } : undefined), verdict: (_run, autoid, plan) => (autoid === autoidOf(1) && (NTH(plan) === 2 || NTH(plan) === 3 && allTogether()) ? 'fail' : 'pass') }, 1);
  assert.deepEqual([done.status, caseOf(1).stage, caseOf(1).excluded, wentBack(), since.at(-1), reopens <= 12], ['done', 'excluded', '测试环境里没有第二台设备', undefined, '02', true], String(done.reason ?? '') + ' ' + since.join(' '));
});
test('where the run of all cases is given up, a case that had gone back runs once more in its own workbook, and the report still says why it has the older plan', { timeout: 120_000 }, async () => {
  // Under the pack before each had passed in a workbook of its own alone.
  const { done, since } = await advisedAfterPass({ whole: (batches) => ({ workbooks: readJson('pipeline.json').renewed ? [{ batches, seconds: 1200 }] : batches.map((one) => ({ batches: [one], seconds: 1200 })), apart: {} }), verdict: (_run, autoid, plan) => (autoid === autoidOf(1) && NTH(plan) > 1 || autoid === autoidOf(0) && allTogether() ? 'fail' : 'pass') }, 1);
  assert.deepEqual([done.status, caseOf(1).stage, wentBack(), since.slice(since.lastIndexOf('012') + 1).includes('1')], ['done', 'ready', '等待的时间写短了。', true], String(done.reason ?? '') + ' ' + since.join(' '));
});
test('no case goes back to a plan that was written before the user decided on it, nor where the user has ruled the failure of a later one a defect of the device', { timeout: 120_000 }, async () => {
  const tells = (words: string, when: number, writes: Options['writes']): Options['writes'] => (label, start) => { if (label.startsWith('编写 01') && start === when) decide({ 1: words }); return writes?.(label, start) ?? true; };
  const decided = await advisedAfterPass({ writes: tells(DECISION, 2, undefined) }, 1);
  assert.deepEqual([decided.done.status, caseOf(1).stage, caseOf(1).excluded?.startsWith('模型未找到解决方案'), wentBack(), decided.since.at(-1)], ['done', 'excluded', true, undefined, '02'], String(decided.done.reason ?? ''));
  const ruled = await advisedAfterPass({ bound: () => executorThat(false), writes: tells('用户决定（设备缺陷）：设备没有按手册写的那样回应。', 4, (label, start) => !(label.startsWith('编写 01') && start >= 4)), writerResult: (label, start) => (label.startsWith('编写 01') && start >= 4 ? CANNOT_COMPARE : { outcome: 'written', reason: '' }) }, 1);
  assert.deepEqual([ruled.done.status, caseOf(1).stage, caseOf(1).excluded, wentBack(), ruled.since.at(-1)], ['done', 'excluded', CLOSING.ruled_defect, undefined, '02'], String(ruled.done.reason ?? ''));
});

test('where such a plan fails on the device the case has no round left, and the state keeps what the audit had found; a newer pack with the same question takes a plan that passed along with its judgment, without an auditor or a writer', async () => {
  const fails = await makeWorld({ cases: 2, ...twoAuditors((k) => k === '01'), verdict: (_run, autoid) => (autoid === autoidOf(1) ? 'fail' : 'pass'), assemble: () => assembled(2, 1) });
  assert.equal((await fails.run(startArgs())).status, 'done');
  assert.deepEqual([caseOf(1).excluded, workbooks(fails).slice(0, 2), adviceOn(1)], ['模型未找到解决方案：测试执行 1 轮仍未通过，另有 2 轮写好的自动化用例没有通过独立审核，没有测试执行（最后一轮判定：未通过）', ['0', '1'], ADVICE + 4 * MAX_ROUNDS]);
  let updated = false;
  const w = await makeWorld({ cases: 2, ...twoAuditors((k) => k === '01'), inputs: () => (updated && !readJson('pipeline.json').renewed ? { changed: ['pack'] } : undefined) });
  assert.equal((await w.run(startArgs())).status, 'done');
  const before = [labelsOf(w, '审计 01'), writersOf(w, 1).length]; updated = true;
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([[labelsOf(w, '审计 01'), writersOf(w, 1).length], caseOf(1).stage, adviceOn(1)], [before, 'ready', ADVICE + 4 * MAX_ROUNDS]);
  const carried = w.pipelineCalls.filter((call) => call.includes('/carry-plans.ts ')).at(-1)!;
  assert.match(carried, new RegExp(` --advised ${autoidOf(1)}(?: |$)`), 'the judgment is reused because the case has it so, and for no other case');
});

test('under another question of the audit a plan that went to the devices with advice is judged anew: what that finds goes to a writer with new rounds, and once nothing is found nothing is said of the case any more', async () => {
  for (const [more, audits, writers] of [[0, 1, 0], [2, 3, 1]] as const) {
    let updated = false;
    const w = await makeWorld({ cases: 2, ...twoAuditors((k, n) => k === '01' && n <= 4 * MAX_ROUNDS + more), inputs: () => (another() ? { changed: ['pack'] } : undefined), stripped: (autoid) => another() && autoid === autoidOf(1) }), another = () => updated && !readJson('pipeline.json').renewed;
    assert.equal((await w.run(startArgs())).status, 'done');
    const before = [labelsOf(w, '审计 01'), writersOf(w, 1).length]; updated = true;
    const done = await w.run(startArgs());
    assert.deepEqual([done.status, labelsOf(w, '审计 01') - before[0]!, writersOf(w, 1).length - before[1]!, caseOf(1).stage, adviceOn(1)], ['done', audits, writers, 'ready', undefined], String(done.reason ?? ''));
  }
});

test('a plan that goes to the devices with advice is in one workbook with the plans of the others, which are merged and run as they would be without it', async () => {
  // The two others fail twice while the audit sends the plan of case 1 back twice: all three are in the third round.
  const w = await makeWorld({ cases: 3, batchSize: 3, ...twoAuditors((k) => k === '01'), verdict: (run, autoid) => (autoid !== autoidOf(1) && run < 3 ? 'fail' : 'pass') }), done = await w.run(startArgs());
  assert.deepEqual([done.status, done.excluded, workbooks(w), [0, 1, 2].map((n) => [caseOf(n).stage, caseOf(n).device_rounds, caseOf(n).audit_rounds, adviceOn(n)])], ['done', [], ['02', '02', '012'], [['ready', 2, undefined, undefined], ['ready', undefined, 2, ADVICE + 4 * MAX_ROUNDS], ['ready', 2, undefined, undefined]]], String(done.reason ?? ''));
});

test('a case with no other beside it goes into its next round without a run on the device: alone in the compile, in one opened for it, and where the Hub refused the plans of the others', async () => {
  for (const args of [{}, { autoid: autoidOf(0) }]) {
    const w = await makeWorld({ cases: 1, gate: auditor((_k, n) => n <= 2) }), done = await w.run(startArgs(args));
    assert.deepEqual([done.status, workbooks(w), leftOutOf(w), writersOf(w, 0).length], ['done', ['0'], [''], 3], String(done.reason));
  }
  const w = await makeWorld({ cases: 2, refuse: (attempt) => (attempt === 1 ? { kind: 'plan', cases: [{ item: 'doc:00', requirement: 'plan', words: '合成：引文不实' }] } : undefined), gate: auditor((k, n) => k === '01' && n <= 2) });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(w), leftOutOf(w), [0, 1].map((n) => [caseOf(n).stage, caseOf(n).audit_rounds, caseOf(n).unwritten_rounds])], [['01'], ['1', ''], [['ready', undefined, 1], ['ready', 1, undefined]]], 'both waited for a round that never went to the device');
});

/** The Hub judges the plan of case 1 wrong, at the check of the plans or at that of their workbook, as long as `wrong` says so of the plan: the how manieth its writers left, and 0 for one that a new run took over. */
const REFUSED_WORDS = '合成：命令不在命令树里', REFUSED_ENGLISH = 'commands_known: /steps/3: No command of the tree begins with "widget init".', NTH = (plan: string): number => plan.includes('carried') ? 0 : Number(/written again (\d+)/.exec(plan)?.[1] ?? 1);
const refusesCaseOne = (stage: 'plan' | 'merge', wrong: (nth: number) => boolean): NonNullable<Options['refuse']> => (_n, handIn) => (handIn.stage === stage && handIn.cases.includes(autoidOf(1)) && wrong(NTH(handIn.plans[autoidOf(1)]!)) ? { kind: stage, cases: [{ item: 'doc:01', requirement: 'commands_known', words: REFUSED_WORDS, english: REFUSED_ENGLISH }] } : undefined);

// Such a case left the compile at once, whatever rounds it had: a refusal of the check of this computer goes back to a writer, and one of the Hub did not (matrix row 514).
test('a plan that the Hub judges wrong at the merge goes back to a writer with the English of what the check found, the others run without it, and a round is used', async () => {
  for (const stage of ['plan', 'merge'] as const) {
    const w = await makeWorld({ cases: 3, refuse: refusesCaseOne(stage, (nth) => nth === 1) }), done = await w.run(startArgs());
    assert.deepEqual([done.status, done.excluded], ['done', []], String(done.reason));
    // The merge run of the workbook that was refused is the first; nothing of it went to the devices.
    assert.deepEqual([workbooks(w), w.deviceRuns.n, leftOutOf(w)], [[...(stage === 'merge' ? ['012'] : []), '02', '1', '012'], 3, ['1', '02', '']], stage);
    assert.match(writersOf(w, 1)[1]!, new RegExp(`--note The checks sent back the plan that is in the plan file: change what they name and keep the rest\\. At the merge the Hub judged the plan wrong: ${REFUSED_ENGLISH.replaceAll('.', '\\.')}(?= --|$)`));
    assert.deepEqual([[0, 1, 2].map((n) => writersOf(w, n).length), caseOf(1).unwritten_rounds, caseOf(1).device_rounds, caseOf(1).stop_kind], [[1, 2, 1], 1, undefined, undefined]);
    assert.deepEqual(caseOf(1).review, [BY_MODEL, '上一轮写好的自动化用例没有通过 Hub 检查，这一轮重新编写']);
    assertMatchesWorkflowCommands(w.commands);
  }
});

test('a case whose plans the Hub refuses in every round is left out when its rounds are used up, with the words of the Hub; a plan that its writer left as the Hub had refused it is not handed in again', async () => {
  const w = await makeWorld({ cases: 2, refuse: refusesCaseOne('merge', () => true), assemble: () => assembled(2, 1) }), done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason));
  assert.deepEqual([writersOf(w, 1).length, caseOf(1).unwritten_rounds, w.deviceRuns.n], [MAX_ROUNDS, MAX_ROUNDS, 1]);
  assert.deepEqual(done.excluded, [{ autoid: autoidOf(1), title: '合成用例 01', reason: 'Hub 没有收下写好的自动化用例', cause: '没有写出能通过检查的自动化用例。', kind: 'hub_refused', said: REFUSED_WORDS }]);

  // The second writer hands the refused plan in once more. The third is told so, beside what the Hub said, and both are writers of one round.
  let handIns = 0;
  const same = await makeWorld({ cases: 2, writes: (label, start) => !(label.startsWith('编写 01') && start === 2), writerResult: () => ({ outcome: 'written', reason: '' }), refuse: (n, handIn) => { if (handIn.stage === 'plan' && handIn.cases.includes(autoidOf(1))) handIns++; return refusesCaseOne('plan', (nth) => nth === 1)(n, handIn); } });
  assert.equal((await same.run(startArgs())).status, 'done');
  assert.deepEqual([handIns, writersOf(same, 1).length, caseOf(1).unwritten_rounds, workbooks(same)], [3, 3, 1, ['0', '1', '01']], 'refused once, then in its round and in the run for delivery');
  assert.match(writersOf(same, 1)[2]!, new RegExp(`--note The writer before you handed in the plan that the Hub had judged wrong as it was\\. It is not given to the Hub again unchanged\\. The checks sent back [^]*${REFUSED_ENGLISH.replaceAll('.', '\\.')}`));
});

// The pack makes the workbook, and no writer can change what the Hub finds against it.
test('a workbook that the Hub refuses though it takes the plans in it ends its cases with the words of the Hub and without another writer, and the others go on', async () => {
  const BOOK = '合成：第 3 行和计划不一致', w = await makeWorld({ cases: 3, batchSize: 2, ...delivers, refuse: (_n, handIn) => (handIn.stage === 'merge' && handIn.cases.includes(autoidOf(1)) ? { kind: 'merge', cases: handIn.cases.map((autoid) => ({ item: 'doc:0' + (Number(autoid.slice(-4)) - 1000), requirement: 'workbook_verified', words: BOOK, english: 'workbook_verified: workbook_invalid' })) } : undefined) }), done = await w.run(startArgs());
  assert.deepEqual([done.status, stages(), [0, 1, 2].map((n) => writersOf(w, n).length)], ['done', ['excluded', 'excluded', 'ready'], [1, 1, 1]], String(done.reason));
  assert.deepEqual(done.excluded, [0, 1].map((n) => ({ autoid: autoidOf(n), title: '合成用例 0' + n, reason: '合并出的自动化用例 Excel 没有通过 Hub 检查', cause: '合并出的自动化用例 Excel 没有通过检查。', compile_fault: true, kind: 'workbook_refused', said: BOOK })));
  assertMatchesWorkflowCommands(w.commands);
});

test('a delivery run waits for the plan that takes the place of one the Hub refuses in it, and a refusal while others are written is dealt with when they are', async () => {
  // The case failed on the device first, so the Hub sees its second plan in the round and again in the run for delivery, where it refuses it.
  let inDelivery = 0;
  const w = await makeWorld({ cases: 3, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(1) ? 'fail' : 'pass'), refuse: (n, handIn) => (readJson('pipeline.json').volume && handIn.stage === 'plan' && !inDelivery++ ? refusesCaseOne('plan', () => true)(n, handIn) : undefined) }), done = await w.run(startArgs());
  assert.deepEqual([done.status, workbooks(w), writersOf(w, 1).length, caseOf(1).device_rounds, caseOf(1).unwritten_rounds, readJson('pipeline.json').volume], ['done', ['012', '1', '012'], 3, 1, 1, { n: 1 }], String(done.reason));

  // The first batch is refused while the last case of the second is still written: the others of it run when the writing is over, and case 1 in the next round.
  const early = await makeWorld({ cases: 4, batchSize: 2, meanwhile: true, refuse: refusesCaseOne('plan', (nth) => nth === 1), ends: async (label, start) => { if (label.startsWith('编写 03') && start === 1) for (let n = 0; n < 2000 && ranTool(early.commands, 'open-merge.ts') < 2; n++) await new Promise((resolve) => setTimeout(resolve, 5)); return true; } });
  const ended = await early.run(startArgs());
  assert.deepEqual([ended.status, workbooks(early).flatMap((one) => [...one]).sort(), early.deviceRuns.n, stages()], ['done', ['0', '0', '1', '1', '2', '3'], 4, Array(4).fill('ready')], String(ended.reason) + workbooks(early).join(' '));
});

// Such a case ran again beside those that were written again, and left after its one run where all the others had passed (matrix row 515).
test('a case whose run came to no conclusion runs again as it is where all the others have passed, and leaves after three such runs without a round used', async () => {
  const once = await makeWorld({ cases: 3, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(1) ? 'none' : 'pass') }), done = await once.run(startArgs());
  assert.deepEqual([done.status, workbooks(once), leftOutOf(once), done.excluded], ['done', ['012', '1', '012'], ['02', ''], []], String(done.reason));
  assert.deepEqual([writersOf(once, 1).length, caseOf(1).device_rounds], [1, undefined], 'nobody writes it again');
  assertMatchesWorkflowCommands(once.commands);
  const never = await makeWorld({ cases: 3, verdict: (_run, autoid) => (autoid === autoidOf(1) ? 'none' : 'pass'), assemble: () => assembled(3, 2) }), over = await never.run(startArgs());
  assert.deepEqual([over.status, workbooks(never), writersOf(never, 1).length, caseOf(1).stage, caseOf(1).device_rounds], ['done', ['012', '1', '1', '02'], 1, 'excluded', undefined], String(over.reason));
  assert.match(caseOf(1).excluded!, /^同一份自动化用例 3 次测试执行都没有得出结论/);
  // Alone in its compile it has the same three.
  const alone = await makeWorld({ verdict: () => 'none', assemble: () => assembled(1, 0) });
  assert.deepEqual([(await alone.run(startArgs())).status, workbooks(alone)], ['done', ['0', '0', '0']]);
});

/**
 * A compile whose test cases say what a specification does not allow that it is bound to, both quotes as the Hub exports them. The analysts of the cases in `of` find that conflict in every failure, and a case leaves for
 * it after the second. `refuses`: the line is one of the manual, by which that is not supported, and the device says so too, in these words.
 */
const TREE_ROOT = 'c'.repeat(64), AUTHOR_SAYS = '配置合成间隔 61', WHY = '用例要求间隔取 61，规格书写明只可取 1 到 60。';
async function conflicting(t: TestContext, of: readonly number[], options: Options, refuses?: string): Promise<World> {
  const manual = refuses === undefined ? '间隔只可取 1 到 60' : '目前不支持这个取值', digest = (text: string): Buffer => createHash('sha256').update(text).digest(), entry = `tree:${TREE_ROOT}/manual/synthetic@${digest(manual).toString('hex')}`, reference = refuses === undefined ? specificationOf(manual) : entry;
  const w = await makeWorld({ quoted: { author: AUTHOR_SAYS, root: TREE_ROOT, entries: [{ reference: entry, statement: manual }], ...(refuses === undefined ? { specification: manual } : {}) }, says: () => refuses,
    attributor: ({ autoid }) => ({ judged: '合成', cause: '合成', remedy: '合成', root_cause: WHY, attribution: 'author_input', ...(refuses === undefined ? {} : { evidence: refuses }), ...(of.some((n) => autoidOf(n) === autoid) ? { author_conflict: { author: AUTHOR_SAYS, manual, reference } } : {}) }), ...options });
  // One at a time: undone together, a second one would leave the first behind for the tests that follow.
  t.mock.restoreAll(); t.mock.method(globalThis, 'fetch', async (url: string | URL) => { const body = w.exported(new URL(String(url)).pathname); return new Response(body ?? '{}', { status: body === undefined ? 404 : 200, headers: body === undefined ? {} : { 'content-digest': `sha-256=:${digest(body).toString('base64')}:` } }); });
  return w;
}
const decide = (lines: Record<number, string>): void => writeFileSync('scope.md', `# 使用者原话，由主会话记录\n\n整份脑图。\n${Object.entries(lines).map(([n, words]) => `\n## 用例 ${autoidOf(Number(n))}\n\n${words}\n`).join('')}`);
const DECISION = '用户决定：按用例原句测试。', toldOf = (n: number): unknown => readJson('pipeline.json').cases[n].told;

// The user's decisions were read when a compile went on under another version of the pack, and at no other launch (matrix row 516).
test('a case with a decision of the user in scope.md does not leave for the conflict that is decided, and one that left is written again at the next launch with new rounds', async (t) => {
  const before = await conflicting(t, [1], { cases: 2, verdict: (run, autoid) => (run < 3 && autoid === autoidOf(1) ? 'fail' : 'pass') });
  decide({ 1: DECISION });
  const at = await before.run(startArgs());
  assert.deepEqual([at.status, workbooks(before), at.excluded, caseOf(1).device_rounds, toldOf(1), toldOf(0)], ['done', ['01', '1', '1', '01'], [], 2, [DECISION], undefined], String(at.reason));

  const w = await conflicting(t, [1], { cases: 2, verdict: (run, autoid) => (run < 5 && autoid === autoidOf(1) ? 'fail' : 'pass'), assemble: () => assembled(2, 1) }), left = await w.run(startArgs());
  assert.deepEqual([left.status, workbooks(w), (left.excluded as Array<{ reason: string }>).map((row) => row.reason), caseOf(1).stage], ['done', ['01', '1', '0'], [CLOSING.author_conflict], 'excluded'], String(left.reason));
  // Without a decision of its own no launch goes on with it, whatever is said of the whole mind map or of another case.
  decide({ 0: DECISION }); writeFileSync('scope.md', readFileSync('scope.md', 'utf8') + `\n## 全局\n\n${DECISION}\n`);
  assert.deepEqual([(await w.run(startArgs())).status, workbooks(w).length, caseOf(1).stage], ['done', 3, 'excluded']);
  decide({ 1: DECISION });
  const mark = w.commands.length, done = await w.run(startArgs());
  assertMatchesWorkflowCommands(w.commands);
  // It fails once more with the decision known, and goes on with the rounds it has instead of leaving for the same conflict again.
  assert.deepEqual([done.status, workbooks(w).slice(3), caseOf(1).stage, caseOf(1).device_rounds], ['done', ['1', '1'], 'ready', 1], String(done.reason));
  assert.equal(inPipeline(w.commands.slice(mark), 'reopen').filter((command) => command.includes(' --waiting yes')).length, 1);
  assert.match(writersOf(w, 1)[2]!, /--note The user has decided on this case since it was last worked on, and it begins its rounds anew\. The decision is in the task file/);
  assert.ok(w.logs.some((line) => line.includes('您写了决定的 1 条照决定重新编写（' + casesNamed(1) + '）')), w.logs.join('\n'));
  // A decision does not make its rounds endless.
  const used = await conflicting(t, [1], { cases: 2, verdict: (_run, autoid) => (autoid === autoidOf(1) ? 'fail' : 'pass'), assemble: () => assembled(2, 1) });
  decide({ 1: DECISION });
  assert.deepEqual([(await used.run(startArgs())).status, writersOf(used, 1).length, caseOf(1).device_rounds], ['done', MAX_ROUNDS, MAX_ROUNDS]);
  const runs = used.deviceRuns.n;
  assert.deepEqual([(await used.run(startArgs())).status, used.deviceRuns.n, writersOf(used, 1).length], ['done', runs, MAX_ROUNDS], 'and the next launch does not begin them again by the same words');
  // Whoever reads the report sees why the case did not pass, and not which rule had left it out: another decision is taken up all the same.
  decide({ 1: DECISION + '\n用户决定：间隔改用 60。' });
  assert.deepEqual([(await used.run(startArgs())).status, writersOf(used, 1).length, caseOf(1).device_rounds, toldOf(1)], ['done', 2 * MAX_ROUNDS, MAX_ROUNDS, [DECISION, '用户决定：间隔改用 60。']]);
});

// Until 3.43.2 a launch took up what the user had decided once. What fell due after that waited for the next launch, and the compile was delivered without it.
test('a decision is taken up where it falls due: by a case that uses up its rounds in the run of all cases, which goes on in that run, and by one that is out when another has been taken up in the launch already', async (t) => {
  // The Hub gives no judgement of case 3 until it is taken up when the others have ended. Case 1 has one round left when all of them run together, and fails there once more; the user has decided on it since its last writer was sent.
  let blind = 6;
  const w = await makeWorld({ cases: 4, batchSize: 2, whole: (batches) => ({ workbooks: [{ batches, seconds: 1200 }], apart: {} }), unjudged: ({ cases }) => (cases.includes(autoidOf(3)) && blind-- > 0 ? [autoidOf(3)] : undefined),
    verdict: (_run, autoid, plan, merge) => (autoid === autoidOf(1) && (/written(?: again 2)?"/.test(plan) || !w.merges.get(merge)!.cases.every((id) => id === autoid) && /written again 3"/.test(plan)) ? 'fail' : 'pass'), handedIn: (cases) => { if (cases.length === 4) decide({ 1: DECISION }); } });
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, done.excluded, toldOf(1), workbooks(w).slice(-2)], ['done', [], [DECISION], ['0123', '0123']], JSON.stringify([done.reason, workbooks(w)]));
  assert.equal(inPipeline(w.commands, 'reopen').filter((command) => command.includes(' --waiting yes')).length, 1, 'case 3 was taken up before, and case 1 did not leave the run: ' + workbooks(w).join());

  // Cases 0 and 1 wait for the user. The next launch has a decision on the one, and gets that on the other while the first is at work.
  let runs = 0;
  const two = await conflicting(t, [0, 1], { cases: 3, verdict: (run, autoid) => { runs = run; return run < 5 && autoid !== autoidOf(2) ? 'fail' : 'pass'; }, handedIn: () => { if (stages()[1] === 'excluded' && stages()[0] === 'ready') decide({ 0: DECISION, 1: DECISION }); } });
  assert.deepEqual([(await two.run(startArgs())).status, stages()], ['done', ['excluded', 'excluded', 'ready']]);
  decide({ 0: DECISION }); assert.ok(runs < 5);
  const both = await two.run(startArgs());
  assert.deepEqual([both.status, both.excluded, toldOf(0), toldOf(1), stages()], ['done', [], [DECISION], [DECISION], ['ready', 'ready', 'ready']], String(both.reason ?? ''));
});

// Where nobody is answered the cases that wait are left for the next launch. What the user had decided meanwhile was left with them.
test('a decision is taken up in the launch that finds it, also where the subagent of another case brings no answer once more', async (t) => {
  const w = await conflicting(t, [0], { cases: 2, verdict: (run, autoid) => (run < 3 && autoid === autoidOf(0) ? 'fail' : 'pass'), ends: (label, start) => !(label.startsWith('编写 01') && start < 4) });
  assert.deepEqual([(await w.run(startArgs())).status, stages(), caseOf(0).excluded, labelsOf(w, '编写 00')], ['stopped', ['excluded', 'writing'], CLOSING.author_conflict, 2], w.logs.join('\n'));
  decide({ 0: DECISION });
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, caseOf(0).stage, labelsOf(w, '编写 00'), toldOf(0)], ['done', 'ready', 3, [DECISION]], String(done.reason) + w.logs.join('\n'));
});

test('a decision brings back a case that is out for any other reason too: one without a record that the checks take is recomposed again, and one whose plans were refused is written again', async (t) => {
  let holds = false;
  const gate: NonNullable<Options['gate']> = (tool, args) => (!holds && tool === 'check-record.ts' && args.join(' ').includes('00.json') ? { code: 65, stdout: '{"ok":false}', stderr: '合成：记录不对' } : !holds && tool === 'check-plan.ts' && args.join(' ').includes(join('cases', '01')) ? { code: 65, stdout: '{"ok":false}', stderr: '合成：计划不对' } : undefined);
  const w = await conflicting(t, [], { cases: 3, gate, assemble: () => assembled(3, 1) }), first = await w.run(startArgs()), sent = () => [labelsOf(w, '重组 00'), labelsOf(w, '编写 00'), labelsOf(w, '编写 01')];
  assert.deepEqual([first.status, stages(), [0, 1].map((n) => caseOf(n).stop_kind)], ['done', ['excluded', 'excluded', 'ready'], ['record_refused', 'plan_refused']], String(first.reason));
  const before = sent();
  assert.deepEqual([(await w.run(startArgs())).status, sent()], ['done', before], 'without a decision nothing is taken up');
  decide({ 0: DECISION, 1: DECISION }); holds = true;
  const done = await w.run(startArgs());
  assertMatchesWorkflowCommands(w.commands);
  assert.deepEqual([done.status, stages(), sent().map((n, i) => n - before[i]!)], ['done', ['ready', 'ready', 'ready'], [1, 1, 1]], String(done.reason));
  assert.ok(w.logs.some((line) => line.includes('您写了决定的 2 条照决定重新编写（' + casesNamed(0, 1) + '）')), w.logs.join('\n'));
});

test('a case that the manual and the device both call unsupported ends with that whatever its writers were told, and a decision of which they were not told brings it back once', async (t) => {
  const w = await conflicting(t, [1], { cases: 2, verdict: (_run, autoid) => (autoid === autoidOf(1) ? 'fail' : 'pass'), assemble: () => assembled(2, 1) }, 'This value is not supported.');
  decide({ 1: DECISION });
  const launch = async () => { const done = await w.run(startArgs()); return [done.status, caseOf(1).excluded, writersOf(w, 1).length]; };
  // Its writer had the decision, and the manual and the device say what they say: it is not written again for the same.
  assert.deepEqual([await launch(), await launch()], [['done', CLOSING.unsupported, 1], ['done', CLOSING.unsupported, 1]]);
  decide({ 1: DECISION + '\n用户决定：换成 60 再测试一次。' });
  assert.deepEqual([await launch(), toldOf(1), await launch()], [['done', CLOSING.unsupported, 2], [DECISION, '用户决定：换成 60 再测试一次。'], ['done', CLOSING.unsupported, 2]], 'the new words bring it back, once');
  // Taking one back says nothing new.
  decide({ 1: DECISION });
  assert.deepEqual(await launch(), ['done', CLOSING.unsupported, 2]);
});

// Until 2026-12-25 the reply asked the user to decide on each of them. A test case that says otherwise than the manual or a specification ends with that, and nobody is asked.
test('where every case of a compile is out for a conflict the launch delivers what there is and asks for nothing, and a decision that the user writes all the same is taken up by the next one', async (t) => {
  let changed: string[] = [], booking: object | undefined;
  const assemble: Options['assemble'] = (call) => { const made = delivers.assemble!(call)!; return { ...made, out: JSON.stringify({ ...JSON.parse(made.out), ...(booking === undefined ? {} : { booking }) }) }; };
  const w = await conflicting(t, [0, 1], { cases: 2, verdict: (run) => (run < 3 ? 'fail' : 'pass'), assemble, inputs: () => ({ changed }) }), first = await w.run(startArgs());
  assert.deepEqual([first.status, stages(), w.deviceRuns.n, w.delivered.length, first.reply], ['done', ['excluded', 'excluded'], 2, 1, BARE + '\n合成回复'], String(first.reason));
  // The next launch has nothing to compile either, under this version of the pack or a newer one.
  booking = { run: BOOKING, state: 'released' };
  assert.deepEqual([ownReply(await w.run(startArgs())), w.deviceRuns.n], [BARE + '\n合成回复', 2]);
  changed = ['pack'];
  assert.deepEqual([ownReply(await w.run(startArgs())), w.deviceRuns.n, inPipeline(w.commands, 'renew').length], [BARE + '\n合成回复', 2, 1]);
  assert.ok(w.logs.some((line) => line.startsWith('没有需要继续编译的用例：2 条用例和手册或规格书不一致，已经放弃。')), w.logs.join('\n'));
  changed = []; booking = undefined;

  // What the user writes is what the next launch finds: the case with a decision is written again, and the one whose failure is a defect of the device is over.
  decide({ 0: DECISION, 1: '用户决定（设备缺陷）：合成说明。' });
  const mark = w.started.length, done = await w.run(startArgs());
  assertMatchesWorkflowCommands(w.commands);
  assert.deepEqual([done.status, ownReply(done), stages(), caseOf(1).excluded, w.started.slice(mark).filter((label) => label.startsWith('编写')).length], ['done', BARE + '\n合成回复', ['ready', 'excluded'], CLOSING.ruled_defect, 1], String(done.reason));

  // The booking cannot be used for it any more: the stop says that, and not that the case still waits for the user.
  let over = false;
  const late = await conflicting(t, [0], { verdict: () => 'fail', gate: (tool) => (tool === 'open-compile.ts' && over ? { code: SYSEXITS.EX_TEMPFAIL, stdout: '', stderr: '暂时不可用：合成：预订已经到期。请重新预订。', failure: { kind: 'booking_over' } } : undefined) });
  assert.doesNotMatch(String((await late.run(startArgs())).reply), /您决定|scope\.md/);
  decide({ 0: DECISION }); over = true;
  const told = await late.run(startArgs());
  assertStopped(told, 'booking_over', '合成：预订已经到期。'); assert.match(String(told.next), NEW_BOOKING);
  // So it is where the case was out for another reason, and nothing has ever run.
  over = false;
  const none = await conflicting(t, [], { writes: (label) => !label.startsWith('编写'), gate: (tool) => (tool === 'open-compile.ts' && over ? { code: SYSEXITS.EX_TEMPFAIL, stdout: '', stderr: '暂时不可用：合成：预订已经到期。请重新预订。', failure: { kind: 'booking_over' } } : undefined) });
  assert.deepEqual([(await none.run(startArgs())).status, caseOf(0).stop_kind], ['done', 'plan_missing']);
  decide({ 0: DECISION }); over = true;
  assert.equal(withoutHowFar(await none.run(startArgs())), withoutHowFar(told));
});

test('a round the audit ended counts with the rounds on the device: three in all, and the last writer is told that no other follows', async () => {
  const w = await makeWorld({ cases: 2, verdict: (_run, autoid) => (autoid === autoidOf(1) ? 'fail' : 'pass'), gate: auditor((k, n) => k === '01' && n <= 2) });
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, workbooks(w), caseOf(1).device_rounds, caseOf(1).audit_rounds], ['done', ['0', '1', '1'], 2, 1]);
  assert.equal(caseOf(1).excluded, '模型未找到解决方案：测试执行 2 轮仍未通过，另有 1 轮写好的自动化用例没有通过独立审核，没有测试执行（最后一轮判定：未通过）');
  assert.match(writersOf(w, 1).at(-1)!, / --round 2 --round-limit 2 /);
  // The other way round: two failures on the device, and what the audit finds in the third plan keeps it from nothing.
  const last = await makeWorld({ cases: 2, verdict: (_run, autoid) => (autoid === autoidOf(1) ? 'fail' : 'pass'), gate: auditor((k, n) => k === '01' && n > 2), assemble: () => assembled(2, 1) });
  const ended = await last.run(startArgs());
  assert.deepEqual([ended.status, workbooks(last).slice(0, 3), caseOf(1).device_rounds, caseOf(1).audit_rounds, caseOf(1).excluded, adviceOn(1)], ['done', ['01', '1', '1'], 3, undefined, '模型未找到解决方案：测试执行 3 轮仍未通过（最后一轮判定：未通过）', ADVICE + 4]);
});

test('a writer that changes nothing after an audit ends the round of the case, not the compile for it; the next one is told the same, and so is the one that takes the place of a writer whose call brought no answer', async () => {
  // The second writer leaves the file as it is and the third writes a plan that holds.
  const w = await makeWorld({ cases: 2, writes: (label, start) => !(label.startsWith('编写 01') && start === 2), writerResult: () => ({ outcome: 'written', reason: '' }), gate: auditor((k, n) => k === '01' && n === 1) });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(w), caseOf(1).audit_rounds, writersOf(w, 1).slice(1).map((call) => /synthetic finding \d/.exec(call)?.[0])], [['0', '1', '01'], 1, ['synthetic finding 1', 'synthetic finding 1']]);
  const cut = await makeWorld({ cases: 2, ends: (label, start) => !(label.startsWith('编写 01') && start === 2), gate: auditor((k, n) => k === '01' && n === 1) });
  assert.equal((await cut.run(startArgs())).status, 'done');
  const [, second, third] = writersOf(cut, 1) as [string, string, string], noteOf = (call: string): string => /--note ([^]*?)(?= --[a-z]|$)/.exec(call)![1]!;
  assert.match(noteOf(second), /^An independent audit sent the plan of this case back[^]* synthetic finding 1 on case 01/);
  assert.equal(noteOf(third), noteOf(second), 'it is told what the writer before it was told, and nothing of a call that says nothing of the case');
  assert.deepEqual([workbooks(cut), caseOf(1).audit_rounds, caseOf(1).unwritten_rounds, writersOf(cut, 1).length], [['0', '1'], undefined, undefined, 3], 'the others do not wait for it, and it keeps its rounds');
});

test('a batch of which the audit sent every plan back is merged in the next round, and no batch that passed as a whole runs again', async () => {
  const w = await makeWorld({ cases: 4, batchSize: 2, gate: auditor((k, n) => k >= '02' && n <= 2) });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual(workbooks(w), ['01', '23']);
});

test('a delivery run waits for a case the audit sent back in it: the case is written again before the workbook runs, which holds every case', async () => {
  // The third case fails in the first round. The second passes in it and fails in the first two delivery runs, is written again, and the audit sends the new plan back twice.
  const w = await makeWorld({ cases: 3, verdict: (run, autoid) => (autoid === autoidOf(2) && run === 1 || autoid === autoidOf(1) && (run === 3 || run === 4) ? 'fail' : 'pass'), gate: auditor((k, n) => k === '01' && (n === 2 || n === 3)) });
  const done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason));
  assert.deepEqual([workbooks(w), readJson('pipeline.json').volume, caseOf(1).device_rounds, caseOf(1).audit_rounds], [['012', '2', '012', '012', '012'], { n: 3 }, 1, 1]);
  // With its rounds used up its last plan goes along with what the audit found in it.
  const spent = await makeWorld({ cases: 3, verdict: (run, autoid) => (autoid === autoidOf(2) && run === 1 || autoid === autoidOf(1) && (run === 3 || run === 4) ? 'fail' : 'pass'), gate: auditor((k, n) => k === '01' && n >= 2) });
  assert.equal((await spent.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(spent).at(-1), caseOf(1).stage, caseOf(1).stop_kind, adviceOn(1) !== undefined], ['012', 'ready', undefined, true]);
});

test('a pack published anew while a case waits for its next round takes it in with new rounds: the plan that the audit of the old pack sent back is audited by the new one first, and a writer gets it only with what that one finds', async () => {
  for (const [refusals, writers] of [[2, 2], [3, 3]] as const) {
    let updated = false;
    const w = await makeWorld({ cases: 2, inputs: () => (updated ? { changed: ['pack'] } : undefined), intercept: (tool) => (tool === 'open-merge.ts' && !updated ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成' } : undefined), gate: auditor((k, n) => k === '01' && n <= refusals) });
    assert.equal((await w.run(startArgs())).status, 'stopped');
    assert.deepEqual([caseOf(1).stage, caseOf(1).next_round, writersOf(w, 1).length], ['excluded', true, 2]);
    updated = true;
    const done = await w.run(startArgs());
    assert.deepEqual([done.status, workbooks(w), readJson('pipeline.json').renewed], ['done', ['01'], 2], String(done.reason));
    assert.deepEqual([caseOf(1).stage, caseOf(1).next_round, caseOf(1).audit_rounds, writersOf(w, 1).length], ['ready', undefined, undefined, writers]);
    if (writers === 3) assert.deepEqual(writersOf(w, 1)[2]!.match(/synthetic finding \d/g), ['synthetic finding 3'], 'not what the old pack found');
  }
  // What the self-check of the old pack refused names a rule that may not be there any more: the writer under the new one is not told it.
  let updated = false;
  const w = await makeWorld({ cases: 2, inputs: () => (updated ? { changed: ['pack'] } : undefined), intercept: (tool) => (tool === 'open-merge.ts' && !updated ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成' } : undefined),
    gate: (tool, args) => (tool === 'check-plan.ts' && !updated && word(args.join(' '), '--file').includes('/01/') ? { code: 65, stdout: JSON.stringify({ mode: 'plan', ok: false, problems: [{ pointer: '/steps/0', message: 'a synthetic rule of the old pack' }] }), stderr: '' } : undefined) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  assert.deepEqual([caseOf(1).stage, caseOf(1).next_round, caseOf(1).stop_kind], ['excluded', true, 'plan_refused']);
  updated = true;
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual(writersOf(w, 1).map((call) => call.includes('a synthetic rule of the old pack')), [false, true, false]);
});

test('a launch that ends at any command after the audit sent a plan back twice is followed by one that goes on from there: the same workbooks, and no further task for a writer', async () => {
  const ends: string[] = [];
  for (let at = 1; ends.at(-1) !== 'assemble-delivery.ts'; at++) {
    let audits = 0, seen = 0, off = false;
    const back = auditor((k, n) => k === '01' && n <= 2);
    const w = await makeWorld({ cases: 2, gate: (tool, args) => { const said = back(tool, args); if (said) audits++; return said; },
      intercept: (tool, argv) => { if (audits === 2) off ||= ++seen === at; if (off) ends[at - 1] ??= tool + (tool === 'pipeline.ts' ? ' ' + argv[0] : ''); return off ? Promise.reject(new Error('合成：客户端停下了')) : undefined; } });
    assert.equal((await w.run(startArgs())).status, 'stopped');
    off = false; seen = -1000;
    const said = 'ended at ' + at + ', ' + ends[at - 1], done = await w.run(startArgs());
    assert.equal(done.status, 'done', said + ': ' + String(done.reason));
    assert.deepEqual([workbooks(w), w.deviceRuns.n, writersOf(w, 1).length, caseOf(1).audit_rounds], [['0', '1', '01'], 3, 3, 1], said);
  }
  for (const command of ['pipeline.ts reopen', 'pipeline.ts collect', 'open-merge.ts', 'download-returns.ts', 'pipeline.ts rework', 'pipeline.ts resume', 'pipeline.ts next']) assert.ok(ends.includes(command), command + ' is not among ' + ends.join(', '));
});

// Matrix row 205: in one compile two writers handed in a placeholder, `blocked`, and had changed nothing. The case of the first left the compile with two rounds to spare. The
// analysis of the other had laid the failure on the device, so its untouched plan was taken for the confirmation of that and went to the device again.
const AT_DEVICE = { judged: '未通过', cause: '合成', remedy: '合成', evidence: LOG_LINE, attribution: 'target_side' };

test('a writer that says it is blocked and changed nothing has handed in no plan, also where the analysis lays the failure on the device: one more is asked in the round, who is told what it said of the obstacle, and that goes into no log', async () => {
  const words = '占位，尚未完成 ' + SECRETS[0], second = (label: string, start: number) => label.startsWith('编写 ') && start === 2;
  const world = (outcome: 'written' | 'blocked') => makeWorld({ verdict: (run) => (run === 1 ? 'fail' : 'pass'), attributor: () => AT_DEVICE, writes: (label, start) => !second(label, start),
    writerResult: (label, start) => (second(label, start) ? { outcome, reason: outcome === 'blocked' ? words : '' } : { outcome: 'written', reason: '' }) });
  const w = await world('blocked');
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([writersOf(w, 0).length, workbooks(w)], [3, ['0', '0']], 'the plan that failed did not go to the device again');
  assert.match(writersOf(w, 0)[2]!, /The writer before you handed back that it was blocked, and left the plan as it was\. What it said of the obstacle: "占位，尚未完成 \[REDACTED\]" .*The failure analysis puts the cause at the device\. The plan may be handed in as it is/);
  assertMatchesWorkflowCommands(w.commands);
  assert.deepEqual(w.commands.filter((command) => command.includes(' --blocked ')).map((command) => word(command, '--finished')), ['编写 00']);
  for (const line of [...w.commands, ...w.logs]) assert.ok(!line.includes(words.slice(0, 2)), line);
  for (const line of [...w.commands, ...w.logs, ...w.pipelineCalls, JSON.stringify(readJson('pipeline.json')), ...writersOf(w, 0)]) assert.ok(!line.includes(SECRETS[0]!), line);
  assert.ok(w.logs.some((line) => line.startsWith(casesNamed(0) + ' 没有写成自动化用例')), w.logs.join('\n'));
  // Handed in as it was, the same plan runs once more: it confirms or refutes the analysis.
  const same = await world('written');
  assert.equal((await same.run(startArgs())).status, 'done');
  assert.deepEqual([writersOf(same, 0).length, workbooks(same)], [2, ['0', '0']]);
});

test('a case for which no writer of a round leaves anything new does not run in it and is written again in the next one, with all its writers were told; when its rounds are used up it is left out with that fact', async () => {
  const world = (options: Options) => makeWorld({ cases: 3, attributor: () => AT_DEVICE, verdict: (run, autoid) => (run === 1 && autoid !== autoidOf(0) ? 'fail' : 'pass'), ...options });
  const of1 = (label: string) => label.startsWith('编写 01');
  const w = await world({ writes: (label, start) => !(of1(label) && (start === 2 || start === 3)) });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([workbooks(w), [0, 1, 2].map((n) => writersOf(w, n).length)], [['012', '2', '1', '012'], [1, 4, 2]]);
  const { stage, stopped, excluded, device_rounds, unwritten_rounds, audit_rounds, review } = caseOf(1);
  assert.deepEqual([stage, stopped, excluded, device_rounds, unwritten_rounds, audit_rounds, review.at(-1)], ['ready', undefined, undefined, 1, 1, undefined, '上一轮没有写出新的自动化用例，这一轮重新编写']);
  const last = writersOf(w, 1)[3]!;
  assert.match(last, /The writer before you handed back that it was blocked/);
  assert.match(last, / --round 2 --round-limit 2 .*Its last run on the devices did not pass .*may be handed in as it is/);
  assert.equal(last.split('The writer before you').length, 2, 'it is told how the last one ended, not how each of them did');
  // A writer whose call brings no answer uses none of the rounds: the next one has the round as it was, with its history and its limit. The case that failed beside it does not wait for it.
  const cut = await world({ ends: (label, start) => !(of1(label) && start === 2) });
  assert.equal((await cut.run(startArgs())).status, 'done');
  const again = writersOf(cut, 1);
  assert.deepEqual([again.length, caseOf(1).stage, caseOf(1).device_rounds, caseOf(1).unwritten_rounds, workbooks(cut).slice(0, 2), workbooks(cut).slice(2).join(' ').includes('1')], [3, 'ready', 1, undefined, ['012', '2'], true]);
  assert.match(again[2]!, / --round 2 (?!--round-limit).*Its last run on the devices did not pass .*may be handed in as it is/); assert.doesNotMatch(again[2]!, /before you/);
  const never = await world({ writes: (label, start) => !(of1(label) && start > 1), assemble: () => assembled(3, 2) }), done = await never.run(startArgs());
  assert.deepEqual([done.status, workbooks(never), writersOf(never, 1).length], ['done', ['012', '2', '02'], 1 + 2 * (MAX_ROUNDS - 1)]);
  assert.deepEqual([caseOf(1).device_rounds, caseOf(1).unwritten_rounds], [1, MAX_ROUNDS - 1], 'the round that no other follows counts too');
  assert.deepEqual(done.excluded, [{ autoid: autoidOf(1), title: '合成用例 01', reason: '编写没有交出新的自动化用例', cause: '合成阻断。', judged: true, kind: 'plan_missing', said: '编写模型交回“没有写成”，自动化用例没有改动。它写的原因：合成阻断' }]);
  // Written after all, and failed again: people are told what became of each of its rounds.
  const failed = await world({ verdict: (run, autoid) => (autoid === autoidOf(1) || run === 1 && autoid === autoidOf(2) ? 'fail' : 'pass'), writes: (label, start) => !(of1(label) && (start === 2 || start === 3)), assemble: () => assembled(3, 2) });
  assert.equal((await failed.run(startArgs())).status, 'done');
  assert.equal(caseOf(1).excluded, '模型未找到解决方案：测试执行 2 轮仍未通过，另有 1 轮没有写出通过检查的自动化用例，没有测试执行（最后一轮判定：未通过）');
});

// A blocked writer and one whose plan the checks refuse left a case without a plan as two blocked ones do, and the case was out with two rounds to spare: worse off for having been written.
test('a case whose round ends with a plan that the checks refuse is written again in the next one with what they said, whether one writer of the round wrote it or both; when its rounds are used up it is left out with that fact', async () => {
  const of1 = (label: string) => label.startsWith('编写 01'), fault = { code: 65, stdout: JSON.stringify({ mode: 'plan', ok: false, problems: [{ pointer: '/steps/0', message: 'a synthetic fault of the plan' }] }), stderr: '' };
  const world = (refused: RegExp, blocked: boolean, options: Options = {}) => makeWorld({ cases: 2, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(1) ? 'fail' : 'pass'), writes: (label, start) => !(blocked && of1(label) && start === 2),
    gate: (tool, args) => { const file = word(args.join(' '), '--file'); return tool === 'check-plan.ts' && file.includes('/01/') && refused.test(readFileSync(file, 'utf8')) ? fault : undefined; }, ...options });
  for (const blocked of [true, false]) {
    const w = await world(/written again [23]/, blocked);
    assert.equal((await w.run(startArgs())).status, 'done');
    assert.deepEqual([workbooks(w), writersOf(w, 1).length], [['01', '1', '01'], 4]);
    const { stage, stop_kind, excluded, unwritten_rounds, review } = caseOf(1);
    assert.deepEqual([stage, stop_kind, excluded, unwritten_rounds, review.at(-1)], ['ready', undefined, undefined, 1, '上一轮写好的自动化用例没有通过检查，这一轮重新编写']);
    assert.match(writersOf(w, 1)[3]!, / --round 2 --round-limit 2 .*The checks sent back the plan that is in the plan file: change what they name and keep the rest\. .*a synthetic fault of the plan/);
  }
  const never = await world(/written again/, true, { assemble: () => assembled(2, 1) }), done = await never.run(startArgs());
  assert.deepEqual([done.status, workbooks(never), writersOf(never, 1).length], ['done', ['01', '0'], 1 + 2 * (MAX_ROUNDS - 1)]);
  assert.deepEqual((done.excluded as Array<{ kind?: string; reason: string }>).map((row) => [row.kind, row.reason]), [['plan_refused', '写好的自动化用例没有通过检查']]);
});

// Matrix row 615. On 2026-12-25 a renewal told people that 0 plans went along, 143 of them to be audited again, and that 143 had passed before.
test('the line on a renewal counts each plan that goes along once: how many there are, how many of them are audited again and how many had passed', async () => {
  const lineOf = async (audited: readonly number[], more: (updated: () => boolean) => Options = () => ({})): Promise<string> => {
    let updated = false;
    const w = await makeWorld({ cases: 3, inputs: () => (updated ? { changed: ['pack'] } : undefined), stripped: (autoid) => updated && audited.some((n) => autoidOf(n) === autoid), ...more(() => updated) });
    await w.run(startArgs());
    updated = true; const mark = w.logs.length;
    assert.equal((await w.run(startArgs())).status, 'done', w.logs.join('\n'));
    return /编译工作流已更新：([^。]*)/.exec(w.logs.slice(mark).join('\n'))![1]!;
  };
  assert.deepEqual([await lineOf([]), await lineOf([1]), await lineOf([0, 1, 2])], ['3 条写好的自动化用例沿用并重新检查；以前都已经通过，交付前再执行一次', '3 条写好的自动化用例沿用并重新检查，其中 1 条重新审核；以前都已经通过，交付前再执行一次', '3 条写好的自动化用例沿用，重新检查和审核；以前都已经通过，交付前再执行一次']);
  // The first launch ended when one batch of three had passed.
  assert.equal(await lineOf([], (updated) => ({ batchSize: 1, intercept: (tool, argv) => (tool === 'open-merge.ts' && argv[argv.indexOf('--batch') + 1] === '2' && !updated() ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成' } : undefined) })), '3 条写好的自动化用例沿用并重新检查；其中 1 条以前已经通过，交付前再执行一次');
});

// Matrix row 162: a compile that is renewed while the failures of its last round wait for their analysis would send its writers off without it, although their task names one.
test('a pack published anew while a round is half back: what failed in the batch that is back is analysed before the compile goes on', async () => {
  let refusing = true;
  const w = await makeWorld({ cases: 2, batchSize: 1, verdict: (run) => (run === 1 ? 'fail' : 'pass'), inputs: () => (refusing ? undefined : { changed: ['pack'] }),
    intercept: (tool, argv) => (refusing && tool === 'open-merge.ts' && argv[argv.indexOf('--batch') + 1] === '2' ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成' } : undefined) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  assert.ok(existsSync('returns-1') && !existsSync('returns-1-b2'));
  refusing = false;
  const begun = w.started.length, renewed = await w.run(startArgs());
  assert.equal(renewed.status, 'done', String(renewed.reason ?? ''));
  assert.match(w.started.slice(begun)[0]!, /^失败分析/, JSON.stringify(w.started.slice(begun)));
});

test('a pack published anew before the failures of the round that is back were analysed: they are analysed first, and the writers are given what was said', async () => {
  let silent = true, updated = false;
  const w = await makeWorld({ cases: 3, verdict: (run, autoid) => (run < 2 && autoid !== autoidOf(0) ? 'fail' : 'pass'), inputs: () => (updated ? { changed: ['pack'] } : undefined),
    refuses: (agentType) => (silent && agentType === 'failure-attribution:failure-attributor' ? '合成：没有回答' : undefined) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  silent = false; updated = true;
  const begun = w.started.length, renewed = await w.run(startArgs());
  assert.equal(renewed.status, 'done', String(renewed.reason ?? ''));
  assert.ok(w.started.slice(begun).some((label) => label.startsWith('失败分析')), JSON.stringify(w.started.slice(begun)));
  assert.match(w.pipelineCalls.filter((call) => call.includes('task-brief.ts') && call.includes('--role write')).at(-1)!, /--prior-notes/);
});

// Matrix row 197: a launch with a newer pack renewed the compile at once while a batch of it was on the devices, and up to half an hour of their time was not used.
const beforeRenewal = (commands: string[]): string[] => { const all = shape(commands); return all.slice(0, all.indexOf('pipeline.ts renew')).filter((c) => c !== 'pipeline.ts checkpoint'); };
const writersBriefs = (calls: string[]): string[] => calls.filter((call) => call.includes('task-brief.ts') && call.includes('--role write'));

test('a pack published anew while a batch is on the devices: its job is waited for, what failed there is analysed and written again with its returns, and then the compile goes on', async () => {
  let updated = false;
  // Three batches of one case: the first is back, the second is on the devices when the first launch has used up its wait, the third is not merged yet.
  const w = await makeWorld({ cases: 3, batchSize: 1, verdict: (run) => (run === 2 ? 'fail' : 'pass'), slices: (run) => (run === 2 ? 14 : 0), inputs: () => (updated ? { changed: ['pack'] } : undefined) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  assert.deepEqual([existsSync('returns-1'), existsSync('returns-1-b2'), w.merges.size], [true, false, 2]);
  updated = true;
  const mark = w.commands.length, begun = w.started.length, briefs = w.pipelineCalls.length, lines = w.logs.length, done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  assertMatchesWorkflowCommands(w.commands);
  const second = w.commands.slice(mark), waited = second.find((c) => toolOf(c) === 'download-returns.ts')!;
  assert.deepEqual(beforeRenewal(second), ['pipeline.ts position', 'pipeline.ts inputs', 'download-returns.ts', 'download-returns.ts', 'download-returns.ts', 'pipeline.ts position', 'task-brief.ts', 'pipeline.ts note', 'pipeline.ts plan-fault']);
  assert.deepEqual([word(waited, '--run'), word(waited, '--out')], ['run_01mergemergemergemerge02', 'returns-1-b2']);
  assert.deepEqual(w.started.slice(begun).map((label) => label.split(' ').slice(0, 2).join(' ')), ['失败分析 01', '编写 01'], 'the two cases that did not fail go on with their plans');
  assert.match(writersBriefs(w.pipelineCalls.slice(briefs))[0]!, /--prior-returns returns-1-b2 --prior-notes notes/);
  assert.ok(w.logs.some((line) => /^编译工作流已更新；先等上一份测试执行的结果，再按更新后的继续。正在做测试执行：第 2 份/.test(line)), w.logs.join('\n'));
  // In a rehearsal with a real compile the screen went on saying that all 136 cases were at the devices, through 18 analyses and the renewal itself.
  const said = w.logs.slice(lines), over = said.findIndex((line) => line.startsWith('第 2 份的测试执行已结束：')), renewed = said.findIndex((line) => line.startsWith('编译工作流已更新：'));
  assert.ok(over > 0 && over < renewed && !said.slice(over, renewed + 1).some((line) => line.includes('正在做测试执行')), said.join('\n'));
});

test('what a launch with a newer pack finds of the batch that went to the devices: a job that ended meanwhile is collected, and one that gives nothing holds the renewal up for one command at most', async () => {
  const away = () => Promise.reject(new Error('合成：客户端停下了')), wait = (ended: string[]) => ({ code: SYSEXITS.EX_TEMPFAIL, output: '暂时不可用：合成：没有等到。\n' + JSON.stringify({ name: 'operations/device-run/' + MERGE_RUN, done: false, metadata: { schema: 'device-returns-operation@1', run: MERGE_RUN, ended }, error: { code: SYSEXITS.EX_TEMPFAIL, message: '合成：没有等到' } }) });
  // What reading the returns gives in the first launch and in the one with the newer pack; nothing is what the devices bring.
  const ways: Array<{ name: string; first?: () => Out | Promise<Out>; then?: () => Out; unsent?: true; reads: number; used?: true; said?: string; silent?: true }> = [
    { name: 'the job ended while nobody waited for it', first: away, reads: 1, used: true },
    { name: 'the Hub did not send it, and no launch has read that', first: away, unsent: true, reads: 1 },
    { name: 'the Hub did not send it, and a launch has stopped at that', unsent: true, reads: 0 },
    { name: 'the Hub made no job of it, and no launch has read that', first: away, then: () => wait([]), reads: 1, said: '合成：没有等到' },
    { name: 'the Hub made no job of it, and a launch has stopped at that', first: () => wait([]), reads: 1 },
    { name: 'the Hub does not know how the job ended', first: away, then: () => wait(['unknown']), reads: 1, said: '合成：没有等到' },
    { name: 'the list of its jobs cannot be read', first: away, then: () => ({ code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成：作业列表读不出来。' }), reads: 1, said: '暂时不可用：合成：作业列表读不出来。', silent: true },
    { name: 'the command ran into its limit', first: away, then: () => ({ code: 124, output: 'Command ended: timeout' }), reads: 1, said: 'Command ended: timeout', silent: true },
    { name: 'the command said nothing', first: away, then: () => ({ code: 1, output: '' }), reads: 1, said: '退出码 1' },
  ];
  for (const way of ways) {
    let updated = false;
    const w = await makeWorld({ cases: 2, verdict: (run, autoid) => (run === 1 && way.used && autoid === autoidOf(1) ? 'fail' : 'pass'), inputs: () => (updated ? { changed: ['pack'] } : undefined),
      unsent: () => (way.unsent && w.merges.size < 2 ? BASELINE_MISSING : undefined),
      intercept: (tool, argv) => (tool === 'download-returns.ts' && argv[argv.indexOf('--run') + 1] === MERGE_RUN ? (updated ? way.then : way.first)?.() : undefined) });
    assert.equal((await w.run(startArgs())).status, 'stopped', way.name);
    updated = true;
    // No answer says nothing of the batch, which may be on the devices: the launch stops once, and the next one asks again.
    if (way.silent) { const asked = await w.run(startArgs()); assert.deepEqual([asked.status, readJson('pipeline.json').renewed], ['stopped', undefined], way.name); assert.match(String(asked.reason), /下次启动会再问一次这份测试执行的结果。还没有回答，就不再等，这一份里的用例重新执行。/); }
    const mark = w.commands.length, begun = w.started.length, sent = w.resubmits.length, done = await w.run(startArgs());
    assert.equal(done.status, 'done', way.name + ': ' + String(done.reason));
    const analysed = way.used ? ['task-brief.ts', 'pipeline.ts note', 'pipeline.ts plan-fault'] : [];
    assert.deepEqual(beforeRenewal(w.commands.slice(mark)), ['pipeline.ts position', 'pipeline.ts inputs', ...(way.reads ? ['download-returns.ts', 'pipeline.ts position'] : []), ...analysed], way.name);
    assert.deepEqual(w.started.slice(begun).filter((label) => label.startsWith('编写 ')).map((label) => label.slice(0, 5)), way.used ? ['编写 01'] : [], way.name);
    assert.equal(w.resubmits.length, sent, way.name + ': the renewal hands nothing of the old round in again');
    assert.equal(w.logs.filter((line) => line.startsWith(NOT_WAITED_FOR)).length, way.said === undefined ? 0 : 1, way.name);
  }
});

test('one read that fails after a launch with a newer pack has seen the job at work gives no batch up: the launch stops, and the next one collects what the devices brought', async () => {
  const outage = { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：Hub 不可达（ECONNREFUSED），已等待 60 秒并尝试 9 次仍未恢复。请待 Hub 恢复后重试。' };
  let launch = 1, reads = 0;
  const w = await makeWorld({ cases: 2, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(1) ? 'fail' : 'pass'), slices: (run) => (run === 1 ? 16 : 0), inputs: () => (launch > 1 && !readJson('pipeline.json').renewed ? { changed: ['pack'] } : undefined),
    intercept: (tool) => (tool === 'download-returns.ts' && launch === 2 && ++reads === 3 ? outage : undefined) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  launch = 2;
  const second = await w.run(startArgs());
  assert.deepEqual([second.status, readJson('pipeline.json').renewed, w.logs.some((line) => line.includes('不再等'))], ['stopped', undefined, false], String(second.reason));
  launch = 3;
  const third = await w.run(startArgs());
  assert.deepEqual([third.status, readJson('pipeline.json').renewed, existsSync(join('returns-1', 'index.json'))], ['done', 1, true], String(third.reason));
});

test('while the job is known to be at work the compile is not renewed without it: the launch stops as any launch does at the end of its wait, when the Hub no longer answers and when the client does not run the command, and the next one waits on', async () => {
  const outage = { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成：Hub 没有应答。\n' + JSON.stringify({ name: 'operations/device-run/' + MERGE_RUN, done: false, metadata: { schema: 'device-returns-operation@1', run: MERGE_RUN, ended: ['running'] }, error: { code: SYSEXITS.EX_UNAVAILABLE, message: '合成：Hub 没有应答' } }) };
  const ways: Array<[string, (() => Out | Promise<Out>) | undefined, number, string, string]> = [
    ['the wait of the launch is used up', undefined, 12, 'still_running', 'had not ended after 84 minutes'],
    ['the Hub no longer answers', () => outage, 1, 'hub_silent', '合成：Hub 没有应答。'],
    ['the client did not run the command', () => Promise.reject(new Error('合成：这条命令没有运行')), 1, 'not_run', '合成：这条命令没有运行'],
  ];
  for (const [name, answer, reads, kind, said] of ways) {
    let launch = 1;
    const w = await makeWorld({ cases: 2, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(1) ? 'fail' : 'pass'), slices: (run) => (run === 1 ? 13 + (answer ? 0 : 12) : 0), inputs: () => (launch > 1 ? { changed: ['pack'] } : undefined), intercept: (tool) => (tool === 'download-returns.ts' && launch === 2 ? answer?.() : undefined) });
    assert.equal((await w.run(startArgs())).status, 'stopped', name);
    launch = 2;
    let mark = w.commands.length;
    const stopped = await w.run(startArgs());
    assertStopped(stopped, kind, said, name);
    assert.deepEqual([ranTool(w.commands.slice(mark), 'download-returns.ts'), shape(w.commands.slice(mark)).includes('pipeline.ts renew'), readJson('pipeline.json').renewed], [reads, false, undefined], name);
    launch = 3; mark = w.commands.length;
    const done = await w.run(startArgs());
    assert.equal(done.status, 'done', name + ': ' + String(done.reason));
    assert.deepEqual(beforeRenewal(w.commands.slice(mark)).slice(-5), ['download-returns.ts', 'pipeline.ts position', 'task-brief.ts', 'pipeline.ts note', 'pipeline.ts plan-fault'], name);
  }
});

// The Hub shows a job that it lost sight of, as after a restart of its own, as running until an administrator takes it up.
test('a job that never comes to its end stops one launch with a newer pack at the end of its wait; the next one that has waited as long goes on without it', async () => {
  let launch = 1;
  const running = { code: SYSEXITS.EX_TEMPFAIL, output: JSON.stringify({ name: 'operations/device-run/' + MERGE_RUN, done: false, metadata: { schema: 'device-returns-operation@1', run: MERGE_RUN, ended: ['running'] }, error: { code: SYSEXITS.EX_TEMPFAIL, message: '合成：还没有结束' } }) };
  const w = await makeWorld({ cases: 2, inputs: () => (launch > 1 ? { changed: ['pack'] } : undefined), intercept: (tool, argv) => (tool === 'download-returns.ts' && argv[argv.indexOf('--run') + 1] === MERGE_RUN ? running : undefined) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  launch = 2;
  const stopped = await w.run(startArgs());
  assertStopped(stopped, 'still_running', 'had not ended after 84 minutes');
  assert.equal(readJson('pipeline.json').renewed, undefined);
  const mark = w.commands.length, done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  assert.equal(beforeRenewal(w.commands.slice(mark)).filter((c) => c === 'download-returns.ts').length, 12);
  assert.ok(w.logs.some((line) => line.startsWith(NOT_WAITED_FOR)), w.logs.join('\n'));
  assert.equal(readJson('pipeline.json').renewed, 1);
});

test('a launch that ended while the plans of a merge were handed in left a job without a merge record: a launch with a newer pack waits for that one too', async () => {
  let updated = false;
  const w = await makeWorld({ cases: 2, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(1) ? 'fail' : 'pass'), slices: (run) => (run === 1 ? 1 : 0), inputs: () => (updated ? { changed: ['pack'] } : undefined),
    intercept: (tool, _argv, count) => (tool === 'open-merge.ts' && count === 4 ? { code: SYSEXITS.EX_SOFTWARE, output: '暂时不可用：断连' } : undefined) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  assert.deepEqual([readJson('merge-1/merge-state.json').merge_run, existsSync('merge-1/open-merge.json')], [MERGE_RUN, false]);
  updated = true;
  const mark = w.commands.length, briefs = w.pipelineCalls.length, done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  const second = w.commands.slice(mark);
  assert.deepEqual(beforeRenewal(second), ['pipeline.ts position', 'pipeline.ts inputs', 'download-returns.ts', 'download-returns.ts', 'pipeline.ts position', 'task-brief.ts', 'pipeline.ts note', 'pipeline.ts plan-fault']);
  assert.equal(word(second.find((c) => toolOf(c) === 'download-returns.ts')!, '--run'), MERGE_RUN);
  assert.match(writersBriefs(w.pipelineCalls.slice(briefs))[0]!, /--prior-returns returns-1 --prior-notes notes/);
});

test('a launch with a newer pack that ends at any command before the compile is renewed is followed by one that goes on from there, and the batch is collected once', async () => {
  const ends: string[] = [];
  for (let at = 1; ends.at(-1) !== 'pipeline.ts renew'; at++) {
    let launch = 1, seen = 0;
    const w = await makeWorld({ cases: 2, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(1) ? 'fail' : 'pass'), slices: (run) => (run === 1 ? 13 : 0), inputs: () => (launch > 1 ? { changed: ['pack'] } : undefined),
      intercept: (tool, argv) => { if (launch !== 2 || ++seen < at) return undefined; ends[at - 1] ??= tool + (tool === 'pipeline.ts' ? ' ' + argv[0] : ''); return Promise.reject(new Error('合成：客户端停下了')); } });
    assert.equal((await w.run(startArgs())).status, 'stopped');
    launch = 2;
    const second = await w.run(startArgs()), said = 'ended at ' + at + ', ' + ends[at - 1];
    // A question the Hub was not asked is no answer that something changed: the launch goes on with the round and stops at the next command.
    assert.equal(second.status, 'stopped', said);
    launch = 3;
    const briefs = w.pipelineCalls.length, done = await w.run(startArgs());
    assert.equal(done.status, 'done', said + ': ' + String(done.reason));
    // The case that had passed is not in the round of the other one: both are in the run for delivery.
    assert.deepEqual([existsSync('returns-1'), existsSync('returns-2'), w.deviceRuns.n, readJson('pipeline.json').renewed], [true, false, 3, 1], said);
    assert.match(writersBriefs(w.pipelineCalls.slice(briefs))[0]!, /--prior-returns returns-1 --prior-notes notes/, said);
  }
  assert.deepEqual(ends, ['pipeline.ts position', 'pipeline.ts inputs', 'download-returns.ts', 'download-returns.ts', 'pipeline.ts position', 'task-brief.ts', 'pipeline.ts note', 'pipeline.ts plan-fault', 'pipeline.ts renew']);
});

test('a user who stops the compile while a launch with a newer pack waits for the devices gets the answer of any stop: the job on the devices is named, the booking stays, and nothing was renewed', async (t) => {
  const run = 'run_01mrg000000000000000000000', job = 'e'.repeat(64);
  let ended: string | null = null, launch = 1;
  const hub = await bookingHub(t, (asked) => (asked === run ? [{ job, verification_run: run, plan_run: 'run_01p00000000000000000000000', items: [autoidOf(0)], sha256: '1'.repeat(64), frozen: false, outcome: 'effective', ended, rows: null }] : []));
  const w = await makeWorld({ cases: 1, hubUrl: hub.url, slices: 30, inputs: () => (launch > 1 ? { changed: ['pack'] } : undefined), intercept: (tool, _argv, count) => (tool === 'download-returns.ts' && count > 14 ? Promise.reject(new Error('合成：客户端停下了')) : undefined) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  // The run of the merge as the Hub numbers one: the numbers of the bench are shorter.
  writeFileSync(join('merge-1', 'open-merge.json'), JSON.stringify({ ...readJson(join('merge-1', 'open-merge.json')), merge_run: run })); w.merges.set(run, w.merges.get(MERGE_RUN)!);
  launch = 2;
  assert.equal((await w.run(startArgs())).status, 'stopped');
  assert.equal(shape(w.commands).includes('pipeline.ts renew'), false);
  const stopped = await w.run(startArgs({ stop: true }));
  assertMatchesWorkflowCommands(w.commands);
  assert.deepEqual([stopped.status, stopped.stopped_by_user, stopped.active_remote_jobs, stopped.environment_released, hub.released], ['stopped', true, [{ run, job, items: [autoidOf(0)] }], false, []]);
  assert.match(String(stopped.reason), /^已按您的要求停下编译，停在脚本编写完成以后。共 1 条用例：用例重组做完 1 条，自动化用例写好 1 条，还没有用例通过，还有 1 条没有做完。设备上还有 1 个测试执行没有做完。/);
  ended = 'done';
  const idle = await w.run(startArgs({ stop: true }));
  assert.deepEqual([idle.active_remote_jobs, idle.environment_released, hub.released], [[], true, [BOOKING]]);
  assert.match(String(idle.reason), /设备上没有正在做的测试执行。测试环境的预订已释放。$/);
});

// Until 3.43.2 a stop said at which step the compile stood, and nothing of its cases.
test('a stop, by an error or by the user, says how far the compile is: how many cases have passed, how many are out, and what all of them have to do yet', async (t) => {
  const hub = await bookingHub(t);
  // Case 0 has passed, case 1 is out for a conflict, and the two others are to be written once more when the Hub does not answer.
  let down = false;
  const w = await conflicting(t, [1], { cases: 4, hubUrl: hub.url, verdict: (_run, autoid, plan) => (autoid === autoidOf(0) || autoid === autoidOf(3) && plan.includes('written again 4') ? 'pass' : 'fail'), intercept: (tool, argv) => (down && tool === 'pipeline.ts' && argv[0] === 'rework' ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成的停机' } : undefined), handedIn: () => { if (w.merges.size === 3) down = true; } });
  const stopped = await w.run(startArgs());
  assertStopped(stopped, 'hub_silent');
  const asked = await w.run(startArgs({ stop: true }));
  assert.deepEqual([stopped, asked].map(({ reason }) => /停在([^，。]+)[，。](共 .*? 条用例：[^。]*。)/.exec(String(reason))?.slice(1)), [['失败分析', '共 4 条用例：用例重组做完 4 条，自动化用例写好 3 条，已经通过 1 条，不再编译 1 条，还有 2 条没有做完。'], ['失败分析', '共 4 条用例：用例重组做完 4 条，自动化用例写好 3 条，已经通过 1 条，不再编译 1 条，还有 2 条没有做完。']]);
  // The user has decided on it since: it waits for nobody, and the next launch goes on with it.
  decide({ 1: DECISION });
  assert.match(String((await w.run(startArgs({ stop: true }))).reason), /共 4 条用例：用例重组做完 [34] 条，自动化用例写好 3 条，已经通过 1 条，还有 3 条没有做完。/);

  // Each case has passed or used up its rounds, and the run of all of them does not reach the devices.
  const whole = await makeWorld({ cases: 4, batchSize: 2, hubUrl: hub.url, whole: (batches) => ({ workbooks: [{ batches, seconds: 1200 }], apart: {} }), verdict: (_run, autoid) => (autoid === autoidOf(1) ? 'fail' : 'pass'), unsent: (_n, cases) => (cases.length === 3 ? BASELINE_MISSING : undefined) });
  assert.match(String((await whole.run(startArgs())).reason), /停在测试执行，共 4 条用例：已经通过 3 条，不再编译 1 条；全部用例合在一起的测试执行还没有通过。$/);
  assert.match(String((await whole.run(startArgs({ stop: true }))).reason), /停在测试执行。共 4 条用例：已经通过 3 条，不再编译 1 条；全部用例合在一起的测试执行还没有通过。没能向 Hub 查清/);
});

// On 2026-12-23 the third batch of a real compile was handed in for the check of its workbook, and the function that builds what is checked broke for all 24 cases. The flow took that for a refusal of every
// one of them, left them out and went on with the other 51.
const stages = () => (readJson('pipeline.json').cases as Array<{ stage: string }>).map((c) => c.stage);
const inPipeline = (commands: readonly string[], subcommand: string) => commands.filter((c) => shape([c])[0] === 'pipeline.ts ' + subcommand);
/** A delivery that tells a case the pipeline has left out as one that did not run, as the real one does. */
const delivers: Options = { assemble: ({ words }) => { const at = (name: string) => words[words.indexOf(name) + 1]!; return { code: 0, out: JSON.stringify({ out: at('--out'), totals: {}, files: {}, hints: [], reply: '合成回复', message: '合成交付', cases: readJson(at('--state')).cases.map((c: { autoid: string; stage: string }) => ({ autoid: c.autoid, status: c.stage === 'excluded' ? 'unrun' : 'accepted' })) }) }; } };
const merged = (w: Awaited<ReturnType<typeof makeWorld>>) => (w.delivered.at(-1)!.words[w.delivered.at(-1)!.words.indexOf('--runs') + 1]!).split(',').map((run) => w.merges.get(run)!.cases.map((id) => Number(id.slice(-4)) - 1000));

test('a batch the Hub gives no judgement of is handed in once more after a pause, and is then taken apart: no case leaves, no run is opened anew, and nothing that ran runs again', async () => {
  const third = [8, 9, 10, 11].map(autoidOf);
  const w = await makeWorld({ cases: 14, batchSize: 4, unjudged: ({ cases, stage }) => (stage === 'merge' && cases.length > 2 && cases.some((id) => third.includes(id)) ? cases : undefined) }), done = await w.run(startArgs());
  assertMatchesWorkflowCommands(w.commands);
  assert.deepEqual([done.status, stages().every((stage) => stage === 'ready'), done.excluded], ['done', true, []], String(done.reason ?? ''));
  assert.deepEqual(w.commands.filter((c) => toolOf(c) === 'open-merge.ts' && c.includes('--after-sec')).map((c) => [word(c, '--batch'), word(c, '--out'), word(c, '--after-sec')]), [['3', 'merge-1-b3', '120']]);
  assert.ok(w.logs.includes('正在等 2 分钟，然后请 Hub 再检查一次第 3 份：4 条自动化用例这次没有检查结论'), w.logs.join('\n'));
  assert.ok(w.logs.some((line) => line.startsWith('Hub 两次都没有给出第 3 份的检查结论，分成第 5 份（2 条）和第 6 份（2 条）分别检查。')), w.logs.join('\n'));
  // The batches that are left come before the parts of the one that made trouble, and every workbook ran once.
  assert.deepEqual(merged(w).sort((a, b) => a[0]! - b[0]!), [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9], [10, 11], [12, 13]]);
  assert.deepEqual([w.deviceRuns.n, w.pipelineCalls.filter((call) => call.includes('/open-compile.ts ')).length, ['returns-1-b4', 'returns-1-b5', 'returns-1-b6'].every((dir) => existsSync(dir))], [5, 0, true]);
  assert.deepEqual([inPipeline(w.commands, 'reopen').length, inPipeline(w.commands, 'stop-case').length, inPipeline(w.commands, 'apart').length], [0, 0, 1]);
});

test('a part the Hub gives no judgement of is taken apart again, down to the case it cannot judge: that one waits, is named with the words of the Hub, and is handed in again when the others have ended and at the next launch', async () => {
  const bad = autoidOf(2);
  let hubJudges = false;
  const handedIn: number[][] = [];
  const w = await makeWorld({ cases: 5, batchSize: 4, ...delivers, unjudged: ({ cases, stage }) => { if (stage !== 'merge') return undefined; handedIn.push(cases.map((id) => Number(id.slice(-4)) - 1000)); return !hubJudges && cases.includes(bad) ? cases : undefined; } });
  const first = await w.run(startArgs());
  assertMatchesWorkflowCommands(w.commands);
  assert.equal(first.status, 'done', String(first.reason ?? ''));
  // The second batch goes between, and the case is in no merge with others after it was found. It has its two hand-ins again at the end.
  assert.deepEqual(handedIn, [[0, 1, 2, 3], [0, 1, 2, 3], [4], [0, 1], [2, 3], [2, 3], [2], [2], [3], [2], [2]]);
  assert.deepEqual([stages(), w.deviceRuns.n, merged(w).flat().sort()], [['ready', 'ready', 'excluded', 'ready', 'ready'], 3, [0, 1, 3, 4]]);
  assert.deepEqual((first.excluded as Array<{ autoid: string; kind: string; said: string; reason: string }>).map(({ autoid, kind, said, reason }) => [autoid, kind, said, reason]), [[bad, 'hub_unjudged', UNJUDGED, `写好的自动化用例交给 Hub 检查，没有得到结论（Hub 的答复：${UNJUDGED}）`]]);
  assert.equal(existsSync(join('cases', '02', 'ready', '02.json')), true);

  hubJudges = true;
  const mark = w.commands.length, writers = w.started.length, second = await w.run(startArgs({ booking: 'run_01otherbookingother000', booking_acquired: true })), ran = w.commands.slice(mark);
  assertMatchesWorkflowCommands(ran);
  assert.deepEqual([second.status, stages(), second.excluded, w.started.length - writers], ['done', Array(5).fill('ready'), [], 0], String(second.reason ?? ''));
  assert.deepEqual([w.deviceRuns.n, w.merges.get([...w.merges.keys()].at(-1)!)!.cases], [4, [bad]], 'only the case that waited runs');
  assert.deepEqual([...inPipeline(ran, 'rebook').map((c) => [word(c, '--booking'), word(c, '--booking-acquired')]), ...inPipeline(ran, 'reopen').map((c) => word(c, '--waiting'))], [['run_01otherbookingother000', 'yes'], 'yes']);
  assert.ok(w.pipelineCalls.findLast((call) => call.includes('/open-compile.ts '))!.includes('--booking run_01otherbookingother000 --booking-acquired yes'), 'the run for it is opened under the booking of this launch');
  assert.equal(merged(w).flat().length, 5);
});

test('of a batch of which the Hub judged some cases, those go on together; a case it judged against is written again, and one it only did not judge is not', async () => {
  // At the check of the plans the Hub judges two of the four, whatever is in the hand-in beside them, and each of the others alone.
  const w = await makeWorld({ cases: 4, unjudged: ({ cases, stage }) => (stage === 'plan' && cases.length > 1 ? cases.filter((id) => [autoidOf(1), autoidOf(3)].includes(id)) : undefined) }), done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  assert.deepEqual([merged(w).sort((a, b) => a[0]! - b[0]!), w.deviceRuns.n, stages()], [[[0, 2], [1], [3]], 3, Array(4).fill('ready')]);

  const refused = [{ item: 'doc:00', requirement: 'commands_known', words: REFUSED_WORDS, english: REFUSED_ENGLISH }];
  const against = await makeWorld({ cases: 3, ...delivers, refuse: (n) => (n === 1 ? { kind: 'merge', cases: refused } : undefined) }), left = await against.run(startArgs());
  assert.deepEqual([left.status, stages(), left.excluded, [0, 1, 2].map((n) => writersOf(against, n).length)], ['done', ['ready', 'ready', 'ready'], [], [2, 1, 1]], String(left.reason ?? ''));
});

// The rest of the round has a run of its own then, without the case that failed. Every launch asked for a merge of that run, which had no plan left, and none got to the failure.
test('a round whose last cases the Hub refuses after it was opened anew ends with the case that had failed in it before, which is written again', async () => {
  const refused = (n: number) => ({ kind: 'merge' as const, cases: [{ item: 'doc:0' + n, requirement: 'commands_known', words: REFUSED_WORDS, english: REFUSED_ENGLISH }] });
  const w = await makeWorld({ cases: 3, batchSize: 1, ...delivers, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(0) ? 'fail' : 'pass'), refuse: (n) => (n === 2 ? refused(1) : n === 3 ? refused(2) : undefined) }), done = await w.run(startArgs());
  assert.deepEqual([done.status, stages(), merged(w), w.deviceRuns.n], ['done', ['ready', 'ready', 'ready'], [[0], [0], [1], [2]], 4], String(done.reason ?? ''));
  assert.deepEqual([[0, 1, 2].map((n) => [caseOf(n).device_rounds, caseOf(n).unwritten_rounds]), inPipeline(w.commands, 'rework').length], [[[1, undefined], [undefined, 1], [undefined, 1]], 1], 'one round for the three of them, in which each workbook passed as a whole');
});

// Such a round is over, whatever became of the merge of its last cases. Each of the three steps that asked what was left of it had an answer of its own, and every launch stopped at the same place.
test('a round whose cases have all been on the devices while others were written ends, whether what is left of it rests since a renewal, gets no judgement of the Hub or is sent late', async () => {
  const early: Options = { batchSize: 1, meanwhile: true, attributor: () => ({ judged: '未通过', cause: '合成', remedy: '合成', evidence: LOG_LINE, attribution: 'producer_error' }) };
  const until = async (there: () => boolean): Promise<void> => { for (let n = 0; n < 2000 && !there(); n++) await new Promise((resolve) => setTimeout(resolve, 5)); };
  const kept = () => readJson('pipeline.json').cases as Array<{ stage: string; stop_kind?: string; excluded?: string; prior?: unknown[] }>;

  // Case 0 passed before the renewal, and its audit is open while the batch of case 1, the only one of the round, fails on the device.
  let updated = false;
  const rests = await makeWorld({ cases: 2, ...early, verdict: (run, autoid) => (autoid === autoidOf(1) && run <= 4 ? 'fail' : 'pass'), inputs: () => (updated ? { changed: ['pack'] } : undefined), stripped: (autoid) => updated && autoid === autoidOf(0),
    ends: async (label) => { if (label.startsWith('审计 00')) { await until(() => existsSync(join('renew-1', 'returns-1-b2', 'index.json'))); writeFileSync(join('cases', '00', 'audit', '00.1.verdict.json'), '{}'); } return true; },
    gate: (tool, args) => { if (tool === 'fidelity-brief.ts' && updated && args.join('/').includes('/00/')) writeFileSync(join(args[args.indexOf('--out') + 1]!, '00.1.brief.json'), '{}'); return undefined; },
    intercept: (tool, argv) => (tool === 'pipeline.ts' && argv[0] === 'rework' && !updated ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成的停下' } : undefined) });
  assert.equal((await rests.run(startArgs())).status, 'stopped');
  updated = true;
  const rested = await rests.run(startArgs());
  assert.deepEqual([rested.status, kept().map((c) => c.stage)], ['done', ['ready', 'ready']], String(rested.reason ?? ''));

  // Case 1 fails in its batch while case 0 is written, and the audit sends case 2 back. The run opened anew has case 0 alone, which the Hub gives no judgement of, or refuses to send, until the round is over.
  for (const way of ['no judgement', 'not sent'] as const) {
    let failed = false, launch = 1;
    const w = await makeWorld({ cases: 3, ...early, ...delivers, verdict: (_run, autoid) => { if (autoid !== autoidOf(1) || failed) return 'pass'; failed = true; return 'fail'; }, gate: auditor((k, n) => k === '02' && n <= 2),
      ends: async (label, start) => { if (label.startsWith('编写 00') && start === 1) await until(() => existsSync(join('returns-1-b2', 'index.json'))); return true; },
      ...(way === 'not sent' ? { unsent: () => (failed && launch < 3 ? BASELINE_MISSING : undefined) } : { unjudged: ({ cases }) => (cases.includes(autoidOf(0)) && !existsSync('rework-2') ? cases : undefined) }) });
    let ended = await w.run(startArgs());
    if (way === 'not sent') { assertNotSent(ended, 3); launch = 2; assertNotSent(await w.run(startArgs()), 1); launch = 3; ended = await w.run(startArgs()); }
    assert.equal(ended.status, 'done', `${way}: ${ended.reason}`);
    // The one that failed has its rework, and the one that was sent back its next round. The one that was not judged is taken up again when they have ended, and the one that was not sent goes to the devices as soon as it can.
    assert.deepEqual(kept().map((c) => [c.stage, c.prior?.length ?? 0]), [['ready', 0], ['ready', 1], ['ready', 0]], way);
  }
});

test('a compile of which the Hub judges nothing stops with what the Hub said and keeps its booking; the next launch hands the same plans in again', async () => {
  let hubJudges = false;
  const w = await makeWorld({ cases: 1, unjudged: ({ cases }) => (hubJudges ? undefined : cases) }), stopped = await w.run(startArgs());
  assertStopped(stopped, 'nothing_yet', UNJUDGED);
  assert.deepEqual([/，1 条没有得到回答或者检查结论。/.test(String(stopped.reason)), inPipeline(w.commands, 'stop').length], [true, 0], String(stopped.reason));
  hubJudges = true;
  const writers = w.started.length, done = await w.run(startArgs());
  assert.deepEqual([done.status, stages(), w.started.length - writers, w.deviceRuns.n], ['done', ['ready'], 0, 1], String(done.reason ?? ''));

  // A check that is broken for every case is asked about until a second case alone is not judged, and once more when the cases are taken up: down to each of the eight it would be sixty hand-ins.
  const asked: number[] = [], broken = await makeWorld({ cases: 8, unjudged: ({ cases, stage }) => (stage === 'merge' ? (asked.push(cases.length), cases) : undefined) });
  assert.deepEqual([(await broken.run(startArgs())).status, stages(), broken.deviceRuns.n], ['stopped', Array(8).fill('excluded'), 0]);
  const pass = [8, 8, 4, 4, 4, 4, 1, 1, 3, 3, 1, 1];
  assert.deepEqual(asked, [...pass, ...pass]);
});

test('a run for the cases that wait which cannot be opened holds nothing back: the others are delivered, and the log says why', async () => {
  const w = await makeWorld({ cases: 2, ...delivers, unjudged: ({ cases, stage }) => (stage === 'merge' && cases.includes(autoidOf(1)) ? cases : undefined), gate: (tool) => (tool === 'open-compile.ts' ? { code: SYSEXITS.EX_DATAERR, stdout: '', stderr: '参数无效：合成：预订已经释放。换一个预订后重试。\n', failure: { kind: 'booking_over' } } : undefined) }), done = await w.run(startArgs());
  assert.deepEqual([done.status, stages(), (done.excluded as unknown[]).length], ['done', ['ready', 'excluded'], 1], String(done.reason ?? ''));
  assert.ok(w.logs.some((line) => line.startsWith('先放下的 1 条这次没有处理（测试环境的预订已经到期或者释放），下次启动编译时再处理')), w.logs.join('\n'));
});

const nameOf = (label: string): string => label.split(' ').slice(0, 2).join(' ');
/** To people an audit is 审核. */
const spoken = (name: string): string => name.replace('审计', '审核');
/** The subagents that are named bring no answer the first times they are sent for, as often as is said. `sent`: every subagent, with the round it was sent for in. */
const unanswering = (times: Record<string, number>): { sent: string[]; options: Options } => {
  const sent: string[] = [], seen = new Map<string, number>();
  const answers = (name: string): boolean => { sent.push(dirname(readJson('pipeline.json').plan_dir) + ' ' + name); const n = (seen.get(name) ?? 0) + 1; seen.set(name, n); return n > (times[name] ?? 0); };
  return { sent, options: { ...auditDue, ends: (label) => { const answered = answers(nameOf(label)); if (answered && label.startsWith('审计')) verdict(label); return answered; }, attributor: ({ autoid }) => (answers('失败分析 0' + numbersOf([autoid])[0]) ? undefined : null) } };
};
const twice = (sent: readonly string[]): string[] => sent.filter((one, n) => sent.indexOf(one) !== n);

// Decision 388. In the stored runs of December 2026 19 audits and 16 recompositions ended because the model service failed or refused, and their cases left the compile, some with a finished plan (matrix row
// 381). Circle sends a request to the model again, so nobody is sent for the same task again here; what must not come back is that the case is lost by it.
test('a recomposer, a writer, an auditor and an analyst whose call brings no answer, each alone and all at once: nobody is sent for twice in a round, the others go on, every case is delivered in the same launch with its rounds, and the user is told of which cases it was', async () => {
  const each = ['重组 01', '编写 02', '审计 03', '失败分析 04'];
  for (const names of [...each.map((name) => [name]), each]) {
    const { sent, options } = unanswering(Object.fromEntries(names.map((name) => [name, 1])));
    const w = await makeWorld({ cases: 6, ...delivers, ...options, verdict: (run, autoid) => (run === 1 && [autoidOf(0), autoidOf(4)].includes(autoid) ? 'fail' : 'pass') }), done = await w.run(startArgs()), said = names.join('、');
    assertMatchesWorkflowCommands(w.commands);
    assert.deepEqual([done.status, stages(), done.excluded, [...new Set(merged(w).flat())].sort()], ['done', Array(6).fill('ready'), [], [0, 1, 2, 3, 4, 5]], said + ': ' + String(done.reason ?? ''));
    assert.deepEqual(twice(sent), [], said);
    const count = (name: string): number => sent.filter((one) => one.endsWith(' ' + name)).length;
    assert.deepEqual(each.map(count), each.map((name) => (names.includes(name) && !name.startsWith('失败分析') ? 2 : 1)), said + ': once in its round and once after it, and an analysis is not made up for');
    // The first workbook has whoever was ready. A case without its record or its plan goes along with what failed, and a finished plan that waits for its audit runs by itself when the others have passed.
    const waited = (...kinds: string[]): string[] => names.filter((name) => kinds.some((kind) => name.startsWith(kind))).map((name) => name.slice(-1)), along = waited('重组', '编写'), alone = waited('审计');
    assert.deepEqual(workbooks(w).slice(0, 2), [['0', '1', '2', '3', '4', '5'].filter((k) => !along.includes(k) && !alone.includes(k)), ['0', '4', ...along].sort()].map((cases) => cases.join('')), said);
    assert.equal(workbooks(w).some((cases) => cases === alone.join('')), alone.length > 0, said + ': ' + workbooks(w).join(', '));
    for (const n of [1, 2, 3]) { const { device_rounds, audit_rounds, unwritten_rounds, stop_kind } = caseOf(n); assert.deepEqual([device_rounds, audit_rounds, unwritten_rounds, stop_kind], [undefined, undefined, undefined, undefined], said); }
    // The writer of the case without an analysis is given the run it failed in, and is told of no analysis.
    const rework = writersOf(w, 4)[1]!;
    assert.match(rework, /--round 2 .*Its last run on the devices did not pass/, said); assert.equal(/--prior-notes/.test(rework), !names.includes('失败分析 04'), said); assert.doesNotMatch(rework, /analysis/, said);
    assert.ok(String(done.reply).endsWith(lostSubagents(names.map((name) => `${titleOf(name.split(' ')[0]!)} 1 个`), names.map((name) => Number(name.slice(-1))))), String(done.reply));
    for (const name of names) assert.ok(w.logs.some((line) => line.includes(casesNamed(Number(name.slice(-1))) + ' 的') && line.includes('没有得到回答')), w.logs.join('\n'));
  }
});

test('the last batch of a compile is not lost by a call that brings no answer, whoever it was for, and the batches before it neither wait for it nor run again; where all of them bring none, it is taken up all the same', async () => {
  // The third batch has one case. `meanwhile`: a batch whose cases are all done goes to the devices while others are still written.
  for (const meanwhile of [undefined, true] as const) for (const names of [['重组 04'], ['编写 04'], ['审计 04'], ['编写 03', '编写 04']]) {
    const { sent, options } = unanswering(Object.fromEntries(names.map((name) => [name, 1]))), said = names.join('、') + (meanwhile ? ', early batches' : '');
    const w = await makeWorld({ cases: 5, batchSize: 2, ...delivers, ...options, ...(meanwhile ? { meanwhile } : {}) }), done = await w.run(startArgs());
    assert.deepEqual([done.status, stages(), done.excluded, twice(sent)], ['done', Array(5).fill('ready'), [], []], said + ': ' + String(done.reason ?? ''));
    // Each case is in one workbook, which ran once.
    assert.deepEqual([merged(w).flat().sort(), workbooks(w).join('').split('').sort().join(''), w.deviceRuns.n], [[0, 1, 2, 3, 4], '01234', workbooks(w).length], said + ': ' + workbooks(w).join(', '));
    assert.ok(workbooks(w).indexOf('01') < workbooks(w).findIndex((cases) => cases.includes('4')), said);
  }
});

test('a model service that answers nobody stops the launch and takes no case out of the compile, also where it fails in the middle of a round; each launch sends for each case once', async () => {
  let down = true;
  const w = await makeWorld({ cases: 8, refuses: () => (down ? '合成：模型服务没有应答' : undefined) }), first = await w.run(startArgs());
  assertStopped(first, 'model_silent', /^The call of the recomposer of the case \d+ ended: 合成：模型服务没有应答$/); assert.match(String(first.reason), /连续 6 个子代理/);
  assert.equal(w.logs.filter(unansweredLine).length, 6);
  assert.deepEqual([stages(), inPipeline(w.commands, 'stop-case').length], [[...Array(6).fill('recomposing'), 'queued', 'queued'], 0]);
  // Two cases have not had their turn. The six bring no answer again and leave them their places, and with nothing to go on with it stops again. All eight wait, and none has left.
  const second = await w.run(startArgs());
  assertStopped(second, 'nothing_yet', /\. The call of the recomposer of the case \d+ ended: 合成：模型服务没有应答$/); assert.match(String(second.reason), /，8 条没有得到回答或者检查结论。/);
  assert.deepEqual([stages(), w.logs.filter(unansweredLine).length, inPipeline(w.commands, 'stop').length], [Array(8).fill('excluded'), 6 + 8, 0]);
  down = false;
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, stages()], ['done', Array(8).fill('ready')], String(done.reason ?? ''));

  // It answers up to some stage and fails when all are at that one: what was answered before says nothing of that, and there is nothing else to go on with. The cases stay at their stage, and the next launch
  // sends for them there with the same task.
  for (const [kind, stage, writers] of [['编写', 'writing', 2], ['审计', 'auditing', 1]] as const) for (const cases of [1, 3]) {
    let asked = 0, broken = true;
    const later: World = await makeWorld({ cases, ...auditDue, ends: async (label) => {
      if (broken && label.startsWith(kind)) { while (labelsOf(later, kind) < cases) await new Promise((done) => setTimeout(done, 1)); asked++; return false; }
      if (label.startsWith('审计')) verdict(label);
      return true;
    } }), stopped = await later.run(startArgs());
    assertStopped(stopped, cases > 1 ? 'model_silent' : 'case_silent', noAnswer(kind));
    assert.ok(String(stopped.reason).includes(cases > 1 ? `连续 ${cases} 个子代理` : casesNamed(0)), String(stopped.reason));
    assert.deepEqual([stages(), asked, inPipeline(later.commands, 'stop-case').length], [Array(cases).fill(stage), cases, 0]);
    broken = false;
    assert.equal((await later.run(startArgs())).status, 'done');
    assert.deepEqual([stages(), Array.from({ length: cases }, (_, n) => writersOf(later, n).length)], [Array(cases).fill('ready'), Array(cases).fill(1)], 'a finished plan is audited, not written again');
    assert.deepEqual([labelsOf(later, '编写'), workbooks(later)], [writers * cases, [Array.from({ length: cases }, (_, n) => n).join('')]]);
  }
});

// One call says nothing of the service: at the end of a round it stops no launch that has something else to go on with, also where the launch sent for nobody else.
test('a launch that finds one case at work and brings no answer for it goes on with the others, and takes the case up when they have ended', async () => {
  const { sent, options } = unanswering({ '编写 01': 2 });
  let cut = true, off = false;
  // The first launch ends while the writer of the second case is at work, and the others are ready.
  const w = await makeWorld({ cases: 3, ...delivers, ...options, intercept: (tool, argv) => { off ||= cut && tool === 'pipeline.ts' && argv.includes('--not-returned'); return off ? Promise.reject(new Error('合成：客户端停下了')) : undefined; },
    ends: async (label) => { if (nameOf(label) === '编写 01') while (stages().filter((stage) => stage === 'ready').length < 2) await new Promise((done) => setTimeout(done, 1)); return options.ends!(label, 0, { prompt: '' }); } });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  assert.deepEqual(stages(), ['ready', 'writing', 'ready']);
  cut = false; off = false;
  const begun = sent.length, done = await w.run(startArgs());
  assert.deepEqual([done.status, stages(), workbooks(w)], ['done', Array(3).fill('ready'), ['02', '1']], String(done.reason ?? ''));
  assert.deepEqual([twice(sent.slice(begun)), sent.slice(begun).filter((one) => one.endsWith('编写 01')).length], [[], 2]);
});

// The error of the program was told to three writers as what was wrong with their plan, and to people as a case for which no model had found a solution.
test('a check that fails itself says nothing against a plan or a record: it is asked once more, then the case waits with what is written, the others are delivered, and the Hub checks the record', async () => {
  const failed = { code: 1, stdout: '', stderr: 'Temporarily unavailable: The call did not finish and gave no structured reason: TypeError: synthetic. The maintainer of the tool has to find the cause. It is no reason to change the input, and it says nothing about the result.\n' };
  let broken = true;
  const asked: string[] = [], w = await makeWorld({ cases: 3, gate: (tool, args) => { const at = args[args.indexOf('--file') + 1] ?? ''; if (tool === 'check-plan.ts' && /cases[\\/]01/.test(at)) asked.push('plan'); if (tool === 'check-record.ts') asked.push('record'); return broken && (tool === 'check-record.ts' || tool === 'check-plan.ts' && /cases[\\/]01/.test(at)) ? { ...failed } : undefined; } });
  const first = await w.run(startArgs()), at = () => readJson('pipeline.json').cases[1] as { stage: string; stop_kind?: string; unwritten_rounds?: number; attempts: { write: number } };
  assert.equal(first.status, 'done', String(first.reason ?? ''));
  assert.deepEqual([stages(), at().stop_kind, at().unwritten_rounds, at().attempts.write, labelsOf(w, '编写 01')], [['ready', 'excluded', 'ready'], 'check_unmade', undefined, 1, 1], 'no other writer is sent for it');
  assert.deepEqual([asked.filter((one) => one === 'record').length, asked.filter((one) => one === 'plan').length % 2], [6, 0], 'each is asked twice');
  assert.equal(readJson('pipeline.json').cases[1].excluded, STOPS.check_unmade);
  broken = false;
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, stages(), labelsOf(w, '编写 01')], ['done', Array(3).fill('ready'), 1], String(done.reason ?? ''));
});

// The hand-in of such a record with others was refused before the Hub was asked, at every launch, and no case of it was ever delivered. People read that the Hub had not confirmed it.
test('a record that could not be checked and has not the form keeps no other out of the delivery, and is checked again when its case is taken up', async () => {
  let broken = true;
  const handed: string[][] = [], w = await makeWorld({ cases: 3, gate: (tool, args) => {
    if (tool === 'check-record.ts' && args[args.indexOf('--file') + 1]!.endsWith('01.json')) return broken ? { code: 1, stdout: '', stderr: 'spawn node EAGAIN' } : { code: 1, stdout: JSON.stringify({ ok: false, mode: 'file', problems: [{ message: 'method is "declared"' }] }) + '\n', stderr: 'Invalid parameters: the check of the record failed.\n' };
    if (tool !== 'submit-records.ts') return undefined;
    handed.push(readdirSync(args[args.indexOf('--records') + 1]!).filter((name) => /^\d+\.json$/.test(name)).sort().map((name) => name.slice(0, 2)));
    return handed.at(-1)!.includes('01') ? { code: 1, stdout: '', stderr: '参数无效：--records/01.json: method is "declared"。\n' } : undefined;
  } });
  const first = await w.run(startArgs());
  assert.deepEqual([first.status, stages(), caseOf(1).stop_kind, workbooks(w).at(-1)], ['done', ['ready', 'excluded', 'ready'], 'record_unanswered', '02'], String(first.reason ?? ''));
  const before = handed.length; broken = false;
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, stages(), caseOf(1).stop_kind, handed.length - before, labelsOf(w, '重组 01')], ['done', ['ready', 'excluded', 'ready'], 'record_refused', 0, 1], String(done.reason ?? ''));
});

test('an audit that was not made, or left no verdict that can be used, ends no case: the finished plan waits, and the next launch audits it without its writer', async () => {
  const unusable = (state: string, message: string, rows: unknown[]) => ({ code: 0, stdout: JSON.stringify({ ready: false, attention: [{ file: '00.json', state, message }], rows }), stderr: '' });
  for (const [applied, said] of [
    [{ code: 69, stdout: '', stderr: '暂时不可用：run.json 读不出' }, 'run.json 读不出'],
    [unusable('未知', '00.12345678.verdict.json 不是合法的 JSON', []), '不是合法的 JSON'],
    [unusable('未确认', '保留了，却没有指出哪几步', [{ n: 'a1', verdict: 'preserved', step_indices: [] }]), '没有指出哪几步'],
  ] as const) {
    let broken = true;
    const w = await makeWorld({ cases: 1, gate: (tool) => (broken && tool === 'fidelity-apply.ts' ? { ...applied } : undefined) }), stopped = await w.run(startArgs()), [c] = readJson('pipeline.json').cases;
    assertStopped(stopped, 'nothing_yet', '独立审核没有给出结论', said);
    assert.deepEqual([stopped.status, c.stage, c.stop_kind, c.stopped.includes(said), inPipeline(w.commands, 'stop').length], ['stopped', 'excluded', 'audit_unfinished', true, 0]);
    broken = false;
    const done = await w.run(startArgs());
    assert.deepEqual([done.status, stages(), labelsOf(w, '编写'), w.deviceRuns.n], ['done', ['ready'], 1, 1], String(done.reason ?? ''));
  }
});

test('a case whose subagent is never answered holds nothing back and ends no launch without the others: it is sent for once in the round and once after it, and once by every later launch', async () => {
  for (const name of ['重组 01', '编写 01', '审计 01']) {
    const { sent, options } = unanswering({ [name]: 99 }), kind = { 重组: 'recompose_unanswered', 编写: 'write_unanswered', 审计: 'audit_unanswered' }[name.split(' ')[0] as '重组' | '编写' | '审计'];
    const w = await makeWorld({ cases: 2, ...delivers, ...options }), done = await w.run(startArgs()), count = (): number => sent.filter((one) => one.endsWith(name)).length;
    assert.deepEqual([done.status, stages(), (done.excluded as Array<{ kind: string }>).map((row) => row.kind), count(), twice(sent), workbooks(w)], ['done', ['ready', 'excluded'], [kind], 2, [], ['0']], String(done.reason ?? ''));
    const [left] = done.excluded as Array<{ autoid: string; reason: string; said: string }>;
    assert.deepEqual([left!.autoid, left!.said.startsWith(spoken(name) + ' 的子代理没有交回结果'), /[a-z]/i.test(left!.reason)], [autoidOf(1), true, false]);
    const next = await w.run(startArgs());
    assert.deepEqual([next.status, stages(), count(), w.deviceRuns.n], ['done', ['ready', 'excluded'], 3, 1], String(next.reason ?? ''));
  }
  // Alone in its compile there is nothing else to go on with: the launch stops where the case stands, once, and says so. When it brings no answer in the next launch either, the case waits like any other.
  for (const [name, stage] of [['重组 00', 'recomposing'], ['编写 00', 'writing'], ['审计 00', 'auditing']] as const) {
    const { sent, options } = unanswering({ [name]: 3 }), w = await makeWorld({ cases: 1, ...delivers, ...options }), count = (): number => sent.filter((one) => one.endsWith(name)).length;
    const stopped = await w.run(startArgs());
    assertStopped(stopped, 'case_silent', noAnswer(name)); assert.ok(String(stopped.reason).includes(casesNamed(0)) && !String(stopped.reason).includes('模型服务'), String(stopped.reason));
    assert.deepEqual([stages(), count()], [[stage], 1]);
    assertStopped(await w.run(startArgs()), 'nothing_yet');
    assert.deepEqual([stages(), count()], [['excluded'], 2]);
    assert.equal((await w.run(startArgs())).status, 'stopped'); assert.equal(count(), 3);
    const done = await w.run(startArgs());
    assert.deepEqual([done.status, stages(), count(), w.deviceRuns.n], ['done', ['ready'], 4, 1], String(done.reason ?? ''));
  }
});

// From a review of 24 December 2026. With as many such cases as there are places every launch gave the places to the same ones and stopped, and the others were never sent for.
test('cases that never bring an answer hold no launch up for good: as many as there are places stop it once, and the next launch gives their places to the others', async () => {
  const places = process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS;
  process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = '2';
  try {
    for (const [never, first] of [[['编写 02', '编写 03'], '编写 02'], [['重组 00', '重组 01'], '重组 00']] as const) {
      const { sent, options } = unanswering(Object.fromEntries(never.map((name) => [name, 99])));
      const w = await makeWorld({ cases: 8, ...delivers, ...options }), stopped = await w.run(startArgs());
      assertStopped(stopped, 'model_silent', noAnswer(first)); assert.match(String(stopped.reason), /连续 2 个子代理/);
      const begun = sent.length, done = await w.run(startArgs()), left = never.map((name) => name.slice(-1));
      assert.deepEqual([done.status, stages().filter((stage) => stage === 'ready').length, numbersOf((done.excluded as Array<{ autoid: string }>).map((row) => row.autoid))], ['done', 6, left], String(done.reason ?? ''));
      assert.deepEqual([twice(sent.slice(begun)), never.map((name) => sent.slice(begun).filter((one) => one.endsWith(' ' + name)).length), workbooks(w)], [[], [2, 2], [['0', '1', '2', '3', '4', '5', '6', '7'].filter((k) => !left.includes(k)).join('')]]);
    }
    // An outage that lasts loses no case and no round, however often the compile is started in it.
    let launch = 0;
    const w = await makeWorld({ cases: 5, ends: (label) => !(launch < 4 && label.startsWith('编写')) });
    for (launch = 1; launch < 4; launch++) assert.equal((await w.run(startArgs())).status, 'stopped');
    assert.deepEqual([(await w.run(startArgs())).status, stages(), [0, 1, 2, 3, 4].map((n) => caseOf(n).unwritten_rounds)], ['done', Array(5).fill('ready'), Array(5).fill(undefined)]);
  } finally { process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = places; }
});

// The rest of a round is opened anew where one of its cases stops, and then the round has another folder. What had failed in an early batch was analysed a second time there, whether its analyst had given no
// answer or one that was not taken.
test('a run of a case is analysed once in a launch, also where the rest of its round is opened anew after its analyst gave no answer or none that could be taken', async () => {
  for (const answer of [null, '合成：没有结构的回答']) {
    let analysed = 0, refused = 0;
    const w = await makeWorld({ cases: 4, batchSize: 2, meanwhile: true, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(0) ? 'fail' : 'pass'), attributor: () => { analysed++; return answer; },
      ends: async (label, start) => { if (/^编写 0[23]/.test(label) && start === 1) while (!analysed) await new Promise((done) => setTimeout(done, 1)); return true; },
      gate: (tool, args) => (tool === 'check-plan.ts' && args.join(' ').includes(join('cases', '03')) && ++refused <= 2 ? { code: 65, stdout: '{"ok":false}', stderr: '' } : undefined) }), done = await w.run(startArgs());
    assert.deepEqual([done.status, stages(), analysisAsks(w.started), w.totals.失败分析], ['done', Array(4).fill('ready'), ['00'], 1], String(done.reason ?? ''));
    assert.ok(leftOutOf(w).length > 1, 'the round was opened anew');
  }
});

// Until the review such a case was taken up only when every workbook of the others had passed. Where these used up their delivery runs that never came, and no later launch sent for it.
test('a case whose writer brought no answer is written before the first run for delivery: along with the next round of the others, else in a round of its own; without a delivery run to come it runs by itself', async () => {
  const wrote = (k: string) => (label: string, start: number) => !(label.startsWith('编写 ' + k) && start === 1);
  // A workbook of the others fails in every delivery run, each time for another case.
  const failing = await makeWorld({ cases: 9, ends: wrote('01'), verdict: (run, autoid) => (autoid === autoidOf(run === 1 ? 2 : run < 3 ? -1 : 3 + (run % 6)) ? 'fail' : 'pass') }), done = await failing.run(startArgs());
  assert.deepEqual([done.status, workbooks(failing).slice(0, 2), caseOf(1).stage, caseOf(1).unwritten_rounds, writersOf(failing, 1).length], ['done', ['02345678', '12'], 'ready', undefined, 2], String(done.reason ?? ''));
  // It failed in the first round and is the only one of the second. The others wait for their run as a whole.
  const second = await makeWorld({ cases: 3, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(1) ? 'fail' : 'pass'), ends: (label, start) => !(label.startsWith('编写 01') && start === 2) });
  assert.deepEqual([(await second.run(startArgs())).status, workbooks(second), caseOf(1).device_rounds, caseOf(1).unwritten_rounds], ['done', ['012', '1', '012'], 1, undefined]);
  // The others have passed as a whole: they do not run again for it.
  const whole = await makeWorld({ cases: 3, ends: wrote('01') });
  assert.deepEqual([(await whole.run(startArgs())).status, workbooks(whole), whole.deviceRuns.n], ['done', ['02', '1'], 2]);
});

test('where the delivery runs are used up no launch takes a case up again, and the report says so instead of asking for another start', async () => {
  const never = await makeWorld({ cases: 24, ends: (label) => !label.startsWith('编写 01'), verdict: (run, autoid) => (autoid === autoidOf(run === 1 ? 2 : 3 + (run - 2) % 20) ? 'fail' : 'pass') });
  assert.equal((await never.run(startArgs())).status, 'done');
  const remedy = (): string => (never.delivered.at(-1)!.notes.cases as Record<string, { remedy: string }>)[autoidOf(1)]!.remedy, sent = labelsOf(never, '编写 01');
  assert.deepEqual([readJson('pipeline.json').volume.result, caseOf(1).stop_kind, remedy()], ['failed', 'write_unanswered', '这次编译的交付用测试执行次数已经用完，再启动也不会接着做这一条。还需要它时，请换一个工作目录单独编译这一条。']);
  assert.deepEqual([(await never.run(startArgs())).status, labelsOf(never, '编写 01')], ['done', sent]);
  // As long as the others pass as a whole the next launch goes on with it.
  const kept = await makeWorld({ cases: 2, ends: (label) => !label.startsWith('编写 01') });
  await kept.run(startArgs());
  assert.match((kept.delivered.at(-1)!.notes.cases as Record<string, { remedy: string }>)[autoidOf(1)]!.remedy, /在同一个工作目录里再启动一次编译，这一条从停下的地方接着做。$/);
});

test('one call without an answer does not stop a launch in which another case has its next round: both are written in it', async () => {
  let refused = 0;
  const w = await makeWorld({ cases: 2, gate: (tool, args) => (tool === 'check-plan.ts' && args.join(' ').includes(join('cases', '00')) && ++refused <= 2 ? { code: 65, stdout: '{"ok":false}', stderr: '' } : undefined),
    ends: async (label, start) => { if (!label.startsWith('编写 01') || start > 1) return true; while (stages()[0] !== 'stopped') await new Promise((done) => setTimeout(done, 1)); return false; } }), done = await w.run(startArgs());
  assert.deepEqual([done.status, workbooks(w), caseOf(0).unwritten_rounds, caseOf(1).unwritten_rounds, writersOf(w, 1).length], ['done', ['01'], 1, undefined, 2], String(done.reason ?? ''));
});

// Matrix row 396: the log named each of them, and the last reply none.
test('the last reply says by role how many subagents of the launch handed back no result, also where nothing is delivered, and has no word of it where each handed one back', async () => {
  const silent: Record<string, number> = { '重组 01': 1, '审计 00': 1 };
  const w = await makeWorld({ cases: 3, ...delivers, ...auditDue, verdict: (run) => (run === 1 ? 'fail' : 'pass'),
    ends: (label, start) => { const name = nameOf(label); if (start <= (silent[name] ?? 0)) return false; if (name.startsWith('审计')) verdict(name); return true; },
    writerResult: (label, start) => (label.startsWith('编写 00') && start === 1 ? null : { outcome: 'written', reason: '' }),
    attributor: ({ autoid, attempt }) => (autoid === autoidOf(2) && attempt === 1 ? null : undefined) });
  const done = await w.run(startArgs()), said = String(done.reply).split('\n');
  assert.deepEqual([done.status, stages(), said.length, said[0]], ['done', ['ready', 'ready', 'ready'], 3, BARE], String(done.reason ?? done.reply));
  assert.equal('\n' + said[2], lostSubagents(['用例重组 1 个', '脚本编写 1 个', '审核 1 个', '失败分析 1 个'], [1, 0, 2]));
  assert.equal(ownReply(await w.run(startArgs())), BARE + '\n合成回复', 'a launch counts its own subagents, and this one sent none');

  // The first writer leaves a plan and brings no answer, and the checks refuse that plan as they do the one of the second in every round.
  const nothing = await makeWorld({ cases: 1, writerResult: (_label, start) => (start === 1 ? null : { outcome: 'written', reason: '' }), gate: (tool) => (tool === 'check-plan.ts' ? { code: 65, stdout: '{"ok":false}', stderr: '' } : undefined) }), ended = await nothing.run(startArgs());
  assert.deepEqual([ended.status, ended.delivery], ['done', null], String(ended.reason ?? ''));
  assert.ok(String(ended.reply).endsWith(lostSubagents(['脚本编写 1 个'], [0])), String(ended.reply));
});

/**
 * The device fails the first plan of case 1 at one place (`fails`, by how often that plan ran), and a second writer of the case leaves out what it fails at. The analyses lay it on the device, and each has the lines that show the function at work: the task of
 * an analysis is not written in this world, so what names them is put into the note, unless `asked` says that nobody asked for them. `same`: each writer hands in the plan that he was given. A plan run has a command tree that knows none of these commands. Whoever reads the plan finds no fault in it, unless
 * `reader` says otherwise.
 */
async function atPlace(fails: (nth: number) => boolean, options: Options & { asked?: () => boolean; same?: true } = {}): Promise<World> {
  let came = 0, last = { sent: [] as string[], fails: false };
  const planOf = (sent: string[]): string => JSON.stringify({ item: 'doc:01', handling: 'handled', slots: { plan: [{ text: '合成计划', data: { bucket: 'bed-a', blocks: [], replacements: [], steps: [...sent.map((line) => ({ object: 'dut0', method: 'cmd_config', args: [line], keywords: {} })), { object: 'dut0', method: 'cmd', args: ['show widget'], keywords: {} }], expects: [{ after: sent.length + 1, text: 'state up' }] } }] } });
  const complete = (): void => {
    for (const file of readdirSync('.', { recursive: true }).map(String)) {
      const name = file.split('/').slice(-2).join('/');
      if (name === 'notes/01.json' && options.asked?.() !== false) { const note = readJson(file), found = note.cases?.[autoidOf(1)]?.defect_candidate; if (found && found.in_force === undefined) { found.in_force = 'widget is on'; writeFileSync(file, JSON.stringify(note)); } }
      if (name === 'plan-run/run.json') {
        const run = readJson(file), nodes = join(dirname(file), 'knowledge', 'nodes.jsonl');
        if (run.command_policy === undefined) { writeFileSync(file, JSON.stringify({ ...run, command_policy: { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [], configuration_access: ['config'] } })); writeFileSync(nodes, [{ schema: 'run-knowledge@1', run: run.run, root: run.root, nodes: 1 }, { path: '/commands', children: [], entries: [] }].map((row) => JSON.stringify(row)).join('\n') + '\n'); }
      }
    }
  };
  return makeWorld({ cases: 3, quoted: { author: '打开窗口', root: 'a'.repeat(64), entries: [] }, ...options, writerResult: () => ({ outcome: 'written', reason: '' }),
    writes: (label, start) => { if (!label.startsWith('编写 01')) return true; mkdirSync(join('cases', '01', 'plan'), { recursive: true }); writeFileSync(join('cases', '01', 'plan', '01.json'), planOf(start === 1 || options.same ? ['widget on'] : ['widget cache on', 'widget on'])); return false; },
    verdict: (_run, autoid, plan) => { if (autoid !== autoidOf(1)) return 'pass'; const sent = JSON.parse(plan).slots.plan[0].data.steps.slice(0, -1).map((step: { args: string[] }) => step.args[0]); last = { sent, fails: sent.length === 1 && fails(++came) }; return last.fails ? 'fail' : 'pass'; },
    says: (autoid) => { if (autoid !== autoidOf(1)) return undefined; const check = last.fails ? '#### Fail Num 1: fail to find' : '#### Success Num 1: successed to find', n = last.sent.length; return [...last.sent.flatMap((line, at) => [`#######   step${at + 2}: `, `192.0.2.70 - sends command in config: ${line}`]), 'widget is on', `#######   step${n + 2}: `, '192.0.2.70 - sends command in enable: show widget', `${check} state up in : `, 'show widget', last.fails ? 'state down' : 'state up', 'DUT#', `################# The failed check point num:   ${last.fails ? 1 : 0}   ####`, `${check}: state up`].map((line) => `2026-12-25 08:00:00 ${line}`).join('\n'); },
    attributor: (call) => options.attributor?.(call) ?? { judged: '未通过（模型的判断，未经确认）', cause: '合成', root_cause: '设备收下了配置，但状态没有变。', remedy: '合成', attribution: 'target_side', evidence: 'state down', defect_candidate: { repro: '打开窗口后查看。', expected: '合成', actual: 'state down' } },
    reader: options.reader ?? (() => ({ step: null, lines: [], why: 'synthetic: the author asks for the state', root_cause: '' })),
    intercept: (tool, argv, count) => { complete(); return options.intercept?.(tool, argv, count); } });
}
const sentFor = (w: World, kind: string): number => w.started.filter((label) => label.startsWith(kind + ' 01')).length;

// Until 3.46.0 a writer got it, and could change what the device fails at (matrix rows 399 and 637).
test('a case that had passed and whose failure in a run of all cases is laid on the device goes into the next one with the same plan and without a writer; after three of them it is delivered as it had passed', async () => {
  const together: Options = { batchSize: 1, whole: (batches) => ({ workbooks: [{ batches, seconds: 1200 }], apart: {} }) };
  for (const [last, analyses] of [[3, 2], [4, 3]] as const) {
    const w = await atPlace((nth) => nth > 1 && nth <= last, together), done = await w.run(startArgs());
    assertMatchesWorkflowCommands(w.commands);
    assert.deepEqual([done.status, done.excluded, caseOf(1).stage, caseOf(1).device_rounds, workbooks(w), sentFor(w, '编写'), sentFor(w, '失败分析')], ['done', [], 'ready', undefined, ['0', '1', '2', '012', '012', '012'], 1, analyses], String(done.reason ?? '') + ' ' + String(caseOf(1).excluded ?? ''));
    assert.equal(readJson('pipeline.json').whole.result, last === 3 ? undefined : 'failed');
    assert.equal(w.logs.filter((line) => line.includes('1 条的失败分析认为是设备的问题：用同一份自动化用例再执行')).length, 2, w.logs.join('\n'));
  }
});

// Drawn compile 405 of the tests of 3.47.0: two cases that had passed were ready and not delivered. The compile took the workbook of the pass for delivered, and the delivery leaves out one of which a case has run since without a pass.
test('a case that counts as passed behind a last run that says nothing is delivered in a workbook that ran after it', async () => {
  const w: World = await atPlace((nth) => nth === 1, { batchSize: 1, whole: (batches) => ({ workbooks: batches.map((one) => ({ batches: [one], seconds: 1200 })), apart: { rows: true } }), unproven: (run) => run > 4 && run < 11 }), done = await w.run(startArgs()), ran = workbooks(w);
  assert.deepEqual([done.status, caseOf(1).stage, ran.slice(0, 4), ran.at(-1)], ['done', 'ready', ['0', '1', '2', '1'], '1'], ran.join(' ') + ' ' + String(done.reason ?? ''));
  const newest = readdirSync('.', { recursive: true }).map(String).filter((file) => /returns-\d+(-b\d+)?\/index\.json$/.test(file)).map((file) => readJson(file)).find((index) => index.run === [...w.merges.keys()].at(-1));
  assert.deepEqual(newest.jobs[0].rows.map((row: { item: string; verdict: string }) => [row.item, row.verdict]), [[autoidOf(1), 'pass']], 'and nothing of it has run since');
});

test('a failure that the analysis lays on the device sends the same plan out again without a writer: with the third at the check the case is a defect of the device, and where the four runs behind it pass it has passed', async () => {
  const w = await atPlace(() => true), done = await w.run(startArgs()), at = (words: string): number => w.logs.findIndex((line) => line.includes(words));
  assertMatchesWorkflowCommands(w.commands);
  assert.deepEqual([done.status, caseOf(1).excluded, workbooks(w), sentFor(w, '编写'), sentFor(w, '失败分析'), sentFor(w, '复核')], ['done', CLOSING.device_defect, ['012', '1', '1', '02'], 1, 1, 1], 'the program counts the runs behind the finding, and nobody analyses them: ' + String(done.reason ?? ''));
  assert.ok(at('1 条的失败分析认为是设备的问题：用同一份自动化用例再执行，看设备是不是还这样（' + casesNamed(1)) < at('正在复核自动化用例本身有没有错：复核完 0 条，共 1 条') && at('正在复核自动化用例本身有没有错') < at('1 条是设备缺陷，不再执行（' + casesNamed(1)), w.logs.join('\n'));
  const once = await atPlace((nth) => nth === 1), over = await once.run(startArgs());
  assert.deepEqual([over.status, caseOf(1).stage, workbooks(once), sentFor(once, '编写'), sentFor(once, '复核')], ['done', 'ready', ['012', '1', '1', '1', '1', '012'], 1, 0], String(over.reason ?? ''));
  assert.ok(once.logs.some((line) => line.includes('1 条再执行以后没有再出现那个问题，按通过计（' + casesNamed(1))), once.logs.join('\n'));
  // It comes and goes.
  const some = await atPlace((nth) => nth === 1 || nth === 3), ended = await some.run(startArgs());
  assert.deepEqual([ended.status, caseOf(1).excluded, (caseOf(1) as { device_defect?: object }).device_defect, workbooks(some), sentFor(some, '编写')], ['done', CLOSING.device_defect, { expected: '合成', actual: 'state down', in_force: 'widget is on', repro: '打开窗口后查看。', runs: 5, failed: 2, returns: 'returns-1', plan: join('plans-1', '01.json'), not_compared: true }, ['012', '1', '1', '1', '1', '02'], 1], String(ended.reason ?? ''));
});

test('whoever finds a fault in the plan before the case ends sends it to a writer, and where his lines are not found, or he does not answer, the case ends without that; he is asked once', async () => {
  const prompts: string[] = [], w = await atPlace(() => true, { reader: ({ prompt }) => { prompts.push(prompt); return { step: '1', lines: ['widget on'], why: 'synthetic: it is set too late', root_cause: '设置下发得太晚。' }; } }), done = await w.run(startArgs());
  assert.deepEqual([done.status, caseOf(1).stage, workbooks(w), sentFor(w, '编写'), sentFor(w, '失败分析'), prompts.length], ['done', 'ready', ['012', '1', '1', '1', '012'], 2, 1, 1], String(done.reason ?? ''));
  assert.match(prompts[0]!, /^派发提示 plan-fault \d+\n\nHand the task back with structured_output/);
  assert.ok(w.logs.some((line) => line.includes(casesNamed(1) + ' 的自动化用例本身有错，不算设备缺陷')), w.logs.join('\n'));
  // A fault that is named without a line that is found counts for nothing.
  let answers = 0;
  const named = await atPlace(() => true, { reader: () => { answers += 1; return { step: '1', lines: ['widget off'], why: 'synthetic: it is set too late', root_cause: '设置下发得太晚。' }; } }), over = await named.run(startArgs());
  assertMatchesWorkflowCommands(named.commands);
  assert.deepEqual([over.status, caseOf(1).stage, answers, sentFor(named, '编写'), (caseOf(1) as { device_defect?: { named_fault?: string } }).device_defect?.named_fault], ['done', 'excluded', 1, 1, '1'], String(over.reason ?? ''));
  assert.ok(named.logs.some((line) => line.includes(casesNamed(1) + ' 的复核指出自动化用例有错，但是引用的内容找不到，没有采用')), named.logs.join('\n'));
  const silent = await atPlace(() => true, { reader: () => null }), ended = await silent.run(startArgs());
  assert.deepEqual([ended.status, caseOf(1).excluded, (caseOf(1) as { device_defect?: { not_read?: true } }).device_defect?.not_read, sentFor(silent, '复核'), workbooks(silent)], ['done', CLOSING.device_defect, true, 1, ['012', '1', '1', '02']], String(ended.reason ?? ''));
});

// Both from the fourth review of 3.46.0 (2026-12-25).
test('where the service answers nobody at the last question the launch stops once for the round, and the next one asks again', async () => {
  let launch = 1;
  const asked: number[] = [], w = await atPlace(() => true, { reader: () => { asked.push(launch); return launch < 3 ? null : { step: null, lines: [], why: 'synthetic', root_cause: '' }; }, intercept: (tool, argv) => (launch === 1 && tool === 'pipeline.ts' && argv[0] === 'plan-fault' && w.deviceRuns.n > 2 ? Promise.reject(new Error('合成：客户端停下了')) : undefined) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  launch = 2;
  const stopped = await w.run(startArgs());
  assert.deepEqual([stopped.status, stopped.kind, /自动化用例复核没有得到回答/.test(String(stopped.reason)), caseOf(1).stage], ['stopped', 'case_silent', true, 'ready'], String(stopped.reason));
  launch = 3;
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, caseOf(1).excluded, (caseOf(1) as { device_defect?: { not_read?: true } }).device_defect?.not_read, asked], ['done', CLOSING.device_defect, undefined, [2, 3]], String(done.reason ?? ''));
});

test('a plan that runs again as it is does so still where the Hub gave no judgement of one of its merges and the case had to wait', async () => {
  let left = 2;
  const w = await atPlace((nth) => nth === 1, { unjudged: ({ cases, stage }) => (stage === 'merge' && cases.length === 1 && cases[0] === autoidOf(1) && left-- > 0 ? cases : undefined) }), done = await w.run(startArgs());
  assert.deepEqual([done.status, caseOf(1).stage, sentFor(w, '编写'), left < 0], ['done', 'ready', 1, true], String(done.reason ?? ''));
  assert.equal([...w.merges.values()].filter((merge) => merge.cases.includes(autoidOf(1))).length >= 6, true, 'four passes behind the failure and the run for delivery, as without the wait: ' + workbooks(w).join(' '));
});

test('a launch that ends at any command behind the first failure is followed by one that comes to the same end, with one writer and one analysis in all', async () => {
  const ends: string[] = [];
  for (let at = 1; ends.at(-1) !== 'assemble-delivery.ts'; at++) {
    let seen = 0, off = false;
    const w = await atPlace(() => true, { intercept: (tool, argv) => { const said = tool + (tool === 'pipeline.ts' ? ' ' + argv[0] : ''); if (said === 'pipeline.ts rework' || seen > 0) off ||= ++seen === at; if (off) ends[at - 1] ??= said; return off ? Promise.reject(new Error('合成：客户端停下了')) : undefined; } });
    assert.equal((await w.run(startArgs())).status, 'stopped');
    off = false; seen = -100_000;
    const said = 'ended at ' + at + ', ' + ends[at - 1], done = await w.run(startArgs());
    assert.deepEqual([done.status, caseOf(1).excluded, workbooks(w), sentFor(w, '编写'), sentFor(w, '失败分析')], ['done', CLOSING.device_defect, ['012', '1', '1', '02'], 1, 1], said + ': ' + String(done.reason ?? ''));
  }
  for (const command of ['pipeline.ts rework', 'pipeline.ts position', 'pipeline.ts collect', 'pipeline.ts plan-fault']) assert.ok(ends.includes(command), command + ' is not among ' + ends.join(', '));
});

test('under a newer pack the plan of a case that had ended without a solution after such analyses runs once more without a writer, and with what the new analysis asks for the older failures count too', async () => {
  let updated = false;
  // The version before did not ask what shows the function at work, so each failure went to a writer, who had nothing else to hand in.
  const w = await atPlace(() => true, { same: true, asked: () => updated, inputs: () => (updated && !readJson('pipeline.json').renewed ? { changed: ['pack'] } : undefined) });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([caseOf(1).excluded, workbooks(w), sentFor(w, '编写')], ['模型未找到解决方案：测试执行 3 轮仍未通过（最后一轮判定：未通过）', ['012', '1', '1', '02'], 3]);
  updated = true;
  const lines = w.logs.length, done = await w.run(startArgs());
  assertMatchesWorkflowCommands(w.commands);
  assert.deepEqual([done.status, caseOf(1).excluded, workbooks(w).slice(4), sentFor(w, '编写'), sentFor(w, '复核')], ['done', CLOSING.device_defect, ['1', '02'], 3, 1], String(done.reason ?? ''));
  assert.ok(w.logs.slice(lines).some((line) => line.includes('；1 条的失败分析认为是设备的问题，用原来那一份自动化用例再执行（' + casesNamed(1) + '）')), w.logs.slice(lines).join('\n'));
  // What the audit of that pack finds in such a plan goes to the devices with it: no writer is there to be told.
  updated = false;
  const another = () => updated && !readJson('pipeline.json').renewed, advised = await atPlace(() => true, { same: true, asked: () => updated, inputs: () => (another() ? { changed: ['pack'] } : undefined), stripped: (autoid) => another() && autoid === autoidOf(1), ...twoAuditors((k) => updated && k === '01') });
  assert.equal((await advised.run(startArgs())).status, 'done');
  const audits = labelsOf(advised, '审计 01'); updated = true;
  const ended = await advised.run(startArgs());
  assert.deepEqual([ended.status, caseOf(1).excluded, workbooks(advised).slice(4), sentFor(advised, '编写'), labelsOf(advised, '审计 01') - audits, /^测试步骤 1（设备做错了，自动化用例也会通过）：/.test(adviceOn(1) ?? '')], ['done', CLOSING.device_defect, ['1', '02'], 3, 2, true], String(ended.reason ?? ''));
});

test('a pack that is published while a plan runs again as it is changes nothing of that: what is back counts, and no writer or analyst is sent', async () => {
  let updated = false, off = false;
  const w: World = await atPlace(() => true, { inputs: () => (updated && !readJson('pipeline.json').renewed ? { changed: ['pack'] } : undefined), intercept: (tool, argv) => { off ||= !updated && tool === 'pipeline.ts' && argv[0] === 'rework' && w.deviceRuns.n === 2; return off && !updated ? Promise.reject(new Error('合成：客户端停下了')) : undefined; } });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  updated = true;
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, readJson('pipeline.json').renewed !== undefined, caseOf(1).excluded, workbooks(w), sentFor(w, '编写'), sentFor(w, '失败分析')], ['done', true, CLOSING.device_defect, ['012', '1', '1', '02'], 1, 1], String(done.reason ?? ''));
});

// On 2026-12-27 a user began a compile of a mind map with the numbers of two requirements in its title and named no specification. 3.52.0 bound none and did not look for one.
const SEARCHED = 'specification-search-result@1', ANOTHER = '要用别的规格书，请写出它在手册库里的路径，重新编译。';
/** What the search tool answers and leaves in the work folder, as the real one does: `task` where somebody has to look at titles. */
const searched = (more: Record<string, unknown> = {}, task?: string): Out => {
  const search = { done: task === undefined, numbers: [], listed: 1090, found: [] as Array<{ path: string; numbers: string[] }>, ...more } as { numbers: Array<{ number: string }>; found: Array<{ path: string; numbers: string[] }> }, spec = search.found.map(({ path }) => ({ file: externalOf(path) }));
  mkdirSync('specification-search', { recursive: true });
  writeFileSync('specification-search/spec.json', JSON.stringify(spec));
  writeFileSync('specification-search/search.json', JSON.stringify({ schema: 'specification-search@1', subject: 'agile:mindmap:900001', words: '', titles: [], candidates: [], ...search }));
  return { code: 0, output: JSON.stringify({ schema: SEARCHED, missing: search.numbers.map(({ number }) => number).filter((number) => !search.found.some((one) => one.numbers.includes(number))), ...search, ...(spec.length ? { spec: 'specification-search/spec.json' } : {}), ...(task === undefined ? {} : { task }) }) };
};
const FIRST = { path: 'spec/spec-SW_Spec 合成.md', name: 'spec-SW_Spec 合成', by: 'name', numbers: ['90638'] }, SECOND = { path: 'spec/spec-SW_Spec_widget2_relay.md', name: 'spec-SW_Spec_widget2_relay', by: 'text', numbers: ['90554'] }, NUMBERS = [{ number: '90638' }, { number: '90554' }];
const openOf = (w: World): string => w.commands.findLast((command) => toolOf(command) === 'open-compile.ts')!;

test('where the user names no specification the workflow looks for it before it opens its runs: by the numbers, then by a subagent that is given the list as a file, and the user is told what is bound', async () => {
  const asked: string[] = [], w = await makeWorld({ cases: 1, finder: ({ prompt }) => { asked.push(prompt); return { paths: [SECOND.path] }; }, intercept: (tool, argv) => {
    if (tool !== 'find-specifications.ts') return undefined;
    if (!argv.includes('--picked')) return searched({ numbers: NUMBERS, found: [FIRST] }, 'The list: specification-search/list.txt, 1090 lines.');
    assert.deepEqual(JSON.parse(Buffer.from(argv[argv.indexOf('--picked') + 1]!, 'base64').toString('utf8')), [SECOND.path]);
    return searched({ numbers: NUMBERS, found: [FIRST, SECOND] });
  } }), done = await w.run(startArgs({ spec: undefined }));
  assert.equal(done.status, 'done', String(done.reason));
  const said = '创建编译时没有点名规格书，工作流在手册库里找到 2 份，已经带上：《spec-SW_Spec 合成》（编号 90638）、《spec-SW_Spec_widget2_relay》（正文里有 90554）。';
  assert.deepEqual([w.commands.slice(0, 5).map((command) => toolOf(command)), word(openOf(w), '--spec'), word(openOf(w), '--searched')], [['pipeline.ts', 'update-environment.ts', 'find-specifications.ts', 'find-specifications.ts', 'open-compile.ts'], 'specification-search/spec.json', 'yes']);
  assert.deepEqual([asked.length, asked[0]!.startsWith('The list: specification-search/list.txt, 1090 lines.')], [1, true]);
  assert.deepEqual([w.logs.some((line) => line.includes(said.slice(0, -1))), String(done.reply).split('\n').filter((line) => line === said).length, String(done.reply).includes(BARE)], [true, 1, false], w.logs.join('\n') + '\n' + done.reply);
  assertMatchesWorkflowCommands(w.commands);
});

test('what a search for specifications did not come to is said as it is, in the log and in the last reply, and stops no compile', async () => {
  const told = async (answer: () => Out, finder?: Options['finder']): Promise<{ said: string; w: World }> => {
    const w = await makeWorld({ cases: 1, finder, intercept: (tool) => (tool === 'find-specifications.ts' ? answer() : undefined) }), done = await w.run(startArgs({ spec: undefined }));
    assert.equal(done.status, 'done', String(done.reason));
    const lines = String(done.reply).split('\n'), said = lines.find((line) => line !== BARE && line.includes('规格书')) ?? '';
    assert.deepEqual([lines[0] === BARE, lines.filter((line) => line === BARE).length], said.includes('已经带上') ? [false, 0] : [true, 1], String(done.reply));
    assert.ok(w.logs.some((line) => line.includes(said.slice(0, -1))), said + '\n' + w.logs.join('\n'));
    return { said, w };
  };
  const NONE = '创建编译时没有点名规格书，工作流也没有找到可以带上的。';
  for (const [more, sentence] of [
    [{ listed: 0, unread: 'synthetic' }, '没有读到手册库的规格书列表，这次没有带规格书。'],
    [{}, NONE],
    [{ numbers: [{ number: '90638' }], without: ['甲'] }, NONE + '没有找到写着 90638 的规格书。《甲》的标题相近，里面没有这个号，没有带。'],
    [{ numbers: [{ number: '90638', unsure: true }] }, NONE + '脑图标题或您的话里的 90638 没有在规格书里找到。'],
    [{ numbers: [{ number: '90638', both: true }] }, NONE + '90638 在需求和缺陷里各有一条，从脑图的标题分不出是哪一条。'],
    [{ numbers: [{ number: '90638', unread: true }] }, NONE + '没有找到写着 90638 的规格书。没有读到 90638 在需求系统里的标题。'],
    [{ numbers: [{ number: '90638', told: true }], unreadable: ['90638 甲'] }, NONE + 'Hub 读不出《90638 甲》，没有带。'],
    [{ numbers: [{ number: '90638', told: true }], other: ['story90638'] }, NONE + '《story90638》的名称里，这个号是另一种单子的（需求和缺陷各自编号），没有带。'],
    [{ unknown: ['90554'] }, NONE + '脑图标题或您的话里的 90554 在需求系统里对不上这份脑图，没有照它去找。'],
    [{ apart: ['甲', '乙'] }, NONE + '照标题挑到的《甲》、《乙》和这份脑图的标题没有足够特别的相同的词，也没有编号可以对照，没有带。'],
    [{ found: [{ ...FIRST, by: 'pick', numbers: [] }], unasked: ['乙'] }, '创建编译时没有点名规格书，工作流在手册库里找到 1 份，已经带上：《spec-SW_Spec 合成》。从脑图标题和您的话里没有认出需求号，这一份是照标题挑的，没有编号可以对照。照标题还挑到了，没有读，也没有带：《乙》。'],
    [{ unknown: ['90554'], found: [{ ...FIRST, by: 'pick', numbers: [] }] }, '创建编译时没有点名规格书，工作流在手册库里找到 1 份，已经带上：《spec-SW_Spec 合成》。脑图标题或您的话里的 90554 在需求系统里对不上这份脑图，没有照它去找。这一份是照标题挑的，没有编号可以对照。'],
    [{ numbers: NUMBERS, found: [{ ...FIRST, mentions: ['90554'] }], older: ['丙'], over: ['丁'], unreadable: ['戊'], unread: 'synthetic', broken: true }, '创建编译时没有点名规格书，工作流在手册库里找到 1 份，已经带上：《spec-SW_Spec 合成》（编号 90638）。90554 在《spec-SW_Spec 合成》的正文里提到。有更新的修订，没有带旧的：《丙》。一次编译最多带 3 份，对得上但没有带：《丁》。Hub 读不出《戊》，没有带。手册库的规格书列表这次没有读全。中途有的没有读到，没有全部查完。'],
  ] as Array<[Record<string, unknown>, string]>) assert.equal((await told(() => searched(more))).said, sentence + ANOTHER);
  // The tool itself brought no answer: the next launch says so too, for the open record knows of the search.
  const failed = await told(() => ({ code: SYSEXITS.EX_UNAVAILABLE, output: 'temporarily_unavailable: synthetic' }));
  assert.equal(failed.said, '找规格书这一步没有做成，这次没有带规格书。' + ANOTHER);
  assert.ok(String((await failed.w.run(startArgs({ spec: undefined }))).reply).includes(failed.said));
  // Nobody has looked at the titles where the subagent brought no answer. What the numbers led to is bound all the same.
  const mute = await told(() => searched({ numbers: NUMBERS, found: [FIRST] }, 'synthetic'), () => { throw new Error('synthetic: the model service does not answer'); });
  assert.equal(mute.said, '创建编译时没有点名规格书，工作流在手册库里找到 1 份，已经带上：《spec-SW_Spec 合成》（编号 90638）。没有找到写着 90554 的规格书。按标题找的那一步这次没有做完。' + ANOTHER);
  assert.deepEqual([mute.w.commands.filter((command) => toolOf(command) === 'find-specifications.ts').length, word(openOf(mute.w), '--spec')], [1, 'specification-search/spec.json']);
  const named = await makeWorld({ cases: 1 });
  searched({ numbers: NUMBERS });
  const wanted = String((await named.run(startArgs({ spec: 'none' }))).reply);
  assert.deepEqual([wanted.startsWith(BARE + '\n'), wanted.split('规格书').length], [true, 2], 'one who wants none hears nothing of an earlier search');
  assert.ok(named.commands.every((command) => toolOf(command) !== 'find-specifications.ts'));
});

// A user names a mind map by its title. Its number stood only in the directory of the platform, which is longer than what a model reads, and the main session had to ask him for it.
test('of a mind map only the title is known: the one that a program finds under it is compiled and named, and where that is not one the launch ends with those that there are', async () => {
  const TITLE = '合成网关的 "回环" 用例', map = (n: number, title = TITLE) => ({ subject: `agile:mindmap:90000${n}`, title, folders: ['合成 10.6', '回环'] });
  const look = async (found: Record<string, unknown>) => {
    const w = await makeWorld({ cases: 1, intercept: (tool) => (tool === 'find-mind-map.ts' ? { code: 0, output: JSON.stringify({ schema: 'mind-map-search@1', title: TITLE, offered: [], count: 0, ...found }) } : undefined) });
    return { w, result: await w.run(startArgs({ subject: undefined, title: TITLE })) };
  };
  const one = await look({ found: map(1), count: 1 });
  assert.equal(one.result.status, 'done', String(one.result.reason));
  assert.deepEqual([Buffer.from(word(one.w.commands[0]!, '--title'), 'base64').toString('utf8'), word(openOf(one.w), '--subject')], [TITLE, 'agile:mindmap:900001']);
  assert.match(String(one.result.reply), /900001/);
  assertMatchesWorkflowCommands(one.w.commands);
  const several = await look({ offered: [map(1), map(2)], count: 2 });
  assert.deepEqual([several.result.status, (several.result.options as Array<{ subject: string }>).map(({ subject }) => subject), several.w.commands.length], ['needs_decision', ['agile:mindmap:900001', 'agile:mindmap:900002'], 1]);
  // One with a title like it is named, and nobody is asked to take it.
  const similar = await look({ offered: [map(3, TITLE + '（重构）')], count: 1, alike: true });
  assert.deepEqual([similar.result.status, similar.w.commands.some((command) => toolOf(command) === 'open-compile.ts')], ['stopped', false]);
  assert.match(String(similar.result.reason), /900003/);
});

// On 2026-12-27 a user stopped a compile because it had no specification, and started it again in the same folder with one. It went on without for 26 minutes, and he had to take another folder.
/** A folder with a compile of two cases that has written both and stopped before its workbook, until `on`. */
const halfWay = async (options: Parameters<typeof makeWorld>[0] = {}, first: Record<string, unknown> = {}, prepare = (): void => {}) => {
  let silent = true;
  const { intercept, ...rest } = options, w = await makeWorld({ cases: 2, ...rest, intercept: (tool, argv, ...more) => (silent && tool === 'open-merge.ts' ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成' } : intercept?.(tool, argv, ...more)) });
  prepare();
  assert.equal((await w.run(startArgs(first))).status, 'stopped');
  return { w, on: () => { silent = false; } };
};
const openedIn = (w: World): number => ranTool(w.commands, 'open-compile.ts'), setAsideIn = (): string[] => readdirSync('.').filter((name) => name.startsWith('previous-compile-')).sort();

test('a user who wants to begin anew, or names other specifications than the compile of the folder has, gets a new compile in the same folder', async () => {
  const names = (): void => { for (const [name, path] of [['first.json', FIRST.path], ['other.json', SECOND.path]] as const) writeFileSync(name, JSON.stringify([{ file: externalOf(path) }])); };
  for (const [first, then, bound] of [[{}, { previous: 'anew' }, undefined], [{}, { spec: 'other.json' }, SECOND.path], [{ spec: 'first.json' }, { spec: 'none' }, undefined]] as Array<[Record<string, unknown>, Record<string, unknown>, string | undefined]>) {
    const { w, on } = await halfWay({}, first, names);
    on();
    const done = await w.run(startArgs({ ...first, ...then }));
    assert.deepEqual([done.status, openedIn(w), setAsideIn(), readJson('open-compile.json').spec], ['done', 2, ['previous-compile-1'], bound === undefined ? undefined : [externalOf(bound)]], JSON.stringify(then) + ' ' + String(done.reason ?? ''));
    assertMatchesWorkflowCommands(w.commands);
  }
});

test('what a set-aside that was cut has left is put away before anything is opened, and that compile is whole again in one place', async () => {
  // Until 3.53.0 the open record and the state went first and the rounds last: the returns that stayed were taken for the first test execution of the new compile.
  const old = await makeWorld({ cases: 1 });
  assert.equal((await old.run(startArgs())).status, 'done');
  for (const name of readdirSync('.')) if (!['scope.md', 'returns-1', 'plans-1'].includes(name)) await rm(name, { recursive: true });
  const ran = old.deviceRuns.n, after = await old.run(startArgs());
  assert.deepEqual([after.status, old.deviceRuns.n - ran, existsSync(join('previous-compile-1', 'returns-1'))], ['done', 1, true], String(after.reason ?? ''));

  const kept = 'previous-compiles.json', { w, on } = await halfWay();
  on();
  const all = readdirSync('.');
  assert.equal((await w.run(startArgs({ previous: 'anew' }))).status, 'done');
  const register = readJson(kept), names = register.compiles[0].names as string[];
  for (const from of [1, Math.floor(names.length / 2), names.length - 1]) {
    for (const name of readdirSync('.')) if (!all.includes(name) && name !== 'previous-compile-1') await rm(name, { recursive: true });
    for (const name of names) await rm(name, { recursive: true, force: true });
    for (const name of names.slice(from)) if (existsSync(join('previous-compile-1', name))) renameSync(join('previous-compile-1', name), name);
    writeFileSync(kept, JSON.stringify({ ...register, compiles: [{ ...register.compiles[0], moved: false }] }));
    const done = await w.run(startArgs());
    assert.deepEqual([done.status, setAsideIn(), names.filter((name) => !existsSync(join('previous-compile-1', name)))], ['done', ['previous-compile-1'], []], from + ' ' + String(done.reason ?? ''));
  }
  // The list is read back from a file of the work folder. A name in it that leads out of the folder moved what lies there.
  writeFileSync(join('..', 'beside.txt'), 'another folder');
  for (const wrong of [{ names: [join('..', 'beside.txt')] }, { into: '..' }]) {
    writeFileSync(kept, JSON.stringify({ ...register, compiles: [{ ...register.compiles[0], moved: false, ...wrong }] }));
    assert.deepEqual([(await w.run(startArgs())).kind, existsSync(join('..', 'beside.txt'))], ['folder_changed', true]);
  }
});

test('a workbook of the compile before that is still on the devices is waited for before the next one is handed in, and an environment that it takes meanwhile costs none of the tries', async () => {
  let left = 2, refusals = 8;
  const at: string[] = [], { w, on } = await halfWay({ previousJobs: () => ({ active: left > 0 ? left-- : 0 }), noJob: () => (refusals-- > 0 ? (left = 1, { fact: '合成：测试环境正被另一份测试执行占用' }) : undefined),
    intercept: (tool, argv) => { const what = tool === 'open-merge.ts' ? 'merge' : argv[0] === 'previous-jobs' ? 'asked' : argv[0] === 'collect' ? 'collected' : undefined; if (what) at.push(what); return undefined; } });
  on();
  const done = await w.run(startArgs({ previous: 'anew' }));
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  assert.deepEqual([at[0], at.indexOf('asked') < at.lastIndexOf('merge')], ['collected', true], 'only the hand-in waits: ' + at.join(' '));
});

test('a launch that has lost the folder to another ends at its next command, and writes nothing into the folder any more', async () => {
  let taken = false;
  const w: World = await makeWorld({ cases: 2, intercept: async (tool, argv) => {
    // The user says "begin anew" in another window while a writer of this launch is at work.
    if (!taken && tool === 'pipeline.ts' && argv[0] === 'next' && argv.includes('--finished')) { taken = true; writeFileSync(LAUNCH_FILE, JSON.stringify({ schema: 'compile-launch@1', launch: 'another' })); cpSync('pipeline.json', 'before.json'); }
    return undefined;
  } });
  const ended = await w.run(startArgs());
  assert.deepEqual([ended.status, ended.kind, readFileSync('pipeline.json', 'utf8') === readFileSync('before.json', 'utf8')], ['stopped', 'taken_over', true], String(ended.detail ?? ended.reason));
});

test('what the devices brought for another compile of the folder is not taken for a test execution of this one', async () => {
  const { w, on } = await halfWay();
  // The launch before was waiting for the devices when the user began anew, and its command ended after that.
  assert.equal((await w.run(startArgs({ previous: 'anew' }))).status, 'stopped');
  on();
  mkdirSync('returns-1');
  writeFileSync(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', format: RETURNS_FORMAT, run: 'run_01mergeofthecompilebefore', jobs: [{ job: 'aaaa', plan_run: 'run_01planofthecompilebefore00', ended: 'done', outcome: 'effective', missing_facts: [], rows: [0, 1].map((n) => ({ item: autoidOf(n), verdict: 'pass' })) }] }));
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, w.deviceRuns.n], ['done', 1], String(done.reason ?? ''));
});

// Until 3.53.0 the last line on the screen gave the counts of the last part behind the reply for the whole, and a stop by the user those of the part that was at work.
test('of a compile that an earlier version cut into parts the numbers of one part are not told as those of the whole, and that nothing is bound is told as of any other', async () => {
  const written = (path: string, value: unknown): string => { mkdirSync(dirname(path), { recursive: true }); const text = JSON.stringify(value); writeFileSync(path, text); return createHash('sha256').update(text).digest('hex'); };
  const receipt = (ids: readonly string[]) => ({ schema: 'case-delivery@1', incomplete: false, totals: { cases: ids.length, accepted: 0, failed: ids.length, unsettled: 0, unrun: 0 }, cases: ids.map((autoid) => ({ autoid, title: '合成用例', status: 'failed' })), dispatches: [], pass_volume: null });
  const run = (name: string): string => 'run_' + name.padEnd(26, '0'), others = [1, 2, 3].map((n) => '88000000000000100' + n);
  const state = { schema: 'compile-pipeline@1', width: 6, max_attempts: 5, model: 'synthetic-model', recompose_run: run('recompose1'), plan_run: run('plan1'), recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records', open: 'open-compile.json',
    cases: others.map((autoid, n) => ({ k: '0' + n, autoid, title: '合成用例', recompose: { index: '0' + n, item: 'n/r' + n }, plan: { index: '0' + n, item: 'doc:' + n }, stage: 'ready', record_accepted: true, attempts: { recompose: 1, write: 1 } })) };
  let silent = true;
  const w = await makeWorld({ cases: 2, assemble: ({ words }) => { const out = words[words.indexOf('--out') + 1]!; return { code: 0, out: JSON.stringify({ out, hints: [], totals: { cases: 2 }, counts: '通过 0 条，没有通过 2 条', files: { 'delivery.json': written(join(out, 'delivery.json'), receipt([autoidOf(0), autoidOf(1)])) }, reply: '合成：第二段的答复', cases: [] }) }; },
    intercept: (tool) => (tool === 'assemble-scopes.ts' ? { code: 0, output: JSON.stringify({ out: 'delivery-final', totals: { cases: 5 }, files: { 'delivery.json': 'synthetic' }, hints: [], reply: '合成：全部五条的答复', cases: [], booking: null }) } : silent && tool === 'download-returns.ts' ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成' } : undefined) });
  const cut = compileScopes({ report: { schema: 'mindmap-read@1', source_sha256: 'e'.repeat(64), cases: [...others, autoidOf(0), autoidOf(1)].map((autoid) => ({ autoid, excluded: [] })) } as never, size: 3 }), selection = selectionOf(cut, { asked: namedCases({}) });
  const record = { schema: 'open-compile@1', ready: true, subject: 'agile:mindmap:900001', product: 'widget', build: 'Fixture_Build_A', booking: BOOKING, recompose_run: run('recompose1'), recompose_record: 'rec:' + 'a'.repeat(64), plan_run: run('plan1'), scope: cut.scopes[0], source: cut.source, selection };
  written('open-compile.json', record); written('pipeline.json', state);
  await saveSchedule(recordDelivery(initialSchedule(record as never, selection), state as never, { path: 'delivery-1', sha256: written('delivery-1/delivery.json', receipt(others)) }));
  for (const k of ['00', '01']) written(join('compile-scopes', '2', 'records', k + '.json'), {});
  assert.equal((await w.run(startArgs())).status, 'stopped');
  const stopped = String((await w.run(startArgs({ stop: true }))).reason);
  assert.ok(stopped.startsWith('已按您的要求停下编译') && !/共 \d+ 条用例/.test(stopped), stopped);
  silent = false;
  const done = await w.run(startArgs());
  assert.deepEqual([done.status, ownReply(done), w.logs.at(-1)], ['done', BARE + '\n合成：全部五条的答复', '交付已完成'], String(done.reason ?? ''));
});

test('a specification that was found and that the Hub cannot give when the compile is opened is left out, and the compile is opened without it', async () => {
  let opens = 0;
  const refusal = { code: SYSEXITS.EX_DATAERR, output: '合成：规格书读不到。\n' + kindLine({ kind: 'specification_unreadable', what: SECOND.path }) };
  const w = await makeWorld({ cases: 1, intercept: (tool, argv) => {
    if (tool === 'open-compile.ts') return opens++ ? undefined : refusal;
    if (tool !== 'find-specifications.ts') return undefined;
    if (!argv.includes('--refused')) return searched({ numbers: NUMBERS, found: [FIRST, SECOND] });
    assert.equal(Buffer.from(argv[argv.indexOf('--refused') + 1]!, 'base64').toString('utf8'), SECOND.path);
    return searched({ numbers: NUMBERS, found: [FIRST], unreadable: [SECOND.name] });
  } }), done = await w.run(startArgs({ spec: undefined }));
  assert.equal(done.status, 'done', String(done.reason));
  assert.ok(String(done.reply).includes('Hub 读不出《spec-SW_Spec_widget2_relay》，没有带。'), String(done.reply));
  assertMatchesWorkflowCommands(w.commands);
  // One that the user named himself stops the compile, for he can put it right.
  writeFileSync('spec.json', JSON.stringify([{ file: externalOf(SECOND.path) }]));
  const own = await makeWorld({ cases: 1, intercept: (tool) => (tool === 'open-compile.ts' ? refusal : undefined) }), stopped = await own.run(startArgs({ spec: 'spec.json' }));
  assert.deepEqual([stopped.status, stopped.kind], ['stopped', 'specification_unreadable']);
});
