import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { test } from 'node:test';
import { labelOf } from '../functions/generated/vocabulary.ts';
import { MAX_ROUNDS, MAX_VOLUMES } from '../functions/delivery.ts';
import { SYSEXITS } from '../functions/sysexits.ts';
import { lookupFixture, writeLookupDownload } from '../testing/lookup-fixture.ts';
import { autoidOf, BOOKING, LOG_LINE, makeWorld, RECOMPOSE_RUN, SECRETS, SKILL, startArgs, type Options } from '../testing/flow-bench.ts';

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
  for (const [n, p] of [['download-returns.ts', '上机验证还没有结束'], ['open-compile.ts', 'Plumb 判定服务没有就绪'], ['open-compile.ts', '问不到 Plumb 状态'], ['open-compile.ts', '就绪：']] as const) assert.ok(tool(n).includes(p), n + ': ' + p);
});

test('native Windows skill paths are accepted and command entry paths use portable separators', async () => {
  const native = SKILL.replaceAll('/', '\\');
  const world = await makeWorld({});
  assert.equal((await world.run(startArgs({ skill: native }))).status, 'done');
  assertMatchesWorkflowCommands(world.commands);
  const recompose = SKILL.replace(/case-compile$/, 'recompose');
  for (const command of world.commands) {
    assert.ok(
      commandLine(command).startsWith(`node "${SKILL}/tools/`) ||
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
  const at = (t: string, n = 0) => world.commands.filter((c) => toolOf(c) === t)[n]!;
  const ONE = process.platform === 'win32' ? '(echo %HUB_TOKEN%) | ' : "<<'EOF'\n%HUB_TOKEN%\nEOF", THREE = process.platform === 'win32' ? '(echo %HUB_TOKEN% & echo %PLUMB_API_KEY% & echo %JEV_API_KEY%) | ' : "<<'EOF'\n%HUB_TOKEN%\n%PLUMB_API_KEY%\n%JEV_API_KEY%\nEOF", run = (t: string) => SKILL + '/tools/' + t;
  const withStdin = (command: string, stdin: string) => process.platform === 'win32' ? `${stdin}${command}` : `${command} ${stdin}`;
  for (const command of world.commands.filter((line) => shape([line])[0] === 'pipeline.ts next')) {
    const label = word(command, '--finished');
    assert.ok(commandLine(command).includes(`--finished ${quote(label)}`), command);
  }
  assert.equal(at('open-compile.ts'), withStdin(`node ${quote(run('open-compile.ts'))} --hub %HUB_URL% --plumb %PLUMB_URL% --subject ${quote('agile:mindmap:900001')} --product ${quote('widget')} --build ${quote('Fixture_Build_A')} --booking ${quote(BOOKING)} --booking-acquired yes --out ${quote('open-compile.json')}`, THREE));
  assert.equal(at('download-returns.ts', 0), withStdin(`node ${quote(run('download-returns.ts'))} --hub %HUB_URL% --run ${quote('run_01mergemergemergemerge01')} --out ${quote('returns-1')} --wait 420`, ONE));
  assert.equal(at('download-returns.ts', 0), at('download-returns.ts', 1));
  const analysisBrief = world.commands.find((command) => toolOf(command) === 'task-brief.ts')!;
  assert.equal(word(analysisBrief, '--role'), 'attribute');
  assert.ok(commandLine(analysisBrief).includes(' --role attribute '), analysisBrief);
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

test('max device rounds, delivery volume exclusion, and single-case --autoid forwarding work accurately', async () => {
  const maxWorld = await makeWorld({ verdict: () => 'fail', assemble: () => assembled(1, 0) }), rMax = await maxWorld.run(startArgs());
  assert.deepEqual([maxWorld.deviceRuns.n, rMax.status, (maxWorld.delivered[0]!.notes.cases as any)[autoidOf(0)].round], [MAX_ROUNDS, 'done', MAX_ROUNDS]);
  const volWorld = await makeWorld({ cases: 2, verdict: (_r, a) => (a === autoidOf(1) ? 'fail' : 'pass'), assemble: () => assembled(2, 1) }), rVol = await volWorld.run(startArgs());
  assert.deepEqual([volWorld.deviceRuns.n, rVol.status, existsSync(join('deliver-1', 'open-compile.json')), Object.keys(volWorld.delivered[0]!.notes.cases as any)], [MAX_ROUNDS + 1, 'done', true, [autoidOf(1)]]);
  const autoWorld = await makeWorld({}), rAuto = await autoWorld.run(startArgs({ autoid: autoidOf(3) }));
  assertMatchesWorkflowCommands(autoWorld.commands);
  assert.deepEqual([rAuto.status, word(autoWorld.commands.find((c) => toolOf(c) === 'open-compile.ts')!, '--autoid'), readJson('open-compile.json').autoid], ['done', autoidOf(3), autoidOf(3)]);
});

test('Plumb not ready yields needs_decision with safe re-entry across wait, model, and jev', async () => {
  let ready = false;
  const world = await makeWorld({ plumbReady: () => ready }), first = await world.run(startArgs());
  assert.equal(first.status, 'needs_decision');
  assert.deepEqual((first.options as Array<{ answer: string }>).map((o) => o.answer), ['wait', 'jev', 'model']);
  assert.deepEqual(shape(world.commands), ['pipeline.ts position', 'open-compile.ts']);
  assert.equal((await world.run(startArgs({ answer: 'wait' }))).status, 'needs_decision');
  assert.equal(world.commands[3], world.commands[1]);
  ready = true;
  const donePlumb = await world.run(startArgs({ answer: 'wait' }));
  assert.deepEqual([donePlumb.status, donePlumb.judge], ['done', 'plumb']);

  const mWorld = await makeWorld({ plumbReady: () => false });
  assert.equal((await mWorld.run(startArgs())).status, 'needs_decision');
  const mDone = await mWorld.run(startArgs({ answer: 'model' }));
  assert.deepEqual([mDone.status, mDone.judge], ['done', 'model']);
  assert.ok(mWorld.commands.slice(4).every((c) => !c.includes('%PLUMB_URL%') && !c.includes('--plumb')));

  const jWorld = await makeWorld({}), jDone = await jWorld.run(startArgs({ judge: 'jev' }));
  assert.deepEqual([jDone.status, readJson('pipeline.json').judge], ['done', 'jev']);
  assert.ok(jWorld.commands.every((c) => !c.includes('%PLUMB_URL%')));
});

test('args validation rejects malformed inputs and conflicting autoid/scope before any tool executes, while zero-manual-arg starts derive, default model, and surface ambiguity decisions', async () => {
  for (const [given, pattern] of [
    [{ subject: undefined }, /^参数无效：args\.subject 没有写。/],
    [{ build: "it's" }, /^参数无效：args\.build 要写成不含单引号、反斜杠和换行的文字。/],
    [{ judge: 'someone' }, /^参数无效：args\.judge 只能写 plumb、jev 或 model。/],
    [{ answer: 'maybe' }, /^参数无效：args\.answer 不是 needs_decision 给的选项/],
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

test('not_dispatched auto-resubmits unchanged up to cap=1 per merge.run, and stops on non-deterministic blocker or second miss', async () => {
  let asks = 0;
  const auto = await makeWorld({ unsent: () => (++asks === 1 ? { fact: '合成：作业尚未派发', next_action: '原样重交' } : undefined) }), done = await auto.run(startArgs());
  assertMatchesWorkflowCommands(auto.commands);
  assert.deepEqual([done.status, auto.resubmits.length, auto.resubmits[0]!.run, auto.resubmits[0]!.plans, auto.merges.size], ['done', 1, 'run_01mergemergemergemerge01', 'plans-1', 1]);

  const capped = await makeWorld({ unsent: () => ({ fact: '合成：派发排队仍未下发', next_action: '原样重交' }) }), stopCapped = await capped.run(startArgs());
  assert.equal(stopCapped.status, 'stopped'); assert.match(String(stopCapped.reason), CATEGORY_RE);
  assert.deepEqual([capped.resubmits.length, readJson('compile-checkpoint.json').resubmitted_merges['run_01mergemergemergemerge01']], [1, 'returns-2']);
  const mark = capped.commands.length, stopAgain = await capped.run(startArgs());
  assert.deepEqual([stopAgain.status, capped.commands.slice(mark).filter((c) => toolOf(c) === 'submit-plans.ts').length], ['stopped', 0]);

  const expired = await makeWorld({ unsent: (n) => (n === 1 ? '合成：测试环境的预订已经过期' : undefined) }), stopExp = await expired.run(startArgs());
  assert.equal(stopExp.status, 'stopped'); assert.match(String(stopExp.reason), /^暂时不可用：这次上机验证没有发到设备（合成：测试环境的预订已经过期）。/);
  assert.deepEqual([expired.resubmits.length, (await expired.run(startArgs())).status], [0, 'done']);
});

test('deterministic read-only device-read.ts runs automatically for cleanup probes on aborted/failing or residue runs', async () => {
  const probe = { device: 'dev0', bed: 'bed-a', command: 'show widget residue' };
  const w1 = await makeWorld({ cleanupProbe: probe, abortedRun: true, verdict: (r) => (r < 2 ? 'fail' : 'pass') }), r1 = await w1.run(startArgs());
  assertMatchesWorkflowCommands(w1.commands);
  assert.deepEqual([r1.status, w1.deviceReads.length >= 1, w1.deviceReads[0]!.device, w1.deviceReads[0]!.line, existsSync(w1.deviceReads[0]!.out)], ['done', true, 'dev0', 'show widget residue', true]);

  const w2 = await makeWorld({ cleanupProbe: probe, unsent: () => ({ fact: '合成：存在环境残留未清理', next_action: '清环境后重试' }) }), r2 = await w2.run(startArgs());
  assert.equal(r2.status, 'stopped'); assert.match(String(r2.reason), CATEGORY_RE); assert.match(String(r2.reason), /已只读核对设备残留/);
  assert.deepEqual([w2.deviceReads.length, w2.resubmits.length], [1, 0]);
});

test('wait slices, plan/merge refusals, writeLoop outages/retries, and Circle execute/agent failures handle bounds safely', async () => {
  const wWait = await makeWorld({ slices: 13 }), sWait = await wWait.run(startArgs());
  assert.equal(sWait.status, 'stopped'); assert.match(String(sWait.reason), CATEGORY_RE);
  assert.deepEqual([wWait.commands.filter((c) => toolOf(c) === 'download-returns.ts').length, (await wWait.run(startArgs())).status, wWait.merges.size], [12, 'done', 1]);

  const wMergeRef = await makeWorld({ refuse: (n) => (n === 1 ? { kind: 'merge', cases: [{ item: 'doc:00', requirement: 'workbook_verified', words: '合成：工作簿对不上' }] } : undefined) });
  assert.equal((await wMergeRef.run(startArgs())).status, 'done');
  assert.equal(word(wMergeRef.commands.find((c) => c.includes(' reopen '))!, '--refused'), join('merge-1', 'refused.json'));

  const wPlanCap = await makeWorld({ refuse: () => ({ kind: 'plan', cases: [{ item: 'doc:00', requirement: 'expected_grounded', words: '合成原话' }] }) }), sPlan = await wPlanCap.run(startArgs());
  assert.equal(sPlan.status, 'stopped'); assert.match(String(sPlan.reason), /^暂时不可用：Hub 一再不接受脚本合并，重交 2 次仍没有判正确/);

  const noCard = await makeWorld({ card: false });
  assert.match(String((await noCard.run(startArgs())).reason), /^不存在：工作目录里没有 scope\.md/);
  assert.deepEqual(shape(noCard.commands), ['pipeline.ts position']);

  const rejWorld = await makeWorld({ intercept: (tool) => (tool === 'open-compile.ts' ? Promise.reject(new Error('hook denied execute')) : undefined) }), rRej = await rejWorld.run(startArgs());
  assert.equal(rRej.status, 'stopped'); assert.match(String(rRej.reason), /^暂时不可用：hook denied execute/);

  const timeoutWorld = await makeWorld({ intercept: (tool) => (tool === 'open-compile.ts' ? { code: 1, output: 'Command ended: timeout' } : undefined) });
  assert.match(String((await timeoutWorld.run(startArgs())).reason), /^暂时不可用：Command ended: timeout/);

  const badAgent = await makeWorld({ cases: 3, ends: () => false }), rBad = await badAgent.run(startArgs());
  assert.deepEqual([rBad.status, badAgent.pauses], ['stopped', [60, 120, 180, 240, 300]]);

  let dlCalls = 0;
  const retryDl = await makeWorld({ intercept: (tool) => (tool === 'download-run.ts' && ++dlCalls === 1 ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：503 Service Unavailable' } : undefined) });
  assert.deepEqual([(await retryDl.run(startArgs())).status, dlCalls], ['done', 3]);
});

test('a subagent this Circle does not have stops the flow at once and names the skill that brings it; it is not asked again like a subagent that ran and gave nothing', async () => {
  const said = (type: string) => `agentType ${type} is not a subagent this session has; /agents lists them`;
  // The loop that dispatches the recomposer, the writer and the auditor treats each the same way; the bench dispatches the first two.
  const noWriter = await makeWorld({ refuses: (type) => (type === 'case-compile:compile-writer' ? said(type) : undefined) }), stopped = await noWriter.run(startArgs());
  assert.equal(stopped.status, 'stopped'); assert.match(String(stopped.reason), CATEGORY_RE);
  assert.ok(String(stopped.reason).startsWith('不存在：这台 Circle 派不出子代理 case-compile:compile-writer（编写 00）：' + said('case-compile:compile-writer') + '。这个子代理由技能 case-compile 提供：'), String(stopped.reason));
  assert.match(String(stopped.reason), /Hub 上安装这个技能以后.*Circle 连上 Hub 会自己把它装到本机；装好后再启动 compile-flow/);
  assert.deepEqual(noWriter.pauses, [], 'nothing was waited for: asking again cannot help');
  assert.equal(noWriter.started.filter((label) => label.startsWith('编写')).length, 0, 'the writer never started');

  const noAttributor = await makeWorld({ verdict: () => 'fail', slices: 1, refuses: (type) => (type === 'failure-attribution:failure-attributor' ? said(type) : undefined) }), second = await noAttributor.run(startArgs());
  assert.equal(second.status, 'stopped');
  assert.ok(String(second.reason).startsWith('不存在：这台 Circle 派不出子代理 failure-attribution:failure-attributor（失败分析 00）：'), String(second.reason));
  assert.match(String(second.reason), /由技能 failure-attribution 提供/);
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

test('T8.2 compile-flow pauses with needs_decision on fidelity-vs-device conflict and resumes via modify_condition or report_device_issue', async () => {
  for (const choice of ['modify_condition', 'report_device_issue'] as const) {
    let conflictSet = false;
    const w = await makeWorld({
      cases: choice === 'report_device_issue' ? 1 : 3,
      slices: 0,
      verdict: (r) => (r === 1 ? 'fail' : 'pass'),
      intercept: (tool, argv) => {
        if (!conflictSet && tool === 'pipeline.ts' && argv[0] === 'position') {
          const stPath = argv[argv.indexOf('--state') + 1]!;
          if (existsSync(stPath)) {
            const st = readJson(stPath);
            const r = st.cases?.[0];
            if (r && (r.device_rounds ?? 0) >= 1 && r.stage === 'writing') {
              conflictSet = true;
              r.stage = 'stopped';
              r.stopped = '保真审计与设备拒收冲突（作者步骤 1 判为 changed）';
              r.conflict = { step_n: '1', fidelity_verdict: 'changed', fidelity_rationale: '条件改变', prior_rejection: { round: 1, command: 'widget bad', normalized_command: 'widget bad', source: 'syntax_rejected', device_reply: 'syntax_rejected', author_step_refs: ['1'] } };
              writeFileSync(stPath, JSON.stringify(st, null, 2));
            }
          }
        }
        return undefined;
      },
    });
    const paused = await w.run(startArgs());
    assert.equal(paused.status, 'needs_decision');
    assert.deepEqual((paused.options as Array<{ answer: string }>).map((o) => o.answer), ['modify_condition', 'report_device_issue']);
    const resumed = await w.run(startArgs({ answer: choice, decision_note: '合成裁决说明' }));
    assertMatchesWorkflowCommands(w.commands);
    assert.equal(resumed.status, 'done');
    if (choice === 'report_device_issue') assert.deepEqual([resumed.delivery, (resumed.excluded as Array<{ reason: string }>).length, (resumed.excluded as Array<{ reason: string }>)[0]!.reason.includes('上报设备问题')], ['delivery-1', 1, true]);
  }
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
        res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '已释放\n供模型引用\n{"call_result":"ok","acceptance":"accepted"}' }], isError: false } }));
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
  assert.deepEqual(touched(mark), ['pipeline.ts position', 'assemble-delivery.ts']);
  assert.equal(deliveries(mark)[0], first.replace(quote('delivery-1'), quote('delivery-2')));

  // Another booking, taken for this launch: nothing goes to the devices, and the delivery is told which booking is this launch's and that it took it itself.
  mark = world.commands.length;
  const again = await world.run(startArgs({ booking: OTHER_BOOKING }));
  assert.equal(again.status, 'done');
  assert.deepEqual(touched(mark), ['pipeline.ts position', 'assemble-delivery.ts']);
  assertMatchesWorkflowCommands(world.commands);
  assert.equal(
    deliveries(mark)[0],
    first.replace(
      quote('delivery-1'),
      `${quote('delivery-3')} --booking ${quote(OTHER_BOOKING)} --booking-acquired yes`,
    ),
  );
  assert.ok(world.logs.some((line) => line.includes('不是开运行记录里的那份')), 'the flow says in its log that it settles the booking this launch was given');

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

test('a stop given another booking than the compile was opened under releases the booking it was given, and a stop given the record\'s own booking releases that one, as before', async (t) => {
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
        res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '已释放\n供模型引用\n{"call_result":"ok","acceptance":"accepted"}' }], isError: false } }));
        return;
      }
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => srv.close(() => resolve())));
  const world = await makeWorld({ hubUrl: `http://127.0.0.1:${(srv.address() as { port: number }).port}/mcp` });
  writeFileSync(join(world.dir, 'open-compile.json'), JSON.stringify({ schema: 'open-compile@1', ready: true, recompose_run: RECOMPOSE_RUN, plan_run: 'run_01plan00000000000000000000', booking: BOOKING, booking_acquired: true, inventory: 'doc:doc:bed-topology' }));

  const another = await world.run(startArgs({ stop: true, booking: OTHER_BOOKING }));
  assertMatchesWorkflowCommands(world.commands);
  assert.deepEqual([another.status, another.environment_released, (another.booking as { run: string }).run, released], ['stopped', true, OTHER_BOOKING, [OTHER_BOOKING]]);
  released.length = 0;
  const same = await world.run(startArgs({ stop: true }));
  assert.deepEqual([same.environment_released, (same.booking as { run: string }).run, released], [true, BOOKING, [BOOKING]]);
});
