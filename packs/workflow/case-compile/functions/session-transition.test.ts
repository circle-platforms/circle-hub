import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkCommandsKnown, checkContractShape } from './checks.ts';
import { generateWorkbook } from './generate.ts';
import { planCommands } from './plan-commands.ts';
import { readWorkbook } from './workbook.ts';
import { parseProfile } from './profile.ts';
import { bedsOf, contractOf, goodData, MANIFEST_DOC, subjectOf } from './test-support.ts';
import { documents as managedDocuments, session as managedSessionDef } from '../testing/managed.ts';
import { coreModel } from '../testing/workbook-model.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { BLOCK_ROOT } from '../testing/blocks.ts';

const TRANSITION_PREFIXES = [
  '/commands/enable',
  '/commands/config/terminal',
  '/commands/exit',
  '/commands/quit',
  '/commands/switch/user',
];

const nt = (name: string, id: string) => ({
  name,
  declaration: `src:${BLOCK_ROOT}/xml@1/x/${id}`,
  grammar: 'synthetic-tree@1',
});

function transitionCatalog(withTransitions: boolean) {
  const mk = (words: string[], params: unknown[] = [], id = words.join('_')) => ({
    words,
    reference: `tree:${BLOCK_ROOT}/commands/${words.map(encodeURIComponent).join('/')}`,
    signatures: [{ id, reference: `src:${BLOCK_ROOT}/xml@1/x/${id}/arguments`, params }],
  });
  return {
    root: BLOCK_ROOT,
    complete: true,
    policy: {
      schema: 'command-policy@1',
      read_only: ['/commands/enable', '/commands/config', '/commands/exit', '/commands/quit', '/commands/switch', '/commands/widget'],
      inverse_rules: [],
      ...(withTransitions ? { session_transition_prefixes: TRANSITION_PREFIXES } : {}),
    },
    entries: [
      mk(['enable']),
      mk(['config', 'terminal']),
      mk(['config', 'timeout'], [{ name: 'seconds', type: 'int', minimum: 30, maximum: 36000, native_type: nt('U32', 't') }]),
      mk(['exit']),
      mk(['quit']),
      mk(['switch', 'user'], [
        { name: 'user', type: 'string', native_type: nt('STRING', 'u') },
        { name: 'role', type: 'string', native_type: nt('STRING', 'r') },
      ]),
      mk(['switch', 'weblink'], [{ name: 'url', type: 'string', native_type: nt('STRING', 'w') }]),
      mk(['widget', 'health', 'interval'], [{ name: 'seconds', type: 'int', minimum: 1, maximum: 3600, native_type: nt('U32', 's') }]),
    ],
  };
}

function transitionFixture() {
  const { contractDoc, profileDoc } = managedDocuments();
  const extended = structuredClone(contractDoc) as Record<string, any>;
  extended.types.context.values.push('global.config');
  delete extended.effects.effect_0.commands;
  extended.effects.effect_0.command_scope = ['/commands'];
  const signed = signTypedRuntime(extended);
  const globalSess = { id: 'global.config', object: managedSessionDef.object, method: managedSessionDef.method, segment: null, identity: 'config' };
  const profDoc = { ...structuredClone(profileDoc), execution_contexts: [...profileDoc.execution_contexts, globalSess] };
  const contract = contractOf(signed);
  const parsed = parseProfile(profDoc, contract, bedsOf());
  assert.ok(parsed.ok, JSON.stringify(parsed));
  return { contractDoc: signed, profileDoc: profDoc, contract, profile: parsed.profile, globalSess };
}

test('session_transition_prefixes refuses mode/identity transition commands on managed execution_context steps and leaves non-transitions and unmanaged calls intact', () => {
  const f = transitionFixture();
  const catalog = transitionCatalog(true);
  const required = { segment: null, identity: 'config' };

  const mkInput = (lines: string[], managed = true, policyEnabled = true) => {
    const slots = goodData();
    slots.steps = lines.map(line => managed
      ? { object: managedSessionDef.object, method: managedSessionDef.method, args: [line], keywords: { context: f.globalSess.id } as Record<string, string | number> }
      : { object: managedSessionDef.object, method: 'configure', args: [line], keywords: {} as Record<string, string | number> });
    slots.expects[0].after = lines.length;
    const cat = policyEnabled ? catalog : transitionCatalog(false);
    const input = subjectOf(slots, { contractDoc: f.contractDoc, profileDoc: f.profileDoc });
    input.subject.command_catalog = cat;
    input.subject.command_identities = undefined;
    input.subject.execution_context = managed ? required : undefined;
    return { slots, cat, input };
  };

  // Every declared session transition prefix is refused on managed execution_context calls.
  for (const [line, expectedPrefix] of [
    ['enable', '/commands/enable'],
    ['config terminal', '/commands/config/terminal'],
    ['exit', '/commands/exit'],
    ['quit', '/commands/quit'],
    ['switch user alice admin', '/commands/switch/user'],
  ] as const) {
    const { slots, cat, input } = mkInput([line, 'widget health interval 60']);
    const resolved = planCommands(f.contract, f.profile, slots, cat, required);
    assert.equal(resolved.sessionTransitionProblems.length, 1, line);
    const prob = resolved.sessionTransitionProblems[0]!;
    assert.equal(prob.verdict, 'fail');
    assert.equal(prob.pointer, '/steps/0/args/0');
    assert.ok(prob.message.includes('/steps/0/args/0'), prob.message);
    assert.ok(prob.message.includes(line), prob.message);
    assert.ok(prob.message.includes(expectedPrefix), prob.message);
    assert.ok(prob.message.includes('session_transition_prefixes'), prob.message);

    assert.ok(checkContractShape(input).some(o => o.verdict === 'fail' && o.statement.includes(expectedPrefix)), line);
    assert.ok(checkCommandsKnown(input).some(o => o.verdict === 'fail' && o.statement.includes(expectedPrefix)), line);
    assert.throws(() => generateWorkbook({
      slots,
      fields: { autoid: '990000000000000031', title: 't', path: ['d', 't'], priority: '2', steps: [{ text: 's' }], command_catalog: cat, execution_context: required },
      contract: f.contract,
      profile: f.profile,
      plan_run: 'run_00000000000000000000000000',
      build: 'B1',
    }));
  }

  // Standalone readWorkbook also catches a workbook whose plan carries a session_transition_prefixes command.
  {
    const clean = mkInput(['enable', 'widget health interval 60'], true, false);
    const baseRecipe = {
      slots: clean.slots,
      fields: { autoid: '990000000000000031', title: 't', path: ['d', 't'], priority: '2', steps: [{ text: 's' }], command_catalog: clean.cat, execution_context: required },
      contract: f.contract,
      profile: f.profile,
      plan_run: 'run_00000000000000000000000000',
      build: 'B1',
    };
    const model = coreModel(generateWorkbook(baseRecipe));
    const okRead = readWorkbook(model, baseRecipe);
    assert.ok(okRead.ok, JSON.stringify(okRead));
    // Now verify with policy declaring session_transition_prefixes: readWorkbook refuses it cleanly.
    const strictRecipe = { ...baseRecipe, fields: { ...baseRecipe.fields, command_catalog: catalog } };
    const refusedRead = readWorkbook(model, strictRecipe);
    assert.equal(refusedRead.ok, false);
    if (!refusedRead.ok) {
      assert.ok(refusedRead.problems.some(p => p.rule === 'execution' && p.pointer === '/steps/0/args/0' && p.message.includes('/commands/enable')), JSON.stringify(refusedRead.problems));
    }
  }

  // Non-transition sibling commands under /commands/config/* and /commands/switch/* pass cleanly.
  {
    const { input } = mkInput(['config timeout 180', 'switch weblink http://192.0.2.10', 'widget health interval 60']);
    assert.deepEqual(checkContractShape(input).map(o => o.verdict), ['pass'], JSON.stringify(checkContractShape(input)));
    assert.deepEqual(checkCommandsKnown(input).map(o => o.verdict), ['pass'], JSON.stringify(checkCommandsKnown(input)));
  }

  // Policies without session_transition_prefixes remain completely unaffected.
  {
    const { input } = mkInput(['enable', 'config terminal', 'widget health interval 60'], true, false);
    assert.deepEqual(checkContractShape(input).map(o => o.verdict), ['pass'], JSON.stringify(checkContractShape(input)));
    assert.deepEqual(checkCommandsKnown(input).map(o => o.verdict), ['pass'], JSON.stringify(checkCommandsKnown(input)));
  }

  // Unmanaged device calls (no execution_context parameter) are not refused by session_transition_prefixes.
  {
    const unmanagedProfileDoc = { ...structuredClone(f.profileDoc), execution_contexts: undefined };
    const unmanagedParsed = parseProfile(unmanagedProfileDoc, f.contract, bedsOf());
    assert.ok(unmanagedParsed.ok, JSON.stringify(unmanagedParsed));
    const slots = goodData();
    slots.steps = [
      { object: managedSessionDef.object, method: 'configure', args: ['enable'], keywords: {} },
      { object: managedSessionDef.object, method: 'configure', args: ['widget health interval 60'], keywords: {} },
    ];
    slots.expects[0].after = 2;
    const resolved = planCommands(f.contract, unmanagedParsed.profile, slots, catalog);
    assert.deepEqual(resolved.sessionTransitionProblems, []);
    assert.deepEqual(resolved.problems, []);
  }
});
