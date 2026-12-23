// The program widens the terminal of a test host ahead of the first command a case has for it (command-tools, host-file.ts), when it lowers what a writer wrote. A
// plan that an earlier version lowered does not have that call: carried into a new run as it is, its commands of a certain length would lose their reply again,
// and every reading after them on that host would be one command late. Here such a plan gets the call.
import { HOST_WIDTH_LINE, HOST_WIDTH_TEXT } from './generated/skills/command-tools/plan-lowering/host-file.ts';
import { isRecord } from './text.ts';

type Row = Record<string, unknown>;
export type IsShell = (object: string, method: string) => boolean;
export const hostShells = (profile: { allowed: ReadonlyArray<{ object: string; method: string; parameters?: Readonly<Record<string, unknown>> }> }): IsShell =>
  (object, method) => Object.values(profile.allowed.find((call) => call.object === object && call.method === method)?.parameters ?? {}).includes('host_shell');

/** A finished plan with the call ahead of the first one to each shell of a test host that has none; the same value where nothing is missing. */
export function withHostWidth(plan: unknown, isShell: IsShell): unknown {
  if (!isRecord(plan) || !isRecord(plan.slots) || !Array.isArray(plan.slots.plan) || !isRecord(plan.slots.plan[0]) || !isRecord(plan.slots.plan[0].data)) return plan;
  const claim = plan.slots.plan[0], data = claim.data as Row, seen = new Set<string>();
  const ahead = (call: unknown): Row | null => {
    if (!isRecord(call) || typeof call.object !== 'string' || typeof call.method !== 'string' || seen.has(`${call.object}.${call.method}`) || !isShell(call.object, call.method)) return null;
    seen.add(`${call.object}.${call.method}`);
    if (Array.isArray(call.args) && call.args[0] === HOST_WIDTH_LINE) return null;
    return { object: call.object, method: call.method, args: [HOST_WIDTH_LINE], keywords: isRecord(call.keywords) && call.keywords.context !== undefined ? { context: call.keywords.context } : {} };
  };
  const rows = (value: unknown): Row[] => (Array.isArray(value) ? value as Row[] : []), ids = new Set(rows(data.blocks).map((block) => block.id));
  const named = (id: string): string => { let name = id; while (ids.has(name)) name += '_'; ids.add(name); return name; };
  const blocks = rows(data.blocks).flatMap((block) => { const call = ahead(block.call); return call ? [{ id: named(`${String(block.id)}_width`), kind: 'STEP', call, description: HOST_WIDTH_TEXT }, block] : [block]; });
  // A plan of steps says by number after which step it reads: the numbers count the added calls too.
  const now: number[] = [];
  const steps = rows(data.steps).flatMap((step) => { const call = ahead(step); now.push((now.at(-1) ?? 0) + (call ? 2 : 1)); return call ? [{ ...call, description: HOST_WIDTH_TEXT }, step] : [step]; });
  if (blocks.length === rows(data.blocks).length && steps.length === rows(data.steps).length) return plan;
  const moved = (list: unknown): Row[] => rows(list).map((row) => (typeof row.after === 'number' ? { ...row, after: now[row.after - 1] ?? row.after } : row));
  const widened = { ...data, ...(data.blocks === undefined ? {} : { blocks }), ...(data.steps === undefined ? {} : { steps }), ...(data.expects === undefined ? {} : { expects: moved(data.expects) }), ...(data.execution_requirements === undefined ? {} : { execution_requirements: moved(data.execution_requirements) }) };
  return { ...plan, slots: { ...plan.slots, plan: [{ ...claim, data: widened }, ...plan.slots.plan.slice(1)] } };
}
