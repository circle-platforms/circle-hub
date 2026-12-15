// The roots that the runs a run takes results from all locked (K01 R[6], decision 253): the versioned root with the composition
// their basis gives for it, and the product-wide root with it. Runs that locked different roots, a root their basis does not
// compose, or product-wide roots that differ give none: the two roots are locked together, and the run that takes their results
// then locks the current ones, as any run does.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RunRecord } from '../../../contracts/src/run.ts';
import { lockedTogether } from './target.ts';

const A = 'a'.repeat(64), B = 'b'.repeat(64), U = 'e'.repeat(64), V = 'f'.repeat(64), COMPOSED = 'c'.repeat(64), AGAIN = 'd'.repeat(64);
type Locked = Pick<RunRecord, 'target_basis' | 'root' | 'unversioned_root'>;
const claim = (field: string, root: string | null, composition: string | null) => ({ statement: { text: 'synthetic basis', data: { field, root, composition } } });
const run = (root: string | undefined, composition: string | null = COMPOSED, unversioned?: string): Locked => ({
  ...(root === undefined ? {} : { root }),
  ...(unversioned === undefined ? {} : { unversioned_root: unversioned }),
  target_basis: [claim('build', root ?? null, composition), claim('unversioned_root', unversioned ?? null, unversioned === undefined ? null : COMPOSED)],
} as unknown as Locked);

test('the roots every run locked are given with the compositions of their basis, the product-wide root with the versioned one', () => {
  assert.deepEqual(lockedTogether([run(A), run(A)]), { root: { root: A, composition: COMPOSED }, unversioned: null });
  assert.deepEqual(lockedTogether([run(A, COMPOSED, U), run(A, COMPOSED, U)]), { root: { root: A, composition: COMPOSED }, unversioned: { root: U, composition: COMPOSED } });
});

test('runs that differ in either root, or whose basis does not compose what they locked, give no roots', () => {
  assert.equal(lockedTogether([run(A), run(B)]), null);
  assert.equal(lockedTogether([run(A), run(undefined)]), null);
  assert.equal(lockedTogether([]), null);
  assert.equal(lockedTogether([run(A, null)]), null);
  assert.equal(lockedTogether([run(A), run(A, AGAIN)]), null, 'one root made by two compositions');
  assert.equal(lockedTogether([run(A, COMPOSED, U), run(A, COMPOSED, V)]), null, 'the same versioned root with different product-wide roots');
  assert.equal(lockedTogether([run(A, COMPOSED, U), run(A)]), null, 'one of them locked no product-wide root');
});
