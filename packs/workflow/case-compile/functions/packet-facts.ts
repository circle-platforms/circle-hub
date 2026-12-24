// Two facts of a failed run that the program computes for its analysis, beside the output itself. In 18 of 20 cases of one compile an analysis named a cause that its own material refutes:
// it took what a script of the plan prints for the word of the device, or one of several replies to a command for what the device always answers. Neither fact is a conclusion.
import { namesScript } from './generated/skills/command-tools/plan-lowering/host-script.ts';

/** A text the plan brought to a test host: a script it carries, or a file its commands wrote. */
export interface HostProgram { name: string; text: string }
/**
 * Lines of a script of the plan, each by its number: those that print what the failed checks with these ids look for, the branches they stand in, and lines that give a name in either a value.
 * printed: a line of the output of this run that no other line of the script can have written.
 */
export interface ScriptLines { kind: 'computed'; checks: string[]; script: string; lines: Array<{ line: number; text: string; printed?: string }> }

const STRING = /(?<!\w)[rbfuRBFU]{0,2}("""|'''|"|')((?:\\.|(?!\1)[^\\])*)\1/g, VALUE = /\{[^{}]*\}|%(?:\(\w+\))?[-+ #0]*\d*(?:\.\d+)?[a-zA-Z]|\$\([^()]*\)|\$\{?\w+\}?/g, FILLED = /\{[^{}]*\}|\$\([^()]*\)|\$\{?\w+\}?/g;
const blanks = (text: string): string => text.replace(/\s+/g, ' ').trim(), letters = (text: string): number => text.match(/\p{L}/gu)?.length ?? 0;
/** The words of a string, without the values that are put between them, and how many letters they have. */
interface Words { words: string[]; size: number }
/** What a line of a program can write: the words of each of its strings, and those of all of them together. */
function writes(line: string): Words[] {
  const strings = [...line.matchAll(STRING)].map((hit) => hit[2]!.replace(/\\[nrt]/g, ' ').replace(/\\(.)/g, '$1').split(VALUE).map(blanks).filter(Boolean));
  return (strings.length > 1 ? [...strings, strings.flat()] : strings).map((words) => ({ words, size: letters(words.join('')) }));
}
/** Whether words stand in a text of so many letters in their order, with values between them, and make up most of it. */
function makeUp({ words, size }: Words, text: string, of: number): boolean {
  let at = 0;
  return size >= Math.max(3, of * 0.6) && words.every((word) => { const found = text.indexOf(word, at); at = found + word.length; return found >= 0; });
}
const OUTPUT_LINES = 2_000;
/** For the lines of a program that print, a line of the output that each of them wrote. What two of them can have written is laid at the door of neither, unless it is the whole string of one. */
function printedBy(prints: ReadonlyMap<number, Words[]>, output: readonly string[]): Map<number, string> {
  const found = new Map<number, string>();
  for (const said of [...new Set(output.map(blanks))].filter(Boolean).slice(0, OUTPUT_LINES)) {
    const size = letters(said), can = [...prints].filter(([, all]) => all.some((one) => makeUp(one, said, size))), whole = can.filter(([, all]) => all.some(({ words }) => words.length === 1 && words[0] === said));
    const [one, other] = whole.length ? whole : can;
    if (one && !other && !found.has(one[0])) found.set(one[0], said);
  }
  return found;
}

const SETS = 3, STEPS = 2, LINES = 20, DEFINES = /^\s*def\s+(\w+)/, BRANCH = /^\s*(?:if|elif|else|except)\b/, ELSE = /^\s*else\b/, BEFORE_ELSE = /^\s*(?:if|elif|except|for|while)\b/;
/** The lines of a program that print: with print or the write of a file, with a command of a shell, or with a function of the program that does so. A line that sends its words to a peer is none. */
function printing(program: readonly string[]): number[] {
  const PRINTS = /\bprint\(|\.write\(|\b(?:echo|printf)\s/, own = new Set<string>();
  program.forEach((line, at) => {
    const name = DEFINES.exec(line)?.[1], indent = line.search(/\S/);
    for (let next = at + 1; name && next < program.length && (!program[next]!.trim() || program[next]!.search(/\S/) > indent); next++) if (PRINTS.test(program[next]!)) own.add(name);
  });
  return program.flatMap((line, at) => (PRINTS.test(line) || !DEFINES.test(line) && [...line.matchAll(/(\w+)\(/g)].some((hit) => own.has(hit[1]!)) ? [at] : []));
}
/**
 * Lines of a program with what they depend on: the branches they stand in, and for each name in these the lines that give it a value or, where it is a function that is called, what that returns;
 * and the same once more for the lines found so. No line is there without its branches. A name that gets a value in many places is not followed. A line that printed in the run what one of
 * these functions returned, or one of these names in the same branch, is there too.
 */
function dependsOn(program: readonly string[], starts: readonly number[], printed: ReadonlyMap<number, string>): number[] {
  // Without the words of its strings, but with the names whose values are put into them.
  const code = program.map((line) => line.replace(STRING, (_, _quote, words: string) => ` ${(words.match(FILLED) ?? []).join(' ')} `).replace(/#.*$/, '')), indent = code.map((line) => line.search(/\S/));
  const names = code.map((line) => new Set(line.match(/(?<![\w.])[A-Za-z_]\w*/g) ?? [])), called = code.map((line) => new Set([...line.matchAll(/(?<![\w.])([A-Za-z_]\w*)\s*\(/g)].map((hit) => hit[1]!)));
  const above = (at: number): number => { let up = at - 1; while (up >= 0 && (indent[up]! < 0 || indent[up]! >= indent[at]!)) up--; return up; };
  const inside: number[] = [], returns = new Map<string, number[]>();
  code.forEach((line, at) => {
    const name = DEFINES.exec(line)?.[1], up = above(at);
    inside.push(name ? at : up < 0 ? -1 : inside[up]!);
    if (name) returns.set(name, [at]); else if (inside[at]! >= 0 && /^\s*(?:return|yield)\s+\S/.test(line)) returns.get(DEFINES.exec(code[inside[at]!]!)![1]!)!.push(at);
  });
  const giving = (name: string, from: number): number[] => {
    const sets = new RegExp(String.raw`(?:^|[;:])\s*(?:[\w.\[\]]+\s*,\s*)*${name}(?:\[[^\]]*\])?\s*(?:,\s*[\w.\[\]]+\s*)*(?:[-+*/%|&^]|//|<<|>>)?=(?!=)|\b(?:for|as)\s+(?:[\w.]+\s*,\s*)*${name}\b`), changes = new RegExp(String.raw`(?<![\w.])${name}\.(?:append|add|extend|insert|update|setdefault|pop|remove|discard)\(`);
    // A name that a function sets or takes is its own, unless it says otherwise; any other is the one outside.
    const all = [...names.keys()].filter((at) => names[at]!.has(name)), shared = new Set(all.filter((at) => /\b(?:global|nonlocal)\b/.test(code[at]!)).map((at) => inside[at])), home = (at: number): number => (shared.has(inside[at]) ? -1 : inside[at]!);
    const owners = new Set(all.filter((at) => sets.test(code[at]!) || DEFINES.test(code[at]!)).map(home)), own = owners.has(home(from)) ? home(from) : -1;
    const lines = owners.has(own) ? all.filter((at) => (home(at) === own || own < 0 && !owners.has(home(at))) && (sets.test(code[at]!) || changes.test(code[at]!))) : [];
    return lines.length > SETS ? [] : lines;
  };
  /** The branches a line stands in, up to its function; an "else" with the line it goes with. */
  const under = (at: number): number[] => {
    const found: number[] = [];
    for (let over = ELSE.test(code[at]!) ? at : above(at); over >= 0 && !DEFINES.test(code[over]!); over = above(over)) {
      if (!BRANCH.test(code[over]!)) continue;
      found.push(over);
      if (!ELSE.test(code[over]!)) continue;
      let first = over - 1;
      while (first >= 0 && (indent[first]! < 0 || indent[first]! > indent[over]! || indent[first] === indent[over] && !BEFORE_ELSE.test(code[first]!))) first--;
      if (first >= 0 && indent[first] === indent[over]) found.push(first);
    }
    return found;
  };
  const kept = new Set<number>(), followed = new Set<string>();
  const keep = (lines: readonly number[], room: number): number[] => lines.flatMap((at) => {
    const fresh = [...new Set([at, ...under(at)])].filter((one) => !kept.has(one));
    if (kept.size + fresh.length > room) return [];
    for (const one of fresh) kept.add(one);
    return fresh;
  });
  let open = keep(starts, Number.POSITIVE_INFINITY);
  const room = kept.size + LINES, isCall = (name: string, at: number): boolean => returns.has(name) && called[at]!.has(name);
  const follow = (lines: readonly number[], to: (name: string, at: number) => readonly number[]): number[] => keep(lines.flatMap((at) => [...names[at]!].flatMap((name) => { const found = to(name, at); if (found.length) followed.add(name); return found; })), room);
  for (let step = 0; step < STEPS; step++) {
    const given = [...open, ...follow(open, (name, at) => (isCall(name, at) ? [] : giving(name, at)))];
    open = [...given, ...follow(given, (name, at) => { const lines = isCall(name, at) ? returns.get(name)! : []; return lines.length > 1 ? lines : []; })];
  }
  keep([...printed.keys()].filter((at) => [...names[at]!].some((name) => followed.has(name) && (isCall(name, at) || under(at).every((one) => kept.has(one))))), room);
  return [...kept].sort((a, b) => a - b);
}

const named = (line: string, name: string): boolean => new RegExp(`(?<![\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`).test(line);
/** The programs whose output a call reads: those it names; else those of the calls that name a file it names, or that name this file themselves; and the ones these import. */
export function programsOf(call: string, calls: readonly string[], programs: readonly HostProgram[]): HostProgram[] {
  let found = programs.filter((one) => named(call, one.name));
  if (!found.length) {
    const files = (call.slice(call.indexOf(': ') + 1).match(/(?:\/[\w.-]+)+|[\w-]+\.\w+/g) ?? []).filter((file) => /[a-z]/i.test(file) && !/^\/(?:dev|usr|s?bin|proc|etc)\//.test(file)), beside = calls.filter((other) => other !== call && files.some((file) => named(other, file)));
    found = programs.filter((one) => beside.some((other) => named(other, one.name)) || files.some((file) => named(one.text, file)));
  }
  return [...found, ...programs.filter((one) => !found.includes(one) && found.some((other) => namesScript(other.text, one.name.split('/').at(-1)!)))];
}

/**
 * The lines of the plan's own scripts that print what failed checks look for, with what they depend on. call: the call whose output a check reads, as the plan has it, and calls all of them;
 * output: what the check searched. A check whose text no script of the plan prints is not there.
 */
export function scriptLines(checks: ReadonlyArray<{ id: string; text: string; call: string | null; output: readonly string[] }>, calls: readonly string[], programs: readonly HostProgram[]): ScriptLines[] {
  const found = new Map<HostProgram, { ids: string[]; starts: Set<number>; output: readonly string[] }>();
  const read = new Map(programs.map((one) => { const lines = one.text.split('\n'); return [one, { lines, prints: new Map(printing(lines).map((at) => [at, writes(lines[at]!)])) }]; }));
  for (const { id, text, call, output } of checks) for (const one of call === null || text.length < 3 ? [] : programsOf(call, calls, programs)) {
    const size = letters(text), starts = [...read.get(one)!.prints].filter(([, all]) => all.some((part) => part.words.some((word) => word.includes(text)) || makeUp(part, text, size))).slice(0, 4);
    if (!starts.length) continue;
    const have = found.get(one) ?? { ids: [], starts: new Set<number>(), output };
    have.ids.push(id); for (const [at] of starts) have.starts.add(at);
    found.set(one, have);
    break;
  }
  return [...found].map(([one, { ids, starts, output }]) => {
    const { lines, prints } = read.get(one)!, printed = printedBy(prints, output);
    return { kind: 'computed', checks: ids, script: one.name, lines: dependsOn(lines, [...starts], printed).map((at) => ({ line: at + 1, text: lines[at]!.trimEnd(), ...(printed.has(at) ? { printed: printed.get(at)! } : {}) })) };
  });
}

/** A call of the plan to a device: its number in the plan, the second it began at, what it goes through, its command as it was sent, the place of that in the tree where it only reads, and its reply, or null where that is not known. */
export interface DeviceCall { number: string; at?: number; call: string; command: string; reads: string | null; reply: readonly string[] | null }
/** What a failed check looks for in the reply to the call with this number. count: so many times, neither more nor less. */
export interface LookedFor { id: string; text: string; count?: number; number: string }
/** A read-only command that was sent more than once with nothing between that changes a device, and was answered differently: its calls in their order, and in the replies to which of them stands what a check looks for. */
export interface DividedReplies { kind: 'computed'; call: string; command: string; calls: Array<Pick<DeviceCall, 'number' | 'at' | 'command'> & { reply_not_known?: true }>; checks: Array<{ ids: string[]; in: string[] }> }

/** The read-only commands of a run whose replies differ in what a failed check of one of them looks for, though nothing between them changes a device. Of a reply that is not known nothing is counted. */
export function dividedReplies(calls: readonly DeviceCall[], checks: readonly LookedFor[]): DividedReplies[] {
  const groups = new Map<string, DeviceCall[]>(), times = (reply: readonly string[], text: string): number => reply.reduce((sum, line) => sum + blanks(line).split(text).length - 1, 0);
  let changes = 0;
  for (const one of calls) if (one.reads === null) changes++; else { const key = `${changes} ${one.call} ${one.reads}`; groups.set(key, [...(groups.get(key) ?? []), one]); }
  return [...groups.values()].flatMap((group): DividedReplies[] => {
    const known = group.filter((one) => one.reply !== null), rows = new Map<string, DividedReplies['checks'][number]>();
    for (const { id, text, count, number } of checks) if (text && group.some((one) => one.number === number)) {
      const stands = known.filter((one) => { const n = times(one.reply!, text); return count === undefined ? n > 0 : n === count; }).map((one) => one.number), alike = rows.get(stands.join());
      if (stands.length && stands.length < known.length) rows.set(stands.join(), { ids: [...(alike?.ids ?? []), id], in: stands });
    }
    const { call, reads } = group[0]!;
    return rows.size ? [{ kind: 'computed', call, command: decodeURIComponent(reads!.split('/').slice(2).join(' ')), calls: group.map(({ number, at, command, reply }) => ({ number, ...(at === undefined ? {} : { at }), command, ...(reply === null ? { reply_not_known: true as const } : {}) })), checks: [...rows.values()] }] : [];
  });
}
