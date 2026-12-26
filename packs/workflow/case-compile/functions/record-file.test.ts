import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import FORMAT from '../tables/recompose-format.json' with { type: 'json' };
import { runLocalChecks } from '../recompose/functions/local-checks.ts';
import { recordNotes } from '../recompose/functions/record-notes.ts';
import { assertValidRecomposeShape, itemSubmission } from '../recompose/tools/submit-records.ts';
import { ROOT, fixture } from '../testing/recompose.ts';
import { knowledgeNodes } from '../testing/recompose-frozen.ts';
import { checkRecomposition } from './recompose-check.ts';

const page = readFileSync(new URL('../recompose/tools/record-file.md', import.meta.url), 'utf8');
const example = /```json\n([\s\S]*?)\n```/.exec(page)![1]!;

test('the example of the page is a record that the whole check takes, with nothing to say of it', async () => {
  const map = 'a'.repeat(64), specification = 'c'.repeat(64), run = 'run_synthetic_page', digest = 'd'.repeat(64);
  const file = JSON.parse(example.replace('src:<64 hex>/', `src:${map}/`).replaceAll('src:<64 hex>', `src:${specification}`).replaceAll('<root>', ROOT).replaceAll('<digest>', digest).replaceAll('<chapter>', 'widget'));
  const atom = (id: string, kind: string, text: string, node: string, after: string[] = []) => ({ id, kind, text, content: text, reference: `src:${map}/kityminder@1/n/${node}`, start: 0, end: [...text].length, after });
  const path = ['合成脑图', '全局下的健康检查', '探测间隔'], atoms = [atom('a1', 'action', 'widget health probe pool 1 192.0.2.10 5', 'case-1'), atom('a2', 'expectation', 'show health 里 pool 1 的 interval 是 5', 'expected-1', ['a1'])];
  const branch_notes = [{ text: '探测发到 8081 端口', reference: `src:${map}/kityminder@1/n/note`, node_id: 'note', depth: 1 }];
  const item = { id: 'n/case-1', label: 'case-0001', fields: { case_id: 'case-0001', source_ref: `src:${map}`, node: 'n/case-1', path, path_nodes: path.map((text, i) => ({ selector: `n/${i}`, text })), branch_notes, atoms, missing: [] } };
  const param = (name: string, type: string) => ({ name, type, native_type: { name: `synthetic-${type}`, declaration: `src:${ROOT}/xml@1/x/arg`, grammar: 'synthetic-tree@1' } });
  const entry = { words: ['widget', 'health', 'probe'], signatures: [{ id: 'widget/health/probe', reference: `src:${ROOT}/xml@1/x/probe`, params: [param('pool', 'string'), param('address', 'ipv4'), param('seconds', 'int')] }] };
  const manual = { path: '/manual/widget', reference: `tree:${ROOT}/manual/widget`, entries: [{ reference: `tree:${ROOT}/manual/widget@${digest}`, statement: 'port：默认与业务端口相同。' }] };
  const nodes = new Map([...knowledgeNodes(ROOT, run, [entry]).trim().split('\n').slice(1).map((line) => JSON.parse(line)), manual].map((node) => [node.path, node]));
  const frozen = { run, predecessor: null, root: ROOT, items: [item], sources: [{ slot: 'evidence', role: 'expected', reference: `src:${specification}`, media_type: 'text/markdown' }], groups: [{ kind: 'recompose-scope@1', items: [item.id], inputs: [{ slot: 'evidence', parser: 'markdown@1', sha256: specification }] }] };
  const boundEvidence = new Map([[`src:${specification}`, { reference: `src:${specification}`, resolved: true as const, source: specification, role: 'expected' as const, text: 'interval：两次探测之间的秒数' }]]);
  assert.equal(assertValidRecomposeShape(file, 'the example', true).item, item.id);
  const result = await runLocalChecks({ run: frozen, nodes, boundEvidence, items: [{ item: item.id, slots: itemSubmission(item, file, 'model', frozen).slots }], complete: 'one record' });
  assert.deepEqual(result.outcomes.map(({ check, outcome }) => [check, outcome.verdict, outcome.data?.english]), [['record', 'pass', undefined]]);
  assert.deepEqual(recordNotes(file, item), []);
});

test('every value that the page gives for a field is one that the check takes, and the kinds of a method are all told apart', () => {
  const told = (field: string): string => { const from = page.indexOf(`\n- \`${field}\``); assert.ok(from > 0, field); return page.slice(from + 1, page.indexOf('\n- `', from + 2)); };
  const values = (field: string): string[] => [...told(field).matchAll(/^ {2}- `([a-z_]+)`:/gm)].map((found) => found[1]!);
  for (const [field, taken] of [['preconditions', FORMAT.states], ['adapted', FORMAT.actions]] as const) { assert.ok(values(field).length > 1, field); for (const value of values(field)) assert.ok((taken as string[]).includes(value), `${field}: ${value}`); }
  for (const kind of FORMAT.method_kinds) assert.ok(told('method').includes(`\`${kind}\``), kind);
});

test('a record may cite what the page says: a bound specification anywhere, another node of the mind map only as a condition, the mind map as a whole for no method', () => {
  const refused = (field: 'sources' | 'source_refs', reference: string): number => {
    const f = fixture();
    (field === 'sources' ? f.record.expected_results.method.sources : f.record.preconditions[0].source_refs).push(reference);
    f.subject.evidence.push({ reference, resolved: true, text: '合成规格书' } as any);
    return checkRecomposition({ subject: f.subject }).filter((row) => row.reason === 'missing_input' && row.data?.value === reference).length;
  };
  const map = String(fixture().subject.fields.source_ref), specification = 'src:' + 'e'.repeat(64), neighbour = map + '/kityminder@1/n/another';
  assert.deepEqual([refused('sources', specification), refused('source_refs', specification), refused('sources', map), refused('sources', neighbour), refused('source_refs', neighbour)], [0, 0, 1, 1, 0]);
});
