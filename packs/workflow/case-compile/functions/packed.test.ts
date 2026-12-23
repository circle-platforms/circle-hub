import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPacked, packed, unpacked } from './packed.ts';
import { sealed } from './text.ts';

test('a packed value comes back as its JSON does, and sealed and plain values are read as they are', () => {
  const value = { text: '引号 "、反斜杠 \\、换行\n和 \u{1F600}', list: [null, 0, -1.5, true, ''], nested: { empty: {}, none: [] } };
  const carried = packed(value);
  assert.deepEqual(Object.keys(carried), ['packed']); assert.ok(isPacked(carried));
  assert.deepEqual(unpacked(JSON.parse(JSON.stringify(carried))), value);
  assert.deepEqual(unpacked(packed({ kept: 1, dropped: undefined })), { kept: 1 });
  assert.deepEqual([unpacked(sealed(value)), unpacked(value), unpacked(undefined), unpacked(null)], [value, value, undefined, null]);
  assert.equal(isPacked({ packed: '', other: 1 }), false, 'a record that merely has a field of that name is no packed value');
});

test('what repeats megabytes apart is packed once', () => {
  let state = 7; const text = Array.from({ length: 400_000 }, () => (state = Math.imul(state ^ state >>> 15, 2246822519) + 1013904223 >>> 0) % 36).map((n) => n.toString(36)).join('');
  const between = 'x'.repeat(8_000_000), once = packed([text, between]).packed.length, twice = packed([text, between, text]).packed.length;
  assert.ok(once > 250_000, 'the text itself does not shrink'); assert.ok(twice < once * 1.05, `${once} bytes became ${twice} when the text stood there a second time`);
});
