import assert from 'node:assert/strict';
import test from 'node:test';
import type { BriefKnowledge, BriefPolicy } from './authoring-brief.ts';
import type { CaseRun } from './device-runs.ts';
import { chance, kindCommandLines, kindCommands } from './kind-commands.ts';

const node = (path: string, children: string[]) => [path, { path, children: children.map((name) => ({ name, path: `${path}/${name}` })), entries: children.length ? [] : [{ statement: '', reference: '' }] }] as const;
const KNOWLEDGE = { root: 't', nodes: new Map([node('/commands', ['show', 'widget']), node('/commands/show', ['widget']), node('/commands/show/widget', []), node('/commands/widget', ['rule', 'relay', 'pool']), node('/commands/widget/rule', []), node('/commands/widget/relay', ['on']), node('/commands/widget/relay/on', []), node('/commands/widget/pool', [])]), lines: new Map() } as unknown as BriefKnowledge;
const POLICY = { inverse_rules: [], inverse_alternatives: [], read_only: ['/commands/show'] } as BriefPolicy;
const run = (id: string, verdict: string, sent: string[], round = 1): CaseRun => ({ case: id, round, verdict, returns: `r${round}/returns-1`, plan: `r${round}/plans-1/${id}.json`, log: '', steps: [], sent });
const many = (n: number, id: string, verdict: string, sent: string[]): CaseRun[] => Array.from({ length: n }, (_, i) => run(id + i, verdict, sent));
const FIFTH = ['widget rule "r1" 5 *.example', 'show widget'], RELAYED = ['widget relay on', ...FIFTH, 'widget pool p1'];
const found = (runs: CaseRun[], own = 'f0', authored = ['widget rule r1 5 *.example，查询一次']) => kindCommands(runs, own, { authored, knowledge: KNOWLEDGE, policy: POLICY });

test('a command that the cases of its kind passed with and the last plan of a failed case did not send is named, with the counts of both, the value that makes the kind, and the plans that passed', () => {
  // The rule has other values too, and cases with those pass without the command.
  const runs = [...many(9, 'f', 'fail', [...FIFTH, 'widget pool p1']), ...many(6, 'p', 'pass', RELAYED), ...many(1, 'q', 'fail', RELAYED), ...many(20, 'o', 'pass', ['widget rule "r1" 1 *.example', 'widget pool p1'])];
  const [one, ...others] = found(runs);
  assert.deepEqual([one, others], [{ command: 'widget relay on', kind: { command: 'widget rule', value: { at: 2, text: '5' } }, sent: { passed: 6, of: 7 }, not_sent: { passed: 0, of: 9 }, passed: many(6, 'p', 'pass', []).map((r) => ({ case: r.case, plan: r.plan })) }, []]);
  const lines = kindCommandLines([one!]);
  assert.match(lines[2]!, /^- `widget relay on`: of the cases with `widget rule` whose value 2 is `5`, 6 of 7 passed with it and 0 of 9 without it\.$/);
  assert.equal(lines.filter((line) => line.includes('passed with it: case p')).length, 3);
});

test('nothing is said where it would tell the reader nothing: no case of the kind passed, the last plan sent the command, the case passed, or the author names no command', () => {
  const failed = many(9, 'f', 'fail', FIFTH), passed = many(6, 'p', 'pass', RELAYED);
  assert.equal(found([...failed, ...passed]).length, 2, 'the two commands the plans that passed have more');
  assert.deepEqual(found([...failed, ...many(6, 'p', 'fail', RELAYED)]), []);
  assert.deepEqual(found([run('f0', 'fail', RELAYED, 2), ...failed, ...passed]), []);
  assert.deepEqual(found([run('f0', 'pass', FIFTH, 2), ...failed, ...passed]), []);
  assert.deepEqual(found([...failed, ...passed], 'f0', ['查询一次，应答正确']), []);
  assert.deepEqual(kindCommandLines([]), []);
});

test('a difference that chance may have made is not said, a case counts once however often it ran, and a verdict that is neither pass nor fail counts nowhere', () => {
  assert.deepEqual(found([...many(3, 'f', 'fail', FIFTH), ...many(3, 'p', 'pass', RELAYED)]), [], 'three and three: one in twenty');
  const again = Array.from({ length: 30 }, (_, i) => run('f0', 'fail', FIFTH, 40 - i));
  assert.deepEqual(found([...again, ...many(3, 'p', 'pass', RELAYED)]), []);
  assert.deepEqual(found([...many(9, 'f', 'fail', FIFTH), ...many(9, 'p', 'inconc', RELAYED)]), []);
  assert.ok(Math.abs(chance({ passed: 3, of: 4 }, { passed: 1, of: 4 }) - 17 / 70) < 1e-12);
});
