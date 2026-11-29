import { join } from 'node:path';
import { listFiles, sha256File } from '../../platform/api.ts';
import type { Layout } from '../../platform/api.ts';

export type ProtectedArea = 'keys' | 'vault' | 'objects' | 'knowledge-cache/manifests';
export interface ProtectedFile { area: ProtectedArea; path: string; size: number; sha256: string; }
const PROTECTED_AREAS: readonly ProtectedArea[] = ['keys', 'vault', 'objects', 'knowledge-cache/manifests'];
export async function protectedFiles(layout: Layout): Promise<ProtectedFile[]> {
  const out: ProtectedFile[] = [];
  for (const area of PROTECTED_AREAS) {
    const root = join(layout.root, area);
    for (const path of await listFiles(root)) out.push({ area, path, ...await sha256File(join(root, path)) });
  }
  return out.sort((a, b) => a.area.localeCompare(b.area) || a.path.localeCompare(b.path));
}
export async function assertProtectedFiles(layout: Layout, before: readonly ProtectedFile[]): Promise<void> {
  const after = await protectedFiles(layout);
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('密钥文件、密钥库或库外知识缓存文件清单及字节身份发生变化，不能报告重建成功');
}
