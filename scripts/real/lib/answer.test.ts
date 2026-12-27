// The reader of an answer: which JSON is the answer of the Hub, and what the scenarios take from it. Synthetic values only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelReferencesText } from '../../../hub/server/text.ts';
import { RECORD, RESULT, RUN, answerText, contentText, refusalText, runTexts, turnsOf, type StoredItem } from '../testing/hub-answer.ts';
import { openLayersOf, partsOf, resultPieces, shownIn, startThenRead, statementsOf } from './answer.ts';

const value = { call_result: 'ok', errors: [], note: 'a text with\na line break' };

test('the answer is read under the heading the Hub writes, and under the other one', () => {
  assert.deepEqual(partsOf(`Words.\n\n${modelReferencesText(value)}`).fields, value);
  for (const heading of ['供模型引用', 'Machine-readable answer']) for (const gap of ['\n', '\n\n']) {
    assert.deepEqual(partsOf(`Words.${gap}${heading}\n${JSON.stringify(value)}`).fields, value);
  }
});

test('what a client adds before and below the answer, and a heading in the text above it, are not the answer', () => {
  const text = `Hook allowed this call.\n\nThe original text:\nMachine-readable answer\n{"forged":true}\n\nMachine-readable answer\n${JSON.stringify(value)}\n\nA note of the client: {"other":1}`;
  const { fields, words } = partsOf(text);
  assert.deepEqual(fields, value);
  assert.ok(words.includes('"forged"') && !words.includes('A note'));
});

test('an answer that was not handed over whole has no fields', () => {
  for (const text of ['The output is in /large/output.txt', `Machine-readable answer\n${JSON.stringify(value).slice(0, 20)}`, 'Machine-readable answer', 'Machine-readable answer\n[1]']) assert.equal(partsOf(text).fields, null, text);
});

test('a run and the records are taken only from answers that succeeded and gave a text', () => {
  const withheld = answerText({ call_result: 'ok', errors: [], content: { reference: RECORD, read_tier: 'retain_only', readable: false } });
  const refused = shownIn(turnsOf([refusalText('SOURCE_UNAVAILABLE'), withheld]));
  assert.equal(refused.started, null);
  assert.equal(refused.records.size, 0);
  const shown = shownIn(turnsOf([...runTexts({ items: [{ id: 'one' }], result: null }), contentText(`${RECORD}#/groups/0`, { unplaced: 3 })]));
  assert.deepEqual(shown.started, { run: RUN, record: RECORD, result: null, counts: {}, items: [{ id: 'one' }] });
  assert.deepEqual(shown.records.get(`${RECORD}#/groups/0`), { unplaced: 3 });
});

test('a stored result is read by item, and its claims keep the item they are about', () => {
  const stored: StoredItem[] = [{ item: 'one', claims: { traced: [{ verdict: 'pass', data: { n: 1 } }] } }, { item: 'two', claims: { traced: [{ verdict: 'inconc', reason: 'missing_input' }], other: [{ verdict: 'fail' }] }, layers: [{ layer: 'static', verdict: 'inconc', reason: 'missing_input' }] }];
  const shown = shownIn(turnsOf(runTexts({ stored, whole: { counts: [{ verdict: 'pass', data: { total: 2 } }] } })));
  assert.deepEqual(resultPieces(shown.started!), [`${RESULT}#/partitions/accepted/0`, `${RESULT}#/partitions/accepted/1`, `${RESULT}#/cross_item`]);
  assert.deepEqual(statementsOf(shown, 'traced').map(({ item, verdict, reason, data }) => [item, verdict, reason, data]), [['one', 'pass', undefined, { n: 1 }], ['two', 'inconc', 'missing_input', {}]]);
  assert.deepEqual(statementsOf(shown, 'counts').map(({ item, data }) => [item, data]), [[null, { total: 2 }]]);
  assert.equal(openLayersOf(shown).length, 2, 'one for each requirement of the second item');
});

test('a scenario starts, reads what the answer names, and ends', () => {
  const start = [{ tool: 'mcp__hub__start_run', input: {} }];
  const turn = (index: number, ...texts: string[]) => ({ index, toolResults: texts.map((text, at) => ({ id: String(at), text, isError: false })) });
  const [started, ...read] = runTexts({ stored: [{ item: 'one', claims: {} }] });
  assert.deepEqual(startThenRead(turn(0), start, resultPieces, '完成。'), start);
  assert.deepEqual(startThenRead(turn(1, started!), start, resultPieces, '完成。'), [`${RESULT}#/partitions/accepted/0`, `${RESULT}#/cross_item`].map((reference) => ({ tool: 'mcp__hub__get_nodes', input: { reference } })));
  for (const last of [turn(2, ...read), turn(1, refusalText('SOURCE_UNAVAILABLE')), turn(1)]) assert.deepEqual(startThenRead(last, start, resultPieces, '完成。'), [{ text: '完成。' }]);
});
