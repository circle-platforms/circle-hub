// Synthetic tool logs only; no client, Hub, connector or product code runs here.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_FIELDS, type Row } from '../lib/answer.ts';
import { runTexts, turnsOf } from '../testing/hub-answer.ts';
import scenario, { type GapGold } from './template-gap.ts';

const checkOf = (input: GapGold, fields: Row, name: string) => scenario(input).check(turnsOf(runTexts({ result: null, items: [{ id: input.document, fields: { document: input.document, caseCount: 2, missing: ['synthetic-category'], ...fields } }] }))).find(check => check.name.startsWith(name))!;

const gold = { document: 'synthetic-document', cases: 2 };
const firstTurn = { index: 0, system: null, messages: [], tools: [], toolResults: [] };
const index = { external: 'knowledge:index:synthetic:Synthetic_build?kind=case&key=document&only=synthetic-document&fields=document,node,commands,title,path_labels' };

for (const flags of [{ build: 'Synthetic_build' }, { build: 'Synthetic_build', case_index: true }, { build: 'Synthetic_build', case_index: false }]) {
  test(`binds the exact document index ${JSON.stringify(flags)}`, async () => {
    assert.deepEqual(await scenario({ ...gold, product: 'synthetic', ...flags }).respond(firstTurn), [{
      tool: 'mcp__hub__start_run', input: { pack: 'template-gap', product: 'synthetic', build: 'Synthetic_build', inputs: {
        documents: { external: 'agile:mindmap:synthetic-document' }, case_index: index,
      } },
    }]);
  });
}

test('keeps document-only gold compatible without binding an index', async () => {
  for (const flags of [{}, { case_index: false }]) assert.deepEqual(await scenario({ ...gold, ...flags }).respond(firstTurn), [{
    tool: 'mcp__hub__start_run', input: { pack: 'template-gap', inputs: { documents: { external: 'agile:mindmap:synthetic-document' } } },
  }]);
});

for (const [flags, missing] of [
  [{ case_index: true }, 'product、build'],
  [{ product: 'synthetic', case_index: true }, 'build'],
  [{ build: 'Synthetic_build' }, 'product'],
  [{ product: ' ', build: 'Synthetic_build' }, 'product'],
  [{ product: 'synthetic', build: '', case_index: true }, 'build'],
] as const) test(`refuses an index request missing ${missing}: ${JSON.stringify(flags)}`, () => {
  assert.throws(() => scenario({ ...gold, ...flags }), error => error instanceof Error && error.message.includes(missing) && error.message.includes('补齐') && error.message.includes('重跑'));
});

test('the count and the missing categories are read from the item', () => {
  assert.equal(checkOf(gold, {}, '用例数').ok, true);
  for (const caseCount of [3, '2', undefined]) assert.equal(checkOf(gold, { caseCount }, '用例数').ok, false, String(caseCount));
  assert.equal(checkOf(gold, {}, '给出缺的类别').ok, true);
  for (const missing of [[], 18, undefined]) assert.equal(checkOf(gold, { missing }, '给出缺的类别').ok, false, String(missing));
});

test('index-backed gold requires a command coverage that leaves nothing open', () => {
  const configured: GapGold = { ...gold, product: 'synthetic', build: 'Synthetic_build' };
  const coverage: Row = { bound: true, documentIndexed: true, uploaded: false, rule_mismatch: false, truncated: false, skippedSources: 0, cutKeys: ['other-document'], unmatched: [], unclassified: [], commands: [{ command: '/commands/a', missing: ['negative'] }, { command: '/commands/b', missing: [] }] };
  const check = (changes: Row) => checkOf(configured, { command_coverage: { ...coverage, ...changes } }, '按命令覆盖已计算');
  assert.deepEqual([check({}).ok, check({}).actual, check({ commands: [] }).ok], [true, '2 个命令，1 个缺类别', true]);
  for (const changes of [{ bound: false }, { documentIndexed: false }, { uploaded: true }, { rule_mismatch: true }, { truncated: true }, { skippedSources: 1 }, { cutKeys: ['synthetic-document'] }, { unmatched: ['a'] }, { missing_identities: ['a'] }, { unknown_commands: ['a'] }, { unclassified: ['a'] }, { commands: undefined }]) assert.equal(check(changes).ok, false, JSON.stringify(changes));
  assert.equal(checkOf(configured, {}, '按命令覆盖已计算').ok, false);
});

test('an answer that the client kept in a file fails every check that needs its fields, and says why', () => {
  const checks = scenario(gold).check(turnsOf(['The output is in /large/output.txt']));
  assert.deepEqual(checks.map(check => check.ok), [false, false, false, true]);
  assert.equal(checks[0]!.actual, NO_FIELDS);
});
