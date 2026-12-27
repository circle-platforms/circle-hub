// A pack function is run once for each input, and not once for each test file that gives it that input. Every call starts a process in the sandbox, 0.1 to 0.3 seconds each: a test that reviews one mind map made
// 101 of them, two thirds of its time, and the test files of tests/ give the same functions of the same packs the same synthetic documents again and again (2026-12-25).
// The results are kept under what they follow from: the digest of the pack (its published files) or of the code of a function that a test wrote, the function, the input, the limits, the code of the sandbox with everything it imports, the version of Node and the
// isolation. A change to any of them runs the function again. A call that ended in an error is never kept, nor one that answered only the first of its inputs, nor one of a function that looks at more than its input. Nor one whose
// input names a run, a user or another record of the test's own Hub: it never comes again and would only fill the disk (warm-functions.ts makes those cheap).
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { readFile, rename, utimes, writeFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import type { KeepCalls, SandboxResult } from '../rules/sandbox/sandbox.ts';
import { codeDigest, codeOf, KEPT } from './pack-reports.ts';

/** The directory of an extracted pack is named by the digest of the pack. */
const PUBLISHED = /^(?:\.tmp-)?([0-9a-f]{64})(?:-|$)/;
/** What a function must not look at if its answer is to follow from its code and its input alone. The import policy of the packs refuses it at a publication; a directory a test wrote itself has passed none. */
const LOOKS_ELSEWHERE = /\bprocess\b|\bglobalThis\b|\bnew Date\(\s*\)|\bDate\.now\b|\bMath\.random\b|\bperformance\b|\bset(?:Timeout|Interval|Immediate)\b|\bconsole\b|\bWorker\b|\beval\b|\brequire\b|\bfetch\b|\bWebSocket\b|\bcrypto\b|\bimport\s*\(/;
const IMPORTED = /\b(?:from|import)\s*['"]([^'"]+)['"]/g;
const seen = new Map<string, string>();
/**
 * What the answers of this function follow from beside the input: the digest of the published pack its directory is named by, or, for a directory a test made, the digest of the code with everything it imports.
 * Undefined for a function that looks at more than its input, and for one whose code has changed in its place since this process first called it.
 */
export function identityOf(packDir: string, module: string): string | undefined {
  const published = PUBLISHED.exec(basename(packDir))?.[1];
  if (published !== undefined) return published;
  const entry = resolve(packDir, module);
  let code: string;
  try {
    code = codeDigest(entry);
    for (const text of codeOf(entry).values()) {
      const bare = text.replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`])\/\/[^\n]*/g, '$1');
      if (LOOKS_ELSEWHERE.test(bare) || [...bare.matchAll(IMPORTED)].some(([, from]) => isBuiltin(from!))) return undefined;
    }
  } catch { return undefined; }
  const before = seen.get(entry) ?? code;
  seen.set(entry, before);
  return before === code ? `code ${code}` : undefined;
}
/** An identifier as newId of hub/records makes them. */
const MADE_UP = /\b[a-z]{2,8}_[0-9a-hjkmnp-tv-z]{26}\b/;
/** What nobody has asked for in this time goes at the next heavy run. */
const UNUSED_MS = 2 * 24 * 60 * 60 * 1000;
let code: string | undefined;

/** Keeps the results in `folder`; quick-sandbox.ts hands it to the sandbox of the test process. They are compressed: as text those of two days took 4.9 GB of a disk that had 12 GB left, and a thirty-seventh of it so (2026-12-27). */
export function keptSandboxResults(folder: string = join(KEPT, 'calls')): KeepCalls {
  const running = new Map<string, Promise<SandboxResult>>();
  return async (packDir, about, run) => {
    if (about.some((part) => part !== undefined && MADE_UP.test(part))) return run();
    const pack = identityOf(packDir, about[0]!);
    if (pack === undefined) return run();
    code ??= codeDigest(fileURLToPath(new URL('../rules/sandbox/sandbox.ts', import.meta.url))) + codeDigest(fileURLToPath(new URL('../rules/sandbox/bootstrap.ts', import.meta.url)));
    const hash = createHash('sha256');
    for (const part of [pack, code, process.version, process.platform, ...about]) hash.update(part === undefined ? '-' : `${Buffer.byteLength(part)}:`).update(part ?? '');
    const key = hash.digest('hex'), same = running.get(key);
    if (same) return structuredClone(await same);
    const file = join(folder, key.slice(0, 2), `${key}.json.zst`);
    const answer = (async (): Promise<SandboxResult> => {
      try {
        const kept = JSON.parse(zstdDecompressSync(await readFile(file)).toString()) as SandboxResult;
        void utimes(file, new Date(), new Date()).catch(() => undefined);
        return kept;
      } catch { /* not kept yet, or cut off by a process that was killed */ }
      const result = await run();
      if (about[3] === 'true' && Array.isArray(result.output) && result.output.length < (JSON.parse(about[6] ?? '[]') as unknown[]).length) return result;
      const part = `${file}.${process.pid}`;
      try { mkdirSync(join(folder, key.slice(0, 2)), { recursive: true, mode: 0o700 }); await writeFile(part, zstdCompressSync(JSON.stringify(result)), { mode: 0o600 }); await rename(part, file); } catch { /* the test has its result */ }
      return result;
    })();
    running.set(key, answer);
    try { return await answer; } finally { running.delete(key); }
  };
}

/** Removes the results nobody has asked for lately: those of packs, inputs and code that are gone. The runners of whole suites call it. */
export function dropUnusedResults(folder: string = join(KEPT, 'calls'), now: number = Date.now()): number {
  let gone = 0;
  let groups: string[];
  try { groups = readdirSync(folder); } catch { return 0; }
  for (const group of groups) for (const name of readdirSync(join(folder, group))) {
    const file = join(folder, group, name);
    try { if (now - statSync(file).mtimeMs > UNUSED_MS) { rmSync(file); gone++; } } catch { /* another run was faster */ }
  }
  return gone;
}
