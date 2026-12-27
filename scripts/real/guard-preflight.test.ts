import '../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main as refreshMain, refreshGuards, writeHome, type Endpoint } from './circle-home.ts';
import { classifyDecision, resolveInstalledGuard, isDeclarationLimitedCommand, main as preflightMain, runPreflight } from './guard-preflight.ts';
import { recordInstallation } from './guard-installation.ts';
import { guardBundle } from './circle-home.ts';
import { environment, quote } from './guard-lib.ts';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const ENDPOINT: Endpoint = {
  protocol: 'anthropic',
  baseUrl: 'https://model.example.invalid/v1',
  apiKey: 'synthetic-model-key',
  model: 'synthetic-model',
  sources: ['synthetic'],
};
const HUB_URL = 'https://192.0.2.10:7420/mcp';

function scratch(label: string): string {
  return mkdtempSync(join(tmpdir(), `guard-preflight-${label}-`));
}

function installSkills(home: string): void {
  const ccSrc = join(REPO_ROOT, 'packs/workflow/case-compile');
  const ccDst = join(home, 'skills/case-compile');
  mkdirSync(join(ccDst, 'tools'), { recursive: true });
  mkdirSync(join(ccDst, 'agents'), { recursive: true });
  mkdirSync(join(ccDst, 'workflows'), { recursive: true });
  writeFileSync(join(ccDst, 'SKILL.md'), readFileSync(join(ccSrc, 'SKILL.md')));
  cpSync(join(ccSrc, 'tools'), join(ccDst, 'tools'), { recursive: true });
  writeFileSync(join(ccDst, 'workflows/compile-flow.commands.json'), readFileSync(join(ccSrc, 'workflows/compile-flow.commands.json')));
  for (const name of ['compile-writer.md', 'compile-recomposer.md']) {
    const src = join(ccSrc, 'agents', name);
    if (existsSync(src)) writeFileSync(join(ccDst, 'agents', name), readFileSync(src));
  }
  for (const name of ['case-fidelity', 'failure-attribution']) {
    const src = join(REPO_ROOT, 'packs/skill', name), dst = join(home, 'skills', name);
    mkdirSync(join(dst, 'tools'), { recursive: true });
    mkdirSync(join(dst, 'agents'), { recursive: true });
    writeFileSync(join(dst, 'SKILL.md'), readFileSync(join(src, 'SKILL.md')));
    cpSync(join(src, 'tools'), join(dst, 'tools'), { recursive: true });
    cpSync(join(src, 'agents'), join(dst, 'agents'), { recursive: true });
  }

  const plumbSrc = join(REPO_ROOT, 'packs/skill/plumb');
  const plumbDst = join(home, 'skills/plumb');
  mkdirSync(join(plumbDst, 'tools'), { recursive: true });
  writeFileSync(join(plumbDst, 'SKILL.md'), readFileSync(join(plumbSrc, 'SKILL.md')));
  cpSync(join(plumbSrc, 'tools'), join(plumbDst, 'tools'), { recursive: true });

  const cmdSrc = join(REPO_ROOT, 'packs/skill/command-tools');
  const cmdDst = join(home, 'skills/command-tools');
  mkdirSync(join(cmdDst, 'tools'), { recursive: true });
  writeFileSync(join(cmdDst, 'SKILL.md'), readFileSync(join(cmdSrc, 'SKILL.md')));
  cpSync(join(cmdSrc, 'tools'), join(cmdDst, 'tools'), { recursive: true });

  const rcSrc = join(ccSrc, 'recompose');
  const rcDst = join(home, 'skills/recompose');
  mkdirSync(join(rcDst, 'tools'), { recursive: true });
  writeFileSync(join(rcDst, 'SKILL.md'), readFileSync(join(rcSrc, 'SKILL.md')));
  cpSync(join(rcSrc, 'tools'), join(rcDst, 'tools'), { recursive: true });

  const jevSrc = join(REPO_ROOT, 'packs/workflow/knowledge-contribution/tools/jev');
  cpSync(jevSrc, join(home, 'skills/jev'), { recursive: true });

  const opSrc = join(REPO_ROOT, 'packs/workflow/knowledge-contribution/tools/operation-capture');
  cpSync(opSrc, join(home, 'skills/operation-capture'), { recursive: true });
}

function makeHome(dir: string, profile: 'skills' | 'ops', homeName: string): string {
  const home = join(dir, homeName);
  writeHome({ home, profile, hubUrl: HUB_URL, plumbUrl: 'https://192.0.2.60:8443', plumbModel: 'plumb-27b-0.5.0' }, ENDPOINT, 'synthetic-hub-token');
  installSkills(home);
  return home;
}

test('preflight passes on a fresh ops home whose path has spaces and Chinese', () => {
  const dir = scratch('ok');
  try {
    const home = makeHome(dir, 'ops', join('Application Support', '验收主目录'));
    const report = runPreflight(home);
    assert.equal(report.ok, true, report.mismatches.map((m) => `${m.name} want=${m.want} got=${m.got} ${m.reason ?? ''}`).join('\n'));
    assert.ok(report.allowCount > 10, `expected many allow cases, got ${report.allowCount}`);
    assert.equal(report.denyCount, 8);
    assert.equal(report.mismatches.length, 0);
    assert.equal(report.declarationLimits.length, 3, report.declarationLimits.map((d) => d.name).join('\n'));
    assert.ok(report.declarationLimits.every((d) => /enable|recover|disable/.test(d.name)));
    const lines: string[] = [];
    assert.equal(preflightMain(['--home', home], (line) => lines.push(line)), 0);
    assert.match(lines.join('\n'), /核对相符|全部相符/);
    assert.match(lines.join('\n'), /声明里未放行且已拒绝 3|声明限制 3/);
    const shaCase = report.results.find((r) => /原件 SHA-256|SHA-256/.test(r.name));
    assert.ok(shaCase, 'expected a taught command that uses the spaced SHA-256 placeholder');
    assert.equal(shaCase.kind, 'check');
    assert.equal(shaCase.want, 'allow');
    assert.equal(shaCase.ok, true, shaCase.reason ?? shaCase.name);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('preflight accepts single-quoted skill-dir docs with spaced and Chinese placeholder values', () => {
  const dir = scratch('quoted');
  try {
    const home = makeHome(dir, 'ops', join('Application Support', '验收主目录'));
    const skillDir = join(home, 'skills', 'case-compile');
    writeFileSync(
      join(skillDir, 'SKILL.md'),
      [
        '# case-compile',
        '',
        '```sh',
        "node '<技能目录>/tools/task-brief.ts' --role '<用例重组|脚本编写|保真核对|失败分析>' --case '<用例或范围>' --brief '<简报或输入路径>' --out '<目标路径>' --task-file '<任务文件路径>' [--note '<补充>']",
        "node '<技能目录>/tools/check-plan.ts' --file '<计划或判断JSON>'",
        "node '<技能目录>/tools/submit-plans.ts' --hub %HUB_URL% --run '<脚本编写编号>' --model '<模型>' --plans '<自动化用例目录>' <<'EOF'",
        '%HUB_TOKEN%',
        'EOF',
        '```',
        '',
        "元模板：`node '<技能目录>/tools/<脚本>.ts' --选项 值`",
        '',
      ].join('\n'),
    );
    const report = runPreflight(home);
    assert.equal(
      report.mismatches.length,
      0,
      report.mismatches.map((m) => `${m.name} want=${m.want} got=${m.got} ${m.reason ?? ''}`).join('\n'),
    );
    assert.ok(
      report.results.some((r) => r.kind === 'check' && r.want === 'allow' && r.ok && /task-brief/.test(r.name)),
      'expected allow case from single-quoted task-brief teaching',
    );
    assert.ok(
      report.results.some((r) => r.kind === 'check' && r.want === 'allow' && r.ok && /check-plan/.test(r.name)),
      'expected meta-template expansion to check-plan',
    );
    assert.equal(report.ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('declaration limit uses the scripts[].subcommands list, not keywords', () => {
  const dir = scratch('decl');
  try {
    const home = makeHome(dir, 'ops', 'home');
    const env = environment(home, join(home, 'work'), 'ops-allow.declaration.json');
    const script = quote(join(home, 'skills', 'operation-capture', 'operation.ts'));
    assert.equal(isDeclarationLimitedCommand(env, `node ${script} enable --session s`), true);
    assert.equal(isDeclarationLimitedCommand(env, `node ${script} recover --session s`), true);
    assert.equal(isDeclarationLimitedCommand(env, `node ${script} disable --session s`), true);
    assert.equal(isDeclarationLimitedCommand(env, `node ${script} read --session s --sha a`), false);
    assert.equal(isDeclarationLimitedCommand(env, `node ${script} list --session s`), false);
    assert.equal(isDeclarationLimitedCommand(env, `node ${script} zzz-not-a-keyword --session s`), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hook crash, empty output and non-JSON count as error mismatches, not allow', () => {
  const dir = scratch('hook-error');
  try {
    const home = makeHome(dir, 'ops', 'home');
    const entry = join(home, 'hooks', 'ops-allow.mjs');
    writeFileSync(entry, 'throw new Error("synthetic hook crash");\n');
    const crash = runPreflight(home);
    assert.equal(crash.ok, false);
    assert.ok(
      crash.mismatches.some((m) => m.got === 'error'),
      `expected error mismatches after crash, got: ${crash.mismatches.map((m) => `${m.name}:${m.got}`).join('; ') || '(none)'}`,
    );

    writeFileSync(entry, 'process.stdout.write("");\n');
    const empty = runPreflight(home);
    assert.equal(empty.ok, false);
    assert.ok(empty.mismatches.some((m) => m.got === 'error' && /没有输出/.test(m.reason ?? '')));

    writeFileSync(entry, 'process.stdout.write("not-json");\n');
    const badJson = runPreflight(home);
    assert.equal(badJson.ok, false);
    assert.ok(badJson.mismatches.some((m) => m.got === 'error' && /不是 JSON/.test(m.reason ?? '')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('declaration-limited command that the hook allows is a mismatch', () => {
  const dir = scratch('decl-allow');
  try {
    const home = makeHome(dir, 'ops', 'home');
    writeFileSync(join(home, 'hooks', 'ops-allow.mjs'), 'process.stdout.write(JSON.stringify({decision:"allow"}));\n');
    const report = runPreflight(home);
    assert.equal(report.ok, false);
    assert.ok(
      report.mismatches.some((m) => m.kind === 'declaration-limit' && m.want === 'deny' && m.got === 'allow'),
      `expected declaration-limit allow mismatches, got: ${report.mismatches.map((m) => `${m.kind}:${m.name}:${m.got}`).join('; ') || '(none)'}`,
    );
    assert.equal(report.declarationLimits.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('preflight detects a stale installed stdin declaration', () => {
  const dir = scratch('stale');
  try {
    const home = makeHome(dir, 'ops', 'home');
    const declaration = join(home, 'skills/case-compile/tools/open-merge.cli.json');
    const prior = JSON.parse(readFileSync(declaration, 'utf8'));
    assert.ok(prior.stdin.length > 0);
    prior.stdin = [];
    writeFileSync(declaration, JSON.stringify(prior));
    const report = runPreflight(home);
    assert.equal(report.ok, false);
    assert.ok(report.mismatches.some(m => m.want === 'allow' && m.got === 'deny'));
    const lines: string[] = [];
    assert.equal(preflightMain(['--home', home], line => lines.push(line)), 1);
    assert.match(lines.join('\n'), /不符/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('preflight checks the commands the task files hand to subagents', () => {
  const dir = scratch('task-files');
  try {
    const home = makeHome(dir, 'skills', join('带 空格', 'home'));
    const fresh = runPreflight(home);
    assert.equal(fresh.ok, true, fresh.mismatches.map((m) => `${m.name} ${m.reason ?? ''}`).join('\n'));
    const taskFileCases = fresh.results.filter((r) => r.name.startsWith('任务文件'));
    for (const script of ['case-compile/tools/check-plan.ts', 'case-compile/tools/contract-lookup.ts', 'command-tools/tools/cmd-lookup.ts', 'recompose/tools/check-record.ts']) {
      assert.ok(taskFileCases.some((r) => r.name.includes(script) && r.want === 'allow' && r.ok), `${script}: ${taskFileCases.map((r) => r.name).join('; ')}`);
    }

    const declaration = join(home, 'skills/case-compile/tools/check-plan.cli.json');
    const prior = JSON.parse(readFileSync(declaration, 'utf8')) as { options: Array<{ name: string }>; forms: Array<{ pairs: Array<{ name: string }> }> };
    prior.options = prior.options.filter((option) => option.name !== 'run');
    prior.forms = prior.forms.map((form) => ({ ...form, pairs: form.pairs.filter((pair) => pair.name !== 'run') }));
    writeFileSync(declaration, JSON.stringify(prior));
    const stale = runPreflight(home);
    assert.equal(stale.ok, false);
    assert.ok(
      stale.mismatches.some((m) => m.name.startsWith('任务文件') && m.name.includes('check-plan.ts') && m.want === 'allow' && m.got === 'deny'),
      stale.mismatches.map((m) => m.name).join('\n'),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refresh-guards dry-run changes nothing; --apply updates guards and keeps settings', () => {
  const dir = scratch('refresh');
  try {
    const home = makeHome(dir, 'skills', join('带 空格', 'home'));
    const settingsBefore = readFileSync(join(home, 'settings.json'), 'utf8');
    const secretsBefore = readFileSync(join(home, 'secrets.json'), 'utf8');
    const settingsJsonBefore = readFileSync(join(home, 'settings.json'), 'utf8');
    const libBefore = readFileSync(join(home, 'hooks', 'guard-lib.ts'), 'utf8');

    writeFileSync(join(home, 'hooks', 'guard-lib.ts'), `${libBefore}\n// stale marker\n`);
    recordInstallation(home, 'skills', {...guardBundle(home, 'skills'), 'hooks/guard-lib.ts': readFileSync(join(home, 'hooks/guard-lib.ts'), 'utf8')});

    const dry = refreshGuards(home, { apply: false });
    assert.equal(dry.apply, false);
    assert.ok(dry.changes.some((c) => c.relative === 'hooks/guard-lib.ts' && c.status === 'change'));
    assert.match(readFileSync(join(home, 'hooks', 'guard-lib.ts'), 'utf8'), /stale marker/);
    assert.equal(readFileSync(join(home, 'settings.json'), 'utf8'), settingsBefore);

    const lines: string[] = [];
    assert.equal(refreshMain(['refresh-guards', '--home', home, '--apply'], {}, (line) => lines.push(line)), 0);
    assert.match(lines.join('\n'), /核对通过/);
    assert.equal(readFileSync(join(home, 'settings.json'), 'utf8'), settingsBefore);
    assert.equal(readFileSync(join(home, 'secrets.json'), 'utf8'), secretsBefore);
    assert.equal(readFileSync(join(home, 'settings.json'), 'utf8'), settingsJsonBefore);
    assert.doesNotMatch(readFileSync(join(home, 'hooks', 'guard-lib.ts'), 'utf8'), /stale marker/);
    assert.equal(runPreflight(home).ok, true);
    assert.ok(lines.some((line) => line.includes('已备份 hooks/')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refresh-guards --apply restores the backup when post-install preflight fails', () => {
  const dir = scratch('restore');
  try {
    const home = makeHome(dir, 'ops', 'home');
    const libPath = join(home, 'hooks', 'guard-lib.ts');
    const markedLib = `${readFileSync(libPath, 'utf8')}\n// before-apply\n`;
    writeFileSync(libPath, markedLib);
    recordInstallation(home, 'ops', {...guardBundle(home, 'ops'), 'hooks/guard-lib.ts': markedLib});

    const badSkill = join(home, 'skills', 'bad-pipe');
    mkdirSync(join(badSkill, 'tools'), { recursive: true });
    writeFileSync(
      join(badSkill, 'tools', 'noop.ts'),
      `const OPTIONS = { out: true };\nif (import.meta.main) process.stdout.write('ok\\n');\n`,
    );
    writeFileSync(join(badSkill, 'SKILL.md'), `# bad-pipe\n\n\`\`\`sh\nnode <技能目录>/tools/noop.ts --out out/x | cat\n\`\`\`\n`);
    assert.equal(runPreflight(home).ok, false);

    const result = refreshGuards(home, { apply: true });
    assert.equal(result.preflightOk, false);
    assert.equal(result.restored, true);
    assert.match(readFileSync(libPath, 'utf8'), /before-apply/);
    assert.ok(result.backup && existsSync(result.backup));
    assert.equal(existsSync(join(home, 'hooks.apply-in-progress')), false, 'marker cleared after controlled restore');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refresh-guards --apply refuses when a prior apply left hooks.apply-in-progress', () => {
  const dir = scratch('incomplete');
  try {
    const home = makeHome(dir, 'skills', 'home');
    const libPath = join(home, 'hooks', 'guard-lib.ts');
    const before = `${readFileSync(libPath, 'utf8')}\n// pristine-before-incomplete\n`;
    writeFileSync(libPath, before);
    const priorBackup = join(home, 'hooks.bak.prior-complete');
    mkdirSync(priorBackup, { recursive: true });
    writeFileSync(join(priorBackup, 'guard-lib.ts'), before);
    writeFileSync(join(home, 'hooks.apply-in-progress'), `${priorBackup}\n`, { mode: 0o600 });
    writeFileSync(libPath, `${before}\n// partial-write\n`);

    const lines: string[] = [];
    const result = refreshGuards(home, { apply: true, out: (line) => lines.push(line) });
    assert.equal(result.preflightOk, false);
    assert.equal(result.restored, false);
    assert.equal(result.backup, undefined);
    assert.match(lines.join('\n'), /上次刷新未完成/);
    assert.match(lines.join('\n'), /恢复命令：/);
    assert.ok(lines.some((line) => line.includes(priorBackup)));
    assert.match(readFileSync(libPath, 'utf8'), /partial-write/, 'live hooks untouched when refusing');
    assert.equal(existsSync(join(home, 'hooks.apply-in-progress')), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('preflight accepts only exact installed hook decisions or the empty no-op object', () => {
  const answer = (permissionDecision: unknown) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision } });
  assert.equal(classifyDecision({}), 'allow');
  for (const decision of ['allow', 'deny', 'ask'] as const) assert.equal(classifyDecision(answer(decision)), decision);
  for (const parsed of [null, undefined, answer(' allow '), answer('unexpected'), { hookSpecificOutput: [] }]) assert.equal(classifyDecision(parsed), 'error');
});

test('preflight never executes an entry outside the selected Home hooks directory', () => {
  const home = mkdtempSync(join(tmpdir(), 'guard-preflight-'));
  try {
    mkdirSync(join(home, 'hooks'));
    const settings = (command: string) => JSON.stringify({ trusted_folders: [home], hooks: { PreToolUse: [{ hooks: [{ type: 'command', command }] }] } });
    const entry = join(home, 'skills-only.mjs'); writeFileSync(entry, '{}');
    writeFileSync(join(home, 'settings.json'), settings(`node '${entry}'`));
    assert.throws(() => resolveInstalledGuard(home), /hooks 内/);
    const safe = join(home, 'hooks/skills-only.mjs'); symlinkSync(entry, safe);
    writeFileSync(join(home, 'settings.json'), settings(`node '${safe}'`));
    assert.throws(() => resolveInstalledGuard(home), /普通文件/);
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ trusted_folders: [home] }));
    writeFileSync(join(home, 'hooks.json'), JSON.stringify({ hooks: { before_tool: [{ command: `node '${safe}'` }] } }));
    assert.throws(() => resolveInstalledGuard(home), /hooks\.PreToolUse 里没有守卫命令/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('refresh apply refuses an unreviewed local guard edit without changing it', () => {
  const dir = scratch('unreviewed');
  try {
    const home = makeHome(dir, 'skills', 'home');
    const file = join(home, 'hooks/guard-lib.ts');
    const changed = readFileSync(file, 'utf8') + '\n// operator edit\n';
    writeFileSync(file, changed);
    assert.throws(() => refreshGuards(home, {apply:true}), /未覆盖/);
    assert.equal(readFileSync(file,'utf8'),changed);
    assert.equal(existsSync(join(home,'hooks.apply-in-progress')),false);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test('preflight discovers plumb tools under tools/ and validates skills-profile plumb commands', () => {
  const dir = scratch('plumb-skills');
  try {
    const home = makeHome(dir, 'skills', 'home');
    const report = runPreflight(home);
    assert.equal(report.ok, true, report.mismatches.map((m) => `${m.name} want=${m.want} got=${m.got} ${m.reason ?? ''}`).join('\n'));
    assert.ok(report.results.some((r) => /plumb\/SKILL\.md.*tools\/plumb\.ts'? models/.test(r.name) && r.want === 'allow' && r.ok));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('preflight validates settings.json hooks.PreToolUse and custom mcpServers key', async () => {
  const { readdirSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const dir = scratch('custom-hub-pretooluse');
  try {
    const home = makeHome(dir, 'ops', 'home');
    assert.equal(existsSync(join(home, 'hooks.json')), false);
    const settingsPath = join(home, 'settings.json');
    const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
    assert.equal(Array.isArray(settings.hooks?.PreToolUse), true);
    settings.mcpServers = { CustomHub: settings.mcpServers.hub };
    writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
    const genName = readdirSync(join(home, 'hooks')).find((f) => f.endsWith('-gen.mjs'));
    assert.ok(genName, 'expected *-gen.mjs in hooks/');
    const regen = spawnSync(process.execPath, [join(home, 'hooks', genName)], { cwd: join(home, 'work'), encoding: 'utf8', timeout: 5000 });
    assert.equal(regen.status, 0, regen.stderr);
    const report = runPreflight(home);
    assert.equal(report.ok, true, report.mismatches.map((m) => `${m.name} want=${m.want} got=${m.got} ${m.reason ?? ''}`).join('\n'));
    assert.ok(report.results.some((r) => r.name === '必拒：释放预订' && r.want === 'deny' && r.ok));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('preflight validates workflows/*.commands.json against .cli.json and fails on drift', () => {
  const dir = scratch('workflow-commands');
  try {
    const home = makeHome(dir, 'ops', 'home');
    const clean = runPreflight(home);
    assert.equal(clean.ok, true, clean.mismatches.map((m) => `${m.name}: ${m.reason ?? ''}`).join('\n'));
    assert.ok(clean.results.some((r) => r.name.includes('compile-flow.commands.json#open-compile') && r.ok));
    assert.ok(clean.results.some((r) => r.name.includes('compile-flow.commands.json#pipeline-checkpoint') && r.ok));

    const declPath = join(home, 'skills/case-compile/tools/open-compile.cli.json');
    const decl = JSON.parse(readFileSync(declPath, 'utf8')) as { options: Array<{ name: string }>; forms: Array<{ pairs: Array<{ name: string }> }> };
    decl.options = decl.options.filter((o) => o.name !== 'autoid');
    decl.forms = decl.forms.map((f) => ({ ...f, pairs: f.pairs.filter((p) => p.name !== 'autoid') }));
    writeFileSync(declPath, JSON.stringify(decl));
    const drifted = runPreflight(home);
    assert.equal(drifted.ok, false);
    assert.ok(drifted.mismatches.some((m) => m.name.includes('open-compile') && /--autoid/.test(m.reason ?? '')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
