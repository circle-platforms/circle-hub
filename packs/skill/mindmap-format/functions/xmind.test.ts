import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import {
  buildMindmapSearchReport,
  detectMindmapFormat,
  extractMindmapClues,
  parseMarkdownMindmap,
  parseXmindBytes,
  readMindmapDocumentBytes,
  readWorkspaceMindmaps,
  searchMindmapsWithWorkspace,
} from '../api.ts';
import { MAX_XMIND_ENTRIES, MAX_XMIND_TOTAL_BYTES, MAX_XMIND_ZIP_BYTES } from './xmind.ts';
import { main as readMindmapCli } from '../tools/read-mindmap.ts';

function enc(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function zipSync(entries: Record<string, Uint8Array>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;
  let count = 0;
  for (const [name, raw] of Object.entries(entries)) {
    count += 1;
    const nameBytes = enc(name);
    const compressed = new Uint8Array(deflateRawSync(raw));
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    localParts.push(localHeader, compressed);
    cdParts.push(cd);
    offset += localHeader.length + compressed.length;
  }
  const cdSize = cdParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, count, true);
  ev.setUint16(10, count, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of [...localParts, ...cdParts, eocd]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

test('08-4 parseXmindBytes supports Zen content.json multi-sheet, markers, labels, notes, and clues', () => {
  const zenSheets = [
    {
      id: 'sheet-1',
      title: '登录与策略测试',
      rootTopic: {
        id: 'root-zen',
        title: '测试脑图 产品: widget-pro',
        children: {
          attached: [
            {
              id: 'mod-1',
              title: '模块一（BUG-1042）',
              markers: [{ markerId: 'priority-1' }],
              children: {
                attached: [
                  {
                    id: 'case-1',
                    title: '验证路由配置（STORY-88）',
                    labels: ['功能', 'autoid:990000000000000077', 'auto:YES'],
                    markers: [{ markerId: 'priority-2' }],
                    notes: { plain: { content: '前置参考 `widget-route add`\n关联缺陷：DTS20260001' } },
                    children: {
                      attached: [
                        {
                          id: 's1',
                          title: '执行 widget route add 192.0.2.10/24',
                          children: { attached: [{ id: 'e1', title: '配置成功且无告警' }] },
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    },
    {
      id: 'sheet-2',
      title: '反向边界',
      rootTopic: {
        id: 'root-2',
        title: '第二画布',
        children: {
          attached: [
            {
              id: 'case-2',
              title: '错误参数拒收',
              labels: ['安全', 'negative:true', 'autoid:990000000000000078'],
              children: { attached: [{ id: 'e2', title: '返回参数无效' }] },
            },
          ],
        },
      },
    },
  ];
  const bytes = zipSync({ 'content.json': enc(JSON.stringify(zenSheets)), 'metadata.json': enc('{}') });
  assert.equal(detectMindmapFormat(bytes), 'xmind');
  const doc = readMindmapDocumentBytes(bytes, { autoidPattern: '^[0-9]{18}$' });
  assert.equal(doc.schema, 'mindmap-read@1');
  assert.equal(doc.source_format, 'xmind');
  assert.equal(doc.cases.length, 2);
  assert.equal(doc.cases[0]!.autoid, '990000000000000077');
  assert.deepEqual(doc.cases[0]!.steps, [{ text: '执行 widget route add 192.0.2.10/24', expected: ['配置成功且无告警'] }]);
  assert.equal(doc.cases[1]!.negative, true, 'a key:value label sets the field the case reader reads, as a KityMinder data field does');
  assert.deepEqual(doc.cases[1]!.tags, ['安全'], 'the directive is not also a tag');
  assert.equal(doc.modules.some((m) => m.title.includes('模块一') && m.cases === 1 && m.automated === 1), true);
  assert.ok(doc.platform_enrichment.defects.includes('BUG-1042'));
  assert.ok(doc.platform_enrichment.defects.includes('DTS20260001'));
  assert.ok(doc.platform_enrichment.stories.includes('STORY-88'));
  assert.ok(doc.platform_enrichment.products.includes('widget-pro'));
  assert.ok(doc.platform_enrichment.commands.includes('widget-route add'));
  assert.deepEqual(doc.platform_enrichment.manuals_checked, []);
});

/** One mind map in the two formats: the KityMinder export of the agile platform and the XMind file (Zen content.json) of the same topics. */
function sameMapInBothFormats(): { kityminder: Uint8Array; xmind: Uint8Array } {
  type Km = { data: Record<string, unknown>; children: Km[] };
  const km = (id: string, text: string, data: Record<string, unknown>, children: Km[] = []): Km => ({ data: { id, text, ...data }, children });
  const root = km('root', '探测与删除', {}, [
    km('module', '池', { priority: 1 }, [
      km('case-1', '探测间隔改成三十秒后生效', { priority: 2, resource: ['Function'], autoid: '990000000000000101', auto: 'YES' }, [km('step-1', 'widget health interval pool1 30', {}, [km('expect-1', '返回码为 0', {})])]),
      km('case-2', '删除不存在的池', { priority: 3, resource: ['negative'] }, [km('expect-2', 'widget pool delete pool9 提示池不存在', {})]),
      km('case-3', '池名称超过 32 个字符', { priority: 2, resource: ['Function', 'negative'] }, [km('expect-3', '提示名称过长', {})]),
    ]),
  ]);
  const topic = (node: Km): Record<string, unknown> => {
    const labels = [...(Array.isArray(node.data.resource) ? (node.data.resource as string[]) : []), ...(typeof node.data.autoid === 'string' ? ['autoid:' + node.data.autoid] : []), ...(typeof node.data.auto === 'string' ? ['auto:' + node.data.auto] : [])];
    return {
      id: node.data.id,
      title: node.data.text,
      ...(typeof node.data.priority === 'number' ? { markers: [{ markerId: 'priority-' + node.data.priority }] } : {}),
      ...(labels.length > 0 ? { labels } : {}),
      children: { attached: node.children.map(topic) },
    };
  };
  const xmind = zipSync({ 'content.json': enc(JSON.stringify([{ id: 'sheet-1', title: root.data.text, rootTopic: topic(root) }])), 'metadata.json': enc('{}') });
  return { kityminder: enc(JSON.stringify({ root })), xmind };
}

test('a label means the same in XMind and in KityMinder: negative stays a tag, and a case that has only that tag stays a case', () => {
  const { kityminder, xmind } = sameMapInBothFormats();
  const fromKityminder = readMindmapDocumentBytes(kityminder);
  const fromXmind = readMindmapDocumentBytes(xmind);
  assert.equal(fromKityminder.source_format, 'kityminder');
  assert.equal(fromXmind.source_format, 'xmind');
  const facts = (doc: typeof fromXmind) =>
    doc.cases.map((one) => ({ title: one.title, autoid: one.autoid, tags: one.tags, priority: one.priority, auto: one.auto, negative: one.negative, steps: one.steps, expected: one.expected, path: one.path }));
  assert.equal(fromKityminder.cases.length, 3, 'the KityMinder file has three cases, one of them tagged only negative');
  assert.deepEqual(facts(fromXmind), facts(fromKityminder), 'the same mind map reads the same cases whichever format it is in');
  const only = fromXmind.cases.find((one) => one.title === '删除不存在的池');
  assert.deepEqual(only?.tags, ['negative']);
  assert.equal(only?.negative, false, 'the flag is the data field; the tag is not read as it');
  assert.deepEqual([fromXmind.marked_only, fromXmind.candidates, fromXmind.modules.map((one) => one.cases)], [fromKityminder.marked_only, fromKityminder.candidates, fromKityminder.modules.map((one) => one.cases)]);
  // The normalized copy that is uploaded keeps the tag, so the Hub reads the same case there.
  const copy = JSON.parse(Buffer.from(fromXmind.normalized_bytes).toString('utf8')) as { root: { children: Array<{ children: Array<{ data: { text: string; resource?: string[] } }> }> } };
  assert.deepEqual(copy.root.children[0]!.children.find((node) => node.data.text === '删除不存在的池')?.data.resource, ['negative']);
  assert.equal(readMindmapDocumentBytes(fromXmind.normalized_bytes).cases.length, 3);
});

test('labels written as a bare directive word are tags, and only key:value labels set fields, in Zen and in legacy XMind', () => {
  const read = (labels: string[]) => {
    const zen = zipSync({ 'content.json': enc(JSON.stringify([{ id: 's', title: 'm', rootTopic: { id: 'r', title: 'm', children: { attached: [{ id: 'c', title: 'one', labels, children: { attached: [{ id: 'e', title: 'expected' }] } }] } } }])) });
    const legacy = zipSync({ 'content.xml': enc('<xmap-content><sheet id="s"><title>m</title><topic id="r"><title>m</title><children><topics type="attached"><topic id="c"><title>one</title><labels>' + labels.map((label) => '<label>' + label + '</label>').join('') + '</labels><children><topics type="attached"><topic id="e"><title>expected</title></topic></topics></children></topic></topics></children></topic></sheet></xmap-content>') });
    return [readMindmapDocumentBytes(zen).cases, readMindmapDocumentBytes(legacy).cases];
  };
  for (const cases of read(['negative', '@negative', 'auto'])) {
    assert.equal(cases.length, 1, 'a topic with labels is a case, whatever the labels say');
    assert.deepEqual(cases[0]!.tags, ['negative', '@negative', 'auto']);
    assert.equal(cases[0]!.negative, false);
    assert.equal(cases[0]!.auto, null);
  }
  for (const cases of read(['negative=1', 'auto:YES'])) {
    assert.equal(cases[0]!.negative, true);
    assert.equal(cases[0]!.auto, 'YES');
    assert.deepEqual(cases[0]!.tags, []);
  }
});

test('08-4 parseXmindBytes supports legacy XMind 8 content.xml via saxes', () => {
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<xmap-content>',
    '<sheet id="sh1"><title>Legacy</title>',
    '<topic id="root-xml"><title>旧版脑图</title><children><topics type="attached">',
    '<topic id="m1"><title>系统模块</title><marker-refs><marker-ref marker-id="priority-1"/></marker-refs>',
    '<children><topics type="attached">',
    '<topic id="c1"><title>检查端口</title><labels><label>功能</label><label>autoid=990000000000000099</label></labels>',
    '<notes><plain>auto:YES</plain></notes>',
    '<children><topics type="attached">',
    '<topic id="a1"><title>运行 status show</title><children><topics type="attached"><topic id="ex1"><title>回显在线</title></topic></topics></children></topic>',
    '</topics></children></topic>',
    '</topics></children></topic>',
    '</topics></children></topic></sheet></xmap-content>',
  ].join('');
  const bytes = zipSync({ 'content.xml': enc(xml) });
  const parsed = parseXmindBytes(bytes);
  assert.deepEqual(parsed.sheets, ['Legacy']);
  const report = readMindmapDocumentBytes(bytes);
  assert.equal(report.source_format, 'xmind');
  assert.equal(report.cases.length, 1);
  assert.equal(report.cases[0]!.autoid, '990000000000000099');
  assert.equal(report.cases[0]!.steps[0]!.text, '运行 status show');
});

test('08-4 parseXmindBytes enforces ZIP header, path-traversal guard, entry count, and bomb limits', () => {
  assert.throws(() => parseXmindBytes(enc('not-a-zip')), { name: 'MindmapCallError', message: /^Invalid parameters: / });
  assert.throws(() => parseXmindBytes(new Uint8Array(MAX_XMIND_ZIP_BYTES + 1)), { name: 'MindmapCallError', message: /上限/ });

  const traversalZip = zipSync({ '../evil.json': enc('{}'), 'content.json': enc('[{"rootTopic":{"id":"r","title":"t"}}]') });
  assert.throws(() => parseXmindBytes(traversalZip), { name: 'MindmapCallError', message: /相对路径条目|路径穿越/ });

  const tooMany: Record<string, Uint8Array> = { 'content.json': enc('[{"rootTopic":{"id":"r","title":"t"}}]') };
  for (let i = 0; i <= MAX_XMIND_ENTRIES; i++) tooMany[`files/f${i}.txt`] = enc('x');
  assert.throws(() => parseXmindBytes(zipSync(tooMany)), { name: 'MindmapCallError', message: /条目数/ });

  const tooBigEntry = zipSync({ 'content.json': enc('[{"rootTopic":{"id":"r","title":"t"}}]'), 'big.bin': new Uint8Array(MAX_XMIND_TOTAL_BYTES / 2 + 1024) });
  assert.throws(() => parseXmindBytes(tooBigEntry), { name: 'MindmapCallError', message: /解压体积超过安全上限/ });

  const perEntry = Math.floor(MAX_XMIND_TOTAL_BYTES / 2) - 4096;
  const big = zipSync({
    'content.json': enc('[{"rootTopic":{"id":"r","title":"t"}}]'),
    'blob1.bin': new Uint8Array(perEntry),
    'blob2.bin': new Uint8Array(perEntry),
    'blob3.bin': new Uint8Array(16384),
  });
  assert.throws(() => parseXmindBytes(big), { name: 'MindmapCallError', message: /总体积/ });

  const missingContent = zipSync({ 'metadata.json': enc('{}') });
  assert.throws(() => parseXmindBytes(missingContent), { name: 'MindmapCallError', message: /缺少 content\.json/ });
});

test('08-4 parseMarkdownMindmap and readWorkspaceMindmaps scan safely without escaping root', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'mm-workspace-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const ws = join(dir, 'workspace');
  await mkdir(join(ws, 'sub'), { recursive: true });
  await mkdir(join(dir, 'outside'), { recursive: true });

  const mdText = [
    '# 接口测试脑图 产品: synthetic-line',
    '## 模块甲 {priority=1}',
    '### 用例一（REQ-204） {#case-md-1 autoid=990000000000000055 tags=功能 auto=YES}',
    '- 发送 GET 请求',
    '  - 返回 200 OK',
  ].join('\n');
  const mdParsed = parseMarkdownMindmap(enc(mdText));
  assert.ok(extractMindmapClues(mdParsed.model).stories.includes('REQ-204'));
  await writeFile(join(ws, 'plan.md'), mdText);
  await writeFile(
    join(ws, 'sub', 'board.xmind'),
    zipSync({
      'content.json': enc(JSON.stringify([{ id: 's1', title: '子画布', rootTopic: { id: 'rx', title: '子脑图', children: { attached: [{ id: 'cx', title: 'XMind用例', labels: ['功能', 'autoid:990000000000000066'] }] } } }])),
    }),
  );
  await writeFile(join(ws, 'ignore.json'), JSON.stringify({ unrelated: true }));
  await writeFile(join(dir, 'outside', 'secret.md'), '# 外部秘件\n');
  await symlink(join(dir, 'outside', 'secret.md'), join(ws, 'escape.md'));

  const scan = await readWorkspaceMindmaps({ workspaceRoot: dir, workspacePath: 'workspace' });
  assert.equal(scan.schema, 'workspace-mindmap-scan@1');
  assert.deepEqual(scan.files.map((f) => [f.relative_path, f.format]), [
    ['workspace/plan.md', 'markdown'],
    ['workspace/sub/board.xmind', 'xmind'],
  ]);
  assert.ok(scan.clues.stories.includes('REQ-204'));
  assert.ok(scan.clues.products.includes('synthetic-line'));

  await assert.rejects(() => readWorkspaceMindmaps({ workspaceRoot: dir, workspacePath: '../outside' }), {
    name: 'MindmapCallError',
    message: /^Permission denied: /,
  });
  await assert.rejects(() => readWorkspaceMindmaps({ workspaceRoot: dir, workspacePath: 'workspace/escape.md' }), {
    name: 'MindmapCallError',
    message: /^Permission denied: /,
  });

  const outFile = join(dir, 'ws-out.json');
  const prevCwd = process.cwd();
  process.chdir(dir);
  try {
    const code = await readMindmapCli(['workspace', '--workspace-path', 'workspace', '--out', 'ws-out.json']);
    assert.equal(code, 0);
  } finally {
    process.chdir(prevCwd);
  }
  assert.ok(outFile.length > 0);
});

test('08-5 buildMindmapSearchReport lists all matches without scoring/truncation and discloses empty searches', async (t) => {
  const multiple = buildMindmapSearchReport({
    query_terms: ['登录', '登录', 'auth-login'],
    searched_locations: [
      { location_kind: 'agile_root', name: '敏捷根/测试集', outcome: 'searched' },
      { location_kind: 'circle_workspace', name: 'workspace', outcome: 'searched' },
      { location_kind: 'knowledge_flow', name: 'team-docs', outcome: 'searched' },
    ],
    candidates: [
      { title: '第一份（权重低不排掉）', location: 'workspace/a.xmind', source_ref: 'src:' + 'a'.repeat(64), format: 'xmind' },
      { title: '第二份完整保留', location: 'agile:mindmap:1002', source_ref: 'agile:mindmap:1002', format: 'kityminder' },
    ],
  });
  assert.equal(multiple.schema, 'mindmap-search-report@1');
  assert.equal(multiple.status, 'multiple_matches');
  assert.deepEqual(multiple.query_terms, ['登录', 'auth-login']);
  assert.equal(multiple.candidates.length, 2);

  const empty = buildMindmapSearchReport({
    query_terms: ['不存在的模块'],
    searched_locations: [
      { location_kind: 'agile_root', name: '敏捷根/主线', outcome: 'searched' },
      { location_kind: 'circle_workspace', name: 'workspace', outcome: 'searched' },
    ],
    candidates: [],
  });
  assert.equal(empty.status, 'no_match');
  assert.equal(empty.searched_locations.length, 2);
  assert.deepEqual(empty.query_terms, ['不存在的模块']);

  const dir = await mkdtemp(join(tmpdir(), 'mm-search-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'workspace'), { recursive: true });
  await writeFile(join(dir, 'workspace', 'sample.md'), '# 合成路由器测试\n- 检查命令\n  - 正常响应\n');
  const combined = await searchMindmapsWithWorkspace({
    query_terms: ['路由器'],
    workspaceRoot: dir,
    remoteLocations: [{ location_kind: 'agile_root', name: '研发根', outcome: 'unavailable', detail: '网络超时' }],
    remoteCandidates: [],
  });
  assert.equal(combined.status, 'partial_failure');
  assert.equal(combined.candidates.length, 1);
  assert.equal(combined.searched_locations.some((l) => l.location_kind === 'circle_workspace' && l.outcome === 'searched'), true);
});
