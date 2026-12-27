import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { ExternalObjectId } from '../../../../contracts/src/reference.ts';
import { externalOf, type SearchResult } from '../functions/specification-search.ts';
import { main } from './find-specifications.ts';
import type { CallTool } from './open-compile.ts';

const home = process.cwd(), SUBJECT = 'agile:mindmap:900001', TITLE = 'PLM90638、PLM90554-WIDGET2支持 Relay、多个POOL参数设置';
const STREAMS = 'spec/spec-SW_Spec_可设置WIDGET2最大排队数量、接收缓存大小和重试表大小.md', RELAY = 'spec/spec-SW_Spec_widget2_relay.md', OTHER = 'spec/spec-SW_Spec_widget3_relay.md';
afterEach(() => process.chdir(home));

type Answer = SearchResult & { spec?: string; task?: string };
interface Hub { asked: string[]; texts: Record<string, string>; /** Objects at whose read the Hub gives no answer. */ silent: Set<string>; /** Objects that the Hub refuses, with this code. */ refused: Map<string, string>; call: CallTool }
const story = (number: string, title: string): Record<string, string> => ({ [`plm:story:${number}`]: JSON.stringify({ id: number, title }) }), defect = (number: string, title: string): Record<string, string> => ({ [`plm:bug:${number}`]: JSON.stringify({ id: number, title }) });
const LIST = 'manual:spec-list:configured', list = (paths: readonly string[], complete = true): Record<string, string> => ({ [LIST]: JSON.stringify({ files: paths.map((path) => ({ name: path.split('/').at(-1), path })), complete }) });
const files = (texts: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(texts).map(([path, text]) => [externalOf(path), text]));
/** A Hub that has these texts by their external names, and answers as the real one: it takes no name with a blank, and an object that is not there is bound as that observation, in a run that has not failed. */
function hubWith(texts: Record<string, string>, title = TITLE): Hub {
  const hub: Hub = { asked: [], silent: new Set(), refused: new Map(), texts: { [SUBJECT]: JSON.stringify({ root: { data: { text: title, id: 'c5cc90638d54' } } }), ...texts }, call: async (name, args) => {
    if (name === 'get_nodes') return { failed: false, text: '', envelope: { content: { text: Buffer.from(String(args.reference).slice(4), 'hex').toString('utf8') } } };
    const [[slot, { external }]] = Object.entries(args.inputs as Record<string, { external: string }>) as [[string, { external: string }]];
    if (!ExternalObjectId.safeParse(external).success) return { failed: true, text: '合成：外部标识不合式', envelope: { errors: [] } };
    hub.asked.push(external);
    if (hub.silent.has(external)) throw new Error('合成：Hub 180 秒内没有答复');
    if (hub.refused.has(external)) return { failed: true, text: '合成：源系统没有读成', envelope: { errors: [{ path: '/inputs/' + slot, code: hub.refused.get(external) }] } };
    const kept = hub.texts[external];
    if (kept === undefined && external === LIST) return { failed: true, text: '合成：没有配置规格书目录', envelope: { errors: [] } };
    const text = kept ?? JSON.stringify({ code: 'SOURCE_ABSENT', system: external.split(':')[0], object: external, observed_at: '2026-01-01T00:00:00.000Z', responses: [] });
    return { failed: false, text: '', envelope: { run: { run: 'run_synthetic', sources: [{ slot, reference: 'src:' + Buffer.from(text).toString('hex'), label: kept === undefined ? `系统 合成 里没有 ${external}（读于 2026-01-01T00:00:00.000Z）` : external }] } } };
  } };
  return hub;
}
/** One call of the tool in the work folder, and its answer. */
async function run(hub: Hub, flag?: 'picked' | 'refused', given?: unknown): Promise<Answer> {
  const out: string[] = [], write = process.stdout.write;
  process.stdout.write = ((text: string) => { out.push(text); return true; }) as typeof process.stdout.write;
  const more = flag === undefined ? [] : ['--' + flag, Buffer.from(typeof given === 'string' ? given : JSON.stringify(given)).toString('base64')];
  try { assert.equal(await main(['--hub', 'http://127.0.0.1:1', '--subject', SUBJECT, ...more], async () => 'synthetic-token', () => hub.call, { sleep: async () => undefined }), 0); } finally { process.stdout.write = write; }
  return JSON.parse(out.join('')) as Answer;
}
const folder = async (words = '将' + TITLE + '编译成 Excel 脚本'): Promise<void> => { process.chdir(await realpath(await mkdtemp(join(tmpdir(), 'cc-specifications-')))); await writeFile('scope.md', '# User verbatim scope (recorded by main session)\n\n' + words + '\n'); };
const bound = (): string[] => (existsSync('specification-search/spec.json') ? (JSON.parse(readFileSync('specification-search/spec.json', 'utf8')) as Array<{ file: string }>).map((one) => one.file) : []);
const found = (answer: Answer): unknown[] => answer.found.map((one) => [one.path, one.by, one.numbers.join()]);

test('without a named specification the numbers lead to them: one by the title that its requirement has, the other by its text among those that were picked by title', async () => {
  await folder();
  const hub = hubWith({ ...list([OTHER, STREAMS, RELAY]), ...story('90638', '【合成客户】可设置WIDGET2最大排队数量、接收缓存大小和重试表大小'), ...files({ [STREAMS]: '| Bug ID | Story#90638 |', [RELAY]: '客户需求\n90554 合成', [OTHER]: '| Bug ID | 90111 |' }) });
  const first = await run(hub);
  assert.deepEqual([first.done, first.numbers.map((one) => one.number), found(first), first.missing, bound()], [false, ['90638', '90554'], [[STREAMS, 'title', '90638']], ['90554'], [externalOf(STREAMS)]], 'what is found is bound at once');
  assert.ok(first.task!.includes('- 90554') && first.task!.includes('3 lines') && first.task!.includes(RELAY), first.task);
  assert.equal(readFileSync('specification-search/list.txt', 'utf8'), [OTHER, STREAMS, RELAY].join('\n') + '\n');
  const second = await run(hub, 'picked', [OTHER, RELAY, 'spec/not-in-the-list.md']);
  assert.deepEqual([second.done, found(second), second.missing, second.without, second.spec], [true, [[STREAMS, 'title', '90638'], [RELAY, 'head', '90554']], [], ['spec-SW_Spec_widget3_relay'], 'specification-search/spec.json']);
  assert.deepEqual(bound(), [externalOf(STREAMS), externalOf(RELAY)]);
  assert.ok(!hub.asked.some((one) => one.includes('not-in-the-list')));
  // A launch that stopped before its runs were opened takes up what was found.
  const asked = hub.asked.length, again = await run(hub);
  assert.deepEqual([again, hub.asked.length], [second, asked]);
});

test('a number in the name of a file is enough, also with blanks in the name and also a bare one of the user, and no subagent is asked', async () => {
  await folder('编译 90777 的用例');
  const named = 'spec/spec-Story #90777 版本信息的 显示优化.md', hub = hubWith({ ...list([OTHER, named]), ...files({ [named]: '合成' }) }, '版本信息的显示优化，最多 65535 个连接'), only = await run(hub);
  assert.deepEqual([only.done, found(only), only.task, bound()], [true, [[named, 'name', '90777']], undefined, ['manual:file:spec/spec-Story%20#90777%20版本信息的%20显示优化.md']]);
  await folder('编译 PLM90777 的用例');
  hub.asked.length = 0;
  assert.equal((await run(hub)).done, true);
  assert.ok(!hub.asked.some((one) => one.startsWith('plm:') && one.endsWith('90777')), 'a number that is called that of a requirement and whose file is there is not looked up');
});

test('a number at the front of the title is looked for although no word stands before it; one that the requirement system does not have goes for none', async () => {
  const right = 'spec/spec-合成网关不支持回环.md', wrong = 'spec/spec-SW_Spec_回环重构合成网关.md', texts = { ...list([right, wrong]), ...files({ [right]: '| Bug ID/Bug号 | 90554 |', [wrong]: '合成' }) };
  await folder('编译整份脑图');
  const hub = hubWith({ ...texts, ...defect('90554', '【合成客户】合成网关的回环') }, '90554-合成网关不支持回环');
  assert.ok((await run(hub)).task!.includes('- 90554: 【合成客户】合成网关的回环'));
  const sorted = await run(hub, 'picked', [wrong, right]);
  assert.deepEqual([found(sorted), sorted.missing, sorted.without], [[[right, 'head', '90554']], [], ['spec-SW_Spec_回环重构合成网关']]);
  await folder('编译整份脑图');
  const none = await run(hubWith({ ...list([right, wrong]), ...files({ [right]: '合成', [wrong]: '合成二' }) }, '90554-合成网关不支持回环'));
  assert.deepEqual([none.numbers, none.unknown, none.task!.includes('where one of these numbers stands in the name or at the head of a file, the compile is bound to such files alone: 90554.')], [[], ['90554'], true]);
  // Nothing has confirmed the number until a file that is picked has it as its own.
  await folder('编译整份脑图');
  const relay = hubWith({ ...list([RELAY, STREAMS, 'spec/widget2 丙.md']), ...files({ [RELAY]: '| Bug ID | 90554 |', [STREAMS]: '合成', 'spec/widget2 丙.md': '合成丙' }) }, '90554-WIDGET2支持 Relay');
  assert.deepEqual((await run(relay)).unknown, ['90554']);
  const own = await run(relay, 'picked', [STREAMS, 'spec/widget2 丙.md', RELAY]);
  assert.deepEqual([found(own), own.unknown, own.numbers, relay.asked.filter((one) => one === externalOf(STREAMS)).length], [[[RELAY, 'head', '90554']], undefined, [{ number: '90554' }], 1]);
  await folder('编译整份脑图');
  const without = hubWith({ ...list([RELAY, STREAMS]), ...files({ [RELAY]: '合成', [STREAMS]: '合成二' }) }, '90554-WIDGET2支持 Relay');
  await run(without);
  assert.deepEqual([(await run(without, 'picked', [STREAMS, RELAY])).found.map((one) => one.by), without.asked.filter((one) => one.startsWith('manual:file:')).length], [['pick', 'pick'], 2], 'and otherwise the picks stand as without a number, read once');
});

// Nothing is left of such a title once the words of any requirement are taken out of it.
test('a title of nothing but common words is still that of its function', async () => {
  for (const title of ['支持显示XY状态', '配置不一致需要有提示', '导出功能优化', '新增序号显示功能']) {
    const named = `spec/spec-90119 主线需求-10.4.6-${title} SPEC.md`;
    for (const texts of [story('90119', title), {}]) {
      await folder('编译整份脑图');
      assert.deepEqual(found(await run(hubWith({ ...list([named, OTHER]), ...files({ [named]: '合成' }), ...texts }, '90119-' + title))), [[named, 'name', '90119']], title);
    }
  }
  await folder('编译整份脑图');
  const other = await run(hubWith({ ...list(['spec/90119 主线需求-支持显示流量.md', 'spec/widget3 合成.md']) }, '90119-支持显示XY状态'));
  assert.deepEqual([other.found, other.unknown], [[], ['90119']], 'a part of it is not enough');
});

test('a file with the title of the requirement is bound only where the number stands in it', async () => {
  await folder();
  const hub = hubWith({ ...list([STREAMS, OTHER]), ...story('90638', '可设置WIDGET2最大排队数量、接收缓存大小和重试表大小'), ...files({ [STREAMS]: '| Bug ID | STORY#90111 |' }) }), got = await run(hub);
  assert.deepEqual([got.found, got.missing, got.without, bound()], [[], ['90638', '90554'], ['spec-SW_Spec_可设置WIDGET2最大排队数量、接收缓存大小和重试表大小'], []]);
});

test('a story and a defect of one number are told apart by the words of the mind map, a single one stands whatever its title is, and an absent story is not taken for a title', async () => {
  const same = 'spec/spec-SW_Spec_可设置WIDGET2最大排队数量.md', texts = { ...list([same, OTHER]), ...files({ [same]: 'Bug 90638' }) };
  for (const [more, want] of [
    [{ ...story('90638', '合成的登录页面改版'), ...defect('90638', '可设置WIDGET2最大排队数量') }, [[[same, 'title', '90638']], undefined]],
    [defect('90638', '可设置WIDGET2最大排队数量'), [[[same, 'title', '90638']], undefined]],
    [{ ...story('90638', '合成的登录页面改版'), ...defect('90638', '合成的流量统计') }, [[], ['90638']]],
    [story('90638', '合成的登录页面改版'), [[], undefined]],
  ] as Array<[Record<string, string>, unknown[]]>) {
    await folder('编译整份脑图');
    const hub = hubWith({ ...texts, ...more }, 'PLM90638-WIDGET2支持 Relay'), got = await run(hub);
    const both = got.numbers.filter((one) => one.both).map((one) => one.number);
    assert.deepEqual([found(got), both.length ? both : undefined], want, JSON.stringify(more));
    assert.ok(!(got.task ?? '').includes('读于'), got.task);
  }
  // What the user calls a defect is looked up as one.
  await folder('编译缺陷 90638');
  const hub = hubWith({ ...texts, ...story('90638', '可设置WIDGET2最大排队数量'), ...defect('90638', '合成的流量统计') }, '合成脑图');
  await run(hub);
  assert.ok(!hub.asked.includes('plm:story:90638') && hub.asked.includes('plm:bug:90638'));
});

test('of several files of one number the newest revision is bound, the older ones and those beyond three are named, and two files with the same bytes are one', async () => {
  await folder('编译 PLM90638');
  const plain = 'spec/Story 90638 合成.md', newer = 'spec/Story 90638 合成.v1.3.md', twin = 'spec/合成_90638__3a7d2afb.md', copy = 'spec/合成_90638__SW_Spec.md', more = ['spec/90638 甲.md', 'spec/90638 乙.md'];
  const got = await run(hubWith({ ...list([copy, twin, plain, 'spec/Story 90638 合成.v1.1.md', newer, ...more]), ...files({ [plain]: '一', [newer]: '三', [twin]: '同', [copy]: '同', 'spec/Story 90638 合成.v1.1.md': '二', [more[0]!]: '甲', [more[1]!]: '乙' }) }, '合成脑图'));
  assert.deepEqual([got.found.map((one) => one.path), got.older, got.over], [[copy, newer, more[0]], ['Story 90638 合成', 'Story 90638 合成.v1.1'], ['90638 乙']]);
});

test('one specification of two numbers settles both, and a number that only stands further down is told as that', async () => {
  await folder('编译整份脑图');
  const both = 'spec/spec-SW_Spec_90638_90554_合成.md', one = await run(hubWith({ ...list([both, OTHER]), ...files({ [both]: '合成' }) }));
  assert.deepEqual([one.done, found(one), one.missing], [true, [[both, 'name', '90638,90554']], []]);
  await folder('编译整份脑图');
  const long = ['| Bug ID | 90638 |', ...Array.from({ length: 60 }, (_, n) => `第 ${n} 行`), '背景：另见 90554'].join('\n'), named = 'spec/spec-90638 合成.md', hub = hubWith({ ...list([named, RELAY]), ...files({ [named]: long, [RELAY]: long.replace('90638', '90111') }) }), first = await run(hub);
  assert.deepEqual([first.missing, first.found[0]!.mentions], [['90554'], ['90554']]);
  assert.deepEqual(found(await run(hub, 'picked', [RELAY])), [[named, 'name', '90638'], [RELAY, 'text', '90554']], 'and one that was picked for it says how it was found');
});

// Titles with two numbers are what this search began with.
test('the file with the second number in its own name is bound also where the first one names that number near its beginning, and one that only refers to a number is not bound beside the one that has it', async () => {
  const one = 'spec/90638 甲.md', two = 'spec/90554 乙.md', texts = { ...list([one, two]), ...files({ [one]: '| Bug ID | 90638 |\n依赖：需求 90554', [two]: '| Bug ID | 90554 |' }) };
  for (const title of ['PLM90638、PLM90554-合成', 'PLM90554、PLM90638-合成']) {
    await folder('编译整份脑图');
    assert.deepEqual((await run(hubWith(texts, title))).found.map((file) => file.path).sort(), [two, one], title);
  }
  await folder('编译整份脑图');
  const own = 'spec/合成 relay.md', refers = 'spec/合成 pool.md', far = ['| Bug ID | 90111 |', ...Array.from({ length: 60 }, (_, n) => `第 ${n} 行`), '背景：另见 90554'].join('\n'), hub = hubWith({ ...list([own, refers]), ...files({ [own]: '| Bug ID | 90554 |', [refers]: far }) }, 'PLM90554-WIDGET2支持 Relay');
  await run(hub);
  assert.deepEqual(found(await run(hub, 'picked', [refers, own])), [[own, 'head', '90554']]);
  const refused = await run(hub, 'refused', own);
  assert.deepEqual(found(refused), [[refers, 'text', '90554']], 'where the Hub cannot give that one after all, the other is there');
});

test('a bare number in the words of the user is looked up as one that can be that of a requirement, and that of a mind map is not', async () => {
  const mine = 'spec/合成 relay.md', others = ['spec/合成 widget2 甲.md', 'spec/合成 widget2 乙.md'], texts = { ...list([...others, mine]), ...files({ [mine]: '| Bug ID | 90554 |', [others[0]!]: '甲', [others[1]!]: '乙' }) };
  await folder('编译 90554 的用例，按它的规格书来');
  const hub = hubWith({ ...texts, ...story('90554', 'WIDGET2 的合成 Relay') }, 'WIDGET2支持 Relay'), first = await run(hub);
  assert.deepEqual([first.missing, first.unknown], [['90554'], undefined]);
  const settled = await run(hub, 'picked', [...others, mine]);
  assert.deepEqual([found(settled), settled.without?.length], [[[mine, 'head', '90554']], 2]);
  await folder('编译 90554 的用例');
  const none = await run(hubWith(texts, 'WIDGET2支持 Relay'));
  assert.deepEqual([none.numbers, none.unknown], [[], ['90554']], 'what the requirement system does not have is told');
  await folder('编译脑图 90777 的全部用例，环境和上次编 90778 那份脑图时一样');
  const maps = hubWith({ ...list(['spec/Story#90777 合成.md', 'spec/90778 合成.md']) }, 'WIDGET2支持 Relay'), got = await run(maps);
  assert.deepEqual([got.found, got.numbers, got.unknown, maps.asked.filter((asked) => asked.startsWith('plm:'))], [[], [], undefined, []]);
});

test('a defect is not bound to the specification of a story with the same number, and that one is named', async () => {
  await folder('编译整份脑图');
  const named = 'spec/spec-story90638-合成.md', hub = hubWith({ ...list([named, OTHER]), ...files({ [named]: '合成' }) }, '缺陷90638-合成的另一件事'), got = await run(hub);
  assert.deepEqual([got.found, got.other, got.numbers, hub.asked.filter((one) => one.startsWith('plm:'))], [[], ['spec-story90638-合成'], [{ number: '90638', kind: 'defect', told: true }], ['plm:bug:90638']]);
  // Nor by the title of the defect, or as a pick of the subagent.
  const picked = await run(hub, 'picked', [named]);
  assert.deepEqual([picked.found, picked.other, picked.without, bound()], [[], ['spec-story90638-合成'], undefined, []]);
  await folder('编译整份脑图');
  const alike = 'spec/spec-story90638-缓存清理表的合成优化.md', titled = await run(hubWith({ ...list([alike]), ...files({ [alike]: '合成' }), ...defect('90638', '缓存清理表的合成优化') }, '缺陷90638-缓存清理表'));
  assert.deepEqual([titled.found, titled.other], [[], ['spec-story90638-缓存清理表的合成优化']]);
});

// A port or a build can be the number of some requirement: 58512 was that of a defect, and its specification was bound as certain.
test('a number that nothing calls that of a requirement counts only where what it leads to has a word of the title of the mind map', async () => {
  const named = 'spec/spec-Story #90777 版本信息的显示.md', titled = 'spec/spec-登录页面改密码后不跳转.md', texts = { ...list([named, titled, OTHER]), ...files({ [named]: '合成', [titled]: '| Bug ID | 90778 |' }), ...defect('90778', '登录页面改密码后不跳转') };
  for (const words of ['编译整份脑图，RESTful 端口用 90777', '编译整份脑图，环境是 https://192.0.2.1:90777/', '编译整份脑图，用构建 90778']) for (const title of ['合成的事', 'HA切换优化', 'WIDGET2支持 Relay']) {
    await folder(words);
    const got = await run(hubWith(texts, title));
    assert.deepEqual([got.found, got.numbers, got.unknown?.length], [[], [], 1], words + title);
  }
  // It does by the name of the file as well as by the title of the requirement.
  await folder('编译 90777');
  assert.deepEqual(found(await run(hubWith(texts, '版本信息的显示方式'))), [[named, 'name', '90777']]);
  await folder('编译整份脑图');
  assert.deepEqual(found(await run(hubWith(texts, '90778-登录页面改密码'))), [[titled, 'title', '90778']]);
  // An amount that leads to nothing is told to nobody, and what is called a requirement and looks like an amount is found all the same.
  await folder('编译整份脑图');
  const amount = await run(hubWith(texts, '版本信息的显示，最多 65535 个连接'));
  assert.deepEqual([amount.numbers, amount.unknown], [[], undefined]);
  await folder('编译整份脑图');
  const log = 'spec/spec-日志导出的格式可以设置.md';
  assert.deepEqual(found(await run(hubWith({ ...list([log]), ...files({ [log]: '| Bug ID | 90779 |' }), ...story('90779', '日志导出的格式可以设置') }, '需求90779 日志导出的格式'))), [[log, 'title', '90779']]);
  // What stands in a specification and has not been confirmed is none of its numbers.
  await folder('编译 PLM90777 的用例，其中 10000 条规则的那部分也要，还有 20001');
  assert.deepEqual((await run(hubWith({ ...texts, ...files({ [named]: '性能：至少 10000 QPS，20001 条' }) }, 'WIDGET2 性能'))).found.map((one) => one.numbers), [['90777']]);
});

test('a copy of a bound file that is picked under another name takes no second place, and a path that was copied with another blank is found', async () => {
  await folder('编译整份脑图');
  const first = 'spec/90638  合成.md', copy = 'spec/合成 拷贝.md', second = 'spec/合成  relay.md', hub = hubWith({ ...list([first, copy, second]), ...files({ [first]: '| Bug ID | 90638 |', [copy]: '| Bug ID | 90638 |', [second]: '| Bug ID | 90554 |' }) });
  assert.equal((await run(hub)).done, false);
  assert.deepEqual((await run(hub, 'picked', [copy, '/spec/合成 relay.md'])).found.map((one) => one.path), [first, second]);
});

test('with a number that no picked file has none of them is bound', async () => {
  await folder();
  const hub = hubWith({ ...list([OTHER, RELAY]), ...files({ [RELAY]: '合成，没有号', [OTHER]: '190554' }) });
  assert.equal((await run(hub)).done, false);
  const none = await run(hub, 'picked', [RELAY, OTHER]);
  assert.deepEqual([none.found, none.missing, none.without?.length, none.spec, bound()], [[], ['90638', '90554'], 2, undefined, []]);
});

// One that does not belong to the mind map is worse than none: the specification holds against the manual. A small model handed back two to four of them for a title that no specification has.
test('by titles alone those are bound that have a word of the title of the mind map, English in any capitals or four Chinese characters in a row, up to three that can be read, and the others are named, also those that were not read', async () => {
  const [quill, widget3, ssl, health, page, traffic, fourth] = ['Quill', 'widget3', 'quill_ssl', '服务器健康检查间隔设置', '支持功能页面', '流量统计', 'QUILL 四'].map((name) => `spec/spec-SW_Spec_${name}.md`) as [string, string, string, string, string, string, string];
  const all = [quill, widget3, ssl, health, page, traffic, fourth], texts = { ...list(all), ...files(Object.fromEntries(all.map((path) => [path, path]))) };
  for (const [title, picked, wanted, apart, unasked] of [
    ['WIDGET3/QUILL合成', [quill, widget3, ssl], [quill, widget3, ssl], undefined, undefined],
    ['WIDGET3/QUILL合成', ['gone', quill, widget3, ssl, fourth], [quill, widget3, ssl], undefined, ['spec-SW_Spec_QUILL 四']],
    ['新增健康检查间隔的支持', [health, page], [health], ['spec-SW_Spec_支持功能页面'], undefined],
    ['登录页面换成新图标', [page, traffic, widget3], [], ['spec-SW_Spec_支持功能页面', 'spec-SW_Spec_流量统计', 'spec-SW_Spec_widget3'], undefined],
  ] as Array<[string, string[], string[], string[] | undefined, string[] | undefined]>) {
    await folder('编译整份脑图');
    const hub = hubWith(texts, title);
    assert.equal((await run(hub)).done, false);
    const got = await run(hub, 'picked', picked);
    assert.deepEqual([got.found.map((one) => one.path), got.apart, got.unasked, got.over, bound()], [wanted, apart, unasked, undefined, wanted.map(externalOf)], title);
    assert.ok(!hub.asked.some((one) => (apart ?? []).some((name) => one.includes(name))), 'one that is not bound is not read');
  }
  // One of the first that cannot be read gives its place to the next.
  await folder('编译整份脑图');
  const hub = hubWith({ ...texts }, 'WIDGET3/QUILL合成');
  delete hub.texts[externalOf(quill)];
  await run(hub);
  const got = await run(hub, 'picked', [quill, widget3, ssl, fourth]);
  assert.deepEqual([got.found.map((one) => one.path), got.unreadable], [[widget3, ssl, fourth], ['spec-SW_Spec_Quill']]);
});

test('a read that the Hub does not answer counts for itself alone: what was found before and after it is bound, and the next launch looks again', async () => {
  await folder();
  const first = 'spec/90638 合成.md', hub = hubWith({ ...list([first, RELAY, OTHER]), ...files({ [first]: '合成', [RELAY]: '90554', [OTHER]: '合成二' }) });
  hub.silent.add('plm:story:90554');
  const begun = await run(hub);
  assert.deepEqual([found(begun), begun.missing, begun.broken, begun.unread, bound().length], [[[first, 'name', '90638']], ['90554'], true, undefined, 1]);
  hub.silent.add(externalOf(OTHER));
  const settled = await run(hub, 'picked', [OTHER, RELAY]);
  assert.deepEqual([settled.found.map((one) => one.path), settled.unreadable, settled.broken], [[first, RELAY], ['spec-SW_Spec_widget3_relay'], true]);
  hub.silent.clear();
  assert.equal((await run(hub)).broken, undefined, 'begun again, now that the Hub answers');
});

// The Hub answers here: it says that the store or the requirement system could not be read this time.
test('what the Hub could not read this time is read again at the next launch, and the user is told of a title that is not there', async () => {
  const named = 'spec/90638 合成.md', titled = 'spec/spec-SW_Spec_可设置WIDGET2最大排队数量.md', texts = { ...list([named, titled]), ...story('90554', '可设置WIDGET2最大排队数量'), ...files({ [named]: '合成', [titled]: 'Bug 90554' }) };
  for (const [object, code] of [[externalOf(named), 'SOURCE_RETRYABLE'], ['plm:story:90554', 'SOURCE_READ_FAILED']] as const) {
    await folder();
    const hub = hubWith(texts);
    hub.refused.set(object, code);
    const first = await run(hub);
    await run(hub, 'picked', []);
    assert.deepEqual([first.broken, first.found.length, first.numbers.some((one) => one.unread)], [true, 1, object.startsWith('plm:')], object);
    hub.refused.clear();
    assert.deepEqual((await run(hub)).found.map((one) => one.path), [named, titled], object);
  }
  // One that is refused for good is no reason to look again.
  await folder();
  const hub = hubWith(texts);
  hub.refused.set('plm:story:90554', 'PERMISSION_DENIED');
  const first = await run(hub);
  assert.deepEqual([first.broken, first.numbers.find((one) => one.number === '90554')?.unread], [undefined, true]);
});

test('what was found stands where the search is begun again and the Hub does not answer this time', async () => {
  await folder();
  const named = 'spec/90638 合成.md', hub = hubWith({ ...list([named, OTHER]), ...files({ [named]: '合成' }) });
  hub.silent.add('plm:story:90554');
  assert.equal((await run(hub)).broken, true);
  hub.silent.add(LIST);
  const again = await run(hub);
  assert.deepEqual([again.found.map((one) => one.path), again.broken, again.unread, bound()], [[named], true, undefined, [externalOf(named)]]);
  // So does what the subagent had found, where the search is begun again and it brings no answer this time.
  await folder();
  const partly = hubWith({ ...list([named, RELAY], false), ...files({ [named]: '合成', [RELAY]: '| Bug ID | 90554 |' }) });
  await run(partly);
  assert.equal((await run(partly, 'picked', [RELAY])).found.length, 2);
  const next = await run(partly);
  assert.deepEqual([next.found.map((one) => one.path), next.missing, next.done], [[named, RELAY], [], true]);
});

test('the title of the one that was read is gone by where the other of the two could not be read', async () => {
  const titled = 'spec/spec-登录页面改密码后不跳转.md', hub = hubWith({ ...list([titled]), ...files({ [titled]: 'STORY#90638' }), ...story('90638', '登录页面改密码后不跳转') }, '合成脑图');
  await folder('编译 PLM90638');
  hub.refused.set('plm:bug:90638', 'SOURCE_NOT_PERMITTED');
  assert.deepEqual(found(await run(hub)), [[titled, 'title', '90638']]);
});

test('where the requirement system hangs the store of the manuals is still asked, and a file that stands from before is not told as one that cannot be read', async () => {
  const named = 'spec/Story #90638 合成.md', hub = hubWith({ ...list([named, OTHER]), ...files({ [named]: '合成' }) }, 'PLM90638 合成 显示');
  await folder('编译 PLM90638，用端口 18080，构建 58512');
  for (const kind of ['story', 'bug']) for (const number of ['18080', '58512']) hub.silent.add(`plm:${kind}:${number}`);
  const got = await run(hub);
  assert.deepEqual([found(got), got.unreadable, got.broken, hub.asked.filter((one) => one.startsWith('plm:')).length], [[[named, 'name', '90638']], undefined, true, 2]);
  hub.silent.add(externalOf(named));
  const again = await run(hub);
  assert.deepEqual([found(again), again.unreadable, again.broken], [[[named, 'name', '90638']], undefined, true]);
});

test('without an answer to two calls nothing more is asked', async () => {
  await folder();
  const paths = Array.from({ length: 5 }, (_, n) => `spec/90638 ${n}.md`), hub = hubWith({ ...list(paths) });
  for (const path of paths) hub.silent.add(externalOf(path));
  const got = await run(hub);
  assert.deepEqual([got.broken, hub.asked.filter((one) => one.startsWith('manual:file:')).length, got.found], [true, 2, []]);
});

test('a list that was not read is read again at the next launch, and so is everything once the user has other words', async () => {
  await folder('编译 PLM90638');
  assert.deepEqual(((one) => [one.done, one.unread !== undefined, one.listed, one.task])(await run(hubWith({}, '合成脑图'))), [false, true, 0, undefined]);
  const [a, b] = ['spec/90638 甲.md', 'spec/90554 乙.md'], hub = hubWith({ ...list([a!, b!]), ...files({ [a!]: '甲', [b!]: '乙' }) }, '合成脑图');
  assert.deepEqual((await run(hub)).found.map((one) => one.path), [a]);
  const asked = hub.asked.length;
  await run(hub);
  assert.equal(hub.asked.length, asked, 'a search that is done stands as long as nothing has changed');
  writeFileSync('scope.md', '编译 PLM90554\n');
  assert.deepEqual((await run(hub)).found.map((one) => one.path), [b]);
  assert.deepEqual(bound(), [externalOf(b!)]);
});

test('a listed file that is not there is not bound, and one that the Hub refuses when the compile is opened is taken out', async () => {
  await folder('编译 PLM90638 和 PLM90554');
  const [gone, here, last] = ['spec/90638 甲.md', 'spec/90554 乙.md', 'spec/90638 丙.md'], hub = hubWith({ ...list([gone!, here!, last!]), ...files({ [here!]: '乙', [last!]: '丙' }) }, '合成脑图'), first = await run(hub);
  assert.deepEqual([first.found.map((one) => one.path), first.unreadable], [[last, here], ['90638 甲']]);
  const refused = await run(hub, 'refused', 'spec/90554 乙.md');
  assert.deepEqual([refused.found.map((one) => one.path), refused.missing, refused.unreadable, bound()], [[last], ['90554'], ['90638 甲', '90554 乙'], [externalOf(last!)]]);
});

test('a folder of the user with his own specifications is left as it is', async () => {
  await folder('编译 PLM90638');
  mkdirSync('specifications');
  for (const name of ['spec.json', 'list.txt', 'search.json', '合成.md']) writeFileSync(join('specifications', name), '用户的文件');
  const named = 'spec/90638 合成.md', hub = hubWith({ ...list([named]), ...files({ [named]: '合成' }) }, '合成脑图');
  assert.equal((await run(hub)).spec, 'specification-search/spec.json');
  await run(hub, 'refused', named);
  assert.deepEqual(readdirSync('specifications').sort().map((name) => [name, readFileSync(join('specifications', name), 'utf8')]), ['list.txt', 'search.json', 'spec.json', '合成.md'].map((name) => [name, '用户的文件']));
});

test('without a list there is no specification, and the answer says why; a list that was read in part is gone by and told as that', async () => {
  await folder();
  const none = await run(hubWith({}));
  assert.deepEqual([none.found, none.task, none.unread!.includes('没有配置'), bound()], [[], undefined, true, []]);
  await folder('编译 PLM90638');
  const named = 'spec/90638 合成.md', part = await run(hubWith({ ...list([named], false), ...files({ [named]: '合成' }) }, '合成脑图'));
  assert.deepEqual([part.found.map((one) => one.path), part.unread !== undefined, part.listed], [[named], true, 1]);
});
