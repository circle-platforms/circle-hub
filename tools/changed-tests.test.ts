import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importSpecifiers, selectChangedTests, STARTED } from './changed-tests.ts';

/** A test's reason names the paths it comes from; the sentence around them is for the reader and is not pinned. */
const names = (reason: string | undefined, ...paths: string[]): boolean => reason !== undefined && paths.every((path) => reason.includes(path));

const sources = new Map<string, string>([
  ['hub/records/store.ts', "export const store = 1;"],
  ['hub/records/api.ts', "export { store } from './store.ts';"],
  ['hub/records/store.test.ts', "import { store } from './store.ts';"],
  ['hub/runs/engine.ts', "import { store } from '../records/api.ts';\nconst late = await import('./late.ts');"],
  ['hub/runs/late.ts', "import './side.ts';"],
  ['hub/runs/side.ts', ''],
  ['hub/runs/engine.test.ts', "import { run } from './engine.ts';"],
  ['hub/server/console.test.ts', "import data from './page.json' with { type: 'json' };"],
  ['tests/acceptance/01-run.test.ts', "import { run } from '../../hub/runs/engine.ts';\nimport { openBed } from './support/hub.ts';"],
  ['tests/acceptance/support/hub.ts', "import { store } from '../../../hub/records/api.ts';"],
  ['tests/story/step-12-flow-rework.test.ts', "import { runCompileFlow } from './support/flow.ts';"],
  ['tests/story/support/flow.ts', "import { readFileSync } from 'node:fs';"],
  ['packs/workflow/case-compile/tools/pipeline.ts', ''],
  ['packs/workflow/case-compile/tools/pipeline.test.ts', "import { main } from './pipeline.ts';"],
  ['packs/workflow/case-compile/functions/plan.test.ts', ''],
  ['packs/workflow/case-review/functions/review.test.ts', ''],
]);

test('the paths a source imports are its relative ones, however it imports them', () => {
  assert.deepEqual(
    importSpecifiers("import a from './a.ts';\nimport type { B } from \"../b.ts\";\nexport { c } from './c.ts';\nimport './d.ts';\nconst e = await import('./e.ts');\nimport fs from 'node:fs';\nimport data from './f.json' with { type: 'json' };"),
    ['./a.ts', '../b.ts', './c.ts', './d.ts', './e.ts', './f.json'],
  );
});

test('a changed source calls for the unit tests that import it, through any number of files, and each says why', () => {
  const chosen = selectChangedTests(['hub/records/store.ts'], sources);
  assert.deepEqual(chosen.unit, ['hub/records/store.test.ts', 'hub/runs/engine.test.ts']);
  assert.deepEqual([chosen.docs, chosen.contracts], [false, false]);
  assert.ok(names(chosen.why['hub/records/store.test.ts'], 'hub/records/store.ts'), String(chosen.why['hub/records/store.test.ts']));
  assert.ok(names(chosen.why['hub/runs/engine.test.ts'], 'hub/records/store.ts', 'hub/runs/engine.ts'), String(chosen.why['hub/runs/engine.test.ts']));
  // a scenario of tests/ imports the whole product through its support: the product's imports do not choose it, a file of tests/ does
  assert.deepEqual(chosen.acceptance, []);
  assert.deepEqual(selectChangedTests(['hub/runs/engine.ts'], sources).acceptance, []);
  const support = selectChangedTests(['tests/acceptance/support/hub.ts'], sources);
  assert.deepEqual([support.unit, support.acceptance], [[], ['tests/acceptance/01-run.test.ts']]);
  assert.ok(names(support.why['tests/acceptance/01-run.test.ts'], 'tests/acceptance/support/hub.ts'), String(support.why['tests/acceptance/01-run.test.ts']));
  // a file imported only by import() or as a side effect is followed too; a file that was deleted is still looked up
  assert.deepEqual(selectChangedTests(['hub/runs/side.ts'], sources).unit, ['hub/runs/engine.test.ts']);
  assert.deepEqual(selectChangedTests(['hub/server/page.json'], sources).unit, ['hub/server/console.test.ts']);
  assert.deepEqual(selectChangedTests(['hub/records/unused.ts'], sources), { unit: [], acceptance: [], docs: false, contracts: false, why: {} });
});

test("a changed test is run itself; a pack's change runs the pack's tests and the story that starts its tools", () => {
  const named = selectChangedTests(['hub/runs/engine.test.ts', 'tests/acceptance/01-run.test.ts', 'tests/story/gone.test.ts'], sources);
  assert.deepEqual([named.unit, named.acceptance], [['hub/runs/engine.test.ts'], ['tests/acceptance/01-run.test.ts']]);
  // the flow script is read from its file and its tools are started as processes: no import leads to them
  const flow = selectChangedTests(['packs/workflow/case-compile/workflows/compile-flow.js'], sources);
  assert.deepEqual(flow.unit, ['packs/workflow/case-compile/functions/plan.test.ts', 'packs/workflow/case-compile/tools/pipeline.test.ts']);
  assert.deepEqual(flow.acceptance, ['tests/story/step-12-flow-rework.test.ts']);
  assert.ok(names(flow.why['tests/story/step-12-flow-rework.test.ts'], 'packs/workflow/case-compile/'), String(flow.why['tests/story/step-12-flow-rework.test.ts']));
  assert.deepEqual(selectChangedTests(['packs/workflow/case-review/pack.json'], sources).acceptance, []);
  assert.deepEqual(selectChangedTests(['packs/skill/command-tools/functions/cmd-lookup.ts'], sources).acceptance, ['tests/story/step-12-flow-rework.test.ts']);
  assert.ok(STARTED.every((rule) => rule.under.endsWith('/')));
});

test('docs, the checks and the contracts are named when the change touches them', () => {
  const chosen = selectChangedTests(['docs/quickstart.md', 'CHANGELOG.md', 'contracts/model.json'], sources);
  assert.deepEqual([chosen.docs, chosen.contracts, chosen.unit, chosen.acceptance], [true, true, [], []]);
  assert.equal(selectChangedTests(['packs/workflow/case-compile/README.md'], sources).docs, false);
  assert.equal(selectChangedTests(['.github/checks/doc-set.ts'], sources).docs, true);
});
