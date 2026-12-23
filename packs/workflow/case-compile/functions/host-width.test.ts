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
  // One that has the call, one without a host, and a draft its writer wrote are what they were.
  for (const same of [withHostWidth(flat, isShell), plan({ steps: [steps[0]], expects: [] }), { schema: 'plan-ir@1', steps }]) assert.equal(withHostWidth(same, isShell), same);
});
