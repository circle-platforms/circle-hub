// Manifest helper and staging utilities for the knowledge-flow workflow pack.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACK_DIR = fileURLToPath(new URL('./', import.meta.url));

export const IDENTITY = {
  schema: 'pack@1',
  id: 'knowledge-flow',
  version: '1.1.3',
  kind: 'workflow',
  title: '自建与按需知识流',
  description: '通用工作流包：创建运行时为运行者登记自己的知识库（五类来源：MCP 平台、客户端向量 RAG、纯文本、记忆导出、外部 KB），默认只有维护人能用，设成通用由管理员决定；也登记 RAG 向量切片和无官方手册时的选择',
} as const;

const TOP = ['workflow.json', 'requirements.json', 'checks.json', 'slots.schema.json', 'SKILL.md'];
const FOLDERS = ['functions', 'tables'];
const NOT_PUBLISHED = (path: string): boolean => path.endsWith('.test.ts') || path === 'functions/test-support.ts';

export type ManifestEntry = { path: string; sha256: string; size: number };
export type Manifest = typeof IDENTITY & { files: ManifestEntry[] };

async function walk(relative: string): Promise<string[]> {
  const out: string[] = [];
  const dir = join(PACK_DIR, relative);
  try {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) out.push(...(await walk(path)));
      else if (entry.isFile() && !NOT_PUBLISHED(path)) out.push(path);
    }
  } catch {
    // folder missing is tolerated
  }
  return out;
}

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

export async function stage(target: string): Promise<string> {
  const manifest = await computeManifest();
  for (const { path } of manifest.files) {
    await mkdir(dirname(join(target, path)), { recursive: true });
    await copyFile(join(PACK_DIR, path), join(target, path));
  }
  await writeFile(join(target, 'pack.json'), manifestText(manifest));
  return target;
}

async function main(args: string[]): Promise<number> {
  const manifest = manifestText(await computeManifest());
  const file = join(PACK_DIR, 'pack.json');
  if (args[0] === '--write') {
    await writeFile(file, manifest);
    return 0;
  }
  if (args[0] === '--check') {
    const current = await readFile(file, 'utf8').catch(() => '');
    if (current === manifest) return 0;
    process.stderr.write('pack.json does not list the current files; run node packs/workflow/knowledge-flow/pack-files.ts --write\n');
    return 1;
  }
  if (args[0] === '--stage' && args[1] !== undefined) {
    await stage(args[1]);
    return 0;
  }
  process.stderr.write('usage: pack-files.ts --write | --check | --stage <directory>\n');
  return 2;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await main(process.argv.slice(2));
