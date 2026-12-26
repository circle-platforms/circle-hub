import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { selectCatalog } from '../../../../../../hub/knowledge/catalog-selection.ts';
import { pathOf } from '../../../../../../hub/refs/api.ts';
import { lockedTree, selectedCatalog, SELECTION_LIMIT, UNREADABLE_PATH, type LockedTree } from './catalog-selection.ts';

type Row = { [key: string]: any };
const ROOT = 'c'.repeat(64);
const RUN = 'run_synthetic';
const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const signature = (id: string, params: Row[] = [{ name: 'pool', type: 'string', native_type: { name: 'STRING', declaration: `src:${ROOT}/xml@1/x/arg`, grammar: 'synthetic-tree@1' } }]) =>
  ({ id, reference: `src:${ROOT}/xml@1/x/${id}/arguments`, params });
const entry = (words: string[], id = '1', params?: Row[]) => ({ words, signatures: [signature(`${words.join('/')}${id}`, params)] });

function treeLines(entries: ReadonlyArray<{ words: string[]; signatures: unknown[] }>): Row[] {
  const nodes = new Map<string, Row>();
  const at = (path: string, name: string): Row => nodes.get(path) ?? nodes.set(path, { path, reference: `tree:${ROOT}${path}`, name, level: 'branch', digest: sha(`node ${path}`), children: [], entries: [] }).get(path)!;
  const top = at('/', '');
  at('/commands', 'commands'); top.children.push({ name: 'commands', path: '/commands', digest: sha('node /commands') });
  for (const row of entries) {
    let cur = at('/commands', 'commands');
    row.words.forEach((word, i) => {
      const p = pathOf(['commands', ...row.words.slice(0, i + 1)]);
      if (!(cur.children as Row[]).some((c) => c.name === word)) (cur.children as Row[]).push({ name: word, path: p, digest: sha(`node ${p}`) });
      cur = at(p, word);
    });
    const d = sha(`def ${cur.path} ${cur.entries.length}`);
    (cur.entries as Row[]).push({ entry: d, kind: 'definition', statement: row.words.join(' '), reference: `tree:${ROOT}${cur.path}@${d}`, data: { words: row.words, signatures: row.signatures } });
  }
  const rows = [...nodes.values()];
  return [{ schema: 'run-knowledge@1', run: RUN, root: ROOT, nodes: rows.length, entries: rows.reduce((n, r) => n + r.entries.length, 0) }, ...rows];
}

const treeFrom = (lines: Row[]): LockedTree => {
  const t = lockedTree(lines, { run: RUN, root: ROOT });
  if (typeof t === 'string') throw new Error(t);
  return t;
};

async function hubView(lines: Row[], selection: { base: string; lines: string[] }) {
  const byPath = new Map<string, Row>(lines.slice(1).map((r) => [String(r.path), r]));
  const byDigest = new Map<string, Row>(lines.slice(1).map((r) => [String(r.digest), r]));
  const body = (node: Row) => ({ name: node.name, height: 0, level: node.level, children: node.children.map((c: Row) => ({ name: c.name, digest: c.digest })), entries: node.entries.map((e: Row) => e.entry) });
  const rowOf = (path: string, e: Row) => ({ path, entry: e.entry, kind: e.kind, producers: Array.isArray(e.data?.signatures) ? ['command-tree'] : ['manual'], content: { kind: e.kind, statement: e.statement, data: e.data, applicability: null } });
  try {
    const view = await selectCatalog({
      root: ROOT,
      selection,
      declaration: { id: 'commands@1', entry_kind: 'definition', producer: 'command-tree', complete: true, case_sensitive: true } as never,
      nodeAt: async (segments: string[]) => { const n = byPath.get(segments.length ? pathOf(segments) : '/'); return n ? { digest: n.digest, node: body(n) as never } : null; },
      node: async (digest: string) => { const n = byDigest.get(digest); return n ? (body(n) as never) : null; },
      rowsAt: async (path: string) => new Map((byPath.get(path)?.entries ?? []).map((e: Row) => [e.entry, rowOf(path, e) as never])),
      entries: async (ids: string[]) => new Map(ids.map((id) => { for (const n of byPath.values()) for (const e of n.entries) if (e.entry === id) return [id, rowOf(n.path, e).content as never] as const; throw new Error('no such entry'); })),
    });
    return { entries: JSON.parse(JSON.stringify(view.entries())) };
  } catch (error) {
    return { missing: error instanceof RangeError ? error.message : UNREADABLE_PATH };
  }
}

const catalogEntries = [
  entry(['widget', 'health', 'interval'], '1', [signature('p').params[0], { name: 'value', type: 'int', native_type: { name: 'U16', declaration: `src:${ROOT}/xml@1/x/arg2`, grammar: 'synthetic-tree@1' } }]),
  entry(['widget', 'health', 'probe']), entry(['widget', 'pool', 'add']), entry(['widget', 'pool']), entry(['show', 'health']),
  entry(['gadget']), entry(['widget', 'overload'], 'a'), entry(['widget', 'overload'], 'b', [{ name: 'mode', type: 'string', native_type: { name: 'STRING', declaration: `src:${ROOT}/xml@1/x/mode`, grammar: 'synthetic-tree@1' } }]),
  entry(['widget', 'pooling']), entry(['café']), entry(['café'], '2'),
];
const lines = treeLines(catalogEntries);
lines.find((r) => r.path === '/commands/widget/pool/add')!.entries.push({ entry: 'd'.repeat(64), kind: 'definition', statement: 'widget pool add [manual text]', reference: `tree:${ROOT}/commands/widget/pool/add@${'d'.repeat(64)}`, data: { form: 'signature', manual_name: 'cli', words: ['widget', 'pool', 'add'], params: [] } });
lines.find((r) => r.path === '/commands/widget/health/probe')!.entries.push({ entry: 'e'.repeat(64), kind: 'definition', statement: 'broken', reference: `tree:${ROOT}/commands/widget/health/probe@${'e'.repeat(64)}`, data: { words: [], signatures: [] } });
const withManual = treeFrom(lines);

test('selectedCatalog matches Hub selectCatalog entry for entry including NFC normalization and skips manual signatures', async () => {
  for (const selected of [['widget health interval pool1 5'], ['widget pool add pool1', 'widget pool add pool1', 'show health pool1'], ['widget pool add "\\.jpg$"'], ['widget overload x', 'gadget'], ['widget health "interval" pool1', 'widget health probe pool1'], ['widget "health" interval pool1'], ['nothing here', 'widget', '', 'widget pool'], ['widget health interval \'pool1\' 5'], ['widget "unterminated'], ['widget pooling', 'widget pool'], ['café', 'café'], []]) {
    const selection = { base: '/commands', lines: selected };
    assert.deepEqual(selectedCatalog(withManual, selection), await hubView(lines, selection), JSON.stringify(selected));
  }
  const ans = selectedCatalog(withManual, { base: '/commands', lines: ['widget pool add p', 'widget overload x', 'widget health probe p'] });
  assert.ok('entries' in ans);
  assert.deepEqual(ans.entries.map((r) => r.words.join(' ')), ['widget health probe', 'widget overload', 'widget pool', 'widget pool add']);
  assert.equal(ans.entries.find((r) => r.words.join(' ') === 'widget overload')!.signatures.length, 2);
  assert.equal(ans.entries.find((r) => r.words.join(' ') === 'widget pool add')!.signatures.length, 1);
  assert.deepEqual(selectedCatalog(withManual, { base: '/nowhere', lines: ['widget'] }), { entries: [] });
  assert.ok('entries' in selectedCatalog(treeFrom(treeLines([{ words: ['widget', 'bare'], signatures: undefined as unknown as Row[] }])), { base: '/commands', lines: ['widget bare'] }, { allowMissingSignatures: true }));
});

/** The Hub refuses a selection in Chinese for the people who read it, the local one in English for the model that wrote the commands: the bounds are the same. */
const bounds = (text: string): string[] => text.match(/\d+/g) ?? [];
async function refusedAlike(tree: LockedTree, treeRows: Row[], commands: string[], limit: string): Promise<void> {
  const selection = { base: '/commands', lines: commands }, local = selectedCatalog(tree, selection), here = 'missing' in local ? local.missing : '', there = (await hubView(treeRows, selection)).missing ?? '';
  assert.match(there, /拆分计划后重核$/); assert.match(here, /, then check again$/); assert.doesNotMatch(here, /\bplan\b/, 'a recomposer reads it too, and has a record'); assert.doesNotMatch(here, /[\u3000-\u9fff\uff00-\uffef]/);
  assert.deepEqual([bounds(here), bounds(there)], [[limit], [limit]]);
}

test('selectedCatalog refuses at the bounds of Hub selectCatalog, in the words of the model that reads it, and handles corrupted/unreadable trees', async () => {
  const manyLines = treeLines([...Array.from({ length: 513 }, (_, i) => entry(['many'], String(i))), entry(['widget'])]);
  const manyTree = treeFrom(manyLines);
  await refusedAlike(manyTree, manyLines, ['many'], '512');
  await refusedAlike(manyTree, manyLines, [Array.from({ length: 129 }, () => 'widget').join(' ')], '128');
  const tooMany = selectedCatalog(manyTree, { base: '/commands', lines: Array.from({ length: 129 }, (_, i) => `widget ${i}`) });
  const tooLong = selectedCatalog(manyTree, { base: '/commands', lines: ['x'.repeat(8193)] });
  assert.deepEqual(tooMany, { missing: SELECTION_LIMIT }); assert.deepEqual(tooLong, { missing: SELECTION_LIMIT });
  assert.ok('entries' in selectedCatalog(manyTree, { base: '/commands', lines: Array.from({ length: 128 }, (_, i) => `widget ${i}`) }));
  const heavyLines = treeLines([0, 1, 2].map((i) => ({ words: [`heavy${i}`], signatures: [{ id: `w${i}`, reference: `src:${ROOT}/xml@1/x/${i}`, params: [{ name: 'note', type: 'string', description: 'x'.repeat(400_000) }] }] })));
  await refusedAlike(treeFrom(heavyLines), heavyLines, ['heavy0', 'heavy1', 'heavy2'], '1');
  const chainLines = treeLines(Array.from({ length: 33 }, (_, c) => ({ words: Array.from({ length: 128 }, (__, w) => `c${c}w${w}`), signatures: [] })));
  await refusedAlike(treeFrom(chainLines), chainLines, Array.from({ length: 33 }, (_, c) => Array.from({ length: 128 }, (__, w) => `c${c}w${w}`).join(' ')), '4096');
  const evaluate = readFileSync(new URL('../../../../../../hub/runs/engine/evaluate.ts', import.meta.url), 'utf8');
  assert.ok(evaluate.includes('目录选择必须声明路径和最多 128 条完整命令，每条最多 8192 字节；拆分计划后重核')); assert.deepEqual(bounds(SELECTION_LIMIT), ['128', '8192']);
  assert.ok(evaluate.includes('缺锁定目录的所选路径；管理员修复目录读取后原样重新提交，不用整棵目录代替')); assert.match(UNREADABLE_PATH, /^a path of the locked command tree .* cannot be read; an administrator repairs the reading/);
  const cut = structuredClone(lines.slice(1)) as Row[];
  const rows = [lines[0], ...cut.filter((r) => r.path !== '/commands/widget/health')]; rows[0] = { ...rows[0], nodes: rows.length - 1 };
  assert.deepEqual(selectedCatalog(treeFrom(rows), { base: '/commands', lines: ['widget health interval p 5'] }), { missing: UNREADABLE_PATH });
  assert.equal(typeof lockedTree(lines, { run: 'run_other', root: ROOT }), 'string');
  assert.equal(typeof lockedTree(lines, { run: RUN, root: 'd'.repeat(64) }), 'string');
  assert.equal(typeof lockedTree(lines.slice(0, -1), { run: RUN, root: ROOT }), 'string');
  assert.equal(typeof lockedTree([lines[0], { ...lines[1], children: undefined }, ...lines.slice(2)], { run: RUN, root: ROOT }), 'string');
});

test('selectedCatalog and Hub selectCatalog collect, NFC-normalize, dedupe, sort, and union-merge section_paths from sibling entries with exact parity', async () => {
  const secLines = treeLines([
    entry(['widget', 'mode']),
    entry(['widget', 'plain']),
    entry(['café']),
    entry(['café'], '2'),
  ]);
  const modeNode = secLines.find((r) => r.path === '/commands/widget/mode')!;
  modeNode.entries.push(
    { entry: sha('beh1'), kind: 'behaviour', statement: 'mode note 1', reference: `tree:${ROOT}/commands/widget/mode@${sha('beh1')}`, data: { form: 'text', section_path: ['租户管理', '运行模式'] } },
    { entry: sha('beh2'), kind: 'behaviour', statement: 'mode note 2', reference: `tree:${ROOT}/commands/widget/mode@${sha('beh2')}`, data: { form: 'text', section_path: ['基础配置', 'cafe\u0301'] } },
    { entry: sha('sig1'), kind: 'definition', statement: 'widget mode', reference: `tree:${ROOT}/commands/widget/mode@${sha('sig1')}`, data: { form: 'signature', words: ['widget', 'mode'], section_path: ['基础配置', 'café'] } },
    { entry: sha('bad1'), kind: 'behaviour', statement: 'bad empty', reference: `tree:${ROOT}/commands/widget/mode@${sha('bad1')}`, data: { form: 'text', section_path: [] } },
  );
  secLines.find((r) => r.path === pathOf(['commands', 'café']))!.entries.push(
    { entry: sha('caf1'), kind: 'behaviour', statement: 'note b', reference: `tree:${ROOT}${pathOf(['commands', 'café'])}@${sha('caf1')}`, data: { form: 'text', section_path: ['章节B'] } },
  );
  secLines.find((r) => r.path === pathOf(['commands', 'café']))!.entries.push(
    { entry: sha('caf2'), kind: 'behaviour', statement: 'note a', reference: `tree:${ROOT}${pathOf(['commands', 'café'])}@${sha('caf2')}`, data: { form: 'text', section_path: ['章节A'] } },
  );
  const secTree = treeFrom(secLines);
  const selection = { base: '/commands', lines: ['widget mode', 'widget plain', 'café', 'café'] };
  const local = selectedCatalog(secTree, selection);
  const hub = await hubView(secLines, selection);
  assert.deepEqual(local, hub);
  if (!('entries' in local) || !Array.isArray(local.entries)) throw new Error(`expected entries: ${JSON.stringify(local)}`);
  const entries: Row[] = local.entries;
  assert.deepEqual(entries.find((e) => e.words.join(' ') === 'widget mode')?.section_paths, [['基础配置', 'café'], ['租户管理', '运行模式']]);
  assert.equal(Object.hasOwn(entries.find((e) => e.words.join(' ') === 'widget plain')!, 'section_paths'), false);
  assert.deepEqual(entries.find((e) => e.words.join(' ') === 'café')?.section_paths, [['章节A'], ['章节B']]);

  // Also verify Hub selectCatalog fetches missing sibling entry contents via entries() in batches (inline composition rows without preloaded content).
  const byPath = new Map<string, Row>(secLines.slice(1).map((r) => [String(r.path), r]));
  const byDigest = new Map<string, Row>(secLines.slice(1).map((r) => [String(r.digest), r]));
  const body = (node: Row) => ({ name: node.name, height: 0, level: node.level, children: node.children.map((c: Row) => ({ name: c.name, digest: c.digest })), entries: node.entries.map((e: Row) => e.entry) });
  const fetchedBatches: number[] = [];
  const fetchedView = await selectCatalog({
    root: ROOT,
    selection: { base: '/commands', lines: ['widget mode'] },
    declaration: { id: 'commands@1', entry_kind: 'definition', producer: 'command-tree', complete: true, case_sensitive: true } as never,
    nodeAt: async (segments: string[]) => { const n = byPath.get(segments.length ? pathOf(segments) : '/'); return n ? { digest: n.digest, node: body(n) as never } : null; },
    node: async (digest: string) => { const n = byDigest.get(digest); return n ? (body(n) as never) : null; },
    rowsAt: async (path: string) => new Map((byPath.get(path)?.entries ?? []).map((e: Row) => [e.entry, { path, entry: e.entry, kind: e.kind, producers: Array.isArray(e.data?.signatures) ? ['command-tree'] : ['manual'] } as never])),
    entries: async (ids: string[]) => {
      fetchedBatches.push(ids.length);
      return new Map(ids.map((id) => {
        for (const n of byPath.values()) for (const e of n.entries) if (e.entry === id) return [id, { kind: e.kind, statement: e.statement, data: e.data, applicability: null } as never] as const;
        throw new Error('no such entry');
      }));
    },
  });
  assert.ok(fetchedBatches.length >= 1 && fetchedBatches.every((n) => n <= 128));
  assert.deepEqual(fetchedView.entries()[0]?.section_paths, [['基础配置', 'café'], ['租户管理', '运行模式']]);
});
