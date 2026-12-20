// How many subagents work at once, in one place for the two tools that need it: pipeline.ts (the width of its work) and open-compile.ts (the size of a
// compile scope, which is the same number).
/**
 * How many subagents work at once. The compile has no number of its own (decision 265): it is the number of agents Circle runs at once for a
 * workflow, its setting CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS (1 to 256), which a tool inherits from the Circle that starts it, and where
 * that is not set Circle's default of 6 (WORKFLOW_AGENTS in Circle's workflows.ts). Circle bounds the agents itself and takes the same
 * setting, so the two agree; a Circle up to 1.24.0, whose default was 16 or two fewer than the processors, runs the 6 it is handed.
 */
export const CIRCLE_AGENTS_AT_ONCE = 6;
export function agentsAtOnce(env: Record<string, string | undefined> = process.env): number {
  const set = Number((env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS ?? '').trim() || Number.NaN);
  return Number.isInteger(set) && set > 0 && set <= 256 ? set : CIRCLE_AGENTS_AT_ONCE;
}
