// Cases that came into the feeding layer through a run (the impact view cites them by their claim record, rec:<digest>, and
// they carry their automation number) are items of the sweep like the cases of a tree: the contract of the view
// (contracts/src/views.ts ViewEntry) allows both references, so the pack reads both.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkOutcomes } from './check.ts';
import { buildImpact, hex, SOURCE, type ChangeSpec } from './test-support.ts';
import { projectItems } from './test-support.ts';
import { parseView } from './view.ts';

const changes: ChangeSpec[] = [
  { path: '/commands/relay/endpoint/add', change: 'removed', before: [{ name: 'add' }], from: [{ document: '910001', node: 'c2', title: '添加中继端点后可以看到', autoid: '7300000002', fed: true }] },
  {
    path: '/commands/widget/health/interval',
    change: 'modified',
    before: [{ name: 'interval', args: [{ name: 'seconds', range: '1..60' }] }],
    after: [{ name: 'interval', args: [{ name: 'seconds', range: '1..120' }] }],
    from: [{ document: '910001', node: 'c1', title: '探测间隔改成三十秒后生效', autoid: '7300000001', fed: true }],
  },
  { path: '/commands/show/health', change: 'added', after: [{ name: 'health' }], from: [] },
];

function run(view: { [key: string]: unknown }) {
  const output = projectItems({
    inputs: [{ slot: 'impact', external: null, sha256: SOURCE, media_type: 'application/json', parser: 'json@1', model: view, meta: null }],
    parameters: {},
    context: { product: null, names: [], line: null, build: null, root: null, parameters: {}, groups: [] },
  }) as { items: Array<{ id: string; label: string; summary: string; location: { selector: string }; fields: { [key: string]: unknown } }>; groups: Array<{ [key: string]: unknown }>; error?: { code: string; message: string } };
  assert.equal(output.error, undefined, JSON.stringify(output.error));
  return output;
}

describe('cases cited by their claim record', () => {
  const view = buildImpact(changes);
  const fed = Object.values(view.entries as { [key: string]: { kind: string; reference: string } }).filter((entry) => entry.kind === 'case');

  it('the view reads: a case entry may cite rec:<64 hex> as well as a tree entry', () => {
    assert.equal(fed.length, 2);
    assert.ok(fed.every((entry) => /^rec:[0-9a-f]{64}$/.test(entry.reference)));
    assert.equal(parseView(view).ok, true);
  });

  it('a reference that is neither a tree entry nor a claim record is still refused, and the reason says both are allowed', () => {
    const bad = structuredClone(view) as { entries: { [key: string]: { reference: string } } };
    const [key] = Object.keys(bad.entries).filter((entry) => bad.entries[entry].reference.startsWith('rec:'));
    for (const reference of ['rec:' + 'a'.repeat(63), 'rec:' + 'g'.repeat(64), 'src:' + 'a'.repeat(64) + '/json@1/p', 'tree:' + 'a'.repeat(64) + '/@' + hex(1).slice(0, 63)]) {
      bad.entries[key].reference = reference;
      const result = parseView(bad);
      assert.equal(result.ok, false, reference);
      if (!result.ok) assert.match(result.message, /不是树引用，也不是喂入记录引用/);
    }
  });

  it('each is an item with its title, its automation number and the command that changed', () => {
    const { items } = run(view);
    assert.deepEqual(items.map((item) => item.id), ['910001:c1', '910001:c2']);
    const [changed, removed] = items;
    assert.equal(removed.label, '添加中继端点后可以看到');
    assert.equal(removed.fields.autoid, '7300000002');
    assert.match(removed.summary, /\/commands\/relay\/endpoint\/add 删除/);
    assert.equal(changed.label, '探测间隔改成三十秒后生效');
    assert.equal(changed.fields.autoid, '7300000001');
    assert.match(changed.summary, /\/commands\/widget\/health\/interval 修改/);
    for (const item of items) assert.match(item.location.selector, /^p\/entries\/[0-9a-f]{64}$/, 'the ground of an item is its entry in the bound view');
  });

  it('the removed command refutes its case (blocking) and the changed one gets the advisory difference; the added path lists none', () => {
    const { items, groups } = run(view);
    const subject = { items: items.map((item) => ({ id: item.id, location: item.location, fields: item.fields })), note: groups[0] };
    const exists = checkOutcomes('command_exists', subject);
    const refuted = exists.filter((outcome) => outcome.verdict === 'refute');
    assert.deepEqual(refuted.map((outcome) => [outcome.item, outcome.tier]), [['910001:c2', 'blocking']]);
    const unchanged = checkOutcomes('command_unchanged', subject);
    assert.deepEqual(unchanged.filter((outcome) => outcome.verdict === 'refute').map((outcome) => [outcome.item, outcome.tier]), [['910001:c1', 'advisory']]);
    const summary = unchanged[0]!;
    assert.match(summary.statement, /\/commands\/relay\/endpoint\/add 删除 1 条/);
    assert.match(summary.statement, /\/commands\/widget\/health\/interval 修改 1 条/);
    assert.match(summary.statement, /\/commands\/show\/health 新增 0 条/);
  });
});
