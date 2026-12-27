// The Hub reads and hashes every file of a pack each time it opens it, so that no function runs from a file somebody changed. In one story of a compile, 48 seconds long, it opened packs 4,054
// times and had such a check under way for 12 of them (2026-12-26).
// In a test process nobody changes them but a test that says so (checked-packs.ts): a tree is checked when it is opened first, and again when the directory is another one than then. hub/runs/packs/extract.test.ts has the check itself, with an Extractor that knows
// nothing of this file; HUB_TEST_REAL_SANDBOX=1 checks at every opening, as the Hub does.
import { lstat } from 'node:fs/promises';
import type { Extraction, KeepTrees } from '../runs/packs/extract.ts';

/** Remembers the trees that were checked, by their directory. */
export function checkedOnce(): KeepTrees {
  const checked = new Map<string, { identity: string; extraction: Extraction }>();
  const identityOf = async (target: string): Promise<string | null> => { try { const { dev, ino, mtimeMs, mode } = await lstat(target); return [dev, ino, mtimeMs, mode].join(); } catch { return null; } };
  return async (target, run) => {
    const before = checked.get(target);
    if (before !== undefined && before.identity === await identityOf(target)) return before.extraction;
    const extraction = await run(), identity = await identityOf(target);
    if (identity !== null) checked.set(target, { identity, extraction });
    return extraction;
  };
}
