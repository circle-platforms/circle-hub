// Two facts of a failed run that the program computes for its analysis, beside the output itself. In 18 of 20 cases of one compile an analysis named a cause that its own material refutes:
// it took what a script of the plan prints for the word of the device, or one of several replies to a command for what the device always answers. Neither fact is a conclusion.
import { namesScript } from './generated/skills/command-tools/plan-lowering/host-script.ts';

/** A text the plan brought to a test host: a script it carries, or a file its commands wrote. */
export interface HostProgram { name: string; text: string }
/** Lines of a script of the plan that the failed checks with these ids depend on, each by its number; printed: the first line of the output that it wrote in this run. */
export interface ScriptLines { kind: 'computed'; checks: string[]; script: string; lines: Array<{ line: number; text: string; printed?: string }> }

const STRING = /(?<!\w)[rbfuRBFU]{0,2}("""|'''|"|')((?:\\.|(?!\1)[^\\])*)\1/g, VALUE = /\{[^{}]*\}|%(?:\(\w+\))?[-+ #0]*\d*(?:\.\d+)?[a-zA-Z]|\$\([^()]*\)|\$\{?\w+\}?/g, FILLED = /\{[^{}]*\}|\$\([^()]*\)|\$\{?\w+\}?/g;
const blanks = (text: string): string => text.replace(/\s+/g, ' ').trim(), letters = (text: string): number => text.match(/\p{L}/gu)?.length ?? 0;
/** Whether a line of a program writes a text: it stands in one of the strings whole, or the words of the strings stand in it in their order, with values between them, and make up most of it. */
function writesText(line: string, text: string): boolean {
  const strings = [...line.matchAll(STRING)].map((hit) => hit[2]!.replace(/\\[nrt]/g, ' ').replace(/\\(.)/g, '$1').split(VALUE).map(blanks).filter(Boolean));
  return [...strings, strings.flat()].some((words) => {
    let at = 0;
    return words.some((word) => word.includes(text)) || letters(words.join('')) >= Math.max(3, letters(text) * 0.6) && words.every((word) => { const found = text.indexOf(word, at); at = found + word.length; return found >= 0; });
  });
}

const SETS = 3, STEPS = 2, LINES = 20, CONDITION = /^\s*(?:if|elif|else)\b/, DEFINES = /^\s*def\s+(\w+)/;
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
 * The lines of a program that some of its lines depend on: the condition a line stands under, and for each name in them the lines that give it a value or, where it is a function, what that
 * returns; and the same once more for the lines found so. A name that is given a value in many places is not followed. The lines that printed one of these names in the run are there too.
 */
function dependsOn(program: readonly string[], starts: readonly number[], printed: ReadonlyMap<number, string>): number[] {
  // Without the words of its strings, but with the names whose values are put into them.
  const code = program.map((line) => line.replace(STRING, (_, _quote, words: string) => ` ${(words.match(FILLED) ?? []).join(' ')} `).replace(/#.*$/, '')), indent = code.map((line) => line.search(/\S/));
  const names = code.map((line) => new Set(line.match(/(?<![\w.])[A-Za-z_]\w*/g) ?? [])), inside: number[] = [], returns = new Map<string, number[]>();
  const above = (at: number): number => { let up = at - 1; while (up >= 0 && (indent[up]! < 0 || indent[up]! >= indent[at]!)) up--; return up; };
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
  const under = (at: number): number[] => {
    const over = above(at);
    if (over < 0 || !CONDITION.test(code[over]!)) return [];
    let first = over;
    while (first > 0 && /^\s*else\b/.test(code[over]!) && (first === over || indent[first] !== indent[over] || !CONDITION.test(code[first]!))) first--;
    return first === over ? [over] : [first, over];
  };
  const kept = new Set(starts), followed = new Set<string>(), room = starts.length + LINES;
  const keep = (lines: readonly number[]): number[] => { const fresh = [...new Set(lines)].filter((at) => !kept.has(at)).slice(0, room - kept.size); for (const at of fresh) kept.add(at); return fresh; };
  const follow = (lines: readonly number[], to: (name: string, at: number) => readonly number[]): number[] => keep(lines.flatMap((at) => [...names[at]!].flatMap((name) => { const found = to(name, at); if (found.length) followed.add(name); return found; })));
  for (let open: number[] = [...starts], step = 0; step < STEPS; step++) {
    const on = [...open, ...keep(open.flatMap(under))], given = [...on, ...follow(on, (name, at) => (returns.has(name) ? [] : giving(name, at)))];
    open = [...given, ...follow(given, (name) => { const lines = returns.get(name) ?? []; return lines.length > 1 ? lines : []; })];
  }
  keep([...kept].flatMap(under));
  keep([...printed.keys()].filter((at) => [...names[at]!].some((name) => followed.has(name))));
  return [...kept].sort((a, b) => a - b);
}

const named = (line: string, name: string): boolean => new RegExp(`(?<![\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.-])`).test(line);
/** The programs whose output a call reads: those it names; else those of the calls that name a file it names, or that name this file themselves; and the ones these import. */
function programsOf(call: string, calls: readonly string[], programs: readonly HostProgram[]): HostProgram[] {
  let found = programs.filter((one) => named(call, one.name));
  if (!found.length) {
    const files = (call.slice(call.indexOf(': ') + 1).match(/(?:\/[\w.-]+)+|[\w-]+\.\w+/g) ?? []).filter((file) => /[a-z]/i.test(file) && !/^\/(?:dev|usr|s?bin|proc|etc)\//.test(file)), beside = calls.filter((other) => other !== call && files.some((file) => named(other, file)));
    found = programs.filter((one) => beside.some((other) => named(other, one.name)) || files.some((file) => named(one.text, file)));
  }
  return [...found, ...programs.filter((one) => !found.includes(one) && found.some((other) => namesScript(other.text, one.name.split('/').at(-1)!)))];
}

/**
 * The lines of the plan's own scripts that write the texts failed checks look for, with those they depend on. call: the call whose output a check reads, as the plan has it, and calls all of
 * them; output: what the check searched. A check whose text no script of the plan writes is not there.
 */
export function scriptLines(checks: ReadonlyArray<{ id: string; text: string; call: string | null; output: readonly string[] }>, calls: readonly string[], programs: readonly HostProgram[]): ScriptLines[] {
  const found = new Map<HostProgram, { ids: string[]; starts: Set<number>; output: readonly string[] }>();
  for (const { id, text, call, output } of checks) for (const one of call === null ? [] : programsOf(call, calls, programs)) {
    const program = one.text.split('\n'), starts = text.length < 3 ? [] : printing(program).filter((at) => writesText(program[at]!, text)).slice(0, 4);
    if (!starts.length) continue;
    const have = found.get(one) ?? { ids: [], starts: new Set<number>(), output };
    have.ids.push(id); for (const at of starts) have.starts.add(at);
    found.set(one, have);
    break;
  }
  return [...found].map(([{ name, text }, { ids, starts, output }]) => {
    const program = text.split('\n'), said = output.map(blanks), printed = new Map(printing(program).flatMap((at): Array<[number, string]> => { const first = said.find((one) => one && writesText(program[at]!, one)); return first === undefined ? [] : [[at, first]]; }));
    return { kind: 'computed', checks: ids, script: name, lines: dependsOn(program, [...starts], printed).map((at) => ({ line: at + 1, text: program[at]!.trimEnd(), ...(printed.has(at) ? { printed: printed.get(at)! } : {}) })) };
  });
}

/** A call of the plan to a device: its number in the plan, the second it began at, its command as it was sent, the place of the command in the tree where it only reads, and its reply, or null where that is not known. */
export interface DeviceCall { number: string; at?: number; command: string; reads: string | null; reply: readonly string[] | null }
/** A read-only command that was sent more than once with nothing between that changes a device: its calls, how many of the replies are known, and in which of them stands what a check looks for. */
export interface RepeatedRead { kind: 'computed'; command: string; calls: Array<Pick<DeviceCall, 'number' | 'at' | 'command'>>; known: number; checks: Array<{ ids: string[]; in: string[] }> }

/** The commands that failed checks read and that the run sent more than once with nothing between that changes a device. Of a reply that is not known nothing is counted. */
export function repeatedReads(calls: readonly DeviceCall[], checks: ReadonlyArray<{ id: string; text: string; number: string }>): RepeatedRead[] {
  const groups = new Map<string, DeviceCall[]>();
  let changes = 0;
  for (const call of calls) if (call.reads === null) changes++; else { const key = `${changes} ${call.reads}`; groups.set(key, [...(groups.get(key) ?? []), call]); }
  return [...groups.values()].flatMap((group): RepeatedRead[] => {
    const known = group.filter((call) => call.reply !== null), rows: RepeatedRead['checks'] = [];
    for (const { id, text, number } of known.length > 1 ? checks : []) if (group.some((call) => call.number === number)) {
      const at = known.filter((call) => call.reply!.some((line) => blanks(line).includes(text))).map((call) => call.number), alike = rows.find((row) => row.in.join() === at.join());
      if (alike) alike.ids.push(id); else rows.push({ ids: [id], in: at });
    }
    return rows.length ? [{ kind: 'computed', command: decodeURIComponent(group[0]!.reads!.split('/').slice(2).join(' ')), calls: group.map(({ number, at, command }) => ({ number, ...(at === undefined ? {} : { at }), command })), known: known.length, checks: rows }] : [];
  });
}
