// failure-packet@1: the material a failure analysis is handed (decision 263). Every part of it is one of four things, and says which:
// a verbatim excerpt with its file, lines and digest; a reference into the knowledge the run locked; a value computed by a rule from the
// inputs it lists; a verdict of the device. What a model wrote earlier is in it only as "unconfirmed". What cannot be established is listed
// under unknown, never guessed. The packet is checked against the files it names before it is handed out (packetProblems), and the
// conclusion names its evidence by lines, so the passage is taken by the program (evidenceOf).
//
// Nothing here is cut to a size of its own choosing. The runner log and the device sessions of a case are given whole (in the 312 logs of
// the compile this was built on the longest has 382 lines, and a case's sessions together stay under 11,000 characters), and every command
// the plan sends gets its entry (24 at most there, 15,000 characters together): an analysis that was given part of a file read the rest anyway.
// Two things have a limit. The plan that ran brings its scripts, up to 30,000 characters each, and says what it had no room for; and the packed text of a
// file that a plan sends stands in the packet for its digest but is not printed: nobody can read it.
import { misreadChecks } from './host-reply.ts';
import { LEADING_PROMPT } from './generated/skills/failure-attribution/attribution/core.ts';
import { scriptLine } from './generated/skills/command-tools/plan-lowering/host-script.ts';
import { createHash } from 'node:crypto';

export const FAILURE_PACKET_SCHEMA = 'failure-packet@1';

export interface PacketSource { file: string; sha256: string; lines: number }
export interface PacketExcerpt { id: string; kind: 'verbatim'; source: PacketSource; from_line: number; to_line: number; text: string }
/** late: the command whose reply the check was given instead of its own, where the readings of a host run one command behind. step is the place of the check in the runner log; command is the call of the plan whose output the check reads, or null where that is not established. */
export interface PacketFailedCheck { id: string; lines: number[]; step: number | null; check: 'expected_text_missing' | 'expected_count_differs' | 'other'; command: string | null; marker: string; excerpt: string; late?: string }
export interface PacketRejection { kind: 'verdict'; source: 'syntax_rejected' | 'execution_refused'; session?: string; command: string; reply?: string[] }
export interface PacketCommand { id: string; kind: 'reference'; command: string; path: string; text: string }
export interface PacketRound { round: number; verdict: string; analysis?: { kind: 'unconfirmed'; judged: string; cause?: string; remedy: string } }
export interface FailurePacket {
  schema: typeof FAILURE_PACKET_SCHEMA;
  made_by: { tool: string; pack: string };
  case: { autoid: string; round: number };
  run: { verification_run: string; job: string };
  verdict: { kind: 'verdict'; value: string; from: 'device_report' };
  checks: { kind: 'computed'; failed: number; declared_failed: number | null; counted_from: string | null };
  failed_checks: PacketFailedCheck[];
  /** The device output files of this case in this round, each whole: E1 is the runner log, S1 and on are the device sessions. */
  excerpts: PacketExcerpt[];
  rejected: PacketRejection[];
  /** The plan that ran: the sentence of its writer, its calls with the texts they need, and what it expects. left_out: what of them had no room. */
  plan: { kind: 'verbatim'; source: PacketSource; summary: string; calls?: string[]; expects?: string[]; left_out?: string[] } | null;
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
  plan: { file: string; text: string; summary: string; calls?: string[]; expects?: string[]; left_out?: string[] } | null;
  /** The steps and the checks of the plan that ran, as they were sent. */
  sent?: PlanSent | null;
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
const whole = (id: string, file: PacketFile): PacketExcerpt => ({ id, kind: 'verbatim', source: { file: file.file, sha256: sha256Text(file.text), lines: linesOf(file.text).length }, from_line: 1, to_line: linesOf(file.text).length, text: file.text });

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

const FAIL_LINE = /#{2,}\s*Fail Num\s*(\d+)\s*:\s*(.*)$/, STEP_LINE = /#{3,}\s*step\s*(\d+)/i, DECLARED_LINE = /The failed check point num:\s*(\d+)/, COMMAND_LINE = /(?:executes command|sends command in \w+)\s*[:：]?\s*(.+?)\s*$/i;
/** The failed checks a runner log marks, one per "Fail Num <n>". The runner writes each where it happened and again in its closing list: every line is kept. `on` is the host or the device the command went to. */
export interface LoggedCheck { n: number; lines: number[]; step: number | null; described: string | null; command: string | null; on: string | null; marker: string; expected: string; check: 'expected_text_missing' | 'other'; late?: string }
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
export function failedChecksOfLog(logText: string): { checks: LoggedCheck[]; declared: number | null } {
  const byNumber = new Map<number, LoggedCheck>();
  let step: number | null = null, described: string | null = null, command: string | null = null, on: string | null = null, declared: number | null = null;
  const lines = linesOf(logText), sentTo = new Map<string, string[]>();
  let host: string | null = null;
  lines.forEach((text, at) => {
    const h = HOST_LINE.exec(text); if (h) { host = scriptLine(h[2]!) === null ? h[1]! : null; sentTo.set(h[1]!, [...(sentTo.get(h[1]!) ?? []), h[2]!]); } else if (/sends command in /.test(text)) host = null;
    const s = STEP_LINE.exec(text); if (s) { step = Number(s[1]); described = /^.*?step\s*\d+\s*:\s*(.*?)\s*$/i.exec(text)?.[1] ?? null; }
    // The closing list repeats every check after the last step: it says nothing of the step a check belongs to.
    if (/#{3,}\s*The (?:failed|passed) check point num/i.test(text)) { step = null; described = null; command = null; on = null; host = null; }
    const c = COMMAND_LINE.exec(text); if (c) { command = scriptLine(c[1]!) ?? c[1]!; on = SENT_TO.exec(text)?.[1] ?? null; }
    const d = DECLARED_LINE.exec(text); if (d) declared = Number(d[1]);
    const f = FAIL_LINE.exec(text); if (!f) return;
    const have = byNumber.get(Number(f[1]));
    if (have) have.lines.push(at + 1); else byNumber.set(Number(f[1]), { n: Number(f[1]), lines: [at + 1], step, described, command, on, marker: text.trim(), expected: f[2]!.replace(/^fail to find\s*:?\s*/i, '').replace(/\s+in\s*:?\s*$/i, '').trim(), check: /^fail to find/i.test(f[2]!) ? 'expected_text_missing' : 'other', ...((late) => (late === undefined ? {} : { late }))(host === null ? undefined : lateReply(lines, at, sentTo.get(host)!)) });
  });
  // Two readings of the same question: the echo of a whole command, and what dig says of itself. Either is enough.
  for (const { n, command: other } of misreadChecks(logText)) { const row = byNumber.get(n); if (row && row.late === undefined) row.late = other; }
  return { checks: [...byNumber.values()].sort((a, b) => a.n - b.n), declared };
}

/** line: the call as its host or device reads it. count: the check asks for the text exactly so many times. */
export interface PlanSent { steps: Array<{ description?: string; command: string; line?: string }>; expects: Array<{ text: string; after: number; count?: number }> }
/** The runner writes a run of blanks in an expected text as the pattern it searches for, and escapes the signs of a pattern. */
const searched = (text: string): string => text.replaceAll('[ \\t]+', ' ').replace(/\\([^\w\s])/g, '$1').replace(/\s+/g, ' ').trim();
/** What the log says a check of the plan did not find: the text, and behind it the count where the check asks for one ("fail to find <pattern> <n> times in:"). */
const asked = (e: PlanSent['expects'][number]): string => (e.count === undefined ? searched(e.text) : `${searched(e.text)} ${e.count} times`);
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

const NUMBER_ROW = /^\s*([A-Za-z][\w .\/"-]*?)\s*[:=]?((?:\s+\d{1,15})+)\s*$/;
/** What changed between the first and the last answer to one command, read from rows of a name and its numbers (one for each core, say, added up) that stand once in each answer. */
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
      if (!first || first === last) continue;
      const rows = [...last].flatMap(([name, to]) => { const from = first.get(name); return typeof from === 'number' && to !== null && from !== to ? [{ name, from, to }] : []; });
      if (rows.length) out.push({ kind: 'computed', session: 'S' + (n + 1), command, rows });
    }
  });
  return out;
}

export function buildFailurePacket(input: FailurePacketInput): FailurePacket {
  const excerpts: PacketExcerpt[] = [], unknown: string[] = [], failed_checks: PacketFailedCheck[] = [];
  let declared: number | null = null;
  if (input.log) {
    const found = failedChecksOfLog(input.log.text);
    declared = found.declared;
    excerpts.push(whole('E1', input.log));
    for (const c of found.checks) failed_checks.push({ id: 'F' + c.n, lines: c.lines, step: c.step, check: input.sent?.expects.some((e) => e.count !== undefined && asked(e) === searched(c.expected)) ? 'expected_count_differs' : c.check, command: input.sent ? checkedCall(c, input.sent) : c.command && c.on ? c.on + ': ' + c.command : c.command, marker: c.marker, excerpt: 'E1', ...(c.late === undefined ? {} : { late: c.late }) });
    if (declared !== null && declared !== found.checks.length) unknown.push('the log declares ' + declared + ' failed check points and ' + found.checks.length + ' are marked in it');
  } else unknown.push('no runner log was returned for this case');
  input.sessions.forEach((s, n) => excerpts.push(whole('S' + (n + 1), s)));
  for (const e of excerpts) if (beginningMissing(e.text)) unknown.push(e.id + ' is the end of a longer file' + ((step) => (step ? ' and begins at step ' + step[1] : ''))(FIRST_STEP.exec(e.text)) + ': what stood before was not returned');
  const commands: PacketCommand[] = [];
  for (const c of input.commands) {
    if (c.path === null) { unknown.push('"' + c.command + '" is not in the command tree this run locked'); continue; }
    if (!commands.some((have) => have.path === c.path)) commands.push({ id: 'M' + (commands.length + 1), kind: 'reference', command: c.command, path: c.path, text: c.text });
  }
  return {
    schema: FAILURE_PACKET_SCHEMA, made_by: { tool: 'task-brief.ts', pack: input.pack }, case: { autoid: input.autoid, round: input.round },
    run: { verification_run: input.verificationRun, job: input.job }, verdict: { kind: 'verdict', value: input.verdict, from: 'device_report' },
    checks: { kind: 'computed', failed: failed_checks.length, declared_failed: declared, counted_from: input.log?.file ?? null },
    failed_checks, excerpts, rejected: input.rejected,
    plan: input.plan ? { kind: 'verbatim', source: { file: input.plan.file, sha256: sha256Text(input.plan.text), lines: linesOf(input.plan.text).length }, summary: input.plan.summary, ...(({ calls, expects, left_out }) => ({ ...(calls ? { calls } : {}), ...(expects ? { expects } : {}), ...(left_out?.length ? { left_out } : {}) }))(input.plan) } : null,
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
const numbered = (e: PacketExcerpt): string => linesOf(e.text).map((line, n) => String(e.from_line + n).padStart(5) + '  ' + withoutPacked(line)).join('\n');
const PEERS = 6;
const peers = (rows: readonly PacketPeer[]): string => rows.slice(0, PEERS).map((row) => row.case + ' (' + row.log + ')').join(', ') + (rows.length > PEERS ? ' and ' + (rows.length - PEERS) + ' more' : '');
/** The packet as the sections of a task file. Model-facing, so English; device output, commands and manual text keep the words they have. */
export function renderFailurePacket(packet: FailurePacket): string {
  const out: string[] = ['## Material of this failure (failure-packet@1, made by the program)',
    'Everything below was taken by the program from the files of this round and checked against them. The runner log and the device sessions of this case are given as they were returned, with their line numbers: there is nothing more in those files to read' + (packet.excerpts.some((e) => withoutPacked(e.text) !== e.text) ? ', but for the packed text of files the plan sends, which is left out here' : '') + '.',
    '', 'Verdict of the device: ' + packet.verdict.value + '. Failed checks marked in the log: ' + packet.checks.failed + (packet.checks.declared_failed === null ? '' : ' (the log declares ' + packet.checks.declared_failed + ')') + '.'];
  if (packet.failed_checks.length) out.push('', '### Failed checks', 'step is the count of the runner log, in which the checks count too; the numbers of the calls in the plan below count the calls alone.', ...packet.failed_checks.map((f) => f.id + '  ' + (f.step === null ? '' : 'step ' + f.step + '  ') + 'kind: ' + f.check + '\n    ' + (f.command ? 'reads the output of: ' + f.command.replaceAll('\n', '\n      ') : 'which command it reads is not established') + (f.late === undefined ? '' : '\n    the text it was given is the reply to an earlier command of this host: ' + f.late.slice(0, 160) + '\n    The readings of the host run one command behind (an earlier command did not end within its read limit). This check says nothing of the device or of the plan it checks.') + '\n    marked at line' + (f.lines.length > 1 ? 's ' : ' ') + f.lines.join(', ') + ' of ' + f.excerpt + ': ' + f.marker));
  if (packet.changes?.length) out.push('', '### Numbers that changed between two answers to one command (computed)', ...packet.changes.map((c) => '- ' + c.session + ' (' + (packet.excerpts.find((e) => e.id === c.session)?.source.file.split('/').at(-1) ?? '') + ')  ' + c.command + ': ' + c.rows.map((r) => r.name + ' ' + r.from + ' -> ' + r.to).join('; ')));
  if (packet.rejected.length) out.push('', '### Commands the device rejected or refused', ...packet.rejected.map((r) => '- ' + r.source + (r.session ? ' on ' + r.session : '') + ': ' + r.command + (r.reply?.length ? '\n    reply: ' + r.reply.join(' / ') : '')));
  if (packet.excerpts.length) out.push('', '### Device output', ...packet.excerpts.flatMap((e) => ['', e.id + ' (' + e.source.file + ', ' + e.source.lines + ' lines):', numbered(e)]));
  if (packet.plan) out.push('', '### The plan that ran (' + packet.plan.source.file + ')', packet.plan.summary, ...(packet.plan.calls ? ['', 'Its calls in their order; a text stands under the first call that needs it:', ...packet.plan.calls.map((line) => '  ' + line)] : []),
    ...(packet.plan.expects?.length ? ['', 'What it expects:', ...packet.plan.expects.map((line) => '  ' + line)] : []), ...(packet.plan.left_out?.length ? ['', 'There was no room here for:', ...packet.plan.left_out.map((line) => '- ' + line)] : []));
  if (packet.commands.length) out.push('', '### Commands (every command the plan sends, from the command tree and manual this run locked)', ...packet.commands.flatMap((c) => ['', c.id + '  ' + c.command, c.text]));
  if (packet.same_batch) out.push('', '### Same batch', packet.same_batch.failed + ' of the other ' + packet.same_batch.of + ' cases of this batch did not pass either (computed from the verdicts of the batch).' + (packet.same_batch.same_check?.length ? ' The same check of the same command failed in: ' + packet.same_batch.same_check.join(', ') + '.' : ''));
  if (packet.same_command?.length) out.push('', '### The same command in the other cases of this round (computed from their plans, logs and verdicts)', ...packet.same_command.map((row) => '- ' + row.command + '\n    a failed check reads it in ' + row.failed.length + (row.failed.length ? ': ' + peers(row.failed) : '') + '\n    checked by ' + row.passed.length + ' that passed' + (row.passed.length ? ': ' + peers(row.passed) : '')));
  if (packet.rounds.length) out.push('', '### Earlier rounds of this case', ...packet.rounds.map((r) => '- round ' + r.round + ': ' + r.verdict + (r.analysis ? '; analysis then (a model\'s judgment, unconfirmed): ' + [r.analysis.judged, r.analysis.cause, r.analysis.remedy].filter(Boolean).join(' / ') : '')));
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
