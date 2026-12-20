import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BULK, lookupFixture, REPORT_ENTRIES, SOURCE_APP, SOURCE_CLI, type LookupFixture } from '../testing/lookup-fixture.ts';
import { blockPositions, buildDualTrackAnswer, formatVerifyReport, LOOKUP_BOUNDS, lookupCommandQa, lookupHeads, lookupParam, stripInlineProvenanceTags, verifyCommands, type LookupSource } from './cmd-lookup.ts';
import { lockedTree } from './modules/command-check/catalog-selection.ts';

const fixture = lookupFixture();
const cli = SOURCE_CLI.slice(0, 12), app = SOURCE_APP.slice(0, 12);

function sourceOf(from: LookupFixture, options: { policy?: unknown; valueDomains?: unknown; text?: boolean } = {}): LookupSource {
  const tree = lockedTree(from.rows, { run: from.run, root: from.root });
  if (typeof tree === 'string') throw new Error(tree);
  const blocks = new Map<string, { file: string; line: number }>();
  if (options.text !== false) for (const name of ['commands.txt', 'manual.txt']) for (const [path, at] of blockPositions(name, from.files.get(name)!.toString('utf8'))) blocks.set(path, at);
  return { tree, run: from.runJson(options.policy, options.valueDomains) as LookupSource['run'], ...(options.text === false ? {} : { blocks }) };
}
const source = sourceOf(fixture);

interface Shown { reference: string; statement: string; source: string | null; lines: string | null; node: string; partial: boolean }
function shown(answer: string): Shown[] {
  const lines = answer.split('\n'), found: Shown[] = [];
  let node = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith('# /')) node = line.slice(2).split('  ')[0]!;
    if (!line.startsWith('· Ref ')) continue;
    const h = /^· Ref (tree:\S+?)(?:  src ([0-9a-f]{12}) line (\d+(?:-\d+)?))?(?:  when .*)?$/.exec(line);
    assert.ok(h, `heading line: ${line}`);
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length && !lines[j]!.startsWith('· Ref ') && !lines[j]!.startsWith('# '); j++) body.push(lines[j]!);
    found.push({ reference: h[1]!, statement: body.join('\n'), source: h[2] ?? null, lines: h[3] ?? null, node, partial: body.join('\n') !== fixture.statements.get(h[1]!) });
  }
  return found;
}
const noLine = (answer: string, text: string) => assert.ok(!answer.split('\n').some((l) => l.includes(text)), `unexpected: ${text}`);
const hasLine = (answer: string, text: string) => assert.ok(answer.split('\n').some((l) => l === text), `missing line: ${text}`);

test('heads lists command heads in tree order, self-commands first, respects bounds and names typed prefix misses', () => {
  const answer = lookupHeads(source, 'orbit beacon');
  hasLine(answer, 'orbit beacon add <arg1:string 1..40> <arg2:{fast|slow}> [<arg3:int 1..64="8">]');
  hasLine(answer, 'orbit beacon remove <arg1:string 1..40>');
  assert.ok(answer.indexOf('orbit beacon add <') < answer.indexOf('orbit beacon remove <'));
  for (const next of ['add(1)', 'remove(1)']) assert.ok(answer.includes(next), next);
  noLine(answer, 'orbit link'); assert.ok(answer.includes('--param'));
  assert.deepEqual(lookupHeads(source, 'orbit link').split('\n').filter((l) => l.startsWith('orbit link')), ['orbit link <arg1:string/ipv4>', 'orbit link off', 'orbit link on']);
  const bulk = lookupHeads(source, 'orbit bulk');
  assert.equal(bulk.split('\n').filter((l) => /^orbit bulk w\d\d /.test(l)).length, LOOKUP_BOUNDS.heads);
  noLine(bulk, 'orbit bulk w64 <arg1:string>');
  assert.ok(BULK > LOOKUP_BOUNDS.heads);
  assert.equal(lookupCommandQa(source, { mode: 'heads', query: 'orbit bulk' }).bounds.truncated, true);
  assert.equal(lookupCommandQa(source, { mode: 'heads', query: 'orbit beacon' }).bounds.truncated, false);
  const miss = lookupHeads(source, 'orbit becon');
  for (const next of ['beacon', 'bulk', 'link', 'probe', 'report', 'sync']) assert.ok(miss.includes(next), next);
  const missed = lookupCommandQa(source, { mode: 'heads', query: 'orbit becon' });
  assert.equal(missed.matched, false); assert.equal(missed.evidence_status, 'not_in_manual');
});

test('param answers definitions, longest matching head, unchecked constraints, forms count and subheads', () => {
  const answer = lookupParam(source, 'orbit beacon add "b1" fast 3');
  const definition = fixture.reference('/commands/orbit/beacon/add', 'orbit beacon add <arg1');
  const signature = fixture.reference('/commands/orbit/beacon/add', 'orbit beacon add <name>');
  const entries = shown(answer);
  const first = entries.find((e) => e.reference === definition)!;
  assert.equal(first.statement, fixture.statements.get(definition));
  for (const text of ['<arg2:{fast|slow}>', '[<arg3:int 1..64="8">]', '<arg1:string 1..40>', 'arg3: Retry count', '级别：CLI_LEVEL_CONFIG']) assert.ok(first.statement.includes(text));
  assert.equal(first.source, null);
  assert.deepEqual([entries.find((e) => e.reference === signature)!.statement, entries.find((e) => e.reference === signature)!.source, entries.find((e) => e.reference === signature)!.lines], ['orbit beacon add <name> <mode> [retries]', cli, '120']);
  assert.ok(first.reference.startsWith(`tree:${fixture.root}/commands/orbit/beacon/add@`));
  // The words after the matched head are parameters: they add one note line and change nothing else.
  const plain = lookupParam(source, 'orbit beacon add'), plainLines = plain.split('\n');
  const extra = answer.split('\n').filter((l) => !plainLines.includes(l));
  assert.equal(extra.length, 1); assert.ok(extra[0]!.startsWith('# '));
  assert.equal(answer.split('\n').filter((l) => plainLines.includes(l)).join('\n'), plain);
  const refs = (query: string) => shown(lookupParam(source, query)).map((e) => e.reference);
  assert.ok(refs('orbit link on').some((r) => r.startsWith(`tree:${fixture.root}/commands/orbit/link/on@`)));
  assert.ok(refs('orbit link nonesuch').some((r) => r.startsWith(`tree:${fixture.root}/commands/orbit/link@`)));
  assert.match(lookupParam(source, 'orbit probe wait'), /arg1.*\[1-x\]/);
});

test('param renders manual windows, line pointers, extra parameter rows, bounded windows, bold anchors and missing signatures', () => {
  const answer = lookupParam(source, 'orbit beacon add');
  const windowOf = (text: string) => shown(text).filter((e) => e.node.startsWith('/manual/cli-orbit') && e.source === cli && Number(e.lines!.split('-')[0]) > 120);
  const win = windowOf(answer);
  assert.deepEqual(win.map((e) => e.lines), ['121', '123-124', '126', '128', '129']);
  assert.deepEqual(win.map((e) => e.node), ['/manual/cli-orbit/信标管理', '/manual/cli-orbit/信标管理', '/manual/cli-orbit/信标管理/参数', '/manual/cli-orbit/信标管理/参数', '/manual/cli-orbit/信标管理/参数']);
  for (const e of win) assert.equal(e.statement, fixture.statements.get(e.reference));
  for (const absent of ['前一条命令的尾部说明。', '该命令用于删除一个信标。', 'orbit beacon purge', '该命令用于启用链路。']) noLine(answer, absent);
  const manual = fixture.files.get('manual.txt')!.toString('utf8').split('\n'), commands = fixture.files.get('commands.txt')!.toString('utf8').split('\n');
  // A node line points at the line of its block in knowledge/<file>, in the shape `line N of knowledge/<file>`.
  const pointed = (text: string, path: string) => {
    const at = text.split('\n').find((l) => l.startsWith(`# ${path}  `))!;
    const [, line, name] = /\bline (\d+) of knowledge\/(\S+?\.txt)/.exec(at)!;
    return (name === 'manual.txt' ? manual : commands)[Number(line) - 1];
  };
  assert.equal(pointed(answer, '/manual/cli-orbit/信标管理'), '# /manual/cli-orbit/信标管理');
  assert.equal(pointed(answer, '/commands/orbit/beacon/add'), '# /commands/orbit/beacon/add');
  const tied = shown(answer).filter((e) => e.lines === '50');
  assert.equal(tied.length, 1); assert.equal(tied[0]!.statement, '| retries | 重试次数，1 到 64。 |');
  assert.equal(shown(answer).filter((e) => e.lines === '123-124').length, 1);

  const examples = shown(answer).filter((e) => e.source === app);
  assert.deepEqual(examples.map((e) => e.lines), ['12', '14-15', '20-31']);
  assert.equal(examples[1]!.statement, 'Demo(config)#orbit beacon add "app2" fast 5\nDemo(config)#show orbit beacon');
  assert.equal(examples[2]!.partial, true);
  assert.equal(examples[2]!.statement, 'orbit beacon add "x1" fast 1\norbit beacon add "x2" slow 2');
  assert.ok(!shown(lookupParam(source, 'orbit link')).some((e) => e.statement.includes('orbit link on')));

  const rep = lookupParam(source, 'orbit report add');
  const repWin = shown(rep).filter((e) => e.source === cli && e.node === '/manual/cli-orbit/报告管理');
  assert.equal(repWin.length, LOOKUP_BOUNDS.windowEntries); assert.equal(repWin.at(-1)!.lines, '340');
  assert.ok(REPORT_ENTRIES > LOOKUP_BOUNDS.windowEntries); noLine(rep, '另一个章节里恰好落在');
  assert.equal(lookupCommandQa(source, { mode: 'param', query: 'orbit report add' }).bounds.truncated, true);
  const next = fixture.reference('/manual/cli-orbit/报告管理', '第 41 条说明。');
  const hidden = REPORT_ENTRIES - LOOKUP_BOUNDS.windowEntries;
  assert.ok(manual[Number(new RegExp(`^# ${hidden} .*\\bline (\\d+) of knowledge/manual\\.txt`, 'm').exec(rep)![1]) - 1]!.startsWith(`· Ref ${next}`));

  const long = lookupFixture();
  const node = long.rows.find((r) => r.path === '/manual/cli-orbit/信标管理')!;
  node.entries.find((e: { statement: string }) => e.statement.startsWith('该命令用于创建一个信标。')).statement = `该命令用于创建一个信标。${'。'.repeat(LOOKUP_BOUNDS.windowChars + 10)}`;
  // A window over the character bound shows fewer entries of the same signature.
  assert.equal(windowOf(lookupParam(sourceOf(long, { text: false }), 'orbit beacon add')).length, 1);
  assert.equal(shown(lookupParam(source, 'orbit sync peer')).filter((e) => e.node.startsWith('/manual/')).length, 0);

  const probeWin = shown(lookupParam(source, 'orbit probe run "p1"')).filter((e) => e.node.startsWith('/manual/'));
  assert.deepEqual(probeWin.map((e) => e.lines), ['600', '601', '603']);
  // The last signature of a source file ends its window at the end of that file.
  assert.deepEqual(shown(lookupParam(source, 'orbit probe wait')).filter((e) => e.node.startsWith('/manual/')).map((e) => e.lines), ['610', '611']);
});

test('param shows the undo command of the product policy, misses, case sensitivity, branches, drift, fidelity, determinism and errors', () => {
  // The undo command is quoted from the tree: its node block follows, whichever rule or declared pair found it.
  const quoted = (query: string, path: string) => assert.ok(shown(lookupParam(source, query)).some((e) => e.node === path), `${query}: ${path}`);
  quoted('orbit beacon add', '/commands/no/orbit/beacon/add');
  quoted('orbit link on', '/commands/orbit/link/off');
  quoted('no orbit beacon add', '/commands/orbit/beacon/add');
  for (const policy of [null, { schema: 'command-policy@1', read_only: 'x' }]) {
    const answer = lookupParam(sourceOf(fixture, { policy }), 'orbit beacon add');
    assert.ok(!shown(answer).some((e) => e.node.startsWith('/commands/no/')), 'without a usable policy no undo command is quoted');
  }

  const typo = lookupParam(source, 'orbit becon add');
  for (const next of ['beacon', 'bulk', 'link', 'probe', 'report', 'sync']) assert.ok(typo.includes(next), next);
  const words = (line: string) => line.split(/\W+/);
  assert.equal(lookupParam(source, 'orbit beacon ad').split('\n').filter((l) => words(l).includes('ad') && words(l).includes('add')).length, 1, 'one line offers the next words that start with what was typed');
  assert.match(lookupParam(source, 'beacon orbit add'), /^  orbit beacon add </m);
  assert.match(lookupParam(source, 'peer sync'), /^  orbit sync peer <arg1:string>$/m);
  assert.ok(lookupParam(source, 'rollback peer').includes('orbit'));
  assert.ok(lookupParam(source, 'ORBIT beacon add').split('\n').some((l) => l.includes('orbit') && l.includes('ORBIT')));
  assert.match(lookupParam(source, 'orbit sync'), /^orbit sync peer <arg1:string>$/m);
  assert.equal(lookupCommandQa(source, { mode: 'param', query: 'orbit sync' }).matched, false);
  assert.equal(lookupCommandQa(source, { mode: 'param', query: 'orbit beacon purge' }).matched, false);
  assert.ok(shown(lookupParam(source, 'orbit beacon purge')).some((e) => e.node.startsWith('/manual/')), 'the manual paragraph signed with the missing command is quoted');

  for (const q of ['orbit beacon add', 'orbit link on', 'orbit report remove', 'orbit beacon purge', 'orbit sync']) {
    for (const e of shown(lookupParam(source, q))) {
      const full = fixture.statements.get(e.reference)!;
      assert.ok(e.partial ? e.statement.split('\n').every((l) => full.split('\n').includes(l)) : e.statement === full);
    }
  }
  const bare = lookupParam(sourceOf(fixture, { text: false }), 'orbit beacon add');
  assert.ok(!/\bline \d+ of knowledge\//.test(bare));
  const entriesOf = (text: string) => text.split('\n').filter((l) => !l.startsWith('# ')).join('\n');
  assert.equal(entriesOf(bare), entriesOf(lookupParam(source, 'orbit beacon add')));
  assert.equal(lookupParam(source, 'orbit beacon add'), lookupParam(source, 'orbit beacon add'));
  assert.throws(() => lookupParam(source, 'orbit beacon add "b1'), (e: Error & { category?: string }) => e.category === 'invalid_parameters');
  assert.throws(() => lookupHeads(source, 'orbit "beacon"'), (e: Error & { category?: string }) => e.category === 'invalid_parameters');
});

test('verifyCommands and lookupCommandQa validate grammar, value_domains, read_only, confirmations, undo and schemas', () => {
  const claimRef = `tree:${fixture.root}/manual/cli-orbit/信标管理@${'f'.repeat(64)}`;
  const claims = [{ commands: ['orbit beacon add'], parameter: 'arg1', reference: claimRef, row: '| name | 禁用 ! |', rules: [{ kind: 'forbidden_characters', characters: ['!'], quote: '| name | 禁用 ! |' }] }];
  const withDomain = sourceOf(fixture, { valueDomains: claims });
  const altTree = lockedTree([
    { schema: 'run-knowledge@1', run: fixture.run, root: fixture.root, nodes: 5, entries: 2 },
    { path: '/', reference: `tree:${fixture.root}/`, name: '', children: [{ name: 'commands', path: '/commands' }], entries: [] },
    { path: '/commands', reference: `tree:${fixture.root}/commands`, name: 'commands', children: [{ name: 'feature', path: '/commands/feature' }], entries: [] },
    { path: '/commands/feature', reference: `tree:${fixture.root}/commands/feature`, name: 'feature', children: [{ name: 'enable', path: '/commands/feature/enable' }, { name: 'disable', path: '/commands/feature/disable' }], entries: [] },
    { path: '/commands/feature/enable', reference: `tree:${fixture.root}/commands/feature/enable`, name: 'enable', children: [], entries: [{ entry: '1'.repeat(64), kind: 'definition', statement: 'feature enable', reference: `tree:${fixture.root}/commands/feature/enable@${'1'.repeat(64)}`, data: { words: ['feature', 'enable'], signatures: [{ id: '1', params: [], reference: `src:${SOURCE_CLI}/xml@1/x/fe` }] } }] },
    { path: '/commands/feature/disable', reference: `tree:${fixture.root}/commands/feature/disable`, name: 'disable', children: [], entries: [{ entry: '2'.repeat(64), kind: 'definition', statement: 'feature disable', reference: `tree:${fixture.root}/commands/feature/disable@${'2'.repeat(64)}`, data: { words: ['feature', 'disable'], signatures: [{ id: '1', params: [], reference: `src:${SOURCE_CLI}/xml@1/x/fd` }] } }] },
  ], { run: fixture.run, root: fixture.root });
  assert.notEqual(typeof altTree, 'string');
  const altSource: LookupSource = { tree: altTree as LookupSource['tree'], run: { run: fixture.run, root: fixture.root, command_policy: { schema: 'command-policy@1', read_only: [], inverse_rules: [], inverse_alternatives: [['enable', 'disable']] } } };
  const [altRes] = verifyCommands(altSource, ['feature enable']);
  assert.equal(altRes!.undo.kind, 'alternative'); assert.equal(altRes!.undo.candidates[0]!.line, 'feature disable'); assert.equal(altRes!.undo.candidates[0]!.in_tree, true);

  const results = verifyCommands(withDomain, ['orbit beacon add "b1" fast 3', 'orbit link on', 'show orbit beacon', 'orbit probe run "p1"', 'orbit beacon add "bad!" fast', 'orbit becon add', 'orbit probe wait 5']);
  assert.equal(results[0]!.matched, true); assert.equal(results[0]!.status, 'parsed'); assert.equal(results[0]!.read_only, false);
  assert.equal(results[0]!.undo.kind, 'inverse_rule'); assert.deepEqual(results[0]!.undo.candidates.map((c) => c.in_tree), [true]);
  assert.equal(results[1]!.matched, false); assert.equal(results[1]!.status, 'parameters_unchecked');
  assert.equal(results[2]!.read_only, true); assert.equal(results[2]!.undo.kind, 'none_needed');
  assert.deepEqual(results[3]!.confirmations, [{ prompt: 'proceed:', answer: 'YES' }]);
  assert.equal(results[4]!.matched, false); assert.equal(results[4]!.status, 'value_domain_violation'); assert.equal(results[4]!.value_domain_violations[0]!.reference, claimRef);
  assert.equal(results[5]!.matched, false); assert.equal(results[5]!.status, 'not_command');
  assert.equal(results[6]!.matched, false); assert.equal(results[6]!.status, 'parameters_unchecked');

  const qa = lookupCommandQa(source, { mode: 'param', query: 'orbit beacon add' });
  const domainParam = lookupParam(withDomain, 'orbit beacon add');
  assert.ok(domainParam.includes(`· Ref ${claimRef}\n| name | 禁用 ! |`));
  const domainQa = lookupCommandQa(withDomain, { mode: 'param', query: 'orbit beacon add' });
  assert.ok(domainQa.references.some((r) => r.reference === claimRef && r.kind === 'value_domain'));
  const outSchema = JSON.parse(readFileSync(new URL('../tables/command-qa.output.schema.json', import.meta.url), 'utf8'));
  const inSchema = JSON.parse(readFileSync(new URL('../tables/command-qa.input.schema.json', import.meta.url), 'utf8'));
  assert.deepEqual(
    Object.keys(outSchema.properties).sort(),
    ['all_valid', 'bounds', 'disclosure_rule', 'evidence_status', 'matched', 'member_text', 'mode', 'provenance_refs', 'query', 'references', 'root', 'run', 'schema', 'searched_scope', 'text', 'verify_results'],
  );
  assert.ok(inSchema.properties.mode.enum.includes('verify'));
  assert.equal(qa.schema, 'command-qa@1'); assert.equal(qa.matched, true);
  assert.equal(qa.evidence_status, 'found');
  assert.ok(qa.references.every((r) => /^(?:tree|src):[0-9a-f]{64}\//.test(r.reference)));
  assert.deepEqual(qa.provenance_refs, [...new Set(qa.references.map((r) => r.reference))]);
  assert.ok(qa.references.some((r) => r.kind === 'inverse'));
});

test('08-7 dual-track answers strip inline provenance tags for members and disclose zero-hit searches explicitly', () => {
  const srcRef = `src:${'a'.repeat(64)}/doc@1/n/1`;
  const treeRef = `tree:${'b'.repeat(64)}/manual/section@${'c'.repeat(64)}`;
  const report = formatVerifyReport(verifyCommands(source, ['orbit beacon add "b1" fast 3', 'show orbit beacon']));
  assert.ok(report.includes('tree:'), report);
  const cleaned = stripInlineProvenanceTags(`设置命令如下 [src:${'a'.repeat(64)}/doc@1]：\n· Ref ${treeRef}\norbit link on [${'rec'.padEnd(3)}:${'d'.repeat(64)}]\n${report}`);
  assert.ok(!cleaned.includes('src:'), cleaned);
  assert.ok(!cleaned.includes('tree:'), cleaned);
  assert.ok(!cleaned.includes('rec:'), cleaned);
  assert.ok(!cleaned.includes('· Ref'), cleaned);
  assert.ok(cleaned.includes('orbit link on'), cleaned);

  const dualFound = buildDualTrackAnswer({
    text: `命令 orbit link on [${srcRef}] 开启链路`,
    references: [{ reference: srcRef, kind: 'signature' }, { reference: srcRef, kind: 'signature' }, { reference: treeRef, kind: 'definition' }],
    evidenceStatus: 'found',
    searchedScope: { tree_root: fixture.root, complete_manual_searched: true, sources: ['命令树(/commands)', '命令手册(/manual)'] },
  });
  assert.equal(dualFound.member_text, '命令 orbit link on 开启链路');
  assert.deepEqual(dualFound.provenance_refs, [srcRef, treeRef]);
  assert.equal(dualFound.disclosure_rule, undefined);

  const hit = lookupCommandQa(source, { mode: 'param', query: 'orbit beacon add' });
  assert.equal(hit.evidence_status, 'found');
  assert.ok(!hit.member_text.includes('tree:') && !hit.member_text.includes('src:') && !hit.member_text.includes('· Ref'));
  assert.ok(hit.provenance_refs.length > 0 && hit.text.includes('· Ref '));

  const versionedSource: LookupSource = { ...source, run: { ...source.run, product: 'APV', version: 'v10.2.3' } };
  const miss = lookupCommandQa(versionedSource, { mode: 'param', query: 'orbit becon add' });
  assert.equal(miss.matched, false);
  assert.equal(miss.evidence_status, 'not_in_manual');
  assert.equal(miss.searched_scope.complete_manual_searched, true);
  assert.ok(miss.disclosure_rule?.includes('APV v10.2.3 的现有手册和命令树里没有写这个问题'), miss.disclosure_rule);
  assert.ok(miss.disclosure_rule?.includes('不能凭经验猜测或编造'), miss.disclosure_rule);
  assert.ok(miss.member_text.includes('APV v10.2.3 的现有手册和命令树里没有写这个问题'));

  const partial = lookupCommandQa(versionedSource, { mode: 'heads', query: 'unknown-prefix', searched_scope: { complete_manual_searched: false, sources: ['命令树(/commands)'] } });
  assert.equal(partial.matched, false);
  assert.equal(partial.evidence_status, 'partial_search');
  assert.ok(partial.disclosure_rule?.includes('仅检索了部分资料'), partial.disclosure_rule);
});

test('a command whose declared level is not a configuration level is answered with no inverse to write', () => {
  const root = fixture.root;
  const def = (word: string, level: string, id: string) => ({ entry: id.repeat(64), kind: 'definition', statement: word + ' <arg1:string>', reference: `tree:${root}/commands/${word}@${id.repeat(64)}`, data: { words: [word], signatures: [{ id: '1', params: [{ name: 'arg1', type: 'string' }], reference: `src:${SOURCE_CLI}/xml@1/x/${word}/arguments`, access: { name: level, declaration: `src:${SOURCE_CLI}/xml@1/x/${word}`, grammar: 'famx-command-tree@2' } }] } });
  const tree = lockedTree([
    { schema: 'run-knowledge@1', run: fixture.run, root, nodes: 4, entries: 2 },
    { path: '/', reference: `tree:${root}/`, name: '', children: [{ name: 'commands', path: '/commands' }], entries: [] },
    { path: '/commands', reference: `tree:${root}/commands`, name: 'commands', children: [{ name: 'fetch', path: '/commands/fetch' }, { name: 'pool', path: '/commands/pool' }], entries: [] },
    { path: '/commands/fetch', reference: `tree:${root}/commands/fetch`, name: 'fetch', children: [], entries: [def('fetch', 'DEMO_LEVEL_ENABLE', '3')] },
    { path: '/commands/pool', reference: `tree:${root}/commands/pool`, name: 'pool', children: [], entries: [def('pool', 'DEMO_LEVEL_CONFIG', '4')] },
  ], { run: fixture.run, root });
  assert.notEqual(typeof tree, 'string');
  const unlevelled = { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [{ source_prefix: '/commands', inverse_prefix: '/commands/no' }] };
  const at = (policy: unknown): LookupSource => ({ tree: tree as LookupSource['tree'], run: { run: fixture.run, root, command_policy: policy } });
  const [fetched, pooled] = verifyCommands(at({ ...unlevelled, configuration_access: ['DEMO_LEVEL_CONFIG'] }), ['fetch "http://192.0.2.10/a.txt"', 'pool "p1"']);
  assert.equal(fetched!.undo.kind, 'none_needed');
  assert.equal(fetched!.read_only, false);
  assert.deepEqual(fetched!.undo.candidates, []);
  assert.equal(pooled!.undo.kind, 'inverse_rule', 'a configuration level still owes its inverse');
  assert.equal(verifyCommands(at(unlevelled), ['fetch "x"'])[0]!.undo.kind, 'inverse_rule', 'without configuration_access the level does not matter');
});

test('a command with a declared credential parameter says so in its lookup, with the position and the product\'s statement', () => {
  const statement = 'the synthetic manual row of orbit beacon add: the second parameter is the passphrase of the beacon';
  const declared = sourceOf(fixture, { policy: { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [{ source_prefix: '/commands', inverse_prefix: '/commands/no' }], credentials: [{ command_prefix: '/commands/orbit/beacon/add', parameter: 1, source: statement }] } });
  assert.match(lookupParam(declared, 'orbit beacon add'), new RegExp('^# 口令位：这条命令的第 2 个参数是产品声明的口令位（依据：' + statement + '），带这个参数的命令不发到设备。$', 'm'));
  assert.doesNotMatch(lookupParam(declared, 'orbit link on'), /口令位/);
  assert.doesNotMatch(lookupParam(source, 'orbit beacon add'), /口令位/);
});
