import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertEnglish } from '../testing/english.ts';
import { CallFailure, callFailureData, englishCallError, englishFact, failCall, formatCallError, inEnglish, parseCliOptions, jsonSyntaxFact } from './text.ts';

test('typed refusal preserves fact and next action as independent fields', () => {
  const error = new CallFailure('invalid_parameters', '第一事实。第二事实\n原文不改', '合法下一步', { path: '/file', legal_form: 'cmd --file value' });
  assert.equal(formatCallError(error), '参数无效：第一事实。第二事实\n原文不改。合法下一步。位置：/file。合法写法：cmd --file value。');
  assert.equal(callFailureData(error).category, 'invalid_parameters');
  assert.throws(() => failCall('not_found', '缺少文件', '提供文件'), CallFailure);
});

test('unknown error prose is passed on as it stands and never determines a category or next step', () => {
  for (const text of ['需要参数：--file', '无权限：令牌不足', 'network conflict not found', '你传入的 undefined 不合法。工作流未完成']) {
    const error = new Error(text);
    assert.equal(callFailureData(error).category, null);
    const shown = formatCallError(error);
    assert.ok(shown.startsWith(`暂时不可用：调用未完成，缺少结构化错误原因：Error: ${text}`), shown);
    assert.doesNotMatch(shown, /检查标准输入令牌|确认 Hub 地址|请核对文件路径/);
  }
});

test('native structured codes select exact recovery without reading error text', () => {
  assert.match(formatCallError(Object.assign(new Error('misleading 403'), { code: 'ENOENT', path: 'synthetic.json' })), /^不存在：文件位置不存在或不是目录：synthetic.json。/);
  for (const status of [403, 409, 504]) {
    const error = Object.assign(new Error('arbitrary program status'), { status });
    assert.equal(callFailureData(error).category, null);
    const unknown = formatCallError(error);
    assert.match(unknown, /调用未完成，缺少结构化错误原因/);
    assert.doesNotMatch(unknown, /Hub 返回 HTTP|^无权限：|^已被占用：/);
  }
  assert.match(formatCallError(new CallFailure('permission_denied', '已知 Hub HTTP 边界返回 403', '按本次远端答复核对授权')), /^无权限：已知 Hub HTTP 边界返回 403。/);
});

test('parseCliOptions parses required/optional flags and rejects malformed arguments', () => {
  const spec = { file: true, brief: false };
  const usage = 'cmd --file <f> [--brief <b>]';
  assert.deepEqual(parseCliOptions(['--file', 'a.json'], spec, usage), { file: 'a.json' });
  assert.deepEqual(parseCliOptions(['--file', 'a.json', '--brief', 'b.json'], spec, usage), {
    file: 'a.json',
    brief: 'b.json',
  });
  assert.throws(() => parseCliOptions(['a.json'], spec, usage), /不支持单独的参数/);
  assert.throws(() => parseCliOptions(['--file=a.json'], spec, usage), /不能用 = 连接参数值/);
  assert.throws(() => parseCliOptions(['--unknown', 'x'], spec, usage), /未知选项 --unknown/);
  assert.throws(() => parseCliOptions(['--file', '--brief', 'b.json'], spec, usage), /必须只写一次且紧跟一个值/);
  assert.throws(() => parseCliOptions(['--file', 'a.json', '--file', 'b.json'], spec, usage), /必须只写一次且紧跟一个值/);
  assert.throws(() => parseCliOptions(['--brief', 'b.json'], spec, usage), /缺少必填参数 --file/);
});

test('a failure that a tool of a model can meet has an English line beside the Chinese one, which stays as it was', () => {
  const thrown = (argv: string[]): unknown => { try { parseCliOptions(argv, { file: true, brief: false }, 'cmd --file <f>'); } catch (error) { return error; } throw new Error('accepted'); };
  const native = (code: string) => Object.assign(new Error('x'), { code, path: 'a.json' });
  const cases: Array<[unknown, string, string[]]> = [
    [native('ENOENT'), '不存在：文件位置不存在或不是目录：a.json。按本次文件参数检查位置，提供存在的普通文件或目录后重试。位置：a.json。', ['Not found: ', 'a.json', 'Path: a.json.']],
    [native('EACCES'), '无权限：本机文件操作被系统权限拒绝：a.json。由运行者检查该位置的系统权限，再按同一参数重试。位置：a.json。', ['Permission denied: ', 'a.json']],
    [native('EEXIST'), '已被占用：本机目标位置已存在或被占用：a.json。另选未占用位置，或由运行者检查原位置后重试。位置：a.json。', ['Occupied: ', 'a.json']],
    [new RangeError('merkwürdig'), '暂时不可用：调用未完成，缺少结构化错误原因：RangeError: merkwürdig', ['Temporarily unavailable: ', 'RangeError: merkwürdig']],
    [thrown(['a.json']), '参数无效：参数写法不对，不支持单独的参数。请使用 cmd --file <f>。', ['Invalid parameters: ', 'Usage: cmd --file <f>.']],
    [thrown(['--file=a.json']), '参数无效：选项 --file 不能用 = 连接参数值。请改为 --file <值> 后重试。', ['--file does not take its value with =', 'Write --file <value>.']],
    [thrown(['--other', 'x']), '参数无效：未知选项 --other。只允许 --file、可选 --brief，请按 cmd --file <f> 重试。', ['Unknown option --other; allowed: --file, optional --brief.']],
    [thrown(['--file', '--brief']), '参数无效：选项 --file 必须只写一次且紧跟一个值。请按 cmd --file <f> 重试。', ['--file must stand once']],
    [thrown(['--brief', 'b.json']), '参数无效：缺少必填参数 --file。请按 cmd --file <f> 重试。', ['required option --file is missing']],
    [new CallFailure('not_found', '缺少文件', '提供文件', { legal_form: '--file <文件>', ...inEnglish('There is no file.', 'Give one', '--file <file>') }), '不存在：缺少文件。提供文件。合法写法：--file <文件>。', ['Not found: There is no file. Give one. Expected: --file <file>.']],
  ];
  for (const [error, chinese, english] of cases) {
    assert.ok(formatCallError(error).startsWith(chinese), formatCallError(error));
    const line = englishCallError(error);
    assertEnglish(line, chinese); for (const words of english) assert.ok(line.includes(words), `${words} in ${line}`);
    assert.equal(line.split('\n').length, 1);
  }
});

test('a failure without English of its own is told in the words it has, under an English category', () => {
  const plain = new CallFailure('invalid_parameters', 'plan.json is not a plan', 'Pass a plan', { path: '/file', legal_form: '--file <plan>' });
  assert.equal(englishCallError(plain), 'Invalid parameters: plan.json is not a plan. Pass a plan. Path: /file. Expected: --file <plan>.');
  assert.equal(englishFact(plain), 'plan.json is not a plan');
  assert.equal(englishFact(new CallFailure('not_found', '缺少文件', '提供文件', inEnglish('There is no file', 'Give one'))), 'There is no file');
  assert.equal(englishFact(new Error('x is not a function')), 'x is not a function');
  assert.equal(englishFact('text'), 'text');
});

test('a JSON fault is told with its line and column, and with the text around it only where asked', () => {
  const text = '{\n  "args": ["a" "b"]\n}';
  assert.match(jsonSyntaxFact(text)!, /line 2, column 16: .*"a" <-- here --> "b"/);
  assert.match(jsonSyntaxFact(text, false)!, /line 2, column 16$/);
  assert.match(jsonSyntaxFact('{"a": 1')!, /line 1, column 8/);
  assert.equal(jsonSyntaxFact('{"a": 1}'), null);
});

test('an error for which the parser names no position is found all the same: a comma before a closing bracket, a word without quotes', () => {
  const rows = Array.from({ length: 30 }, (_, n) => `    {"a": ${n}, "b": ["x\\"]", {}, [], -1.5e3, null]}`).join(',\n');
  assert.match(jsonSyntaxFact(`{\n  "steps": [\n${rows},\n  ],\n  "c": 1\n}`)!, /^Unexpected token ']', line 33, column 3: [^\n]*-1\.5e3, null\]\}, <-- here --> \], "c": 1 \}$/);
  assert.match(jsonSyntaxFact('{\n  "ok": yes\n}')!, /, line 2, column 9: \{ "ok": <-- here --> yes \}$/);
  assert.match(jsonSyntaxFact('{"a": None, "b": 1}')!, /line 1, column 7: \{"a": <-- here --> None, "b": 1\}$/);
  assert.match(jsonSyntaxFact("{'a': 1}")!, /line 1, column 2/);
  assert.equal(jsonSyntaxFact(`{"secret": [${'1, '.repeat(40)}]}`, false), `Unexpected token ']', line 1, column 133`, 'without the text of the file where its reader did not write it');
});
