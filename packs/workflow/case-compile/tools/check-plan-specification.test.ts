import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { DEFAULT_LIMITS } from '../../../../hub/rules/api.ts';
import { BLOCK_ROOT, EXPECTED_REF, fixture } from '../testing/blocks.ts';
import { assertEnglish } from '../testing/english.ts';
import { caseGroup, frozenRun, writeDownload } from '../testing/frozen-run.ts';
import { lockedTreeOf, type FlatCatalog } from '../testing/locked-tree.ts';
import { lowerPlanIrRecord } from '../functions/plan-ir.ts';
import { checkPlanObject, runCheckPlan } from './check-plan.ts';
import { expandPlanFiles } from './submit-plans.ts';

// Ten writers of a real compile quoted the specification that their task names, as they quote the manual, and each was refused: the run that judges their plans was not bound to it.
type Row = Record<string, any>;
const f = fixture(), CATALOG = f.catalog as unknown as FlatCatalog, ITEM = 'synthetic-case';
const SPEC = ['# 概述', '展示之前要先设定数值。', '设定的数值在展示的输出里能看到。', '展示的输出由设备自己给出。', ''].join('\n'), OTHER = '# 另一份\n它说的是别的功能。\n';
const sha = (text: string): string => createHash('sha256').update(text).digest('hex'), cut = (text: string): string => `src:${sha(text).slice(0, 12)}`;
const group = caseGroup({ contract: f.contractDoc, profile: f.profileDoc, manifest: f.inventory }, { leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } });
const ATOMS = [{ id: 'a1', kind: 'action', reference: EXPECTED_REF.replace('expected', 'step'), text: '合成作者步骤' }, { id: 'a2', kind: 'expectation', reference: EXPECTED_REF, text: f.fields.expected_nodes[0]!.text }];
/** A plan run that is bound to these specifications, and what its checks say of a plan. */
function world(...bound: string[]) {
  const item = { id: ITEM, label: '合成', location: EXPECTED_REF, fields: { ...f.fields, source_atoms: ATOMS, atoms: ATOMS } }, objects: Row = { ...group.objects, ...Object.fromEntries(bound.map((text) => [sha(text), text])) }, catalog = lockedTreeOf(CATALOG);
  const run = frozenRun({ groups: [group.group], items: [item], root: BLOCK_ROOT, command_policy: f.catalog.policy, sources: [...group.sources, ...bound.map((text) => ({ slot: 'evidence', role: 'expected', reference: `src:${sha(text)}`, media_type: 'text/markdown; charset=utf-8' }))] });
  return { run, objects, check: (plan: unknown) => checkPlanObject('plan.json', plan, run, catalog, undefined, undefined, objects),
    sent: (draft: Row): Row => { const lowered = lowerPlanIrRecord(draft, { run, item, catalog, objects }); assert.ok(lowered.ok, JSON.stringify(lowered)); return structuredClone(lowered.value) as Row; } };
}
const call = (line: string) => ({ object: 'ORBIT_0', method: 'command', args: [line], keywords: {} }), judged = { locator: { reference: EXPECTED_REF } };
const inSteps = (locator?: unknown) => ({ schema: 'plan-ir@1', item: ITEM, handling: 'handled', text: '合成计划', steps: [{ ...call('demo show'), ...(locator === undefined ? {} : { precondition_locator: locator }) }, call('demo show')], expects: [{ after: 2, ...judged }] });
const inBlocks = (setsUp: unknown, shows: unknown, answers: unknown) => ({ schema: 'plan-ir@1', item: ITEM, handling: 'handled', text: '合成计划',
  blocks: [{ id: 'set', kind: 'CONFIG', call: call('demo set 5') }, { id: 'seen', kind: 'OBSERVE_ASSERT', call: call('demo show'), assertions: [{ op: 'abs_found', ...judged }] }],
  block_context: { preconditions: [{ id: 'p1', state: 'present', for: 'seen', established_by: ['set'], locator: setsUp }], causal_links: [{ from: 'set', to: 'seen', locator: shows }], responders: [{ output: 'seen', kind: 'device', ref: 'dut0', locator: answers }] } });
const lines = (text: string, first: number, last = first) => ({ reference: cut(text), line_range: [first, last] });

test('a plan quotes the specifications that its run is bound to wherever it quotes the manual, by their lines, their characters or as a whole', () => {
  const w = world(SPEC, OTHER), data = (plan: Row): Row => plan.slots.plan[0].data;
  const blocks = inBlocks(lines(SPEC, 2), lines(SPEC, 2, 3), { reference: `src:${sha(SPEC)}`, span: [0, 4] }), checks = { ...inSteps(), expects: [{ after: 2, ...judged }, { after: 2, text: '设定的数值', locator: lines(SPEC, 3) }] };
  assert.deepEqual([inSteps(lines(SPEC, 2)), inSteps(lines(OTHER, 2)), inSteps({ reference: cut(SPEC) }), checks, blocks].map((plan) => w.check(plan).problems), [[], [], [], [], []]);
  assert.deepEqual([lines(SPEC, 2), lines(OTHER, 2), { reference: cut(SPEC) }].map((locator) => data(w.sent(inSteps(locator))).steps[0].precondition_source),
    [{ reference: `src:${sha(SPEC)}`, text: '展示之前要先设定数值。' }, { reference: `src:${sha(OTHER)}`, text: '它说的是别的功能。' }, { reference: `src:${sha(SPEC)}`, text: SPEC }]);
  assert.deepEqual(data(w.sent(checks)).expects[1].quote, { reference: `src:${sha(SPEC)}`, text: '设定的数值在展示的输出里能看到。' });
  const { preconditions, causal_links, responders } = data(w.sent(blocks)).block_context;
  assert.deepEqual([preconditions[0].quote.text, causal_links[0].quote.text, responders[0].quote.text], ['展示之前要先设定数值。', '展示之前要先设定数值。\n设定的数值在展示的输出里能看到。', '# 概述']);
  assert.match(w.check(inSteps(lines(SPEC, 2, 9))).problems[0]!.message, /line_range \[2, 9\] out of range \(1\.\.4\)/);
});

const quoted = (w: ReturnType<typeof world>, locator: unknown): string => { assert.deepEqual(w.check(inSteps(locator)).problems, []); return w.sent(inSteps(locator)).slots.plan[0].data.steps[0].precondition_source.text; };
/** The lines of a text as the file reader of the client numbers them: Circle reads the lines of a file with this reader of Node. */
async function shown(text: string): Promise<string[]> { const read: string[] = []; for await (const line of createInterface({ input: Readable.from([text]), crlfDelay: Infinity })) read.push(line); return read; }

test('a line has the number that the client shows for it in the locator as in the task, whatever ends the lines of the file', async () => {
  const text = (end: string, inside = ' '): string => ['# 概述', `| 一格${inside}两行 |`, '# 界限', '下限为 1 个。', '上限为 16 个。', '默认为 4 个。', ''].join(end);
  for (const [label, spec] of Object.entries({ 'line feeds': text('\n'), 'one carriage return alone': text('\n', '\r'), 'one line separator': text('\n', '\u2028'), 'one paragraph separator': text('\n', '\u2029'), 'carriage returns and line feeds': text('\r\n'), 'line ends written twice over': text('\r\r\n'), 'carriage returns': text('\r') })) {
    const w = world(spec), rows = await shown(spec), at = (line: string): number => rows.indexOf(line) + 1;
    assert.equal(quoted(w, lines(spec, at('上限为 16 个。'))), '上限为 16 个。', label);
    // The last line that the client shows is the last one there is.
    assert.ok(quoted(w, lines(spec, at('默认为 4 个。'), rows.length)).startsWith('默认为 4 个。'), label);
    assert.match(w.check(inSteps(lines(spec, rows.length + 1))).problems.map(({ message }) => message).join(), new RegExp(`out of range \\(1\\.\\.${rows.length}\\)$`), label);
  }
});

test('a locator that picks only blanks of a specification is refused for that at its place', () => {
  const spec = '# 概述\n\n展示之前要先设定数值。\n \t\n', w = world(spec), problems = (plan: unknown): unknown[] => w.check(plan).problems.map(({ pointer, message }) => { assertEnglish(message); return [pointer, message]; });
  for (const locator of [lines(spec, 2), lines(spec, 4), { ...lines(spec, 1), span: [1, 2] }]) {
    const said = `${JSON.stringify(locator)} picks only blanks; a quote has words`;
    assert.deepEqual(problems(inSteps(locator)), [['/steps/0/precondition_locator', said]]);
    assert.deepEqual(problems(inBlocks(locator, lines(spec, 3), locator)), ['preconditions', 'responders'].map((row) => [`/block_context/${row}/0/locator`, said]));
  }
  assert.equal(quoted(w, lines(spec, 1, 3)), '# 概述\n\n展示之前要先设定数值。', 'a blank line between others is part of the words');
});

test('the locator of a check that names an original is told which expected results the case has, as one with the id of a step is', () => {
  const w = world(SPEC), step = { atom_id: 'a1' }, own = (locator: unknown): string => `${JSON.stringify(locator)} is no expected result of the case. The case has a2 (${JSON.stringify(ATOMS[1]!.text)}): write locator {"atom_id": "<id>"} with this id`;
  const checked = (more: Row) => ({ ...inSteps(), expects: [{ after: 2, ...judged }, { after: 2, text: '合成文字', rationale: '合成理由', ...more }] });
  const asserted = (more: Row, others: Row = {}) => { const plan = inBlocks(lines(SPEC, 2), lines(SPEC, 2), lines(SPEC, 2)); return { ...plan, blocks: plan.blocks.map((block) => (block.id === 'seen' ? { ...block, assertions: [...block.assertions!, { op: 'found', literal: '合成文字', rationale: '合成理由', ...more }] } : block)), ...others }; };
  const compared = (more: Row) => { const plan = asserted({ locator: { atom_id: 'a2' } }); return { ...plan, blocks: [...plan.blocks, { id: 'one', kind: 'CAPTURE', register: 'one', call: call('demo show') }, { id: 'two', kind: 'CAPTURE', register: 'two', call: call('demo show') }, { id: 'both', kind: 'CAPTURE_COMPARE', left: 'one', right: 'two', output: 'two', relation: 'same', ...more }] }; };
  const judgedBy = (more: Row) => asserted({ locator: { atom_id: 'a2' }, criterion: 'c' }, { criteria: [{ id: 'c', expectation: EXPECTED_REF, kind: 'literal', operator: 'found', literal: '合成文字', rationale: '合成理由', ...more }] });
  const says = (plan: unknown): unknown[] => w.check(plan).problems.map(({ pointer, message }) => { assertEnglish(message); return [pointer, message]; });
  // The words of the line do not have the text of the check. Another original has no words here at all.
  for (const locator of [lines(SPEC, 3), { reference: cut(SPEC) }, lines(OTHER, 2)]) {
    for (const [plan, at] of [[checked, '/expects/1/locator'], [asserted, '/blocks/1/assertions/1/locator'], [compared, '/blocks/4/locator']] as const) {
      assert.deepEqual(says(plan({ locator })), [[at, `${own(locator)}, or leave it out`]], at);
      if (plan !== compared) assert.deepEqual(says(plan({ locator: step })), [[at, `${own(step)}, or leave it out`]], at);
    }
    assert.deepEqual(says(judgedBy({ locator })), [['/criteria/0/locator', own(locator)]], 'the entry of a criterion needs its locator');
  }
  // A check that does what it is told is accepted, and so is one in steps whose text stands in the lines.
  assert.deepEqual([checked({}), checked({ locator: { atom_id: 'a2' } }), asserted({ op: 'abs_found', literal: ATOMS[1]!.text }), checked({ text: '设定的数值', locator: lines(SPEC, 3) })].map(says), [[], [], [], []]);
  // One that will need a reason is told so at the same time.
  assert.deepEqual(says({ ...inSteps(), expects: [{ after: 2, text: '合成文字', locator: lines(SPEC, 3) }] }).map((row) => (row as string[])[0]), ['/expects/0/locator', '/expects/0/rationale']);
});

const QUOTABLE = 'an entry of the manual or of the command tree by its tree: reference, and a sentence of the author by its atom_id', NOT_NEEDED = '. A step that the author or the recomposition asks for needs no precondition_locator';
test('a specification that the run is not bound to is refused at each place, in words that say what the plan can quote', () => {
  const bound = world(SPEC), none = world(), says = (w: ReturnType<typeof world>, plan: unknown): string[][] => w.check(plan).problems.map(({ pointer, message }) => { assertEnglish(message); return [pointer, message]; });
  const absent = (typed: string, lead: string): string => `SOURCE_ABSENT: ${typed} names no text that this plan can quote. It can quote ${lead}${QUOTABLE}`, own = `lines (line_range) of ${cut(SPEC)}, `;
  assert.deepEqual(says(bound, inSteps(lines(OTHER, 2))), [['/steps/0/precondition_locator', absent(cut(OTHER), own) + NOT_NEEDED]]);
  // So it is in a run that an earlier version opened, which no specification is bound to.
  assert.deepEqual(says(none, inSteps({ reference: `src:${sha(SPEC)}` })), [['/steps/0/precondition_locator', absent(`src:${sha(SPEC)}`, '') + NOT_NEEDED]]);
  assert.deepEqual(says(none, inBlocks(lines(SPEC, 2), lines(SPEC, 3), lines(SPEC, 4))), ['preconditions', 'causal_links', 'responders'].map((row) => [`/block_context/${row}/0/locator`, absent(cut(SPEC), '')]));
  // The original of the case itself is bound, and its text as a whole is none that a plan quotes. A reference cut too short, or spelled in another way, is told the same.
  for (const typed of ['src:' + 'a'.repeat(64), cut(SPEC).slice(0, 11), cut(SPEC).toUpperCase().replace('SRC', 'src')]) assert.deepEqual(says(bound, inSteps({ reference: typed })), [['/steps/0/precondition_locator', absent(typed, own) + NOT_NEEDED]], typed);
  assert.deepEqual(says(world(SPEC, OTHER), inSteps(lines('no such text', 1))).map(([, message]) => message!.includes(`lines (line_range) of ${cut(SPEC)} and ${cut(OTHER)}, `)), [true]);
  // A reference that is none of an original keeps the words that it had.
  assert.match(says(bound, inSteps({ reference: `tree:${BLOCK_ROOT}/manual/none` }))[0]![1]!, /^SOURCE_ABSENT: reference tree:[0-9a-f]{64}\/manual\/none not found in frozen knowledge\./);
});

test('a plan in the form in which it is sent is judged by the same bytes: other words than those of the specification are refused, and so is an original that the run is not bound to', () => {
  const w = world(SPEC), plan = w.sent(inSteps(lines(SPEC, 2))), at = 'steps/0/precondition_source';
  const quoting = (reference: string, text: string) => { const own = structuredClone(plan); own.slots.plan[0].data.steps[0].precondition_source = { reference, text }; const { ok, problems } = w.check(own); for (const { message } of problems) assertEnglish(message); return { ok, problems: problems.map(({ code, pointer, message }) => [code, pointer.replace(/^\/slots\/plan\/0\/data/, ''), message.split(' (at ')[0]]) }; };
  assert.deepEqual(quoting(`src:${sha(SPEC)}`, '先设定数值'), { ok: true, problems: [] });
  assert.deepEqual(quoting(`src:${sha(SPEC)}`, '先设定好数值'), { ok: false, problems: [['QUOTE_MISMATCH', `/${at}/text`, 'the quote "先设定好数值" does not stand in the fragment it cites']] });
  // The words to copy stand in the text that is cited, and not in the files of the manual.
  const reworded = structuredClone(plan); reworded.slots.plan[0].data.steps[0].precondition_source.text = '先设定好数值';
  assert.match(w.check(reworded).problems[0]!.message, new RegExp(`The fragment src:${sha(SPEC)} reads .* Next: copy the sentence word for word from the text of that reference, `, 's'));
  assert.deepEqual(quoting(`src:${sha(OTHER)}`, '它说的是别的功能。'), { ok: false, problems: [['QUOTE_MISMATCH', `/${at}/reference`, 'the reference names an original that this run is not bound to']] });
});

test('the lines of a file that ends them with a carriage return too are quoted as they stand there', () => {
  const text = SPEC.replaceAll('\n', '\r\n'), w = world(text);
  assert.equal(quoted(w, lines(text, 2, 3)), '展示之前要先设定数值。\r\n设定的数值在展示的输出里能看到。');
  assert.equal(quoted(w, lines(text, 3)), '设定的数值在展示的输出里能看到。');
  // Characters are counted in the lines as they stand in the file, over their ends too, and not beyond the last of them.
  assert.equal(quoted(w, { ...lines(text, 2, 3), span: [0, 4] }), '展示之前');
  assert.equal(quoted(w, { ...lines(text, 2, 3), span: [7, 18] }), '定数值。\r\n设定的数值');
  assert.match(w.check(inSteps({ ...lines(text, 2), span: [0, 12] })).problems[0]!.message, /^span \[0, 12\] out of range \(0\.\.11\)$/);
});

test('a range missing from a specification names the citation problem without prescribing a rejected basis', () => {
  const w = world(SPEC), expect = { after: 2, op: 'number_after', min: 2, max: 6, text: '设定的数值', locator: lines(SPEC, 3) };
  const checked = w.check({ ...inSteps(), expects: [{ after: 2, ...judged }, expect] });
  assert.equal(checked.ok, false);
  assert.equal(checked.problems.length, 1);
  assert.doesNotMatch(checked.problems[0]!.message, /\bmodel_judgment\b/);
  assert.match(checked.problems[0]!.pointer, /expects\/1\/(locator|quote)/);
});

test('an invalid length placeholder identifies the particular draft check', () => {
  const w = world(SPEC);
  const result = w.check({ ...inSteps(), expects: [{ after: 2, ...judged }, { after: 2, text: '{{name}}', locator: lines(SPEC, 3) }] });
  assert.equal(result.problems[0]?.pointer, '/expects/1/text');
});

test('an older compacted quote expands only against the exact original held by the run', () => {
  const name = 'a'.repeat(32), spec = 'item ' + name, w = world(spec);
  const sent = w.sent({ ...inSteps(lines(spec, 1)), expects: [{ after: 2, ...judged }, { after: 2, locator: lines(spec, 1) }] });
  const earlier = JSON.parse(JSON.stringify(sent).replaceAll(spec, 'item {{name:32}}'));
  assert.deepEqual(w.check(earlier).problems, []);
  const wrong = JSON.parse(JSON.stringify(earlier).replaceAll('{{name:32}}', '{{name:31}}'));
  assert.equal(w.check(wrong).ok, false);
});

test('a finished plan that quotes a line with a word in double braces is handed in as it is: the words of a source are no length placeholder', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cc-plan-braces-')), file = join(root, '01.json');
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const line of ['模板把 {{name}} 换成虚拟服务的名字。', '每个 {{domain}} 有一段或几段。', '像 {{name:64}} 这样的名字原样保留。']) {
    // The second check has no text of its own, so it looks for the words of the line.
    const w = world(`# 概述\n${line}\n`), draft = { ...inSteps(lines(`# 概述\n${line}\n`, 2)), expects: [{ after: 2, ...judged }, { after: 2, locator: lines(`# 概述\n${line}\n`, 2) }] };
    assert.deepEqual(w.check(draft).problems, [], line);
    const sent = w.sent(draft), text = JSON.stringify(sent);
    assert.deepEqual([sent.slots.plan[0].data.steps[0].precondition_source.text, sent.slots.plan[0].data.expects[1].text], [line, line]);
    await writeFile(file, text);
    assert.deepEqual([await expandPlanFiles(root), await readFile(file, 'utf8'), w.check(sent).problems], [[], text, []], line);
  }
});

test('a plan that is larger than what the Hub takes for a check is refused at home, for the Hub would leave each check of it undecided', () => {
  const spec = '展示之前要先设定数值。\n'.repeat(30_000), w = world(spec), whole = (steps: number) => ({ ...inSteps(), steps: Array.from({ length: steps }, () => ({ ...call('demo show'), precondition_locator: { reference: cut(spec) } })), expects: [{ after: 1, ...judged }] });
  const room = Math.floor(DEFAULT_LIMITS.outputBytes / Buffer.byteLength(JSON.stringify(spec))), [fits, over] = [room - 1, room + 1].map((steps) => w.check(whole(steps)));
  assert.deepEqual([fits!.problems, over!.problems.map(({ code, pointer }) => [code, pointer])], [[], [['check_error', '']]]);
  const { message } = over!.problems[0]!;
  assertEnglish(message); assert.ok(message.includes(` the ${DEFAULT_LIMITS.outputBytes} that the Hub takes for a check`) && /line_range/.test(message), message);
});

test('the texts are those of the downloaded run, and a specification that the download has no bytes of is none that a plan can quote', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'cc-plan-specification-')), directory = join(root, 'plan-run'), file = join(root, 'plan.json'), w = world(SPEC, OTHER), { [sha(OTHER)]: withheld, ...here } = w.objects;
  t.after(() => rm(root, { recursive: true, force: true }));
  const check = async (plan: unknown): Promise<string[]> => { await writeFile(file, JSON.stringify(plan)); const { code, stdout } = await runCheckPlan(['--file', file, '--run', directory]), { ok, problems } = JSON.parse(stdout) as { ok: boolean; problems: Row[] }; assert.deepEqual([code, ok], problems.length ? [1, false] : [0, true]); return problems.map(({ message }) => message); };
  await writeDownload(directory, w.run, CATALOG, here);
  assert.deepEqual(await check(inSteps(lines(SPEC, 2))), []);
  assert.match((await check(inSteps(lines(OTHER, 2)))).join(), new RegExp(`^SOURCE_ABSENT: ${cut(OTHER)} names no text that this plan can quote\\. It can quote lines \\(line_range\\) of ${cut(SPEC)}, an entry`));
  await writeDownload(directory, w.run, CATALOG, { ...here, [sha(OTHER)]: withheld });
  assert.deepEqual(await check(inSteps(lines(OTHER, 2))), [], 'the answer that was kept is not one for the texts that are there now');
});
