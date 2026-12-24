import assert from 'node:assert/strict';
import { test } from 'node:test';
import { authorRewritesOf, deliveryReport, loginsOfEnvironment, rewriteCounts, unsuccessfulReport, type CaseOutcome, type ReportInput } from './delivery.ts';
import { replyText } from '../tools/assemble-delivery.ts';

// A recomposition record in the shape the Hub binds to a plan run (recompose-record@2), with synthetic words: a step completed with its
// preparation, a step whose value the model changed, a step written in an equivalent form and a step left as the author wrote it. The real
// records of 2026-12-03 have this shape; 11 of their 190 adaptations change a value.
const ORIGINAL = '配置长度为 65 的合成名字', REWRITTEN = '配置长度为 64 的合成名字（原句 65，按手册上限改为 64）';
const MANUAL = 'tree:' + 'b'.repeat(64) + '/manual/names@' + 'c'.repeat(64);
const REASON = '手册写明名字不超过 64 个字符，被测对象和边界不变';
const SOURCE = (node: number) => 'src:' + 'a'.repeat(64) + '/kityminder@1/n/' + node;
const adaptation = (action: string, text: string, reason: string) => ({ action, adapted_text: text, commands: ['synthetic name "x"'], equivalence_reason: reason, equivalence_refs: [MANUAL], load_bearing: action === 'parameter_change', conditions: [] });
const record = (changed: Record<string, unknown> = adaptation('parameter_change', REWRITTEN, REASON + '（' + MANUAL + '）')) => ({
  schema: 'recompose-record@2',
  test_inputs: { actions: [
    { atom_id: 'a2', text: '合成功能已启用', quote_ref: SOURCE(1), parameter_bindings: [], adaptation: adaptation('structural_completion', '合成功能已启用：先执行 synthetic on', '补全让前置成立的命令') },
    { atom_id: 'a3', text: ORIGINAL, quote_ref: SOURCE(2), parameter_bindings: [], adaptation: changed },
    { atom_id: 'a4', text: '查看合成名字', quote_ref: SOURCE(3), parameter_bindings: [], adaptation: adaptation('equivalent_form', '执行 show synthetic name', '同一条命令的现行写法') },
    { atom_id: 'a5', text: '客户端查询', quote_ref: SOURCE(4), parameter_bindings: [] },
  ] },
});
const delivered: CaseOutcome = { autoid: 'a', status: 'accepted', history: [{ ordinal: 1, run: 'first', job: 'first', verdict: 'pass' }] };
const input = (over: Partial<ReportInput> = {}) => ({ name: 'synthetic', generatedAt: 'synthetic', build: null, assembly: { cases: [delivered], totals: { cases: 1 }, pass: { items: ['a'] }, unsuccessful: null }, notes: { cases: {} }, originals: { a: { title: '合成用例', lines: [] } }, excluded: [], files: { pass: { sha256: 'a'.repeat(64) }, unsuccessful: null }, logs: {}, ...over }) as unknown as ReportInput;

test('of the steps a recomposition adapted, only one whose value or wording was changed is a rewrite: the author\'s sentence, the rewritten step and the model\'s reason', () => {
  assert.deepEqual(authorRewritesOf(record()), [{ original: ORIGINAL, rewritten: REWRITTEN, reason: REASON + '（' + MANUAL + '）' }]);
  for (const none of [undefined, null, {}, { test_inputs: {} }, { test_inputs: { actions: [{ atom_id: 'a1', text: '没有改写的一步', parameter_bindings: [] }] } }]) assert.deepEqual(authorRewritesOf(none), []);
  // The rewritten sentence is optional in the record: the change is still listed, with the author's sentence and the reason.
  const { adapted_text: _, ...bare } = adaptation('parameter_change', REWRITTEN, REASON);
  assert.deepEqual(authorRewritesOf(record(bare)), [{ original: ORIGINAL, rewritten: '', reason: REASON }]);
});

test('a generated case with a rewritten step shows the author\'s sentence, the rewritten step and the reason in the report, and the reply counts it', () => {
  const rewrites = { a: authorRewritesOf(record()) };
  const report = deliveryReport(input({ rewrites }));
  for (const fact of [ORIGINAL, REWRITTEN, REASON]) assert.ok(report.includes(fact), fact + '\n' + report);
  assert.doesNotMatch(report, /tree:[a-f0-9]{64}/, 'the reference the model wrote into its reason is not shown to the user');
  assert.deepEqual(rewriteCounts(input({ rewrites })), { cases: 1, steps: 1 });
  const reply = replyText('/out', ['case.xlsx'], [delivered], input({ rewrites }));
  assert.ok(reply.split('\n').some((line) => line.includes('改写') && line.includes('1 条') && line.includes('1 处')), reply);
  // Nothing is said where no step was rewritten.
  assert.equal(deliveryReport(input({ rewrites: {} })), deliveryReport(input()));
  assert.ok(!deliveryReport(input()).includes('改写') && !replyText('/out', ['case.xlsx'], [delivered], input()).includes('改写'));
});

test('a case that failed on the devices lists its rewritten steps in both reports, so the failure is not read as a failure of the sentence the author wrote', () => {
  const failed: CaseOutcome = { autoid: 'a', status: 'failed', history: [{ ordinal: 1, run: 'first', job: 'first', verdict: 'fail' }] };
  const rewrites = { a: [...authorRewritesOf(record()), { original: '另一句合成原句', rewritten: '', reason: '合成理由' }] };
  const shared = input({ assembly: { cases: [failed], totals: { cases: 1 }, pass: null, unsuccessful: { items: ['a'], sources: { a: { plan_run: 'run_' + 'a'.repeat(26), run: 'first' } } } } as never, notes: { cases: { a: { judged: '合成说明', remedy: '合成下一步' } } }, files: { pass: null, unsuccessful: { sha256: 'b'.repeat(64) } }, rewrites });
  for (const text of [deliveryReport(shared), unsuccessfulReport(shared)]) for (const fact of [ORIGINAL, REWRITTEN, REASON, '另一句合成原句', '合成理由']) assert.ok(text.includes(fact), fact + '\n' + text);
  assert.deepEqual(rewriteCounts(shared), { cases: 1, steps: 2 });
});

test('a password of the author that a plan leaves to the executor is told in the report by its account, as an address that was replaced is; the password itself is not', () => {
  // The two forms of 2026-12-24: written with the password of the author the service answered 530, and without it the executor logged in.
  const said = { test_inputs: { actions: [{ atom_id: 'a1', text: '执行fetch "ftps://amy:sesame@192.0.2.8/b.txt -kv"' }, { atom_id: 'a2', text: '执行fetch "http://192.0.2.8/b.txt"' }] } };
  const plan = (command: string) => ({ items: [{ item: 'doc:1', slots: { plan: [{ data: { steps: [{ object: 'dut0', method: 'exec', args: [command], keywords: {} }] } }] } }] });
  const logins = (command: string): string[] => loginsOfEnvironment(said, plan(command), 'doc:1');
  assert.deepEqual([logins('fetch "ftps://amy@198.51.100.7:990/b.txt -kv"'), logins('fetch "ftps://198.51.100.7:990/b.txt -kv"')], [['amy'], ['amy']]);
  assert.deepEqual([logins('fetch "ftps://amy:sesame@198.51.100.7:990/b.txt -kv"'), logins('show widget'), loginsOfEnvironment(undefined, plan('x'), 'doc:1')], [[], [], []], 'the password is in the command, or the command is not in the plan');
  const report = deliveryReport(input({ logins: { a: ['amy'] } }));
  assert.ok(report.includes('作者写的账号 amy 的口令没有写入自动化用例') && !report.includes('sesame'), report);
  assert.deepEqual(rewriteCounts(input({ logins: { a: ['amy'] } })), { cases: 1, steps: 1 });
});
