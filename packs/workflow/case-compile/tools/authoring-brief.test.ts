import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { authoringBrief, canonicalPath, commandPath, inverseOf, nodeBlock, pairedSibling, parameterRows, planShell, policyOf, referencedPaths } from '../functions/authoring-brief.ts';
import { ENTRY_HEADING, knowledgeFiles } from '../functions/generated/skills/command-tools/command-check/knowledge-text.ts';
import * as authoringBriefTool from './authoring-brief.ts';
import { readBriefCommands, readKnowledge, writeBriefs } from './authoring-brief.ts';
import { readableLines } from '../functions/device-read-lines.ts';
import { neededShapes } from '../functions/sibling-reference.ts';

const RUN = 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', ROOT = 'a'.repeat(64), OTHER_ROOT = 'b'.repeat(64);
const digest = (seed: number) => seed.toString(16).padStart(2, '0').repeat(32);
let seed = 1;
type Row = { path: string; children: string[]; statements: Array<[string, string] | [string, string, Record<string, unknown>]> };
const rows: Row[] = [
  { path: '/', children: ['commands', 'manual'], statements: [] },
  { path: '/commands', children: ['widget', 'no', 'show'], statements: [] },
  { path: '/commands/widget', children: ['name', 'off', 'on', 'reset', 'sync'], statements: [] },
  { path: '/commands/widget/name', children: [], statements: [['definition', 'widget name <arg1:string> [<arg2:int 1..60="5">]\n  Add a widget\n  arg1: 合成参数说明'], ['definition', 'widget name <label> [interval]']] },
  { path: '/commands/widget/off', children: [], statements: [['definition', 'widget off']] },
  { path: '/commands/widget/on', children: [], statements: [['definition', 'widget on']] },
  { path: '/commands/widget/reset', children: [], statements: [['definition', 'widget reset']] },
  { path: '/commands/widget/sync', children: ['rollback', 'to'], statements: [] },
  { path: '/commands/widget/sync/rollback', children: [], statements: [['definition', 'widget sync rollback <arg1:string>']] },
  { path: '/commands/widget/sync/to', children: [], statements: [['definition', 'widget sync to <arg1:string>']] },
  { path: '/commands/no', children: ['widget'], statements: [] },
  { path: '/commands/no/widget', children: ['name'], statements: [] },
  { path: '/commands/no/widget/name', children: [], statements: [['definition', 'no widget name <arg1:string>']] },
  { path: '/commands/show', children: ['widget'], statements: [] },
  { path: '/commands/show/widget', children: [], statements: [['definition', 'show widget [<arg1:string="">]']] },
  { path: '/manual', children: ['guide'], statements: [] },
  { path: '/manual/guide', children: ['parameters', 'two words', 'whole chapter'], statements: [] },
  { path: '/manual/guide/parameters', children: [], statements: [
    ['behaviour', '| peer_name | 合成参数说明：特殊字符仅支持“._-”。 |', { form: 'table_row', parameter: { commands: ['widget sync to', 'widget sync rollback'], name: 'peer_name' } }],
    ['behaviour', '| mode | 合成参数说明：取值为 full 或 delta。 |', { form: 'table_row', parameter: { commands: ['widget sync to'], name: 'mode' } }],
    ['behaviour', '| 合成表头 | 不是参数行。 |', { form: 'table_row' }],
    ['behaviour', '| broken | 合成的不完整数据。 |', { form: 'table_row', parameter: { commands: [], name: 'broken' } }],
  ] },
  { path: '/manual/guide/two words', children: [], statements: [['behaviour', '合成手册句：部件默认关闭。']] },
  { path: '/manual/guide/whole chapter', children: [], statements: [['behaviour', '合成长章节。'.repeat(700)]] },
];
const child = (parent: string, name: string) => (parent === '/' ? '' : parent) + '/' + name;
const batch = () => {
  const nodes = rows.map((row) => ({
    path: row.path, reference: `tree:${ROOT}${row.path}`, name: row.path.split('/').at(-1), level: row.children.length ? 'branch' : 'leaf', digest: digest(seed++),
    children: row.children.map((name) => ({ name, path: child(row.path, name), digest: digest(seed++) })),
    entries: row.statements.map(([kind, statement, data], at) => ({ entry: digest(200 + at), kind, statement, reference: `tree:${ROOT}${row.path}@${digest(200 + at)}`, data: data ?? (kind === 'definition' ? { words: row.path.split('/').slice(2), signatures: [] } : {}) })),
  }));
  const head = { schema: 'run-knowledge@1', run: RUN, root: ROOT, composition: null, nodes: nodes.length, entries: nodes.reduce((sum, node) => sum + node.entries.length, 0) };
  return Buffer.from([head, ...nodes].map((line) => JSON.stringify(line)).join('\n') + '\n');
};
const POLICY = {
  schema: 'command-policy@1', confirmations: [], read_only: ['/commands/show'], inverse_alternatives: [['on', 'off']],
  inverse_rules: [{ source_prefix: '/commands', inverse_prefix: '/commands/no' }, { source_prefix: '/commands/no', inverse_prefix: '/commands' }, { source_prefix: '/commands/widget/sync/to', inverse_prefix: '/commands/widget/sync/rollback', leading_parameters: 1 }],
};
const entry = digest(99);
const ITEM = {
  id: 'doc-1:c-1',
  fields: {
    title: '合成用例', steps: [{ text: '合成步骤' }],
    expected_nodes: [{ reference: `src:${digest(8)}/kityminder@1/n/e-1`, text: '合成期望一' }, { reference: `src:${digest(8)}/kityminder@1/n/e-2`, text: '合成期望二', declaration: { kind: 'literal' } }],
    recomposition: {
      receipt: `rec:${digest(7)}`,
      record: {
        schema: 'recompose-record@2',
        test_case_identifier: { id: 'case-0001', node: 'n/1', source_ref: `src:${digest(8)}/kityminder@1/n/c-1` },
        test_objective: { text: '合成意图', quote_ref: `src:${digest(8)}/kityminder@1/n/c-1`, verbatim: true },
        traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: 'widget sync to peer-b', quote_ref: `src:${digest(8)}/kityminder@1/n/s-1` }, { id: 'a2', kind: 'action', text: '合成步骤，不是命令', quote_ref: `src:${digest(8)}/kityminder@1/n/s-2` }, { id: 'a3', kind: 'action', text: 'widget sync', quote_ref: `src:${digest(8)}/kityminder@1/n/s-3` }, { id: 'a4', kind: 'expectation', text: '合成期望一', quote_ref: `src:${digest(8)}/kityminder@1/n/e-1` }, { id: 'a5', kind: 'expectation', text: '合成期望二', quote_ref: `src:${digest(8)}/kityminder@1/n/e-2` }] },
        preconditions: [],
        test_inputs: {
          actions: [{
            atom_id: 'a2', text: '合成步骤，不是命令', quote_ref: `src:${digest(8)}/kityminder@1/n/s-2`,
            adaptation: {
              action: 'equivalent_form', adapted_text: '改写',
              commands: ['widget name "x" 9', 'widget on', 'widget reset'],
              equivalence_reason: `说明见 tree:${ROOT}/commands/show/widget@${entry} 一条`,
              equivalence_refs: [`tree:${ROOT}/commands/widget/name@${entry}`, `tree:${ROOT}/manual/guide/two%20words@${entry}`, `tree:${ROOT}/manual/guide/whole%20chapter`, `tree:${OTHER_ROOT}/commands/widget/off@${entry}`, `tree:${ROOT}/commands/widget/gone@${entry}`],
              load_bearing: false, conditions: [],
            },
            parameter_bindings: [],
          }],
        },
        expected_results: { statement: { text: '合成期望一', quote_ref: `src:${digest(8)}/kityminder@1/n/e-1`, verbatim: true }, method: null, slots: [{ slot_id: 'e1', atom_id: 'a4' }, { slot_id: 'e2', atom_id: 'a5' }] },
        postconditions: [], status: 'pass', open_issues: [],
      },
    },
  },
};

async function downloaded(items: unknown[], policy: unknown = POLICY): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'cc-brief-'));
  for (const { name, bytes } of knowledgeFiles(batch(), RUN).outputs) { await mkdir(dirname(join(directory, name)), { recursive: true }); await writeFile(join(directory, name), bytes); }
  await writeFile(join(directory, 'run.json'), JSON.stringify({ run: RUN, groups: [{ kind: 'other' }, { kind: 'case-compile', bed: 'bed-a' }], ...(policy === null ? {} : { command_policy: policy }) }));
  await mkdir(join(directory, 'items'));
  for (const [at, item] of items.entries()) await writeFile(join(directory, 'items', `${String(at).padStart(2, '0')}.json`), JSON.stringify(item));
  return directory;
}

test('the writer sees only calls for the original declaration or the admitted claim, never the other session', () => {
  const knowledge = { root: ROOT, nodes: new Map(), lines: new Map() };
  const declared = { segment: 'area-alpha', identity: 'writer-alpha' };
  const allowed = { ...declared, id: 'allowed-1', object: 'device', method: 'scoped' };
  const other = { ...allowed, identity: 'other-identity', id: 'forbidden-2' };
  const render = (fields: unknown) => authoringBrief({ ...ITEM, fields }, '00', knowledge, null, null, null, [allowed, other])!.text;
  const claim = { ...declared, quote: 'area-alpha writer-alpha', depth: 0 };
  const claimed = { ...ITEM.fields, path: [claim.quote], recomposition: { ...ITEM.fields.recomposition, record: { ...ITEM.fields.recomposition.record, execution_context: claim } } };
  for (const fields of [{ ...ITEM.fields, execution_context: declared }, claimed]) {
    const brief = render(fields);
    assert.ok(brief.includes(`· ${allowed.object}.${allowed.method}(context=${allowed.id})`));
    assert.ok(!brief.includes(other.identity) && !brief.includes(other.id));
  }
  for (const fields of [ITEM.fields, { ...claimed, execution_context: null }]) {
    const brief = render(fields);
    assert.ok(!brief.includes(allowed.id) && !brief.includes(other.id));
  }
});

// On 2026-12-23 the brief of a global case left out the service the case had to set up on the other device, and said that the precheck looks for it. The managed calls were one line of 14,000 characters.
test('a case in the global scope is told of the service it sets up on the other device, and what each criterion takes once', () => {
  const session = (object: string) => ({ id: `${object}.global`, object, method: 'managed', segment: null, identity: 'keeper' }), sessions = [session('seat0'), session('seat1')];
  const rule = { id: 'small@1', minimum: '20260101-1', resource: 'web-small', equals: { bytes: 18, sha256: 'a'.repeat(64) }, ranges: {}, reject_when: { timed_out: true } };
  const certification = { methods: sessions.map((one) => ({ object: one.object, method: one.method, minimum: '20260101-1', parameters: { cmd: '1', context: '1' }, contexts: { [one.id]: '1' }, observations: [rule] })) } as unknown as Parameters<typeof authoringBrief>[7];
  const claim = { segment: null, identity: { from_plan: true }, quote: '合成：全局', depth: 0 };
  const fields = { ...ITEM.fields, path: [claim.quote], recomposition: { ...ITEM.fields.recomposition, record: { ...ITEM.fields.recomposition.record, execution_context: claim } } };
  const text = authoringBrief({ ...ITEM, fields }, '00', { root: ROOT, nodes: new Map(), lines: new Map() }, null, null, null, sessions, certification, [{ name: 'web-small', application: 'https', host: 'dut1', ip: '192.0.2.71', proto: 'tcp', port: 443, authentication: false }], {
    responderServices: [{ name: 'web-small', host: 'dut1', target_addresses: ['192.0.2.71', '192.0.2.72'], temporary_tls_endpoint: true }], seats: [{ object: 'seat0', device: 'dut0', ordinal: 0 }, { object: 'seat1', device: 'dut1', ordinal: 1 }] })!.text;
  assert.match(text, /service web-small: hosted on device dut1 \(seat seat1; address 192\.0\.2\.71, 192\.0\.2\.72.*\); set up by this plan/);
  assert.match(text, /· seat0\.managed\(context=seat0\.global\).*criteria small@1\n/);
  assert.equal(text.split('· small@1 (service web-small): it passes only when bytes is 18, sha256 is aaaaaaaaaaaa..., and not when timed_out is true').length, 2);
});

test('the tree paths a record references are read off its strings: whole references, and ones written with their entry inside a sentence', () => {
  assert.deepEqual(referencedPaths(ITEM.fields.recomposition, ROOT).sort(), ['/commands/show/widget', '/commands/widget/gone', '/commands/widget/name', '/manual/guide/two%20words', '/manual/guide/whole%20chapter']);
  assert.deepEqual(referencedPaths(ITEM.fields.recomposition, OTHER_ROOT), ['/commands/widget/off'], 'another root is another tree');
  assert.deepEqual(referencedPaths({ note: `提到 tree:${ROOT}/commands/widget/on 但没有写条目` }, ROOT), [], 'a path inside a sentence ends nowhere without its entry');
  assert.equal(canonicalPath('/manual/guide/two words'), canonicalPath('/manual/guide/two%20words'), 'the text files and the references spell one node two ways');
  assert.notEqual(canonicalPath('/manual/a%2Fb'), canonicalPath('/manual/a/b'), 'a slash inside a name is not a level');
});

test('a command line names the node its words lead to; a branch, a sentence and an unknown word name none', async () => {
  const knowledge = (await readKnowledge(await downloaded([])))!;
  assert.equal(commandPath(knowledge, 'widget name "x" 9'), '/commands/widget/name');
  assert.equal(commandPath(knowledge, '  show widget'), '/commands/show/widget');
  assert.equal(commandPath(knowledge, 'widget sync'), null, 'a node that defines nothing');
  assert.equal(commandPath(knowledge, '合成步骤，不是命令'), null);
  assert.equal(commandPath(knowledge, 'gadget on'), null);
});

test('the inverse is the product’s: a declared pair of sibling words first, else the rule with the longest prefix', async () => {
  const knowledge = (await readKnowledge(await downloaded([])))!, policy = policyOf(POLICY)!;
  assert.equal(pairedSibling(policy, knowledge, '/commands/widget/on')?.node.path, '/commands/widget/off');
  assert.equal(pairedSibling(policy, knowledge, '/commands/widget/name'), null);
  assert.deepEqual(inverseOf(policy, '/commands/widget/name'), { path: '/commands/no/widget/name', rule: { source_prefix: '/commands', inverse_prefix: '/commands/no' } });
  assert.deepEqual(inverseOf(policy, '/commands/no/widget/name')?.path, '/commands/widget/name');
  assert.deepEqual(inverseOf(policy, '/commands/widget/sync/to'), { path: '/commands/widget/sync/rollback', rule: { source_prefix: '/commands/widget/sync/to', inverse_prefix: '/commands/widget/sync/rollback', leading_parameters: 1 } });
  assert.equal(inverseOf({ ...policy, inverse_rules: [...policy.inverse_rules, { source_prefix: '/commands', inverse_prefix: '/commands/undo' }] }, '/commands/widget/name'), null, 'two rules of the same prefix decide nothing');
  assert.equal(policyOf({ schema: 'something-else' }), null);
});

test('a brief holds the commands the record names with their entries word for word, the declared inverse, the read-only form and the siblings', async () => {
  const directory = await downloaded([ITEM]);
  const knowledge = (await readKnowledge(directory))!;
  const brief = authoringBrief(ITEM, '00', knowledge, policyOf(POLICY))!;
  assert.deepEqual(brief.commands, ['/commands/show/widget', '/commands/widget/name', '/commands/widget/on', '/commands/widget/reset', '/commands/widget/sync/to']);
  assert.deepEqual(brief.others, ['/manual/guide/two%20words', '/manual/guide/whole%20chapter']);
  assert.deepEqual(brief.missing, ['/commands/widget/gone']);
  const text = brief.text;
  // The owner's answer of 2026-12-20 (item 8): the brief says nothing of a position the product declares as a credential.
  const withCred = authoringBrief(ITEM, '00', knowledge, policyOf({ ...POLICY, credentials: [{ command_prefix: '/commands/widget/name', parameter: 1, source: 'synthetic manual' }] }))!;
  assert.equal(withCred.text, text);
  assert.match(text, /^# Authoring Brief 00: 合成用例\n/);
  assert.match(text, /sentences the recomposition model wrote/);
  assert.ok(text.includes(`Item doc-1:c-1; locked root ${ROOT}.`));
  assert.ok(text.includes('read-only prefixes /commands/show; mutually inverse pairs on/off. Undo precedence:'));
  const commands = await readFile(join(directory, 'knowledge', 'commands.txt'), 'utf8');
  const block = nodeBlock(knowledge.nodes.get('/commands/widget/name')!).join('\n');
  assert.ok(commands.includes(block + '\n\n') && text.includes('### widget name\n' + block + '\n'));
  assert.ok(text.includes(`### widget name\n${block}\nUndo (Product rule /commands -> /commands/no):\n# /commands/no/widget/name\n${ENTRY_HEADING}tree:${ROOT}/commands/no/widget/name@${digest(200)}\nno widget name <arg1:string>\n`));
  assert.ok(text.includes('Read-only command under prefix /commands/show:\n(entries for /commands/show/widget already shown above)\n'), 'the words end one level up, at a command; shown once');
  assert.match(text, /Sibling commands \(4 more under \/commands\/widget; query with cmd-lookup\.ts --heads 'widget'\):\n· widget off\n· widget on\n· widget reset\n· widget sync \.\.\. \(2 child node\(s\)\)\n/);
  assert.ok(text.includes(`### widget on\n# /commands/widget/on\n${ENTRY_HEADING}tree:${ROOT}/commands/widget/on@${digest(200)}\nwidget on\n`));
  assert.ok(text.includes(`Undo (Product-declared mutually inverse pair on/off: sibling command):\n# /commands/widget/off\n${ENTRY_HEADING}tree:${ROOT}/commands/widget/off@${digest(200)}\nwidget off\n`), 'the declared pair comes before the prefix rule');
  assert.ok(text.includes('Undo (Product rule /commands -> /commands/no):\nComputed undo path /commands/no/widget/reset is not in the locked command tree.\n'));
  assert.ok(text.includes(`Undo (Product rule /commands/widget/sync/to -> /commands/widget/sync/rollback, carrying the first 1 parameter(s)):\n# /commands/widget/sync/rollback\n${ENTRY_HEADING}tree:${ROOT}/commands/widget/sync/rollback@${digest(200)}\nwidget sync rollback <arg1:string>\n`));
  assert.ok(text.includes(`### show widget\n# /commands/show/widget\n${ENTRY_HEADING}tree:${ROOT}/commands/show/widget@${digest(200)}\nshow widget [<arg1:string="">]\n`));
  assert.ok(text.includes('Command is under a product-declared read-only prefix.'));
  assert.ok(!text.includes('/commands/widget/off@' + entry) && !text.includes(OTHER_ROOT), 'nothing of another root');
  assert.match(text, new RegExp(`## Other nodes cited by recomposition \\(2\\)\\n\\nPre-selected excerpt \\(locked knowledge-tree reference\\):\\n# \\/manual\\/guide\\/two words\\n${ENTRY_HEADING.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}tree:a{64}\\/manual\\/guide\\/two words@[0-9a-f]{64}\\n合成手册句：部件默认关闭。\\n`));
  assert.match(text, /# \/manual\/guide\/whole chapter\n\(not printed here; cmd-lookup\.ts --node '\/manual\/guide\/whole chapter' prints it\)\n/);
  assert.ok(!text.includes('到 knowledge/ 里搜') && !text.includes('knowledge/manual.txt 第') && !text.includes('knowledge/commands.txt 第'));
  assert.doesNotMatch(text, /instead of (?:reading|searching)/, 'the task of a writer says where the manual is, for him to read');
  assert.ok(text.includes('## Cited paths absent from locked root\n- /commands/widget/gone\n\n## Plan file shell for this test case\n'));
});

test('a brief lists under a command the manual rows that state its parameters, word for word with their references', async () => {
  const directory = await downloaded([ITEM]);
  const knowledge = (await readKnowledge(directory))!;
  assert.deepEqual([...knowledge.parameters!.keys()].sort(), ['widget sync rollback', 'widget sync to'], 'by the words of each command form a row names; a row without a whole statement names none');
  assert.deepEqual(parameterRows(knowledge.nodes.values()).get('widget sync rollback')!.map((row) => row.name), ['peer_name']);
  const text = authoringBrief(ITEM, '00', knowledge, policyOf(POLICY))!.text;
  assert.match(text, /parameter bounds and value_domains, verbatim manual parameter descriptions, product-declared undo rules/);
  const block = nodeBlock(knowledge.nodes.get('/commands/widget/sync/to')!).join('\n');
  assert.ok(text.includes([
    '### widget sync to', block,
    'Manual parameter descriptions (2 line(s), verbatim):',
    `${ENTRY_HEADING}tree:${ROOT}/manual/guide/parameters@${digest(200)}`, '| peer_name | 合成参数说明：特殊字符仅支持“._-”。 |',
    `${ENTRY_HEADING}tree:${ROOT}/manual/guide/parameters@${digest(201)}`, '| mode | 合成参数说明：取值为 full 或 delta。 |',
    'Undo (Product rule /commands/widget/sync/to -> /commands/widget/sync/rollback, carrying the first 1 parameter(s)):',
  ].join('\n') + '\n'), text);
  assert.ok(!text.includes('不是参数行') && !text.includes('不完整数据'), 'only rows that state a parameter of a command the brief lists');
  const on = text.slice(text.indexOf('### widget on\n'));
  assert.ok(!on.slice(0, on.indexOf('\n### ', 1)).includes('Manual parameter descriptions'), 'a command whose parameters no row states gets no such list');
});

// The import had linked 46 rows of one manual to the command of an earlier heading, and briefs showed them there.
test('a brief gives a row of the manual to the command of the heading above it, a repeated one once, and says of a text below a heading that is not in the tree that its command is not certain', async () => {
  const directory = await downloaded([ITEM]), file = join(directory, 'knowledge', 'nodes.jsonl'), [head, ...nodes] = (await readFile(file, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  const node = (path: string) => nodes.find((one: { path: string }) => one.path === path);
  for (const words of [['widget', 'on'], ['widget', 'sync', 'to']]) node(`/commands/${words.join('/')}`).entries[0].data = { words, signatures: [{ id: '1', params: [{ name: 'mode', type: 'string' }] }] };
  const texts: Array<[number, string, Record<string, unknown>?]> = [[1, '**widget on** *<mode>*'], [3, '| mode | 合成参数说明：取值为 slow。 |', { form: 'table_row', parameter: { commands: ['widget sync to'], name: 'mode' } }], [5, '**widget gone** *<name>*'], [7, '合成说明：这条命令装入部件。'],
    [9, '**widget on** *[mode]*'], [11, '| mode | 合成参数说明：取值为 slow。 |', { form: 'table_row', parameter: { commands: ['widget sync to'], name: 'mode' } }]];
  node('/manual/guide/two words').entries = texts.map(([line, statement, data]) => ({ entry: digest(220 + line), kind: 'behaviour', statement, reference: `tree:${ROOT}/manual/guide/two words@${digest(220 + line)}`, fragments: [`src:${digest(9)}/text@1/l/${line}`], data: { form: 'text', section_path: ['two words'], ...data } }));
  await writeFile(file, [head, ...nodes].map((line) => JSON.stringify(line)).join('\n') + '\n');
  const knowledge = (await readKnowledge(directory))!, text = authoringBrief(ITEM, '00', knowledge, policyOf(POLICY))!.text;
  assert.deepEqual(knowledge.parameters!.get('widget on')?.map((one) => one.statement), [texts[1]![1]]);
  const on = text.slice(text.indexOf('### widget on\n'));
  assert.ok(on.slice(0, on.indexOf('\n### ', 1)).includes(`Manual parameter descriptions (1 line(s), verbatim):\n${ENTRY_HEADING}tree:${ROOT}/manual/guide/two words@${digest(223)}`), on.slice(0, 600));
  assert.ok(text.includes(`@${digest(227)}  src ${digest(9).slice(0, 12)} line 7  command not certain: the heading "widget gone" is no command of the tree\n${texts[3]![1]}\n`), text.slice(text.indexOf('## Other nodes')));
});

test('the brief ends with the shell of the draft: the format a writer hands in, the item and the expected results filled in, and no field that the program writes', async () => {
  const knowledge = (await readKnowledge(await downloaded([])))!;
  const shell = planShell(ITEM)!;
  assert.deepEqual(shell, {
    schema: 'plan-ir@1', item: 'doc-1:c-1', handling: 'handled', text: '', address_bindings: {}, cleanup_mode: 'auto', steps: [],
    expects: [{ locator: { reference: `src:${digest(8)}/kityminder@1/n/e-1` } }, { locator: { reference: `src:${digest(8)}/kityminder@1/n/e-2` } }],
  });
  const schema = JSON.parse(readFileSync(new URL('../../../skill/command-tools/functions/modules/plan-lowering/plan-ir.schema.json', import.meta.url), 'utf8'));
  for (const key of Object.keys(shell)) assert.ok(Object.hasOwn(schema.properties, key), key);
  const text = authoringBrief(ITEM, '00', knowledge, policyOf(POLICY), 'bed-a')!.text;
  assert.ok(text.endsWith('\n```json\n' + JSON.stringify(shell, null, 2) + '\n```\n'));
  assert.match(text, /## Plan file shell for this test case\n\nOne JSON file per item: a draft in the format plan-ir@1 /);
  assert.ok(text.includes('(1 "合成期望一", 2 "合成期望二")') && text.includes('the test environment bed-a'), text.slice(text.indexOf('## Plan file shell')));
  for (const lowered of ['"slots"', '"bucket"', '"recomposition"', '"replacements"', '"quotes"', 'slot_bindings']) assert.ok(!text.slice(text.indexOf('## Plan file shell')).includes(lowered), lowered);
  // A cell with two sentences has two expected results, and only their ids tell them apart: an entry with the reference of the cell is refused.
  const cell = `src:${digest(8)}/kityminder@1/n/e-1`, two = structuredClone(ITEM) as any;
  two.fields.expected_nodes[0].text = '1.合成期望甲\n2.合成期望乙'; two.fields.source_atoms = [{ id: 'a4', kind: 'expectation', reference: cell, text: '1.合成期望甲\n' }, { id: 'a5', kind: 'expectation', reference: cell, text: '2.合成期望乙' }];
  assert.deepEqual(planShell(two)!.expects, [{ locator: { atom_id: 'a4' } }, { locator: { atom_id: 'a5' } }, { locator: { reference: `src:${digest(8)}/kityminder@1/n/e-2` } }]);
  assert.ok(authoringBrief(two, '00', knowledge, policyOf(POLICY), 'bed-a')!.text.includes('(1 "1.合成期望甲\\n", 2 "2.合成期望乙", 3 "合成期望二")'));
  assert.deepEqual(planShell(ITEM, true)!.expects, [], 'where the managed calls carry the criteria, the program binds the expected results');
  assert.equal(planShell({ fields: {} }), null, 'an item without an id has no file to name');
});

test('without a declared policy no inverse is stated; without a record there is no brief; siblings cap at 8 with cmd-lookup guidance', async () => {
  const knowledge = (await readKnowledge(await downloaded([])))!;
  const plain = authoringBrief(ITEM, '00', knowledge, null)!;
  assert.ok(plain.text.includes('run.json has no product command_policy; undo rules and read-only forms are omitted below.'));
  assert.ok(!plain.text.includes('Undo (') && !plain.text.includes('Read-only command under prefix /commands/show'));
  assert.equal(authoringBrief({ id: 'doc-1:c-2', fields: { title: '没有重组记录' } }, '01', knowledge, policyOf(POLICY)), null);
  const none = authoringBrief({ id: 'doc-1:c-3', fields: { title: '没有点到命令', recomposition: { record: { schema: 'recompose-record@2', test_case_identifier: { id: 'doc-1:c-3' }, traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: '合成步骤' }] }, test_inputs: { actions: [] }, preconditions: [], open_issues: [] } } } }, '02', knowledge, policyOf(POLICY))!;
  assert.ok(none.text.includes("## Commands cited by recomposition (0)\n\nRecomposition cited no command-tree entries; cmd-lookup.ts --heads '<prefix>' and --param '<command words>' give the syntax."));
  const wide = structuredClone(knowledge), parent = wide.nodes.get('/commands/widget')!;
  for (let at = 0; at < 10; at++) { const path = `/commands/widget/extra${at}`; parent.children.push({ name: `extra${at}`, path }); wide.nodes.set(path, { path, children: [], entries: [{ kind: 'definition', statement: `widget extra${at}`, reference: `tree:${ROOT}${path}@${entry}` }] }); }
  assert.match(authoringBrief(ITEM, '00', wide, policyOf(POLICY))!.text, /Sibling commands \(14 more under \/commands\/widget; query with cmd-lookup\.ts --heads 'widget'\):\n(?:· [^\n]+\n){8}\(6 more omitted; list with --heads\)\n/);
});

test('T6 narrow retrieval & 0-hit regression: catalog-selection + value_domains inject bounds/refs, so that a compile-writer has them without a grep', async () => {
  const { renderAgentDefinition, SUBAGENT_ROLES } = await import('../functions/subagent-roles.ts');
  const { writeTaskBrief } = await import('./task-brief.ts');
  const { main: cmdLookupMain } = await import('../../../skill/command-tools/tools/cmd-lookup.ts');
  const { buildSingleCaseStructuredBrief, loadRunStructuredContext } = authoringBriefTool;
  const directory = await downloaded([ITEM]);
  const nodesLines = (await readFile(join(directory, 'knowledge', 'nodes.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  nodesLines.find((n: any) => n.path === '/commands/widget/sync/to').entries[0].data = { words: ['widget', 'sync', 'to'], signatures: [{ id: '1', params: [{ name: 'peer_name', type: 'string', minLength: 1, maxLength: 32 }] }] };
  await writeFile(join(directory, 'knowledge', 'nodes.jsonl'), nodesLines.map((n: any) => JSON.stringify(n)).join('\n') + '\n');
  const runJson = JSON.parse(await readFile(join(directory, 'run.json'), 'utf8'));
  const domainRef = `tree:${ROOT}/manual/guide/parameters@${digest(200)}`, row = '| peer_name | 合成参数说明：特殊字符仅支持“._-”。 |';
  Object.assign(runJson, { run: nodesLines[0].run ?? 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', root: nodesLines[0].root ?? ROOT, value_domains: [{ commands: ['widget sync to'], parameter: 'peer_name', reference: domainRef, row, rules: [{ kind: 'allowed_specials', characters: ['.', '_', '-'], quote: row }] }] });
  await writeFile(join(directory, 'run.json'), JSON.stringify(runJson));
  await writeFile(join(directory, 'scope.md'), '# 使用者原话\n全部用例。\n');
  assert.equal((await writeBriefs(directory)).briefs, 1);
  const briefMd = await readFile(join(directory, 'briefs', '00.md'), 'utf8');
  assert.ok(briefMd.includes('Parameter bounds: peer_name(string: length 1..32)') && briefMd.includes('Manual value constraints (value_domains, 1):') && briefMd.includes(domainRef));
  const compiled = buildSingleCaseStructuredBrief({ ctx: (await loadRunStructuredContext(directory))!, item: ITEM, index: '00', round: 1 })!;
  assert.ok(!('local_corpus' in compiled.materials.commands_and_manual) && compiled.materials.commands_and_manual.named_commands.find((c) => c.words === 'widget sync to')?.value_domains?.[0]?.reference === domainRef);

  const role = SUBAGENT_ROLES.find((r) => r.key === 'plan')!, writerTools = new Set(role.tools);
  // The writer looks a section of the manual up by the command that its task prints.
  assert.ok(!/knowledge\/(?:manual|commands)\.txt/.test(renderAgentDefinition(role)));
  const recordedCalls: Array<{ tool: string; target?: string }> = [];
  const callWriterTool = async (tool: string, args: Record<string, string>) => {
    assert.ok(writerTools.has(tool));
    recordedCalls.push({ tool, target: args.file_path ?? args.command });
    if (tool === 'read_file') { assert.ok(!/knowledge\/(?:manual|commands)\.txt$/.test(args.file_path!)); return readFile(join(directory, args.file_path!), 'utf8'); }
    if (tool === 'execute') {
      let stdout = '', stderr = '';
      assert.equal(await cmdLookupMain(['--run', '.', '--param', 'widget sync to', '--json'], { cwd: directory, out: (s) => { stdout += s; }, err: (s) => { stderr += s; } }), 0, stderr);
      assert.ok(JSON.parse(stdout).references.some((r: { reference: string; kind: string }) => r.reference === domainRef && r.kind === 'value_domain'));
      return stdout;
    }
    if (tool === 'write_file') { await mkdir(join(directory, 'plans'), { recursive: true }); await writeFile(join(directory, args.file_path!), args.content!); }
    return '';
  };
  await writeTaskBrief({ role: '脚本编写', caseRef: 'doc-1:c-1', briefPath: 'briefs/00.md', outPath: 'plans/00.json', taskFilePath: 'tasks/00.md', runDir: directory, scopePath: 'scope.md', cwd: directory });
  await callWriterTool('read_file', { file_path: 'tasks/00.md' });
  await callWriterTool('read_file', { file_path: 'briefs/00.md' });
  await callWriterTool('execute', { command: 'cmd-lookup.ts --param widget sync to' });
  await callWriterTool('write_file', { file_path: 'plans/00.json', content: JSON.stringify(planShell(ITEM)) });
  assert.equal(recordedCalls.filter((c) => c.tool === 'grep').length, 0);
  assert.equal(recordedCalls.filter((c) => c.tool === 'read_file' && /knowledge\/(?:manual|commands)\.txt/.test(c.target ?? '')).length, 0);
});

test('the tool writes one brief per item that carries a record, beside items/ and knowledge/, and never overwrites one', async () => {
  const directory = await downloaded([ITEM, { id: 'doc-1:c-2', fields: { title: '没有重组记录' } }]);
  assert.deepEqual(await writeBriefs(directory), { briefs: 1, kept: 0, without_record: 1 });
  assert.deepEqual(await readdir(join(directory, 'briefs')), ['00.commands.json', '00.md']);
  const first = await readFile(join(directory, 'briefs', '00.md'), 'utf8');
  assert.deepEqual(await readdir(join(directory, 'records')), ['00.json']);
  const kept = JSON.parse(await readFile(join(directory, 'records', '00.json'), 'utf8'));
  assert.equal(typeof kept.receipt, 'string');
  assert.ok(kept.record && typeof kept.record === 'object');
  assert.match(first, /Full recomposition record is in records\/00\.json/);
  assert.match(first, /don't read late\.json/);
  assert.match(first, /expand deterministically/);
  assert.equal(first, authoringBrief(ITEM, '00', (await readKnowledge(directory))!, policyOf(POLICY), 'bed-a')!.text, 'the policy and the bed are the run record’s');
  await writeFile(join(directory, 'briefs', '00.md'), '写手自己的批注');
  assert.deepEqual(await writeBriefs(directory), { briefs: 0, kept: 1, without_record: 1 });
  assert.equal(await readFile(join(directory, 'briefs', '00.md'), 'utf8'), '写手自己的批注', 'left as it is');
  assert.equal('main' in authoringBriefTool, false);
  const originals = { run: RUN, items: [ITEM] };
  await writeFile(join(directory, 'run.json'), JSON.stringify(originals));
  await writeFile(join(directory, 'items', '00.json'), JSON.stringify({ ...ITEM, late: { recomposition: { record: { execution_context: { identity: 'other' } } } } }));
  await assert.rejects(writeBriefs(directory, { indices: ['00'] }), { category: 'invalid_parameters' });
});

test('a run that brought no knowledge root gets no briefs and no briefs directory', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cc-brief-'));
  await mkdir(join(directory, 'items')); await writeFile(join(directory, 'items', '00.json'), JSON.stringify(ITEM)); await writeFile(join(directory, 'run.json'), '{}');
  assert.deepEqual(await writeBriefs(directory), { briefs: 0, kept: 0, without_record: 0 });
  assert.deepEqual((await readdir(directory)).sort(), ['items', 'run.json']);
});

test('authoringBrief and writeBriefs disclose what the executor clears and say that the program writes every other undo', async () => {
  const { CONTRACT_DOC } = await import('../functions/test-support.ts');
  const { parseRuntimeContract, runtimeDigest } = await import('../functions/runtime-contract.ts');
  const directory = await downloaded([ITEM]);
  const demoNode = { path: '/commands/demo', children: [{ name: 'save', path: '/commands/demo/save' }], entries: [] };
  const saveNode = { path: '/commands/demo/save', children: [], entries: [{ kind: 'definition', statement: 'demo save', reference: `tree:${ROOT}/commands/demo/save@` + 'e'.repeat(64) }] };
  const knowledge = (await readKnowledge(directory))!;
  knowledge.nodes.get('/commands')!.children.push({ name: 'demo', path: '/commands/demo' });
  knowledge.nodes.set('/commands/demo', demoNode);
  knowledge.nodes.set('/commands/demo/save', saveNode);
  const saveItem = {
    id: 'doc-1:c-save',
    fields: {
      title: '运行器收尾命令披露',
      recomposition: { receipt: 'rec:save', record: { schema: 'recompose-record@2', traceability: { source_atoms: [] }, test_inputs: { actions: [{ atom_id: 'a1', adaptation: { commands: ['demo save', 'widget health pool1 1'] } }] }, preconditions: [], open_issues: [] } },
    },
  };
  const contractDoc = structuredClone(CONTRACT_DOC) as Record<string, any>;
  contractDoc.cleanup = {
    source: 'lib/demo/clear.py',
    sha256: 'e'.repeat(64),
    objects: ['widget-seat'],
    order: { rule_match: 'first_hit', tail: ['demo save'], before: [['clear a', 'clear b']] },
    rules: [{ prefixes: ['demo save'], clears: ['demo save'], line: 120 }],
  };
  contractDoc.contract_sha256 = runtimeDigest(contractDoc);
  await writeFile(join(directory, 'sources.json'), JSON.stringify([{ slot: 'contract', file: 'contract.json' }]));
  await writeFile(join(directory, 'contract.json'), JSON.stringify(contractDoc));
  await writeFile(join(directory, 'items', '00.json'), JSON.stringify(saveItem));
  const rawNodes = (await readFile(join(directory, 'knowledge', 'nodes.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  const cmdsRoot = rawNodes.find((n: any) => n.path === '/commands');
  cmdsRoot.children.push({ name: 'demo', path: '/commands/demo' });
  await writeFile(join(directory, 'knowledge', 'nodes.jsonl'), [...rawNodes, demoNode, saveNode].map((n) => JSON.stringify(n)).join('\n') + '\n');
  const parsed = parseRuntimeContract(contractDoc);
  assert.ok(parsed.ok && parsed.contract.cleanup);
  const withPolicy = authoringBrief(saveItem, '00', knowledge, policyOf(POLICY), 'bed-a', parsed.contract.cleanup)!;
  assert.match(withPolicy.text, /Executor auto-cleanup \(lib\/demo\/clear\.py@eeeeeeeeeeee\): for cleanup objects widget-seat, before case 2\+ and on workbook close/);
  assert.match(withPolicy.text, /tail actions run last: demo save/);
  assert.match(withPolicy.text, /also cleared by the executor \(cleanup objects widget-seat match rule 1 \(lib\/demo\/clear\.py line 120\), prefix "demo save", triggers "demo save", runs in tail stage\): on those objects the program writes its undo only where a parameter takes one value of a mutually inverse pair/);
  const noRulePolicy = { schema: 'command-policy@1' as const, read_only: [], inverse_rules: [], inverse_alternatives: [] };
  const withoutInverse = authoringBrief(saveItem, '00', knowledge, policyOf(noRulePolicy), 'bed-a', parsed.contract.cleanup)!;
  assert.match(withoutInverse.text, /Cleared by the executor: cleanup objects widget-seat match rule 1 \(lib\/demo\/clear\.py line 120\), prefix "demo save", triggers "demo save", runs in tail stage; it needs no undo\. /);
  assert.doesNotMatch(withoutInverse.text, /### demo save[\s\S]*No unique product-declared undo rule/);
  assert.deepEqual(await writeBriefs(directory), { briefs: 1, kept: 0, without_record: 0 });
  const written = await readFile(join(directory, 'briefs', '00.md'), 'utf8');
  assert.match(written, /Executor auto-cleanup \(lib\/demo\/clear\.py@eeeeeeeeeeee\)/);
  assert.match(written, /The program writes the undo of every other state-changing device command, .*; a draft has no cleanup field\./);
  for (const brief of [withPolicy.text, withoutInverse.text, written]) assert.ok(!brief.includes('cleanup:true'), 'a draft has no such field');
  // What the contract never sends is asked for no undo, in either form of the brief.
  contractDoc.destructive = { source: 'lib/demo/never.py', sha256: 'e'.repeat(64), exact: ['/commands/demo/save'], prefixes: [], segments: [] };
  contractDoc.contract_sha256 = runtimeDigest(contractDoc);
  await writeFile(join(directory, 'contract.json'), JSON.stringify(contractDoc)); await rm(join(directory, 'briefs'), { recursive: true });
  assert.deepEqual(await writeBriefs(directory), { briefs: 1, kept: 0, without_record: 0 });
  assert.match(await readFile(join(directory, 'briefs', '00.md'), 'utf8'), /### demo save\n[\s\S]*?\nthe contract declares the command destructive: it is not sent, and a plan with it is refused\n/);
  const { buildSingleCaseStructuredBrief, loadRunStructuredContext } = await import('./authoring-brief.ts'), ctx = (await loadRunStructuredContext(directory))!;
  assert.deepEqual(buildSingleCaseStructuredBrief({ ctx, item: saveItem, index: '00', round: 1 })!.materials.commands_and_manual.named_commands.find((one) => one.words === 'demo save')!.inverse.kind, 'never_sent');
});

test('both writer brief formats retain declared paired inverses despite automatic runner clearing',async()=>{
 const directory=await downloaded([ITEM]),knowledge=(await readKnowledge(directory))!,policy=policyOf(POLICY)!;
 const {buildCompileBrief}=await import('../functions/authoring-brief.ts');
 const runner={source:'fixture/clear',sha256:'e'.repeat(64),objects:['widget-seat'],pinned:false,rules:[{prefixes:['widget'],clears:['clear widget all'],line:7}]};
 const text=authoringBrief(ITEM,'00',knowledge,policy,'bed-a',runner)!.text;
 assert.ok(text.includes('the program writes this undo too, before the executor clears')&&!text.includes('cleanup:true'));
 const brief=buildCompileBrief({item:ITEM,index:'00',knowledge,policy,runnerCleanup:runner})!;
 const detail=brief.materials.commands_and_manual.named_commands.find(command=>command.path==='/commands/widget/on')!.inverse;
 assert.equal(detail.kind,'paired_sibling');assert.match(detail.detail,/the program writes this undo too, before the executor clears/);assert.doesNotMatch(detail.detail,/cleanup:true/);
 assert.ok(detail.node_block.join('\n').includes('widget off'));
});

test('writeBriefs supports on-demand indices and skips loading knowledge when every requested brief is already kept or lacks a record', async () => {
  const second = { ...ITEM, id: 'doc-1:c-2', fields: { ...ITEM.fields, title: '第二条' } };
  const directory = await downloaded([ITEM, second]);
  assert.deepEqual(await writeBriefs(directory, { indices: ['01'] }), { briefs: 1, kept: 0, without_record: 0 });
  assert.deepEqual(await readdir(join(directory, 'briefs')), ['01.commands.json', '01.md']);

  await writeFile(join(directory, 'knowledge', 'nodes.jsonl'), '{corrupted');
  assert.deepEqual(await writeBriefs(directory, { indices: ['01'] }), { briefs: 0, kept: 1, without_record: 0 }, 'knowledge is not parsed when all target briefs exist');
  assert.deepEqual(await writeBriefs(directory, { indices: [] }), { briefs: 0, kept: 0, without_record: 0 });
});

test('readKnowledge, knowledgeFiles and writeBriefs tolerate UTF-8 BOM and Windows CRLF', async () => {
  const crlfBytes = Buffer.from(`\uFEFF${batch().toString('utf8').replace(/\r?\n/g, '\r\n')}`);
  const built = knowledgeFiles(crlfBytes, RUN);
  assert.ok(built.knowledge.nodes > 0 && built.outputs.length > 0);
  const directory = await downloaded([ITEM]);
  try {
    const nodesPath = join(directory, 'knowledge', 'nodes.jsonl');
    await writeFile(nodesPath, crlfBytes);
    for (const file of (await readdir(join(directory, 'knowledge'))).filter((name) => name.endsWith('.txt'))) {
      const p = join(directory, 'knowledge', file);
      await writeFile(p, `\uFEFF${(await readFile(p, 'utf8')).replace(/\r?\n/g, '\r\n')}`);
    }
    const knowledge = (await readKnowledge(directory))!;
    assert.ok(knowledge.nodes.has('/commands/widget/on'));
    assert.ok(knowledge.lines.has('/commands/widget/on'));
    assert.deepEqual(await writeBriefs(directory), { briefs: 1, kept: 0, without_record: 0 });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('the commands a brief cites are handed over beside it as data, the words of its headings in their order; a brief with no such file cites none', async () => {
  const directory = await downloaded([ITEM]);
  assert.equal((await writeBriefs(directory)).briefs, 1);
  const cited = await readBriefCommands(directory, '00');
  assert.deepEqual(cited, ['show widget', 'widget name', 'widget on', 'widget reset', 'widget sync to']);
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'briefs', '00.commands.json'), 'utf8')), { schema: 'brief-commands@1', commands: cited });
  assert.deepEqual(await readBriefCommands(directory, '01'), [], 'a brief written before the file existed');
  await writeFile(join(directory, 'briefs', '01.commands.json'), '{"schema":"something-else@1","commands":["widget on"]}');
  assert.deepEqual(await readBriefCommands(directory, '01'), [], 'another format');
  await writeFile(join(directory, 'briefs', '01.commands.json'), '{not json');
  assert.deepEqual(await readBriefCommands(directory, '01'), []);
});

test('what the pipeline asks of a brief the writer wrote is read from data: the device reads from the product’s policy, the commands a case needs from the file beside the brief', async () => {
  const directory = await downloaded([ITEM]);
  assert.equal((await writeBriefs(directory)).briefs, 1);
  const brief = await readFile(join(directory, 'briefs', '00.md'), 'utf8');
  const record = JSON.parse(await readFile(join(directory, 'records', '00.json'), 'utf8'));
  const run = JSON.parse(await readFile(join(directory, 'run.json'), 'utf8'));
  assert.deepEqual(readableLines(brief, policyOf(run.command_policy)!.read_only), ['show widget'], 'the one command under the read-only prefix that takes only an optional parameter');
  assert.deepEqual([...neededShapes(await readBriefCommands(directory, '00'), record)].sort(), ['show widget', 'widget name', 'widget on', 'widget reset', 'widget sync to']);
});

test('the writer sees separate registered resources on the same listener and can select a named session only within the claimed scope',async()=>{
  const {buildCompileBrief,validateCompileBrief,renderBedFactsLines}=await import('../functions/authoring-brief.ts');
  const {bedFacts}=await import('../functions/bed.ts');
  const original={segment:{named:false},quote:'partition tests',depth:1,identity:{from_plan:true}};
  const record={...ITEM.fields.recomposition.record,execution_context:original};
  const item={...ITEM,fields:{...ITEM.fields,path:['root',original.quote,'test'],recomposition:{...ITEM.fields.recomposition,record}}};
  const endpoint={host:'sample',ip:'192.0.2.19',proto:'tcp' as const,port:1200,auth_ref:'vault:example'};
  const file={path:'/sample',bytes:5,sha256:'3'.repeat(64)};
  const environment=bedFacts({name:'sandbox',devices:[],reserved:[],services:[
    {...endpoint,name:'first',application:'protocol-one',file},
    {...endpoint,name:'second',application:'protocol-two',file},
    {host:endpoint.host,ip:endpoint.ip,proto:'local',port:0,name:'local',application:'file',file},
  ]});
  assert.equal(environment.backends.length,1);
  const inside={segment:'area-b',identity:'reader',id:'read-b',object:'fixture',method:'read'};
  const global={...inside,id:'other',segment:null};
  const input={item,index:'00',knowledge:{root:ROOT,nodes:new Map(),lines:new Map()},policy:null,bedFacts:environment,sessions:[inside,global]};
  const brief=buildCompileBrief(input)!;
  const facts=brief.materials.bed_facts;
  assert.deepEqual(facts.services?.map(s=>[s.name,s.authentication]),[['first',true],['second',true],['local',false]]);
  assert.deepEqual(facts.services?.[1]?.file,file);
  assert.ok(!JSON.stringify(facts).includes(endpoint.auth_ref));
  assert.ok(!renderBedFactsLines(facts).join('').includes(endpoint.auth_ref));
  assert.deepEqual(brief.materials.original_case.execution?.calls?.map(v=>v.keywords.context),[inside.id]);
  assert.equal(brief.materials.original_case.execution?.scope,null);
  assert.deepEqual(validateCompileBrief(brief,item),{ok:true,problems:[]});
  const conflicting=buildCompileBrief({...input,item:{...item,fields:{...item.fields,execution_context:null}}})!;
  assert.deepEqual(conflicting.materials.original_case.execution?.calls,[]);
});

test('the structured writer keeps ancestor scope and only certified choices across a rework',async()=>{
  const {buildCompileBrief,validateCompileBrief,renderSupplementaryDisclosureLines} = await import('../functions/authoring-brief.ts');
  const {PROTOCOL}=await import('../functions/runner-version.ts');
  const path=['root','area-b','test'];
  const record={...ITEM.fields.recomposition.record,execution_context:{segment:'area-b',quote:path[1],depth:1}};
  const item={...ITEM,fields:{...ITEM.fields,path,recomposition:{...ITEM.fields.recomposition,record}}};
  const permitted={segment:'area-b',identity:'reader',id:'seat-b',object:'fixture',method:'read',channel:'console'};
  const unrelated={...permitted,id:'seat-a',segment:'area-a'};
  const context={item,index:'00',knowledge:{root:ROOT,nodes:new Map(),lines:new Map()},policy:null};
  const unresolved=buildCompileBrief(context)!;
  assert.deepEqual(unresolved.materials.original_case.execution?.claims,[record.execution_context]);
  assert.equal(unresolved.materials.original_case.execution?.scope,null);
  const minimum='20260101-1', observation={id:'length@1',resource:'sample',minimum,equals:{bytes:10}};
  const brief=buildCompileBrief({...context,mode:'rework_device',round:2,sessions:[unrelated,permitted],certification:{
    protocol:PROTOCOL,interface_sha256:ROOT,runners:{[minimum]:ROOT},minimum,recovery:minimum,
    methods:[{object:'fixture',method:'read',parameters:{timeout:minimum},minimum,contexts:{'seat-b':minimum},observations:[observation]}],
  }})!;
  const execution=brief.materials.original_case.execution!;
  assert.deepEqual(execution.path,path);
  assert.deepEqual(execution.calls?.map(c=>c.keywords.context),['seat-b']);
  assert.deepEqual(execution.calls?.[0].observations,[observation]);
  assert.ok(!renderSupplementaryDisclosureLines(brief).join('').includes(unrelated.id));
  assert.ok(!validateCompileBrief(brief,{...item,fields:{...item.fields,path:['other']}}).ok);
});
