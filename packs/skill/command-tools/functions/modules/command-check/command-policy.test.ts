import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alternativeLines, caseProfile, commandCounts, credentialIn, inverseLine, inverseLines, isGlobalOnlyCommand, isSessionTransitionCommand, readCommandPolicy, signatureAccess, volumeConflicts, volumeOrder, writesConfiguration, type CommandPolicy, type ParsedCommand } from './command-policy.ts';

const base = { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [] };
const declared = {
  ...base,
  persistence_channels: [
    { id: 'disk', commands: [{ prefix: '/commands/demo/store' }], source: 'Demo manual 4.2: a stored file stays on the unit after the runner cleans up' },
    { id: 'peer', commands: [{ prefix: '/commands/demo/mirror/push' }, { prefix: '/commands/demo/link/rank', with_parameter: 3 }], source: 'Demo manual 7.1: a push writes the peer\'s saved configuration' },
  ],
  forbidden_combinations: [
    { id: 'boot_reload', side_a: [{ prefix: '/commands/demo/mirror/boot/on' }], side_b: [{ prefix: '/commands/demo/reload' }, { prefix: '/commands/demo/mirror/push' }], source: 'Demo manual 7.3: switch the boot sync off before a reload or a push' },
  ],
};
const policy = readCommandPolicy(declared) as CommandPolicy;
const command = (path: string, positions: number[] = [], line?: string): ParsedCommand => ({ path, parameters: positions.map((position) => ({ position })), ...(line === undefined ? {} : { line }) });

test('a policy with channels and combinations reads, and a malformed declaration refuses the whole policy', () => {
  assert.ok(policy);
  assert.deepEqual(readCommandPolicy(base), base, 'a policy without the declarations is as before');
  const mutations: Array<[string, (value: any) => void]> = [
    ['an unknown key', (v) => { v.persistence_channel = []; }],
    ['a row with an unknown key', (v) => { v.persistence_channels[0].scope = 'volume'; }],
    ['a duplicate channel id', (v) => { v.persistence_channels[1].id = 'disk'; }],
    ['a duplicate combination id', (v) => { v.forbidden_combinations.push({ ...v.forbidden_combinations[0] }); }],
    ['an id that is not lowercase words', (v) => { v.persistence_channels[0].id = 'Disk'; }],
    ['a prefix outside the command tree', (v) => { v.persistence_channels[0].commands[0].prefix = '/knowledge/demo'; }],
    ['a prefix with an empty segment', (v) => { v.persistence_channels[0].commands[0].prefix = '/commands//store'; }],
    ['a bare string for a command', (v) => { v.persistence_channels[0].commands = ['/commands/demo/store']; }],
    ['no command in a channel', (v) => { v.persistence_channels[0].commands = []; }],
    ['an empty side', (v) => { v.forbidden_combinations[0].side_b = []; }],
    ['a missing side', (v) => { delete v.forbidden_combinations[0].side_a; }],
    ['a parameter position below zero', (v) => { v.persistence_channels[1].commands[1].with_parameter = -1; }],
    ['a parameter position that is not a whole number', (v) => { v.persistence_channels[1].commands[1].with_parameter = 1.5; }],
    ['a parameter position that is text', (v) => { v.persistence_channels[1].commands[1].with_parameter = '3'; }],
    ['no source', (v) => { delete v.persistence_channels[0].source; }],
    ['a source on two lines', (v) => { v.forbidden_combinations[0].source = 'one\ntwo'; }],
    ['a source that is too long', (v) => { v.persistence_channels[0].source = 'x'.repeat(401); }],
    ['more than sixteen channels', (v) => { v.persistence_channels = Array.from({ length: 17 }, (_, k) => ({ ...v.persistence_channels[0], id: `c${k}` })); }],
    ['channels that are not a list', (v) => { v.persistence_channels = {}; }],
  ];
  for (const [name, mutate] of mutations) {
    const value = structuredClone(declared); mutate(value);
    assert.equal(readCommandPolicy(value), null, name);
  }
});

test('a command counts by whole path segments, and by a supplied parameter only when the declaration names one', () => {
  const store = { prefix: '/commands/demo/store' };
  assert.ok(commandCounts(command('/commands/demo/store'), store), 'the prefix itself');
  assert.ok(commandCounts(command('/commands/demo/store/file'), store), 'a command under the prefix');
  assert.ok(!commandCounts(command('/commands/demo/storefront'), store), 'a longer word is not the same segment');
  assert.ok(!commandCounts(command('/commands/demo'), store), 'the parent of the prefix is not under it');
  assert.ok(!commandCounts(command('/commands/other/store'), store));
  const rank = { prefix: '/commands/demo/link/rank', with_parameter: 3 };
  assert.ok(commandCounts(command('/commands/demo/link/rank', [0, 1, 2, 3]), rank), 'written with the fourth parameter');
  assert.ok(!commandCounts(command('/commands/demo/link/rank', [0, 1, 2]), rank), 'the optional parameter was not given');
  assert.ok(!commandCounts(command('/commands/demo/link/rank', [0, 1, 2, 4]), rank), 'another position is another parameter');
});

test('a case belongs to the channels and combination sides its commands name, with the commands that put it there', () => {
  const saver = caseProfile(policy, [command('/commands/demo/store/file', [0], 'demo store file a'), command('/commands/demo/show')]);
  assert.deepEqual(saver.channels, [{ id: 'disk', source: declared.persistence_channels[0].source, commands: ['demo store file a'] }]);
  assert.deepEqual(saver.sides, []);
  const pusher = caseProfile(policy, [command('/commands/demo/mirror/push', [0], 'demo mirror push b'), command('/commands/demo/mirror/push', [0], 'demo mirror push c'), command('/commands/demo/mirror/push', [0], 'demo mirror push b')]);
  assert.deepEqual(pusher.channels.map((row) => [row.id, row.commands]), [['peer', ['demo mirror push b', 'demo mirror push c']]]);
  assert.deepEqual(pusher.sides.map((row) => [row.combination, row.side]), [['boot_reload', 'b']]);
  const many = caseProfile(policy, Array.from({ length: 7 }, (_, k) => command('/commands/demo/store/file', [0], `demo store file f${k}`)));
  assert.deepEqual(many.channels[0].commands, ['f0', 'f1', 'f2', 'f3', 'f4'].map((name) => `demo store file ${name}`), 'only the first few commands are kept to tell people');
  const ranker = (positions: number[]) => caseProfile(policy, [command('/commands/demo/link/rank', positions)]);
  assert.deepEqual(ranker([0, 1, 2, 3]).channels.map((row) => row.id), ['peer']);
  assert.deepEqual(ranker([0, 1, 2]).channels, [], 'a rank that names no peer writes nothing there');
  assert.deepEqual(caseProfile(policy, [command('/commands/demo/mirror/boot/off')]), { channels: [], sides: [] }, 'turning the boot sync off is neither side');
  assert.deepEqual(caseProfile(policy, [command('/commands/demo/mirror/boot/on')]).sides.map((row) => [row.combination, row.side, row.commands]), [['boot_reload', 'a', ['/commands/demo/mirror/boot/on']]], 'without a line the path names the command');
  for (const none of [null, readCommandPolicy(base)]) assert.deepEqual(caseProfile(none, [command('/commands/demo/store')]), { channels: [], sides: [] });
});

test('a volume puts the cases with a channel command last and leaves every other order as it was', () => {
  const cases = ['one', 'two', 'three', 'four', 'five'].map((id) => ({ id, profile: caseProfile(policy, id === 'two' || id === 'four' ? [command('/commands/demo/store')] : [command('/commands/demo/show')]) }));
  const { ordered, moved } = volumeOrder(cases);
  assert.deepEqual(ordered.map((row) => row.id), ['one', 'three', 'five', 'two', 'four']);
  assert.deepEqual(moved.map((row) => row.id), ['two', 'four']);
  assert.deepEqual(volumeOrder(volumeOrder(cases).ordered).ordered.map((row) => row.id), ['one', 'three', 'five', 'two', 'four'], 'ordering an ordered volume changes nothing');
  assert.deepEqual(volumeOrder(cases.filter((row) => row.id !== 'two' && row.id !== 'four')).moved, [], 'a volume without a channel case stays as it is');
  const onlyChannels = cases.filter((row) => row.id === 'two' || row.id === 'four');
  assert.deepEqual(volumeOrder(onlyChannels).ordered.map((row) => row.id), ['two', 'four'], 'a volume of channel cases only keeps its order');
  assert.deepEqual(volumeOrder(onlyChannels).moved, [], 'and nothing in it runs after anything else');
  assert.deepEqual(volumeOrder(onlyChannels.slice(0, 1)).moved, [], 'a volume of one case has nothing before it');
});

test('a volume holds a forbidden combination when both sides are in it, in two cases or in one, and one side alone is none', () => {
  const profile = (...commands: ParsedCommand[]) => caseProfile(policy, commands);
  const boot = command('/commands/demo/mirror/boot/on'), reload = command('/commands/demo/reload'), show = command('/commands/demo/show');
  const split = volumeConflicts([{ id: 'a1', profile: profile(boot) }, { id: 'b1', profile: profile(show) }, { id: 'b2', profile: profile(reload) }]);
  assert.deepEqual(split, [{ combination: 'boot_reload', source: declared.forbidden_combinations[0].source, side_a: ['a1'], side_b: ['b2'] }]);
  const same = volumeConflicts([{ id: 'both', profile: profile(boot, reload) }]);
  assert.deepEqual(same.map((row) => [row.side_a, row.side_b]), [[['both'], ['both']]], 'one case holding both sides is the same violation');
  assert.deepEqual(volumeConflicts([{ id: 'a1', profile: profile(boot) }, { id: 'a2', profile: profile(boot) }]), [], 'side A alone');
  assert.deepEqual(volumeConflicts([{ id: 'b2', profile: profile(reload) }]), [], 'side B alone');
  assert.deepEqual(volumeConflicts([{ id: 'a1', profile: profile(command('/commands/demo/mirror/boot/off')) }, { id: 'b2', profile: profile(reload) }]), [], 'the boot sync switched off is not side A');
  const many = volumeConflicts([{ id: 'a1', profile: profile(boot) }, { id: 'a2', profile: profile(boot) }, { id: 'b1', profile: profile(reload) }, { id: 'b2', profile: profile(command('/commands/demo/mirror/push', [0])) }]);
  assert.deepEqual(many.map((row) => [row.side_a, row.side_b]), [[['a1', 'a2'], ['b1', 'b2']]]);
});

const pairs = readCommandPolicy({
  schema: 'command-policy@1', read_only: ['/commands/show'],
  inverse_rules: [{ source_prefix: '/commands/no', inverse_prefix: '/commands' }, { source_prefix: '/commands', inverse_prefix: '/commands/no' }],
  inverse_alternatives: [['on', 'off'], ['enable', 'disable']],
}) as CommandPolicy;

test('a declared pair of alternative values asks for the partner\'s path, cut after the swapped word', () => {
  assert.deepEqual(alternativeLines(pairs, ['demo switch on']), ['demo switch off']);
  assert.deepEqual(alternativeLines(pairs, ['demo switch off']), ['demo switch on']);
  assert.deepEqual(alternativeLines(pairs, ['demo relay enable 5 "two words"']), ['demo relay disable'], 'what follows the swapped word is not part of the path');
  assert.deepEqual(alternativeLines(pairs, ['demo mode on level']), ['demo mode off'], 'an enum argument is asked for too: the same path, so it adds nothing to a walk');
  assert.deepEqual(alternativeLines(pairs, ['demo switch on 1', 'demo switch on 2', 'demo relay enable']).sort(), ['demo relay disable', 'demo switch off'], 'one line for one path');
  assert.deepEqual(alternativeLines(pairs, ['a on b off']).sort(), ['a off', 'a on b on'], 'each member of a pair in a line is swapped alone');
});

test('a partner the plan already walks to, a quoted word and a line the tokenizer refuses ask for nothing', () => {
  assert.deepEqual(alternativeLines(pairs, ['demo switch on', 'demo switch off']), [], 'the plan sends both');
  assert.deepEqual(alternativeLines(pairs, ['demo switch on', 'demo switch off 5']), [], 'the plan walks to the partner already');
  assert.deepEqual(alternativeLines(pairs, ['demo switch on', 'demo switch "off"']), ['demo switch off'], 'a quoted word ends a walk, so it does not walk to the partner');
  assert.deepEqual(alternativeLines(pairs, ['demo "x" on', 'demo "on"', 'demo \'on\'']), [], 'the walk stops at a quoted word');
  assert.deepEqual(alternativeLines(pairs, ['demo switch "unterminated on']), []);
  assert.deepEqual(alternativeLines(pairs, ['demo switch']), []);
  assert.deepEqual(alternativeLines(null, ['demo switch on']), []);
  const none = readCommandPolicy({ schema: 'command-policy@1', read_only: [], inverse_rules: [] }) as CommandPolicy;
  assert.deepEqual(alternativeLines(none, ['demo switch on']), [], 'a policy without pairs asks for nothing');
  const odd = readCommandPolicy({ schema: 'command-policy@1', read_only: [], inverse_rules: [], inverse_alternatives: [['up', 'down now']] }) as CommandPolicy;
  assert.deepEqual(alternativeLines(odd, ['demo link up']), []);
  assert.deepEqual(alternativeLines(odd, ['demo link down']), []);
  assert.deepEqual(alternativeLines(pairs, Array.from({ length: 129 }, (_, index) => `s${index} on`)), []);
});

test('the lines of declared pairs come first and are never dropped, the lines of the prefix rules are all of them or none', () => {
  assert.deepEqual(inverseLines(pairs, ['demo switch on', 'demo pool add one 10']), ['demo switch off', 'no demo switch on', 'no demo pool add one 10']);
  assert.deepEqual(inverseLines(pairs, ['demo switch on', 'no demo switch on']), ['demo switch off', 'no demo switch off'], 'a rule line the plan sends is not asked twice');
  assert.deepEqual(inverseLines(null, ['demo switch on']), []);
  const plan = Array.from({ length: 62 }, (_, index) => `demo pool add n${index} ${index}`);
  const fits = inverseLines(pairs, [...plan, 'demo switch on']);
  assert.equal(fits.length, 1 + 63);
  assert.equal(fits[0], 'demo switch off', 'the pair line comes first');
  const over = inverseLines(pairs, [...plan, 'demo pool add last 1', 'demo switch on']);
  assert.deepEqual(over, ['demo switch off']);
  const switches = Array.from({ length: 128 }, (_, index) => `s${index} on`);
  assert.deepEqual(inverseLines(pairs, switches), switches.map((line) => line.replace(' on', ' off')));
  assert.deepEqual(inverseLines(pairs, [...switches, 's128 on']), []);
});

test('configuration_access names the levels whose commands owe an inverse; another declared level owes none, an unstated level does', () => {
  const levelled = readCommandPolicy({ ...base, configuration_access: ['DEMO_LEVEL_CONFIG'] }) as CommandPolicy;
  assert.ok(levelled);
  for (const bad of [[], ['DEMO_LEVEL_CONFIG', 'DEMO_LEVEL_CONFIG'], [''], ['two words'], 'DEMO_LEVEL_CONFIG', [7]]) assert.equal(readCommandPolicy({ ...base, configuration_access: bad }), null, JSON.stringify(bad));
  assert.equal(writesConfiguration(levelled, '/commands/demo/ping', 'DEMO_LEVEL_ENABLE'), false);
  assert.equal(writesConfiguration(levelled, '/commands/demo/pool/add', 'DEMO_LEVEL_CONFIG'), true);
  assert.equal(writesConfiguration(levelled, '/commands/demo/ping', null), true, 'a level the catalog does not state counts as writing');
  assert.equal(writesConfiguration(levelled, '/commands/show/pool', 'DEMO_LEVEL_CONFIG'), false, 'read_only decides first');
  assert.equal(writesConfiguration(readCommandPolicy(base) as CommandPolicy, '/commands/demo/ping', 'DEMO_LEVEL_ENABLE'), true, 'without the declaration every command outside read_only writes');
});

test('signatureAccess reads one level across the signatures published under one reference', () => {
  const sig = (reference: string, name?: string) => ({ id: '1', params: [], reference, ...(name ? { access: { name, declaration: 'src:' + 'a'.repeat(64) + '/xml@1/x/item', grammar: 'famx-command-tree@2' } } : {}) });
  assert.equal(signatureAccess([sig('r1', 'DEMO_LEVEL_ENABLE'), sig('r1', 'DEMO_LEVEL_ENABLE'), sig('r2', 'DEMO_LEVEL_CONFIG')], 'r1'), 'DEMO_LEVEL_ENABLE');
  assert.equal(signatureAccess([sig('r1', 'DEMO_LEVEL_ENABLE'), sig('r1', 'DEMO_LEVEL_CONFIG')], 'r1'), null, 'signatures that disagree');
  assert.equal(signatureAccess([sig('r1')], 'r1'), null, 'no declared level');
  assert.equal(signatureAccess([sig('r2', 'DEMO_LEVEL_ENABLE')], 'r1'), null, 'another reference');
});

test('credentials names the parameters that hold a secret: a command written with one carries it, the same command without it does not', () => {
  const declared = { command_prefix: '/commands/demo/login', parameter: 1, source: 'the manual row of demo login: secret is the password of the account' };
  const policy = readCommandPolicy({ ...base, credentials: [declared] }) as CommandPolicy;
  assert.ok(policy);
  const command = (path: string, positions: number[]): ParsedCommand => ({ path, parameters: positions.map((position) => ({ position })) });
  assert.deepEqual(credentialIn(policy, command('/commands/demo/login', [0, 1])), declared);
  assert.equal(credentialIn(policy, command('/commands/demo/login', [0])), null, 'the command written without the parameter');
  assert.equal(credentialIn(policy, command('/commands/demo/loginx', [0, 1])), null, 'a path is compared by whole segments');
  assert.equal(credentialIn(policy, command('/commands/demo/pool/add', [0, 1])), null, 'another command');
  assert.equal(credentialIn(readCommandPolicy(base) as CommandPolicy, command('/commands/demo/login', [0, 1])), null, 'no declaration');
  assert.equal(credentialIn(null, command('/commands/demo/login', [0, 1])), null, 'no policy');
  for (const bad of ['x', [{ ...declared, command_prefix: 'demo login' }], [{ ...declared, parameter: -1 }], [{ ...declared, parameter: 1.5 }], [{ ...declared, parameter: 256 }], [{ command_prefix: declared.command_prefix, parameter: 1 }], [{ ...declared, source: 'two\nlines' }], [{ ...declared, source: '' }], [{ ...declared, extra: true }], [declared, { ...declared, source: 'the same parameter again' }]])
    assert.equal(readCommandPolicy({ ...base, credentials: bad }), null, JSON.stringify(bad));
  assert.ok(readCommandPolicy({ ...base, credentials: [declared, { ...declared, parameter: 2 }] }), 'two parameters of one command');
});

test('global_only_prefixes and global_only_sections validate bounds and match commands by whole path segments or section prefixes', () => {
  const scoped = readCommandPolicy({
    ...base,
    global_only_prefixes: ['/commands/widget', '/commands/no/widget', '/commands/show/widget'],
    global_only_sections: [['租户管理', '运行模式']],
  }) as CommandPolicy;
  assert.ok(scoped);
  assert.deepEqual(isGlobalOnlyCommand(scoped, '/commands/widget/enable'), { kind: 'prefix', prefix: '/commands/widget' });
  assert.deepEqual(isGlobalOnlyCommand(scoped, '/commands/no/widget/mode'), { kind: 'prefix', prefix: '/commands/no/widget' });
  assert.deepEqual(isGlobalOnlyCommand(scoped, '/commands/show/widget'), { kind: 'prefix', prefix: '/commands/show/widget' });
  assert.equal(isGlobalOnlyCommand(scoped, '/commands/show/current/widget'), null, 'must match from prefix start, not substring');
  assert.equal(isGlobalOnlyCommand(scoped, '/commands/widgetx/enable'), null, 'must match whole segments');
  assert.deepEqual(
    isGlobalOnlyCommand(scoped, '/commands/demo/mode', [['租户管理', '运行模式']]),
    { kind: 'section', section_path: ['租户管理', '运行模式'] },
  );
  assert.deepEqual(
    isGlobalOnlyCommand(scoped, '/commands/demo/mode', [['其他章节'], ['租户管理', '运行模式', '全局开关']]),
    { kind: 'section', section_path: ['租户管理', '运行模式'] },
  );
  assert.equal(isGlobalOnlyCommand(scoped, '/commands/demo/mode', [['租户管理']]), null, 'shorter section path does not match deeper rule');
  assert.equal(isGlobalOnlyCommand(scoped, '/commands/demo/mode', [['租户管理', '其他模式']]), null);
  assert.equal(isGlobalOnlyCommand(null, '/commands/widget', [['租户管理', '运行模式']]), null);
  assert.equal(isGlobalOnlyCommand(undefined, '/commands/widget', [['租户管理', '运行模式']]), null);

  // NFC normalization on section matching.
  const nfcPolicy = readCommandPolicy({ ...base, global_only_sections: [['café']] }) as CommandPolicy;
  assert.deepEqual(isGlobalOnlyCommand(nfcPolicy, '/commands/demo/a', [['cafe\u0301', 'sub']]), { kind: 'section', section_path: ['café'] });

  // Validation failures.
  for (const badPrefixes of [
    'not-array',
    ['/manual/widget'],
    ['/commands//widget'],
    ['/commands/widget', '/commands/widget'],
    Array.from({ length: 65 }, (_, i) => `/commands/w${i}`),
  ]) {
    assert.equal(readCommandPolicy({ ...base, global_only_prefixes: badPrefixes }), null, JSON.stringify(badPrefixes));
  }
  for (const badSections of [
    'not-array',
    [[]],
    [['']],
    [['a'.repeat(65)]],
    [[123]],
    [Array.from({ length: 17 }, (_, i) => `s${i}`)],
    [['租户管理', '运行模式'], ['租户管理', '运行模式']],
    [['café'], ['cafe\u0301']],
    Array.from({ length: 33 }, (_, i) => [`sec${i}`]),
  ]) {
    assert.equal(readCommandPolicy({ ...base, global_only_sections: badSections }), null, JSON.stringify(badSections));
  }
});

test('command-policy lexer validates shapes and regexes and governs inverseLine tokenization', () => {
  const lexer = {
    quote_chars: ['"'] as Array<'"' | "'">,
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
  const parsed = readCommandPolicy({
    ...base,
    inverse_rules: [{ source_prefix: '/commands', inverse_prefix: '/commands/no' }],
    lexer,
  });
  assert.ok(parsed);
  assert.deepEqual(parsed.lexer, lexer);
  assert.equal(inverseLine(parsed, 'demo regex "p1" "\\.jpg$"'), 'no demo regex "p1" "\\.jpg$"');
  assert.equal(inverseLine(parsed, "demo regex 'p1'"), null);
  for (const bad of [
    'bad',
    { quote_chars: [], backslash_escape: false },
    { quote_chars: ['"', '"'], backslash_escape: false },
    { quote_chars: ['`'], backslash_escape: false },
    { quote_chars: ['"'] },
    { quote_chars: ['"'], backslash_escape: false, unknown: 1 },
    { quote_chars: ['"'], backslash_escape: false, quoted_native_types: ['STRING', 'STRING'] },
    { quote_chars: ['"'], backslash_escape: false, unquoted_native_patterns: { STRING: { global: '[invalid' } } },
    { quote_chars: ['"'], backslash_escape: false, unquoted_native_patterns: { STRING: { global: '^a$', extra: 'x' } } },
    { quote_chars: ['"'], backslash_escape: false, untracked_unquoted_forbid_patterns: { STRING: ['[invalid'] } },
  ]) {
    assert.equal(readCommandPolicy({ ...base, lexer: bad }), null, JSON.stringify(bad));
  }
});

test('session_transition_prefixes validates bounds and matches commands by whole path segments', () => {
  const policy = readCommandPolicy({
    ...base,
    session_transition_prefixes: ['/commands/enable', '/commands/config/terminal', '/commands/exit', '/commands/quit', '/commands/switch/user'],
  }) as CommandPolicy;
  assert.ok(policy);
  assert.equal(isSessionTransitionCommand(policy, '/commands/enable'), '/commands/enable');
  assert.equal(isSessionTransitionCommand(policy, '/commands/config/terminal'), '/commands/config/terminal');
  assert.equal(isSessionTransitionCommand(policy, '/commands/exit'), '/commands/exit');
  assert.equal(isSessionTransitionCommand(policy, '/commands/quit'), '/commands/quit');
  assert.equal(isSessionTransitionCommand(policy, '/commands/switch/user'), '/commands/switch/user');
  assert.equal(isSessionTransitionCommand(policy, '/commands/config/timeout'), null);
  assert.equal(isSessionTransitionCommand(policy, '/commands/switch/weblink'), null);
  assert.equal(isSessionTransitionCommand(policy, '/commands/enablex'), null);
  assert.equal(isSessionTransitionCommand(readCommandPolicy(base), '/commands/enable'), null);
  assert.equal(isSessionTransitionCommand(null, '/commands/enable'), null);
  for (const bad of [
    'not-array',
    ['/manual/enable'],
    ['/commands//enable'],
    ['/commands/enable', '/commands/enable'],
    Array.from({ length: 65 }, (_, i) => `/commands/t${i}`),
  ]) {
    assert.equal(readCommandPolicy({ ...base, session_transition_prefixes: bad }), null, JSON.stringify(bad));
  }
});
