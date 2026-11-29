import type { CallLogLine } from '../records/api.ts';
import type { TraceNode } from '../telemetry/api.ts';
import { observabilityBundle } from './bundled-skills.ts';

export const observabilitySkill = observabilityBundle.summary;
export const observabilitySkillFile = observabilityBundle.readFile;

export function observedCall(line: CallLogLine) {
  const { at, user, session, tool, run, trace_id, span_id, call_result, error_code, acceptance, duration_ms } = line;
  return { at, user, session, tool, run, trace_id, span_id, call_result, error_code, acceptance, duration_ms };
}

export function observedStep(node: TraceNode): ObservedStep {
  return { ...stepFields(node), children: node.children.map(observedStep) };
}

type ObservedStep = ReturnType<typeof stepFields> & { children: ObservedStep[] };

function stepFields(node: TraceNode) {
  const { span_id, parent_span_id, is_root, name, type, started_at, ended_at, duration_ms, level, user_id, session_id, run_id,
    client_name, client_version, client_platform, release, environment, usage } = node;
  return { span_id, parent_span_id, is_root, name, type, started_at, ended_at, duration_ms, level, user_id, session_id, run_id,
    client_name, client_version, client_platform, release, environment, usage };
}
