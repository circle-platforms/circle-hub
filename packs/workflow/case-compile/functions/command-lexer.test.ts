import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileGrammar, commandIdentity, commandTokens, parseCommandState, type CommandLexer } from './generated/skills/command-tools/command-check/grammar.ts';
import { commandTemplate, templateLexerRefusal } from './cell-commands.ts';
import { planCommands } from './plan-commands.ts';
import { checkCommandsKnown, checkContractShape } from './checks.ts';
import { bedsOf, contractOf, goodData, subjectOf } from './test-support.ts';
import { parseProfile } from './profile.ts';
import { documents as managedDocuments, required as managedRequired, session as managedSessionDef } from '../testing/managed.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { BLOCK_ROOT } from '../testing/blocks.ts';

const APV_LIKE_LEXER: CommandLexer = {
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

const nt = (name: string, id: string) => ({
  name,
  declaration: `src:${BLOCK_ROOT}/xml@1/x/${id}`,
  grammar: 'synthetic-tree@1',
});

function lexerCatalog(root = BLOCK_ROOT) {
  const mk = (words: string[], params: unknown[], refSuffix: string) => ({
    words,
    reference: `tree:${root}/commands/${words.map(encodeURIComponent).join('/')}`,
    signatures: [{ id: refSuffix, reference: `src:${root}/xml@1/x/${refSuffix}/arguments`, params }],
  });
  return {
    root,
    complete: true,
    policy: {
      schema: 'command-policy@1',
      read_only: ['/commands/widget/show'],
      inverse_rules: [
        { source_prefix: '/commands/widget', inverse_prefix: '/commands/no/widget', leading_parameters: 1 },
        { source_prefix: '/commands/no/widget', inverse_prefix: '/commands/widget', leading_parameters: 1 },
      ],
      lexer: APV_LIKE_LEXER,
    },
    entries: [
      mk(['widget', 'real'], [
        { name: 'name', type: 'string', native_type: nt('STRING', 'n') },
        { name: 'ip', type: 'ipv4', native_type: nt('IPADDR', 'i') },
        { name: 'port', type: 'port', native_type: nt('U16', 'p') },
      ], 'real'),
      mk(['no', 'widget', 'real'], [
        { name: 'name', type: 'string', native_type: nt('STRING', 'n') },
      ], 'no_real'),
      mk(['widget', 'regex'], [
        { name: 'name', type: 'string', native_type: nt('STRING', 'rn') },
        { name: 'pattern', type: 'string', native_type: nt('STRING', 'rp') },
      ], 'regex'),
      mk(['no', 'widget', 'regex'], [
        { name: 'name', type: 'string', native_type: nt('STRING', 'rn') },
      ], 'no_regex'),
      mk(['widget', 'tag'], [
        { name: 'key', type: 'string', native_type: nt('STRING', 'tk') },
        { name: 'value', type: 'string', native_type: nt('STRING', 'tv') },
      ], 'tag'),
      mk(['no', 'widget', 'tag'], [
        { name: 'key', type: 'string', native_type: nt('STRING', 'tk') },
      ], 'no_tag'),
      mk(['widget', 'xitem'], [
        { name: 'token', type: 'string', native_type: nt('XSTRING', 'xt') },
      ], 'xitem'),
      mk(['no', 'widget', 'xitem'], [
        { name: 'token', type: 'string', native_type: nt('XSTRING', 'xt') },
      ], 'no_xitem'),
      mk(['widget', 'show'], [], 'show'),
    ],
  };
}

test('commandTokens preserves exact legacy behavior without lexer and enforces quote_chars / backslash_escape with lexer', () => {
  // Without lexer: single quotes and backslash escapes behave identically to existing POSIX subset.
  assert.deepEqual(commandTokens("widget tag 'a b' \"x\\\"y\""), [
    { value: 'widget', quoted: false, raw: 'widget' },
    { value: 'tag', quoted: false, raw: 'tag' },
    { value: 'a b', quoted: true, raw: "'a b'" },
    { value: 'x"y', quoted: true, raw: '"x\\"y"' },
  ]);

  // With lexer (quote_chars: ['"'], backslash_escape: false):
  // Backslash inside double quotes stays literal; trailing backslash inside quotes stays literal.
  assert.deepEqual(commandTokens('widget regex "p1" "\\.jpg$"', APV_LIKE_LEXER), [
    { value: 'widget', quoted: false, raw: 'widget' },
    { value: 'regex', quoted: false, raw: 'regex' },
    { value: 'p1', quoted: true, raw: '"p1"' },
    { value: '\\.jpg$', quoted: true, raw: '"\\.jpg$"' },
  ]);
  assert.deepEqual(commandTokens('widget regex "p1" "dir\\"', APV_LIKE_LEXER), [
    { value: 'widget', quoted: false, raw: 'widget' },
    { value: 'regex', quoted: false, raw: 'regex' },
    { value: 'p1', quoted: true, raw: '"p1"' },
    { value: 'dir\\', quoted: true, raw: '"dir\\"' },
  ]);
  // Escaped quote inside double quotes splits early and fails cleanly.
  assert.equal(commandTokens('widget regex "p1" "a\\"b"', APV_LIKE_LEXER), null);
  // Disallowed single quote outside double quotes fails cleanly.
  assert.equal(commandTokens("widget regex 'p1' \"\\.jpg$\"", APV_LIKE_LEXER), null);
  // Single quote INSIDE double quotes is literal content and allowed.
  assert.deepEqual(commandTokens('widget regex "p1" "it\'s"', APV_LIKE_LEXER), [
    { value: 'widget', quoted: false, raw: 'widget' },
    { value: 'regex', quoted: false, raw: 'regex' },
    { value: 'p1', quoted: true, raw: '"p1"' },
    { value: "it's", quoted: true, raw: '"it\'s"' },
  ]);
  // Unclosed quote fails cleanly.
  assert.equal(commandTokens('widget regex "p1" "\\.jpg$', APV_LIKE_LEXER), null);
});

test('planCommands and checkContractShape enforce product lexer rules consistently across global and segment sessions', () => {
  const { contractDoc, profileDoc } = managedDocuments();
  const extended = structuredClone(contractDoc) as Record<string, any>;
  extended.types.context.values.push('seat-global');
  delete extended.effects.effect_0.commands;
  extended.effects.effect_0.command_scope = ['/commands/widget', '/commands/no/widget'];
  const signed = signTypedRuntime(extended);
  const globalSess = { id: 'seat-global', object: managedSessionDef.object, method: managedSessionDef.method, segment: null, identity: 'admin' };
  const profDoc = { ...structuredClone(profileDoc), execution_contexts: [...profileDoc.execution_contexts, globalSess] };
  const contract = contractOf(signed);
  const parsedProfile = parseProfile(profDoc, contract, bedsOf());
  assert.ok(parsedProfile.ok, JSON.stringify(parsedProfile));
  const catalog = lexerCatalog();

  const runLines = (
    lines: string[],
    sessionDef: { id: string; segment: string | null; identity: string },
    extraSteps: Array<typeof goodData extends () => { steps: Array<infer S> } ? S : never> = [],
  ) => {
    const slots = goodData();
    slots.steps = [
      ...lines.map(line => ({ object: managedSessionDef.object, method: managedSessionDef.method, args: [line], keywords: { context: sessionDef.id } })),
      ...extraSteps,
    ];
    slots.expects[0].after = 1;
    const input = subjectOf(slots, { contractDoc: signed, profileDoc: profDoc });
    input.subject.command_catalog = catalog;
    input.subject.command_identities = undefined;
    input.subject.execution_context = { segment: sessionDef.segment, identity: sessionDef.identity };
    return {
      resolved: planCommands(contract, parsedProfile.profile, slots, catalog, { segment: sessionDef.segment, identity: sessionDef.identity }),
      known: checkCommandsKnown(input),
      shape: checkContractShape(input),
    };
  };

  // 1. Quoted IPADDR (forbidden native type for quotes) -> fail with parameter position, received value, native_type.name.
  const quotedIp = runLines(['widget real "r1" "192.0.2.10" 8080', 'no widget real "r1"'], globalSess);
  assert.ok(quotedIp.resolved.problems.some(p => p.verdict === 'fail' && /第 2 个参数 ip.*IPADDR.*不允许加引号/.test(p.message)), JSON.stringify(quotedIp.resolved.problems));
  assert.ok(quotedIp.known.some(o => o.verdict === 'fail' && /IPADDR/.test(o.statement)), JSON.stringify(quotedIp.known));

  // 2. Quoted XSTRING -> fail naming XSTRING.
  const quotedX = runLines(['widget xitem "abc"', 'no widget xitem abc'], globalSess);
  assert.ok(quotedX.resolved.problems.some(p => p.verdict === 'fail' && /第 1 个参数 token.*XSTRING.*不允许加引号/.test(p.message)), JSON.stringify(quotedX.resolved.problems));

  // 3. Valid unquoted IPADDR + U16 + quoted STRING, AND literal backslash regex (including trailing \) pass checkContractShape & checkCommandsKnown!
  const validRegex = runLines([
    'widget real "r1" 192.0.2.10 8080',
    'widget regex "p1" "\\.jpg$"',
    'widget regex "p2" "dir\\"',
    'widget show',
  ], globalSess, [
    { object: managedSessionDef.object, method: managedSessionDef.method, args: ['no widget regex "p2"'], keywords: { context: globalSess.id }, cleanup: true },
    { object: managedSessionDef.object, method: managedSessionDef.method, args: ['no widget regex "p1"'], keywords: { context: globalSess.id }, cleanup: true },
    { object: managedSessionDef.object, method: managedSessionDef.method, args: ['no widget real "r1"'], keywords: { context: globalSess.id }, cleanup: true },
  ]);
  assert.deepEqual(validRegex.resolved.problems, [], JSON.stringify(validRegex.resolved.problems));
  assert.deepEqual(validRegex.shape.map(o => o.verdict), ['pass'], JSON.stringify(validRegex.shape));
  assert.deepEqual(validRegex.known.map(o => o.verdict), ['pass'], JSON.stringify(validRegex.known));
  const regexParam = validRegex.resolved.byLine.get('widget regex "p1" "\\.jpg$"')?.parameters[1]?.parsed;
  assert.deepEqual(regexParam, { kind: 'text', value: '\\.jpg$' });

  // 4. Escaped quote `"a\"b"` and single quote `'p1'` fail cleanly under backslash_escape: false / quote_chars: ['"'].
  const badEsc = runLines(['widget regex "p1" "a\\"b"'], globalSess);
  assert.ok(badEsc.resolved.problems.some(p => p.verdict === 'fail' && /词法|引号/.test(p.message)), JSON.stringify(badEsc.resolved.problems));
  const badSingle = runLines(["widget regex 'p1' \"\\.jpg$\""], globalSess);
  assert.ok(badSingle.resolved.problems.some(p => p.verdict === 'fail' && /引号/.test(p.message)), JSON.stringify(badSingle.resolved.problems));

  // 5. Untracked unquoted numeric/IP string vs argtracking command:
  const untrackedNum = runLines(['widget tag key1 12345'], globalSess);
  assert.ok(untrackedNum.resolved.problems.some(p => p.verdict === 'fail' && /第 2 个参数 value.*"12345"/.test(p.message)), JSON.stringify(untrackedNum.resolved.problems));
  const untrackedIp = runLines(['widget tag key1 192.0.2.10'], globalSess);
  assert.ok(untrackedIp.resolved.problems.some(p => p.verdict === 'fail' && /第 2 个参数 value.*"192\.0\.2\.10"/.test(p.message)), JSON.stringify(untrackedIp.resolved.problems));
  const quotedNum = runLines(['widget tag key1 "12345"', 'widget show'], globalSess, [
    { object: managedSessionDef.object, method: managedSessionDef.method, args: ['no widget tag key1'], keywords: { context: globalSess.id }, cleanup: true },
  ]);
  assert.deepEqual(quotedNum.resolved.problems, [], JSON.stringify(quotedNum.resolved.problems));
  // Same unquoted numeric STRING is allowed when signature carries an argtracking native type (IPADDR);
  // its inverse `no widget real` has only STRING (no argtracking), so the inverse requires `"12345"`.
  const trackedNum = runLines(['widget real 12345 192.0.2.10 8080', 'widget show'], globalSess, [
    { object: managedSessionDef.object, method: managedSessionDef.method, args: ['no widget real "12345"'], keywords: { context: globalSess.id }, cleanup: true },
  ]);
  assert.deepEqual(trackedNum.resolved.problems, [], JSON.stringify(trackedNum.resolved.problems));

  // 6. Segment-scope unquoted pattern: '@' allowed in global, forbidden unquoted in segment, allowed quoted in segment.
  const atInGlobal = runLines(['widget tag user@dom ok', 'widget show'], globalSess, [
    { object: managedSessionDef.object, method: managedSessionDef.method, args: ['no widget tag user@dom'], keywords: { context: globalSess.id }, cleanup: true },
  ]);
  assert.deepEqual(atInGlobal.resolved.problems, [], JSON.stringify(atInGlobal.resolved.problems));
  const atInSegment = runLines(['widget tag user@dom ok'], managedSessionDef);
  assert.ok(atInSegment.resolved.problems.some(p => p.verdict === 'fail' && /分区范围/.test(p.message)), JSON.stringify(atInSegment.resolved.problems));
  const quotedAtInSegment = runLines(['widget tag "user@dom" ok', 'widget show'], managedSessionDef, [
    { object: managedSessionDef.object, method: managedSessionDef.method, args: ['no widget tag "user@dom"'], keywords: { context: managedSessionDef.id }, cleanup: true },
  ]);
  assert.deepEqual(quotedAtInSegment.resolved.problems, [], JSON.stringify(quotedAtInSegment.resolved.problems));
  assert.deepEqual(quotedAtInSegment.known.map(o => o.verdict), ['pass'], JSON.stringify(quotedAtInSegment.known));
});

test('commandTemplate skips dynamic cell placeholders while enforcing static-argument lexer and full-signature argtracking', () => {
  const catalog = lexerCatalog();
  const defs = catalog.entries.map(e => ({
    path: '/commands/' + e.words.map(encodeURIComponent).join('/'),
    words: e.words,
    signatures: e.signatures as any,
  }));
  const opts = { lexer: APV_LIKE_LEXER, segmentScope: false };

  // Dynamic placeholder {} in IPADDR slot is skipped; numeric STRING in sibling slot still benefits from full-signature argtracking (IPADDR).
  const okTracked = commandTemplate(defs, 'widget real 12345 {} 8080', 'ip_cell', 'ipv4', opts);
  assert.ok(okTracked, 'placeholder in IPADDR slot should pass and preserve signature argtracking');
  assert.equal(okTracked.parameters[1]?.parsed.kind, 'runtime_cell');

  // Static quoted port in same template is still caught by lexer!
  const badQuotedPort = commandTemplate(defs, 'widget real r1 {} "8080"', 'ip_cell', 'ipv4', opts);
  assert.equal(badQuotedPort, null);
  const refusal = templateLexerRefusal(defs, 'widget real r1 {} "8080"', 'ip_cell', 'ipv4', opts);
  assert.match(refusal?.message ?? '', /第 3 个参数 port.*U16.*不允许加引号/);
  assert.equal(refusal?.english, 'argument 3, port (native type U16), is given with quotes: "8080". This native type takes no quotes (types that do: STRING); write 8080 without them');

  // Command without argtracking still rejects unquoted numeric STRING even when another slot holds {}.
  const badUntracked = commandTemplate(defs, 'widget tag {} 12345', 'key_cell', undefined, opts);
  assert.equal(badUntracked, null);
  assert.match(templateLexerRefusal(defs, 'widget tag {} 12345', 'key_cell', undefined, opts)?.message ?? '', /第 2 个参数 value.*"12345"/);

  // Segment-scoped template enforces segment pattern on static args while skipping {}.
  assert.equal(commandTemplate(defs, 'widget tag user@dom {}', 'val_cell', undefined, { lexer: APV_LIKE_LEXER, segmentScope: true }), null);
  assert.ok(commandTemplate(defs, 'widget tag "user@dom" {}', 'val_cell', undefined, { lexer: APV_LIKE_LEXER, segmentScope: true }));

  // Head word quoted is always rejected even with lexer active.
  const grammar = compileGrammar(defs);
  assert.equal(parseCommandState(grammar, '"widget" show', opts).status, 'not_command');
  assert.equal(commandIdentity(grammar, '"widget" show', opts), null);
});
