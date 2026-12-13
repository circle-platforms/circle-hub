import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BULK, lookupFixture, REPORT_ENTRIES, SOURCE_APP, SOURCE_CLI, type LookupFixture } from '../testing/lookup-fixture.ts';
import { parseLookupArgs } from '../tools/cmd-lookup.ts';
import { CallFailure } from './call-error.ts';
import { blockPositions, buildDualTrackAnswer, LOOKUP_BOUNDS, lookupBatch, lookupCommandQa, lookupHeads, lookupParam, stripInlineProvenanceTags, verifyCommands, type LookupSource } from './cmd-lookup.ts';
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
    if (!line.startsWith('· 引用 ')) continue;
    const h = /^· 引用 (tree:\S+?)(?:  源 ([0-9a-f]{12}) 行 (\d+(?:-\d+)?))?(?:  适用 .*)?$/.exec(line);
    assert.ok(h, `heading line: ${line}`);
    const body: string[] = [];
    let j = i + 1;
    for (; j < lines.length && !lines[j]!.startsWith('· 引用 ') && !lines[j]!.startsWith('# '); j++) body.push(lines[j]!);
    found.push({ reference: h[1]!, statement: body.join('\n'), source: h[2] ?? null, lines: h[3] ?? null, node, partial: (lines[j] ?? '').startsWith('# （上一条共') });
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
  assert.match(answer, /共 2 条/); assert.match(answer, /下一词（2 个[^）]*）：add\(1\)、remove\(1\)/);
  noLine(answer, 'orbit link'); assert.match(answer, /--param/);
  assert.deepEqual(lookupHeads(source, 'orbit link').split('\n').filter((l) => l.startsWith('orbit link')), ['orbit link <arg1:string/ipv4>', 'orbit link off', 'orbit link on']);
  const bulk = lookupHeads(source, 'orbit bulk');
  assert.equal(bulk.split('\n').filter((l) => /^orbit bulk w\d\d /.test(l)).length, LOOKUP_BOUNDS.heads);
  assert.match(bulk, new RegExp(`共 ${BULK} 条，显示前 60 条`)); assert.match(bulk, /还有 5 条没有列出/); assert.match(bulk, /更长的前缀/);
  noLine(bulk, 'orbit bulk w64 <arg1:string>');
  const miss = lookupHeads(source, 'orbit becon');
  assert.match(miss, /没有命令头 orbit becon/); assert.match(miss, /orbit 之下的下一词（6 个）：beacon、bulk、link、probe、report、sync/); assert.match(miss, /以 becon 开头的下一词：无/);
  assert.match(lookupHeads(source, 'orbit bea'), /以 bea 开头的下一词：beacon/);
});

test('param answers definitions, longest matching head, unchecked constraints, forms count and subheads', () => {
  const answer = lookupParam(source, 'orbit beacon add "b1" fast 3');
  assert.match(answer, /^# 命令 orbit beacon add/m);
  const definition = fixture.reference('/commands/orbit/beacon/add', 'orbit beacon add <arg1');
  const signature = fixture.reference('/commands/orbit/beacon/add', 'orbit beacon add <name>');
  const entries = shown(answer);
  const first = entries.find((e) => e.reference === definition)!;
  assert.equal(first.statement, fixture.statements.get(definition));
  for (const text of ['<arg2:{fast|slow}>', '[<arg3:int 1..64="8">]', '<arg1:string 1..40>', 'arg3: Retry count', '级别：CLI_LEVEL_CONFIG']) assert.ok(first.statement.includes(text));
  assert.equal(first.source, null);
  assert.deepEqual([entries.find((e) => e.reference === signature)!.statement, entries.find((e) => e.reference === signature)!.source, entries.find((e) => e.reference === signature)!.lines], ['orbit beacon add <name> <mode> [retries]', cli, '120']);
  assert.ok(first.reference.startsWith(`tree:${fixture.root}/commands/orbit/beacon/add@`));
  assert.match(answer, /其余 3 个词.*按参数处理/); assert.doesNotMatch(answer, /种参数形式/); assert.doesNotMatch(answer, /之下还有/);
  assert.match(lookupParam(source, 'orbit link'), /^# 命令树有 2 种参数形式/m);
  assert.match(lookupParam(source, 'orbit link'), /^# orbit link 之下还有 2 条命令头（下一词 off、on）：--heads 'orbit link' 列出它们的语法行。$/m);
  assert.equal(lookupParam(source, 'orbit beacon add'), answer.replace(/^# 其余 3 个词.*\n/m, ''));
  assert.match(lookupParam(source, 'orbit link on'), /^# 命令 orbit link on/m);
  assert.match(lookupParam(source, 'orbit link nonesuch'), /^# 命令 orbit link/m);
  assert.match(lookupParam(source, 'orbit probe wait'), /arg1.*没有解读.*\[1-x\]/);
});

test('param renders manual windows, line pointers, extra parameter rows, bounded windows, bold anchors and missing signatures', () => {
  const answer = lookupParam(source, 'orbit beacon add');
  const win = shown(answer.split('# 手册对这条命令')[0]!.trimEnd()).filter((e) => e.node.startsWith('/manual/cli-orbit') && e.source === cli);
  assert.deepEqual(win.map((e) => e.lines), ['121', '123-124', '126', '128', '129']);
  assert.deepEqual(win.map((e) => e.node), ['/manual/cli-orbit/信标管理', '/manual/cli-orbit/信标管理', '/manual/cli-orbit/信标管理/参数', '/manual/cli-orbit/信标管理/参数', '/manual/cli-orbit/信标管理/参数']);
  for (const e of win) assert.equal(e.statement, fixture.statements.get(e.reference));
  for (const absent of ['前一条命令的尾部说明。', '该命令用于删除一个信标。', 'orbit beacon purge', '该命令用于启用链路。']) noLine(answer, absent);
  assert.match(answer, /共 5 条，全部显示/); assert.match(answer, new RegExp(`源 ${cli} 行 120`));
  const manual = fixture.files.get('manual.txt')!.toString('utf8').split('\n'), commands = fixture.files.get('commands.txt')!.toString('utf8').split('\n');
  assert.equal(manual[Number(/\/manual\/cli-orbit\/信标管理  （knowledge\/manual\.txt 第 (\d+) 行起）/.exec(answer)![1]) - 1], '# /manual/cli-orbit/信标管理');
  assert.equal(commands[Number(/\/commands\/orbit\/beacon\/add  （knowledge\/commands\.txt 第 (\d+) 行起）/.exec(answer)![1]) - 1], '# /commands/orbit/beacon/add');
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
  assert.match(rep, new RegExp(`共 ${REPORT_ENTRIES} 条，显示前 40 条`)); noLine(rep, '另一个章节里恰好落在');
  const next = fixture.reference('/manual/cli-orbit/报告管理', '第 41 条说明。');
  assert.ok(manual[Number(/没有显示的 10 条从 knowledge\/manual\.txt 第 (\d+) 行起/.exec(rep)![1]) - 1]!.startsWith(`· 引用 ${next}`));

  const long = lookupFixture();
  const node = long.rows.find((r) => r.path === '/manual/cli-orbit/信标管理')!;
  node.entries.find((e: { statement: string }) => e.statement.startsWith('该命令用于创建一个信标。')).statement = `该命令用于创建一个信标。${'。'.repeat(LOOKUP_BOUNDS.windowChars + 10)}`;
  assert.match(lookupParam(sourceOf(long, { text: false }), 'orbit beacon add'), /字数上限/);
  assert.match(lookupParam(source, 'orbit sync peer'), /^# 手册：锁定树里没有这条命令的手册签名条目/m);

  const probeWin = shown(lookupParam(source, 'orbit probe run "p1"').split('# 手册里')[0]!.trimEnd()).filter((e) => e.node.startsWith('/manual/'));
  assert.deepEqual(probeWin.map((e) => e.lines), ['600', '601', '603']);
  assert.match(lookupParam(source, 'orbit probe wait'), /到同源下一条命令签名行（没有）即这份源文件末尾/);
});

test('param shows inverse policy, read-only, confirmations, misses, case sensitivity, branches, drift, fidelity, determinism and errors', () => {
  assert.match(lookupParam(source, 'orbit beacon add'), /^# 逆操作（产品规则：no orbit beacon add）/m);
  assert.match(lookupParam(source, 'orbit link on'), /^# 逆操作（产品声明的互逆取值 on\/off：同级的另一条命令 orbit link off）/m);
  assert.match(lookupParam(source, 'no orbit beacon add'), /^# 逆操作（产品规则：orbit beacon add）/m);
  assert.match(lookupParam(source, 'show orbit beacon'), /^# 这条命令在产品声明的只读前缀 \/commands\/show 下/m);
  assert.match(lookupParam(source, 'orbit probe run x'), /^# 确认提示（产品声明）：提示符 proceed:，应答 YES/m);
  assert.match(lookupParam(sourceOf(fixture, { policy: null }), 'orbit beacon add'), /^# run\.json 里没有产品声明的命令规则（command_policy）/m);
  assert.match(lookupParam(sourceOf(fixture, { policy: { schema: 'command-policy@1', read_only: 'x' } }), 'orbit beacon add'), /^# run\.json 的 command_policy 读不出来/m);

  const typo = lookupParam(source, 'orbit becon add');
  assert.match(typo, /走到 orbit，下一个词 becon 不是它的下一词/); assert.match(typo, /以 becon 开头的下一词：无/);
  assert.match(lookupParam(source, 'orbit beacon ad'), /以 ad 开头的下一词：add/);
  assert.match(lookupParam(source, 'beacon orbit add'), /词相同、顺序不同或多一个词的命令头/);
  assert.match(lookupParam(source, 'peer sync'), /^  orbit sync peer <arg1:string>$/m);
  assert.match(lookupParam(source, 'rollback peer'), /^# 第 1 个词 rollback 不是命令树的顶层命令词/m);
  assert.match(lookupParam(source, 'ORBIT beacon add'), /^# 命令词区分大小写，命令树不折叠：这里的词是 orbit，写的是 ORBIT。$/m);
  assert.match(lookupParam(source, 'orbit sync'), /^# 命令树里没有命令 orbit sync：它是分支，不是完整命令/m);
  assert.match(lookupParam(source, 'orbit beacon purge'), /手册有以它为签名行的段落，命令树没有这条命令/);

  for (const q of ['orbit beacon add', 'orbit link on', 'orbit report remove', 'orbit beacon purge', 'orbit sync']) {
    for (const e of shown(lookupParam(source, q))) {
      const full = fixture.statements.get(e.reference)!;
      assert.ok(e.partial ? e.statement.split('\n').every((l) => full.split('\n').includes(l)) : e.statement === full);
    }
  }
  const bare = lookupParam(sourceOf(fixture, { text: false }), 'orbit beacon add');
  assert.ok(!/第 \d+ 行起/.test(bare));
  assert.equal(bare.split('\n').filter((l) => !l.startsWith('# /') && !l.startsWith('# （上一条共') && !l.startsWith('# 这些示例')).join('\n'), lookupParam(source, 'orbit beacon add').split('\n').filter((l) => !l.startsWith('# /') && !l.startsWith('# （上一条共') && !l.startsWith('# 这些示例')).join('\n'));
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
  assert.match(domainParam, /^# 参数取值范围：arg1\(string: 长度 1\.\.40\)/m);
  assert.match(domainParam, /^# 参数取值限制（value_domains，共 1 条）：\n# · 参数 arg1：禁用字符 !\n· 引用 tree:/m);
  assert.ok(domainParam.includes('| name | 禁用 ! |'));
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
  const cleaned = stripInlineProvenanceTags(`设置命令如下 [src:${'a'.repeat(64)}/doc@1]：\n· 引用 ${treeRef}\norbit link on [${'rec'.padEnd(3)}:${'d'.repeat(64)}]\n# 核对正确：orbit link on\n  路径：/commands/orbit/link/on；只读无需逆操作；引用：${treeRef}\n`);
  assert.ok(!cleaned.includes('src:'), cleaned);
  assert.ok(!cleaned.includes('tree:'), cleaned);
  assert.ok(!cleaned.includes('rec:'), cleaned);
  assert.ok(!cleaned.includes('· 引用'), cleaned);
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
  assert.ok(!hit.member_text.includes('tree:') && !hit.member_text.includes('src:') && !hit.member_text.includes('· 引用'));
  assert.ok(hit.provenance_refs.length > 0 && hit.text.includes('· 引用 '));

  const versionedSource: LookupSource = { ...source, run: { ...source.run, product: 'APV', version: 'v10.2.3' } };
  const miss = lookupCommandQa(versionedSource, { mode: 'param', query: 'orbit becon add' });
  assert.equal(miss.matched, false);
  assert.equal(miss.evidence_status, 'not_in_manual');
  assert.equal(miss.searched_scope.complete_manual_searched, true);
  assert.ok(miss.disclosure_rule?.includes('APV v10.2.3 的现有手册和命令树里没有写这个问题'), miss.disclosure_rule);
  assert.ok(miss.disclosure_rule?.includes('禁止凭经验猜测或编造'), miss.disclosure_rule);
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

test('one to eight inline checks form one ordered verification including duplicate commands and misses', () => {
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

test('inline checks reject excess, missing and conflicting inputs while preserving file and mixed query forms', () => {
  const run = ['--run', 'plan-run'], check = ['--check', 'show orbit beacon'];
  const refused = (argv: string[]) => assert.throws(() => parseLookupArgs(argv),
    error => error instanceof CallFailure && error.category === 'invalid_parameters');
  refused([...run, ...Array(9).fill(check).flat()]);
  refused([...run, ...check, '--check']);
  refused([...run, ...check, '--check', '--json']);
  refused([...run, ...check, '--check', '', ...check]);
  refused([...run, ...check, ...run, ...check]);
  refused([...run, ...check, '--json', ...check, '--json']);
  for (const option of ['--param', '--heads', '--commands-file']) {
    refused([...run, option, 'x', ...check, ...check]);
    refused([...run, ...check, ...check, option, 'x']);
  }
  assert.deepEqual(parseLookupArgs([...run, '--commands-file', 'commands.json']), { run: 'plan-run', json: false, file: 'commands.json' });
  assert.deepEqual(parseLookupArgs([...run, '--heads', 'orbit', '--param', 'orbit link']), {
    run: 'plan-run', json: false, requests: [{ mode: 'heads', query: 'orbit' }, { mode: 'param', query: 'orbit link' }],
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
  assert.ok(text.includes(statement) && text.includes(reference));
  assert.ok(text.includes('1..64') && text.includes('no orbit beacon add'));
  assert.ok(!text.includes('confidential'));
  assert.equal(text.split('\n').filter(line => line.startsWith('orbit bulk w')).length, LOOKUP_BOUNDS.branchHeads);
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
  assert.throws(() => lookupBatch(source, Array(LOOKUP_BOUNDS.queries + 1).fill(small)));
});
