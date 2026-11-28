// Cases that came into the feeding layer through a run (the impact view cites them by their claim record, rec:<digest>) are
// in the scope of the later build like the cases of a tree: the contract of the view (contracts/src/views.ts ViewEntry) allows
// both references, so the pack reads both, and a priority filter still sees the priority the fed case carries.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { hex, buildImpact, type ChangeSpec } from './test-support.ts';
import { projectItems } from './test-support.ts';
import { SOURCE } from './test-support.ts';
import { parseView } from './view.ts';

const changes: ChangeSpec[] = [
  {
    path: '/commands/widget/health/interval',
    change: 'modified',
    before: [{ name: 'interval', args: [{ name: 'seconds', range: '1..60' }] }],
    after: [{ name: 'interval', args: [{ name: 'seconds', range: '1..120' }] }],
    to: [
      { document: '910001', node: 'c1', title: '探测间隔改成三十秒后生效', autoid: '7300000001', priority: 1, fed: true },
      { document: '910002', node: 'c9', title: '树上的用例', priority: 2 },
    ],
  },
];

function run(view: { [key: string]: unknown }, parameters: { [key: string]: unknown } = {}) {
  const output = projectItems({
    inputs: [{ slot: 'impact', external: null, sha256: SOURCE, media_type: 'application/json', parser: 'json@1', model: view, meta: null }],
    parameters,
    context: { product: null, names: [], line: null, build: null, root: null, parameters, groups: [] },
  }) as { items: Array<{ id: string; label: string; summary: string; fields: { [key: string]: unknown } }>; error?: { code: string; message: string } };
  assert.equal(output.error, undefined, JSON.stringify(output.error));
  return output;
}

describe('cases cited by their claim record', () => {
  const view = buildImpact(changes);

  it('the view reads a case entry that cites rec:<64 hex>, and still refuses another kind of reference', () => {
    assert.equal(parseView(view).ok, true);
    const bad = structuredClone(view) as { entries: { [key: string]: { kind: string; reference: string } } };
    const [key] = Object.keys(bad.entries).filter((entry) => bad.entries[entry].reference.startsWith('rec:'));
    bad.entries[key].reference = 'rec:' + hex(1).slice(1);
    const result = parseView(bad);
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.message, /不是树引用，也不是喂入记录引用/);
  });

  it('a fed case and a tree case on the same changed path are both in scope, the fed one with its automation number', () => {
    const { items } = run(view);
    assert.deepEqual(items.map((item) => item.id), ['910001:c1', '910002:c9']);
    assert.equal(items[0]!.fields.autoid, '7300000001');
    assert.equal(items[1]!.fields.autoid, undefined);
  });

  it('a priority filter keeps the fed case that carries that priority and drops the other', () => {
    assert.deepEqual(run(view, { priorities: [1] }).items.map((item) => item.id), ['910001:c1']);
    assert.deepEqual(run(view, { priorities: [2] }).items.map((item) => item.id), ['910002:c9']);
  });
});
