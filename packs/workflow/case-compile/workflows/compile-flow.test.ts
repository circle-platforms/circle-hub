import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { labelOf } from '../functions/generated/vocabulary.ts';
import { MAX_ROUNDS, MAX_VOLUMES } from '../functions/delivery.ts';
import { SYSEXITS } from '../functions/sysexits.ts';
import { lookupFixture, writeLookupDownload } from '../testing/lookup-fixture.ts';
import { commandApproved, commandSegments } from '../testing/circle-approval.ts';
import { renderTaskBrief, SUBAGENT_ROLES } from '../functions/subagent-roles.ts';
import { autoidOf, BOOKING, draftPlan, draftRun, LOG_LINE, makeWorld, RECOMPOSE_RUN, SECRETS, SKILL, startArgs, type Options } from '../testing/flow-bench.ts';
import { runCheckPlan } from '../tools/check-plan.ts';

const SOURCE = readFileSync(new URL('./compile-flow.js', import.meta.url), 'utf8');
const COMMANDS_DECL = JSON.parse(readFileSync(new URL('./compile-flow.commands.json', import.meta.url), 'utf8')) as {
  schema: string; workflow: string;
  commands: Array<{ id: string; tool: string; subcommand: string | null; stdin: string[]; options: Record<string, string>; optional?: string[] }>;
};
const PLACEHOLDERS = ['%HUB_URL%', '%PLUMB_URL%', '%HUB_TOKEN%', '%PLUMB_API_KEY%', '%JEV_API_KEY%'];
const CATEGORY_RE = /^(参数无效|无权限|不存在|已被占用|暂时不可用)：[\s\S]+。$/;
const quote = (value: string): string => process.platform === 'win32' ? '"' + value + '"' : "'" + value + "'";
const wordsOf = (line: string): string[] => [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
const commandLine = (command: string): string => command.split('\n')[0]!.replace(/^\(echo [^)]*\) \| /, '');
const toolOf = (c: string): string => commandLine(c).replace(/^node ["'][^"']*\/(?:recompose|case-compile)\/tools\/|^node ["'][^"']*\/tools\//, '').split(/["']/)[0]!;
const shape = (cs: string[]): string[] => cs.map((c) => { const t = toolOf(c), w = commandLine(c).slice(commandLine(c).indexOf(t) + t.length + 2).split(' '); return t === 'pipeline.ts' ? t + ' ' + w[0] : t; });
const word = (c: string, name: string): string => { const f = wordsOf(commandLine(c)); return f[f.indexOf(name) + 1]!; };
const readJson = (path: string): any => JSON.parse(readFileSync(path, 'utf8'));
const failFirstTwo: Options = { verdict: (run) => (run < 3 ? 'fail' : 'pass'), slices: 1 };

function assertMatchesWorkflowCommands(commands: readonly string[]): void {
  for (const command of commands) {
    const [first, ...rest] = command.split('\n'), heredoc = first!.endsWith(" <<'EOF'");
    const tokens = wordsOf(commandLine(command).slice(0, heredoc ? -" <<'EOF'".length : undefined));
    const scriptMatch = /\/([^/'"]+\/tools\/[a-z-]+\.ts)$/.exec(tokens[1]!);
    assert.ok(scriptMatch, command);
    const tool = scriptMatch[1]!, sub = tool.endsWith('/pipeline.ts') ? tokens[2]! : null, opts = new Set<string>();
    for (let i = sub ? 3 : 2; i < tokens.length; i += 2) { assert.ok(tokens[i]!.startsWith('--'), command); opts.add(tokens[i]!.slice(2)); }
    const stdin = heredoc ? rest.slice(0, rest.indexOf('EOF')) : first!.includes('(echo ') ? PLACEHOLDERS.filter((name) => name !== '%HUB_URL%' && name !== '%PLUMB_URL%' && first!.includes(name)) : [];
    const matched = COMMANDS_DECL.commands.some((spec) => {
      if (spec.tool !== tool || spec.subcommand !== sub || JSON.stringify(spec.stdin) !== JSON.stringify(stdin)) return false;
      const optSet = new Set(spec.optional ?? []), declared = new Set(Object.keys(spec.options));
      return [...opts].every((o) => declared.has(o)) && [...declared].filter((d) => !optSet.has(d)).every((r) => opts.has(r));
    });
    assert.ok(matched, `command not covered by compile-flow.commands.json: ${first}\n${JSON.stringify({ tool, sub, stdin, options: [...opts] })}`);
  }
}

test('workflow metadata, VM determinism, generated vocabulary labels, and command declaration schema hold', () => {
  assert.ok(SOURCE.startsWith('export const meta = {\n'));
  const literal = SOURCE.slice('export const meta = '.length, SOURCE.indexOf('\n}\n') + 2);
  const meta = new Function('return ' + literal)() as { name: string; phases: Array<{ title: string }> };
  assert.equal(meta.name, 'compile-flow');
  assert.ok(!/\$\{/.test(literal), 'no template in meta');
  assert.equal(/^export const meta = \{[\s\S]*?\bname:\s*['"]([A-Za-z0-9][A-Za-z0-9_-]{0,63})['"]/.exec(SOURCE.slice(0, 4000))?.[1], 'compile-flow');
  const stripped = SOURCE.replace(/^\/\/.*$/gm, '');
  for (const p of [/\bimport\b/, /\brequire\(/, /Date\.now|new Date\b|\bDate\(/, /Math\.random/, /Intl\.\w+\(\s*\)/, /setTimeout|setInterval/, /process\./]) assert.ok(!p.test(stripped), String(p));
  const titles = new Set(meta.phases.map((p) => p.title));
  for (const used of [...SOURCE.matchAll(/phase\('([^']+)'\)|phase:\s*'([^']+)'/g)].map((m) => (m[1] ?? m[2])!)) assert.ok(titles.has(used), used);
  assert.ok(!existsSync(new URL('./compile-loop.js', import.meta.url)));
  const words = /const WORD = \{ invalid: '([^']+)', missing: '([^']+)', denied: '([^']+)', occupied: '([^']+)', unavailable: '([^']+)' \}/.exec(SOURCE)!;
  assert.deepEqual([words[1], words[2], words[3], words[4], words[5]], ['invalid_parameters', 'not_found', 'permission_denied', 'occupied', 'temporarily_unavailable'].map((c) => labelOf('call_error_category', c as any)));
  assert.deepEqual([COMMANDS_DECL.schema, COMMANDS_DECL.workflow, COMMANDS_DECL.commands.length >= 16], ['workflow-commands@1', 'compile-flow', true]);
  const tool = (name: string) => readFileSync(new URL('../tools/' + name, import.meta.url), 'utf8');
  for (const [n, p] of [['download-returns.ts', '测试执行还没有结束'], ['open-compile.ts', 'open-compile-ready@1'], ['open-compile.ts', 'open-compile-error@1'], ['open-compile.ts', 'open-compile-wait@1'], ['open-compile.ts', "const WAIT_NOTE = '等待：'"]] as const) assert.ok(tool(n).includes(p), n + ': ' + p);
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
    'task-brief.ts', 'pipeline.ts note', 'pipeline.ts rework',
    ...roundShape(['pipeline.ts position', 'pipeline.ts resume', 'pipeline.ts next', 'pipeline.ts position']),
    'task-brief.ts', 'pipeline.ts note', 'pipeline.ts rework',
    ...roundShape(['pipeline.ts position', 'pipeline.ts resume', 'pipeline.ts next', 'pipeline.ts position']),
    'assemble-delivery.ts',
  ]);
  const cp = readJson('compile-checkpoint.json');
  assert.deepEqual([cp.schema, cp.node, cp.verified, Boolean(cp.idempotency['compile:open_compile:1']), Boolean(cp.idempotency['compile:deliver:delivery-1'])], ['compile-checkpoint@1', 'deliver', 3, true, true]);
  assert.deepEqual([cp.relaunch_resubmits, cp.stopped_unsent, world.resubmits], [{}, {}, []], 'a compile that never stopped at an unsent dispatch resubmits nothing and records nothing of it');
  const at = (t: string, n = 0) => world.commands.filter((c) => toolOf(c) === t)[n]!;
  const ONE = process.platform === 'win32' ? '(echo %HUB_TOKEN%) | ' : "<<'EOF'\n%HUB_TOKEN%\nEOF", THREE = process.platform === 'win32' ? '(echo %HUB_TOKEN% & echo %PLUMB_API_KEY% & echo %JEV_API_KEY%) | ' : "<<'EOF'\n%HUB_TOKEN%\n%PLUMB_API_KEY%\n%JEV_API_KEY%\nEOF", run = (t: string) => SKILL + '/tools/' + t;
  const withStdin = (command: string, stdin: string) => process.platform === 'win32' ? `${stdin}${command}` : `${command} ${stdin}`;
  for (const command of world.commands.filter((line) => shape([line])[0] === 'pipeline.ts next')) {
    const label = word(command, '--finished');
    assert.ok(commandLine(command).includes(`--finished ${quote(label)}`), command);
  }
  assert.equal(at('open-compile.ts'), withStdin(`node ${quote(run('open-compile.ts'))} --hub %HUB_URL% --plumb %PLUMB_URL% --subject ${quote('agile:mindmap:900001')} --product ${quote('widget')} --build ${quote('Fixture_Build_A')} --booking ${quote(BOOKING)} --booking-acquired yes --out ${quote('open-compile.json')} --schedule ${quote('open-compile.json')}`, THREE));
  assert.equal(at('download-returns.ts', 0), withStdin(`node ${quote(run('download-returns.ts'))} --hub %HUB_URL% --run ${quote('run_01mergemergemergemerge01')} --out ${quote('returns-1')} --wait 420`, ONE));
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

const assembled = (cases: number, accepted: number) => ({ code: 0, out: JSON.stringify({ out: 'delivery-1', totals: { cases, accepted, failed: cases - accepted, unsettled: 0, unrun: 0 }, files: { 'case.xlsx': 'a'.repeat(64) }, runs: [], added_runs: [], hints: [], booking: { run: BOOKING, state: 'released' }, reply: '原始脑图共 ' + cases + ' 条用例：生成成功 ' + accepted + ' 条，失败 ' + (cases - accepted) + ' 条。', message: '交付目录已组好', cases: [] }) });

test('decision 264: the places go stage by stage: with eight cases and six places every case is given its recomposer before any case is given a writer, and six are at work at most', async () => {
  const world = await makeWorld({ cases: 8 }), result = await world.run(startArgs());
  assert.equal(result.status, 'done', JSON.stringify(result));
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
  // The delivery volumes follow the rounds: one case never passes, the next fails the first volume (run 4), the next the second (run 5), and the third volume delivers the last.
  const failsAt: Record<string, (run: number) => boolean> = { [autoidOf(0)]: (run) => run <= MAX_ROUNDS, [autoidOf(1)]: (run) => run === MAX_ROUNDS + 1, [autoidOf(2)]: (run) => run === MAX_ROUNDS + 2 };
  const volumes = await makeWorld({ cases: 4, verdict: (run, autoid) => (failsAt[autoid]?.(run) ? 'fail' : 'pass'), assemble: () => assembled(4, 1) }), rVolumes = await volumes.run(startArgs());
  assert.deepEqual([volumes.deviceRuns.n, rVolumes.status, [1, 2, 3, 4].map((n) => existsSync(join(`deliver-${n}`, 'open-compile.json')))], [MAX_ROUNDS + MAX_VOLUMES, 'done', [true, true, true, false]]);
  const autoWorld = await makeWorld({}), rAuto = await autoWorld.run(startArgs({ autoid: autoidOf(3) }));
  assertMatchesWorkflowCommands(autoWorld.commands);
  assert.deepEqual([rAuto.status, word(autoWorld.commands.find((c) => toolOf(c) === 'open-compile.ts')!, '--autoid'), readJson('open-compile.json').autoid], ['done', autoidOf(3), autoidOf(3)]);
});

test('args validation rejects malformed inputs and conflicting autoid/scope before any tool executes, while zero-manual-arg starts derive, default model, and surface ambiguity decisions', async () => {
  for (const [given, pattern] of [
    [{ subject: undefined }, /^参数无效：args\.subject 没有写。/],
    [{ build: "it's" }, /^参数无效：args\.build 要写成不含单引号、反斜杠和换行的文字。/],
    [{ judge: 'someone' }, /^参数无效：args\.judge 只能写 plumb、jev 或 model。/],
    [{ autoid: '100', scope: 'scope.json' }, /^参数无效：args\.autoid 只编译单条用例/],
    [{ autoid: '100', exclude: '200' }, /^参数无效：args\.autoid 只编译单条用例/],
  ] as const) {
    const world = await makeWorld({}), result = await world.run(startArgs(given));
    assert.equal(result.status, 'stopped'); assert.match(String(result.reason), CATEGORY_RE); assert.match(String(result.reason), pattern); assert.deepEqual(world.commands, []);
  }
  const minimal = { skill: SKILL, subject: 'agile:mindmap:900001' };
  const autoWorld = await makeWorld({}), autoDone = await autoWorld.run(minimal);
  assertMatchesWorkflowCommands(autoWorld.commands);
  const openCmd = autoWorld.commands.find((c) => toolOf(c) === 'open-compile.ts')!;
  assert.ok(!openCmd.includes('--booking ') && !openCmd.includes('--product ') && !openCmd.includes('--build '), openCmd);
  assert.deepEqual([autoDone.status, readJson('open-compile.json').booking, readJson('open-compile.json').product, readJson('open-compile.json').build, readJson('pipeline.json').model], ['done', BOOKING, 'widget', 'Fixture_Build_A', 'circle-session']);

  const ambigWorld = await makeWorld({
    openDecision: (argv) => argv.includes('--booking') ? undefined : {
      code: SYSEXITS.EX_DATAERR,
      output: '参数无效：当前账户同时持有多个有效测试环境预订。\n' + JSON.stringify({ schema: 'open-compile-decision@1', decision: 'booking', question: '请选择预订', options: [{ booking: BOOKING, label: 'bed-a' }, { booking: 'run_01otherotherother0', label: 'bed-b' }], pass_back: '补写 booking 后再启动 compile-flow' }),
    },
  });
  const paused = await ambigWorld.run(minimal);
  assert.deepEqual([paused.status, paused.question, (paused.options as Array<{ booking: string }>).length], ['needs_decision', '请选择预订', 2]);
  assert.equal((await ambigWorld.run({ ...minimal, booking: BOOKING })).status, 'done');
});

test('segmented open-merge crash before and after start_merge_run resumes idempotently without re-opening', async () => {
  let cutEarly = true;
  const early = await makeWorld({ intercept: (tool) => (tool === 'open-merge.ts' && cutEarly ? (cutEarly = false, mkdirSync('merge-1'), { code: SYSEXITS.EX_TEMPFAIL, output: '' }) : undefined) });
  const first = await early.run(startArgs());
  assert.equal(first.status, 'stopped'); assert.match(String(first.reason), CATEGORY_RE); assert.ok(!String(first.reason).includes('合并工具也许已经在 Hub 上开出了合并运行'));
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

test('decision 219: a dispatch the Hub did not send stops the flow with the reasons it gave, whatever their wording, and nothing is sent again until the flow is started again', async () => {
  // Two wordings of one reason, as the Hub itself writes both: the flow does the same for each (it once chose by a list of words whether to resubmit at once).
  for (const fact of ['合成：测试环境的预订已经过期', '合成：测试环境的预订已经到期']) {
    const w = await makeWorld({ unsent: (n) => (n === 1 ? fact : undefined) }), stopped = await w.run(startArgs());
    assert.equal(stopped.status, 'stopped');
    assert.ok(String(stopped.reason).startsWith('暂时不可用：这次测试执行没有发到设备（' + fact + '）。'), String(stopped.reason));
    assert.equal(w.resubmits.length, 0, 'nothing is resubmitted by itself');
    assert.equal((await w.run(startArgs())).status, 'done');
    assert.equal(w.resubmits.length, 1, 'the start again after the stop sent the plans once');
  }
  // A reason that reads like "send it again" stops the same way: the member decides by starting the flow again.
  const queued = await makeWorld({ unsent: (n) => (n === 1 ? { fact: '合成：作业尚未派发', next_action: '原样重交' } : undefined) }), stopQueued = await queued.run(startArgs());
  assertMatchesWorkflowCommands(queued.commands);
  assert.deepEqual([stopQueued.status, queued.resubmits.length, 'resubmitted_merges' in readJson('compile-checkpoint.json')], ['stopped', 0, false]);
});

// The Hub keeps the refusal of a dispatch it did not send: reading the returns again says it again until the plans are submitted again, and a submission made after the cause was handled is sent to the
// devices. `handled` is what the administrator or the member does between two launches. A stop ends its launch, so a launch that finds the stop recorded is a start again.
const BASELINE_MISSING = { fact: '本次测试环境尚未登记所需基线', next_action: '联系管理员登记本次环境所需基线，完成后重新核对本次环境' };
const MERGE_RUN = 'run_01mergemergemergemerge01';
const STOP_FIRST = '暂时不可用：这次测试执行没有发到设备（本次测试环境尚未登记所需基线）。按这些原因处理（联系管理员登记本次环境所需基线，完成后重新核对本次环境），处理好后再启动 compile-flow（参数不变），它从状态接着做；这次不算一轮测试执行，也不返工。';
const STOP_AFTER_RESUBMIT = '暂时不可用：这次测试执行没有发到设备（本次测试环境尚未登记所需基线）。重新启动后已原样重新提交 1 次仍未发到设备；按这些原因处理（联系管理员登记本次环境所需基线，完成后重新核对本次环境），处理好后再启动 compile-flow（参数不变），它从状态接着做；这次不算一轮测试执行，也不返工。';
function refusingHub(refusal = BASELINE_MISSING) {
  const hub = { handled: false, sent: 0 };
  const options: Options = { unsent: () => (hub.sent > 0 ? undefined : refusal), submitPlans: () => { if (hub.handled) hub.sent++; return undefined; } };
  return { hub, options };
}
const ranTool = (commands: readonly string[], name: string): number => commands.filter((c) => toolOf(c) === name).length;

test('a launch that finds the flow stopped at a dispatch the Hub did not send resubmits the plans once, before it reads the stored refusal again, so that what was fixed reaches the Hub', async () => {
  const { hub, options } = refusingHub(), world = await makeWorld(options);
  const stopped = await world.run(startArgs());
  assert.equal(stopped.status, 'stopped'); assert.match(String(stopped.reason), CATEGORY_RE);
  assert.equal(stopped.reason, STOP_FIRST);
  assert.deepEqual([ranTool(world.commands, 'submit-plans.ts'), readJson('compile-checkpoint.json').relaunch_resubmits], [0, {}], 'the stop sends nothing and records no resubmission');

  // The administrator registers the baseline, the member starts the flow again with the same arguments, and the Hub sends what it is given from now on.
  hub.handled = true;
  const mark = world.commands.length, done = await world.run(startArgs());
  assertMatchesWorkflowCommands(world.commands);
  assert.deepEqual([done.status, done.delivery], ['done', 'delivery-1']);
  const second = world.commands.slice(mark), resubmit = second.find((c) => toolOf(c) === 'submit-plans.ts')!;
  assert.deepEqual(shape(second).slice(0, 6), ['pipeline.ts position', 'pipeline.ts inputs', 'pipeline.ts checkpoint', 'submit-plans.ts', 'pipeline.ts position', 'download-returns.ts'], 'the launch asks the Hub first (decision 236); the checkpoint is saved before the plans go out, and they go out before the refusal is read again');
  assert.deepEqual([ranTool(second, 'submit-plans.ts'), ranTool(second, 'open-merge.ts'), world.resubmits], [1, 0, [{ run: MERGE_RUN, model: 'synthetic-model', plans: 'plans-1' }]], 'the plans go once, as they are, and nothing is merged again');
  assert.equal(word(resubmit, '--timeout-sec'), '480');
  assert.equal(world.labels[mark + second.indexOf(resubmit)], '重新启动后原样重新提交计划 ' + MERGE_RUN);
  assert.ok(world.logs.includes('上次停在没有发到设备的测试执行上，这次重新启动：已原样重新提交 1 次（' + MERGE_RUN + '），再读回传'), world.logs.join('\n'));
  assert.equal(readJson('compile-checkpoint.json').relaunch_resubmits[MERGE_RUN], 'returns-2');
});

test('what was resubmitted after a start again is still not sent: the stop says so, and each launch resubmits once and never twice for one returns directory', async () => {
  const world = await makeWorld({ unsent: () => BASELINE_MISSING });
  const launches: Array<{ status: unknown; reason: unknown; submitted: number; read: number; resubmitted: string | undefined; stopped: string | undefined }> = [];
  for (let n = 0; n < 3; n++) {
    const mark = world.commands.length, result = await world.run(startArgs()), ran = world.commands.slice(mark), saved = readJson('compile-checkpoint.json');
    launches.push({ status: result.status, reason: result.reason, submitted: ranTool(ran, 'submit-plans.ts'), read: ranTool(ran, 'download-returns.ts'), resubmitted: saved.relaunch_resubmits[MERGE_RUN], stopped: saved.stopped_unsent[MERGE_RUN] });
  }
  assert.deepEqual(launches.map((l) => [l.status, l.submitted, l.read]), [['stopped', 0, 1], ['stopped', 1, 1], ['stopped', 1, 1]], 'one resubmission for each start again, and the refusal is read once after it');
  assert.deepEqual(launches.map((l) => [l.resubmitted, l.stopped]), [[undefined, 'returns-2'], ['returns-2', 'returns-3'], ['returns-3', 'returns-4']], 'reading a refusal uses up the returns directory, so each resubmission and each stop is for a directory of its own');
  assert.deepEqual(launches.map((l) => l.reason), [STOP_FIRST, STOP_AFTER_RESUBMIT, STOP_AFTER_RESUBMIT]);
  assert.equal(world.resubmits.length, 2);
  assert.equal(readJson(join('returns-3', 'index.json')).jobs.length, 3, 'the Hub lists a refused job for each submission of the plans, and the stop tells their one fact once');
});

test('a resubmission after a start again that failed is not counted: the next launch sends the plans again', async () => {
  const { hub, options } = refusingHub(), refused = { code: SYSEXITS.EX_DATAERR, output: '参数无效：Hub 这次没有接受自动化用例。请核对后重试。' };
  let failing = true;
  const world = await makeWorld({ ...options, submitPlans: (call) => (failing ? refused : options.submitPlans!(call)) });
  assert.equal((await world.run(startArgs())).status, 'stopped');
  hub.handled = true;
  let mark = world.commands.length;
  const failed = await world.run(startArgs());
  assertMatchesWorkflowCommands(world.commands);
  assert.deepEqual([failed.status, failed.reason], ['stopped', '参数无效：Hub 这次没有接受自动化用例。请核对后重试。再启动 compile-flow（参数不变），它从状态接着做。']);
  assert.deepEqual(shape(world.commands.slice(mark)), ['pipeline.ts position', 'pipeline.ts inputs', 'pipeline.ts checkpoint', 'submit-plans.ts', 'pipeline.ts checkpoint'], 'the stop is at once: the stored refusal is not read again as if the plans had gone');
  assert.deepEqual(readJson('compile-checkpoint.json').relaunch_resubmits, {}, 'what did not reach the Hub is no resubmission');

  failing = false; mark = world.commands.length;
  const done = await world.run(startArgs());
  assert.deepEqual([done.status, ranTool(world.commands.slice(mark), 'submit-plans.ts'), world.resubmits.length, readJson('compile-checkpoint.json').relaunch_resubmits[MERGE_RUN]], ['done', 1, 2, 'returns-2']);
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
  assert.equal(waited.status, 'stopped'); assert.match(String(waited.reason), /^暂时不可用：测试执行等了 \d+ 分钟还没有结束，设备输出尚未保存。/);
  assert.deepEqual([ranTool(world.commands.slice(mark), 'submit-plans.ts'), ranTool(world.commands.slice(mark), 'download-returns.ts')], [1, 12]);
  assert.deepEqual([readJson('compile-checkpoint.json').relaunch_resubmits[MERGE_RUN], readJson('compile-checkpoint.json').stopped_unsent[MERGE_RUN]], ['returns-2', 'returns-2'], 'no refusal was read, so the directory is the same one and has been resubmitted');

  mark = world.commands.length;
  const done = await world.run(startArgs());
  assert.deepEqual([done.status, ranTool(world.commands.slice(mark), 'submit-plans.ts'), world.resubmits.length], ['done', 0, 1], 'it only waits on, and sends nothing again');
});

test('a Hub that could not be polled until the end of a wait slice is an outage that counts, and the third one in a row stops the wait: it is not tests that are still running', async () => {
  // download-returns.ts ends a slice with exit 75 when the tests are still running and with exit 69 when the Hub did not answer its polls; both print an operation that is not done.
  const fact = 'Hub 不可达（ECONNREFUSED），已等待 420 秒并尝试 8 次仍未恢复';
  const outage = (run: string) => ({ code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：' + fact + '。请待 Hub 恢复后用同一命令继续等待。\n' + JSON.stringify({ name: 'operations/device-run/' + run, done: false, metadata: { schema: 'device-returns-operation@1', run, waited_seconds: 420, ended: ['running'] }, error: { code: SYSEXITS.EX_UNAVAILABLE, message: fact } }) });
  const world = await makeWorld({ intercept: (tool, argv) => (tool === 'download-returns.ts' ? outage(argv[argv.indexOf('--run') + 1]!) : undefined) });
  const stopped = await world.run(startArgs());
  assert.equal(stopped.status, 'stopped');
  assert.equal(world.commands.filter((c) => toolOf(c) === 'download-returns.ts').length, 3);
  assert.ok(String(stopped.reason).includes(fact), 'the stop says what the tool said');
});

test('deterministic read-only device-read.ts runs automatically for cleanup probes on aborted/failing or residue runs', async () => {
  const probe = { device: 'dev0', bed: 'bed-a', command: 'show widget residue' };
  const w1 = await makeWorld({ cleanupProbe: probe, abortedRun: true, verdict: (r) => (r < 2 ? 'fail' : 'pass') }), r1 = await w1.run(startArgs());
  assertMatchesWorkflowCommands(w1.commands);
  assert.deepEqual([r1.status, w1.deviceReads.length >= 1, w1.deviceReads[0]!.device, w1.deviceReads[0]!.line, existsSync(w1.deviceReads[0]!.out)], ['done', true, 'dev0', 'show widget residue', true]);

  const w2 = await makeWorld({ cleanupProbe: probe, unsent: () => ({ fact: '合成：存在环境残留未清理', next_action: '清环境后重试' }) }), r2 = await w2.run(startArgs());
  assert.equal(r2.status, 'stopped'); assert.match(String(r2.reason), CATEGORY_RE); assert.match(String(r2.reason), /已只读检查设备残留/);
  assert.deepEqual([w2.deviceReads.length, w2.resubmits.length], [1, 0]);
});

test('wait slices, plan/merge refusals, writeLoop outages/retries, and Circle execute/agent failures handle bounds safely', async () => {
  const wWait = await makeWorld({ slices: 13 }), sWait = await wWait.run(startArgs());
  assert.equal(sWait.status, 'stopped'); assert.match(String(sWait.reason), CATEGORY_RE);
  assert.deepEqual([wWait.commands.filter((c) => toolOf(c) === 'download-returns.ts').length, (await wWait.run(startArgs())).status, wWait.merges.size], [12, 'done', 1]);
  assert.equal(wWait.resubmits.length, 0, 'a start again after a stop that was not at an unsent dispatch sends no plans');

  const wMergeRef = await makeWorld({ refuse: (n) => (n === 1 ? { kind: 'merge', cases: [{ item: 'doc:00', requirement: 'workbook_verified', words: '合成：工作簿对不上' }] } : undefined) });
  assert.equal((await wMergeRef.run(startArgs())).status, 'done');
  assert.equal(word(wMergeRef.commands.find((c) => c.includes(' reopen '))!, '--refused'), join('merge-1', 'refused.json'));

  const wPlanCap = await makeWorld({ refuse: () => ({ kind: 'plan', cases: [{ item: 'doc:00', requirement: 'expected_grounded', words: '合成原话' }] }) }), sPlan = await wPlanCap.run(startArgs());
  assert.equal(sPlan.status, 'stopped'); assert.match(String(sPlan.reason), /^暂时不可用：Hub 一再不接受脚本合并，重新提交 2 次仍没有判正确/);

  const noCard = await makeWorld({ card: false });
  assert.match(String((await noCard.run(startArgs())).reason), /^不存在：工作目录里没有 scope\.md/);
  assert.deepEqual(shape(noCard.commands), ['pipeline.ts position']);

  const rejWorld = await makeWorld({ intercept: (tool) => (tool === 'open-compile.ts' ? Promise.reject(new Error('hook denied execute')) : undefined) }), rRej = await rejWorld.run(startArgs());
  assert.equal(rRej.status, 'stopped'); assert.match(String(rRej.reason), /^暂时不可用：hook denied execute/);

  const timeoutWorld = await makeWorld({ intercept: (tool) => (tool === 'open-compile.ts' ? { code: 1, output: 'Command ended: timeout' } : undefined) });
  assert.match(String((await timeoutWorld.run(startArgs())).reason), /^暂时不可用：Command ended: timeout/);

  const badAgent = await makeWorld({ cases: 3, ends: () => false }), rBad = await badAgent.run(startArgs());
  assert.deepEqual([rBad.status, badAgent.pauses], ['stopped', [60, 120, 180, 240, 300]]);

  const seen: Array<[string, string | undefined]> = [];
  const recovery = await makeWorld({ cases: 1, ends: (label, turn, options) => {
    seen.push([label, options.model]);
    return !label.startsWith('编写') || turn === 3;
  } });
  const recovered = await recovery.run(startArgs({ retry_models: ['alternate-a', 'alternate-b'] }));
  assert.equal(recovered.status, 'done');
  assert.deepEqual(seen.filter(([label]) => label.startsWith('编写')).map(([, model]) => model), [undefined, 'alternate-a', 'alternate-b']);
  assert.ok(seen.filter(([label]) => !label.startsWith('编写')).every(([,model]) => model === undefined));
  assert.equal(recovery.merges.size, 1);
  assert.deepEqual(recovery.pauses, []);


  let dlCalls = 0;
  const retryDl = await makeWorld({ intercept: (tool) => (tool === 'download-run.ts' && ++dlCalls === 1 ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：503 Service Unavailable' } : undefined) });
  assert.deepEqual([(await retryDl.run(startArgs())).status, dlCalls], ['done', 3]);
});

// A subagent's name is its stage and number followed by the mind map's id of its case.
const writer0 = '编写 00 · ' + autoidOf(0), recompose0 = '重组 00 · ' + autoidOf(0);
const savedDraft = (k: string, interval = 60) => 'cases/' + k + '/draft-' + createHash('sha256').update(draftPlan(k, interval)).digest('hex') + '.json';
const writeDraft = (k: string, interval = 60) => {
  mkdirSync('cases/' + k + '/plan', { recursive: true });
  const file = 'cases/' + k + '/plan/' + k + '.json';
  writeFileSync(file, draftPlan(k, interval));
  return file;
};

test('an interrupted writer gets its exact draft on immediate retry and restart without completing the assignment', async () => {
  const seen: Array<string | undefined> = [];
  const final = JSON.stringify({ ...JSON.parse(draftPlan('00', 61)), text: '合成修订计划' });
  const world = await makeWorld({
    writes: label => label !== writer0,
    async intercept(tool, words) {
      if (tool === 'pipeline.ts' && words[0] === 'init') await draftRun(readJson('open-compile.json').plan_run);
      return undefined;
    },
    async ends(label, turn, { model, prompt }) {
      if (label !== writer0) return true;
      seen.push(model);
      if (turn > 1) {
        const n = turn === 2 ? 60 : 61, path = savedDraft('00', n);
        assert.ok(prompt.includes(path));
        assert.equal(readFileSync(path, 'utf8'), draftPlan('00', n));
        assert.ok(!existsSync('cases/00/ready'));
      }
      const file = turn === 3 ? 'cases/00/plan/00.json' : writeDraft('00', turn === 1 ? 60 : 61);
      if (turn === 3) writeFileSync(file, final);
      const check = await runCheckPlan(['--file', file, '--run', 'plan-run']);
      assert.equal(check.code, 0, check.stderr);
      assert.equal(JSON.parse(check.stdout).ok, true);
      return turn === 3;
    },
  });
  const args = startArgs({ retry_models: ['alternate'] });
  assert.equal((await world.run(args)).status, 'stopped');
  assert.deepEqual(seen, [undefined, 'alternate']);
  assert.deepEqual([world.merges.size, world.deviceRuns.n, world.delivered.length], [0, 0, 0]);
  const saved = readJson('pipeline.json').cases[0];
  assert.deepEqual([saved.stage, saved.attempts.write, saved.ready_sha256], ['writing', 1, undefined]);
  assert.ok(!saved.action.description.includes(savedDraft('00')));
  assert.equal(world.pipelineCalls.filter(c => c.includes('check-plan.ts')).length, 0);
  const done = await world.run(args);
  assert.equal(done.status, 'done', String(done.reason));
  assert.deepEqual(seen, [undefined, 'alternate', undefined]);
  assert.equal(readFileSync(savedDraft('00'), 'utf8'), draftPlan('00'));
  assert.equal(readFileSync(savedDraft('00', 61), 'utf8'), draftPlan('00', 61));
  assert.equal(readFileSync('cases/00/ready/00.json', 'utf8'), final);
  for (const gate of ['check-plan.ts', 'cmd-verify-plumb.ts', 'fidelity-plumb.ts', 'fidelity-apply.ts'])
    assert.equal(world.pipelineCalls.filter(c => c.includes(gate)).length, 1, gate);
  assert.deepEqual([world.merges.size, world.deviceRuns.n, world.delivered.length], [1, 1, 1]);
  assertMatchesWorkflowCommands(world.commands);
});

test('the default pause hands the retry the refreshed prompt', async () => {
  const world = await makeWorld({
    async ends(label, turn, { prompt }) {
      if (label !== writer0) return true;
      if (turn === 1) {
        await draftRun(readJson('pipeline.json').plan_run);
        writeDraft('00');
        return false;
      }
      assert.ok(prompt.includes(savedDraft('00')));
      assert.equal(readFileSync(savedDraft('00'), 'utf8'), draftPlan('00'));
      return true;
    },
  });
  const result = await world.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason));
  assert.deepEqual(world.pauses, [60]);
  assert.equal(readJson('pipeline.json').cases[0].attempts.write, 1);
});


test('an assignment that did not run is sent again with the next model after the pause, once the subagents that were running have been handled', async () => {
  const attempts: Array<[string, string | undefined]> = [];
  const world = await makeWorld({
    cases: 3,
    ends(label, turn, { model }) {
      attempts.push([label, model]);
      return !(label === recompose0 && turn === 1);
    },
  });
  const result = await world.run(startArgs({ retry_models: ['alternate'], retry_delay_seconds: 17 }));
  assert.equal(result.status, 'done', String(result.reason));
  assertMatchesWorkflowCommands(world.commands);
  assert.deepEqual(attempts.filter(([, model]) => model), [[recompose0, 'alternate']]);
  assert.deepEqual(world.pauses, [17], 'the pause is taken once, when it is sent again');
  assert.equal(world.started.filter((label) => label === recompose0).length, 2);
  assert.equal(world.started.filter((label) => label.startsWith('重组 01 ') || label.startsWith('重组 02 ')).length, 2, 'the others were not sent again');
  for (const row of readJson('pipeline.json').cases) assert.deepEqual(row.attempts, { recompose: 1, write: 1 });
});

test('exhausting args.retry_models leaves the writer pending in the state and the next launch carries on from it', async () => {
  let available = false;
  const world = await makeWorld({ cases: 1, ends: (label) => available || label !== writer0 });
  const stopped = await world.run(startArgs({ retry_models: ['alternate'], retry_delay_seconds: 300 }));
  assert.deepEqual([stopped.status, world.pauses, world.started.filter((label) => label === writer0).length], ['stopped', [300], 2]);
  const pending = readJson('pipeline.json').cases[0];
  assert.deepEqual([pending.stage, pending.attempts], ['writing', { recompose: 1, write: 1 }]);
  available = true;
  assert.equal((await world.run(startArgs())).status, 'done');
  assert.equal(world.started.filter((label) => label === writer0).length, 3);
});

test('args.retry_models and args.retry_delay_seconds are refused with their position, the value received and the values allowed', async () => {
  for (const [args, said] of [
    [{ retry_models: 'alternate' }, /args\.retry_models 收到 alternate，要写成模型名的数组/],
    [{ retry_models: ['alternate', ' padded'] }, /args\.retry_models\[1\] 收到  padded，每项要写成非空/],
    [{ retry_models: [''] }, /args\.retry_models\[0\]/],
    [{ retry_delay_seconds: 301 }, /args\.retry_delay_seconds 收到 301，允许 0 到 300 的整数/],
    [{ retry_delay_seconds: 1.5 }, /args\.retry_delay_seconds 收到 1\.5/],
  ] as const) {
    const world = await makeWorld();
    const result = await world.run(startArgs(args));
    assert.equal(result.status, 'stopped');
    assert.match(String(result.reason), said);
  }
});

test('args.agent_timeout_seconds reaches every agent call, the failure analysis included, as maxDurationMs in milliseconds, and without it no call carries a limit', async () => {
  const limits = async (args: Record<string, unknown>) => {
    const seen = new Set<number | undefined>(), analysed = new Set<number | undefined>();
    const world = await makeWorld({ ...failFirstTwo, ends: (_label, _turn, options) => { seen.add(options.maxDurationMs); return true; }, attributor: (call) => { analysed.add(call.maxDurationMs); return undefined; } });
    assert.equal((await world.run(startArgs(args))).status, 'done');
    return { seen: [...seen], analysed: [...analysed] };
  };
  assert.deepEqual(await limits({ agent_timeout_seconds: 73 }), { seen: [73_000], analysed: [73_000] });
  assert.deepEqual(await limits({}), { seen: [undefined], analysed: [undefined] });
});

test('args.agent_timeout_seconds is refused with its position, the value received and the values allowed, before any tool runs', async () => {
  for (const [value, received] of [[0, '0'], [1.5, '1.5'], ['60', '60'], [2147484, '2147484'], [-3, '-3']] as const) {
    const world = await makeWorld();
    const result = await world.run(startArgs({ agent_timeout_seconds: value }));
    assert.equal(result.status, 'stopped');
    const reason = String(result.reason);
    for (const part of ['args.agent_timeout_seconds', received, '2147483']) assert.ok(reason.includes(part), reason);
    assert.deepEqual(world.commands, []);
  }
});

test('a subagent that did not run while others are running does not hold the loop: the others are handled without a wait and it is sent again when one of them has ended', async () => {
  // The three recomposers are sent together before the result of any is taken, and the one that does not run ends before the two that write a file:
  // whenever its end is taken, another is still running. (A later subagent could be the last one left on a crowded runner, and would then be waited for.)
  const one = '重组 01 · ' + autoidOf(1), zero = '重组 00 · ' + autoidOf(0);
  const w = await makeWorld({ cases: 3, ends: (label, start) => !(label === one && start === 1) });
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual(w.pauses, [], 'no wait: the other subagents were running');
  assert.equal(w.started.filter((label) => label === one).length, 2, 'the one that did not run is sent again');
  assert.ok(!w.labels.some((label) => label.includes('没有跑成')), 'the loop did not stand still for it');
  const again = w.started.lastIndexOf(one), handledFirst = w.labels.findIndex((label) => /^处理 重组 0[02] 的结果$/.test(label));
  assert.ok(again > 2 && handledFirst >= 0, 'another subagent ended and was handled, and only then was it sent again');

  // alone, it is waited for as before: nothing else can tell that the service answers
  const alone = await makeWorld({ cases: 1, ends: (label, start) => !(label === zero && start === 1) });
  assert.deepEqual([(await alone.run(startArgs())).status, alone.pauses, alone.started.filter((label) => label === zero).length], ['done', [60], 2]);
});

test('a subagent this Circle does not have stops the flow at once and names the skill that brings it; it is not asked again like a subagent that ran and gave nothing', async () => {
  const said = (type: string) => `agentType ${type} is not a subagent this session has; /agents lists them`;
  // The loop that dispatches the recomposer, the writer and the auditor treats each the same way; the bench dispatches the first two.
  const noWriter = await makeWorld({ refuses: (type) => (type === 'case-compile:compile-writer' ? said(type) : undefined) }), stopped = await noWriter.run(startArgs());
  assert.equal(stopped.status, 'stopped'); assert.match(String(stopped.reason), CATEGORY_RE);
  assert.ok(String(stopped.reason).startsWith('不存在：这台 Circle 派不出子代理 case-compile:compile-writer（编写 00）：' + said('case-compile:compile-writer') + '。这个子代理由 skill case-compile 提供：'), String(stopped.reason));
  assert.match(String(stopped.reason), /Hub 上安装这个 skill 以后.*Circle 连上 Hub 会自己把它装到本机；装好后再启动 compile-flow/);
  assert.deepEqual(noWriter.pauses, [], 'nothing was waited for: asking again cannot help');
  assert.equal(noWriter.started.filter((label) => label.startsWith('编写')).length, 0, 'the writer never started');

  const noAttributor = await makeWorld({ verdict: () => 'fail', slices: 1, refuses: (type) => (type === 'failure-attribution:failure-attributor' ? said(type) : undefined) }), second = await noAttributor.run(startArgs());
  assert.equal(second.status, 'stopped');
  assert.ok(String(second.reason).startsWith('不存在：这台 Circle 派不出子代理 failure-attribution:failure-attributor（失败分析 00）：'), String(second.reason));
  assert.match(String(second.reason), /由 skill failure-attribution 提供/);
});

test('failure analysis notes reject invalid evidence, keep UTF-8/quotes via pipeline.ts note, and assemble hints stop cleanly', async () => {
  const good = { judged: '无结论：设备不认这条命令（模型的判断，未经确认）', cause: '设备回答未知命令', remedy: '改用手册里的写法后再上机', evidence: LOG_LINE };
  const wRetry = await makeWorld({ verdict: (r) => (r < 2 ? 'fail' : 'pass'), attributor: ({ attempt }) => (attempt === 1 ? { ...good, evidence: '非原话' } : good) });
  assert.deepEqual([(await wRetry.run(startArgs())).status, wRetry.commands.filter((c) => c.includes(' note ')).length], ['done', 2]);

  const odd = { judged: '无结论：含\'单引号\'"双引号"\\斜杠😀\n换行\t制表', cause: 'it\'s 😀', remedy: '$HOME `echo` %HUB_TOKEN%', evidence: LOG_LINE };
  const wOdd = await makeWorld({ verdict: (r) => (r < 2 ? 'fail' : 'pass'), attributor: () => odd });
  assert.equal((await wOdd.run(startArgs())).status, 'done');
  assert.deepEqual(readJson(join('notes', '00.json')).cases[autoidOf(0)], { ...odd, round: 1 });
  assert.ok(!wOdd.commands.find((c) => c.includes(' note '))!.includes('%HUB_TOKEN%'));

  const brief = fileURLToPath(new URL('../tools/task-brief.ts', import.meta.url)), asked = wOdd.commands.filter((c) => toolOf(c) === 'task-brief.ts');
  await writeLookupDownload(word(asked[0]!, '--run'), lookupFixture());
  const words = wordsOf(asked[0]!.split('\n')[0]!).slice(2);
  assert.equal(spawnSync(process.execPath, [brief, ...words], { encoding: 'utf8', cwd: process.cwd() }).status, 0);

  const hint = { autoid: autoidOf(0), missing: '缺失事实', next_action: '补齐', legal_form: '{}' };
  const wHints = await makeWorld({ assemble: () => ({ code: SYSEXITS.EX_DATAERR, out: JSON.stringify({ out: 'delivery-1', hints: [hint] }) }) }), rHints = await wHints.run(startArgs());
  assert.equal(rHints.status, 'stopped'); assert.match(String(rHints.reason), CATEGORY_RE); assert.deepEqual([rHints.hints, rHints.delivery], [[hint], 'delivery-1']);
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
        message: '交付目录已组好',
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
  assert.equal(reworks.length, 1, 'one rework round: the case passed after it');
  // Only the case that failed was written again; the other four were carried over as they ran.
  assert.deepEqual(w.pipelineCalls.filter((call) => call.includes('carry-plans.ts')).map((call) => /--rework (\S+)/.exec(call)?.[1]), [failed]);
  // Decision 252: the runs of a later batch are opened once; its cases are handed in to its own recomposition run, from a directory of
  // its own, and read back from its own plan run; the first batch keeps the two runs the compile was opened with.
  const sent = (tool: string) => w.pipelineCalls.filter((call) => call.startsWith(tool + ' ')), flag = (call: string, name: string) => { const words = call.split(' '), at = words.indexOf(name); return at < 0 ? null : words[at + 1]!; };
  const distinct = (rows: string[]) => [...new Set(rows)].sort();
  assert.deepEqual(sent('case-compile/open-batch.ts').map((call) => flag(call, '--batch')), ['2', '3']);
  assert.deepEqual(distinct(sent('recompose/submit-records.ts').map((call) => flag(call, '--run') + ' ' + flag(call, '--records'))), [RECOMPOSE_RUN + ' records-submit', 'run_01batchrecomposebatch02 records-submit-b2', 'run_01batchrecomposebatch03 records-submit-b3'].sort());
  // the plan run opened for the rework takes in what the plan run of each later batch holds (the bench has the briefs from the
  // download, so no writer asks for one here: the stories of tests/story/step-12-flow-*.test.ts have the writers read them from the Hub)
  const reworked = sent('case-compile/refresh-late.ts').filter((call) => flag(call, '--item') === null && flag(call, '--from') !== null);
  assert.deepEqual([distinct(reworked.map((call) => String(flag(call, '--from')))), new Set(reworked.map((call) => flag(call, '--dir'))).size], [['run_01batchplanbatchplan002', 'run_01batchplanbatchplan003'], 1]);
});

test('a batch whose plans the Hub refuses collects them again once they are rewritten and is merged anew, and each batch has its own count of refusals', async () => {
  // Five cases in three batches; the first hand-in of every batch is refused for one case of that batch, the second is taken.
  const firstOf = ['00', '02', '04'];
  const w = await makeWorld({ cases: 5, batchSize: 2, refuse: (n) => (n % 2 === 1 ? { kind: 'plan', cases: [{ item: 'doc:' + firstOf[(n - 1) / 2], requirement: 'expected_grounded', words: '合成原话' }] } : undefined) });
  const result = await w.run(startArgs());
  assert.equal(result.status, 'done', String(result.reason ?? ''));
  // Three refusals in all, more than one batch may have, and no batch had more than one.
  const checkpoint = readJson('compile-checkpoint.json') as { refusals: number; batch_refusals: Record<string, number> };
  assert.deepEqual([checkpoint.refusals, checkpoint.batch_refusals], [3, { 1: 1, 2: 1, 3: 1 }]);
  // Every hand-in was of a fresh collection of the plans, into a directory of its own: the refused one is not gone on with.
  const merges = w.commands.filter((c) => toolOf(c) === 'open-merge.ts').map((c) => [word(c, '--plans'), word(c, '--out')].join(' '));
  assert.deepEqual([...new Set(merges)], ['plans-1 merge-1', 'plans-2 merge-2', 'plans-3 merge-1-b2', 'plans-4 merge-2-b2', 'plans-5 merge-1-b3', 'plans-6 merge-2-b3']);
  assert.equal(w.merges.size, 3, 'one merge run for each batch');
});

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
  assert.deepEqual(touched(mark), ['pipeline.ts position', 'pipeline.ts inputs', 'assemble-delivery.ts']);
  assertMatchesWorkflowCommands(world.commands);
  assert.equal(
    deliveries(mark)[0],
    first.replace(
      quote('delivery-1'),
      `${quote('delivery-3')} --booking ${quote(OTHER_BOOKING)} --booking-acquired yes`,
    ),
  );
  assert.ok(world.logs.some((line) => line.includes('不是创建运行记录里的那份')), 'the flow says in its log that it settles the booking this launch was given');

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
  const stopped = { code: 0, output: JSON.stringify({ message: '已按要求停下', stopped_at_step: '开运行前', active_remote_jobs: [], environment_released: true, booking: { run: OTHER_BOOKING, state: 'released' } }) };
  const world = await makeWorld({ intercept: (tool, argv) => (tool === 'pipeline.ts' && argv[0] === 'stop' ? (seen.push(argv), stopped) : undefined) });
  assert.equal((await world.run(startArgs({ stop: true, booking: OTHER_BOOKING }))).status, 'stopped');
  assertMatchesWorkflowCommands(world.commands);
  assert.deepEqual([seen[0]!.at(seen[0]!.indexOf('--booking') + 1), seen[0]!.includes('--booking-acquired')], [OTHER_BOOKING, true]);
  assert.equal((await world.run(startArgs({ stop: true, booking: OTHER_BOOKING, booking_acquired: false, keep_booking: true }))).status, 'stopped');
  assert.deepEqual([seen[1]!.includes('--booking'), seen[1]!.includes('--booking-acquired'), seen[1]!.includes('--keep-booking')], [true, false, true]);
  const { booking: _given, booking_acquired: _acquired, ...none } = startArgs({ stop: true });
  assert.equal((await world.run(none)).status, 'stopped');
  assert.deepEqual([seen[2]!.includes('--booking'), seen[2]!.includes('--booking-acquired')], [false, false]);
});

// A Hub that answers what the closing tools ask it: no successors of any plan run (nothing runs on the devices), and the release of a test-bed booking, which it keeps.
async function bookingHub(t: TestContext) {
  const { createServer } = await import('node:http');
  const released: string[] = [];
  const srv = createServer(async (req, res) => {
    const url = req.url ?? '';
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (url.startsWith('/run-export/') && url.endsWith('/successors')) { res.end(JSON.stringify({ schema: 'run-successors@1', run: url.split('/')[2]!, successors: [] })); return; }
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
  assert.deepEqual(String(again.reply).split('\n').slice(-2), ['编译开始时用的测试环境预订在此前已释放，这次没有再释放。', '这次启动给的测试环境预订已释放。']);

  // A booking the member brought is never released by the flow, and the reply says it stays; keeping it on request is said as asked.
  released.length = 0;
  const brought = await (await makeWorld({ cases: 1, writes: () => false, hubUrl: hub.url })).run(startArgs({ booking_acquired: false }));
  assert.deepEqual([brought.status, released, String(brought.reply).split('\n').at(-1)], ['done', [], '测试环境的预订仍保留（不是这次编译预订的）。不再使用时请要求释放。']);
  const asked = await (await makeWorld({ cases: 1, writes: () => false, hubUrl: hub.url })).run(startArgs({ keep_booking: true }));
  assert.deepEqual([released, String(asked.reply).split('\n').at(-1)], [[], '测试环境的预订按要求保留。']);
  // The member who asks for it to be released has it released: that is his word, not the flow's.
  const forced = await (await makeWorld({ cases: 1, writes: () => false, hubUrl: hub.url })).run(startArgs({ booking_acquired: false, release_booking: true }));
  assert.deepEqual([released, String(forced.reply).split('\n').at(-1)], [[BOOKING], '测试环境的预订已释放。']);

  // The tool that settles does not answer: what became of the booking is not known, and the reply says so.
  const silent = await makeWorld({ cases: 1, writes: () => false, intercept: (tool, argv) => (tool === 'pipeline.ts' && argv[0] === 'stop' && argv.includes('--end') ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：Hub 不可达（fetch failed）；核对 --hub 和网络后重跑本工具' } : undefined) });
  const unknown = await silent.run(startArgs());
  assert.equal(unknown.status, 'done');
  assert.equal(String(unknown.reply).split('\n').at(-1), '测试环境的预订是否已释放未知：暂时不可用：Hub 不可达（fetch failed）；核对 --hub 和网络后重跑本工具。请再要求释放一次，或请管理员检查。');
});

test('a launch that cannot open its compile releases the booking it took itself and says that a new one is needed; the next step is no longer to start again unchanged', async (t) => {
  const hub = await bookingHub(t), { released } = hub;
  const refusal = '暂时不可用：测试环境 bed-a 的执行器没有登记执行器规则的文档。请管理员在 Hub 所在的机器上运行 circle-hub executor documents <执行器> contract=<文档名> profile=<文档名>（<执行器> 写覆盖这套测试环境的执行器的名字），或在控制台的「连接」页填写，再开编译。';
  const refused = (tool: string) => (tool === 'open-compile.ts' ? { code: SYSEXITS.EX_UNAVAILABLE, output: refusal } : undefined);
  const world = await makeWorld({ hubUrl: hub.url, intercept: refused });
  const stopped = await world.run(startArgs());
  assertMatchesWorkflowCommands(world.commands);
  assert.equal(stopped.status, 'stopped'); assert.match(String(stopped.reason), CATEGORY_RE);
  assert.deepEqual(released, [BOOKING]);
  assert.equal(stopped.reason, refusal + '测试环境的预订已释放。处理这一行说的问题后，先重新预订测试环境，再启动 compile-flow：booking 写新预订的编号，booking_acquired 写 true，其余参数不变。');
  assert.ok(!String(stopped.reason).includes('参数不变），它从状态接着做'), 'the next step is not to start again unchanged: the booking it names is released');
  assert.deepEqual(shape(world.commands), ['pipeline.ts position', 'open-compile.ts', 'pipeline.ts stop']);
  const settle = world.commands[2]!;
  assert.ok(settle.includes('--end not_opened') && settle.includes('--booking ' + quote(BOOKING) + ' --booking-acquired yes'), settle);
  assert.ok(!settle.includes('--release-booking'), 'only a booking this launch took is released, whatever else was said');

  // A booking the member brought stays: nothing is asked of the Hub, and the stop says what it said before.
  released.length = 0;
  const brought = await makeWorld({ hubUrl: hub.url, intercept: refused });
  const kept = await brought.run(startArgs({ booking_acquired: false, release_booking: true }));
  assert.deepEqual([released, shape(brought.commands), kept.reason], [[], ['pipeline.ts position', 'open-compile.ts'], refusal + '处理这一行说的问题后再启动 compile-flow（参数不变），它从状态接着做。']);
  const asked = await (await makeWorld({ hubUrl: hub.url, intercept: refused })).run(startArgs({ keep_booking: true }));
  assert.deepEqual([released, asked.reason], [[], kept.reason]);

  // The tool that closes the launch does not answer: what became of the booking is not known, the stop says so, and its next step is the one it had.
  const mute = await makeWorld({ intercept: (tool, argv) => (tool === 'open-compile.ts' ? { code: SYSEXITS.EX_UNAVAILABLE, output: refusal } : tool === 'pipeline.ts' && argv[0] === 'stop' ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：Hub 不可达（fetch failed）' } : undefined) });
  const unknown = await mute.run(startArgs());
  assert.equal(unknown.reason, refusal + '测试环境的预订是否已释放未知：暂时不可用：Hub 不可达（fetch failed）。请再要求释放一次，或请管理员检查。处理这一行说的问题后再启动 compile-flow（参数不变），它从状态接着做。');

  // A compile that is open is not over: the stop of a launch that got as far as downloading its runs leaves the booking alone, as every stop of it did.
  const going = await makeWorld({ hubUrl: hub.url, intercept: (tool) => (tool === 'download-run.ts' ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：Hub 503' } : undefined) });
  const paused = await going.run(startArgs());
  assert.equal(paused.status, 'stopped');
  assert.deepEqual([released, going.commands.some((command) => command.includes(' --end '))], [[], false]);
});

// The Hub reads the manuals and the command tree of a build it has not read yet, which takes minutes. The open tool waits for it within a budget of its own and, when that is not enough, answers that the Hub is still reading,
// with nothing opened and nothing written. The flow runs the same command again, up to OPEN_WAITS runs in all, and keeps what this launch took for itself (the booking) while it does.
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
  const waits = world.logs.filter((line) => line.startsWith('Hub 还在读取这个构建的资料（手册、命令树）'));
  assert.equal(waits.length, 2, 'one line for each time the tool is run again');
  assert.match(waits[0]!, /^Hub 还在读取这个构建的资料（手册、命令树），这次等了 420 秒还没有读完；读取在 Hub 上继续，再创建一次运行（第 2\/\d+ 次）$/);
  assert.ok(world.logs.some((line) => line.startsWith('就绪：用例重组运行')), 'what the tool concluded is its first line, however many lines of waiting came before it');
  assert.deepEqual([released, world.commands.some((command) => command.includes(' --end '))], [[], false], 'a tool that waits is no refusal: the booking this launch took is not released');

  // The waits are used up: OPEN_WAITS runs in all, and then the stop that was always taken for a compile that could not be opened. The booking this launch took itself is released, once, and only then.
  const stuck = await makeWorld({ hubUrl: hub.url, intercept: (tool) => (tool === 'open-compile.ts' ? STILL_READING : undefined) });
  const stopped = await stuck.run(startArgs());
  assertMatchesWorkflowCommands(stuck.commands);
  assert.ok(OPEN_WAITS >= 2);
  assert.deepEqual(shape(stuck.commands), ['pipeline.ts position', ...Array.from({ length: OPEN_WAITS }, () => 'open-compile.ts'), 'pipeline.ts stop']);
  assert.equal(stopped.status, 'stopped'); assert.match(String(stopped.reason), CATEGORY_RE);
  assert.equal(stopped.reason, STILL_READING_LINE + '。测试环境的预订已释放。处理这一行说的问题后，先重新预订测试环境，再启动 compile-flow：booking 写新预订的编号，booking_acquired 写 true，其余参数不变。');
  assert.deepEqual(released, [BOOKING]);
  assert.equal(stuck.logs.filter((line) => line.startsWith('Hub 还在读取这个构建的资料（手册、命令树）')).length, OPEN_WAITS - 1);

  // A booking the member brought stays, as for every stop of this kind; the next step is the one it had.
  released.length = 0;
  const brought = await makeWorld({ hubUrl: hub.url, intercept: (tool) => (tool === 'open-compile.ts' ? STILL_READING : undefined) });
  const kept = await brought.run(startArgs({ booking_acquired: false }));
  assert.deepEqual([released, opensOf(brought.commands).length, kept.reason], [[], OPEN_WAITS, STILL_READING_LINE + '。处理这一行说的问题后再启动 compile-flow（参数不变），它从状态接着做。']);

  // Any other answer after a wait is handled as it always was: a question for the user leaves the booking alone, and a refusal releases the one this launch took.
  const asks = await makeWorld({ hubUrl: hub.url, intercept: (tool, _argv, count) => (tool === 'open-compile.ts' && count === 1 ? STILL_READING : undefined), openDecision: () => ({ code: SYSEXITS.EX_DATAERR, output: '参数无效：当前账户同时持有多个有效测试环境预订。\n' + JSON.stringify({ schema: 'open-compile-decision@1', decision: 'booking', question: '请选择预订', options: [{ booking: BOOKING, label: 'bed-a' }, { booking: OTHER_BOOKING, label: 'bed-b' }], pass_back: '补写 booking 后再启动 compile-flow' }) }) });
  const paused = await asks.run(startArgs());
  assert.deepEqual([paused.status, paused.question, opensOf(asks.commands).length, released], ['needs_decision', '请选择预订', 2, []]);
  const refusal = '暂时不可用：测试环境 bed-a 的执行器没有登记执行器规则的文档。请管理员核对后再开编译。';
  const refused = await makeWorld({ hubUrl: hub.url, intercept: (tool, _argv, count) => (tool === 'open-compile.ts' ? (count === 1 ? STILL_READING : { code: SYSEXITS.EX_UNAVAILABLE, output: refusal }) : undefined) });
  const stoppedAfter = await refused.run(startArgs());
  assert.deepEqual([stoppedAfter.status, opensOf(refused.commands).length, released], ['stopped', 2, [BOOKING]]);
  assert.ok(String(stoppedAfter.reason).startsWith(refusal + '测试环境的预订已释放。'), String(stoppedAfter.reason));
});

// Decision 232. The shape of 2026-12-08: a member's work folder holds a compile the Hub refused to merge more often than the flow asks; the packs and the knowledge were then
// updated with the fix, and the member asked to compile the mind map again in the same folder. A launch asks the Hub once whether a run opened now would seal what the folder's
// compile sealed: while it would, the launch goes on with that compile (and here can only merge the same plans once more); once it would not, the compile is set aside whole and
// the launch compiles from the start.
test('a launch asks the Hub whether the inputs of the folder\'s compile are the same now: it goes on with the compile while they are, and sets it aside and compiles from the start once they are not', async () => {
  let refusing = true, updated = false;
  const refused = [0, 1, 2].map((n) => ({ item: 'doc:0' + n, requirement: 'plan', words: '合成：修复轮数用完' }));
  const world = await makeWorld({ cases: 3, refuse: () => (refusing ? { kind: 'plan', cases: refused } : undefined), inputs: () => (updated ? { changed: ['knowledge', 'pack'] } : undefined) });
  const count = (from: number, name: string) => shape(world.commands.slice(from)).filter((c) => c === name).length;

  const stopped = await world.run(startArgs());
  assert.equal(stopped.status, 'stopped'); assert.match(String(stopped.reason), /^暂时不可用：Hub 一再不接受脚本合并，重新提交 2 次仍没有判正确/);
  assert.equal(count(0, 'pipeline.ts inputs'), 0, 'a launch that opens its compile asks nothing about it');

  // Nothing was updated: the launch goes on with the compile of the folder, which merges the same plans once and stops where it stopped.
  let mark = world.commands.length;
  const same = await world.run(startArgs());
  assert.deepEqual([same.status, count(mark, 'pipeline.ts inputs'), count(mark, 'open-compile.ts'), count(mark, 'open-merge.ts')], ['stopped', 1, 0, 1]);
  const refusals = readJson('compile-checkpoint.json').refusals as number, oldPlanRun = readJson('open-compile.json').plan_run as string;
  assert.ok(refusals > 2);

  // The knowledge and the workflow pack were updated, and the Hub accepts what is written under them.
  updated = true; refusing = false; mark = world.commands.length;
  const done = await world.run(startArgs());
  assert.equal(done.status, 'done');
  assert.deepEqual(shape(world.commands.slice(mark)).slice(0, 5), ['pipeline.ts position', 'pipeline.ts inputs', 'pipeline.ts set-aside', 'pipeline.ts position', 'open-compile.ts'], 'nothing of the old compile goes to the Hub again');
  assert.deepEqual([count(mark, 'pipeline.ts inputs'), count(mark, 'open-compile.ts')], [1, 1], 'asked once in a launch, and not about the compile the launch opened');
  assert.ok(world.logs.includes('这个目录里上一次编译用的资料已经更新（手册和命令树、工作流包）：它的文件已收进 previous-compile-1，这次从头重新编译'), world.logs.join('\n'));
  // The old compile is kept whole, with its count of refusals; the folder's compile is the new one and counts from nothing.
  for (const name of ['open-compile.json', 'pipeline.json', 'compile-checkpoint.json', join('plan-run', 'run.json'), join('recompose-run', 'run.json'), 'cases', 'records', 'plans-1']) assert.ok(existsSync(join('previous-compile-1', name)), name);
  assert.deepEqual([readJson(join('previous-compile-1', 'open-compile.json')).plan_run, readJson(join('previous-compile-1', 'compile-checkpoint.json')).refusals], [oldPlanRun, refusals]);
  assert.notEqual(readJson('open-compile.json').plan_run, oldPlanRun);
  assert.equal(readJson('compile-checkpoint.json').refusals, 0);
  assert.equal(world.merges.size, 1, 'the one merge run is the new compile\'s');
  assertMatchesWorkflowCommands(world.commands);
});

test('what the Hub cannot tell is not taken for changed, and a launch that names another mind map or another build than the folder\'s compile compiles what it names', async () => {
  // The Hub answers that it cannot tell, or the question fails: the launch goes on with the folder's compile and says so.
  for (const answer of [{ unknown: ['knowledge'] }, { fails: '暂时不可用：合成：连不上 Hub。' }]) {
    const world = await makeWorld({ inputs: () => answer });
    assert.equal((await world.run(startArgs())).status, 'done');
    const mark = world.commands.length;
    assert.equal((await world.run(startArgs())).status, 'done');
    assert.deepEqual(shape(world.commands.slice(mark)).filter((c) => c !== 'pipeline.ts checkpoint'), ['pipeline.ts position', 'pipeline.ts inputs', 'assemble-delivery.ts']);
    assert.ok(world.logs.some((line) => line.startsWith('Hub 现在答不出这份编译用的资料有没有更新（') && line.endsWith('）：照原样接着做')), world.logs.join('\n'));
    assert.ok(!existsSync('previous-compile-1'));
  }

  // Another mind map: the Hub is not asked, the folder's compile is set aside and the one named is opened.
  const other = await makeWorld({});
  assert.equal((await other.run(startArgs())).status, 'done');
  let mark = other.commands.length;
  assert.equal((await other.run(startArgs({ subject: 'agile:mindmap:900002' }))).status, 'done');
  assert.deepEqual(shape(other.commands.slice(mark)).slice(0, 4), ['pipeline.ts position', 'pipeline.ts set-aside', 'pipeline.ts position', 'open-compile.ts']);
  assert.ok(other.logs.includes('这个目录里上一次编译用的资料已经更新（脑图）：它的文件已收进 previous-compile-1，这次从头重新编译'));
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
  assert.deepEqual(shape(build.commands.slice(mark)).slice(0, 4), ['pipeline.ts position', 'pipeline.ts set-aside', 'pipeline.ts position', 'open-compile.ts']);
  assert.ok(build.logs.includes('这个目录里上一次编译用的资料已经更新（构建）：它的文件已收进 previous-compile-1，这次从头重新编译'));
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
  const asked = SUBAGENT_ROLES.filter((role) => role.tools.includes('execute')).flatMap((role) => [...renderTaskBrief({ role, caseRef: 'case-101', briefPath: 'briefs/01.md', outPath: 'out.json', skillDir: SKILL, scopeText: '范围', frozenRunDir: 'plan-run' }).matchAll(/`(node ["'][^`]+)`/g)].map((found) => found[1]!));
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
