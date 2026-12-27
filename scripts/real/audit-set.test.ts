import '../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { due, main, outcome, reportLines, staleCopies, tally, type Audit, type Label, type Results } from './audit-set.ts';

const audit = (id: string, n: number, back: boolean, why = 'r'): Audit => ({ id, n, given_sha256: '0'.repeat(64), back, why, seconds: 60 });
const labels: Record<string, Label> = { f1: { group: '合成一', truth: 'fault' }, f2: { group: '合成一', truth: 'fault' }, s1: { group: '合成二', truth: 'sound' }, s2: { group: '合成二', truth: 'sound' }, d1: { group: '合成二', truth: 'disputed', why: '合成' } };

test('a plan goes back when two auditors refuse it, and one that releases it lets it go', () => {
  const audits = [audit('f1', 1, true), audit('f1', 2, true), audit('f2', 1, true), audit('f2', 2, false), audit('s1', 1, false), audit('s2', 1, true)];
  assert.deepEqual(['f1', 'f2', 's1', 's2', 'd1'].map((id) => outcome(audits, id)), ['back', 'released', 'released', 'open', 'open']);
  assert.equal(outcome([audit('s1', 3, true), audit('s1', 4, true)], 's1'), 'open', 'audits beyond the two decide nothing');
});

test('the second auditor of a refused plan comes first, and one of a released plan only where the share of single auditors is wanted', () => {
  const audits = [audit('f1', 1, true), audit('s1', 1, false), audit('f2', 1, true), audit('f2', 2, true)], ids = Object.keys(labels);
  assert.deepEqual(due(ids, audits, false), [{ id: 'f1', n: 2 }, { id: 's2', n: 1 }, { id: 'd1', n: 1 }]);
  assert.deepEqual(due(ids, audits, true), [{ id: 'f1', n: 2 }, { id: 's2', n: 1 }, { id: 'd1', n: 1 }, { id: 's1', n: 2 }]);
});

test('the report counts plans and single auditors, gives the words of the auditors where they and the label differ, and names what differs from another text', () => {
  const results = (audits: Audit[], pack: string): Results => ({ schema: 'audit-set-results@1', pack, commit: 'abc', model: 'synthetic-model', audits });
  const now = results([audit('f1', 1, true), audit('f1', 2, true), audit('f2', 1, false, '漏看的话'), audit('s1', 1, true, '误退的话'), audit('s1', 2, true, '也是误退'), audit('s2', 1, false), audit('d1', 1, true), audit('d1', 2, true)], 'case-fidelity@2');
  const before = results([audit('f1', 1, false), audit('f2', 1, false), audit('s1', 1, false), audit('s2', 1, false)], 'case-fidelity@1');
  assert.deepEqual(tally(labels, now.audits).map((row) => [row.group, row.truth, row.back, row.released, row.refused, row.audits]), [['合成一', 'fault', ['f1'], ['f2'], 2, 3], ['合成二', 'sound', ['s1'], ['s2'], 2, 3], ['合成二', 'disputed', ['d1'], [], 2, 2]]);
  const lines = reportLines(labels, now, before), said = lines.join('\n');
  assert.match(said, /有毛病的自动化用例：退回 1 份，放行 1 份，没有判完 0 份。单个审核子代理退回 2\/3 次。/);
  assert.match(said, /没有毛病的自动化用例：误退 1 份，放行 1 份，没有判完 0 份。单个审核子代理误退 2\/3 次。/);
  assert.match(said, /结果不同的 2 份：\n {2}f1（有毛病）：以前放行，现在退回\n {2}s1（没有毛病）：以前放行，现在退回/);
  for (const words of ['f2 第 1 位（放行）：漏看的话', 's1 第 1 位（退回）：误退的话', 's1 第 2 位（退回）：也是误退']) assert.ok(said.includes(words), words);
  assert.ok(!said.includes('d1 第'), 'a disputed label is no error of an auditor');
});

test('a measurement stops before its first audit where it would measure something else, or in a wrong place', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'audit-set-')), user = process.env.HOME, said: string[] = [];
  t.after(() => { process.env.HOME = user; rmSync(base, { recursive: true, force: true }); });
  const put = (path: string, value: unknown): void => { mkdirSync(dirname(join(base, path)), { recursive: true }); writeFileSync(join(base, path), typeof value === 'string' ? value : JSON.stringify(value)); };
  const plan = { steps: [{ object: 'dut0', method: 'cmd', args: ['show service'], keywords: {}, author_step_refs: ['1'] }], expects: [{ text: 'normal', after: 1 }] };
  put('set/labels.json', { s1: { group: '合成', truth: 'sound' } }); put('set/plans/s1.json', { item: 'doc:1', record: { intent: '合成用例', author_steps: ['查看服务'], expectations: ['状态正常'] }, plan, fields: {}, run_groups: [] });
  put('circle/runtime/node', ''); put('circle/app/dist/cli.js', ''); put('home/settings.json', {}); put('hub/settings.json', { mcpServers: { hub: {} } }); put('user/.circle/settings.json', {}); symlinkSync(join(base, 'user/.circle'), join(base, 'link'));
  put('kept/results.json', { schema: 'audit-set-results@1', pack: 'case-fidelity@0', commit: 'abc', model: 'synthetic-model', audits: [audit('s1', 1, false)] });
  process.env.HOME = join(base, 'user');
  t.mock.method(console, 'error', (line: string) => { said.push(line); });
  const run = async (more: Record<string, string>): Promise<string> => {
    const options = { set: join(base, 'set'), out: join(base, 'out'), circle: join(base, 'circle'), home: join(base, 'home'), model: 'synthetic-model', ...more };
    assert.equal(await main(['run', ...Object.entries(options).flatMap(([name, value]) => [`--${name}`, value])]), 1);
    return said.pop()!;
  };
  assert.match(await run({ only: 's1,s2' }), /没有 --only 写的这些编号：s2/);
  assert.match(await run({ circle: join(base, 'none') }), /--circle 里没有 runtime\/node 或 app\/dist\/cli\.js/);
  for (const home of ['user/.circle', 'link']) assert.match(await run({ home: join(base, home) }), /--home 不能是您自己的 Circle 目录/, home);
  assert.match(await run({ home: join(base, 'hub') }), /配置了 MCP 服务端（hub）/);
  assert.match(await run({ out: join(base, 'kept') }), /有 1 次审核读的不是现在的审核文字/);
  assert.match(await run({ out: join(base, 'kept'), model: 'another-model' }), /是模型 synthetic-model 的结果/);
});

test('a text of the audit that was changed in one of its two places is found out', () => {
  const base = mkdtempSync(join(tmpdir(), 'audit-set-')), [texts, embedded] = ['packs/skill/case-fidelity/functions/modules/fidelity-audit', 'packs/workflow/case-compile/functions/generated/skills/case-fidelity/fidelity-audit'].map((path) => join(base, path)) as [string, string];
  try {
    for (const folder of [texts, embedded]) { mkdirSync(folder, { recursive: true }); for (const name of ['core.ts', 'index.ts']) writeFileSync(join(folder, name), 'the text before'); }
    assert.deepEqual(staleCopies(base), []);
    writeFileSync(join(texts, 'core.ts'), 'the new text');
    assert.deepEqual(staleCopies(base), ['core.ts']);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
