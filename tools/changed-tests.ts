// Which tests a change calls for, read from the change itself. `node tools/run-quick-tests.ts --changed` runs them; the
// whole suites stay what a merge and a deployment are made from.
//
// A unit test is chosen when it changed, when it imports what changed (through any number of files) or when it is a test
// of a pack that changed. A scenario of tests/ is chosen when it changed, when a file of tests/ it imports changed, or
// when the table below names it for the changed path. The import graph of the product does not choose scenarios: each
// opens a whole Hub through its support, so one changed file of a core package would choose them all (121 of the 124,
// counted 2026-12-19), which is the acceptance run itself.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';

/** The scenarios of tests/ that a change under `under` calls for. */
export interface Started { readonly under: string; readonly tests: readonly string[] }
/**
 * The compile workflow and the skills it embeds (the story's Hub publishes them with it) run as the tools and subagents
 * of the story that walks the whole flow once: two batches, a failed round, the failure analysis, the rework, the
 * delivery. Its ten sibling stories are run by name (`node tools/run-quick-tests.ts tests/story/step-12-flow-*.test.ts`)
 * or by the acceptance run.
 */
export const STARTED: readonly Started[] = [
  { under: 'packs/workflow/case-compile/', tests: ['tests/story/step-12-flow-rework.test.ts'] },
  { under: 'packs/skill/', tests: ['tests/story/step-12-flow-rework.test.ts'] },
];

export interface ChangedTests {
  /** Test files outside tests/: a package's or a pack's own. */
  unit: string[];
  /** Files of tests/acceptance and tests/story. */
  acceptance: string[];
  /** The change touches what the docs checks read. */
  docs: boolean;
  /** The change touches the contracts or their generator. */
  contracts: boolean;
  /** For each test, the changed path that calls for it, and how. */
  why: Record<string, string>;
}

/** The relative paths a source imports: `from './x.ts'`, a bare `import './x.ts'` and `import('./x.ts')`. */
export function importSpecifiers(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"\n]+)\1/g)) found.push(match[2]!);
  return found;
}

const isTest = (path: string): boolean => path.endsWith('.test.ts');
const packOf = (path: string): string | undefined => {
  const parts = path.split('/');
  return parts[0] === 'packs' && parts.length >= 4 ? parts.slice(0, 3).join('/') + '/' : undefined;
};

/**
 * `sources` is every source of the repository by its path from the root, with its text. A test is chosen once, for the
 * first reason found; a changed file that no longer exists still calls for the tests that imported it before.
 */
export function selectChangedTests(changed: readonly string[], sources: ReadonlyMap<string, string>, started: readonly Started[] = STARTED): ChangedTests {
  const importers = new Map<string, string[]>();
  for (const [path, text] of sources)
    for (const specifier of importSpecifiers(text)) {
      const target = posix.normalize(posix.join(posix.dirname(path), specifier));
      importers.set(target, [...(importers.get(target) ?? []), path]);
    }
  const why: Record<string, string> = {};
  const choose = (test: string, reason: string): void => { if (sources.has(test) && why[test] === undefined) why[test] = reason; };
  for (const path of changed) {
    if (isTest(path)) choose(path, path + ' changed');
    const seen = new Set([path]), queue = [path];
    for (let at = 0; at < queue.length; at++)
      for (const importer of importers.get(queue[at]!) ?? []) {
        if (seen.has(importer)) continue;
        seen.add(importer); queue.push(importer);
        if (isTest(importer) && (!importer.startsWith('tests/') || path.startsWith('tests/'))) choose(importer, 'imports ' + path + (queue[at] === path ? '' : ' through ' + queue[at]));
      }
    const pack = packOf(path);
    if (pack) for (const test of sources.keys()) if (isTest(test) && test.startsWith(pack)) choose(test, 'a test of the pack of ' + path);
    for (const rule of started) if (path.startsWith(rule.under)) for (const test of rule.tests) choose(test, 'the scenario listed for ' + rule.under);
  }
  const tests = Object.keys(why).sort();
  return {
    unit: tests.filter((test) => !test.startsWith('tests/') && !test.startsWith('.github/')),
    acceptance: tests.filter((test) => test.startsWith('tests/')),
    docs: changed.some((path) => path.startsWith('docs/') || path.startsWith('.github/') || (!path.includes('/') && path.endsWith('.md'))),
    contracts: changed.some((path) => path.startsWith('contracts/') || path.startsWith('tools/gen-contracts')),
    why,
  };
}

function git(args: string[], root: string): string {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error('git ' + args.slice(0, 2).join(' ') + ' 没有完成：' + result.stderr.trim());
  return result.stdout;
}
const listed = (text: string): string[] => text.split('\0').filter(Boolean);

/** The base a branch is compared with when none is given: where it left origin/main. */
export function defaultBase(root: string): string {
  return git(['merge-base', 'HEAD', 'origin/main'], root).trim();
}

/** Every path that differs from `base`: committed, staged, in the work tree, and files Git does not know yet. */
export function changedPaths(base: string, root: string): string[] {
  git(['rev-parse', '--verify', '--end-of-options', base + '^{commit}'], root);
  return [...new Set([
    ...listed(git(['diff', '--name-only', '-z', '--no-renames', base, '--'], root)),
    ...listed(git(['ls-files', '--others', '--exclude-standard', '-z'], root)),
  ])].sort();
}

/** The repository's TypeScript and JavaScript sources as they are in the work tree. */
export function readSources(root: string): Map<string, string> {
  const sources = new Map<string, string>();
  const paths = [...listed(git(['ls-files', '-z', '--', '*.ts', '*.js', '*.mjs'], root)), ...listed(git(['ls-files', '--others', '--exclude-standard', '-z', '--', '*.ts', '*.js', '*.mjs'], root))];
  for (const path of paths) {
    const absolute = resolve(root, path);
    if (existsSync(absolute)) sources.set(path, readFileSync(absolute, 'utf8'));
  }
  return sources;
}
