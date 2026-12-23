import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authoringBrief, buildCompileBrief, PREREQ_PARTIAL_RECOMPOSE_REASON, policyOf, renderBedFactsLines, renderCompileBriefMd, type BriefKnowledge } from './authoring-brief.ts';
import { bedFacts } from './bed.ts';
import { checkCommandsKnown, checkContractShape } from './checks.ts';
import { generateWorkbook } from './generate.ts';
import { planCommands } from './plan-commands.ts';
import { parseProfile } from './profile.ts';
import { AUTOID, bedsOf, COMMAND_CATALOG, contractOf, MANIFEST_DOC } from './test-support.ts';
import { documents, fixture, required, session } from '../testing/managed.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { digest } from '../testing/workbook-model.ts';

const ROOT = 'a'.repeat(64);

function catalogWithPolicy(policyPatch: Record<string, unknown>, sectionPaths?: string[][]) {
  const catalog = structuredClone(COMMAND_CATALOG) as Record<string, any>;
  catalog.policy = { ...(catalog.policy as Record<string, unknown>), ...policyPatch };
  if (sectionPaths) {
    for (const entry of catalog.entries as Array<Record<string, unknown>>) {
      entry.section_paths = sectionPaths;
    }
  }
  return catalog;
}

test('a command matching global_only_prefixes is refused pre-dispatch in a non-null segment session and allowed in global scope', () => {
  const { recipe, input } = fixture();
  input.subject.command_catalog = catalogWithPolicy({ global_only_prefixes: ['/commands/widget/health'] });

  const known = checkCommandsKnown(input);
  assert.equal(known.length, 1);
  assert.equal(known[0]!.verdict, 'fail');
  assert.equal(known[0]!.code, 'case-compile.method_forbidden');
  const problems = (known[0]!.data?.problems ?? []) as Array<{ pointer: string; verdict: string; message: string }>;
  const hit = problems.find((p) => p.pointer === '/steps/0/args/0' && p.verdict === 'fail');
  assert.ok(hit, JSON.stringify(problems));
  assert.ok(hit!.message.includes('widget health interval 60'));
  assert.ok(hit!.message.includes(`segment=${required.segment}`));
  assert.ok(hit!.message.includes('/commands/widget/health'));
  assert.ok(checkContractShape(input).some((r) => r.verdict === 'fail'));
  assert.throws(() => generateWorkbook({
    ...recipe,
    fields: { ...recipe.fields, command_catalog: input.subject.command_catalog },
  }));

  // Same command in a segment=null (global) session is allowed.
  const { contractDoc, profileDoc } = documents();
  const globalSession = { ...session, id: 'seat-global', segment: null };
  const extContract = structuredClone(contractDoc);
  extContract.types.context.values.push(globalSession.id);
  const signed = signTypedRuntime(extContract);
  const extProfile = { ...structuredClone(profileDoc), execution_contexts: [...profileDoc.execution_contexts, globalSession] };
  const globalSlots = structuredClone(recipe.slots);
  globalSlots.steps[0]!.keywords.context = globalSession.id;
  const globalInput = withDocs(
    {
      subject: {
        ...input.subject,
        data: globalSlots,
        execution_context: { segment: null, identity: globalSession.identity },
        command_catalog: catalogWithPolicy({ global_only_prefixes: ['/commands/widget/health'] }),
      },
      objects: input.objects,
    },
    signed,
    extProfile,
    MANIFEST_DOC,
  );
  assert.deepEqual(checkCommandsKnown(globalInput).map((r) => r.verdict), ['pass']);
});

test('a command matching global_only_sections via entry.section_paths is refused in a segment session and allowed when unmatched', () => {
  const { input } = fixture();
  input.subject.command_catalog = catalogWithPolicy(
    { global_only_sections: [['租户管理', '系统模式']] },
    [['租户管理', '系统模式', '模式切换']],
  );

  const known = checkCommandsKnown(input);
  assert.equal(known[0]!.verdict, 'fail');
  const problems = (known[0]!.data?.problems ?? []) as Array<{ pointer: string; verdict: string; message: string }>;
  const hit = problems.find((p) => p.pointer === '/steps/0/args/0' && p.verdict === 'fail');
  assert.ok(hit, JSON.stringify(problems));
  assert.ok(hit!.message.includes('widget health interval 60'));
  assert.ok(hit!.message.includes(`segment=${required.segment}`));
  assert.ok(hit!.message.includes('租户管理'));
  assert.ok(hit!.message.includes('系统模式'));

  // An unrelated section path passes cleanly inside the segment session.
  input.subject.command_catalog = catalogWithPolicy(
    { global_only_sections: [['租户管理', '系统模式']] },
    [['租户管理', '策略对象']],
  );
  assert.deepEqual(checkCommandsKnown(input).map((r) => r.verdict), ['pass']);
});

test('global_only check uses each step own managed session so a global responder on seat-1 is not blocked by seat-0 segment scope', () => {
  const { contractDoc, profileDoc } = documents();
  const peerObj = 'widget-peer';
  const peerGlobal = { id: 'peer-global', object: peerObj, method: session.method, segment: null, identity: 'admin' };
  const extended = structuredClone(contractDoc);
  extended.objects.push({ name: peerObj, status: 'enabled' });
  extended.types.context.values.push(peerGlobal.id);
  const managedEntry = extended.entries.find((e) => e.e === session.object && e.f === session.method)!;
  extended.entries.push({ ...structuredClone(managedEntry), e: peerObj });
  const signed = signTypedRuntime(extended);
  const managedAllowed = profileDoc.allowed.find((a) => a.object === session.object && a.method === session.method)!;
  const profDoc = {
    ...structuredClone(profileDoc),
    device_count: 2,
    seats: [...profileDoc.seats, { object: peerObj, device: 'dut1', ordinal: 1 }],
    allowed: [...profileDoc.allowed, { ...structuredClone(managedAllowed), object: peerObj }],
    execution_contexts: [...profileDoc.execution_contexts, peerGlobal],
  };
  const contract = contractOf(signed);
  const parsed = parseProfile(profDoc, contract, bedsOf());
  assert.ok(parsed.ok, JSON.stringify(parsed));

  // Responder step on seat-1 runs in peer-global (segment: null) even though case required scope is area-a.
  const responderGlobalStep = { object: peerObj, method: session.method, args: ['widget health interval 60'], keywords: { context: peerGlobal.id } };
  const catalog = catalogWithPolicy({ global_only_prefixes: ['/commands/widget/health'] });
  const resolved = planCommands(
    contract,
    parsed.profile,
    { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [responderGlobalStep] },
    catalog,
    required,
  );
  assert.deepEqual(resolved.problems, []);

  // Unmanaged step (no managed session) falls back to the case required segment scope and is refused.
  const unmanagedStep = { object: session.object, method: 'configure', args: ['widget health interval 60'], keywords: {} };
  const fallback = planCommands(
    contract,
    parsed.profile,
    { bucket: 'bed-a', blocks: [], replacements: [], expects: [], steps: [unmanagedStep] },
    catalog,
    required,
  );
  assert.ok(fallback.problems.some((p) => p.verdict === 'fail' && p.pointer === '/steps/0/args/0' && p.message.includes(`segment=${required.segment}`)));
});

test('authoring-brief filters global_only commands for segment cases and preserves them for global cases', () => {
  const nodes = new Map([
    ['/commands', { path: '/commands', children: [{ name: 'widget', path: '/commands/widget' }], entries: [] }],
    ['/commands/widget', {
      path: '/commands/widget',
      children: [
        { name: 'policy', path: '/commands/widget/policy' },
        { name: 'mode', path: '/commands/widget/mode' },
        { name: 'system', path: '/commands/widget/system' },
      ],
      entries: [],
    }],
    ['/commands/widget/policy', {
      path: '/commands/widget/policy',
      children: [],
      entries: [{ kind: 'definition', statement: 'widget policy <name>', reference: `tree:${ROOT}/commands/widget/policy@1`, data: { words: ['widget', 'policy'], signatures: [], section_path: ['租户管理', '业务策略'] } }],
    }],
    ['/commands/widget/mode', {
      path: '/commands/widget/mode',
      children: [],
      entries: [{ kind: 'definition', statement: 'widget mode <value>', reference: `tree:${ROOT}/commands/widget/mode@1`, data: { words: ['widget', 'mode'], signatures: [], section_path: ['租户管理', '系统模式'] } }],
    }],
    ['/commands/widget/system', {
      path: '/commands/widget/system',
      children: [],
      entries: [{ kind: 'definition', statement: 'widget system <op>', reference: `tree:${ROOT}/commands/widget/system@1`, data: { words: ['widget', 'system'], signatures: [] } }],
    }],
    ['/commands/show', { path: '/commands/show', children: [{ name: 'widget', path: '/commands/show/widget' }], entries: [] }],
    ['/commands/show/widget', {
      path: '/commands/show/widget',
      children: [{ name: 'policy', path: '/commands/show/widget/policy' }],
      entries: [],
    }],
    ['/commands/show/widget/policy', {
      path: '/commands/show/widget/policy',
      children: [],
      entries: [{ kind: 'definition', statement: 'show widget policy', reference: `tree:${ROOT}/commands/show/widget/policy@1`, data: { words: ['show', 'widget', 'policy'], signatures: [], section_path: ['租户管理', '系统模式'] } }],
    }],
  ]);
  const knowledge: BriefKnowledge = { root: ROOT, nodes, lines: new Map(), parameters: new Map() };
  const policy = policyOf({
    schema: 'command-policy@1',
    read_only: ['/commands/show'],
    inverse_rules: [],
    global_only_prefixes: ['/commands/widget/system'],
    global_only_sections: [['租户管理', '系统模式']],
  })!;
  assert.deepEqual(policy.global_only_prefixes, ['/commands/widget/system']);
  assert.deepEqual(policy.global_only_sections, [['租户管理', '系统模式']]);

  const makeItem = (executionContext: { segment: string | null; identity: string }) => ({
    id: 'synth:case-1',
    fields: {
      autoid: AUTOID,
      title: '合成命令筛选',
      execution_context: executionContext,
      expected_nodes: [],
      recomposition: {
        receipt: `rec:${'b'.repeat(64)}`,
        record: {
          schema: 'recompose-record@2',
          test_case_identifier: { id: 'synth-case-1', title: '合成命令筛选' },
          traceability: {
            source_atoms: [
              { id: 'a1', kind: 'action', text: 'widget policy demo', quote_ref: `src:${'c'.repeat(64)}/n/1` },
              { id: 'a2', kind: 'action', text: 'widget mode isolated', quote_ref: `src:${'c'.repeat(64)}/n/2` },
              { id: 'a3', kind: 'action', text: 'widget system reset', quote_ref: `src:${'c'.repeat(64)}/n/3` },
            ],
          },
          expected_results: { slots: [] },
          test_inputs: { actions: [] },
          preconditions: [],
          open_issues: [],
        },
      },
    },
  });

  const plumbCandidates = {
    status: 'unconfirmed' as const,
    decided_by: 'model' as const,
    model_version: 'synth-1',
    steps: [
      {
        step_index: 1,
        step_text: '查询模式',
        recalled_count: 3,
        selected: { command: 'widget mode isolated', path: '/commands/widget/mode', definition: 'widget mode <value>' },
        none_selected: false,
        review_required: false,
        rejected: false,
        candidates: [
          { command: 'widget mode isolated', path: '/commands/widget/mode', summary: 'mode' },
          { command: 'widget system reset', path: '/commands/widget/system', summary: 'sys' },
          { command: 'widget policy demo', path: '/commands/widget/policy', summary: 'policy' },
        ],
      },
    ],
  };

  // Non-null segment case: global_only commands excluded from named_commands, siblings, read_only_forms, and plumb_candidates.
  const segItem = makeItem({ segment: 'area-a', identity: 'observer' });
  const segBrief = buildCompileBrief({ item: segItem, index: '00', knowledge, policy, plumbCandidates, sessions: [session] })!;
  assert.deepEqual(segBrief.materials.commands_and_manual.named_commands.map((c) => c.path), ['/commands/widget/policy']);
  const policyEntry = segBrief.materials.commands_and_manual.named_commands[0]!;
  assert.equal(policyEntry.read_only_forms.length, 0, 'global_only read_only form is excluded');
  assert.equal(policyEntry.sibling_syntaxes.total, 0, 'global_only siblings are excluded');
  const pcStep = segBrief.materials.commands_and_manual.plumb_candidates!.steps[0]!;
  assert.equal(pcStep.selected, null, 'global_only selected candidate is cleared');
  assert.deepEqual(pcStep.candidates.map((c) => c.path), ['/commands/widget/policy']);

  const segMd = authoringBrief(segItem, '00', knowledge, policy, 'bed-a', null, [session])!;
  assert.deepEqual(segMd.commands, ['/commands/widget/policy']);

  // Global case (segment: null): all three commands remain present.
  const globalSession = { ...session, id: 'seat-global', segment: null };
  const globItem = makeItem({ segment: null, identity: 'observer' });
  const globBrief = buildCompileBrief({ item: globItem, index: '00', knowledge, policy, plumbCandidates, sessions: [globalSession] })!;
  assert.deepEqual(
    globBrief.materials.commands_and_manual.named_commands.map((c) => c.path),
    ['/commands/widget/mode', '/commands/widget/policy', '/commands/widget/system'],
  );
  assert.equal(globBrief.materials.commands_and_manual.plumb_candidates!.steps[0]!.selected?.path, '/commands/widget/mode');
  assert.equal(globBrief.materials.commands_and_manual.plumb_candidates!.steps[0]!.candidates.length, 3);
});

test('brief discloses factual managed auth_ref behavior without leaking secret references and clarifies environment-satisfied prerequisites', () => {
  const endpoint = { host: 'server0', ip: '192.0.2.90', proto: 'tcp' as const, port: 2121, auth_ref: 'vault:secret-transfer' };
  const facts = bedFacts({
    name: 'bed-a',
    devices: [],
    reserved: [],
    services: [{ ...endpoint, name: 'transfer', application: 'ftp' }],
  });
  const item = {
    id: 'synth:case-auth',
    fields: {
      autoid: AUTOID,
      title: '合成认证前置披露',
      execution_context: required,
      expected_nodes: [],
      recomposition: {
        receipt: `rec:${'d'.repeat(64)}`,
        record: {
          schema: 'recompose-record@2',
          test_case_identifier: { id: 'synth-auth', title: '合成认证前置披露' },
          traceability: { source_atoms: [] },
          expected_results: { slots: [] },
          test_inputs: { actions: [] },
          preconditions: [{ id: 'p1', atom_id: 'a1', adjudication_state: 'missing_prerequisite', status: 'missing', summary: '需存在目标租户与远端服务', source_refs: ['合成前置条目'] }],
          open_issues: [],
        },
      },
    },
  };
  const brief = buildCompileBrief({
    item,
    index: '01',
    knowledge: { root: ROOT, nodes: new Map(), lines: new Map() },
    policy: null,
    bedFacts: facts,
    sessions: [session],
  })!;
  const md = renderCompileBriefMd(brief);
  const bedText = renderBedFactsLines(brief.materials.bed_facts).join('\n');
  assert.match(renderBedFactsLines({ ...brief.materials.bed_facts, max_wait_seconds: 90 }).join('\n'), /max_wait_seconds\): 90 s/);
  assert.ok(!bedText.includes(endpoint.auth_ref), 'raw auth_ref must never be disclosed');
  assert.ok(bedText.includes(':password') && bedText.includes('user:password'), 'factual auth behavior is disclosed for authenticated services');
  assert.equal(brief.materials.prerequisites.scan_reason, PREREQ_PARTIAL_RECOMPOSE_REASON, 'the prerequisite note that tells prerequisites already met by the run environment from the others is carried');
  assert.ok(md.includes(PREREQ_PARTIAL_RECOMPOSE_REASON), 'the rendered brief shows that note');

  // Unauthenticated services do not emit the managed-credential note.
  const plainFacts = bedFacts({
    name: 'bed-a',
    devices: [],
    reserved: [],
    services: [{ host: 'server0', ip: '192.0.2.90', proto: 'tcp', port: 80, name: 'plain', application: 'http' }],
  });
  const plainText = renderBedFactsLines({ ...brief.materials.bed_facts, services: plainFacts.services }).join('\n');
  assert.ok(!plainText.includes(':password'));
});

function withDocs(
  input: { subject: Record<string, any>; objects: Record<string, unknown> },
  contract: unknown,
  profile: unknown,
  manifest: unknown,
) {
  const objects = { ...input.objects };
  const subject = { ...input.subject };
  for (const [key, doc] of [['contract', contract], ['profile', profile], ['manifest', manifest]] as const) {
    const sha = digest(Buffer.from(JSON.stringify(doc)));
    objects[sha] = doc;
    subject[key] = `${key === 'manifest' ? 'inventory' : key}@${sha}`;
  }
  return { subject, objects };
}
