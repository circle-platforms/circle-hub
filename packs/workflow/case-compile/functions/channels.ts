import { planCommands } from './plan-commands.ts';
import { readSlots, type PlanSlots } from './slots.ts';
import { isRecord } from './text.ts';
import { caseProfile, readCommandPolicy, volumeOrder as lastCases, type CaseProfile, type CommandPolicy } from './generated/skills/command-tools/command-check/command-policy.ts';
import type { RuntimeContract } from './runtime-contract.ts';
import type { RuntimeProfile } from './profile.ts';
import type { VerifiedScope } from './partition-route.ts';

export interface VolumeCase { slots: unknown; fields: { autoid: string; title?: string; command_catalog?: unknown; execution_context?: VerifiedScope | null }; contract: RuntimeContract; profile: RuntimeProfile }
export function policyIn(catalog: unknown): CommandPolicy | null { return readCommandPolicy(isRecord(catalog) ? catalog.policy : undefined); }
const declares = (policy: CommandPolicy | null): policy is CommandPolicy => !!policy && (policy.persistence_channels?.length ?? 0) > 0;
const nowhere = (): CaseProfile => ({ channels: [] });
export function planProfile(contract: RuntimeContract, profile: RuntimeProfile, slots: PlanSlots, catalog: unknown, executionContext?: VerifiedScope | null): CaseProfile {
  const policy = policyIn(catalog);
  if (!declares(policy)) return nowhere();
  return caseProfile(policy, [...planCommands(contract, profile, slots, catalog, executionContext).byPointer.values()].map(({ line, identity }) => ({ ...identity, line })));
}
function profileOf(input: VolumeCase): CaseProfile {
  const read = readSlots(input.slots);
  return read.ok ? planProfile(input.contract, input.profile, read.slots, input.fields.command_catalog, input.fields.execution_context) : nowhere();
}

export interface MovedCase { autoid: string; channels: CaseProfile['channels'] }
export function volumeOrder<T extends VolumeCase>(inputs: readonly T[]): { ordered: T[]; moved: MovedCase[] } {
  const { ordered, moved } = lastCases(inputs.map((input) => ({ input, profile: profileOf(input) })));
  return { ordered: ordered.map((row) => row.input), moved: moved.map((row) => ({ autoid: row.input.fields.autoid, channels: row.profile.channels })) };
}
export function movedText(moved: readonly MovedCase[], titles: ReadonlyMap<string, string> = new Map()): string {
  if (!moved.length) return '';
  const named = moved.map((row) => `${row.autoid}${titles.get(row.autoid) ? ` ${titles.get(row.autoid)}` : ''}`);
  return `测试用例 ${named.join('、')} 的命令会留下用例结束后仍未清除的配置，已在自动化用例 Excel 中排到最后。决定者程序。`;
}
