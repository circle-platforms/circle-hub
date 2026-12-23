// The task of a writer made from a brief and what a test gives beside it, with a device, a test host and a wait among the calls.
import { commandPath, type BriefKnowledge, type CompileBriefV1 } from '../functions/authoring-brief.ts';
import type { AllowedCall } from '../functions/profile.ts';
import { renderWriterTask, type WriterTaskInput } from '../functions/writer-task.ts';

export const CALLS: AllowedCall[] = [
  { object: 'SEAT_0', method: 'cmd_enable', parameters: { cmd: 'device_cli', timeout: 'runner_option' } }, { object: 'SEAT_0', method: 'cmd_config', parameters: { cmd: 'device_cli' } },
  { object: 'SEAT_0', method: 'cmd_seg_config', parameters: { cmd: 'device_cli' } }, { object: 'SEAT_0', method: 'table_cell', parameters: { output: 'cell_source' } },
  { object: 'host1', method: 'cmd', parameters: { cmd: 'host_shell' } }, { object: 'host2', method: 'cmd', parameters: { cmd: 'host_shell' } },
  { object: 'time', method: 'sleep', parameters: { seconds: 'wait' } }, { object: 'check_point', method: 'found', parameters: { expect: 'literal_assertion' } },
];

export function writerTask(more: Partial<WriterTaskInput> & { brief?: CompileBriefV1 | null; knowledge?: BriefKnowledge | null } = {}): string {
  const brief = more.brief ?? null, knowledge = more.knowledge ?? null;
  return renderWriterTask({
    autoid: '990000000000000401', item: 'doc:01', path: ['文档', '部件', '查看状态'], atoms: brief?.materials.original_case.atoms ?? [{ atom_id: 'a1', kind: 'action', text: '查看部件' }, { atom_id: 'a2', kind: 'expectation', text: '状态为启用' }],
    round: 1, limit: 3, out: 'cases/01/plan/01.json', held: null, rulings: [], brief, knowledge, carried: brief?.materials.original_case.recomposition.adaptation_parts ?? [], rounds: [], logs: [], sessions: {}, unrecorded: null, specifications: [], reads: { python: [], environment: [] },
    calls: CALLS, checks: null, references: [], tools: { check: 'node check-plan.ts --file 01.json', command: 'node cmd-lookup.ts --run run', contract: 'node contract-lookup.ts --run run' }, workDir: '/work', scope: '全部用例。', lines: [], ...more,
  }, (line) => (knowledge === null ? null : commandPath(knowledge, line)));
}
