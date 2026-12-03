// Export the same writing guidance for skill registries and text-only harnesses.
import { readdir, readFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { zipSync } from 'fflate';

const name = 'write-agent-messages';
const root = new URL(`../../.agents/skills/${name}/`, import.meta.url);

async function exportSkill(format: 'zip' | 'markdown'): Promise<Uint8Array | string> {
  const names = (await readdir(new URL('references/', root))).sort();
  const paths = ['SKILL.md', ...names.map(file => `references/${file}`)];
  const files = new Map(await Promise.all(paths.map(async path =>
    [path, await readFile(new URL(path, root))] as const)));

  if (format === 'zip') {
    const entries = Object.fromEntries([...files].map(([path, bytes]) => [`${name}/${path}`, bytes]));
    return zipSync(entries, { level: 9, mtime: new Date(2000, 0, 1) });
  }

  const sections = new Map<string, string>();
  for (const [path, bytes] of files) {
    const text = bytes.toString('utf8').trim();
    sections.set(path, path === 'SKILL.md' ? text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/u, '').trim() : text);
  }
  const inline = [...sections].map(([path, text]) =>
    text.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/gu, (link, _label: string, target: string) => {
      if (/^(?:https?:\/\/|#)/u.test(target)) return link;
      const relative = posix.normalize(posix.join(posix.dirname(path), target));
      const heading = sections.get(relative)?.match(/^# ([^\n]+)/u);
      if (!heading) throw new Error(`找不到技能资料或标题：${path} → ${target}`);
      return `《${heading[1]}》`;
    }));
  return inline.join('\n\n') + '\n';
}

const [format, ...extra] = process.argv.slice(2);
if (extra.length || (format !== 'zip' && format !== 'markdown')) {
  process.stderr.write('用法：node tools/skills/export-agent-messages.ts <zip|markdown>\n');
  process.exitCode = 64;
} else {
  process.stdout.write(await exportSkill(format));
}
