// The instructions with the caller's product lines (decision 227): a pure composition of the constant and the lines.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SERVER_INSTRUCTIONS } from '../../contracts/src/tools.ts';
import { composeInstructions } from './instructions.ts';

test('without a line the instructions are the constant itself', () => {
  assert.equal(composeInstructions([]), SERVER_INSTRUCTIONS);
});

test('the lines are named right after local tools, within the first 2,000 characters; the flow stays first and the rules last', () => {
  const text = composeInstructions(['synthetic-product 1.0', 'other-product']);
  const at = text.indexOf('Product manuals: ');
  assert.ok(at > text.indexOf('Local tools: '), 'after the local tools paragraph');
  const end = text.indexOf('\n', at);
  assert.ok(end > 0 && end <= 2000, 'inside the first 2,000 characters: ' + end);
  assert.match(text.slice(at, end), /synthetic-product 1\.0, other-product/);
  assert.match(text.slice(at, end), /get_nodes \{"search"/);
  assert.ok(text.startsWith('This server verifies results'));
  assert.ok(text.trimEnd().endsWith('mark your own commentary as model relay.'));
  assert.equal(text.replace(text.slice(at, end + 1), ''), SERVER_INSTRUCTIONS, 'nothing else changes');
});
