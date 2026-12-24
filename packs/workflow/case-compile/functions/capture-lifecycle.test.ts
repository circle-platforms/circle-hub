import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureLifecycleGaps } from './block-checks.ts';
import { checkAddresses, checkContractShape, checkExpectedSources } from './checks.ts';
import { generateWorkbook } from './generate.ts';
import { readWorkbook } from './workbook.ts';
import { expectationsOf, PROTOCOL, type Certification } from './runner-version.ts';
import { typedAddressUses } from './typed-authority.ts';
import { authoringBrief, buildCompileBrief, renderBedFactsLines, renderCompileBriefMd, type BriefKnowledge } from './authoring-brief.ts';
import { parseRuntimeContract } from './runtime-contract.ts';
import { parseProfile } from './profile.ts';
import { parseManifest } from './manifest.ts';
import { coreModel } from '../testing/workbook-model.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { entry, profileDocument } from '../testing/runtime.ts';
import { assertion, BLOCK_ROOT, cellFixture, EXPECTED, EXPECTED_REF, plan, quote } from '../testing/blocks.ts';
import { bothTexts } from '../testing/two-readers.ts';
import { createHash } from 'node:crypto';
import { readSlots, type PlanSlots } from './slots.ts';

function captureFixture(options: { exposeCapture?: boolean; onlyStart?: boolean } = {}) {
  const expose = options.exposeCapture ?? true;
  const f = cellFixture();
  const doc = structuredClone(f.contractDoc) as Record<string, any>;
  const source = 'src:' + BLOCK_ROOT + '/json@1/p';
  const device = 'device0';
  doc.roles.capture_handle = { source: source + '/roles/capture_handle' };
  doc.roles.capture_interface = { source: source + '/roles/capture_interface' };
  doc.roles.packet_filter = { source: source + '/roles/packet_filter', bed_member: true };
  doc.roles.capture_option = { source: source + '/roles/capture_option' };
  doc.effects.capture = {
    source: source + '/effects/capture',
    roles: ['capture_handle', 'capture_interface', 'packet_filter', 'capture_option'],
    budget: 64,
    allowed_literals: [],
    command_roles: [],
  };
  const startParams = [
    { name: 'handle', kind: 'positional_only', required: true, default: null },
    { name: 'interface', kind: 'positional_only', required: true, default: null },
    { name: 'bpf', kind: 'positional_or_keyword', required: false, default: "''" },
    { name: 'count', kind: 'keyword_only', required: false, default: '20' },
    { name: 'timeout', kind: 'keyword_only', required: false, default: '15' },
    { name: 'flags', kind: 'keyword_only', required: false, default: "''" },
  ];
  const stopParams = [
    { name: 'handle', kind: 'positional_only', required: true, default: null },
    { name: 'wait', kind: 'keyword_only', required: false, default: '0' },
  ];
  doc.entries.push(
    {
      ...entry(device, 'capture_start', startParams),
      dispatch: 'direct_method_call',
      typed_authority: {
        source: source + '/methods/capture_start',
        parameters: {
          handle: { type: 'text', role: 'capture_handle' },
          interface: { type: 'text', role: 'capture_interface' },
          bpf: { type: 'text', role: 'packet_filter' },
          count: { type: 'cell_count', role: 'capture_option' },
          timeout: { type: 'cell_count', role: 'capture_option' },
          flags: { type: 'text', role: 'capture_option' },
        },
        effects: ['capture'],
      },
    },
    {
      ...entry(device, 'capture_stop', stopParams),
      dispatch: 'direct_method_call',
      typed_authority: {
        source: source + '/methods/capture_stop',
        parameters: {
          handle: { type: 'text', role: 'capture_handle' },
          wait: { type: 'cell_count', role: 'capture_option' },
        },
        effects: ['capture'],
      },
    },
  );
  doc.runtime.block_model.output_methods.push({ object: device, method: 'capture_stop', output: 'raw_text' });

  const contractDoc = signTypedRuntime(doc as Record<string, any> & { runtime: { minimum_version: string; [name: string]: any } });
  const profileDoc = structuredClone(f.profileDoc) as Record<string, any>;
  profileDoc.workbook.template = (profileDocument(contractDoc) as Record<string, any>).workbook.template;
  if (expose) {
    profileDoc.allowed.push({
      object: device,
      method: 'capture_start',
      reviewed: true,
      parameters: { handle: 'capture_handle', interface: 'capture_interface', bpf: 'packet_filter', count: 'capture_option', timeout: 'capture_option', flags: 'capture_option' },
    });
    if (!options.onlyStart) {
      profileDoc.allowed.push({
        object: device,
        method: 'capture_stop',
        reviewed: true,
        parameters: { handle: 'capture_handle', wait: 'capture_option' },
      });
    }
  }
  const contract = parseRuntimeContract(contractDoc);
  assert.ok(contract.ok, JSON.stringify(contract));
  const beds = parseManifest(f.inventory);
  assert.ok(beds.ok);
  const profile = parseProfile(profileDoc, contract.contract, beds.beds);
  assert.ok(profile.ok, JSON.stringify(profile));
  const manifest_sha256 = createHash('sha256').update(JSON.stringify(f.inventory)).digest('hex');
  const fields = { ...f.fields, manifest_sha256 };
  const subject = (data: unknown, extra: Record<string, unknown> = {}) =>
    f.subject(data, { contract: contractDoc, profile: profileDoc, manifest: f.inventory, manifest_sha256, ...extra });
  return { ...f, device, contractDoc, profileDoc, contract: contract.contract, profile: profile.profile, fields, subject };
}

test('captureLifecycleGaps validates handle format and strict paired lifecycle with exact /steps/<i> pointers', () => {
  const f = captureFixture();
  const base = (steps: PlanSlots['steps']): PlanSlots => ({ bucket: 'bed-a', blocks: [], steps, expects: [], replacements: [] });

  // Valid pair and reopen of same handle after closing.
  assert.deepEqual(
    captureLifecycleGaps(f.contract, f.profile, base([
      { object: f.device, method: 'capture_start', args: ['cap_1', 'port1', 'host 192.0.2.10'], keywords: { count: 10, timeout: 5 } },
      { object: f.device, method: 'capture_stop', args: ['cap_1'], keywords: { wait: 1 } },
      { object: f.device, method: 'capture_start', args: ['cap_1', 'port1'], keywords: {} },
      { object: f.device, method: 'capture_stop', args: ['cap_1'], keywords: {} },
    ])),
    [],
  );

  // Invalid handles fail at /steps/<i>/args/0.
  for (const bad of ['1bad', 'bad space', '', 'bad.dot']) {
    const gaps = captureLifecycleGaps(f.contract, f.profile, base([
      { object: f.device, method: 'capture_start', args: [bad, 'port1'], keywords: {} },
    ]));
    assert.equal(gaps.length, 1, bad);
    assert.equal(gaps[0]!.verdict, 'fail');
    assert.equal(gaps[0]!.pointer, '/steps/0/args/0');
  }

  // capture_stop without active capture_start fails at /steps/<i>.
  const stopFirst = captureLifecycleGaps(f.contract, f.profile, base([
    { object: f.device, method: 'capture_stop', args: ['capA'], keywords: {} },
  ]));
  assert.equal(stopFirst.length, 1);
  assert.equal(stopFirst[0]!.verdict, 'fail');
  assert.equal(stopFirst[0]!.pointer, '/steps/0');

  // Duplicate capture_start while active fails at the second start's /steps/<i>.
  const dupStart = captureLifecycleGaps(f.contract, f.profile, base([
    { object: f.device, method: 'capture_start', args: ['capA', 'port1'], keywords: {} },
    { object: f.device, method: 'capture_start', args: ['capA', 'port1'], keywords: {} },
    { object: f.device, method: 'capture_stop', args: ['capA'], keywords: {} },
  ]));
  assert.equal(dupStart.length, 1);
  assert.equal(dupStart[0]!.verdict, 'fail');
  assert.equal(dupStart[0]!.pointer, '/steps/1');

  // Unclosed capture_start at end of plan fails at the start step's exact /steps/<i> pointer.
  const unclosed = captureLifecycleGaps(f.contract, f.profile, base([
    { object: f.device, method: 'command', args: ['demo show'], keywords: {} },
    { object: f.device, method: 'capture_start', args: ['capOpen', 'port1'], keywords: {} },
  ]));
  assert.equal(unclosed.length, 1);
  assert.equal(unclosed[0]!.verdict, 'fail');
  assert.equal(unclosed[0]!.pointer, '/steps/1');
});

test('what is wrong with a capture session is said in English too, with the place of the step that opened it and no step number', () => {
  const f = captureFixture(), step = (method: string, args: string[] = ['capA', 'port1']) => ({ object: f.device, method, args, keywords: {} }), show = step('command', ['demo show']);
  const gaps = (...steps: PlanSlots['steps']) => captureLifecycleGaps(f.contract, f.profile, { bucket: 'bed-a', blocks: [], steps, expects: [], replacements: [] });
  bothTexts(gaps(step('capture_start', ['1bad', 'port1'])), 'handle 收到 "1bad"', 'device0.capture_start', '"1bad"', '^[A-Za-z][A-Za-z0-9_-]*$');
  assert.match(bothTexts(gaps(step('capture_start', [])), 'handle 收到 没有'), /^the handle of device0\.capture_start is missing; /);
  const again = bothTexts(gaps(show, step('capture_start'), step('capture_start'), step('capture_stop', ['capA'])), '已在第 2 步（/steps/1）开启且尚未关闭', 'device0', 'handle="capA"', '/steps/1');
  assert.equal(again, 'the capture session handle="capA" of device0 was started at /steps/1 and is still open: capture_start cannot start it again');
  bothTexts(gaps(step('capture_stop', ['capA'])), '尚未通过 capture_start 开启（或已关闭）', 'device0', 'handle="capA"');
  bothTexts(gaps(show, step('capture_start')), '在自动化用例结束前未调用 capture_stop 关闭', 'device0', 'handle="capA"', '/steps/1');
  // A plan in blocks has no list of steps: the place is the call of the block.
  const read = readSlots(plan([{ kind: 'OBSERVE_ONLY', id: 'warmup', call: show }, { kind: 'STEP', id: 'open', call: step('capture_start') }])); assert.ok(read.ok);
  assert.match(bothTexts(captureLifecycleGaps(f.contract, f.profile, read.slots), '在自动化用例结束前未调用 capture_stop 关闭'), / that device0 starts at \/blocks\/1\/call is still open /);
});

test('capture_stop works as raw_text producer for CAPTURE + table_cell + OBSERVE_ASSERT and flat expects, round-tripping through workbook', () => {
  const f = captureFixture();
  // 1. Block plan: capture_start -> capture_stop (CAPTURE -> Col H) -> table_cell (SELECT_CELL) -> capture_start -> capture_stop (OBSERVE_ASSERT with found/abs_found/not_found)
  const blockSlots = plan([
    { kind: 'STEP', id: 'start1', call: { object: f.device, method: 'capture_start', args: ['cap1', 'port1', 'tcp and host 192.0.2.10'], keywords: { count: 20, timeout: 10 } } },
    { kind: 'CAPTURE', id: 'stop1', call: { object: f.device, method: 'capture_stop', args: ['cap1'], keywords: { wait: 1 } }, register: 'cap_raw' },
    { kind: 'SELECT_CELL', id: 'pick', call: { object: f.device, method: 'table_cell', args: [], keywords: {} }, from: 'cap_raw', register: 'cap_cell', table: { format: 'delimited', separator: '|', columns: 3, header: false }, column: 2, select: { row: 1 } },
    { kind: 'STEP', id: 'start2', call: { object: f.device, method: 'capture_start', args: ['cap2', 'port1', 'host 2001:db8:1::10'], keywords: { timeout: 10 } } },
    { kind: 'OBSERVE_ASSERT', id: 'stop2', call: { object: f.device, method: 'capture_stop', args: ['cap2'], keywords: { wait: 0 } }, assertions: [
      assertion('a_abs', 'stop2', 'abs_found'),
      assertion('a_found', 'stop2', 'found'),
    ] },
  ], [{ expectation: EXPECTED_REF, status: 'asserted', assertions: ['a_abs', 'a_found'] }]);
  // Keep author declaration aligned with a_abs only for simple check: use single abs_found assertion in block plan.
  blockSlots.blocks[4].assertions = [assertion('a_abs', 'stop2', 'abs_found')];
  blockSlots.obligations = [{ expectation: EXPECTED_REF, status: 'asserted', assertions: ['a_abs'] }];

  const sub = f.subject(blockSlots);
  assert.deepEqual(checkContractShape(sub).map(o => o.verdict), ['pass'], JSON.stringify(checkContractShape(sub)));
  assert.deepEqual(checkAddresses(sub).map(o => o.verdict), ['pass'], JSON.stringify(checkAddresses(sub)));
  assert.deepEqual(checkExpectedSources(sub).map(o => o.verdict), ['pass'], JSON.stringify(checkExpectedSources(sub)));

  const recipe = { slots: blockSlots, fields: f.fields, contract: f.contract, profile: f.profile, plan_run: 'run_00000000000000000000000000', build: 'SYN_ORBIT_10_8_1' };
  const bytes = generateWorkbook(recipe);
  const read = readWorkbook(coreModel(bytes), recipe);
  assert.ok(read.ok, JSON.stringify(read));
  const capStopRow = read.executions.find(e => e.method === 'capture_stop' && e.h === 'cap_raw');
  assert.ok(capStopRow, 'capture_stop must emit Col H register cap_raw');
  const cellRow = read.executions.find(e => e.method === 'table_cell');
  assert.equal(cellRow?.i, 'cap_raw');
  assert.equal(cellRow?.h, 'cap_cell');

  // 2. Flat plan: capture_start -> capture_stop -> expect after 2 works cleanly through checks, generateWorkbook, readWorkbook.
  const flatSlots: PlanSlots = {
    bucket: 'bed-a',
    blocks: [],
    steps: [
      { object: f.device, method: 'capture_start', args: ['capFlat', 'port1', 'host 192.0.2.10'], keywords: {} },
      { object: f.device, method: 'capture_stop', args: ['capFlat'], keywords: { wait: 1 } },
    ],
    expects: [{ after: 2, text: EXPECTED, quote: quote() }],
    replacements: [],
  };
  const flatSub = f.subject(flatSlots);
  assert.deepEqual(checkContractShape(flatSub).map(o => o.verdict), ['pass'], JSON.stringify(checkContractShape(flatSub)));
  assert.deepEqual(checkExpectedSources(flatSub).map(o => o.verdict), ['pass'], JSON.stringify(checkExpectedSources(flatSub)));
  const flatRecipe = { ...recipe, slots: flatSlots };
  const flatRead = readWorkbook(coreModel(generateWorkbook(flatRecipe)), flatRecipe);
  assert.ok(flatRead.ok, JSON.stringify(flatRead));

  // 3. Unclosed capture_start is refused by checkContractShape and generateWorkbook.
  const brokenSlots = structuredClone(flatSlots);
  brokenSlots.steps.pop();
  brokenSlots.expects = [];
  assert.ok(checkContractShape(f.subject(brokenSlots)).some(o => o.verdict === 'fail' && /capture_stop/.test(o.statement)));
  assert.throws(() => generateWorkbook({ ...recipe, slots: brokenSlots }));
});

test('typedAddressUses and checkAddresses scan IPv4/IPv6 literals inside capture_start bpf filter', () => {
  const f = captureFixture();
  const mkSlots = (bpf: string): PlanSlots => ({
    bucket: 'bed-a',
    blocks: [],
    steps: [
      { object: f.device, method: 'capture_start', args: ['capIp', 'port1', bpf], keywords: {} },
      { object: f.device, method: 'capture_stop', args: ['capIp'], keywords: {} },
    ],
    expects: [{ after: 2, text: EXPECTED, quote: quote() }],
    replacements: [],
  });

  // Bed-approved IPv4 and IPv6 addresses pass.
  const bedSlots = mkSlots('host 192.0.2.10 or host 2001:db8:1::10');
  const uses = typedAddressUses(f.contract, f.profile, bedSlots, f.catalog);
  assert.deepEqual(uses.map(u => [u.kind, u.value, u.bed_member]), [
    ['ipv4', '192.0.2.10', true],
    ['ipv6', '2001:db8:1::10', true],
  ]);
  assert.deepEqual(checkAddresses(f.subject(bedSlots)).map(o => o.verdict), ['pass']);

  // Off-bed literal IPv4 and IPv6 inside bpf are rejected as address_off_bed.
  const offV4 = checkAddresses(f.subject(mkSlots('tcp and host 203.0.113.99')));
  assert.ok(offV4.some(o => o.verdict === 'fail' && o.code === 'case-compile.address_off_bed'), JSON.stringify(offV4));
  const offV6 = checkAddresses(f.subject(mkSlots('ip6 and host 2001:db8:ffff::9')));
  assert.ok(offV6.some(o => o.verdict === 'fail' && o.code === 'case-compile.address_off_bed'), JSON.stringify(offV6));

  // Unreplaced author IP literal inside bpf is rejected with replacement_missing when replacements map it.
  const unreplaced = mkSlots('host 203.0.113.55');
  unreplaced.replacements = [{ case: '203.0.113.55', bed: '192.0.2.10' }];
  const repCheck = checkAddresses(f.subject(unreplaced, { case_texts: ['ping 203.0.113.55'] }));
  assert.ok(repCheck.some(o => o.verdict === 'fail' && o.code === 'case-compile.replacement_missing'), JSON.stringify(repCheck));

  // MAC addresses in bpf are not misread as IPv6 literals.
  const macUses = typedAddressUses(f.contract, f.profile, mkSlots('ether host 00:11:22:33:44:55 and port 443'), f.catalog);
  assert.deepEqual(macUses, []);
});

test('authoringBrief and compile-brief disclose paired capture_start/capture_stop only when both methods are allowed on an object', () => {
  const root = BLOCK_ROOT;
  const knowledge: BriefKnowledge = { root, nodes: new Map(), lines: new Map() };
  const item = {
    id: 'item-cap',
    fields: {
      autoid: 'SYN-BLOCK-1',
      title: '抓包用例',
      path: ['文档', '抓包用例'],
      recomposition: {
        receipt: 'rec:synthetic',
        record: {
          test_case_identifier: { id: 'SYN-BLOCK-1' },
          traceability: { source_atoms: [{ id: 'a1', kind: 'action', text: '抓包观察报文', quote_ref: EXPECTED_REF }] },
          test_inputs: { actions: [] },
          expected_results: { slots: [] },
          preconditions: [],
          open_issues: [],
        },
      },
      expected_nodes: [{ reference: EXPECTED_REF, text: EXPECTED }],
    },
  };

  const withPair = captureFixture({ exposeCapture: true });
  const textWithPair = authoringBrief(item, '01', knowledge, null, null, null, [], undefined, undefined, { allowedCalls: withPair.profile.allowed })?.text ?? '';
  assert.match(textWithPair, /capture_start\(handle, interface, bpf='', \*, count=\.\.\., timeout=\.\.\., flags=''\)/);
  assert.match(textWithPair, /capture_stop\(handle, \*, wait=0\)/);
  assert.match(textWithPair, /device0/);
  assert.match(textWithPair, /check_point/);

  const briefWithPair = buildCompileBrief({
    item, index: '01', round: 1, attemptLimit: 3, targetPlanPath: 'plans/case.json',
    knowledge, policy: null, allowedCalls: withPair.profile.allowed,
  });
  assert.ok(briefWithPair);
  assert.deepEqual(briefWithPair.materials.bed_facts.capture_objects, ['device0']);
  const mdWithPair = renderCompileBriefMd(briefWithPair);
  assert.match(mdWithPair, /capture_start/);
  assert.match(mdWithPair, /capture_stop/);
  assert.match(renderBedFactsLines(briefWithPair.materials.bed_facts).join('\n'), /capture_start/);

  // Only capture_start allowed (no capture_stop) -> no paired capture guidance.
  const onlyStart = captureFixture({ exposeCapture: true, onlyStart: true });
  assert.doesNotMatch(authoringBrief(item, '01', knowledge, null, null, null, [], undefined, undefined, { allowedCalls: onlyStart.profile.allowed })?.text ?? '', /capture_start\(/);
  const briefOnlyStart = buildCompileBrief({
    item, index: '01', round: 1, attemptLimit: 3, targetPlanPath: 'plans/case.json',
    knowledge, policy: null, allowedCalls: onlyStart.profile.allowed,
  });
  assert.ok(briefOnlyStart);
  assert.equal(briefOnlyStart.materials.bed_facts.capture_objects, undefined);

  // Neither allowed -> no capture guidance.
  const withoutPair = captureFixture({ exposeCapture: false });
  assert.doesNotMatch(authoringBrief(item, '01', knowledge, null, null, null, [], undefined, undefined, { allowedCalls: withoutPair.profile.allowed })?.text ?? '', /capture_start\(/);
});

test('certified OBSERVE_ASSERT with found and not_found on capture_stop emits one Sheet 2 row per (step, expectation reference)', () => {
  const f = captureFixture();
  const ver = '20261216-20';
  const cert: Certification = {
    protocol: PROTOCOL,
    interface_sha256: f.contract.pinned.identity,
    runners: { [ver]: '7'.repeat(64) },
    minimum: ver,
    recovery: ver,
    checkpoint: ver,
    methods: [
      { object: f.device, method: 'capture_start', minimum: ver, parameters: { handle: ver, interface: ver, bpf: ver, count: ver, timeout: ver, flags: ver }, contexts: {}, observations: [] },
      { object: f.device, method: 'capture_stop', minimum: ver, parameters: { handle: ver, wait: ver }, contexts: {}, observations: [] },
      { object: 'check', method: 'found', minimum: ver, parameters: { expected: ver, result: ver }, contexts: {}, observations: [] },
      { object: 'check', method: 'not_found', minimum: ver, parameters: { expected: ver, result: ver }, contexts: {}, observations: [] },
    ],
  };
  const profile = { ...f.profile, certification: cert };
  const nodeText = '抓包看到 GET /b.txt 且无 RST 报文';
  const expectedNodes = [{ reference: EXPECTED_REF, text: nodeText }];
  const blockSlots = plan([
    { kind: 'STEP', id: 'start1', call: { object: f.device, method: 'capture_start', args: ['cap1', 'port1', 'host 192.0.2.10'], keywords: { timeout: 10 } } },
    {
      kind: 'OBSERVE_ASSERT',
      id: 'stop1',
      call: { object: f.device, method: 'capture_stop', args: ['cap1'], keywords: { wait: 1 } },
      assertions: [
        { id: 'a_found', output: 'stop1', op: 'found', literal: 'GET /b.txt', criterion: 'c_found', quote: { reference: EXPECTED_REF, text: nodeText }, expectation: EXPECTED_REF },
        { id: 'a_not_found', output: 'stop1', op: 'not_found', literal: 'Flags [R', criterion: 'c_not_found', quote: { reference: EXPECTED_REF, text: nodeText }, expectation: EXPECTED_REF },
      ],
    },
  ], [{ expectation: EXPECTED_REF, status: 'asserted', assertions: ['a_found', 'a_not_found'] }]);
  blockSlots.criteria = [
    { id: 'c_found', kind: 'literal', expectation: EXPECTED_REF, quote: { reference: EXPECTED_REF, text: nodeText }, scope_root: BLOCK_ROOT, operator: 'found', literal: 'GET /b.txt', rationale: '确认命中期望报文' },
    { id: 'c_not_found', kind: 'literal', expectation: EXPECTED_REF, quote: { reference: EXPECTED_REF, text: nodeText }, scope_root: BLOCK_ROOT, operator: 'not_found', literal: 'Flags [R', rationale: '确认没有异常重置报文' },
  ];

  const recipe = {
    slots: blockSlots,
    fields: { ...f.fields, expected_nodes: expectedNodes },
    contract: f.contract,
    profile,
    plan_run: 'run_00000000000000000000000000',
    build: 'SYN_ORBIT_10_8_1',
  };
  const bytes = generateWorkbook(recipe);
  const model = coreModel(bytes);
  const read = readWorkbook(model, recipe);
  assert.ok(read.ok, JSON.stringify(read));

  // Sheet 2 (`执行要求`) must contain exactly ONE row for capture_stop + EXPECTED_REF (no duplicate reference per step).
  const reqSheet = model.sheets[1];
  assert.equal(reqSheet?.name, '执行要求');
  const stopRows = reqSheet!.rows.slice(1).filter(row =>
    row.cells.some(c => c.reference.startsWith('D') && c.text === 'capture_stop'),
  );
  assert.equal(stopRows.length, 1, JSON.stringify(stopRows));
  const refCell = stopRows[0]!.cells.find(c => c.reference.startsWith('G'));
  const hashCell = stopRows[0]!.cells.find(c => c.reference.startsWith('H'));
  assert.equal(refCell?.text, EXPECTED_REF);
  assert.equal(hashCell?.text, createHash('sha256').update(nodeText).digest('hex'));

  // Different quote substrings citing the same expectation node also collapse to one canonical node.text entry.
  const subQuotes: PlanSlots = {
    bucket: 'bed-a',
    blocks: [],
    steps: [
      { object: f.device, method: 'capture_start', args: ['cap2', 'port1'], keywords: {} },
      { object: f.device, method: 'capture_stop', args: ['cap2'], keywords: { wait: 1 } },
    ],
    expects: [
      { after: 2, text: 'GET /b.txt', quote: { reference: EXPECTED_REF, text: '抓包看到 GET /b.txt' } },
      { after: 2, text: 'RST', quote: { reference: EXPECTED_REF, text: '无 RST 报文' } },
    ],
    replacements: [],
  };
  assert.deepEqual(expectationsOf(subQuotes, 1, profile, expectedNodes), [
    { reference: EXPECTED_REF, text: nodeText },
  ]);
});
