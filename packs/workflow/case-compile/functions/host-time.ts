// How long a command keeps the terminal of a test host, and what it leaves running there. The executor reads the reply of a host command until the
// prompt comes back or its time is up, and it goes on either way: the reply that comes late is then taken for the reply of the next command, and
// every reading on that host is one command late from there on, in the following cases of the batch too, which share the session. Two jobs of one
// round lost 12 checks of 9 cases to one curl without an end.
import { isRecord } from './text.ts';

/** What the executor waits for the reply of a host command when the step names no timeout. */
export const HOST_READ_SECONDS = 10;

/** A word as the command gets it; `open` when the shell fills in a part of it as it runs: a variable, the output of a command. */
interface Word { text: string; open: boolean }
/**
 * A command with its words, or what the shell runs itself: a loop, a list in braces or parentheses, an if or a case with its branches. `steady` is the name
 * of a loop whose condition never changes and that no count ends, `endless` says that nothing in it ends it either, `passes` is the count that ends one, and
 * `reads` marks a loop that takes in all it is given.
 */
interface Part { kind: 'command' | 'loop' | 'list' | 'subshell'; words: Word[]; body: Unit[]; branches: Unit[][]; steady: string | null; endless: boolean; passes?: number; reads?: boolean }
/** What one "&" stands behind: the pipes that && and || join, each with its loops and groups whole. */
interface Unit { pipes: Part[][]; background: boolean; text: string }

const CLOSES = new Set(['then', 'do', 'done', 'elif', 'else', 'fi', 'esac', '}']), BOUNDS = ' \t\n;&|<>()';
const RESERVED = /(?:then|done|do|elif|else|fi|esac|if|while|until|for|select|case|function|time|\[\[|[{}!])(?=[\s;&|()<>]|$)/y;
const REDIRECTS = /(?:\d*(?:<<<|<<-?|[<>]&|<>|>>|>\||[<>](?!\())|&>>?)/y;
/** Conditions that never change: what always holds keeps a while going, what never does an until, and the other way round the loop runs nothing. "while 1" is none: 1 is no command. */
const STEADY = {
  while: /^(?::|(?:\/\S*\/)?true|sleep [\d.]+[smhd]?|\[ 1 \]|\[\[ 1 \]\]|test 1|\(\( *[1-9]\d* *\)\)|! (?:\/\S*\/)?false)$/,
  until: /^(?:(?:\/\S*\/)?false|\(\( *0 *\)\)|! (?::|(?:\/\S*\/)?true))$/,
};
/**
 * Whether something in a loop is there to end it: a break out of as many loops, or the end of the shell that runs it. A break in parentheses or in a pipe
 * ends only that. A command that fails under "set -e", and a text that eval or source reads, may end it too: neither is there for it, and the loop that
 * was found in the following cases had nobody to end it.
 */
const leaves = (units: readonly Unit[], loops = 1): boolean => units.some((unit) => !unit.background && unit.pipes.some((pipe) => pipe.length === 1 && pipe.some((part) => {
  if (part.kind === 'subshell') return false;
  if (part.kind !== 'command') return [part.body, ...part.branches].some((list) => leaves(list, part.kind === 'loop' ? loops + 1 : loops));
  const [first = '', second] = part.words.map((word) => word.text).filter((text) => text !== '!');
  if (first === 'break') return !/^\d+$/.test(second ?? '1') || Number(second ?? 1) >= loops;
  return first === 'exec' ? second !== undefined : /^(?:exit|return)$/.test(first) || first === 'kill' && part.words.some(({ text }) => /^(?:0|-?\$\$|\$\{?BASHPID\}?)$/.test(text));
})));

/** A number or a time that a loop compares with one of its own, not the status of a command: such a loop ends by the words of the line. */
const COUNTS = /(?<!\$\?["']?)\s-(?:ge|gt|le|lt|eq)\s+["']?(\d+)?|\(\([^()]*[<>=]=?\s*(\d+)?/;

/** What the shell reads a line as; nothing where it refuses the line and runs none of it. `dash` is the sh of the hosts, which has no [[ and no ((: as a condition they fail, and "for ((" is refused. */
function unitsOf(line: string, dash = false): Unit[] {
  let i = 0, depth = 0, broken = false, closed = false;
  const blank = (): void => { while (line[i] === ' ' || line[i] === '\t') i++; if (line[i] === '#') while (i < line.length && line[i] !== '\n') i++; };
  const lines = (): void => { while (blank(), line[i] === '\n') i++; };
  const reserved = (): string => { blank(); RESERVED.lastIndex = i; return RESERVED.exec(line)?.[0] ?? ''; };
  const expect = (name: string): void => { lines(); if (reserved() === name) i += name.length; else broken = true; };
  /** Past the bracket that closes the one at i, over quotes and brackets in between. */
  const close = (): void => {
    const opens = line[i], closes = opens === '(' ? ')' : '}';
    for (let within = 0; i < line.length;) {
      const ch = line[i++];
      if (ch === '\\') i++;
      else if (ch === "'" || ch === '"' || ch === '`') { while (i < line.length && line[i] !== ch) i += line[i] === '\\' && ch !== "'" ? 2 : 1; i++; }
      else if (ch === opens) within++;
      else if (ch === closes && --within === 0) return;
    }
  };
  const word = (): Word | null => {
    blank();
    const from = i;
    let text = '', open = false;
    /** One character, or what the shell puts in its place, which stays as it is written. */
    const take = (quoted: boolean): void => {
      const start = i++, next = line[i] ?? '';
      if (line[start] === '\\') { if (!quoted || '$`"\\'.includes(next)) { text += next; i++; return; } }
      else if (line[start] === '`') { while (i < line.length && line[i] !== '`') i += line[i] === '\\' ? 2 : 1; i++; open = true; }
      else if (line[start] === '$' && (next === '(' || next === '{')) { close(); open = true; }
      else if (line[start] === '$' && /[\w!?@*#$-]/.test(next)) { i++; if (/[A-Za-z_]/.test(next)) while (/\w/.test(line[i] ?? '')) i++; open = true; }
      text += line.slice(start, i);
    };
    while (i < line.length) {
      const ch = line[i]!;
      if (ch === '(' && /^[A-Za-z_]\w*\+?=$/.test(text)) { const start = i; close(); text += line.slice(start, i); open = true; }
      else if (BOUNDS.includes(ch)) break;
      else if (ch === "'") { const end = line.indexOf("'", i + 1), stop = end < 0 ? line.length : end; text += line.slice(i + 1, stop); i = stop + 1; }
      else if (ch === '"') { i++; while (i < line.length && line[i] !== '"') take(true); i++; }
      else take(false);
    }
    return i > from ? { text, open } : null;
  };
  /** A word, or a command in <( … ) or >( … ) that the shell gives a name of its own. */
  const argument = (): Word | null => { const found = word(); if (found || !/[<>]/.test(line[i] ?? '') || line[i + 1] !== '(') return found; i++; close(); return { text: '', open: true }; };
  const redirect = (): boolean => { blank(); REDIRECTS.lastIndex = i; const found = REDIRECTS.exec(line); if (found) { i += found[0].length; broken ||= !argument(); } return found !== null; };
  const command = (): Part => {
    const name = reserved(), from = i;
    const part = (kind: Part['kind'], body: Unit[], branches: Unit[][] = [], steady: string | null = null): Part => { closed = !redirect(); while (redirect());
      const ended = steady !== null && leaves(body), count = ended ? COUNTS.exec(line.slice(from, i)) : null;
      return { kind, words: [], body, branches, steady: count ? null : steady, endless: steady !== null && !ended, ...(count ? { passes: Number(count[1] ?? count[2] ?? 1) } : {}) };
    };
    const simple = (words: Word[]): Part => { closed = false; return { kind: 'command', words, body: [], branches: [], steady: null, endless: false }; };
    const whole = (): Part => { const text = line.slice(from, i); while (redirect()); return simple([{ text, open: false }]); };
    // The list behind the name of a function runs when the function is called, not here.
    const defined = (): Part => { lines(); if (command().kind === 'command') broken = true; return simple([]); };
    const loop = (head: string, body: Unit[], steady: boolean): Part => part('loop', body, [], steady ? `${name} ${head}` : null);
    if (name === 'while' || name === 'until') {
      i += name.length; blank();
      const start = i, condition = some(), head = line.slice(start, i).replace(/[\s;]+$/, ''), last = condition.at(-1);
      expect('do'); const body = some(); expect('done');
      // The status of a list is that of its last command.
      const test = last?.background === false && last.pipes.length === 1 && last.pipes[0]!.length === 1 ? last.pipes[0]![0]!.words.map((item) => item.text).join(' ') : '';
      const fails = dash && /^(?:\[\[|\(\()/.test(test), idle = fails ? name === 'while' : STEADY[name === 'while' ? 'until' : 'while'].test(test);
      return { ...loop(head, [...condition, ...(idle ? [] : body)], fails ? name === 'until' : STEADY[name].test(test)), reads: name === 'while' && /^(?:IFS=\S* )?read\b/.test(test) && !leaves(body) };
    }
    if (name === 'for' || name === 'select') {
      i += name.length; blank();
      const start = i;
      if (line.startsWith('((', i)) { broken ||= dash; close(); } else { word(); lines(); if (line.startsWith('in', i)) while (argument()); }
      const head = line.slice(start, i).trim(), condition = /^\(\([^;]*;\s*([^;]*?)\s*;/.exec(head)?.[1];
      if (blank(), line[i] === ';') i++;
      expect('do'); const body = some(); expect('done');
      return loop(head, condition === '0' ? [] : body, condition !== undefined && /^(?:[1-9]\d*)?$/.test(condition));
    }
    if (name === 'if') {
      i += name.length;
      const body = some(), branches: Unit[][] = [];
      expect('then'); branches.push(some());
      while (reserved() === 'elif') { i += 4; body.push(...some()); expect('then'); branches.push(some()); }
      if (reserved() === 'else') { i += 4; branches.push(some()); }
      expect('fi'); return part('list', body, branches);
    }
    if (name === 'case') {
      i += name.length; word(); lines(); broken ||= word()?.text !== 'in';
      const branches: Unit[][] = [];
      while (lines(), !broken && i < line.length && reserved() !== 'esac') {
        if (line[i] === '(') i++;
        do { broken ||= !word(); blank(); } while (line[i] === '|' && i++);
        if (line[i] === ')') i++; else broken = true;
        branches.push(list());
        // The last branch may do without its ";;".
        if (line[i] === ';') i += line[i + 2] === '&' ? 3 : 2; else break;
      }
      expect('esac'); return part('list', [], branches);
    }
    if (name === '{') { i++; const body = some(); expect('}'); return part('list', body); }
    if (name === '[[') { const end = /\s\]\](?=[\s;&|)]|$)/.exec(line.slice(i)); i = end ? i + end.index + end[0].length : line.length; return whole(); }
    if (name === 'function') { i += name.length; word(); if (blank(), line[i] === '(') close(); return defined(); }
    if (CLOSES.has(name)) { broken = true; return simple([]); }
    if (name === '!' || name === 'time') { i += name.length; blank(); const rest = name === 'time' && /^[;&\n)]?$/.test(line[i] ?? '') ? simple([]) : command(); return name === '!' ? { ...rest, words: [{ text: name, open: false }, ...rest.words] } : rest; }
    if (line.startsWith('((', i)) { close(); if (line[i - 2] === ')') return whole(); i = from; }
    if (line[i] === '(') { i++; const body = some(); if (line[i] === ')') i++; else broken = true; return part('subshell', body); }
    const words: Word[] = [];
    for (;;) {
      if (redirect()) continue;
      const next = argument();
      if (next) { words.push(next); continue; }
      if (line[i] !== '(') break;
      // Behind one word it defines a function. Any other parenthesis here is one the shell refuses.
      const start = i; close();
      if (words.length !== 1 || !/^\(\s*\)$/.test(line.slice(start, i))) { broken = true; break; }
      return defined();
    }
    if (i === from) broken = true;
    return simple(words);
  };
  const list = (): Unit[] => {
    const units: Unit[] = [], ended = (): boolean => { lines(); return broken || i >= line.length || line[i] === ')' || line.startsWith(';;', i) || line.startsWith(';&', i) || CLOSES.has(reserved()); };
    while (!ended()) {
      const from = i, pipes: Part[][] = [];
      do {
        const pipe: Part[] = [];
        do { lines(); broken ||= pipe.length > 0 && reserved() === '!'; pipe.push(command()); blank(); } while (line[i] === '|' && line[i + 1] !== '|' && (i += line[i + 1] === '&' ? 2 : 1));
        pipes.push(pipe);
      } while ((line.startsWith('&&', i) || line.startsWith('||', i)) && (i += 2));
      units.push({ pipes, background: line[i] === '&' || forks(pipes), text: line.slice(from, i).trim() });
      // Without a separator only what closes the list may follow, and one of its words only right behind another one or a bracket.
      if (line[i] === '&' || line[i] === ';' && !/[;&]/.test(line[i + 1] ?? '')) i++;
      else if (line[i] !== '\n' && (!ended() || !closed && CLOSES.has(reserved()))) broken = true;
    }
    return units;
  };
  /** A list inside another one: never empty, and a hundred deep is no line anybody writes. */
  const some = (): Unit[] => { const units = depth++ < 99 ? list() : []; depth--; broken ||= units.length === 0; return units; };
  const units = list();
  return broken || i < line.length ? [] : units;
}

/** Whether a list is one command that setsid -f starts in the background by itself. */
const forks = (pipes: Part[][]): boolean => pipes.length === 1 && pipes[0]!.length === 1 && /^(?:\S+ )*?(?:\/\S*\/)?setsid (?:-[cw]+ )*(?:-[cw]*f[cw]*|--fork) /.test(pipes[0]![0]!.words.map((word) => word.text.replaceAll(/\s/g, '_')).join(' '));
const secondsOf = (text: string | undefined): number | null => { const m = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(text ?? ''); return m ? Number(m[1]) * ({ m: 60, h: 3600, d: 86400 }[m[2]!] ?? 1) : null; };
interface Options { has: (...names: string[]) => boolean; of: (...names: string[]) => string | undefined; rest: Word[] }
/** The options of a program, a word of letters read letter by letter as getopt reads it. `valued` are the letters that take a value, `long` the long names that take the next word for one. */
function optionsOf(args: readonly Word[], valued: string, ...long: string[]): Options {
  const found = new Map<string, string>(), rest: Word[] = [];
  for (let n = 0; n < args.length; n++) {
    const { text } = args[n]!, equals = text.indexOf('=');
    if (text === '--') { rest.push(...args.slice(n + 1)); break; }
    if (text.startsWith('--')) { const name = text.slice(2, equals < 0 ? undefined : equals); found.set(name, equals >= 0 ? text.slice(equals + 1) : long.includes(name) ? args[++n]?.text ?? '' : ''); }
    else if (text.length < 2 || text[0] !== '-') rest.push(args[n]!);
    else for (let k = 1; k < text.length; k++) { const takes = valued.includes(text[k]!); found.set(text[k]!, takes ? text.slice(k + 1) || (args[++n]?.text ?? '') : ''); if (takes) break; }
  }
  return { has: (...names) => names.some((name) => found.has(name)), of: (...names) => names.map((name) => found.get(name)).find((value) => value !== undefined), rest };
}

/** What a process is found by: its name, and the command line that pkill -f reads. That has no quotes, no redirection and no nohup in it. `sure` when the shell fills in no part of it. */
interface Process { name: string; lines: string[]; sure: boolean }
/** A program with its words, and the limit that stands in front of it: null for one that is not known. */
interface Run { program: string; process: Process; args: Word[]; limit?: number | null }
/** What starts another program and is not in its command line, each with its letters that take a value. */
const STARTERS: Readonly<Record<string, string>> = { nohup: '', exec: 'a', command: '', builtin: '', env: 'uCS', setsid: '', time: 'fo', nice: 'n', ionice: 'cnpPu', stdbuf: 'ioe', sudo: 'CDghprRtTuU' };
function runOf(words: readonly Word[]): Run {
  const text = (n: number): string => words[n]?.text ?? '', name = (n: number): string => text(n).split('/').at(-1)!;
  let at = 0, sudo = -1, limit: number | null | undefined, called: string | undefined;
  for (;;) {
    if (text(at) === '!' || /^[A-Za-z_]\w*\+?=/.test(text(at))) { at++; continue; }
    if (name(at) === 'timeout') {
      for (at++; /^-./.test(text(at)); at++) if (/^(?:-[ks]|--kill-after|--signal)$/.test(text(at))) at++;
      const given = secondsOf(text(at++));
      if (given !== 0) limit = given === null || limit === null ? null : Math.min(given, limit ?? given);
      continue;
    }
    const valued = Object.hasOwn(STARTERS, name(at)) ? STARTERS[name(at)]! : null;
    if (valued === null || name(at) === 'command' && /^-[vV]/.test(text(at + 1))) break;
    if (name(at) === 'sudo') sudo = at;
    // exec -a gives the process another first word, and its command line is all it changes.
    if (name(at) === 'exec' && text(at + 1) === '-a') called = text(at + 2);
    for (at++; /^-./.test(text(at)); at++) if (text(at).length === 2 && text(at) !== '--' && valued.includes(text(at)[1]!)) at++;
  }
  const from = (n: number): string => words.slice(n).map((item) => item.text).join(' ');
  return { program: text(at), args: words.slice(at + 1), process: { name: name(at), lines: [called === undefined ? from(at) : [called, ...words.slice(at + 1).map((item) => item.text)].join(' '), ...(sudo < 0 ? [] : [from(sudo)])], sure: !words.slice(at).some((item) => item.open) }, ...(limit === undefined ? {} : { limit }) };
}
const SHELLS = /^(?:ba|da|a|k|z)?sh$/;
/** What stands behind -c of a shell, and whether that shell is the dash the hosts have as sh; null for anything else. */
function scriptOf({ process, args }: Run): [string, boolean] | null {
  if (!SHELLS.test(process.name)) return null;
  let n = 0, inline = false;
  for (; /^[-+]./.test(args[n]?.text ?? ''); n++) { const { text } = args[n]!; inline ||= /^-\w*c/.test(text); if (/^[-+]\w*[oO]$/.test(text)) n++; }
  return inline ? [args[n]?.text ?? '', /^(?:da|a)?sh$/.test(process.name)] : null;
}

/** Something nothing in its line limits: whether it never ends by itself either, its process, those that read what it writes into a pipe and end it with them, and the word timeout can stand in front of, if there is one. */
interface Open { name: string; endless: boolean; process: Process; readers: Process[]; limit: string | null }
interface Time { seconds: number; open: Open[] }
/** The shell that runs a list. A loop is no process of its own: it is this shell, or a copy of it with the same command line. */
interface Shell { process: Process; limit: string | null }
const TERMINAL: Shell = { process: { name: 'bash', lines: ['-bash'], sure: true }, limit: null };
const PEERS = new Set(['nc', 'ncat', 'telnet', 'ftp', 'tftp', 'ssh', 'scp', 'sftp', 'wget', 'h2load', 'ab', 'wrk', 'iperf', 'iperf3', 'hping3', 'socat']);
const READERS = /^(?:cat|tee|tr|cut|sort|uniq|wc|tail|od|xxd|hexdump|strings|nl|logger|gzip|sed|[gm]?awk|[ef]?grep)$/;
/** Whether the reader of a pipe takes in all it is given. Any other may stop earlier, and what writes to it ends then. */
function readsAll(part: Part): boolean {
  if (part.kind !== 'command') return part.reads === true;
  const { process: { name }, args, limit } = runOf(part.words), early = name === 'sed' ? /q/ : name.endsWith('awk') ? /exit/ : name.endsWith('grep') ? /^-\w*[mq]|^--(?:max-count|quiet|silent)/ : null;
  return limit === undefined && READERS.test(name) && !args.some((word) => early?.test(word.text));
}

/** The time of a command by its own words, or the command itself when nothing in them limits it. What is not known to wait counts as nothing. */
function commandTime(part: Part, launched: Time[]): Time {
  const run = runOf(part.words), { args } = run, { name } = run.process, texts = args.map((word) => word.text), file = texts.find((text) => !text.startsWith('-')), script = scriptOf(run);
  const open = (said = name, endless = false): Time => ({ seconds: 0, open: [{ name: said, endless, process: run.process, readers: [], limit: run.program }] });
  const takes = (seconds: number | null): Time => (seconds === null ? open() : { seconds, open: [] });
  if (run.limit !== undefined) return takes(run.limit ?? 0);
  if (script) return foreground(unitsOf(...script), { process: run.process, limit: run.program });
  if (SHELLS.test(name)) return file === undefined ? takes(0) : open(`${name} ${file}`);
  if (texts.some((text) => /^(?:-[Vh]|--(?:version|help))$/.test(text))) return takes(0);
  if (/^(?:python[\d.]*|perl|node)$/.test(name)) {
    if (texts[0] === '-m' && ['py_compile', 'compileall', 'pip', 'json.tool'].includes(texts[1] ?? '')) return takes(0);
    const code = texts.findIndex((text) => text === '-c' || text === '-e');
    return (code >= 0 ? /socket|urllib|http|connect|recv|sleep/.test(texts[code + 1] ?? '') : args.length > 0) ? open(`${name} ${code >= 0 ? texts[code] : file ?? texts[0]}`) : takes(0);
  }
  switch (name) {
    case 'sleep': return texts.some((text) => /^inf/.test(text)) ? open('sleep infinity', true) : takes(texts.reduce((sum, text) => sum + (secondsOf(text) ?? 0), 0));
    case 'curl': return takes(secondsOf(optionsOf(args, 'AbcCdDeEFHKmoPQrtTuUwxXyYz', 'max-time').of('m', 'max-time')));
    case 'nghttp': return takes(secondsOf(optionsOf(args, 'twWHdmpMcbr', 'timeout').of('t', 'timeout')));
    case 'h2load': return takes(secondsOf(optionsOf(args, 'nctimwWHpdrDTNB', 'duration').of('D', 'duration')));
    // With -l the time of -w does not count: it listens until somebody connects.
    case 'nc': { const { has, of } = optionsOf(args, 'iIMmOPpqsTVWwXx'); return takes(has('l') ? null : secondsOf(of('w'))); }
    case 'dig': {
      // dig waits 5 seconds three times over unless told otherwise.
      const told = (key: string): number | null => { const text = texts.find((item) => item.startsWith(`+${key}=`)); return text ? Number(text.split('=')[1]) : null; }, retry = told('retry');
      return takes((told('time') ?? told('timeout') ?? 5) * (told('tries') ?? (retry === null ? 3 : retry + 1)));
    }
    case 'ping': case 'ping6': {
      const { of } = optionsOf(args, 'ceFiIlmMNpQsStTwW'), count = secondsOf(of('c')), limit = secondsOf(of('w'));
      return limit === null && count === null ? open(name, true) : takes(limit ?? count! * Number(of('i') ?? 1) + (secondsOf(of('W')) ?? 0));
    }
    case 'tcpdump': {
      const { has } = optionsOf(args, 'BcCEFGijmMQrsTVwWyzZ');
      // So many packets end it, or so many files, and nobody knows when they come.
      return has('r', 'V', 'd', 'D', 'L', 'J', 'list-interfaces') ? takes(0) : open(name, !has('c') && !(has('G') && has('W')));
    }
    case 'tail': { const { has } = optionsOf(args, 'cns', 'pid'); return has('f', 'F', 'follow') ? open('tail -f', !has('pid')) : takes(0); }
    case 'watch': return open(name, !optionsOf(args, 'nq').has('g', 'chgexit', 'q', 'equexit'));
    case 'top': { const { of } = optionsOf(args, 'nduUpowE'), times = Number(of('n') ?? 0); return times ? takes((times - 1) * Number(of('d') ?? 3)) : open(name, true); }
    case 'openssl': return /^s_(?:client|time|server)$/.test(texts[0] ?? '') ? open(`openssl ${texts[0]}`, texts[0] === 's_server' && !texts.includes('-naccept')) : takes(0);
    // What the line has stopped is over for a wait behind it.
    case 'kill': case 'pkill': case 'killall': if (launched.length && !texts.includes('-0')) launched.splice(0, launched.length, { seconds: 0, open: [] }); return takes(0);
    // It waits for what the line put into the background, and otherwise for what an earlier line did.
    case 'wait': return !launched.length || launched.some((time) => time.open.length) ? open() : takes(Math.max(...launched.map((time) => time.seconds)));
    default: return PEERS.has(name) ? open() : takes(0);
  }
}
/** What a list keeps its shell waiting for: its pipes one after the other, the commands of a pipe at once, and of an if the longest branch. `launched` collects what goes into the background. */
function foreground(units: readonly Unit[], shell: Shell, launched: Time[] = []): Time {
  const total: Time = { seconds: 0, open: [] };
  for (const unit of units) {
    const time: Time = { seconds: 0, open: [] };
    for (const pipe of unit.pipes) {
      const parts = pipe.map((part): Time => {
        if (part.kind === 'command') return commandTime(part, launched);
        const body = foreground(part.body, shell, launched), branches = part.branches.map((branch) => foreground(branch, shell, launched));
        const loop: Open[] = part.steady === null ? [] : [{ name: part.steady, endless: part.endless, process: shell.process, readers: [], limit: shell.limit }];
        return { seconds: body.seconds * Math.max(1, part.passes ?? 1) + Math.max(0, ...branches.map((branch) => branch.seconds)), open: [...loop, ...body.open, ...branches.flatMap((branch) => branch.open)] };
      });
      time.seconds += Math.max(...parts.map((part) => part.seconds));
      time.open.push(...parts.flatMap((part, n) => {
        const behind = pipe.slice(n + 1), readers = behind.map((reader) => (reader.kind === 'command' ? runOf(reader.words).process : shell.process));
        return part.open.map((open) => ({ ...open, readers: [...open.readers, ...readers], endless: open.endless && behind.every(readsAll) }));
      }));
    }
    if (unit.background) { launched.push(time); continue; }
    total.seconds += time.seconds; total.open.push(...time.open);
  }
  return total;
}

export interface ForegroundTime { seconds: number; open: string[] }
/** The seconds a line may keep the terminal by its own words, and the commands in it that nothing limits. */
export function foregroundTime(line: string): ForegroundTime {
  const { seconds, open } = foreground(unitsOf(line), TERMINAL);
  return { seconds, open: open.map((item) => item.name) };
}

/** Why the executor may stop reading a host command before it ends, or null. limit is the timeout of the step in seconds. */
export function hostTimeProblem(line: string, timeout: unknown): string | null {
  const limit = typeof timeout === 'number' ? timeout : HOST_READ_SECONDS, { seconds, open } = foreground(unitsOf(line), TERMINAL);
  if (!open.length && seconds < limit) return null;
  const inFront = Math.max(1, Math.floor(limit) - 2), loop = open.find((item) => /^(?:while|until|for) /.test(item.name));
  const until = open.length > 0 && open.every((item) => !item.endless && /^(?:while|until|for) /.test(item.name)) ? 'until a command in it ends it, and the line does not say when that is' : 'and nothing in the line limits its time';
  const said = open.length ? `${[...new Set(open.map((item) => item.name))].join(', ')} runs in the foreground ${until}` : `the line may take ${seconds} s by its own words`;
  const limited = loop?.limit === null ? `timeout in front of a loop or a parenthesis is a syntax error: write timeout ${inFront} bash -c '<the loop>'` : `Write timeout ${inFront} in front of ${loop ? loop.limit : 'it'}`;
  return `${said}, while the executor reads its reply for ${limit} s${typeof timeout === 'number' ? '' : ' (keywords.timeout is absent)'}. A reply that comes later is taken for the reply of the next command, and every reading on this host is one command late from there on, in the following cases too. `
    + (open.length ? `${limited}, or timeout <seconds> with a larger keywords.timeout, or run it in the background into a file and read the file in a later step` : `Set keywords.timeout to ${Math.ceil(seconds) + 5} or more, or move the waiting into a SLEEP step`);
}

/** Signals that end nothing: 0 only asks whether the process is there. */
const HARMLESS = /^(?:SIG)?(?:0|L|CONT|18|STOP|19|TSTP|20|CHLD|17|URG|23|WINCH|28)$/i, SIGNAL = /^-(?:\d+|(?:SIG)?[A-Z]{3,}\d?)$/;
const matches = (pattern: string, line: string, fold = false): boolean => { try { return new RegExp(pattern, fold ? 'i' : '').test(line); } catch { return line.includes(pattern); } };
/** Whether pgrep or pidof with these words finds a process, or pkill or killall ends it. What the shell fills in may be any word. */
function finds({ process: { name }, args }: Run, target: Process): boolean {
  const named = name === 'killall' || name === 'pidof', given = args.find((word) => SIGNAL.test(word.text)), words = args.filter((word) => word !== given);
  const { has, of, rest } = named ? optionsOf(words, name === 'pidof' ? 'oS' : 'sunoyZ', 'signal', 'user') : optionsOf(words, 'dgGPstuUFOrq', 'signal', 'pgroup', 'group', 'parent', 'session', 'terminal', 'euid', 'uid', 'pidfile', 'older', 'delimiter');
  if (HARMLESS.test(given?.text.slice(1) ?? of('signal', ...(name === 'killall' ? ['s'] : [])) ?? 'TERM')) return false;
  if (named) return rest.some((word) => word.open || (has('r', 'regexp') ? matches(word.text, target.name) : word.text.split('/').at(-1) === target.name));
  if (has('F', 'pidfile') || !rest.length) return has('F', 'pidfile', 'P', 'parent', 'g', 'pgroup', 's', 'session', 't', 'terminal', 'u', 'euid', 'U', 'uid', 'G', 'group');
  const full = has('f', 'full');
  return rest.some((word) => word.open || full && !target.sure || (full ? target.lines : [target.name]).some((line) => matches(has('x', 'exact') ? `^(?:${word.text})$` : word.text, line, has('i', 'ignore-case'))));
}
/** Whether a pipe that hands on process numbers looked for this process by a name; undefined when it looks for none by name. */
function lookedUp(pipe: readonly Part[], target: Process): boolean | undefined {
  const runs = pipe.map((part) => runOf(part.words)), search = runs.find((run) => /^(?:pgrep|pidof)$/.test(run.process.name));
  if (search) return finds(search, target);
  const filter = runs.some((run) => run.process.name === 'ps') ? runs.filter((run) => /^[ef]?grep$/.test(run.process.name)).map(({ args }) => ({ args, ...optionsOf(args, 'efmABC') })).find((options) => !options.has('v')) : undefined;
  if (!filter) return undefined;
  const several = filter.args.flatMap((word, n, all) => (/^-\w*e$/.test(word.text) ? [all[n + 1]?.text ?? ''] : [])), patterns = several.length ? several : [filter.of('e') ?? filter.rest[0]?.text ?? ''];
  return !target.sure || filter.rest[0]?.open === true || patterns.some((pattern) => target.lines.some((line) => matches(pattern, line, filter.has('i'))));
}
/** Whether a command ends a process: by a number, which says nothing here but where `numbered` knows it, or by what it looks for. */
function ends(run: Run, pipe: readonly Part[], target: Process, numbered: (text: string) => boolean): boolean {
  const { process: { name } } = run, texts = run.args.map((word) => word.text);
  if (name === 'pkill' || name === 'killall') return finds(run, target);
  if (name === 'fuser') return texts.some((text) => /^-[a-z]*k/.test(text));
  if (/^(?:python[\d.]*|perl)$/.test(name)) return texts.some((text) => /\bp?kill|terminate/.test(text));
  if (name !== 'kill' && name !== 'xargs') return /^(?:reboot|shutdown|poweroff|halt)$/.test(name);
  const at = name === 'kill' ? 0 : texts.findIndex((text) => /^(?:\/\S*\/)?kill$/.test(text)) + 1, [first = '', second = ''] = texts.slice(at);
  if (name === 'xargs' && at === 0) return texts.some((text, n) => SHELLS.test(text) && texts.slice(n + 1).some((script) => /(?:^|[\s;&|])kill\s+(?!-0\b)/.test(script))) && (lookedUp(pipe, target) ?? true);
  // The signal is a word of its own, -s TERM, or part of one, -TERM, -9 or -sTERM.
  const apart = /^(?:-[sn]|--signal)$/.test(first), joined = !apart && /^-(?!-$)./.test(first), signal = apart ? second : joined ? first.replace(/^-(?:-signal=|s(?=[A-Z\d])|n(?=\d))?/, '') : 'TERM';
  if (HARMLESS.test(signal)) return false;
  if (name === 'xargs') return lookedUp(pipe, target) ?? true;
  return texts.slice(at + (apart ? 2 : joined ? 1 : 0)).some((text) => {
    const inner = /\$\(([\s\S]*)\)|`([^`]*)`/.exec(text);
    return inner ? lookedUp(unitsOf(inner[1] ?? inner[2]!).flatMap((unit) => unit.pipes.flat()), target) ?? true : text !== '--' && numbered(text);
  });
}

/** What a line puts into the background: `inner` is the scope inside it, and `jobs` are those of the shells that have a job with this in it. */
interface Started { text: string; open: Open[]; inner: string; jobs: string[] }
/** The commands of the lines of a terminal in the order in which they stand. `scope` names the shell that runs one, behind those around it. */
interface Mark { step: number; scope: string; pipe: readonly Part[]; run?: Run; started?: Started }
function marksOf(line: string, step: number, next: () => number): Mark[] {
  const walk = (units: readonly Unit[], shell: Shell, scope: string, around: string[], limited: boolean): Mark[] => units.flatMap((unit) => {
    const inner = unit.background ? `${scope}${next()}/` : scope, jobs = unit.background ? [...around, scope] : around;
    const started: Mark[] = unit.background ? [{ step, scope, pipe: [], started: { text: unit.text, open: limited ? [] : foreground([{ ...unit, background: false }], { ...shell, limit: null }).open, inner, jobs } }] : [];
    return [...started, ...unit.pipes.flatMap((pipe) => pipe.flatMap((part): Mark[] => {
      const own = pipe.length > 1 || part.kind === 'subshell' ? `${inner}${next()}/` : inner;
      if (part.kind !== 'command') return walk([...part.body, ...part.branches.flat()], shell, own, jobs, limited);
      const run = runOf(part.words), script = scriptOf(run);
      if (!script) return [{ step, scope: own, pipe, run }];
      const text = unitsOf(...script), within: Shell = { process: run.process, limit: run.program }, time = foreground(text, within);
      // A limit ends what the shell behind it has put into the background only if that shell is still there when it is reached.
      return walk(text, within, `sh${next()}/`, jobs, limited || run.limit !== undefined && (time.open.length > 0 || time.seconds >= (run.limit ?? 0)));
    }))];
  });
  return walk(unitsOf(line), TERMINAL, '', [], false);
}
/** Whether a command behind the one that started it ends what is open there, or a trap does that its shell has set. */
function stopped(marks: readonly Mark[], at: number, { process, readers }: Open): boolean {
  const { step, scope, started } = marks[at]!;
  return marks.some((mark, n) => {
    if (mark.run?.process.name === 'trap') return mark.step === step && mark.run.args.some((word) => /kill/.test(word.text));
    return n > at && mark.run !== undefined && [process, ...readers].some((target) => ends(mark.run!, mark.pipe, target, (text) => {
      // A job number ends all that its line has started. $! is the number of the last command its shell put into the background, and of nothing in it.
      if (text[0] === '%') return started!.jobs.some((job) => mark.scope.startsWith(job));
      return !text.includes('$!') || mark.scope.startsWith(scope) && marks.findLastIndex((other, k) => k < n && other.started !== undefined && mark.scope.startsWith(other.scope) && !mark.scope.startsWith(other.started.inner)) === at;
    }));
  });
}
const counter = (): (() => number) => { let n = 0; return () => ++n; };
/** What never ends by itself of the commands a line starts in the background, each as it is written. */
export const backgroundEndless = (line: string): string[] => marksOf(line, 0, counter()).flatMap(({ started }) => (started?.open.some((open) => open.endless) ? [started.text] : []));
/** The programs that a line runs, each once: those behind nohup, timeout and the like, and those in the text that a shell gets with -c, too. What the shell does itself, such as cd, is among them. */
export const programsOf = (line: string): string[] => [...new Set(marksOf(line, 0, counter()).flatMap(({ run }) => (run && /^[A-Za-z][\w+.-]*$/.test(run.process.name) ? [run.process.name] : [])))];
/** Whether a line stops what another one of the same terminal has put into the background. */
export function stopsCommand(line: string, running: string): boolean {
  const next = counter(), marks = [...marksOf(`${running} &`, 0, next), ...marksOf(line, 1, next)], at = marks.findIndex((mark) => mark.started !== undefined), open = marks[at]?.started?.open ?? [];
  return open.length > 0 && open.every((item) => stopped(marks, at, item));
}

/** The ways to end this one. A loop typed at the terminal has no command line of its own and takes nothing in front of it. The sh of the hosts is dash, which refuses the loops only bash knows. The number of the loop alone, without the minus sign, leaves the program it runs. */
function waysToEnd({ process, limit, readers }: Open): string {
  if (process === TERMINAL.process) return `The terminal's own shell runs it, whose command line is only its name: pkill -f finds no word of it, and timeout in front of a loop or a parenthesis is a syntax error. Start it as timeout <seconds> bash -c '<the loop>' &${readers.length ? '' : ', or write echo $! >/tmp/<name>.pid right behind its & and end the plan with kill -- -$(cat /tmp/<name>.pid), which ends the loop and what it runs'}.`;
  return limit === null ? 'Stop it at the end of the plan with pkill -f <a word of the text behind -c>.' : `Write timeout <seconds> in front of ${limit}, or stop it at the end of the plan with pkill -f <a word of its command line>; a redirection is no part of that line.`;
}
/** The command of a step on a test host, and the host it is typed on. isHostShell says what a call is by the profile of the run. */
export function hostLine(step: unknown, isHostShell: (object: string, method: string) => boolean): { host: string; line: string; timeout: unknown } | null {
  if (!isRecord(step) || typeof step.object !== 'string' || typeof step.method !== 'string' || !Array.isArray(step.args) || typeof step.args[0] !== 'string' || !isHostShell(step.object, step.method)) return null;
  return { host: `${step.object}.${step.method}`, line: step.args[0], timeout: isRecord(step.keywords) ? step.keywords.timeout : undefined };
}
/**
 * The endless commands a case leaves running on its hosts: started in the background and stopped by no later step on that host. The next cases share
 * the host: a loop left there sent a request a second to an address they use, and the counts of eight cases were off.
 */
export function leftRunning(steps: readonly unknown[], isHostShell: (object: string, method: string) => boolean): Array<{ step: number; message: string }> {
  const hosts = new Map<string, Mark[]>(), next = counter();
  for (const [i, step] of steps.entries()) {
    const typed = hostLine(step, isHostShell);
    if (typed) hosts.set(typed.host, [...(hosts.get(typed.host) ?? []), ...marksOf(typed.line, i, next)]);
  }
  return [...hosts.values()].flatMap((marks) => marks.flatMap(({ step, started }, at) => {
    const open = started?.open.find((item) => item.endless && !stopped(marks, at, item)), text = started?.text ?? '';
    return open ? [{ step, message: `"${text.length > 120 ? `${text.slice(0, 120)}…` : text}" goes on after the case: it never ends by itself, and no later step on this host stops it. The following cases run on the same host. ${waysToEnd(open)}` }] : [];
  })).sort((a, b) => a.step - b.step);
}

/** The host commands of lowered steps that may keep the terminal longer than the executor reads. */
export function hostTimeProblems(steps: readonly unknown[], isHostShell: (object: string, method: string) => boolean): Array<{ step: number; message: string }> {
  return steps.flatMap((step, i) => {
    const typed = hostLine(step, isHostShell), message = typed && hostTimeProblem(typed.line, typed.timeout);
    return message ? [{ step: i, message }] : [];
  });
}
