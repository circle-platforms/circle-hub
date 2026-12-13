import { test } from 'node:test';
import DISPATCH from '../../../packs/workflow/case-compile/tables/dispatch-roles.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { runtimeDocument, entry, signRuntime, profileDocument } from '../../../packs/workflow/case-compile/testing/runtime.ts';
import { parseRuntimeContract } from '../../../packs/workflow/case-compile/functions/runtime-contract.ts';
import { cellProfile } from './cell-profile.ts';
import { cellFixture, cellPlan } from '../../../packs/workflow/case-compile/testing/blocks.ts';
import { checkCoverage, checkProfile, draftProfile, reviewNotes } from './runtime-profile.ts';
import { runtimeDigest } from '../../../packs/workflow/case-compile/functions/runtime-contract.ts';
import { promptContract } from '../../../packs/workflow/case-compile/testing/confirmations.ts';
import { signTypedRuntime } from '../../../packs/workflow/case-compile/testing/typed-fixtures.ts';
import { convertTopology } from './bed-topology.ts';
import { topology } from './testing.ts';
import { checkContractShape } from '../../../packs/workflow/case-compile/functions/checks.ts';
import { MANIFEST_DOC, goodData, subjectOf } from '../../../packs/workflow/case-compile/functions/test-support.ts';
function setup() {
  const original = runtimeDocument();
  const contract = signRuntime({ ...original, entries: [...original.entries, entry('widget-seat', 'inspect', [{ name: 'query', kind: 'positional_only', required: true, default: null }]), entry('widget-seat', 'opaque', [{ name: 'binary', kind: 'positional_only', required: true, default: null }])] });
  const profile = { ...profileDocument(contract), synthetic: false, allowed: [...profileDocument(contract).allowed, { object: 'widget-seat', method: 'inspect', parameters: { query: 'device_cli' }, reviewed: true }], unopened: [{ object: 'widget-seat', method: 'credential', parameters: [{ name: 'password', missing: '脱敏凭据', reason: '不能传入', next: '核对认证接入' }] }, { object: 'widget-seat', method: 'opaque', parameters: [{ name: 'binary', missing: '合成二进制参数没有角色', reason: '现有角色无法核验', next: '另开包检查任务，增加角色与筛查' }] }], pending: [] };
  const manifest = convertTopology(topology()); return { contract, profile, manifest };
}
test('profile draft includes all seven enabled combinations and separates explicit unopened parameters', () => {
  const { contract, profile, manifest } = setup();
  const draft = draftProfile({ ready: true, device_count: 2 }, manifest, contract, { allowed: profile.allowed, unopened: profile.unopened });
  assert.equal(draft.allowed.length, 5); assert.equal(draft.unopened.length, 2); assert.ok(draft.pending.length);
  assert.ok(draft.allowed.every((v) => v.object !== 'widget-disabled'));
  assert.throws(() => checkProfile(draft, manifest, contract));
  assert.equal(checkProfile(profile, manifest, contract).allowed.length, 5);
});
test('profile check refuses missing extra duplicate roleless and undocumented unopened combinations', () => {
  const { contract, profile, manifest } = setup(); const parsed = parseRuntimeContract(contract); assert.ok(parsed.ok);
  for (const mutate of [(v: any) => v.allowed.pop(), (v: any) => v.allowed.push({ object: 'widget-disabled', method: 'cycle', parameters: {} }), (v: any) => v.unopened.push(v.unopened[0]), (v: any) => delete v.allowed[0].parameters.line, (v: any) => v.unopened[0].parameters[0].next = '']) {
    const bad = structuredClone(profile); mutate(bad); assert.throws(() => checkCoverage(bad, parsed.contract));
  }
  assert.throws(() => checkProfile({ ...profile, runtime: { ...profile.runtime, minimum_version: 'another-runtime' } }, manifest, contract));
  assert.throws(() => checkProfile({ ...profile, runtime: { ...profile.runtime, contract_sha256: parsed.contract.pinned.identity } }, manifest, contract));
});
test('profile drafts never guess parameter semantics or environment mappings', () => {
  const { contract, manifest } = setup(); const draft = draftProfile({ ready: true, device_count: 2 }, manifest, contract);
  assert.equal(draft.allowed.length, 6); assert.ok(draft.allowed.every((v) => Object.values(v.parameters).every((role) => role === null)));
  assert.equal(draft.seats, null); assert.equal('denied' in draft, false, 'the retired denial word list is not drafted');
  assert.throws(() => draftProfile({ ready: false, device_count: 2 }, manifest, contract));
  assert.throws(() => draftProfile({ ready: true }, manifest, contract));
});

test('deployment publication refuses the retired denial word list and synthetic identity markers', () => {
  const { profile, contract, manifest } = setup(); const deployed = { ...profile, synthetic: false };
  const bad = structuredClone(deployed); const seat = (bad.allowed as Array<{ object: string; parameters: Record<string, string> }>).find(call => Object.values(call.parameters).includes('device_cli'))!; seat.parameters = {}; assert.throws(() => checkProfile(bad, manifest, contract), /无角色|--check/);
  // R5 retired the denial word list: a profile that still carries it is refused, and one without it needs no screen text.
  for (const denied of [{ device: [], host: [] }, { device: ['reboot'], host: ['shutdown'] }]) {
    assert.throws(() => checkProfile({ ...deployed, denied }, manifest, contract), /拒绝词表已退役/);
  }
  assert.throws(() => checkProfile({ ...deployed, synthetic: true }, manifest, contract), /synthetic.*false.*--check/);
  assert.equal(checkProfile(deployed, manifest, contract).synthetic, false);
});

test('unmodified contracts allow an optional redacted credential without assigning it a role', () => {
  const contract = runtimeDocument(); const profile = { ...profileDocument(contract), synthetic: false, pending: [], unopened: [{ object: 'widget-seat', method: 'credential', parameters: [{ name: 'password', missing: '脱敏凭据不能传入', reason: '不能核验凭据值', next: '集成者只读核对认证方式并另开接入任务' }] }] };
  assert.equal(checkProfile(profile, MANIFEST_DOC, contract).allowed.length, 4);
  const draft = draftProfile({ ready: true, device_count: 2 }, MANIFEST_DOC, contract, profile);
  assert.ok(!Object.hasOwn(draft.allowed.find(v => v.method === 'configure')!.parameters, 'auth_token'));
  assert.ok(draft.unopened.some((v: any) => v.method === 'credential'));
  const supplied = goodData(); supplied.steps[0].keywords.auth_token = 'synthetic-value';
  // 这份测试合约还不是 runtime-contract@2。形状检查先报未核对，不会把旧合约上的凭据值判成 param_sensitive。
  const held = checkContractShape(subjectOf(supplied, { contractDoc: contract, profileDoc: profile }));
  assert.ok(held.some(outcome => outcome.verdict === 'inconc' && outcome.statement.includes('runtime-contract@2')));
  assert.ok(!held.some(outcome => outcome.code === 'case-compile.param_sensitive'));
  assert.throws(() => checkProfile({ ...profile, allowed: [...profile.allowed, { object: 'widget-seat', method: 'credential', parameters: {} }], unopened: [] }, MANIFEST_DOC, contract));
});
test('optional ordinary parameters require either a role or an explicit never-supplied declaration', () => {
  const original = runtimeDocument(); const contract = signRuntime({ ...original, entries: original.entries.map(v => v.f === 'shell' ? entry('widget-host', 'shell', [{ name: 'command', kind: 'positional_or_keyword', required: true, default: null }, { name: 'label', kind: 'positional_or_keyword', required: false, default: 'synthetic' }]) : v) });
  const profile = { ...profileDocument(contract), synthetic: false, pending: [], unopened: [{ object: 'widget-seat', method: 'credential', parameters: [{ name: 'password', missing: '脱敏', reason: '不传凭据', next: '核对接入' }] }] };
  const parsed = parseRuntimeContract(contract); assert.ok(parsed.ok);
  assert.throws(() => checkCoverage(profile, parsed.contract));
  const allowed = profile.allowed.map(v => v.method === 'shell' ? { ...v, unsupplied: ['label'] } : v);
  assert.doesNotThrow(() => checkCoverage({ ...profile, allowed }, parsed.contract));
  const supplied = goodData(); supplied.steps[1].keywords.label = 'synthetic-value';
  // 同上：旧合约未核对，到不了 param_unassigned。角色缺口仍由上面的 checkCoverage 拒绝。
  const held = checkContractShape(subjectOf(supplied, { contractDoc: contract, profileDoc: { ...profile, allowed } }));
  assert.ok(held.some(outcome => outcome.verdict === 'inconc' && outcome.statement.includes('runtime-contract@2')));
  assert.ok(!held.some(outcome => outcome.code === 'case-compile.param_unassigned'));
  for (const unsupplied of [['command'], ['absent'], ['label', 'label']]) assert.throws(() => checkCoverage({ ...profile, allowed: profile.allowed.map(v => v.method === 'shell' ? { ...v, unsupplied } : v) }, parsed.contract));
});

test('zero parameter methods wait for an explicit allowed or unopened operator decision', () => {
  const original = setup(); const contract = signRuntime({ ...original.contract, entries: [...original.contract.entries, entry('widget-seat', 'snapshot')] });
  const draft = draftProfile({ ready: true, device_count: 2 }, original.manifest, contract);
  const pendingIndex = draft.allowed.findIndex(v => v.method === 'snapshot');
  assert.ok(pendingIndex >= 0);
  assert.ok(draft.pending.some(p => p.pointer === `/allowed/${pendingIndex}/reviewed` && p.missing.includes('方法') && p.next.includes('reviewed:true')));
  const allowed = [...original.profile.allowed, { object: 'widget-seat', method: 'snapshot', parameters: {}, reviewed: true }];
  const opened = draftProfile({ ready: true, device_count: 2 }, original.manifest, contract, { allowed, unopened: original.profile.unopened }); assert.ok(opened.allowed.some(v => v.method === 'snapshot'));
  const decision = { object: 'widget-seat', method: 'snapshot', parameters: [], missing: '零参数效果未核实', reason: '没有命令文本可筛查', next: '集成者只读核对方法语义后决定' };
  const parsed = parseRuntimeContract(contract); assert.ok(parsed.ok);
  assert.doesNotThrow(() => checkCoverage({ ...original.profile, unopened: [...original.profile.unopened, decision] }, parsed.contract));
  assert.throws(() => checkCoverage({ ...original.profile, unopened: [...original.profile.unopened, { ...decision, next: '' }] }, parsed.contract));
});


test('profile parser refusals disclose safe field pointers and corrective actions', () => {
  const { profile, manifest, contract } = setup(); const bad = { ...profile, workbook: { ...profile.workbook, header: ['synthetic-private-value'] } };
  assert.throws(() => checkProfile(bad, manifest, contract), error => error instanceof Error && /\/workbook\/header/.test(error.message) && /--check/.test(error.message) && !error.message.includes('synthetic-private-value'));
});

test('direct dispatch needs the explicit method review decision independently of complete parameter roles', () => {
  const { contract, manifest, profile: supplied } = setup();
  const profile = { ...supplied, allowed: supplied.allowed.map(v => ({ object: v.object, method: v.method, parameters: v.parameters })) };
  const draft = draftProfile({ ready: true, device_count: 2 }, manifest, contract, profile);
  const index = draft.allowed.findIndex(v => v.method === 'configure');
  assert.ok(index >= 0);
  assert.ok(draft.pending.some(p => p.pointer === `/allowed/${index}/reviewed` && p.missing.includes('方法') && p.next.includes('reviewed:true')));
  assert.ok(!Object.hasOwn(draft.allowed[index]!, 'reviewed'));
  const policy = DISPATCH.dispatches.find(row => row.requires_method_review)!;
  assert.deepEqual(draft.pending.find(p => p.pointer === `/allowed/${index}/reviewed`), { pointer: `/allowed/${index}/reviewed`, missing: policy.missing, next: policy.next });
  for (const reviewed of [false, 'true', 1]) {
    const pending = draftProfile({ ready: true, device_count: 2 }, manifest, contract, { ...profile, allowed: profile.allowed.map(v => ({ ...v, reviewed })) });
    assert.ok(pending.pending.some(p => p.pointer === `/allowed/${index}/reviewed`));
  }
  const reviewed = { ...profile, allowed: profile.allowed.map(v => ({ ...v, reviewed: true })) };
  const opened = draftProfile({ ready: true, device_count: 2 }, manifest, contract, reviewed);
  assert.equal((opened.allowed[index] as Record<string, unknown>).reviewed, true);
  assert.ok(!opened.pending.some(p => p.pointer === `/allowed/${index}/reviewed`));
  const parsed = parseRuntimeContract(contract); assert.ok(parsed.ok);
  assert.throws(() => checkCoverage(profile, parsed.contract), /reviewed/);
  assert.doesNotThrow(() => checkCoverage(reviewed, parsed.contract));
});

test('dispatch role coverage leaves unsupported actions unopened and rejects roles outside their dispatch table', () => {
  const original = runtimeDocument();
  const contract = signRuntime({ ...original, entries: original.entries.map(v => v.f === 'configure' ? { ...v, dispatch: 'cmd_primitive' } : v.f === 'shell' ? { ...v, dispatch: 'execute_registry' } : v) });
  const draft = draftProfile({ ready: true, device_count: 2 }, MANIFEST_DOC, contract);
  assert.ok(!draft.allowed.some(v => v.method === 'shell'));
  const unopened = draft.unopened.find((v: any) => v.method === 'shell') as any;
  assert.ok(unopened.parameters.every((p: any) => p.missing.includes('G') && p.next.includes('case-compile')));
  const decisions = { allowed: [{ object: 'widget-seat', method: 'configure', parameters: { line: 'literal_assertion' } }], unopened: [] };
  assert.throws(() => draftProfile({ ready: true, device_count: 2 }, MANIFEST_DOC, contract, decisions), /parameters\/line/);
  for (const row of DISPATCH.dispatches) {
    const candidate = signRuntime({ ...original, entries: original.entries.map(v => v.f === 'configure' ? { ...v, dispatch: row.dispatch } : v) });
    const generated = draftProfile({ ready: true, device_count: 2 }, MANIFEST_DOC, candidate);
    if (!row.roles.length) {
      const blocked = generated.unopened.find((v: any) => v.method === 'configure') as any;
      assert.ok(blocked.parameters.every((p: any) => p.missing === row.missing && p.next === row.next));
      assert.throws(() => draftProfile({ ready: true, device_count: 2 }, MANIFEST_DOC, candidate, { allowed: [{ object: 'widget-seat', method: 'configure', parameters: {}, reviewed: true }], unopened: [] }), /没有可核验/);
    } else for (const role of DISPATCH.dispatches.flatMap(v => v.roles)) {
      const chosen = { allowed: [{ object: 'widget-seat', method: 'configure', parameters: { line: role }, reviewed: true }], unopened: [] };
      if (row.roles.includes(role)) assert.doesNotThrow(() => draftProfile({ ready: true, device_count: 2 }, MANIFEST_DOC, candidate, chosen));
      else assert.throws(() => draftProfile({ ready: true, device_count: 2 }, MANIFEST_DOC, candidate, chosen), /parameters\/line/);
    }
  }
});

test('zero argument opening still requires reviewed true rather than an empty allowed entry', () => {
  const original = runtimeDocument();
  const contract = signRuntime({ ...original, entries: [...original.entries, { ...entry('widget-seat', 'snapshot'), dispatch: 'cmd_primitive' }] });
  const decisions = { allowed: [{ object: 'widget-seat', method: 'snapshot', parameters: {} }], unopened: [] };
  const draft = draftProfile({ ready: true, device_count: 2 }, MANIFEST_DOC, contract, decisions);
  const index = draft.allowed.findIndex(v => v.method === 'snapshot');
  assert.ok(draft.pending.some(p => p.pointer === `/allowed/${index}/reviewed`));
  const opened = draftProfile({ ready: true, device_count: 2 }, MANIFEST_DOC, contract, { ...decisions, allowed: decisions.allowed.map(v => ({ ...v, reviewed: true })) });
  assert.equal((opened.allowed[index] as Record<string, unknown>).reviewed, true);
});

test('optional parameter guidance names unsupplied and redacted roles have their own refusal', () => {
  const original = runtimeDocument();
  const contract = signRuntime({ ...original, entries: original.entries.map(v => v.f === 'shell' ? entry('widget-host', 'shell', [{ name: 'command', kind: 'positional_or_keyword', required: true, default: null }, { name: 'label', kind: 'positional_or_keyword', required: false, default: 'synthetic' }]) : v) });
  const draft = draftProfile({ ready: true, device_count: 2 }, MANIFEST_DOC, contract);
  assert.ok(draft.pending.some(p => p.pointer.endsWith('/parameters/label') && p.next.includes('unsupplied')));
  const { profile, contract: base, manifest } = setup();
  const allowed = profile.allowed.map(v => v.method === 'configure' ? { ...v, parameters: { ...v.parameters, auth_token: 'device_cli' } } : v);
  assert.throws(() => checkProfile({ ...profile, allowed }, manifest, base), /脱敏参数不能定角色.*删去.*--check/);
  assert.throws(() => draftProfile({ ready: true, device_count: 2 }, manifest, base, { ...profile, allowed }), /脱敏参数不能定角色.*删去/);
});
// Decision 119: runner options are typed roles the dispatch table does not list, so a typed entry's roles come from the contract.
test('a typed opening takes exactly the role the contract declares, an original-format one the dispatch table', () => {
  const contract = promptContract() as any; const parsed = parseRuntimeContract(contract); assert.ok(parsed.ok);
  const profile = { ...profileDocument(contract), unopened: [{ object: 'widget-seat', method: 'credential', parameters: [{ name: 'password', missing: '脱敏凭据', reason: '不能传入', next: '核对认证接入' }] }] } as any;
  profile.allowed[0].parameters.prompt = 'runner_option';
  checkCoverage(profile, parsed.contract, contract);
  assert.throws(() => checkCoverage(profile, parsed.contract), /角色不在该派发方式的包格式表中/);
  profile.allowed[0].parameters.prompt = 'device_cli';
  assert.throws(() => checkCoverage(profile, parsed.contract, contract), /\/allowed\/0\/parameters\/prompt 的角色不等于合约类型权限声明的角色/);
});
// Decision 119: opened case by case, a profile kept a typed runner option from the other objects of the same runner method.
test('the review list names typed options never supplied, one runner method opened unevenly and openings without types', () => {
  const untyped = reviewNotes(profileDocument(), runtimeDocument());
  assert.deepEqual(untyped.map(note => [note.kind, note.pointer]), [0, 1, 2, 3].map(i => ['untyped_allowed', `/allowed/${i}`]));
  const contract = promptContract() as any;
  contract.objects.push({ name: 'widget-seat-b', status: 'enabled' });
  contract.entries.push({ ...structuredClone(contract.entries.find((row: any) => row.e === 'widget-seat' && row.f === 'configure')), e: 'widget-seat-b' });
  const signed = signTypedRuntime(contract) as any; signed.contract_sha256 = runtimeDigest(signed);
  const profile = profileDocument(signed) as any;
  profile.allowed[0].parameters.prompt = 'runner_option';
  profile.allowed.push({ object: 'widget-seat-b', method: 'configure', parameters: { line: 'device_cli' }, unsupplied: ['prompt'], reviewed: true });
  const notes = reviewNotes(profile, signed);
  assert.deepEqual(notes.filter(note => note.kind !== 'untyped_allowed'), [
    { kind: 'typed_unsupplied', pointer: '/allowed/4/unsupplied/0', object: 'widget-seat-b', method: 'configure', parameter: 'prompt' },
    { kind: 'uneven_opening', pointer: '/allowed/0', object: 'widget-seat', method: 'configure', peers: ['/allowed/4'] },
    { kind: 'uneven_opening', pointer: '/allowed/4', object: 'widget-seat-b', method: 'configure', peers: ['/allowed/0'] },
  ]);
  profile.allowed[4] = { ...profile.allowed[4], parameters: { line: 'device_cli', prompt: 'runner_option' }, unsupplied: undefined };
  assert.deepEqual(reviewNotes(profile, signed).filter(note => note.kind !== 'untyped_allowed'), []);
  assert.deepEqual(reviewNotes(profile, { schema: 'runtime-contract@2' }), []);
});

const approved = { object: 'device0', method: 'table_cell', reviewed: true };
function cellInputs(change?: (entry: Record<string, any>) => void) {
  const f = cellFixture(), doc = structuredClone(f.contractDoc);
  const method = doc.entries.find((e: Record<string, unknown>) => e.f === approved.method);
  method.signature.parameters[0].kind = 'positional_or_keyword';
  method.cell_effect = { roles: ['cell_source','cell_selection'], budget: 256, device_calls: false,
    value_policy: { schema: 'ascii-cell-value@1', characters: 'abc.-0123456789', min_length: 1, max_length: 128 } };
  change?.(method);
  const contract = signTypedRuntime(doc), profile = structuredClone(f.profileDoc);
  profile.workbook.template = profileDocument(contract).workbook.template;
  profile.synthetic = false;
  profile.pending = [];
  profile.allowed = profile.allowed.filter((call: Record<string, unknown>) => call.method !== approved.method);
  profile.unopened = [{ object: approved.object, method: approved.method, parameters: [{ name: 'output', missing: '合成', reason: '合成', next: '合成' }] }];
  return { f, contract, profile };
}

test('a reviewed cell entry is proposed separately and only it moves from unopened to allowed', () => {
  const { f, contract, profile } = cellInputs();
  const original = structuredClone(profile);
  assert.deepEqual(cellProfile(profile, f.inventory, contract), { count: 1, allowed: 0, unopened: 1, unclassified: 0, candidate: null });
  for (const refused of [[], [approved, approved], [{ ...approved, reviewed: false }], [{ ...approved, method: 'command' }], [{ ...approved, object: 'other' }], [{ ...approved, parameters: {} }]]) {
    assert.throws(() => cellProfile(profile, f.inventory, contract, refused));
  }
  const { candidate } = cellProfile(profile, f.inventory, contract, [approved]);
  assert.ok(candidate);
  assert.deepEqual(candidate.unopened, []);
  assert.deepEqual(candidate.allowed.slice(0, -1), profile.allowed);
  assert.deepEqual(candidate.allowed.at(-1), f.profileDoc.allowed.at(-1));
  assert.deepEqual(profile, original);
  const check = (p: unknown) => checkContractShape(f.subject(cellPlan(), { contract, profile: p })).every(row => row.verdict === 'pass');
  assert.equal(check(profile), false);
  assert.equal(check(candidate), true);
});

test('approval cannot invent cell type, effect, or value authority', () => {
  for (const mutate of [
    (e: Record<string, any>) => { e.typed_authority.parameters.column.type = 'text'; },
    (e: Record<string, any>) => { e.typed_authority.parameters.output.role = 'cell_selection'; },
    (e: Record<string, any>) => { e.cell_effect.device_calls = true; },
    (e: Record<string, any>) => { delete e.cell_effect.value_policy; },
    (e: Record<string, any>) => { e.cell_effect.value_policy.min_length = 0; },
  ]) {
    const { f, contract, profile } = cellInputs(mutate);
    assert.equal(cellProfile(profile, f.inventory, contract).count, 0);
    assert.throws(() => cellProfile(profile, f.inventory, contract, [approved]));
  }
});

test('an older profile can keep both new selectors closed or approve just one, without modifying the input', () => {
  const { f, contract, profile } = cellInputs();
  const second = { ...approved, object: 'device1' };
  const doc = structuredClone(contract);
  doc.objects.push({ e: second.object, status: 'enabled' });
  doc.entries.push({ ...doc.entries.find((e: Record<string, unknown>) => e.f === second.method), e: second.object });
  doc.runtime.block_model.cell_methods.push({ object: second.object, method: second.method });
  doc.runtime.block_model.output_methods.push({ object: second.object, method: second.method, output: 'cell_text' });
  const both = signTypedRuntime(doc);
  profile.workbook.template = profileDocument(both).workbook.template;
  profile.seats.push({ object: second.object, device: 'dut1', ordinal: 1 });
  profile.unopened = [];
  const before = structuredClone(profile);
  assert.throws(() => checkProfile(profile, f.inventory, both));
  assert.deepEqual(cellProfile(profile, f.inventory, both), { count: 2, allowed: 0, unopened: 0, unclassified: 2, candidate: null });
  const { candidate } = cellProfile(profile, f.inventory, both, [second]);
  assert.ok(candidate);
  assert.deepEqual(profile, before);
  assert.deepEqual(candidate.allowed.slice(0, -1), profile.allowed);
  assert.deepEqual(candidate.allowed.at(-1), { ...f.profileDoc.allowed.at(-1), object: second.object });
  assert.equal(candidate.unopened.length, 1);
  assert.equal(candidate.unopened[0].object, approved.object);
  assert.deepEqual(cellProfile(candidate, f.inventory, both), { count: 1, allowed: 1, unopened: 1, unclassified: 0, candidate: null });
  assert.throws(() => cellProfile(candidate, f.inventory, both, [second]));
  const complete = cellProfile(candidate, f.inventory, both, [approved]);
  assert.ok(complete.candidate);
  assert.deepEqual(cellProfile(complete.candidate, f.inventory, both), { count: 0, allowed: 2, unopened: 0, unclassified: 0, candidate: null });
});

test('a selector migration does not fill non-selector, undeclared or unseated gaps or waive the existing review', () => {
  const { f, contract, profile } = cellInputs();
  profile.unopened = [];
  const incomplete = cellInputs(e => { delete e.cell_effect.value_policy; });
  for (const review of [undefined, [approved]]) {
    assert.throws(() => cellProfile({ ...profile, allowed: profile.allowed.slice(1) }, f.inventory, contract, review));
    assert.throws(() => cellProfile({ ...profile, pending: [{}] }, f.inventory, contract, review));
    assert.throws(() => cellProfile({ ...profile, seats: [] }, f.inventory, contract, review));
    assert.throws(() => cellProfile({ ...incomplete.profile, unopened: [] }, incomplete.f.inventory, incomplete.contract, review));
  }
});
