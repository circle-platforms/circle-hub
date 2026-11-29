import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DELIVERY_DISPOSITION, REASON, VERDICT, type DeliveryDisposition, type Reason, type Verdict } from '../../../contracts/generated/vocabulary.ts';
import { DeliveryDispositions, deliveryCountsOf, ieee1044ForAttribution, type ItemResult, type LayerResult, type RequirementResult } from '../../../contracts/src/validation.ts';
import { PartitionInvariantError, assertCovering, partitionItems, type PartitionInput } from './partitions.ts';
import { dynamicLayer, bindRecovery } from './terminals.ts';

/** Deterministic generator (mulberry32), so a failing case is reproducible from its seed. */
function seeded(seed: number) {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { int: (max: number) => Math.floor(next() * max), chance: (p: number) => next() < p, pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] };
}

const recovery = { now: new Date('2026-01-01T00:00:00Z'), runner: 'usr_' + '1'.repeat(26), owner: 'usr_' + '2'.repeat(26), admin: 'usr_' + '3'.repeat(26) };
const bind = (layer: LayerResult): LayerResult => bindRecovery(layer,{runner:recovery.runner,owner:recovery.owner,administrator:recovery.admin,due:new Date(recovery.now.getTime()+86400000).toISOString(),location:'synthetic'});
const LOCATION = `src:${'a'.repeat(64)}/kityminder@1/n/x`;

function layer(verdict: Verdict, reason: Reason): LayerResult {
  if (verdict === 'pass' || verdict === 'none') return { layer: 'static', verdict };
  if (verdict === 'fail') return { layer: 'static', verdict, code: 'core.structure.required_empty', ...ieee1044ForAttribution('author_input') };
  return bind({ layer: 'static', verdict, reason, ...ieee1044ForAttribution('unattributed') });
}

function requirementResult(key: string, layers: LayerResult[]): RequirementResult {
  return { requirement: key, layers:layers.map(l=>bindRecovery(l,{runner:'usr_00000000000000000000000001',owner:'usr_00000000000000000000000002',administrator:'usr_00000000000000000000000003',due:'2026-10-25T00:00:00.000Z',location:key})), status: 'pending', claims: [] };
}

function input(item: string, requirements: RequirementResult[], extra: Partial<PartitionInput> = {}): PartitionInput {
  return { item, label: item, location: LOCATION, requirements, required: new Set(requirements.map((r) => r.requirement)), notCovered: false, rejection: null, ...extra };
}

test('assignment order: pending before rejected before accepted; only required requirements make an item pending', () => {
  const parts = partitionItems(
    [
      input('a', [requirementResult('r', [layer('pass', 'no_check')])]),
      input('b', [requirementResult('r', [layer('inconc', 'awaiting_step')])], { rejection: 'p.code' }),
      input('c', [requirementResult('r', [layer('fail', 'no_check')])], { rejection: 'p.code' }),
      input('d', [requirementResult('r', [layer('pass', 'no_check')])], { notCovered: true }),
      input('e', [requirementResult('o', [layer('inconc', 'awaiting_step')])], { required: new Set() }),
      input('f', [requirementResult('r', [layer('inconc', 'no_check')])]),
    ],
    ['a', 'b', 'c', 'd', 'e', 'f'],
  );
  assert.deepEqual(parts.accepted.map((i) => i.item), ['a', 'e', 'f']);
  assert.deepEqual(parts.pending.map((i) => [i.item, i.reason]), [
    ['b', 'awaiting_step'],
    ['d', 'not_covered'],
  ]);
  assert.deepEqual(parts.rejected.map((i) => [i.item, i.code]), [['c', 'p.code']]);
  assert.deepEqual(parts.quarantined, []);
  assert.deepEqual(deliveryCountsOf(parts), { accepted: 3, rejected: 1, quarantined: 0, pending: 2, unknown: 3 });
});

test('hooks for effects, dispositions and abandonment come first (unused in milestone 1)', () => {
  const r = [requirementResult('r', [layer('inconc', 'awaiting_step')])];
  const parts = partitionItems(
    [input('q', r, { hooks: { quarantine: 'integrity_unproven' } }), input('x', r, { hooks: { dispositionReject: 'p.marked_failed' } }), input('y', r, { hooks: { abandon: true } })],
    ['q', 'x', 'y'],
  );
  assert.deepEqual(parts.quarantined.map((i) => i.item), ['q']);
  assert.deepEqual(parts.rejected.map((i) => i.item), ['x']);
  assert.deepEqual(parts.accepted.map((i) => i.item), ['y']);
});

test('partitions that would miss an item or hold a foreign one fail loudly', () => {
  const r = [requirementResult('r', [layer('pass', 'no_check')])];
  assert.throws(() => partitionItems([input('a', r)], ['a', 'b']), PartitionInvariantError);
  assert.throws(() => partitionItems([input('a', r), input('z', r)], ['a']), PartitionInvariantError);
  assert.throws(() => partitionItems([input('a', r), input('a', r)], ['a']), PartitionInvariantError);
  const parts = Object.fromEntries(DELIVERY_DISPOSITION.map((p) => [p, []])) as unknown as DeliveryDispositions;
  assert.throws(() => assertCovering(parts, ['a', 'a']), PartitionInvariantError);
});

// The acceptance mutation check's M5: the union check is the engine's own invariant — a projection or caller that
// hands in partitions missing an item must make the assert ring (PartitionInvariantError), not silently pass.
test('assertCovering rings for every shape of a broken partition set (M5)', () => {
  const parts = (over: Record<string, unknown[]>): DeliveryDispositions =>
    Object.fromEntries(DELIVERY_DISPOSITION.map((p) => [p, over[p] ?? []])) as unknown as DeliveryDispositions;
  const item = (id: string): ItemResult =>
    ({ item: id, label: id, location: LOCATION, requirements: [requirementResult('r', [layer('pass', 'no_check')])] }) as ItemResult;
  // an item in no partition at all
  assert.throws(() => assertCovering(parts({}), ['a']), PartitionInvariantError, 'the item set is not covered');
  // an item that is not this run's
  assert.throws(() => assertCovering(parts({ accepted: [item('ghost')] }), ['a']), PartitionInvariantError, 'a foreign item');
  // the same item twice in one partition, and in two partitions
  assert.throws(() => assertCovering(parts({ accepted: [item('a'), item('a')] }), ['a']), PartitionInvariantError, 'twice in one');
  assert.throws(() => assertCovering(parts({ accepted: [item('a')], rejected: [item('a')] }), ['a']), PartitionInvariantError, 'in two');
  // duplicate ids in the wanted list
  assert.throws(() => assertCovering(parts({ accepted: [item('a')] }), ['a', 'a']), PartitionInvariantError, 'duplicate ids');
  // and a well-formed set still passes
  assert.doesNotThrow(() => assertCovering(parts({ accepted: [item('a')], pending: [{ ...item('b'), reason: 'awaiting_step' as const }] }), ['a', 'b']));
});

test('property: for random runs the dispositions are disjoint, cover the item set and follow V05 R[3]', () => {
  const PENDING_REASONS = new Set<Reason>(['declared_skip', 'not_covered', 'awaiting_step', 'output_failed', 'repair_exhausted']);
  const rand = seeded(20261022);
  for (let run = 0; run < 400; run++) {
    const n = 1 + rand.int(30);
    const keys = ['k0', 'k1', 'k2', 'k3'].slice(0, 1 + rand.int(4));
    const required = new Set(keys.filter(() => rand.chance(0.7)));
    const inputs: PartitionInput[] = [];
    const ids: string[] = [];
    for (let i = 0; i < n; i++) {
      const id = `doc:${run}:${i}`;
      ids.push(id);
      const requirements = keys.map((k) => {
        const layers: LayerResult[] = [layer(rand.pick(VERDICT), rand.pick(REASON))];
        if (rand.chance(0.2)) layers.push(bind(dynamicLayer()));
        return requirementResult(k, layers);
      });
      inputs.push(input(id, requirements, { required, notCovered: rand.chance(0.1), rejection: rand.chance(0.15) ? 'pack.reject_me' : null }));
    }
    // shuffle the input order: assignment must not depend on it
    for (let i = inputs.length - 1; i > 0; i--) {
      const j = rand.int(i + 1);
      [inputs[i], inputs[j]] = [inputs[j], inputs[i]];
    }
    const parts = partitionItems(inputs, ids);
    const placed = new Map<string, DeliveryDisposition>();
    for (const p of DELIVERY_DISPOSITION) {
      for (const it of parts[p]) {
        assert.ok(!placed.has(it.item), `seed run ${run}: ${it.item} twice`);
        placed.set(it.item, p);
      }
    }
    assert.equal(placed.size, ids.length, `seed run ${run}: union is the item set`);
    for (const inp of inputs) {
      const pending = inp.notCovered || inp.requirements.some((r) => required.has(r.requirement) && r.layers.some((l) => (l.verdict === 'inconc' || l.verdict === 'error') && l.reason !== undefined && PENDING_REASONS.has(l.reason)));
      const expected: DeliveryDisposition = pending ? 'pending' : inp.rejection !== null ? 'rejected' : 'accepted';
      assert.equal(placed.get(inp.item), expected, `seed run ${run}: ${inp.item}`);
    }
    assert.ok(DeliveryDispositions.safeParse(parts).success);
    const counts = deliveryCountsOf(parts);
    assert.equal(counts.accepted + counts.rejected + counts.quarantined + counts.pending, ids.length);
  }
});

test('V05 R[3] by hand: each case written from the rule, not from the code', () => {
  const pass = layer('pass', 'no_check');
  const fail = layer('fail', 'no_check');
  const judgment: LayerResult = { layer: 'static', verdict: 'pass', confirmed: false };
  const inconc = (reason: Reason) => layer('inconc', reason);
  const none: LayerResult = bind(dynamicLayer());
  const dynamicPending: LayerResult = bind({ layer: 'dynamic', verdict: 'inconc', reason: 'not_covered', ...ieee1044ForAttribution('producer_error') });
  type Case = [name: string, requirements: [key: string, layers: LayerResult[]][], extra: Partial<PartitionInput>, expected: [DeliveryDisposition, string | null]];
  const required = new Set(['r1', 'r2']);
  const cases: Case[] = [
    ['every layer passes: accepted (⑥)', [['r1', [pass]], ['r2', [judgment]]], {}, ['accepted', null]],
    ['a failure of the target is accepted content (V05 R[1])', [['r1', [fail]]], {}, ['accepted', null]],
    ['an inconc without a pending reason is accepted and counted as unknown, never pending', [['r1', [inconc('check_error')]], ['r2', [pass, none]]], {}, ['accepted', null]],
    ['a required requirement pending at its static layer: pending with that reason (④)', [['r1', [pass]], ['r2', [inconc('repair_exhausted')]]], {}, ['pending', 'repair_exhausted']],
    ['pending at a declared dynamic layer only: still pending (④ "在它声明的某层")', [['r1', [pass, dynamicPending]]], {}, ['pending', 'not_covered']],
    ['an optional requirement pending: accepted (④ counts required ones)', [['r1', [pass]], ['o', [inconc('awaiting_step')]]], {}, ['accepted', null]],
    ['not covered by the submission: pending even when every layer passes (④)', [['r1', [pass]]], { notCovered: true }, ['pending', 'not_covered']],
    ['a blocking rejection of the artifact under verification: rejected with its code (⑤)', [['r1', [fail]]], { rejection: 'p.reject_me' }, ['rejected', 'p.reject_me']],
    ['pending comes before rejected (④ before ⑤)', [['r1', [inconc('awaiting_step')]]], { rejection: 'p.reject_me' }, ['pending', 'awaiting_step']],
    ['an unknown effect comes first (①)', [['r1', [inconc('awaiting_step')]]], { rejection: 'p.reject_me', hooks: { quarantine: 'integrity_unproven' } }, ['quarantined', 'integrity_unproven']],
    ['a disposition marked failed comes before pending (②)', [['r1', [inconc('awaiting_step')]]], { hooks: { dispositionReject: 'p.marked_failed' } }, ['rejected', 'p.marked_failed']],
    ['abandoned is accepted whatever else holds (③)', [['r1', [inconc('awaiting_step')]]], { rejection: 'p.reject_me', hooks: { abandon: true } }, ['accepted', null]],
  ];
  const inputs = cases.map(([name, requirements, extra], i) =>
    input(`case-${i}`, requirements.map(([key, layers]) => requirementResult(key, layers)), { required, ...extra, label: name }),
  );
  const parts = partitionItems(inputs, inputs.map((x) => x.item));
  cases.forEach(([name, , , [partition, detail]], i) => {
    const found = parts[partition].find((it) => it.item === `case-${i}`);
    assert.ok(found, `${name}: expected in ${partition}`);
    const shown = 'reason' in found ? (found as { reason: string }).reason : 'code' in found ? (found as { code: string }).code : null;
    assert.equal(shown, detail, name);
  });
  // counts: one item per case, unknown counts the items with an unknown verdict, pending_unknown those in pending
  assert.deepEqual(deliveryCountsOf(parts), { accepted: 5, rejected: 2, quarantined: 1, pending: 4, unknown: 8 });
});
