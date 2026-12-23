import { withoutPacked } from './failure-packet.ts';
import { isRecord } from './text.ts';

const WORD = /^[A-Za-z][A-Za-z0-9_-]*$/;

export function commandWords(line: string): string[] {
  const words: string[] = [];
  for (const token of line.trim().split(/\s+/)) { if (!WORD.test(token)) break; words.push(token); }
  return words;
}

function shapesOf(line: string): string[] {
  const words = commandWords(line);
  return words.length >= 2 ? [words.slice(0, 3).join(' ')] : [];
}

/** What a case needs: the commands its brief cites (their words, as the brief writer hands them over beside the brief) and the prerequisite lines of its recomposition record. */
export function neededShapes(cited: readonly string[], record: unknown): Set<string> {
  const lines: string[] = [...cited];
  const states = isRecord(record) && isRecord(record.record) && Array.isArray(record.record.preconditions) ? record.record.preconditions : [];
  for (const state of states.flatMap(row => isRecord(row) && Array.isArray(row.parts) ? row.parts : [row])) {
    if (!isRecord(state)) continue;
    if (Array.isArray(state.prerequisites)) for (const item of state.prerequisites) if (typeof item === 'string') lines.push(item);
    if (Array.isArray(state.source_refs)) for (const item of state.source_refs) if (typeof item === 'string') lines.push(item);
  }
  return new Set(lines.flatMap(shapesOf));
}

export function planCommandLines(plan: unknown): string[] {
  const claim = isRecord(plan) && isRecord(plan.slots) ? (Array.isArray(plan.slots.plan) ? plan.slots.plan[0] : plan.slots.plan) : null;
  const data = isRecord(claim) && isRecord(claim.data) ? claim.data : {};
  const calls = [...(Array.isArray(data.steps) ? data.steps : []), ...(Array.isArray(data.blocks) ? data.blocks.map((block) => (isRecord(block) ? block.call : null)) : [])];
  return calls.flatMap((call) => (isRecord(call) && Array.isArray(call.args) ? call.args.filter((value): value is string => typeof value === 'string') : []));
}

const CALL = ['object', 'method', 'args', 'keywords', 'file', 'cleanup'], CHECK = ['id', 'output', 'after', 'op', 'text', 'literal', 'count', 'register', 'comparison'], SCRIPT = ['name', 'program'];
const BLOCK = ['id', 'kind', 'output', 'register', 'input_register', 'from', 'for', 'expected_from', 'left', 'right', 'relation', 'op', 'table', 'column', 'select', 'cleanup'];
const picked = (value: unknown, keys: readonly string[]): Record<string, unknown> => (isRecord(value) ? Object.fromEntries(keys.flatMap((key) => (value[key] === undefined ? [] : [[key, value[key]]]))) : {});
const callOf = (value: unknown): Record<string, unknown> => { const call = picked(value, CALL); return Array.isArray(call.args) ? { ...call, args: call.args.map((arg) => (typeof arg === 'string' ? withoutPacked(arg) : arg)) } : call; };

/**
 * What a run on the device has proved of a plan: what was sent and what was checked. The sentences of its writer are not in it: one of them gave a limit of the manual to the wrong command,
 * and the plan carried it, as one that had passed, to 12 of 21 writers. A line holds one step or one check, so that a writer reads it as it is.
 */
export function provedPlan(plan: unknown): string {
  const claim = isRecord(plan) && isRecord(plan.slots) ? (Array.isArray(plan.slots.plan) ? plan.slots.plan[0] : plan.slots.plan) : { data: plan }, data = isRecord(claim) && isRecord(claim.data) ? claim.data : {};
  const rows = (value: unknown, row: (one: unknown) => Record<string, unknown>): Array<Record<string, unknown>> => (Array.isArray(value) ? value.map(row) : []);
  const parts = {
    steps: rows(data.steps, callOf), scripts: rows(data.scripts, (one) => picked(one, SCRIPT)), expects: rows(data.expects, (one) => picked(one, CHECK)),
    blocks: rows(data.blocks, (one) => ({ ...picked(one, BLOCK), ...(isRecord(one) && one.call !== undefined ? { call: callOf(one.call) } : {}), ...(isRecord(one) && Array.isArray(one.assertions) ? { assertions: rows(one.assertions, (check) => picked(check, CHECK)) } : {}) })),
  };
  const lines = [...(isRecord(data.address_bindings) ? [`"address_bindings": ${JSON.stringify(data.address_bindings)}`] : []), ...Object.entries(parts).flatMap(([name, list]) => (list.length ? [`"${name}": [\n${list.map((one) => `  ${JSON.stringify(one)}`).join(',\n')}\n ]`] : []))];
  return `{\n ${lines.join(',\n ')}\n}\n`;
}

export interface SiblingPlan { path: string; lines: readonly string[]; devicePassed: boolean }

/** Only a plan that passed on the device is a model for another: one unproved plan spread its mistake to 13 cases of a round, and 4 of the next. */
export function chooseSiblings(needed: ReadonlySet<string>, siblings: readonly SiblingPlan[], limit = 2): Array<{ path: string; shared: number; devicePassed: boolean }> {
  const ranked = siblings.map((sibling) => {
    const shapes = new Set(sibling.lines.flatMap(shapesOf));
    return { path: sibling.path, shared: [...needed].filter((shape) => shapes.has(shape)).length, devicePassed: sibling.devicePassed };
  }).filter((row) => row.shared >= 2 && row.devicePassed);
  ranked.sort((a, b) => b.shared - a.shared || (a.path < b.path ? -1 : 1));
  return ranked.slice(0, limit);
}

export function siblingNote(chosen: ReadonlyArray<{ path: string; shared: number; devicePassed: boolean }>): string | undefined {
  if (chosen.length === 0) return undefined;
  const listed = chosen.map((row) => `${row.path} (${row.shared} shared command shapes)`).join(', ');
  return `For reference: what was sent and checked by plans of this compile that passed on the device and use the same commands as this case: ${listed}. Each plan carries its own full configuration. The device is cleared before each case starts`;
}
