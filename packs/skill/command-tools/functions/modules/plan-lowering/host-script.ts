// The Python scripts a plan carries for test hosts. A step names one and the runner runs it there, so a reader who is shown only the call would
// judge a file name, and the line the runner types for it is not the step as the plan has it. Pure: the same words are made here for a check, a
// failure packet and the history the next writer is given.

export interface PlanScript { name: string; purpose: string; program: string }
interface Call { args?: unknown; keywords?: unknown }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isScript = (value: unknown): value is PlanScript => isRecord(value) && ['name', 'purpose', 'program'].every((key) => typeof value[key] === 'string');
/** The scripts of a lowered plan, read from a file that may be of any age. */
export const planScripts = (data: unknown): PlanScript[] => (isRecord(data) && Array.isArray(data.scripts) ? data.scripts.filter(isScript) : []);

const valuesOf = (call: Call): unknown[] => [...(Array.isArray(call.args) ? call.args : []), ...(isRecord(call.keywords) ? Object.values(call.keywords) : [])];
const literal = (text: string): string => text.replaceAll(/[^A-Za-z0-9_]/g, '\\$&');
/**
 * Whether a program of the case names another script of it: its file name anywhere, or its module name where a program imports, loads or runs a module. A
 * word of its own that is spelled alike, a variable "client" beside client.py, names none.
 */
export function namesScript(program: string, name: string): boolean {
  const module = literal(name.replace(/\.py$/, '')), word = `(?<![\\w-])${module}(?![\\w-])`;
  return new RegExp(`(?<![\\w-])${module}\\.py(?![\\w-])|(?:^|[\\n;:'"]|\\\\n)[ \\t]*(?:import|from)[ \\t](?:[^\\n#;\\\\]|\\\\[^])*${word}|(['"])${module}\\1|-m[ \\t'",]+${word}`).test(program);
}

/**
 * What a reader is shown beside each call: the purpose and the text of the script it names and of the scripts that one names in turn, each once,
 * with the first call that needs it. Empty for a call that names none, or only ones already shown.
 */
export function scriptTexts(calls: readonly Call[], scripts: readonly PlanScript[]): string[] {
  const shown = new Set<PlanScript>();
  return calls.map((call) => {
    const named = valuesOf(call), open = scripts.filter((script) => named.includes(script.name)), needed: PlanScript[] = [];
    for (let script = open.shift(); script; script = open.shift()) {
      if (needed.includes(script)) continue;
      needed.push(script);
      open.push(...scripts.filter((other) => other !== script && namesScript(script!.program, other.name)));
    }
    const fresh = needed.filter((script) => !shown.has(script));
    for (const script of fresh) shown.add(script);
    return fresh.map((script) => `${script.name}, ${script.purpose}. Its text:\n${script.program.trimEnd()}`).join('\n');
  });
}

/** The words of a line as Python's shlex.split makes them, with bash's $'\\x..' where a line was typed; null where a quote stays open. */
export function shellWords(line: string, typed = false): string[] | null {
  const words: string[] = [];
  let word: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!, spelled = typed && c === '$' && line[i + 1] === "'";
    if (c === "'" || spelled) {
      const from = i + (spelled ? 2 : 1), end = line.indexOf("'", from);
      if (end < 0) return null;
      const text = line.slice(from, end);
      word = (word ?? '') + (spelled ? new TextDecoder().decode(Uint8Array.from(text.matchAll(/\\x([0-9a-f]{2})|[^]/g), ([one, byte]) => (byte ? parseInt(byte, 16) : one.charCodeAt(0)))) : text);
      i = end;
    } else if (c === '"') {
      word ??= '';
      for (i++; line[i] !== '"'; i++) {
        if (i >= line.length) return null;
        if (line[i] === '\\' && (line[i + 1] === '"' || line[i + 1] === '\\')) i++;
        word += line[i];
      }
    } else if (c === '\\') {
      if (i + 1 >= line.length) return null;
      word = (word ?? '') + line[++i];
    } else if (/[ \t\r\n]/.test(c)) {
      if (word !== null) words.push(word);
      word = null;
    } else word = (word ?? '') + c;
  }
  return word === null ? words : [...words, word];
}

/**
 * The arguments of a script, set so that a cell of the workbook can hold them: a cell cannot quote a text that has both kinds of quotes in it. The
 * words are the same; a line that is well as it is, or that no other way of quoting helps, stays as it was written.
 */
export function cellArguments(line: string): string {
  const both = (text: string): boolean => text.includes('"') && text.includes("'"), words = both(line) ? shellWords(line) : null;
  if (words === null) return line;
  const safe = /^[\w@%+=:,./-]+$/;
  const ways = [words.map((word) => (safe.test(word) ? word : `"${word.replaceAll(/[\\"]/g, '\\$&')}"`)), words.map((word) => (word === '' ? "''" : word.replaceAll(/[^\w@%+=:,./-]/g, '\\$&')))].map((way) => way.join(' '));
  return ways.find((way) => !both(way)) ?? line;
}

/** Words set apart by one blank: the plan and the line the runner types may quote them in different ways. */
const plain = (line: string, typed = false): string => (shellWords(line, typed) ?? [line]).join(' ').replace(/\s+/g, ' ').trim();
/** The script a call names and the arguments it is given, as one line; null for a call that names none. */
export function scriptCall(call: Call, scripts: readonly PlanScript[]): string | null {
  const args = Array.isArray(call.args) ? call.args : [], named = isRecord(call.keywords) ? call.keywords : {};
  const script = scripts.find((item) => valuesOf(call).includes(item.name));
  if (!script) return null;
  // Only the value behind the name is the script's: the ones that follow it are limits of the call.
  const given = args.includes(script.name) ? args[args.indexOf(script.name) + 1] : undefined;
  return plain([script.name, given ?? '', named.args ?? ''].map(String).join(' '));
}

const TYPED = /^python3 \S+ (?:run|start|show) \d+-[0-9a-f]{8} \d+ (.+)$/, OWN = /^(?:shopt -s checkwinsize; stty cols \d+|python3 \S+ stop [0-9a-f]{8})$/;
/**
 * A line of the runner's log or of a host's session, read back as scriptCall writes the call it stands for. Null for a line that runs no script;
 * empty for one the runner sends for itself (it widens the terminal before the first script and ends what still runs after the last).
 */
export function scriptLine(command: string): string | null {
  const line = command.trim(), typed = TYPED.exec(line);
  return typed ? plain(typed[1]!, true) : OWN.test(line) ? '' : null;
}
