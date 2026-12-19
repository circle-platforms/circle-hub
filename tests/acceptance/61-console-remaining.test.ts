// What was left of the console review issues after the reorganization (issues 212, 213, 217, 219, 220, 234, 238): one
// place that says where a reader is in the knowledge base, a source chosen by name, the publish choice, what each product
// source imports, and empty states and input hints that name their object. Real loopback Hub, synthetic content only.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { openBed, type Bed } from './support/hub.ts';
import { openConsole, type ConsoleClient } from './support/console.ts';
import { wordingProblems } from '../../hub/server/console/testing-wording.ts';

let postgres: TemporaryPostgres;
let bed: Bed;
let admin: ConsoleClient;
let member: ConsoleClient;

const csrf = (body: string) => /name="csrf" value="([^"]+)"/.exec(body)?.[1] ?? '';
/** Where the reader is: the place marked in the navigation, the kind of content marked in the tabs. */
const placeOf = (body: string) => [/<a class="ch-nav-subitem" href="[^"]*scope=(\w+)[^"]*" aria-current="page"/.exec(body)?.[1], /aria-label="知识库内容">(?:(?!<\/nav>)[\s\S])*?aria-current="page">([^<]+)</.exec(body)?.[1]];

before(async () => {
  postgres = await startPostgres();
  bed = await openBed({ postgres, syncTwoName: true, syncOneName: false });
  admin = await openConsole(bed.hub, bed.hub.admin.token);
  member = await openConsole(bed.hub, bed.reviewer.token);
});

after(async () => {
  await bed?.close().catch(() => undefined);
  await postgres?.stop().catch(() => undefined);
});

describe('the knowledge base says where the reader is, at the same place on every view (issue 212)', () => {
  it('names the range and the kind of content on the home, the memories and the originals, and the folder inside one', async () => {
    const spaces = bed.hub.hub.knowledge.spaces!;
    await spaces.ensure(bed.reviewer.principal, bed.reviewer.user.id);
    await spaces.write(bed.reviewer.principal, { path: '/方法/步骤', kind: 'observation', statement: '合成条目：上下文要说全' });
    const home = await member.get('/console/knowledge?scope=personal');
    assert.equal(home.status, 200);
    assert.deepEqual(placeOf(home.body), ['personal', '知识']);
    assert.deepEqual(placeOf((await member.get('/console/knowledge?scope=team')).body), ['team', '知识']);
    assert.deepEqual(placeOf((await member.get('/console/knowledge?view=memory&scope=personal')).body), ['personal', '记忆']);
    assert.deepEqual(placeOf((await member.get('/console/knowledge?view=sources&scope=personal')).body), ['personal', '原文']);
    const folder = await member.get('/console/knowledge/space?' + new URLSearchParams({ space: bed.reviewer.user.id, path: '/方法/步骤', scope: 'personal' }));
    assert.deepEqual(placeOf(folder.body), ['personal', '知识']);
    assert.match(folder.body, /<nav class="ch-crumbs" aria-label="位置">(?:(?!<\/nav>)[\s\S])*>我的<(?:(?!<\/nav>)[\s\S])*>方法<(?:(?!<\/nav>)[\s\S])*aria-current="page">步骤</);
    // What the three kinds are is the title's hint.
    assert.match(home.body, /id="page-hint" role="tooltip"[^>]*>知识是带来源的陈述，可以分享到公共空间，供任务引用。记忆是客户端会话用的偏好和习惯，不作为任务的来源。原文是上传或读取到的文件，供知识逐字引用。/);
    assert.deepEqual(wordingProblems(home.body), []);
  });
});

describe('a source is chosen by the name of an original, and an empty list names its folder (issues 213, 217)', () => {
  it('offers the folder\'s originals for the first source, saves a picked one, and lets a typed reference win', async () => {
    const spaces = bed.hub.hub.knowledge.spaces!, owner = bed.reviewer;
    const place = { space: owner.user.id, path: '/来源', scope: 'personal' };
    // Before any original is in the folder there is nothing to pick from.
    await spaces.write(owner.principal, { path: '/来源', kind: 'observation', statement: '合成条目：占一个文件夹' });
    const empty = await member.get('/console/knowledge/space?' + new URLSearchParams(place));
    assert.equal(empty.status, 200);
    assert.doesNotMatch((await member.get('/console/knowledge/space?' + new URLSearchParams({ ...place, edit: '1' }))).body, /name="source_pick_0"/);
    const quoted = '合成原文里可以逐字引用的一句话';
    const source = await spaces.importFile(owner.principal, Buffer.from(`第一行\n${quoted}\n第三行`), 'text/plain', '合成说明.txt', '/来源');
    const editor = await member.get('/console/knowledge/space?' + new URLSearchParams({ ...place, edit: '1' }));
    assert.equal(editor.status, 200);
    // The statement comes first, then the first source by name; JSON and further sources stay folded away.
    const picker = /<select name="source_pick_0">(.*?)<\/select>/s.exec(editor.body)?.[1] ?? '';
    assert.match(picker, new RegExp(`<option value="">不从原文中选</option><option value="src:${source.body.sha256}">合成说明\\.txt</option>`));
    assert.ok(editor.body.indexOf('name="statement"') < editor.body.indexOf('name="source_pick_0"'));
    assert.ok(editor.body.indexOf('name="source_pick_0"') < editor.body.indexOf('name="ground_0"'));
    assert.match(editor.body, /<details class="ch-form-fold" data-editor-advanced><summary>.*?<span class="ch-form-fold-title">结构化数据与适用条件<\/span><\/summary>/);
    assert.match(editor.body, /<details class="ch-form-fold" data-editor-sources><summary>.*?<span class="ch-form-fold-title">更多来源与逐字引文<\/span><\/summary>/);
    const fields = { csrf: csrf(editor.body), space: owner.user.id, path: '/来源', kind: 'observation', statement: '合成条目：来源按名字选', data: '', applicability: '', reason: '我的条目写入', source_pick_0: `src:${source.body.sha256}`, ground_0: '', quotation_0: quoted };
    const saved = await member.post('/console/knowledge/do/entry', fields);
    assert.ok(saved.status === 303 || saved.status === 200, `${saved.status} ${saved.body.slice(0, 300)}`);
    const version = (await spaces.visible(owner.principal, 'personal')).find((row) => row.space === owner.user.id)!.version;
    const row = version.body.entries.find((entry) => entry.path === '/来源' && entry.status === 'verified');
    assert.ok(row, 'the entry was saved and its quotation verified against the picked original');
    const entry = await spaces.entry(owner.principal, version.root, '/来源', row.entry);
    assert.deepEqual(entry!.body.grounds.map((ground) => [ground.reference, ground.quotation]), [[`src:${source.body.sha256}`, quoted]]);
    // A reference typed in the field wins over the pick: here it does not resolve, so the save is refused and says so.
    const typed = await member.post('/console/knowledge/do/entry', { ...fields, csrf: csrf((await member.get('/console/knowledge/space?' + new URLSearchParams({ ...place, edit: '1' }))).body), statement: '合成条目：填写的引用优先', ground_0: `src:${'0'.repeat(64)}` });
    assert.equal(typed.status, 400);
    // The refused form comes back with what was typed, and the fields keep the wording of the editor (issue 234).
    assert.match(typed.body, new RegExp(`name="ground_0" value="src:${'0'.repeat(64)}"`));
    assert.match(typed.body, /结构化数据（可选 JSON）/);
  });

  it('says what is wrong with a JSON field in the field\'s own terms when a save is refused (issue 234)', async () => {
    const owner = bed.reviewer;
    const editor = await member.get('/console/knowledge/space?' + new URLSearchParams({ space: owner.user.id, path: '/来源', scope: 'personal', edit: '1' }));
    const refused = await member.post('/console/knowledge/do/entry', { csrf: csrf(editor.body), space: owner.user.id, path: '/来源', kind: 'observation', statement: '合成条目：数据不是 JSON', data: '不是 JSON', applicability: '', reason: '我的条目写入', ground_0: '', quotation_0: '' });
    assert.equal(refused.status, 400);
    assert.match(refused.body, /结构化数据的格式不正确/);
    assert.match(refused.body, /请按下面标出的字段旁的说明修改后重新保存。/);
    assert.match(refused.body, /<span class="ch-field-error" id="editor-data-error" data-field-error>这里填的不是 JSON 对象。写成 \{&quot;字段&quot;:&quot;值&quot;\} 这样；不需要时留空。<\/span>/);
    assert.match(refused.body, /name="data"[^>]*aria-invalid="true"/);
    assert.doesNotMatch(refused.body, /请核对 JSON 格式和必填字段后重新保存/);
    // The memory editor names its body the same way wherever it is shown.
    const memory = await member.get('/console/knowledge?view=memory&scope=personal&edit=1');
    if (memory.body.includes('name="markdown"')) assert.match(memory.body, /正文（可使用 Markdown 文本）/);
  });
});

describe('the administrator\'s entries say what they are for (issues 219, 220, 238)', () => {
  it('marks the publish entry the page is on among the purposes', async () => {
    for (const [kind, text] of [['workflow', '工作流'], ['skill', '通用 skill'], ['system', '业务系统接入'], ['product', '产品知识来源']] as const) {
      const page = await admin.get('/console/operations/pack?kind=' + kind);
      assert.equal(page.status, 200, kind);
      const nav = /<nav class="ch-page-tabs" aria-label="发布什么">(.*?)<\/nav>/s.exec(page.body)?.[1] ?? '';
      const current = [...nav.matchAll(/<a href="[^"]*kind=([a-z]+)"( aria-current="page")?>([^<]+)<\/a>/g)].filter((link) => link[2] !== undefined).map((link) => [link[1], link[3]]);
      assert.deepEqual(current, [[kind, text]], kind);
    }
  });

  it('lists what each enabled product source imports, by the titles its own pack declares, and keeps no planned card', async () => {
    const page = await admin.get('/console/operations/knowledge');
    assert.equal(page.status, 200);
    const materials = /<div data-product-materials>(.*?)<\/ul>/s.exec(page.body)?.[0] ?? '';
    const rows = [...materials.matchAll(/<li class="ch-row"><div class="ch-row-body"><span class="ch-row-title">([^<]+)<\/span><div class="ch-row-meta">((?:<span>[^<]+<\/span>)+)<\/div>/g)];
    const offered = [...(/<select name="product">(.*?)<\/select>/s.exec(page.body)?.[1] ?? '').matchAll(/<option value="[^"]+">([^<]+)</g)].map((option) => option[1]);
    assert.ok(offered.length > 0);
    assert.deepEqual(rows.map((row) => row[1]).sort(), [...offered].sort());
    // The general card assumes no kind of material; a planned module no longer takes a card of its own.
    assert.doesNotMatch(page.body, /例如构建、手册、命令树|规划中|上传文档导入/);
    assert.deepEqual(wordingProblems(page.body), []);
  });
});
