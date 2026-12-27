// failure-packet@1: the material a failure analysis is handed (decision 263). Every part of it is one of four things, and says which:
// a verbatim excerpt with its file, lines and digest; a reference into the knowledge the run locked; a value computed by a rule from the
// inputs it lists; a verdict of the device. What a model wrote earlier is in it only as "unconfirmed". What cannot be established is listed
// under unknown, never guessed. The packet is checked against the files it names before it is handed out (packetProblems), and the
// conclusion names its evidence by lines, so the passage is taken by the program (evidenceOf).
//
// The packet has the runner log and the device sessions of a case whole, for a conclusion is held against them and names its evidence by their lines, and the entry of every command the plan sends.
// The analyst does not read it: what it is told of the run is made by analyst-task.ts from the same files, and factLines gives it what is computed here.
import { reversedClock } from './log-clock.ts';
import { foundIn, printedUnder, type Found, type LooksFor } from './found-count.ts';
import { misreadChecks } from './host-reply.ts';
import { LEADING_PROMPT, type LongName } from './generated/skills/failure-attribution/attribution/core.ts';
import { scriptLine } from './generated/skills/command-tools/plan-lowering/host-script.ts';
import type { NumberCheck } from './number-check.ts';
import { withoutRepeatWords } from './repeat-log.ts';
import { dividedReplies, scriptLines, type DeviceCall, type DividedReplies, type HostProgram, type LookedFor, type ScriptLines } from './packet-facts.ts';
import { createHash } from 'node:crypto';

export const FAILURE_PACKET_SCHEMA = 'failure-packet@1';

export interface PacketSource { file: string; sha256: string; lines: number }
/** cut: the file came back without its beginning. */
export interface PacketExcerpt { id: string; kind: 'verbatim'; source: PacketSource; from_line: number; to_line: number; text: string; cut?: true }
/**
 * text: what the check looks for, as the plan has it. late: the command whose reply the check was given instead of its own, where the readings of a host run one command behind. step is the place of the check in the runner log; command is the
 * call of the plan whose output the check reads, or null where that is not established, and call its number there. An executor_check is none of the plan: the executor records a failure of its own as a check that failed.
 * found: for a check that counts or wants a number, what that output has of it. read: where a session has the reply that the check was given.
 */
export interface PacketFailedCheck { id: string; lines: number[]; step: number | null; check: LoggedCheck['check'] | 'expected_count_differs' | 'executor_check'; text: string; command: string | null; call?: string; marker: string; excerpt: string; late?: string; found?: Found; read?: { excerpt: string; from_line: number; to_line: number } }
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
  /** The device output files of this case in this round, each whole, the log of the executor first. id: the name a reader knows the file by (outputNames). */
  excerpts: PacketExcerpt[];
  rejected: PacketRejection[];
  /** Why the list of rejected and refused commands says nothing where it is empty. */
  not_looked_for?: string;
  /** The plan that ran, with the sentence of its writer. */
  plan: { kind: 'verbatim'; source: PacketSource; summary: string } | null;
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
  plan: { file: string; text: string; summary: string } | null;
  /** The steps and the checks of the plan that ran, as they were sent. */
  sent?: PlanSent | null;
  /** What the sessions have of what the checks of the plan count, or of the numbers they want, by the call that each reads. */
  counted?: ReadonlyArray<{ number: string; check: LooksFor; found: Found }>;
  /** Where the sessions have the replies that the failed checks were given, by the numbers of these in the log (failedReplies of last-round.ts). */
  replies?: ReadonlyArray<{ n: number; file: string; from_line: number; to_line: number }>;
  /** The texts that plan brought to the test hosts, and its calls to the devices with their replies. */
  programs?: readonly HostProgram[];
  device_calls?: readonly DeviceCall[];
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
const ENDING = /\.(?:txt|log)$/i, nameIn = (file: string): string => file.split('/').at(-1)!.replace(ENDING, '');
/**
 * What the output files of a run are called in the task of its analysis and in the conclusion: as the returns name them, without the ending. That is log, and for a session mostly its device or host. Files of
 * one name are told apart by their paths. Under numbers of their own (E1, S2) they came back in the sentences for the report and for the next writer, who know none, in 6 of 37 conclusions of a trial.
 */
export const outputNames = (files: readonly string[]): string[] => files.map((file) => (files.filter((other) => nameIn(other) === nameIn(file)).length === 1 ? nameIn(file) : file));
const whole = (id: string, file: PacketFile, cut: boolean): PacketExcerpt => ({ id, kind: 'verbatim', source: { file: file.file, sha256: sha256Text(file.text), lines: linesOf(file.text).length }, from_line: 1, to_line: linesOf(file.text).length, text: file.text, ...(cut ? { cut: true } : {}) });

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
 * stands behind it. How much of a long output an executor keeps in such a file is not in its rules, so nothing is said of that.
 */
const STEP_FILE = /(?:^|\/)cli-\d+\.txt$/;
export const ofOneStep = (file: string): boolean => STEP_FILE.test(file);

/** What the gateway puts in the place of a path in what it returns. */
export const HIDDEN_PATH = '<internal-path>';

const STEP_BEGINS = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)\s+#{3,}\s*step\s*\d+\s*:(.*)$/i, CLOSING_LIST = /#{3,}\s*The (?:failed|passed) check point num/i;
/**
 * The second at which each step of a plan began, by its place in the plan and counted from the first step the log has. The log numbers the checks too and names a step by its description. A
 * description that several steps have is placed where the log has it as often: a log without its beginning does not say which of them it shows. The log has the words of the workbook
 * (shown, functions/step-text.ts), which are those of the plan in a workbook of an earlier release.
 */
export function stepSeconds(logText: string, descriptions: ReadonlyArray<string | undefined>, shown: ReadonlyArray<string | undefined> = []): Map<number, number> {
  if (reversedClock(logText)) return new Map();
  const words = (text: string): string => text.replace(/\s+/g, ' ').trim(), logged = new Map<string, number[]>(), planned = new Map<string, number[]>(), seconds = new Map<number, number>();
  for (const line of linesOf(logText)) {
    if (CLOSING_LIST.test(line)) break;
    const [, day, time, text] = STEP_BEGINS.exec(line) ?? [], named = text && withoutRepeatWords(text);
    if (named?.trim()) logged.set(words(named), [...(logged.get(words(named)) ?? []), Date.parse(`${day}T${time}Z`) / 1000]);
  }
  descriptions.forEach((text, at) => {
    const own = shown[at] === undefined ? '' : words(shown[at]), named = own && logged.has(own) ? own : words(text ?? '');
    if (named) planned.set(named, [...(planned.get(named) ?? []), at]);
  });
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
export function searchedText(lines: readonly string[], line: number): string[] {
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
    const s = STEP_LINE.exec(text); if (s) { step = Number(s[1]); described = withoutRepeatWords(/^.*?step\s*\d+\s*:\s*(.*?)\s*$/i.exec(text)?.[1] ?? '') || null; }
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
 * steps[].number: the number of the call in the plan as it is shown. shown: its description as the workbook has it (functions/step-text.ts). line: the call as its host or device reads it. count: the check asks for the text exactly so many times. expects[].number: it
 * asks for a number beside the text, in words, with the pattern that the log prints and what the plan has. saved: a check asks for a text that the plan saved as it ran, and does not hold.
 */
export interface PlanSent { steps: Array<{ number?: string; description?: string; shown?: string; command: string; line?: string }>; expects: Array<{ text: string; after: number; count?: number; number?: { says: string; pattern: string } & Partial<NumberCheck> }>; saved?: true }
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
  const at = check.described === null ? [] : sent.steps.flatMap((step, i) => ([step.shown, step.description].some((said) => said?.replace(/\s+/g, ' ').trim() === check.described!.replace(/\s+/g, ' ')) ? [i + 1] : []));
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
export function counterChanges(sessions: readonly PacketFile[], names: readonly string[]): NonNullable<FailurePacket['changes']> {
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
      if (rows.length) out.push({ kind: 'computed', session: names[n]!, command, rows });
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
  const sessionNames = outputNames([...(input.log ? [input.log] : []), ...input.sessions].map((one) => one.file)), logName = input.log ? sessionNames.shift()! : '';
  if (input.log) {
    const found = failedChecksOfLog(input.log.text);
    declared = found.declared;
    excerpts.push(whole(logName, input.log, beginningMissing(input.log.text)));
    for (const c of found.checks) {
      const read = checkedStep(c, input.sent), stood = foundFor(c, read, input), reply = input.replies?.find(({ n }) => n === c.n), session = sessionNames[input.sessions.findIndex(({ file }) => file === reply?.file)];
      failed_checks.push({ id: 'F' + c.n, lines: c.lines, step: c.step, check: kindOf(c, input.sent), text: lookedFor(c, input.sent), command: input.sent ? read?.command ?? null : c.command && c.on ? c.on + ': ' + c.command : c.command, ...(read?.number === undefined ? {} : { call: read.number }), marker: c.marker, excerpt: logName, ...(c.late === undefined ? {} : { late: c.late }), ...(stood ? { found: stood } : {}), ...(reply && session !== undefined ? { read: { excerpt: session, from_line: reply.from_line, to_line: reply.to_line } } : {}) });
    }
    looks = lookedForIn(failed_checks, found.checks, input.sent, linesOf(input.log.text));
    if (declared !== null && declared !== found.checks.length) unknown.push('the log declares ' + declared + ' failed check points and ' + found.checks.length + ' are marked in it');
  } else unknown.push('no runner log was returned for this case');
  input.sessions.forEach((s, n) => excerpts.push(whole(sessionNames[n]!, s, sessionCut(s.text, firstSentTo(s.file, input.sent), s.file))));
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
    failed_checks, ...(script_lines.length ? { script_lines } : {}), ...(divided_replies.length ? { divided_replies } : {}), excerpts, rejected: input.rejected, ...(input.not_looked_for && !input.rejected.length ? { not_looked_for: input.not_looked_for } : {}),
    plan: input.plan ? { kind: 'verbatim', source: { file: input.plan.file, sha256: sha256Text(input.plan.text), lines: linesOf(input.plan.text).length }, summary: input.plan.summary } : null,
    commands, same_batch: input.batch ? { kind: 'computed', rule: 'verdict_not_pass', of: input.batch.of, failed: input.batch.failed, ...(input.batch.same_check?.length ? { same_check: input.batch.same_check } : {}) } : null,
    ...(input.same_command?.length ? { same_command: input.same_command } : {}),
    ...((changes) => (changes.length ? { changes } : {}))(counterChanges(input.sessions, sessionNames)),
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
const PEERS = 3;
const peers = (rows: readonly PacketPeer[]): string => rows.slice(0, PEERS).map((row) => row.case + ' (' + row.log + ')').join(', ') + (rows.length > PEERS ? ' and ' + (rows.length - PEERS) + ' more' : '');
export const WHAT_A_CHECK_READS = 'A check reads the whole answer of its step, also a part that was not returned.';
/**
 * What a reader of device output has to know of the run it comes from. A loop that one case left on a test host sent requests for a day: ten analysts took them for those of their own case,
 * and one took a row of it for a defect of the device: it came from the host of that case, whose own output did not name its port. No output says for certain whose a request is, so what can stand in it is said.
 */
export const HOW_A_ROUND_RUNS: readonly string[] = [
  '- The cases run one after another on the same devices and test hosts. What a shell command put into the background on a host goes on after its case until it ends or is stopped, and its connections and requests can stand in the outputs of later cases.',
  `- ${WHAT_A_CHECK_READS}`];
/**
 * What the writer of a plan needs of that. The connections of other cases are for one who explains an output: told of them, three writers of one compile built counts, ports and filters against rows that
 * none of 430 logs has.
 */
export const WHAT_STAYS_ON_A_HOST: readonly string[] = ['- The cases run one after another on the same devices and test hosts. What a shell command put into the background on a host goes on after its case until it ends or is stopped.', HOW_A_ROUND_RUNS[1]!];
const LINE_CHARS = 240, LISTED_CALLS = 12;
const cut = (line: string): string => (line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)} ...` : line);
/** A failed check by what it looks for: a number of its own says nothing outside the task, and 13 of 37 conclusions of a trial handed one on. Several steps can have a check of one text. */
export type CheckName = (id: string) => string;
const checksSaid = (ids: readonly string[], checkOf: CheckName): string => [...new Set(ids.map(checkOf))].join(', ');
const scriptPart = ({ checks, script, lines }: ScriptLines, checkOf: CheckName): string[] => [`- ${checksSaid(checks, checkOf)}: ${script}`, ...lines.map(({ line, text, printed }) => `${String(line).padStart(6)}  ${cut(text)}${printed === undefined ? '' : `   -> ${cut(printed)}`}`)];
/** What the reader of the facts calls the step that has this number in the plan, and the second at which his list of the steps has it. */
export type StepName = (number: string) => { name: string; at?: number | undefined };
/** The calls stand in their order, for what a reply shows goes with the time as well as with the words of the command. Of many only those that have it are named. */
const repliesPart = ({ call, command, calls, checks }: DividedReplies, nameOf: StepName, checkOf: CheckName): string[] => checks.flatMap(({ ids, in: has }) => {
  const known = calls.filter((one) => !one.reply_not_known).length, names = calls.map((one) => nameOf(one.number)), wide = Math.max(...names.map((one) => one.name.length)), when = (at: number | undefined): string => (at === undefined ? '' : `${at} s`).padStart(6);
  if (calls.length > LISTED_CALLS) return [`- ${checksSaid(ids, checkOf)}: in ${has.length} of the ${known} known replies to ${call} (${command}): ${has.map((number) => nameOf(number).name).join(', ')}`];
  return [`- ${checksSaid(ids, checkOf)}: replies to ${call}`, ...calls.map((one, n) => `  ${when(names[n]!.at ?? one.at)}  ${names[n]!.name.padEnd(wide)}  ${(one.reply_not_known ? 'not known' : has.includes(one.number) ? 'has it' : 'has it not').padEnd(10)}  ${one.command}`)];
});
/** What the program computed from the run for its analysis, as sections of the task. Model-facing, so English; device output and commands keep the words they have. */
export function factLines(packet: FailurePacket, nameOf: StepName = (name) => ({ name }), checkOf: CheckName = (id) => JSON.stringify(packet.failed_checks.find((one) => one.id === id)?.text)): string[] {
  const out: string[] = [];
  if (packet.script_lines?.length) out.push('### Lines of a script of the plan that print what a failed check looks for', 'By number, with the branches they stand in and with lines that set the names used there. Behind -> stands an output line of this run that this line printed.', ...packet.script_lines.flatMap((one) => scriptPart(one, checkOf)));
  if (packet.divided_replies?.length) out.push('### Replies to one read-only command that differ in what a failed check looks for', 'Between its calls the plan sends the devices nothing that changes them. What traffic and time changed there meanwhile is not known.', ...packet.divided_replies.flatMap((one) => repliesPart(one, nameOf, checkOf)));
  if (packet.changes?.length) out.push('### Numbers that changed between the first and the last answer to one command (those of one row added up)', ...packet.changes.map((c) => `- ${c.session}  ${c.command}: ${c.rows.map((r) => `${r.name} ${r.from} -> ${r.to}`).join('; ')}`));
  const batch = packet.same_batch, same = packet.same_command ?? [];
  if (batch || same.length) out.push('### The other cases of this round', ...(batch ? [`${batch.failed} of the other ${batch.of} of this batch did not pass either.${batch.same_check?.length ? ` The same check of the same command failed in: ${batch.same_check.join(', ')}.` : ''}`] : []),
    ...same.map((row) => `- Over the batches of this round that are back, a failed check reads \`${row.command}\` in ${row.failed.length} other case(s)${row.failed.length ? `, ${peers(row.failed)}` : ''}; a check that held reads it in ${row.passed.length} that passed${row.passed.length ? `, ${peers(row.passed)}` : ''}`));
  return out.length ? ['## What the program computed from this run', ...out] : [];
}

/** The prompt of a device or a host, with the echo of a command or alone. */
const PROMPTED = /^\s*(?:\[[^\]]{1,80}\]|[\w.@:~/*-]{1,60}(?:\([^)]{0,40}\))?)\s?[#$>]/;
/** The commands that the log of a run says were sent. */
const sentIn = (log: string): Set<string> => new Set(linesOf(log).flatMap((line) => searched(COMMAND_LINE.exec(line)?.[1] ?? '') || []));
/**
 * Which lines of an output file a device or a test host printed. In the log of a run the executor writes lines of its own: the heading of a step with the words of the plan, which can take several lines, each command that it sends, and the
 * result of each check. The words of a step often name what they want to see, and three analyses had taken them for the output that shows it (2026-12-25). The echo of a command (`sent`) is no answer either.
 */
export function printedLines(file: string, text: string, sent: ReadonlySet<string> = sentIn(text)): boolean[] {
  // A log begins with a banner on the case. A session has neither that nor the headings.
  const lines = linesOf(text), banner = lines.findLastIndex((line) => /\*{3,}\s+case discription/.test(line)), out: boolean[] = [];
  let own = false;
  for (const [at, line] of lines.entries()) {
    const said = lineSaid(line), heading = STEP_LINE.test(line), entry = heading || NEXT_ENTRY.test(line);
    if (entry) own = heading;
    // An empty line belongs to what stands before it.
    out.push(!entry && !own && at > banner && (said.trim() === '' ? out.at(-1) === true : /[^\s#]/.test(said) && !PROMPTED.test(said) && !sent.has(searched(said)) && !(at === 0 && ofOneStep(file))));
  }
  return out;
}
/**
 * What the failed checks of a run were given: the text that the log prints under each, and that reply where a session has it. The log can come back without the place where a check failed: in 7 of 261 failed runs only its end named one, and the session had the whole output (2026-12-26).
 * log: the text of the log. replies: the lines of a session, with its text.
 */
export function failedOutputs(log: string, replies: ReadonlyArray<{ text: string; from_line: number; to_line: number }>): string[] {
  const lines = linesOf(log);
  return [...failedChecksOfLog(log).checks.map((check) => searchedText(lines, check.lines[0]!).join('\n')), ...replies.map((one) => linesAsWritten(one.text, one.from_line, one.to_line))];
}
/** The same for the run that a packet is of. */
export function outputsOf(packet: FailurePacket): string[] {
  const textOf = (is: (one: PacketExcerpt) => boolean): string => packet.excerpts.find(is)?.text ?? '';
  return failedOutputs(textOf((one) => one.source.file === packet.checks.counted_from), packet.failed_checks.flatMap(({ read }) => (read ? [{ ...read, text: textOf((one) => one.id === read.excerpt) }] : [])));
}
/** The words of a text without the times of a log and without control codes, with one blank for any run of them, so that a line that is broken in one file reads as in the other. */
const words = (text: string): string => ` ${linesOf(text).map(lineSaid).join(' ').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim()} `;
/** What the executor says of a script beside its output, in the log in other words than in the session: how it ended, and that only the end of a long output is there. */
const OF_SCRIPT = /^ \[(?:.+, call (?:\d+-)?[0-9a-f]{8}|the last \d+ characters|脚本[^\]]*)\] $/;
/**
 * Why a passage that a finding gives as what shows the function at work (`in_force`) shows nothing of the kind: all of its lines, but for what the executor says of a script, stand in the output that the finding gives as the answer of the device (`actual`), or in one that a failed
 * check of the run was given (`outputs`), whichever file it was taken from. Null where some line stands in neither. A client could not connect, and its error was given as both (matrix row 761).
 */
export function notAtWork(in_force: string, actual: string, outputs: readonly string[]): string | null {
  const all = linesOf(in_force).map(words).filter((line) => /[\p{L}\p{N}]/u.test(line)), own = all.filter((line) => !OF_SCRIPT.test(line)), failed = outputs.map(words);
  const stands = (texts: readonly string[]): boolean => all.length > 0 && (own.length ? own : all).every((line) => texts.some((one) => one.includes(line)));
  return stands([words(actual)]) ? 'is the output that it also gives as actual, and what failed does not show the function at work' : stands([words(actual), ...failed]) ? 'is the output that a failed check read, and what failed does not show the function at work' : null;
}
/**
 * The passage a conclusion names as its evidence: lines of an output file of the run, by the name the task gives it or by its path. The program takes
 * the text. A note carries no terminal control code and what it keeps has to stand in the device output byte for byte, so of the lines named
 * the longest stretch free of control codes is taken, and where the note has a length it may hold (noteChars, the rule of the note itself),
 * the whole lines from its start that fit. Naming many lines is no error: nothing is refused for its length.
 * `printed`: only what a device or a test host printed counts (printedLines), and of the lines that are named the longest stretch of such is taken.
 */
export function evidenceOf(packet: unknown, ref: unknown, noteChars?: number, printed = false): { text: string } | { problem: string; next: string } {
  const p = packet as FailurePacket | null, r = ref as { excerpt?: unknown; file?: unknown; from_line?: unknown; to_line?: unknown } | null;
  if (!p || p.schema !== FAILURE_PACKET_SCHEMA || !Array.isArray(p.excerpts)) return { problem: 'this case has no material packet whose lines can be named', next: 'hand the evidence back as one passage copied from a device output file of this round' };
  const names = p.excerpts.map((e) => e.id + ' (' + e.source.file + ', lines 1-' + e.source.lines + ')').join(', ');
  // Two of 38 conclusions of a trial gave the name with its ending, or as the path. A path that is none of these is refused, for it can be the log of another case.
  const asked = typeof r?.file === 'string' ? r.file : r?.excerpt, e = p.excerpts.find((have) => have.source.file === asked || typeof asked === 'string' && !asked.includes('/') && have.id === nameIn(asked));
  if (!e) return { problem: 'names ' + JSON.stringify(asked ?? null) + ', which is not a device output of this case in this round', next: 'name one of: ' + names };
  const from = r?.from_line, to = r?.to_line, int = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);
  if (!int(from) || !int(to) || from < e.from_line || to > e.to_line || to < from) return { problem: 'lines ' + String(from) + '-' + String(to) + ' are not inside ' + e.id, next: 'give from_line and to_line within ' + e.from_line + '-' + e.to_line };
  const first = from - e.from_line + 1, last = to - e.from_line + 1, stretches: Array<[number, number]> = printed ? [] : [[first, last]];
  if (printed) for (const [at, is] of printedLines(e.source.file, e.text, sentIn(p.excerpts.map((one) => one.text).join('\n'))).entries()) if (is && at + 1 >= first && at < last) { const open = stretches.at(-1); if (open?.[1] === at) open[1] = at + 1; else stretches.push([at + 1, at + 1]); }
  if (!stretches.length) return { problem: 'lines ' + from + '-' + to + ' of ' + e.id + ' are the executor\'s own, the words of a step, a command that it sent or the result of a check, and no device or test host printed them', next: 'name lines that a device or a test host printed' };
  const pieces = stretches.flatMap(([a, b]) => linesAsWritten(e.text, a, b).split(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/)).filter((piece) => /\S/.test(piece));
  if (!pieces.length) return { problem: 'lines ' + from + '-' + to + ' of ' + e.id + ' hold nothing but control codes', next: 'name lines that carry the text of the failure' };
  let text = pieces.reduce((longest, piece) => (piece.length > longest.length ? piece : longest)).replace(/^\n+|\n+$/g, '');
  if (noteChars !== undefined && text.length > noteChars) { const cut = text.lastIndexOf('\n', noteChars); text = cut > 0 ? text.slice(0, cut) : text.slice(0, noteChars); }
  return { text };
}
