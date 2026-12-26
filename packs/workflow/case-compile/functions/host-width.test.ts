import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOST_WIDTH_LINE, HOST_WIDTH_TEXT } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { hostShells, withHostWidth } from './host-width.ts';

const isShell = hostShells({ allowed: [{ object: 'host0', method: 'cmd', parameters: { line: 'host_shell' } }, { object: 'dut0', method: 'cmd_config', parameters: { line: 'device_line' } }] });
const plan = (data: Record<string, unknown>) => ({ item: 'doc:1', handling: 'handled', slots: { plan: [{ text: '合成计划', data }] } });
const call = (object: string, method: string, line: string, keywords: Record<string, unknown> = {}) => ({ object, method, args: [line], keywords });
const width = call('host0', 'cmd', HOST_WIDTH_LINE);

test('a plan lowered before the terminals of the test hosts were widened gets the call ahead of the first one to each, and its step numbers follow', () => {
  const steps = [call('dut0', 'cmd_config', 'widget on'), call('host0', 'cmd', 'dig a.example'), call('host0', 'cmd', 'dig b.example')];
  const flat = plan({ steps, blocks: [], expects: [{ text: 'on', after: 1 }, { text: 'a', after: 2 }, { text: 'b', after: 3 }], execution_requirements: [{ after: 3, criterion: 'x' }] });
  assert.deepEqual(withHostWidth(flat, isShell), plan({ steps: [steps[0], { ...width, description: HOST_WIDTH_TEXT }, steps[1], steps[2]], blocks: [], expects: [{ text: 'on', after: 1 }, { text: 'a', after: 3 }, { text: 'b', after: 4 }], execution_requirements: [{ after: 4, criterion: 'x' }] }));
  const block = (id: string, of: Record<string, unknown>) => ({ id, kind: 'OBSERVE_ASSERT', call: of });
  const blocks = [block('on', steps[0]!), block('q_width', steps[0]!), block('q', { ...steps[1]!, keywords: { context: 'host', timeout: 5 } }), block('r', steps[2]!)];
  assert.deepEqual(withHostWidth(plan({ blocks }), isShell), plan({ blocks: [blocks[0], blocks[1], { id: 'q_width_', kind: 'STEP', call: { ...width, keywords: { context: 'host' } }, description: HOST_WIDTH_TEXT }, blocks[2], blocks[3]] }));
  // In a plan of blocks a requirement names the block by its place among those that make a call.
  const configured = { id: 'c', kind: 'CONFIG' }, required = (after: number) => ({ blocks: [configured, ...blocks], execution_requirements: [{ after, criterion: 'x' }] });
  const moved = (after: number) => ((withHostWidth(plan(required(after)), isShell) as ReturnType<typeof plan>).slots.plan[0]!.data.execution_requirements as Array<{ after: number }>)[0]!.after;
  assert.deepEqual([1, 2, 3, 4].map(moved), [1, 2, 4, 5]);
  // Where an address of the case was replaced is said by position. A row that names no position is left as it is.
  const rebound = (...slots: string[]) => ({ receipt: 'rec:1', rebindings: slots.map((slot) => ({ slot, from: '192.0.2.1', to: '192.0.2.9' })) });
  const at = (value: unknown) => (value as ReturnType<typeof plan>).slots.plan[0]!.data.recomposition;
  assert.deepEqual(at(withHostWidth(plan({ steps, recomposition: rebound('/steps/0/args/0#0', '/steps/1/args/0#1', '/steps/2/args/0#0', '192.0.2.1') }), isShell)), rebound('/steps/0/args/0#0', '/steps/2/args/0#1', '/steps/3/args/0#0', '192.0.2.1'));
  assert.deepEqual(at(withHostWidth(plan({ blocks, recomposition: rebound('/blocks/2/call/args/0#0', '/blocks/3/call/args/0#0') }), isShell)), rebound('/blocks/3/call/args/0#0', '/blocks/4/call/args/0#0'));
  // One that has the call, one without a host, and a draft its writer wrote are what they were.
  for (const same of [withHostWidth(flat, isShell), plan({ steps: [steps[0]], expects: [] }), { schema: 'plan-ir@1', steps }]) assert.equal(withHostWidth(same, isShell), same);
});
