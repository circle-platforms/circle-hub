// Synthetic answers exercise document ownership, candidate builds, ids and redacted reports.
import '../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { resultPieces, shownIn, type Row } from '../lib/answer.ts';
import { renderReport, type Check } from '../lib/report.ts';
import type { Turn } from '../scripted-model.ts';
import { runTexts, turnsOf, type StoredItem } from '../testing/hub-answer.ts';
import caseLocation, { orderGoldCandidates, type BuildCandidateGold, type DocumentLocationGold } from './case-location.ts';

const builds = (line = '10.8.1'): BuildCandidateGold[] => {
  const stem = line.replaceAll('.', '_');
  return [
    { name: `Rel_FAMX_${stem}_41`, family: 'FAMX', base: `Rel_FAMX_${stem}_41`, built: '2026-08-20T12:30:40', released: '2026-08-21' },
    { name: `Rel_FAMY_${stem}_42`, family: 'FAMY', base: `Rel_FAMX_${stem}_41`, built: '2026-08-19T12:30:00', released: null },
  ];
};
const doc = (fields: Partial<DocumentLocationGold> = {}): DocumentLocationGold => ({ document: '930801', product: 'famx', line: '10.8.1', train: '10.8.1-R9', module: '合成模块甲', buildCandidates: builds(fields.line), ...fields });
const listOf = (d: DocumentLocationGold): BuildCandidateGold[] => orderGoldCandidates(Array.isArray(d.buildCandidates) ? d.buildCandidates : d.buildCandidates?.candidates ?? []);
const candidateOf = (c: BuildCandidateGold): Row => ({ name: c.name, family: c.family, base: c.base, alias: c.name !== c.base, built_at: c.built ? `${c.built}.000Z` : null, released: typeof c.released === 'string' });
/** The sentence with the candidates: the only place that has the release dates. */
const told = (d: DocumentLocationGold): string => `Build candidates of version line ${d.line}: ${listOf(d).map(c => `${c.name} (${c.family}${c.base === c.name ? '' : `, based on ${c.base}`}), ${c.built ? `built at ${c.built}` : 'build time not known'}, ${c.released ? `released on ${c.released}` : 'not released'}`).join('; ')}`;

/** What a test changes in the claims of a document that agree with its gold. */
interface Changes { location?: Row; statement?: Row; candidates?: Row[]; list?: Row; written?: Row[]; words?: string }
const storedOf = (d: DocumentLocationGold, { location = {}, statement = {}, candidates = listOf(d).map(candidateOf), list = {}, written = [] }: Changes = {}): StoredItem => ({
  item: d.document,
  claims: {
    location: [{ verdict: 'pass', text: '合成定位', ...statement, data: { product_line: 'famx', version: d.line, line: d.line, version_source: 'folders', confidence: 'high', train: d.train, module: d.module, requirements: d.stories ?? [], defects: d.bugs ?? [], unclassified: d.unclassified ?? [], ...location } }],
    build_candidates: [{ verdict: 'pass', ...list, data: { kind: 'candidates', line: d.line, candidates } }, ...written],
  },
});
const textsOf = (d: DocumentLocationGold, changes: Changes = {}) => runTexts({ stored: [storedOf(d, changes)], words: changes.words ?? told(d) });
const checks = (d: DocumentLocationGold, changes?: Changes): Check[] => caseLocation(d).check(turnsOf(textsOf(d, changes)));
const failed = (rows: Check[]): string[] => rows.filter(c => !c.ok).map(c => c.name);

describe('candidate builds', () => {
  test('two families and an alias agree with the gold in every field', () => assert.deepEqual(failed(checks(doc())), []));
  test('a gold without candidates is a failed check, not a success', () => assert.ok(failed(checks(doc({ buildCandidates: undefined }))).some(name => name.includes('独立答案'))));

  const [first, second] = listOf(doc()).map(candidateOf) as [Row, Row];
  for (const [name, candidates] of Object.entries({
    'a candidate is missing': [first],
    'a candidate is one too many': [first, second, { ...second, name: 'Rel_FAMX_10_8_1_99' }],
    'the order is another': [second, first],
    'the family is another': [first, { ...second, family: 'FAMX' }],
    'the base is another': [first, { ...second, base: 'Rel_FAMX_10_8_1_40' }],
    'the alias is not marked': [first, { ...second, alias: false }],
    'the build time is another': [{ ...first, built_at: '2026-08-20T12:31:40.000Z' }, second],
    'the release state is another': [{ ...first, released: false }, second],
  })) test(`fails when ${name}`, () => assert.ok(failed(checks(doc(), { candidates })).length > 0));

  test('a claim of another document, or one without a verdict, supplies no candidates', () => {
    assert.ok(failed(caseLocation(doc()).check(turnsOf(textsOf(doc({ document: '930899' }))))).some(name => name.includes('主张可用')));
    const scenario = caseLocation(doc()), rows = scenario.check(turnsOf(textsOf(doc(), { list: { verdict: 'inconc', reason: 'missing_input' } })));
    assert.ok(rows.some(row => !row.ok && row.name.includes('构建候选结论') && row.actual.includes('未知')));
    assert.ok(scenario.countLines?.some(line => line.includes('原因') && line.includes('下一步')));
    scenario.check(turnsOf(textsOf(doc())));
    assert.deepEqual(scenario.countLines, []);
  });

  test('of many candidates the first ones are compared one by one and all of them by name', () => {
    const list = [...builds(), ...Array.from({ length: 13 }, (_, i) => ({ name: `Rel_FAMX_10_8_1_${100 + i}`, family: 'FAMX', base: `Rel_FAMX_10_8_1_${100 + i}`, built: null, released: null }))];
    const d = doc({ buildCandidates: list }), all = listOf(d).map(candidateOf);
    assert.deepEqual(failed(checks(d)), []);
    assert.ok(checks(d).some(c => c.name.includes('第 12 个候选')) && !checks(d).some(c => c.name.includes('第 13 个候选')));
    assert.ok(failed(checks(d, { candidates: all.slice(0, -1) })).some(name => name.includes('候选构建名集合')));
  });

  test('the compared candidates must cover both families and an alias', () => {
    assert.deepEqual(failed(checks(doc({ buildCandidates: builds().slice(0, 1) }))), ['候选覆盖：FAMY 名称族', '候选覆盖：别名']);
  });

  test('a written build name is graded by the claim about it', () => {
    const name = builds()[0]!.name;
    const claims: Record<string, Row> = {
      known: { verdict: 'pass', data: { kind: 'written_build', name, build: name } },
      other_line: { verdict: 'fail', code: 'case-location.build_other_line', data: { kind: 'written_build', name, line: '10.9.1' } },
      unknown: { verdict: 'fail', code: 'case-location.build_not_listed', data: { kind: 'written_build', name } },
    };
    for (const classification of ['known', 'other_line', 'unknown'] as const) for (const [stated, claim] of Object.entries(claims)) {
      const d = doc({ buildCandidates: { candidates: builds(), written: [{ name, classification, ...(classification === 'other_line' ? { line: '10.9.1' } : {}) }] } });
      assert.equal(checks(d, { written: [claim] }).find(c => c.name.includes('写出的构建名'))?.ok, stated === classification, `${classification}: ${stated}`);
    }
  });
});

describe('release dates', () => {
  const dateOf = (rows: Check[]) => rows.filter(c => c.name.includes('发布日期')).map(c => c.ok);
  test('a date is compared with the sentence that tells it', () => {
    assert.deepEqual(dateOf(checks(doc())), [true]);
    assert.deepEqual(dateOf(checks(doc(), { words: told(doc()).replace('2026-08-21', '2026-08-22') })), [false]);
    assert.deepEqual(dateOf(checks(doc(), { words: '“Rel_FAMX_10_8_1_41（FAMX）制作于 2026-08-20 12:30”, released on 2026-08-21. “Rel_FAMY_10_8_1_42（FAMY，基于 Rel_FAMX_10_8_1_41）制作于 2026-08-19 12:30”, not released' })), [true]);
  });
  test('the date of an alias is not the date of its base', () => {
    const list = builds().map((c, i) => ({ ...c, built: i === 0 ? '2026-08-18T12:30:00' : c.built!, released: i === 0 ? '2026-08-21' : '2026-08-25' }));
    assert.deepEqual(dateOf(checks(doc({ buildCandidates: list }))), [true, true]);
  });
  test('a date that the answer does not tell is open work, and neither right nor wrong', () => {
    const scenario = caseLocation(doc()), rows = scenario.check(turnsOf(textsOf(doc(), { words: 'Item 930801: accepted.' })));
    assert.deepEqual([failed(rows), dateOf(rows)], [[], []]);
    assert.match(scenario.countLines!.join('\n'), /未完成核对 1 项；原因：.*发布日期/);
  });
});

describe('document ownership and report redaction', () => {
  const docs = Array.from({ length: 5 }, (_, i) => doc({ document: String(930801 + i), line: i < 3 ? '10.8.1' : '10.9.1', module: i % 2 ? '合成模块乙' : '合成模块甲', stories: [String(810001 + i)], buildCandidates: builds(i < 3 ? '10.8.1' : '10.9.1') }));
  const listed = (change: (d: DocumentLocationGold) => Changes = () => ({})) => turnsOf(runTexts({ stored: docs.map(d => storedOf(d, change(d))), words: docs.map(told).join('\n') }));
  test('five documents on two lines agree, each with its own claims', () => assert.deepEqual(failed(caseLocation({ documents: docs }).check(listed())), []));
  test('single document gold without plmFound has no sections; with plmFound outputs manual spot check section', () => {
    assert.equal(caseLocation(doc()).sections, undefined);
    const s = caseLocation(doc({ plmFound: { '810001': true, '810002': false } }));
    assert.deepEqual(s.sections?.[0].lines, ['找到 1 个，没找到 1 个']);
    assert.ok(!JSON.stringify(s.sections).includes('810001'));
  });
  test('fails when list has fewer than 5 documents or lacks line/module diversity', () => assert.ok(failed(caseLocation({ documents: docs.slice(0, 2) }).check(listed())).includes('文档清单覆盖')));
  test('fails only for the document whose line is another', () => assert.deepEqual(failed(caseLocation({ documents: docs }).check(listed(d => (d.document === '930804' ? { location: { line: '10.8.1' } } : {})))), ['第 4 份文档：版本线与独立依据一致']));
  test('a document without its own claims never borrows another one with the same values', () => {
    const d = doc({ stories: ['810002'] }), rows = caseLocation(d).check(turnsOf(textsOf({ ...d, document: '930899' })));
    assert.ok(failed(rows).includes('第 1 份文档：定位数据可用'));
    const report = renderReport({ title: '合成核对', generatedAt: 'synthetic', checks: rows, limits: [] });
    for (const value of [d.document, '930899', d.line, d.train!, d.module!, '810002', builds()[0]!.name]) assert.ok(!report.includes(value), value);
  });
  test('starts the run and reads each piece of its stored result', async () => {
    const s = caseLocation(doc()), texts = textsOf(doc());
    const turn = (index: number, given: string[] = []): Turn => ({ index, system: null, messages: [], tools: [], toolResults: given.map(text => ({ id: 'synthetic', text, isError: false })) });
    await s.respond(turn(0));
    assert.deepEqual(await s.respond(turn(1, texts.slice(0, 1))), resultPieces(shownIn(turnsOf(texts)).started!).map(reference => ({ tool: 'mcp__hub__get_nodes', input: { reference } })));
    assert.deepEqual(await s.respond(turn(2, texts.slice(1))), [{ text: '定位完成。' }]);
  });
});

describe('the place of a document', () => {
  const part = (name: string, location: Row): boolean => checks(doc(), { location }).find(c => c.name === `第 1 份文档：${name}`)!.ok;
  test('line, train, module and product are compared as whole values', () => {
    for (const [name, location] of [['版本线与独立依据一致', { line: '10.8.10' }], ['发布火车与独立依据一致', { train: '10.8.1-R99' }], ['模块与独立依据一致', { module: '合成模块甲额外' }], ['产品线', { product_line: 'wrong-product' }]] as const) assert.deepEqual([part(name, {}), part(name, location)], [true, false], name);
  });
  test('a version is an answer only from a consistent version level, and stands for the line where the folders have no line node', () => {
    assert.equal(part('版本线与独立依据一致', { line: null }), true);
    for (const location of [{ version_source: 'title' }, { version_source: 'parameter' }, { confidence: 'low' }]) assert.equal(part('版本线与独立依据一致', location), false, JSON.stringify(location));
  });
  test('an unknown location cannot pass as a fact, and its reason stays in the private details', t => {
    const directory = mkdtempSync(join(tmpdir(), 'location-fact-')); t.after(() => rmSync(directory, { recursive: true, force: true }));
    const rows = caseLocation(doc(), directory).check(turnsOf(textsOf(doc(), { statement: { verdict: 'inconc', reason: 'missing_input', text: '定位不确定：根 private-root 不是产品名称' } })));
    assert.deepEqual(failed(rows), ['第 1 份文档：定位结论是事实']);
    assert.ok(!JSON.stringify(rows).includes('private-root'));
    assert.ok(readFileSync(join(directory, 'case-location-details.json'), 'utf8').includes('private-root'));
    assert.equal(statSync(join(directory, 'case-location-details.json')).mode & 0o777, 0o600);
  });
});

test('associated ids are compared as a set and by their kind', () => {
  const d = doc({ stories: ['810001'], bugs: ['820001'], unclassified: ['830001'] });
  const row = (changes: Changes, name: string) => checks(d, changes).find(c => c.name.includes(name))!;
  assert.deepEqual(failed(checks(d)), []);
  const moved = { location: { defects: [], unclassified: ['820001', '830001'] } };
  assert.deepEqual([row(moved, '关联编号集合').ok, row(moved, '缺陷分类').ok], [true, false], 'the right id under another kind');
  assert.match(row({ location: { unclassified: ['830099'] } }, '关联编号集合').actual, /缺 1 个，多 1 个/);
});
