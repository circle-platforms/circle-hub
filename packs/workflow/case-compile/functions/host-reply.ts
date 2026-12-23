// Which command a reply read from a test host belongs to. The executor reads until it sees the prompt. Two things make it stop too early, and
// from there on every reading of that host is one command behind, in the cases after it too, which share the session:
//  - a command that outlives the time it waits (host-time.ts), and
//  - a command that fills the terminal line to its last column: the shell then draws the prompt line again, and the prompt in that is taken for the
//    end of the command (RPZ compile of 2026-12-16 to 12-19, bash on an 80-column terminal: 14 of 17 such commands lost their reply at once).
// The text of a reading begins with the echo of the command it answers, which is how the owner is told, where the program does not say it itself.

import { scriptLine } from './generated/skills/command-tools/plan-lowering/host-script.ts';

export type ReplyOwner = { kind: 'own' } | { kind: 'other'; command: string } | { kind: 'none' } | { kind: 'unknown' };

const visible = (text: string): string => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[\s\x00-\x1f]+/g, '');
/** Where the echo of a command ends in what was read, or -1. A terminal that wraps an echo sends the character at the edge twice. */
function echoEnd(got: string, words: string): number {
  let i = 0;
  for (let j = 0; j < words.length; i++) {
    if (got[i] === words[j]) j++;
    else if (i === 0 || got[i] === undefined || got[i] !== got[i - 1]) return -1;
  }
  return i;
}
const DIG_ARGUMENTS = /<<>> DiG [^<]*<<>> (.*)/;
const REDRAWN_PROMPT = /^[^\s]{1,80}?[#$>]$/;

/** `text` is what a reading was given; `sent` are the commands the host was sent up to it, the last being the one it reads. */
export function replyOwner(text: string, sent: readonly string[]): ReplyOwner {
  const got = visible(text), own = visible(sent.at(-1) ?? '');
  if (!got || !own) return { kind: 'unknown' };
  // dig prints the arguments it was run with, which settles it also where the echo is this command's and the answer behind it an earlier one's.
  const run = DIG_ARGUMENTS.exec(text)?.[1], asked = /^dig\s+(.*)$/.exec(sent.at(-1)!.trim())?.[1];
  if (run !== undefined && asked !== undefined) {
    const words = (line: string): string => visible(line.replace(/(\+subnet)=[^\s+@]+/g, '$1'));
    return words(run) === words(asked) ? { kind: 'own' } : { kind: 'other', command: `dig ${run.replace(/\s+/g, ' ').trim()}` };
  }
  const end = echoEnd(got, own);
  if (end >= 0) {
    const rest = got.slice(end);
    return rest.endsWith(own) && REDRAWN_PROMPT.test(rest.slice(0, -own.length)) ? { kind: 'none' } : { kind: 'own' };
  }
  // The longest first: one command may be the beginning of another.
  const earlier = [...new Set(sent.slice(0, -1).reverse())].filter((command) => { const words = visible(command); return words.length > 0 && echoEnd(got, words) >= 0; }).sort((a, b) => b.length - a.length)[0];
  return earlier === undefined ? { kind: 'unknown' } : { kind: 'other', command: earlier };
}

const HOST_LINE = /^(?:\d{4}-\d\d-\d\d \S+ )?\s*(\S+)\s+executes command: (.*?)\r?$/, DEVICE_LINE = /sends command in /, ENTRY = /#{4,}|executes command: |sends command in /;
const CHECK_LINE = { failed: /#{2,}\s*Fail Num\s*(\d+)\s*:/, passed: /#{2,}\s*Success Num\s*(\d+)\s*:/ }, CLOSING = /#{3,}\s*The (?:failed|passed) check point num/i, STAMP = /^\d{4}-\d\d-\d\d \S+ /;

export interface MisreadCheck { n: number; command: string }
/** Of the failed (or the passed) checks of a runner log, those on a host that were given the reply of another command, or none. */
export function misreadChecks(log: string, which: 'failed' | 'passed' = 'failed'): MisreadCheck[] {
  const lines = log.split('\n'), sent = new Map<string, string[]>(), seen = new Set<string>(), out: MisreadCheck[] = [];
  let host: string | null = null;
  for (const [at, line] of lines.entries()) {
    if (CLOSING.test(line)) break;
    const h = HOST_LINE.exec(line);
    // What a script printed is read from a file, not from the terminal: it is never the reply of another command.
    if (h) { host = scriptLine(h[2]!) === null ? h[1]! : null; sent.set(h[1]!, [...(sent.get(h[1]!) ?? []), h[2]!]); continue; }
    if (DEVICE_LINE.test(line)) { host = null; continue; }
    const check = CHECK_LINE[which].exec(line);
    if (!check || seen.has(check[1]!)) continue;
    seen.add(check[1]!);
    if (host === null) continue;
    const text: string[] = [];
    for (let i = at + 1; i < lines.length && !ENTRY.test(lines[i]!); i++) text.push(lines[i]!.replace(STAMP, ''));
    const owner = replyOwner(text.join('\n'), sent.get(host)!);
    if (owner.kind === 'other' || owner.kind === 'none') out.push({ n: Number(check[1]), command: owner.kind === 'other' ? owner.command : sent.get(host)!.at(-1)! });
  }
  return out;
}
