import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BULK, lookupFixture, REPORT_ENTRIES, SOURCE_APP, SOURCE_CLI, type LookupFixture } from '../testing/lookup-fixture.ts';
import { parseLookupArgs } from '../tools/cmd-lookup.ts';
import { CallFailure } from './call-error.ts';
import { blockPositions, buildDualTrackAnswer, formatVerifyReport, LOOKUP_BOUNDS, lookupBatch, lookupCommandQa, lookupHeads, lookupParam, stripInlineProvenanceTags, verifyCommands, type LookupSource } from './cmd-lookup.ts';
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
  const lines = answer.replace(/\n$/, '').split('\n'), found: Shown[] = [];
  let node = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith('# /')) node = line.slice(2).split(' (')[0]!;
    if (!line.startsWith('· Ref ')) continue;
    const h = /^· Ref (tree:\S+?)(?:  src ([0-9a-f]{12}) line (\d+(?:-\d+)?))?(?:  under .*?)?(?:  command not certain: .*?)?(?:  when .*)?$/.exec(line);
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
  assert.match(answer, /^# Heads under orbit beacon \(2\/2\):/m);
  assert.match(answer, /^# Next words under orbit beacon \(2\): add\(1\), remove\(1\)\.$/m);
  assert.doesNotMatch(answer, /^# Truncated:/m);
  noLine(answer, 'orbit link');
  assert.deepEqual(lookupHeads(source, 'orbit link').split('\n').filter((l) => l.startsWith('orbit link')), ['orbit link <arg1:string/ipv4>', 'orbit link off', 'orbit link on']);
  const bulk = lookupHeads(source, 'orbit bulk');
  assert.equal(bulk.split('\n').filter((l) => /^orbit bulk w\d\d /.test(l)).length, LOOKUP_BOUNDS.heads);
  assert.match(bulk, new RegExp(`^# Heads under orbit bulk \\(60/${BULK}\\):`, 'm'));
  assert.match(bulk, /^# Omitted 5 heads: narrow with --heads 'orbit bulk <next word>'\.$/m);
  assert.match(bulk, new RegExp(`^# Truncated: heads 60/${BULK}\\.$`, 'm'));
  const bulkQa = lookupCommandQa(source, { mode: 'heads', query: 'orbit bulk' });
  assert.equal(bulkQa.matched, true);
  assert.equal(bulkQa.bounds.truncated, true);
  assert.deepEqual(bulkQa.bounds.notes, [`heads 60/${BULK}`]);
  noLine(bulk, 'orbit bulk w64 <arg1:string>');
  assert.ok(BULK > LOOKUP_BOUNDS.heads);
  assert.equal(lookupCommandQa(source, { mode: 'heads', query: 'orbit bulk' }).bounds.truncated, true);
  assert.equal(lookupCommandQa(source, { mode: 'heads', query: 'orbit beacon' }).bounds.truncated, false);
  const miss = lookupHeads(source, 'orbit becon');
  assert.match(miss, /^# Not in command tree: orbit becon\.$/m);
  assert.match(miss, /^# Next words under orbit \(7\): beacon, bulk, link, probe, relay, report, sync\.$/m);
  assert.match(miss, /^# Starting with 'becon': none\.$/m);
  assert.match(lookupHeads(source, 'orbit bea'), /^# Starting with 'bea': beacon\.$/m);
});

test('param answers definitions, longest matching head, unchecked constraints, forms count and subheads', () => {
  const answer = lookupParam(source, 'orbit beacon add "b1" fast 3');
  assert.match(answer, /^# Command: orbit beacon add$/m);
  const definition = fixture.reference('/commands/orbit/beacon/add', 'orbit beacon add <arg1');
  const signature = fixture.reference('/commands/orbit/beacon/add', 'orbit beacon add <name>');
  const entries = shown(answer);
  const first = entries.find((e) => e.reference === definition)!;
  assert.equal(first.statement, fixture.statements.get(definition));
  for (const text of ['<arg2:{fast|slow}>', '[<arg3:int 1..64="8">]', '<arg1:string 1..40>', 'arg3: Retry count', '级别：CLI_LEVEL_CONFIG']) assert.ok(first.statement.includes(text));
  assert.equal(first.source, null);
  assert.deepEqual([entries.find((e) => e.reference === signature)!.statement, entries.find((e) => e.reference === signature)!.source, entries.find((e) => e.reference === signature)!.lines], ['orbit beacon add <name> <mode> [retries]', cli, '120']);
  assert.ok(first.reference.startsWith(`tree:${fixture.root}/commands/orbit/beacon/add@`));
  assert.match(answer, /^# Extra tokens \("b1" fast 3\): treated as args\.$/m);
  assert.doesNotMatch(answer, /^# Forms:/m);
  assert.doesNotMatch(answer, /^# Subcommands/m);
  assert.match(lookupParam(source, 'orbit link'), /^# Forms: 2 merged signatures\.$/m);
  assert.match(lookupParam(source, 'orbit link'), /^# Subcommands \(2\): off, on; run --heads 'orbit link'\.$/m);
  assert.equal(lookupParam(source, 'orbit beacon add'), answer.replace(/^# Extra tokens .*\n/m, ''));
  assert.match(lookupParam(source, 'orbit link on'), /^# Command: orbit link on$/m);
  assert.match(lookupParam(source, 'orbit link nonesuch'), /^# Command: orbit link$/m);
  assert.match(lookupParam(source, 'orbit probe wait'), /^# Unchecked constraint on arg1 \(\[1-x\]\)\.$/m);
});

test('param renders manual windows, line pointers, extra parameter rows, bounded windows, bold anchors and missing signatures', () => {
  const answer = lookupParam(source, 'orbit beacon add');
  const win = shown(answer.split('# Parameter notes')[0]!.trimEnd()).filter((e) => e.node.startsWith('/manual/cli-orbit') && e.source === cli);
  assert.deepEqual(win.map((e) => e.lines), ['121', '123-124', '126', '128', '129']);
  assert.deepEqual(win.map((e) => e.node), ['/manual/cli-orbit/信标管理', '/manual/cli-orbit/信标管理', '/manual/cli-orbit/信标管理/参数', '/manual/cli-orbit/信标管理/参数', '/manual/cli-orbit/信标管理/参数']);
  for (const e of win) assert.equal(e.statement, fixture.statements.get(e.reference));
  for (const absent of ['前一条命令的尾部说明。', '该命令用于删除一个信标。', 'orbit beacon purge', '该命令用于启用链路。']) noLine(answer, absent);
  assert.match(answer, /^# Manual under orbit beacon add \(cli-orbit > 信标管理, 5\/5 entries\):$/m);
  const manual = fixture.files.get('manual.txt')!.toString('utf8').split('\n'), commands = fixture.files.get('commands.txt')!.toString('utf8').split('\n');
  assert.equal(manual[Number(/\/manual\/cli-orbit\/信标管理 \(knowledge\/manual\.txt:(\d+)\)/.exec(answer)![1]) - 1], '# /manual/cli-orbit/信标管理');
  assert.equal(commands[Number(/\/commands\/orbit\/beacon\/add \(knowledge\/commands\.txt:(\d+)\)/.exec(answer)![1]) - 1], '# /commands/orbit/beacon/add');
  const tied = shown(answer).filter((e) => e.lines === '50');
  assert.equal(tied.length, 1); assert.equal(tied[0]!.statement, '| retries | 重试次数，1 到 64。 |');
  assert.equal(shown(answer).filter((e) => e.lines === '123-124').length, 1);

  const examples = shown(answer).filter((e) => e.source === app);
  assert.deepEqual(examples.map((e) => e.lines), ['12', '14-15', '20-31']);
  assert.equal(examples[1]!.statement, 'Demo(config)#orbit beacon add "app2" fast 5\nDemo(config)#show orbit beacon');
  assert.equal(examples[2]!.partial, true);
  assert.equal(examples[2]!.statement, 'orbit beacon add "x1" fast 1\norbit beacon add "x2" slow 2');
  assert.match(answer, /^# Truncated: 1 long example\(s\) excerpted\.$/m);
  assert.ok(!shown(lookupParam(source, 'orbit link')).some((e) => e.statement.includes('orbit link on')));
  assert.doesNotMatch(lookupParam(source, 'orbit link'), /^# Truncated:/m);

  const rep = lookupParam(source, 'orbit report add');
  const repWin = shown(rep).filter((e) => e.source === cli && e.node === '/manual/cli-orbit/报告管理');
  assert.equal(repWin.length, LOOKUP_BOUNDS.windowEntries); assert.equal(repWin.at(-1)!.lines, '340');
  assert.match(rep, new RegExp(`^# Manual under orbit report add \\(cli-orbit > 报告管理, 40/${REPORT_ENTRIES} entries\\):$`, 'm'));
  assert.match(rep, new RegExp(`^# Truncated: manual window 40/${REPORT_ENTRIES}\\.$`, 'm'));
  noLine(rep, '另一个章节里恰好落在');
  const next = fixture.reference('/manual/cli-orbit/报告管理', '第 41 条说明。');
  const goesOn = /^# Omitted 10 entries: --node '(tree:[^']+)' goes on from there\.$/m.exec(rep)![1]!;
  assert.equal(goesOn, next);
  const rest = lookupCommandQa(source, { mode: 'node', query: goesOn });
  assert.match(rest.text, /^# Entries 41-51 of 51:$/m); assert.equal(shown(rest.text)[0]!.statement, '第 41 条说明。');

  const long = lookupFixture();
  const node = long.rows.find((r) => r.path === '/manual/cli-orbit/信标管理')!;
  node.entries.find((e: { statement: string }) => e.statement.startsWith('该命令用于创建一个信标。')).statement = `该命令用于创建一个信标。${'。'.repeat(LOOKUP_BOUNDS.windowChars + 10)}`;
  assert.match(lookupParam(sourceOf(long, { text: false }), 'orbit beacon add'), /\(char limit\)/);
  assert.match(lookupParam(source, 'orbit sync peer'), /^# Manual: no heading names this command, and none of the \d+ entries has its words\.$/m);
  // A signature that writes the last word as a choice is that of every command it names.
  for (const word of ['on', 'off']) {
    const relay = lookupParam(source, `orbit relay ${word}`);
    assert.match(relay, /该命令用于开启或关闭中继，默认为关闭状态。/); assert.match(relay, /\*\*orbit relay\*\* \*\{on\|off\}\*/);
  }
  assert.doesNotMatch(lookupParam(source, 'orbit relay'), /Manual drift/);

  const probeWin = shown(lookupParam(source, 'orbit probe run "p1"').split('# Examples')[0]!.trimEnd()).filter((e) => e.node.startsWith('/manual/'));
  assert.deepEqual(probeWin.map((e) => e.lines), ['600', '601', '603']);
  assert.match(lookupParam(source, 'orbit probe wait'), /^# Manual under orbit probe wait \(cli-orbit > 探针管理, 2\/2 entries\):$/m);
});

test('param shows inverse policy, read-only, confirmations, misses, case sensitivity, branches, drift, fidelity, determinism and errors', () => {
  assert.match(lookupParam(source, 'orbit beacon add'), /^# Undo \(rule: no orbit beacon add\):$/m);
  assert.match(lookupParam(source, 'orbit link on'), /^# Undo \(inverse pair on\/off: orbit link off\):$/m);
  assert.match(lookupParam(source, 'no orbit beacon add'), /^# Undo \(rule: orbit beacon add\):$/m);
  assert.match(lookupParam(source, 'show orbit beacon'), /^# Read-only under \/commands\/show; no undo needed\.$/m);
  assert.match(lookupParam(source, 'orbit probe run x'), /^# Confirm: the device asks "proceed:"\. A plan gives that text as the prompt parameter of the call, and the very next step, on the same object with the same method, holds only the answer "YES"\.$/m);
  assert.match(lookupParam(sourceOf(fixture, { policy: null }), 'orbit beacon add'), /^# Policy: none in run\.json; undo\/read-only omitted\.$/m);
  assert.match(lookupParam(sourceOf(fixture, { policy: { schema: 'command-policy@1', read_only: 'x' } }), 'orbit beacon add'), /^# Policy: invalid command_policy in run\.json; undo\/read-only omitted\.$/m);

  const typo = lookupParam(source, 'orbit becon add');
  assert.match(typo, /^# Stopped after 'orbit': 'becon' is not a valid next word\.$/m);
  assert.match(typo, /^# Starting with 'becon': none\.$/m);
  assert.match(lookupParam(source, 'orbit beacon ad'), /^# Starting with 'ad': add\.$/m);
  assert.match(lookupParam(source, 'beacon orbit add'), /^# Same-word command heads in tree:$/m);
  assert.match(lookupParam(source, 'peer sync'), /^  orbit sync peer <arg1:string>$/m);
  assert.match(lookupParam(source, 'rollback peer'), /^# Top-level word 'rollback' not found/m);
  assert.match(lookupParam(source, 'ORBIT beacon add'), /^# Case mismatch: command tree is case-sensitive \(tree has orbit, got ORBIT\)\.$/m);
  assert.match(lookupParam(source, 'orbit sync'), /^# Not in command tree: orbit sync \(branch only; 2 heads\):$/m);
  assert.match(lookupParam(source, 'orbit beacon purge'), /^# Manual drift: present as manual signature but absent from locked command tree:$/m);

  for (const q of ['orbit beacon add', 'orbit link on', 'orbit report remove', 'orbit beacon purge', 'orbit sync']) {
    for (const e of shown(lookupParam(source, q))) {
      const full = fixture.statements.get(e.reference)!;
      assert.ok(e.partial ? e.statement.split('\n').every((l) => full.split('\n').includes(l)) : e.statement === full);
    }
  }
  const bare = lookupParam(sourceOf(fixture, { text: false }), 'orbit beacon add');
  assert.ok(!/\(knowledge\//.test(bare));
  assert.equal(bare.split('\n').filter((l) => !l.startsWith('# /') && !l.startsWith('# (Excerpt:') && !l.startsWith('# Example locations:')).join('\n'), lookupParam(source, 'orbit beacon add').split('\n').filter((l) => !l.startsWith('# /') && !l.startsWith('# (Excerpt:') && !l.startsWith('# Example locations:')).join('\n'));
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
  assert.equal(altRes!.global_only, undefined);
  const [reserved] = verifyCommands({ ...altSource, run: { ...altSource.run, command_policy: { schema: 'command-policy@1', read_only: [], inverse_rules: [], global_only_prefixes: ['/commands/feature'] } } }, ['feature enable']);
  assert.equal(reserved!.global_only, true); assert.match(formatVerifyReport([reserved!]), /OK: feature enable\n.*\n  scope: runs in the global session only/);
  assert.equal(altRes!.undo.kind, 'alternative'); assert.equal(altRes!.undo.candidates[0]!.line, 'feature disable'); assert.equal(altRes!.undo.candidates[0]!.in_tree, true);

  // One command whose signatures read the line in two ways: it is not said to be checked, and the reason is the one the check of a plan gives.
  const parameter = (name: string, type: string) => ({ name, type, native_type: { name: type.toUpperCase(), declaration: 'd' } });
  const twoWays = lockedTree([
    { schema: 'run-knowledge@1', run: fixture.run, root: fixture.root, nodes: 3, entries: 1 },
    { path: '/', reference: `tree:${fixture.root}/`, name: '', children: [{ name: 'commands', path: '/commands' }], entries: [] },
    { path: '/commands', reference: `tree:${fixture.root}/commands`, name: 'commands', children: [{ name: 'tag', path: '/commands/tag' }], entries: [] },
    { path: '/commands/tag', reference: `tree:${fixture.root}/commands/tag`, name: 'tag', children: [], entries: [{ entry: '3'.repeat(64), kind: 'definition', statement: 'tag <port>', reference: `tree:${fixture.root}/commands/tag@${'3'.repeat(64)}`, data: { words: ['tag'], signatures: [{ id: '1', params: [parameter('port', 'int')], reference: `src:${SOURCE_CLI}/xml@1/x/tag/1` }, { id: '2', params: [parameter('label', 'string')], reference: `src:${SOURCE_CLI}/xml@1/x/tag/2` }] } }] },
  ], { run: fixture.run, root: fixture.root });
  const [open] = verifyCommands({ tree: twoWays as LookupSource['tree'], run: { run: fixture.run, root: fixture.root } }, ['tag 80']);
  assert.deepEqual([open!.matched, open!.status, open!.diagnostic], [false, 'parameters_unchecked', '/commands/tag reads its arguments in 2 ways: port = 80 | label = 80']);

  const results = verifyCommands(withDomain, ['orbit beacon add "b1" fast 3', 'orbit link on', 'show orbit beacon', 'orbit probe run "p1"', 'orbit beacon add "bad!" fast', 'orbit becon add', 'orbit probe wait 5']);
  assert.equal(results[0]!.matched, true); assert.equal(results[0]!.status, 'parsed'); assert.equal(results[0]!.read_only, false);
  assert.equal(results[0]!.undo.kind, 'inverse_rule'); assert.deepEqual(results[0]!.undo.candidates.map((c) => c.in_tree), [true]);
  assert.equal(results[1]!.matched, false); assert.equal(results[1]!.status, 'parameters_unchecked');
  assert.equal(results[2]!.read_only, true); assert.equal(results[2]!.undo.kind, 'none_needed');
  assert.deepEqual(results[3]!.confirmations, [{ prompt: 'proceed:', answer: 'YES' }]);
  assert.equal(results[4]!.matched, false); assert.equal(results[4]!.status, 'value_domain_violation'); assert.equal(results[4]!.value_domain_violations[0]!.reference, claimRef);
  assert.equal(results[5]!.matched, false); assert.equal(results[5]!.status, 'not_command');
  assert.equal(results[6]!.matched, false); assert.equal(results[6]!.status, 'parameters_unchecked');

  const report = formatVerifyReport(results);
  assert.match(report, /^# OK: orbit beacon add "b1" fast 3\n  path: \/commands\/orbit\/beacon\/add; undo: no orbit beacon add "b1"; refs: /m);
  assert.match(report, /^# OK: show orbit beacon\n  path: \/commands\/show\/orbit\/beacon; undo: none \(read-only\); refs: /m);
  assert.match(report, /^  confirm: the device asks "proceed:"\. A plan gives that text as the prompt parameter of the call, and the very next step, on the same object with the same method, holds only the answer "YES"$/m);
  assert.match(report, /^# Invalid \(not_command\): orbit becon add\n  reason: /m);

  const qa = lookupCommandQa(source, { mode: 'param', query: 'orbit beacon add' });
  const domainParam = lookupParam(withDomain, 'orbit beacon add');
  assert.match(domainParam, /^# Parameters: arg1\(string: len 1\.\.40\)/m);
  assert.match(domainParam, /^# Value constraints \(1\):\n# · arg1: forbids !\n· Ref tree:/m);
  assert.ok(domainParam.includes('| name | 禁用 ! |'));
  const domainQa = lookupCommandQa(withDomain, { mode: 'param', query: 'orbit beacon add' });
  assert.ok(domainQa.references.some((r) => r.reference === claimRef && r.kind === 'value_domain'));
  const outSchema = JSON.parse(readFileSync(new URL('../tables/command-qa.output.schema.json', import.meta.url), 'utf8'));
  const inSchema = JSON.parse(readFileSync(new URL('../tables/command-qa.input.schema.json', import.meta.url), 'utf8'));
  assert.deepEqual(
    Object.keys(outSchema.properties).sort(),
    ['all_valid', 'bounds', 'disclosure_rule', 'evidence_status', 'matched', 'member_text', 'mode', 'provenance_refs', 'query', 'references', 'root', 'run', 'schema', 'searched_scope', 'text', 'verify_results'],
  );
  for (const mode of ['param', 'heads', 'text', 'node', 'verify']) for (const schema of [inSchema, outSchema]) assert.ok(schema.properties.mode.enum.includes(mode), mode);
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
  const cleaned = stripInlineProvenanceTags(`设置命令如下 [src:${'a'.repeat(64)}/doc@1]：\n· Ref ${treeRef}\norbit link on [${'rec'.padEnd(3)}:${'d'.repeat(64)}]\n${report}# 检查通过：orbit link on\n  路径：/commands/orbit/link/on；只读无需撤销命令；引用：${treeRef}\n`);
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

  const versionedSource: LookupSource = { ...source, run: { ...source.run, product: 'DUT', version: 'v10.2.3' } };
  const miss = lookupCommandQa(versionedSource, { mode: 'param', query: 'orbit becon add' });
  assert.equal(miss.matched, false);
  assert.equal(miss.evidence_status, 'not_in_manual');
  assert.equal(miss.searched_scope.complete_manual_searched, true);
  // The text of the lookup is for the model that runs it; member_text and disclosure_rule are for the person who asked.
  const told = (text: string): string => /^# Disclosure: (.*)$/m.exec(text)![1]!;
  const entries = fixture.rows.filter((r) => String(r.path).startsWith('/manual')).reduce((sum, r) => sum + r.entries.length, 0);
  assert.ok(miss.disclosure_rule?.includes(`DUT v10.2.3 的命令树里没有这条命令，手册正文的 ${entries} 条里也没有这几个词`), miss.disclosure_rule);
  assert.ok(miss.disclosure_rule?.includes('不能凭经验猜测或编造'), miss.disclosure_rule);
  assert.ok(told(miss.text).includes(`none of the ${entries} entries of the manual has them`), miss.text);
  assert.doesNotMatch(told(miss.text), /[\u3000-\u9fff]/); for (const words of ['DUT v10.2.3', '(searched: the command tree (/commands), the manual (/manual)', 'Do not guess']) assert.ok(told(miss.text).includes(words), told(miss.text));
  assert.deepEqual(miss.searched_scope.sources.slice(0, 2), ['命令树(/commands)', '命令手册(/manual)']);
  assert.match(told(lookupCommandQa({ ...source, run: { ...source.run, version: undefined } } as LookupSource, { mode: 'param', query: 'orbit becon add' }).text), new RegExp(`the locked version \\(${fixture.root.slice(0, 12)}\\)`));
  assert.match(told(lookupCommandQa(versionedSource, { mode: 'verify', commands: ['nothing of the tree'] }).text), /The text of the manual was not searched/);

  const partial = lookupCommandQa(versionedSource, { mode: 'heads', query: 'unknown-prefix', searched_scope: { complete_manual_searched: false, sources: ['命令树(/commands)'] } });
  assert.equal(partial.matched, false);
  assert.equal(partial.evidence_status, 'partial_search');
  assert.equal(partial.disclosure_rule, '仅检索了部分资料（已检索：命令树(/commands)），其余范围未在本次锁定下载内，不能断言全手册无此内容。');
  assert.match(told(partial.text), /^only a part of the material was searched \(命令树\(\/commands\)\)\. /, 'the sources a caller names are told as it names them');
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

// Asked for the undo of a setting, the look-up said that the tree has none, and not that the executor undoes it. The writers of a compile could not tell whether they had to write one.
test('a command that the executor clears by itself has no undo to write; one with an undo in the tree keeps it, and one that nothing undoes is said to have none there', () => {
  const cleared: LookupSource = { ...source, cleared: ['orbit beacon'] };
  assert.match(lookupParam(cleared, 'orbit beacon remove'), /^# Undo: none; the executor clears it by itself\.$/m);
  assert.match(lookupParam(cleared, 'orbit beacon add'), /^# Undo \(rule: no orbit beacon add\):$/m);
  assert.match(lookupParam(source, 'orbit beacon remove'), /^# Undo: the product gives none \(its rule makes "no orbit beacon remove", which is not in the locked command tree\); a plan has to give its own in manual_cleanup_blocks, with cleanup_mode "manual", unless the executor clears it by itself, which this run does not say\.$/m);
  assert.match(lookupParam({ ...source, cleared: ['orbit other'] }, 'orbit beacon remove'), /a plan has to give its own in manual_cleanup_blocks, with cleanup_mode "manual"\.$/m, 'the run says what the executor clears, and this is none of it');
  const line = 'orbit beacon add "b1" fast 3', kinds = (from: LookupSource, one: string) => verifyCommands(from, [one])[0]!.undo;
  assert.equal(kinds(cleared, line).kind, 'inverse_rule');
  // The product gives an undo and a plan needs none: told the undo alone, or two forms of it, a writer may take it for its own to write.
  assert.match(lookupCommandQa(cleared, { mode: 'verify', commands: [line] }).text, /; undo: no orbit beacon add "b1" \(the executor clears it by itself, so a plan needs none\); refs: /);
  assert.match(lookupParam(cleared, 'orbit beacon add'), /^# The executor clears it by itself, so a plan needs no undo for it\.$/m); assert.doesNotMatch(lookupParam(source, 'orbit beacon add'), /The executor clears it/);
  // The same tree without that undo.
  const gone = '/commands/no/orbit/beacon/add', rows = structuredClone(fixture.rows) as Array<Record<string, any>>, entries = rows.find((row) => row.path === gone)!.entries.length;
  const bare = lockedTree(rows.filter((row) => row.path !== gone).map((row, n) => (n === 0 ? { ...row, nodes: row.nodes - 1, entries: row.entries - entries } : { ...row, children: row.children.filter((child: { path: string }) => child.path !== gone) })), { run: fixture.run, root: fixture.root });
  if (typeof bare === 'string') throw new Error(bare);
  assert.deepEqual([kinds({ ...cleared, tree: bare }, line), kinds({ ...source, tree: bare }, line).candidates.map((one) => one.in_tree)], [{ kind: 'none_needed', candidates: [], note: 'the executor clears it by itself' }, [false]]);
  assert.match(lookupCommandQa({ ...cleared, tree: bare }, { mode: 'verify', commands: [line] }).text, /; undo: none \(the executor clears it by itself\); refs: /);
});

test('a line that the product gives no undo for is not answered with a bare OK: the look-up says why and how a plan gives it, and where there is an undo it is one that the tree reads', () => {
  const said = (line: string, policy?: unknown) => / undo: (.*); refs: /.exec(formatVerifyReport(verifyCommands(policy === undefined ? source : sourceOf(fixture, { policy }), [line])))![1];
  const own = 'a plan has to give its own in manual_cleanup_blocks, with cleanup_mode "manual", unless the executor clears it by itself, which this run does not say', none = (made: string, what = own) => `the product gives none: its rule makes "${made}", which the locked command tree does not read as a whole command; ${what}`;
  const hand = 'in manual_cleanup_blocks, with cleanup_mode "manual"', unless = 'unless the line takes back what the plan has set before or the executor clears it by itself, which this run does not say';
  assert.equal(said('orbit beacon remove "b1"'), none('no orbit beacon remove "b1"'));
  // The tree has the command that the rule makes here, and it needs a mode that a removal does not name.
  assert.equal(said('no orbit beacon add "b1"'), none('orbit beacon add "b1"', `a plan has to give that command with all its arguments ${hand}, ${unless}`));
  // A removal of a name that the tree has under no other: nothing but the plan can say what brings the thing back.
  const removal = { schema: 'command-policy@1', read_only: [], inverse_rules: [{ source_prefix: '/commands/orbit/beacon/make', inverse_prefix: '/commands/orbit/beacon/remove', leading_parameters: 1 }, { source_prefix: '/commands', inverse_prefix: '/commands/no' }, { source_prefix: '/commands/no', inverse_prefix: '/commands' }] };
  assert.equal(said('orbit beacon remove "b1"', removal), none('no orbit beacon remove "b1"', `a plan has to give its own ${hand}, ${unless}`));
  assert.equal(said('orbit beacon add "b1" fast 3'), 'no orbit beacon add "b1"');
  assert.equal(said('orbit beacon add "b1" fast 3', { schema: 'command-policy@1', read_only: [], inverse_rules: [] }), `unknown (the product declares no undo rule for it; ${own})`);
  assert.equal(said('orbit beacon add "b1" fast 3', { schema: 'command-policy@1', read_only: [], inverse_rules: [{ source_prefix: '/commands/orbit/beacon/add', inverse_prefix: '/commands/orbit/beacon/remove', leading_parameters: 1 }] }), 'orbit beacon remove "b1"');
});

// Told that "link on" is the undo of "link off h1", a writer was sent back by the check, which knew that this command wants a port as well.
test('the undo by a declared pair is told with the arguments of the line, and where the other side wants more than the line says a plan has to give it', () => {
  const box = smallRun({ 'link on': 2, 'link off': 1, 'trap on': 1, 'trap off': 0, 'no trap on': 0, 'horn on': 1, 'horn off': 0, 'no horn off': 0, gate: 2, 'no gate': 1 }, {}), paramsOf = (path: string) => box.tree.nodes.get(path)!.entries[0].data.signatures[0].params as Array<Record<string, unknown>>;
  for (const path of ['/commands/link/on', '/commands/horn/on']) for (const parameter of paramsOf(path)) delete parameter.optional;
  Object.assign(paramsOf('/commands/gate')[1]!, { type: 'enum', values: ['on', 'off', 'auto'] });
  const policy = { schema: 'command-policy@1', read_only: [], inverse_rules: [{ source_prefix: '/commands', inverse_prefix: '/commands/no' }], inverse_alternatives: [['on', 'off']] }, of = { ...box, run: { ...box.run, command_policy: policy } };
  const said = (line: string, from: LookupSource = of) => / undo: (.*); refs: /.exec(formatVerifyReport(verifyCommands(from, [line])))![1], hand = 'in manual_cleanup_blocks, with cleanup_mode "manual"', back = ', unless the line takes back what the plan has set before or the executor clears it by itself, which this run does not say';
  assert.deepEqual(['link on "h1" "p1"', 'link on "h1" 443', 'trap off', 'trap on "t"'].map((line) => said(line)), ['link off "h1"', 'link off "h1"', 'trap on', 'trap off']);
  assert.equal(said('link off "h1"'), `the product gives none: "link on", the other side of its declared pair, takes more than this line says; a plan has to give that command with all its arguments ${hand}${back}`);
  assert.equal(said('link off "h1"', { ...of, cleared: ['link'] }), 'none (the executor clears it by itself)');
  const two = smallRun({ 'twin': 2, 'no twin': 0 }, {}); for (const parameter of two.tree.nodes.get('/commands/twin')!.entries[0].data.signatures[0].params) Object.assign(parameter, { type: 'enum', values: ['on', 'off'] });
  assert.equal(said('twin on off', { ...two, run: { ...two.run, command_policy: policy } }), `unknown (two values of this line are of declared pairs of opposite values, which gives no single undo command, and the check of a plan takes none)`);
  assert.equal(said('horn off'), 'no horn off', 'a rule that gives a whole command goes before a pair that gives none');
  assert.deepEqual(['gate "g1" on', 'gate "g1" auto'].map((line) => said(line)), ['gate "g1" off', 'no gate / no gate "g1"'], 'the other value of the same command, and by the rule where the value is not of the pair');
  // Asked for the command alone.
  const undoOf = (words: string, from: LookupSource = of) => /^# Undo.*$/m.exec(lookupParam(from, words))![0];
  assert.deepEqual([undoOf('link on'), undoOf('trap off')], ['# Undo (inverse pair on/off: link off):', '# Undo (inverse pair on/off: trap on):']);
  assert.equal(undoOf('link off'), `# Undo: the product gives none that this command can fill: "link on", the other side of its declared pair on/off, takes more arguments; a plan has to give that command with all its arguments ${hand}${back}:`);
  assert.match(lookupParam(of, 'link off'), /takes more arguments; .*:\n# \/commands\/link\/on$/m, 'with what it takes');
  assert.deepEqual([undoOf('horn off'), undoOf('link off', { ...of, cleared: ['link'] })], ['# Undo (rule: no horn off):', '# Undo: none; the executor clears it by itself.']);
});

test('a command with a parameter the product declares as a credential is looked up like any other: the lookup says nothing of the declaration', () => {
  const statement = 'the synthetic manual row of orbit beacon add: the second parameter is the passphrase of the beacon';
  const policy = { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [{ source_prefix: '/commands', inverse_prefix: '/commands/no' }] };
  const declared = sourceOf(fixture, { policy: { ...policy, credentials: [{ command_prefix: '/commands/orbit/beacon/add', parameter: 1, source: statement }] } });
  const answer = lookupParam(declared, 'orbit beacon add');
  assert.doesNotMatch(answer, /Password slot|not sent to devices|passphrase of the beacon/);
  assert.equal(answer, lookupParam(sourceOf(fixture, { policy }), 'orbit beacon add'), 'the declaration changes nothing in the answer');
});

test('verifyCommands enforces command_policy.lexer quoting, backslash, pattern, argtracking and segment scope rules', () => {
  const root = fixture.root;
  const nt = (name: string, id: string) => ({ name, declaration: `src:${root}/xml@1/x/${id}`, grammar: 'synthetic-tree@1' });
  const def = (words: string[], params: unknown[], id: string) => ({
    entry: id.repeat(64),
    kind: 'definition',
    statement: words.join(' '),
    reference: `tree:${root}/commands/${words.join('/')}@${id.repeat(64)}`,
    data: { words, signatures: [{ id: '1', params, reference: `src:${root}/xml@1/x/${words.join('_')}/arguments` }] },
  });
  const tree = lockedTree([
    { schema: 'run-knowledge@1', run: fixture.run, root, nodes: 7, entries: 4 },
    { path: '/', reference: `tree:${root}/`, name: '', children: [{ name: 'commands', path: '/commands' }], entries: [] },
    { path: '/commands', reference: `tree:${root}/commands`, name: 'commands', children: [{ name: 'demo', path: '/commands/demo' }], entries: [] },
    { path: '/commands/demo', reference: `tree:${root}/commands/demo`, name: 'demo', children: [
      { name: 'real', path: '/commands/demo/real' },
      { name: 'tag', path: '/commands/demo/tag' },
      { name: 'regex', path: '/commands/demo/regex' },
      { name: 'xitem', path: '/commands/demo/xitem' },
    ], entries: [] },
    { path: '/commands/demo/real', reference: `tree:${root}/commands/demo/real`, name: 'real', children: [], entries: [
      def(['demo', 'real'], [
        { name: 'name', type: 'string', native_type: nt('STRING', 'n') },
        { name: 'ip', type: 'ipv4', native_type: nt('IPADDR', 'i') },
        { name: 'port', type: 'port', native_type: nt('U16', 'p') },
      ], '1'),
    ] },
    { path: '/commands/demo/tag', reference: `tree:${root}/commands/demo/tag`, name: 'tag', children: [], entries: [
      def(['demo', 'tag'], [
        { name: 'key', type: 'string', native_type: nt('STRING', 'k') },
        { name: 'val', type: 'string', native_type: nt('STRING', 'v') },
      ], '2'),
    ] },
    { path: '/commands/demo/regex', reference: `tree:${root}/commands/demo/regex`, name: 'regex', children: [], entries: [
      def(['demo', 'regex'], [
        { name: 'name', type: 'string', native_type: nt('STRING', 'rn') },
        { name: 'pat', type: 'string', native_type: nt('STRING', 'rp') },
      ], '3'),
    ] },
    { path: '/commands/demo/xitem', reference: `tree:${root}/commands/demo/xitem`, name: 'xitem', children: [], entries: [
      def(['demo', 'xitem'], [
        { name: 'token', type: 'string', native_type: nt('XSTRING', 'xt') },
      ], '4'),
    ] },
  ], { run: fixture.run, root });
  assert.notEqual(typeof tree, 'string');
  const lexer = {
    quote_chars: ['"'],
    backslash_escape: false,
    quoted_native_types: ['STRING'],
    argtracking_native_types: ['IPADDR', 'IPMASK', 'XSTRING'],
    unquoted_native_patterns: {
      STRING: { global: '^[A-Za-z0-9.:/_~@-]+$', segment: '^[A-Za-z0-9.:/_~-]+$' },
      XSTRING: { global: '^[A-Za-z0-9_.:-]+$' },
    },
    untracked_unquoted_forbid_patterns: {
      STRING: ['^[0-9]{1,10}$', '^(?:[0-9]{1,3}\\.){3}[0-9]{1,3}$'],
    },
  };
  const policy = { schema: 'command-policy@1', read_only: [], inverse_rules: [], lexer };
  const lexSource: LookupSource = { tree: tree as LookupSource['tree'], run: { run: fixture.run, root, command_policy: policy } };

  const [quotedIp, validReal, literalBackslash, badEscape, singleQuoted, untrackedNum, quotedNum, trackedNum, quotedX, segAtGlobal] = verifyCommands(lexSource, [
    'demo real "r1" "192.0.2.10" 8080',
    'demo real "r1" 192.0.2.10 8080',
    'demo regex "p1" "\\.jpg$"',
    'demo regex "p1" "a\\"b"',
    "demo regex 'p1' \"\\.jpg$\"",
    'demo tag key1 12345',
    'demo tag key1 "12345"',
    'demo real 12345 192.0.2.10 8080',
    'demo xitem "abc"',
    'demo tag user@dom ok',
  ]);
  assert.equal(quotedIp!.matched, false);
  assert.match(quotedIp!.diagnostic ?? '', /argument 2, ip \(native type IPADDR\).*takes no quotes/);
  assert.equal(validReal!.matched, true);
  assert.equal(literalBackslash!.matched, true);
  assert.equal(literalBackslash!.parameters[1]?.value, '\\.jpg$');
  assert.equal(badEscape!.matched, false);
  assert.match(badEscape!.diagnostic ?? '', /backslash_escape=false/);
  assert.equal(singleQuoted!.matched, false);
  assert.match(singleQuoted!.diagnostic ?? '', /禁止使用引号 '/);
  assert.equal(untrackedNum!.matched, false);
  assert.match(untrackedNum!.diagnostic ?? '', /"12345"/);
  assert.equal(quotedNum!.matched, true);
  assert.equal(trackedNum!.matched, true, 'signature with IPADDR enables argtracking');
  assert.equal(quotedX!.matched, false);
  assert.match(quotedX!.diagnostic ?? '', /XSTRING.*takes no quotes/);
  assert.equal(segAtGlobal!.matched, true, '@ allowed unquoted in global scope');

  // Segment scope forbids unquoted @ on STRING, while quoted "..." is accepted.
  const [segUnquoted, segQuoted] = verifyCommands(lexSource, ['demo tag user@dom ok', 'demo tag "user@dom" ok'], { segmentScope: true });
  assert.equal(segUnquoted!.matched, false);
  assert.match(segUnquoted!.diagnostic ?? '', /in a partition/);
  assert.equal(segQuoted!.matched, true);
});

test('repeated inline checks form one ordered verification including duplicate commands and misses', () => {
  const lines = ['show orbit beacon', 'orbit becon add', 'orbit beacon add "b 1" fast 3', 'orbit probe run "p1"',
    'orbit sync peer "p2"', 'orbit link on', 'show orbit beacon', 'orbit beacon remove "b 1"'];
  for (const count of [1, 2, 8]) {
    const commands = lines.slice(0, count);
    const args = parseLookupArgs(['--run', 'plan-run', '--check', commands[0]!, '--json', ...commands.slice(1).flatMap(line => ['--check', line])]);
    assert.equal(args.json, true);
    assert.ok('commands' in args);
    assert.deepEqual(args.commands, commands);
    const result = lookupCommandQa(source, { mode: 'verify', commands: args.commands });
    assert.equal(result.root, fixture.root);
    assert.deepEqual(result.verify_results?.map(row => row.line), commands);
    assert.equal(result.all_valid, count === 1);
    assert.equal(result.verify_results?.[0]?.read_only, true);
    if (count > 1) assert.equal(result.verify_results?.[1]?.status, 'not_command');
  }
});

test('inline checks reject missing and conflicting inputs while preserving file and mixed query forms', () => {
  const run = ['--run', 'plan-run'], check = ['--check', 'show orbit beacon'];
  const refused = (argv: string[]) => assert.throws(() => parseLookupArgs(argv),
    error => error instanceof CallFailure && error.category === 'invalid_parameters');
  refused([...run, ...check, '--check']);
  refused([...run, ...check, '--check', '--json']);
  refused([...run, ...check, '--check', '', ...check]);
  refused([...run, ...check, ...run, ...check]);
  refused([...run, ...check, '--json', ...check, '--json']);
  for (const option of ['--param', '--heads', '--text', '--node', '--commands-file']) {
    refused([...run, option, 'x', ...check, ...check]);
    refused([...run, ...check, ...check, option, 'x']);
  }
  assert.deepEqual(parseLookupArgs([...run, '--commands-file', 'commands.json']), { run: 'plan-run', json: false, file: 'commands.json' });
  assert.deepEqual(parseLookupArgs([...run, '--heads', 'orbit', '--param', 'orbit link', '--text', 'a link', '--node', '/manual']), {
    run: 'plan-run', json: false, requests: [{ mode: 'heads', query: 'orbit' }, { mode: 'param', query: 'orbit link' }, { mode: 'text', query: 'a link' }, { mode: 'node', query: '/manual' }],
  });
});

test('a single query keeps full output and mixed queries retain ordered successes, refusals and unknown coverage', () => {
  const add = { mode: 'param', query: 'orbit beacon add' } as const;
  const heads = { mode: 'heads', query: 'orbit beacon' } as const;
  for (const request of [add, heads]) {
    const expected = lookupCommandQa(source, request);
    assert.equal(lookupBatch(source, [request]).text, expected.text);
    assert.deepEqual(JSON.parse(lookupBatch(source, [request], true).text), expected);
  }
  const missing = { mode: 'param', query: 'unknown' } as const;
  const invalid = { mode: 'heads', query: '"wrong"' } as const;
  const partial = sourceOf(fixture);
  const noManual = { ...partial, tree: { ...partial.tree, nodes: new Map([...partial.tree.nodes].filter(([path]) => !path.startsWith('/manual'))) } };
  const result = lookupBatch(noManual, [heads, invalid, missing, heads], true);
  assert.equal(result.failed, true);
  const rows = JSON.parse(result.text);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0], lookupCommandQa(noManual, heads));
  assert.equal(rows[1].position, 2);
  assert.equal(rows[1].error.category, 'invalid_parameters');
  assert.equal(rows[2].matched, false);
  assert.equal(rows[2].evidence_status, 'partial_search');
  assert.deepEqual(rows[3], rows[0]);
});

test('the command summary carries declared constraints and references without the arguments or full manual windows', () => {
  const reference = `tree:${fixture.root}/manual/cli-orbit/parameter@${'e'.repeat(64)}`;
  const statement = 'synthetic credential position';
  const withRules = sourceOf(fixture, {
    policy: { schema: 'command-policy@1', read_only: [], inverse_rules: [{ source_prefix: '/commands', inverse_prefix: '/commands/no' }],
      credentials: [{ command_prefix: '/commands/orbit/beacon/add', parameter: 1, source: statement }] },
    valueDomains: [{ commands: ['orbit beacon add'], parameter: 'arg1', reference, row: 'synthetic constraint !', rules: [{ kind: 'forbidden_characters', characters: ['!'], quote: 'synthetic constraint !' }] }],
  });
  const { failed, text } = lookupBatch(withRules, [{ mode: 'param', query: 'orbit beacon add name confidential' }, { mode: 'heads', query: 'orbit bulk' }]);
  assert.equal(failed, false);
  assert.ok(text.includes(reference));
  // The owner's answer of 2026-12-20 (item 8): the summary says nothing of a position the product declares as a credential.
  assert.ok(!text.includes(statement));
  assert.ok(text.includes('1..64') && text.includes('no orbit beacon add'));
  assert.ok(!text.includes('confidential'));
  assert.equal(text.split('\n').filter(line => line.startsWith('orbit bulk w')).length, LOOKUP_BOUNDS.branchHeads);
  assert.match(text, /more are not listed\. All next words, with their number of commands: .*w\d+\(\d+\).*--heads 'orbit bulk <next word>'/);
});

test('oversized results leave intact entries in the correct positions and the response stays within the batch budget', () => {
  const huge = sourceOf(lookupFixture());
  const node = huge.tree.nodes.get('/commands/orbit/beacon/add')!;
  const def = node.entries.find((e: { kind: string }) => e.kind === 'definition');
  def.data.signatures[0].params[0].values = ['x'.repeat(LOOKUP_BOUNDS.windowChars * 2)];
  const large = { mode: 'param', query: 'orbit beacon add' } as const;
  const small = { mode: 'heads', query: 'orbit link' } as const;
  for (const json of [true, false]) {
    const batch = lookupBatch(huge, [large, small], json);
    assert.ok(batch.failed && batch.text.length <= LOOKUP_BOUNDS.windowChars);
    if (json) {
      const rows = JSON.parse(batch.text);
      assert.equal(rows[0].bounds.truncated, true);
      assert.deepEqual(rows[1], lookupCommandQa(huge, small));
    } else {
      assert.ok(batch.text.includes('[1/2 --param]') && batch.text.includes('[2/2 --heads]') && batch.text.includes('orbit link on'));
    }
  }
});

/** A run with a small manual of its own. Each chapter lists its texts with their line; without `placed` the entries have no line numbers, as an older Hub gives them. */
function smallRun(heads: Record<string, number>, chapters: Record<string, Array<[number, string, Record<string, unknown>?]>>, placed = true, beside: Record<string, Array<[block: number, statement: string]>> = {}): LookupSource {
  const nodes = new Map<string, { path: string; name: string; children: Array<{ name: string; path: string }>; entries: unknown[] }>([['/', { path: '/', name: '', children: [], entries: [] }]]);
  const at = (names: string[]) => names.reduce((parent, name) => {
    const path = `${parent.path === '/' ? '' : parent.path}/${name.replaceAll('/', '%2F')}`, node = nodes.get(path) ?? { path, name, children: [], entries: [] };
    if (!nodes.has(path)) { nodes.set(path, node); parent.children.push({ name, path }); }
    return node;
  }, nodes.get('/')!);
  const add = (node: { path: string; entries: unknown[] }, kind: string, statement: string, data: unknown, line?: number) => {
    const entry = `${nodes.size}${node.entries.length}`.padEnd(64, 'a');
    node.entries.push({ entry, kind, statement, reference: `tree:${fixture.root}${node.path}@${entry}`, data, ...(line === undefined ? {} : { fragments: [`src:${SOURCE_CLI}/text@1/l/${line}`] }) });
  };
  for (const [line, count] of Object.entries(heads)) add(at(['commands', ...line.split(' ')]), 'definition', line, { words: line.split(' '), signatures: [{ id: '1', params: Array.from({ length: count }, (_, i) => ({ name: `arg${i + 1}`, type: 'string', optional: true })), reference: `src:${SOURCE_CLI}/xml@1/x/${line.replaceAll(' ', '/')}` }] });
  for (const [line, texts] of Object.entries(beside)) for (const [block, statement] of texts) { const node = at(['commands', ...line.split(' ')]); add(node, 'behaviour', statement, { form: 'text', section_path: ['Box'], words: line.split(' ') }); Object.assign(node.entries.at(-1)!, { fragments: [`src:${SOURCE_CLI}/markdown@1/b/${block}/Box`] }); }
  at(['manual']);
  for (const [chapter, texts] of Object.entries(chapters)) for (const [line, statement, data] of texts) add(at(['manual', 'box', chapter]), 'behaviour', statement, { form: 'text', manual_name: 'box', section_path: [chapter], ...data }, placed ? line : undefined);
  const tree = lockedTree([{ schema: 'run-knowledge@1', run: fixture.run, root: fixture.root, nodes: nodes.size, entries: 0 }, ...nodes.values()], { run: fixture.run, root: fixture.root });
  if (typeof tree === 'string') throw new Error(tree);
  return { tree, run: { run: fixture.run, root: fixture.root, product: 'box', version: '1' } };
}
const BOX = { 'pool on': 0, 'pool off': 0, 'pool method': 3, 'pool compat rollback': 1, 'show pool': 0 };
const CHAPTERS: Parameters<typeof smallRun>[1] = {
  Modes: [[1, '**pool** *{on|off}*'], [3, 'It turns all of it on or off.']],
  Methods: [
    [11, '**pool method** *<name> [method]*'], [13, 'It sets the method of a pool.'], [21, '**pool method** *<name>* **rr**'], [23, 'One after the other.'],
    [31, '**pool method** *<name>* **lc** *[step]*'], [33, 'The one with the fewest connections.'], [35, '| step | how fine the count is |', { form: 'table_row', parameter: { commands: ['show pool'], name: 'step' } }],
  ],
  'A/B': [[41, 'Another topic, with a round\nrobin of its own.'], [51, '**pool compat upgrade** *<url>*', { form: 'signature_drift' }], [53, 'It installs a pack.']],
};
const answerTo = (from: LookupSource, mode: 'param' | 'text' | 'node', query: string) => lookupCommandQa(from, { mode, query });

test('param shows what stands under the headings of the command and no more, and the value in the question brings the heading for that value', () => {
  const box = smallRun(BOX, CHAPTERS), statements = (query: string) => shown(answerTo(box, 'param', query).text).filter((e) => e.node.startsWith('/manual')).map((e) => e.statement);
  for (const word of ['on', 'off']) assert.deepEqual(statements(`pool ${word}`), CHAPTERS.Modes!.map(([, statement]) => statement));
  assert.deepEqual(statements('pool method'), CHAPTERS.Methods!.map(([, statement]) => statement), 'no text of the next chapter');
  const lc = answerTo(box, 'param', 'pool method "p1" lc 3').text;
  assert.deepEqual(statements('pool method "p1" lc 3'), [31, 33, 35, 11, 13].map((line) => CHAPTERS.Methods!.find(([at]) => at === line)![1]));
  assert.match(lc, /^# More headings of this command, each for a value \(1\): <name> rr\. The value brings its text, as in --param 'pool method <name> rr'\.$/m);
  // The import had linked the row to an earlier heading; it is no note on that command.
  assert.ok(!answerTo(box, 'param', 'show pool').text.includes('how fine the count is'));
  // An example in another chapter counts by its first words: its argument may hold what no command line can.
  const example = 'Box(config)#pool method p1 "GET /a HTTP/1.0\\r\\n"', more = answerTo(smallRun(BOX, { ...CHAPTERS, More: [[61, example], [63, 'Box(config)#pool compat rollback 1']] }), 'param', 'pool method').text;
  assert.match(more, /^# Examples \(1\/1\):$/m); assert.equal(shown(more).at(-1)!.statement, example);
});

test('the headings of one command share the room of one window, and those without room are named', () => {
  const values = Array.from({ length: 40 }, (_, i) => `v${i}`), lines = values.flatMap((value, i): Array<[number, string]> => [[i * 10 + 1, `**pool method** *<name>* **${value}**`], [i * 10 + 3, `${value} `.repeat(120)]]);
  const { text, bounds } = answerTo(smallRun(BOX, { Methods: lines }), 'param', 'pool method');
  assert.ok(text.length < LOOKUP_BOUNDS.windowChars * 2, String(text.length));
  assert.match(text, /^# More headings of this command, each for a value \(\d+\): .*<name> v39\./m);
  assert.ok(bounds.notes.some((note) => /^headings \d+\/40$/.test(note)), bounds.notes.join());
});

test('words that are no command are answered with the heading or the text the manual has for them, and denied only when it has none', () => {
  const box = smallRun(BOX, CHAPTERS), denied = /^# Disclosure:/m;
  const branch = answerTo(box, 'param', 'pool');
  assert.deepEqual([branch.matched, branch.evidence_status], [false, 'found']);
  assert.ok(branch.text.includes('It turns all of it on or off.')); assert.doesNotMatch(branch.text, denied);
  const absent = answerTo(box, 'param', 'pool compat upgrade');
  assert.match(absent.text, /^# Manual drift: present as manual signature but absent from locked command tree:$/m);
  assert.ok(absent.text.includes('It installs a pack.') && absent.references.length === 2); assert.doesNotMatch(absent.text, denied);
  assert.equal(absent.disclosure_rule, undefined);
  // The manual writes as a parameter what the tree has as a word.
  const shorter = answerTo(smallRun(BOX, { ...CHAPTERS, Compat: [[61, '**pool compat** *<direction>*'], [63, 'It changes the pack.']] }), 'param', 'pool compat rollback').text;
  assert.match(shorter, /^# Manual: no heading names this command\. The heading "pool compat", which it begins with, is no command of the tree:\n# Manual under pool compat \(box > Compat, 2\/2 entries\):$/m); assert.ok(shorter.includes('It changes the pack.'));
  const words = answerTo(box, 'param', 'round robin');
  assert.match(words.text, /^# Manual text: 1 of 12 entries have these words; --text 'round robin' prints them\.$/m); assert.doesNotMatch(words.text, denied);
  const none = answerTo(box, 'param', 'least connections');
  assert.equal(none.evidence_status, 'not_in_manual'); assert.match(none.text, /none of the 12 entries of the manual has them/);
});

test('text finds a passage by its words, over line breaks and markup, and says how it found it', () => {
  const box = smallRun(BOX, CHAPTERS), found = (query: string) => { const answer = answerTo(box, 'text', query); return [answer.matched, answer.text.split('\n')[0], shown(answer.text).map((e) => e.lines)]; };
  assert.deepEqual(found('Round Robin of'), [true, '# Manual text: 1 of 12 entries have "Round Robin of":', ['41']]);
  assert.deepEqual(found('pack installs'), [true, '# Manual text: 1 of 12 entries have each word of "pack installs", none has it as written:', ['53']]);
  assert.deepEqual(found('no such thing'), [false, '# Manual text: none of the 12 entries has "no such thing", nor all of its words.', []]);
  assert.match(answerTo(box, 'text', 'the fewest').text, /  under pool method <name> lc$/m, 'a passage names its command');
  assert.match(answerTo(box, 'text', 'A/B').text, /^# Chapters with these words in their title \(1\): \/manual\/box\/A%2FB\. --node '\/manual\/box\/A%2FB' prints one\.$/m);
  const many = smallRun(BOX, Object.fromEntries(Array.from({ length: LOOKUP_BOUNDS.rowEntries + 3 }, (_, i) => [`Example ${i}`, [[i + 1, `Text ${i}.`]] as Array<[number, string]>])));
  assert.match(answerTo(many, 'text', 'example').text, new RegExp(`^# Chapters with these words in their title \\(the first ${LOOKUP_BOUNDS.rowEntries} of ${LOOKUP_BOUNDS.rowEntries + 3}\\): /manual/box/Example 0, `, 'm'));
  assert.throws(() => answerTo(box, 'text', ' ** '), (e: Error & { category?: string }) => e.category === 'invalid_parameters');
});

test('node prints one node from its path, from the names as they are, or from the entry that a reference names', () => {
  const box = smallRun(BOX, CHAPTERS), path = '/manual/box/A%2FB', whole = answerTo(box, 'node', path);
  assert.deepEqual(shown(whole.text).map((e) => e.lines), ['41', '51', '53']); assert.match(whole.text, /^# Entries 1-3 of 3:$/m);
  // Of 174 recomposers of one compile ten left the slash out that a path begins with, and each asked a second time.
  for (const same of ['/manual/box/A/B', `tree:${fixture.root}${path}`, 'manual/box/A%2FB', ' manual/box/A/B']) assert.equal(answerTo(box, 'node', same).text, whole.text, same);
  assert.equal(answerTo(box, 'param', path).text, whole.text, 'a path asked for as a command');
  const last = shown(whole.text).at(-1)!, [front, entry] = last.reference.split('@');
  for (const reference of [last.reference, `${front!.replace(fixture.root, fixture.root.slice(0, 12))}@${entry!.slice(0, 12)}`]) assert.deepEqual(shown(answerTo(box, 'node', reference).text).map((e) => e.lines), ['53'], reference);
  assert.match(answerTo(box, 'node', '/manual/box').text, /^  children \(3\): Modes, Methods, A\/B$/m);
  const refused = (query: string, fact: RegExp) => assert.throws(() => answerTo(box, 'node', query), (e: Error) => e instanceof CallFailure && fact.test(`${e.fact} ${e.next_action}`), query);
  refused('/manual/box/Moods', /no node \/manual\/box\/Moods .*\/manual\/box has these nodes below it: Modes, Methods, A\/B/);
  refused('manual/box/Moods', /no node \/manual\/box\/Moods .*\/manual\/box has these nodes below it: Modes, Methods, A\/B/);
  refused(`tree:${'0'.repeat(64)}${path}`, /of the root 000000000000, and this run holds the root/);
  refused(`tree:${fixture.root}${path}@${'f'.repeat(64)}`, /has no entry ffffffffffff/);
  refused('Modes', /"Modes", which is no path and no reference/);
});

// The tree of one build has the manual of each command at its node. Writers were told of eight texts that no entry has them, and of 14 commands that the manual does not name them.
test('what the manual says at the node of a command is found by its words, and stands in the answer about the command in the order of the manual', () => {
  const box = smallRun({ 'pool on': 0, 'pool off': 0 }, {}, true, { 'pool on': [[8, 'Example: Box#pool on'], [7, 'It is not supported in a partition.']] }), on = answerTo(box, 'param', 'pool on').text;
  assert.match(on, /^# Manual at this command \(2\/2 entries\):\n# \/commands\/pool\/on$/m);
  assert.deepEqual(shown(on).slice(-2).map((e) => e.statement), ['It is not supported in a partition.', 'Example: Box#pool on']);
  assert.match(answerTo(box, 'text', 'not supported in a partition').text, /^# Manual text: 1 of 2 entries have "not supported in a partition":\n# \/commands\/pool\/on$/m);
  assert.match(answerTo(box, 'param', 'pool off').text, /^# Manual: /m, 'another command does not get it');
});

test('a manual without line numbers is searched for the words of the command instead of being denied', () => {
  const box = smallRun(BOX, { ...CHAPTERS, More: [[61, 'Look at it with “**show\npool**”.']] }, false);
  const on = answerTo(box, 'param', 'pool on').text;
  assert.match(on, /^# Manual: the entries of this run have no line numbers, .* Entries that have its words \(1\/1\):$/m); assert.ok(on.includes('**pool** *{on|off}*'));
  assert.ok(answerTo(box, 'param', 'show pool').text.includes('Look at it with'));
  assert.match(answerTo(smallRun({ ...BOX, 'pool sync': 0 }, CHAPTERS), 'param', 'pool sync').text, /^# Manual: no heading names this command, and none of the 12 entries has its words\.$/m);
});

test('what the manual says of a command beneath the heading of another is printed with the command, once, with the heading it stands beneath', () => {
  const said = 'It turns a pool on. A pool is off by default.', run = smallRun(BOX, { Start: [[1, '**pool on**'], [3, said, { also_describes: [{ text: 'A pool is off by default.', commands: ['pool method', 'pool on'] }] }], [5, 'It takes effect at once.']], Methods: [[11, '**pool method** *<name> [method]*'], [13, 'It sets the method of a pool.']] });
  const method = lookupParam(run, 'pool method');
  assert.match(method, /^# Manual under pool method \(box > Methods, 2\/2 entries\):$/m);
  assert.match(method, /^# The manual on this command beneath other headings \(1\/1 entries\):\n# \/manual\/box\/Start\n· Ref tree:\S+  src [0-9a-f]{12} line 3  under pool on\nIt turns a pool on\. A pool is off by default\.$/m);
  assert.ok(!method.includes('It takes effect at once.'), 'only the passage that is declared');
  assert.ok(lookupCommandQa(run, { mode: 'param', query: 'pool method' }).references.some((one) => one.reference.startsWith(`tree:${fixture.root}/manual/box/Start@`)));
  const own = lookupParam(run, 'pool on');
  assert.equal(own.split(said).length, 2, 'beneath its own heading it is said once'); assert.ok(!own.includes('beneath other headings'));
  assert.ok(!lookupParam(run, 'show pool').includes('beneath other headings'));
});

test('such a passage is found at the node of a command too, one text is printed once, and each that has no room is named by its reference', () => {
  const beside = smallRun(BOX, {}, true, { 'pool on': [[1, 'It turns a pool on. A pool is off by default.']], 'pool method': [[3, 'It sets the method of a pool.']] });
  const entry = (beside.tree.nodes.get('/commands/pool/on')!.entries as Array<Record<string, any>>).find((one) => one.kind === 'behaviour')!;
  entry.data.also_describes = [{ text: 'A pool is off by default.', commands: ['pool method'] }];
  assert.match(lookupParam(beside, 'pool method'), /^# The manual on this command beneath other headings \(1\/1 entries\):\n# \/commands\/pool\/on\n/m);
  const also = { also_describes: [{ text: 'Off by default.', commands: ['pool method'] }] }, long = (n: number): string => `Off by default. ${String(n).repeat(900)}`;
  const many = lookupParam(smallRun(BOX, { ...Object.fromEntries([0, 1, 2, 3, 4].map((n) => [`C${n}`, [[n + 1, long(n), also]]])), Again: [[9, long(0), also]] } as Parameters<typeof smallRun>[1]), 'pool method');
  const [, shown, all] = /beneath other headings \((\d+)\/(\d+) entries\)/.exec(many)!, omitted = /^# Omitted (\d+) entries; --node prints each: (.*)\.$/m.exec(many)!;
  assert.equal(all, '5', 'the same text of a sixth chapter is no further entry'); assert.equal(Number(shown) + Number(omitted[1]), 5); assert.equal(omitted[2]!.split(', ').length, Number(omitted[1]));
});

test('of two tables with one head each has it above its rows, and of the entries that have no room each chapter is named once, by the first of them', () => {
  const also = { also_describes: [{ text: '|', commands: ['pool method'] }] }, HEAD = '| suite | v3 |', rows = (from: number, name: string, count: number): Array<[number, string, Record<string, unknown>]> => [[from, HEAD, also], ...Array.from({ length: count }, (_, n): [number, string, Record<string, unknown>] => [from + 2 + n, `| ${name}-${n} | Y |`, also])];
  const two = lookupParam(smallRun(BOX, { Old: rows(1, 'A', 2), New: rows(21, 'B', 2) }), 'pool method').split('\n').filter((line) => line.startsWith('|'));
  assert.deepEqual(two, [HEAD, '| A-0 | Y |', '| A-1 | Y |', HEAD, '| B-0 | Y |', '| B-1 | Y |']);
  const many = lookupParam(smallRun(BOX, { Old: rows(1, 'A', 30), New: rows(61, 'B', 30) }), 'pool method'), omitted = many.split('\n').find((line) => line.startsWith('# Omitted'))!;
  assert.match(omitted, /^# Omitted 50 entries/); assert.deepEqual(omitted.match(/tree:[^@]*\/(?:Old|New)@/g)!.map((one) => one.slice(-4, -1)), ['Old', 'New']);
});
