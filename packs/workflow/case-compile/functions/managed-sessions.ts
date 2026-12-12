import { contextName, sameContext, type ExecutionContext } from './execution-context.ts';
import type { AllowedCall } from './profile.ts';
import { runtimeMethod, type RuntimeContract } from './runtime-contract.ts';
import { isRecord } from './text.ts';

export interface ManagedSession extends ExecutionContext { id: string; object: string; method: string }

export function managedSession(profile: { execution_contexts?: readonly ManagedSession[] }, object: string, method: string, context: unknown): ManagedSession | undefined {
  return profile.execution_contexts?.find(row => row.object === object && row.method === method && row.id === context);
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
