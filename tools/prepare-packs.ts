// Prepare repository packages with their owning generators; never publish or choose a version for the author.
// What a change of a pack takes along is done here, in the same step, and not by hand afterwards: the copy of a module two
// packs share is rewritten from its source, and the files that name a pack's version follow the version in its manifest.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestProblems, PACK_DIRECTORIES } from '../packs/workflow/case-review/packaging.ts';
import { canonicalJson } from '../hub/refs/api.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
export type Preparation = { id: string; directory: string; script: string; args: string[] };

/** Directories come from Git paths, never from product names or document text. */
export function packsOfPaths(paths: readonly string[]): string[] {
  const packs = new Set<string>();
  for (const path of paths) {
    const parts = path.split('/');
    if (parts[0] === 'packs' && parts.length >= 4 && parts[1] && parts[2]) packs.add(parts.slice(0, 3).join('/'));
  }
  return [...packs].sort();
}

/**
 * Modules that two packs carry as identical copies: a pack is published alone, so it cannot import a file of another pack.
 * The source is the one that is edited; preparing either pack rewrites the copy and prepares the other pack as well.
 */
export type SharedModule = { source: string; copy: string };
export const SHARED_MODULES: readonly SharedModule[] = [
  { source: 'packs/system/manual-store/functions/webdav.ts', copy: 'packs/system/openkm/functions/webdav.ts' },
];

/** Files outside the packs that name a pack as `<id>@<version>`: they follow the version of the pack's manifest. */
export const VERSION_FOLLOWERS: readonly string[] = ['docs/quickstart.md', 'docs/quickstart.en.md', 'docs/examples/quickstart-deployment.json', 'hub/server/quickstart-deployment.test.ts'];

const packOf = (path: string): string => path.split('/').slice(0, 3).join('/');

/** The given pack directories, relative to the repository, together with the packs that share a module with one of them. */
export function withSharedPartners(paths: readonly string[], root = ROOT, modules: readonly SharedModule[] = SHARED_MODULES): string[] {
  const repo = realpathSync(root);
  const given = paths.map((input) => relative(repo, realpathSync(isAbsolute(input) ? input : resolve(repo, input))).split(sep).join('/'));
  const all = [...given];
  for (const module of modules) {
    const source = packOf(module.source), copy = packOf(module.copy);
    if (all.includes(source) && !all.includes(copy)) all.push(copy);
    if (all.includes(copy) && !all.includes(source)) all.push(source);
  }
  return all;
}

/** Rewrites the copy of each shared module whose packs are being prepared when it differs from its source; names what it rewrote. */
export function syncSharedModules(packs: readonly string[], root = ROOT, modules: readonly SharedModule[] = SHARED_MODULES): string[] {
  const rewritten: string[] = [];
  for (const module of modules) {
    if (!packs.includes(packOf(module.source)) && !packs.includes(packOf(module.copy))) continue;
    const source = readFileSync(resolve(root, module.source));
    const copy = resolve(root, module.copy);
    if (existsSync(copy) && readFileSync(copy).equals(source)) continue;
    writeFileSync(copy, source);
    rewritten.push(module.copy);
  }
  return rewritten;
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Makes the files that name this pack's version say the version of its manifest: `<id>@<version>` in the follower files, and
 * the identity its own pack.test.ts pins (`'<id>', '<version>', '<kind>'`). Names the files it rewrote.
 */
export function followVersion(directory: string, root = ROOT, followers: readonly string[] = VERSION_FOLLOWERS): string[] {
  const manifest = JSON.parse(readFileSync(resolve(directory, 'pack.json'), 'utf8')) as { id?: unknown; version?: unknown; kind?: unknown };
  if (typeof manifest.id !== 'string' || typeof manifest.version !== 'string' || typeof manifest.kind !== 'string') return [];
  const { id, version, kind } = manifest, rewritten: string[] = [];
  const VERSION = '[0-9]+\\.[0-9]+\\.[0-9]+';
  const rewrite = (path: string, pattern: RegExp, next: string): void => {
    if (!existsSync(path)) return;
    const before = readFileSync(path, 'utf8'), after = before.replace(pattern, () => next);
    if (after === before) return;
    writeFileSync(path, after);
    rewritten.push(relative(realpathSync(root), realpathSync(path)).split(sep).join('/'));
  };
  // An id is named only when nothing that could belong to a longer id or version stands around it.
  for (const follower of followers) rewrite(resolve(root, follower), new RegExp(`(?<![A-Za-z0-9_.-])${escaped(id)}@${VERSION}(?![A-Za-z0-9_.-])`, 'g'), `${id}@${version}`);
  rewrite(resolve(directory, 'pack.test.ts'), new RegExp(`'${escaped(id)}', '${VERSION}', '${escaped(kind)}'`, 'g'), `'${id}', '${version}', '${kind}'`);
  return rewritten;
}

/** Resolve every owner before invoking any of them, so an invalid list cannot partially prepare packages. */
export function preparationPlan(paths: readonly string[], root = ROOT, shared = PACK_DIRECTORIES): Preparation[] {
  const repo = realpathSync(root), result: Preparation[] = [], seen = new Set<string>();
  for (const input of paths) {
    const path = realpathSync(isAbsolute(input) ? input : resolve(repo, input));
    const parts = relative(repo, path).split(sep);
    if ((parts.length !== 3 && parts.length !== 4) || parts[0] !== 'packs' || parts.some(part => part === '..' || part === '')) throw new Error('请明确给出仓库 packs 下的包目录');
    const manifest = JSON.parse(readFileSync(resolve(path, 'pack.json'), 'utf8')) as { id?: unknown };
    if (typeof manifest.id !== 'string' || (parts.length === 3 && manifest.id !== parts[2])) throw new Error('包目录和 pack.json 的 id 不一致');
    if (seen.has(path)) continue;
    seen.add(path);
    const own = resolve(path, 'pack-files.ts'), api = resolve(path, 'api.ts');
    if (existsSync(own)) result.push({ id: manifest.id, directory: path, script: own, args: ['--write'] });
    else if (existsSync(api)) result.push({ id: manifest.id, directory: path, script: api, args: ['sign'] });
    else if (shared[manifest.id] && realpathSync(shared[manifest.id]) === path) result.push({ id: manifest.id, directory: path, script: resolve(repo, 'packs/workflow/case-review/packaging.ts'), args: ['sign', manifest.id] });
    else throw new Error(`包 ${manifest.id} 没有声明可用的清单生成工具`);
  }
  return result;
}

function git(args: string[], root: string): string {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) throw new Error('读取 Git 基线失败；核对提交与工作树');
  return result.stdout;
}

export function changedPacks(base: string, root = ROOT): string[] {
  git(['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`], root);
  // Report a moved file as deletion plus addition so both pack manifests get refreshed.
  const changed = git(['diff', '--name-only', '-z', '--no-ext-diff', '--no-renames', base, '--', 'packs/'], root);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z', '--', 'packs/'], root);
  // A directory under packs/ without a pack.json is not a pack (packs/system/testing holds the stores the system packs' tests read).
  const paths = (changed + untracked).split('\0').filter(Boolean), inner = paths.map((path) => path.split('/')).filter((parts) => parts.length > 4).map((parts) => parts.slice(0, 4).join('/'));
  return [...new Set([...inner, ...packsOfPaths(paths)])].filter((directory) => existsSync(resolve(root, directory, 'pack.json')));
}

export function versionWarning(before: string | null, after: string): boolean {
  if (before === null) return false;
  const old = JSON.parse(before) as { version?: unknown }, next = JSON.parse(after) as { version?: unknown };
  return old.version === next.version && canonicalJson(old) !== canonicalJson(next);
}

export function preparePacks(paths: readonly string[], options: { root?: string; base?: string; shared?: Readonly<Record<string, string>>; modules?: readonly SharedModule[]; followers?: readonly string[] } = {}): void {
  const root = options.root ?? ROOT, all = withSharedPartners(paths, root, options.modules), plan = preparationPlan(all, root, options.shared);
  for (const copy of syncSharedModules(all, root, options.modules)) console.log(`${copy} 已按共用模块的源文件重写`);
  for (const pack of plan) {
    const previous = options.base === undefined ? null : (() => {
      const path = relative(root, resolve(pack.directory, 'pack.json')).split(sep).join('/');
      const result = spawnSync('git', ['show', `${options.base}:${path}`], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
      return result.status === 0 ? result.stdout : null;
    })();
    const result = spawnSync(process.execPath, [pack.script, ...pack.args], { cwd: root, stdio: 'inherit' });
    if (result.status !== 0) throw new Error(`包 ${pack.id} 的生成工具未完成；先修正后重跑`);
    const current = readFileSync(resolve(pack.directory, 'pack.json'), 'utf8');
    if (versionWarning(previous, current)) console.error(`注意：${pack.id} 的内容改变但版本与基线相同；已发布过时须先升版再重新生成`);
    for (const follower of followVersion(pack.directory, root, options.followers)) console.log(`${follower} 已改成 ${pack.id} 清单里的版本`);
  }
}

/** The generator of the copies that packs embed from each other: it runs before any manifest is signed. */
function embeddedCopies(root: string, args: readonly string[] = []): { status: number | null; said: string } {
  const result = spawnSync(process.execPath, [resolve(root, 'tools/gen-contracts.ts'), ...args], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return { status: result.status, said: result.stdout + result.stderr };
}

/** Every pack directory of the repository, relative to its root, and those that lie in the folder of another pack: each of them is published and signed alone. */
export function allPacks(root = ROOT): string[] {
  const within = (directory: string): string[] => readdirSync(resolve(root, directory), { withFileTypes: true }).filter((entry) => entry.isDirectory() && existsSync(resolve(root, directory, entry.name, 'pack.json'))).map((entry) => `${directory}/${entry.name}`);
  return ['product', 'skill', 'system', 'workflow'].flatMap((kind) => within(`packs/${kind}`)).flatMap((path) => [path, ...within(path)]).sort();
}

/** Whether a pack has a generator of its own: a pack of texts alone has a manifest and nothing derived. */
const hasGenerator = (path: string, root: string, shared: Readonly<Record<string, string>>): boolean => existsSync(resolve(root, path, 'pack-files.ts')) || existsSync(resolve(root, path, 'api.ts')) || Object.hasOwn(shared, path.split('/').at(-1)!);

export const REFRESH = 'node tools/prepare-packs.ts --all';
/**
 * The files of the given packs that no longer follow what they are made from: embedded copies, role files, field lists and manifests. Each owner's own
 * check says which. A pack whose role text changed without its role file reached a compile as the old text; nothing before that said so.
 */
export async function stalePackFiles(paths: readonly string[], root = ROOT, shared = PACK_DIRECTORIES): Promise<string[]> {
  const copies = embeddedCopies(root, ['--check']), stale = copies.status === 0 ? [] : copies.said.trim().split('\n').filter((line) => /^ {2}\S/.test(line)).map((line) => line.trim());
  if (copies.status !== 0 && stale.length === 0) stale.push(copies.said.trim());
  const owned = paths.filter((path) => hasGenerator(path, root, shared));
  for (const path of paths.filter((one) => !owned.includes(one))) stale.push(...(await manifestProblems(resolve(root, path))).map((problem) => `${path.split('/').at(-1)}: ${problem}`));
  for (const pack of preparationPlan(owned, root, shared)) {
    const args = pack.args.map((arg) => (arg === '--write' ? '--check' : arg === 'sign' ? 'check' : arg));
    const result = spawnSync(process.execPath, [pack.script, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (result.status !== 0) stale.push(...(result.stderr.trim() || result.stdout.trim() || `${pack.id}: the check did not end`).split('\n').map((line) => (line.startsWith(`${pack.id}: `) ? line : `${pack.id}: ${line}`)));
  }
  return stale;
}

function refreshCopies(root: string): void {
  const copies = embeddedCopies(root);
  if (copies.status !== 0) throw new Error(`内嵌的模块副本没有更新：${copies.said.trim()}`);
}

async function main(args: string[]): Promise<void> {
  if (args[0] === '--check' && args.length === 1) {
    const stale = await stalePackFiles(allPacks());
    if (!stale.length) return void console.log('所有包的派生文件都是最新的');
    console.error(`有 ${stale.length} 处派生文件没有跟着改动更新：\n${stale.map((line) => `  ${line}`).join('\n')}\n运行 ${REFRESH} 更新`);
    process.exitCode = 1;
    return;
  }
  refreshCopies(ROOT);
  if (args[0] === '--all' && args.length === 1) return preparePacks(allPacks().filter((path) => hasGenerator(path, ROOT, PACK_DIRECTORIES)));
  if (args[0] === '--changed' && args.length === 2) {
    const packs = changedPacks(args[1]);
    if (!packs.length) return void console.log('没有改动的包');
    preparePacks(packs, { base: args[1] });
  } else if (args.length && args.every(arg => !arg.startsWith('-'))) preparePacks(args);
  else throw new Error('用法：node tools/prepare-packs.ts <包目录>… | --changed <基线提交> | --all | --check');
}

if (import.meta.main) try { await main(process.argv.slice(2)); } catch (error) { console.error(error instanceof Error ? error.message : '清单准备未完成'); process.exitCode = 1; }
