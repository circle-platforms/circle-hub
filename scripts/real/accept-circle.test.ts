import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLog, resultTexts } from './lib/accept.ts';
import caseLocation from './accept/case-location.ts';
import templateGap from './accept/template-gap.ts';
import { runTexts, turnsOf } from './testing/hub-answer.ts';

const [started, ...read] = runTexts({ stored: [{ item: '90001', claims: { location: [{ verdict: 'pass', data: { product_line: 'famx', version: '10.6.1', line: '10.6.1', version_source: 'folders', confidence: 'high', train: '10.6.1-R1' } }] } }] });
const results = (texts: string[]) => texts.map((text, at) => ({ id: `t${at}`, text, isError: false }));
const log = [
  { index: 0, tools: [{ name: 'mcp__hub__start_run' }], toolResults: [] },
  { index: 1, tools: [{ name: 'mcp__hub__start_run' }], toolResults: results([started!]) },
  { index: 2, tools: [{ name: 'mcp__hub__start_run' }], toolResults: results(read) },
]
  .map((row) => JSON.stringify(row))
  .join('\n');

test('the model log is read as turns and the tool results as the client forwarded them', () => {
  const turns = parseLog(`${log}\n`);
  assert.deepEqual(turns.map((t) => t.index), [0, 1, 2]);
  assert.deepEqual(resultTexts(turns), [started, ...read]);
  assert.deepEqual(turns[0].tools, ['mcp__hub__start_run']);
});

test('the case-location scenario starts the run in the first turn and checks the answer against the gold', () => {
  const s = caseLocation({ document: '90001', product: 'FAMX', line: '10.6.1', train: '10.6.1-R1' });
  assert.deepEqual(s.respond({ index: 0, system: null, messages: [], tools: [], toolResults: [] }), [
    { tool: 'mcp__hub__start_run', input: { pack: 'case-location', product: 'FAMX', inputs: { documents: { external: 'agile:mindmap:90001' } } } },
  ]);
  assert.deepEqual(s.respond({ index: 1, system: null, messages: [], tools: [], toolResults: [] }), [{ text: '定位完成。' }]);
  const turns = parseLog(log);
  const checks = s.check(turns);
  assert.ok(checks.filter((c) => /版本线|发布火车|产品线/.test(c.name)).every((c) => c.ok), 'the line, the train and the product agree');
  assert.ok(checks.some((c) => !c.ok && c.name.includes('候选')), 'missing candidates are a failed check after starting the scenario');
  const wrong = caseLocation({ document: '90001', product: 'FAMX', line: '10.7.0' }).check(turns);
  assert.ok(wrong.some((c) => !c.ok && c.name.includes('版本线')), 'a different line in the gold is a mismatch');
});

test('the template-gap scenario compares the case count with the independent count', () => {
  const turns = turnsOf(runTexts({ result: null, items: [{ id: '90001', fields: { document: '90001', caseCount: 62, missing: ['integration'] } }] }));
  assert.ok(templateGap({ document: '90001', cases: 62 }).check(turns).every((c) => c.ok));
  assert.ok(templateGap({ document: '90001', cases: 61 }).check(turns).some((c) => !c.ok));
});
