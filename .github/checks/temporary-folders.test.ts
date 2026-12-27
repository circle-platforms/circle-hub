import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { OWN_FOLDER, temporaryFolderProblems, withoutOwnFolder } from './temporary-folders.ts';

test('every test file of the repository that makes a temporary folder has one of its own', () => {
  assert.deepEqual(temporaryFolderProblems(fileURLToPath(new URL('../../', import.meta.url))), []);
});

test('a test file is found that makes a folder itself or through a helper, and not one that imports the folder of the run anywhere', () => {
  // Put together here, so that this file is not itself one that makes a folder.
  const makes = `const made = ${'mkdtemp'}Sync(join(${'tmpdir'}(), 'x-'));`;
  const sources = new Map([
    [OWN_FOLDER, makes],
    ['hub/a/itself.test.ts', makes],
    ['hub/a/itself-with.test.ts', `import '../testing/own-folder.ts';\n${makes}`],
    ['hub/a/testing/helper.ts', makes],
    ['hub/a/through.test.ts', "import { made } from './testing/helper.ts';"],
    ['hub/a/testing/clean.ts', `import '../../testing/own-folder.ts';\n${makes}`],
    ['hub/a/through-clean.test.ts', "import { made } from './testing/clean.ts';"],
    ['hub/a/production.ts', makes],
    ['hub/a/of-production.test.ts', "import { run } from './production.ts';"],
    ['hub/a/none.test.ts', "import assert from 'node:assert/strict';"],
  ]);
  assert.deepEqual(withoutOwnFolder(sources), ['hub/a/itself.test.ts', 'hub/a/through.test.ts']);
});
