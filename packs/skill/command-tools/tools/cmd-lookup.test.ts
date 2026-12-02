import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseToolCliDeclaration } from '../../../../scripts/real/guard-lib.ts';
import { verifyCliInvocations } from '../../../../scripts/real/verify-tool-cli.ts';
import { packagingCli } from '../../../workflow/case-review/packaging.ts';
import { formatCallError, resolveCwdRoots, resolveRun } from '../functions/call-error.ts';
import { lookupFixture, writeLookupDownload } from '../testing/lookup-fixture.ts';
import { main } from './cmd-lookup.ts';

const PACK_DIR = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const TOOL = fileURLToPath(new URL('./cmd-lookup.ts', import.meta.url));
const fixture = lookupFixture();

async function run(argv: string[], cwd: string) {
  let stdout = '', stderr = '';
  const code = await main(argv, { out: (t) => { stdout += t; }, err: (t) => { stderr += t; }, cwd });
  return { code, stdout, stderr };
}
async function download(options: { withText?: boolean; valueDomains?: unknown } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'cmd-tools-cli-'));
  await writeLookupDownload(join(dir, 'plan-run'), fixture, options);
  return { dir, run: 'plan-run', file: 'plan-run/run.json' };
}
async function snapshot(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (p: string): Promise<void> => {
    for (const e of await readdir(p, { withFileTypes: true })) {
      const full = join(p, e.name);
      if (e.isDirectory()) await walk(full); else out.push(`${full} ${(await stat(full)).size} ${(await stat(full)).mtimeMs}`);
    }
  };
  await walk(dir);
  return out.sort();
}

test('CLI supports --param, --heads, --check, --commands-file and --json without modifying workspace', async () => {
  const { dir, run: runDir } = await download({ valueDomains: [{ commands: ['orbit beacon add'], parameter: 'arg1', reference: `tree:${fixture.root}/manual/cli-orbit/信标管理@${'f'.repeat(64)}`, row: '| name | 禁用 ! |', rules: [{ kind: 'forbidden_characters', characters: ['!'], quote: '| name | 禁用 ! |' }] }] });
  try {
    const before = await snapshot(dir);
    const paramRes = await run(['--run', runDir, '--param', 'orbit beacon add "b1" fast 3'], dir);
    assert.equal(paramRes.code, 0, paramRes.stderr); assert.equal(paramRes.stderr, '');
    assert.match(paramRes.stdout, /^# 命令 orbit beacon add/m);
    assert.match(paramRes.stdout, /^# 逆操作（产品规则：no orbit beacon add）/m);
    assert.deepEqual(await snapshot(dir), before);

    const headsRes = await run(['--run', runDir, '--heads', 'orbit beacon'], dir);
    assert.equal(headsRes.code, 0); assert.match(headsRes.stdout, /^orbit beacon add <arg1:string 1\.\.40>/m);

    const pointerRes = await run(['--run', runDir, '--param', 'orbit report add'], dir);
    const manual = (await readFile(join(dir, 'plan-run', 'knowledge', 'manual.txt'), 'utf8')).split('\n');
    const ptr = /没有显示的 10 条从 knowledge\/manual\.txt 第 (\d+) 行起/.exec(pointerRes.stdout);
    assert.ok(manual[Number(ptr![1]) - 1]!.startsWith(`· 引用 ${fixture.reference('/manual/cli-orbit/报告管理', '第 41 条说明。')}`));

    const checkRes = await run(['--run', runDir, '--check', 'orbit beacon add "b1" fast 3', '--json'], dir);
    assert.equal(checkRes.code, 0, checkRes.stderr);
    const checkJson = JSON.parse(checkRes.stdout);
    assert.equal(checkJson.schema, 'command-qa@1'); assert.equal(checkJson.mode, 'verify'); assert.equal(checkJson.all_valid, true);
    assert.equal(checkJson.verify_results[0].undo.candidates[0].line, 'no orbit beacon add "b1" fast 3');

    await writeFile(join(dir, 'cmds.json'), JSON.stringify(['orbit link on', 'orbit beacon add "bad!" fast']));
    const batch = await run(['--run', runDir, '--commands-file', 'cmds.json', '--json'], dir);
    assert.equal(batch.code, 0); assert.equal(JSON.parse(batch.stdout).all_valid, false);
    assert.equal(JSON.parse(batch.stdout).verify_results[1].status, 'value_domain_violation');

    const miss = await run(['--run', runDir, '--param', 'orbit becon add'], dir);
    assert.equal(miss.code, 0); assert.match(miss.stdout, /^# 命令树里没有命令 orbit becon add/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('CLI works without text files and matches run-directory containment and symlink error contracts', async (t) => {
  const { dir, run: runDir, file } = await download({ withText: false });
  try {
    const bare = await run(['--run', runDir, '--param', 'orbit beacon add'], dir);
    assert.equal(bare.code, 0); assert.ok(!/第 \d+ 行起/.test(bare.stdout)); assert.match(bare.stdout, /^# 手册原文窗/m);

    const refused = async (argv: string[], pattern: RegExp) => {
      const r = await run(argv, dir);
      assert.equal(r.code, 1, r.stdout); assert.equal(r.stdout, '');
      assert.match(r.stderr, pattern, r.stderr);
      assert.ok(/^(参数无效|无权限|不存在|已被占用|暂时不可用)：/.test(r.stderr), r.stderr);
      assert.equal(r.stderr.trim().split('\n').length, 1);
    };
    await refused([], /缺少必填参数 --run/);
    await refused(['--run', runDir], /--param、--heads、--check 或 --commands-file/);
    await refused(['--run', runDir, '--param', 'a', '--heads', 'b'], /只能写一个/);
    await refused(['--run', runDir, '--param=orbit'], /不能用 = 连接/);
    await refused(['--run', runDir, '--json', 'extra'], /开关选项/);
    await refused(['--run', runDir, '--guess', 'orbit'], /未知选项 --guess/);
    await refused(['--run', 'plan-run/nothing', '--param', 'orbit'], /^不存在：找不到 --run 目录 plan-run\/nothing。/);
    await refused(['--run', '../elsewhere', '--param', 'orbit'], /超出当前工作目录/);
    await refused(['--run', runDir, '--commands-file', '../outside.json'], /超出当前工作目录/);
    await refused(['--run', file, '--param', 'orbit beacon add'], /^参数无效：--run plan-run\/run\.json 不是普通目录。/);
    await symlink(join(dir, runDir), join(dir, 'link-run'), process.platform === 'win32' ? 'junction' : undefined);
    await refused(['--run', 'link-run', '--param', 'orbit beacon add'], /^参数无效：--run 目录 link-run 不能是符号链接/);
    await mkdir(join(dir, 'empty'));
    await refused(['--run', 'empty', '--param', 'orbit'], /^不存在：找不到 .*run\.json 文件 empty[\\/]run\.json。/);
    await rm(join(dir, 'empty', 'run.json')).catch(() => undefined); await mkdir(join(dir, 'empty', 'run.json'));
    await refused(['--run', 'empty', '--param', 'orbit'], /^参数无效：--run 目录里的 run\.json empty[\\/]run\.json 不是普通文件/);
    await mkdir(join(dir, 'bare')); await writeFile(join(dir, 'bare', 'run.json'), JSON.stringify(fixture.runJson()));
    await refused(['--run', 'bare', '--param', 'orbit'], /^不存在：.*knowledge\/nodes\.jsonl/);
    await writeFile(join(dir, 'bad.json'), '[]');
    await refused(['--run', runDir, '--commands-file', 'bad.json'], /非空命令字符串数组/);
    try { resolveRun(file, resolveCwdRoots(dir)); assert.fail(); } catch (err) { assert.ok(formatCallError(err).includes('不是普通目录')); }
    await rm(join(dir, 'empty', 'run.json'), { recursive: true });
    try {
      await symlink(join(dir, runDir, 'run.json'), join(dir, 'empty', 'run.json'));
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException).code === 'EPERM') {
        t.skip('creating a file symlink needs Windows Developer Mode or elevation');
        return;
      }
      throw error;
    }
    await refused(['--run', 'empty', '--param', 'orbit'], /^参数无效：.*run\.json 文件 empty\/run\.json 不能是符号链接/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('subprocess execution, tool-cli@2 declaration, pack manifest and caller-agnostic isolation hold', async () => {
  const cliJson = JSON.parse(await readFile(new URL('./cmd-lookup.cli.json', import.meta.url), 'utf8'));
  const parsed = parseToolCliDeclaration(cliJson);
  assert.deepEqual(parsed.options?.map((o) => o.name), ['run', 'param', 'heads', 'check', 'commands-file', 'json']);

  const dir = await mkdtemp(join(tmpdir(), 'cmd-tools-stage-'));
  try {
    const staged = join(dir, 'command-tools'), work = join(dir, 'work');
    assert.equal(await packagingCli({ 'command-tools': PACK_DIR }, ['stage', staged]), 0);
    await writeLookupDownload(join(work, 'plan-run'), fixture);
    await writeFile(join(work, 'cmds.json'), '["orbit link off"]');
    assert.deepEqual(verifyCliInvocations(staged, new Set(), {
      'tools/cmd-lookup.ts': [
        { argv: ['--run', 'plan-run', '--param', 'orbit beacon add'], cwd: work, subcommand: null, stdinValues: [], complete: { status: 0 } },
        { argv: ['--run', 'plan-run', '--heads', 'orbit beacon'], cwd: work, subcommand: null, stdinValues: [], complete: { status: 0 } },
        { argv: ['--run', 'plan-run', '--check', 'orbit link on', '--json'], cwd: work, subcommand: null, stdinValues: [], complete: { status: 0 } },
        { argv: ['--run', 'plan-run', '--commands-file', 'cmds.json', '--json'], cwd: work, subcommand: null, stdinValues: [], complete: { status: 0 } },
      ],
    }), { declarations: 1, invocations: 4, processes: 4 });
    const direct = spawnSync(process.execPath, [TOOL, '--run', 'plan-run', '--param', 'orbit link on'], { cwd: work, encoding: 'utf8', env: { NODE_NO_WARNINGS: '1' }, timeout: 30_000 });
    assert.equal(direct.status, 0, direct.stderr); assert.match(direct.stdout, /^# 命令 orbit link on/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('reads UTF-8 BOM and Windows CRLF in nodes.jsonl, text blocks and commands-file', async () => {
  const { dir, run: runDir } = await download({ withText: true });
  try {
    const nodesPath = join(dir, runDir, 'knowledge', 'nodes.jsonl');
    const manualPath = join(dir, runDir, 'knowledge', 'manual.txt');
    await writeFile(nodesPath, `\uFEFF${(await readFile(nodesPath, 'utf8')).replace(/\r?\n/g, '\r\n')}`);
    await writeFile(manualPath, `\uFEFF${(await readFile(manualPath, 'utf8')).replace(/\r?\n/g, '\r\n')}`);
    await writeFile(join(dir, 'cmds-bom.json'), '\uFEFF{\r\n  "commands": ["orbit beacon add \\"b1\\" fast 3"]\r\n}\r\n');
    const paramRes = await run(['--run', runDir, '--param', 'orbit beacon add', '--json'], dir);
    assert.equal(paramRes.code, 0, paramRes.stderr);
    const paramJson = JSON.parse(paramRes.stdout) as { references: unknown[] };
    assert.ok(paramJson.references.length > 0);
    const verifyRes = await run(['--run', runDir, '--commands-file', 'cmds-bom.json', '--json'], dir);
    assert.equal(verifyRes.code, 0, verifyRes.stderr);
    const verifyJson = JSON.parse(verifyRes.stdout) as { all_valid?: boolean; verify_results?: Array<{ status?: string }> };
    assert.equal(verifyJson.all_valid, true);
    assert.equal(verifyJson.verify_results?.length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
