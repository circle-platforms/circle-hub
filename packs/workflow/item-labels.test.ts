// What each workflow pack calls its items in the answers members read (workflow.json item_label, W01). Core code names no workflow
// term, so a workflow whose items are named things says it here; one that says nothing has its items called 条目. The table is the
// record of which workflow does, and why: a word is declared only where it is what the items are.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { WorkflowFile } from '../../contracts/src/pack.ts';

const ROOT = fileURLToPath(new URL('./', import.meta.url));

/** The directory of every workflow.json under packs/workflow, relative to it. */
function workflowDirectories(directory = ROOT): string[] {
  const found: string[] = [];
  for (const name of readdirSync(directory).sort()) {
    const path = join(directory, name);
    if (name === 'node_modules' || !statSync(path).isDirectory()) continue;
    if (readdirSync(path).includes('workflow.json')) found.push(relative(ROOT, path).split(sep).join('/'));
    found.push(...workflowDirectories(path));
  }
  return found;
}

const DECLARED: Readonly<Record<string, string>> = {
  // An item is one case of the mind map the workflow works on.
  'case-compile': '原始用例',
  'case-compile/recompose': '原始用例',
  'case-review': '原始用例',
  'case-review-verify': '原始用例',
  // An item is one case in the regression scope between two builds, or one case the sweep found to need maintenance.
  'maintenance-sweep': '原始用例',
  'regression-scope': '原始用例',
  // An item is one test environment, or one booking of it (what the bed inventory names).
  'test-bed': '测试环境',
};
// Not declared, on purpose: the items of case-compile/adjudicate are source atoms of a recomposed case, those of
// case-compile/review are criteria, case-compile/authority has none, case-review-report has one report, and the rest work on
// defects, stories, documents, groups, paths or install requests. Each of them says 条目 until its owner names what they are.

test('a workflow declares what its items are called exactly where the items are what the word names', () => {
  const directories = workflowDirectories();
  assert.ok(directories.length >= 20, `found ${directories.length} workflow packs`);
  for (const directory of directories) {
    const workflow = WorkflowFile.parse(JSON.parse(readFileSync(join(ROOT, directory, 'workflow.json'), 'utf8')));
    assert.equal(workflow.item_label, DECLARED[directory], directory);
  }
  for (const directory of Object.keys(DECLARED)) assert.ok(directories.includes(directory), `${directory} is a workflow pack`);
});
