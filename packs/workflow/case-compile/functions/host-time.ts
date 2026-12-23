// How long a command keeps the terminal of a test host. The executor reads the reply of a host command until the prompt comes back or its time
// is up, and it goes on either way: the reply that comes late is then taken for the reply of the next command, and every reading on that host
// is one command late from there on, in the following cases of the batch too, which share the session. Two jobs of one round lost 12 checks
// of 9 cases to one curl without an end.
import { isRecord } from './text.ts';

/** What the executor waits for the reply of a host command when the step names no timeout. */
export const HOST_READ_SECONDS = 10;

interface Part { text: string; background: boolean; from: number; to: number }
/** The simple commands of a shell line, each with whether it runs in the background. A group in parentheses is one part. */
function partsOf(line: string): Part[] {
  const out: Part[] = [];
  let word = '', quote = '', depth = 0, from = 0;
  const end = (background: boolean, to: number): void => { if (word.trim()) out.push({ text: word.trim(), background, from, to }); word = ''; from = to + 1; };
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!, next = line[i + 1];
    if (quote) { word += ch; if (ch === '\\' && quote === '"' && next !== undefined) { word += next; i++; } else if (ch === quote) quote = ''; continue; }
    if (ch === '\\' && next !== undefined) { word += ch + next; i++; continue; }
    if (ch === '"' || ch === "'") { quote = ch; word += ch; continue; }
    if (ch === '(') depth++; else if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth > 0 || ch === ')') { word += ch; continue; }
    if (ch === '&' && (next === '>' || /[<>]$/.test(word))) { word += ch; continue; }
    if (ch === '&' && next !== '&') { end(true, i); continue; }
    if (ch === ';' || ch === '\n' || ch === '|' || ch === '&') { end(false, i); if (next === ch) from = ++i + 1; continue; }
    word += ch;
  }
  end(false, line.length);
  return out;
}

const wordsOf = (text: string): string[] => (text.match(/(?:"(?:\\.|[^"\\])*"|'[^']*'|\\.|[^\s"'\\])+/g) ?? []).map((word) => word.replace(/^(['"])([\s\S]*)\1$/, '$2'));
const secondsOf = (text: string | undefined): number | null => { const m = /^(\d+(?:\.\d+)?)([smh]?)$/.exec(text ?? ''); return m ? Number(m[1]) * ({ m: 60, h: 3600 }[m[2]!] ?? 1) : null; };
const valueAfter = (words: readonly string[], names: readonly string[]): string | undefined => {
  for (const [i, word] of words.entries()) for (const name of names) {
    if (word === name) return words[i + 1];
    if (name.startsWith('--') ? word.startsWith(name + '=') : word.startsWith(name) && word.length > name.length) return word.slice(name.length + (name.startsWith('--') ? 1 : 0));
  }
  return undefined;
};
const LEADING = new Set(['do', 'then', 'else', '{', '!', 'nohup', 'sudo', 'exec', 'time', 'env', 'command', 'setsid']);
const PEERS = new Set(['nc', 'ncat', 'telnet', 'ftp', 'tftp', 'ssh', 'scp', 'sftp', 'wget', 'h2load', 'ab', 'wrk', 'iperf', 'iperf3', 'hping3', 'socat', 'watch', 'top', 'wait']);

export interface ForegroundTime { seconds: number; open: string[] }
/** The seconds a line may keep the terminal by its own words, and the commands in it that nothing ends. What is not known to wait counts as nothing. */
export function foregroundTime(line: string): ForegroundTime {
  const total: ForegroundTime = { seconds: 0, open: [] };
  const add = (seconds: number | null, name: string): void => { if (seconds === null) total.open.push(name); else total.seconds += seconds; };
  const inside = (text: string): void => { const got = foregroundTime(text); total.seconds += got.seconds; total.open.push(...got.open); };
  for (const { text, background } of partsOf(line)) {
    if (background) continue;
    const group = /^\(([\s\S]*)\)[^()]*$/.exec(text);
    if (group) { inside(group[1]!); continue; }
    let words = wordsOf(text);
    while (words.length && (LEADING.has(words[0]!) || /^[A-Za-z_]\w*=/.test(words[0]!))) words = words.slice(1);
    const [program, ...args] = words, name = (program ?? '').split('/').at(-1)!;
    if (name === 'timeout') {
      const at = args.findIndex((word, i) => secondsOf(word) !== null && !['-k', '--kill-after', '-s', '--signal'].includes(args[i - 1] ?? ''));
      add(at < 0 ? null : secondsOf(args[at]), 'timeout');
    } else if (name === 'sleep') add(args.reduce((sum, word) => sum + (secondsOf(word) ?? 0), 0), name);
    else if (name === 'curl') { if (!args.some((word) => /^(?:-V|--version|--help|-h)$/.test(word))) add(secondsOf(valueAfter(args, ['-m', '--max-time'])), name); }
    else if (name === 'nghttp') { if (!args.some((word) => /^--(?:version|help)$/.test(word))) add(secondsOf(valueAfter(args, ['-t', '--timeout'])), name); }
    else if (name === 'dig') {
      // dig waits 5 seconds three times over unless told otherwise.
      const told = (key: string): number | null => { const word = args.find((arg) => arg.startsWith(`+${key}=`)); return word ? Number(word.split('=')[1]) : null; };
      const retry = told('retry'); add((told('time') ?? told('timeout') ?? 5) * (told('tries') ?? (retry === null ? 3 : retry + 1)), name);
    } else if (name === 'ping' || name === 'ping6') { const count = secondsOf(valueAfter(args, ['-c'])), limit = secondsOf(valueAfter(args, ['-w'])); add(limit ?? (count === null ? null : count * Number(valueAfter(args, ['-i']) ?? 1) + (secondsOf(valueAfter(args, ['-W'])) ?? 0)), name); }
    else if (name === 'tcpdump') { if (!args.some((word) => /^-[a-zA-Z]*r/.test(word) || /^--(?:version|help)$/.test(word))) add(null, name); }
    else if (name === 'openssl') { if (/^s_(?:client|time|server)$/.test(args[0] ?? '')) add(null, `openssl ${args[0]}`); }
    else if (name === 'tail') { if (args.some((word) => /^-[a-zA-Z0-9]*[fF]/.test(word) || word.startsWith('--follow'))) add(null, 'tail -f'); }
    else if (/^(?:ba|da|z)?sh$/.test(name)) { const at = args.findIndex((word) => /^-[a-z]*c$/.test(word)); if (at >= 0) inside(args[at + 1] ?? ''); else if (args.some((word) => !word.startsWith('-'))) add(null, `${name} ${args.find((word) => !word.startsWith('-'))}`); }
    else if (/^(?:python[\d.]*|perl|node)$/.test(name)) {
      if (args[0] === '-m' && ['py_compile', 'compileall', 'pip', 'json.tool'].includes(args[1] ?? '') || args.some((word) => /^(?:-V|--version|-h|--help)$/.test(word))) continue;
      const code = args.findIndex((word) => word === '-c' || word === '-e');
      if (code >= 0 ? /socket|urllib|http|connect|recv|sleep/.test(args[code + 1] ?? '') : args.length > 0) add(null, code >= 0 ? `${name} ${args[code]}` : `${name} ${args.find((word) => !word.startsWith('-')) ?? args[0]}`);
    } else if (PEERS.has(name)) { if (!args.some((word) => /^(?:-V|--version|--help|-h)$/.test(word))) add(null, name); }
    else if (/^(?:while|until)$/.test(name) && /^(?::|true|1)$/.test(args[0] ?? '')) add(null, `${name} ${args[0]}`);
  }
  return total;
}

/** Why the executor may stop reading a host command before it ends, or null. limit is the timeout of the step in seconds. */
export function hostTimeProblem(line: string, timeout: unknown): string | null {
  const limit = typeof timeout === 'number' ? timeout : HOST_READ_SECONDS, { seconds, open } = foregroundTime(line);
  if (!open.length && seconds < limit) return null;
  const inFront = Math.max(1, Math.floor(limit) - 2);
  const said = open.length ? `${[...new Set(open)].join(', ')} runs in the foreground and nothing in the line ends it` : `the line may take ${seconds} s by its own words`;
  return `${said}, while the executor reads its reply for ${limit} s${typeof timeout === 'number' ? '' : ' (keywords.timeout is absent)'}. A reply that comes later is taken for the reply of the next command, and every reading on this host is one command late from there on, in the following cases too. `
    + (open.length ? `Write timeout ${inFront} in front of it, or timeout <seconds> with a larger keywords.timeout, or run it in the background into a file and read the file in a later step` : `Set keywords.timeout to ${Math.ceil(seconds) + 5} or more, or move the waiting into a SLEEP step`);
}

/** What never ends by itself. Any other command without a limit in its line may still end: a request is answered, a script reaches its last line. */
const ENDLESS = /^(?:(?:while|until) |(?:tail -f|watch|top|tcpdump|ping6?|openssl s_server)$)/;
export interface Running { text: string; endless: boolean }
/** What a line starts in the background without a limit in the line, each as it is written. */
export function backgroundOpen(line: string): Running[] {
  const loops: number[] = [];
  return partsOf(line).flatMap(({ text: part, background, from, to }) => {
    // A loop is one command from its first word to its "done", which is where the "&" stands.
    if (/^(?:while|until|for)\s/.test(part)) loops.push(from);
    const begun = /^done\b/.test(part) ? loops.pop() : undefined, text = begun === undefined ? part : line.slice(begun, to).trim();
    const group = /^\(([\s\S]*)\)[^()]*$/.exec(text);
    if (!background) return group ? backgroundOpen(group[1]!) : [];
    const { open } = foregroundTime(group ? group[1]! : text);
    return open.length ? [{ text, endless: open.some((name) => ENDLESS.test(name)) }] : [];
  });
}
/** Whether a line stops a command that runs: pkill and killall by what they name, kill and fuser whatever they name, since a number or a port says nothing here. */
export function stopsCommand(line: string, running: string): boolean {
  return partsOf(line).some(({ text }) => {
    const group = /^\(([\s\S]*)\)[^()]*$/.exec(text);
    if (group) return stopsCommand(group[1]!, running);
    let words = wordsOf(text);
    while (words.length && (LEADING.has(words[0]!) || /^[A-Za-z_]\w*=/.test(words[0]!) || words[0] === 'timeout')) words = words[0] === 'timeout' ? words.slice(2) : words.slice(1);
    const [program, ...args] = words, name = (program ?? '').split('/').at(-1)!, named = args.filter((word, i) => !word.startsWith('-') && !['-u', '-U', '-s', '-P', '-g', '-t', '--signal'].includes(args[i - 1] ?? ''));
    if (/^(?:ba|da|z)?sh$/.test(name)) { const at = args.findIndex((word) => /^-[a-z]*c$/.test(word)); return at >= 0 && stopsCommand(args[at + 1] ?? '', running); }
    if (name === 'kill' || name === 'xargs' || name === 'reboot' || name === 'fuser' && args.some((word) => /^-[a-z]*k/.test(word))) return true;
    if (name !== 'pkill' && name !== 'killall') return false;
    return named.some((pattern) => { try { return new RegExp(pattern).test(running); } catch { return running.includes(pattern); } });
  });
}
/**
 * The commands a case may leave running on its hosts: started in the background without a limit in their line, and stopped by no later step on that
 * host. The next cases share the host: a loop left there sent a request a second to an address they use, and the counts of eight cases were off.
 */
export function leftRunning(steps: readonly unknown[], isHostShell: (object: string, method: string) => boolean): Array<{ step: number; endless: boolean; message: string }> {
  const lines = steps.map((step) => (isRecord(step) && typeof step.object === 'string' && typeof step.method === 'string' && Array.isArray(step.args) && typeof step.args[0] === 'string' && isHostShell(step.object, step.method) ? { host: `${step.object}.${step.method}`, line: step.args[0] } : null));
  return lines.flatMap((row, i) => (row === null ? [] : backgroundOpen(row.line).filter(({ text }) => !lines.slice(i).some((later, n) => later?.host === row.host && stopsCommand(n === 0 ? later.line.split(text).at(-1)! : later.line, text)))
    .map(({ text, endless }) => ({ step: i, endless, message: `"${text.length > 120 ? `${text.slice(0, 120)}…` : text}" ${endless ? 'goes on after the case: it never ends by itself' : 'may go on after the case: nothing in the line limits it'}, and no later step on this host stops it. The following cases run on the same host and meet what it sends or answers. Write timeout <seconds> in front of it, or stop it at the end of the plan with pkill -f <a word of its command line>.` }))));
}

/** The host commands of lowered steps with that problem. roleOf says what a parameter of a call is by the profile of the run. */
export function hostTimeProblems(steps: readonly unknown[], isHostShell: (object: string, method: string) => boolean): Array<{ step: number; message: string }> {
  return steps.flatMap((step, i) => {
    if (!isRecord(step) || typeof step.object !== 'string' || typeof step.method !== 'string' || !Array.isArray(step.args) || typeof step.args[0] !== 'string' || !isHostShell(step.object, step.method)) return [];
    const message = hostTimeProblem(step.args[0], isRecord(step.keywords) ? step.keywords.timeout : undefined);
    return message === null ? [] : [{ step: i, message }];
  });
}
