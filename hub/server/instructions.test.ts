// The instructions with the caller's product lines (decision 231): a pure composition of the constant and the lines.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SERVER_INSTRUCTIONS } from '../../contracts/src/tools.ts';
import { composeInstructions } from './instructions.ts';

test('without a line the instructions are the constant itself', () => {
  assert.equal(composeInstructions([]), SERVER_INSTRUCTIONS);
});

// Codex lists a server by the first line of its instructions, cut at 250 characters (MAX_NAMESPACE_DESCRIPTION_CHARS), until a tool of
// the server is searched for. Claude Code cuts the text at 4,096 characters, and the rules stood behind the cut.
test('the first line fits the 250 characters one client shows, the whole text the 4,096 of another, and the rules come second', () => {
  for (const count of [0, 2, 8]) {
    const text = composeInstructions(Array.from({ length: count }, (_, index) => `synthetic-product 10.${index}.1`));
    const [first, second] = text.split('\n') as [string, string];
    assert.ok(first.startsWith('Always respond to the user in Chinese. '), 'the language first, where every client shows it');
    assert.ok(first.length <= 250, 'the first line has ' + first.length + ' characters');
    assert.ok(second.startsWith('Rules: '), 'the rules right behind it');
    assert.ok(text.length < 4096, 'with ' + count + ' lines the text has ' + text.length + ' characters');
  }
});

test('the lines are named right after local tools, within the first 2,000 characters', () => {
  const text = composeInstructions(['synthetic-product 1.0', 'other-product']);
  const at = text.indexOf('Product manuals: ');
  assert.ok(at > text.indexOf('Local tools: '), 'after the local tools paragraph');
  const end = text.indexOf('\n', at);
  assert.ok(end > 0 && end <= 2000, 'inside the first 2,000 characters: ' + end);
  assert.match(text.slice(at, end), /synthetic-product 1\.0, other-product/);
  assert.match(text.slice(at, end), /get_nodes \{"search"/);
  assert.equal(text.replace(text.slice(at, end + 1), ''), SERVER_INSTRUCTIONS, 'nothing else changes');
});
