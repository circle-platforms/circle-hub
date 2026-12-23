import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { selectCatalog as hubSelectCatalog } from '../../../../../hub/knowledge/catalog-selection.ts';
import { runContextOf } from '../../../../../hub/runs/engine/evaluate.ts';
import { runCheck } from '../../../../../hub/rules/api.ts';
import { assertEnglish } from '../../testing/english.ts';
import { frozenRunFixture, knowledgeNodes } from '../../testing/recompose-frozen.ts';
import { frozenContext, hubOutcomes, selectedCatalog, type KnowledgeNodes } from './local-checks.ts';
import { shapeIssues } from './record-shape.ts';
import SHAPE from '../tables/recompose-record.schema.json' with { type: 'json' };

type Row = { [key: string]: any };
const ROOT = 'b'.repeat(64);
const RUN = 'run_01aaaaaaaaaaaaaaaaaaaaaaaa';
const param = (name: string, type: string) => ({ name, type, native_type: { name: 'synthetic-' + type, declaration: 'src:' + ROOT + '/xml@1/x/arg', grammar: 'synthetic-tree@1' } });
const entry = (words: string[], id = '1', params: Row[] = [param('pool', 'string')]) => ({ words, signatures: [{ id: words.join('/') + id, reference: 'src:' + ROOT + '/xml@1/x/' + words.join('/') + '/arguments', params }] });

const parsed = (text: string): KnowledgeNodes => new Map(text.split('\n').filter(Boolean).map((line) => JSON.parse(line)).slice(1).map((node: Row) => [node.path, node]));

async function hubSays(text: string, selection: { base: string; lines: string[] }): Promise<{ entries: Row[] } | { missing: string }> {
  const nodes = parsed(text);
  const byDigest = new Map([...nodes.values()].map((node) => [node.digest, node]));
  const body = (node: Row) => ({ name: node.name, height: 0, level: node.level, children: node.children.map((child: Row) => ({ name: child.name, digest: child.digest })), entries: node.entries.map((row: Row) => row.entry) });
  const row = (path: string, e: Row) => ({ path, entry: e.entry, kind: e.kind, producers: [], content: { kind: e.kind, statement: e.statement, data: e.data, applicability: null } });
  try {
    const view = await hubSelectCatalog({
      root: ROOT,
      selection,
      declaration: { id: 'commands@1', entry_kind: 'definition', complete: true, case_sensitive: true } as any,
      nodeAt: async (segments) => { const node = nodes.get(segments.length === 0 ? '/' : '/' + segments.join('/')); return node ? { digest: node.digest, node: body(node) as any } : null; },
      node: async (digest) => { const node = byDigest.get(digest); return node ? (body(node) as any) : null; },
      rowsAt: async (path) => new Map((nodes.get(path)?.entries ?? []).map((e: Row) => [e.entry, row(path, e) as any])),
      entries: async (ids) => new Map(ids.map((id) => { for (const node of nodes.values()) for (const e of node.entries) if (e.entry === id) return [id, row(node.path, e).content as any] as const; throw new Error('no such entry'); })),
    });
    return { entries: JSON.parse(JSON.stringify(view.entries())) };
  } catch (error) {
    if (error instanceof RangeError) return { missing: error.message };
    throw error;
  }
}

test('the catalog the local runner selects is the catalog the Hub\'s selection answers, entry for entry', async () => {
  const entries = [
    entry(['widget', 'health', 'interval'], '1', [param('pool', 'string'), param('value', 'int')]),
    entry(['widget', 'health', 'probe']),
    entry(['widget', 'pool', 'add']),
    entry(['widget', 'pool']),
    entry(['show', 'health']),
    entry(['widget', 'overload'], 'a'),
    entry(['widget', 'overload'], 'b', [param('mode', 'string')]),
    entry(['gadget']),
    { words: ['widget', 'bare'], signatures: undefined as unknown as Row[] },
    { words: ['widget', 'both'], signatures: undefined as unknown as Row[] },
    entry(['widget', 'both'], 'z'),
    { words: [], signatures: [] },
    { words: ['widget', 'broken'], signatures: 'none' as unknown as Row[] },
  ];
  const text = knowledgeNodes(ROOT, RUN, entries);
  const nodes = parsed(text);
  for (const lines of [
    ['widget health interval pool1 5'],
    ['widget pool add pool1', 'widget pool add pool1', 'show health pool1'],
    ['widget overload x', 'gadget'],
    ['widget bare', 'widget both x', 'widget broken'],
    ['widget health "interval" pool1', 'widget health probe pool1'],
    ['nothing here', 'widget', '', 'widget pool'],
    ['widget health interval \'pool1\' 5'],
    ['widget "unterminated'],
    [],
  ]) {
    const selection = { base: '/commands', lines };
    const local = selectedCatalog(nodes, selection);
    const hub = await hubSays(text, selection);
    assert.deepEqual(local, hub, JSON.stringify(lines));
  }
  assert.deepEqual(selectedCatalog(nodes, { base: '/nowhere', lines: ['widget'] }), await hubSays(text, { base: '/nowhere', lines: ['widget'] }));
});

test('the limits of the Hub\'s selection are the local runner\'s, which says them in English to the model that wrote the record', async () => {
  const many = Array.from({ length: 513 }, (_, index) => entry(['many'], String(index)));
  const text = knowledgeNodes(ROOT, RUN, [...many, entry(['widget'])]);
  const nodes = parsed(text);
  const tokens = Array.from({ length: 129 }, () => 'widget').join(' '), bounds = (words: string) => words.match(/\d+/g);
  for (const lines of [['many'], [tokens]]) {
    const local = selectedCatalog(nodes, { base: '/commands', lines });
    const hub = await hubSays(text, { base: '/commands', lines });
    assert.ok('missing' in local && 'missing' in hub, JSON.stringify(lines).slice(0, 40));
    assert.deepEqual(bounds(local.missing), bounds(hub.missing), JSON.stringify(lines).slice(0, 40));
    assert.doesNotMatch(local.missing, /[\u3000-\u9fff\uff00-\uffef]/);
  }
  const evaluate = readFileSync(new URL('../../../../../hub/runs/engine/evaluate.ts', import.meta.url), 'utf8');
  const tooMany = selectedCatalog(nodes, { base: '/commands', lines: Array.from({ length: 129 }, (_, index) => 'widget ' + index) });
  const tooLong = selectedCatalog(nodes, { base: '/commands', lines: ['x'.repeat(8193)] });
  assert.deepEqual(tooMany, tooLong);
  assert.ok('missing' in tooMany && evaluate.includes('目录选择必须声明路径和最多 128 条完整命令，每条最多 8192 字节；拆分计划后重核'), 'the selection error the Hub words in evaluate.ts');
  assert.deepEqual(bounds(tooMany.missing), ['128', '8192']);
  assert.ok(evaluate.includes('缺锁定目录的所选路径；管理员修复目录读取后原样重新提交，不用整棵目录代替'), 'the unreadable-path words of evaluate.ts');
});

test('what the local runner makes of a function\'s output is what the Hub\'s runCheck makes of it', async () => {
  const good = { verdict: 'pass', statement: '核对通过', grounds: [], tier: 'blocking' };
  const unknown = { verdict: 'inconc', reason: 'missing_input', missing: '缺一件事', statement: '缺一件事', grounds: [], tier: 'blocking' };
  const refuted = { verdict: 'fail', code: 'recompose.atom_dropped', statement: '少了命令', grounds: [], tier: 'blocking' };
  for (const [name, output] of [
    ['pass, inconc and fail with a code of the pack', [good, unknown, refuted]],
    ['a failure without a code', [{ ...refuted, code: undefined }]],
    ['a code on an outcome that does not fail', [{ ...good, code: 'recompose.atom_dropped' }]],
    ['an inconclusive outcome without the missing fact', [{ ...unknown, missing: undefined }]],
    ['an inconclusive outcome without a reason', [{ ...unknown, reason: undefined }]],
    ['a reason on an outcome that is not inconc', [{ ...good, reason: 'missing_input' }]],
    ['a code of another pack', [{ ...refuted, code: 'other.atom_dropped' }]],
    ['a code of the core', [{ ...refuted, code: 'core.quote.mismatch' }]],
    ['no outcome at all', []],
    ['not a list', { verdict: 'pass' }],
  ] as const) {
    const hub = await runCheck(
      { id: 'record', function: { module: 'functions/recompose-check.ts', export: 'checkRecomposition' }, tier: 'blocking', basis: 'Declared structure and exact source identities' },
      { subject: {}, context: { run: RUN, requirement: 'record', pack: 'recompose', sets: {} }, packDir: '/synthetic', functionRunner: async () => ({ output: JSON.parse(JSON.stringify(output)) }) as any },
    );
    const said = (rows: Row[]) => rows.map((row) => ({ verdict: row.verdict, code: row.code, reason: row.reason, words: row.missing ?? row.statement }));
    const local = hubOutcomes('record', JSON.parse(JSON.stringify(output)), 'recompose');
    assert.deepEqual(said(local), said(hub as Row[]), name);
    // The words are the ones of the Hub, for people; the recomposer that runs the check is told in English.
    for (const row of local) if (row.verdict === 'error') assertEnglish(row.data?.english, name);
  }
});

test('the context the local runner gives the checks is the Hub\'s runContextOf of the same frozen run', () => {
  const frozen = frozenRunFixture().run;
  const withTarget = {
    ...frozen,
    target_basis: [{ grounds: [], statement: { text: '产品线', data: { field: 'product', names: ['ORBIT', 'COMET'], requested: 'ORBIT', value: 'orbit' } } }],
    skills: [{ pack: 'mindmap-format', version: '1.0.26', digest: 'd'.repeat(64) }],
    command_policy: { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [] },
    feeding_offset: { schema: 'feeding-offset@1', offset: 7, root: ROOT, run: RUN },
    predecessor: 'run_01bbbbbbbbbbbbbbbbbbbbbbbb',
  };
  for (const run of [frozen, withTarget]) assert.deepEqual(frozenContext(run), JSON.parse(JSON.stringify(runContextOf(run as any))));
});

test('the local frozen context keeps an explicitly malformed command policy for the pack to refuse', () => {
  for (const bad of [null, false, 'invalid']) {
    const context = frozenContext({ ...frozenRunFixture().run, command_policy: bad });
    assert.equal(context.command_policy, bad);
  }
});

test('a value outside the pack\'s record schema is found where it is, with what the schema allows', () => {
  const ref = 'src:' + 'a'.repeat(64) + '/x';
  const record = {
    schema: 'recompose-record@2',
    test_case_identifier: { id: 'c1', source_ref: 'src:' + 'a'.repeat(64), node: 'n/1' },
    test_objective: { text: 'i', quote_ref: ref, verbatim: true },
    traceability: {
      source_atoms: [{ id: 'a1', kind: 'action', text: 'x', quote_ref: ref, span: [0, 1] }],
      coverage: { author_atoms: ['a1'], mapped: { a1: ['e1'] }, unmapped: [] },
      governing_sources: [],
      candidates: [],
      requirement_refs: ['s'],
    },
    preconditions: [{ id: 'pre-a1', atom_id: 'a1', summary: 'r', status: 'declared', source_refs: [], adjudication_state: 'settled', adjudicated_by: null, exit: { action: 'a', object: 'o', owner: 'w', due: 'd' } }],
    test_inputs: { actions: [{ atom_id: 'a1', text: 'x', quote_ref: ref, span: [0, 1], parameter_bindings: [] }] },
    expected_results: {
      statement: { text: 'e', quote_ref: 'src:' + 'a'.repeat(64) + '/y', verbatim: true },
      method: { kind: 'declared', text: 't', sources: ['s'], basis: 'b' },
      slots: [{ slot_id: 'e1', atom_id: 'a2', knowledge_location: 'has_verification_knowledge', evidence_refs: [], proposal: null }],
    },
    postconditions: [{ action_atom_id: 'a1', policy_expectation: 'unknown', source_refs: [] }],
    status: 'pass',
    open_issues: [],
  };
  assert.deepEqual(shapeIssues(SHAPE, record), []);
  const bad = structuredClone(record) as Row;
  bad.expected_results.slots[0].knowledge_location = 'unspecified';
  delete bad.preconditions[0].summary;
  bad.open_issues = [{ missing: 'm', owner: 'someone' }];
  bad.status = 7;
  const issues = shapeIssues(SHAPE, bad);
  assert.deepEqual(issues.map((issue) => issue.pointer).sort(), ['/expected_results/slots/0/knowledge_location', '/open_issues/0/owner', '/preconditions/0/summary', '/status']);
  const slot = issues.find((issue) => issue.pointer === '/expected_results/slots/0/knowledge_location')!;
  assert.equal(slot.found, 'got "unspecified"');
  assert.equal(slot.expected, '"has_verification_knowledge" | "recomposable_from_elsewhere" | "genuinely_missing"');
  assert.equal(issues.find((issue) => issue.pointer === '/open_issues/0/owner')!.found, 'unknown field');
  assert.equal(issues.find((issue) => issue.pointer === '/preconditions/0/summary')!.found, 'missing');
  for (const issue of issues) for (const text of [issue.found, issue.expected]) assertEnglish(text, issue.pointer);
});
