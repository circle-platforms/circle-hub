import { createHash } from 'node:crypto';
import { bindArguments } from './binding.ts';
import { contextName, sameContext, validContext, type ExecutionContext, type AuthoredContext } from './execution-context.ts';
import type { AllowedCall, RuntimeProfile } from './profile.ts';
import { listed, shownValue } from './refusal-form.ts';
import { runtimeMethod, type RuntimeContract } from './runtime-contract.ts';
import type { PlanStep } from './slots.ts';
import { isRecord } from './text.ts';
import type { AuthorityGap } from './typed-authority.ts';
import type { ReadExecution } from './workbook.ts';

export interface ManagedSession extends ExecutionContext { id: string; object: string; method: string }

export function managedSession(profile: { execution_contexts?: readonly ManagedSession[] }, object: string, method: string, context: unknown): ManagedSession | undefined {
  return profile.execution_contexts?.find(row => row.object === object && row.method === method && row.id === context);
}

// The accepted recomposition supplies a cited interpretation only for a case without an explicit declaration.
export function requiredContext(authored: unknown, recomposition: unknown): ExecutionContext | null | undefined {
  const record = isRecord(recomposition) ? recomposition.record : undefined;
  const claim = isRecord(record) ? record.execution_context : undefined;
  if (authored !== undefined) return claim === undefined && validContext(authored) ? authored : null;
  if (claim === undefined) return undefined;
  if (!isRecord(claim) || !Number.isSafeInteger(claim.depth) || Number(claim.depth) < 0 || typeof claim.quote !== 'string' || !claim.quote) return null;
  const selected = { segment: claim.segment, identity: claim.identity };
  return validContext(selected) ? selected : null;
}

// Both the generator and the independent merge use the context verified by commands_known, including late recompositions.
export function verifiedContext(authored: unknown, approved: unknown): AuthoredContext {
  if (authored === undefined && approved === undefined) return {};
  if (!validContext(approved) || (authored !== undefined && (!validContext(authored) || !sameContext(authored, approved)))) return { execution_context: null };
  return { execution_context: approved };
}

export function executionContextGaps(profile: RuntimeProfile, steps: readonly PlanStep[], required: ExecutionContext | null | undefined): AuthorityGap[] {
  const missing = (message: string): AuthorityGap[] => [{ document: 'profile', pointer: '/execution_contexts', message, verdict: 'inconc' }];
  if (required !== undefined && !validContext(required)) return missing('the execution context of the test case is incomplete or in conflict');
  const choices = required && profile.execution_contexts?.filter(row => sameContext(row, required));
  if (required && !choices?.length) return missing('the runtime profile declares no managed session whose segment and identity match the test case');
  const gaps: AuthorityGap[] = [];
  let execution = false;
  for (const [i, step] of steps.entries()) {
    const call = profile.allowed.find(row => row.object === step.object && row.method === step.method);
    if (!call || !Object.values(call.parameters).includes('device_cli')) continue;
    if (!step.cleanup) execution = true;
    const managed = call.parameters.context === 'execution_context';
    if (!required && !managed) continue;
    if (!required) return missing('a managed session is used, but the test case has no execution-context declaration and no checked recomposition basis for one');
    const context = managed ? step.keywords.context : undefined;
    const session = managed && managedSession(profile, step.object, step.method, context);
    if (session && sameContext(session, required)) continue;
    const allowed = (choices ?? []).map(s => `${s.object}.${s.method} context=${s.id}`);
    gaps.push({ document: 'profile', pointer: `/steps/${i}/${managed ? 'keywords/context' : 'method'}`, verdict: 'fail',
      message: `the execution context does not match: received ${step.object}.${step.method}${managed ? ' context=' + shownValue(context) : ''}, allowed ${listed(allowed)}` });
  }
  if (required && !execution) return missing('the plan has no device command that runs under that execution context');
  return gaps;
}

export interface ContextProof extends ExecutionContext {
  row: number; object: string; method: string; context: string; command_sha256: string; input_register?: string;
}

// Bind the decoded command bytes, never the G cell's quoting or a guessed expansion of a register.
export function executionContextProof(profile: RuntimeProfile, contract: RuntimeContract, row: ReadExecution): ContextProof | null {
  const session = managedSession(profile, row.object, row.method, row.keywords.context);
  const entry = runtimeMethod(contract, row.object, row.method);
  if (!session || !entry?.authority) return null;
  const commands = bindArguments(entry, row, '').values.filter(v => entry.authority?.parameters[v.name]?.role === 'device_cli');
  if (commands.length !== 1 || typeof commands[0].value !== 'string') return null;
  return {
    row: row.row, object: row.object, method: row.method, context: session.id, segment: session.segment, identity: session.identity,
    command_sha256: createHash('sha256').update(commands[0].value).digest('hex'), ...(row.i ? { input_register: row.i } : {}),
  };
}

// A method is eligible only when the original signature requires the keyword and the typed contract closes its domain.
export function readManagedSessions(input: unknown, contract: RuntimeContract, allowed: readonly AllowedCall[], issue: (pointer: string, message: string) => void): ManagedSession[] {
  const sessions: ManagedSession[] = [];
  if (input === undefined) return sessions;
  if (!Array.isArray(input)) { issue('/execution_contexts', '执行上下文须为列表'); return sessions; }
  for (const [index, raw] of input.entries()) {
    const at = `/execution_contexts/${index}`;
    if (!isRecord(raw) || Object.keys(raw).length !== 5 || !contextName(raw.id) || !contextName(raw.object) || !contextName(raw.method) || !contextName(raw.segment) || !contextName(raw.identity)) {
      issue(at, '执行上下文仅含 id、object、method、segment、identity 五个非空单行标识'); continue;
    }
    const { id, object, method, segment, identity } = raw;
    const call = allowed.find(row => row.object === object && row.method === method);
    const entry = runtimeMethod(contract, object, method);
    const context = entry?.authority?.parameters.context;
    const commands = entry?.parameters.filter(p => entry.authority?.parameters[p.name]?.role === 'device_cli') ?? [];
    if (!call || !entry || !entry.parameters.some(p => p.name === 'context' && p.kind === 'keyword_only' && p.required && !p.redacted) ||
        context?.role !== 'execution_context' || call.parameters.context !== context.role || context.type.declaration.catalog_type !== 'enum' ||
        !context.type.values?.includes(id) || commands.length !== 1 || !commands[0].required || commands[0].redacted || call.parameters[commands[0].name] !== 'device_cli') {
      issue(at, '执行上下文需要启用的设备方法、唯一必填设备命令和枚举包含该 id 的必填关键字 context（角色 execution_context）'); continue;
    }
    const row = { id, object, method, segment, identity };
    if (sessions.some(s => s.object === object && s.method === method && (s.id === id || sameContext(s, row)))) {
      issue(at, '同一对象方法的上下文标识与分区身份组合须一一对应'); continue;
    }
    sessions.push(row);
  }
  return sessions;
}
