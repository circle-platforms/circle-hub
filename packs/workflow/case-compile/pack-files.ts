// The files of the case-compile pack and its manifest. The source directory also holds this tool, the README, the
// tests and the testing harness, which are not part of the pack, so a publication goes through a staged copy of the
// listed files (stage). pack.json in the source directory is the manifest of exactly those files:
//   node packs/workflow/case-compile/pack-files.ts --write   rewrites pack.json after a change, and first the files that
//                                                           follow the version: the generator in tables/workbook-format.json,
//                                                           the workbook of the typed samples, the golden workbook digest;
//                                                           and the field lists the writer reads (tools/plan-fields.md,
//                                                           tools/plan-ir.md), made from the schemas the pack ships
//   node packs/workflow/case-compile/pack-files.ts --check   exits 1 when pack.json or one of those files is stale
//   node packs/workflow/case-compile/pack-files.ts --stage <empty directory>   copies the pack there, ready to publish
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, writeFile, lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACK_DIR = fileURLToPath(new URL('./', import.meta.url));

export const IDENTITY = {
  schema: 'pack@1',
  id: 'case-compile',
  version: '3.36.1',
  kind: 'workflow',
  // The format skills parse this workflow's inputs on the Hub; case-fidelity and failure-attribution bring the subagents the
  // compile flow dispatches (fidelity-auditor, failure-attributor), which a client only has when the Hub has them installed.
  dependencies: [{pack:'mindmap-format'},{pack:'workbook-format'},{pack:'case-fidelity'},{pack:'failure-attribution'}],
  embeds: [{pack:'mindmap-format',version:'1.0.29',module:'case-structure'},{pack:'run-tools',version:'1.0.5',module:'hub-client'},{pack:'run-tools',version:'1.0.5',module:'http-resilience'},{pack:'runner-workbook',version:'1.1.0',module:'workbook-writer'},{pack:'command-tools',version:'1.1.10',module:'command-check'},{pack:'command-tools',version:'1.1.10',module:'plan-lowering'},{pack:'judge-tools',version:'1.0.2',module:'judgment'},{pack:'case-fidelity',version:'1.0.1',module:'fidelity-audit'},{pack:'failure-attribution',version:'1.0.4',module:'attribution'}],
  title: '用例编译',
  description: '把一整份测试脑图编译成自动化用例 Excel 工作簿，再交给自动化测试环境执行；需要这份脑图在敏捷平台上的文档号。每个用例的第一步写着它在脑图里的层级（AAA>BBB>CCC），方便人工对照原文。工作簿由客户端生成，Hub 只逐行核对并重算，不生成内容、不调用模型；核对通过不证明在真实设备上跑得通',
} as const;

/** Top-level declaration files and the folders whose files belong to the pack. */
const TOP = ['workflow.json', 'requirements.json', 'checks.json', 'slots.schema.json', 'SKILL.md'];
const FOLDERS = ['functions', 'tables', 'policies', 'samples', 'examples', 'tools', 'agents', 'workflows'];
/** Tests and their helpers and the harness live beside the functions but are never loaded by a pack function. */
const NOT_PUBLISHED = (path: string): boolean => path.endsWith('.test.ts') || path === 'functions/test-support.ts' || path.startsWith('testing/');

export type ManifestEntry = { path: string; sha256: string; size: number };
export type Manifest = typeof IDENTITY & { files: ManifestEntry[] };

async function walk(relative: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(join(PACK_DIR, relative), { withFileTypes: true })) {
    const path = `${relative}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await walk(path)));
    else if (entry.isFile() && !NOT_PUBLISHED(path)) out.push(path);
  }
  return out;
}

/** Paths of the pack's files (pack.json excluded), sorted by UTF-16 code units as the manifest requires. */
export async function packFiles(): Promise<string[]> {
  const paths = [...TOP];
  for (const folder of FOLDERS) paths.push(...(await walk(folder)));
  return paths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}


export async function computeManifest(): Promise<Manifest> {
  const files: ManifestEntry[] = [];
  for (const path of await packFiles()) {
    const bytes = await readFile(join(PACK_DIR, path));
    files.push({ path, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.byteLength });
  }
  return { ...IDENTITY, files };
}

export const manifestText = (manifest: Manifest): string => `${JSON.stringify(manifest, null, 2)}\n`;

/** Copies the pack files and a fresh pack.json into `target` (created when missing); returns `target`. */
export async function stage(target: string): Promise<string> {
  const manifest = await computeManifest();
  for (const path of await packFiles()) {
    const to = join(target, path);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(join(PACK_DIR, path), to);
  }
  await writeFile(join(target, 'pack.json'), manifestText(manifest));
  return target;
}

export async function verifyInstall(target: string): Promise<{ files: number; sha256: string }> {
  const root = await lstat(target);
  if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('安装目录必须是普通目录');
  const expected = await computeManifest();
  const text = manifestText(expected);
  const manifestInfo = await lstat(join(target, 'pack.json'));
  if (!manifestInfo.isFile() || manifestInfo.isSymbolicLink() || await readFile(join(target, 'pack.json'), 'utf8') !== text) throw new Error('安装清单与已审查版本不一致');
  const wanted = new Set(['pack.json', ...expected.files.map(entry => entry.path)]);
  const walkInstalled = async (folder: string): Promise<void> => {
    for (const entry of await readdir(join(target, folder), { withFileTypes: true })) {
      const relative = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw new Error('安装目录包含符号链接');
      if (entry.isDirectory()) await walkInstalled(relative);
      else if (!entry.isFile() || !wanted.has(relative)) throw new Error('安装目录包含未声明文件');
    }
  };
  await walkInstalled('');
  for (const entry of expected.files) {
    const bytes = await readFile(join(target, entry.path));
    if (bytes.byteLength !== entry.size || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw new Error('安装文件与发布摘要不符：' + entry.path);
  }
  return { files: expected.files.length, sha256: createHash('sha256').update(text).digest('hex') };
}

/** The generator a workbook of this version names; tables/workbook-format.json carries it for the pack functions. */
export const GENERATOR_OF_VERSION = `${IDENTITY.id}@${IDENTITY.version}`;
const FORMAT_TABLE = join(PACK_DIR, 'tables', 'workbook-format.json');
const GENERATOR_LINE = /^(\s*"generator": )"[^"\n]*"(,?)$/m;
const RUN_WRITE = 'run node packs/workflow/case-compile/pack-files.ts --write';

/** The table's text with the generator of this version; null when the table has no generator line to rewrite. */
export function withGenerator(table: string, generator = GENERATOR_OF_VERSION): string | null {
  return GENERATOR_LINE.test(table) ? table.replace(GENERATOR_LINE, (_line, key: string, comma: string) => `${key}${JSON.stringify(generator)}${comma}`) : null;
}

/** The samples and the golden digest are made by the pack's own generator, in a process that reads the table as it now is. */
function derived(mode: '--write' | '--check'): boolean {
  return spawnSync(process.execPath, [join(PACK_DIR, 'testing', 'refresh-workbook-samples.ts'), mode], { stdio: 'inherit' }).status === 0;
}

/** The field lists the writer reads, each as the schema the pack ships now gives it. */
async function fieldLists(): Promise<Array<{ path: string; text: string }>> {
  const { planIrOutline, slotsOutline } = await import('./functions/schema-outline.ts');
  const json = async (path: string): Promise<unknown> => JSON.parse(await readFile(join(PACK_DIR, path), 'utf8'));
  return [
    { path: 'tools/plan-fields.md', text: slotsOutline(await json('slots.schema.json')) },
    { path: 'tools/plan-ir.md', text: planIrOutline(await json('functions/generated/skills/command-tools/plan-lowering/plan-ir.schema.json'), await json('tables/plan-ir-notes.json')) },
  ];
}

async function main(): Promise<void> {
  const arg = process.argv[2];
  if (arg === '--write') {
    const { writeFile: write } = await import('node:fs/promises');
    for (const list of await fieldLists()) if (await readFile(join(PACK_DIR, list.path), 'utf8').catch(() => null) !== list.text) await write(join(PACK_DIR, list.path), list.text);
    const table = await readFile(FORMAT_TABLE, 'utf8'), next = withGenerator(table);
    if (next === null) throw new Error('tables/workbook-format.json has no generator line');
    if (next !== table) await write(FORMAT_TABLE, next);
    if (!derived('--write')) throw new Error('the files that follow the version could not be rewritten');
    await write(join(PACK_DIR, 'pack.json'), manifestText(await computeManifest()));
    console.log('pack.json rewritten');
    return;
  }
  if (arg === '--check') {
    const table = await readFile(FORMAT_TABLE, 'utf8');
    if (withGenerator(table) !== table) {
      console.error(`tables/workbook-format.json does not name ${GENERATOR_OF_VERSION}: ${RUN_WRITE}`);
      process.exit(1);
    }
    if (!derived('--check')) {
      console.error(`a file that follows the version is stale: ${RUN_WRITE}`);
      process.exit(1);
    }
    for (const list of await fieldLists()) if (await readFile(join(PACK_DIR, list.path), 'utf8').catch(() => null) !== list.text) {
      console.error(`${list.path} is not the field list of the schema the pack ships: ${RUN_WRITE}`);
      process.exit(1);
    }
    const current = await readFile(join(PACK_DIR, 'pack.json'), 'utf8').catch(() => null);
    const expected = manifestText(await computeManifest());
    if (current !== expected) {
      console.error(`pack.json is stale: ${RUN_WRITE}`);
      process.exit(1);
    }
    console.log('pack.json is fresh');
    return;
  }
  if (arg === '--verify-install') {
    if (!process.argv[3]) throw new Error('--verify-install 需要安装目录');
    console.log(JSON.stringify(await verifyInstall(process.argv[3])));
    return;
  }
  if (arg === '--stage') {
    const target = process.argv[3];
    if (target === undefined) throw new Error('--stage needs an empty directory');
    console.log(await stage(target));
    return;
  }
  throw new Error('usage: pack-files.ts --write | --check | --stage <directory> | --verify-install <directory>');
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('pack-files.ts')) await main();
