// The samples of a pack are run once for each content of the pack, and not once for each test file that publishes it. Publishing the packs of this repository ran the same 1,300 samples in the sandbox again for every
// one of some hundred test files that start a Hub with them: 20 of the 24 seconds the publications took, in each file (2026-12-25).
// The report is kept under what it follows from: the digest of the pack, the code that runs the samples with everything that code imports, the version of Node and the isolation. A change to any of them runs the
// samples again, and so does a report with a failure: that one is never kept. All else of a publication is done every time.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPublishCheck } from '../runs/api.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const IMPORTS = /(?:\bfrom|\bimport)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;
/** Beside the temporary folder of a run, which goes with it. Only this user can enter it. */
export const KEPT = process.env.HUB_TEST_REPORTS ?? `/tmp/circle-hub-test-reports-${userInfo().uid}`;

/** `entry` and every file of the repository it imports, directly or not, with their texts. A path in a text or a comment that looks like an import and names no file is none. */
export function codeOf(entry: string): Map<string, string> {
  const paths = new Set([resolve(entry)]), texts = new Map<string, string>();
  for (const path of paths) {
    let text: string;
    try { text = readFileSync(path, 'utf8'); } catch { continue; }
    texts.set(path, text);
    for (const [, one] of text.matchAll(IMPORTS)) paths.add(resolve(dirname(path), one!));
  }
  if (!texts.has(resolve(entry))) throw new Error(`${entry} is not there`);
  return texts;
}

/** A digest of that code. A file outside the repository, in a folder a test made, counts by its place beside the entry. */
export function codeDigest(entry: string): string {
  const texts = codeOf(entry), hash = createHash('sha256'), base = resolve(entry).startsWith(ROOT) ? ROOT : `${dirname(resolve(entry))}/`;
  for (const [path, text] of [...texts].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(relative(base, path)).update('\0').update(text).update('\0');
  return hash.digest('hex');
}

let code: string | undefined;
type Check = typeof runPublishCheck;

/** runPublishCheck, with the reports kept in `folder`. Two processes that want the same one at once: the second waits for the first. */
export function keptPublishCheck(folder: string = KEPT, check: Check = runPublishCheck): Check {
  return async (input) => {
    const { digest, manifest } = input.pack.directory;
    if (!input.pack.samples.length) return check(input);
    code ??= codeDigest(join(ROOT, 'hub/runs/packs/samples.ts'));
    const key = createHash('sha256').update([digest, code, process.version, process.platform, String(input.sandbox?.requireOsIsolation ?? true)].join('\0')).digest('hex');
    const file = join(folder, `${manifest.id}-${key.slice(0, 32)}.json`), running = `${file}.running`;
    const kept = async () => { try { return JSON.parse(await readFile(file, 'utf8')) as Awaited<ReturnType<Check>>; } catch { return undefined; } };
    try { mkdirSync(folder, { recursive: true, mode: 0o700 }); } catch { return check(input); }
    let mine = false;
    for (;;) {
      const report = await kept();
      if (report) return report;
      try { writeFileSync(running, String(process.pid), { flag: 'wx' }); mine = true; break; } catch { /* another process runs them */ }
      // One that ended without a report, or takes longer than any of them does, does not hold up the others.
      try { if (Date.now() - statSync(running).mtimeMs > 60_000) break; } catch { continue; }
      await new Promise((done) => setTimeout(done, 100));
    }
    try {
      const report = await check(input);
      if (!report.failures.length) { const part = `${file}.${process.pid}`; await writeFile(part, JSON.stringify(report), { mode: 0o600 }); await rename(part, file); }
      return report;
    } finally {
      if (mine) rmSync(running, { force: true });
    }
  };
}
