import assert from 'node:assert/strict';
import { test } from 'node:test';
import projectRecompose from '../recompose/functions/project.ts';
import { fixture } from '../testing/recompose.ts';
import { assertEnglish } from '../testing/english.ts';
import { checkRecomposition } from './recompose-check.ts';
import { reviewSubject } from './recompose-evidence.ts';
import { subject as recordSubject } from '../recompose/functions/subject.ts';
import { opened } from '../recompose/functions/text.ts';
/** Every outcome that is no pass has two readers: the statement is Chinese, for the people on the Hub, and data.english says the same to the recomposer, whose self-check runs this function too. */
const outcomes = (f: ReturnType<typeof fixture>) => {
  const out = checkRecomposition({ subject: f.subject });
  for (const row of out) if (row.verdict !== 'pass') { assert.match(row.statement, /[\u4e00-\u9fff]/); assertEnglish(row.data?.english, row.statement); }
  return out;
};
const act0 = (f: any) => f.record.test_inputs.actions[0];
const pre0 = (f: any) => f.record.preconditions[0];
const atom0 = (f: any) => f.record.traceability.source_atoms[0];
const syncReview = (f: ReturnType<typeof fixture>) => { for (const item of f.review.run.model.body.items as Array<any>) item.fields.subject = reviewSubject(f.record, item.fields.atom); };

test('the migrated synthetic complete path has exact original atoms and verified receipts', () => {
  const f = fixture();
  const out = outcomes(f);
  assert.deepEqual(out.map(o => o.verdict), ['pass'], JSON.stringify(out));
  assert.match(out[0].statement, /重组结构、原文溯源、输入动作、预期结果判断与后置条件已检查；预置条件状态与缺口是模型判断，交给脚本编写/);
  assert.doesNotMatch(out[0].statement, /四账|四本账/);
});

// The Hub counts each place that a subject names against what it reads for one hand-in, whether the check reads it or not.
test('the places in the command tree of a check are not among those that its subject names, and the check reads the tree all the same', () => {
  const f = fixture(), { catalog } = f.subject as any, named = { ...catalog, entries: catalog.entries.map((entry: any, n: number) => ({ ...entry, reference: `src:${'d'.repeat(64)}/entries/${n}` })) };
  assert.ok(named.entries.length > 0);
  const places = (value: unknown): string[] => (typeof value === 'string' ? (/^(?:src|tree|entry|rec):/.test(value) ? [value] : []) : typeof value === 'object' && value !== null ? Object.values(value).flatMap(places) : []);
  const built = recordSubject({ item: { id: 'one' }, context: { root: named.root }, catalog: named.entries, catalog_complete: true });
  assert.deepEqual(places(built), []); assert.deepEqual(opened(built.catalog), { root: named.root, entries: named.entries, complete: true });
  assert.deepEqual(outcomes({ ...f, subject: { ...f.subject, catalog: built.catalog } } as any).map((o: any) => o.verdict), ['pass']);
  const unread = recordSubject({ item: { id: 'one' }, context: { root: named.root }, catalog: [], catalog_complete: false, catalog_missing: '合成：没有读到', catalog_missing_english: 'synthetic: not read' }), told = checkRecomposition({ subject: { ...f.subject, catalog: unread.catalog } as any }).find((o: any) => o.data?.english?.includes('synthetic: not read'));
  assert.ok(told?.statement.includes('合成：没有读到'), JSON.stringify(told));
});

test('recompose projection exposes fields.title from the case intent atom when present', () => {
  const model = {
    nodes: [
      { text: 'ORBIT synthetic root', selector: 'n/0', data: { id: 'root' }, children: [1, 2] },
      { text: '合成用例意图：验证健康检查间隔', selector: 'n/0/0', data: { id: 'c1', autoid: 'orbit-case-0001' }, children: [3] },
      { text: 'widget health interval pool1 5', selector: 'n/0/1', data: { id: 'c2', autoid: 'orbit-case-0002', compile_layout: 'case_body_expectations' }, children: [5] },
      { text: 'widget health interval pool1 5', selector: 'n/0/0/0', data: { id: 's1' }, children: [4] },
      { text: 'show health 显示 pool1 的探测间隔为 5 秒', selector: 'n/0/0/0/0', data: { id: 'e1' }, children: [] },
      { text: 'show health 显示 pool1 的探测间隔为 5 秒', selector: 'n/0/1/0', data: { id: 'e2' }, children: [] },
    ],
  };
  const sha256 = 'a'.repeat(64);
  const projected = projectRecompose({ inputs: [{ slot: 'subject', parser: 'kityminder@1', model, sha256 }], parameters: { case_depths: [1] } });
  assert.equal(projected.items?.length, 2);
  const withIntent = projected.items![0].fields;
  assert.equal(withIntent.atoms.find((a: { kind: string }) => a.kind === 'intent')?.text, '合成用例意图：验证健康检查间隔');
  assert.equal(withIntent.title, '合成用例意图：验证健康检查间隔');
  assert.deepEqual(withIntent.path, [model.nodes[0].text, model.nodes[1].text]);
  const withoutIntent = projected.items![1].fields;
  assert.equal(withoutIntent.atoms.find((a: { kind: string }) => a.kind === 'intent'), undefined);
  assert.equal(withoutIntent.title, undefined);
  assert.deepEqual(withoutIntent.path, [model.nodes[0].text, model.nodes[2].text]);
  const declaration = { segment: 'area-a', identity: 'reader' };
  Object.assign(model.nodes[0].data, { execution_context: declaration });
  const inherited = projectRecompose({ inputs: [{ slot: 'subject', parser: 'kityminder@1', model, sha256 }], parameters: { case_depths: [1] } });
  assert.deepEqual(inherited.items?.map(item => item.fields.execution_context), [declaration, declaration]);
});

test('the model can cite a whole path component for an undeclared execution context, but cannot replace an author declaration', () => {
  const f = fixture();
  const quote = '合成分区 area-a，身份 role-a';
  const claim = { segment: 'area-a', identity: 'role-a', depth: 1, quote };
  Object.assign(f.subject.fields, { path: ['合成', quote, '嵌套标题'] });
  Object.assign(f.record, { execution_context: claim });
  assert.deepEqual(outcomes(f).map(o => o.verdict), ['pass']);
  for (const changed of [{ depth: 0 }, { depth: 3 }, { quote: quote + ' ' }, { segment: 'area-b' }, { identity: 'role-b' }]) {
    Object.assign(f.record, { execution_context: { ...claim, ...changed } });
    assert.ok(outcomes(f).some(o => o.code === 'recompose.quote_not_verbatim'));
  }
  Object.assign(f.record, { execution_context: claim });
  for (const execution_context of [null, { segment: 'other', identity: 'other' }]) {
    Object.assign(f.subject.fields, { execution_context });
    assert.ok(outcomes(f).some(o => o.code === 'recompose.quote_not_verbatim'));
  }
});

for (const name of ['underdetermined', 'missing-prerequisite'] as const)
  test(name + ' goes on to the writer with its reason (decision 155)', () => {
    const f = fixture(name);
    f.record.status = 'pass';
    f.record.open_issues = f.record.open_issues ?? [];
    const result = outcomes(f);
    assert.ok(!result.some(o => /^用例原句 .* 状态 /.test(o.statement)), JSON.stringify(result));
    assert.ok(f.record.preconditions.some((p: any) => p.adjudication_state !== 'settled' || p.status !== 'declared'));
  });

test('conflict between two signed sources fails completion without choosing a side', () => {
  const f = fixture('conflict');
  assert.ok(outcomes(f).some(o => o.verdict === 'fail' && o.data?.status === 'fail'));
});

test('a second copy of one action cannot stand in for another original action', () => {
  const f = fixture(), { traceability, preconditions, test_inputs } = f.record;
  const text = '限定合成区域';
  const atom = { ...f.entry.atoms[0]!, id: 'a3', text, content: text, selector: 'n/area', node_id: 'area', reference: f.subject.fields.source_ref + '/kityminder@1/n/area', end: text.length };
  f.subject.fields.atoms.push(atom);
  traceability.source_atoms.push({ id: atom.id, kind: atom.kind, text: atom.text, quote_ref: atom.reference, span: [0, atom.end] });
  traceability.coverage.author_atoms.push(atom.id);
  traceability.coverage.mapped[atom.id] = ['e1'];
  preconditions.push({ ...preconditions[0], id: 'pre-a3', atom_id: atom.id, adjudicated_by: null, source_refs: [atom.reference] });
  test_inputs.actions.unshift({ atom_id: atom.id, text: atom.text, quote_ref: atom.reference, parameter_bindings: [] });
  assert.deepEqual(outcomes(f).map(o => o.verdict), ['pass']);
  test_inputs.actions[0] = structuredClone(test_inputs.actions[1]);
  syncReview(f);
  assert.ok(outcomes(f).some(o => o.code === 'recompose.quote_not_verbatim'));
});

for (const [name, mutate, code] of [
  ['atom kind', (f: any) => { atom0(f).kind = 'intent'; syncReview(f); }, 'quote_not_verbatim'],
  ['quote', (f: any) => f.record.expected_results.statement.text = '非原文', 'quote_not_verbatim'],
  ['missing', (f: any) => { f.record.expected_results.method.kind = 'missing'; f.record.open_issues = []; }, 'missing_without_exit'],
  ['candidate', (f: any) => f.record.traceability.candidates = [{ ref: 'src:' + '0'.repeat(64), found_by: 'search', signing_authority: true }], 'candidate_signed'],
  ['prerequisite', (f: any) => { pre0(f).adjudication_state = 'conflict'; pre0(f).status = 'unmet'; pre0(f).source_refs = [atom0(f).quote_ref]; }, 'prerequisite_as_conflict'],
  ['load', (f: any) => { act0(f).adaptation.load_bearing = false; act0(f).adaptation.changes = [{ role: 'asserted_value', from_ref: atom0(f).quote_ref, to_ref: atom0(f).quote_ref }]; }, 'unmarked_load_bearing'],
  ['bed', (f: any) => act0(f).adaptation.device_index = 0, 'bound_to_bed'],
  ['rfc3849', (f: any) => act0(f).adaptation.commands = ['widget pool add 2001:db8::1'], 'bound_to_bed'],
  ['drop', (f: any) => act0(f).adaptation.commands = [], 'atom_dropped'],
] as const)
  test('dedicated refusal ' + name, () => { const f = fixture(); mutate(f); assert.ok(outcomes(f).some(o => o.code === 'recompose.' + code), JSON.stringify(outcomes(f))); });

test('a refusal tells the recomposer what is wrong with its record and which value it has there, not the rule as if the record kept it', () => {
  const quote = '合成分区 area-a，身份 role-a', shown = JSON.stringify(quote), own = { segment: 'other', identity: 'other' };
  const claiming = (change: object, more: (f: any) => void = () => undefined) => (f: any) => { f.subject.fields.path = ['合成', quote]; f.record.execution_context = { segment: 'area-a', identity: 'role-a', depth: 1, quote, ...change }; more(f); };
  const parts = (...changes: object[]) => (f: any) => { f.subject.fields.path = ['合成', quote]; f.record.execution_parts = changes.map((change) => ({ atom_id: 'a1', segment: 'area-a', identity: 'role-a', depth: 1, quote, ...change })); };
  const candidates = (...refs: string[]) => (f: any) => { Object.assign(pre0(f), { status: 'unmet', adjudication_state: 'conflict', source_refs: [], ...(refs.length ? { conflicts: refs } : {}) }); };
  const cases: Array<[string, (f: any) => void, string]> = [
    ['a quote of another level', claiming({ depth: 0 }), `execution_context: quote ${shown} is not the text of the path at depth 0, which is "合成"`],
    ['a level the path does not have', claiming({ depth: 5 }), `execution_context: quote ${shown} is not the text of the path at depth 5, and the path has the levels 0 to 1`],
    ['a segment that is not in the quote', claiming({ segment: 'area-b' }), `execution_context: segment "area-b" does not stand in quote ${shown}`],
    ['an identity that is not in the quote', claiming({ identity: 'role-b' }), `execution_context: identity "role-b" does not stand in quote ${shown}, and no other place is quoted for it`],
    ['an identity quoted from another level', claiming({ identity_depth: 0, identity_quote: quote }), `execution_context: identity_quote ${shown} is not the text of the path at identity_depth 0, which is "合成"`],
    ['a scope the author declared', claiming({}, (f) => { f.subject.fields.execution_context = own; }), `execution_context stands beside the declaration of the test case, ${JSON.stringify(own)}, and cannot replace what the author declared`],
    ['both forms of a scope', (f) => { parts({}, { segment: null })(f); claiming({})(f); }, 'execution_context and execution_parts are both given'],
    ['a part for no action', parts({}, { atom_id: 'a2' }), 'atom_id of execution_parts[1] is "a2", which is no action of this case; its actions: a1'],
    ['a part that is there twice', parts({}, {}), 'execution_parts[1] repeats the atom, the segment and the identity of an entry before it'],
    ['a part that quotes nothing of the path', parts({ quote: 'nothing' }, { segment: null }), `execution_parts[0]: quote "nothing" is not the text of the path at depth 1, which is ${shown}`],
    ['a part of a scope the author declared', (f) => { parts({}, { segment: null })(f); f.subject.fields.execution_context = own; }, 'execution_parts[0] stands beside the declaration of the test case'],
    ['an action in other words', (f) => { act0(f).text = '别的原文'; }, 'test_inputs.actions does not repeat the actions of the author one by one: the entry of a1 has another text or reference'],
    ['an action too many', (f) => { f.record.test_inputs.actions.push({ ...act0(f), atom_id: 'foreign' }); }, 'test_inputs.actions does not repeat the actions of the author one by one: the entries are for a1, foreign, and the actions are a1'],
    ['an atom without coverage', (f) => { delete f.record.traceability.coverage.mapped.a2; }, 'traceability.coverage does not account for each atom of this case once: the atoms are a1, a2; author_atoms has a1, a2, mapped a1, unmapped none'],
    ['an invented predecessor', (f) => { f.record.predecessor = 'run_invented'; }, 'predecessor is "run_invented", and this run follows no other'],
    ['a missing predecessor', (f) => { f.subject.context.predecessor = 'run_before'; }, 'predecessor is missing, and the run that this one follows is run_before'],
    ['a predecessor without this case', (f) => { f.subject.context.predecessor = f.record.predecessor = 'run_before'; }, 'the run that this one follows, run_before, has no accepted recomposition of this case'],
    ['a row for no atom', (f) => { f.record.preconditions.push({ ...pre0(f), id: 'pre-foreign', atom_id: 'foreign' }); }, 'preconditions does not have one row for each atom of this case: its rows are for a1, a2, foreign, and the atoms are a1, a2'],
    ['a conflict of two candidates', candidates('src:a', 'src:b'), 'a side of the conflict of the atom a1 is no governing source of this version: "src:a", "src:b"; a candidate makes no conflict'],
    ['a conflict without sides', candidates(), 'the conflict of the atom a1 names no source, and a conflict has two sides'],
    ['a candidate that signs', (f) => { f.record.traceability.candidates = [{ ref: 'src:x', found_by: 'search', signing_authority: true }]; }, 'signing_authority of the candidate "src:x" is true; allowed: false'],
    ['a governing source nobody declared', (f) => { f.subject.authority_run = f.subject.authority_result = undefined; f.record.traceability.governing_sources[0].ref = 'src:x'; }, 'governing_sources names "src:x", and no declaration of normative sources is bound to this run'],
    ['a method called missing', (f) => { f.record.expected_results.method.kind = 'missing'; f.record.open_issues = []; }, 'method.kind is "missing", and open_issues has no row that says what is missing'],
    ['a complete record of another status', (f) => { f.record.status = 'inconc'; }, 'status is "inconc", although coverage, sources, texts, adapted inputs, expected results and postconditions are complete'],
  ];
  for (const [name, change, english] of cases) {
    const f = fixture(); change(f);
    const told = outcomes(f).map((row) => String(row.data?.english));
    assert.ok(told.some((one) => one.startsWith(english)), `${name}: ${JSON.stringify(told, null, 1)}`);
  }
});

test('two distinct synthetic beds cannot affect bytes or conclusions', async () => {
  const f = fixture(), before = JSON.stringify(f.record), a = checkRecomposition({ subject: { ...f.subject, bed: { name: 'bed-a' } } }), b = checkRecomposition({ subject: { ...f.subject, bed: { name: 'bed-b' } } });
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(f.record), before);
});

test('a copied adjudication upload never replaces a genuine accepted Hub review', () => {
  const f = fixture();
  f.subject.review_result = { ...f.review.result, external: 'doc:doc:imitation', meta: null } as any;
  assert.ok(outcomes(f).some(o => o.verdict === 'inconc'));
});

test('missing authority and source_of_value stay inconc rather than inventing value authority', () => {
  const f = fixture();
  delete act0(f).adaptation.authority;
  delete act0(f).adaptation.source_of_value;
  assert.ok(outcomes(f).some(o => o.verdict === 'inconc' && o.missing.includes('source_of_value')));
});

test('coverage uses the source-derived atom set, not self-reported totals', () => {
  const f = fixture();
  f.record.traceability.source_atoms.pop();
  f.record.traceability.coverage.author_atoms = ['a1'];
  delete f.record.traceability.coverage.mapped.a2;
  assert.ok(outcomes(f).some(o => o.code === 'recompose.atom_dropped'));
});

test('foreign actions and precondition atoms cannot masquerade as covered authorship', () => {
  const a = fixture();
  a.record.test_inputs.actions.push({ atom_id: 'foreign', text: '其他原文', quote_ref: atom0(a).quote_ref, span: [0, 4], parameter_bindings: [] });
  assert.ok(outcomes(a).some(o => o.code === 'recompose.quote_not_verbatim'));
  const b = fixture();
  b.record.preconditions.push({ ...pre0(b), id: 'pre-foreign', atom_id: 'foreign' });
  assert.ok(outcomes(b).some(o => o.code === 'recompose.atom_dropped'));
});

test('declared native parameter changes require a parameter binding ledger and load-bearing conditions', () => {
  const f = fixture();
  act0(f).adaptation.commands = ['widget health interval pool1 6'];
  act0(f).adaptation.load_bearing = false;
  const result = outcomes(f);
  assert.ok(result.some(o => o.code === 'recompose.unmarked_load_bearing'));
  assert.ok(result.some(o => o.verdict === 'inconc' && o.missing.includes('参数绑定')));
});

test('a reference to a parsed physical inventory is a bed binding, without scanning prose labels', () => {
  const f = fixture(), ref = 'src:' + 'f'.repeat(64);
  act0(f).adaptation.source_of_value = ref;
  (f.subject as any).bed_sources = [ref];
  assert.ok(outcomes(f).some(o => o.code === 'recompose.bound_to_bed'));
});

test('a concrete value needs actual scalar evidence and the product closed set, while seat_address awaits T5 lowering', () => {
  const f = fixture(), declaration = f.authority.values[0], ref = declaration.ref + '/values/0';
  act0(f).parameter_bindings = [{ slot: declaration.slot, kind: 'catalog_value', value: 5, value_ref: ref, source_of_value: declaration.ref, source_kind: 'catalog', decided_by: 'scripted-model', authority: declaration.ref }];
  f.subject.evidence.push({ reference: ref, resolved: true, text: '5' });
  const row = outcomes(f);
  assert.ok(!row.some(o => o.missing?.includes('参数绑定')), JSON.stringify(row));

  const invalid = fixture();
  act0(invalid).parameter_bindings = [{ slot: declaration.slot, kind: 'catalog_value', value: 99, value_ref: ref, source_of_value: declaration.ref, source_kind: 'catalog', decided_by: 'scripted-model', authority: declaration.ref }];
  invalid.subject.evidence.push({ reference: ref, resolved: true, text: '99' });
  assert.ok(outcomes(invalid).some(o => o.verdict === 'inconc' && o.missing.includes('闭集')));

  const seatOnly = fixture();
  act0(seatOnly).parameter_bindings = [{ slot: 'peer_ip', kind: 'seat_address', seat: 'dut0', address_family: 'ipv6', original_literal: '目标地址' }];
  syncReview(seatOnly);
  assert.deepEqual(outcomes(seatOnly).map(o => o.verdict), ['pass'], JSON.stringify(outcomes(seatOnly)));
});

test('an accepted judgment from another root is not rebound to current conditions', () => {
  const f = fixture();
  for (const item of (f.review.run.model.body as any).items) item.fields.scope.root = '0'.repeat(64);
  assert.ok(outcomes(f).some(o => o.verdict === 'inconc' && o.missing.includes('复核')));
});

test('missing predecessor context and mismatching actual predecessor never synthesize history', () => {
  const f = fixture();
  delete (f.subject.context as any).predecessor;
  assert.ok(outcomes(f).some(o => o.verdict === 'inconc' && o.missing.includes('前驱')));
  const b = fixture();
  b.record.predecessor = 'run_invented';
  assert.ok(outcomes(b).some(o => o.code === 'recompose.atom_dropped'));
});

test('all four adjudication states, including settled continuation, require a complete named exit', () => {
  const f = fixture();
  pre0(f).exit = null;
  assert.ok(outcomes(f).some(o => o.code === 'recompose.missing_without_exit'));
});

test('decision 155: a named gap stays in the record for the writer and does not hold the case back', () => {
  const f = fixture();
  f.record.open_issues = [{ missing: '尚未给出前置事实', next_action: '补前置后重交', audience: '编写模型', due: '提交之前' }];
  assert.ok(outcomes(f).every(o => o.verdict === 'pass'));
  f.record.open_issues = [{ missing: '只写了缺什么' }] as any;
  assert.ok(outcomes(f).some(o => o.code === 'recompose.missing_without_exit'));
});

test('unlisted method sources and missing actual declaration fragments cannot acquire authority', () => {
  const a = fixture(), ref = 'src:' + 'f'.repeat(64);
  a.record.expected_results.method.sources = [ref];
  a.subject.evidence.push({ reference: ref, resolved: true, text: '存在但未声明' });
  assert.ok(outcomes(a).some(o => o.code === 'recompose.candidate_signed'));
  const b = fixture();
  b.subject.evidence = [];
  assert.ok(outcomes(b).some(o => o.verdict === 'inconc' && o.missing.includes('可读')));
});

test('a reference the record cannot be read by names its place, its value, what may stand there and who changes it', () => {
  const f = fixture();
  const [first] = f.record.traceability.source_atoms;
  f.record.expected_results.method.sources = ['客户端查询', first.quote_ref, 'src:' + 'f'.repeat(64) + '/json@1/p/none'];
  f.record.expected_results.slots[0].evidence_refs = ['客户端查询'];
  f.subject.evidence = f.subject.evidence.filter((e: any) => e.reference !== 'src:' + 'f'.repeat(64) + '/json@1/p/none');
  const rows = outcomes(f).filter(o => o.verdict === 'inconc');
  assert.equal(rows.length, 2, JSON.stringify(rows));
  const [words, outside] = rows;
  for (const row of rows) {
    assert.equal(row.reason, 'missing_input');
    assert.equal(row.data.owner, '重组模型');
    assert.ok(row.missing.includes('fields.atoms[].reference'), row.missing);
    assert.ok(row.missing.includes('tree:' + f.context.root + '/'), row.missing);
    assert.ok(row.missing.includes('重新提交'), row.missing);
    assert.doesNotMatch(row.missing, /来源维护者/);
    assert.equal(row.statement, row.missing);
  }
  assert.ok(words.missing.includes('method.sources 第 1 项、slots（atom=a2）的 evidence_refs 第 1 项 的值“客户端查询”'), words.missing);
  assert.equal(words.pointer, '/record/expected_results/method/sources/0');
  assert.deepEqual(words.data.places, ['/record/expected_results/method/sources/0', '/record/expected_results/slots/0/evidence_refs/0']);
  assert.ok(outside.missing.includes('method.sources 第 3 项 的值“src:' + 'f'.repeat(64) + '/json@1/p/none”'), outside.missing);
});

test('a record that cites its own sentences and the locked tree by reference draws no unreadable-reference refusal', () => {
  const f = fixture();
  (f.subject as any).authority_run = undefined;
  (f.subject as any).authority_result = undefined;
  f.record.traceability.governing_sources = [];
  for (const pre of f.record.preconditions) pre.adjudicated_by = null;
  const atoms = f.record.traceability.source_atoms;
  f.record.expected_results.method.sources = [atoms[0].quote_ref, atoms[1].quote_ref, 'tree:' + f.context.root + '/commands/widget@' + '1'.repeat(64)];
  assert.deepEqual(outcomes(f).map(o => o.verdict), ['pass'], JSON.stringify(outcomes(f)));
});

test('conflict requires two genuinely different closed declarations and current independent scope', () => {
  const a = fixture('conflict');
  a.authority.governing[1].constraints = structuredClone(a.authority.governing[0].constraints);
  assert.ok(outcomes(a).some(o => o.verdict === 'fail' && o.statement.includes('完全相等')));
  const b = fixture('conflict');
  b.subject.review_run = { ...b.review.run, meta: null } as any;
  assert.ok(outcomes(b).some(o => o.verdict === 'inconc' && o.missing.includes('独立复核')));
});

test("a user's ruling on an author step against the manual is carried by the fields a record already has, and waiting for one is an underdetermined atom", () => {
  const ruled = fixture();
  for (const pre of ruled.record.preconditions) pre.adjudicated_by = null;
  ruled.record.preconditions[0].summary = '用户裁定：以手册为准，改成手册允许的写法';
  act0(ruled).adaptation.equivalence_reason = '用户裁定：以手册为准，改成手册允许的写法';
  const declaration = ruled.authority.values[0], ref = declaration.ref + '/values/0';
  act0(ruled).parameter_bindings = [{ slot: declaration.slot, kind: 'catalog_value', value: 5, value_ref: ref, source_of_value: declaration.ref, source_kind: 'catalog', decided_by: '用户', authority: declaration.ref }];
  ruled.subject.evidence.push({ reference: ref, resolved: true, text: '5' }, { reference: declaration.ref, resolved: true, text: '合成声明' });
  assert.deepEqual(outcomes(ruled).map(o => o.verdict), ['pass'], JSON.stringify(outcomes(ruled)));

  const waiting = fixture();
  for (const pre of waiting.record.preconditions) pre.adjudicated_by = null;
  Object.assign(waiting.record.preconditions[0], { status: 'missing', adjudication_state: 'underdetermined', summary: '用户裁定：保留作者原样，这条先不编，待作者裁定' });
  waiting.record.open_issues = [{ missing: '作者步骤与手册冲突：合成', next_action: '作者或用户裁定', audience: '作者或用户', due: '交付之前' }];
  assert.deepEqual(outcomes(waiting).map(o => o.verdict), ['pass'], JSON.stringify(outcomes(waiting)));

  const conflict = fixture();
  for (const pre of conflict.record.preconditions) pre.adjudicated_by = null;
  conflict.record.preconditions[0].status = 'unmet';
  conflict.record.preconditions[0].adjudication_state = 'conflict';
  assert.ok(outcomes(conflict).some(o => o.verdict === 'fail' && o.code === 'recompose.candidate_signed'), JSON.stringify(outcomes(conflict)));
});

test('adapted catalog and syntax errors emit repairable recompose.command_syntax while unchecked or absent catalog stays inconc', () => {
  for (const [label, line, expectedKind, expectedPiece] of [
    ['typed placeholder in string slot', 'widget health interval <arg1:string> 5', 'template_placeholder', '<arg1:string>'],
    ['quoted Chinese placeholder', 'widget pool add "<域名>"', 'template_placeholder', '"<域名>"'],
    ['unreplaced multi-placeholder', 'widget pool add <arg1:string> [extra]', 'template_placeholder', '<arg1:string>'],
    ['invalid argument for matched command', 'widget health interval pool1 not-an-int', 'signature_mismatch', 'not-an-int'],
    ['missing trailing required argument', 'widget health interval pool1', 'signature_mismatch', 'int'],
    ['excess argument after complete signature', 'widget health interval pool1 5 extra', 'signature_mismatch', 'extra'],
    ['unknown command head in complete catalog', 'nonexistent subcmd 1', 'unknown_command_head', 'nonexistent'],
  ] as const) {
    const f = fixture();
    (f.subject as any).catalog = { ...f.subject.catalog, complete: true };
    act0(f).adaptation.commands = [line];
    const out = outcomes(f);
    const hit = out.find(o => o.code === 'recompose.command_syntax');
    assert.ok(hit, `${label}: expected recompose.command_syntax, got ${JSON.stringify(out)}`);
    assert.equal(hit.verdict, 'fail');
    assert.equal(hit.pointer, '/record/test_inputs/actions/0/adaptation/commands/0');
    assert.equal(hit.data?.owner, '重组模型');
    assert.equal(hit.data?.determination, 'error');
    assert.equal(hit.data?.reason_kind, expectedKind);
    assert.ok(hit.statement.includes(line) && hit.statement.includes(act0(f).atom_id) && hit.statement.includes(expectedPiece), hit.statement);
    assert.ok(hit.statement.includes('第 1 条命令'), hit.statement);
    if (expectedKind === 'signature_mismatch') {
      if (expectedPiece === 'extra') {
        assert.ok(hit.statement.includes('不接受多余参数') && hit.data?.english.includes('nothing more is taken there'), JSON.stringify(hit));
      } else {
        assert.ok(hit.statement.includes('要求 int') && /takes int\b/.test(hit.data?.english) && Array.isArray(hit.data?.expected_types) && hit.data.expected_types.some((t: string) => t.startsWith('int')), JSON.stringify(hit));
      }
    }
    if (expectedKind === 'template_placeholder') {
      assert.ok(!hit.statement.includes('；请改写为'), hit.statement);
    }
  }

  const unchecked = fixture();
  unchecked.subject.catalog.entries[2].signatures[0].params = [{
    name: 'pool',
    type: undefined as any,
    native_type: { name: 'synthetic-raw', declaration: 'src:' + 'b'.repeat(64) + '/xml@1/x/arg', grammar: 'synthetic-tree@1' },
  }];
  act0(unchecked).adaptation.commands = ['widget pool add pool1'];
  const uncheckedOut = outcomes(unchecked);
  assert.ok(!uncheckedOut.some(o => o.code === 'recompose.command_syntax'), JSON.stringify(uncheckedOut));
  assert.ok(uncheckedOut.some(o => o.verdict === 'inconc' && o.data?.owner === '产品包作者'), JSON.stringify(uncheckedOut));
  const commandGap = uncheckedOut.find(o => o.verdict === 'inconc' && o.pointer === '/record/test_inputs/actions/0/adaptation/commands/0');
  assert.ok(commandGap, JSON.stringify(uncheckedOut));
  assert.match(commandGap.statement, /。下一步由模型改正重组记录后重新提交$/, 'the pack names who acts next, so the reader is not sent to the user');
  assert.equal(commandGap.data?.next_action, '由模型改正重组记录后重新提交');

  const emptyCatalog = fixture();
  emptyCatalog.subject.catalog = { root: 'b'.repeat(64), entries: [] };
  const emptyOut = outcomes(emptyCatalog);
  assert.ok(!emptyOut.some(o => o.code === 'recompose.command_syntax'), JSON.stringify(emptyOut));
  assert.ok(emptyOut.some(o => o.verdict === 'inconc' && o.data?.owner === '产品包作者'), JSON.stringify(emptyOut));

  const valid = fixture();
  const baseDecl = (valid.auth.run.model.body as any).groups[0].authority.values[0];
  const poolRef = baseDecl.ref + '/pool';
  (valid.auth.run.model.body as any).groups[0].authority.values.push({
    ...baseDecl,
    ref: poolRef,
    slot: 'pool',
    values: ['192.0.2.10', '{{name:16}}'],
  });
  act0(valid).adaptation.commands = ['widget health interval pool1 5', 'widget pool add "192.0.2.10"', 'widget pool add {{name:16}}'];
  act0(valid).parameter_bindings.push(
    { slot: 'pool', kind: 'catalog_value', value: '192.0.2.10', value_ref: poolRef + '/0', source_of_value: poolRef, source_kind: 'catalog', decided_by: 'scripted-model', authority: poolRef },
    { slot: 'pool', kind: 'catalog_value', value: '{{name:16}}', value_ref: poolRef + '/1', source_of_value: poolRef, source_kind: 'catalog', decided_by: 'scripted-model', authority: poolRef },
  );
  valid.subject.evidence.push(
    { reference: poolRef, resolved: true, text: '192.0.2.10, {{name:16}}' },
    { reference: poolRef + '/0', resolved: true, text: '192.0.2.10' },
    { reference: poolRef + '/1', resolved: true, text: '{{name:16}}' },
  );
  syncReview(valid);
  assert.deepEqual(outcomes(valid).map(o => o.verdict), ['pass'], JSON.stringify(outcomes(valid)));
});

test('an identity may be cited separately from its scope, and an absent identity stays unresolved', () => {
  const f = fixture(), path = ['root', 'unit', 'reader'];
  Object.assign(f.subject.fields, { path });
  const claim = { segment: 'unit', depth: 1, quote: 'unit' };
  Object.assign(f.record, { execution_context: claim });
  assert.ok(outcomes(f).some(x => x.verdict === 'inconc'));
  Object.assign(claim, { identity: 'reader', identity_depth: 2, identity_quote: 'reader' });
  assert.deepEqual(outcomes(f).map(x => x.verdict), ['pass']);
  Object.assign(claim, { identity_depth: 1 });
  assert.ok(outcomes(f).some(x => x.code === 'recompose.quote_not_verbatim'));
});

test('an unnamed segment and a script-selected actor keep a verbatim scope without inventing an actor quote', () => {
  const f = fixture(), path = ['product-title', 'run inside a partition', 'read state'];
  Object.assign(f.subject.fields, { path });
  const claim = { segment: { named: false }, depth: 1, quote: path[1], identity: { from_plan: true } };
  Object.assign(f.record, { execution_context: claim });
  assert.deepEqual(outcomes(f).map(x => x.verdict), ['pass']);
  Object.assign(claim, { depth: 2 });
  assert.ok(outcomes(f).some(x => x.code === 'recompose.quote_not_verbatim'));
  Object.assign(claim, { depth: 1, identity_quote: path[0], identity_depth: 0 });
  assert.ok(outcomes(f).some(x => x.code === 'recompose.quote_not_verbatim'));
  Object.assign(f.record, { execution_context: { segment:null, depth:1, quote:path[1], identity:{from_plan:true} } });
  Object.assign(f.subject.fields, { execution_context: {segment:'unit',identity:'reader'} });
  assert.ok(outcomes(f).some(x => x.code === 'recompose.quote_not_verbatim'));
});

test('a second execution part must cite its own original action and path', () => {
  const f = fixture(), path = ['root', 'area-a reader', 'area-b operator'];
  const atom_id = f.subject.fields.atoms.find(a => a.kind === 'action')!.id;
  Object.assign(f.subject.fields, { path });
  const parts = [{ atom_id, segment: 'area-a', identity: 'reader', depth: 1, quote: path[1] },
    { atom_id, segment: 'area-b', identity: 'operator', depth: 2, quote: path[2] }];
  Object.assign(f.record, { execution_parts: parts });
  assert.deepEqual(outcomes(f).map(x => x.verdict), ['pass']);
  parts[1].atom_id = 'another-action';
  assert.ok(outcomes(f).some(x => x.code === 'recompose.quote_not_verbatim'));
});

test('execution_parts accepts segment: null combined with unnamed segment on the same atom_id', () => {
  const f = fixture(), path = ['root', '全局 admin 准备阶段', '分区内操作阶段'];
  const atom_id = f.subject.fields.atoms.find(a => a.kind === 'action')!.id;
  Object.assign(f.subject.fields, { path });
  const parts = [
    { atom_id, segment: null, identity: 'admin', depth: 1, quote: path[1] },
    { atom_id, segment: { named: false }, identity: { from_plan: true }, depth: 2, quote: path[2] },
  ];
  Object.assign(f.record, { execution_parts: parts });
  assert.deepEqual(outcomes(f).map(o => o.verdict), ['pass'], JSON.stringify(outcomes(f)));

  // Also works when global part uses identity: { from_plan: true } without citing an actor name in path[1].
  Object.assign(f.record, {
    execution_parts: [
      { atom_id, segment: null, identity: { from_plan: true }, depth: 1, quote: path[1] },
      { atom_id, segment: { named: false }, identity: { from_plan: true }, depth: 2, quote: path[2] },
    ],
  });
  assert.deepEqual(outcomes(f).map(o => o.verdict), ['pass'], JSON.stringify(outcomes(f)));
});

test('all prerequisites for one atom survive and a settled sibling cannot cover an outstanding one', () => {
  const f=fixture();
  const ready=pre0(f);
  const missing={ ...ready,id:'other',summary:'test fixture is still needed',status:'missing',adjudication_state:'missing_prerequisite',adjudicated_by:null };
  const parts=[missing,ready];
  f.record.preconditions[0]={...missing,parts};
  syncReview(f);
  assert.deepEqual(outcomes(f).map(o=>o.verdict),['pass']);
  ready.summary+=' changed';
  assert.ok(outcomes(f).some(o=>o.verdict==='inconc'));
  syncReview(f);
  f.record.preconditions[0]={...ready,parts};
  assert.ok(outcomes(f).some(o=>o.code==='recompose.atom_dropped'));
  f.record.preconditions[0]={...missing,parts:[missing,{...ready,exit:null}]};
  assert.ok(outcomes(f).some(o=>o.code==='recompose.missing_without_exit'));
  f.record.preconditions[0]={...missing,parts:[missing,{...ready,atom_id:'other'}]};
  assert.ok(outcomes(f).some(o=>o.code==='recompose.atom_dropped'));
  f.record.preconditions[0]={...missing,parts:[missing,{...ready,adjudicated_by:'rec:'+'f'.repeat(64)}]};
  assert.ok(outcomes(f).some(o=>o.verdict==='inconc'));
});

test('separate adaptations of one atom retain commands in order and cannot borrow evidence or conditions', () => {
  const f=fixture();
  const a=act0(f),first=structuredClone(a.adaptation);
  const second={...structuredClone(first),equivalence_reason:'additional synthetic observation'};
  const parts=[first,second];
  const merged={...first,parts};
  for (const key of ['commands','command_refs','equivalence_refs','changes','conditions']) {
    if (key in first) merged[key]=parts.flatMap(p=>p[key]);
  }
  for(const key of ['adapted_text','equivalence_reason']) merged[key]=parts.map(p=>p[key]).join('\n');
  a.adaptation=merged;
  syncReview(f);
  assert.deepEqual(outcomes(f).map(o=>o.verdict),['pass']);
  a.adaptation={...merged,commands:first.commands};
  assert.ok(outcomes(f).some(o=>o.code==='recompose.atom_dropped'));
  a.adaptation={...merged,parts:[first,{...second,authority:'unrelated'}]};
  assert.ok(outcomes(f).some(o=>o.code==='recompose.atom_dropped'));
  a.adaptation={...merged,conditions:first.conditions,parts:[first,{...second,conditions:[]}]};
  syncReview(f);
  assert.ok(outcomes(f).some(o=>o.code==='recompose.unmarked_load_bearing'));
});

test('a reference from a different case does not become an author sentence through grounds', () => {
  const f=fixture();
  const other=f.subject.fields.source_ref+'/kityminder@1/n/unrelated';
  f.record.expected_results.method.sources.push(other);
  f.subject.evidence.push({reference:other,resolved:true,text:'another case'} as any);
  assert.ok(outcomes(f).some(o=>o.reason==='missing_input'&&o.data?.value===other));
});
test('the part that changes a critical parameter must carry its own conditions', () => {
  const f=fixture(), a=act0(f);
  const first=structuredClone(a.adaptation);
  const second={...structuredClone(first),commands:['widget health interval pool1 6'],conditions:[],load_bearing:false,changes:[]};
  const parts=[first,second], merged={...first,parts};
  for(const k of ['commands','command_refs','equivalence_refs','changes','conditions']) merged[k]=parts.flatMap(p=>p[k]??[]);
  for(const k of ['adapted_text','equivalence_reason']) merged[k]=parts.map(p=>p[k]).join('\n');
  a.adaptation=merged;
  syncReview(f);
  assert.ok(outcomes(f).some(o=>o.code==='recompose.unmarked_load_bearing'&&o.pointer?.endsWith('/commands/1')));
});


const frozenLexerPolicy = {
  schema: 'command-policy@1',
  read_only: ['/commands/show'],
  inverse_rules: [],
  lexer: {
    quote_chars: ['"'],
    backslash_escape: false,
    quoted_native_types: ['synthetic-string'],
    untracked_unquoted_forbid_patterns: { 'synthetic-string': ['^[0-9]+$'] },
  },
};

function overloadedInterval() {
  const f = fixture();
  const entry = f.subject.catalog.entries.find(row => row.words.join(' ') === 'widget health interval')!;
  const original = entry.signatures[0];
  // As with the recorded overload, the literal number matches a typed integer
  // and an unrestricted string under legacy parsing. The frozen lexer prohibits
  // the untracked numeric string while keeping the integer interpretation.
  entry.signatures.push({
    ...structuredClone(original),
    id: 'untracked-string',
    reference: 'src:' + f.context.root + '/xml@1/x/untracked-string/arguments',
    params: [structuredClone(original.params[0]), {
      ...structuredClone(original.params[0]), name: 'label',
    }],
  });
  return { f, entry, original };
}

test('frozen lexer establishes a unique full command identity for both the author and adaptation', () => {
  const { f } = overloadedInterval();
  const pointer = '/record/test_inputs/actions/0/adaptation/commands/0';
  assert.ok(outcomes(f).some(row => row.verdict === 'inconc' && row.pointer === pointer));
  Object.assign(f.subject.context, { command_policy: frozenLexerPolicy });
  assert.deepEqual(outcomes(f).map(row => row.verdict), ['pass']);

  // Explicitly declaring a policy without a lexer retains the legacy rule.
  Object.assign(f.subject.context, { command_policy: {
    schema: 'command-policy@1', read_only: [], inverse_rules: [],
  } });
  assert.ok(outcomes(f).some(row => row.verdict === 'inconc' && row.pointer === pointer));
});

test('frozen lexer takes remaining complete signatures that read the command alike for one, and does not choose between others', () => {
  const { f, entry, original } = overloadedInterval();
  for (let i = 1; i < 6; i++) entry.signatures.push({
    ...structuredClone(original),
    id: 'integer-' + i,
    reference: 'src:' + f.context.root + '/xml@1/x/integer-' + i + '/arguments',
  });
  Object.assign(f.subject.context, { command_policy: frozenLexerPolicy });
  assert.deepEqual(outcomes(f).map(row => row.verdict), ['pass']);
  const [name, seconds] = original.params;
  entry.signatures.push({ ...structuredClone(original), id: 'later', reference: 'src:' + f.context.root + '/xml@1/x/later/arguments', params: [structuredClone(name), Object.assign(structuredClone(seconds), { name: 'retries', optional: true, default: '1' }), structuredClone(seconds)] });
  const result = outcomes(f);
  assert.ok(result.some(row => row.verdict === 'inconc' &&
    row.pointer === '/record/test_inputs/actions/0/adaptation/commands/0'));
  assert.ok(!result.some(row => row.verdict === 'pass'));
});

test('a remark of the author behind a command stops only a step that is not adapted, and what an adaptation sends is checked as before', () => {
  const remarked = (command?: string) => {
    const f = fixture(), { traceability, preconditions, test_inputs } = f.record, text = 'widget pool add Remark!';
    const atom = { ...f.entry.atoms[0]!, id: 'a3', text, content: text, selector: 'n/remarked', node_id: 'remarked', reference: f.subject.fields.source_ref + '/kityminder@1/n/remarked', end: text.length };
    f.subject.fields.atoms.push(atom);
    traceability.source_atoms.push({ id: atom.id, kind: atom.kind, text, quote_ref: atom.reference, span: [0, atom.end] });
    traceability.coverage.author_atoms.push(atom.id);
    traceability.coverage.mapped[atom.id] = ['e1'];
    preconditions.push({ ...preconditions[0], id: 'pre-a3', atom_id: atom.id, adjudicated_by: null, source_refs: [atom.reference] });
    test_inputs.actions.push({ atom_id: atom.id, text, quote_ref: atom.reference, parameter_bindings: [], ...(command === undefined ? {} : { adaptation: { ...structuredClone(act0(f).adaptation), commands: [command], adapted_text: command, source_of_value: atom.reference } }) });
    Object.assign(f.subject.context, { command_policy: { ...frozenLexerPolicy, lexer: { ...frozenLexerPolicy.lexer, unquoted_native_patterns: { 'synthetic-string': { global: '^[a-z0-9]+$', segment: '^[a-z0-9]+$' } } } } });
    return outcomes(f);
  };
  assert.deepEqual(remarked('widget pool add pool1').map((row) => row.verdict), ['pass'], JSON.stringify(remarked('widget pool add pool1')));
  const verbatim = remarked();
  assert.ok(verbatim.some((row) => row.verdict === 'inconc' && String(row.data?.english).includes('Remark!')), JSON.stringify(verbatim));
  const kept = remarked('widget pool add Remark!');
  assert.ok(kept.some((row) => row.verdict !== 'pass' && row.pointer === '/record/test_inputs/actions/1/adaptation/commands/0'), JSON.stringify(kept));
});

test('the actual lexer refuses a disallowed argument quote and cannot silently fall back on a malformed frozen policy', () => {
  const f = fixture();
  Object.assign(f.subject.context, { command_policy: frozenLexerPolicy });
  act0(f).adaptation.commands = ["widget health interval 'pool1' 5"];
  const refusal = outcomes(f).find(row => row.code === 'recompose.command_syntax');
  assert.ok(refusal);
  assert.equal(refusal.pointer, '/record/test_inputs/actions/0/adaptation/commands/0');
  assert.equal(refusal.data.reason_kind, 'lexical_error');
  assert.ok(refusal.statement.includes(act0(f).adaptation.commands[0]));

  for (const malformed of [null, false, { ...frozenLexerPolicy, lexer: { quote_chars: [], backslash_escape: false } }]) {
    const invalid = fixture();
    Object.assign(invalid.subject.context, { command_policy: malformed });
    assert.ok(outcomes(invalid).some(row => row.verdict === 'inconc' && row.missing.includes('command_policy')));
    assert.ok(!outcomes(invalid).some(row => row.verdict === 'pass'));
  }
});

test('scope-sensitive lexer requires the author or verbatim action scope when it changes a command conclusion', () => {
  const policy = { ...frozenLexerPolicy, lexer: {
    ...frozenLexerPolicy.lexer,
    unquoted_native_patterns: { 'synthetic-string': { global: '^[a-z0-9]+$', segment: '^[a-z]+$' } },
  } };
  const f = fixture();
  Object.assign(f.subject.context, { command_policy: policy });
  const unknown = outcomes(f);
  assert.ok(unknown.some(row => row.verdict === 'inconc' &&
    row.pointer === '/record/test_inputs/actions/0/adaptation/commands/0'));
  const quote = '合成全局身份 reader';
  Object.assign(f.subject.fields, { path: [quote] });
  Object.assign(f.record, { execution_context: { segment: null, identity: 'reader', depth: 0, quote } });
  assert.deepEqual(outcomes(f).map(row => row.verdict), ['pass']);

  delete (f.record as any).execution_context;
  Object.assign(f.subject.fields, { execution_context: { segment: 'area-a', identity: 'reader' } });
  assert.ok(outcomes(f).some(row => row.code === 'recompose.command_syntax' &&
    row.pointer === '/record/test_inputs/actions/0/adaptation/commands/0'));

  const atom_id = act0(f).atom_id;
  const first = { atom_id, segment: null, identity: 'reader' };
  Object.assign(f.subject.fields, { execution_context: [first, { ...first, identity: 'observer' }] });
  assert.deepEqual(outcomes(f).map(row => row.verdict), ['pass']);
  Object.assign(f.subject.fields, { execution_context: [first, { ...first, segment: 'area-a' }] });
  assert.ok(outcomes(f).some(row => row.verdict === 'inconc' &&
    row.pointer === '/record/test_inputs/actions/0/adaptation/commands/0'));
});
