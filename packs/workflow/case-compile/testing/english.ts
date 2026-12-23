import assert from 'node:assert/strict';

const CHINESE = /[\u3000-\u9fff\uff00-\uffef]/;
/** A text for a model is there and in English. Words in quotes and the paths of references are of a source and may be in any language. */
export function assertEnglish(text: unknown, label = ''): asserts text is string {
  assert.ok(typeof text === 'string' && text.trim() !== '', `${label}: there is no English text`);
  assert.doesNotMatch(text.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\b(?:tree|src|rec):[0-9a-f]{64}\S*/g, ''), CHINESE, `${label}: ${text}`);
}
