import '../../../hub/testing/own-folder.ts';
// Issue #130: the bundled examples are one consistent set. Uploading examples/case-mindmap.json and starting the run of
// examples/start-run.json must give exactly the item ids and quote references examples/submit-result.json answers with.
// When this fails, regenerate with `node testing/examples.ts --write` instead of editing values by hand.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { StartRunInput, SubmitResultInput } from '../../../contracts/src/tools.ts';
import { VERDICT_BY_OLD_VERDICT } from '../../../contracts/src/stored-vocabulary.ts';
import { readPackDirectory, validatePack } from '../../../hub/runs/api.ts';
import { stage } from './pack-files.ts';
import { deriveExamples, quotesOf } from './testing/examples.ts';

const json = (name: string): any => JSON.parse(readFileSync(new URL(`./examples/${name}`, import.meta.url), 'utf8'));

test('start-run, submit-result and case-mindmap examples agree on the subject, the item ids and every quote reference', () => {
  const start = json('start-run.json').arguments, submission = json('submit-result.json'), derived = deriveExamples(start.parameters);
  assert.deepEqual(start.inputs.subject, { reference: derived.subject }, 'the subject is the upload of examples/case-mindmap.json');
  assert.deepEqual(derived.items.map((item) => item.autoid), [start.parameters.autoid]);
  assert.deepEqual(submission.items.map((item: any) => item.item), derived.items.map((item) => item.id), 'item ids are the projected ones');
  assert.deepEqual(derived.items.map((item) => item.id), ['fixture-document:fixture-case'], 'an uploaded mind map is named by its root node (3.9.17)');
  const quotes = quotesOf(submission); assert.ok(quotes.length >= 2);
  for (const quote of quotes) assert.equal(quote.reference, derived.references.get(quote.text), `quote ${quote.text} cites its own node of the uploaded mind map`);
  for (const item of submission.items) for (const claim of item.slots.plan) assert.equal(claim.data.bucket, derived.bed, 'the plan names the profile bed');
  assert.deepEqual(derived.items[0].path, ['合成文档', '健康检查间隔配置测试\nwidget health interval 60']);
});

// Issue 381: an example that is written in the words of a vocabulary the Hub no longer takes makes a submission that follows it fail by shape, with nothing to say the words changed.
// The examples of case-compile and test-bed are in the words of model 97, and the ones that are whole calls are what the tools take now.
const RETIRED_KEYS = ['nature', 'terminal', 'task_result', 'dynamic_terminal'];
const RETIRED_VALUES = [...Object.keys(VERDICT_BY_OLD_VERDICT), 'no_verdict', 'not_run', 'unchecked', 'violation'];
function retiredIn(value: unknown, path = ''): string[] {
  if (typeof value === 'string') return RETIRED_VALUES.includes(value) ? [`${path} = ${value}`] : [];
  if (Array.isArray(value)) return value.flatMap((row, n) => retiredIn(row, `${path}/${n}`));
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([key, row]) => [...(RETIRED_KEYS.includes(key) ? [`${path}/${key}`] : []), ...retiredIn(row, `${path}/${key}`)]);
  return [];
}

test('the examples of case-compile and test-bed use no word of the vocabulary before model 97, and the whole calls among them are what the tools take', () => {
  const packs = [['case-compile', new URL('./examples/', import.meta.url)], ['test-bed', new URL('../test-bed/examples/', import.meta.url)]] as const;
  const names = packs.flatMap(([pack, dir]) => readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => ({ pack, name, value: JSON.parse(readFileSync(new URL(name, dir), 'utf8')) as unknown })));
  assert.ok(names.length >= 18, 'the examples are found');
  for (const { pack, name, value } of names) assert.deepEqual(retiredIn(value), [], `${pack}/examples/${name}`);
  const call = (pack: string, name: string): any => (names.find((row) => row.pack === pack && row.name === name)!.value as any);
  assert.ok(StartRunInput.safeParse(call('case-compile', 'start-run.json').arguments).success, 'start-run.json');
  assert.ok(SubmitResultInput.safeParse(call('case-compile', 'submit-result.json')).success, 'submit-result.json');
  for (const name of ['start-run-acquire.json', 'start-run-facts.json', 'start-run-search.json']) assert.ok(StartRunInput.safeParse(call('test-bed', name).arguments ?? call('test-bed', name)).success, name);
});

test('the staged pack passes the pack validation of the Hub, and no test goes out with it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'case-compile-stage-'));
  try {
    const read = await readPackDirectory(await stage(join(dir, 'pack')));
    assert.ok(read.ok, JSON.stringify(read.ok ? '' : read.problems.slice(0, 3)));
    if (!read.ok) return;
    assert.ok(!read.pack.manifest.files.some((file) => file.path.endsWith('.test.ts')));
    const validation = await validatePack(read.pack);
    assert.ok(validation.ok, JSON.stringify(validation.ok ? '' : validation.problems.slice(0, 5)));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
