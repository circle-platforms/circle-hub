import { withoutPacked } from './failure-packet.ts';
import { isRecord } from './text.ts';
import { carriedFiles } from './whole-text.ts';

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

/** The commands of the case's own test steps, as its recomposition record gives them. */
export function ownCommands(record: unknown): string[] {
  const inputs = isRecord(record) && isRecord(record.record) && isRecord(record.record.test_inputs) ? record.record.test_inputs.actions : null;
  return (Array.isArray(inputs) ? inputs : []).flatMap((action) => (isRecord(action) && isRecord(action.adaptation) && Array.isArray(action.adaptation.commands) ? action.adaptation.commands.filter((line): line is string => typeof line === 'string') : []));
}
/** The form of a command: its first words with each keyword it sets, and with a number where it takes one. Names and addresses are those of one case. */
export function formsOf(line: string): string[] {
  const [head] = shapesOf(line);
  if (head === undefined) return [];
  const rest = line.trim().split(/\s+/).slice(commandWords(line).length).map((token) => token.replace(/^["']+|["']+$/g, ''));
  return [...new Set(rest.flatMap((token) => { const key = /^([A-Za-z_][\w-]*)[<>]?=/.exec(token)?.[1]; return key ? [`${head} ${key}=`] : /^\d+$/.test(token) ? [`${head} #`] : []; }))];
}
const oneLine = (line: string): string => line.trim().replace(/\s+/g, ' ');

export function planCommandLines(plan: unknown): string[] {
  const claim = isRecord(plan) && isRecord(plan.slots) ? (Array.isArray(plan.slots.plan) ? plan.slots.plan[0] : plan.slots.plan) : null;
  const data = isRecord(claim) && isRecord(claim.data) ? claim.data : {};
  const calls = [...(Array.isArray(data.steps) ? data.steps : []), ...(Array.isArray(data.blocks) ? data.blocks.map((block) => (isRecord(block) ? block.call : null)) : [])];
  return calls.flatMap((call) => (isRecord(call) && Array.isArray(call.args) ? call.args.filter((value): value is string => typeof value === 'string') : []));
}

/** The commands of a plan of which it checks the output. */
export function planCheckedLines(plan: unknown): string[] {
  const claim = isRecord(plan) && isRecord(plan.slots) ? (Array.isArray(plan.slots.plan) ? plan.slots.plan[0] : plan.slots.plan) : null;
  const data = isRecord(claim) && isRecord(claim.data) ? claim.data : {}, steps = Array.isArray(data.steps) ? data.steps : [], blocks = (Array.isArray(data.blocks) ? data.blocks : []).filter(isRecord);
  const read = new Set<unknown>(blocks.flatMap((block) => [block.input_register, block.from, block.left, block.right].filter((name) => typeof name === 'string')));
  const calls = [...(Array.isArray(data.expects) ? data.expects : []).map((expect) => (isRecord(expect) && typeof expect.after === 'number' ? steps[expect.after - 1] : null)),
    ...blocks.filter((block) => (Array.isArray(block.assertions) && block.assertions.length > 0) || read.has(block.output) || read.has(block.register) || read.has(block.id)).map((block) => block.call)];
  return calls.flatMap((call) => (isRecord(call) && Array.isArray(call.args) ? call.args.filter((value): value is string => typeof value === 'string') : []));
}

const CALL = ['object', 'method', 'args', 'keywords', 'file', 'cleanup', 'precondition_locator'], CHECK = ['id', 'output', 'after', 'op', 'text', 'literal', 'count', 'min', 'max', 'register', 'comparison'], SCRIPT = ['name', 'program'];
const BLOCK = ['id', 'kind', 'output', 'register', 'input_register', 'from', 'for', 'expected_from', 'left', 'right', 'relation', 'op', 'table', 'column', 'select', 'cleanup'];
const picked = (value: unknown, keys: readonly string[]): Record<string, unknown> => (isRecord(value) ? Object.fromEntries(keys.flatMap((key) => (value[key] === undefined ? [] : [[key, value[key]]]))) : {});
const callOf = (value: unknown): Record<string, unknown> => { const call = picked(value, CALL); return Array.isArray(call.args) ? { ...call, args: call.args.map((arg) => (typeof arg === 'string' ? withoutPacked(arg) : arg)) } : call; };

/** A text up to this length stands in the plan itself. */
const SHORT_TEXT = 600, FILE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
/**
 * What a run on the device has proved of a plan: what was sent and what was checked. The sentences of its writer are not in it: one of them gave a limit of the manual to the wrong command,
 * and the plan carried it, as one that had passed, to 12 of 21 writers. A line holds one step or one check, so that a writer reads it as it is. A script and any other long text is a file beside it, as in
 * a draft: `files` has those, put together again where the plan that was sent carries them in parts.
 */
export function provedPlan(plan: unknown): { text: string; files: Array<{ name: string; text: string }> } {
  const claim = isRecord(plan) && isRecord(plan.slots) ? (Array.isArray(plan.slots.plan) ? plan.slots.plan[0] : plan.slots.plan) : { data: plan }, data = isRecord(claim) && isRecord(claim.data) ? claim.data : {};
  const rows = (value: unknown, row: (one: unknown) => Record<string, unknown>): Array<Record<string, unknown>> => (Array.isArray(value) ? value.map(row) : []);
  const beside = new Map<string, string>(), carried = carriedFiles();
  const besideAs = (name: string, text: string): string => { let free = name; for (let n = 2; beside.has(free) && beside.get(free) !== text; n++) free = `${n}_${name}`; beside.set(free, text); return free; };
  const file = (path: string, text: string): Record<string, unknown> => ({ path, ...(text.length > SHORT_TEXT && FILE_NAME.test(path.split('/').at(-1)!) ? { from: besideAs(path.split('/').at(-1)!, text) } : { content: text }) });
  /** The call with its file as a draft has it; null for a part of a file that a later command completes. */
  const whole = (value: unknown): Record<string, unknown> | null => {
    const call = callOf(value), sent = carried(`${String(call.object)}.${String(call.method)}`, isRecord(value) ? value.args : undefined);
    if (sent !== null) return sent.text === null ? null : { ...call, args: [], file: file(sent.path, sent.text) };
    return isRecord(call.file) && typeof call.file.path === 'string' && typeof call.file.content === 'string' ? { ...call, file: file(call.file.path, call.file.content) } : call;
  };
  // A check names its step by number, and the parts of a file are no steps here.
  const steps: Array<Record<string, unknown>> = [], number = new Map<number, number>();
  for (const [at, step] of (Array.isArray(data.steps) ? data.steps : []).entries()) { const call = whole(step); if (call) { steps.push(call); number.set(at + 1, steps.length); } }
  const blocks = (Array.isArray(data.blocks) ? data.blocks : []).flatMap((one: unknown) => {
    const call = isRecord(one) && one.call !== undefined ? whole(one.call) : undefined;
    return call === null ? [] : [{ ...picked(one, BLOCK), ...(call ? { call } : {}), ...(isRecord(one) && Array.isArray(one.assertions) ? { assertions: rows(one.assertions, (check) => picked(check, CHECK)) } : {}) }];
  });
  const parts = {
    steps, scripts: rows(data.scripts, (one) => { const { name, program } = picked(one, SCRIPT); return typeof name === 'string' && FILE_NAME.test(name) && typeof program === 'string' ? { name: besideAs(name, program) } : picked(one, SCRIPT); }),
    expects: rows(data.expects, (one) => { const check = picked(one, CHECK); return typeof check.after === 'number' ? { ...check, after: number.get(check.after) ?? check.after } : check; }), blocks,
  };
  const lines = [...(isRecord(data.address_bindings) ? [`"address_bindings": ${JSON.stringify(data.address_bindings)}`] : []), ...Object.entries(parts).flatMap(([name, list]) => (list.length ? [`"${name}": [\n${list.map((one) => `  ${JSON.stringify(one)}`).join(',\n')}\n ]`] : []))];
  return { text: `{\n ${lines.join(',\n ')}\n}\n`, files: [...beside].map(([name, text]) => ({ name, text })) };
}

/** What the author wrote for a case: its steps, what it expects, and its place in the mind map from the root. */
export interface AuthorWords { steps: string; expected: string; path: readonly string[] }
export function authorWords(item: unknown): AuthorWords | null {
  const fields = isRecord(item) && isRecord(item.fields) ? item.fields : null, atoms = Array.isArray(fields?.atoms) ? fields.atoms.filter(isRecord) : [];
  const said = (kind: string): string => atoms.filter((atom) => atom.kind === kind && typeof atom.text === 'string').map((atom) => String(atom.text).trim()).join('; ');
  const steps = said('action'), expected = said('expectation');
  return steps || expected ? { steps, expected, path: Array.isArray(fields?.path) ? fields.path.filter((name): name is string => typeof name === 'string') : [] } : null;
}
/** How much of two sentences is the same, from 0 to 1, by their pairs of characters: it takes no word list and serves every language. */
function alike(a: string, b: string): number {
  const pairs = (text: string): string[] => { const plain = text.toLowerCase().replace(/\s+/g, ''); return [...plain].slice(1).map((char, at) => plain[at]! + char); };
  const left = pairs(a), rest = new Map<string, number>();
  for (const pair of pairs(b)) rest.set(pair, (rest.get(pair) ?? 0) + 1);
  const total = left.length + [...rest.values()].reduce((sum, count) => sum + count, 0);
  let same = 0;
  for (const pair of left) { const count = rest.get(pair) ?? 0; if (count > 0) { same++; rest.set(pair, count - 1); } }
  return total === 0 ? 0 : 2 * same / total;
}
const nearness = (a: readonly string[], b: readonly string[]): number => { let at = 0; while (at < a.length && a[at] === b[at]) at++; return at; };

export interface SiblingPlan { path: string; lines: readonly string[]; checked?: readonly string[]; author?: AuthorWords | null; devicePassed: boolean }

export interface ChosenSibling { path: string; shared: number; own: string[]; author?: AuthorWords; devicePassed: boolean }
/**
 * Only a plan that passed on the device is a model for another: one unproved plan spread its mistake to 13 cases of a round, and 4 of the next. First come the plans that check the output
 * of the commands of the case's own steps, sent as they are or in their form, then those that send them. Of equals the one whose author's sentences are most like those of this case comes
 * first, then the nearest in the mind map, then the one that shares the most commands. Ranked by the shared commands alone, which are the set-up all cases have, dozens of plans were equal
 * and the lowest number was named: a case that filters a table by a keyword was never shown the plan that had passed with that keyword, nor one with the same expected sentence.
 */
export function chooseSiblings(needed: ReadonlySet<string>, siblings: readonly SiblingPlan[], own: { commands?: readonly string[]; author?: AuthorWords | null } = {}, limit = 2): ChosenSibling[] {
  const lines = [...new Set((own.commands ?? []).map(oneLine))], forms = [...new Set(lines.flatMap(formsOf))], heads = [...new Set(lines.flatMap(shapesOf))];
  const ranked = siblings.filter((sibling) => sibling.devicePassed).map((sibling) => {
    const shapes = new Set(sibling.lines.flatMap(shapesOf)), rank = [sibling.checked ?? [], sibling.lines].flatMap((some) => {
      const as = new Set(some.map(oneLine)), form = new Set(some.flatMap(formsOf)), head = new Set(some.flatMap(shapesOf));
      return [lines.filter((line) => as.has(line)).length + forms.filter((one) => form.has(one)).length, heads.filter((one) => head.has(one)).length];
    });
    const says = own.author && sibling.author ? [alike(own.author.expected, sibling.author.expected) + alike(own.author.steps, sibling.author.steps), nearness(own.author.path, sibling.author.path)] : [0, 0];
    return { path: sibling.path, shared: [...needed].filter((shape) => shapes.has(shape)).length, own: heads.filter((head) => shapes.has(head)), ...(sibling.author ? { author: sibling.author } : {}), devicePassed: true, sends: rank.some((count) => count > 0), rank: [...rank, ...says] };
  }).filter((row) => row.shared >= 2 || row.sends);
  ranked.sort((a, b) => a.rank.reduce((order, count, at) => order || b.rank[at]! - count, 0) || b.shared - a.shared || (a.path < b.path ? -1 : 1));
  return ranked.slice(0, limit).map(({ rank: _rank, sends: _sends, ...row }) => row);
}

const quoted = (text: string): string => (text.length > 160 ? `"${text.slice(0, 160)}..."` : `"${text}"`);
export function siblingNote(chosen: ReadonlyArray<Pick<ChosenSibling, 'path' | 'shared' | 'author'> & { own?: readonly string[] }>): string | undefined {
  if (chosen.length === 0) return undefined;
  const listed = chosen.map((row) => `${row.path} (${row.own?.length ? `sends ${row.own.map((head) => `"${head}"`).join(' and ')}, as the steps of this case do; ` : ''}${row.shared} in common${row.author ? `. What its author wrote: ${quoted(row.author.steps)}, expected: ${quoted(row.author.expected)}` : ''})`).join(', ');
  return `Plans of this compile that passed on the device and send commands of this case, each file with what was sent and checked, as steps and expects or as blocks at its top, and the scripts it names beside it: ${listed}. A pass says that the device took what the plan sends, not that its checks can fail`;
}
