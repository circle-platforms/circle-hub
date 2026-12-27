// A test file that makes a temporary folder, itself or through a helper of the tests, imports hub/testing/own-folder.ts, itself or through what it imports: then everything it leaves goes when it ends,
// also when it is run alone with `node --test <file>`. Without that the folders stay: on 2026-12-25 one machine held 680,000 of them, most from tests of the packs that agents had run one by one.
import { readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { trackedSourcePaths } from './tracked-source.ts';

export const OWN_FOLDER = 'hub/testing/own-folder.ts';
const IMPORTS = /(?:\bfrom|\bimport)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const MAKES = /\bmkdtemp(?:Sync)?\(|\btmpdir\(\)/;
/** What belongs to the tests: a production module that makes temporary folders cleans up after itself, and is tested for it. */
const OF_THE_TESTS = /\.test\.ts$|(?:^|\/)testing[/-]|support|^tests\/|\/test[^/]*$/;

/** The test files of `sources` (path to text) that make a temporary folder and would leave it when run alone. */
export function withoutOwnFolder(sources: ReadonlyMap<string, string>): string[] {
  const imported = new Map([...sources].map(([path, text]) => [path, [...text.matchAll(IMPORTS)].map((one) => normalize(join(dirname(path), one[1]!))).filter((one) => sources.has(one))]));
  const makes = new Set([...sources].filter(([path, text]) => path !== OWN_FOLDER && OF_THE_TESTS.test(path) && MAKES.test(text)).map(([path]) => path));
  return [...sources.keys()].filter((path) => {
    if (!path.endsWith('.test.ts')) return false;
    const reached = new Set([path]);
    for (const one of reached) for (const next of imported.get(one) ?? []) reached.add(next);
    return !reached.has(OWN_FOLDER) && [...reached].some((one) => makes.has(one));
  }).sort();
}

export function temporaryFolderProblems(root: string): string[] {
  const sources = new Map(trackedSourcePaths(root, '*.ts').map((path) => [path, readFileSync(join(root, path), 'utf8')]));
  return withoutOwnFolder(sources).map((path) => `${path}: it makes a temporary folder and leaves it when it is run alone; import ${OWN_FOLDER} first, for its effect`);
}
