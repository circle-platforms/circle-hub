import assert from 'node:assert/strict';
import { test } from 'node:test';
import check, { readWorkbook } from './workbook.ts';
import { generateWorkbookSet, type GenerationInput } from './generate.ts';
import { movedText, volumeOrder } from './channels.ts';
import { workbookCheckInput, coreModel, digest, judgedAtStart } from '../testing/workbook-model.ts';
import { AUTOIDS, DISK, PEER, contractDoc, plainPolicy, profileDoc, rawCatalog, recipe } from '../testing/channels.ts';
import { MANIFEST_DOC, withSubjectDocs } from './test-support.ts';

const [A, B, C, D, E] = AUTOIDS;
const SHOW = 'show pool', STORE = 'demo store file backup', PUSH = 'demo mirror push unit-b';
const RANK_LOCAL = 'demo link rank group-a 10 20', RANK_PEER = 'demo link rank group-a 10 20 unit-b';
const autoids = (inputs: readonly GenerationInput[]) => inputs.map((input) => input.fields.autoid);

function itemInput(inputs: GenerationInput[], bytes: Uint8Array, k: number) {
  const base = workbookCheckInput(bytes);
  const planSet = inputs.map((input, at) => ({ item: `doc-1:c-${at + 1}`, fields: { autoid: input.fields.autoid, title: input.fields.title, path: input.fields.path, priority: input.fields.priority, steps: input.fields.steps }, plan: input.slots, command_catalog: input.fields.command_catalog }));
  return withSubjectDocs({ ...base, subject: judgedAtStart({ ...base.subject, item: `doc-1:c-${k + 1}`, data: inputs[k].slots, fields: inputs[k].fields, command_identities: [], command_catalog: rawCatalog(), case_texts: [] }, planSet, inputs[0]) }, { contract: contractDoc, profile: profileDoc, manifest: MANIFEST_DOC });
}

test('the cases that leave state behind are written last, in the order they had, and everything else keeps its place', () => {
  const inputs = [recipe(A, [SHOW]), recipe(B, [STORE]), recipe(C, [SHOW]), recipe(D, [PUSH]), recipe(E, [SHOW])];
  const { ordered, moved } = volumeOrder(inputs);
  assert.deepEqual(autoids(ordered), [A, C, E, B, D]);
  assert.deepEqual(moved.map((row) => [row.autoid, row.channels.map((channel) => channel.id)]), [[B, ['disk']], [D, ['peer']]]);
  assert.deepEqual(moved[0].channels[0], { id: 'disk', source: DISK, commands: [STORE] }, 'the declared source and the command that put the case there');
  assert.deepEqual(autoids(volumeOrder(ordered).ordered), [A, C, E, B, D], 'ordering an ordered volume changes nothing');

  const bytes = generateWorkbookSet(inputs), model = coreModel(bytes);
  const read = readWorkbook(model, inputs);
  assert.ok(read.ok, JSON.stringify(read)); if (!read.ok) return;
  assert.deepEqual(read.autoids, [A, C, E, B, D], 'the workbook holds the cases in volume order');
  assert.equal(digest(generateWorkbookSet(ordered)), digest(bytes), 'the same bytes whichever order the cases are given in');
  assert.ok(readWorkbook(model, ordered).ok);
  const rows = (model.sheets[0].rows.flatMap((row) => row.cells.filter((cell) => cell.reference.startsWith('A') && cell.text !== '').map((cell) => cell.text)));
  assert.deepEqual(rows.filter((text) => AUTOIDS.includes(text)), [A, C, E, B, D]);
  const plain = inputs.map((_, k) => recipe(AUTOIDS[k], [[SHOW], [STORE], [SHOW], [PUSH], [SHOW]][k], plainPolicy));
  assert.deepEqual(autoids(volumeOrder(plain).ordered), AUTOIDS, 'a policy without the declarations leaves the order alone');
  assert.deepEqual(volumeOrder(plain).moved, []);
  assert.notEqual(digest(generateWorkbookSet(plain)), digest(bytes));
});

test('a command is in a channel by its tree prefix, and an optional parameter counts only when it was written', () => {
  const only = (lines: string[]) => volumeOrder([recipe(A, [SHOW]), recipe(B, lines)]).moved.map((row) => row.autoid);
  assert.deepEqual(only([STORE]), [B]);
  assert.deepEqual(only(['demo store memory']), [B], 'a command under the prefix');
  assert.deepEqual(only([PUSH]), [B]);
  assert.deepEqual(only([RANK_PEER]), [B], 'a rank that names its peer writes the peer');
  assert.deepEqual(only([RANK_LOCAL]), [], 'a rank without the optional peer parameter writes nothing there');
  assert.deepEqual(only(['demo pool list']), []);
  assert.deepEqual(only([SHOW, 'demo pool list', SHOW]), [], 'a command no channel names puts the case nowhere');
  assert.deepEqual(only([SHOW, STORE]), [B], 'one command anywhere in the case is enough');
  assert.deepEqual(volumeOrder([recipe(B, [STORE]), recipe(D, [PUSH])]).moved, []);
  assert.deepEqual(volumeOrder([recipe(B, [STORE])]).moved, []);
  assert.deepEqual(autoids(volumeOrder([recipe(B, [STORE]), recipe(D, [PUSH])]).ordered), [B, D]);
  assert.equal(movedText([]), '');
  assert.match(movedText(volumeOrder([recipe(A, [SHOW]), recipe(B, [STORE]), recipe(D, [PUSH])]).moved, new Map([[B, '合成用例 42']])), new RegExp(`^测试用例 ${B} 合成用例 42、${D} 的命令会留下用例结束后仍未清除的配置，已在自动化用例 Excel 中排到最后。决定者程序。$`));
});

test('the verification run supports a volume with its placement disclosed', () => {
  const inputs = [recipe(A, [SHOW]), recipe(B, [STORE]), recipe(C, [SHOW]), recipe(D, [PUSH])];
  const bytes = generateWorkbookSet(inputs);
  const results = inputs.map((_, k) => check(itemInput(inputs, bytes, k)));
  for (const result of results) { assert.equal(result.length, 1); assert.equal(result[0].verdict, 'pass', JSON.stringify(result)); }
  const data = results[0][0].data as { autoids: string[]; moved_tail: Array<{ autoid: string; channels: Array<{ id: string; source: string }> }> };
  assert.deepEqual(data.autoids, [A, C, B, D], 'the run reports the cases in the order the workbook holds them');
  assert.deepEqual(data.moved_tail.map((row) => [row.autoid, row.channels.map((channel) => [channel.id, channel.source])]), [[B, [['disk', DISK]]], [D, [['peer', PEER]]]]);
  assert.match(results[0][0].statement, new RegExp(`测试用例 ${B} 合成用例 42、${D} 合成用例 44 的命令会留下用例结束后仍未清除的配置，已在自动化用例 Excel 中排到最后。决定者程序。`));
  assert.deepEqual(results[1][0].data, results[0][0].data, 'every item of the run reports the same volume');
  const unordered = generateWorkbookSet(inputs.map((input) => ({ ...input, fields: { ...input.fields, command_catalog: { ...(input.fields.command_catalog as object), policy: plainPolicy } } })));
  assert.ok(check(itemInput(inputs, unordered, 0)).some((row) => row.verdict === 'fail' && row.code === 'case-compile.workbook_invalid'));
  const quiet = [recipe(A, [SHOW]), recipe(C, [SHOW])];
  const quietData = check(itemInput(quiet, generateWorkbookSet(quiet), 0))[0].data as Record<string, unknown>;
  assert.deepEqual(Object.keys(quietData).sort(), ['autoids', 'bed', 'build', 'generator', 'plan_run', 'sha256']);
});
