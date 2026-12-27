// What the first text block of an answer states, tool by tool, and that all of it is English: whatever Chinese stands in a text is quoted.
// Pure: the answers are plain values in the shapes of the contracts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRACE, accepted } from '../../contracts/src/fixtures.ts';
import type { ValidationResult } from '../../contracts/src/validation.ts';
import { forModel, isEnglish } from './for-model.ts';
import { toolText, type TextContext } from './text.ts';

/** The text of an answer as a model gets it. */
function told(tool: string, value: Record<string, unknown>, context: TextContext = {}): string {
  const text = toolText(tool, forModel({ call_result: 'ok', errors: [], trace: TRACE, ...value }), forModel(context));
  assert.ok(isEnglish(text), text);
  return text;
}

type Item = ValidationResult['partitions']['accepted'][number];
const sample = accepted.partitions.accepted[0]! as Item;
const claim = structuredClone(sample.requirements[1]!.claims[0]!);
/** One item of an accepted result with these requirements, as its line reads. */
function line(requirements: unknown[], item: Record<string, unknown> = {}, dispatch?: unknown[]): string {
  const result = { ...structuredClone(accepted), partitions: { accepted: [{ ...sample, ...item, requirements }], rejected: [], quarantined: [], pending: [] }, cross_item: [] };
  return told('submit_result', { acceptance: 'accepted', result, ...(dispatch ? { dispatch } : {}) }).split('\n')[1]!;
}
const layer = { layer: 'static', verdict: 'pass' }, passing = { requirement: 'plan', status: 'satisfied', layers: [layer], claims: [] };
const says = (over: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ ...claim, pointer: undefined, resolutions: undefined, ...more, statement: { text: '合成陈述', ...over } });

test('an item is told with its partition; a satisfied requirement that nothing speaks against is not listed', () => {
  assert.equal(line([passing]), 'Item doc-1:n7 “端口越界”: accepted.');
  assert.equal(line([{ ...passing, claims: [says({ verdict: 'pass', data: { english: 'All commands exist' } })] }]), 'Item doc-1:n7 “端口越界”: accepted. All commands exist.');
});

test('a failed requirement says what was found and where; a finding of a satisfied one does not make it fail', () => {
  const failing = { requirement: 'plan', status: 'unsatisfied', unsatisfied_reason: 'outcome_mismatch', layers: [{ layer: 'static', verdict: 'fail', code: 'x.y' }], claims: [says({ verdict: 'fail', data: { english: 'The step has no command' } }, { pointer: '/steps/3' })] };
  assert.equal(line([passing, failing]), 'Item doc-1:n7 “端口越界”: accepted. Requirement plan: failed. /steps/3: The step has no command.');
  assert.equal(line([{ ...failing, status: 'satisfied', unsatisfied_reason: undefined }]), 'Item doc-1:n7 “端口越界”: accepted. Requirement plan: satisfied, with a finding that does not block. /steps/3: The step has no command.');
});

test('what is unknown is neither passed nor failed: its reason and the missing fact are told', () => {
  const open = { requirement: 'device', status: 'pending', layers: [{ layer: 'dynamic', verdict: 'inconc', reason: 'awaiting_step', missing: '合成缺失' }], claims: [] };
  assert.equal(line([open]), 'Item doc-1:n7 “端口越界”: accepted. Requirement device: no conclusion (awaiting step). “合成缺失”');
  assert.equal(line([open], {}, [{ ended: null, text: 'The job runs' }]), 'Item doc-1:n7 “端口越界”: accepted. Running on the devices, no result yet.');
  assert.match(line([{ ...passing, claims: [says({ verdict: 'pass' }, { validity: { status: 'grounds_withdrawn', bound: [], premises: [] } })] }]), /Requirement plan: no longer valid \(grounds withdrawn\)\./);
  assert.match(line([{ ...passing, claims: [says({ verdict: 'pass' }, { qualifier: { ...claim.qualifier, coverage: { complete: false, examined: 1, total: 2 } } })] }]), /The sources were read only in part\.$/);
});

test('a judgement of a model is told as one, and a changed requirement with both wordings', () => {
  const judged = says({}, { qualifier: { ...claim.qualifier, epistemic: 'model_judgment' }, warrant: { producer: 'model', id: 'm@1' } });
  assert.match(line([{ ...passing, claims: [judged] }]), /“合成陈述” A model judged this\. Nobody has confirmed it\.$/);
  assert.match(line([passing], { replaced_criteria: [{ old: '旧要求', new: '新要求' }] }), /changed from “旧要求” to “新要求”\.$/);
});

test('the counts of a hand-in come first, and a check that did not finish judges nothing', () => {
  assert.match(told('submit_result', { acceptance: 'accepted', step_name: '脚本编写', result: accepted, counts: { accepted: 2, rejected: 0, quarantined: 0, pending: 1, unknown: 2 } }), /^Step “脚本编写”: checked\. 3 items: 2 accepted, 1 pending\. 2 of them without a conclusion\.\n/);
  const errors = [{ code: 'check_error', message: 'the check stopped' }];
  assert.match(told('submit_result', { call_result: 'error', acceptance: 'not_accepted', errors }), /^The check did not finish\. Nothing is judged\.\n/);
  assert.match(told('submit_result', { call_result: 'error', acceptance: 'not_accepted', errors: [...errors, { code: 'x', message: 'y' }] }), /^Not accepted\.\n/);
});

test('errors: the category, the fact, its place, what is missing, what is allowed and the next step; equal next steps are said once', () => {
  const error = { code: 'REFERENCE_UNRESOLVED', message: 'No build has this name', path: '/build', missing: 'the build', options: ['b-1', 'b-2'], fix: 'Choose one', rounds_left: 2 };
  assert.equal(told('start_run', { call_result: 'error', errors: [error] }), 'Invalid parameters: No build has this name (at /build). Missing: the build. Allowed: b-1, b-2. Next: Choose one. Submissions left: 2.');
  const many = Array.from({ length: 40 }, (_, i) => `b-${i}`);
  assert.match(told('start_run', { call_result: 'error', errors: [{ ...error, options: many, options_coverage: { complete: false, examined: 40, total: 90, note: 'Give version to see the others' } }] }), /Allowed \(20 of 90\): b-0, .*, b-19\. Give version to see the others\./);
  assert.equal(told('start_run', { call_result: 'error', errors: ['/a', '/b'].map((path) => ({ code: 'SUBMISSION_SCHEMA_VIOLATION', message: `${path} is missing`, fix: 'Give both' })) }), 'Invalid parameters:\n- /a is missing.\n- /b is missing.\nNext: Give both.');
  const both = 'The quotation is not the text. Copy it again';
  assert.equal(told('start_run', { call_result: 'error', errors: [{ code: 'SUBMISSION_SCHEMA_VIOLATION', message: both, fix: both, path: '/a' }] }), 'Invalid parameters: The quotation is not the text. Copy it again (at /a).');
});

test('a device\'s words follow the note that they are no ground, line by line with their control characters visible', () => {
  const run = { run: 'run_1', items: [], sources: [{ reference: 'src:x', external: 'tracker:document:1', coverage: { complete: false, examined: 1, total: 3, note: 'Two pages missing' } }], device_reads: [{ ...says({ data: { output: 'line one\r\nbell\u0007' } }), warrant: { producer: 'function', id: 'x@1' } }] };
  const text = told('start_run', { run });
  assert.match(text, /read only in part/i);
  assert.match(text, /tracker:document:1.*Two pages missing/);
  const named = told('start_run', { run: { ...run, sources: [{ ...run.sources[0], label: 'Guide' }] } });
  assert.match(named, /Guide.*Two pages missing/);
  assert.doesNotMatch(named, /tracker:document:1|src:x/);
  assert.ok(text.indexOf('It is no ground for an expected result.') < text.indexOf('The device printed:\nline one\nbell\\x07'), text);
});

test('source and node summaries distinguish completed reads from pending processing and incomplete pages', () => {
  const source = { label: 'Synthetic guide', reference: 'src:internal', coverage: { complete: true } };
  const run = { run: 'run_internal', build: 'Beta7', items: [], sources: [source] };
  const complete = told('start_run', { run, feeding_pending: [] });
  assert.match(complete, /Synthetic guide.*read in full/);
  assert.match(complete, /Beta7/);
  assert.doesNotMatch(complete, /src:|run_internal|feeding_pending/);
  assert.doesNotMatch(told('start_run', { run, feeding_pending: [{}] }), /read in full/);
  assert.doesNotMatch(told('start_run', { run: { ...run, sources: [{ ...source, coverage: undefined }] } }), /read in full/);
  const nodes = [{ path: '/guide', name: 'Guide', entries: [], children: [], feeding_complete: true }];
  const page = { nodes, coverage: { complete: true }, next: null };
  assert.match(told('get_nodes', page), /requested.*read in full/);
  for (const extra of [{ next: 'cursor' }, { feeding_pending: [{}] }, { nodes: [{ ...nodes[0], feeding_complete: false }] }, { warnings: [{ code: 'SOURCE_ABSENT', message: 'Missing' }] }]) {
    assert.doesNotMatch(told('get_nodes', { ...page, ...extra }), /read in full/);
  }
});

test('get_nodes: leads are no evidence, a withdrawn entry is said to be one, and an added source is not the manual', () => {
  const hit = { reference: 'tree:x/a@y', statement: '合成条目' };
  assert.match(told('get_nodes', { matches: [hit] }, { searchQuery: { search: '端口', scope: 'team' } }), /^1 entry found for “端口” in the public space\. They are leads, and no evidence of a task\.\n- tree:x\/a@y: “合成条目”$/);
  assert.equal(told('get_nodes', { matches: [] }, { searchQuery: { search: '端口', scope: 'personal' } }), 'Nothing found for “端口” in the personal space.');
  const content = { reference: 'tree:x/a@y', read_tier: 'model_readable', readable: true, text: 'stored' };
  assert.match(told('get_nodes', { content: { ...content, structure: { entry_status: 'withdrawn' } } }), /^This entry was withdrawn/);
  assert.match(told('get_nodes', { content: { ...content, structure: { grounds_withdrawn: ['rec:x'] } } }), /^Its grounds were withdrawn/);
  const nodes = [{ path: '/a', name: 'a', entries: [{ statement: '合成手册', grounds: [{ reference: 'src:x', quotation: '合成原句' }] }], children: [{ name: 'b' }] }];
  assert.equal(told('get_nodes', { nodes, next: 'cursor' }), '/a\n  “合成手册”\n  Ground: “合成原句”\n  Below it: b\nThere is more. Read on with the cursor in next.');
  assert.match(told('get_nodes', { nodes, supplements: [{ title: '我的规格', sources: [{ label: '规格', text: '', unread: null, truncated: false }] }] }), /which the reader added to this version\. It is not the released manual:/);
});

test('resolve_reference tells a command the tree does not have from a text that fits several places', () => {
  assert.equal(told('resolve_reference', { resolution: 'unresolved', references: [], diagnostics: [], command_check: { command: 'show x', version: '1.2', evidence_status: 'not_in_manual' } }), 'The command tree of version 1.2 has no command “show x”.');
  assert.match(told('resolve_reference', { resolution: 'ambiguous', references: [{ reference: 'src:a', text: '甲' }, { reference: 'src:b', text: '甲' }], diagnostics: ['合成诊断'] }), /^Ambiguous: it fits 2 places\. Give a longer passage\.\n- src:a: “甲”\n- src:b: “甲”\n“合成诊断”$/);
});
