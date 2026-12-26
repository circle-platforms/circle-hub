import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandIdentity, compileGrammar, parseCommandState, type CommandLexer } from './grammar.ts';

const root = 'a'.repeat(64);
const param = (name: string, type: string, optional = false) => ({ name, type, native_type: { name: type.toUpperCase(), declaration: 'd' }, ...(optional ? { optional: true } : {}) });
const grammar = compileGrammar([
  { path: '/commands/show/widget/table', words: ['show', 'widget', 'table'], signatures: [{ reference: `src:${root}/xml@1/x/table`, params: [param('count', 'int', true), param('filter', 'string', true)] }] },
  { path: '/commands/widget/pool', words: ['widget', 'pool'], signatures: [{ reference: `src:${root}/xml@1/x/pool`, params: [param('weight', 'int', true), param('name', 'string')] }] },
] as unknown as Parameters<typeof compileGrammar>[0]);
const parsed = (line: string) => (commandIdentity(grammar, line) as { parameters: Array<{ name: string }> } | null)?.parameters.map((p) => p.name) ?? null;

test('a line that leaves an optional parameter out leaves out the optional ones after it, as the device reads it', () => {
  assert.deepEqual(parsed('show widget table'), []);
  assert.deepEqual(parsed('show widget table 100'), ['count']);
  assert.deepEqual(parsed('show widget table 100 "vs=v1"'), ['count', 'filter']);
  assert.equal(parsed('show widget table "vs=v1"'), null);
  const refused = parseCommandState(grammar, 'show widget table "vs=v1"');
  assert.equal(refused.status, 'not_command');
  assert.match(refused.lexer_refusal ?? '', /count.*filter.*要先写出 count/);
});

test('a required parameter may still follow an optional one that is left out', () => {
  assert.deepEqual(parsed('widget pool p1'), ['name']);
  assert.deepEqual(parsed('widget pool 5 p1'), ['weight', 'name']);
});

test('a line that is no command is refused in Chinese for people and in English for the model that wrote it', () => {
  const native = (name: string, type: string, native_type: string, optional = false) => ({ name, type, native_type: { name: native_type, declaration: 'd' }, ...(optional ? { optional: true } : {}) });
  const tree = compileGrammar([
    { path: '/commands/widget/real', words: ['widget', 'real'], signatures: [{ reference: `src:${root}/xml@1/x/real`, params: [native('name', 'string', 'STRING'), native('ip', 'ipv4', 'IPADDR')] }] },
    { path: '/commands/widget/tag', words: ['widget', 'tag'], signatures: [{ reference: `src:${root}/xml@1/x/tag`, params: [native('key', 'string', 'STRING'), native('code', 'string', 'XSTRING', true)] }] },
    { path: '/commands/widget/list', words: ['widget', 'list'], signatures: [{ reference: `src:${root}/xml@1/x/list`, params: [native('count', 'int', 'U16', true), native('filter', 'string', 'STRING', true)] }] },
    { path: '/commands/widget/raw', words: ['widget', 'raw'], signatures: [{ reference: `src:${root}/xml@1/x/raw`, params: [{ name: 'blob' }] }] },
  ] as unknown as Parameters<typeof compileGrammar>[0]);
  const lexer: CommandLexer = { quote_chars: ['"'], backslash_escape: false, quoted_native_types: ['STRING'], argtracking_native_types: ['IPADDR'],
    unquoted_native_patterns: { STRING: { global: '^[a-z0-9@]+$', segment: '^[a-z0-9]+$' }, XSTRING: { global: '^[a-z]+$' } }, untracked_unquoted_forbid_patterns: { STRING: ['^[0-9]+$'] } };
  const cases: Array<[line: string, options: { lexer: CommandLexer; segmentScope?: boolean } | undefined, chinese: string, english: RegExp]> = [
    ['widget\nreal', { lexer }, '命令词法不允许换行或空字符', /^a command holds no line break/],
    ['widget tag "a\u0000"', { lexer }, '命令词法不允许换行或空字符', /^a command holds no line break/],
    ['widget tag "a\\b"', { lexer: { ...lexer, backslash_escape: true } }, '引号内反斜杠仅允许转义 " 或 \\', /escapes only " or \\$/],
    ['widget tag "a', { lexer }, '命令词法引号未闭合（收到未成对的 "）', /^a quote is not closed/],
    ['widget tag "a\\"b"', { lexer }, '产品词法不支持引号内反斜杠转义（backslash_escape=false），\\ 后的 " 直接闭合了引号并紧接后续字符', /backslash_escape=false/],
    ['widget tag "a"b', { lexer }, '闭合引号 " 后必须跟空白或行尾', /^a closing " is followed by a blank/],
    ["widget tag 'a'", { lexer }, "命令词法禁止使用引号 '（本产品仅允许 \" 包裹引号参数）", /^the quote ' is not allowed .* only in "/],
    ['widget tag a"b', { lexer }, '未加引号的参数词元中禁止出现引号字符 "（如需包含引号或特殊字符请按产品词法使用 "）', /^an argument without quotes holds no quote character "/],
    ['widget real r1 "192.0.2.1"', { lexer }, '第 2 个参数 ip（原生类型 IPADDR） 收到带引号的值 "192.0.2.1"，该原生类型不允许加引号（仅允许对 STRING 加引号）；去掉引号直接写 192.0.2.1', /^argument 2, ip \(native type IPADDR\), is given with quotes: "192\.0\.2\.1"\. .*write 192\.0\.2\.1 without them$/],
    ['widget tag a@b', { lexer, segmentScope: true }, '第 1 个参数 key（原生类型 STRING） 收到未加引号的值 a@b，不符合分区范围未加引号字符格式 ^[a-z0-9]+$；请用 "..." 包裹', /without quotes: a@b\. .* in a partition, \^\[a-z0-9\]\+\$; enclose it in "\.\.\."$/],
    ['widget tag a B', { lexer }, '第 2 个参数 code（原生类型 XSTRING） 收到未加引号的值 B，不符合全局范围未加引号字符格式 ^[a-z]+$（且该原生类型不允许加引号）', /in the global scope, .* takes no quotes\)$/],
    ['widget tag 12', { lexer }, '第 1 个参数 key（原生类型 STRING） 收到未加引号的值 12，该命令签名不含参数跟踪类型，未加引号的该形态会被设备词法误判；请改用 "12" 包裹', /no argument-tracking type.*; write "12"$/],
    ['widget tag 12 B', { lexer }, '第 1 个参数 key（原生类型 STRING） 收到未加引号的值 12，该命令签名不含参数跟踪类型，未加引号的该形态会被设备词法误判；请改用 "12" 包裹；第 2 个参数 code（原生类型 XSTRING） 收到未加引号的值 B，不符合全局范围未加引号字符格式 ^[a-z]+$（且该原生类型不允许加引号）', /^argument 1, key .*; argument 2, code /],
    ['widget list "vs=v1"', undefined, '第 1 个参数 count 可以省略，但这一行写了它后面的 filter；参数按位置读，要先写出 count，或者把后面的也省略', /^argument 1, count, may be left out, .* write count first, or leave out the later ones too$/],
    ['widget raw x', undefined, '命令树中该参数的结构化类型或唯一完整签名尚未声明，涉及路径：/commands/widget/raw', /paths: \/commands\/widget\/raw$/],
  ];
  for (const [line, options, chinese, english] of cases) {
    const state = parseCommandState(tree, line, options);
    assert.equal(state.lexer_refusal ?? state.missing, chinese, line);
    assert.match(state.english ?? '', english, line);
    assert.doesNotMatch(state.english!, /[\u3000-\u9fff\uff00-\uffef]/, line);
  }
  assert.deepEqual(parseCommandState(tree, 'widget nothing'), { status: 'not_command', path: null }, 'a line that matches no command has nothing more to say');
});
