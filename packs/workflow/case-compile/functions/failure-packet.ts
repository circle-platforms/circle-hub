// failure-packet@1: the material a failure analysis is handed (decision 263). Every part of it is one of four things, and says which:
// a verbatim excerpt with its file, lines and digest; a reference into the knowledge the run locked; a value computed by a rule from the
// inputs it lists; a verdict of the device. What a model wrote earlier is in it only as "unconfirmed". What cannot be established is listed
// under unknown, never guessed. The packet is checked against the files it names before it is handed out (packetProblems), and the
// conclusion names its evidence by lines, so the passage is taken by the program (evidenceOf).
//
// Nothing here is cut to a size of its own choosing. The runner log and the device sessions of a case are given whole (in the 312 logs of
// the compile this was built on the longest has 382 lines, and a case's sessions together stay under 11,000 characters), and every command
// the plan sends gets its entry (24 at most there, 15,000 characters together): an analysis that was given part of a file read the rest anyway.
// Three things are not printed as they stand in the files. The plan that ran brings its scripts, up to 30,000 characters each, and says what it had no room
// for; the packed text of a file that a plan sends is left out, for nobody can read it; and a passage that stands above already is named by its lines.
import { foundIn, foundSaid, printedUnder, type Found, type LooksFor } from './found-count.ts';
import { misreadChecks } from './host-reply.ts';
import { LEADING_PROMPT, type LongName } from './generated/skills/failure-attribution/attribution/core.ts';
import { scriptLine } from './generated/skills/command-tools/plan-lowering/host-script.ts';
import type { NumberCheck } from './number-check.ts';
import { decodeHorizontalScrollRedraw } from './terminal-line.ts';
import { dividedReplies, scriptLines, type DeviceCall, type DividedReplies, type HostProgram, type LookedFor, type ScriptLines } from './packet-facts.ts';
import { createHash } from 'node:crypto';

export const FAILURE_PACKET_SCHEMA = 'failure-packet@1';

export interface PacketSource { file: string; sha256: string; lines: number }
/** cut: the file came back without its beginning. */
export interface PacketExcerpt { id: string; kind: 'verbatim'; source: PacketSource; from_line: number; to_line: number; text: string; cut?: true; cut_end?: true }
/**
 * text: what the check looks for, as the plan has it. late: the command whose reply the check was given instead of its own, where the readings of a host run one command behind. step is the place of the check in the runner log; command is the
 * call of the plan whose output the check reads, or null where that is not established, and call its number there. An executor_check is none of the plan: the executor records a failure of its own as a check that failed.
 * found: for a check that counts or wants a number, what that output has of it.
 */
export interface PacketFailedCheck { id: string; lines: number[]; step: number | null; check: LoggedCheck['check'] | 'expected_count_differs' | 'executor_check'; text: string; command: string | null; call?: string; marker: string; excerpt: string; late?: string; found?: Found }
/** names: the names of 64 characters and more in it, with their measured length. */
export interface PacketRejection { kind: 'verdict'; source: 'syntax_rejected' | 'execution_refused'; session?: string; command: string; reply?: string[]; names?: LongName[] }
export interface PacketCommand { id: string; kind: 'reference'; command: string; path: string; text: string }
export interface PacketRound { round: number; verdict: string; analysis?: { kind: 'unconfirmed'; judged: string; cause?: string; remedy: string } }
export interface FailurePacket {
  schema: typeof FAILURE_PACKET_SCHEMA;
  made_by: { tool: string; pack: string };
  case: { autoid: string; round: number };
  run: { verification_run: string; job: string };
  /** basis: where no check failed, what the returns say the verdict rests on. */
  verdict: { kind: 'verdict'; value: string; from: 'device_report'; basis?: string[] };
  checks: { kind: 'computed'; failed: number; declared_failed: number | null; counted_from: string | null };
  failed_checks: PacketFailedCheck[];
  /** What the texts of the plan and its replies say of the failed checks (packet-facts.ts). */
  script_lines?: ScriptLines[];
  divided_replies?: DividedReplies[];
  /** The device output files of this case in this round, each whole: E1 is the runner log, S1 and on are the device sessions. */
  excerpts: PacketExcerpt[];
  /** The calls of the plan that a device ran and printed nothing for, where the executor writes no file of such a call: without a word on them they read as lost. */
  printed_nothing?: string[];
  rejected: PacketRejection[];
  /** Why the list of rejected and refused commands says nothing where it is empty. */
  not_looked_for?: string;
  /** The plan that ran: the sentence of its writer, its calls with the texts they need, and what it expects. left_out: what of them had no room. timed: what the seconds before the calls are. */
  plan: { kind: 'verbatim'; source: PacketSource; summary: string; calls?: string[]; timed?: string; expects?: string[]; left_out?: string[] } | null;
  commands: PacketCommand[];
  same_batch: { kind: 'computed'; rule: 'verdict_not_pass'; of: number; failed: number; same_check?: string[] } | null;
  /** The other cases of the round whose checks read a device command that a failed check of this case reads, by the place of the command in the tree this run locked. */
  same_command?: PacketSameCommand[];
  /** Numbers that differ between the first and the last answer to one command in one session. */
  changes?: Array<{ kind: 'computed'; session: string; command: string; rows: Array<{ name: string; from: number; to: number }> }>;
  rounds: PacketRound[];
  unknown: string[];
}
/** One case of the round, with the log that holds the answer it was given. */
export interface PacketPeer { case: string; log: string }
export interface PacketSameCommand { kind: 'computed'; command: string; failed: PacketPeer[]; passed: PacketPeer[] }
export interface PacketFile { file: string; text: string }
export interface FailurePacketInput {
  pack: string; autoid: string; round: number; verificationRun: string; job: string; verdict: string;
  log: PacketFile | null;
  sessions: PacketFile[];
  rejected: PacketRejection[];
  not_looked_for?: string;
  basis?: string[];
  plan: { file: string; text: string; summary: string; calls?: string[]; timed?: string; expects?: string[]; left_out?: string[] } | null;
  /** The steps and the checks of the plan that ran, as they were sent. */
  sent?: PlanSent | null;
  /** What the sessions have of what the checks of the plan count, or of the numbers they want, by the call that each reads. */
  counted?: ReadonlyArray<{ number: string; check: LooksFor; found: Found }>;
  /** The texts that plan brought to the test hosts, and its calls to the devices with their replies. */
  programs?: readonly HostProgram[];
  device_calls?: readonly DeviceCall[];
  printed_nothing?: string[];
  commands: Array<{ command: string; path: string | null; text: string }>;
  batch: { of: number; failed: number; same_check?: string[] } | null;
  same_command?: PacketSameCommand[];
  rounds: PacketRound[];
}

export const sha256Text = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
// A line ends where the client's file reader ends it: at CRLF, LF or a lone CR. A terminal that redraws its prompt writes lone CRs, and an
// analysis counts lines both in the task file and in the device file itself, so one count has to hold for the two.
const LINE_END = /\r\n|\n|\r/g;
const linesOf = (text: string): string[] => text.split(LINE_END);
/** Lines from to to (1-based) as they stand in the text, with the line ends between them: a quote is compared with the device output by its bytes. */
function linesAsWritten(text: string, from: number, to: number): string {
  const ends = [...text.matchAll(LINE_END)];
  return text.slice(from === 1 ? 0 : ends[from - 2]!.index + ends[from - 2]![0].length, ends[to - 1]?.index ?? text.length);
}
const whole = (id: string, file: PacketFile, cut: boolean, cut_end = false): PacketExcerpt => ({ id, kind: 'verbatim', source: { file: file.file, sha256: sha256Text(file.text), lines: linesOf(file.text).length }, from_line: 1, to_line: linesOf(file.text).length, text: file.text, ...(cut ? { cut: true } : {}), ...(cut_end ? { cut_end: true } : {}) });

/**
 * Whether a file came back without its beginning. The executor component says so in the first line. The gateway alone does not: its log then
 * begins at a later step, without the banner of the case that stands before the first one.
 */
const LEFT_OUT = /^\(\d+ characters before this line are left out\)/, FIRST_STEP = /#{7}\s+step(\d+)\s*:/;
export function beginningMissing(text: string): boolean {
  if (LEFT_OUT.test(text)) return true;
  const first = FIRST_STEP.exec(text);
  return first !== null && Number(first[1]) > 2 && !text.slice(0, first.index).includes('case discription');
}

/** What the gateway alone keeps of a session, as returns made before the executor component have it, without a word on it. */
export const SESSION_RETAINED_CHARS = 12_000;
export const SESSION_RETENTION_NEAR_CHARS = 11_000;
/** Whether a session has the first command that the plan sends to it: then nothing before it is missing. The gateway hides a path, so what stands before one is compared. */
function has(text: string, first: string | undefined): boolean {
  const bare = (words: string): string => words.replace(/\s+/g, ''), sent = bare(first ?? '').split('/')[0]!.slice(0, 24);
  return sent.length > 5 && bare(text).includes(sent);
}
/**
 * Whether a session is without its beginning. It says so, or it begins at a prompt, or it is as long as the gateway alone keeps one: that drops whole lines, so of 633 sessions of one compile 58
 * began at the prompt of a later command, with 9,860 characters and more, and no whole one began so. A session that has its first command is whole however long it is.
 */
export const sessionCut = (text: string, first?: string, file = ''): boolean => !ofOneStep(file) && (beginningMissing(text)
  || !has(text, first) && (LEADING_PROMPT.test(text) || text.length >= SESSION_RETENTION_NEAR_CHARS && text.length <= SESSION_RETAINED_CHARS));

/**
 * The file an executor writes of one step, where it returns each step in files of its own that are named after the row of the workbook. It begins with the command, so nothing is missing before it, and no prompt
 * stands behind it. Of a long output it holds the first 8,192 characters, a few less where a path or a login in them was replaced.
 */
const STEP_FILE = /(?:^|\/)cli-\d+\.txt$/;
export const STEP_FILE_CHARS = 8_192;
export const ofOneStep = (file: string): boolean => STEP_FILE.test(file);
/** Whether such a file is without the end of its output. */
export const stepFileFull = (file: string, text: string): boolean => ofOneStep(file) && text.length >= STEP_FILE_CHARS - 200;

/** What the gateway puts in the place of a path in what it returns. */
export const HIDDEN_PATH = '<internal-path>';

const STEP_BEGINS = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)\s+#{3,}\s*step\s*\d+\s*:(.*)$/i, CLOSING_LIST = /#{3,}\s*The (?:failed|passed) check point num/i;
/**
 * The second at which each step of a plan began, by its place in the plan and counted from the first step the log has. The log numbers the checks too and names a step by its description. A
 * description that several steps have is placed where the log has it as often: a log without its beginning does not say which of them it shows.
 */
export function stepSeconds(logText: string, descriptions: ReadonlyArray<string | undefined>): Map<number, number> {
  const words = (text: string): string => text.replace(/\s+/g, ' ').trim(), logged = new Map<string, number[]>(), planned = new Map<string, number[]>(), seconds = new Map<number, number>();
  for (const line of linesOf(logText)) {
    if (CLOSING_LIST.test(line)) break;
    const [, day, time, named] = STEP_BEGINS.exec(line) ?? [];
    if (named?.trim()) logged.set(words(named), [...(logged.get(words(named)) ?? []), Date.parse(`${day}T${time}Z`) / 1000]);
  }
  descriptions.forEach((text, at) => { if (text?.trim()) planned.set(words(text), [...(planned.get(words(text)) ?? []), at]); });
  for (const [text, places] of planned) { const times = logged.get(text); if (times?.length === places.length) places.forEach((place, n) => seconds.set(place, times[n]!)); }
  // Seconds that are all the same tell nothing: of a log that was cut only the clean-up is left.
  const first = Math.min(...seconds.values()), last = Math.max(...seconds.values());
  return new Map(first === last ? [] : [...seconds].map(([place, at]) => [place, at - first]));
}

const FAIL_LINE = /#{2,}\s*Fail Num\s*(\d+)\s*:\s*(.*)$/, STEP_LINE = /#{3,}\s*step\s*(\d+)/i, DECLARED_LINE = /The failed check point num:\s*(\d+)/, COMMAND_LINE = /(?:executes command|sends command in \w+)\s*[:：]?\s*(.+?)\s*$/i;
/** The failed checks a runner log marks, one per "Fail Num <n>". The runner writes each where it happened and again in its closing list: every line is kept. `on` is the host or the device the command went to. */
export interface LoggedCheck { n: number; lines: number[]; step: number | null; described: string | null; command: string | null; on: string | null; marker: string; expected: string; check: 'expected_text_missing' | 'unexpected_text_found' | 'other'; late?: string }
const HOST_LINE = /^(?:\d{4}-\d\d-\d\d \S+ )?\s*(\S+)\s+executes command: (.*)$/, SENT_TO = /(\S+)(?: - sends command in \w+|\s+executes command)\s*[:：]/, NEXT_ENTRY = /#{4,}|executes command: |sends command in /;
/**
 * The lines on which the framework logs in to a host for the script a step runs there: it sends "true" first, and the runner's own line for the script
 * follows on that host in the same step. They are no command of the plan.
 */
export function scriptLogins(lines: readonly string[]): ReadonlySet<number> {
  const found = new Set<number>();
  let open: { at: number; host: string } | null = null;
  lines.forEach((text, at) => {
    const sent = HOST_LINE.exec(text);
    if (!sent) { if (STEP_LINE.test(text)) open = null; return; }
    if (open !== null && open.host === sent[1] && scriptLine(sent[2]!) !== null) found.add(open.at);
    open = sent[2]!.trim() === 'true' ? { at, host: sent[1]! } : null;
  });
  return found;
}
/**
 * The command whose reply a check on a host was given, where that is not the command it follows. The log prints the text a check searched, and
 * the text begins with the echo of its command: with the readings one command behind, it is the echo of an earlier one.
 */
function lateReply(lines: readonly string[], at: number, sent: readonly string[]): string | undefined {
  const own = sent.at(-1);
  if (own === undefined) return undefined;
  const text: string[] = [];
  for (let i = at + 1; i < lines.length && !NEXT_ENTRY.test(lines[i]!); i++) text.push(lines[i]!.replace(/^\d{4}-\d\d-\d\d \S+ /, ''));
  const first = text.find((line) => line.trim() !== '')?.trim() ?? '', head = text.join('\n').slice(0, 700);
  const answers = (command: string): boolean => command.length >= 12 && (first.slice(0, 12) === command.slice(0, 12) || head.includes(command.slice(-9)));
  return !first || first.startsWith(own.slice(0, 12)) || head.includes(own.slice(-9)) ? undefined : sent.slice(0, -1).findLast(answers);
}
/** What a check searched, which the log prints under it where it happened. `line` is the number of its line. */
function searchedText(lines: readonly string[], line: number): string[] {
  let end = line;
  while (end < lines.length && !NEXT_ENTRY.test(lines[end]!)) end++;
  return lines.slice(line, end).map(lineSaid);
}
export function failedChecksOfLog(logText: string): { checks: LoggedCheck[]; declared: number | null } {
  const byNumber = new Map<number, LoggedCheck>();
  let step: number | null = null, described: string | null = null, command: string | null = null, on: string | null = null, declared: number | null = null;
  const lines = linesOf(logText), sentTo = new Map<string, string[]>();
  let host: string | null = null;
  lines.forEach((text, at) => {
    const h = HOST_LINE.exec(text); if (h) { host = scriptLine(h[2]!) === null ? h[1]! : null; sentTo.set(h[1]!, [...(sentTo.get(h[1]!) ?? []), h[2]!]); } else if (/sends command in /.test(text)) host = null;
    const s = STEP_LINE.exec(text); if (s) { step = Number(s[1]); described = /^.*?step\s*\d+\s*:\s*(.*?)\s*$/i.exec(text)?.[1] ?? null; }
    // The closing list repeats every check after the last step: it says nothing of the step a check belongs to.
    if (CLOSING_LIST.test(text)) { step = null; described = null; command = null; on = null; host = null; }
    const c = COMMAND_LINE.exec(text); if (c) { command = scriptLine(c[1]!) ?? c[1]!; on = SENT_TO.exec(text)?.[1] ?? null; }
    const d = DECLARED_LINE.exec(text); if (d) declared = Number(d[1]);
    const f = FAIL_LINE.exec(text); if (!f) return;
    const have = byNumber.get(Number(f[1]));
    if (have) have.lines.push(at + 1); else byNumber.set(Number(f[1]), { n: Number(f[1]), lines: [at + 1], step, described, command, on, marker: text.trim(), expected: f[2]!.replace(/^(?:fail|successed) to find(?::\s*|\s+)/i, '').replace(/\s+in\s*:?\s*$/i, '').trim(), check: /^fail to find/i.test(f[2]!) ? 'expected_text_missing' : /^successed to find/i.test(f[2]!) ? 'unexpected_text_found' : 'other', ...((late) => (late === undefined ? {} : { late }))(host === null ? undefined : lateReply(lines, at, sentTo.get(host)!)) });
  });
  // Two readings of the same question: the echo of a whole command, and what dig says of itself. Either is enough.
  for (const { n, command: other } of misreadChecks(logText)) { const row = byNumber.get(n); if (row && row.late === undefined) row.late = other; }
  return { checks: [...byNumber.values()].sort((a, b) => a.n - b.n), declared };
}

/**
 * steps[].number: the number of the call in the plan as it is shown. line: the call as its host or device reads it. count: the check asks for the text exactly so many times. expects[].number: it
 * asks for a number beside the text, in words, with the pattern that the log prints and what the plan has. saved: a check asks for a text that the plan saved as it ran, and does not hold.
 */
export interface PlanSent { steps: Array<{ number?: string; description?: string; command: string; line?: string }>; expects: Array<{ text: string; after: number; count?: number; number?: { says: string; pattern: string } & Partial<NumberCheck> }>; saved?: true }
/** The runner writes a run of blanks in an expected text as the pattern it searches for, and escapes the signs of a pattern. */
export const searched = (text: string): string => text.replaceAll('[ \\t]+', ' ').replace(/\\([^\w\s])/g, '$1').replace(/\s+/g, ' ').trim();
/** What the log says a check of the plan did not find: the text, and behind it the count where the check asks for one ("fail to find <pattern> <n> times in:"). */
const asked = (e: PlanSent['expects'][number]): string => (e.count === undefined ? searched(e.number?.pattern ?? e.text) : `${searched(e.text)} ${e.count} times`);
/** What a failed check looked for. The pattern of a number tells a reader nothing, so the plan says it. */
const lookedFor = (check: LoggedCheck, sent: PlanSent | null | undefined): string => sent?.expects.find((e) => e.number && asked(e) === searched(check.expected))?.number?.says ?? searched(check.expected);
/**
 * The call whose output a failed check reads. The plan says it (expects[].after); the log says which step the check follows, by the step's own
 * description. The last command the log names before the check is not the answer: in 110 checks of two rounds it was another call 32 times.
 */
export const checkedCall = (check: Pick<LoggedCheck, 'described' | 'expected'>, sent: PlanSent | null | undefined): string | null => checkedStep(check, sent)?.command ?? null;
export function checkedStep(check: Pick<LoggedCheck, 'described' | 'expected'>, sent: PlanSent | null | undefined): PlanSent['steps'][number] | null {
  if (!sent) return null;
  const text = searched(check.expected), read = sent.expects.filter((e) => asked(e) === text).map((e) => e.after);
  const at = check.described === null ? [] : sent.steps.flatMap((step, i) => (step.description?.replace(/\s+/g, ' ').trim() === check.described!.replace(/\s+/g, ' ') ? [i + 1] : []));
  const both = at.filter((n) => read.includes(n)), found = [...new Set(both.length ? both : at.length === 1 ? at : read)];
  return found.length === 1 ? sent.steps[found[0]! - 1] ?? null : null;
}

/** What the output of a check that counts, or that wants a number, has of it: in the text that the log prints under the check, else in the answer to its call in the session. */
function foundFor(check: LoggedCheck, read: PlanSent['steps'][number] | null, input: FailurePacketInput): Found | null {
  const want = input.sent?.expects.find((e) => asked(e) === searched(check.expected));
  if (!want || check.late !== undefined || want.count === undefined && !want.number) return null;
  const looks: LooksFor = { text: want.text, count: want.count, ...want.number }, printed = printedUnder(input.log!.text, check.lines[0]!, read?.command.slice(read.command.indexOf(': ') + 2)), key = ({ text, op, count, min, max }: LooksFor): string => JSON.stringify([text, count ?? [op, min, max]]);
  return printed ? foundIn(printed, looks) : input.counted?.find((one) => one.number === read?.number && key(one.check) === key(looks))?.found ?? null;
}

/** The first command that the plan sends into the session of this file. The session of a test host bears its name, and any other is one of a device. */
function firstSentTo(file: string, sent: PlanSent | null | undefined): string | undefined {
  const plain = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, ''), host = plain(file.split('/').at(-1)!.replace(/\.[^.]+$/, ''));
  const step = sent?.steps.find(({ command }) => command.split(': ', 1)[0]!.split(/[ .]/).some((name) => plain(name) === host)) ?? sent?.steps.find(({ line }) => line !== undefined);
  return step?.line ?? step?.command.slice(step.command.indexOf(': ') + 2);
}

/** What a failed check is: by the log, and by whether the plan has it. */
function kindOf(check: LoggedCheck, sent: PlanSent | null | undefined): PacketFailedCheck['check'] {
  const own = sent?.expects.filter((e) => asked(e) === searched(check.expected));
  return own?.some((e) => e.count !== undefined) ? 'expected_count_differs' : own?.length === 0 && !sent!.saved ? 'executor_check' : check.check;
}

const NUMBER_ROW = /^\s*([A-Za-z][\w .\/"-]*?)\s*[:=]?((?:\s+\d{1,15})+)\s*$/;
/**
 * What changed between the first and the last answer to one command, read from rows of a name and its numbers (one for each core, say, added up) that stand once in each answer. A command with a
 * hidden path is passed over: the logs of two clients read like two answers to one "cat".
 */
export function counterChanges(sessions: readonly PacketFile[]): NonNullable<FailurePacket['changes']> {
  const out: NonNullable<FailurePacket['changes']> = [];
  sessions.forEach((session, n) => {
    const answers = new Map<string, Array<Map<string, number | null>>>();
    let open: Map<string, number | null> | null = null;
    for (const line of linesOf(session.text)) {
      const shown = line.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ''), prompted = LEADING_PROMPT.exec(shown), typed = prompted ? shown.slice(prompted[1]!.length).trim() : '';
      if (typed) { const command = scriptLine(typed) ?? typed; open = new Map(); answers.set(command, [...(answers.get(command) ?? []), open]); continue; }
      const row = open && NUMBER_ROW.exec(line);
      if (row) open!.set(row[1]!, open!.has(row[1]!) ? null : row[2]!.trim().split(/\s+/).reduce((sum, n) => sum + Number(n), 0));
    }
    for (const [command, given] of answers) {
      const first = given.find((answer) => answer.size), last = given.at(-1)!;
      if (!first || first === last || command.includes(HIDDEN_PATH)) continue;
      const rows = [...last].flatMap(([name, to]) => { const from = first.get(name); return typeof from === 'number' && to !== null && from !== to ? [{ name, from, to }] : []; });
      if (rows.length) out.push({ kind: 'computed', session: 'S' + (n + 1), command, rows });
    }
  });
  return out;
}

/**
 * What the failed checks look for, with the words the executor searched for in the reply to their call. None is there for a check that the executor made itself, for one that was given the reply
 * of another command, or for one whose text says more than the words that are searched.
 */
function lookedForIn(failed: readonly PacketFailedCheck[], logged: readonly LoggedCheck[], sent: PlanSent | null | undefined, lines: readonly string[]): Array<Omit<LookedFor, 'number'> & { number?: string; call: string | null; output: string[] }> {
  return failed.flatMap((f, at) => {
    const pattern = searched(logged[at]!.expected), counted = f.check === 'expected_count_differs' ? sent?.expects.find((e) => e.count !== undefined && asked(e) === pattern) : undefined;
    if (f.text !== pattern || f.late !== undefined || !counted && f.check !== 'expected_text_missing' && f.check !== 'unexpected_text_found') return [];
    return [{ id: f.id, text: counted ? searched(counted.text) : f.text, ...(counted ? { count: counted.count! } : {}), ...(f.call === undefined ? {} : { number: f.call }), call: f.command, output: f.step === null ? [] : searchedText(lines, f.lines[0]!) }];
  });
}

export function buildFailurePacket(input: FailurePacketInput): FailurePacket {
  const excerpts: PacketExcerpt[] = [], unknown: string[] = [], failed_checks: PacketFailedCheck[] = [];
  let declared: number | null = null, looks: ReturnType<typeof lookedForIn> = [];
  if (input.log) {
    const found = failedChecksOfLog(input.log.text);
    declared = found.declared;
    excerpts.push(whole('E1', input.log, beginningMissing(input.log.text)));
    for (const c of found.checks) {
      const read = checkedStep(c, input.sent), stood = foundFor(c, read, input);
      failed_checks.push({ id: 'F' + c.n, lines: c.lines, step: c.step, check: kindOf(c, input.sent), text: lookedFor(c, input.sent), command: input.sent ? read?.command ?? null : c.command && c.on ? c.on + ': ' + c.command : c.command, ...(read?.number === undefined ? {} : { call: read.number }), marker: c.marker, excerpt: 'E1', ...(c.late === undefined ? {} : { late: c.late }), ...(stood ? { found: stood } : {}) });
    }
    looks = lookedForIn(failed_checks, found.checks, input.sent, linesOf(input.log.text));
    if (declared !== null && declared !== found.checks.length) unknown.push('the log declares ' + declared + ' failed check points and ' + found.checks.length + ' are marked in it');
  } else unknown.push('no runner log was returned for this case');
  input.sessions.forEach((s, n) => excerpts.push(whole('S' + (n + 1), s, sessionCut(s.text, firstSentTo(s.file, input.sent), s.file), stepFileFull(s.file, s.text))));
  // The material goes out without these two where they cannot be computed: an analysis does not wait for them.
  const computed = <T>(facts: () => T[]): T[] => { try { return facts(); } catch { return []; } };
  const script_lines = computed(() => scriptLines(looks, input.sent?.steps.map((step) => step.command) ?? [], input.programs ?? []));
  const divided_replies = computed(() => dividedReplies(input.device_calls ?? [], looks.flatMap(({ id, text, count, number }) => (number === undefined ? [] : [{ id, text, number, ...(count === undefined ? {} : { count }) }]))));
  const commands: PacketCommand[] = [];
  for (const c of input.commands) {
    if (c.path === null) { unknown.push('"' + c.command + '" is not in the command tree this run locked'); continue; }
    if (!commands.some((have) => have.path === c.path)) commands.push({ id: 'M' + (commands.length + 1), kind: 'reference', command: c.command, path: c.path, text: c.text });
  }
  return {
    schema: FAILURE_PACKET_SCHEMA, made_by: { tool: 'task-brief.ts', pack: input.pack }, case: { autoid: input.autoid, round: input.round },
    run: { verification_run: input.verificationRun, job: input.job }, verdict: { kind: 'verdict', value: input.verdict, from: 'device_report', ...(input.basis?.length && !failed_checks.length ? { basis: input.basis } : {}) },
    checks: { kind: 'computed', failed: failed_checks.length, declared_failed: declared, counted_from: input.log?.file ?? null },
    failed_checks, ...(script_lines.length ? { script_lines } : {}), ...(divided_replies.length ? { divided_replies } : {}), excerpts, ...(input.printed_nothing?.length ? { printed_nothing: input.printed_nothing } : {}), rejected: input.rejected, ...(input.not_looked_for && !input.rejected.length ? { not_looked_for: input.not_looked_for } : {}),
    plan: input.plan ? { kind: 'verbatim', source: { file: input.plan.file, sha256: sha256Text(input.plan.text), lines: linesOf(input.plan.text).length }, summary: input.plan.summary, ...(({ calls, timed, expects, left_out }) => ({ ...(calls ? { calls } : {}), ...(timed ? { timed } : {}), ...(expects ? { expects } : {}), ...(left_out?.length ? { left_out } : {}) }))(input.plan) } : null,
    commands, same_batch: input.batch ? { kind: 'computed', rule: 'verdict_not_pass', of: input.batch.of, failed: input.batch.failed, ...(input.batch.same_check?.length ? { same_check: input.batch.same_check } : {}) } : null,
    ...(input.same_command?.length ? { same_command: input.same_command } : {}),
    ...((changes) => (changes.length ? { changes } : {}))(counterChanges(input.sessions)),
    rounds: input.rounds, unknown,
  };
}

/** What of a packet does not hold against the files it names; an empty list is a packet that may be handed out. */
export function packetProblems(packet: FailurePacket, read: (file: string) => string | null): string[] {
  const problems: string[] = [], ids = new Set<string>();
  for (const e of packet.excerpts) {
    if (ids.has(e.id)) problems.push('excerpt ' + e.id + ' is there twice'); ids.add(e.id);
    const text = read(e.source.file);
    if (text === null) problems.push('excerpt ' + e.id + ': ' + e.source.file + ' cannot be read');
    else if (sha256Text(text) !== e.source.sha256 || text !== e.text) problems.push('excerpt ' + e.id + ' is not ' + e.source.file + ' as it is on disk');
  }
  for (const f of packet.failed_checks) { const e = packet.excerpts.find((have) => have.id === f.excerpt); if (!e || f.lines.some((line) => line < e.from_line || line > e.to_line)) problems.push('failed check ' + f.id + ' is not inside excerpt ' + f.excerpt); }
  if (packet.plan) { const text = read(packet.plan.source.file); if (text === null || sha256Text(text) !== packet.plan.source.sha256) problems.push('the plan ' + packet.plan.source.file + ' is not the file the packet was made from'); }
  return problems;
}

/** The packed text of a file, in the command that sends a part of it, says nothing to a reader: a file of 13,000 characters took the room of all the replies of its case. */
export const withoutPacked = (line: string): string => line.replace(/\bprintf %s ([A-Za-z0-9+/=]{120,})/g, (_, packed: string) => 'printf %s ... (' + packed.length + ' characters of a packed file) ...');
/** What a line of a log or a session says, without the time the runner logs it at. */
export const lineSaid = (line: string): string => line.replace(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ?/, '').trimEnd();
const REPEATED_LINES = 4, REPEATED_CHARS = 200;
/**
 * The device output with the numbers of its lines. The log prints an answer again for every check that reads it, and the sessions hold it once more: a passage that stands above is
 * named by its lines, whatever time the log gives it. Under a line that the terminal scrolled as it was typed stands the command, for its echo reads like another one.
 */
function deviceOutput(excerpts: readonly PacketExcerpt[]): string[] {
  const all = excerpts.flatMap((e) => linesOf(e.text).map((text, n) => ({ e, n: e.from_line + n, text, said: lineSaid(text) }))), above = new Map<string, number[]>(), out: string[] = [];
  for (let at = 0; at < all.length;) {
    const { e, n, text, said } = all[at]!;
    if (at === 0 || all[at - 1]!.e !== e) out.push('', `${e.id} (${e.source.file}, ${e.source.lines} lines${endOnly(e)}):`);
    let from = -1, lines = 0;
    for (const place of said ? above.get(said) ?? [] : []) {
      let alike = 0;
      while (at + alike < all.length && place + alike < at && all[at + alike]!.e === e && all[place + alike]!.e === all[place]!.e && all[at + alike]!.said === all[place + alike]!.said) alike++;
      if (alike > lines) { from = place; lines = alike; }
    }
    if (lines >= REPEATED_LINES && all.slice(at, at + lines).reduce((sum, one) => sum + one.said.length, 0) >= REPEATED_CHARS) {
      out.push(`${String(n).padStart(5)}-${n + lines - 1}  (the same as lines ${all[from]!.n}-${all[from]!.n + lines - 1} of ${all[from]!.e.id})`);
      at += lines;
      continue;
    }
    const typed = decodeHorizontalScrollRedraw(text);
    out.push(`${String(n).padStart(5)}  ${withoutPacked(text)}`, ...(typed === null ? [] : [`       (the terminal scrolled as this line was typed: ${typed})`]));
    above.set(said, [...(above.get(said) ?? []), at++]);
  }
  return out;
}
/** Said where the text stands: an analysis took the end of a log for the whole of it, and looked for what the checks had read. */
const endOnly = (e: PacketExcerpt): string => (e.cut ? `, the end of a longer output${((step) => (step ? `: it begins at step ${step[1]}` : ''))(FIRST_STEP.exec(e.text))}; what stood before was not returned` : e.cut_end ? `, the beginning of a longer output: the executor keeps ${STEP_FILE_CHARS} characters of a step, and what came after was not returned` : '');
const PEERS = 6;
const peers = (rows: readonly PacketPeer[]): string => rows.slice(0, PEERS).map((row) => row.case + ' (' + row.log + ')').join(', ') + (rows.length > PEERS ? ' and ' + (rows.length - PEERS) + ' more' : '');
/**
 * What a reader of device output has to know of the run it comes from. A loop that one case left on a test host sent requests for a day: ten analysts took them for those of their own case,
 * and one took a row of it for a defect of the device: it came from the host of that case, whose own output did not name its port. No output says for certain whose a request is, so what can stand in it is said.
 */
export const HOW_A_ROUND_RUNS: readonly string[] = [
  '- The cases run one after another on the same devices and test hosts. What a shell command put into the background on a host goes on after its case until it ends or is stopped, and its connections and requests can stand in the outputs of later cases. The source port tells them from those of the case itself; the source address does not where both come from the same host.',
  '- A check reads the whole answer of its step, also a part that was not returned.'];
/**
 * What the writer of a plan needs of that. The connections of other cases are for one who explains an output: told of them, three writers of one compile built counts, ports and filters against rows that
 * none of 430 logs has.
 */
export const WHAT_STAYS_ON_A_HOST: readonly string[] = ['- The cases run one after another on the same devices and test hosts. What a shell command put into the background on a host goes on after its case until it ends or is stopped.', HOW_A_ROUND_RUNS[1]!];
/** A failed check: what it looked for as the plan has it, for the log prints the pattern the runner made of it, and what it read. */
function failedCheck(f: PacketFailedCheck, before?: PacketFailedCheck): string[] {
  const [first] = f.lines, own = f.check === 'executor_check', same = f.call !== undefined && before?.call === f.call && before.command === f.command;
  return [`${f.id}  ${f.check}: ${f.text}${f.found ? `; ${foundSaid(f.found)}` : ''}  (line${f.lines.length > 1 ? 's' : ''} ${f.lines.join(', ')} of ${f.excerpt})`,
    ...(own ? [`    no expectation of the plan: the executor records a failure of its own as a check that failed. ${f.step === null ? 'The part of the log that gives its reason was not returned.' : `Its reason stands under line ${first}.`}`] : []),
    ...(f.command ? [same ? '    reads the same output' : `    reads the output of${f.call === undefined ? '' : ` ${f.call}`}: ${f.command.replaceAll('\n', '\n      ')}`] : own ? [] : ['    which command it reads is not established']),
    ...(f.late === undefined ? [] : [`    the text it was given is the reply to an earlier command of this host: ${f.late.slice(0, 160)}`, '    The readings of the host run one command behind (an earlier command did not end within its read limit). This check says nothing of the device or of the plan it checks.'])];
}
const LINE_CHARS = 240, LISTED_CALLS = 12;
const cut = (line: string): string => (line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)} ...` : line);
const scriptPart = ({ checks, script, lines }: ScriptLines): string[] => [`- ${checks.join(', ')}: ${script}`, ...lines.map(({ line, text, printed }) => `${String(line).padStart(6)}  ${cut(text)}${printed === undefined ? '' : `   -> ${cut(printed)}`}`)];
/** The calls stand in their order, for what a reply shows goes with the time as well as with the words of the command. Of many only those that have it are named. */
const repliesPart = ({ call, command, calls, checks }: DividedReplies): string[] => checks.flatMap(({ ids, in: has }) => {
  const known = calls.filter((one) => !one.reply_not_known).length, wide = Math.max(...calls.map((one) => one.number.length)), when = (at: number | undefined): string => (at === undefined ? '' : `${at} s`).padStart(6);
  if (calls.length > LISTED_CALLS) return [`- ${ids.join(', ')}: in ${has.length} of the ${known} known replies to ${call} (${command}): ${has.join(', ')}`];
  return [`- ${ids.join(', ')}: replies to ${call}`, ...calls.map((one) => `  ${when(one.at)}  ${one.number.padEnd(wide)}  ${(one.reply_not_known ? 'not known' : has.includes(one.number) ? 'has it' : 'has it not').padEnd(10)}  ${one.command}`)];
});
/** The packet as the sections of a task file. Model-facing, so English; device output, commands and manual text keep the words they have. The history in the same task tells the earlier rounds. */
export function renderFailurePacket(packet: FailurePacket): string {
  const { verdict, checks, plan } = packet, out: string[] = ['## Material of this failure (failure-packet@1, made by the program)',
    'Everything below was taken by the program from the files of this round and checked against them. The runner log and the device sessions stand here line by line as they were returned' + (packet.excerpts.some((e) => withoutPacked(e.text) !== e.text) ? ', without the packed text of files the plan sends' : '') + '.',
    '', `Verdict of the device: ${verdict.value}. Failed checks marked in the log: ${checks.failed}${checks.declared_failed === null ? '' : ` (the log declares ${checks.declared_failed})`}.${verdict.basis ? ` What the returns say of this verdict: ${verdict.basis.join('; ')}.` : ''}`];
  if (packet.failed_checks.length) out.push('', '### Failed checks', ...packet.failed_checks.flatMap((f, at, all) => failedCheck(f, all[at - 1])));
  if (packet.script_lines?.length) out.push('', '### Lines of a script of this plan that print what a failed check looks for (computed from its text)', 'By number, with the branches they stand in and with lines that set the names used there. Behind -> stands an output line of this run that this line printed.', ...packet.script_lines.flatMap(scriptPart));
  if (packet.divided_replies?.length) out.push('', '### Replies to one read-only command that differ in what a failed check looks for (computed)', 'Between its calls the plan sends the devices nothing that changes them. What traffic and time changed there meanwhile is not known.', ...packet.divided_replies.flatMap(repliesPart));
  if (packet.changes?.length) out.push('', '### Numbers that changed between two answers to one command (computed; the numbers of one row are added up)', ...packet.changes.map((c) => '- ' + c.session + ' (' + (packet.excerpts.find((e) => e.id === c.session)?.source.file.split('/').at(-1) ?? '') + ')  ' + c.command + ': ' + c.rows.map((r) => r.name + ' ' + r.from + ' -> ' + r.to).join('; ')));
  out.push('', '### Commands the device rejected or refused', ...(packet.rejected.length ? packet.rejected.flatMap((r) => [`- ${r.source}${r.session ? ` on ${r.session}` : ''}: ${r.command}`, ...(r.reply?.length ? [`    reply: ${r.reply.join(' / ')}`] : []),
    ...(r.names ?? []).map((name) => `    a name of ${name.chars} characters in the ${name.in}: ${name.head}...${name.tail}${name.final_dot ? ', without the dot that stands behind it' : ''}`)]) : [packet.not_looked_for ?? 'None.']));
  if (packet.excerpts.length) out.push('', '### Device output', ...HOW_A_ROUND_RUNS, ...(packet.printed_nothing?.length ? [`- The device ran these calls of the plan and printed nothing, so no file of theirs is here: ${packet.printed_nothing.join(', ')}.`] : []), ...deviceOutput(packet.excerpts));
  if (plan) out.push('', `### The plan that ran (${plan.source.file})`, plan.summary, ...(plan.calls ? ['', `Its calls in their order; a text stands under the first call that needs it${plan.timed ? `; ${plan.timed}` : ''}:`, ...plan.calls.map((line) => '  ' + line)] : []),
    ...(plan.expects?.length ? ['', 'What it expects:', ...plan.expects.map((line) => '  ' + line)] : []), ...(plan.left_out?.length ? ['', 'There was no room here for:', ...plan.left_out.map((line) => '- ' + line)] : []));
  if (packet.commands.length) out.push('', '### Commands (every command the plan sends, from the command tree and manual this run locked)', ...packet.commands.flatMap((c) => ['', c.id + '  ' + c.command, c.text]));
  if (packet.same_batch) out.push('', '### Same batch', packet.same_batch.failed + ' of the other ' + packet.same_batch.of + ' cases of this batch did not pass either (computed from the verdicts of the batch).' + (packet.same_batch.same_check?.length ? ' The same check of the same command failed in: ' + packet.same_batch.same_check.join(', ') + '.' : ''));
  if (packet.same_command?.length) out.push('', '### The same command in the other cases of this round (computed from their plans, logs and verdicts)', ...packet.same_command.map((row) => '- ' + row.command + '\n    a failed check reads it in ' + row.failed.length + (row.failed.length ? ': ' + peers(row.failed) : '') + '\n    checked by ' + row.passed.length + ' that passed' + (row.passed.length ? ': ' + peers(row.passed) : '')));
  if (packet.unknown.length) out.push('', '### Not established', ...packet.unknown.map((u) => '- ' + u));
  return out.join('\n');
}

/** The command entries alone, as a section of a writer's task file. */
export function renderCommandEntries(commands: readonly PacketCommand[], notInTree: readonly string[]): string {
  return ['## Commands (looked up by the program in the command tree and manual this run locked)',
    'These are the entries of every command the plan that ran sends and of those the failure analysis asked to be looked at. Look a command up yourself only when it is not here.',
    ...commands.flatMap((c) => ['', c.id + '  ' + c.command, c.text]), ...(notInTree.length ? ['', ...notInTree.map((u) => '- ' + u)] : [])].join('\n');
}

/**
 * The passage a conclusion names as its evidence: lines of E1, S1 and so on, or lines of one of those files by its path. The program takes
 * the text. A note carries no terminal control code and what it keeps has to stand in the device output byte for byte, so of the lines named
 * the longest stretch free of control codes is taken, and where the note has a length it may hold (noteChars, the rule of the note itself),
 * the whole lines from its start that fit. Naming many lines is no error: nothing is refused for its length.
 */
export function evidenceOf(packet: unknown, ref: unknown, noteChars?: number): { text: string } | { problem: string; next: string } {
  const p = packet as FailurePacket | null, r = ref as { excerpt?: unknown; file?: unknown; from_line?: unknown; to_line?: unknown } | null;
  if (!p || p.schema !== FAILURE_PACKET_SCHEMA || !Array.isArray(p.excerpts)) return { problem: 'evidence names lines, and this case has no material packet', next: 'hand the evidence back as one passage copied from a device output file of this round' };
  const names = p.excerpts.map((e) => e.id + ' (' + e.source.file + ', lines 1-' + e.source.lines + ')').join(', ');
  const e = p.excerpts.find((have) => (typeof r?.file === 'string' ? have.source.file === r.file : have.id === r?.excerpt));
  if (!e) return { problem: '/evidence names ' + JSON.stringify(r?.file ?? r?.excerpt ?? null) + ', which is not a device output of this case in this round', next: 'name one of: ' + names };
  const from = r?.from_line, to = r?.to_line, int = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);
  if (!int(from) || !int(to) || from < e.from_line || to > e.to_line || to < from) return { problem: '/evidence lines ' + String(from) + '-' + String(to) + ' are not inside ' + e.id, next: 'give from_line and to_line within ' + e.from_line + '-' + e.to_line };
  const pieces = linesAsWritten(e.text, from - e.from_line + 1, to - e.from_line + 1).split(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/).filter((piece) => /\S/.test(piece));
  if (!pieces.length) return { problem: '/evidence lines ' + from + '-' + to + ' of ' + e.id + ' hold nothing but control codes', next: 'name lines that carry the text of the failure' };
  let text = pieces.reduce((longest, piece) => (piece.length > longest.length ? piece : longest)).replace(/^\n+|\n+$/g, '');
  if (noteChars !== undefined && text.length > noteChars) { const cut = text.lastIndexOf('\n', noteChars); text = cut > 0 ? text.slice(0, cut) : text.slice(0, noteChars); }
  return { text };
}
