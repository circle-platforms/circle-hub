import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asListed, boundOf, externalNamed, externalOf, finderTask, hasNumber, headNumber, linesHolding, listedPaths, namesOther, newestOf, pathOfExternal, requirementNumbers, resultOfBound, samePaths, searchResult, sharesWord, SPECIFICATION_FINDER, titleOf, titleOfNumber, titleShares, wordsOf, type FoundSpecification, type SpecificationSearch } from './specification-search.ts';

const of = (title: string, words = ''): Array<[string, string, string?]> => requirementNumbers([title], words, ['900001']).map(({ number, from, kind }) => (kind === undefined ? [number, from] : [number, from, kind]));
/** Of these only the ones that nobody has to hear of where they lead to nothing. */
const amounts = (text: string): string[] => requirementNumbers([text], '').filter((one) => one.amount).map(({ number }) => number);
const marked = (text: string): string[] => of('', text).filter(([, from]) => from === 'marked').map(([number]) => number);

test('the numbers of requirements are read from a title and from the words of the user as people write them', () => {
  // A title with two numbers is what this began with.
  assert.deepEqual(marked('将PLM90638、PLM90554-WIDGET2支持 Relay、多个POOL参数设置编译成 Excel 脚本'), ['90638', '90554']);
  for (const [text, numbers] of [['PLM-90638/90554 支持 Relay', ['90638', '90554']], ['需求 90638 和 90554', ['90638', '90554']], ['需求 90638 与 90554', ['90638', '90554']], ['PLM90638 90554', ['90638']], ['PLM90638，90554', ['90638']], ['需求编号：90638', ['90638']], ['需求ID：90638', ['90638']], ['Bug ID 90638', ['90638']], ['story id 90638', ['90638']],
    ['PLM.90638-合成', ['90638']], ['PLM（90638）', ['90638']], ['需求【90638】', ['90638']], ['90638号需求', ['90638']], ['90638 需求', ['90638']], ['Story#90638', ['90638']], ['缺陷#90554，另见 #90638', ['90554', '90638']], ['PLM90638-10.4.6支持', ['90638']],
    ['需求单 90554', ['90554']], ['需求号是90554', ['90554']], ['90554这个需求', ['90554']], ['按 90554 的规格书编译', ['90554']], ['规格书 90554', ['90554']], ['需求 90638、90554 和 90555', ['90638', '90554', '90555']], ['需求 90638 跟 90554', ['90638', '90554']], ['需求 90638 或 90554', ['90638', '90554']], ['https://plm.example.test/story/90554?tab=1', ['90554']]] as const) assert.deepEqual(marked(text), numbers, text);
});

// The words for log, route, session and field begin like units, and a number before one of them was taken for an amount: the compile was bound by titles, and the user read that there was no number.
test('what follows the number of a requirement is the name of its function, whatever it begins with, also where nothing calls the number that of a requirement', () => {
  for (const words of ['日志导出', ' 日志导出', ' 路由健康检查', ' 会话恢复', ' session ticket 支持', ' 页面改版', ' 字段过滤', ' 行为', ' 台账', ' 个性化', ' 连接数限制', ' 端口镜像', ' 端口转发', ' 会话统计', ' 连接失败', '条件路由', ' 位图']) {
    assert.deepEqual(marked('PLM90638' + words), ['90638'], words);
    // Elsewhere it can be an amount as well, and what the number leads to shows which of them it is.
    assert.deepEqual([of('需求90638' + words).map(([number]) => number), amounts('需求90638' + words), of('90638' + words)], [['90638'], [], [['90638', 'title']]], words);
  }
  assert.deepEqual(marked('PLM90638 20000 条'), ['90638'], 'a second one is held against the units');
});

test('a number that the user calls that of a mind map is none of a requirement, unless he calls it that too', () => {
  for (const text of ['编译脑图 90777 的全部用例', '编译脑图 90001 和 90777 的全部用例', '编译脑图 90001、90777', '环境和上次编 90777、90001 那份脑图时一样', '编译 90001、90777 两份脑图', '编译 90001 和 90777 这两份脑图', '编译 90001、90777 这几份脑图', '脑图：90777\n需求：90638', '照脑图 90777 需求 90638 的做法编译', '脑图 #90777', '脑图编号：90777', '编译 90001，环境和上次编 90777 那份脑图时一样', '编译 90777 的脑图', 'compile mind map 90777', 'the mindmap 90777']) assert.deepEqual(of('', text).map(([number]) => number).filter((number) => number === '90777'), [], text);
  assert.deepEqual([marked('把需求 90638 的脑图编译成 Excel'), marked('PLM90638 脑图'), of('90554-合成', '脑图 90554')], [['90638'], ['90638'], [['90554', 'title']]]);
});

// 5,000 signs of " #" took 63 seconds, and the flow gives the command 600.
test('a long line of signs costs no time', () => {
  const since = performance.now();
  for (const text of [' #'.repeat(20_000), '需求' + '-'.repeat(40_000), '#\n'.repeat(20_000), '脑图' + ' '.repeat(40_000) + '90638 '.repeat(5_000)]) requirementNumbers([text], text);
  assert.ok(performance.now() - since < 5_000);
});

test('a date, an amount, a model, a version and the number of a case are no numbers of requirements, also behind one', () => {
  for (const text of ['PLM90638、PLM90554，2026-12-28 前给我', 'PLM90638，1024 条规则那部分也要', 'PLM90638, 65535 个连接', 'PLM90638 和 10000 个会话', 'PLM90638、20000 并发', '编译 PLM90638，20261228 前给我', 'PLM90638，18080 端口那部分也要', 'PLM20261228 回归', 'PLM90638、10000 QPS', 'PLM90638 和 10000 用户', 'PLM90638、100000 Mbps', '脑图：17750\n需求：90638', '构建：58512\n需求：90638']) assert.deepEqual(marked(text).filter((number) => !number.startsWith('90')), [], text);
  assert.deepEqual([marked('需求：65535 个并发连接'), ...['支持 65535 个连接', '20000 并发', '100000 Mbps', '10000 用户', '10000 QPS', '90653 tcps 合成'].map(amounts)], [[], ['65535'], ['20000'], ['100000'], ['10000'], ['10000'], []]);
  for (const text of ['需求 2026 年 12 月', '需求 1024 位 RSA', '端口 #8443', 'PR #1763', 'RFC 9113 和 RFC9114', 'debug 90638']) assert.deepEqual(marked(text), [], text);
  for (const title of ['机型 XX11600 上的 WIDGET2', '构建 10.7.90638', '脑图 900001', '20261228 回归', '202612 回归', '用例 990000000000001001']) assert.deepEqual(of(title), [], title);
});

test('a number in the title or in the words of the user that nothing calls that of a requirement can be one', () => {
  assert.deepEqual([of('90554-xyz合成'), of('Bug-to-case-90563-合成'), of('合成脑图', '编译 90638 的用例')], [[['90554', 'title']], [['90563', 'title']], [['90638', 'words']]]);
});

test('the word beside a number says whether it is that of a story or of a defect, and where two words disagree neither holds', () => {
  assert.deepEqual(of('PLM90638、Bug 90554/90555，需求 90556，#90557，Story#90558'), [['90638', 'marked'], ['90554', 'marked', 'defect'], ['90555', 'marked', 'defect'], ['90556', 'marked', 'story'], ['90557', 'marked'], ['90558', 'marked', 'story']]);
  assert.deepEqual(of('Bug90554 和需求 90554'), [['90554', 'marked']]);
  assert.deepEqual(of('PLM90554-合成', '编译缺陷 90554'), [['90554', 'marked', 'defect']], 'PLM says neither');
  assert.deepEqual(of('缺陷 90554 需求 90638 合成'), [['90554', 'marked', 'defect'], ['90638', 'marked', 'story']]);
});

test('a number stands in a specification by itself, whatever is written before it, and at the head of it where the document has its own', () => {
  for (const text of ['| Bug ID/Bug号 | Story#90638 |', 'Bug_90638', 'STORY90638', '90638 的客户需求', '（90638）']) assert.equal(hasNumber(text, '90638'), true, text);
  for (const text of ['190638', '906381', '9063 8']) assert.equal(hasNumber(text, '90638'), false, text);
  const text = ['# 合成', '| Bug ID | 90638 |', ...Array.from({ length: 60 }, (_, n) => `第 ${n} 行`), '背景：另见 90554'].join('\n\n');
  assert.deepEqual([headNumber(text, '90638'), headNumber(text, '90554'), hasNumber(text, '90554')], [true, false, true]);
});

// Of 1,090 real paths 317 have a blank. The Hub takes none in the name of an object, and refused each of them, also where the user had named it.
test('the name of a file at the Hub has no blank and no mark that means something there, and is read back as its path', () => {
  const path = 'spec/spec-Story #90638 合成 100% 版@2.md';
  assert.equal(externalOf(path), 'manual:file:spec/spec-Story%20#90638%20合成%20100%25%20版%402.md');
  assert.equal(pathOfExternal(externalOf(path)), path);
  assert.deepEqual(['manual:file:spec/a.md', 'manual:file:spec/a b.md', 'manual:file:spec/a%20b.md', 'manual:file:spec/a%b.md', 'openkm:file:QA/合成 规格.md'].map(externalNamed), ['manual:file:spec/a.md', 'manual:file:spec/a%20b.md', 'manual:file:spec/a%20b.md', 'manual:file:spec/a%25b.md', 'openkm:file:QA/合成%20规格.md'], 'what the user names stands as he has it, or as the Hub has it');
});

test('a name that calls a number that of a story is none of a defect with the same number, and the other way round', () => {
  assert.deepEqual([namesOther('spec-story90638-合成', '90638', 'defect'), namesOther('spec-Stroy #90638 合成', '90638', 'defect'), namesOther('Bug_90638_合成', '90638', 'story'), namesOther('SW_Spec_90638_合成', '90638', 'defect'), namesOther('Bug_90638_合成', '90638', 'defect'), namesOther('Bug_90638', '90638', undefined)], [true, true, true, false, false, false]);
});

// 23 of 1,090 real paths have two blanks in a row, 11 have a no-break one, and grep puts the number of the line in front.
test('a path that was copied from the list with another blank, a slash or the number of its line is the one in the list, where that is a single one', () => {
  const two = 'spec/合成  台账 导出.md', plain = 'spec/合成 A.md', like = 'spec/合成\u00a0A.md', paths = new Set([two, plain, like]);
  for (const given of [two, 'spec/合成 台账 导出.md', '/' + two, './' + two, '12:' + two, 'specification-search/list.txt:12:' + two, two + '\t标题']) assert.equal(asListed(given, paths), two, given);
  assert.deepEqual([asListed(like, paths), asListed('spec/合成   A.md', paths), asListed('spec/other.md', paths)], [like, undefined, undefined]);
});

test('a requirement and a specification of one title are found, with the mark of a customer before the one and the name of a folder before the other', () => {
  const paths = ['spec/spec-SW_Spec_可设置最大排队数量、接收缓存大小和重试表大小.md', 'spec/spec-SW_Spec_可设置最大排队数量.md', 'spec/spec-SW_Spec_widget2_relay.md'];
  assert.deepEqual(samePaths('【合成客户】可设置最大排队数量、接收缓存大小和重试表大小', paths), [paths[0]]);
  assert.deepEqual(samePaths('可设置最大排队数量，接收缓存大小和重试表大小', paths), [paths[0]], 'signs do not count');
  assert.deepEqual([samePaths('WIDGET2 支持 Relay、多个 POOL 参数设置', paths), samePaths('relay', paths), samePaths('', paths)], [[], [], []], 'a word in common is no title');
  assert.equal(titleOf(paths[2]!), 'spec-SW_Spec_widget2_relay');
});

test('of files that differ in nothing but their revision the newest stands, and files of one number under other names stand beside it', () => {
  const plain = 'spec/Story 90638 合成 HA.md', one = 'spec/Story 90638 合成 HA.v1.1.md', three = 'spec/Story 90638 合成 HA.v1.3.md', ten = 'spec/Story 90638 合成 HA_v1.10.md', other = 'spec/90638 另一份 spec.md', six = 'spec/合成 IPv6.md', four = 'spec/合成 IPv4.md';
  assert.deepEqual(newestOf([plain, one, three, other]), { newest: [three, other], older: [plain, one] });
  assert.deepEqual(newestOf([one, ten, three]).newest, [ten], 'by number and not by letter');
  assert.deepEqual(newestOf([six, four]), { newest: [six, four], older: [] }, 'IPv6 is no revision of IPv4');
});

test('the list that the Hub gives is read with the titles that are no names, and says whether it is all of it', () => {
  assert.deepEqual(listedPaths(JSON.stringify({ files: [{ name: 'a.md', path: 'spec/a.md' }, { name: 'b.md', path: 'spec/b.md', title: '合成  标题' }, { name: 'c.md', path: 'spec/c.md', title: 'c.md' }, { name: 'd' }], complete: false })), { paths: [{ path: 'spec/a.md' }, { path: 'spec/b.md', title: '合成 标题' }, { path: 'spec/c.md' }], complete: false });
  assert.deepEqual([listedPaths('no JSON'), listedPaths('{}')], [null, null]);
});

// The client's grep tells capitals from small letters: of three specifications of one mind map a subagent missed those that write the word in another way, in three of six tries.
test('the task has the lines that hold a word of the titles in any capitals, those with the most first, and no more than thirty, and says what becomes of what is handed back', () => {
  const lines = ['spec/spec-SW_Spec_Quill.md', 'spec/spec-SW_Spec_widget3.md', 'spec/a.md\tWIDGET3 over QUILL', 'spec/spec-SW_Spec_quill_ssl.md', 'spec/plm_story_bug.md', 'spec/登录页面.md'];
  const { english } = wordsOf(['PLM90638、Bug90554-WIDGET3/QUILL合成 Story for the new'], lines), search = (titles: string[], numbers: SpecificationSearch['numbers'] = []) => ({ titles, numbers, listed: lines.length, found: [] as FoundSpecification[] });
  assert.deepEqual([english, linesHolding(english, lines)], [['widget3', 'quill'], [lines[2], lines[0], lines[1], lines[3]]]);
  const task = finderTask(search(['WIDGET3/QUILL合成'], [{ number: '90638', title: '合成 ssl' }, { number: '90554' }]), '编译整份脑图', lines, 3);
  assert.ok(task.includes(['Paths that hold a word of these titles, capitals or not (4 in all, those with the most first):', lines[2], lines[3], lines[0], lines[1]].join('\n')), task);
  assert.ok(['specification-search/list.txt, 6 lines', '- 90638: 合成 ssl', '- 90554', '编译整份脑图'].every((words) => task.includes(words)) && task.endsWith('the compile is bound to those in whose text one of these numbers stands: 90638, 90554.'), task);
  // Without a number nobody sorts out what is handed back.
  assert.ok(finderTask(search(['WIDGET3/QUILL合成']), '', lines, 3).endsWith('there is no number to check them by. The first 3 that can be read and share a word with the title of the mind map are bound to the compile as they are, and what they say counts more than the manual.'));
  const many = finderTask({ titles: ['quill'], numbers: [], listed: 500, found: [] }, '', Array.from({ length: 500 }, (_, n) => `spec/${n < 40 ? 'Quill' : 'other'}_${n}.md`), 3);
  assert.deepEqual([many.includes('(40 in all, those with the most first; the first 30):'), many.split('\n').filter((line) => line.startsWith('spec/')).length], [true, 30]);
  assert.ok(finderTask(search(['登录页面换成新图标']), '', lines, 3).includes('These titles have no English word that is rare enough in the list to go by.'));
  assert.ok(finderTask(search(['LDAP 登录']), '', lines, 3).includes('No path holds a word of these titles, capitals or not: ldap.'));
  assert.deepEqual(SPECIFICATION_FINDER.tools, ['grep']);
});

// Of 1,090 real names every one had "spec", 126 "support", and 28 the four characters of "is needed to support".
test('a word that is in every name, and one that any requirement has, tells nothing of a function', () => {
  const lines = Array.from({ length: 300 }, (_, n) => `spec/spec-SW_Part_Spec_${n % 8 === 0 ? 'Support_' : ''}${n < 25 ? 'ssl_' : ''}${n}${n === 1 ? '需要支持健康检查' : n === 2 ? '主线需求支持配置' : ''}.md`), words = (title: string) => wordsOf([title], lines);
  assert.deepEqual(words('Part Spec: SSL support').english, ['ssl'], 'one in 25 of 300 still tells something');
  const same = (title: string, n: number): boolean => sharesWord(words(title), lines[n]!);
  assert.deepEqual([same('需要支持健康检查的间隔', 1), same('需要支持新的登录页面', 1), same('主线需求支持配置图标', 2), same('健康检查', 2)], [true, false, false, false]);
  assert.deepEqual(words('支持功能优化').han, []);
  const plain = ['spec/SSL_Clientcert.md', 'spec/show_cli_history.md', 'spec/WIDGET2max.md', 'spec/widget2_relays.md'];
  assert.deepEqual(['CLI 命令', 'WIDGET2 Relay'].map((title) => linesHolding(wordsOf([title], plain).english, plain)), [[plain[1]], [plain[3], plain[2]]], 'a word is no part of a longer one');
  assert.equal(same('健康支持检查', 1), false, 'what stands on both sides of such a word does not join');
});

test('of a story and a defect with one number the one with a word of the mind map is meant, and a single one stands whatever its title is', () => {
  const words = wordsOf(['PLM90638-WIDGET2支持 Relay'], []), title = (...given: string[]) => titleOfNumber(given, words);
  assert.deepEqual([title('登录页面'), title(), title('登录页面', 'widget2 最大排队'), title('WIDGET2 一', 'relay 二'), title('登录页面', '流量统计'), title('WIDGET2 一', 'widget2一')], [{ title: '登录页面' }, {}, { title: 'widget2 最大排队' }, { both: true }, { both: true }, { title: 'WIDGET2 一' }]);
  assert.deepEqual([titleShares(words, '可设置 WIDGET2 的流'), titleShares(words, '登录页面')], [true, false]);
});

const file = (name: string, by: FoundSpecification['by'], ...numbers: string[]): FoundSpecification => ({ path: `spec/${name}.md`, name, by, numbers });
test('a compile is bound to the best file of each number first, then to the surest of the others, and the rest is named', () => {
  const candidates = [file('a1', 'text', '90638'), file('a2', 'name', '90638'), file('a3', 'name', '90638'), file('b', 'head', '90554')], numbers = [{ number: '90638' }, { number: '90554' }];
  assert.deepEqual([boundOf({ numbers, candidates }, 3).found.map((one) => one.name), boundOf({ numbers, candidates }, 3).over], [['a2', 'b', 'a3'], []]);
  // The first file names the second number near its beginning, and there is a file with that number in its own name.
  const both = [file('90638 甲', 'name', '90638', '90554'), file('90638 乙', 'name', '90638'), file('90638 丙', 'name', '90638'), file('90554 丁', 'name', '90554')];
  assert.deepEqual([boundOf({ numbers, candidates: both }, 3).found.map((one) => one.name), boundOf({ numbers, candidates: both }, 3).over], [['90638 甲', '90554 丁', '90638 乙'], ['90638 丙']]);
});

test('a file in which a number only stands further down is not bound beside the one that has it as its own, and is where there is no such one', () => {
  const own = file('a', 'head', '90554'), mention = file('b', 'text', '90554'), numbers = [{ number: '90554' }], names = (...candidates: FoundSpecification[]) => { const { found, over } = boundOf({ numbers, candidates }, 3); return [found.map((one) => one.name), over]; };
  assert.deepEqual([names(own, mention), names(mention, own), names(mention)], [[['a'], []], [['a'], []], [['b'], []]]);
});

test('a number whose file was found and left out, or not read, is told as such, and not as one without a specification', () => {
  const search: SpecificationSearch = { schema: 'specification-search@1', subject: 's', words: '', done: true, titles: [], numbers: ['90638', '90554', '90555', '90556'].map((number) => ({ number })), listed: 3, found: [{ ...file('a', 'name', '90638'), reference: 'src:0' }], candidates: [file('a', 'name', '90638'), file('d', 'name', '90554')], unreadable: ['Story #90555 合成'] };
  assert.deepEqual([searchResult(search).numbers, searchResult(search).found], [[{ number: '90638' }, { number: '90554', told: true }, { number: '90555', told: true }, { number: '90556' }], [file('a', 'name', '90638')]]);
});

test('the result of a search belongs to the compile that was opened with it, of the same mind map, and to no other', () => {
  const search: SpecificationSearch = { schema: 'specification-search@1', subject: 'agile:mindmap:1', words: '', done: true, titles: [], numbers: [{ number: '90638' }, { number: '90554' }], listed: 3, found: [file('a b', 'name', '90638')], candidates: [] };
  const record = { subject: 'agile:mindmap:1', specifications_searched: true, spec: ['manual:file:spec/a%20b.md'] };
  assert.deepEqual(resultOfBound(search, record)?.missing, ['90554']);
  for (const other of [{ ...record, spec: ['manual:file:spec/b.md'] }, { ...record, spec: undefined }, { ...record, subject: 'agile:mindmap:2' }, { ...record, specifications_searched: undefined }, null]) assert.equal(resultOfBound(search, other), null, JSON.stringify(other));
  const nothing = { ...search, found: [], done: false };
  assert.deepEqual([resultOfBound(nothing, { ...record, spec: undefined })?.missing, resultOfBound(nothing, { subject: record.subject })], [['90638', '90554'], null], 'one that found nothing goes with a compile that was opened after it, and not with one whose user wanted none');
});
