import '../../hub/testing/own-folder.ts';
// Story step 05, the components a compile is made of: an administrator updates one of the packs, and the next compile of a mind map works with what is
// installed then. What a pack derives from another place (the copy of a module it embeds, the file of a role, a field list, its manifest) has to follow
// the change before anything is published; a file that was left behind is otherwise met in the middle of a compile.
//
// Written after real cases of 2026-12-23: the role text of the failure analysis changed and its role file did not; the embedded copy of the audit rules
// was older than the skill; a tool of the compile pack was removed while texts named it. The packs are those of this repository, as they would be
// published. Nothing here starts a Hub.
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-05-components.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stage as stageCompile } from '../../packs/workflow/case-compile/pack-files.ts';
import { stagePack } from '../../packs/workflow/case-review/packaging.ts';
import { allPacks, REFRESH, stalePackFiles } from '../../tools/prepare-packs.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SLOW = { timeout: 600_000 };
const COMPILE = 'packs/workflow/case-compile';

let scratch: string;
before(() => { scratch = mkdtempSync(join(tmpdir(), 'story-components-')); });
after(() => rmSync(scratch, { recursive: true, force: true }));

const manifestOf = (root: string, pack: string): { id: string; dependencies?: Array<{ pack: string }>; embeds?: Array<{ pack: string }> } => JSON.parse(readFileSync(join(root, pack, 'pack.json'), 'utf8'));

/** The packs a member's Circle has when it compiles: the compile pack, what it depends on and embeds, and what those need in turn. */
function componentsOfACompile(root = ROOT): string[] {
  const directory = new Map(allPacks(root).map((path) => [path.split('/').at(-1)!, path]));
  // Its recomposition is a pack of its own that is published from inside the compile pack.
  const found = new Set<string>([COMPILE, `${COMPILE}/recompose`]), open = [...found];
  for (let pack = open.pop(); pack !== undefined; pack = open.pop()) {
    const { dependencies = [], embeds = [] } = manifestOf(root, pack);
    for (const { pack: id } of [...dependencies, ...embeds]) {
      const path = directory.get(id);
      assert.ok(path, `${pack} needs the pack ${id}, which this repository has not`);
      if (!found.has(path)) { found.add(path); open.push(path); }
    }
  }
  return [...found].sort();
}

test('S05-8 更新了编译用到的组件：所有包的派生文件都跟上了，没有哪一份还是旧的', SLOW, async () => {
  assert.deepEqual(await stalePackFiles(allPacks()), [], `run ${REFRESH}`);
});

test('S05-8 更新了编译用到的组件，却忘了更新派生文件：发布之前每一份都被点名，照提示运行一条命令以后就齐了', SLOW, () => {
  const repo = join(scratch, 'repo');
  for (const part of ['packs', 'contracts', 'tools', 'hub', 'scripts', 'package.json', 'docs']) cpSync(join(ROOT, part), join(repo, part), { recursive: true, filter: (path) => !path.includes('node_modules') });
  symlinkSync(join(ROOT, 'node_modules'), join(repo, 'node_modules'));
  const run = (...args: string[]) => { const ended = spawnSync(process.execPath, [join(repo, 'tools/prepare-packs.ts'), ...args], { cwd: repo, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); return { code: ended.status, text: ended.stdout + ended.stderr }; };
  const change = (path: string, from: string, to: string) => { const file = join(repo, path), text = readFileSync(file, 'utf8'); assert.ok(text.includes(from), `${path} has no ${from}`); writeFileSync(file, text.replace(from, () => to)); };

  // One change in each place that another file is made from.
  change('packs/skill/failure-attribution/functions/modules/attribution/agent.ts', 'You are failure-attributor.', 'You are the failure-attributor of this round.');
  change('packs/skill/case-fidelity/functions/modules/fidelity-audit/core.ts', "export const BRIEF_SCHEMA = ", "// a synthetic change\nexport const BRIEF_SCHEMA = ");
  change(`${COMPILE}/functions/subagent-roles.ts`, 'You are compile-writer,', 'You are the compile-writer,');
  change(`${COMPILE}/tables/plan-ir-notes.json`, '"address_bindings.*.family": "Address family"', '"address_bindings.*.family": "Address family of the binding"');

  const found = run('--check');
  assert.equal(found.code, 1, found.text);
  for (const left of ['failure-attribution: agents/failure-attributor.md', 'generated/skills/failure-attribution/attribution/agent.ts', 'generated/skills/case-fidelity/fidelity-audit/core.ts', 'case-fidelity: functions/modules/fidelity-audit/core.ts', 'case-compile: agents/compile-writer.md']) assert.ok(found.text.includes(left), `${left} is not named in:\n${found.text}`);
  assert.ok(found.text.includes(REFRESH), found.text);

  const refreshed = run('--all');
  assert.equal(refreshed.code, 0, refreshed.text);
  const again = run('--check');
  assert.equal(again.code, 0, again.text);
  assert.ok(readFileSync(join(repo, `${COMPILE}/tools/plan-ir.md`), 'utf8').includes('Address family of the binding'));
  assert.ok(readFileSync(join(repo, 'packs/skill/failure-attribution/agents/failure-attributor.md'), 'utf8').includes('You are the failure-attributor of this round.'));
});

test('S05-8 成员的 Circle 装好更新以后的包再编译：派出的每个角色都有定义，角色说明里写到的文件和命令选项，装好的包里都有', SLOW, async () => {
  const skills = join(scratch, 'skills'), installed = new Map<string, string>();
  for (const pack of componentsOfACompile()) { const id = manifestOf(ROOT, pack).id; installed.set(id, pack === COMPILE ? await stageCompile(join(skills, id)) : await stagePack(join(ROOT, pack), join(skills, id))); }

  const { PACK_ID, SUBAGENT_ROLES } = await import(join(installed.get('case-compile')!, 'functions/subagent-roles.ts')) as typeof import('../../packs/workflow/case-compile/functions/subagent-roles.ts');
  const missing: string[] = [];
  const needs = (path: string, by: string) => { if (!existsSync(path)) missing.push(`${by} names ${path.slice(skills.length + 1)}`); };
  for (const role of SUBAGENT_ROLES) {
    const by = `the role ${role.agentName}`;
    needs(join(skills, role.packId ?? PACK_ID, 'agents', `${role.agentName}.md`), by);
    for (const { relPath, skill } of role.referenceFiles) needs(join(skills, skill ?? PACK_ID, relPath), by);
    if (role.localCheck) needs(join(skills, role.localCheck.skill ?? PACK_ID, 'tools', role.localCheck.script), by);
    if (role.localLookup) needs(join(skills, role.localLookup.skill ?? PACK_ID, 'tools', role.localLookup.script), by);
  }

  // Everything a model reads of these packs while it compiles: role files, SKILL.md and the pages next to the tools.
  const pages = [...installed].flatMap(([id, dir]) => ['', 'agents', 'tools'].flatMap((folder) => (existsSync(join(dir, folder)) ? readdirSync(join(dir, folder)).filter((name) => name.endsWith('.md')).map((name) => ({ id, name: join(id, folder, name), text: readFileSync(join(dir, folder, name), 'utf8') })) : [])));
  assert.ok(pages.length > SUBAGENT_ROLES.length);
  const inAPack = (path: string): boolean => [...installed.values()].some((dir) => existsSync(join(dir, path)));
  const options = new Map([...installed.values()].flatMap((dir) => (existsSync(join(dir, 'tools')) ? readdirSync(join(dir, 'tools')).filter((name) => name.endsWith('.cli.json')).map((name) => [name.replace('.cli.json', '.ts'), new Set((JSON.parse(readFileSync(join(dir, 'tools', name), 'utf8')) as { options: Array<{ name: string }> }).options.map((option) => option.name))] as const) : [])));
  for (const { name, text } of pages) {
    for (const [, path] of text.matchAll(/`((?:tools|tables|examples|policies|agents|workflows)\/[A-Za-z0-9_./-]+\.(?:ts|js|json|md))`/g)) if (!inAPack(path!)) missing.push(`${name} names ${path}`);
    for (const [, tool, option] of text.matchAll(/\b([a-z][a-z0-9-]*\.ts)`?(?:'|)? --([a-z][a-z-]*)/g)) if (options.has(tool!) && option !== 'help' && !options.get(tool!)!.has(option!)) missing.push(`${name} gives ${tool} the option --${option}`);
  }
  assert.deepEqual([...new Set(missing)], []);

  // The programs a role is told to run start from the installed place, without a file of the repository next to them: a call without its arguments is answered by the program.
  for (const [id, script] of [['case-compile', 'check-plan.ts'], ['case-compile', 'contract-lookup.ts'], ['case-compile', 'task-brief.ts'], ['case-compile', 'pipeline.ts'], ['command-tools', 'cmd-lookup.ts'], ['recompose', 'check-record.ts']] as const) {
    const ended = spawnSync(process.execPath, [join(skills, id, 'tools', script)], { cwd: dirname(skills), encoding: 'utf8' }), said = ended.stdout + ended.stderr;
    assert.ok(said.trim() !== '' && !/ERR_MODULE_NOT_FOUND|SyntaxError|TypeError|ReferenceError/.test(said), `${id}/tools/${script} does not start: ${said.slice(0, 600)}`);
  }
});
