import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executionContextsOf } from './execution-context.ts';

const selected = { segment: 'area-a', identity: 'operator' };
const leaf = (declaration: unknown) => ({ data: { execution_context: declaration }, children: [] });

test('only unambiguous structural declarations on this branch select a context', () => {
  const contextOf = executionContextsOf({ nodes: [
    { data: {}, children: [1, 2] },
    { data: { execution_context: selected }, children: [3, 4, 5, 6] },
    { text: 'area-a / operator', children: [] },
    { children: [] },
    leaf({ ...selected }),
    leaf({ ...selected, identity: 'observer' }),
    leaf({ ...selected, segment: 'area-b' }),
  ] });
  assert.deepEqual(contextOf(2), {});
  assert.deepEqual(contextOf(3), { execution_context: selected });
  assert.deepEqual(contextOf(4), contextOf(3));
  assert.deepEqual(contextOf(5), { execution_context: null });
  assert.deepEqual(contextOf(6), { execution_context: null });
});

test('an invalid or ambiguous context cannot become an ordinary global case', () => {
  for (const invalid of [null, [], {}, { ...selected, extra: 'not exposed' }, { ...selected, identity: ' ' }, { ...selected, segment: 'a\nb' }]) {
    assert.deepEqual(executionContextsOf({ nodes: [leaf(invalid)] })(0), { execution_context: null });
  }
  assert.deepEqual(executionContextsOf({ nodes: [{ children: [1] }, { children: [0] }] })(0), { execution_context: null });
  assert.deepEqual(executionContextsOf({ nodes: [{ children: [2] }, { children: [2] }, leaf(selected)] })(2), { execution_context: null });
});
