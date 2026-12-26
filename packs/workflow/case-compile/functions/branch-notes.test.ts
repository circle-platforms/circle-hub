import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { kityminderParser } from '../../../skill/mindmap-format/api.ts';
import projectRecompose from '../recompose/functions/project.ts';
import { fixture } from '../testing/recompose.ts';
import { buildTaskBrief } from '../tools/task-brief.ts';
import { branchLinesOf, branchNotesOf, saidOfLines } from './branch-notes.ts';
import { shortReference } from './plan-defaults.ts';
import { collectKnowledgeTexts } from './plan-ir.ts';
import { projectItems } from './project.ts';
import { frozenQuoteView, quoteVerdicts } from './quote-sources.ts';
import { checkRecomposition } from './recompose-check.ts';
import { AUTOID, CONTRACT_DOC, MANIFEST_DOC, PROFILE_DOC } from './test-support.ts';

const SHA = 'a'.repeat(64), SECOND = '990000000000000032', WORDS = '新建两侧协议相同的服务\n再新建一个加密的服务';
const node = (id: string, text: string, children: unknown[] = [], data: object = {}) => ({ data: { id, text, ...data }, children });
const numbered = (id: string, autoid: string) => node(id, `合成用例 ${id}`, [node(`${id}-s`, 'widget health interval 60', [node(`${id}-e`, '间隔为 60')])], { autoid, auto: 'YES', priority: 2 });
/** One case in a branch with what is written beside it, one outside. */
const map = (...beside: unknown[]) => ({ slot: 'subject', sha256: SHA, parser: 'kityminder@1', model: kityminderParser.parse(Buffer.from(JSON.stringify({ root: node('root', '合成文档', [node('m', '模块', [...beside, numbered('one', AUTOID)], { priority: 1 }), numbered('two', SECOND)]) })), {}).model });
const NOTE = { text: WORDS, reference: `src:${SHA}/kityminder@1/n/p`, node_id: 'p', depth: 1 }, noted = map(node('p', WORDS, [], { priority: 3, resource: ['1_2_3'] })), plain = map();
type Item = { fields: Record<string, any> };
const recomposed = (subject: unknown) => projectRecompose({ inputs: [subject], context: { run: 'run_synthetic' } }) as unknown as { items: Item[]; groups: Array<Record<string, any>>; warnings: unknown[] };
const planned = (subject: unknown, autoid: string) => (projectItems({ inputs: [subject, { slot: 'contract', model: CONTRACT_DOC }, { slot: 'profile', model: PROFILE_DOC }, { slot: 'inventory', model: MANIFEST_DOC }], parameters: { autoid }, context: { leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } } }) as { items: Item[] }).items[0]!;

test('the items of both runs carry what is written for the branch of a case, and an item without any has no field for it', () => {
  const [one, two] = recomposed(noted).items, [bare] = recomposed(plain).items;
  assert.deepEqual(one!.fields.branch_notes, [NOTE]);
  assert.deepEqual(planned(noted, AUTOID).fields.branch_notes, [NOTE]);
  assert.equal(one!.fields.path[NOTE.depth], '模块');
  for (const item of [two!, bare!, planned(noted, SECOND), planned(plain, AUTOID)]) assert.ok(!Object.hasOwn(item.fields, 'branch_notes'));
  const { branch_notes, ...rest } = one!.fields;
  assert.deepEqual(rest, bare!.fields, 'nothing else of the item changes');
});

test('a marked leaf is no node the author has still to explain, and with a tag no case without a number', () => {
  const { groups, warnings } = recomposed(noted);
  assert.deepEqual([groups[0]!.unclassified, warnings], [[], []]);
  assert.deepEqual(recomposed(map(node('q', '一句话'))).groups[0]!.unclassified.map((row: { selector: string }) => row.selector), ['n/q']);
});

test('a record can rest on what is written for the branch of its case, and not on that of another branch', () => {
  const judged = (reference: string, notes?: unknown[]) => {
    const f = fixture();
    if (notes) (f.subject.fields as Record<string, unknown>).branch_notes = notes;
    f.record.expected_results.method.sources = [f.record.traceability.source_atoms[0].quote_ref, reference];
    Object.assign(f.subject, { authority_run: undefined, authority_result: undefined });
    f.record.traceability.governing_sources = [];
    for (const row of f.record.preconditions) row.adjudicated_by = null;
    return checkRecomposition({ subject: f.subject });
  };
  const own = `${fixture().subject.fields.source_ref}/kityminder@1/n/p`, other = `${fixture().subject.fields.source_ref}/kityminder@1/n/q`, notes = [{ ...NOTE, reference: own }];
  assert.deepEqual(judged(own, notes).map((row) => row.verdict), ['pass']);
  const refused = judged(other, notes);
  assert.deepEqual(refused.map((row) => [row.verdict, row.data.value]), [['inconc', other]]);
  for (const words of [refused[0].missing, refused[0].data.english]) assert.ok(words.includes('fields.branch_notes[].reference'), words);
  const without = judged(own);
  assert.deepEqual(without.map((row) => row.verdict), ['inconc']);
  for (const words of [without[0].missing, without[0].data.english]) assert.ok(!words.includes('branch_notes'), words);
});

test('a step of a plan can quote what is written for the branch as its ground, word for word', () => {
  const run = { run: 'run_synthetic', items: [{ id: 'doc:one', fields: { branch_notes: [NOTE] } }] };
  assert.equal(collectKnowledgeTexts(run).get(NOTE.reference), WORDS);
  const verdictOf = (text: string) => quoteVerdicts('doc:one', [{ quote: { reference: NOTE.reference, text }, place: '/steps/0/precondition_source' }], frozenQuoteView(run)).outcomes.map((row) => row.verdict);
  assert.deepEqual([verdictOf('再新建一个加密的服务'), verdictOf('再新建一个服务')], [['pass'], ['fail']]);
});

test('the tasks of a writer and an analyst give it below the path of the case, each note once, and a writer the reference as a locator may cite it', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'cc-branch-notes-'));
  try {
    for (const dir of ['run/items', 'run/briefs', 'returns']) await mkdir(join(cwd, dir), { recursive: true });
    await writeFile(join(cwd, 'scope.md'), '编译这一条用例。\n');
    await writeFile(join(cwd, 'run/briefs/0.md'), '# 合成简报\n');
    const task = async (role: string, fields: object) => {
      await writeFile(join(cwd, 'run/items/0.json'), JSON.stringify({ id: 'doc:one', fields: { autoid: AUTOID, case_id: AUTOID, path: ['合成文档', '模块', '合成用例 one'], ...fields } }));
      return buildTaskBrief({ role, caseRef: AUTOID, briefPath: role === 'attribution' ? 'returns' : role === 'write' ? 'run/briefs/0.md' : 'run/items/0.json', itemPath: 'run/items/0.json', outPath: 'out/0.json', cwd });
    };
    for (const [role, path, reference] of [['write', 'Path: ', shortReference(NOTE.reference)], ['attribution', 'Path in the mind map of the author, its title first: ', shortReference(NOTE.reference)]] as const) {
      const text = await task(role, { branch_notes: [NOTE] }), lines = text.split('\n'), at = lines.findIndex((one) => one.startsWith(path));
      assert.equal(lines[at + 1], `- Written by the author for every case below "模块": ${JSON.stringify(WORDS)} (${reference})`, role);
      assert.equal(text.split(JSON.stringify(WORDS)).length, 2, role);
      assert.ok(!(await task(role, {})).includes('Written by the author'), role);
    }
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('a task tool hands what the record of a case says of these lines to its writer and to an analyst of its run', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'cc-branch-rows-')), [line] = WORDS.split('\n');
  try {
    for (const dir of ['run/items', 'run/briefs', 'run/knowledge', 'returns']) await mkdir(join(cwd, dir), { recursive: true });
    await writeFile(join(cwd, 'scope.md'), '编译这一条用例。\n');
    await writeFile(join(cwd, 'run/run.json'), JSON.stringify({ run: 'run_synthetic', product: 'synthetic', version: '1', build: 'synthetic', groups: [] }));
    await writeFile(join(cwd, 'run/briefs/00.md'), '# 合成简报\n');
    await writeFile(join(cwd, 'run/knowledge/nodes.jsonl'), `${JSON.stringify({ schema: 'run-knowledge@1', root: SHA, composition: null, nodes: 0, entries: 0 })}\n`);
    for (const file of ['commands.txt', 'manual.txt']) await writeFile(join(cwd, 'run/knowledge', file), '');
    const task = async (role: string, more: object) => {
      const record = { schema: 'recompose-record@2', test_case_identifier: { id: AUTOID }, traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: 'widget health interval 60' }] }, preconditions: [], expected_results: { slots: [] }, open_issues: [], ...more };
      await writeFile(join(cwd, 'run/items/00.json'), JSON.stringify({ id: 'doc:one', fields: { autoid: AUTOID, path: ['合成文档', '模块', '合成用例 one'], branch_notes: [NOTE], recomposition: { receipt: `rec:${SHA}`, record } } }));
      return buildTaskBrief({ role, caseRef: AUTOID, briefPath: role === 'write' ? 'run/briefs/00.md' : 'returns', itemPath: 'run/items/00.json', outPath: 'out/00.json', runDir: 'run', cwd });
    };
    for (const role of ['write', 'attribution']) {
      const text = await task(role, { branch_conditions: [{ line, summary: '合成读法', replaced_by: 'a1' }] });
      assert.ok(text.includes(`What the author wrote once for every case of the branch, line by line:\n- “${line}”\n  Its reading: 合成读法\n  It judges that a1 says otherwise\n`), `${role} ${text}`);
      assert.ok(!(await task(role, {})).includes('line by line'), role);
    }
  } finally { await rm(cwd, { recursive: true, force: true }); }
});

test('the lines of all notes are given in the order of the author with the level and the reference of each, an empty line is none, and what a record says of a line is found by its words', () => {
  const fields = { path: ['文档', '模块', '用例'], branch_notes: [{ text: '\n新建两侧协议相同的服务\r\n\n  再新建一个加密的服务 \n', reference: 'src:a', depth: 0 }, { text: '再新建一个加密的服务', reference: 'src:b', depth: 1 }] };
  assert.deepEqual(branchLinesOf(fields), [{ line: '新建两侧协议相同的服务', below: '文档', reference: 'src:a' }, { line: '再新建一个加密的服务', below: '文档', reference: 'src:a' }, { line: '再新建一个加密的服务', below: '模块', reference: 'src:b' }]);
  // What nobody can see asks for no row, and no row is refused for lacking it.
  assert.deepEqual([branchLinesOf({ branch_notes: [{ text: ' \n\u200B\n> \n**', reference: 'src:a', depth: 0 }] }), branchLinesOf({})], [[], []]);
  assert.deepEqual(saidOfLines([{ text: '两侧\u200B协议相同' }], { branch_conditions: [{ line: '两侧协议相同', summary: '合成' }] }).map(({ rows }) => rows.length), [1]);
  const rows = [{ line: '再新建一个 “加密”的服务', summary: '合成一' }, { line: '再新建一个加密的服务', summary: '合成二' }, { line: '再新建一个服务', summary: '合成三' }];
  assert.deepEqual(saidOfLines(branchNotesOf(fields), { branch_conditions: rows }), [{ line: '再新建一个加密的服务', rows: rows.slice(0, 2) }], 'a line that stands in two notes is one condition');
  assert.deepEqual([saidOfLines(branchNotesOf(fields), {}), saidOfLines(branchNotesOf(fields), undefined)], [[], []]);
});

// The Hub does not know who wrote a record. What it finds in one that has the list it says to people in Chinese.
test('the Hub takes a record without the list, as one that was accepted before there was it, and one that has the list only with a row for each line', () => {
  const judged = (branch_conditions?: unknown[]) => { const f = fixture(); Object.assign(f.subject.fields, { branch_notes: [NOTE] }); Object.assign(f.record, branch_conditions ? { branch_conditions } : {}); return checkRecomposition({ subject: f.subject }).map((row) => [row.verdict, row.code, row.pointer, row.statement.split('；')[0]]); };
  const [one, two] = WORDS.split('\n').map((line) => ({ line, summary: '合成' })), passed = judged();
  assert.deepEqual([passed.map(([verdict]) => verdict), judged([one, two])], [['pass'], passed]);
  assert.deepEqual(judged([two]), [['fail', 'recompose.atom_dropped', '/record/branch_conditions', '重组记录没有说明作者写给整个分支的条件：“新建两侧协议相同的服务”']]);
  assert.deepEqual(judged([one, two, { ...two, quote: '合成引文', source_refs: [fixture().subject.fields.atoms[0].reference] }]), [['fail', 'recompose.quote_not_verbatim', '/record/branch_conditions/2/quote', '作者写给整个分支的条件“再新建一个加密的服务”的引文不在它引用的原文里']]);
  assert.deepEqual(judged([one, { ...two, source_refs: [fixture().subject.fields.atoms[0].reference] }]), [['fail', 'recompose.quote_not_verbatim', '/record/branch_conditions/1/quote', 'branch_conditions 第 2 行写了出处，没有写那里的原句']]);
});

test('an item of a run that was opened before there were notes has none, and a row that is no note is passed over', () => {
  for (const fields of [undefined, {}, { branch_notes: null }, { branch_notes: [{ text: 1 }, 'x'] }]) assert.deepEqual(branchNotesOf(fields), []);
});
