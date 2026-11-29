import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { changedPacks, followVersion, packsOfPaths, preparationPlan, preparePacks, syncSharedModules, versionWarning, withSharedPartners } from './prepare-packs.ts';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'synthetic-pack-prepare-'));
  const pack = (name: string, script: 'api.ts' | 'pack-files.ts' | null) => {
    const path = join(root, 'packs/workflow', name); mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'pack.json'), JSON.stringify({ id: name, version: '1.0.0', files: [] }));
    if (script) writeFileSync(join(path, script), `import { writeFileSync } from 'node:fs'; writeFileSync(new URL('./called.txt', import.meta.url), process.argv[2]);`);
    return path;
  };
  return { root, pack, close: () => rmSync(root, { recursive: true, force: true }) };
}

test('changed paths identify package directories once without inspecting file content', () => {
  assert.deepEqual(packsOfPaths(['docs/readme.md', 'packs/workflow/example/a.ts', 'packs/workflow/example/tools/a.ts', 'packs/skill/parser/pack.json', 'packs/workflow']), ['packs/skill/parser', 'packs/workflow/example']);
});

test('each declared pack uses its own generator and invalid lists do not prepare any pack', () => {
  const f = fixture();
  try {
    const first = f.pack('first', 'pack-files.ts'), second = f.pack('second', 'api.ts'), missing = f.pack('missing', null);
    assert.deepEqual(preparationPlan([first, second, first], f.root, {}).map(row => row.args), [['--write'], ['sign']]);
    assert.throws(() => preparePacks([first, missing], { root: f.root, shared: {} }), /没有声明/);
    assert.throws(() => readFileSync(join(first, 'called.txt')));
    preparePacks([first, second], { root: f.root, shared: {} });
    assert.equal(readFileSync(join(first, 'called.txt'), 'utf8'), '--write');
    assert.equal(readFileSync(join(second, 'called.txt'), 'utf8'), 'sign');
    assert.throws(() => preparationPlan([f.root], f.root, {}), /包目录/);
  } finally { f.close(); }
});

test('a shared owner is used only for its explicitly declared directory', () => {
  const f = fixture();
  try {
    const path = f.pack('shared', null);
    assert.deepEqual(preparationPlan([path], f.root, { shared: path })[0].args, ['sign', 'shared']);
    assert.throws(() => preparationPlan([path], f.root, {}), /没有声明/);
  } finally { f.close(); }
});

test('the version warning distinguishes changed content, unchanged content and a new version', () => {
  const old = JSON.stringify({ version: '1.0.0', files: [{ path: 'a', sha256: 'a' }] });
  assert.equal(versionWarning(old, JSON.stringify({ version: '1.0.0', files: [{ path: 'a', sha256: 'b' }] })), true);
  assert.equal(versionWarning(old, old), false);
  assert.equal(versionWarning(old, JSON.stringify({ version: '1.0.0', title: 'new title', files: [{ path: 'a', sha256: 'a' }] })), true);
  assert.equal(versionWarning(old, JSON.stringify({ files: [{ sha256: 'a', path: 'a' }], version: '1.0.0' })), false);
  assert.equal(versionWarning(old, JSON.stringify({ version: '1.0.1', files: [{ path: 'a', sha256: 'b' }] })), false);
  assert.equal(versionWarning(null, old), false);
});

test('changed mode sees committed-base changes and untracked package files', () => {
  const f = fixture();
  const git = (...args: string[]) => { const result = spawnSync('git', args, { cwd: f.root, encoding: 'utf8' }); assert.equal(result.status, 0, result.stderr); };
  try {
    f.pack('first', 'pack-files.ts'); f.pack('second', 'api.ts');
    git('init', '-q'); git('add', 'packs/workflow/first/pack.json', 'packs/workflow/first/pack-files.ts', 'packs/workflow/second/pack.json', 'packs/workflow/second/api.ts');
    git('-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '-qsm', 'Create synthetic fixture');
    git('mv', 'packs/workflow/first/pack-files.ts', 'packs/workflow/second/moved.ts');
    f.pack('third', 'api.ts');
    assert.deepEqual(changedPacks('HEAD', f.root), ['packs/workflow/first', 'packs/workflow/second', 'packs/workflow/third']);
    assert.throws(() => changedPacks('--bad-revision', f.root), /基线/);
  } finally { f.close(); }
});

test('a module two packs share is rewritten from its source when either pack is prepared, and both packs are prepared', () => {
  const f = fixture();
  try {
    const source = f.pack('first', 'pack-files.ts'), copy = f.pack('second', 'api.ts'); f.pack('third', 'api.ts');
    mkdirSync(join(source, 'functions')); mkdirSync(join(copy, 'functions'));
    writeFileSync(join(source, 'functions/shared.ts'), 'export const shared = 2;\n'); writeFileSync(join(copy, 'functions/shared.ts'), 'export const shared = 1;\n');
    const modules = [{ source: 'packs/workflow/first/functions/shared.ts', copy: 'packs/workflow/second/functions/shared.ts' }];
    assert.deepEqual(withSharedPartners([copy], f.root, modules), ['packs/workflow/second', 'packs/workflow/first'], 'the pack of the copy brings the pack of the source');
    assert.deepEqual(withSharedPartners(['packs/workflow/first'], f.root, modules), ['packs/workflow/first', 'packs/workflow/second']);
    assert.deepEqual(withSharedPartners(['packs/workflow/third'], f.root, modules), ['packs/workflow/third'], 'a pack that shares nothing brings nobody');
    assert.deepEqual(syncSharedModules(['packs/workflow/third'], f.root, modules), [], 'nothing is rewritten for packs that are not prepared');
    assert.equal(readFileSync(join(copy, 'functions/shared.ts'), 'utf8'), 'export const shared = 1;\n');
    preparePacks(['packs/workflow/first'], { root: f.root, modules, followers: [] });
    assert.equal(readFileSync(join(copy, 'functions/shared.ts'), 'utf8'), 'export const shared = 2;\n', 'the copy is the source, byte for byte');
    assert.deepEqual([readFileSync(join(source, 'called.txt'), 'utf8'), readFileSync(join(copy, 'called.txt'), 'utf8')], ['--write', 'sign'], 'both generators ran');
    assert.deepEqual(syncSharedModules(['packs/workflow/first', 'packs/workflow/second'], f.root, modules), [], 'an equal copy is left alone');
  } finally { f.close(); }
});

test('the files that name a pack\'s version follow the version of its manifest, and no other pack\'s', () => {
  const f = fixture();
  try {
    const path = f.pack('first', 'pack-files.ts'); f.pack('first-extra', 'api.ts');
    writeFileSync(join(path, 'pack.json'), JSON.stringify({ id: 'first', version: '1.2.4', kind: 'workflow', files: [] }));
    writeFileSync(join(path, 'pack.test.ts'), "assert.deepEqual([manifest.id, manifest.version, manifest.kind], ['first', '1.2.3', 'workflow']);\n");
    mkdirSync(join(f.root, 'docs'));
    const before = '"ref": "first@1.2.3", "other": "first-extra@1.2.3", "longer": "my-first@1.2.3", "newer": "first@1.2.3-rc1", "again": "first@0.9.0"\n';
    writeFileSync(join(f.root, 'docs/example.json'), before); writeFileSync(join(f.root, 'docs/untouched.json'), before);
    assert.deepEqual(followVersion(path, f.root, ['docs/example.json', 'docs/absent.json']).sort(), ['docs/example.json', 'packs/workflow/first/pack.test.ts']);
    assert.equal(readFileSync(join(f.root, 'docs/example.json'), 'utf8'), '"ref": "first@1.2.4", "other": "first-extra@1.2.3", "longer": "my-first@1.2.3", "newer": "first@1.2.3-rc1", "again": "first@1.2.4"\n');
    assert.equal(readFileSync(join(f.root, 'docs/untouched.json'), 'utf8'), before, 'only the declared followers are rewritten');
    assert.equal(readFileSync(join(path, 'pack.test.ts'), 'utf8'), "assert.deepEqual([manifest.id, manifest.version, manifest.kind], ['first', '1.2.4', 'workflow']);\n");
    assert.deepEqual(followVersion(path, f.root, ['docs/example.json']), [], 'already following: nothing is rewritten');
  } finally { f.close(); }
});

test('the repository\'s shared modules and version followers exist, and the copies equal their sources', async () => {
  const { SHARED_MODULES, VERSION_FOLLOWERS } = await import('./prepare-packs.ts');
  const root = new URL('../', import.meta.url);
  for (const follower of VERSION_FOLLOWERS) assert.doesNotThrow(() => readFileSync(new URL(follower, root)), follower);
  for (const module of SHARED_MODULES) assert.ok(readFileSync(new URL(module.copy, root)).equals(readFileSync(new URL(module.source, root))), `${module.copy} is rewritten by node tools/prepare-packs.ts ${module.source.split('/').slice(0, 3).join('/')}`);
});
