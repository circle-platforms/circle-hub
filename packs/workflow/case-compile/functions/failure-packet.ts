// failure-packet@1: the material a failure analysis is handed (decision 263). Every part of it is one of four things, and says which:
// a verbatim excerpt with its file, lines and digest; a reference into the knowledge the run locked; a value computed by a rule from the
// inputs it lists; a verdict of the device. What a model wrote earlier is in it only as "unconfirmed". What cannot be established is listed
// under unknown, never guessed. The packet is checked against the files it names before it is handed out (packetProblems), and the
// conclusion names its evidence by excerpt and lines, so the passage is taken by the program (evidenceOf).
import { createHash } from 'node:crypto';

export const FAILURE_PACKET_SCHEMA = 'failure-packet@1';
export const EXCERPT_RADIUS = 40;
export const EXCERPT_MAX_LINES = 200;
/** A runner log up to this length is given whole: the logs of real compiles run to a few hundred lines, and an analysis reads past any window. */
export const LOG_WHOLE_MAX_LINES = 600;
export const EVIDENCE_MAX_LINES = 30;
export const COMMAND_ENTRY_MAX_LINES = 80;
export const COMMAND_ENTRIES_MAX = 12;

export interface PacketSource { file: string; sha256: string; lines: number }
export interface PacketExcerpt { id: string; kind: 'verbatim'; source: PacketSource; from_line: number; to_line: number; text: string }
export interface PacketFailedCheck { id: string; located: boolean; lines: number[]; step: number | null; check: 'expected_text_missing' | 'other'; command: string | null; marker: string; excerpts: string[] }
export interface PacketRejection { kind: 'verdict'; source: 'syntax_rejected' | 'execution_refused'; session?: string; command: string; reply?: string[] }
export interface PacketCommand { id: string; kind: 'reference'; command: string; path: string; text: string }
export interface PacketRound { round: number; verdict: string; analysis?: { kind: 'unconfirmed'; judged: string; remedy: string } }
export interface FailurePacket {
  schema: typeof FAILURE_PACKET_SCHEMA;
  made_by: { tool: string; pack: string };
  case: { autoid: string; round: number };
  run: { verification_run: string; job: string };
  verdict: { kind: 'verdict'; value: string; from: 'device_report' };
  checks: { kind: 'computed'; failed: number; declared_failed: number | null; counted_from: string | null };
  failed_checks: PacketFailedCheck[];
  excerpts: PacketExcerpt[];
  /** Every device output file of this case in this round: an excerpt is of one of them, and evidence may name lines of any. */
  files: PacketSource[];
  rejected: PacketRejection[];
  plan: { kind: 'verbatim'; source: PacketSource; summary: string } | null;
  commands: PacketCommand[];
  same_batch: { kind: 'computed'; rule: 'verdict_not_pass'; of: number; failed: number } | null;
  rounds: PacketRound[];
  omitted: Array<{ file: string; lines: string; why: string }>;
  unknown: string[];
}
export interface PacketFile { file: string; text: string }
export interface FailurePacketInput {
  pack: string; autoid: string; round: number; verificationRun: string; job: string; verdict: string;
  log: PacketFile | null;
  /** The device session files of the case. They are short (a few thousand characters), so each is given whole, or its last lines when it is long. */
  sessions: PacketFile[];
  rejected: PacketRejection[];
  plan: { file: string; text: string; summary: string } | null;
  commands: Array<{ command: string; path: string | null; text: string }>;
  batch: { of: number; failed: number } | null;
  rounds: PacketRound[];
}

export const sha256Text = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const linesOf = (text: string): string[] => text.split('\n');
const sourceOf = (file: PacketFile): PacketSource => ({ file: file.file, sha256: sha256Text(file.text), lines: linesOf(file.text).length });
const slice = (text: string, from: number, to: number): string => linesOf(text).slice(from - 1, to).join('\n');

const FAIL_LINE = /#{2,}\s*Fail Num\s*(\d+)\s*:\s*(.*)$/, STEP_LINE = /#{3,}\s*step\s*(\d+)/i, DECLARED_LINE = /The failed check point num:\s*(\d+)/, COMMAND_LINE = /executes command\s*[:：]?\s*(.+?)\s*$/i;
/** The failed checks a runner log marks, one per "Fail Num <n>". The runner writes each where it happened and again in its closing list: every line is kept. */
export function failedChecksOfLog(logText: string): { checks: Array<{ n: number; lines: number[]; step: number | null; command: string | null; marker: string; check: 'expected_text_missing' | 'other' }>; declared: number | null } {
  const byNumber = new Map<number, { n: number; lines: number[]; step: number | null; command: string | null; marker: string; check: 'expected_text_missing' | 'other' }>();
  let step: number | null = null, command: string | null = null, declared: number | null = null;
  linesOf(logText).forEach((text, at) => {
    const s = STEP_LINE.exec(text); if (s) step = Number(s[1]);
    const c = COMMAND_LINE.exec(text); if (c) command = c[1]!;
    const d = DECLARED_LINE.exec(text); if (d) declared = Number(d[1]);
    const f = FAIL_LINE.exec(text); if (!f) return;
    const have = byNumber.get(Number(f[1]));
    if (have) have.lines.push(at + 1); else byNumber.set(Number(f[1]), { n: Number(f[1]), lines: [at + 1], step, command, marker: text.trim(), check: /^fail to find/i.test(f[2]!) ? 'expected_text_missing' : 'other' });
  });
  return { checks: [...byNumber.values()].sort((a, b) => a.n - b.n), declared };
}

/** Line ranges of the radius around the marked lines, joined where they meet, each held to the most an excerpt carries. */
export function windowsAround(marked: readonly number[], total: number, radius = EXCERPT_RADIUS): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  for (const line of [...marked].sort((a, b) => a - b)) {
    const from = Math.max(1, line - radius), to = Math.min(total, line + radius), last = out.at(-1);
    if (last && from <= last.to + 1 && to - last.from < EXCERPT_MAX_LINES) last.to = Math.max(last.to, to); else out.push({ from, to });
  }
  return out;
}
const rangesWords = (ranges: ReadonlyArray<{ from: number; to: number }>, total: number): string => {
  const gaps: string[] = []; let next = 1;
  for (const r of ranges) { if (r.from > next) gaps.push(next + '-' + (r.from - 1)); next = r.to + 1; }
  if (next <= total) gaps.push(next + '-' + total);
  return gaps.join(', ');
};

export function buildFailurePacket(input: FailurePacketInput): FailurePacket {
  const excerpts: PacketExcerpt[] = [], omitted: FailurePacket['omitted'] = [], unknown: string[] = [], failed_checks: PacketFailedCheck[] = [];
  let declared: number | null = null;
  if (input.log) {
    const total = linesOf(input.log.text).length, found = failedChecksOfLog(input.log.text);
    declared = found.declared;
    // No marked check (the runner ended before it judged, or the verdict came from elsewhere): the end of the log is what there is to read.
    const ranges = total <= LOG_WHOLE_MAX_LINES ? [{ from: 1, to: total }] : found.checks.length ? windowsAround(found.checks.flatMap((c) => c.lines), total) : [{ from: Math.max(1, total - 2 * EXCERPT_RADIUS), to: total }];
    ranges.forEach((r, n) => excerpts.push({ id: 'E' + (n + 1), kind: 'verbatim', source: sourceOf(input.log!), from_line: r.from, to_line: r.to, text: slice(input.log!.text, r.from, r.to) }));
    for (const c of found.checks) {
      const within = excerpts.filter((e) => c.lines.some((line) => line >= e.from_line && line <= e.to_line)).map((e) => e.id);
      failed_checks.push({ id: 'F' + c.n, located: within.length > 0, lines: c.lines, step: c.step, check: c.check, command: c.command, marker: c.marker, excerpts: within });
    }
    const left = rangesWords(ranges, total);
    if (left) omitted.push({ file: input.log.file, lines: left, why: found.checks.length ? 'outside ' + EXCERPT_RADIUS + ' lines around a failed check' : 'no failed check is marked: the last ' + 2 * EXCERPT_RADIUS + ' lines are given' });
    if (declared !== null && declared !== found.checks.length) unknown.push('the log declares ' + declared + ' failed check points and ' + found.checks.length + ' are marked in it');
  } else unknown.push('no runner log was returned for this case');
  for (const [n, s] of input.sessions.entries()) {
    const total = linesOf(s.text).length, from = Math.max(1, total - EXCERPT_MAX_LINES + 1);
    excerpts.push({ id: 'S' + (n + 1), kind: 'verbatim', source: sourceOf(s), from_line: from, to_line: total, text: slice(s.text, from, total) });
    if (from > 1) omitted.push({ file: s.file, lines: '1-' + (from - 1), why: 'the session is long: its last ' + EXCERPT_MAX_LINES + ' lines are given' });
  }
  const commands: PacketCommand[] = [];
  for (const c of input.commands) {
    if (c.path === null) { unknown.push('"' + c.command + '" is not in the command tree this run locked'); continue; }
    if (commands.some((have) => have.path === c.path) || commands.length >= COMMAND_ENTRIES_MAX) continue;
    commands.push({ id: 'M' + (commands.length + 1), kind: 'reference', command: c.command, path: c.path, text: linesOf(c.text).slice(0, COMMAND_ENTRY_MAX_LINES).join('\n') });
  }
  return {
    schema: FAILURE_PACKET_SCHEMA, made_by: { tool: 'task-brief.ts', pack: input.pack }, case: { autoid: input.autoid, round: input.round },
    run: { verification_run: input.verificationRun, job: input.job }, verdict: { kind: 'verdict', value: input.verdict, from: 'device_report' },
    checks: { kind: 'computed', failed: failed_checks.length, declared_failed: declared, counted_from: input.log?.file ?? null },
    failed_checks, excerpts, files: [...(input.log ? [input.log] : []), ...input.sessions].map(sourceOf), rejected: input.rejected,
    plan: input.plan ? { kind: 'verbatim', source: sourceOf(input.plan), summary: input.plan.summary } : null,
    commands, same_batch: input.batch ? { kind: 'computed', rule: 'verdict_not_pass', of: input.batch.of, failed: input.batch.failed } : null,
    rounds: input.rounds, omitted, unknown,
  };
}

/** What of a packet does not hold against the files it names; an empty list is a packet that may be handed out. */
export function packetProblems(packet: FailurePacket, read: (file: string) => string | null): string[] {
  const problems: string[] = [], ids = new Set<string>();
  for (const e of packet.excerpts) {
    if (ids.has(e.id)) problems.push('excerpt ' + e.id + ' is there twice'); ids.add(e.id);
    const text = read(e.source.file);
    if (text === null) { problems.push('excerpt ' + e.id + ': ' + e.source.file + ' cannot be read'); continue; }
    if (sha256Text(text) !== e.source.sha256) problems.push('excerpt ' + e.id + ': ' + e.source.file + ' is not the file the excerpt was taken from');
    else if (!(e.from_line >= 1 && e.to_line >= e.from_line && e.to_line <= e.source.lines) || slice(text, e.from_line, e.to_line) !== e.text) problems.push('excerpt ' + e.id + ' is not lines ' + e.from_line + '-' + e.to_line + ' of ' + e.source.file);
  }
  for (const f of packet.failed_checks) for (const id of f.excerpts) if (!packet.excerpts.some((e) => e.id === id && f.lines.some((line) => line >= e.from_line && line <= e.to_line))) problems.push('failed check ' + f.id + ' is not inside excerpt ' + id);
  for (const f of packet.files) { const text = read(f.file); if (text === null || sha256Text(text) !== f.sha256) problems.push(f.file + ' is not the file the packet was made from'); }
  if (packet.plan) { const text = read(packet.plan.source.file); if (text === null || sha256Text(text) !== packet.plan.source.sha256) problems.push('the plan ' + packet.plan.source.file + ' is not the file the packet was made from'); }
  return problems;
}

const numbered = (e: PacketExcerpt): string => linesOf(e.text).map((line, n) => String(e.from_line + n).padStart(5) + '  ' + line).join('\n');
/** The packet as the sections of a task file. Model-facing, so English; excerpts, commands and manual text keep the words they have. */
export function renderFailurePacket(packet: FailurePacket): string {
  const out: string[] = ['## Material of this failure (failure-packet@1, made by the program)',
    'Everything below was taken by the program from the files of this round and checked against them. Excerpts are verbatim, with their file and line numbers. An excerpt whose lines run from 1 to the last line of its file is that file whole: there is nothing more in the file to read.',
    '', 'Verdict of the device: ' + packet.verdict.value + '. Failed checks marked in the log: ' + packet.checks.failed + (packet.checks.declared_failed === null ? '' : ' (the log declares ' + packet.checks.declared_failed + ')') + '.'];
  if (packet.failed_checks.length) out.push('', '### Failed checks', ...packet.failed_checks.map((f) => f.id + '  ' + (f.step === null ? '' : 'step ' + f.step + '  ') + 'kind: ' + f.check + (f.command ? '\n    command: ' + f.command : '') + '\n    marked at line' + (f.lines.length > 1 ? 's ' : ' ') + f.lines.join(', ') + (f.excerpts.length ? ' (excerpt ' + f.excerpts.join(', ') + ')' : ' (not located)') + ': ' + f.marker));
  if (packet.rejected.length) out.push('', '### Commands the device rejected or refused', ...packet.rejected.map((r) => '- ' + r.source + (r.session ? ' on ' + r.session : '') + ': ' + r.command + (r.reply?.length ? '\n    reply: ' + r.reply.join(' / ') : '')));
  if (packet.excerpts.length) out.push('', '### Excerpts', ...packet.excerpts.flatMap((e) => ['', 'excerpt ' + e.id + ' (' + e.source.file + ' lines ' + e.from_line + '-' + e.to_line + ' of ' + e.source.lines + '):', numbered(e)]));
  if (packet.plan) out.push('', '### The plan that ran (' + packet.plan.source.file + ')', packet.plan.summary);
  if (packet.commands.length) out.push('', '### Commands (from the command tree and manual this run locked)', ...packet.commands.flatMap((c) => ['', c.id + '  ' + c.command, c.text]));
  if (packet.same_batch) out.push('', '### Same batch', packet.same_batch.failed + ' of the other ' + packet.same_batch.of + ' cases of this batch did not pass either (computed from the verdicts of the batch).');
  if (packet.rounds.length) out.push('', '### Earlier rounds of this case', ...packet.rounds.map((r) => '- round ' + r.round + ': ' + r.verdict + (r.analysis ? '; analysis then (a model\'s judgment, unconfirmed): ' + r.analysis.judged + ' / ' + r.analysis.remedy : '')));
  if (packet.files.length) out.push('', '### Device output files of this case', ...packet.files.map((f) => '- ' + f.file + ' (' + f.lines + ' lines)'));
  if (packet.omitted.length) out.push('', '### Not given here', ...packet.omitted.map((o) => '- ' + o.file + ' lines ' + o.lines + ': ' + o.why));
  if (packet.unknown.length) out.push('', '### Not established', ...packet.unknown.map((u) => '- ' + u));
  return out.join('\n');
}

/** The passage a conclusion names as its evidence: lines of an excerpt, or lines of one of the case's device output files. The program takes the text; a reference that does not stand is answered with what it may name. */
export function evidenceOf(packet: unknown, ref: unknown, read: (file: string) => string | null): { text: string } | { problem: string; next: string } {
  const p = packet as FailurePacket | null, r = ref as { excerpt?: unknown; file?: unknown; from_line?: unknown; to_line?: unknown } | null;
  if (!p || p.schema !== FAILURE_PACKET_SCHEMA || !Array.isArray(p.excerpts)) return { problem: 'evidence names lines, and this case has no material packet', next: 'hand the evidence back as one passage copied from a device output file of this round' };
  const from = r?.from_line, to = r?.to_line, whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);
  const ids = p.excerpts.map((e) => e.id + ' (lines ' + e.from_line + '-' + e.to_line + ')').join(', '), files = p.files.map((f) => f.file + ' (lines 1-' + f.lines + ')').join(', ');
  let lines: string[], first: number, last: number, where: string;
  if (typeof r?.file === 'string') {
    const f = p.files.find((have) => have.file === r.file), text = f ? read(f.file) : null;
    if (!f || text === null || sha256Text(text) !== f.sha256) return { problem: '/evidence/file is ' + JSON.stringify(r.file) + ', which is not a device output file of this case in this round', next: 'name one of: ' + files };
    [lines, first, last, where] = [linesOf(text), 1, f.lines, f.file];
  } else {
    const e = p.excerpts.find((have) => have.id === r?.excerpt);
    if (!e) return { problem: '/evidence/excerpt is ' + JSON.stringify(r?.excerpt ?? null) + ', which the task file does not have', next: 'name one of: ' + ids + '; or a file with its lines: ' + files };
    [lines, first, last, where] = [linesOf(e.text), e.from_line, e.to_line, 'excerpt ' + e.id];
  }
  if (!whole(from) || !whole(to) || from < first || to > last || to < from) return { problem: '/evidence lines ' + String(from) + '-' + String(to) + ' are not inside ' + where, next: 'give from_line and to_line within ' + first + '-' + last };
  if (to - from + 1 > EVIDENCE_MAX_LINES) return { problem: '/evidence spans ' + (to - from + 1) + ' lines', next: 'name at most ' + EVIDENCE_MAX_LINES + ' lines: the ones that show the failure' };
  return { text: lines.slice(from - first, to - first + 1).join('\n').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '') };
}

/** The command entries alone, as a section of a writer's task file. */
export function renderCommandEntries(commands: readonly PacketCommand[], notInTree: readonly string[]): string {
  return ['## Commands (looked up by the program in the command tree and manual this run locked)',
    'These are the entries of the commands the plan that ran sends and of those the failure analysis asked to be looked at. Look a command up yourself only when it is not here.',
    ...commands.flatMap((c) => ['', c.id + '  ' + c.command, c.text]), ...(notInTree.length ? ['', ...notInTree.map((u) => '- ' + u)] : [])].join('\n');
}
