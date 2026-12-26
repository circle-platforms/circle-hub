// A refusal of a shared check has two texts. Every test of them asks the same: the Chinese one is what it was, and the English one is there, holds no
// Chinese outside the words it quotes, and names no step or block by a number, since the program puts in steps that the writer does not count.
import assert from 'node:assert/strict';

export function saidToBoth(refusals: ReadonlyArray<{ message: string; english?: string }>, chinese: readonly string[]): void {
  assert.deepEqual(refusals.map((row) => row.message), chinese);
  for (const { message, english } of refusals) {
    assert.ok(english, message);
    assert.doesNotMatch(english.replace(/"(?:[^"\\]|\\.)*"/g, '""'), /[“”\u3000-\u9fff\uff00-\uffef]/, english);
    assert.doesNotMatch(english, /\b(?:step|block) \d/i, english);
  }
}
