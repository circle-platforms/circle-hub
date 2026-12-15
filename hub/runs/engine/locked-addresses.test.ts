// lockedAddresses (exact.ts, B03 R[10]): where a tree reference to a root the run did not lock is read instead. Pure.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lockedAddresses } from './exact.ts';

const A = 'a'.repeat(64), B = 'b'.repeat(64), U = 'c'.repeat(64), E = 'e'.repeat(64);
const pinned = { scheme: 'tree', root: A, path: '/manual/page', entry: E } as const;
const bare = { scheme: 'tree', root: A, path: '/manual/page' } as const;

test('a reference with an entry is read as that entry at the same path of each locked root, the versioned root first', () => {
  assert.deepEqual(lockedAddresses(pinned, { root: B, unversionedRoot: U }), [{ ...pinned, root: B }, { ...pinned, root: U }]);
  assert.deepEqual(lockedAddresses(pinned, { root: B, unversionedRoot: null }), [{ ...pinned, root: B }]);
  assert.deepEqual(lockedAddresses(pinned, { root: B }), [{ ...pinned, root: B }]);
});

test('the place of a quotation is read, after the entry, as the node at that path of each locked root', () => {
  assert.deepEqual(lockedAddresses(pinned, { root: B, unversionedRoot: U }, true), [{ ...pinned, root: B }, { ...pinned, root: U }, { ...bare, root: B }, { ...bare, root: U }]);
});

test('a reference that names no entry has no other place unless it is the place of a quotation', () => {
  assert.deepEqual(lockedAddresses(bare, { root: B, unversionedRoot: U }), []);
  assert.deepEqual(lockedAddresses(bare, { root: B, unversionedRoot: U }, true), [{ ...bare, root: B }, { ...bare, root: U }]);
});

test('the root the reference names is not tried again, a root locked twice is tried once, and a scope without a root gives nothing', () => {
  assert.deepEqual(lockedAddresses(pinned, { root: A, unversionedRoot: U }, true), [{ ...pinned, root: U }, { ...bare, root: U }]);
  assert.deepEqual(lockedAddresses(pinned, { root: B, unversionedRoot: B }), [{ ...pinned, root: B }]);
  assert.deepEqual(lockedAddresses(pinned, { root: null, unversionedRoot: null }, true), []);
});
